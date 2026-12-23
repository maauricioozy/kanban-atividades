#!/bin/sh
# Segue o deploy/README-deploy.md em uma máquina Linux descartável, como a do GitHub Actions.
# Cria conta, pasta e serviço no sistema: não rode no seu computador.
set -eu
sudo useradd --system --home-dir /opt/kanban --shell /usr/sbin/nologin kanban
sudo cp -r "$(dirname "$0")/.." /opt/kanban
cd /opt/kanban
sudo python3 -m venv .venv
sudo .venv/bin/pip install -q -r requirements.txt
sudo cp .env.example .env
segredo=$(python3 -c "import secrets; print(secrets.token_urlsafe(48))")
sudo sed -i "s/^KANBAN_PASSWORD=.*/KANBAN_PASSWORD=senha-teste/; s/^KANBAN_SESSION_SECRET=.*/KANBAN_SESSION_SECRET=$segredo/" .env
sudo mkdir -p data backups
sudo chown -R kanban:kanban /opt/kanban
sudo chmod 600 .env
sudo cp deploy/kanban.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now kanban
curl -s -o /dev/null --retry 30 --retry-connrefused --retry-delay 1 http://127.0.0.1:8060/

confere() { # nome, código esperado, opções do curl
  nome=$1; esperado=$2; shift 2
  codigo=$(curl -s -o /dev/null -w '%{http_code}' "$@" http://127.0.0.1:8060/api/atividades)
  echo "$nome: $codigo"
  [ "$codigo" = "$esperado" ]
}
confere "sem senha" 401
confere "senha errada" 401 -u dono:errada
confere "vindo do proxy, sem senha" 401 -H "X-Forwarded-For: 203.0.113.9" -H "Host: kanban.example.com"
confere "com senha" 200 -u dono:senha-teste
sudo -u kanban sh deploy/backup_kanban.sh data/kanban.db backups/quadro.sqlite
sudo test -s backups/quadro.sqlite
echo OK
