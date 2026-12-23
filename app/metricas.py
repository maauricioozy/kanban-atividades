"""Metricas do Kanban: agrega o que ja foi concluido a partir do dado existente.

Tudo aqui sai de colunas que o app JA grava hoje, sem captura nova:
- finalizadas por dia e por agencia: `data_conclusao` + `agencia` (gravados na
  transicao para 'finalizada', ver regras.mover_atividade);
- por cliente: `cliente`;
- tempo de ciclo: `data_inicio` -> `data_conclusao` (dias corridos de calendario).

So conta como "concluido" o que esta finalizado ou arquivado (cancelado nao conta).
Cards na lixeira (estado 'excluida') ficam fora de TODAS as metricas.

Metricas da v3:
- entrada_saida: por dia do periodo, cards criados x concluidos;
- idade_abertos: cards em aberto por faixa de idade (0-7, 8-30, 31-60, >60 dias),
  no total e por estado;
- tempo_por_coluna: media de dias que um card passa em cada estado, calculada
  dos eventos de mudanca de estado (so permanencias que ja terminaram dentro do
  periodo). Lista vazia enquanto nao houver historico suficiente.

O "tempo focado real" por tarefa (Pomodoro amarrado ao card) e um passo futuro,
fora deste modulo.
"""
import sqlite3
import statistics
from datetime import date, datetime, timedelta
from typing import Dict, List, Optional

from . import config
from .regras import AGENCIAS, ESTADOS_ABERTOS, ESTADOS_COLUNAS

# Janela maxima de dias no eixo do grafico (trava de seguranca para "Tudo").
MAX_DIAS_EIXO = 370
TOP_CLIENTES = 8
TOP_CICLO = 6

# Faixas de idade dos abertos: (rotulo, dia minimo, dia maximo ou None = sem teto).
FAIXAS_IDADE = [("0-7", 0, 7), ("8-30", 8, 30), ("31-60", 31, 60), (">60", 61, None)]
# Estados medidos no tempo por coluna: as 5 colunas + delegadas.
ESTADOS_TEMPO = ESTADOS_COLUNAS + ["delegada"]


def _iso(d: date) -> str:
    return d.isoformat()


def _parse(s) -> Optional[date]:
    """Le 'YYYY-MM-DD' (ou um ISO mais longo) em date, tolerando lixo."""
    if not s:
        return None
    try:
        return date.fromisoformat(str(s)[:10])
    except ValueError:
        return None


def coletar(conn: sqlite3.Connection, periodo: int = 30,
            agencia: Optional[str] = None, cliente: Optional[str] = None) -> Dict:
    """Monta o pacote de metricas do periodo, respeitando os filtros.

    `periodo`: numero de dias (7/30/90...) ou 0 = desde o inicio.
    """
    hoje = config.hoje()

    # Filtros opcionais, SEMPRE via parametro (nunca interpolados na SQL).
    ag = agencia if agencia in AGENCIAS else None
    cli = cliente.strip() if cliente and cliente.strip() else None

    filtros_sql = ""
    filtros_par: List = []
    if ag:
        filtros_sql += " AND agencia = ?"
        filtros_par.append(ag)
    if cli:
        filtros_sql += " AND cliente = ?"
        filtros_par.append(cli)

    # Base do "concluido": finalizada ou arquivada, com carimbo de conclusao.
    base = (
        "FROM atividades WHERE estado IN ('finalizada','arquivada') "
        "AND data_conclusao IS NOT NULL" + filtros_sql
    )

    # --- Janela de datas -----------------------------------------------------
    try:
        periodo = int(periodo)
    except (TypeError, ValueError):
        periodo = 30
    if periodo and periodo > 0:
        data_de = hoje - timedelta(days=periodo - 1)
    else:
        periodo = 0
        row = conn.execute("SELECT MIN(data_conclusao) AS m " + base, filtros_par).fetchone()
        data_de = _parse(row["m"]) or hoje
    if (hoje - data_de).days > MAX_DIAS_EIXO:
        data_de = hoje - timedelta(days=MAX_DIAS_EIXO)

    janela = " AND data_conclusao BETWEEN ? AND ?"
    jpar = [_iso(data_de), _iso(hoje)]

    # --- Familia 1: por dia x agencia ---------------------------------------
    linhas = conn.execute(
        "SELECT data_conclusao AS d, agencia AS a, COUNT(*) AS n "
        + base + janela + " GROUP BY data_conclusao, agencia",
        filtros_par + jpar,
    ).fetchall()
    mapa: Dict[str, Dict[str, int]] = {}
    for r in linhas:
        dia = str(r["d"])[:10]
        seg = mapa.setdefault(dia, dict.fromkeys(AGENCIAS, 0))
        if r["a"] in seg:
            seg[r["a"]] += int(r["n"])

    por_dia = []
    d = data_de
    while d <= hoje:
        k = _iso(d)
        seg = mapa.get(k, dict.fromkeys(AGENCIAS, 0))
        tot = sum(seg.values())
        por_dia.append({"data": k, "total": tot,
                        **seg})
        d += timedelta(days=1)

    total = sum(x["total"] for x in por_dia)
    dias_periodo = len(por_dia)
    dias_com = sum(1 for x in por_dia if x["total"] > 0)
    melhor = max((x["total"] for x in por_dia), default=0)
    media = round(total / dias_periodo, 1) if dias_periodo else 0.0

    # --- Familia 2a: por agencia --------------------------------------------
    ag_rows = conn.execute(
        "SELECT agencia AS a, COUNT(*) AS n " + base + janela + " GROUP BY agencia",
        filtros_par + jpar,
    ).fetchall()
    cont = {r["a"]: int(r["n"]) for r in ag_rows}
    por_agencia = [
        {"agencia": a, "total": cont.get(a, 0),
         "pct": round(cont.get(a, 0) / total * 100) if total else 0}
        for a in AGENCIAS
    ]

    # --- Familia 2b: por cliente (top) --------------------------------------
    # Agrupa por (cliente, agencia) para nao misturar clientes de agencias
    # diferentes que por acaso tenham o mesmo nome.
    cli_rows = conn.execute(
        "SELECT cliente AS c, agencia AS a, COUNT(*) AS n " + base + janela
        + " GROUP BY cliente, agencia ORDER BY n DESC, cliente ASC LIMIT ?",
        filtros_par + jpar + [TOP_CLIENTES],
    ).fetchall()
    por_cliente = [{"cliente": r["c"], "agencia": r["a"], "total": int(r["n"])} for r in cli_rows]

    # --- Familia 3 (Opcao A): tempo de ciclo --------------------------------
    cic_rows = conn.execute(
        "SELECT titulo, agencia, cliente, data_inicio, data_conclusao "
        + base + janela + " AND data_inicio IS NOT NULL",
        filtros_par + jpar,
    ).fetchall()
    itens, dias_list = [], []
    dias_agencia = {a: [] for a in AGENCIAS}
    for r in cic_rows:
        di, dc = _parse(r["data_inicio"]), _parse(r["data_conclusao"])
        if not di or not dc:
            continue
        dd = max((dc - di).days, 0)
        dias_list.append(dd)
        if r["agencia"] in dias_agencia:
            dias_agencia[r["agencia"]].append(dd)
        itens.append({"titulo": r["titulo"], "agencia": r["agencia"],
                      "cliente": r["cliente"], "dias": dd})
    concl = int(conn.execute("SELECT COUNT(*) AS n " + base + janela, filtros_par + jpar).fetchone()["n"])
    itens.sort(key=lambda x: x["dias"], reverse=True)
    ciclo = {
        "considerados": len(dias_list),
        "sem_inicio": concl - len(dias_list),
        "mediana": round(statistics.median(dias_list)) if dias_list else 0,
        "media": round(statistics.mean(dias_list), 1) if dias_list else 0.0,
        "max": max(dias_list) if dias_list else 0,
        "itens": itens[:TOP_CICLO],
    }

    # --- v3: entrada x saida -------------------------------------------------
    cri_rows = conn.execute(
        "SELECT substr(data_criacao, 1, 10) AS d, COUNT(*) AS n FROM atividades "
        "WHERE estado != 'excluida'" + filtros_sql
        + " AND substr(data_criacao, 1, 10) BETWEEN ? AND ? GROUP BY d",
        filtros_par + jpar,
    ).fetchall()
    criados_dia = {r["d"]: int(r["n"]) for r in cri_rows}
    entrada_saida = [
        {"data": x["data"], "criados": criados_dia.get(x["data"], 0), "concluidos": x["total"]}
        for x in por_dia
    ]

    foco = [dict(r) for r in conn.execute(
        "SELECT a.id, a.titulo, a.agencia, a.cliente, SUM(f.segundos) AS segundos "
        "FROM foco_atividade f JOIN atividades a ON a.id=f.atividade_id "
        "WHERE a.estado != 'excluida' AND f.dia BETWEEN ? AND ?" + filtros_sql +
        " GROUP BY a.id ORDER BY segundos DESC, a.id", jpar + filtros_par,
    )]
    for frente in por_agencia:
        amostra = dias_agencia[frente["agencia"]]
        frente["ciclo_dias"] = round(statistics.mean(amostra), 1) if amostra else None
        frente["com_inicio"] = len(amostra)
        frente["foco_segundos"] = sum(x["segundos"] for x in foco if x["agencia"] == frente["agencia"])
    return {
        "foco": foco,
        "periodo": periodo,
        "de": _iso(data_de),
        "ate": _iso(hoje),
        "agencia": ag or "",
        "cliente": cli or "",
        "resumo": {
            "total": total,
            "dias_periodo": dias_periodo,
            "dias_com_conclusao": dias_com,
            "melhor_dia": melhor,
            "media_dia": media,
        },
        "por_dia": por_dia,
        "por_agencia": por_agencia,
        "por_cliente": por_cliente,
        "ciclo": ciclo,
        "entrada_saida": entrada_saida,
        "idade_abertos": _idade_abertos(conn, hoje, filtros_sql, filtros_par),
        "tempo_por_coluna": _tempo_por_coluna(conn, data_de, hoje, filtros_sql, filtros_par),
    }


def _faixa(dias: int) -> str:
    for rotulo, minimo, maximo in FAIXAS_IDADE:
        if dias >= minimo and (maximo is None or dias <= maximo):
            return rotulo
    return FAIXAS_IDADE[0][0]  # data no futuro (relogio torto): conta como recente


def _idade_abertos(conn: sqlite3.Connection, hoje: date, filtros_sql: str, filtros_par: List) -> Dict:
    """Retrato de agora (nao depende do periodo): idade = hoje - data de criacao."""
    rotulos = [f[0] for f in FAIXAS_IDADE]
    por_estado = {e: {r: 0 for r in rotulos} for e in ESTADOS_ABERTOS}
    marcas = ",".join("?" for _ in ESTADOS_ABERTOS)
    linhas = conn.execute(
        f"SELECT estado, data_criacao FROM atividades WHERE estado IN ({marcas})" + filtros_sql,
        list(ESTADOS_ABERTOS) + filtros_par,
    ).fetchall()
    for r in linhas:
        criado = _parse(r["data_criacao"])
        if criado is None:
            continue
        por_estado[r["estado"]][_faixa((hoje - criado).days)] += 1
    totais = {rot: sum(por_estado[e][rot] for e in ESTADOS_ABERTOS) for rot in rotulos}
    return {
        "faixas": [{"faixa": rot, "total": totais[rot]} for rot in rotulos],
        "por_estado": [
            {"estado": e, "total": sum(por_estado[e].values()), "faixas": por_estado[e]}
            for e in ESTADOS_ABERTOS
        ],
        "total": sum(totais.values()),
    }


def _ler_quando(valor) -> Optional[datetime]:
    try:
        return datetime.fromisoformat(str(valor)) if valor else None
    except ValueError:
        return None


def _tempo_por_coluna(
    conn: sqlite3.Connection, data_de: date, hoje: date, filtros_sql: str, filtros_par: List
) -> List[Dict]:
    """Media de dias por estado, a partir dos eventos de mudanca de estado.

    Para cada card, a permanencia em um estado vai do evento que o colocou la ate o
    evento seguinte. So contam permanencias que TERMINARAM dentro do periodo (a que
    ainda esta em curso nao tem fim). Cards hoje na lixeira ficam de fora.
    """
    linhas = conn.execute(
        "SELECT e.atividade_id AS aid, e.quando AS quando, e.para AS para "
        "FROM eventos e JOIN atividades a ON a.id = e.atividade_id "
        "WHERE e.campo = 'estado' AND a.estado != 'excluida'" + filtros_sql
        + " ORDER BY e.atividade_id, e.id",
        filtros_par,
    ).fetchall()
    somas: Dict[str, float] = {}
    amostras: Dict[str, int] = {}
    anterior = None
    for r in linhas:
        atual = (r["aid"], _ler_quando(r["quando"]), r["para"])
        if anterior and anterior[0] == atual[0] and anterior[1] and atual[1]:
            estado = anterior[2]
            fim = atual[1]
            if estado in ESTADOS_TEMPO and data_de <= fim.date() <= hoje:
                dias = max((fim - anterior[1]).total_seconds(), 0) / 86400
                somas[estado] = somas.get(estado, 0.0) + dias
                amostras[estado] = amostras.get(estado, 0) + 1
        anterior = atual
    return [
        {"estado": e, "dias": round(somas[e] / amostras[e], 1), "amostras": amostras[e]}
        for e in ESTADOS_TEMPO
        if amostras.get(e)
    ]
