"""Abre o Kanban neste computador, em http://127.0.0.1:8060.

Uso:  python run_local.py --abrir    seu quadro neste computador, sem senha, já no navegador
      python run_local.py --demo     quadro de exemplo, descartado ao fechar
      python run_local.py            para servidor: só entra com a senha do arquivo .env
O quadro de verdade fica em data/kanban.db. Para usar em outros aparelhos, veja deploy/README-deploy.md.
"""
import os
import socket
import subprocess
import sys
import tempfile
import threading
import time
import webbrowser
from pathlib import Path

import uvicorn

DEMO, ABRIR = "--demo" in sys.argv, "--abrir" in sys.argv
if DEMO:  # antes de carregar a configuração, que lê estes valores uma vez só
    os.environ.update(
        KANBAN_ESPACOS='{"trabalho":"Trabalho","estudos":"Estudos","casa":"Casa"}',
        KANBAN_EQUIPE="Ana, Bruno, Carla", KANBAN_DONO="alex", KANBAN_DEV_TRUST_LOCAL="1",
    )

from app import config  # noqa: E402


def ocupada(porta: int) -> bool:
    with socket.socket() as s:
        s.settimeout(0.5)
        return s.connect_ex(("127.0.0.1", porta)) == 0


def abrir_quando_responder(porta: int) -> None:
    for _ in range(100):
        if ocupada(porta):
            webbrowser.open(f"http://127.0.0.1:{porta}/")
            return
        time.sleep(0.2)


def servir(porta: int) -> None:
    print(f"\n  Kanban aberto em http://127.0.0.1:{porta}/\n  Para encerrar, feche esta janela ou aperte Ctrl+C.\n", flush=True)
    if ABRIR:
        threading.Thread(target=abrir_quando_responder, args=(porta,), daemon=True).start()
    uvicorn.run("app.main:app", host="127.0.0.1", port=porta, log_level="warning")


if __name__ == "__main__":
    porta = config.porta()
    if DEMO:
        while ocupada(porta):
            porta += 1
        with tempfile.TemporaryDirectory(prefix="kanban-demo-", ignore_cleanup_errors=True) as pasta:
            os.environ["KANBAN_DB"] = str(Path(pasta) / "demo.db")
            subprocess.run([sys.executable, str(config.RAIZ / "scripts/exemplo.py")], check=True)
            servir(porta)
    elif ocupada(porta):
        print(f"A porta {porta} já está em uso. Se for o Kanban, ele está em http://127.0.0.1:{porta}/")
        print("Se for outro programa, escolha outra porta em KANBAN_PORT, no arquivo .env.")
        if ABRIR:
            webbrowser.open(f"http://127.0.0.1:{porta}/")
    else:
        # Só com --abrir. Num servidor, o proxy também chega por 127.0.0.1, e sem senha o quadro ficaria exposto.
        if ABRIR and not config.senha():
            os.environ["KANBAN_DEV_TRUST_LOCAL"] = "1"
        servir(porta)
