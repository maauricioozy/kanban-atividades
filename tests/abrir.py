"""Abre o Kanban como uma pessoa abriria, pelo iniciar.bat ou iniciar.sh, e confere se o quadro responde.

Uso: python tests/abrir.py
Prepara tudo do zero em uma pasta temporária: abre o exemplo, depois o quadro de verdade, grava um
cartão, fecha, abre de novo e confere se o cartão continua lá. No fim, liga sem o --abrir, como num
servidor, e confere que sem senha ninguém entra.
"""
import json
import os
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
WINDOWS = os.name == "nt"
with socket.socket() as s:
    s.bind(("127.0.0.1", 0))
    PORTA = str(s.getsockname()[1])
URL = f"http://127.0.0.1:{PORTA}"


def pedir(caminho, corpo=None):
    dados = json.dumps(corpo).encode() if corpo else None
    with urllib.request.urlopen(urllib.request.Request(URL + caminho, dados, {"Content-Type": "application/json"}), timeout=10) as r:
        return json.load(r)


def abrir(pasta, *extra, servidor=False):
    # Um navegador de mentira, para o teste não abrir janela em ninguém.
    nada = Path(sys.executable).as_posix()
    env = {k: v for k, v in os.environ.items() if not k.startswith("KANBAN_")} | {"KANBAN_PORT": PORTA, "BROWSER": f'"{nada}" -c "" %s'}
    comando = ["cmd", "/c", ".\\iniciar.bat", *extra] if WINDOWS else ["./iniciar.sh", *extra]
    if servidor:
        comando = [str(pasta / ".venv" / ("Scripts/python.exe" if WINDOWS else "bin/python")), "run_local.py"]
    inicio = time.time()
    p = subprocess.Popen(comando, cwd=pasta, env=env, stdin=subprocess.DEVNULL, start_new_session=not WINDOWS)
    while time.time() - inicio < 240:
        try:
            pedir("/api/config")
            print(f"abriu em {time.time() - inicio:.0f} s {' '.join(extra)}", flush=True)
            return p
        except urllib.error.HTTPError as e:
            assert servidor and e.code == 401, e
            return p
        except OSError:
            if p.poll() is not None:
                sys.exit(f"Fechou sozinho, com código {p.returncode}.")
            time.sleep(0.5)
    fechar(p)
    sys.exit("Não respondeu em 4 minutos.")


def fechar(p):
    if WINDOWS:
        subprocess.run(["taskkill", "/PID", str(p.pid), "/T", "/F"], capture_output=True)
    else:
        os.killpg(p.pid, signal.SIGTERM)
    p.wait(20)
    time.sleep(1)


with tempfile.TemporaryDirectory(prefix="kanban abrir ", ignore_cleanup_errors=True) as temp:
    pasta = Path(temp) / "kanban"
    shutil.copytree(RAIZ, pasta, ignore=shutil.ignore_patterns(".git", ".venv", "data", ".env", "shots", "__pycache__", ".pytest_cache"))
    p = abrir(pasta, "--demo")
    assert len(pedir("/api/atividades")) > 20, "o exemplo veio vazio"
    fechar(p)
    assert not (pasta / "data" / "kanban.db").exists(), "o exemplo encostou no quadro de verdade"

    p = abrir(pasta)
    assert pedir("/api/atividades") == [], "o quadro novo deveria estar vazio"
    novo = {"titulo": "Comprar pão", "agencia": "casa", "cliente": "Casa", "previsao_conclusao": "2030-01-01"}
    pedir("/api/atividades", novo)
    fechar(p)

    p = abrir(pasta)
    assert [a["titulo"] for a in pedir("/api/atividades")] == ["Comprar pão"], "o cartão sumiu ao reabrir"
    fechar(p)

    p = abrir(pasta, servidor=True)
    try:
        pedir("/api/atividades")
        sys.exit("Sem senha, o servidor deixou entrar.")
    except urllib.error.HTTPError as e:
        assert e.code == 401
    fechar(p)
print("OK")
