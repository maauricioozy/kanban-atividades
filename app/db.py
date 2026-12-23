"""Camada de dados: conexao SQLite, criacao do schema e migracoes versionadas.

Uma conexao por operacao (context manager). App pessoal de 1 usuario, entao
a simplicidade vale mais que pool de coadaptadores. Modo WAL para leitura e escrita
nao se atrapalharem.

Migracoes: o SCHEMA abaixo e a versao 0 (as tabelas da v1/v2 do app). Tudo que
veio depois entra pela lista MIGRACOES, controlada por `PRAGMA user_version`.
Cada migracao e idempotente por si (confere se a coluna/tabela ja existe antes de
criar), roda dentro de uma transacao `BEGIN IMMEDIATE` e so avanca o
`user_version` se terminar inteira. Rodar duas vezes nao muda nada na segunda.
"""
import calendar
import sqlite3
from contextlib import contextmanager
from datetime import date
from typing import Callable, Iterator, List, Tuple

from . import config

SCHEMA = """
CREATE TABLE IF NOT EXISTS atividades (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    titulo TEXT NOT NULL,
    descricao TEXT NOT NULL DEFAULT '',
    prompt TEXT NOT NULL DEFAULT '',
    prompt_resumo TEXT NOT NULL DEFAULT '',
    prompt_goal TEXT NOT NULL DEFAULT '',
    prompt_modelos TEXT NOT NULL DEFAULT '',
    estado TEXT NOT NULL DEFAULT 'banco',
    prioridade TEXT NOT NULL DEFAULT 'P4',
    agencia TEXT NOT NULL,
    cliente TEXT NOT NULL,
    origem TEXT NOT NULL DEFAULT 'manual',
    ordem INTEGER NOT NULL DEFAULT 0,
    data_criacao TEXT NOT NULL,
    data_inicio TEXT,
    previsao_conclusao TEXT,
    data_conclusao TEXT,
    motivo_bloqueio TEXT,
    condicao_desbloqueio TEXT,
    data_revisao TEXT,
    arquivada_em TEXT,
    responsavel TEXT,
    data_checkin TEXT
);

CREATE TABLE IF NOT EXISTS comentarios (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    atividade_id INTEGER NOT NULL,
    texto TEXT NOT NULL,
    data_criacao TEXT NOT NULL,
    FOREIGN KEY (atividade_id) REFERENCES atividades(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS clientes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nome TEXT NOT NULL,
    agencia TEXT NOT NULL
);

-- Clientes cadastrados a mao pelo quadro (o sincronizar do master faz DELETE em
-- 'clientes', entao os avulsos vivem aqui e sao mesclados na leitura).
CREATE TABLE IF NOT EXISTS clientes_extras (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nome TEXT NOT NULL,
    agencia TEXT NOT NULL,
    data_criacao TEXT NOT NULL,
    UNIQUE (nome, agencia)
);

-- Regras de recorrencia: a "regra" persiste (nao e afetada pelo auto-arquivar);
-- cada ocorrencia e um card comum gerado em 'priorizada'.
CREATE TABLE IF NOT EXISTS recorrencias (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    titulo TEXT NOT NULL,
    descricao TEXT NOT NULL DEFAULT '',
    agencia TEXT NOT NULL,
    cliente TEXT NOT NULL,
    prioridade TEXT NOT NULL DEFAULT 'P4',
    cadencia TEXT NOT NULL,
    intervalo_dias INTEGER,
    ativa INTEGER NOT NULL DEFAULT 1,
    proxima_geracao TEXT NOT NULL,
    ultima_geracao TEXT,
    data_criacao TEXT NOT NULL,
    origem_atividade_id INTEGER
);

CREATE INDEX IF NOT EXISTS idx_atividades_estado ON atividades(estado);
CREATE INDEX IF NOT EXISTS idx_comentarios_atividade ON comentarios(atividade_id);
CREATE INDEX IF NOT EXISTS idx_recorrencias_ativa ON recorrencias(ativa, proxima_geracao);
"""


@contextmanager
def conectar() -> Iterator[sqlite3.Connection]:
    cam = config.caminho_db()
    cam.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(cam), timeout=15)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA journal_mode = WAL")
    try:
        yield conn
    finally:
        conn.close()


# --- helpers de migracao -----------------------------------------------------
def _colunas(conn: sqlite3.Connection, tabela: str) -> set:
    return {r[1] for r in conn.execute(f"PRAGMA table_info({tabela})")}


def _add_coluna(conn: sqlite3.Connection, tabela: str, coluna: str, tipo_ddl: str) -> None:
    if coluna not in _colunas(conn, tabela):
        conn.execute(f"ALTER TABLE {tabela} ADD COLUMN {coluna} {tipo_ddl}")


def versao_schema(conn: sqlite3.Connection) -> int:
    return int(conn.execute("PRAGMA user_version").fetchone()[0])


# --- migracoes (cada uma idempotente) ----------------------------------------
def _m1_colunas_legadas(conn: sqlite3.Connection) -> None:
    """Colunas que entraram depois da v1 (antes controladas por um dict solto)."""
    _add_coluna(conn, "atividades", "responsavel", "TEXT")
    _add_coluna(conn, "atividades", "data_checkin", "TEXT")
    _add_coluna(conn, "atividades", "prompt", "TEXT NOT NULL DEFAULT ''")


def _m2_sessoes(conn: sqlite3.Connection) -> None:
    """Sessoes do login guardadas no servidor (logout passa a invalidar de verdade)."""
    conn.execute(
        """CREATE TABLE IF NOT EXISTS sessoes (
               id TEXT PRIMARY KEY,
               criada TEXT NOT NULL,
               expira TEXT NOT NULL,
               ultimo_uso TEXT,
               user_agent TEXT
           )"""
    )
    conn.execute("CREATE INDEX IF NOT EXISTS idx_sessoes_expira ON sessoes(expira)")


def _m3_tokens_api(conn: sqlite3.Connection) -> None:
    """Tokens de API para agentes (guarda so o SHA-256 do token)."""
    conn.execute(
        """CREATE TABLE IF NOT EXISTS tokens_api (
               id INTEGER PRIMARY KEY AUTOINCREMENT,
               nome TEXT NOT NULL UNIQUE,
               hash TEXT NOT NULL,
               criado TEXT NOT NULL,
               ultimo_uso TEXT,
               ativo INTEGER NOT NULL DEFAULT 1
           )"""
    )
    conn.execute("CREATE INDEX IF NOT EXISTS idx_tokens_api_hash ON tokens_api(hash)")


def _m4_eventos(conn: sqlite3.Connection) -> None:
    """Historico de cada card (quem fez o que, quando, de onde para onde)."""
    conn.execute(
        """CREATE TABLE IF NOT EXISTS eventos (
               id INTEGER PRIMARY KEY AUTOINCREMENT,
               atividade_id INTEGER NOT NULL,
               quando TEXT NOT NULL,
               autor TEXT NOT NULL,
               tipo TEXT NOT NULL,
               campo TEXT,
               de TEXT,
               para TEXT
           )"""
    )
    conn.execute("CREATE INDEX IF NOT EXISTS idx_eventos_atividade ON eventos(atividade_id, id)")


def _m5_atividades_v3(conn: sqlite3.Connection) -> None:
    """Idempotencia (chave_externa), lixeira (estado_anterior, excluida_em) e
    atualizado_em. O atualizado_em dos cards antigos nasce igual a data_criacao."""
    _add_coluna(conn, "atividades", "chave_externa", "TEXT")
    _add_coluna(conn, "atividades", "estado_anterior", "TEXT")
    _add_coluna(conn, "atividades", "excluida_em", "TEXT")
    _add_coluna(conn, "atividades", "atualizado_em", "TEXT")
    conn.execute("UPDATE atividades SET atualizado_em = data_criacao WHERE atualizado_em IS NULL")
    conn.execute(
        "CREATE UNIQUE INDEX IF NOT EXISTS idx_atividades_chave_externa "
        "ON atividades(chave_externa) WHERE chave_externa IS NOT NULL"
    )


def _m6_recorrencia_dia_mes(conn: sqlite3.Connection) -> None:
    """Dia do mes da regra mensal, para nao escorregar 31 -> 30 -> 28.

    Regras mensais que ja existem ganham o dia da proxima geracao. Excecao: se a
    proxima cai no ultimo dia do mes e a ultima geracao tem dia maior, a regra ja
    escorregou pelo clamp (ex.: 31/01 -> 28/02), entao vale o dia da ultima.
    Datas ilegiveis ficam com dia_mes nulo (o calculo cai no dia da propria data,
    como antes).
    """
    _add_coluna(conn, "recorrencias", "dia_mes", "INTEGER")
    linhas = conn.execute(
        "SELECT id, proxima_geracao, ultima_geracao FROM recorrencias "
        "WHERE cadencia = 'mensal' AND dia_mes IS NULL"
    ).fetchall()
    for r in linhas:
        try:
            prox = date.fromisoformat(str(r[1])[:10])
        except (TypeError, ValueError):
            continue
        dia = prox.day
        try:
            ultima = date.fromisoformat(str(r[2])[:10]) if r[2] else None
        except ValueError:
            ultima = None
        fim_do_mes = prox.day == calendar.monthrange(prox.year, prox.month)[1]
        if ultima and fim_do_mes and ultima.day > dia:
            dia = ultima.day
        conn.execute("UPDATE recorrencias SET dia_mes = ? WHERE id = ?", (dia, r[0]))


def _m7_triagem_recibos(conn):
    for sql in (
        "CREATE TABLE IF NOT EXISTS triagem_documentos (id TEXT PRIMARY KEY, ocorrencia TEXT NOT NULL, revisao TEXT NOT NULL, documento TEXT NOT NULL)",
        "CREATE TABLE IF NOT EXISTS triagem_acoes (id TEXT PRIMARY KEY, ocorrencia TEXT NOT NULL, candidata TEXT NOT NULL, estado TEXT NOT NULL DEFAULT 'pending', atividade_id INTEGER, FOREIGN KEY(atividade_id) REFERENCES atividades(id))",
        "CREATE TABLE IF NOT EXISTS triagem_recibos (id TEXT PRIMARY KEY, triage_id TEXT NOT NULL, hash TEXT NOT NULL, payload TEXT NOT NULL, resultado TEXT NOT NULL, estado TEXT NOT NULL, erro TEXT, criado_em TEXT NOT NULL, confirmado_em TEXT)",
        "CREATE TABLE IF NOT EXISTS triagem_vinculos (ocorrencia TEXT NOT NULL, acao_id TEXT NOT NULL, documento_id TEXT NOT NULL, revisao TEXT NOT NULL, evidencia TEXT NOT NULL, ativo INTEGER NOT NULL DEFAULT 1, PRIMARY KEY(acao_id, documento_id, revisao))",
        "CREATE TABLE IF NOT EXISTS triagem_sem_acoes (ocorrencia TEXT PRIMARY KEY, revisao TEXT NOT NULL, estado TEXT NOT NULL DEFAULT 'pending')",
        "CREATE TABLE IF NOT EXISTS triagem_estado (chave TEXT PRIMARY KEY, valor TEXT NOT NULL)",
    ):
        conn.execute(sql)
    conn.execute('CREATE INDEX IF NOT EXISTS idx_triagem_ocorrencia ON triagem_acoes(ocorrencia, estado)')


def _m8_prompt_partes(conn):
    """Card separado: resumo, goal e recomendacao de modelo fora do corpo do prompt."""
    for col in ("prompt_resumo", "prompt_goal", "prompt_modelos"):
        _add_coluna(conn, "atividades", col, "TEXT NOT NULL DEFAULT ''")


def _m9_cobrancas(conn):
    conn.execute(
        """CREATE TABLE IF NOT EXISTS cobrancas (
               atividade_id INTEGER NOT NULL REFERENCES atividades(id),
               chave TEXT NOT NULL,
               comentario_id INTEGER NOT NULL REFERENCES comentarios(id),
               data_checkin TEXT NOT NULL,
               PRIMARY KEY (atividade_id, chave)
           )"""
    )


def _m10_diario(conn):
    # Somente estruturas novas. A versão anterior continua lendo todas as atividades.
    conn.execute(
        """CREATE TABLE IF NOT EXISTS recibos_comentario (
            atividade_id INTEGER NOT NULL REFERENCES atividades(id),
            chave TEXT NOT NULL,
            comentario_id INTEGER NOT NULL REFERENCES comentarios(id),
            PRIMARY KEY (atividade_id, chave)
        )"""
    )
    conn.execute(
        """CREATE TABLE IF NOT EXISTS foco_atividade (
            atividade_id INTEGER NOT NULL REFERENCES atividades(id),
            chave TEXT NOT NULL,
            dia TEXT NOT NULL,
            segundos INTEGER NOT NULL CHECK(segundos BETWEEN 1 AND 5400),
            PRIMARY KEY (atividade_id, chave, dia)
        )"""
    )
    conn.execute("CREATE INDEX IF NOT EXISTS idx_foco_dia ON foco_atividade(dia)")


MIGRACOES: List[Tuple[int, str, Callable[[sqlite3.Connection], None]]] = [
    (1, "colunas legadas (responsavel, data_checkin, prompt)", _m1_colunas_legadas),
    (2, "tabela sessoes", _m2_sessoes),
    (3, "tabela tokens_api", _m3_tokens_api),
    (4, "tabela eventos", _m4_eventos),
    (5, "atividades: chave_externa, estado_anterior, excluida_em, atualizado_em", _m5_atividades_v3),
    (6, "recorrencias: dia_mes", _m6_recorrencia_dia_mes),
    (7, "triagem: documentos, ações, vínculos e recibos", _m7_triagem_recibos),
    (8, "atividades: prompt_resumo, prompt_goal, prompt_modelos", _m8_prompt_partes),
    (9, "recibos de cobrança por atividade", _m9_cobrancas),
    (10, "comentários sem repetição e tempo de foco por atividade", _m10_diario),
]
VERSAO_ATUAL = MIGRACOES[-1][0]


def migrar(conn: sqlite3.Connection) -> List[int]:
    """Aplica as migracoes pendentes, uma transacao por versao. Idempotente.

    Retorna a lista de versoes aplicadas nesta chamada (vazia se ja estava em dia).
    """
    aplicadas: List[int] = []
    if conn.in_transaction:
        conn.commit()
    for versao, _descricao, funcao in MIGRACOES:
        conn.execute("BEGIN IMMEDIATE")
        try:
            # Relido dentro da trava: outro processo pode ter migrado antes.
            if versao_schema(conn) >= versao:
                conn.rollback()
                continue
            funcao(conn)
            conn.execute(f"PRAGMA user_version = {int(versao)}")
            conn.commit()
            aplicadas.append(versao)
        except Exception:
            conn.rollback()
            raise
    return aplicadas


def init_db() -> None:
    """Cria as tabelas-base se ainda nao existem e aplica as migracoes. Idempotente."""
    with conectar() as conn:
        conn.executescript(SCHEMA)
        conn.commit()
        migrar(conn)
