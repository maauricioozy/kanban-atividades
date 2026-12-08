"""Metricas v3: entrada x saida, idade dos abertos e tempo por coluna (sem lixeira)."""
from datetime import timedelta

from ajuda import AUTH, criar
from app import config, db


def _metricas(client, **params):
    r = client.get("/api/metricas", params=params, auth=AUTH)
    assert r.status_code == 200, r.text
    return r.json()


def _mover(client, i, estado):
    assert client.patch(f"/api/atividades/{i}/mover", json={"estado": estado}, auth=AUTH).status_code == 200


def _envelhecer(i, dias):
    quando = (config.agora() - timedelta(days=dias)).isoformat(timespec="seconds")
    with db.conectar() as conn:
        conn.execute("UPDATE atividades SET data_criacao = ? WHERE id = ?", (quando, i))
        conn.execute("UPDATE eventos SET quando = ? WHERE atividade_id = ? AND tipo = 'criar'", (quando, i))
        conn.commit()


def test_entrada_saida_por_dia(client):
    a = criar(client)
    criar(client)
    lixo = criar(client)
    client.delete(f"/api/atividades/{lixo['id']}", auth=AUTH)
    _mover(client, a["id"], "finalizada")
    m = _metricas(client, periodo=7)
    es = m["entrada_saida"]
    assert len(es) == len(m["por_dia"]) == 7
    assert set(es[0]) == {"data", "criados", "concluidos"}
    hoje = es[-1]
    assert hoje["data"] == config.hoje_iso()
    assert (hoje["criados"], hoje["concluidos"]) == (2, 1)  # o da lixeira nao conta


def test_idade_dos_abertos_por_faixa_e_estado(client):
    criar(client)  # 0-7 dias
    medio = criar(client)
    velho = criar(client)
    antigo = criar(client)
    _envelhecer(medio["id"], 10)
    _envelhecer(velho["id"], 45)
    _envelhecer(antigo["id"], 100)
    client.post(f"/api/atividades/{antigo['id']}/delegar", json={"responsavel": "Nira"}, auth=AUTH)
    # Fora da conta: concluido e lixeira.
    fim = criar(client)
    _mover(client, fim["id"], "finalizada")
    lixo = criar(client)
    client.delete(f"/api/atividades/{lixo['id']}", auth=AUTH)

    idade = _metricas(client)["idade_abertos"]
    assert idade["faixas"] == [
        {"faixa": "0-7", "total": 1},
        {"faixa": "8-30", "total": 1},
        {"faixa": "31-60", "total": 1},
        {"faixa": ">60", "total": 1},
    ]
    assert idade["total"] == 4
    por_estado = {e["estado"]: e for e in idade["por_estado"]}
    assert list(por_estado) == ["banco", "priorizada", "em_execucao", "travada", "delegada"]
    assert por_estado["banco"]["total"] == 3
    assert por_estado["delegada"]["faixas"] == {"0-7": 0, "8-30": 0, "31-60": 0, ">60": 1}


def test_tempo_por_coluna_vazio_sem_historico(client):
    criar(client)  # so o evento de criacao: nenhuma permanencia terminou
    assert _metricas(client)["tempo_por_coluna"] == []


def test_tempo_por_coluna_pelos_eventos(client):
    a = criar(client)
    b = criar(client)
    _envelhecer(a["id"], 3)
    _envelhecer(b["id"], 1)
    _mover(client, a["id"], "priorizada")
    _mover(client, b["id"], "priorizada")
    # Card na lixeira nao entra, mesmo com historico.
    c = criar(client)
    _envelhecer(c["id"], 20)
    _mover(client, c["id"], "priorizada")
    client.delete(f"/api/atividades/{c['id']}", auth=AUTH)

    tpc = _metricas(client)["tempo_por_coluna"]
    assert tpc == [{"estado": "banco", "dias": 2.0, "amostras": 2}]


def test_tempo_por_coluna_respeita_filtro_de_agencia(client):
    a = criar(client, agencia="boreal")
    _envelhecer(a["id"], 2)
    _mover(client, a["id"], "priorizada")
    assert _metricas(client, agencia="atlas")["tempo_por_coluna"] == []
    assert _metricas(client, agencia="boreal")["tempo_por_coluna"][0]["estado"] == "banco"
    assert _metricas(client, agencia="atlas")["idade_abertos"]["total"] == 0
