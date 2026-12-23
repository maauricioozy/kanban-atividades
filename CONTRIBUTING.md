# Como contribuir

Toda ajuda vale: contar o que não funcionou, sugerir uma ideia, corrigir um texto ou escrever código.

## Contar um problema ou dar uma ideia

Abra uma [issue](https://github.com/maauricioozy/kanban-atividades/issues/new/choose) e escolha o formulário. Escreva com as suas palavras. Um print ajuda, desde que você cubra nomes e dados pessoais. Falha de segurança tem um caminho próprio, em [SECURITY.md](SECURITY.md).

## Mudar o código

1. Faça um fork e crie um ramo.
2. Instale as peças: `pip install -r requirements.txt -r requirements-dev.txt`.
3. Rode o quadro de exemplo com `python run_local.py --demo` e veja a mudança na tela, no claro e no escuro.
4. Rode `python -m pytest -q`. Se a mudança mexe no jeito de abrir o app, rode também `python tests/abrir.py`.
5. Abra o pull request contando o que muda para quem usa.

Para o quadro continuar simples:

- A tela é JavaScript puro, sem etapa de build. Biblioteca nova só quando ela elimina mais código do que traz.
- Cores, medidas e tempos ficam em `static/tokens.css`. Use as variáveis de lá. Verde-jade é ação, âmbar é o que pede atenção.
- Regra de negócio mora no servidor, em `app/regras.py`, com teste. A tela só mostra.
- Mudou um arquivo de `static` citado com `?v=` no `index.html`? Suba o número, senão o navegador continua com o antigo.
- Dados de exemplo são inventados.

Ao participar, você concorda com o [código de conduta](CODE_OF_CONDUCT.md).
