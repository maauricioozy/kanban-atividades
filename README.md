<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/capa-escuro.png">
    <img src="docs/capa-claro.png" alt="Kanban de Atividades. Tudo o que você precisa fazer, em um quadro só.">
  </picture>
</p>

Um quadro de tarefas que roda no seu computador e deixa você fazer **três coisas por vez**. É para quem cuida de vários assuntos ao mesmo tempo (trabalho, estudos, casa) e quer começar menos e terminar mais.

<p>
  <a href="LICENSE"><img src="https://img.shields.io/badge/licen%C3%A7a-MIT-0f7b6c?style=flat-square" alt="Licença MIT"></a>
  <img src="https://img.shields.io/badge/Windows%20%C2%B7%20Mac%20%C2%B7%20Linux-141416?style=flat-square" alt="Windows, Mac e Linux">
  <a href="https://github.com/maauricioozy/kanban-atividades/releases/latest"><img src="https://img.shields.io/github/v/release/maauricioozy/kanban-atividades?style=flat-square&label=vers%C3%A3o&color=0f7b6c" alt="Versão mais recente"></a>
  <a href="https://github.com/maauricioozy/kanban-atividades/actions/workflows/testes.yml"><img src="https://img.shields.io/github/actions/workflow/status/maauricioozy/kanban-atividades/testes.yml?branch=main&style=flat-square&label=testes&color=0f7b6c" alt="Situação dos testes"></a>
</p>

**[Baixar](https://github.com/maauricioozy/kanban-atividades/releases/latest/download/kanban-atividades.zip)** · **[Instalar](#instalar)** · **[Como usar](#como-usar)** · **[English](README.en.md)**

<p align="center">
  <img src="docs/demo.gif" alt="Uma tarefa é concluída, a próxima é arrastada para a vaga que abriu, o cronômetro de foco começa e um som de ondas toca ao fundo.">
</p>

## O que ele faz

### Um limite que ajuda a terminar

A coluna **Em execução** aceita três cartões. Para começar o quarto, você termina um ou escolhe qual sai. O número é seu: dá para mudar.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/telas/completo-escuro.png">
  <img src="docs/telas/completo-claro.png" alt="Quadro completo com as colunas Banco, Priorizadas, Em execução, Travadas e Finalizadas.">
</picture>

### O dia em uma tela

**Hoje** junta o que está em execução, o que vence e o que você precisa cobrar de alguém. O que pede atenção aparece em âmbar.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/telas/hoje-escuro.png">
  <img src="docs/telas/hoje-claro.png" alt="Tela Hoje com três tarefas em execução, uma que vence hoje e uma delegada para cobrar.">
</picture>

### Cada tarefa com o que importa

Prazo, prioridade, comentários e o tempo de foco já gasto. Se a tarefa trava, o cartão pergunta o motivo, o que falta para liberar e quando olhar de novo.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/telas/cartao-escuro.png">
  <img src="docs/telas/cartao-claro.png" alt="Cartão aberto ao lado do quadro, com etapa, prioridade, prazo, espaço, comentários e tempo de foco.">
</picture>

### Passou para alguém? Ele lembra de cobrar

Escolha a pessoa e o dia de perguntar. Quando chega a data, a linha acende, e um clique registra a cobrança e marca a próxima.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/telas/delegadas-escuro.png">
  <img src="docs/telas/delegadas-claro.png" alt="Tarefas agrupadas por pessoa, com uma delas marcada para cobrar hoje.">
</picture>

### Números sem planilha

Quantas tarefas entraram, quantas saíram e quanto tempo cada espaço tomou. Se entra mais do que sai por semanas, o gráfico mostra.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/telas/metricas-escuro.png">
  <img src="docs/telas/metricas-claro.png" alt="Tela Métricas com totais do período, produtividade por espaço e gráfico de entrada e saída.">
</picture>

### Cabe no celular

Com o quadro em um servidor seu, o celular mostra uma coluna por vez e os botões ficam no rodapé.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/telas/celular-quadro-escuro.png">
    <img src="docs/telas/celular-quadro-claro.png" width="270" alt="Quadro no celular, na coluna Em execução.">
  </picture>
  &nbsp;&nbsp;
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/telas/celular-hoje-escuro.png">
    <img src="docs/telas/celular-hoje-claro.png" width="270" alt="Tela Hoje no celular.">
  </picture>
</p>

### Som com ou sem cronômetro

Em **Sons** (no celular, **Mais → Sons**), ouça um dos seis ambientes ou escolha músicas do seu aparelho. Clique na faixa para tocar. O som continua com o painel fechado, mesmo sem usar o Pomodoro. Os arquivos ficam no aparelho e a lista dura até recarregar a página.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/telas/sons-escuro.png">
  <img src="docs/telas/sons-claro.png" alt="Painel Sons com seis ambientes, controle de volume e botão para escolher músicas do aparelho.">
</picture>

Também há tarefas que se repetem toda semana, quinzena ou mês, revisão semanal, lixeira com volta e tema claro ou escuro.

## Instalar

### Windows

1. Baixe o [kanban-atividades.zip](https://github.com/maauricioozy/kanban-atividades/releases/latest/download/kanban-atividades.zip).
2. Clique com o botão direito no arquivo, escolha **Extrair Tudo** e guarde a pasta onde quiser.
3. Abra a pasta e dê dois cliques em **iniciar.bat**.

Na primeira vez ele se prepara sozinho, em cerca de um minuto, e abre o quadro no navegador. Se faltar o Python, a linguagem em que o app foi escrito, ele pergunta se pode instalar.

Deixe a janela preta aberta enquanto usa. Ao fechar a janela o Kanban encerra, e seus cartões continuam salvos.

> **Quer conhecer antes?** Dois cliques em **exemplo.bat** abrem um quadro cheio de tarefas inventadas, que some quando você fecha a janela.

> **O Windows mostrou um aviso azul?** Ele avisa porque o arquivo veio da internet e não tem assinatura digital paga. Clique em **Mais informações** e em **Executar assim mesmo**.

### Mac e Linux

Com o Python 3.12 ou mais novo instalado, no terminal:

```sh
git clone https://github.com/maauricioozy/kanban-atividades
cd kanban-atividades
./iniciar.sh          # o seu quadro
./iniciar.sh --demo   # o quadro de exemplo
```

### Atualizar e desinstalar

- **Atualizar:** feche o Kanban, baixe a versão nova e extraia por cima da pasta antiga. Seus cartões ficam na pasta `data` e não são tocados.
- **Desinstalar:** apague a pasta. Fora dela ficam só as preferências de tema e som, no navegador.

## Como usar

| Você quer | Faça assim |
|---|---|
| Anotar uma tarefa | **Nova atividade**, ou a tecla `N` |
| Começar | Clique em **Iniciar** no cartão ou arraste para **Em execução** |
| Terminar | **Concluir** |
| Trabalhar em uma só | **Focar** no cartão. O cronômetro começa e o tempo fica registrado |
| Passar para alguém | Abra o cartão, **Mais ações**, **Delegar** |
| Repetir toda semana | Abra o cartão e ligue a **Recorrência** |
| Achar qualquer coisa | `Ctrl` + `K` |

<details>
<summary><b>Todos os atalhos de teclado</b></summary>

| Tecla | O que faz |
|---|---|
| `Ctrl` + `K` | Busca telas, cartões e comandos |
| `N` | Nova atividade |
| `/` | Busca no quadro |
| `1` a `7` | Vai para as telas, na ordem do menu |
| `F` | Foco (Pomodoro) |
| `S` | Abre ou fecha Sons |
| `Enter` ou `E` | Abre ou edita o cartão em foco |
| `M` | Move o cartão em foco |
| `C` | Conclui o cartão em foco |
| `?` | Mostra a lista de atalhos |
| `Esc` | Fecha painel ou menu |

</details>

### Deixar do seu jeito

Copie o arquivo `.env.example`, mude o nome da cópia para `.env`, abra no Bloco de Notas, troque o que quiser e abra o Kanban de novo.

| Linha | Para quê | Exemplo |
|---|---|---|
| `KANBAN_DONO` | Seu nome, sem espaço | `KANBAN_DONO=alex` |
| `KANBAN_ESPACOS` | Os assuntos que você separa por cor | `KANBAN_ESPACOS={"oficina":"Oficina","casa":"Casa"}` |
| `KANBAN_EQUIPE` | Para quem você delega | `KANBAN_EQUIPE=Ana, Bruno` |
| `KANBAN_WIP_LIMIT` | Quantas tarefas ao mesmo tempo | `KANBAN_WIP_LIMIT=2` |
| `KANBAN_FUSO` | Seu fuso horário | `KANBAN_FUSO=America/Manaus` |

O nome que aparece na tela (`"Oficina"`) pode mudar quando você quiser. A chave (`"oficina"`) fica gravada nos cartões, e um espaço que já tem cartão continua no quadro mesmo se sair da lista.

## Privacidade

- Seus cartões ficam em um arquivo no seu computador, `data/kanban.db`. Não há cadastro nem conta.
- O app não envia estatística e não chama nenhum endereço na internet. A exceção é o preparo da primeira vez, que baixa as peças do Python em pypi.org.
- Aberto pelo `iniciar.bat`, ele atende só este computador e recusa pedidos vindos de outros sites abertos no navegador.
- As integrações vêm desligadas. Se você ligar uma, ela fala apenas com o endereço que você escreveu no `.env`.

## Limites

- A tela está só em português do Brasil.
- É o quadro de uma pessoa: um dono e uma senha. A equipe aparece nas delegações, mas não entra no quadro.
- O `iniciar.bat` atende só o próprio computador. Para usar no celular, o app precisa estar em um servidor.
- A tela **Triagem** depende de um serviço de transcrição de reuniões que não faz parte deste projeto. Sem ele, fica vazia.
- A instalação automática do Python pelo `iniciar.bat` não foi testada em um computador zerado.

## Perguntas comuns

<details>
<summary><b>Preciso saber programar?</b></summary>

Não. No Windows é baixar, extrair e dar dois cliques.
</details>

<details>
<summary><b>Como faço uma cópia de segurança?</b></summary>

Feche o Kanban e copie a pasta `data` para outro lugar, como um pendrive ou a sua nuvem. Para voltar, coloque a pasta de volta.
</details>

<details>
<summary><b>Quero um ícone na área de trabalho.</b></summary>

Clique com o botão direito em `iniciar.bat`, escolha **Mostrar mais opções**, **Enviar para** e **Área de trabalho (criar atalho)**.
</details>

<details>
<summary><b>Ele avisa que a porta 8060 está em uso.</b></summary>

Ou o Kanban já está aberto, e basta ir em http://127.0.0.1:8060, ou outro programa usa esse número. Nesse caso, coloque `KANBAN_PORT=8061` no arquivo `.env`.
</details>

<details>
<summary><b>Dá para usar com o Claude, o ChatGPT ou outra automação?</b></summary>

Dá, para quem sabe chamar uma API. O quadro tem uma, com senha própria para cada automação e registro de quem fez o quê. O caminho está logo abaixo, em Para quem programa.
</details>

## Para quem programa

FastAPI, SQLite e JavaScript puro, sem etapa de build.

```text
app/        servidor: rotas (main.py), regras, banco, métricas e recorrências
static/     telas: um módulo por assunto em static/js, cores e medidas em tokens.css
scripts/    exemplo.py cria o quadro de demonstração; seed_demo.py cria volume para teste
tests/      regras e API com pytest, telas com Playwright
deploy/     serviço do systemd e cópia de segurança
```

### Testes

```sh
pip install -r tests/requirements.txt
python -m pytest -q        # regras e API, em bancos temporários
python tests/abrir.py      # abre como uma pessoa abriria e confere se os cartões ficam
python tests/e2e.py        # telas; pede o pacote playwright e o Microsoft Edge
```

### Servidor

Sem o `--abrir`, o `python run_local.py` só deixa entrar com senha. Preencha `KANBAN_PASSWORD` e gere o `KANBAN_SESSION_SECRET` com `python -c "import secrets; print(secrets.token_urlsafe(48))"`. O passo a passo com systemd, proxy HTTPS e cópia de segurança está em [deploy/README-deploy.md](deploy/README-deploy.md).

### API e integrações

`python gerir_tokens.py criar automacao` mostra um token uma única vez. Use em `Authorization: Bearer <token>`, e `revogar automacao` cancela na hora. O contrato completo está em [API-V3.md](docs/API-V3.md). O campo `agencia` guarda a chave do espaço, nome mantido por compatibilidade.

| Linha do `.env` | O que liga |
|---|---|
| `KANBAN_CLIENTES_YAML` | Lista de clientes ou projetos por espaço, no formato `oficina: [{nome: Ateliê Kiwi}]` |
| `KANBAN_HISTORICO_URL` | Leitura de reuniões de um serviço compatível. Cada tarefa sugerida espera sua aprovação |
| `KANBAN_CONECTOR_BASE` e `KANBAN_CONECTOR_LEGADO=1` | Conector antigo de triagem e recibos |
| `KANBAN_DB` | Outro caminho para o banco |

Quer melhorar alguma coisa? Comece pelo [CONTRIBUTING.md](.github/CONTRIBUTING.md). Achou uma falha de segurança? Veja o [SECURITY.md](.github/SECURITY.md).

## Licença e créditos

Código aberto sob a [licença MIT](LICENSE): use, mude e distribua, mantendo o aviso de autoria. O arrastar e soltar é do [SortableJS](https://github.com/SortableJS/Sortable), também MIT ([aviso completo](docs/LICENCAS-DE-TERCEIROS.md)).

Feito por Maurício Ribeiro.

<!-- outros-projetos -->
## Outros projetos

Todos de graça, em português e com o código aberto.

<table>
<tr>
<td width="50%"><a href="https://github.com/maauricioozy/caneta-de-tela"><picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/maauricioozy/caneta-de-tela/main/docs/capa-escuro.png"><img src="https://raw.githubusercontent.com/maauricioozy/caneta-de-tela/main/docs/capa-claro.png" alt="Caneta de tela: Risque, explique e copie qualquer coisa da tela."></picture></a></td>
<td width="50%"><a href="https://github.com/maauricioozy/voz-local"><picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/maauricioozy/voz-local/main/docs/capa-escuro.png"><img src="https://raw.githubusercontent.com/maauricioozy/voz-local/main/docs/capa-claro.png" alt="Voz Local: Fale. O texto aparece onde o cursor está."></picture></a></td>
</tr>
<tr>
<td width="50%"><a href="https://github.com/maauricioozy/limites-das-ias"><picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/maauricioozy/limites-das-ias/main/docs/capa-escuro.png"><img src="https://raw.githubusercontent.com/maauricioozy/limites-das-ias/main/docs/capa-claro.png" alt="Limites das IAs: Quanto ainda resta no Claude, no Codex e no Antigravity."></picture></a></td>
<td width="50%"><a href="https://github.com/maauricioozy/pagina-inteira"><picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/maauricioozy/pagina-inteira/main/docs/capa-escuro.png"><img src="https://raw.githubusercontent.com/maauricioozy/pagina-inteira/main/docs/capa-claro.png" alt="Página Inteira: A página toda em uma imagem só."></picture></a></td>
</tr>
<tr>
<td width="50%"><a href="https://github.com/maauricioozy/dublador-ao-vivo"><picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/maauricioozy/dublador-ao-vivo/main/docs/capa-escuro.png"><img src="https://raw.githubusercontent.com/maauricioozy/dublador-ao-vivo/main/docs/capa-claro.png" alt="Dublador ao Vivo: O vídeo fala inglês. Você ouve em português."></picture></a></td>
<td width="50%"><a href="https://github.com/maauricioozy/vigia-de-sites"><picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/maauricioozy/vigia-de-sites/main/docs/capa-escuro.png"><img src="https://raw.githubusercontent.com/maauricioozy/vigia-de-sites/main/docs/capa-claro.png" alt="Vigia de Sites: Seu site caiu? Você fica sabendo antes do cliente."></picture></a></td>
</tr>
<tr>
<td width="50%"><a href="https://github.com/maauricioozy/invictus-prospect-template"><picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/maauricioozy/invictus-prospect-template/main/docs/capa-escuro.png"><img src="https://raw.githubusercontent.com/maauricioozy/invictus-prospect-template/main/docs/capa-claro.png" alt="Prospecção B2B (Invictus): Uma lista de empresas da cidade pronta para ligar."></picture></a></td>
<td width="50%"><a href="https://github.com/maauricioozy/negativacao-ia"><picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/maauricioozy/negativacao-ia/main/docs/capa-escuro.png"><img src="https://raw.githubusercontent.com/maauricioozy/negativacao-ia/main/docs/capa-claro.png" alt="Negativação IA: O termo que só gasta sai da campanha com o seu ok."></picture></a></td>
</tr>
<tr>
<td width="50%"><a href="https://github.com/maauricioozy/agent-skills-ptbr"><picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/maauricioozy/agent-skills-ptbr/main/docs/capa-escuro.png"><img src="https://raw.githubusercontent.com/maauricioozy/agent-skills-ptbr/main/docs/capa-claro.png" alt="Skills em português: Métodos prontos para o seu agente trabalhar melhor."></picture></a></td>
</tr>
</table>
<!-- fim-outros-projetos -->
