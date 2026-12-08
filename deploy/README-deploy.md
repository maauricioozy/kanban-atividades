# Instalação com systemd

O serviço de exemplo usa a conta dedicada `kanban`, o diretório `/opt/kanban` e um ambiente virtual em `.venv`. Instale as dependências, configure a senha e o segredo de sessão no arquivo `.env` com acesso restrito e dê à conta permissão de escrita no diretório do banco. Copie a unidade para `/etc/systemd/system/`, execute `systemctl daemon-reload` e `systemctl enable --now kanban`. A aplicação escuta em loopback. Para acesso remoto, configure um proxy HTTPS.

Para gerar e verificar uma cópia consistente, use `sh deploy/backup_kanban.sh data/kanban.db backups/quadro.sqlite`. Crie o diretório de destino antes e escolha um arquivo novo a cada execução.
