"""Atalhos compartilhados pelos testes."""
AUTH = ("dono", "senha-teste")
# Data qualquer valida: todo card criado pela API precisa nascer com previsao.
PRAZO = "2026-12-31"
# Cabecalho anti-CSRF exigido nas escritas autenticadas por cookie.
H_APP = {"X-Kanban": "1"}


def criar(client, **kw):
    base = {"titulo": "Tarefa X", "agencia": "atlas", "cliente": "interno", "previsao_conclusao": PRAZO}
    base.update(kw)
    r = client.post("/api/atividades", json=base, auth=AUTH)
    assert r.status_code == 201, r.text
    return r.json()
