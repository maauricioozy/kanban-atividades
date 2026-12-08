"""Tokens de API para agentes (header `Authorization: Bearer <token>`).

O token so aparece UMA vez, na criacao (gerir_tokens.py). No banco fica apenas o
SHA-256 dele; quem le o banco nao consegue usar o token. Cada token tem um nome,
que vira o autor das acoes (`token:<nome>`) no historico dos cards.
"""
import hashlib
import hmac
import re
import secrets
import sqlite3
from datetime import datetime, timedelta
from typing import Dict, List, Optional

from . import config, db

PREFIXO = "kb_"
RE_NOME = re.compile(r"^[\w.-]{1,60}$")
_INTERVALO_ULTIMO_USO = timedelta(seconds=60)


class ErroToken(Exception):
    """Erro de uso do gerenciador de tokens (mensagem em PT-BR)."""


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _validar_nome(nome: str) -> str:
    nome = (nome or "").strip()
    if not RE_NOME.match(nome):
        raise ErroToken(
            "Nome de token inválido: use de 1 a 60 caracteres entre letras, números, ponto, hífen e sublinhado."
        )
    return nome


def criar(conn: sqlite3.Connection, nome: str) -> str:
    """Cria o token e devolve o valor em claro (unica vez em que ele existe fora do agente).

    Se ja existe um token REVOGADO com esse nome, ele e reativado com valor novo.
    Se existe um ATIVO, recusa (revogue antes para trocar).
    """
    nome = _validar_nome(nome)
    existente = conn.execute("SELECT id, ativo FROM tokens_api WHERE nome = ?", (nome,)).fetchone()
    if existente is not None and existente["ativo"]:
        raise ErroToken(f"Já existe um token ativo chamado '{nome}'. Revogue antes de criar outro com esse nome.")
    token = PREFIXO + secrets.token_urlsafe(32)
    agora = config.agora_iso()
    if existente is not None:
        conn.execute(
            "UPDATE tokens_api SET hash = ?, criado = ?, ultimo_uso = NULL, ativo = 1 WHERE id = ?",
            (hash_token(token), agora, existente["id"]),
        )
    else:
        conn.execute(
            "INSERT INTO tokens_api (nome, hash, criado, ultimo_uso, ativo) VALUES (?, ?, ?, NULL, 1)",
            (nome, hash_token(token), agora),
        )
    conn.commit()
    return token


def listar(conn: sqlite3.Connection) -> List[Dict]:
    """Lista os tokens SEM o valor e sem o hash."""
    return [
        dict(r)
        for r in conn.execute(
            "SELECT id, nome, criado, ultimo_uso, ativo FROM tokens_api ORDER BY ativo DESC, nome ASC"
        ).fetchall()
    ]


def revogar(conn: sqlite3.Connection, nome: str) -> bool:
    cur = conn.execute("UPDATE tokens_api SET ativo = 0 WHERE nome = ? AND ativo = 1", ((nome or "").strip(),))
    conn.commit()
    return cur.rowcount > 0


def validar(conn: sqlite3.Connection, token: str) -> Optional[str]:
    """Nome do token se ele existe e esta ativo; senao None."""
    if not token or len(token) > 200:
        return None
    alvo = hash_token(token)
    row = conn.execute(
        "SELECT id, nome, hash, ultimo_uso FROM tokens_api WHERE hash = ? AND ativo = 1", (alvo,)
    ).fetchone()
    if row is None or not hmac.compare_digest(row["hash"].encode("ascii"), alvo.encode("ascii")):
        return None
    agora = config.agora()
    try:
        ultimo = datetime.fromisoformat(row["ultimo_uso"]) if row["ultimo_uso"] else None
    except ValueError:
        ultimo = None
    if ultimo is None or agora - ultimo >= _INTERVALO_ULTIMO_USO:
        conn.execute(
            "UPDATE tokens_api SET ultimo_uso = ? WHERE id = ?",
            (agora.isoformat(timespec="seconds"), row["id"]),
        )
        conn.commit()
    return row["nome"]


def validar_bearer(token: str) -> Optional[str]:
    """Atalho com conexao propria (usado pelo middleware)."""
    with db.conectar() as conn:
        return validar(conn, token)
