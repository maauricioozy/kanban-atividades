"""Tokens de API (Bearer) para agentes e autor de cada acao."""
import os
import subprocess
import sys
from pathlib import Path

from ajuda import AUTH, H_APP, PRAZO
from app import db, tokens

RAIZ = Path(__file__).resolve().parent.parent
CORPO = {"titulo": "Criado por agente", "agencia": "boreal", "cliente": "c", "previsao_conclusao": PRAZO}


def _token(nome="agente"):
    with db.conectar() as conn:
        return tokens.criar(conn, nome)


def _bearer(valor):
    return {"Authorization": f"Bearer {valor}"}


def _autores(client, atividade_id):
    return [e["autor"] for e in client.get(f"/api/atividades/{atividade_id}/eventos", auth=AUTH).json()]


def test_bearer_valido_entra_e_vira_autor(client):
    valor = _token("agente-triagem")
    assert valor.startswith("kb_")
    r = client.post("/api/atividades", json=CORPO, headers=_bearer(valor))
    assert r.status_code == 201, r.text
    assert _autores(client, r.json()["id"]) == ["token:agente-triagem"]
    # Bearer nao precisa do cabecalho anti-CSRF.
    assert client.patch(
        f"/api/atividades/{r.json()['id']}/mover", json={"estado": "priorizada"}, headers=_bearer(valor)
    ).status_code == 200


def test_banco_guarda_so_o_hash(client):
    valor = _token()
    with db.conectar() as conn:
        linha = dict(conn.execute("SELECT * FROM tokens_api").fetchone())
        listados = tokens.listar(conn)
    assert linha["hash"] == tokens.hash_token(valor)
    assert valor not in linha.values()
    assert "hash" not in listados[0]
    assert set(listados[0]) == {"id", "nome", "criado", "ultimo_uso", "ativo"}


def test_ultimo_uso_e_atualizado(client):
    valor = _token()
    client.get("/api/config", headers=_bearer(valor))
    with db.conectar() as conn:
        assert tokens.listar(conn)[0]["ultimo_uso"] is not None


def test_token_revogado_para_de_valer(client):
    valor = _token()
    assert client.get("/api/atividades", headers=_bearer(valor)).status_code == 200
    with db.conectar() as conn:
        assert tokens.revogar(conn, "agente") is True
    r = client.get("/api/atividades", headers=_bearer(valor))
    assert r.status_code == 401
    assert r.json()["mensagem"] == "Login necessário."


def test_token_invalido_ou_mal_formado(client):
    _token()
    assert client.get("/api/atividades", headers=_bearer("kb_errado")).status_code == 401
    assert client.get("/api/atividades", headers={"Authorization": "Bearer"}).status_code == 401


def test_nome_duplicado_ativo_e_recusado_e_revogado_pode_ser_recriado(client):
    antigo = _token()
    with db.conectar() as conn:
        try:
            tokens.criar(conn, "agente")
            assert False, "deveria recusar nome ativo repetido"
        except tokens.ErroToken as e:
            assert "Já existe um token ativo" in str(e)
        tokens.revogar(conn, "agente")
        novo = tokens.criar(conn, "agente")
    assert novo != antigo
    assert client.get("/api/atividades", headers=_bearer(antigo)).status_code == 401
    assert client.get("/api/atividades", headers=_bearer(novo)).status_code == 200


def test_nome_de_token_invalido(client):
    with db.conectar() as conn:
        for nome in ("", "com espaço", "x" * 61, "a:b"):
            try:
                tokens.criar(conn, nome)
                assert False, nome
            except tokens.ErroToken:
                pass


def test_autor_por_forma_de_entrada(client):
    # Basic -> "basic"
    a = client.post("/api/atividades", json=CORPO, auth=AUTH).json()
    # Cookie -> "dono"
    assert client.post("/api/login", json={"usuario": "dono", "senha": "senha-teste"}).status_code == 200
    r = client.put(f"/api/atividades/{a['id']}", json={"prioridade": "P1"}, headers=H_APP)
    assert r.status_code == 200
    assert _autores(client, a["id"]) == ["dono", "basic"]


def test_script_gerir_tokens(tmp_path):
    env = {**os.environ, "KANBAN_DB": str(tmp_path / "tokens.db")}

    def rodar(*args):
        return subprocess.run(
            [sys.executable, str(RAIZ / "gerir_tokens.py"), *args],
            cwd=RAIZ, env=env, capture_output=True, text=True, encoding="utf-8",
        )

    criado = rodar("criar", "agente-x", "--so-token")
    assert criado.returncode == 0, criado.stderr
    linhas = criado.stdout.strip().splitlines()
    assert len(linhas) == 1 and linhas[0].startswith("kb_")
    valor = linhas[0]

    listagem = rodar("listar")
    assert listagem.returncode == 0
    assert "agente-x" in listagem.stdout and "ativo" in listagem.stdout
    assert valor not in listagem.stdout

    repetido = rodar("criar", "agente-x")
    assert repetido.returncode == 1
    assert valor not in repetido.stdout + repetido.stderr

    assert rodar("revogar", "agente-x").returncode == 0
    assert "revogado" in rodar("listar").stdout
    assert rodar("revogar", "agente-x").returncode == 1
