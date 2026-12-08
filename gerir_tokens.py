"""Gerencia os tokens de API dos agentes (Authorization: Bearer <token>).

Uso (na pasta do app, com o mesmo .env/KANBAN_DB do servico):
  python gerir_tokens.py criar <nome>             cria e mostra o token UMA vez
  python gerir_tokens.py criar <nome> --so-token  imprime so o token, numa linha
                                                  (para redirecionar direto ao cofre)
  python gerir_tokens.py listar                   lista nomes, datas e status (sem token)
  python gerir_tokens.py revogar <nome>           desativa o token na hora

O banco guarda so o SHA-256 do token: se perder o valor, revogue e crie outro.
O nome vira o autor das acoes no historico dos cards (token:<nome>).
"""
import argparse
import sys

from app import db, tokens


def _criar(nome: str, so_token: bool) -> int:
    with db.conectar() as conn:
        try:
            valor = tokens.criar(conn, nome)
        except tokens.ErroToken as e:
            print(str(e), file=sys.stderr)
            return 1
    if so_token:
        print(valor)
        return 0
    print(f"Token '{nome.strip()}' criado. Ele aparece só agora: guarde no cofre antes de fechar.")
    print(valor)
    print("Uso: Authorization: Bearer <token>")
    return 0


def _listar() -> int:
    with db.conectar() as conn:
        linhas = tokens.listar(conn)
    if not linhas:
        print("Nenhum token cadastrado.")
        return 0
    print(f"{'nome':<30} {'status':<9} {'criado':<26} último uso")
    for t in linhas:
        status = "ativo" if t["ativo"] else "revogado"
        print(f"{t['nome']:<30} {status:<9} {t['criado'] or '':<26} {t['ultimo_uso'] or 'nunca'}")
    return 0


def _revogar(nome: str) -> int:
    with db.conectar() as conn:
        if tokens.revogar(conn, nome):
            print(f"Token '{nome.strip()}' revogado.")
            return 0
    print(f"Nenhum token ativo chamado '{nome.strip()}'.", file=sys.stderr)
    return 1


def main(argv=None) -> int:
    for fluxo in (sys.stdout, sys.stderr):
        if hasattr(fluxo, "reconfigure"):
            fluxo.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description="Tokens de API do Kanban (agentes).")
    sub = parser.add_subparsers(dest="comando", required=True)
    p_criar = sub.add_parser("criar", help="cria um token e mostra o valor uma única vez")
    p_criar.add_argument("nome")
    p_criar.add_argument("--so-token", action="store_true", help="imprime só o token, numa linha")
    sub.add_parser("listar", help="lista os tokens (sem o valor)")
    p_rev = sub.add_parser("revogar", help="desativa um token")
    p_rev.add_argument("nome")
    args = parser.parse_args(argv)

    db.init_db()  # garante as tabelas (migracoes) antes de mexer nos tokens
    if args.comando == "criar":
        return _criar(args.nome, args.so_token)
    if args.comando == "listar":
        return _listar()
    return _revogar(args.nome)


if __name__ == "__main__":
    sys.exit(main())
