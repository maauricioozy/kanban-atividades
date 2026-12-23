"""Mudar a lista de espaços não esconde os cartões que já existem."""
import os
import subprocess
import sys

from ajuda import criar
from app import config


def test_espaco_com_cartao_continua_no_quadro(client):
    criar(client, agencia="atlas")
    assert config.espacos_com_cartoes() == ["atlas"]
    ambiente = os.environ | {"KANBAN_ESPACOS": '{"casa":"Casa"}', "PYTHONIOENCODING": "utf-8"}
    r = subprocess.run([sys.executable, "-c", "from app import config; print(config.ESPACOS)"], cwd=config.RAIZ,
                       env=ambiente, capture_output=True, encoding="utf-8", check=True)
    assert r.stdout.strip() == "{'casa': 'Casa', 'atlas': 'Atlas'}"
