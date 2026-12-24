<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/cover-dark.png">
    <img src="docs/cover-light.png" alt="Kanban de Atividades. Everything you need to do, on one single board.">
  </picture>
</p>

A task board that runs on your own computer and lets you work on **three things at a time**. It is for people who juggle several areas of life (work, study, home) and want to start less and finish more.

<p>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-0f7b6c?style=flat-square" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/Windows%20%C2%B7%20Mac%20%C2%B7%20Linux-141416?style=flat-square" alt="Windows, Mac and Linux">
  <a href="https://github.com/maauricioozy/kanban-atividades/releases/latest"><img src="https://img.shields.io/github/v/release/maauricioozy/kanban-atividades?style=flat-square&label=version&color=0f7b6c" alt="Latest version"></a>
  <a href="https://github.com/maauricioozy/kanban-atividades/actions/workflows/testes.yml"><img src="https://img.shields.io/github/actions/workflow/status/maauricioozy/kanban-atividades/testes.yml?branch=main&style=flat-square&label=tests&color=0f7b6c" alt="Test status"></a>
</p>

**[Download](https://github.com/maauricioozy/kanban-atividades/releases/latest/download/kanban-atividades.zip)** · **[Install](#install)** · **[How to use](#how-to-use)** · **[Português](README.md)**

<p align="center">
  <img src="docs/demo.gif" alt="A task is completed, the next one is dragged into the free slot, the focus timer starts and an ocean sound plays in the background.">
</p>

> [!NOTE]
> The app itself is in Brazilian Portuguese only. This page explains every screen in English.

## What it does

### A limit that helps you finish

The **Em execução** (in progress) column takes three cards. To start a fourth one, you finish a card or choose which one leaves. The number is yours to change.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/telas/completo-escuro.png">
  <img src="docs/telas/completo-claro.png" alt="Full board with the columns Backlog, Prioritized, In progress, Blocked and Done.">
</picture>

### Your day on one screen

**Hoje** (today) brings together what is in progress, what is due and what you need to ask someone about. Anything that needs attention shows up in amber.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/telas/hoje-escuro.png">
  <img src="docs/telas/hoje-claro.png" alt="Today screen with three tasks in progress, one due today and one delegated task to follow up.">
</picture>

### Each task with what matters

Due date, priority, comments and the focus time already spent. When a task gets stuck, the card asks why, what would unblock it and when to look at it again.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/telas/cartao-escuro.png">
  <img src="docs/telas/cartao-claro.png" alt="A card open next to the board, with stage, priority, due date, space, comments and focus time.">
</picture>

### Handed it to someone? It remembers to follow up

Pick the person and the day to ask. When the day comes the row lights up, and one click records the follow-up and sets the next one.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/telas/delegadas-escuro.png">
  <img src="docs/telas/delegadas-claro.png" alt="Tasks grouped by person, one of them marked for follow-up today.">
</picture>

### Numbers without a spreadsheet

How many tasks came in, how many went out and how much time each space took. If more comes in than goes out for weeks, the chart shows it.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/telas/metricas-escuro.png">
  <img src="docs/telas/metricas-claro.png" alt="Metrics screen with totals for the period, productivity by space and an in and out chart.">
</picture>

### Fits your phone

With the board on a server of yours, the phone shows one column at a time and the buttons sit at the bottom.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/telas/celular-quadro-escuro.png">
    <img src="docs/telas/celular-quadro-claro.png" width="270" alt="Board on a phone, showing the In progress column.">
  </picture>
  &nbsp;&nbsp;
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/telas/celular-hoje-escuro.png">
    <img src="docs/telas/celular-hoje-claro.png" width="270" alt="Today screen on a phone.">
  </picture>
</p>

### Listen without a timer

Open **Sons** (on mobile, **Mais → Sons**) to play one of six ambient sounds or choose music from your device. Select a track to play it. Playback continues when you close the panel, even with the focus timer off. Files stay on your device. Reloading clears the local playlist.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/telas/sons-escuro.png">
  <img src="docs/telas/sons-claro.png" alt="Sounds panel with six ambient sounds, volume control and a button to select local music.">
</picture>

You can also repeat tasks weekly, every two weeks or monthly, review your week, restore deleted cards and switch between light and dark themes.

## Install

### Windows

1. Download [kanban-atividades.zip](https://github.com/maauricioozy/kanban-atividades/releases/latest/download/kanban-atividades.zip).
2. Right-click the file, choose **Extract All** and keep the folder wherever you like.
3. Open the folder and double-click **iniciar.bat**.

The first time, it sets itself up in about a minute and opens the board in your browser. If Python (the language the app is written in) is missing, it asks before installing it.

Keep the black window open while you use the board. Closing it shuts the app down, and your cards stay saved.

> [!TIP]
> Want to look around first? Double-click **exemplo.bat** to open a board full of made-up tasks that disappears when you close the window.

> [!NOTE]
> Windows may say "Windows protected your PC", because the file came from the internet and has no paid digital signature. Click **More info** and then **Run anyway**.

### Mac and Linux

With Python 3.12 or newer installed, in the terminal:

```sh
git clone https://github.com/maauricioozy/kanban-atividades
cd kanban-atividades
./iniciar.sh          # your board
./iniciar.sh --demo   # the sample board
```

### Update and uninstall

- **Update:** close the app, download the new version and extract it over the old folder. Your cards live in the `data` folder and are left alone.
- **Uninstall:** delete the folder. Outside of it, only your theme and sound preferences remain, in the browser.

## How to use

| You want to | Do this |
|---|---|
| Write down a task | **Nova atividade**, or press `N` |
| Start it | Click **Iniciar** on the card or drag it to **Em execução** |
| Finish it | **Concluir** |
| Work on just one | **Focar** on the card. The timer starts and the time is recorded |
| Hand it to someone | Open the card, **Mais ações**, **Delegar** |
| Repeat it every week | Open the card and turn on **Recorrência** |
| Find anything | `Ctrl` + `K` |

<details>
<summary><b>All keyboard shortcuts</b></summary>

| Key | What it does |
|---|---|
| `Ctrl` + `K` | Searches screens, cards and commands |
| `N` | New task |
| `/` | Searches the board |
| `1` to `7` | Goes to each screen, in menu order |
| `F` | Focus timer (Pomodoro) |
| `S` | Opens or closes the sound player |
| `Enter` or `E` | Opens or edits the focused card |
| `M` | Moves the focused card |
| `C` | Completes the focused card |
| `?` | Shows the shortcut list |
| `Esc` | Closes a panel or menu |

</details>

### Make it yours

Copy the `.env.example` file, rename the copy to `.env`, open it in Notepad, change what you like and open the app again.

| Line | What for | Example |
|---|---|---|
| `KANBAN_DONO` | Your name, without spaces | `KANBAN_DONO=alex` |
| `KANBAN_ESPACOS` | The areas you separate by color | `KANBAN_ESPACOS={"shop":"Shop","home":"Home"}` |
| `KANBAN_EQUIPE` | The people you delegate to | `KANBAN_EQUIPE=Ana, Bruno` |
| `KANBAN_WIP_LIMIT` | How many tasks at the same time | `KANBAN_WIP_LIMIT=2` |
| `KANBAN_FUSO` | Your time zone | `KANBAN_FUSO=Europe/Lisbon` |

The name shown on screen (`"Shop"`) can change whenever you want. The key (`"shop"`) is stored in the cards, and a space that already has cards stays on the board even if you remove it from the list.

## Privacy

- Your cards live in one file on your computer, `data/kanban.db`. There is no sign-up and no account.
- The app sends no statistics and calls no address on the internet. The exception is the first setup, which downloads the Python packages from pypi.org.
- Opened through `iniciar.bat`, it only answers this computer and refuses requests coming from other sites open in your browser.
- Integrations are off by default. If you turn one on, it only talks to the address you wrote in `.env`.

## Limits

- The screens are in Brazilian Portuguese only.
- It is one person's board: one owner, one password. The team shows up in delegations but does not sign in.
- `iniciar.bat` only answers the computer it runs on. To use it on your phone, the app has to be on a server.
- The **Triagem** screen depends on a meeting transcription service that is not part of this project. Without it, the screen stays empty.
- The automatic Python installation in `iniciar.bat` has not been tested on a brand new computer.

## Common questions

<details>
<summary><b>Do I need to know how to code?</b></summary>

No. On Windows you download, extract and double-click.
</details>

<details>
<summary><b>How do I make a backup?</b></summary>

Close the app and copy the `data` folder somewhere else, such as a USB drive or your cloud storage. To restore it, put the folder back.
</details>

<details>
<summary><b>I want an icon on my desktop.</b></summary>

Right-click `iniciar.bat`, choose **Show more options**, **Send to** and **Desktop (create shortcut)**.
</details>

<details>
<summary><b>It says port 8060 is in use.</b></summary>

Either the board is already open, and you can go to http://127.0.0.1:8060, or another program uses that number. In that case, put `KANBAN_PORT=8061` in the `.env` file.
</details>

<details>
<summary><b>Can I use it with Claude, ChatGPT or another automation?</b></summary>

Yes, if you know how to call an API. The board has one, with a separate token for each automation and a record of who did what. See For developers, right below.
</details>

## For developers

FastAPI, SQLite and plain JavaScript, with no build step.

```text
app/        server: routes (main.py), rules, database, metrics and recurring tasks
static/     screens: one module per subject in static/js, colors and sizes in tokens.css
scripts/    exemplo.py creates the sample board; seed_demo.py creates volume for tests
tests/      rules and API with pytest, screens with Playwright
deploy/     systemd service and backup
```

### Tests

```sh
pip install -r tests/requirements.txt
python -m pytest -q        # rules and API, on temporary databases
python tests/abrir.py      # opens the app the way a person would and checks that cards persist
python tests/e2e.py        # screens; needs the playwright package and Microsoft Edge
```

### Server

Without `--abrir`, `python run_local.py` only lets you in with a password. Fill in `KANBAN_PASSWORD` and generate `KANBAN_SESSION_SECRET` with `python -c "import secrets; print(secrets.token_urlsafe(48))"`. The steps for systemd, an HTTPS proxy and backups are in [deploy/README-deploy.md](deploy/README-deploy.md) (in Portuguese).

### API and integrations

`python gerir_tokens.py criar automation` shows a token once. Send it as `Authorization: Bearer <token>`, and `revogar automation` cancels it right away. The full contract is in [API-V3.md](docs/API-V3.md) (in Portuguese). The `agencia` field holds the space key, a name kept for compatibility.

| Line in `.env` | What it turns on |
|---|---|
| `KANBAN_CLIENTES_YAML` | A list of clients or projects per space, written as `shop: [{nome: Kiwi Studio}]` |
| `KANBAN_HISTORICO_URL` | Reading meetings from a compatible service. Every suggested task waits for your approval |
| `KANBAN_CONECTOR_BASE` and `KANBAN_CONECTOR_LEGADO=1` | The older triage and receipts connector |
| `KANBAN_DB` | Another path for the database |

Want to improve something? Start with [CONTRIBUTING.md](.github/CONTRIBUTING.md). Found a security problem? See [SECURITY.md](.github/SECURITY.md).

## License and credits

Open source under the [MIT license](LICENSE): use it, change it and share it, keeping the copyright notice. Drag and drop comes from [SortableJS](https://github.com/SortableJS/Sortable), also MIT ([full notice](docs/LICENCAS-DE-TERCEIROS.md)).

Made by Maurício Ribeiro.

<!-- outros-projetos -->
## Other projects

All free and open source. The apps speak Portuguese.

<table>
<tr>
<td width="50%"><a href="https://github.com/maauricioozy/caneta-de-tela"><picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/maauricioozy/caneta-de-tela/main/docs/cover-dark.png"><img src="https://raw.githubusercontent.com/maauricioozy/caneta-de-tela/main/docs/cover-light.png" alt="Caneta de tela: Draw, explain and copy anything on your screen."></picture></a></td>
<td width="50%"><a href="https://github.com/maauricioozy/voz-local"><picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/maauricioozy/voz-local/main/docs/cover-dark.png"><img src="https://raw.githubusercontent.com/maauricioozy/voz-local/main/docs/cover-light.png" alt="Voz Local: Speak. The text shows up where your cursor is."></picture></a></td>
</tr>
<tr>
<td width="50%"><a href="https://github.com/maauricioozy/limites-das-ias"><picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/maauricioozy/limites-das-ias/main/docs/cover-dark.png"><img src="https://raw.githubusercontent.com/maauricioozy/limites-das-ias/main/docs/cover-light.png" alt="Limites das IAs: How much is left on Claude, Codex and Antigravity."></picture></a></td>
<td width="50%"><a href="https://github.com/maauricioozy/pagina-inteira"><picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/maauricioozy/pagina-inteira/main/docs/cover-dark.png"><img src="https://raw.githubusercontent.com/maauricioozy/pagina-inteira/main/docs/cover-light.png" alt="Página Inteira: The whole page in one single image."></picture></a></td>
</tr>
<tr>
<td width="50%"><a href="https://github.com/maauricioozy/dublador-ao-vivo"><picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/maauricioozy/dublador-ao-vivo/main/docs/cover-dark.png"><img src="https://raw.githubusercontent.com/maauricioozy/dublador-ao-vivo/main/docs/cover-light.png" alt="Dublador ao Vivo: The video speaks English. You hear Portuguese."></picture></a></td>
<td width="50%"><a href="https://github.com/maauricioozy/vigia-de-sites"><picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/maauricioozy/vigia-de-sites/main/docs/cover-dark.png"><img src="https://raw.githubusercontent.com/maauricioozy/vigia-de-sites/main/docs/cover-light.png" alt="Vigia de Sites: Site down? You find out before your customers."></picture></a></td>
</tr>
<tr>
<td width="50%"><a href="https://github.com/maauricioozy/invictus-prospect-template"><picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/maauricioozy/invictus-prospect-template/main/docs/cover-dark.png"><img src="https://raw.githubusercontent.com/maauricioozy/invictus-prospect-template/main/docs/cover-light.png" alt="Prospecção B2B (Invictus): A list of local businesses, ready to call."></picture></a></td>
<td width="50%"><a href="https://github.com/maauricioozy/negativacao-ia"><picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/maauricioozy/negativacao-ia/main/docs/cover-dark.png"><img src="https://raw.githubusercontent.com/maauricioozy/negativacao-ia/main/docs/cover-light.png" alt="Negativação IA: Wasteful search terms leave your ads with your ok."></picture></a></td>
</tr>
<tr>
<td width="50%"><a href="https://github.com/maauricioozy/agent-skills-ptbr"><picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/maauricioozy/agent-skills-ptbr/main/docs/cover-dark.png"><img src="https://raw.githubusercontent.com/maauricioozy/agent-skills-ptbr/main/docs/cover-light.png" alt="Skills em português: Ready-made methods that help your agent work better."></picture></a></td>
</tr>
</table>
<!-- fim-outros-projetos -->
