"""Sem senha, só este computador entra. Uma página de outro site aberta no navegador não pode entrar junto."""
import pytest

from app import auth

AQUI = {"host": "127.0.0.1:8060"}
NOVO = {"titulo": "Teste", "agencia": "pessoal", "cliente": "interno", "previsao_conclusao": "2030-01-01"}


@pytest.fixture
def local(client, monkeypatch):
    monkeypatch.setenv("KANBAN_DEV_TRUST_LOCAL", "1")
    monkeypatch.setattr(auth, "ip_cliente", lambda _: "127.0.0.1")
    return client


@pytest.mark.parametrize("extra", [
    {},
    {"origin": "http://127.0.0.1:8060", "sec-fetch-site": "same-origin"},
    {"host": "localhost:8060", "origin": "http://localhost:8060"},
])
def test_a_propria_tela_e_programas_locais_entram(local, extra):
    assert local.post("/api/atividades", json=NOVO, headers={**AQUI, **extra}).status_code == 201


@pytest.mark.parametrize("extra", [
    {"origin": "https://site-de-fora.example", "sec-fetch-site": "cross-site"},
    {"sec-fetch-site": "cross-site", "sec-fetch-mode": "no-cors"},
    {"origin": "null"},
    {"host": "site-de-fora.example:8060"},  # nome de fora apontado para 127.0.0.1
    {"origin": "http://127.0.0.1:9999", "sec-fetch-site": "same-site"},
])
def test_pagina_de_outro_site_nao_entra(local, extra):
    assert local.post("/api/atividades", json=NOVO, headers={**AQUI, **extra}).status_code == 401
    assert local.get("/api/atividades", headers={**AQUI, **extra}).status_code == 401


def test_link_de_outro_site_abre_o_quadro(local):
    r = local.get("/", headers={**AQUI, "sec-fetch-site": "cross-site", "sec-fetch-mode": "navigate"}, follow_redirects=False)
    assert r.status_code == 200


def test_outro_aparelho_continua_precisando_de_senha(local, monkeypatch):
    monkeypatch.setattr(auth, "ip_cliente", lambda _: "192.168.0.20")
    assert local.get("/api/atividades", headers=AQUI).status_code == 401
