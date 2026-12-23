"""Configuracao comum dos testes: banco temporario isolado e cliente HTTP.

O ambiente e montado ANTES de importar o app (config le as variaveis na hora).
"""
import os
import tempfile
from pathlib import Path

import pytest

RAIZ = Path(__file__).resolve().parent.parent

os.environ["KANBAN_USER"] = "dono"
os.environ["KANBAN_PASSWORD"] = "senha-teste"
os.environ["KANBAN_SESSION_SECRET"] = "segredo-de-sessao-so-para-testes-0123456789"
# Garante que o bypass de loopback (dev) nunca interfere nos testes de auth.
os.environ["KANBAN_DEV_TRUST_LOCAL"] = "0"
os.environ["KANBAN_WIP_LIMIT"] = "3"
os.environ["KANBAN_DIAS_ARQUIVAR"] = "14"
os.environ["KANBAN_ESPACOS"] = '{"atlas":"Atlas","boreal":"Boreal","pessoal":"Pessoal"}'
os.environ["KANBAN_EQUIPE"] = "Orim, Nira, Lume, Ziri, Tavi"
_TMP = tempfile.mkdtemp(prefix="kanban-testes-")
os.environ["KANBAN_DB"] = os.path.join(_TMP, "teste.db")
os.environ["KANBAN_CLIENTES_YAML"] = str(RAIZ / "tests" / "fixtures" / "clientes.yaml")

from fastapi.testclient import TestClient  # noqa: E402

from app.limitador import limitador  # noqa: E402
from app.main import app  # noqa: E402


def _apagar_banco() -> None:
    cam = os.environ["KANBAN_DB"]
    for ext in ("", "-wal", "-shm"):
        try:
            os.remove(cam + ext)
        except FileNotFoundError:
            pass


@pytest.fixture
def client():
    _apagar_banco()
    limitador.resetar()
    with TestClient(app) as c:
        yield c
