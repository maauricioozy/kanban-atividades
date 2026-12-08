"""Trava de 3 em execução (v4, Fase 1): o backend é a fonte da verdade.

Cobre os quatro pontos de entrada (criar, mover, lote, restaurar), a troca atômica,
o desfazer, o dado legado acima do teto, a corrida entre duas requisições, o 409
estruturado, o token de agente e a garantia de que recorrência e triagem não criam
card em execução. Os testes antigos do teto vivem em test_api.py e test_v3_cards.py.
"""
import importlib.util
import threading
import time
from pathlib import Path

import pytest

from ajuda import AUTH, criar
from app import db, recorrencia, regras, tokens
from app.models import MoverPayload

RAIZ = Path(__file__).resolve().parent.parent


def _mover(client, i, estado, **kw):
    return client.patch(f"/api/atividades/{i}/mover", json={"estado": estado, **kw}, auth=AUTH)


def _encher(client, n=3):
    ids = []
    for k in range(n):
        a = criar(client, titulo=f"Ocupa {k}")
        assert _mover(client, a["id"], "em_execucao").status_code == 200
        ids.append(a["id"])
    return ids


def _em_execucao(client):
    return [a["id"] for a in client.get("/api/atividades?estado=em_execucao", auth=AUTH).json()]


def _estado(client, i):
    return client.get(f"/api/atividades/{i}", auth=AUTH).json()["estado"]


# --- config e 409 estruturado -------------------------------------------------------
def test_config_devolve_limite_tres(client):
    assert client.get("/api/config", auth=AUTH).json()["wip_limit"] == 3


def test_409_estruturado_lista_quem_ocupa(client):
    ocupam = _encher(client)
    quarto = criar(client, titulo="Quarto")
    r = _mover(client, quarto["id"], "em_execucao")
    assert r.status_code == 409
    corpo = r.json()
    assert corpo["erro"] == "wip"
    assert corpo["codigo"] == "wip_cheio"
    assert (corpo["atual"], corpo["limite"]) == (3, 3)
    assert [o["id"] for o in corpo["ocupantes"]] == ocupam
    assert {"id", "titulo", "agencia", "cliente", "prioridade"} <= set(corpo["ocupantes"][0])
    # Mensagem que um agente entende sem tela: motivo, quem ocupa e como trocar.
    assert corpo["mensagem"].startswith("Limite de trabalho em execução atingido (3/3)")
    assert f"#{ocupam[0]}" in corpo["mensagem"]
    assert "trocar_com" in corpo["mensagem"]
    assert _estado(client, quarto["id"]) == "banco"


# --- os quatro pontos de entrada ----------------------------------------------------
def test_criar_direto_em_execucao_respeita_o_teto(client):
    for _ in range(3):
        criar(client, estado="em_execucao")
    r = client.post(
        "/api/atividades",
        json={"titulo": "Quarto", "agencia": "boreal", "cliente": "interno",
              "previsao_conclusao": "2026-12-31", "estado": "em_execucao"},
        auth=AUTH,
    )
    assert r.status_code == 409
    assert r.json()["codigo"] == "wip_cheio"
    assert len(_em_execucao(client)) == 3
    # Nada ficou gravado pela tentativa recusada.
    assert not [a for a in client.get("/api/atividades", auth=AUTH).json() if a["titulo"] == "Quarto"]


def test_confirmar_wip_nao_fura_o_teto(client):
    _encher(client)
    quarto = criar(client)
    r = _mover(client, quarto["id"], "em_execucao", confirmar_wip=True)
    assert r.status_code == 409
    assert len(_em_execucao(client)) == 3


def test_reordenar_dentro_da_coluna_cheia_e_permitido(client):
    ids = _encher(client)
    r = _mover(client, ids[2], "em_execucao", ids_coluna=list(reversed(ids)))
    assert r.status_code == 200
    ordem = [a["id"] for a in sorted(
        client.get("/api/atividades?estado=em_execucao", auth=AUTH).json(), key=lambda a: a["ordem"])]
    assert ordem == list(reversed(ids))


def test_lote_para_em_execucao_respeita_teto_por_id(client):
    _encher(client, 2)
    ids = [criar(client, titulo=f"L{n}")["id"] for n in range(3)]
    corpo = client.post("/api/atividades/lote", json={"ids": ids, "acao": "mover", "estado": "em_execucao"},
                        auth=AUTH).json()
    assert corpo["ok"] == ids[:1]
    assert [f["id"] for f in corpo["falhas"]] == ids[1:]
    assert corpo["falhas"][0]["motivo"].startswith("Limite de trabalho em execução atingido (3/3)")
    assert len(_em_execucao(client)) == 3


def test_restaurar_com_coluna_cheia_cai_em_priorizadas_com_aviso(client):
    a = criar(client, titulo="Estava executando")
    _mover(client, a["id"], "em_execucao")
    client.delete(f"/api/atividades/{a['id']}", auth=AUTH)
    _encher(client)
    r = client.post(f"/api/atividades/{a['id']}/restaurar", auth=AUTH)
    assert r.status_code == 200
    corpo = r.json()
    assert corpo["estado"] == "priorizada"
    assert "Em execução estava cheia (3 de 3)" in corpo["aviso"]
    card = client.get(f"/api/atividades/{a['id']}", auth=AUTH).json()
    assert card["comentarios"][-1]["texto"].startswith("Restaurada da lixeira para Priorizadas.")
    assert len(_em_execucao(client)) == 3


# --- troca atômica ------------------------------------------------------------------
def test_troca_atomica_entra_um_sai_outro(client):
    ids = _encher(client)
    novo = criar(client, titulo="Urgente")
    _mover(client, novo["id"], "priorizada")
    r = _mover(client, novo["id"], "em_execucao", trocar_com=ids[1], destino_do_outro="priorizada")
    assert r.status_code == 200, r.text
    assert r.json()["estado"] == "em_execucao"
    assert _estado(client, ids[1]) == "priorizada"
    assert sorted(_em_execucao(client)) == sorted([ids[0], ids[2], novo["id"]])
    saiu = client.get(f"/api/atividades/{ids[1]}", auth=AUTH).json()
    entrou = client.get(f"/api/atividades/{novo['id']}", auth=AUTH).json()
    assert saiu["comentarios"][-1]["texto"] == f"Saiu de Em execução para dar a vaga ao card #{novo['id']}."
    assert entrou["comentarios"][-1]["texto"] == f"Entrou em execução no lugar do card #{ids[1]}."


def test_troca_para_finalizada_conclui_o_outro(client):
    ids = _encher(client)
    novo = criar(client)
    r = _mover(client, novo["id"], "em_execucao", trocar_com=ids[0], destino_do_outro="finalizada")
    assert r.status_code == 200
    saiu = client.get(f"/api/atividades/{ids[0]}", auth=AUTH).json()
    assert saiu["estado"] == "finalizada"
    assert saiu["data_conclusao"]


def test_troca_para_travada_usa_os_campos_de_bloqueio(client):
    ids = _encher(client)
    novo = criar(client)
    r = _mover(client, novo["id"], "em_execucao", trocar_com=ids[0], destino_do_outro="travada",
               motivo_bloqueio="Esperando o cliente", condicao_desbloqueio="Cliente responder",
               data_revisao="2026-12-01")
    assert r.status_code == 200, r.text
    saiu = client.get(f"/api/atividades/{ids[0]}", auth=AUTH).json()
    assert (saiu["estado"], saiu["motivo_bloqueio"], saiu["data_revisao"]) == (
        "travada", "Esperando o cliente", "2026-12-01")


def test_troca_que_falha_nao_deixa_nada_pela_metade(client):
    ids = _encher(client)
    novo = criar(client)
    r = _mover(client, novo["id"], "em_execucao", trocar_com=ids[0], destino_do_outro="travada")
    assert r.status_code == 422
    assert r.json()["erro"] == "bloqueio"
    assert _estado(client, ids[0]) == "em_execucao"
    assert _estado(client, novo["id"]) == "banco"


@pytest.mark.parametrize("extra, status", [
    ({"destino_do_outro": "priorizada"}, 409),       # trocar_com com card fora de execução
    ({}, 422),                                         # sem destino_do_outro
])
def test_troca_invalida_explica(client, extra, status):
    _encher(client)
    fora = criar(client)
    novo = criar(client)
    r = _mover(client, novo["id"], "em_execucao", trocar_com=fora["id"], **extra)
    if not extra:
        ids = _em_execucao(client)
        r = _mover(client, novo["id"], "em_execucao", trocar_com=ids[0])
    assert r.status_code == status
    assert r.json()["erro"] == "troca_invalida"
    assert _estado(client, novo["id"]) == "banco"
    assert len(_em_execucao(client)) == 3


def test_troca_so_vale_para_entrar_em_execucao(client):
    ids = _encher(client)
    novo = criar(client)
    r = _mover(client, novo["id"], "priorizada", trocar_com=ids[0], destino_do_outro="banco")
    assert r.status_code == 422
    assert r.json()["erro"] == "troca_invalida"


# --- desfazer -----------------------------------------------------------------------
def test_desfazer_conclusao_com_vaga_ocupada_volta_para_priorizadas(client):
    a = criar(client, titulo="Concluí sem querer")
    _mover(client, a["id"], "em_execucao")
    _mover(client, a["id"], "finalizada")
    _encher(client)
    r = _mover(client, a["id"], "em_execucao", desfazer=True)
    assert r.status_code == 200
    corpo = r.json()
    assert corpo["estado"] == "priorizada"
    assert corpo["data_conclusao"] is None
    assert "cheia (3 de 3)" in corpo["aviso"]
    assert len(_em_execucao(client)) == 3


def test_desfazer_com_vaga_livre_volta_para_execucao(client):
    a = criar(client)
    _mover(client, a["id"], "em_execucao")
    _mover(client, a["id"], "finalizada")
    r = _mover(client, a["id"], "em_execucao", desfazer=True)
    assert r.status_code == 200
    assert r.json()["estado"] == "em_execucao"
    assert "aviso" not in r.json()


# --- dado legado acima do teto ------------------------------------------------------
def test_legado_acima_do_teto_nao_move_nada_e_bloqueia_entradas(client):
    ids = [criar(client, titulo=f"Legado {k}")["id"] for k in range(5)]
    with db.conectar() as conn:
        conn.executemany("UPDATE atividades SET estado='em_execucao' WHERE id = ?", [(i,) for i in ids])
        conn.commit()
    novo = criar(client)
    r = _mover(client, novo["id"], "em_execucao")
    assert r.status_code == 409
    assert (r.json()["atual"], r.json()["limite"]) == (5, 3)
    assert "(5/3)" in r.json()["mensagem"]
    # A troca mantém 5: também é recusada até o Dono baixar a coluna.
    assert _mover(client, novo["id"], "em_execucao", trocar_com=ids[0],
                  destino_do_outro="priorizada").status_code == 409
    assert len(_em_execucao(client)) == 5
    # Sair continua livre; só entra quando sobrar vaga de verdade.
    for i in ids[:2]:
        assert _mover(client, i, "priorizada").status_code == 200
    assert _mover(client, novo["id"], "em_execucao").status_code == 409
    assert _mover(client, ids[2], "finalizada").status_code == 200
    assert _mover(client, novo["id"], "em_execucao").status_code == 200
    assert len(_em_execucao(client)) == 3


# --- corrida ------------------------------------------------------------------------
def _lento(monkeypatch, nome):
    original = getattr(regras, nome)

    def devagar(*a, **kw):
        r = original(*a, **kw)
        time.sleep(0.3)
        return r

    monkeypatch.setattr(regras, nome, devagar)


def _em_paralelo(*funcoes):
    barreira = threading.Barrier(len(funcoes))
    resultados = [None] * len(funcoes)

    def rodar(k, f):
        barreira.wait()
        try:
            resultados[k] = f()
        except Exception as e:  # noqa: BLE001
            resultados[k] = e

    ts = [threading.Thread(target=rodar, args=(k, f)) for k, f in enumerate(funcoes)]
    for t in ts:
        t.start()
    for t in ts:
        t.join(20)
    return resultados


def test_corrida_duas_requisicoes_nao_furam_o_teto(client, monkeypatch):
    _encher(client, 2)
    x, y = criar(client)["id"], criar(client)["id"]
    # Atrasa a leitura da contagem: sem a trava, as duas leriam "2" e gravariam.
    _lento(monkeypatch, "ocupantes_execucao")

    def mover(i):
        with db.conectar() as conn:
            return regras.mover_atividade(conn, i, MoverPayload(estado="em_execucao"), "dono")

    r = _em_paralelo(lambda: mover(x), lambda: mover(y))
    assert sum(isinstance(v, dict) for v in r) == 1
    assert sum(isinstance(v, regras.ErroWIP) for v in r) == 1
    assert len(_em_execucao(client)) == 3


def test_corrida_na_criacao_nao_repete_ordem(client, monkeypatch):
    _lento(monkeypatch, "proxima_ordem")

    def novo(k):
        with db.conectar() as conn:
            return regras._inserir(conn, {"titulo": f"C{k}", "agencia": "boreal", "cliente": "interno",
                                          "previsao_conclusao": "2026-12-31"}, "dono")

    r = _em_paralelo(lambda: novo(1), lambda: novo(2))
    assert all(isinstance(v, dict) for v in r), r
    assert r[0]["ordem"] != r[1]["ordem"]


# --- token de agente ----------------------------------------------------------------
def test_token_de_agente_recebe_o_mesmo_409(client):
    _encher(client)
    with db.conectar() as conn:
        token = tokens.criar(conn, "Agente")
    h = {"Authorization": f"Bearer {token}"}
    novo = criar(client)
    r = client.patch(f"/api/atividades/{novo['id']}/mover", json={"estado": "em_execucao"}, headers=h)
    assert r.status_code == 409
    assert r.json()["codigo"] == "wip_cheio"
    ocupa = r.json()["ocupantes"][0]["id"]
    r = client.patch(f"/api/atividades/{novo['id']}/mover", headers=h,
                     json={"estado": "em_execucao", "trocar_com": ocupa, "destino_do_outro": "priorizada"})
    assert r.status_code == 200
    eventos = client.get(f"/api/atividades/{novo['id']}/eventos", auth=AUTH).json()
    assert eventos[0]["autor"] == "token:Agente"


def test_adaptador_respeita_o_teto(client, tmp_path):
    """Um consumidor externo também recebe o limite pelo contrato HTTP."""
    with db.conectar() as conn:
        token = tokens.criar(conn, "Adaptador")
    ids = [criar(client)["id"] for _ in range(4)]
    for indice, ident in enumerate(ids):
        resposta = client.patch(f"/api/atividades/{ident}/mover",
                                headers={"Authorization": f"Bearer {token}"},
                                json={"estado": "em_execucao"})
        assert resposta.status_code == (200 if indice < 3 else 409)
    assert _estado(client, ids[3]) == "banco"


# --- quem não entra em execução -----------------------------------------------------
def test_recorrencia_gera_em_priorizadas_mesmo_com_execucao_cheia(client):
    ids = _encher(client)
    with db.conectar() as conn:
        recorrencia.criar_regra(conn, ids[0], "semanal")
        conn.execute("UPDATE recorrencias SET proxima_geracao = '2020-01-01'")
        conn.commit()
        assert recorrencia.gerar_pendentes(conn) == 1
    novos = [a for a in client.get("/api/atividades", auth=AUTH).json() if a["origem"] == "recorrente"]
    assert [a["estado"] for a in novos] == ["priorizada"]
    assert len(_em_execucao(client)) == 3


def test_criacao_interna_nasce_fora_de_execucao(client):
    with db.conectar() as conn:
        card = regras.criar_interna(conn, titulo="Interno", agencia="boreal", cliente="interno")
    assert card["estado"] == "banco"


@pytest.mark.parametrize("modulo", ["app/triagem.py", "app/triagem_recibos.py", "app/recorrencia.py"])
def test_triagem_e_recorrencia_nao_citam_em_execucao(modulo):
    # Garantia estática: se alguém passar a criar card em execução por aqui, este teste avisa.
    assert "em_execucao" not in (RAIZ / modulo).read_text(encoding="utf-8")


def test_delegar_e_devolver_nao_entram_em_execucao(client):
    _encher(client)
    a = criar(client)
    assert client.post(f"/api/atividades/{a['id']}/delegar", json={"responsavel": "Nira"}, auth=AUTH).status_code == 200
    r = client.post(f"/api/atividades/{a['id']}/devolver", json={"destino": "em_execucao"}, auth=AUTH)
    assert r.status_code in (200, 422)
    assert _estado(client, a["id"]) != "em_execucao"
    assert len(_em_execucao(client)) == 3


# --- B9: reordenar valida a coluna ---------------------------------------------------
def test_reordenar_recusa_card_de_outra_coluna_e_registra_evento(client):
    a, b = criar(client)["id"], criar(client)["id"]
    fora = criar(client)["id"]
    _mover(client, fora, "priorizada")
    r = client.post("/api/atividades/reordenar", json={"estado": "banco", "ids": [fora, a]}, auth=AUTH)
    assert r.status_code == 409
    assert r.json()["erro"] == "coluna_mudou"
    r = client.post("/api/atividades/reordenar", json={"estado": "banco", "ids": [b, a]}, auth=AUTH)
    assert r.status_code == 200
    ev = client.get(f"/api/atividades/{b}/eventos", auth=AUTH).json()[0]
    assert (ev["tipo"], ev["campo"], ev["para"]) == ("reordenar", "ordem", "0")
