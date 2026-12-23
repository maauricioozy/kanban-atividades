"""Roda os roteiros de navegador ao mesmo tempo, cada um com servidor, porta e banco próprios.

Uso: python tests/e2e.py [nome ...]      nomes: front, movimento, render, robustez, trava
Precisa do pacote playwright e do Microsoft Edge instalados. As fotos ficam em shots/<nome>.
"""
import os
import socket
import subprocess
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
TODOS = ["front", "movimento", "render", "robustez", "trava"]


def porta_livre() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def rodar(nome: str) -> tuple[str, int, str]:
    porta = porta_livre()
    with tempfile.TemporaryDirectory(prefix=f"kanban-e2e-{nome}-", ignore_cleanup_errors=True) as pasta:
        env = {k: v for k, v in os.environ.items() if not k.startswith("KANBAN_")} | {
            "KANBAN_DB": str(Path(pasta) / "teste.db"), "KANBAN_PORT": str(porta), "KANBAN_DEV_TRUST_LOCAL": "1",
            "KANBAN_ESPACOS": '{"atlas":"Atlas","boreal":"Boreal","pessoal":"Pessoal"}',
            "KANBAN_PASSWORD": "demo-local", "KANBAN_SESSION_SECRET": "segredo-so-dos-testes-0123456789abcdef", "PYTHONIOENCODING": "utf-8",
        }
        subprocess.run([sys.executable, "scripts/seed_demo.py"], cwd=RAIZ, env=env, check=True, stdout=subprocess.DEVNULL)
        servidor = subprocess.Popen([sys.executable, "run_local.py"], cwd=RAIZ, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            for _ in range(150):
                with socket.socket() as s:
                    if s.connect_ex(("127.0.0.1", porta)) == 0:
                        break
                time.sleep(0.2)
            r = subprocess.run([sys.executable, f"tests/e2e_{nome}.py", f"http://127.0.0.1:{porta}", str(RAIZ / "shots" / nome)], cwd=RAIZ,
                               env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, encoding="utf-8", timeout=180)
            return nome, r.returncode, r.stdout
        finally:
            servidor.terminate()
            servidor.wait(10)


if __name__ == "__main__":
    nomes = sys.argv[1:] or TODOS
    with ThreadPoolExecutor(len(nomes)) as ex:
        resultados = list(ex.map(rodar, nomes))
    for nome, codigo, saida in resultados:
        print(f"{'OK   ' if codigo == 0 else 'FALHA'} {nome}")
        if codigo:
            print("\n".join("      " + linha for linha in saida.splitlines()[-30:]))
    sys.exit(any(codigo for _, codigo, _ in resultados))
