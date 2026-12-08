"""Testes da API (Fase 1). Usam um banco temporario isolado do de producao."""
import os
from pathlib import Path

import pytest

from ajuda import AUTH, criar


def test_health_sem_auth(client):
    assert client.get("/health").status_code == 200


def test_exige_login(client):
    assert client.get("/api/atividades").status_code == 401


def test_criar_aparece_no_banco(client):
    atv = criar(
        client,
        titulo="Ligar para o fornecedor sobre orcamento",
        agencia="boreal",
        cliente="Lunaris",
        prioridade="P1",
        data_inicio="2026-06-23",
        previsao_conclusao="2026-06-30",
    )
    assert atv["estado"] == "banco"
    assert atv["agencia"] == "boreal"
    assert atv["cliente"] == "Lunaris"
    assert atv["prioridade"] == "P1"
    assert atv["previsao_conclusao"] == "2026-06-30"
    lista = client.get("/api/atividades", auth=AUTH).json()
    assert atv["id"] in [a["id"] for a in lista]


def test_acentuacao_preservada(client):
    atv = criar(client, titulo="Revisao de conteudo: titulo com acento e cedilha (acao)")
    atv2 = criar(client, titulo="Configuracao", descricao="Coracao, atencao, pao, manha")
    r = client.get(f"/api/atividades/{atv2['id']}", auth=AUTH)
    assert "Coracao" in r.json()["descricao"]


def test_mover_fluxo_completo(client):
    atv = criar(client)
    i = atv["id"]
    for estado in ["priorizada", "em_execucao", "finalizada"]:
        r = client.patch(f"/api/atividades/{i}/mover", json={"estado": estado}, auth=AUTH)
        assert r.status_code == 200, r.text
        assert r.json()["estado"] == estado
    final = client.get(f"/api/atividades/{i}", auth=AUTH).json()
    assert final["data_inicio"] is not None
    assert final["data_conclusao"] is not None


def test_wip_barra_quarto_card(client):
    for n in range(3):
        a = criar(client, titulo=f"Em execucao {n}")
        r = client.patch(f"/api/atividades/{a['id']}/mover", json={"estado": "em_execucao"}, auth=AUTH)
        assert r.status_code == 200
    quarto = criar(client, titulo="Quarto")
    barrado = client.patch(
        f"/api/atividades/{quarto['id']}/mover", json={"estado": "em_execucao"}, auth=AUTH
    )
    assert barrado.status_code == 409
    assert barrado.json()["erro"] == "wip"
    assert barrado.json()["limite"] == 3
    # v4: confirmar_wip deixou de ser porta dos fundos (é aceito e ignorado).
    forcado = client.patch(
        f"/api/atividades/{quarto['id']}/mover",
        json={"estado": "em_execucao", "confirmar_wip": True},
        auth=AUTH,
    )
    assert forcado.status_code == 409
    assert client.get("/api/config", auth=AUTH).json()["wip_limit"] == 3


def test_travar_exige_tres_campos(client):
    a = criar(client)
    incompleto = client.patch(f"/api/atividades/{a['id']}/mover", json={"estado": "travada"}, auth=AUTH)
    assert incompleto.status_code == 422
    assert incompleto.json()["erro"] == "bloqueio"
    completo = client.patch(
        f"/api/atividades/{a['id']}/mover",
        json={
            "estado": "travada",
            "motivo_bloqueio": "Aguardando retorno do cliente",
            "condicao_desbloqueio": "Cliente enviar os documentos",
            "data_revisao": "2026-06-30",
        },
        auth=AUTH,
    )
    assert completo.status_code == 200
    assert completo.json()["motivo_bloqueio"] == "Aguardando retorno do cliente"
    coments = client.get(f"/api/atividades/{a['id']}/comentarios", auth=AUTH).json()
    assert any("Travada" in c["texto"] for c in coments)


def test_reordenar_coluna(client):
    a = criar(client, titulo="A")
    b = criar(client, titulo="B")
    c = criar(client, titulo="C")
    nova_ordem = [c["id"], a["id"], b["id"]]
    r = client.post("/api/atividades/reordenar", json={"estado": "banco", "ids": nova_ordem}, auth=AUTH)
    assert r.status_code == 200
    banco = [x for x in client.get("/api/atividades", auth=AUTH).json() if x["estado"] == "banco"]
    banco.sort(key=lambda x: x["ordem"])
    assert [x["id"] for x in banco] == nova_ordem


def test_arquivamento_automatico(client):
    a = criar(client, titulo="Finalizada ha muito tempo")
    i = a["id"]
    client.patch(f"/api/atividades/{i}/mover", json={"estado": "finalizada"}, auth=AUTH)
    client.put(f"/api/atividades/{i}", json={"data_conclusao": "2026-05-01"}, auth=AUTH)
    r = client.post("/api/manutencao/arquivar", auth=AUTH)
    assert r.json()["arquivadas"] >= 1
    padrao = client.get("/api/atividades", auth=AUTH).json()
    assert i not in [x["id"] for x in padrao]
    arq = client.get("/api/atividades?apenas_arquivadas=true", auth=AUTH).json()
    assert i in [x["id"] for x in arq]


def test_filtros_combinam(client):
    criar(client, titulo="CD", agencia="atlas", cliente="Oficina Âmbar", prioridade="P1")
    criar(client, titulo="ET", agencia="boreal", cliente="Lunaris", prioridade="P2")
    so_cd = client.get("/api/atividades?agencia=atlas", auth=AUTH).json()
    assert len(so_cd) >= 1 and all(x["agencia"] == "atlas" for x in so_cd)
    so_lunaris = client.get("/api/atividades?cliente=Lunaris", auth=AUTH).json()
    assert len(so_lunaris) >= 1 and all(x["cliente"] == "Lunaris" for x in so_lunaris)
    p1 = client.get("/api/atividades?prioridade=P1", auth=AUTH).json()
    assert all(x["prioridade"] == "P1" for x in p1)
    combo = client.get("/api/atividades?agencia=boreal&prioridade=P2", auth=AUTH).json()
    assert all(x["agencia"] == "boreal" and x["prioridade"] == "P2" for x in combo)


def test_cancelar_some_da_visao(client):
    a = criar(client)
    r = client.post(f"/api/atividades/{a['id']}/cancelar", auth=AUTH)
    assert r.status_code == 200 and r.json()["estado"] == "cancelada"
    padrao = client.get("/api/atividades", auth=AUTH).json()
    assert a["id"] not in [x["id"] for x in padrao]
    com_canceladas = client.get("/api/atividades?incluir_canceladas=true", auth=AUTH).json()
    assert a["id"] in [x["id"] for x in com_canceladas]


def test_clientes_autocomplete(client):
    dados = client.get("/api/clientes", auth=AUTH).json()
    assert len(dados) >= 2
    assert any(c["agencia"] == "atlas" for c in dados)
    assert any(c["agencia"] == "boreal" for c in dados)


def test_comentar_e_excluir(client):
    a = criar(client)
    r = client.post(
        f"/api/atividades/{a['id']}/comentarios", json={"texto": "Primeiro comentario"}, auth=AUTH
    )
    assert r.status_code == 201
    coments = client.get(f"/api/atividades/{a['id']}/comentarios", auth=AUTH).json()
    assert any(c["texto"] == "Primeiro comentario" for c in coments)
    rd = client.delete(f"/api/atividades/{a['id']}", auth=AUTH)
    assert rd.status_code == 200
    # v3: exclusao suave. O card vai para a lixeira (some do quadro) e os
    # comentarios ficam preservados.
    atv = client.get(f"/api/atividades/{a['id']}", auth=AUTH).json()
    assert atv["estado"] == "excluida"
    assert any(c["texto"] == "Primeiro comentario" for c in atv["comentarios"])
    board = client.get("/api/atividades", auth=AUTH).json()
    assert a["id"] not in [x["id"] for x in board]


def test_editar_atividade(client):
    a = criar(client)
    r = client.put(
        f"/api/atividades/{a['id']}",
        json={"titulo": "Titulo editado", "prioridade": "P2"},
        auth=AUTH,
    )
    assert r.status_code == 200
    assert r.json()["titulo"] == "Titulo editado"
    assert r.json()["prioridade"] == "P2"


# --- Delegacao (aba Delegadas) -----------------------------------------------
def test_delegar_sai_do_quadro_e_entra_na_aba(client):
    a = criar(client, titulo="Traquear a LP", agencia="boreal", cliente="Lunaris")
    r = client.post(f"/api/atividades/{a['id']}/delegar", json={"responsavel": "Orim"}, auth=AUTH)
    assert r.status_code == 200, r.text
    assert r.json()["estado"] == "delegada"
    assert r.json()["responsavel"] == "Orim"
    assert r.json()["data_checkin"]  # check-in padrao preenchido
    # nao aparece mais no quadro
    board = client.get("/api/atividades", auth=AUTH).json()
    assert all(x["id"] != a["id"] for x in board)
    # aparece na aba delegadas
    d = client.get("/api/delegadas", auth=AUTH).json()
    assert any(x["id"] == a["id"] for x in d["itens"])
    assert d["contador"]["total"] == 1


def test_delegar_responsavel_invalido(client):
    a = criar(client)
    r = client.post(f"/api/atividades/{a['id']}/delegar", json={"responsavel": "Fulano"}, auth=AUTH)
    assert r.status_code == 422
    assert r.json()["erro"] == "responsavel"


def test_delegar_com_checkin_e_status_vencido(client):
    a = criar(client)
    r = client.post(
        f"/api/atividades/{a['id']}/delegar",
        json={"responsavel": "Nira", "data_checkin": "2020-01-01"},
        auth=AUTH,
    )
    assert r.status_code == 200
    d = client.get("/api/delegadas", auth=AUTH).json()
    item = next(x for x in d["itens"] if x["id"] == a["id"])
    assert item["checkin_status"] == "vencido"
    assert d["contador"]["vencidas"] == 1


def test_devolver_volta_ao_quadro(client):
    a = criar(client)
    client.post(f"/api/atividades/{a['id']}/delegar", json={"responsavel": "Ziri"}, auth=AUTH)
    r = client.post(f"/api/atividades/{a['id']}/devolver", json={"estado": "priorizada"}, auth=AUTH)
    assert r.status_code == 200
    assert r.json()["estado"] == "priorizada"
    assert r.json()["responsavel"] is None
    assert r.json()["data_checkin"] is None
    board = client.get("/api/atividades", auth=AUTH).json()
    assert any(x["id"] == a["id"] for x in board)


def test_delegar_de_travada_destrava(client):
    a = criar(
        client, estado="travada",
        motivo_bloqueio="Espera doc", condicao_desbloqueio="Cliente enviar", data_revisao="2026-07-10",
    )
    r = client.post(f"/api/atividades/{a['id']}/delegar", json={"responsavel": "Tavi"}, auth=AUTH)
    assert r.status_code == 200
    assert r.json()["estado"] == "delegada"
    assert r.json()["motivo_bloqueio"] is None


def test_finalizar_delegada_limpa_checkin(client):
    a = criar(client)
    client.post(f"/api/atividades/{a['id']}/delegar", json={"responsavel": "Nira"}, auth=AUTH)
    r = client.patch(f"/api/atividades/{a['id']}/mover", json={"estado": "finalizada"}, auth=AUTH)
    assert r.status_code == 200
    assert r.json()["estado"] == "finalizada"
    assert r.json()["data_checkin"] is None
    assert r.json()["responsavel"] == "Nira"  # mantem historico de quem fez


def test_config_expoe_responsaveis(client):
    cfg = client.get("/api/config", auth=AUTH).json()
    assert cfg["responsaveis"] == ["Orim", "Nira", "Lume", "Ziri", "Tavi"]


# --- Recorrencia nativa ------------------------------------------------------
from app import config as _cfg  # noqa: E402


def test_config_expoe_cadencias(client):
    cfg = client.get("/api/config", auth=AUTH).json()
    assert cfg["cadencias"] == ["semanal", "quinzenal", "mensal", "custom"]
    assert cfg["labels_cadencia"]["semanal"] == "Semanal"


def test_marcar_recorrente_cria_regra(client):
    a = criar(client, titulo="Toque semanal no grupo", agencia="boreal", cliente="Lunaris", prioridade="P2")
    r = client.post(
        f"/api/atividades/{a['id']}/recorrencia", json={"cadencia": "semanal"}, auth=AUTH
    )
    assert r.status_code == 201, r.text
    regra = r.json()
    assert regra["cadencia"] == "semanal"
    assert regra["agencia"] == "boreal"
    assert regra["cliente"] == "Lunaris"
    assert regra["prioridade"] == "P2"
    assert regra["ativa"] == 1
    assert regra["origem_atividade_id"] == a["id"]
    lista = client.get("/api/recorrencias", auth=AUTH).json()["itens"]
    assert any(x["id"] == regra["id"] for x in lista)


def test_recorrencia_custom_exige_intervalo(client):
    a = criar(client)
    r = client.post(f"/api/atividades/{a['id']}/recorrencia", json={"cadencia": "custom"}, auth=AUTH)
    assert r.status_code == 422
    assert r.json()["erro"] == "cadencia"
    ok = client.post(
        f"/api/atividades/{a['id']}/recorrencia",
        json={"cadencia": "custom", "intervalo_dias": 10},
        auth=AUTH,
    )
    assert ok.status_code == 201
    assert ok.json()["intervalo_dias"] == 10


def test_geracao_nasce_em_priorizadas_com_dados_da_regra(client):
    hoje = _cfg.hoje_iso()
    a = criar(client, titulo="Revisao de resultados", agencia="atlas", cliente="Oficina Âmbar", prioridade="P1")
    # proxima_geracao = hoje => vencida agora, gera nesta rodada.
    client.post(
        f"/api/atividades/{a['id']}/recorrencia",
        json={"cadencia": "semanal", "proxima_geracao": hoje},
        auth=AUTH,
    )
    g = client.post("/api/manutencao/gerar-recorrencias", auth=AUTH)
    assert g.status_code == 200
    assert g.json()["geradas"] == 1
    board = client.get("/api/atividades", auth=AUTH).json()
    ocorr = [x for x in board if x["origem"] == "recorrente"]
    assert len(ocorr) == 1
    o = ocorr[0]
    assert o["estado"] == "priorizada"
    assert o["agencia"] == "atlas"
    assert o["cliente"] == "Oficina Âmbar"
    assert o["prioridade"] == "P1"
    assert "[recorrencia:" in o["descricao"]
    # A ocorrencia nasce com prazo = data da ocorrencia + cadencia (semanal => +7 dias).
    from datetime import date, timedelta
    esperado = (date.fromisoformat(hoje) + timedelta(days=7)).isoformat()
    assert o["previsao_conclusao"] == esperado


def test_geracao_idempotente_nao_duplica(client):
    hoje = _cfg.hoje_iso()
    a = criar(client, titulo="Toque quinzenal")
    client.post(
        f"/api/atividades/{a['id']}/recorrencia",
        json={"cadencia": "semanal", "proxima_geracao": hoje},
        auth=AUTH,
    )
    g1 = client.post("/api/manutencao/gerar-recorrencias", auth=AUTH).json()["geradas"]
    g2 = client.post("/api/manutencao/gerar-recorrencias", auth=AUTH).json()["geradas"]
    assert g1 == 1
    assert g2 == 0  # a proxima ja avancou para o futuro; nada novo
    board = client.get("/api/atividades", auth=AUTH).json()
    assert len([x for x in board if x["origem"] == "recorrente"]) == 1


def test_recorrencia_sobrevive_ao_arquivar(client):
    a = criar(client, titulo="Reuniao mensal")
    r = client.post(
        f"/api/atividades/{a['id']}/recorrencia", json={"cadencia": "mensal"}, auth=AUTH
    ).json()
    # Arquivar nao pode derrubar a regra (ela vive em tabela propria).
    client.post("/api/manutencao/arquivar", auth=AUTH)
    lista = client.get("/api/recorrencias", auth=AUTH).json()["itens"]
    assert any(x["id"] == r["id"] and x["ativa"] == 1 for x in lista)


def test_cancelar_recorrencia_remove_regra(client):
    a = criar(client)
    r = client.post(
        f"/api/atividades/{a['id']}/recorrencia", json={"cadencia": "semanal"}, auth=AUTH
    ).json()
    d = client.delete(f"/api/recorrencias/{r['id']}", auth=AUTH)
    assert d.status_code == 200
    lista = client.get("/api/recorrencias", auth=AUTH).json()["itens"]
    assert all(x["id"] != r["id"] for x in lista)


def test_remarcar_mesma_atividade_atualiza_regra(client):
    a = criar(client)
    r1 = client.post(
        f"/api/atividades/{a['id']}/recorrencia", json={"cadencia": "semanal"}, auth=AUTH
    ).json()
    r2 = client.post(
        f"/api/atividades/{a['id']}/recorrencia",
        json={"cadencia": "custom", "intervalo_dias": 21},
        auth=AUTH,
    ).json()
    assert r1["id"] == r2["id"]  # mesma regra, atualizada
    assert r2["cadencia"] == "custom"
    assert r2["intervalo_dias"] == 21
    lista = client.get("/api/recorrencias", auth=AUTH).json()["itens"]
    assert len([x for x in lista if x["origem_atividade_id"] == a["id"]]) == 1
