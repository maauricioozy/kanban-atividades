"""Sobe o app localmente para desenvolvimento e testes manuais.

Uso:  python run_local.py
Le as variaveis do arquivo .env (inclusive a senha do login).
"""
import os
import sys
import tempfile
from pathlib import Path

import uvicorn

from app import config

if __name__ == "__main__":
    if sys.argv[1:] == ["--demo"]:
        import subprocess
        with tempfile.TemporaryDirectory(prefix="kanban-demo-") as pasta:
            os.environ.update(KANBAN_DB=str(Path(pasta) / "demo.db"), KANBAN_DEV_TRUST_LOCAL="1")
            subprocess.run([sys.executable, str(config.RAIZ / "scripts/seed_demo.py")], check=True)
            uvicorn.run("app.main:app", host="127.0.0.1", port=config.porta())
        sys.exit(0)
    uvicorn.run(
        "app.main:app",
        host="127.0.0.1",
        port=config.porta(),
        reload=False,
        log_level="info",
    )
