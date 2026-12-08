"""v4, B10 e B11: versão por card, Salvar atômico (edita e move) e validação de entrada."""
from ajuda import AUTH, criar


def _mover(client, i, estado, **kw):
    return client.patch(f"/api/atividades/{i}/mover", json={"estado": estado, **kw}, auth=AUTH)


def _card(client, i):
    return client.get(f"/api/atividades/{i}", auth=AUTH).json()


def _salvar(client, i, **corpo):
    return client.post(f"/api/atividades/{i}/salvar", json=corpo, auth=AUTH)


def _travar(client, i):
    r = _mover(client, i, "travada", motivo_bloqueio="Esperando cliente",
               condicao_desbloqueio="Cliente mandar o texto", data_revisao="2026-12-01")
    assert r.status_code == 200, r.text
    return r.json()


# --- B10 / R6: versão por card ----------------------------------------------------
def test_put_sem_versao_continua_ultimo_vence(client):
    a = criar(client)
    r = client.put(f"/api/atividades/{a['id']}", json={"titulo": "Novo"}, auth=AUTH)
    assert r.status_code == 200
    assert r.json()["titulo"] == "Novo"


def test_put_com_versao_atual_grava(client):
    a = criar(client)
    v = _card(client, a["id"])["atualizado_em"]
    r = client.put(f"/api/atividades/{a['id']}", json={"titulo": "Novo", "versao": v}, auth=AUTH)
    assert r.status_code == 200, r.text
    assert r.json()["titulo"] == "Novo"


def test_put_com_versao_velha_da_409_e_nada_muda(client):
    a = criar(client, titulo="Original")
    velha = _card(client, a["id"])["atualizado_em"]
    # Outra aba grava antes.
    client.put(f"/api/atividades/{a['id']}", json={"prioridade": "P1"}, auth=AUTH)
    r = client.put(f"/api/atividades/{a['id']}", json={"titulo": "Da aba velha", "versao": velha + "x"},
                   auth=AUTH)
    assert r.status_code == 409
    corpo = r.json()
    assert corpo["erro"] == "versao_velha"
    assert corpo["atualizado_em"] == _card(client, a["id"])["atualizado_em"]
    assert "Recarregue" in corpo["mensagem"]
    assert _card(client, a["id"])["titulo"] == "Original"


# --- B10: Salvar atômico ----------------------------------------------------------
def test_salvar_edita_e_move_juntos(client):
    a = criar(client)
    v = _card(client, a["id"])["atualizado_em"]
    r = _salvar(client, a["id"], campos={"titulo": "Editado"}, versao=v, mover={"estado": "priorizada"})
    assert r.status_code == 200, r.text
    card = r.json()
    assert (card["titulo"], card["estado"]) == ("Editado", "priorizada")
    tipos = [e["tipo"] for e in client.get(f"/api/atividades/{a['id']}/eventos", auth=AUTH).json()]
    assert "editar" in tipos and "mover" in tipos


def test_salvar_sem_mover_so_edita(client):
    a = criar(client)
    r = _salvar(client, a["id"], campos={"prioridade": "P2"})
    assert r.status_code == 200
    assert (r.json()["prioridade"], r.json()["estado"]) == ("P2", "banco")


def test_salvar_mesmo_estado_nao_conta_como_movimento(client):
    a = criar(client)
    r = _salvar(client, a["id"], campos={"titulo": "X"}, mover={"estado": "banco"})
    assert r.status_code == 200
    tipos = [e["tipo"] for e in client.get(f"/api/atividades/{a['id']}/eventos", auth=AUTH).json()]
    assert "mover" not in tipos


def test_salvar_com_execucao_cheia_nao_grava_nem_a_edicao(client):
    for k in range(3):
        b = criar(client, titulo=f"Ocupa {k}")
        assert _mover(client, b["id"], "em_execucao").status_code == 200
    a = criar(client, titulo="Antes")
    r = _salvar(client, a["id"], campos={"titulo": "Depois"}, mover={"estado": "em_execucao"})
    assert r.status_code == 409
    assert r.json()["erro"] == "wip"
    card = _card(client, a["id"])
    assert (card["titulo"], card["estado"]) == ("Antes", "banco")


def test_salvar_com_troca_grava_tudo(client):
    ocupam = []
    for k in range(3):
        b = criar(client, titulo=f"Ocupa {k}")
        assert _mover(client, b["id"], "em_execucao").status_code == 200
        ocupam.append(b["id"])
    a = criar(client)
    r = _salvar(client, a["id"], campos={"prioridade": "P1"},
                mover={"estado": "em_execucao", "trocar_com": ocupam[0], "destino_do_outro": "priorizada"})
    assert r.status_code == 200, r.text
    assert (r.json()["estado"], r.json()["prioridade"]) == ("em_execucao", "P1")
    assert _card(client, ocupam[0])["estado"] == "priorizada"


def test_salvar_travar_usa_motivo_editado_no_mesmo_salvar(client):
    a = criar(client)
    r = _salvar(client, a["id"], campos={"motivo_bloqueio": "Sem acesso", "condicao_desbloqueio": "Receber senha",
                                         "data_revisao": "2026-12-01"}, mover={"estado": "travada"})
    assert r.status_code == 200, r.text
    assert (r.json()["estado"], r.json()["motivo_bloqueio"]) == ("travada", "Sem acesso")


def test_salvar_com_versao_velha_nao_move(client):
    a = criar(client)
    r = _salvar(client, a["id"], campos={"titulo": "X"}, versao="2000-01-01T00:00:00",
                mover={"estado": "priorizada"})
    assert r.status_code == 409
    assert r.json()["erro"] == "versao_velha"
    assert _card(client, a["id"])["estado"] == "banco"


# --- B11: validação ---------------------------------------------------------------
def test_responsavel_fora_da_lista_recusado_na_edicao(client):
    a = criar(client)
    r = client.put(f"/api/atividades/{a['id']}", json={"responsavel": "Fulano"}, auth=AUTH)
    assert r.status_code == 422
    assert r.json()["erro"] == "responsavel"


def test_responsavel_da_lista_dono_e_vazio_passam(client):
    a = criar(client)
    for valor in ("Nira", "dono", "", None):
        r = client.put(f"/api/atividades/{a['id']}", json={"responsavel": valor}, auth=AUTH)
        assert r.status_code == 200, (valor, r.text)


def test_responsavel_legado_fora_da_lista_se_mantem(client):
    a = criar(client)
    from app import db
    with db.conectar() as conn:
        conn.execute("UPDATE atividades SET responsavel = 'Antigo' WHERE id = ?", (a["id"],))
        conn.commit()
    # O drawer devolve o mesmo valor junto com outra edição: não pode barrar.
    r = client.put(f"/api/atividades/{a['id']}", json={"responsavel": "Antigo", "titulo": "Y"}, auth=AUTH)
    assert r.status_code == 200, r.text


def test_textos_longos_tem_teto(client):
    a = criar(client)
    r = client.put(f"/api/atividades/{a['id']}", json={"descricao": "x" * 50001}, auth=AUTH)
    assert r.status_code == 422
    assert "50000" in r.json()["mensagem"]
    assert client.put(f"/api/atividades/{a['id']}", json={"descricao": "x" * 50000}, auth=AUTH).status_code == 200
    r = client.post(f"/api/atividades/{a['id']}/comentarios", json={"texto": "y" * 20001}, auth=AUTH)
    assert r.status_code == 422
    r = client.post("/api/atividades", json={"titulo": "T", "agencia": "boreal", "cliente": "Lunaris",
                                             "previsao_conclusao": "2026-12-01", "prompt": "z" * 50001},
                    auth=AUTH)
    assert r.status_code == 422


def test_listas_de_ids_tem_teto(client):
    a = criar(client)
    r = client.post("/api/atividades/reordenar", json={"estado": "banco", "ids": list(range(1, 1002))}, auth=AUTH)
    assert r.status_code == 422
    assert "1000 itens" in r.json()["mensagem"]
    r = _mover(client, a["id"], "priorizada", ids_coluna=list(range(1, 1002)))
    assert r.status_code == 422


def test_travada_nao_perde_motivo_por_edicao(client):
    a = criar(client)
    _travar(client, a["id"])
    for campo in ("motivo_bloqueio", "condicao_desbloqueio", "data_revisao"):
        r = client.put(f"/api/atividades/{a['id']}", json={campo: "  " if campo != "data_revisao" else None},
                       auth=AUTH)
        assert r.status_code == 422, campo
        assert r.json()["erro"] == "bloqueio"
    card = _card(client, a["id"])
    assert card["motivo_bloqueio"] == "Esperando cliente"
    # Trocar o motivo por outro não vazio continua permitido.
    assert client.put(f"/api/atividades/{a['id']}", json={"motivo_bloqueio": "Outro"}, auth=AUTH).status_code == 200


def test_mover_para_travada_com_motivo_em_branco_recusa(client):
    a = criar(client)
    r = _mover(client, a["id"], "travada", motivo_bloqueio="   ", condicao_desbloqueio="c", data_revisao="2026-12-01")
    assert r.status_code == 422
    assert r.json()["faltando"] == ["motivo"]
