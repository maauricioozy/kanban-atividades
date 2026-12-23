# Kanban de Atividades

[Português](README.md)

A single-user task board built with FastAPI, SQLite and JavaScript. Configure named spaces, track deadlines, delegate tasks and review meeting suggestions. External integrations are optional.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/telas/quadro-escuro.png">
  <img src="docs/telas/quadro-claro.png" alt="Board with five columns: backlog, prioritized, in progress, blocked and done">
</picture>

The interface is in Portuguese. Screenshots show the fictional demo data; see [more screens](README.md#telas).

With Python 3.12 and uv installed, run `uv venv`, `uv pip install -r requirements.txt` and `uv run --no-project python run_local.py --demo`. Open http://127.0.0.1:8060/ for a temporary board with fictional data. See the Portuguese guide for persistent storage, authentication and deployment. [MIT license](LICENSE).
