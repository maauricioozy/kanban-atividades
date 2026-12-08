#!/bin/sh
set -eu
python3 - "$@" <<'PY'
import sqlite3
import sys
from pathlib import Path

origem, destino = map(Path, sys.argv[1:])
with destino.open("xb"):
    pass
try:
    with sqlite3.connect(origem.resolve().as_uri() + "?mode=ro", uri=True) as banco, sqlite3.connect(destino) as copia:
        banco.backup(copia)
        if copia.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
            raise ValueError("Falha de integridade na cópia.")
except BaseException:
    destino.unlink()
    raise
PY
