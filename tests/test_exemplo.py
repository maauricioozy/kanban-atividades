"""O quadro da demonstração é o primeiro contato de quem baixa o app: precisa abrir pronto e legível."""
import os
import sqlite3
import subprocess
import sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent


def _rodar(banco):
    env = {k: v for k, v in os.environ.items() if not k.startswith("KANBAN_")}
    return subprocess.run([sys.executable, str(RAIZ / "scripts" / "exemplo.py")], capture_output=True,
                          env={**env, "KANBAN_DB": str(banco), "PYTHONIOENCODING": "utf-8"}, encoding="utf-8")


def test_exemplo_monta_o_quadro_e_recusa_banco_com_dados(tmp_path):
    banco = tmp_path / "exemplo.db"
    r = _rodar(banco)
    assert r.returncode == 0, r.stderr
    with sqlite3.connect(banco) as conn:
        por_estado = dict(conn.execute("SELECT estado, COUNT(*) FROM atividades GROUP BY estado"))
    assert por_estado["em_execucao"] == 3 and por_estado["priorizada"] == 6 and por_estado["travada"] == 3
    assert por_estado["delegada"] == 3 and por_estado["finalizada"] >= 20
    r = _rodar(banco)
    assert r.returncode != 0 and "já tem cartões" in r.stderr
