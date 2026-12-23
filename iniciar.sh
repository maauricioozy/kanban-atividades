#!/bin/sh
# Prepara o Kanban na primeira vez e abre o quadro no navegador. Para ver o exemplo: ./iniciar.sh --demo
cd "$(dirname "$0")" || exit 1
if ! cmp -s requirements.txt .venv/pronto || ! .venv/bin/python -c "" 2>/dev/null; then
  if ! python3 -c 'import sys; sys.exit(sys.version_info[:2] < (3, 12))' 2>/dev/null; then
    echo "O Kanban precisa do Python 3.12 ou mais novo: https://www.python.org/downloads/"
    exit 1
  fi
  echo "Preparando o Kanban. Na primeira vez demora cerca de um minuto."
  python3 -m venv --clear .venv && .venv/bin/python -m pip install -q --disable-pip-version-check -r requirements.txt || exit 1
  cp requirements.txt .venv/pronto
fi
exec .venv/bin/python run_local.py --abrir "$@"
