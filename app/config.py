"""Configuracao central: variaveis de ambiente, caminhos e utilidades de data/fuso.

Tudo aqui le de variavel de ambiente, com defaults seguros. Em desenvolvimento,
um arquivo .env opcional ao lado do projeto e carregado automaticamente. Em
producao (systemd), as variaveis vem do ambiente do servico e tem prioridade.
"""
import os
import json
import re
import sqlite3
from contextlib import closing
from datetime import datetime, date, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

# Raiz do projeto (pasta que contem a pasta app/)
RAIZ = Path(__file__).resolve().parent.parent

def _carregar_dotenv() -> None:
    """Carrega um .env simples (chave=valor) se existir, sem sobrescrever o ambiente."""
    arq = RAIZ / ".env"
    if not arq.exists():
        return
    for linha in arq.read_text(encoding="utf-8-sig").splitlines():
        linha = linha.strip()
        if not linha or linha.startswith("#") or "=" not in linha:
            continue
        chave, _, valor = linha.partition("=")
        os.environ.setdefault(chave.strip(), valor.strip().strip('"').strip("'"))


_carregar_dotenv()

# Fuso de todas as datas e horas do quadro, com nome da base IANA (ex.: Europe/Lisbon).
FUSO = ZoneInfo(os.environ.get("KANBAN_FUSO", "America/Sao_Paulo"))

ESPACOS = json.loads(os.environ.get("KANBAN_ESPACOS", '{"trabalho":"Trabalho","estudos":"Estudos","casa":"Casa"}'))
if not isinstance(ESPACOS, dict) or not ESPACOS or any(
    not re.fullmatch(r"[a-z][a-z0-9_-]*", chave) or chave in {"data", "total", "__proto__", "constructor", "prototype"}
    or not isinstance(rotulo, str) or not rotulo.strip() for chave, rotulo in ESPACOS.items()
):
    raise ValueError("KANBAN_ESPACOS exige um objeto com identificadores e rótulos válidos.")
# Pessoas para quem dá para delegar, na ordem em que aparecem na lista.
EQUIPE = [x.strip() for x in os.environ.get("KANBAN_EQUIPE", "Ana, Bruno, Carla").split(",") if x.strip()]
ESPACO_PADRAO = "pessoal" if "pessoal" in ESPACOS else next(iter(ESPACOS))
DONO = os.environ.get("KANBAN_DONO", "dono").strip()
if not re.fullmatch(r"[\w.-]+", DONO) or DONO.casefold() in {"basic", "sistema", "outro", "compartilhada", "definir"}:
    raise ValueError("Identificador do dono inválido.")
APELIDOS = {x.strip().casefold() for x in (DONO + "," + os.getenv("KANBAN_APELIDOS", "")).split(",") if x.strip()}

# --- Login -----------------------------------------------------------------
def usuario() -> str:
    return os.environ.get("KANBAN_USER", DONO)


def senha() -> str:
    return os.environ.get("KANBAN_PASSWORD", "")


def session_secret() -> str:
    """Segredo do HMAC que assina o cookie de sessao (KANBAN_SESSION_SECRET).

    Sem ele o login fica fechado (fail-closed): nenhuma sessao e criada nem aceita.
    """
    return os.environ.get("KANBAN_SESSION_SECRET", "").strip()


# Duracao da sessao: "manter conectado" = 30 dias; sem marcar = 12 horas.
DIAS_SESSAO_LONGA = 30
HORAS_SESSAO_CURTA = 12

# Limite de falhas de autenticacao por IP: 5 falhas em 15 minutos bloqueiam o IP
# ate a janela de 15 minutos passar.
LIMITE_FALHAS_AUTH = 5
JANELA_FALHAS_SEG = 15 * 60

# Primeira leitura das reuniões depois da subida (segundos). A subida não espera a rede;
# o laço de fundo lê alguns segundos depois e então a cada minuto.
REUNIOES_PRIMEIRA_LEITURA_S = float(os.environ.get("KANBAN_REUNIOES_PRIMEIRA_LEITURA_S", "5"))


# Serviço historico-reunioes (arquivo integral das reuniões), na mesma máquina.
def historico_url() -> str:
    return os.environ.get("KANBAN_HISTORICO_URL", "").rstrip("/")


def historico_timeout() -> float:
    try:
        return float(os.environ.get("KANBAN_HISTORICO_TIMEOUT_S", "12"))
    except ValueError:
        return 12.0


# Depois de quanto tempo sem leitura completa o /health avisa (segundos).
HISTORICO_ATRASO_AVISO_S = 15 * 60
# Um documento sem mudança no catálogo é baixado de novo, para conferência, após este tempo.
CATALOGO_REVALIDAR_S = 6 * 3600


def dev_trust_local() -> bool:
    """Libera sem login os pedidos deste computador (veja auth.acesso_local).

    O run_local.py liga com --abrir ou --demo, no computador da própria pessoa.
    Nunca ative em um servidor: atrás de um proxy, todo mundo pode chegar por loopback.
    """
    return os.environ.get("KANBAN_DEV_TRUST_LOCAL", "") == "1"


# --- Caminhos --------------------------------------------------------------
def caminho_db() -> Path:
    env = os.environ.get("KANBAN_DB")
    return Path(env) if env else RAIZ / "data" / "kanban.db"


def espacos_com_cartoes() -> list[str]:
    """Espaços que já aparecem nos cartões gravados. Eles continuam no quadro mesmo que saiam do .env."""
    if not caminho_db().exists():
        return []
    try:
        with closing(sqlite3.connect(caminho_db())) as c:
            return [x for (x,) in c.execute("SELECT DISTINCT agencia FROM atividades ORDER BY agencia")]
    except sqlite3.Error:
        return []


for _chave in espacos_com_cartoes():
    ESPACOS.setdefault(_chave, _chave.capitalize())


def caminho_clientes_yaml() -> Path | None:
    env = os.environ.get("KANBAN_CLIENTES_YAML")
    if env:
        return Path(env)
    return None


# --- Regras de negocio (configuraveis) -------------------------------------
def _int_env(chave: str, padrao: int) -> int:
    try:
        return int(os.environ.get(chave, str(padrao)))
    except (TypeError, ValueError):
        return padrao


def wip_limit() -> int:
    """Teto de cards em "Em execução" (padrão 3). O backend é a fonte da verdade."""
    return max(1, _int_env("KANBAN_WIP_LIMIT", 3))


def dias_arquivar() -> int:
    return _int_env("KANBAN_DIAS_ARQUIVAR", 14)


def dias_checkin() -> int:
    """Quantos dias no futuro cai o check-in padrao ao delegar (ajustavel no card)."""
    return _int_env("KANBAN_DIAS_CHECKIN", 3)


def dias_prazo_padrao() -> int:
    """Prazo padrao (hoje + N dias) dos cards criados por dentro sem data (triagem)."""
    return _int_env("KANBAN_DIAS_PRAZO_PADRAO", 7)


def porta() -> int:
    return _int_env("KANBAN_PORT", 8060)


# --- Datas e horas (sempre no fuso configurado) ----------------------------
def agora() -> datetime:
    return datetime.now(FUSO)


def agora_iso() -> str:
    return agora().isoformat(timespec="seconds")


def hoje() -> date:
    return agora().date()


def hoje_iso() -> str:
    return hoje().isoformat()


def data_futura_iso(dias: int) -> str:
    return (hoje() + timedelta(days=dias)).isoformat()
