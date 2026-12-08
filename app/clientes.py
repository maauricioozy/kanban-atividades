"""Catálogo opcional de clientes por espaço."""
import sqlite3
from typing import List, Dict

import yaml

from . import config


class CatalogoIndisponivel(ValueError):
    pass


def _ler_yaml() -> Dict:
    cam = config.caminho_clientes_yaml()
    try:
        dados = yaml.safe_load(cam.read_text(encoding="utf-8")) if cam else None
    except (OSError, UnicodeError, yaml.YAMLError) as exc:
        raise CatalogoIndisponivel("Cadastro de clientes indisponível.") from exc
    if not isinstance(dados, dict) or not any(k in dados for k in config.ESPACOS):
        raise CatalogoIndisponivel("O cadastro precisa identificar os espaços.")
    return dados


def extrair_clientes() -> List[Dict[str, str]]:
    """Lê nomes e identificadores dos espaços presentes no catálogo."""
    dados = _ler_yaml()
    resultado: List[Dict[str, str]] = []
    for agencia in config.ESPACOS:
        for item in dados.get(agencia, []) or []:
            nome = (item or {}).get("nome")
            if nome:
                resultado.append({"nome": str(nome).strip(), "agencia": agencia})
    return resultado


def sincronizar_cache(conn: sqlite3.Connection) -> int:
    """Recarrega a tabela clientes a partir do master. Retorna a quantidade."""
    registros = extrair_clientes()
    conn.execute("DELETE FROM clientes")
    if registros:
        conn.executemany(
            "INSERT INTO clientes (nome, agencia) VALUES (:nome, :agencia)",
            registros,
        )
    conn.commit()
    return len(registros)


def listar_cache(conn: sqlite3.Connection) -> List[Dict[str, str]]:
    """Reúne clientes do catálogo, cadastros locais e cartões ativos por espaço."""
    cur = conn.execute(
        """SELECT nome, agencia FROM clientes
           UNION
           SELECT nome, agencia FROM clientes_extras
           UNION
           SELECT DISTINCT TRIM(cliente), agencia FROM atividades
             WHERE TRIM(cliente) != '' AND LOWER(TRIM(cliente)) != 'interno'
               AND estado != 'excluida'
           ORDER BY agencia, nome COLLATE NOCASE"""
    )
    return [dict(r) for r in cur.fetchall()]


def cadastrar_extra(conn: sqlite3.Connection, nome: str, agencia: str) -> bool:
    """Grava um cliente avulso (nome + agencia). Retorna False se ja existia."""
    nome = nome.strip()
    ja_existe = conn.execute(
        """SELECT 1 FROM clientes WHERE nome = ? COLLATE NOCASE AND agencia = ?
           UNION
           SELECT 1 FROM clientes_extras WHERE nome = ? COLLATE NOCASE AND agencia = ?
           UNION
           SELECT 1 FROM atividades WHERE TRIM(cliente) = ? COLLATE NOCASE AND agencia = ?""",
        (nome, agencia, nome, agencia, nome, agencia),
    ).fetchone()
    if ja_existe:
        return False
    conn.execute(
        "INSERT INTO clientes_extras (nome, agencia, data_criacao) VALUES (?, ?, ?)",
        (nome, agencia, config.agora_iso()),
    )
    conn.commit()
    return True
