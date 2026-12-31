# Histórico de mudanças

## 1.2.2 (31/12/2026)

- Ao trocar um cartão em **Em execução** com um filtro ativo, os cartões que ficam mantêm a ordem, inclusive os que o filtro escondeu.
- Se alguém ocupar a última vaga enquanto você arrasta um cartão, ao confirmar a troca o novo cartão entra no fim da coluna, sem mudar a ordem dos demais.

## 1.2.1 (24/12/2026)

- Na tela **Hoje**, a data e os botões não encostam mais na borda da linha. No celular, o nome da tarefa fica em cima e os botões, embaixo.
- O texto de **Salvar**, **Reagendar** e **Cobrei** voltou para o meio do botão.
- As fotos do celular ficaram nítidas e o GIF mostra o quadro em movimento: concluir, puxar a próxima, focar e escolher um som.

## 1.2.0 (24/12/2026)

- **Sons** tem um botão próprio ao lado de **Foco**. Toque ou pause direto na barra lateral. No celular, abra **Mais**.
- Ouça os seis ambientes em repetição ou escolha músicas do seu aparelho. Dá para avançar, voltar, embaralhar e repetir uma faixa. A lista de arquivos dura até recarregar a página e as músicas ficam no aparelho.
- O som continua enquanto você troca de tela ou usa o Pomodoro. Uma nova aba que começa a tocar pausa a anterior.

## 1.1.0 (23/12/2026)

Abrir ficou simples:

- No Windows, dois cliques em `iniciar.bat` preparam tudo e abrem o quadro. `exemplo.bat` abre um quadro de demonstração. No Mac e no Linux, `./iniciar.sh`.
- No próprio computador não precisa mais de senha. Em um servidor, a senha continua obrigatória.
- O exemplo agora parece uma vida de verdade: trabalho, estudos e casa, com histórico, delegações e recorrências.

O quadro mudou:

- Visão **Meu dia**, só com o que importa agora, e **Quadro completo**, com todas as colunas.
- **Focar** direto no cartão, com o tempo gasto registrado, e seis sons de concentração.
- Verde-jade para ação e âmbar para o que pede atenção, no claro e no escuro.
- O contador de **Em execução** mostra sempre "3/3". Antes ele trocava de formato conforme o clique.

Dá para configurar mais: `KANBAN_EQUIPE` define para quem você delega e `KANBAN_FUSO` define o fuso horário. Os espaços de fábrica passaram a ser Trabalho, Estudos e Casa.

Consertado: o script de cópia de segurança do servidor não rodava no Linux. O [guia de servidor](deploy/README-deploy.md) agora tem todos os passos, e o GitHub os refaz do zero a cada mudança.

Quem já usa a 1.0 só precisa abrir a versão nova: os cartões e os espaços que já têm cartão continuam lá.

## 1.0.1

Corrige o total "nesta semana" da tela Hoje, que ficava em 0 no fim da página em janelas altas.

## 1.0.0

Primeira versão pública. Inclui espaços e dono configuráveis, quadro local, API com tokens, demonstração fictícia e integrações opcionais.
