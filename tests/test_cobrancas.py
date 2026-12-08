"""Uma cobrança mantém comentário, check-in e recibo na mesma transação."""
from concurrent.futures import ThreadPoolExecutor

from ajuda import AUTH, criar
from app import config, db, regras


def delegada(client):
    card = criar(client)
    url = f"/api/atividades/{card['id']}"
    assert client.post(url + "/delegar", auth=AUTH, json={
        "responsavel": regras.RESPONSAVEIS[0], "data_checkin": "2026-10-01",
    }).status_code == 200
    return card["id"], url


def test_repetir_cobranca_preserva_comentario_e_edicao_posterior(client, monkeypatch):
    monkeypatch.setenv("KANBAN_DIAS_CHECKIN", "5")
    ident, url = delegada(client)
    inicio = client.get(url, auth=AUTH).json()["comentarios"]
    chave = {"chave": "pedido-um"}
    primeiro = client.post(url + "/cobrancas", auth=AUTH, json=chave)
    assert primeiro.status_code == 200 and primeiro.json()["data_checkin"] == config.data_futura_iso(5)
    assert client.put(url, auth=AUTH, json={"data_checkin": "2027-01-12"}).status_code == 200
    assert client.post(url + "/cobrancas", auth=AUTH, json=chave).json() == primeiro.json()
    atual = client.get(url, auth=AUTH).json()
    assert atual["data_checkin"] == "2027-01-12" and len(atual["comentarios"]) == len(inicio) + 1
    outra = client.post(url + "/cobrancas", auth=AUTH, json={"chave": "pedido-dois"}).json()
    assert outra["comentario_id"] != primeiro.json()["comentario_id"]


def test_falha_no_checkin_desfaz_comentario_e_permite_repetir(client, monkeypatch):
    ident, url = delegada(client)
    inicio = client.get(url, auth=AUTH).json()["comentarios"]
    chave = {"chave": "tentativa"}

    def interromper(*args):
        raise regras.ErroRegra("simulacao", "Interrupção de teste", 503)
    with monkeypatch.context() as m:
        m.setattr(regras, "_editar", interromper)
        assert client.post(url + "/cobrancas", auth=AUTH, json=chave).status_code == 503
    antes = client.get(url, auth=AUTH).json()
    assert antes["comentarios"] == inicio and antes["data_checkin"] == "2026-10-01"
    assert client.post(url + "/cobrancas", auth=AUTH, json=chave).status_code == 200
    assert len(client.get(url, auth=AUTH).json()["comentarios"]) == len(inicio) + 1


def test_duas_requisicoes_simultaneas_compartilham_recibo(client):
    ident, url = delegada(client)
    inicio = client.get(url, auth=AUTH).json()["comentarios"]

    def registrar(_):
        with db.conectar() as conn:
            return regras.registrar_cobranca(conn, ident, "mesma-chave", "dono")
    with ThreadPoolExecutor(max_workers=2) as pool:
        a, b = pool.map(registrar, range(2))
    assert a == b and len(client.get(url, auth=AUTH).json()["comentarios"]) == len(inicio) + 1


def test_cobrar_card_fora_de_delegadas_preserva_o_card(client):
    card = criar(client)
    url = f"/api/atividades/{card['id']}"
    assert client.post(url + "/cobrancas", auth=AUTH, json={"chave": "pedido"}).status_code == 409
    assert not client.get(url, auth=AUTH).json()["comentarios"]
