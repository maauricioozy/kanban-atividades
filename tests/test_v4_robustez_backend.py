"""B12 (erro genérico em JSON e banco ocupado), B13 (/health) e B18 (id por requisição)."""
import logging
import sqlite3

import pytest

from ajuda import AUTH
from app import historico_triagem, main, triagem


class _Coletor(logging.Handler):
    def __init__(self):
        super().__init__()
        self.registros = []

    def emit(self, record):
        self.registros.append(record)


@pytest.fixture
def registros():
    coletor = _Coletor()
    logger = logging.getLogger("kanban")
    logger.addHandler(coletor)
    try:
        yield coletor.registros
    finally:
        logger.removeHandler(coletor)


def test_erro_nao_tratado_vira_json_com_id(client, monkeypatch, registros):
    def quebra():
        raise RuntimeError("falha interna de teste")

    monkeypatch.setattr(triagem, "estado_integracao", quebra)
    r = client.get("/api/triagem/status", auth=AUTH)
    assert r.status_code == 500
    corpo = r.json()
    assert corpo["erro"] == "interno" and corpo["req_id"] == r.headers["x-request-id"]
    assert corpo["req_id"] in corpo["mensagem"]
    assert "falha interna de teste" not in r.text  # detalhe só no log
    erro = [x for x in registros if x.levelno == logging.ERROR][-1]
    assert erro.req_id == corpo["req_id"] and erro.exc_info


def test_leitura_com_banco_ocupado_repete(client, monkeypatch):
    chamadas = []

    def as_vezes():
        chamadas.append(1)
        if len(chamadas) < 3:
            raise sqlite3.OperationalError("database is locked")
        return {"ok": "voltou"}

    monkeypatch.setattr(triagem, "estado_integracao", as_vezes)
    r = client.get("/api/triagem/status", auth=AUTH)
    assert r.status_code == 200 and r.json() == {"ok": "voltou"} and len(chamadas) == 3


def test_leitura_que_segue_ocupada_da_503(client, monkeypatch):
    def sempre():
        raise sqlite3.OperationalError("database is locked")

    monkeypatch.setattr(triagem, "estado_integracao", sempre)
    r = client.get("/api/triagem/status", auth=AUTH)
    assert r.status_code == 503 and r.json()["erro"] == "banco_ocupado" and r.headers["retry-after"] == "2"


def test_escrita_com_banco_ocupado_nao_repete(client, monkeypatch):
    chamadas = []

    def ocupado(conn, texto, agencia, cliente):
        chamadas.append(1)
        raise sqlite3.OperationalError("database is locked")

    monkeypatch.setattr(historico_triagem, "duplicatas", ocupado)
    r = client.post("/api/triagem-duplicatas", json={"texto": "x", "agencia": "boreal", "projeto": "y"}, auth=AUTH)
    assert r.status_code == 503 and len(chamadas) == 1  # nunca grava duas vezes


def test_id_da_requisicao_volta_no_cabecalho(client):
    r = client.get("/health")
    assert len(r.headers["x-request-id"]) == 12
    proprio = client.get("/health", headers={"X-Request-Id": "agente-abc-123"})
    assert proprio.headers["x-request-id"] == "agente-abc-123"
    ruim = client.get("/health", headers={"X-Request-Id": "x y\nz"})
    assert ruim.headers["x-request-id"] != "x y\nz"


def test_erro_de_regra_continua_no_formato_antigo(client):
    r = client.get("/api/atividades/999999", auth=AUTH)
    assert r.status_code == 404 and "erro" in r.json() and "req_id" not in r.json()


def test_health_avisa_reunioes_sem_leitura(client, monkeypatch):
    monkeypatch.setenv("KANBAN_HISTORICO_URL", "http://historico.invalid")
    h = client.get("/health").json()
    assert h["ok"] is True and h["banco"] is True and h["laco"]["rodando"] is True
    assert any("Reuniões" in a for a in h["avisos"])


def test_health_com_leitura_recente_e_falhas(client, monkeypatch):
    monkeypatch.setattr(historico_triagem, "sincronizar", lambda conn, reader=None: [{"id": "r1"}])
    triagem.sincronizar_automatico()
    h = client.get("/health").json()
    assert h["reunioes"]["falhas"] == 1 and h["reunioes"]["ultimo_sucesso"]
    assert not any("sem leitura" in a for a in h["avisos"])
    assert any("ficaram fora" in a for a in h["avisos"])


def test_health_503_quando_o_laco_para(client, monkeypatch):
    class Parada:
        def done(self):
            return True

    monkeypatch.setitem(main.LACO, "tarefa", Parada())
    r = client.get("/health")
    assert r.status_code == 503 and r.json()["ok"] is False and r.json()["laco"]["rodando"] is False


def test_health_503_quando_o_banco_falha(client, monkeypatch):
    from contextlib import contextmanager

    @contextmanager
    def quebrado():
        raise sqlite3.OperationalError("unable to open database file")
        yield

    monkeypatch.setattr(main.db, "conectar", quebrado)
    r = client.get("/health")
    assert r.status_code == 503 and r.json()["banco"] is False
