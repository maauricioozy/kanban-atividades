# O Kanban em um servidor

Para abrir o quadro no celular e em outros computadores, ele precisa ficar em um servidor seu, com senha e HTTPS. Este guia usa Linux com systemd, a pasta `/opt/kanban` e uma conta chamada `kanban`, que só existe para o app.

## 1. Preparar

Precisa do Python 3.12 ou mais novo.

```bash
sudo useradd --system --home-dir /opt/kanban --shell /usr/sbin/nologin kanban
sudo git clone https://github.com/maauricioozy/kanban-atividades /opt/kanban
cd /opt/kanban
sudo python3 -m venv .venv
sudo .venv/bin/pip install -r requirements.txt
sudo cp .env.example .env
```

## 2. Definir a senha

Gere o segredo que protege o login e copie o resultado:

```bash
python3 -c "import secrets; print(secrets.token_urlsafe(48))"
```

Abra o arquivo com `sudo nano .env`. Preencha `KANBAN_PASSWORD` com a sua senha e `KANBAN_SESSION_SECRET` com o segredo. Depois, deixe a pasta só para a conta do app:

```bash
sudo mkdir -p data backups
sudo chown -R kanban:kanban /opt/kanban
sudo chmod 600 .env
```

## 3. Ligar

```bash
sudo cp deploy/kanban.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now kanban
```

Ele volta sozinho quando o servidor reinicia. Para ver o que está acontecendo: `sudo journalctl -u kanban -n 50`.

## 4. Abrir para a internet, com HTTPS

O app atende só em `127.0.0.1:8060`. Quem recebe as visitas é um proxy. Com o [Caddy](https://caddyserver.com/docs/install), o certificado sai sozinho e bastam estas linhas no `Caddyfile`:

```text
kanban.seudominio.com {
    reverse_proxy 127.0.0.1:8060
}
```

Não abra a porta 8060 no firewall e não use `--abrir` nem `--demo` no servidor: esses dois modos dispensam a senha.

## Cópia de segurança

O nome do arquivo precisa ser novo a cada cópia. O script confere se ela está inteira.

```bash
cd /opt/kanban
sudo -u kanban sh deploy/backup_kanban.sh data/kanban.db backups/quadro-$(date +%F).sqlite
```

## Atualizar

```bash
cd /opt/kanban
sudo -u kanban git pull --ff-only
sudo -u kanban .venv/bin/pip install -r requirements.txt
sudo systemctl restart kanban
```
