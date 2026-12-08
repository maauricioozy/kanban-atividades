"""Triagem pelo histórico integral (B6) e a leitura que compara antes de baixar (B2).

Cobre identidade da ocorrência, ingerir, decidir, restaurar, paginação, hashes, recibos
e a similaridade de duplicata (0,72). Tudo com leitor falso: nenhum teste usa a rede.
"""
import json
from datetime import datetime, timedelta, timezone
from difflib import SequenceMatcher

import pytest

from ajuda import AUTH, criar
from app import config, db, historico_triagem as ht, regras

RESUMO = """Reunião com cliente

Próximos passos:
- [Dono] Enviar a proposta revisada para o cliente até 2026-11-20
- Ajustar o orçamento da campanha de busca
- Não precisa refazer o site?

Detalhes
Conversa sobre o orçamento.
"""


def _doc(ident, texto=RESUMO, **kw):
    base = {"id": ident, "title": "Reunião " + ident, "date": "2026-11-05", "scope": "boreal", "client": "Cliente Teste",
            "kind": "summary", "status": "complete", "source": "voz_local", "text": texto,
            "total_characters": len(texto), "sha256": ht.hash_text(texto), "next_offset": None,
            "updated_at": "2026-11-05T10:00:00+00:00"}
    base.update(kw)
    return base


class Leitor:
    """Catálogo e documentos falsos, contando quantas vezes cada documento foi baixado."""

    def __init__(self, docs, paginas=None):
        self.docs = docs
        self.paginas = paginas or {}
        self.baixados = []

    def __call__(self, caminho):
        if caminho.startswith("/meetings?"):
            if "kind=summary" in caminho:
                itens = [{"id": i, "status": "complete", "updated_at": d.get("updated_at") if isinstance(d, dict) else None}
                         for i, d in self.docs.items()]
                return {"items": itens, "next_offset": None}
            return {"items": [], "next_offset": None}
        ident, _, consulta = caminho.split("/meetings/")[1].partition("?")
        offset = int(dict(x.split("=") for x in consulta.split("&"))["offset"])
        if offset:
            return self.paginas[(ident, offset)]
        self.baixados.append(ident)
        alvo = self.docs[ident]
        if isinstance(alvo, Exception):
            raise alvo
        return alvo


def _sync(leitor):
    with db.conectar() as conn:
        return ht.sincronizar(conn, reader=leitor)


def _pendentes():
    with db.conectar() as conn:
        return ht.listar(conn)


# --- identidade da ocorrência -------------------------------------------------
def test_ocorrencia_pela_conferencia_ignora_titulo():
    a = {"id": "x1", "scope": "boreal", "conference_record": "conf/1", "title": "A"}
    b = {"id": "x2", "scope": "boreal", "conference_record": "conf/1", "title": "B"}
    assert ht.ocorrencia(a) == ht.ocorrencia(b)
    assert ht.ocorrencia(a) != ht.ocorrencia(dict(a, scope="atlas"))  # espaço separa sempre


def test_ocorrencia_meet_junta_resumo_e_transcricao_pelo_horario():
    resumo = {"id": "s", "scope": "boreal", "source": "google_meet",
              "original_drive_path": "Meet/Cópia de Reunião Acme - 2026/11/05 18:22 GMT-03:00 - Anotações do Gemini"}
    transcricao = {"id": "t", "scope": "boreal", "source": "google_meet",
                   "original_drive_path": "Meet/Reunião Acme - 2026/11/05 18:22 GMT-03:00 - Transcrição"}
    outro_horario = dict(transcricao, id="u", original_drive_path="Meet/Reunião Acme - 2026/11/12 18:22 - Transcrição")
    assert ht.ocorrencia(resumo) == ht.ocorrencia(transcricao)
    assert ht.ocorrencia(resumo) != ht.ocorrencia(outro_horario)


def test_ocorrencia_meet_sem_horario_fica_separada():
    a = {"id": "a", "scope": "boreal", "source": "google_meet", "original_drive_path": "Meet/Reunião semanal", "original_drive_id": "d1"}
    b = dict(a, id="b", original_drive_id="d2")
    assert ht.ocorrencia(a) != ht.ocorrencia(b)  # mesma sala, sem horário: nunca junta


# --- ingerir e extrair --------------------------------------------------------
def test_ingerir_extrai_so_a_lista_e_nao_repete(client):
    leitor = Leitor({"m1": _doc("m1")})
    assert _sync(leitor) == []
    reuniao = _pendentes()[0]
    textos = [c["texto"] for c in reuniao["candidatas"]]
    assert textos == ["Enviar a proposta revisada para o cliente até 2026-11-20", "Ajustar o orçamento da campanha de busca"]
    prop = reuniao["candidatas"][0]
    assert prop["responsavel"] == "Dono" and prop["previsao"] == "2026-11-20" and prop["agencia"] == "boreal"
    assert "Enviar a proposta" in RESUMO[prop["inicio"]:prop["fim"]]
    with db.conectar() as conn:
        assert ht.ingerir(conn, _doc("m1")) is False  # mesma revisão e extrator: nada muda


def test_revisao_nova_retira_item_que_saiu_da_fonte(client):
    _sync(Leitor({"m1": _doc("m1")}))
    novo = RESUMO.replace("- Ajustar o orçamento da campanha de busca\n", "")
    _sync(Leitor({"m1": _doc("m1", novo, updated_at="2026-11-05T11:00:00+00:00")}))
    textos = [c["texto"] for c in _pendentes()[0]["candidatas"]]
    assert textos == ["Enviar a proposta revisada para o cliente até 2026-11-20"]
    with db.conectar() as conn:
        estados = sorted(r["estado"] for r in conn.execute("SELECT estado FROM triagem_acoes"))
    assert estados == ["pending", "superseded"]  # histórico preservado


def test_documento_sem_lista_vai_para_revisao_manual(client):
    _sync(Leitor({"m2": _doc("m2", "Conversa corrida, vamos enviar depois.")}))
    reuniao = _pendentes()[0]
    assert reuniao["candidatas"] == [] and reuniao["revisao_manual"] is True


# --- paginação e hashes -------------------------------------------------------
def test_paginacao_junta_o_texto_inteiro(client):
    inteiro = _doc("p1")
    meio = len(RESUMO) // 2
    primeira = dict(inteiro, text=RESUMO[:meio], next_offset=meio)
    leitor = Leitor({"p1": primeira}, {("p1", meio): {"sha256": inteiro["sha256"], "offset": meio, "text": RESUMO[meio:], "next_offset": None}})
    assert _sync(leitor) == []
    assert len(_pendentes()[0]["candidatas"]) == 2


def test_pagina_de_outra_versao_fica_para_depois(client):
    primeira = dict(_doc("p2"), text=RESUMO[:10], next_offset=10)
    leitor = Leitor({"p2": primeira}, {("p2", 10): {"sha256": "outra", "offset": 10, "text": RESUMO[10:], "next_offset": None}})
    falhas = _sync(leitor)
    assert [f["id"] for f in falhas] == ["p2"] and "mudou" in falhas[0]["detalhe"]


def test_paginacao_que_nao_avanca_falha(client):
    primeira = dict(_doc("p3"), text=RESUMO[:10], next_offset=10)
    leitor = Leitor({"p3": primeira}, {("p3", 10): {"sha256": primeira["sha256"], "offset": 10, "text": RESUMO[10:20], "next_offset": 10}})
    assert [f["id"] for f in _sync(leitor)] == ["p3"]


def test_hash_da_fonte_diferente_nao_entra(client):
    leitor = Leitor({"h1": _doc("h1", source_sha256="0" * 64), "h2": _doc("h2", source_sha256=ht.hash_text(RESUMO))})
    falhas = _sync(leitor)
    assert [f["id"] for f in falhas] == ["h1"] and "hash" in falhas[0]["detalhe"]
    with db.conectar() as conn:
        assert [r["id"] for r in conn.execute("SELECT id FROM triagem_documentos")] == ["h2"]


def test_catalogo_que_nao_avanca_sobe_excecao(client):
    def leitor(caminho):
        return {"items": [], "next_offset": 0}
    with pytest.raises(ValueError):
        _sync(leitor)


# --- B2: comparar antes de baixar ---------------------------------------------
def test_reuniao_sem_mudanca_no_catalogo_nao_e_baixada_de_novo(client):
    leitor = Leitor({"c1": _doc("c1")})
    _sync(leitor)
    _sync(leitor)
    assert leitor.baixados == ["c1"]
    leitor.docs["c1"] = _doc("c1", updated_at="2026-11-06T09:00:00+00:00")
    _sync(leitor)
    assert leitor.baixados == ["c1", "c1"]  # mudou no catálogo: baixa e confere


def test_falha_nao_marca_e_tenta_de_novo(client):
    leitor = Leitor({"c2": _doc("c2", source_sha256="0" * 64)})
    _sync(leitor)
    _sync(leitor)
    assert leitor.baixados == ["c2", "c2"]


def test_marca_vencida_ou_de_outro_extrator_baixa_de_novo(client, monkeypatch):
    leitor = Leitor({"c3": _doc("c3")})
    _sync(leitor)
    with db.conectar() as conn:
        marca = json.loads(conn.execute("SELECT valor FROM triagem_estado WHERE chave='catalogo:c3'").fetchone()["valor"])
        marca["visto_em"] = (datetime.now(timezone.utc) - timedelta(hours=7)).isoformat()
        conn.execute("UPDATE triagem_estado SET valor=? WHERE chave='catalogo:c3'", (json.dumps(marca),))
        conn.commit()
    _sync(leitor)
    assert leitor.baixados == ["c3", "c3"]
    monkeypatch.setattr(ht, "EXTRATOR", "proximos-passos-v3")
    _sync(leitor)
    assert leitor.baixados == ["c3", "c3", "c3"]


def test_url_do_historico_vem_da_configuracao(monkeypatch):
    from app import config
    monkeypatch.setenv("KANBAN_HISTORICO_URL", "http://historico.invalid/")
    assert config.historico_url() == "http://historico.invalid"
    monkeypatch.delenv("KANBAN_HISTORICO_URL")
    assert config.historico_url() == ""


# --- decidir e restaurar --------------------------------------------------------
def test_descartar_exige_o_dono_motivo_e_revisao_atual(client):
    _sync(Leitor({"d1": _doc("d1")}))
    c = _pendentes()[0]["candidatas"][1]
    with db.conectar() as conn:
        with pytest.raises(regras.ErroRegra) as e:
            ht.decidir(conn, c["acao_id"], c["revisao"], "motivo", "token:agente")
        assert e.value.http_status == 403
        with pytest.raises(regras.ErroRegra) as e:
            ht.decidir(conn, c["acao_id"], c["revisao"], "  ", "dono")
        assert e.value.codigo == "motivo_obrigatorio"
        with pytest.raises(regras.ErroRegra) as e:
            ht.decidir(conn, c["acao_id"], "velha", "motivo", "dono")
        assert e.value.codigo == "revisao_mudou"
    r = client.post(f"/api/triagem-acoes/{c['acao_id']}/descartar", json={"revisao": c["revisao"], "motivo": "Já feito"}, auth=AUTH)
    assert r.status_code == 200
    assert [x["texto"] for x in _pendentes()[0]["candidatas"]] == ["Enviar a proposta revisada para o cliente até 2026-11-20"]
    recibo = client.get("/api/triagem-descartadas", auth=AUTH).json()["itens"][0]
    assert recibo["motivo"] == "Já feito" and recibo["acao_id"] == c["acao_id"]


def test_restaurar_devolve_a_sugestao(client):
    _sync(Leitor({"d2": _doc("d2")}))
    c = _pendentes()[0]["candidatas"][1]
    client.post(f"/api/triagem-acoes/{c['acao_id']}/descartar", json={"revisao": c["revisao"], "motivo": "Errado"}, auth=AUTH)
    r = client.post(f"/api/triagem-acoes/{c['acao_id']}/restaurar", auth=AUTH)
    assert r.status_code == 200
    assert len(_pendentes()[0]["candidatas"]) == 2
    assert client.get("/api/triagem-descartadas", auth=AUTH).json()["itens"] == []
    again = client.post(f"/api/triagem-acoes/{c['acao_id']}/restaurar", auth=AUTH)
    assert again.status_code == 409 and again.json()["erro"] == "descarte_ausente"


# --- aprovação com recibo -----------------------------------------------------
def _aprovar(client, reuniao, c, **kw):
    tarefa = {"texto": c["texto"], "agencia": "boreal", "projeto": "Cliente Teste", "responsavel": "Dono",
              "previsao": "2026-11-20", "acao_id": c["acao_id"], "revisao": c["revisao"]}
    tarefa.update(kw)
    return client.post(f"/api/triagem/{reuniao['triage_id']}/aprovar",
                       json={"titulo_reuniao": reuniao["titulo"], "tarefas": [tarefa]}, auth=AUTH)


def test_aprovar_cria_card_e_recibo_e_nao_duplica(client):
    _sync(Leitor({"a1": _doc("a1")}))
    reuniao = _pendentes()[0]
    c = reuniao["candidatas"][0]
    r = _aprovar(client, reuniao, c)
    assert r.status_code == 200, r.text
    corpo = r.json()
    assert corpo["estado_recibo"] == "complete" and len(corpo["criados"]) == 1
    card = client.get(f"/api/atividades/{corpo['criados'][0]}", auth=AUTH).json()
    assert card["chave_externa"] == "triagem:" + c["acao_id"] and card["origem"] == "reuniao"
    assert f"Recibo: {corpo['recibo_id']}" in card["descricao"]
    assert client.get(f"/api/triagem-recibos/{corpo['recibo_id']}", auth=AUTH).json()["criados"] == corpo["criados"]
    # A mesma aprovação repetida devolve o mesmo recibo, sem card novo.
    de_novo = client.post(f"/api/triagem/{reuniao['triage_id']}/aprovar",
                          json={"titulo_reuniao": reuniao["titulo"], "tarefas": [{**{"texto": c["texto"], "agencia": "boreal", "projeto": "Cliente Teste",
                                "responsavel": "Dono", "previsao": "2026-11-20", "acao_id": c["acao_id"], "revisao": c["revisao"]}}]}, auth=AUTH)
    assert de_novo.json()["recibo_id"] == corpo["recibo_id"]
    assert len([a for a in client.get("/api/atividades", auth=AUTH).json() if a.get("chave_externa", "").startswith("triagem:")]) == 1


def test_aprovar_exige_cliente_e_responsavel(client):
    _sync(Leitor({"a2": _doc("a2")}))
    reuniao = _pendentes()[0]
    r = _aprovar(client, reuniao, reuniao["candidatas"][0], responsavel="")
    assert r.status_code == 422 and r.json()["erro"] == "classificacao_pendente"


def test_aprovar_com_revisao_velha_recusa(client):
    _sync(Leitor({"a3": _doc("a3")}))
    reuniao = _pendentes()[0]
    r = _aprovar(client, reuniao, reuniao["candidatas"][0], revisao="velha")
    assert r.status_code == 409 and r.json()["erro"] == "revisao_mudou"


def test_recibo_inconsistente_e_apontado_sem_recriar(client):
    _sync(Leitor({"a4": _doc("a4")}))
    reuniao = _pendentes()[0]
    corpo = _aprovar(client, reuniao, reuniao["candidatas"][0]).json()
    with db.conectar() as conn:
        conn.execute("UPDATE atividades SET chave_externa=NULL WHERE id=?", (corpo["criados"][0],))
        conn.commit()
    r = client.get(f"/api/triagem-recibos/{corpo['recibo_id']}", auth=AUTH)
    assert r.status_code == 409 and r.json()["erro"] == "recibo_inconsistente"


# --- duplicata (0,72) -----------------------------------------------------------
def test_duplicata_pede_confirmacao_e_respeita_a_agencia(client):
    _sync(Leitor({"u1": _doc("u1")}))
    reuniao = _pendentes()[0]
    c = reuniao["candidatas"][1]
    criar(client, titulo="Ajustar orçamento da campanha de busca", agencia="boreal", cliente="Cliente Teste")
    r = _aprovar(client, reuniao, c, texto=c["texto"])
    assert r.status_code == 409 and r.json()["erro"] == "duplicata_revisar"
    ok = _aprovar(client, reuniao, c, confirmar_duplicata=True)
    assert ok.status_code == 200, ok.text
    with db.conectar() as conn:
        # Mesmo texto em outro espaço nunca é comparado.
        assert ht.duplicatas(conn, c["texto"], "atlas", "Cliente Teste") == []


def test_limite_de_similaridade_e_072(client):
    base = "Enviar proposta revisada"
    perto = "Enviar a proposta revisada"
    longe = "Revisar contrato do fornecedor"
    assert SequenceMatcher(None, ht.normal(base), ht.normal(perto)).ratio() >= .72
    assert SequenceMatcher(None, ht.normal(base), ht.normal(longe)).ratio() < .72
    criar(client, titulo=base, agencia="boreal", cliente="Cliente Teste")
    with db.conectar() as conn:
        assert len(ht.duplicatas(conn, perto, "boreal", "Cliente Teste")) == 1
        assert ht.duplicatas(conn, longe, "boreal", "Cliente Teste") == []


# --- organizacao da triagem (Onda 2) ------------------------------------------
def test_contexto_reuniao_isola_clientes_por_agencia(client):
    r_cli = client.post("/api/clientes", json={"nome": "Oficina Isolada", "agencia": "atlas"}, auth=AUTH)
    assert r_cli.status_code in (200, 201), r_cli.text
    _sync(Leitor({"cx1": _doc("cx1", scope="nao_classificado", client=None)}))
    reuniao = _pendentes()[0]

    # Cliente da Atlas nao pode ser gravado com agencia Boreal.
    bad = client.put(
        f"/api/triagem/{reuniao['triage_id']}/contexto",
        json={"agencia": "boreal", "cliente": "Oficina Isolada", "titulo": "Alinhamento"},
        auth=AUTH,
    )
    assert bad.status_code == 422

    ok = client.put(
        f"/api/triagem/{reuniao['triage_id']}/contexto",
        json={"agencia": "atlas", "cliente": "Oficina Isolada", "titulo": "Alinhamento da oficina"},
        auth=AUTH,
    )
    assert ok.status_code == 200, ok.text
    atualizada = ok.json()["reuniao"]
    assert atualizada["agencia"] == "atlas"
    assert atualizada["cliente"] == "Oficina Isolada"
    assert atualizada["titulo_exibicao"] == "Alinhamento da oficina"
    assert all(c["agencia"] == "atlas" and c["projeto"] == "Oficina Isolada" for c in atualizada["candidatas"])


def test_descartar_lote_e_restaurar_lote(client):
    _sync(Leitor({"lt1": _doc("lt1")}))
    reuniao = _pendentes()[0]
    itens = [{"acao_id": c["acao_id"], "revisao": c["revisao"]} for c in reuniao["candidatas"]]
    assert len(itens) >= 2

    desc = client.post(
        "/api/triagem-acoes/descartar-lote",
        json={"itens": itens, "motivo": "Outras pessoas", "motivo_codigo": "outras_pessoas"},
        auth=AUTH,
    )
    assert desc.status_code == 200, desc.text
    lote_id = desc.json()["lote_id"]
    assert len(desc.json()["descartadas"]) == len(itens)
    assert [m for m in _pendentes() if m["triage_id"] == reuniao["triage_id"] and m["candidatas"]] == []

    rest = client.post(f"/api/triagem-lotes/{lote_id}/restaurar", auth=AUTH)
    assert rest.status_code == 200, rest.text
    assert len(rest.json()["restaurados"]) == len(itens)
    assert len(_pendentes()[0]["candidatas"]) == len(itens)


def test_adiar_e_reabrir_sugestoes(client):
    _sync(Leitor({"ad1": _doc("ad1")}))
    reuniao = _pendentes()[0]
    ids = [c["acao_id"] for c in reuniao["candidatas"]]

    ate = config.data_futura_iso(2)
    ad = client.post("/api/triagem-acoes/adiar", json={"acao_ids": ids, "ate": ate}, auth=AUTH)
    assert ad.status_code == 200, ad.text
    lista = _pendentes()[0]
    assert all(c["adiada"] and c["adiada_ate"] == ate for c in lista["candidatas"])
    st = client.get("/api/triagem/status", auth=AUTH).json()
    assert st["resumo"]["atuais_reunioes"] == 0
    assert st["resumo"]["adiadas"] == len(ids)

    rb = client.post("/api/triagem-acoes/reabrir", json={"acao_ids": ids}, auth=AUTH)
    assert rb.status_code == 200, rb.text
    st2 = client.get("/api/triagem/status", auth=AUTH).json()
    assert st2["resumo"]["atuais_reunioes"] == 1
    assert st2["resumo"]["adiadas"] == 0


def test_fonte_sem_acoes_descartar_e_restaurar_com_leitor_e_assistido(client):
    texto_tr = "Dono: Vou enviar o relatorio mensal para a clinica na segunda-feira sem falta.\nOutro: Combinado."
    doc = _doc("fm1", texto=texto_tr, kind="transcript", source="zoom_local_audio")
    _sync(Leitor({"fm1": doc}))
    pendentes = _pendentes()
    assert len(pendentes) == 1
    m = pendentes[0]
    assert m["revisao_manual"] is True
    assert m["documentos"][0]["fonte"] == "zoom_local_audio"

    # Leitor interno com paginacao por offset/limit.
    le = client.get("/api/triagem/documentos/fm1?offset=0&limit=35", auth=AUTH)
    assert le.status_code == 200
    assert le.json()["text"] == texto_tr[:35]
    assert le.json()["next_offset"] == 35

    # Extrator assistido rejeita citacao inexistente na fonte.
    fake = client.post(
        f"/api/triagem/{m['triage_id']}/acoes",
        json={
            "texto": "Fazer tarefa inventada",
            "trecho": "Frase que nao existe no documento",
            "documento_id": "fm1",
            "extrator": "assistido",
        },
        auth=AUTH,
    )
    assert fake.status_code == 422

    # Extrator assistido aceita trecho literal da fonte e cria sugestao pendente.
    cria = client.post(
        f"/api/triagem/{m['triage_id']}/acoes",
        json={
            "texto": "Enviar relatorio mensal para a clinica",
            "trecho": "Vou enviar o relatorio mensal para a clinica na segunda-feira",
            "documento_id": "fm1",
            "responsavel": "Dono",
            "previsao": "2026-11-30",
            "extrator": "assistido",
        },
        auth=AUTH,
    )
    assert cria.status_code == 200, cria.text
    acao_id_criada = cria.json()["acao_id"]
    cands_pos = _pendentes()[0]["candidatas"]
    assert len(cands_pos) == 1 and cands_pos[0]["acao_id"] == acao_id_criada
    assert cands_pos[0].get("extrator") == "assistido"

    # Fonte sem acoes separada: descartar inteira vai para fontes_descartadas e pode restaurar.
    doc2 = _doc("fm2", texto="Conversa curta sem acao.", kind="transcript", source="zoom_local_audio",
                title="Reuniao fm2", date="2026-11-06")
    _sync(Leitor({"fm2": doc2}))
    m2 = next(x for x in _pendentes() if x["revisao_manual"])
    d_fonte = client.post(f"/api/triagem/{m2['triage_id']}/descartar", json={"motivo": "Fonte ja tratada"}, auth=AUTH)
    assert d_fonte.status_code == 200
    assert [x for x in _pendentes() if x["triage_id"] == m2["triage_id"]] == []
    desc = client.get("/api/triagem-descartadas", auth=AUTH).json()
    assert len(desc["fontes_descartadas"]) == 1

    r_fonte = client.post(f"/api/triagem-fontes/{m2['triage_id']}/restaurar", auth=AUTH)
    assert r_fonte.status_code == 200
    assert any(x["triage_id"] == m2["triage_id"] for x in _pendentes())


def test_fusao_google_meet_resumo_e_transcricao_e_aprovar_com_acao_id(client):
    sid = "meet_0123456789abcdef01234567_s"
    tid = "meet_0123456789abcdef01234567_t"
    s = _doc(
        sid,
        texto="Proximos passos:\n- [Dono] Revisar campanhas da Prisma\n",
        title="Prisma x boreal - 2026/11/24 14:58 GMT-03:00 - Anotacoes do Gemini",
        source="google_meet",
        kind="summary",
        original_drive_path="Meet Recordings/Prisma x boreal - 2026/11/24 14:58 GMT-03:00 - Anotacoes do Gemini",
        scope="boreal",
        client="Prisma",
    )
    t = _doc(
        tid,
        texto="Dono: vamos revisar campanhas da Prisma hoje.",
        title="Prisma x boreal - 2026/11/24 14:58 GMT-03:00 - Transcricao",
        source="google_meet",
        kind="transcript",
        original_drive_path="Meet Recordings/Prisma x boreal - 2026/11/24 14:58 GMT-03:00 - Transcricao",
        scope="nao_classificado",
        client=None,
    )
    _sync(Leitor({sid: s, tid: t}))
    pendentes = _pendentes()
    # Mesma reuniao fundida numa entrada unica com os 2 documentos.
    assert len(pendentes) == 1
    m = pendentes[0]
    assert len(m["documentos"]) == 2
    assert not m.get("revisao_manual")
    assert m["fila"] == "atuais"

    # GET /api/triagem?sincronizar=0 nao dispara leitor externo.
    r_local = client.get("/api/triagem?sincronizar=0", auth=AUTH)
    assert r_local.status_code == 200
    assert len(r_local.json()["itens"]) == 1

    # Aprovar com duplicata retorna 409 incluindo acao_id para destaque na linha.
    cand = m["candidatas"][0]
    criar(client, titulo="Revisar campanhas da Prisma", agencia="boreal", cliente="Prisma")
    r_dup = _aprovar(client, m, cand, texto=cand["texto"])
    assert r_dup.status_code == 409
    assert r_dup.json().get("acao_id") == cand["acao_id"]


def test_backoff_de_falha_inicia_na_terceira_tentativa():
    leitor = Leitor({"err1": RuntimeError("timeout")})
    assert len(_sync(leitor)) == 1
    assert len(_sync(leitor)) == 1
    assert leitor.baixados == ["err1", "err1"]
    # 3a tentativa registra erro e entra em backoff; 4a imediata nao baixa de novo.
    assert len(_sync(leitor)) == 1
    assert len(leitor.baixados) == 3
    falhas_backoff = _sync(leitor)
    assert len(falhas_backoff) == 1 and falhas_backoff[0].get("backoff") is True
    assert len(leitor.baixados) == 3


def test_lote_exige_prazo_sem_gravacao_parcial_e_registra_origem(client):
    _sync(Leitor({"prazos": _doc("prazos")}))
    m = _pendentes()[0]
    candidatas = sorted(m["candidatas"], key=lambda c: not bool(c["previsao"]))
    tarefas = [dict(texto=c["texto"], acao_id=c["acao_id"], revisao=c["revisao"],
                    agencia="boreal", projeto="Cliente Teste", responsavel="Dono") for c in candidatas]
    assert candidatas[0]["previsao"] and not candidatas[1]["previsao"]
    url = f"/api/triagem/{m['triage_id']}/aprovar"
    payload = dict(titulo_reuniao=m["titulo"], tarefas=tarefas)
    recusada = client.post(url, auth=AUTH, json=payload)
    assert recusada.status_code == 422 and recusada.json()["erro"] == "prazo_pendente"
    with db.conectar() as conn:
        assert conn.execute("SELECT COUNT(*) FROM atividades").fetchone()[0] == 0
        assert conn.execute("SELECT COUNT(*) FROM triagem_recibos").fetchone()[0] == 0
    tarefas[1]["previsao"] = "2027-01-03"
    aprovada = client.post(url, auth=AUTH, json=payload)
    assert aprovada.status_code == 200, aprovada.text
    recibo = aprovada.json()
    assert [(p["data"], p["origem"]) for p in recibo["prazos"]] == [
        (candidatas[0]["previsao"], "fonte"), ("2027-01-03", "triagem")]
    assert client.get(f"/api/triagem-recibos/{recibo['recibo_id']}", auth=AUTH).json() == recibo
    assert client.post(url, auth=AUTH, json=payload).json() == recibo
