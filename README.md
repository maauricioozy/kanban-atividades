# Kanban de Atividades

[English](README.en.md)

Quadro individual em FastAPI, SQLite e JavaScript. Organize atividades por espaço, limite o trabalho em execução e acompanhe prazos, delegações, recorrências e histórico.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/telas/quadro-escuro.png">
  <img src="docs/telas/quadro-claro.png" alt="Quadro com as colunas Banco, Priorizadas, Em execução, Travadas e Finalizadas">
</picture>

## Rodar em três comandos

Com Python 3.12 e o gerenciador uv instalados, na pasta do projeto:

```sh
uv venv
uv pip install -r requirements.txt
uv run --no-project python run_local.py --demo
```

Abra http://127.0.0.1:8060/. A demo cria um banco temporário com exemplos fictícios e permite acesso pela máquina local. Cada execução começa com novos dados.

## Telas

As imagens usam os dados fictícios da demonstração e acompanham o tema claro ou escuro do seu GitHub.

**Hoje** reúne o que está em execução, o que vence, o que travou e o que precisa de cobrança.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/telas/hoje-escuro.png">
  <img src="docs/telas/hoje-claro.png" alt="Tela Hoje com cartões em execução, priorizadas que vencem, travadas para revisar e delegadas para cobrar">
</picture>

**Métricas** compara o que entrou com o que saiu e mostra quantos cartões foram concluídos por dia, em cada espaço.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/telas/metricas-escuro.png">
  <img src="docs/telas/metricas-claro.png" alt="Tela Métricas com totais do período, gráfico de entrada e saída e gráfico de finalizadas por dia">
</picture>

**No celular**, o quadro mostra uma coluna por vez e a navegação fica no rodapé.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/telas/celular-quadro-escuro.png">
  <img src="docs/telas/celular-quadro-claro.png" width="260" alt="Quadro no celular, na coluna Em execução">
</picture>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/telas/celular-hoje-escuro.png">
  <img src="docs/telas/celular-hoje-claro.png" width="260" alt="Tela Hoje no celular">
</picture>

## Quadro persistente

Copie `.env.example` para `.env`, defina `KANBAN_PASSWORD` e gere um valor exclusivo para `KANBAN_SESSION_SECRET` com `python -c "import secrets; print(secrets.token_urlsafe(48))"`. Execute `uv run --no-project python run_local.py`. O banco nasce em `data/kanban.db`. Use `KANBAN_DB` para escolher outro caminho e `KANBAN_PORT` para alterar a porta.

## Espaços e isolamento

Defina `KANBAN_ESPACOS` como um objeto JSON, por exemplo `{"oficina":"Oficina","estudio":"Estúdio"}`, antes de criar o quadro. As chaves identificam os espaços no banco e na API. Use letras minúsculas sem acento, números, hífen ou sublinhado, começando por uma letra. Os rótulos aparecem na interface. Cada cartão e cliente pertence a um espaço. Clientes homônimos em espaços diferentes têm métricas separadas. O dono vê todos os espaços do quadro. Preserve as chaves ao mudar rótulos e reinicie o app.

`KANBAN_DONO` define o autor e o login padrão. `KANBAN_USER` permite outro login. Informe apelidos para reconhecer o dono na triagem em `KANBAN_APELIDOS`, separados por vírgula. O limite padrão de três cartões em execução pode ser alterado em `KANBAN_WIP_LIMIT`.

## API e integrações opcionais

Use `GET /api/config` para consultar espaços e regras. O campo histórico `agencia` transporta a chave do espaço. Para uma automação, rode `python gerir_tokens.py criar automacao` no ambiente do app e guarde o valor exibido uma vez. Use `Authorization: Bearer <token>`. Para revogar, rode `python gerir_tokens.py revogar automacao`. Consulte o [contrato da API](API-V3.md).

O quadro funciona localmente sem serviços externos. Para importar clientes, aponte `KANBAN_CLIENTES_YAML` para um arquivo neste formato:

```yaml
oficina:
  - nome: Ateliê Kiwi
```

A chave precisa existir na configuração. O app lê o catálogo na inicialização e por `POST /api/clientes/sincronizar`. Para importar documentos de reuniões de um serviço compatível, defina `KANBAN_HISTORICO_URL`. O conector de triagem e recibos exige `KANBAN_CONECTOR_BASE` e `KANBAN_CONECTOR_LEGADO=1`. A aprovação humana gera os cartões.

## Testes e licença

No ambiente virtual, instale `requirements-dev.txt` e execute `python -m pytest -q`. Os testes usam bancos temporários e dados fictícios. Consulte a [instalação com systemd e backup](deploy/README-deploy.md) e a [licença MIT](LICENSE).
