"""Migrações com bancos sintéticos temporários."""
import sqlite3
from pathlib import Path


from app import db

RAIZ = Path(__file__).resolve().parent.parent


def _contagens(conn):
    estados = dict(conn.execute("SELECT estado, COUNT(*) FROM atividades GROUP BY estado").fetchall())
    comentarios = conn.execute("SELECT COUNT(*) FROM comentarios").fetchone()[0]
    recorrencias = conn.execute("SELECT COUNT(*) FROM recorrencias").fetchone()[0]
    return estados, comentarios, recorrencias


def _colunas(conn, tabela):
    return {r[1] for r in conn.execute(f"PRAGMA table_info({tabela})")}


def _tabelas(conn):
    return {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}


def test_migracao_na_copia_do_banco_sintetico_preserva_contagens(tmp_path):
    alvo = _banco_v0(tmp_path / "exemplo.db")
    conn = sqlite3.connect(str(alvo))
    try:
        conn.executescript(db.SCHEMA)
        conn.commit()
        antes = _contagens(conn)
        aplicadas = db.migrar(conn)
        assert aplicadas, "a copia de producao deveria ter migracoes pendentes"
        assert db.versao_schema(conn) == db.VERSAO_ATUAL
        assert _contagens(conn) == antes

        # Estrutura nova no lugar.
        assert {"sessoes", "tokens_api", "eventos"} <= _tabelas(conn)
        cols = _colunas(conn, "atividades")
        assert {"chave_externa", "estado_anterior", "excluida_em", "atualizado_em"} <= cols
        assert "dia_mes" in _colunas(conn, "recorrencias")
        nulos = conn.execute("SELECT COUNT(*) FROM atividades WHERE atualizado_em IS NULL").fetchone()[0]
        assert nulos == 0
        # Toda regra mensal legivel ganhou dia_mes.
        sem_dia = conn.execute(
            "SELECT COUNT(*) FROM recorrencias WHERE cadencia = 'mensal' AND dia_mes IS NULL"
        ).fetchone()[0]
        assert sem_dia == 0

        # Idempotente: a segunda rodada nao aplica nada nem muda contagens.
        assert db.migrar(conn) == []
        assert db.versao_schema(conn) == db.VERSAO_ATUAL
        assert _contagens(conn) == antes
    finally:
        conn.close()


def test_migracao_em_banco_novo_e_idempotente(tmp_path):
    conn = sqlite3.connect(str(tmp_path / "novo.db"))
    try:
        conn.executescript(db.SCHEMA)
        aplicadas = db.migrar(conn)
        assert aplicadas == [v for v, _, _ in db.MIGRACOES]
        assert db.migrar(conn) == []
        assert db.versao_schema(conn) == db.VERSAO_ATUAL
    finally:
        conn.close()


def test_migracao_em_banco_antigo_sem_colunas_legadas(tmp_path):
    """Banco da v1 (sem prompt/responsavel/data_checkin) chega inteiro na versao atual."""
    conn = sqlite3.connect(str(tmp_path / "v1.db"))
    try:
        conn.execute(
            "CREATE TABLE atividades (id INTEGER PRIMARY KEY AUTOINCREMENT, titulo TEXT NOT NULL, "
            "descricao TEXT NOT NULL DEFAULT '', estado TEXT NOT NULL DEFAULT 'banco', "
            "prioridade TEXT NOT NULL DEFAULT 'P4', agencia TEXT NOT NULL, cliente TEXT NOT NULL, "
            "origem TEXT NOT NULL DEFAULT 'manual', ordem INTEGER NOT NULL DEFAULT 0, "
            "data_criacao TEXT NOT NULL, data_inicio TEXT, previsao_conclusao TEXT, "
            "data_conclusao TEXT, motivo_bloqueio TEXT, condicao_desbloqueio TEXT, "
            "data_revisao TEXT, arquivada_em TEXT)"
        )
        conn.execute(
            "INSERT INTO atividades (titulo, agencia, cliente, data_criacao) "
            "VALUES ('x', 'boreal', 'c', '2026-01-01T10:00:00-03:00')"
        )
        conn.commit()
        conn.executescript(db.SCHEMA)
        db.migrar(conn)
        cols = _colunas(conn, "atividades")
        assert {"prompt", "responsavel", "data_checkin", "atualizado_em"} <= cols
        linha = conn.execute("SELECT prompt, atualizado_em FROM atividades").fetchone()
        assert linha == ("", "2026-01-01T10:00:00-03:00")
    finally:
        conn.close()


def test_backfill_dia_mes_recupera_regra_que_escorregou(tmp_path):
    conn = sqlite3.connect(str(tmp_path / "rec.db"))
    try:
        conn.executescript(db.SCHEMA)
        db.migrar(conn)
        conn.execute("UPDATE recorrencias SET dia_mes = NULL")
        base = (
            "INSERT INTO recorrencias (titulo, agencia, cliente, cadencia, proxima_geracao, "
            "ultima_geracao, data_criacao) VALUES (?, 'boreal', 'c', 'mensal', ?, ?, '2026-01-01')"
        )
        conn.execute(base, ("escorregou", "2026-02-28", "2026-01-31"))
        conn.execute(base, ("normal", "2026-10-05", "2026-09-05"))
        conn.execute(base, ("reagendada", "2026-10-05", "2026-09-30"))
        conn.commit()
        db._m6_recorrencia_dia_mes(conn)
        dias = dict(conn.execute("SELECT titulo, dia_mes FROM recorrencias").fetchall())
        assert dias == {"escorregou": 31, "normal": 5, "reagendada": 5}
    finally:
        conn.close()


def _banco_v0(caminho: Path) -> Path:
    conn = sqlite3.connect(str(caminho))
    conn.executescript(db.SCHEMA)
    conn.execute(
        "INSERT INTO atividades (titulo, agencia, cliente, data_criacao, estado) "
        "VALUES ('x', 'boreal', 'c', '2026-01-01T10:00:00-03:00', 'banco')"
    )
    conn.commit()
    conn.close()
    return caminho


def _versao_arquivo(caminho: Path) -> int:
    conn = sqlite3.connect(str(caminho))
    try:
        return db.versao_schema(conn)
    finally:
        conn.close()


def test_app_v3_sobe_e_responde_sobre_copia_do_banco_sintetico(tmp_path, monkeypatch):
    """Sobe o app inteiro (lifespan migra sozinho) em um banco sintético e
    confere as rotas principais. So contagens, nunca conteudo de card."""
    from fastapi.testclient import TestClient

    from ajuda import AUTH
    from app.main import app

    alvo = _banco_v0(tmp_path / "exemplo.db")
    conn = sqlite3.connect(str(alvo))
    abertos_antes = conn.execute(
        "SELECT COUNT(*) FROM atividades WHERE estado IN ('banco','priorizada','em_execucao','travada','finalizada')"
    ).fetchone()[0]
    delegadas_antes = conn.execute("SELECT COUNT(*) FROM atividades WHERE estado = 'delegada'").fetchone()[0]
    conn.close()
    monkeypatch.setenv("KANBAN_DB", str(alvo))
    with TestClient(app) as c:
        assert c.get("/health").json()["ok"] is True
        quadro = c.get("/api/atividades", auth=AUTH)
        assert quadro.status_code == 200
        # O lifespan pode arquivar finalizadas antigas: o quadro nunca cresce.
        assert len(quadro.json()) <= abertos_antes
        assert all("atualizado_em" in x for x in quadro.json())
        assert c.get("/api/delegadas", auth=AUTH).json()["contador"]["total"] == delegadas_antes
        assert c.get("/api/atividades?estado=excluida", auth=AUTH).json() == []
        m = c.get("/api/metricas?periodo=90", auth=AUTH)
        assert m.status_code == 200
        assert {"entrada_saida", "idade_abertos", "tempo_por_coluna"} <= set(m.json())
        assert c.get("/api/recorrencias", auth=AUTH).status_code == 200
        assert c.get("/api/versao", auth=AUTH).status_code == 200
    assert _versao_arquivo(alvo) == db.VERSAO_ATUAL
