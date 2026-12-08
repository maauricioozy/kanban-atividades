"""Seguranca: sessao no servidor, limite de tentativas, CSRF, cabecalhos e rotas publicas."""
import base64
import re
from datetime import datetime

import pytest
from fastapi.testclient import TestClient

from ajuda import AUTH, H_APP, PRAZO
from app import db
from app.limitador import limitador
from app.main import app

LOGIN = {"usuario": "dono", "senha": "senha-teste"}


def _login(client, manter=False):
    r = client.post("/api/login", json={**LOGIN, "manter": manter})
    assert r.status_code == 200, r.text
    return r


def _basic(usuario: str, senha: str) -> dict:
    bruto = f"{usuario}:{senha}".encode("utf-8")
    return {"Authorization": "Basic " + base64.b64encode(bruto).decode("ascii")}


def _sessoes():
    with db.conectar() as conn:
        return [dict(r) for r in conn.execute("SELECT * FROM sessoes").fetchall()]


# --- sessao no servidor -------------------------------------------------------
def test_login_cria_sessao_no_servidor_e_cookie_vale(client):
    r = _login(client)
    cookie = r.headers["set-cookie"]
    assert "kanban_sessao=" in cookie
    assert "HttpOnly" in cookie
    assert "samesite=lax" in cookie.lower()
    assert "Secure" not in cookie  # http nos testes
    assert "Max-Age" not in cookie  # sem "manter": cookie de sessao do navegador
    linhas = _sessoes()
    assert len(linhas) == 1
    # Cookie = id.assinatura; o id e o que vai para a tabela.
    valor = client.cookies.get("kanban_sessao")
    assert valor.split(".")[0] == linhas[0]["id"]
    assert client.get("/api/atividades").status_code == 200


def test_sessao_curta_12h_e_longa_30_dias(client):
    _login(client, manter=False)
    r = _login(client, manter=True)
    assert "Max-Age=2592000" in r.headers["set-cookie"]
    duracoes = sorted(
        (datetime.fromisoformat(s["expira"]) - datetime.fromisoformat(s["criada"])).total_seconds()
        for s in _sessoes()
    )
    assert duracoes == [12 * 3600, 30 * 86400]


def test_cookie_adulterado_nao_vale(client):
    _login(client)
    valor = client.cookies.get("kanban_sessao")
    sid, assinatura = valor.split(".")
    client.cookies.clear()
    client.cookies.set("kanban_sessao", sid + "." + ("0" * len(assinatura)))
    assert client.get("/api/atividades").status_code == 401
    # Cookie no formato antigo (payload base64 + assinatura) tambem nao vale.
    client.cookies.clear()
    client.cookies.set("kanban_sessao", "eyJ1IjoibWF1cmljaW8iLCJleHAiOjk5OTk5OTk5OTl9.abc")
    assert client.get("/api/atividades").status_code == 401


def test_logout_apaga_sessao_e_cookie_antigo_morre(client):
    _login(client)
    antigo = client.cookies.get("kanban_sessao")
    r = client.post("/api/logout", headers=H_APP)
    assert r.status_code == 200
    assert _sessoes() == []
    client.cookies.clear()
    client.cookies.set("kanban_sessao", antigo)
    assert client.get("/api/atividades").status_code == 401


def test_logout_todas_derruba_todos_os_navegadores(client):
    _login(client)
    with TestClient(app) as outro:
        _login(outro)
        assert len(_sessoes()) == 2
        r = client.post("/api/logout-todas", headers=H_APP)
        assert r.status_code == 200
        assert r.json() == {"ok": True, "sessoes_encerradas": 2}
        assert outro.get("/api/atividades").status_code == 401
    assert client.get("/api/atividades").status_code == 401


def test_sessao_expirada_no_servidor_nao_vale(client):
    _login(client)
    with db.conectar() as conn:
        conn.execute("UPDATE sessoes SET expira = '2020-01-01T00:00:00-03:00'")
        conn.commit()
    assert client.get("/api/atividades").status_code == 401
    assert _sessoes() == []  # a vencida e apagada ao ser encontrada


def test_sem_segredo_de_sessao_fail_closed(client, monkeypatch):
    _login(client)  # sessao criada com o segredo presente
    monkeypatch.delenv("KANBAN_SESSION_SECRET")
    saude = client.get("/health")
    assert saude.status_code == 200
    assert {k: saude.json()[k] for k in ("ok", "sessao_configurada")} == {"ok": True, "sessao_configurada": False}
    r = client.post("/api/login", json=LOGIN)
    assert r.status_code == 503
    assert r.json()["mensagem"] == "Configuração de sessão ausente no servidor."
    # Nenhuma sessao e aceita, nem a que ja existia.
    assert client.get("/api/atividades").status_code == 401
    # Basic segue funcionando (scripts nao dependem do segredo de sessao).
    assert client.get("/api/atividades", auth=AUTH).status_code == 200


def test_health_informa_sessao_configurada(client):
    h = client.get("/health").json()
    assert h["ok"] is True and h["sessao_configurada"] is True
    assert h["banco"] is True and h["laco"]["rodando"] is True


# --- limite de tentativas por IP ---------------------------------------------
def test_cinco_falhas_de_login_bloqueiam_o_ip(client):
    for _ in range(5):
        r = client.post("/api/login", json={"usuario": "dono", "senha": "errada"})
        assert r.status_code == 401
        assert r.json()["mensagem"] == "Usuário ou senha incorretos."
    bloqueado = client.post("/api/login", json=LOGIN)  # ate a senha certa e barrada
    assert bloqueado.status_code == 429
    assert bloqueado.json()["mensagem"] == "Muitas tentativas. Tente de novo em 15 minutos."
    assert int(bloqueado.headers["Retry-After"]) == 900
    # Basic do mesmo IP tambem fica barrado enquanto dura o bloqueio.
    assert client.get("/api/atividades", auth=AUTH).status_code == 429


def test_basic_e_bearer_invalidos_contam_no_limite(client):
    for _ in range(3):
        assert client.get("/api/atividades", auth=("dono", "errada")).status_code == 401
    for _ in range(2):
        r = client.get("/api/atividades", headers={"Authorization": "Bearer kb_token-que-nao-existe"})
        assert r.status_code == 401
    r = client.get("/api/atividades", auth=AUTH)
    assert r.status_code == 429
    assert r.json()["erro"] == "muitas_tentativas"


def test_bloqueio_acaba_quando_a_janela_passa(client, monkeypatch):
    agora = [1000.0]
    monkeypatch.setattr(limitador, "relogio", lambda: agora[0])
    for _ in range(5):
        client.post("/api/login", json={"usuario": "x", "senha": "y"})
    agora[0] += 14 * 60
    r = client.post("/api/login", json=LOGIN)
    assert r.status_code == 429
    assert r.json()["mensagem"] == "Muitas tentativas. Tente de novo em 1 minuto."
    agora[0] += 61
    assert client.post("/api/login", json=LOGIN).status_code == 200


def test_falhas_espalhadas_fora_da_janela_nao_bloqueiam(client, monkeypatch):
    agora = [1000.0]
    monkeypatch.setattr(limitador, "relogio", lambda: agora[0])
    for _ in range(4):
        client.post("/api/login", json={"usuario": "x", "senha": "y"})
    agora[0] += 16 * 60  # as 4 falhas saem da janela
    for _ in range(4):
        assert client.post("/api/login", json={"usuario": "x", "senha": "y"}).status_code == 401
    assert client.post("/api/login", json=LOGIN).status_code == 200


def test_sessao_valida_continua_durante_bloqueio(client):
    _login(client)
    for _ in range(5):
        client.get("/api/config", auth=("dono", "errada"))
    # O cookie nao e tentativa de senha: o dono nao fica trancado fora.
    assert client.get("/api/atividades").status_code == 200


# --- compare_digest em bytes ----------------------------------------------------
def test_usuario_e_senha_com_acento_nao_dao_500(client):
    r = client.get("/api/atividades", headers=_basic("dono", "ação-çé"))
    assert r.status_code == 401
    r = client.post("/api/login", json={"usuario": "dono", "senha": "coração"})
    assert r.status_code == 401


def test_senha_com_acento_configurada_funciona(client, monkeypatch):
    monkeypatch.setenv("KANBAN_PASSWORD", "senhação-forte")
    assert client.get("/api/atividades", headers=_basic("dono", "senhação-forte")).status_code == 200
    assert client.post("/api/login", json={"usuario": "dono", "senha": "senhação-forte"}).status_code == 200


# --- CSRF ---------------------------------------------------------------------
def test_escrita_por_cookie_exige_cabecalho_do_app(client):
    _login(client)
    corpo = {"titulo": "Via cookie", "agencia": "boreal", "cliente": "c", "previsao_conclusao": PRAZO}
    sem = client.post("/api/atividades", json=corpo)
    assert sem.status_code == 403
    assert sem.json()["mensagem"] == "Requisição sem o cabeçalho do app."
    errado = client.post("/api/atividades", json=corpo, headers={"X-Kanban": "sim"})
    assert errado.status_code == 403
    com = client.post("/api/atividades", json=corpo, headers=H_APP)
    assert com.status_code == 201
    i = com.json()["id"]
    assert client.put(f"/api/atividades/{i}", json={"titulo": "x"}).status_code == 403
    assert client.patch(f"/api/atividades/{i}/mover", json={"estado": "priorizada"}).status_code == 403
    assert client.delete(f"/api/atividades/{i}").status_code == 403
    # Leitura nao precisa do cabecalho.
    assert client.get("/api/atividades").status_code == 200


def test_basic_nao_precisa_do_cabecalho_do_app(client):
    corpo = {"titulo": "Via script", "agencia": "boreal", "cliente": "c", "previsao_conclusao": PRAZO}
    assert client.post("/api/atividades", json=corpo, auth=AUTH).status_code == 201


def test_login_nao_exige_cabecalho_do_app(client):
    assert client.post("/api/login", json=LOGIN).status_code == 200


# --- cabecalhos de seguranca e cache -----------------------------------------
def _seguranca_ok(r):
    assert r.headers["X-Content-Type-Options"] == "nosniff"
    assert r.headers["X-Frame-Options"] == "DENY"
    assert r.headers["Referrer-Policy"] == "same-origin"


def test_cabecalhos_de_seguranca_em_toda_resposta(client):
    for r in (
        client.get("/health"),
        client.get("/api/atividades"),  # 401
        client.get("/api/atividades", auth=AUTH),
        client.get("/login"),
    ):
        _seguranca_ok(r)
        assert "Strict-Transport-Security" not in r.headers  # http
        assert r.headers["Cache-Control"] == "no-store"


def test_cache_de_estaticos(client):
    com_v = client.get("/static/app.js?v=17", auth=AUTH)
    assert com_v.status_code == 200
    assert com_v.headers["Cache-Control"] == "public, max-age=31536000, immutable"
    _seguranca_ok(com_v)
    sem_v = client.get("/static/app.js", auth=AUTH)
    assert sem_v.headers["Cache-Control"] == "no-cache"
    html = client.get("/", auth=AUTH)
    assert html.status_code == 200
    assert html.headers["Cache-Control"] == "no-store"


def test_hsts_so_em_https(client):
    with TestClient(app, base_url="https://testserver") as seguro:
        r = seguro.get("/health")
        assert r.headers["Strict-Transport-Security"] == "max-age=31536000"
        login = seguro.post("/api/login", json=LOGIN)
        assert "Secure" in login.headers["set-cookie"]


# --- rotas publicas -------------------------------------------------------------
def test_estilo_do_login_e_publico(client):
    r = client.get("/static/interface.css")
    assert r.status_code == 200
    assert r.headers["content-type"].startswith("text/css")


@pytest.mark.parametrize("arq", ["favicon.svg", "login.css"])
def test_estaticos_publicos_opcionais_nao_pedem_login(client, arq):
    # Podem ainda nao existir (o front novo vai criar): o que importa e nao redirecionar.
    r = client.get(f"/static/{arq}", follow_redirects=False)
    assert r.status_code in (200, 404)


@pytest.mark.parametrize("arquivo", ["interface.css", "tokens.css"])
def test_folhas_de_estilo_referenciadas_no_login_sao_publicas(client, arquivo):
    login = client.get("/login", follow_redirects=False)
    assert login.status_code == 200
    link = re.search(rf'href="(/static/{re.escape(arquivo)}\?v=[^"]+)"', login.text)
    assert link is not None, arquivo

    resposta = client.get(link.group(1), follow_redirects=False)
    assert resposta.status_code == 200
    assert resposta.headers["content-type"].startswith("text/css")


@pytest.mark.parametrize("arquivo", ["app.js", "index.html"])
def test_demais_estaticos_continuam_protegidos(client, arquivo):
    r = client.get(f"/static/{arquivo}", follow_redirects=False)
    assert r.status_code == 303
    assert r.headers["location"] == "/login"
    assert r.headers["Cache-Control"] == "no-store"
