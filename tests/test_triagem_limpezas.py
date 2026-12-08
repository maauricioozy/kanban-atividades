"""Regressão HTTP da limpeza confirmada e reversível da Triagem."""

import pytest

from ajuda import AUTH, criar
from app import db, historico_triagem, triagem
from test_tokens_autor import _bearer, _token
from test_v4_triagem_historico import RESUMO, Leitor, _aprovar, _doc, _sync


LIMPEZAS = "/api/triagem-limpezas"
DECISOES = "/api/triagem-descartadas"
SEM_ACOES = "Foram apresentados os indicadores do período."


@pytest.fixture(autouse=True)
def somente_historico_local(monkeypatch):
    monkeypatch.setattr(triagem, "CONECTOR_ATIVO", False)
    monkeypatch.setattr(triagem, "sincronizar_automatico", lambda: None)


def _ler(client, caminho):
    resposta = client.get(caminho, auth=AUTH)
    assert resposta.status_code == 200, resposta.text
    return resposta.json()


def _fila(client):
    return _ler(client, "/api/triagem?sincronizar=0")["itens"]


def _limpar(client, assinatura):
    resposta = client.post(LIMPEZAS, json={"assinatura": assinatura}, auth=AUTH)
    assert resposta.status_code == 200, resposta.text
    return resposta.json()


def _ids(itens):
    return {sugestao["acao_id"] for reuniao in itens for sugestao in reuniao["candidatas"]}


def test_limpeza_das_tres_filas_recuperavel_em_decisoes_com_fila_vazia(client):
    fonte = _doc("fonte", SEM_ACOES, kind="transcript")
    _sync(Leitor({"atual": _doc("atual"), "fonte": fonte}))
    resumo_legado = _doc("legado", "Próximos passos:\n- Preparar a pauta antiga\n")
    with db.conectar() as conn:
        historico_triagem.ingerir(
            conn,
            dict(resumo_legado, source="conector"),
            candidates=historico_triagem.extrair(resumo_legado),
        )

    fila_original = _fila(client)
    assert {r["fila"] for r in fila_original} == {"atuais", "sem_extracao", "legado"}
    previa = _ler(client, f"{LIMPEZAS}/previa")
    assert previa["assinatura"]
    assert previa["reunioes"] == 3
    assert previa["sugestoes"] == 3
    assert previa["filas"] == {"atuais": 1, "sem_extracao": 1, "legado": 1}
    assert _fila(client) == fila_original
    assert _ler(client, f"{LIMPEZAS}/previa")["assinatura"] == previa["assinatura"]

    limpeza = _limpar(client, previa["assinatura"])
    assert limpeza["reunioes"] == 3
    assert limpeza["sugestoes"] == 3
    assert limpeza["fontes"] == 1
    assert _fila(client) == []
    assert _ler(client, "/api/triagem/documentos/fonte")["text"] == SEM_ACOES
    assert _ler(client, f"{LIMPEZAS}/previa")["reunioes"] == 0

    lotes = _ler(client, DECISOES)["limpezas"]
    assert [lote["lote_id"] for lote in lotes] == [limpeza["lote_id"]]
    resposta = client.post(f"{LIMPEZAS}/{lotes[0]['lote_id']}/restaurar", auth=AUTH)
    assert resposta.status_code == 200, resposta.text
    assert resposta.json()["ok"] is True
    assert _fila(client) == fila_original
    assert _ler(client, DECISOES)["limpezas"] == []


@pytest.mark.parametrize("mudanca", ["revisao", "revisao_fonte", "reuniao_nova"])
def test_limpeza_recusa_previa_desatualizada_sem_descartar_nada(client, mudanca):
    _sync(Leitor({"atual": _doc("atual"), "fonte": _doc("fonte", SEM_ACOES)}))
    previa = _ler(client, f"{LIMPEZAS}/previa")
    if mudanca == "revisao":
        doc = _doc("atual", RESUMO + "\nAtualização de contexto.", updated_at="2026-11-06T10:00:00Z")
    elif mudanca == "revisao_fonte":
        doc = _doc("fonte", SEM_ACOES + " A revisão prossegue.", updated_at="2026-11-06T10:00:00Z")
    else:
        doc = _doc("outra")
    _sync(Leitor({doc["id"]: doc}))
    fila_atualizada = _fila(client)
    decisoes_anteriores = _ler(client, DECISOES)
    assert _ler(client, f"{LIMPEZAS}/previa")["assinatura"] != previa["assinatura"]

    resposta = client.post(LIMPEZAS, json={"assinatura": previa["assinatura"]}, auth=AUTH)
    assert resposta.status_code == 409, resposta.text
    assert _fila(client) == fila_atualizada
    assert _ler(client, DECISOES) == decisoes_anteriores


def test_limpeza_exige_assinatura_da_previa(client):
    _sync(Leitor({"atual": _doc("atual")}))
    fila_original = _fila(client)
    for dados in ({}, {"assinatura": ""}):
        resposta = client.post(LIMPEZAS, json=dados, auth=AUTH)
        assert resposta.status_code in (409, 422), resposta.text
    assert _fila(client) == fila_original
    assert _ler(client, DECISOES)["limpezas"] == []


def test_limpeza_esconde_transcricao_agrupada_com_resumo_e_restauracao_reagrupa(client):
    base = "meet_0123456789abcdef01234567"
    resumo = _doc(base + "_s", source="google_meet")
    transcricao = _doc(base + "_t", SEM_ACOES, kind="transcript", source="google_meet")
    with db.conectar() as conn:
        historico_triagem.ingerir(conn, resumo, meeting="resumo")
        historico_triagem.ingerir(conn, transcricao, meeting="transcricao")
    fila_original = _fila(client)
    assert len(fila_original) == 1
    assert {d["id"] for d in fila_original[0]["documentos"]} == {resumo["id"], transcricao["id"]}

    previa = _ler(client, f"{LIMPEZAS}/previa")
    assert previa["reunioes"] == 1
    limpeza = _limpar(client, previa["assinatura"])
    assert _fila(client) == []
    resposta = client.post(f"{LIMPEZAS}/{limpeza['lote_id']}/restaurar", auth=AUTH)
    assert resposta.status_code == 200, resposta.text
    assert _fila(client) == fila_original


def test_desfazer_preserva_acoes_posteriores_e_cards_existentes(client):
    tarefas_extras = "- Conferir o contrato assinado\n- Agendar a apresentação de resultados\n"
    resumo = RESUMO.replace("\nDetalhes", f"{tarefas_extras}\nDetalhes")
    _sync(Leitor({"antiga": _doc("antiga", resumo)}))
    reuniao = _fila(client)[0]
    aprovada, restauravel, descartada_depois, aprovada_depois = reuniao["candidatas"]
    resposta = _aprovar(client, reuniao, aprovada)
    assert resposta.status_code == 200, resposta.text
    card_existente_id = resposta.json()["criados"][0]
    card_independente_id = criar(client)["id"]
    previa = _ler(client, f"{LIMPEZAS}/previa")
    assert previa["sugestoes"] == 3
    limpeza = _limpar(client, previa["assinatura"])
    assert _fila(client) == []

    for sugestao in (descartada_depois, aprovada_depois):
        resposta = client.post(f"/api/triagem-acoes/{sugestao['acao_id']}/restaurar", auth=AUTH)
        assert resposta.status_code == 200, resposta.text

    confirmacao = client.post(
        f"/api/triagem-acoes/{descartada_depois['acao_id']}/descartar",
        json={"revisao": descartada_depois["revisao"], "motivo": "Decisão posterior à limpeza"},
        auth=AUTH,
    )
    assert confirmacao.status_code == 200, confirmacao.text
    resposta = _aprovar(client, reuniao, aprovada_depois)
    assert resposta.status_code == 200, resposta.text
    card_posterior_id = resposta.json()["criados"][0]

    _sync(Leitor({"outra": _doc("outra", "Próximos passos:\n- Reunir os aadaptadors do orçamento\n")}))
    novas_pendentes = _ids(_fila(client))
    assert len(novas_pendentes) == 1
    cards = {
        ident: _ler(client, f"/api/atividades/{ident}")
        for ident in (card_existente_id, card_independente_id, card_posterior_id)
    }

    resposta = client.post(f"{LIMPEZAS}/{limpeza['lote_id']}/restaurar", auth=AUTH)
    assert resposta.status_code == 200, resposta.text
    assert resposta.json()["ok"] is True
    assert _ids(_fila(client)) == {restauravel["acao_id"]} | novas_pendentes
    decisoes = _ler(client, DECISOES)["itens"]
    assert {d["acao_id"] for d in decisoes} == {descartada_depois["acao_id"]}
    assert decisoes[0]["motivo"] == "Decisão posterior à limpeza"
    assert {c["id"] for c in _ler(client, "/api/atividades")} == set(cards)
    for ident, card in cards.items():
        assert _ler(client, f"/api/atividades/{ident}") == card


def test_token_de_agente_nao_pode_limpar_nem_restaurar_triagem(client):
    _sync(Leitor({"atual": _doc("atual")}))
    headers = _bearer(_token("agente-triagem"))
    assert client.get("/api/atividades", headers=headers).status_code == 200
    fila_original = _fila(client)
    previa = _ler(client, f"{LIMPEZAS}/previa")

    resposta = client.post(LIMPEZAS, json={"assinatura": previa["assinatura"]}, headers=headers)
    assert resposta.status_code == 403, resposta.text
    assert _fila(client) == fila_original
    assert _ler(client, DECISOES)["limpezas"] == []

    limpeza = _limpar(client, previa["assinatura"])
    decisoes = _ler(client, DECISOES)
    resposta = client.post(f"{LIMPEZAS}/{limpeza['lote_id']}/restaurar", headers=headers)
    assert resposta.status_code == 403, resposta.text
    assert _fila(client) == []
    assert _ler(client, DECISOES) == decisoes
