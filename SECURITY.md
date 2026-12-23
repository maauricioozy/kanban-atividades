# Segurança

Encontrou uma falha? Conte em particular: na página do projeto, abra **Security** e clique em [**Report a vulnerability**](https://github.com/maauricioozy/kanban-atividades/security/advisories/new). Só o autor lê. Informe a versão, o que dá para fazer com a falha e como repetir.

Não coloque senhas, tokens ou dados pessoais no relato, e não abra uma issue pública sobre o assunto antes da correção.

## O que o app já faz

- Aberto pelo `iniciar.bat` ou `iniciar.sh`, atende só o próprio computador e recusa pedidos de outros sites abertos no navegador.
- Em um servidor, sem senha ninguém entra. Cinco erros em 15 minutos bloqueiam o endereço por um tempo.
- Os tokens da API ficam guardados só como resumo criptográfico (SHA-256). O valor aparece uma única vez.

A versão mais recente é a que recebe correções.
