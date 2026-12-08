"""Recorrencia nativa: uma "regra" que gera ocorrencias sozinha na coluna Priorizadas.

Modelagem (decisao de engenharia):
- A REGRA vive numa tabela propria (`recorrencias`), separada das atividades. Ela e a
  fonte: persiste para sempre e NAO e afetada pelo auto-arquivar de 14 dias.
- Cada OCORRENCIA e um card comum na tabela `atividades`, criado em `priorizada`,
  carregando agencia + cliente + prioridade + titulo da regra.
- Idempotencia por periodo: cada ocorrencia carrega, na descricao, um marcador
  `[recorrencia:<id_regra>#<data>]` (no mesmo espirito do `[todoist:ID]` ja usado).
  Antes de gerar, conferimos que nao existe card com aquele marcador; rodar 2x nao
  duplica.
- Catch-up silencioso: se o servidor ficou dias parado, gera UMA ocorrencia (a
  vencida) e avanca a proxima data ate o futuro, sem despejar um backlog em massa.
- Mensal guarda o dia do mes da regra (`dia_mes`): 31/01 -> 28/02 -> 31/03, sem
  escorregar para 28 para sempre depois de fevereiro.
- Robustez: cada regra e gerada no seu proprio try; uma regra com dado ruim vai
  para o log e nao impede as outras.
"""
import calendar
import logging
import re
import sqlite3
from datetime import date, timedelta
from typing import Dict, List, Optional

from . import config, regras
from .eventos import AUTOR_SISTEMA
from .models import validar_data

log = logging.getLogger("kanban")

# Cadencias suportadas. 'custom' usa intervalo_dias; as demais tem passo fixo.
CADENCIAS = ["semanal", "quinzenal", "mensal", "custom"]
LABELS_CADENCIA = {
    "semanal": "Semanal",
    "quinzenal": "Quinzenal",
    "mensal": "Mensal",
    "custom": "Personalizada",
}

# Marcadores que nao devem ser herdados pelas ocorrencias (evita, por ex., que toda
# ocorrencia carregue o mesmo [todoist:ID] e feche a mesma tarefa varias vezes).
_MARCADOR_REC = re.compile(r"\s*\[recorrencia:[^\]]*\]")
_MARCADOR_TODOIST = re.compile(r"\s*\[todoist:[^\]]*\]")


# --- Matematica de cadencia --------------------------------------------------
def _adicionar_meses(d: date, n: int, dia: Optional[int] = None) -> date:
    """Soma meses de calendario no dia `dia` (padrao: o dia de `d`), prendendo ao
    ultimo dia do mes destino (31 em fevereiro vira 28/29)."""
    total = d.month - 1 + n
    ano = d.year + total // 12
    mes = total % 12 + 1
    ultimo_dia = calendar.monthrange(ano, mes)[1]
    alvo = dia if dia and 1 <= int(dia) <= 31 else d.day
    return date(ano, mes, min(int(alvo), ultimo_dia))


def avancar(
    data_iso: str, cadencia: str, intervalo_dias: Optional[int], dia_mes: Optional[int] = None
) -> str:
    """Proxima data a partir de `data_iso`, conforme a cadencia (retorna ISO YYYY-MM-DD).

    Na mensal, `dia_mes` (o dia original da regra) evita o escorregao 31 -> 28.
    """
    d = date.fromisoformat(data_iso)
    if cadencia == "semanal":
        return (d + timedelta(days=7)).isoformat()
    if cadencia == "quinzenal":
        return (d + timedelta(days=14)).isoformat()
    if cadencia == "mensal":
        return _adicionar_meses(d, 1, dia_mes).isoformat()
    if cadencia == "custom":
        n = int(intervalo_dias or 0)
        return (d + timedelta(days=max(1, n))).isoformat()
    # Cadencia desconhecida: cai no semanal para nunca travar a geracao.
    return (d + timedelta(days=7)).isoformat()


def rotulo_cadencia(cadencia: str, intervalo_dias: Optional[int]) -> str:
    if cadencia == "custom":
        return f"A cada {int(intervalo_dias or 0)} dias"
    return LABELS_CADENCIA.get(cadencia, cadencia)


def _limpar_marcadores(descricao: Optional[str]) -> str:
    txt = descricao or ""
    txt = _MARCADOR_REC.sub("", txt)
    txt = _MARCADOR_TODOIST.sub("", txt)
    return txt.strip()


# --- Serializacao ------------------------------------------------------------
def _dict(row: sqlite3.Row) -> Dict:
    d = dict(row)
    d["label_cadencia"] = rotulo_cadencia(d.get("cadencia"), d.get("intervalo_dias"))
    return d


def _obter(conn: sqlite3.Connection, regra_id: int) -> Dict:
    row = conn.execute("SELECT * FROM recorrencias WHERE id = ?", (regra_id,)).fetchone()
    if row is None:
        raise regras.ErroNaoEncontrado()
    return _dict(row)


# --- CRUD de regras ----------------------------------------------------------
def criar_regra(
    conn: sqlite3.Connection,
    atividade_id: int,
    cadencia: str,
    intervalo_dias: Optional[int] = None,
    proxima_geracao: Optional[str] = None,
) -> Dict:
    """Marca uma atividade existente como recorrente: cria (ou atualiza) a regra a
    partir dos dados atuais do card. O card em si nao muda (ele e a ocorrencia de hoje);
    a regra agenda as proximas para `priorizada`."""
    atv = regras._buscar_ativa(conn, atividade_id)  # 404 se nao existir, 409 se na lixeira
    if cadencia not in CADENCIAS:
        raise regras.ErroRegra(
            "cadencia", "Escolha uma cadência: semanal, quinzenal, mensal ou personalizada.", 422
        )
    intervalo = int(intervalo_dias) if (cadencia == "custom" and intervalo_dias is not None) else None
    if cadencia == "custom" and (intervalo is None or intervalo < 1):
        raise regras.ErroRegra(
            "cadencia", "Para a cadência personalizada, informe de quantos em quantos dias repetir.", 422
        )

    try:
        prox_informada = validar_data(proxima_geracao, "proxima_geracao")
    except Exception:
        raise regras.ErroRegra(
            "data_invalida", "proxima_geracao: data inválida, use o formato AAAA-MM-DD (ex.: 2026-10-05).", 422
        )
    # Mensal: o dia do mes da regra e o da primeira ocorrencia (ou o de hoje).
    base_dia = date.fromisoformat(prox_informada or config.hoje_iso())
    dia_mes = base_dia.day if cadencia == "mensal" else None
    prox = prox_informada or avancar(config.hoje_iso(), cadencia, intervalo, dia_mes)
    titulo = atv["titulo"]
    descricao = _limpar_marcadores(atv["descricao"])
    agencia = atv["agencia"]
    cliente = atv["cliente"]
    prioridade = atv["prioridade"]

    # Uma regra ativa por card de origem: repetir o gesto so atualiza a cadencia.
    existente = conn.execute(
        "SELECT id FROM recorrencias WHERE origem_atividade_id = ? AND ativa = 1",
        (atividade_id,),
    ).fetchone()
    if existente:
        conn.execute(
            "UPDATE recorrencias SET titulo=?, descricao=?, agencia=?, cliente=?, "
            "prioridade=?, cadencia=?, intervalo_dias=?, proxima_geracao=?, dia_mes=? WHERE id=?",
            (titulo, descricao, agencia, cliente, prioridade, cadencia, intervalo, prox, dia_mes,
             existente["id"]),
        )
        conn.commit()
        return _obter(conn, existente["id"])

    cur = conn.execute(
        "INSERT INTO recorrencias "
        "(titulo, descricao, agencia, cliente, prioridade, cadencia, intervalo_dias, "
        " ativa, proxima_geracao, ultima_geracao, data_criacao, origem_atividade_id, dia_mes) "
        "VALUES (?,?,?,?,?,?,?,1,?,?,?,?,?)",
        (titulo, descricao, agencia, cliente, prioridade, cadencia, intervalo, prox,
         None, config.agora_iso(), atividade_id, dia_mes),
    )
    conn.commit()
    return _obter(conn, cur.lastrowid)


def listar(conn: sqlite3.Connection) -> List[Dict]:
    rows = conn.execute(
        "SELECT * FROM recorrencias ORDER BY ativa DESC, proxima_geracao ASC, id ASC"
    ).fetchall()
    return [_dict(r) for r in rows]


def obter_por_atividade(conn: sqlite3.Connection, atividade_id: int) -> Optional[Dict]:
    row = conn.execute(
        "SELECT * FROM recorrencias WHERE origem_atividade_id = ? AND ativa = 1 ORDER BY id DESC",
        (atividade_id,),
    ).fetchone()
    return _dict(row) if row else None


def remover(conn: sqlite3.Connection, regra_id: int) -> bool:
    """Cancela a recorrencia (apaga a regra). As ocorrencias ja criadas ficam intactas."""
    cur = conn.execute("DELETE FROM recorrencias WHERE id = ?", (regra_id,))
    conn.commit()
    return cur.rowcount > 0


# --- Geracao de ocorrencias --------------------------------------------------
def _criar_ocorrencia(conn: sqlite3.Connection, r: sqlite3.Row, data_ocorrencia: str, marcador: str) -> None:
    desc = (r["descricao"] or "").strip()
    descricao = f"{desc}\n\n{marcador}" if desc else marcador
    # Le a versao atual do prompt, inclusive quando o original ja foi concluido.
    original = conn.execute(
        "SELECT prompt, prompt_resumo, prompt_goal, prompt_modelos FROM atividades WHERE id = ?",
        (r["origem_atividade_id"],),
    ).fetchone()
    campos_prompt = dict(original) if original is not None else {}
    # Prazo da ocorrencia = quando a proxima chega (faca antes de a proxima nascer):
    # semanal +7, quinzenal +14, mensal +1 mes. Assim o card tem data e aparece no
    # "vence hoje"/Hoje/"so esta semana" sem virar atrasado antes de ser substituido.
    prazo = avancar(data_ocorrencia, r["cadencia"], r["intervalo_dias"], _dia_mes(r))
    # Criacao interna: nao passa pelo model da API (que exige previsao), mas nasce
    # com data do mesmo jeito.
    regras.criar_interna(
        conn,
        titulo=r["titulo"],
        descricao=descricao,
        agencia=r["agencia"],
        cliente=r["cliente"],
        prioridade=r["prioridade"],
        estado="priorizada",
        origem="recorrente",
        previsao_conclusao=prazo,
        autor=AUTOR_SISTEMA,
        **campos_prompt,
    )


def _dia_mes(r: sqlite3.Row) -> Optional[int]:
    try:
        return r["dia_mes"]
    except (IndexError, KeyError):
        return None


def _gerar_uma(conn: sqlite3.Connection, r: sqlite3.Row, hoje: str) -> int:
    """Gera a ocorrencia vencida de UMA regra e avanca a proxima data. Faz commit."""
    data_ocorrencia = r["proxima_geracao"]
    date.fromisoformat(data_ocorrencia)  # data ruim estoura aqui, antes de criar card
    dia_mes = _dia_mes(r)
    marcador = f"[recorrencia:{r['id']}#{data_ocorrencia}]"
    ja_existe = conn.execute(
        "SELECT 1 FROM atividades WHERE descricao LIKE ?",
        (f"%{marcador}%",),
    ).fetchone()
    geradas = 0
    if not ja_existe:
        _criar_ocorrencia(conn, r, data_ocorrencia, marcador)
        geradas = 1
    proxima = avancar(data_ocorrencia, r["cadencia"], r["intervalo_dias"], dia_mes)
    guarda = 0
    while proxima <= hoje and guarda < 500:
        proxima = avancar(proxima, r["cadencia"], r["intervalo_dias"], dia_mes)
        guarda += 1
    conn.execute(
        "UPDATE recorrencias SET proxima_geracao = ?, ultima_geracao = ? WHERE id = ?",
        (proxima, data_ocorrencia, r["id"]),
    )
    conn.commit()
    return geradas


def gerar_pendentes(conn: sqlite3.Connection) -> int:
    """Gera as ocorrencias vencidas (proxima_geracao <= hoje) e avanca cada regra.

    Idempotente: o marcador impede duplicar a mesma ocorrencia; o catch-up avanca a
    data sem gerar um card por periodo perdido. Cada regra roda no seu proprio try:
    uma regra ruim vai para o log e as outras seguem. Retorna quantos cards nasceram.
    """
    hoje = config.hoje_iso()
    total = 0
    pendentes = conn.execute(
        "SELECT * FROM recorrencias WHERE ativa = 1 AND proxima_geracao <= ?",
        (hoje,),
    ).fetchall()
    for r in pendentes:
        try:
            total += _gerar_uma(conn, r, hoje)
        except Exception:
            conn.rollback()
            log.exception("Falha ao gerar a recorrência %s; as demais seguem.", r["id"])
    return total
