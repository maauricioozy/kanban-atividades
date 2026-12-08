"""API v3 dos cards: validacao, idempotencia, historico, lote, lixeira e versao."""
from datetime import date, timedelta

import pytest

from ajuda import AUTH, PRAZO, criar
from app import config, db


def _eventos(client, i):
    r = client.get(f"/api/atividades/{i}/eventos", auth=AUTH)
    assert r.status_code == 200, r.text
    return r.json()


def _mover(client, i, estado, **kw):
    return client.patch(f"/api/atividades/{i}/mover", json={"estado": estado, **kw}, auth=AUTH)


# --- validacao ----------------------------------------------------------------
def test_previsao_obrigatoria_na_criacao_pela_api(client):
    corpo = {"titulo": "Sem data", "agencia": "boreal", "cliente": "c"}
    for extra in ({}, {"previsao_conclusao": None}, {"previsao_conclusao": ""}):
        r = client.post("/api/atividades", json={**corpo, **extra}, auth=AUTH)
        assert r.status_code == 422, extra
        assert r.json()["erro"] == "validacao"
        assert r.json()["mensagem"] == "previsao_conclusao é obrigatória: todo card nasce com data."
        assert r.json()["campos"][0]["campo"] == "previsao_conclusao"


@pytest.mark.parametrize("valor", ["2026-02-30", "2026-13-01", "05/10/2026", "2026-1-5", "amanhã", 20261005])
def test_datas_invalidas_viram_422_com_mensagem_clara(client, valor):
    r = client.post(
        "/api/atividades",
        json={"titulo": "x", "agencia": "boreal", "cliente": "c", "previsao_conclusao": valor},
        auth=AUTH,
    )
    assert r.status_code == 422
    msg = r.json()["mensagem"]
    assert msg.startswith("previsao_conclusao:")
    assert "AAAA-MM-DD" in msg or "não existe no calendário" in msg


def test_datas_validadas_em_todas_as_rotas(client):
    a = criar(client)
    i = a["id"]
    casos = [
        ("put", f"/api/atividades/{i}", {"data_checkin": "2026-02-29"}),
        ("patch", f"/api/atividades/{i}/mover",
         {"estado": "travada", "motivo_bloqueio": "m", "condicao_desbloqueio": "c", "data_revisao": "30/10"}),
        ("post", f"/api/atividades/{i}/delegar", {"responsavel": "Nira", "data_checkin": "2026-04-31"}),
        ("post", f"/api/atividades/{i}/recorrencia", {"cadencia": "semanal", "proxima_geracao": "hoje"}),
        ("post", "/api/atividades/lote", {"ids": [i], "acao": "reagendar", "data": "2026-00-10"}),
    ]
    for metodo, url, corpo in casos:
        r = getattr(client, metodo)(url, json=corpo, auth=AUTH)
        assert r.status_code == 422, (url, r.text)
        assert r.json()["erro"] == "validacao"


def test_put_com_null_em_campo_obrigatorio_e_422_nunca_500(client):
    a = criar(client)
    for campo in ("titulo", "agencia", "cliente", "prioridade"):
        r = client.put(f"/api/atividades/{a['id']}", json={campo: None}, auth=AUTH)
        assert r.status_code == 422, campo
        assert r.json()["mensagem"] == f"{campo} é obrigatório e não pode ser nulo."
    # Texto livre com null vira vazio; datas com null limpam o campo.
    r = client.put(
        f"/api/atividades/{a['id']}",
        json={"descricao": None, "prompt": None, "previsao_conclusao": None, "data_inicio": ""},
        auth=AUTH,
    )
    assert r.status_code == 200, r.text
    assert r.json()["descricao"] == "" and r.json()["prompt"] == ""
    assert r.json()["previsao_conclusao"] is None


def test_titulo_so_com_espacos_e_recusado(client):
    r = client.post(
        "/api/atividades",
        json={"titulo": "   ", "agencia": "boreal", "cliente": "c", "previsao_conclusao": PRAZO},
        auth=AUTH,
    )
    assert r.status_code == 422
    assert r.json()["mensagem"] == "titulo não pode ficar vazio."


def test_erros_padrao_traduzidos(client):
    r = client.post(
        "/api/atividades",
        json={"titulo": "x", "agencia": "outra", "cliente": "c", "previsao_conclusao": PRAZO},
        auth=AUTH,
    )
    assert r.status_code == 422
    assert r.json()["mensagem"] == "Valor inválido em agencia: use 'atlas', 'boreal' ou 'pessoal'."
    r = client.post("/api/atividades", json={"agencia": "boreal"}, auth=AUTH)
    assert "Campo obrigatório ausente: titulo." in r.json()["mensagem"]
    assert "detail" in r.json()  # formato original do FastAPI preservado


def test_responsavel_validado_no_delegar_e_na_edicao(client):
    # v4 (B11): a edicao tambem confere a lista (antes so o delegar conferia).
    a = criar(client)
    r = client.put(f"/api/atividades/{a['id']}", json={"responsavel": "Qualquer Pessoa"}, auth=AUTH)
    assert r.status_code == 422 and r.json()["erro"] == "responsavel"
    r = client.post(f"/api/atividades/{a['id']}/delegar", json={"responsavel": "Qualquer Pessoa"}, auth=AUTH)
    assert r.status_code == 422 and r.json()["erro"] == "responsavel"


# --- idempotencia por chave ------------------------------------------------------
def test_chave_idempotente(client):
    corpo = {"titulo": "Do agente", "agencia": "boreal", "cliente": "c",
             "previsao_conclusao": PRAZO, "chave": "reuniao-123#item-4"}
    r1 = client.post("/api/atividades", json=corpo, auth=AUTH)
    assert r1.status_code == 201
    assert r1.json()["ja_existia"] is False
    assert r1.json()["chave_externa"] == "reuniao-123#item-4"
    r2 = client.post("/api/atividades", json={**corpo, "titulo": "Outro titulo"}, auth=AUTH)
    assert r2.status_code == 200
    assert r2.json()["ja_existia"] is True
    assert r2.json()["id"] == r1.json()["id"]
    assert r2.json()["titulo"] == "Do agente"  # nada foi alterado
    board = client.get("/api/atividades", auth=AUTH).json()
    assert len([x for x in board if x.get("chave_externa") == "reuniao-123#item-4"]) == 1


def test_chave_vale_mesmo_com_card_na_lixeira(client):
    corpo = {"titulo": "x", "agencia": "boreal", "cliente": "c", "previsao_conclusao": PRAZO, "chave": "k1"}
    i = client.post("/api/atividades", json=corpo, auth=AUTH).json()["id"]
    client.delete(f"/api/atividades/{i}", auth=AUTH)
    r = client.post("/api/atividades", json=corpo, auth=AUTH)
    assert r.status_code == 200 and r.json()["id"] == i and r.json()["estado"] == "excluida"


def test_sem_chave_cria_sempre(client):
    a = criar(client)
    b = criar(client)
    assert a["id"] != b["id"]
    assert a["chave_externa"] is None and a["ja_existia"] is False


# --- historico (eventos) -----------------------------------------------------------
def test_historico_do_ciclo_de_vida(client):
    a = criar(client, titulo="Ciclo")
    i = a["id"]
    _mover(client, i, "priorizada")
    client.put(f"/api/atividades/{i}", json={"prioridade": "P1", "titulo": "Ciclo novo", "descricao": "texto"},
               auth=AUTH)
    client.post(f"/api/atividades/{i}/delegar", json={"responsavel": "Nira"}, auth=AUTH)
    client.post(f"/api/atividades/{i}/devolver", json={"estado": "banco"}, auth=AUTH)
    client.post(f"/api/atividades/{i}/cancelar", auth=AUTH)
    client.delete(f"/api/atividades/{i}", auth=AUTH)
    client.post(f"/api/atividades/{i}/restaurar", auth=AUTH)

    evs = _eventos(client, i)
    assert evs[0]["id"] > evs[-1]["id"]  # mais recente primeiro
    em_ordem = [(e["tipo"], e["campo"], e["de"], e["para"]) for e in reversed(evs)]
    assert em_ordem == [
        ("criar", "estado", None, "banco"),
        ("mover", "estado", "banco", "priorizada"),
        ("editar", "titulo", "Ciclo", "Ciclo novo"),
        ("editar", "descricao", None, None),  # texto longo: so marca que mudou
        ("editar", "prioridade", "P4", "P1"),
        ("delegar", "estado", "priorizada", "delegada"),
        ("delegar", "responsavel", None, "Nira"),
        ("devolver", "estado", "delegada", "banco"),
        ("cancelar", "estado", "banco", "cancelada"),
        ("excluir", "estado", "cancelada", "excluida"),
        ("restaurar", "estado", "excluida", "cancelada"),
    ]
    assert all(e["autor"] == "basic" for e in evs)
    assert all("T" in e["quando"] and e["quando"].endswith("-03:00") for e in evs)


def test_editar_sem_mudanca_nao_gera_evento(client):
    a = criar(client, prioridade="P2")
    client.put(f"/api/atividades/{a['id']}", json={"prioridade": "P2", "titulo": "Tarefa X"}, auth=AUTH)
    assert [e["tipo"] for e in _eventos(client, a["id"])] == ["criar"]


def test_arquivamento_registra_evento_automatico_e_manual(client):
    a = criar(client)
    _mover(client, a["id"], "finalizada")
    client.put(f"/api/atividades/{a['id']}", json={"data_conclusao": "2026-01-01"}, auth=AUTH)
    with db.conectar() as conn:
        from app import regras
        assert regras.auto_arquivar(conn) == 1
    ev = _eventos(client, a["id"])[0]
    assert (ev["tipo"], ev["autor"], ev["de"], ev["para"]) == ("arquivar", "sistema", "finalizada", "arquivada")

    b = criar(client)
    _mover(client, b["id"], "finalizada")
    client.put(f"/api/atividades/{b['id']}", json={"data_conclusao": "2026-01-01"}, auth=AUTH)
    assert client.post("/api/manutencao/arquivar", auth=AUTH).json()["arquivadas"] == 1
    ev = _eventos(client, b["id"])[0]
    assert (ev["tipo"], ev["autor"]) == ("arquivar", "basic")


def test_eventos_de_card_inexistente_e_404(client):
    assert client.get("/api/atividades/999/eventos", auth=AUTH).status_code == 404


# --- versao e atualizado_em ------------------------------------------------------
def test_versao_muda_a_cada_acao(client):
    v0 = client.get("/api/versao", auth=AUTH).json()["versao"]
    assert v0 == "0-0"
    a = criar(client)
    v1 = client.get("/api/versao", auth=AUTH).json()["versao"]
    assert v1 != v0
    client.post(f"/api/atividades/{a['id']}/comentarios", json={"texto": "oi"}, auth=AUTH)
    v2 = client.get("/api/versao", auth=AUTH).json()["versao"]
    assert v2 != v1
    assert client.get("/api/versao").status_code == 401  # exige login como o resto da API


def test_atualizado_em_na_listagem_e_em_toda_mutacao(client):
    a = criar(client)
    b = criar(client)
    _mover(client, b["id"], "priorizada")
    assert a["atualizado_em"]
    with db.conectar() as conn:
        conn.execute("UPDATE atividades SET atualizado_em = '2020-01-01T00:00:00-03:00'")
        conn.commit()
    client.put(f"/api/atividades/{a['id']}", json={"titulo": "novo"}, auth=AUTH)
    card = next(x for x in client.get("/api/atividades", auth=AUTH).json() if x["id"] == a["id"])
    assert card["atualizado_em"] > "2020-01-01T00:00:00-03:00"
    for acao in (
        lambda: client.post(f"/api/atividades/{a['id']}/comentarios", json={"texto": "c"}, auth=AUTH),
        lambda: _mover(client, a["id"], "priorizada"),
        lambda: client.post("/api/atividades/reordenar", json={"estado": "priorizada", "ids": [a["id"], b["id"]]},
                            auth=AUTH),
    ):
        with db.conectar() as conn:
            conn.execute("UPDATE atividades SET atualizado_em = '2020-01-01T00:00:00-03:00'")
            conn.commit()
        acao()
        atual = client.get(f"/api/atividades/{a['id']}", auth=AUTH).json()["atualizado_em"]
        assert atual > "2020-01-01T00:00:00-03:00"


# --- lixeira -------------------------------------------------------------------------
def test_lixeira_exclui_suave_lista_e_restaura(client):
    a = criar(client, titulo="Vai para a lixeira")
    client.post(f"/api/atividades/{a['id']}/comentarios", json={"texto": "guardar"}, auth=AUTH)
    _mover(client, a["id"], "priorizada")
    r = client.delete(f"/api/atividades/{a['id']}", auth=AUTH)
    assert r.status_code == 200
    assert r.json() == {"ok": True, "id": a["id"], "estado": "excluida", "estado_anterior": "priorizada"}

    board = client.get("/api/atividades?incluir_arquivadas=true&incluir_canceladas=true", auth=AUTH).json()
    assert a["id"] not in [x["id"] for x in board]
    lixeira = client.get("/api/atividades?estado=excluida", auth=AUTH).json()
    assert [x["id"] for x in lixeira] == [a["id"]]
    assert lixeira[0]["excluida_em"] and lixeira[0]["estado_anterior"] == "priorizada"
    # Excluir de novo nao faz nada.
    assert client.delete(f"/api/atividades/{a['id']}", auth=AUTH).status_code == 200
    assert [e["tipo"] for e in _eventos(client, a["id"])].count("excluir") == 1

    r = client.post(f"/api/atividades/{a['id']}/restaurar", auth=AUTH)
    assert r.status_code == 200
    assert r.json()["estado"] == "priorizada"
    assert r.json()["estado_anterior"] is None and r.json()["excluida_em"] is None
    coments = client.get(f"/api/atividades/{a['id']}/comentarios", auth=AUTH).json()
    assert any(c["texto"] == "guardar" for c in coments)
    assert any(c["texto"].startswith("Restaurada da lixeira para Priorizadas") for c in coments)


def test_card_na_lixeira_nao_aceita_alteracao(client):
    a = criar(client)
    client.delete(f"/api/atividades/{a['id']}", auth=AUTH)
    for r in (
        _mover(client, a["id"], "priorizada"),
        client.put(f"/api/atividades/{a['id']}", json={"titulo": "x"}, auth=AUTH),
        client.post(f"/api/atividades/{a['id']}/cancelar", auth=AUTH),
        client.post(f"/api/atividades/{a['id']}/delegar", json={"responsavel": "Nira"}, auth=AUTH),
    ):
        assert r.status_code == 409
        assert r.json()["mensagem"] == "Este card está na lixeira: restaure antes de alterar."


def test_restaurar_quem_nao_esta_na_lixeira_e_409(client):
    a = criar(client)
    r = client.post(f"/api/atividades/{a['id']}/restaurar", auth=AUTH)
    assert r.status_code == 409 and r.json()["mensagem"] == "Este card não está na lixeira."
    assert client.post("/api/atividades/999/restaurar", auth=AUTH).status_code == 404


def test_restaurar_em_execucao_com_wip_cheio_vai_para_priorizada(client):
    a = criar(client, titulo="Estava executando")
    _mover(client, a["id"], "em_execucao")
    client.delete(f"/api/atividades/{a['id']}", auth=AUTH)
    for n in range(3):
        b = criar(client, titulo=f"Outra {n}")
        assert _mover(client, b["id"], "em_execucao").status_code == 200
    r = client.post(f"/api/atividades/{a['id']}/restaurar", auth=AUTH)
    assert r.json()["estado"] == "priorizada"
    ev = _eventos(client, a["id"])[0]
    assert (ev["tipo"], ev["para"]) == ("restaurar", "priorizada")


def test_restaurar_em_execucao_com_wip_livre_volta_para_execucao(client):
    a = criar(client)
    _mover(client, a["id"], "em_execucao")
    client.delete(f"/api/atividades/{a['id']}", auth=AUTH)
    assert client.post(f"/api/atividades/{a['id']}/restaurar", auth=AUTH).json()["estado"] == "em_execucao"


def test_excluida_libera_vaga_de_wip_e_some_das_metricas(client):
    ids = []
    for n in range(3):
        b = criar(client, titulo=f"E{n}")
        _mover(client, b["id"], "em_execucao")
        ids.append(b["id"])
    client.delete(f"/api/atividades/{ids[0]}", auth=AUTH)
    c = criar(client)
    assert _mover(client, c["id"], "em_execucao").status_code == 200

    f = criar(client)
    _mover(client, f["id"], "finalizada")
    antes = client.get("/api/metricas?periodo=7", auth=AUTH).json()["resumo"]["total"]
    client.delete(f"/api/atividades/{f['id']}", auth=AUTH)
    depois = client.get("/api/metricas?periodo=7", auth=AUTH).json()["resumo"]["total"]
    assert depois == antes - 1


def test_filtro_estado_invalido_e_422(client):
    r = client.get("/api/atividades?estado=sumida", auth=AUTH)
    assert r.status_code == 422


# --- sair de arquivada limpa data_conclusao (item 14) ---------------------------
def test_sair_de_arquivada_para_estado_aberto_limpa_conclusao(client):
    a = criar(client)
    _mover(client, a["id"], "finalizada")
    client.put(f"/api/atividades/{a['id']}", json={"data_conclusao": "2026-01-01"}, auth=AUTH)
    client.post("/api/manutencao/arquivar", auth=AUTH)
    r = _mover(client, a["id"], "banco")
    assert r.status_code == 200
    assert r.json()["data_conclusao"] is None
    assert r.json()["arquivada_em"] is None


def test_arquivada_de_volta_para_finalizada_mantem_conclusao(client):
    a = criar(client)
    _mover(client, a["id"], "finalizada")
    client.put(f"/api/atividades/{a['id']}", json={"data_conclusao": "2026-01-01"}, auth=AUTH)
    client.post("/api/manutencao/arquivar", auth=AUTH)
    r = _mover(client, a["id"], "finalizada")
    assert r.json()["data_conclusao"] == "2026-01-01"
    assert r.json()["arquivada_em"] is None


def test_restaurar_para_estado_aberto_limpa_conclusao(client):
    a = criar(client)
    with db.conectar() as conn:  # dado legado: card aberto com data de conclusao
        conn.execute("UPDATE atividades SET data_conclusao = '2026-01-01' WHERE id = ?", (a["id"],))
        conn.commit()
    client.delete(f"/api/atividades/{a['id']}", auth=AUTH)
    r = client.post(f"/api/atividades/{a['id']}/restaurar", auth=AUTH)
    assert r.json()["estado"] == "banco" and r.json()["data_conclusao"] is None


# --- lote ----------------------------------------------------------------------------
def test_lote_reagendar(client):
    a, b = criar(client), criar(client)
    nova = (date.today() + timedelta(days=10)).isoformat()
    r = client.post("/api/atividades/lote", json={"ids": [a["id"], b["id"], 999], "acao": "reagendar", "data": nova},
                    auth=AUTH)
    assert r.status_code == 200
    assert r.json() == {"ok": [a["id"], b["id"]], "falhas": [{"id": 999, "motivo": "Atividade não encontrada."}]}
    for i in (a["id"], b["id"]):
        card = client.get(f"/api/atividades/{i}", auth=AUTH).json()
        assert card["previsao_conclusao"] == nova
        assert card["comentarios"][-1]["texto"].startswith("Reagendada em lote para ")
        ev = _eventos(client, i)[0]
        assert (ev["tipo"], ev["campo"], ev["de"], ev["para"]) == ("reagendar", "previsao_conclusao", PRAZO, nova)


def test_lote_reagendar_exige_data(client):
    a = criar(client)
    r = client.post("/api/atividades/lote", json={"ids": [a["id"]], "acao": "reagendar"}, auth=AUTH)
    assert r.status_code == 422
    assert r.json()["mensagem"] == "Para reagendar, informe a data (AAAA-MM-DD)."


def test_lote_mover_respeita_wip_por_id(client):
    ids = [criar(client, titulo=f"L{n}")["id"] for n in range(5)]
    r = client.post("/api/atividades/lote", json={"ids": ids, "acao": "mover", "estado": "em_execucao"}, auth=AUTH)
    assert r.status_code == 200
    corpo = r.json()
    assert corpo["ok"] == ids[:3]
    assert [f["id"] for f in corpo["falhas"]] == ids[3:]
    assert corpo["falhas"][0]["motivo"].startswith("Limite de trabalho em execução atingido (3/3)")
    card = client.get(f"/api/atividades/{ids[0]}", auth=AUTH).json()
    assert card["comentarios"][-1]["texto"] == "Movida em lote para Em execução."
    assert client.get(f"/api/atividades/{ids[4]}", auth=AUTH).json()["estado"] == "banco"


def test_lote_mover_exige_estado(client):
    a = criar(client)
    r = client.post("/api/atividades/lote", json={"ids": [a["id"]], "acao": "mover"}, auth=AUTH)
    assert r.status_code == 422
    assert r.json()["mensagem"] == "Para mover em lote, informe o estado de destino."


def test_lote_priorizar_e_cancelar(client):
    a, b = criar(client), criar(client)
    r = client.post("/api/atividades/lote", json={"ids": [a["id"], b["id"]], "acao": "priorizar"}, auth=AUTH)
    assert r.json()["ok"] == [a["id"], b["id"]]
    card = client.get(f"/api/atividades/{a['id']}", auth=AUTH).json()
    assert card["estado"] == "priorizada"
    assert card["comentarios"][-1]["texto"] == "Priorizada em lote."
    assert _eventos(client, a["id"])[0]["tipo"] == "mover"

    client.delete(f"/api/atividades/{b['id']}", auth=AUTH)
    r = client.post("/api/atividades/lote", json={"ids": [a["id"], b["id"]], "acao": "cancelar"}, auth=AUTH)
    assert r.json()["ok"] == [a["id"]]
    assert r.json()["falhas"] == [{"id": b["id"], "motivo": "Este card está na lixeira: restaure antes de alterar."}]
    card = client.get(f"/api/atividades/{a['id']}", auth=AUTH).json()
    assert card["estado"] == "cancelada"
    assert card["comentarios"][-1]["texto"] == "Cancelada em lote (estava em: Priorizadas)."


def test_lote_travar_sem_campos_falha_por_id(client):
    a = criar(client)
    r = client.post("/api/atividades/lote", json={"ids": [a["id"]], "acao": "mover", "estado": "travada"}, auth=AUTH)
    assert r.json()["ok"] == []
    assert r.json()["falhas"][0]["motivo"].startswith("Para travar um card")


def test_lote_limite_de_200_ids(client):
    r = client.post("/api/atividades/lote", json={"ids": list(range(1, 202)), "acao": "priorizar"}, auth=AUTH)
    assert r.status_code == 422
    assert r.json()["mensagem"] == "Máximo de 200 ids por lote."
    r = client.post("/api/atividades/lote", json={"ids": [], "acao": "priorizar"}, auth=AUTH)
    assert r.status_code == 422
    r = client.post("/api/atividades/lote", json={"ids": [1], "acao": "apagar"}, auth=AUTH)
    assert r.status_code == 422


def test_lote_ids_repetidos_contam_uma_vez(client):
    a = criar(client)
    r = client.post("/api/atividades/lote", json={"ids": [a["id"], a["id"]], "acao": "priorizar"}, auth=AUTH)
    assert r.json()["ok"] == [a["id"]]


def test_criacao_interna_sem_data_nasce_com_hoje_mais_7(client):
    from app import regras
    with db.conectar() as conn:
        card = regras.criar_interna(conn, titulo="Interna", agencia="pessoal", cliente="interno")
    assert card["previsao_conclusao"] == config.data_futura_iso(7)


def test_config_expoe_todos_os_estados(client):
    cfg = client.get("/api/config", auth=AUTH).json()
    assert cfg["estados"] == [
        "banco", "priorizada", "em_execucao", "travada", "finalizada",
        "delegada", "arquivada", "cancelada", "excluida",
    ]
    assert cfg["labels_estados"]["excluida"] == "Lixeira"


def test_partes_do_prompt_gravam_editam_e_nao_vazam_no_historico(client):
    a = criar(client, prompt="P", prompt_resumo="R", prompt_goal="G", prompt_modelos="M")
    assert (a["prompt"], a["prompt_resumo"], a["prompt_goal"], a["prompt_modelos"]) == ("P", "R", "G", "M")
    r = client.put(f"/api/atividades/{a['id']}", json={"prompt_goal": "G2", "prompt_modelos": None}, auth=AUTH)
    assert r.status_code == 200, r.text
    assert r.json()["prompt_goal"] == "G2" and r.json()["prompt_modelos"] == ""
    edits = [e for e in _eventos(client, a["id"]) if e["tipo"] == "editar"]
    campos = {e["campo"] for e in edits}
    assert {"prompt_goal", "prompt_modelos"} <= campos
    assert all(e["de"] is None and e["para"] is None for e in edits if e["campo"].startswith("prompt"))
