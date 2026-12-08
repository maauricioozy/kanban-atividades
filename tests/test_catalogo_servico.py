from ajuda import AUTH


def test_cadastro_indisponivel_preserva_a_lista_e_origem_vazia_pode_limpar(client, monkeypatch, tmp_path):
    caminho = tmp_path / "origem.yaml"
    monkeypatch.setenv("KANBAN_CLIENTES_YAML", str(caminho))
    caminho.write_text("boreal:\n  - nome: Oficina fictícia\n", encoding="utf-8")
    assert client.post("/api/clientes/sincronizar", auth=AUTH).json()["sincronizados"] == 1
    caminho.unlink()
    assert client.post("/api/clientes/sincronizar", auth=AUTH).status_code == 503
    assert {"nome": "Oficina fictícia", "agencia": "boreal"} in client.get("/api/clientes", auth=AUTH).json()
    caminho.write_text("boreal: []", encoding="utf-8")
    assert client.post("/api/clientes/sincronizar", auth=AUTH).json()["sincronizados"] == 0
