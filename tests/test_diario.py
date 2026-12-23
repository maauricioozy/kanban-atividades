"""Fluxos de edição e foco, com banco de teste."""
from datetime import datetime, timedelta

from ajuda import AUTH, criar
from app import config


def test_comentar_e_salvar_uma_vez(client):
    card = criar(client)
    url = "/api/atividades/%d" % card["id"]
    corpo = {"campos": {"titulo": "Novo"}, "versao": card["atualizado_em"],
             "comentario": "  Pendência  ", "chave_comentario": "teste-salvar"}
    assert client.post(url+"/salvar", json=corpo, auth=AUTH).status_code == 200
    assert client.post(url+"/salvar", json=corpo, auth=AUTH).json()["repetida"]
    salvo = client.get(url, auth=AUTH).json()
    assert salvo["titulo"] == "Novo"
    assert [c["texto"] for c in salvo["comentarios"]].count("Pendência") == 1
    assert client.post(url+"/salvar", json=dict(corpo, comentario="Outra"), auth=AUTH).status_code == 409
    avulso = {"chave": "avulso-1", "texto": "Conferi"}
    r1, r2 = [client.post(url+"/comentarios", json=avulso, auth=AUTH).json() for _ in range(2)]
    assert r1["id"] == r2["id"]


def test_salvar_falhou_preserva_tudo(client):
    for _ in range(3):
        criar(client, estado="em_execucao")
    card = criar(client)
    url = "/api/atividades/%d" % card["id"]
    corpo = {"campos": {"titulo": "Novo"}, "mover": {"estado": "em_execucao"},
             "comentario": "Pendente", "chave_comentario": "teste-repetir"}
    assert client.post(url+"/salvar", json=corpo, auth=AUTH).status_code == 409
    velho = client.get(url, auth=AUTH).json()
    assert velho["titulo"] == card["titulo"]
    assert not any(c["texto"] == "Pendente" for c in velho["comentarios"])
    corpo["mover"]["estado"] = "priorizada"
    assert client.post(url+"/salvar", json=corpo, auth=AUTH).status_code == 200
    assert any(c["texto"] == "Pendente" for c in client.get(url, auth=AUTH).json()["comentarios"])


def test_desfaz_bloqueio_e_recusa_versao_antiga(client):
    campos = dict(motivo_bloqueio="Aguardando", condicao_desbloqueio="Receber", data_revisao="2026-12-21")
    card = criar(client, estado="travada", **campos)
    url = "/api/atividades/%d/mover" % card["id"]
    f = client.patch(url, json={"estado": "finalizada"}, auth=AUTH).json()
    undo = dict(estado="travada", desfazer=True, versao=f["atualizado_em"], **campos)
    r = client.patch(url, json=undo, auth=AUTH).json()
    assert r["estado"] == "travada" and not r["data_conclusao"]
    assert all(r[k] == v for k, v in campos.items())
    assert client.patch(url, json=undo, auth=AUTH).status_code == 409


def test_foco_dia_reenvio_e_filtros(client):
    ontem = config.hoje()-timedelta(days=1)
    inicio = datetime(ontem.year, ontem.month, ontem.day, 23, 59, 40, tzinfo=config.FUSO)
    card = criar(client, agencia="pessoal", cliente="Clube", estado="em_execucao")
    url = "/api/atividades/%d" % card["id"]
    corpo = dict(inicio_ms=int(inicio.timestamp()*1000), chave="relogio-1")
    for segundos in [12, 35, 35, 18]:
        assert client.post(url+"/foco", json=dict(corpo, segundos=segundos), auth=AUTH).status_code == 200
    assert client.get(url, auth=AUTH).json()["foco_segundos"] == 35
    assert client.get("/api/atividades", auth=AUTH).json()[0]["foco_segundos"] == 35
    def met(filtro):
        return client.get("/api/metricas?"+filtro, auth=AUTH).json()["foco"]
    todas = client.get("/api/metricas?periodo=7", auth=AUTH).json()
    assert todas["agencia"] == ""
    assert {f["agencia"]: f["foco_segundos"] for f in todas["por_agencia"]}["pessoal"] == 35
    filtrada = client.get("/api/metricas?periodo=7&agencia=pessoal", auth=AUTH).json()
    assert filtrada["agencia"] == "pessoal"
    assert met("periodo=1")[0]["segundos"] == 15
    assert met("periodo=7&agencia=pessoal&cliente=Clube")[0]["segundos"] == 35
    assert met("agencia=atlas") == met("cliente=Outro") == []
    assert client.post(url+"/foco", json=dict(corpo, segundos=6000), auth=AUTH).status_code == 422


def test_troca_exige_versoes_dos_dois_cartoes(client):
    def url(a):
        return "/api/atividades/%d" % a["id"]

    sai = criar(client, estado="em_execucao")
    entra = criar(client, estado="priorizada")
    troca = dict(estado="em_execucao", trocar_com=sai["id"], destino_do_outro="priorizada",
                 versao=entra["atualizado_em"], versao_outro=sai["atualizado_em"])
    alterado = client.put(url(sai), json={"titulo": "Mudou em outra aba"}, auth=AUTH).json()
    assert client.patch(url(entra)+"/mover", json=troca, auth=AUTH).status_code == 409
    assert client.get(url(entra), auth=AUTH).json()["estado"] == "priorizada"
    troca["versao_outro"] = alterado["atualizado_em"]
    feito = client.patch(url(entra)+"/mover", json=troca, auth=AUTH).json()
    assert feito["troca"]["id"] == sai["id"]
    inversa = dict(estado="em_execucao", trocar_com=entra["id"], destino_do_outro="priorizada",
                   versao=feito["troca"]["versao"], versao_outro=feito["atualizado_em"])
    assert client.patch(url(sai)+"/mover", json=inversa, auth=AUTH).status_code == 200
    assert client.get(url(sai), auth=AUTH).json()["estado"] == "em_execucao"
    assert client.get(url(entra), auth=AUTH).json()["estado"] == "priorizada"
