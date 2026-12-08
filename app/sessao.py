"""Sessao do login guardada no servidor (tabela `sessoes`).

O cookie `kanban_sessao` carrega `<id>.<assinatura>`: o id e aleatorio
(secrets.token_urlsafe(32)) e a assinatura e o HMAC-SHA256 do id com o segredo
KANBAN_SESSION_SECRET. A sessao so vale se a assinatura bater E a linha existir
na tabela sem ter expirado. Assim:
- logout apaga a linha e o cookie antigo morre de verdade (mesmo que alguem o
  tenha copiado);
- vazar so o banco nao basta para forjar cookie (falta o segredo);
- sem o segredo configurado, nenhuma sessao e criada nem aceita (fail-closed).

"Manter conectado" = 30 dias; sem marcar = 12 horas (cookie de sessao do
navegador, que some ao fechar, e expiracao de 12 h no servidor).
"""
import hashlib
import hmac
import secrets
import sqlite3
from datetime import datetime, timedelta
from typing import Optional, Tuple

from . import config, db

COOKIE = "kanban_sessao"
# Evita gravar no banco a cada requisicao: ultimo_uso so e atualizado de minuto em minuto.
_INTERVALO_ULTIMO_USO = timedelta(seconds=60)


def configurada() -> bool:
    return bool(config.session_secret())


def _assinar(sid: str) -> Optional[str]:
    segredo = config.session_secret()
    if not segredo:
        return None
    return hmac.new(segredo.encode("utf-8"), sid.encode("utf-8"), hashlib.sha256).hexdigest()


def _separar(cookie: Optional[str]) -> Optional[str]:
    """Devolve o id da sessao se a assinatura do cookie confere (sem olhar o banco)."""
    if not cookie or "." not in cookie or len(cookie) > 200:
        return None
    sid, _, assinatura = cookie.rpartition(".")
    esperada = _assinar(sid)
    if not sid or esperada is None:
        return None
    if not hmac.compare_digest(assinatura.encode("utf-8"), esperada.encode("utf-8")):
        return None
    return sid


def _ler_data(valor: Optional[str]) -> Optional[datetime]:
    try:
        return datetime.fromisoformat(valor) if valor else None
    except ValueError:
        return None


def criar(conn: sqlite3.Connection, manter: bool, user_agent: str = "") -> Tuple[str, Optional[int]]:
    """Cria a sessao. Devolve (valor_do_cookie, max_age_do_cookie_ou_None)."""
    if not configurada():
        raise RuntimeError("KANBAN_SESSION_SECRET ausente")
    sid = secrets.token_urlsafe(32)
    agora = config.agora()
    duracao = (
        timedelta(days=config.DIAS_SESSAO_LONGA) if manter else timedelta(hours=config.HORAS_SESSAO_CURTA)
    )
    conn.execute(
        "INSERT INTO sessoes (id, criada, expira, ultimo_uso, user_agent) VALUES (?, ?, ?, ?, ?)",
        (
            sid,
            agora.isoformat(timespec="seconds"),
            (agora + duracao).isoformat(timespec="seconds"),
            agora.isoformat(timespec="seconds"),
            (user_agent or "")[:300],
        ),
    )
    conn.commit()
    max_age = int(duracao.total_seconds()) if manter else None
    return f"{sid}.{_assinar(sid)}", max_age


def validar(conn: sqlite3.Connection, cookie: Optional[str]) -> Optional[str]:
    """Id da sessao se o cookie e valido e a sessao existe e nao expirou; senao None."""
    sid = _separar(cookie)
    if sid is None:
        return None
    row = conn.execute("SELECT expira, ultimo_uso FROM sessoes WHERE id = ?", (sid,)).fetchone()
    if row is None:
        return None
    agora = config.agora()
    expira = _ler_data(row["expira"])
    if expira is None or expira <= agora:
        conn.execute("DELETE FROM sessoes WHERE id = ?", (sid,))
        conn.commit()
        return None
    ultimo = _ler_data(row["ultimo_uso"])
    if ultimo is None or agora - ultimo >= _INTERVALO_ULTIMO_USO:
        conn.execute(
            "UPDATE sessoes SET ultimo_uso = ? WHERE id = ?",
            (agora.isoformat(timespec="seconds"), sid),
        )
        conn.commit()
    return sid


def validar_cookie(cookie: Optional[str]) -> Optional[str]:
    """Atalho com conexao propria (usado pelo middleware)."""
    if not configurada() or not cookie:
        return None
    with db.conectar() as conn:
        return validar(conn, cookie)


def apagar(conn: sqlite3.Connection, cookie: Optional[str]) -> bool:
    sid = _separar(cookie)
    if sid is None:
        return False
    cur = conn.execute("DELETE FROM sessoes WHERE id = ?", (sid,))
    conn.commit()
    return cur.rowcount > 0


def apagar_todas(conn: sqlite3.Connection) -> int:
    cur = conn.execute("DELETE FROM sessoes")
    conn.commit()
    return cur.rowcount


def limpar_expiradas(conn: sqlite3.Connection) -> int:
    """Remove sessoes vencidas (roda no login e no laco de hora em hora)."""
    agora = config.agora()
    vencidas = [
        r["id"]
        for r in conn.execute("SELECT id, expira FROM sessoes").fetchall()
        if (_ler_data(r["expira"]) or agora) <= agora
    ]
    if vencidas:
        conn.executemany("DELETE FROM sessoes WHERE id = ?", [(i,) for i in vencidas])
        conn.commit()
    return len(vencidas)
