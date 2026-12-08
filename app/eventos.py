"""Historico dos cards (tabela `eventos`): quem fez o que, quando, de onde para onde.

Tipos registrados (campo `tipo`):
- criar      campo=estado, de=None, para=<estado inicial>
- mover      campo=estado, de/para = estados
- editar     campo=<coluna>, de/para = valores (descricao e prompt nao guardam o
             texto, so marcam que mudou)
- delegar    dois eventos: campo=estado (-> delegada) e campo=responsavel
- devolver   campo=estado (delegada -> banco|priorizada)
- cancelar   campo=estado (-> cancelada)
- arquivar   campo=estado (finalizada -> arquivada), autor "sistema" no automatico
- excluir    campo=estado (-> excluida, lixeira)
- restaurar  campo=estado (excluida -> estado anterior)
- reagendar  campo=previsao_conclusao (acao em lote)
- reordenar  campo=ordem, de/para = posicao na coluna (so quem mudou de lugar)
- comentar   campo=None (comentario escrito pelo usuario; o texto fica em comentarios)

Todo evento de mudanca de estado usa campo="estado": e dai que sai a metrica de
tempo por coluna. `quando` e ISO com hora no fuso de config (Brasilia).
"""
import sqlite3
from typing import Dict, List, Optional

from . import config

AUTOR_SISTEMA = "sistema"
# Textos longos: o evento marca que mudou, sem copiar o conteudo.
CAMPOS_SEM_VALOR = {"descricao", "prompt", "prompt_resumo", "prompt_goal", "prompt_modelos"}


def _txt(valor) -> Optional[str]:
    return None if valor is None else str(valor)


def registrar(
    conn: sqlite3.Connection,
    atividade_id: int,
    tipo: str,
    autor: Optional[str],
    campo: Optional[str] = None,
    de=None,
    para=None,
) -> None:
    """Grava um evento (sem commit: vai junto da transacao da acao)."""
    if campo in CAMPOS_SEM_VALOR:
        de, para = None, None
    conn.execute(
        "INSERT INTO eventos (atividade_id, quando, autor, tipo, campo, de, para) VALUES (?,?,?,?,?,?,?)",
        (atividade_id, config.agora_iso(), autor or AUTOR_SISTEMA, tipo, campo, _txt(de), _txt(para)),
    )


def mudanca_estado(conn: sqlite3.Connection, atividade_id: int, tipo: str, autor: Optional[str], de, para) -> None:
    registrar(conn, atividade_id, tipo, autor, "estado", de, para)


def listar(conn: sqlite3.Connection, atividade_id: int) -> List[Dict]:
    """Eventos do card, do mais recente para o mais antigo."""
    return [
        dict(r)
        for r in conn.execute(
            "SELECT * FROM eventos WHERE atividade_id = ? ORDER BY id DESC", (atividade_id,)
        ).fetchall()
    ]


def versao(conn: sqlite3.Connection) -> str:
    """'<max(eventos.id)>-<quantidade de eventos>': muda a cada acao registrada."""
    row = conn.execute("SELECT COALESCE(MAX(id), 0) AS m, COUNT(*) AS n FROM eventos").fetchone()
    return f"{int(row['m'])}-{int(row['n'])}"
