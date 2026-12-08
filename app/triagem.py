"""Integracao com a triagem de reunioes do Conector.

Fluxo: candidatas do Conector e documentos integrais são guardados na Triagem.
O Dono aprova dentro do Kanban: cards e recibo são gravados juntos; a projeção
no Conector usa um recibo idempotente recuperável. Nenhum prazo é inventado.

Cards antigos que ainda carregam `[todoist:ID]` na descricao continuam tendo a
baixa propagada ao Todoist quando viram "Finalizada" (sincronizar_conclusao).

So depende da stdlib (urllib). Se o Conector estiver fora, o Kanban continua
funcionando, mas a leitura da triagem devolve `erro` preenchido (o front mostra
"serviço de reuniões fora do ar") em vez de fingir que a lista esta vazia.
"""
import json
import logging
import os
import re
import urllib.request
from datetime import datetime, timezone
from typing import Dict, List, Optional, Tuple

from . import config, regras, db, historico_triagem, triagem_recibos
from .models import validar_data

log = logging.getLogger("kanban")

CONECTOR_BASE = os.environ.get('KANBAN_CONECTOR_BASE', '')
# Compatibilidade explícita para recuperação legada. Produção usa só o histórico.
CONECTOR_ATIVO = bool(CONECTOR_BASE) and os.environ.get('KANBAN_CONECTOR_LEGADO', '0') == '1'
USUARIO = config.DONO
TIMEOUT = 12
DESTINO = "conector"
MSG_FORA_DO_AR = "Serviço de reuniões fora do ar: o Conector não respondeu."
MSG_HISTORICO = "O histórico de reuniões não respondeu agora. As sugestões já guardadas continuam disponíveis."

PARA_KANBAN = {k: k for k in config.ESPACOS}
PARA_CONECTOR = {k: k for k in config.ESPACOS}

RE_TODOIST = re.compile(r"\[todoist:([^\]]+)\]")


def _req(metodo: str, caminho: str, corpo: Optional[Dict] = None) -> Dict:
    url = CONECTOR_BASE + caminho
    dados = json.dumps(corpo).encode("utf-8") if corpo is not None else None
    req = urllib.request.Request(url, data=dados, method=metodo)
    if dados is not None:
        req.add_header("Content-Type", "application/json")
    with urllib.request.urlopen(req, timeout=TIMEOUT) as resp:
        bruto = resp.read().decode("utf-8")
        return json.loads(bruto) if bruto else {}


def _data_sugerida(valor) -> Optional[str]:
    """Normaliza a data sugerida pelo Conector para AAAA-MM-DD (ou None)."""
    if not valor:
        return None
    try:
        return validar_data(str(valor)[:10], "previsao")
    except Exception:
        return None


# --- Leitura -----------------------------------------------------------------
def _listar_conector() -> Tuple[List[Dict], Optional[str]]:
    """(reunioes aguardando triagem, erro). `erro` so vem preenchido se o Conector falhar."""
    try:
        count = int(_req('GET', f'/api/meetings/pending/count?user={USUARIO}').get('count', 0))
        d = _req("GET", f"/api/meetings/pending?user={USUARIO}&limit={max(count, 50)}")
    except Exception as e:
        log.warning("Triagem: Conector indisponível ao listar pendentes (%s).", type(e).__name__)
        return [], MSG_FORA_DO_AR
    itens = []
    for m in d.get("items", []) or []:
        candidatas = []
        for i, c in enumerate(m.get("candidates", []) or []):
            candidatas.append({
                "indice": i,
                "texto": c.get("text", ""),
                "agencia": PARA_KANBAN.get((c.get("suggested_agency") or "").lower()),
                "projeto": c.get("suggested_project"),
                "previsao": _data_sugerida(c.get("suggested_due")),
                "confianca": c.get("confidence"),
                "acao_id": "leg_" + historico_triagem.hash_text(str(m.get('id')) + '|' + historico_triagem.normal(c.get('text', ''))),
                "responsavel": c.get('responsible'),
                "avisos": ['Fonte: resumo do Conector. Revise cliente, espaço e responsável.'],
                "evidencia": c.get('text', ''), "inicio": 0, "fim": len(c.get('text', '')),
                "dependencias": None,
            })
        with db.conectar() as conn:
            document = dict(id='conector_' + str(m['id']), title=m.get('meeting_title', 'Reunião'), date=m.get('meeting_date'),
                            scope='nao_classificado', kind='summary', status='complete', source='conector', text=m.get('transcript_excerpt') or 'Candidatas do Conector')
            document['sha256'] = historico_triagem.hash_text(json.dumps([document, candidatas], sort_keys=True, ensure_ascii=False))
            historico_triagem.ingerir(conn, document, meeting=m['id'], candidates=candidatas)
        itens.append({
            "triage_id": m.get("id"),
            "titulo": m.get("meeting_title", "Reunião"),
            "data": m.get("meeting_date"),
            "fonte": m.get("meeting_source"),
            "total": m.get("total_candidates", len(candidatas)),
            "candidatas": candidatas,
        })
    return itens, None


def _contador_conector() -> Tuple[int, Optional[str]]:
    """(quantas reunioes pendentes, erro)."""
    try:
        return int(_req("GET", f"/api/meetings/pending/count?user={USUARIO}").get("count", 0)), None
    except Exception as e:
        log.warning("Triagem: Conector indisponível ao contar pendentes (%s).", e)
        return 0, MSG_FORA_DO_AR


# --- Aprovacao / descarte ----------------------------------------------------
def _cliente_do_titulo(titulo: str) -> str:
    """'Reuniao: Ateliê Kiwi' -> 'Ateliê Kiwi'. Fallback 'interno'."""
    t = re.sub(r"^\s*reuni[aã]o\s*[:\-]\s*", "", titulo or "", flags=re.I).strip()
    return (t or "interno")[:200]


def _atualizar_historico(conn, erro):
    try:
        historico_triagem.sincronizar(conn)
    except Exception as err:
        log.warning('Triagem: histórico de reuniões indisponível ao listar (%s: %s).', type(err).__name__, err, exc_info=True)
        erro = (erro + ' ' if erro else '') + MSG_HISTORICO
    return erro


def sincronizar_automatico():
    """Só documentos e sugestões, no ciclo interno existente, nunca cards."""
    with db.conectar() as conn:
        row = conn.execute("SELECT valor FROM triagem_estado WHERE chave='historico'").fetchone()
        status = json.loads(row['valor']) if row else {}
        stamp = datetime.now(timezone.utc).isoformat()
        status.update(ultima_tentativa=stamp, intervalo_segundos=60)
        try:
            falhas = historico_triagem.sincronizar(conn) or []
            status.update(ultimo_sucesso=stamp, erro=None, erro_tipo=None, falhas=len(falhas),
                          falhas_ids=[f['id'] for f in falhas][:20])
        except Exception as err:
            status.update(erro=MSG_HISTORICO, erro_tipo=type(err).__name__)
            log.warning('Sincronização de reuniões pendente (%s: %s); fontes e sugestões preservadas.',
                        type(err).__name__, err, exc_info=True)
        status['documentos'] = conn.execute('SELECT count(*) FROM triagem_documentos').fetchone()[0]
        status['reunioes_pendentes'] = len(historico_triagem.listar(conn))
        conn.execute("INSERT INTO triagem_estado VALUES('historico',?) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor", (json.dumps(status),))
        conn.commit()
        return status


def estado_integracao():
    with db.conectar() as conn:
        row = conn.execute("SELECT valor FROM triagem_estado WHERE chave='historico'").fetchone()
        st = json.loads(row['valor']) if row else {'intervalo_segundos': 60, 'ultimo_sucesso': None}
        st['resumo'] = historico_triagem.contar_resumo(conn)
        return st


def listar_pendentes(sincronizar: bool = True):
    _, erro = _listar_conector() if CONECTOR_ATIVO else ([], None)
    with db.conectar() as conn:
        if sincronizar:
            erro = _atualizar_historico(conn, erro)
        items = historico_triagem.listar(conn)
        # Recibos não são escondidos quando a projeção ainda não foi confirmada.
        for row in conn.execute("SELECT id FROM triagem_recibos WHERE estado!='complete'"):
            result = triagem_recibos.ler(conn, row['id'])
            items.append(dict(triage_id='recibo_' + row['id'], titulo='Aprovação com recibo para conferir',
                              fonte='recibo persistente', candidatas=[], total=0, recibo=result))
    return items, erro


def contador():
    """Só o que já está guardado: o laço de fundo lê o histórico a cada minuto, e o
    contador é consultado pelo navegador com frequência, então não pode depender de rede."""
    _, erro = _listar_conector() if CONECTOR_ATIVO else ([], None)
    with db.conectar() as conn:
        resumo = historico_triagem.contar_resumo(conn)
        local = resumo['atuais_reunioes']
        if CONECTOR_ATIVO:
            local += resumo['legado']
        receipts = resumo['recibos_pendentes']
    return local + receipts, erro


def aprovar(conn, triage_id, titulo_reuniao, tarefas, autor=None, recibo_id=None):
    return triagem_recibos.aprovar(conn, triage_id, titulo_reuniao, tarefas, autor, _req if CONECTOR_ATIVO else None, recibo_id)


def exigir_limpeza_local():
    if CONECTOR_ATIVO:
        raise regras.ErroRegra(
            'conector_legado_ativo', 'A limpeza geral está indisponível enquanto o Conector legado estiver ativo.', 409
        )


def descartar(triage_id: str, autor: str = config.DONO, motivo: str = '') -> Dict:
    if triage_id.startswith('hist_'):
        with db.conectar() as conn:
            return historico_triagem.descartar_reuniao_auditado(conn, triage_id, motivo, autor)
    try:
        if CONECTOR_ATIVO:
            _req("POST", f"/api/meetings/{triage_id}/skip?user={USUARIO}")
    except Exception as e:
        log.warning("Triagem: falha ao descartar no Conector (%s).", e)
        raise regras.ErroRegra(
            "triagem_conector", "Não consegui descartar no Conector. Tente de novo em instantes.", 502
        )
    with db.conectar() as conn:
        return historico_triagem.descartar_reuniao_auditado(conn, triage_id, motivo, autor)


# --- Sincronizacao da baixa (Kanban -> Todoist), so para cards antigos --------
def extrair_todoist_id(descricao: Optional[str]) -> Optional[str]:
    if not descricao:
        return None
    m = RE_TODOIST.search(descricao)
    return m.group(1).strip() if m else None


def fechar_no_todoist(todoist_id: str) -> bool:
    try:
        r = _req("POST", "/api/todoist/complete", {"user": USUARIO, "todoist_id": todoist_id})
        return bool(r.get("ok"))
    except Exception:
        return False


def sincronizar_conclusao(descricao: Optional[str]) -> None:
    """Best-effort: se o card veio da triagem antiga (tem [todoist:ID]), fecha no Todoist."""
    tid = extrair_todoist_id(descricao)
    if tid and CONECTOR_ATIVO:
        fechar_no_todoist(tid)
