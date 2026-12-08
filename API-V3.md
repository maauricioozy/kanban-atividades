# Kanban de Atividades: contrato da API v3

O campo `agencia` identifica um espaço. Consulte `GET /api/config` para obter os identificadores e rótulos da instalação. Os exemplos usam a configuração padrão. Uma sessão registra o autor definido por `KANBAN_DONO`.
 
Datas de calendário são sempre `AAAA-MM-DD`. Carimbos com hora são ISO 8601 com o fuso
de Brasília, por exemplo `2026-09-29T13:22:18-03:00`.

## 1. Autenticação, autor e proteções

Três formas de entrar. Cada uma vira o `autor` das ações no histórico
(`request.state.autor` no servidor):

| Forma | Como | Autor | Precisa de `X-Kanban: 1`? |
|---|---|---|---|
| Cookie de sessão | `POST /api/login` grava o cookie `kanban_sessao` | `dono` | Sim, em POST/PUT/PATCH/DELETE de `/api/*` |
| Basic Auth | `Authorization: Basic <base64 usuario:senha>` | `basic` | Não |
| Token de agente | `Authorization: Bearer <token>` | `token:<nome>` | Não |

Ações internas (arquivamento automático, recorrência) usam o autor `sistema`.

**Cabeçalho do app (CSRF).** Escrita autenticada por cookie sem `X-Kanban: 1` responde:

```http
403
{"erro": "csrf", "mensagem": "Requisição sem o cabeçalho do app."}
```

`/api/login` é a única escrita isenta. Leituras (GET) não precisam do cabeçalho.

**Limite de tentativas por IP.** 5 falhas de autenticação em 15 minutos bloqueiam o IP
até a janela de 15 minutos (contada da 5ª falha) passar. Contam: senha errada no
`/api/login`, Basic inválido e Bearer inválido. Enquanto dura o bloqueio, qualquer
tentativa com credencial recebe 429, inclusive a correta. Cookie de sessão válido
continua funcionando (não é tentativa de senha). Cookie inválido não conta como falha.

```http
429
Retry-After: 900
{"erro": "muitas_tentativas", "mensagem": "Muitas tentativas. Tente de novo em 15 minutos."}
```

Com 1 minuto restante a frase fica no singular: `Tente de novo em 1 minuto.`

**Sem login.** API responde 401 `{"erro": "nao_autorizado", "mensagem": "Login necessário."}`
(sem `WWW-Authenticate`, então o navegador não abre popup). Páginas HTML redirecionam
para `/login` (303).

**Rotas públicas (sem sessão):** `/health`, `/login`, `/api/login`,
`/static/interface.css`, `/static/tokens.css`, `/static/favicon.svg`,
`/static/login.css`. Todo o resto de `/static/*` exige sessão.

**Cabeçalhos em toda resposta** (inclusive 401, 403 e 429):
`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: same-origin`
e, só quando a requisição chega por HTTPS, `Strict-Transport-Security: max-age=31536000`.

**Cache:** HTML e `/api/*` com `Cache-Control: no-store`. `/static/*` com
`Cache-Control: public, max-age=31536000, immutable` quando a URL tem `?v=` (ex.:
`/static/app.js?v=18`), senão `no-cache`. Regra prática para o front: todo arquivo
estático referenciado no HTML leva `?v=` e o número muda a cada versão.

## 2. Formato de erro

Todo erro de regra ou de autenticação:

```json
{"erro": "<codigo>", "mensagem": "<texto em PT-BR para mostrar ao usuário>"}
```

Alguns trazem campos extras (ex.: bloqueio traz `faltando`).

**409 `wip` (teto de Em execução, v4).** No máximo 3 cards em `em_execucao`
(`KANBAN_WIP_LIMIT`, padrão 3), contados no quadro inteiro, sem filtro. Vale para criar,
mover, lote e restaurar; não existe porta dos fundos (`confirmar_wip` é aceito e ignorado).
Checagem e gravação acontecem na mesma transação (`BEGIN IMMEDIATE`): duas requisições
simultâneas não passam do teto.

```json
{
  "erro": "wip",
  "codigo": "wip_cheio",
  "mensagem": "Limite de trabalho em execução atingido (3/3). Termine, trave ou troque um card antes de puxar outro. Em execução agora: #12 Relatório; #15 Roteiro; #20 Proposta. Para trocar, repita o movimento com trocar_com (o id de um deles) e destino_do_outro (priorizada, travada, finalizada ou banco).",
  "atual": 3,
  "limite": 3,
  "ocupantes": [{"id": 12, "titulo": "Relatório", "agencia": "boreal", "cliente": "TML", "prioridade": "P2", "data_inicio": "2026-11-09"}]
}
```

A `mensagem` sozinha basta para um agente: diz o motivo, quem ocupa e como trocar.
Dado legado acima do teto (ex.: 5 em execução) não é movido sozinho: `atual` vem 5,
a mensagem diz `(5/3)` e toda entrada é recusada até a coluna baixar de 3.

Erro de validação (422) ganhou formato próprio. `mensagem` junta as mensagens de todos
os campos com problema; `campos` lista um por um; `detail` mantém o formato antigo do
FastAPI para quem já dependia dele:

```json
{
  "erro": "validacao",
  "mensagem": "previsao_conclusao: a data 2026-02-30 não existe no calendário.",
  "campos": [
    {"campo": "previsao_conclusao", "mensagem": "previsao_conclusao: a data 2026-02-30 não existe no calendário."}
  ],
  "detail": [{"type": "data_invalida", "loc": ["body", "previsao_conclusao"], "msg": "...", "input": "2026-02-30"}]
}
```

Mensagens de validação que o front vai encontrar:

| Situação | `mensagem` |
|---|---|
| Criar sem prazo | `previsao_conclusao é obrigatória: todo card nasce com data.` |
| Data fora do formato | `<campo>: data inválida, use o formato AAAA-MM-DD (ex.: 2026-10-05).` |
| Data que não existe | `<campo>: a data 2026-02-30 não existe no calendário.` |
| PUT com null em obrigatório | `<campo> é obrigatório e não pode ser nulo.` (titulo, agencia, cliente, prioridade) |
| Texto só com espaços | `titulo não pode ficar vazio.` (vale para titulo, cliente e texto de comentário) |
| Valor fora da lista | `Valor inválido em agencia: use 'atlas', 'boreal' ou 'pessoal'.` |
| Campo ausente | `Campo obrigatório ausente: titulo.` |
| Lote sem data | `Para reagendar, informe a data (AAAA-MM-DD).` |
| Lote sem estado | `Para mover em lote, informe o estado de destino.` |
| Lote grande | `Máximo de 200 ids por lote.` |
| Lote vazio | `Informe ao menos um id em ids.` |

Erros de regra novos:

| HTTP | `erro` | `mensagem` |
|---|---|---|
| 409 | `lixeira` | `Este card está na lixeira: restaure antes de alterar.` |
| 409 | `nao_excluida` | `Este card não está na lixeira.` |
| 503 | `sessao_nao_configurada` | `Configuração de sessão ausente no servidor.` |

## 3. O card (objeto atividade)

Campos devolvidos por `GET /api/atividades`, `GET /api/atividades/{id}` e pelas ações que
devolvem o card. Novos na v3 em destaque:

```json
{
  "id": 1,
  "titulo": "Revisar LP",
  "descricao": "",
  "prompt": "",
  "prompt_resumo": "",
  "prompt_goal": "",
  "prompt_modelos": "",
  "estado": "banco",
  "prioridade": "P2",
  "agencia": "boreal",
  "cliente": "Cliente Exemplo",
  "origem": "manual",
  "ordem": 0,
  "data_criacao": "2026-09-29T13:22:18-03:00",
  "data_inicio": null,
  "previsao_conclusao": "2026-10-10",
  "data_conclusao": null,
  "motivo_bloqueio": null,
  "condicao_desbloqueio": null,
  "data_revisao": null,
  "arquivada_em": null,
  "responsavel": null,
  "data_checkin": null,
  "chave_externa": "reuniao-42#item-1",
  "estado_anterior": null,
  "excluida_em": null,
  "atualizado_em": "2026-09-29T13:22:18-03:00"
}
```

- `chave_externa` (novo): chave de idempotência enviada na criação (`chave`), ou null.
- `estado_anterior` e `excluida_em` (novos): preenchidos só enquanto o card está na lixeira.
- `atualizado_em` (novo): muda em toda mutação do card (edição, movimento, comentário,
  reordenação, lote, lixeira). Cards antigos nasceram com `atualizado_em = data_criacao`.
- A listagem (`GET /api/atividades`) traz também `n_comentarios`. O detalhe
  (`GET /api/atividades/{id}`) traz `comentarios` (lista).

Estados possíveis: `banco`, `priorizada`, `em_execucao`, `travada`, `finalizada`,
`delegada`, `arquivada`, `cancelada` e o novo `excluida` (lixeira).

## 4. Rotas novas e alteradas

### GET /health (alterada)

Pública. Continua 200 mesmo sem o segredo de sessão.

```json
{"ok": true, "sessao_configurada": true}
```

Desde a v4 (10/11/2026), só acréscimos: `ok` e `sessao_configurada` continuam com o mesmo
sentido (o `deploy/publicar.sh` depende dos dois). O `ok` agora também exige o banco
respondendo e o laço de fundo (reuniões e manutenção) rodando; se um dos dois falhar, a
resposta é **503** com `ok: false`. Atraso ou falha na leitura das reuniões não derruba o
`ok`: vira aviso, porque o histórico é outro serviço.

```json
{"ok": true, "sessao_configurada": true, "banco": true,
 "laco": {"rodando": true, "ultimo_ciclo": "2026-11-10T22:01:05+00:00"},
 "reunioes": {"ultimo_sucesso": "2026-11-10T22:01:04+00:00", "ultima_tentativa": "...", "falhas": 1, "erro": false},
 "avisos": ["1 reunião(ões) ficaram fora da última leitura."]}
```

### Erros fora das regras e id da requisição (v4)

Toda resposta traz `X-Request-Id` (12 caracteres, ou o `X-Request-Id` que o cliente mandou,
se tiver de 6 a 64 caracteres de `A-Z a-z 0-9 . _ -`). O mesmo id vai em cada linha do log.

- Erro não tratado: **500** `{"erro": "interno", "mensagem": "Erro interno no Kanban. Tente de novo; se repetir, informe o código <id>.", "req_id": "<id>"}`. O detalhe técnico fica só no log.
- Banco ocupado (`database is locked`): leitura (GET, HEAD) é repetida até 3 vezes no
  servidor; escrita não é repetida, para não gravar duas vezes. Se ainda assim travar:
  **503** `{"erro": "banco_ocupado", ...}` com `Retry-After: 2`. Quem chamou pode refazer.
- Erros de regra (`ErroRegra`) e de validação (422) seguem no formato da seção 2, sem `req_id`.

### POST /api/login (alterada)

```json
{"usuario": "dono", "senha": "...", "manter": true}
```

- 200 `{"ok": true}` e grava o cookie `kanban_sessao` (HttpOnly, SameSite=Lax, Secure quando
  HTTPS). Com `manter: true` o cookie vale 30 dias (`Max-Age=2592000`); sem ele é cookie de
  sessão do navegador e o servidor expira a sessão em 12 horas.
- 401 `{"erro": "credenciais", "mensagem": "Usuário ou senha incorretos."}`
- 429 limite de tentativas (seção 1).
- 503 `{"erro": "sessao_nao_configurada", "mensagem": "Configuração de sessão ausente no servidor."}`
  quando falta `KANBAN_SESSION_SECRET`.

A sessão agora vive no servidor (tabela `sessoes`). O cookie é um id aleatório assinado:
não carrega dados e não serve sem a linha correspondente no banco.

### POST /api/logout (alterada)

Apaga a sessão atual no servidor e o cookie. O cookie antigo deixa de valer mesmo que
alguém tenha copiado. Precisa de `X-Kanban: 1` quando a sessão é por cookie.

```json
{"ok": true}
```

### POST /api/logout-todas (nova)

Encerra todas as sessões (todos os navegadores e dispositivos), inclusive a atual.

```json
{"ok": true, "sessoes_encerradas": 3}
```

### GET /api/config (alterada)

Ganhou `estados` (os 9 estados, na ordem) e `labels_estados`:

```json
{
  "estados": ["banco", "priorizada", "em_execucao", "travada", "finalizada", "delegada", "arquivada", "cancelada", "excluida"],
  "labels_estados": {"banco": "Banco", "priorizada": "Priorizadas", "em_execucao": "Em execução", "travada": "Travadas", "finalizada": "Finalizadas", "delegada": "Delegadas", "arquivada": "Arquivadas", "cancelada": "Canceladas", "excluida": "Lixeira"}
}
```

(`wip_limit` voltou a valer na v4: devolve 3, o teto de Em execução. Os demais campos seguem iguais: `dias_arquivar`, `estados_colunas`,
`labels_colunas`, `prioridades`, `agencias`, `labels_agencias`, `responsaveis`,
`cadencias`, `labels_cadencia`).

### GET /api/versao (nova)

Barata, para o front saber se precisa recarregar o quadro. O valor muda a cada ação
registrada no histórico (criar, mover, editar, comentar, delegar, lote, lixeira etc.).
Reordenar dentro da mesma coluna, sozinho, não muda a versão.

```json
{"versao": "8-8"}
```

Formato: `"<maior id de eventos>-<quantidade de eventos>"`. Trate como texto opaco:
compare com o último valor visto.

### GET /api/atividades (alterada)

Novo filtro `estado=<um dos 9 estados>`: lista só aquele estado e ignora
`incluir_arquivadas`, `incluir_canceladas` e `apenas_arquivadas`.
`GET /api/atividades?estado=excluida` é a lixeira, ordenada pela exclusão mais recente.
Valor fora da lista dá 422.

Sem `estado`, a lixeira nunca aparece (nem com `incluir_arquivadas`/`incluir_canceladas`)
e as delegadas continuam fora (têm a aba própria). Cada card traz `atualizado_em`.

### POST /api/atividades (alterada)

`previsao_conclusao` passou a ser obrigatória (regra do Dono: todo card nasce com data).
Novo campo opcional `chave` (até 200 caracteres) para idempotência.

```json
{
  "titulo": "Revisar LP",
  "agencia": "boreal",
  "cliente": "Cliente Exemplo",
  "prioridade": "P2",
  "previsao_conclusao": "2026-10-10",
  "chave": "reuniao-42#item-1"
}
```

- 201: card criado, com `"ja_existia": false`.
- 200: já existia card com essa `chave` (em qualquer estado, inclusive na lixeira).
  Devolve o card existente, sem alterar nada, com `"ja_existia": true`.
- 422: validação (sem prazo, data inválida etc.). 422 `bloqueio`: nascer
  travada sem os 3 campos.
- 409 `wip`: nascer em `em_execucao` com a coluna cheia (formato na seção 2). Nada é gravado.

Resposta 201 (trecho: vem o card completo da seção 3 mais `ja_existia`):

```json
{"id": 1, "titulo": "Revisar LP", "estado": "banco", "previsao_conclusao": "2026-10-10", "chave_externa": "reuniao-42#item-1", "atualizado_em": "2026-09-29T13:22:18-03:00", "ja_existia": false}
```

Criações internas (triagem de reunião e recorrência) não passam por essa exigência: sem
data, nascem com hoje + 7 dias.

### PUT /api/atividades/{id} (alterada)

Edição parcial, como antes. Mudanças:

- `null` em `titulo`, `agencia`, `cliente` ou `prioridade`: 422 (antes dava 500).
- `null` em `descricao`, `prompt`, `prompt_resumo`, `prompt_goal` ou `prompt_modelos`: vira texto vazio.
- v4.1, card separado: `prompt` guarda só o prompt; `prompt_resumo` a explicação (Tipo, Skill, retomada), `prompt_goal` a condição do `/goal` e `prompt_modelos` as linhas de recomendação (Codex, Claude, Grok, Minha opinião, Modo, Execução). Texto puro; a tela reconhece o formato da /prompt e mostra cru o que não reconhecer.
- Datas (`data_inicio`, `previsao_conclusao`, `data_conclusao`, `data_revisao`,
  `data_checkin`): `AAAA-MM-DD` válida; `null` ou `""` limpam o campo.
- v4: `responsavel` passou a ser conferido também aqui. Vale um nome da lista de
  delegação (`/api/config`, `responsaveis`), `Dono` (o próprio, como a triagem grava),
  vazio/`null` ou o valor que o card já tem (legado fora da lista não trava a edição).
  Outro nome dá 422 `responsavel`.
- v4: `versao` (opcional) é o `atualizado_em` que você leu. Se o card mudou depois, dá 409
  `versao_velha` (com o `atualizado_em` atual) e nada muda. Sem `versao`, o último a salvar
  vence, como na v3.
- v4: card em `travada` não perde motivo, condição nem data de revisão por edição
  (esvaziar qualquer um dá 422 `bloqueio`).
- v4, tetos: `descricao` e `prompt` até 50.000 caracteres, `motivo_bloqueio` e
  `condicao_desbloqueio` até 2.000, comentário até 20.000, `ids_coluna` e `ids` do
  reordenar até 1.000 itens. Passar do teto dá 422 `validacao`.

### POST /api/atividades/{id}/salvar (nova na v4)

Edita e, se pedido, move numa transação só (é o Salvar do drawer). Se qualquer metade
falhar (versão velha, teto de execução, bloqueio), nada muda.

```json
POST /api/atividades/20/salvar
{"campos": {"titulo": "Novo título"}, "versao": "2026-11-10T14:02:11", "mover": {"estado": "em_execucao"}}
```

`campos` aceita o mesmo que o PUT; `mover` aceita o mesmo que o PATCH `/mover`
(inclusive `trocar_com` e `destino_do_outro`). `mover` com o estado atual e sem
`ids_coluna` não conta como movimento. Erros: os do PUT e os do `/mover`. Resposta: o card,
com `aviso` quando houver.
- Card na lixeira: 409 `lixeira`.
- Só grava o que mudou de fato; cada campo alterado vira um evento `editar`.

Resposta: o card atualizado.

### PATCH /api/atividades/{id}/mover (alterada)

Mesmo corpo de antes. Mudanças: `data_revisao` validada; card na lixeira dá 409;
sair de `finalizada`, `arquivada` ou `cancelada` para um estado aberto limpa
`data_conclusao` e `arquivada_em` (antes só limpava ao sair de `finalizada`); sair de
`arquivada` para `finalizada` mantém `data_conclusao` e limpa `arquivada_em`.

v4: entrar em `em_execucao` com a coluna cheia dá 409 `wip` (seção 2). Reordenar dentro
de Em execução (o card já está lá) não conta. `ids_coluna` só reordena cards que estão
na coluna destino; id de outra coluna é ignorado. Campos novos, todos opcionais:

- `trocar_com` (id) e `destino_do_outro` (`priorizada`, `travada`, `finalizada` ou
  `banco`): troca atômica. O card `trocar_com` sai de Em execução para
  `destino_do_outro` e este entra, na mesma transação; se qualquer metade falhar, nada
  muda. Com `destino_do_outro: "travada"`, os 3 campos de bloqueio do corpo valem para o
  card que sai. Os dois ganham comentário automático
  (`Saiu de Em execução para dar a vaga ao card #20.` e
  `Entrou em execução no lugar do card #12.`).
  Erros: 422 `troca_invalida` (destino não é `em_execucao`, falta `destino_do_outro`,
  o card já está em execução, troca consigo mesmo); 409 `troca_invalida` com
  `ocupantes` (o `trocar_com` não está em execução); 422 `bloqueio` (sair para travada
  sem os 3 campos). Com legado acima do teto a troca também dá 409 `wip`.
- `desfazer` (bool): usado pelo Desfazer da tela. Se a vaga de execução já foi ocupada,
  o card cai em Priorizadas em vez de dar 409, e a resposta traz
  `"aviso": "Em execução já está cheia (3 de 3): o card voltou para Priorizadas."`.
- `confirmar_wip`: aceito e ignorado (não fura o teto).

Exemplo de troca:

```json
PATCH /api/atividades/20/mover
{"estado": "em_execucao", "trocar_com": 12, "destino_do_outro": "priorizada"}
```

### POST /api/atividades/reordenar (alterada na v4)

Mesmo corpo (`{"estado": "...", "ids": [...]}`). Agora todos os `ids` precisam estar na
coluna `estado`: id de outra coluna dá 409 `coluna_mudou` (com `fora`, a lista dos ids
recusados) e nada muda; id repetido dá 422 `ids_repetidos`. Cada card que mudou de
lugar ganha evento `reordenar` (`campo: "ordem"`). Resposta: `{"ok": true, "mudaram": 2}`.

### POST /api/atividades/{id}/cancelar, /delegar, /devolver (alteradas)

Mesmos corpos e respostas. Agora registram evento com o autor e recusam card na
lixeira (409). `data_checkin` do delegar é validada.

### DELETE /api/atividades/{id} (alterada: agora vai para a lixeira)

Exclusão suave. O card vai para o estado `excluida`, guarda `estado_anterior` e
`excluida_em`, some do quadro, das delegadas, do autocomplete de clientes e de todas as
métricas. Comentários e histórico ficam.
Excluir de novo algo que já está na lixeira não faz nada. Não existe exclusão definitiva
pela API.

```json
{"ok": true, "id": 2, "estado": "excluida", "estado_anterior": "priorizada"}
```

`GET /api/atividades/{id}` continua funcionando para card na lixeira (traz
`"estado": "excluida"`).

### POST /api/atividades/{id}/restaurar (nova)

Sem corpo. Volta o card ao `estado_anterior`. Se o anterior era `em_execucao` e a coluna
está cheia, o card cai em `priorizada` e a resposta traz `aviso`
(`Em execução estava cheia (3 de 3), então foi para Priorizadas.`). Voltando para estado
aberto, `data_conclusao` e `arquivada_em` são limpos. Deixa um comentário automático
(`Restaurada da lixeira para Em execução.`, por exemplo).

- 200: o card restaurado (`estado_anterior` e `excluida_em` voltam a null).
- 409 `nao_excluida`: o card não está na lixeira. 404: não existe.

Trecho (a resposta é o card completo da seção 3):

```json
{"id": 2, "titulo": "Outro", "estado": "priorizada", "estado_anterior": null, "excluida_em": null, "atualizado_em": "2026-09-29T13:22:18-03:00"}
```

### GET /api/atividades/{id}/eventos (nova)

Histórico do card, do mais recente para o mais antigo. Lista simples (sem envelope).
404 se o card não existe.

```json
[
  {"id": 5, "atividade_id": 1, "quando": "2026-09-29T13:22:18-03:00", "autor": "dono", "tipo": "reagendar", "campo": "previsao_conclusao", "de": "2026-10-10", "para": "2026-10-20"},
  {"id": 2, "atividade_id": 1, "quando": "2026-09-29T13:22:18-03:00", "autor": "dono", "tipo": "editar", "campo": "prioridade", "de": "P2", "para": "P1"},
  {"id": 1, "atividade_id": 1, "quando": "2026-09-29T13:22:18-03:00", "autor": "dono", "tipo": "criar", "campo": "estado", "de": null, "para": "banco"}
]
```

Tipos de evento (`tipo`) e o que vem em `campo`, `de` e `para`:

| `tipo` | `campo` | `de` → `para` |
|---|---|---|
| `criar` | `estado` | `null` → estado inicial |
| `mover` | `estado` | estado → estado |
| `editar` | nome do campo alterado | valor antigo → valor novo. Em `descricao`, `prompt` e nas três partes `prompt_*`, `de` e `para` vêm `null` (só marca que mudou) |
| `delegar` | `estado` | estado → `delegada` (só se não estava delegada) |
| `delegar` | `responsavel` | pessoa anterior → pessoa nova (segundo evento do mesmo delegar) |
| `devolver` | `estado` | `delegada` → `banco` ou `priorizada` |
| `cancelar` | `estado` | estado → `cancelada` |
| `arquivar` | `estado` | `finalizada` → `arquivada` (autor `sistema` no automático; no `POST /api/manutencao/arquivar`, quem pediu) |
| `excluir` | `estado` | estado → `excluida` |
| `restaurar` | `estado` | `excluida` → estado restaurado |
| `reagendar` | `previsao_conclusao` | data antiga → data nova (ação em lote) |
| `comentar` | `null` | `null` → `null` (comentário escrito pelo usuário; o texto está em comentários) |

`autor`: `dono`, `basic`, `token:<nome>` ou `sistema`. Cards anteriores a 29/09/2026 não têm
eventos antigos (o histórico começa na v3).

### POST /api/atividades/lote (nova)

```json
{"ids": [1, 2, 999], "acao": "reagendar", "data": "2026-10-20"}
```

- `ids`: de 1 a 200 ids (repetidos contam uma vez).
- `acao`: `reagendar` | `priorizar` | `cancelar` | `mover`.
- `data`: obrigatória em `reagendar` (vira a nova `previsao_conclusao`).
- `estado`: obrigatório em `mover` (`banco`, `priorizada`, `em_execucao`, `travada`,
  `finalizada`).
- `priorizar` é o atalho de mover para `priorizada`.

Cada id é processado sozinho, na ordem enviada; um id que falha não desfaz os outros.
Mover para `em_execucao` respeita o teto por id: os primeiros entram até encher, os demais
voltam em `falhas` com a mensagem do 409 `wip`. Mover para `travada` falha se o card ainda
não tem os 3 campos de bloqueio.
Card já no destino (ou já com a mesma data) conta como ok sem mexer em nada.
Cada card alterado ganha comentário automático curto e evento:
`Reagendada em lote para 20/10/2026.`, `Priorizada em lote.`,
`Movida em lote para Em execução.`, `Cancelada em lote (estava em: Priorizadas).`

Resposta 200:

```json
{"ok": [1, 2], "falhas": [{"id": 999, "motivo": "Atividade não encontrada."}]}
```

Motivos possíveis em `falhas`: `Atividade não encontrada.`,
`Este card está na lixeira: restaure antes de alterar.`, a mensagem do bloqueio
(`Para travar um card, informe ...`), a do teto
(`Limite de trabalho em execução atingido (3/3). ...`) ou `Erro interno ao processar este card.`

### POST /api/atividades/{id}/comentarios (alterada)

Mesmo corpo e resposta. Texto só com espaços dá 422. Registra evento `comentar` e
atualiza `atualizado_em` do card. Comentar card na lixeira é permitido.

### POST /api/atividades/{id}/recorrencia e GET /api/recorrencias (alteradas)

`proxima_geracao` validada (`AAAA-MM-DD`). Card na lixeira dá 409. A regra ganhou o campo
`dia_mes` (só na cadência `mensal`, senão `null`): o dia do mês da primeira ocorrência.
A mensal passa a respeitar esse dia com trava no fim do mês (31/01, 28/02, 31/03, 30/04),
em vez de escorregar para 28 para sempre.

Trecho da regra devolvida (os demais campos seguem iguais):

```json
{"id": 3, "cadencia": "mensal", "proxima_geracao": "2027-01-31", "dia_mes": 31, "label_cadencia": "Mensal"}
```

### GET /api/metricas (alterada)

Os campos antigos seguem iguais (`periodo`, `de`, `ate`, `agencia`, `cliente`, `resumo`,
`por_dia`, `por_agencia`, `por_cliente`, `ciclo`). Cards na lixeira ficam fora de tudo.
Três campos novos, respeitando os filtros `agencia` e `cliente`:

```json
{
  "entrada_saida": [
    {"data": "2026-09-27", "criados": 0, "concluidos": 0},
    {"data": "2026-09-28", "criados": 0, "concluidos": 0},
    {"data": "2026-09-29", "criados": 2, "concluidos": 0}
  ],
  "idade_abertos": {
    "faixas": [
      {"faixa": "0-7", "total": 2},
      {"faixa": "8-30", "total": 0},
      {"faixa": "31-60", "total": 0},
      {"faixa": ">60", "total": 0}
    ],
    "por_estado": [
      {"estado": "banco", "total": 1, "faixas": {"0-7": 1, "8-30": 0, "31-60": 0, ">60": 0}},
      {"estado": "priorizada", "total": 1, "faixas": {"0-7": 1, "8-30": 0, "31-60": 0, ">60": 0}},
      {"estado": "em_execucao", "total": 0, "faixas": {"0-7": 0, "8-30": 0, "31-60": 0, ">60": 0}},
      {"estado": "travada", "total": 0, "faixas": {"0-7": 0, "8-30": 0, "31-60": 0, ">60": 0}},
      {"estado": "delegada", "total": 0, "faixas": {"0-7": 0, "8-30": 0, "31-60": 0, ">60": 0}}
    ],
    "total": 2
  },
  "tempo_por_coluna": [
    {"estado": "banco", "dias": 2.4, "amostras": 12},
    {"estado": "priorizada", "dias": 5.1, "amostras": 9}
  ]
}
```

- `entrada_saida`: um item por dia do período (mesmos dias de `por_dia`). `criados` pela
  data de criação; `concluidos` igual ao `total` de `por_dia`.
- `idade_abertos`: retrato de agora (não depende do período). Idade = hoje menos a data
  de criação. Estados abertos: `banco`, `priorizada`, `em_execucao`, `travada`, `delegada`.
- `tempo_por_coluna`: média de dias que um card fica em cada estado (as 5 colunas e
  `delegada`), calculada dos eventos de mudança de estado. Só conta permanência que já
  terminou dentro do período. Estados sem amostra não aparecem; **lista vazia** enquanto
  não houver histórico suficiente (o histórico começa na v3, em 29/09/2026).

### GET /api/triagem e GET /api/triagem/contador (alteradas)

Ganharam o campo `erro`: `null` quando o Conector respondeu; texto quando não respondeu
(antes fingia lista vazia). Continuam 200.

```json
{"itens": [], "erro": "Serviço de reuniões fora do ar: o Conector não respondeu."}
```

```json
{"contador": 0, "erro": "Serviço de reuniões fora do ar: o Conector não respondeu."}
```

`previsao` das candidatas vem normalizada para `AAAA-MM-DD` ou `null`.

Desde a v4 (etapa 5, 10/11/2026), sem quebra de contrato:

- `GET /api/triagem/contador` só conta o que já está guardado e não faz rede; o histórico
  de reuniões é lido pelo laço de fundo a cada minuto. `erro` só vem preenchido pelo Conector
  legado, quando ligado.
- Quando o histórico de reuniões não responde, o `erro` de `GET /api/triagem` traz
  `O histórico de reuniões não respondeu agora. As sugestões já guardadas continuam disponíveis.`
  (o detalhe técnico vai só para o log do servidor).
- `GET /api/triagem/status` ganhou campos (aditivo): `falhas` (quantas reuniões falharam
  na última leitura, sem parar as outras), `falhas_ids` (até 20) e `erro_tipo` (nome da
  exceção quando a leitura inteira falhou; `null` no sucesso).

### POST /api/triagem/{id}/aprovar (alterada)

Mesmo corpo e resposta. Mudanças de comportamento:

- manda `destination: "conector"` ao Conector (o Todoist foi desligado em 16/07/2026);
- o card usa o `projeto` da tarefa como cliente quando vier preenchido; senão, o nome
  tirado do título da reunião (como antes);
- tarefa sem `previsao` nasce com hoje + 7 dias;
- `previsao` precisa ser `AAAA-MM-DD` válida (ou vazia);
- Conector fora do ar: 502 `triagem_conector` com
  `Não consegui falar com a triagem do Conector para confirmar a aprovação. Tente de novo em instantes.`

Cards antigos com `[todoist:ID]` na descrição continuam fechando a tarefa no Todoist ao
serem finalizados.

### POST /api/manutencao/arquivar (alterada)

Mesma resposta (`{"arquivadas": n}`); os eventos `arquivar` ficam com o autor de quem
chamou.

## 5. Tokens de agente

Criados no servidor, fora da API, com `gerir_tokens.py` (na pasta do app, com o mesmo
`.env` do serviço):

```bash
python gerir_tokens.py criar agente-triagem              # mostra o token uma única vez
python gerir_tokens.py criar agente-triagem --so-token   # só o token, numa linha
python gerir_tokens.py listar                            # nomes, datas e status (sem token)
python gerir_tokens.py revogar agente-triagem
```

- Token no formato `kb_<43 caracteres>`. O banco guarda só o SHA-256.
- Nome: 1 a 60 caracteres entre letras, números, ponto, hífen e sublinhado.
- Nome com token ativo não pode ser recriado (revogue antes); nome revogado pode.
- Uso: `Authorization: Bearer kb_...`. Autor nas ações: `token:agente-triagem`.

Exemplo de agente criando card idempotente:

```bash
curl -X POST https://kanban.example.invalid/api/atividades \
  -H "Authorization: Bearer $KANBAN_TOKEN" -H "Content-Type: application/json" \
  -d '{"titulo":"Enviar proposta","agencia":"boreal","cliente":"Cliente Exemplo","previsao_conclusao":"2026-10-10","chave":"reuniao-42#item-1"}'
```

## 6. Migrações do banco (`PRAGMA user_version`)

O app aplica sozinho ao subir. `migrar_v3.py` faz o mesmo com backup e conferência de
contagens (uso: `python migrar_v3.py [banco] [--simular]`; sem caminho usa o banco do
`.env`). Todas idempotentes, uma transação por versão.

| Versão | O que faz |
|---|---|
| 1 | Garante as colunas legadas `responsavel`, `data_checkin` e `prompt` em `atividades` |
| 2 | Cria `sessoes(id TEXT PK, criada, expira, ultimo_uso, user_agent)` e índice por `expira` |
| 3 | Cria `tokens_api(id INTEGER PK, nome TEXT UNIQUE, hash, criado, ultimo_uso, ativo)` e índice por `hash` |
| 4 | Cria `eventos(id INTEGER PK, atividade_id, quando, autor, tipo, campo, de, para)` e índice `(atividade_id, id)` |
| 5 | Em `atividades`: `chave_externa` (índice UNIQUE parcial onde não nulo), `estado_anterior`, `excluida_em`, `atualizado_em` (preenchido com `data_criacao` nos cards antigos) |
| 6 | Em `recorrencias`: `dia_mes`, preenchido nas regras mensais com o dia da próxima geração (ou o da última, quando a regra já tinha escorregado no fim do mês) |
| 7 | Cria as tabelas da triagem (`triagem_documentos`, `triagem_acoes`, `triagem_recibos`, `triagem_vinculos`, `triagem_sem_acoes`, `triagem_estado`) |
| 8 | Em `atividades`: `prompt_resumo`, `prompt_goal` e `prompt_modelos`, texto com padrão vazio |

Ensaio na cópia do banco real (`data/prod-copia.db`): versão 0 para 6, contagens por
estado, de comentários (955) e de recorrências (3) iguais antes e depois; rodar de novo
não aplica nada.

## 7. Configuração do servidor

- `KANBAN_SESSION_SECRET` (novo, obrigatório para o login pela tela). Sem ele: login 503,
  nenhuma sessão aceita, `/health` com `sessao_configurada:false`. Basic e Bearer
  continuam funcionando. Trocar o valor derruba todas as sessões.
- `KANBAN_DIAS_PRAZO_PADRAO` (opcional, padrão 7): prazo das criações internas sem data.
- uvicorn: `--host 127.0.0.1 --proxy-headers --forwarded-allow-ips=127.0.0.1` (atrás do
  Caddy). O IP usado no limite de tentativas é `request.client.host`, que o uvicorn já
  preenche com o IP real vindo do Caddy.

## 8. Compatibilidade

- Scripts com Basic Auth seguem funcionando em todas as rotas (sem `X-Kanban`), mas
  `POST /api/atividades` agora exige `previsao_conclusao`.
- O front antigo não manda `X-Kanban: 1`: com a v3 no ar, toda escrita dele por cookie dá
  403. Backend e front v3 precisam subir juntos.
- Todas as sessões abertas antes da v3 caem (o cookie mudou de formato); é preciso entrar
  de novo.
- `DELETE` não apaga mais de verdade: o card vai para a lixeira.

## Cobrança de atividade delegada

`POST /api/atividades/{id}/cobrancas` recebe `{"chave":"identificador-da-intencao"}` e devolve `comentario_id` e `data_checkin`. Comentário, próximo check-in e recibo são gravados juntos. Repita a mesma chave após uma resposta perdida. Uma nova cobrança usa outra chave. O intervalo usa `KANBAN_DIAS_CHECKIN`, com padrão de três dias.

Na aprovação de uma reunião, a data vem da fonte ou da escolha explícita no item. Se faltar, a API devolve 422 com `prazo_pendente` e o identificador da ação. A aprovação daquela reunião é atômica. Recibos novos incluem `prazos` com atividade, data e origem (`fonte` ou `triagem`).
