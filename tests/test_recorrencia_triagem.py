"""Robustez da recorrencia (dia do mes, regra ruim isolada, laco com log) e triagem."""
import calendar
import logging
import urllib.error
from datetime import date

import pytest

from ajuda import AUTH, criar
from app import config, db, historico_triagem, main, recorrencia, regras, triagem


class _Coletor(logging.Handler):
    def __init__(self):
        super().__init__()
        self.registros = []

    def emit(self, record):
        self.registros.append(record)


@pytest.fixture
def log_kanban():
    coletor = _Coletor()
    logger = logging.getLogger("kanban")
    logger.addHandler(coletor)
    try:
        yield coletor.registros
    finally:
        logger.removeHandler(coletor)


# --- recorrencia ------------------------------------------------------------------
def test_mensal_nao_escorrega_31_para_28():
    assert recorrencia.avancar("2027-01-31", "mensal", None, 31) == "2027-02-28"
    assert recorrencia.avancar("2027-02-28", "mensal", None, 31) == "2027-03-31"
    assert recorrencia.avancar("2027-03-31", "mensal", None, 31) == "2027-04-30"
    assert recorrencia.avancar("2027-04-30", "mensal", None, 31) == "2027-05-31"
    assert recorrencia.avancar("2028-01-30", "mensal", None, 30) == "2028-02-29"  # bissexto
    # Sem dia_mes (regra antiga), segue o dia da propria data, como antes.
    assert recorrencia.avancar("2027-02-28", "mensal", None) == "2027-03-28"


def test_regra_mensal_guarda_dia_do_mes(client):
    a = criar(client)
    r = client.post(
        f"/api/atividades/{a['id']}/recorrencia",
        json={"cadencia": "mensal", "proxima_geracao": "2027-01-31"},
        auth=AUTH,
    )
    assert r.status_code == 201
    assert r.json()["dia_mes"] == 31
    b = criar(client)
    r = client.post(f"/api/atividades/{b['id']}/recorrencia", json={"cadencia": "mensal"}, auth=AUTH)
    assert r.json()["dia_mes"] == config.hoje().day
    c = criar(client)
    r = client.post(f"/api/atividades/{c['id']}/recorrencia", json={"cadencia": "semanal"}, auth=AUTH)
    assert r.json()["dia_mes"] is None


def test_geracao_mensal_usa_dia_da_regra(client):
    a = criar(client)
    regra = client.post(f"/api/atividades/{a['id']}/recorrencia", json={"cadencia": "mensal"}, auth=AUTH).json()
    hoje = config.hoje()
    with db.conectar() as conn:
        conn.execute(
            "UPDATE recorrencias SET proxima_geracao = ?, dia_mes = 31 WHERE id = ?",
            (hoje.isoformat(), regra["id"]),
        )
        conn.commit()
    assert client.post("/api/manutencao/gerar-recorrencias", auth=AUTH).json()["geradas"] == 1
    prox = date.fromisoformat(
        next(r for r in client.get("/api/recorrencias", auth=AUTH).json()["itens"] if r["id"] == regra["id"])[
            "proxima_geracao"
        ]
    )
    ano, mes = (hoje.year + (hoje.month // 12), hoje.month % 12 + 1)
    assert (prox.year, prox.month) == (ano, mes)
    assert prox.day == min(31, calendar.monthrange(ano, mes)[1])


def test_regra_ruim_nao_para_as_outras(client, log_kanban):
    hoje = config.hoje_iso()
    boa = criar(client, titulo="Boa")
    regra_boa = client.post(
        f"/api/atividades/{boa['id']}/recorrencia", json={"cadencia": "semanal", "proxima_geracao": hoje}, auth=AUTH
    ).json()
    with db.conectar() as conn:
        # Data impossivel, mas "menor" que hoje na comparacao de texto: entra no laco.
        conn.execute(
            "INSERT INTO recorrencias (titulo, agencia, cliente, cadencia, proxima_geracao, data_criacao) "
            "VALUES ('Ruim', 'boreal', 'c', 'semanal', '2020-02-30', ?)",
            (config.agora_iso(),),
        )
        conn.execute("UPDATE recorrencias SET id = 0 WHERE titulo = 'Ruim'")  # processada primeiro
        conn.commit()
    r = client.post("/api/manutencao/gerar-recorrencias", auth=AUTH)
    assert r.status_code == 200
    assert r.json()["geradas"] == 1
    board = client.get("/api/atividades", auth=AUTH).json()
    assert [x["titulo"] for x in board if x["origem"] == "recorrente"] == ["Boa"]
    assert any("recorrência 0" in reg.getMessage() and reg.exc_info for reg in log_kanban)
    regra = next(x for x in client.get("/api/recorrencias", auth=AUTH).json()["itens"] if x["id"] == regra_boa["id"])
    assert regra["proxima_geracao"] > hoje


def test_proxima_geracao_invalida_e_422(client):
    a = criar(client)
    r = client.post(
        f"/api/atividades/{a['id']}/recorrencia", json={"cadencia": "semanal", "proxima_geracao": "2026-02-30"},
        auth=AUTH,
    )
    assert r.status_code == 422
    assert r.json()["mensagem"] == "proxima_geracao: a data 2026-02-30 não existe no calendário."


def test_recorrencia_de_card_na_lixeira_e_409(client):
    a = criar(client)
    client.delete(f"/api/atividades/{a['id']}", auth=AUTH)
    r = client.post(f"/api/atividades/{a['id']}/recorrencia", json={"cadencia": "semanal"}, auth=AUTH)
    assert r.status_code == 409


def test_ocorrencia_gerada_registra_evento_do_sistema(client):
    a = criar(client)
    client.post(
        f"/api/atividades/{a['id']}/recorrencia",
        json={"cadencia": "semanal", "proxima_geracao": config.hoje_iso()},
        auth=AUTH,
    )
    client.post("/api/manutencao/gerar-recorrencias", auth=AUTH)
    ocorr = next(x for x in client.get("/api/atividades", auth=AUTH).json() if x["origem"] == "recorrente")
    evs = client.get(f"/api/atividades/{ocorr['id']}/eventos", auth=AUTH).json()
    assert [(e["tipo"], e["autor"], e["para"]) for e in evs] == [("criar", "sistema", "priorizada")]


@pytest.mark.parametrize("tem_origem", [True, False])
def test_ocorrencia_herda_prompt_atual_do_card_original(client, tem_origem):
    original = criar(client, descricao="Rotina", prompt="Versão inicial")
    rota = f"/api/atividades/{original['id']}"
    regra = client.post(
        f"{rota}/recorrencia",
        json={"cadencia": "semanal", "proxima_geracao": config.hoje_iso()},
        auth=AUTH,
    )
    assert regra.status_code == 201

    campos = {
        "prompt": "Transcreva as reuniões.\nConfira o resultado.",
        "prompt_resumo": "Rotina de transcrição",
        "prompt_goal": "Reuniões arquivadas",
        "prompt_modelos": "Modelo local",
    }
    assert client.put(rota, json=campos, auth=AUTH).status_code == 200
    assert client.patch(f"{rota}/mover", json={"estado": "finalizada"}, auth=AUTH).status_code == 200
    if not tem_origem:
        with db.conectar() as conn:
            conn.execute("UPDATE recorrencias SET origem_atividade_id = NULL WHERE id = ?", (regra.json()["id"],))
            conn.commit()

    resultado = client.post("/api/manutencao/gerar-recorrencias", auth=AUTH)
    assert resultado.json()["geradas"] == 1
    cards = client.get("/api/atividades", auth=AUTH).json()
    ocorrencia = next(card for card in cards if card["origem"] == "recorrente")
    card = client.get(f"/api/atividades/{ocorrencia['id']}", auth=AUTH).json()
    esperado = campos if tem_origem else dict.fromkeys(campos, "")
    assert {campo: card[campo] for campo in campos} == esperado
    assert card["descricao"].startswith("Rotina\n\n[recorrencia:")


def test_manutencao_periodica_registra_erro_e_segue(client, monkeypatch, log_kanban):
    chamadas = []

    def quebra(conn):
        raise RuntimeError("falha simulada")

    monkeypatch.setattr(regras, "auto_arquivar", quebra)
    monkeypatch.setattr(recorrencia, "gerar_pendentes", lambda conn: chamadas.append("recorrencia") or 0)
    main._rodar_manutencao()
    assert chamadas == ["recorrencia"]
    erros = [r for r in log_kanban if r.levelno == logging.ERROR]
    assert erros and "arquivar finalizadas antigas" in erros[0].getMessage()
    assert erros[0].exc_info is not None


# --- triagem ------------------------------------------------------------------------
# Produção usa só o histórico integral (KANBAN_CONECTOR_LEGADO=0). O Conector legado continua
# testado ligando a chave de propósito; o histórico é trocado por um leitor falso (sem rede).
def _conector_fora(*args, **kwargs):
    raise urllib.error.URLError("conexão recusada")


@pytest.fixture
def sem_historico(monkeypatch):
    monkeypatch.setattr(historico_triagem, "req", _conector_fora)
    monkeypatch.setattr(historico_triagem, "sincronizar", lambda conn, reader=None: [])


def _reuniao_conector(metodo, caminho, corpo=None):
    if "count" in caminho:
        return {"count": 1}
    return {"items": [{
        "id": "t1", "meeting_title": "Reunião: Ateliê Kiwi", "meeting_date": "2026-09-29",
        "candidates": [
            {"text": "Enviar proposta", "suggested_agency": "boreal", "suggested_due": "2026-10-05T09:00:00"},
            {"text": "Ligar", "suggested_agency": "atlas", "suggested_due": "amanhã"},
        ],
    }]}


def test_triagem_com_conector_legado_fora_do_ar_avisa_erro(client, monkeypatch, sem_historico):
    monkeypatch.setattr(triagem, "CONECTOR_ATIVO", True)
    monkeypatch.setattr(triagem, "_req", _conector_fora)
    r = client.get("/api/triagem", auth=AUTH)
    assert r.status_code == 200
    assert r.json() == {"itens": [], "erro": triagem.MSG_FORA_DO_AR}
    assert client.get("/api/triagem/contador", auth=AUTH).json() == {"contador": 0, "erro": triagem.MSG_FORA_DO_AR}


def test_triagem_com_conector_legado_no_ar_guarda_no_historico(client, monkeypatch, sem_historico):
    monkeypatch.setattr(triagem, "CONECTOR_ATIVO", True)
    monkeypatch.setattr(triagem, "_req", _reuniao_conector)
    r = client.get("/api/triagem", auth=AUTH).json()
    assert r["erro"] is None
    cands = {c["texto"]: c for c in r["itens"][0]["candidatas"]}
    assert cands["Enviar proposta"]["previsao"] == "2026-10-05"
    assert cands["Ligar"]["previsao"] is None  # data que não é data não vira prazo
    assert cands["Ligar"]["agencia"] == "atlas"
    assert all(c["acao_id"] and c["revisao"] for c in cands.values())
    # O contador agora conta reuniões pendentes guardadas no Kanban (uma), não o número do Conector.
    assert client.get("/api/triagem/contador", auth=AUTH).json() == {"contador": 1, "erro": None}


def test_historico_indisponivel_avisa_em_texto_humano(client, monkeypatch, log_kanban):
    def quebra(conn, reader=None):
        raise urllib.error.URLError("conexão recusada")

    monkeypatch.setattr(historico_triagem, "sincronizar", quebra)
    r = client.get("/api/triagem", auth=AUTH).json()
    assert r["itens"] == []
    assert "URLError" not in r["erro"] and "sugestões já guardadas" in r["erro"]
    avisos = [x for x in log_kanban if "histórico" in x.getMessage().lower()]
    assert avisos and avisos[-1].exc_info is not None


def test_aprovar_cria_card_e_recibo_no_kanban(client, monkeypatch, sem_historico):
    monkeypatch.setattr(triagem, "CONECTOR_ATIVO", True)
    monkeypatch.setattr(triagem, "_req", _reuniao_conector)
    reuniao = client.get("/api/triagem", auth=AUTH).json()["itens"][0]
    cand = next(c for c in reuniao["candidatas"] if c["texto"] == "Enviar proposta")
    monkeypatch.setattr(triagem, "CONECTOR_ATIVO", False)  # produção: sem projeção no Conector
    corpo = {"titulo_reuniao": reuniao["titulo"], "tarefas": [{
        "texto": "Enviar proposta", "agencia": "boreal", "projeto": "Rede Kiwi", "responsavel": "Dono",
        "previsao": "2026-10-05", "acao_id": cand["acao_id"], "revisao": cand["revisao"]}]}
    r = client.post(f"/api/triagem/{reuniao['triage_id']}/aprovar", json=corpo, auth=AUTH)
    assert r.status_code == 200, r.text
    res = r.json()
    assert res["estado_recibo"] == "complete" and len(res["criados"]) == 1
    card = client.get(f"/api/atividades/{res['criados'][0]}", auth=AUTH).json()
    assert (card["cliente"], card["estado"], card["origem"]) == ("Rede Kiwi", "banco", "reuniao")
    assert card["previsao_conclusao"] == "2026-10-05"
    assert card["chave_externa"] == "triagem:" + cand["acao_id"]
    # Repetir a mesma aprovação devolve o mesmo recibo e não cria outro card.
    de_novo = client.post(f"/api/triagem/{reuniao['triage_id']}/aprovar", json=corpo, auth=AUTH).json()
    assert de_novo["recibo_id"] == res["recibo_id"] and de_novo["criados"] == res["criados"]
    assert len(client.get("/api/atividades", auth=AUTH).json()) == 1


def test_aprovar_acao_que_nao_esta_na_triagem_e_409_sem_card(client, sem_historico):
    r = client.post(
        "/api/triagem/t1/aprovar",
        json={"titulo_reuniao": "R", "tarefas": [{"texto": "x", "projeto": "P", "responsavel": "Dono"}]},
        auth=AUTH,
    )
    assert r.status_code == 409
    assert r.json()["erro"] == "revisao_mudou"
    assert client.get("/api/atividades", auth=AUTH).json() == []


def test_baixa_no_todoist_so_com_conector_legado(client, monkeypatch):
    chamadas = []
    monkeypatch.setattr(triagem, "_req", lambda m, c, corpo=None: chamadas.append((c, corpo)) or {"ok": True})
    a = criar(client, descricao="Veio da triagem.\n[todoist:987]")
    client.patch(f"/api/atividades/{a['id']}/mover", json={"estado": "finalizada"}, auth=AUTH)
    assert chamadas == []  # produção: Todoist desligado, nada sai do Kanban
    monkeypatch.setattr(triagem, "CONECTOR_ATIVO", True)
    b = criar(client, descricao="Veio da triagem.\n[todoist:988]")
    client.patch(f"/api/atividades/{b['id']}/mover", json={"estado": "finalizada"}, auth=AUTH)
    assert chamadas == [("/api/todoist/complete", {"user": "dono", "todoist_id": "988"})]


def test_baixa_no_todoist_tambem_ao_finalizar_em_lote(client, monkeypatch):
    chamadas = []
    monkeypatch.setattr(triagem, "CONECTOR_ATIVO", True)
    monkeypatch.setattr(triagem, "_req", lambda m, c, corpo=None: chamadas.append(corpo) or {"ok": True})
    a = criar(client, descricao="[todoist:111]")
    b = criar(client, descricao="sem vinculo")
    r = client.post(
        "/api/atividades/lote", json={"ids": [a["id"], b["id"]], "acao": "mover", "estado": "finalizada"}, auth=AUTH
    )
    assert r.json()["ok"] == [a["id"], b["id"]]
    assert chamadas == [{"user": "dono", "todoist_id": "111"}]


def _leitor_falso(docs):
    """Catálogo com reuniões; `docs` mapeia id para o documento (ou uma exceção a lançar)."""
    def ler(caminho):
        if caminho.startswith("/meetings?"):
            if "kind=transcript" in caminho:
                return {"items": [{"id": i, "status": "complete"} for i in docs], "next_offset": None}
            return {"items": [], "next_offset": None}
        ident = caminho.split("/meetings/")[1].split("?")[0]
        alvo = docs[ident]
        if isinstance(alvo, Exception):
            raise alvo
        return alvo
    return ler


def _doc(ident, texto):
    return {"id": ident, "title": "Reunião " + ident, "date": "2026-11-01", "scope": "nao_classificado",
            "kind": "transcript", "status": "complete", "source": "voz_local", "text": texto,
            "total_characters": len(texto), "sha256": historico_triagem.hash_text(texto), "next_offset": None}


def test_uma_reuniao_com_problema_nao_para_a_fila(client, log_kanban):
    ruim = _doc("r1", "abc")
    ruim["total_characters"] = 99  # leitura incompleta
    leitor = _leitor_falso({"r1": ruim, "r2": ValueError("quebrou"), "r3": _doc("r3", "Vou enviar a proposta amanhã.")})
    with db.conectar() as conn:
        falhas = historico_triagem.sincronizar(conn, reader=leitor)
        guardados = [r["id"] for r in conn.execute("SELECT id FROM triagem_documentos")]
    assert sorted(f["id"] for f in falhas) == ["r1", "r2"]
    assert "r3" in guardados and "r1" not in guardados
    assert any("r2" in x.getMessage() and x.exc_info for x in log_kanban)


def test_status_da_sincronizacao_conta_as_falhas(client, monkeypatch):
    monkeypatch.setattr(historico_triagem, "sincronizar", lambda conn, reader=None: [{"id": "r9", "motivo": "ValueError"}])
    st = triagem.sincronizar_automatico()
    assert st["falhas"] == 1 and st["falhas_ids"] == ["r9"] and st["erro"] is None

    def quebra(conn, reader=None):
        raise urllib.error.URLError("recusada")

    monkeypatch.setattr(historico_triagem, "sincronizar", quebra)
    st = triagem.sincronizar_automatico()
    assert st["erro"] == triagem.MSG_HISTORICO and st["erro_tipo"] == "URLError"
    assert st["ultimo_sucesso"]  # o último sucesso anterior continua registrado


def test_subida_nao_espera_a_rede_das_reunioes(monkeypatch):
    import time
    from fastapi.testclient import TestClient

    chamadas = []
    monkeypatch.setattr(triagem, "sincronizar_automatico", lambda: chamadas.append(1) or time.sleep(3))
    inicio = time.monotonic()
    with TestClient(main.app) as c:
        assert c.get("/health").status_code == 200
    assert time.monotonic() - inicio < 1.5
    assert chamadas == []  # a primeira leitura fica para o laço de fundo


def test_contador_da_triagem_nao_faz_rede(client, monkeypatch):
    def nao_pode(conn, reader=None):
        raise AssertionError("o contador não deve ler o histórico pela rede")

    monkeypatch.setattr(historico_triagem, "sincronizar", nao_pode)
    assert client.get("/api/triagem/contador", auth=AUTH).json() == {"contador": 0, "erro": None}
