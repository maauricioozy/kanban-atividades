"""Regras de negocio do Kanban: estados, bloqueio, arquivamento,
lixeira, historico (eventos) e acoes em lote.

Centraliza tudo que e "regra" (e nao apenas CRUD) para a logica ficar num lugar
so e ser facil de manter. As funcoes recebem a conexao SQLite aberta e o `autor`
da acao ("dono", "basic", "token:<nome>" ou "sistema"), que vai para o historico.
"""
import logging
import sqlite3
from contextlib import contextmanager
from datetime import date, datetime, timedelta
from typing import Dict, List, Optional, Tuple

from . import config, eventos
from .eventos import AUTOR_SISTEMA
from .models import AtividadeCriar, LotePayload, MoverPayload

log = logging.getLogger("kanban")

# --- Vocabulario do dominio --------------------------------------------------
ESTADOS_COLUNAS = ["banco", "priorizada", "em_execucao", "travada", "finalizada"]
# 'delegada' e um estado proprio (fora do quadro): vive na aba Delegadas, nao numa coluna.
# 'excluida' e a lixeira: some do quadro e das metricas, mas pode ser restaurada.
ESTADOS = ESTADOS_COLUNAS + ["delegada", "arquivada", "cancelada", "excluida"]
# Estados "em aberto" (trabalho pendente) e finais (concluido, cancelado, lixeira).
ESTADOS_ABERTOS = ["banco", "priorizada", "em_execucao", "travada", "delegada"]
ESTADOS_FINAIS = ["finalizada", "arquivada", "cancelada", "excluida"]
PRIORIDADES = ["P1", "P2", "P3", "P4"]
AGENCIAS = list(config.ESPACOS)

# Pessoas para quem o Dono delega (KANBAN_EQUIPE).
RESPONSAVEIS = config.EQUIPE

LABELS_COLUNAS = {
    "banco": "Banco",
    "priorizada": "Priorizadas",
    "em_execucao": "Em execução",
    "travada": "Travadas",
    "finalizada": "Finalizadas",
}
LABELS_ESTADOS = {
    **LABELS_COLUNAS,
    "delegada": "Delegadas",
    "arquivada": "Arquivadas",
    "cancelada": "Canceladas",
    "excluida": "Lixeira",
}
LABELS_AGENCIAS = config.ESPACOS

# Campos editaveis pelo PUT. Toda mudanca real vira evento 'editar'
# (descricao e prompt so marcam que mudaram, sem copiar o texto).
CAMPOS_EDITAVEIS = (
    "titulo", "descricao", "prompt", "prompt_resumo", "prompt_goal", "prompt_modelos", "agencia", "cliente", "prioridade",
    "data_inicio", "previsao_conclusao", "data_conclusao",
    "motivo_bloqueio", "condicao_desbloqueio", "data_revisao",
    "responsavel", "data_checkin",
)


# --- Erros de regra (viram respostas HTTP no main) ---------------------------
class ErroRegra(Exception):
    def __init__(self, codigo: str, mensagem: str, http_status: int, extra: Optional[Dict] = None):
        self.codigo = codigo
        self.mensagem = mensagem
        self.http_status = http_status
        self.extra = extra or {}
        super().__init__(mensagem)


class ErroBloqueio(ErroRegra):
    def __init__(self, faltando: List[str]):
        super().__init__(
            "bloqueio",
            "Para travar um card, informe motivo do bloqueio, condição de desbloqueio e data de revisão.",
            422,
            {"faltando": faltando},
        )


class ErroNaoEncontrado(ErroRegra):
    def __init__(self):
        super().__init__("nao_encontrado", "Atividade não encontrada.", 404)


class ErroLixeira(ErroRegra):
    def __init__(self):
        super().__init__("lixeira", "Este card está na lixeira: restaure antes de alterar.", 409)


class ErroResponsavel(ErroRegra):
    def __init__(self):
        super().__init__(
            "responsavel",
            "Escolha para quem delegar: " + ", ".join(RESPONSAVEIS) + ".",
            422,
        )


class ErroWIP(ErroRegra):
    """Em execução cheia. Leva quem ocupa as vagas, para a tela (ou o agente) oferecer a troca."""

    def __init__(self, atual: int, limite: int, ocupantes: List[Dict]):
        lista = "; ".join(f"#{o['id']} {o['titulo']}" for o in ocupantes)
        super().__init__(
            "wip",
            f"Limite de trabalho em execução atingido ({atual}/{limite}). "
            "Termine, trave ou troque um card antes de puxar outro. "
            f"Em execução agora: {lista}. "
            "Para trocar, repita o movimento com trocar_com (o id de um deles) e "
            "destino_do_outro (priorizada, travada, finalizada ou banco).",
            409,
            {"codigo": "wip_cheio", "atual": atual, "limite": limite, "ocupantes": ocupantes},
        )


def _troca_invalida(mensagem: str, status: int = 422, extra: Optional[Dict] = None) -> ErroRegra:
    return ErroRegra("troca_invalida", mensagem, status, extra)


# --- Transacao de escrita ----------------------------------------------------
@contextmanager
def _escrita(conn: sqlite3.Connection):
    """Abre a transacao de escrita (BEGIN IMMEDIATE) se ainda nao houver uma.

    A checagem do teto, o MAX(ordem) e a gravacao ficam sob a mesma trava do SQLite:
    duas requisicoes simultaneas nao furam o teto nem pegam a mesma ordem.
    Se algo falhar, desfaz o que esta transacao gravou.
    """
    propria = not conn.in_transaction
    if propria:
        conn.execute("BEGIN IMMEDIATE")
    try:
        yield
    except BaseException:
        if propria and conn.in_transaction:
            conn.rollback()
        raise


# --- Helpers internos --------------------------------------------------------
def _buscar(conn: sqlite3.Connection, atividade_id: int) -> sqlite3.Row:
    row = conn.execute("SELECT * FROM atividades WHERE id = ?", (atividade_id,)).fetchone()
    if row is None:
        raise ErroNaoEncontrado()
    return row


def _buscar_ativa(conn: sqlite3.Connection, atividade_id: int) -> sqlite3.Row:
    """Como _buscar, mas recusa card na lixeira (tem que restaurar antes)."""
    row = _buscar(conn, atividade_id)
    if row["estado"] == "excluida":
        raise ErroLixeira()
    return row


def _comentar(conn: sqlite3.Connection, atividade_id: int, texto: str) -> None:
    conn.execute(
        "INSERT INTO comentarios (atividade_id, texto, data_criacao) VALUES (?, ?, ?)",
        (atividade_id, texto, config.agora_iso()),
    )


def _tocar(conn: sqlite3.Connection, atividade_id: int) -> None:
    conn.execute("UPDATE atividades SET atualizado_em = ? WHERE id = ?", (config.agora().isoformat(), atividade_id))


def _aplicar_update(conn: sqlite3.Connection, atividade_id: int, campos: Dict) -> None:
    if not campos:
        return
    campos = {**campos, "atualizado_em": config.agora().isoformat()}
    # As chaves de `campos` sao nomes de coluna definidos por nos (nao vem do usuario).
    sets = ", ".join(f"{coluna} = ?" for coluna in campos)
    valores = list(campos.values()) + [atividade_id]
    conn.execute(f"UPDATE atividades SET {sets} WHERE id = ?", valores)


def _campos_bloqueio_faltando(motivo, condicao, revisao) -> List[str]:
    pares = (("motivo", motivo), ("condicao", condicao), ("data_revisao", revisao))
    return [nome for nome, valor in pares if not (valor and str(valor).strip())]


def _label(estado: str) -> str:
    return LABELS_ESTADOS.get(estado, estado)


def _data_br(iso: str) -> str:
    try:
        return date.fromisoformat(iso).strftime("%d/%m/%Y")
    except (TypeError, ValueError):
        return str(iso)


# --- Consultas de apoio ------------------------------------------------------
def ocupantes_execucao(conn: sqlite3.Connection, excluir_id: Optional[int] = None) -> List[Dict]:
    """Cards que ocupam as vagas de "Em execução" (contagem global, sem filtro de tela)."""
    linhas = conn.execute(
        "SELECT id, titulo, agencia, cliente, prioridade, data_inicio, atualizado_em FROM atividades "
        "WHERE estado = 'em_execucao' ORDER BY ordem ASC, id ASC"
    ).fetchall()
    return [dict(r) for r in linhas if r["id"] != excluir_id]


def contar_em_execucao(conn: sqlite3.Connection, excluir_id: Optional[int] = None) -> int:
    return len(ocupantes_execucao(conn, excluir_id))


def _garantir_vaga(conn: sqlite3.Connection, excluir_id: Optional[int] = None) -> None:
    """O guard unico do teto. Chame dentro de _escrita(), antes de gravar."""
    limite = config.wip_limit()
    ocupantes = ocupantes_execucao(conn, excluir_id)
    if len(ocupantes) >= limite:
        raise ErroWIP(len(ocupantes), limite, ocupantes)


def _tem_vaga(conn: sqlite3.Connection, excluir_id: Optional[int] = None) -> bool:
    return contar_em_execucao(conn, excluir_id) < config.wip_limit()


def proxima_ordem(conn: sqlite3.Connection, estado: str, excluir_id: Optional[int] = None) -> int:
    if excluir_id is not None:
        row = conn.execute(
            "SELECT COALESCE(MAX(ordem), -1) AS m FROM atividades WHERE estado = ? AND id != ?",
            (estado, excluir_id),
        ).fetchone()
    else:
        row = conn.execute(
            "SELECT COALESCE(MAX(ordem), -1) AS m FROM atividades WHERE estado = ?",
            (estado,),
        ).fetchone()
    return int(row["m"]) + 1


def reordenar_coluna(conn: sqlite3.Connection, ids: List[int]) -> None:
    """Define a ordem dos cards conforme a sequencia recebida (so toca quem mudou)."""
    agora = config.agora().isoformat()
    for indice, ident in enumerate(ids):
        conn.execute(
            "UPDATE atividades SET ordem = ?, atualizado_em = ? WHERE id = ? AND ordem != ?",
            (indice, agora, ident, indice),
        )


def reordenar(conn: sqlite3.Connection, estado: str, ids: List[int], autor: Optional[str] = AUTOR_SISTEMA) -> Dict:
    """Reordena uma coluna. Recusa id que nao esta nela (a coluna mudou em outra aba)."""
    with _escrita(conn):
        antes = {
            r["id"]: r["ordem"]
            for r in conn.execute("SELECT id, ordem FROM atividades WHERE estado = ?", (estado,))
        }
        fora = [i for i in ids if i not in antes]
        if fora:
            raise ErroRegra(
                "coluna_mudou",
                f"Estes cards não estão em {_label(estado)}: "
                + ", ".join(f"#{i}" for i in fora)
                + ". A coluna mudou; recarregue o quadro e tente de novo.",
                409,
                {"fora": fora},
            )
        if len(set(ids)) != len(ids):
            raise ErroRegra("ids_repetidos", "A lista de ordem tem card repetido.", 422)
        reordenar_coluna(conn, ids)
        mudaram = 0
        for indice, ident in enumerate(ids):
            if antes[ident] != indice:
                eventos.registrar(conn, ident, "reordenar", autor, "ordem", antes[ident], indice)
                mudaram += 1
        conn.commit()
    return {"ok": True, "mudaram": mudaram}


# --- Criacao -----------------------------------------------------------------
def _inserir(conn: sqlite3.Connection, c: Dict, autor: Optional[str], *, commit: bool = True) -> Dict:
    """Insere o card aplicando as regras de estado inicial (inclusive o teto). Faz commit."""
    with _escrita(conn):
        return _inserir_na_transacao(conn, c, autor, commit=commit)


def _inserir_na_transacao(conn: sqlite3.Connection, c: Dict, autor: Optional[str], *, commit: bool) -> Dict:
    estado = c.get("estado") or "banco"
    if estado == "em_execucao":
        _garantir_vaga(conn)
    if estado == "travada":
        faltando = _campos_bloqueio_faltando(
            c.get("motivo_bloqueio"), c.get("condicao_desbloqueio"), c.get("data_revisao")
        )
        if faltando:
            raise ErroBloqueio(faltando)

    ordem = proxima_ordem(conn, estado)
    data_inicio = c.get("data_inicio")
    if estado == "em_execucao" and not data_inicio:
        data_inicio = config.hoje_iso()
    data_conclusao = config.hoje_iso() if estado == "finalizada" else None
    eh_travada = estado == "travada"
    agora = config.agora_iso()

    cur = conn.execute(
        """INSERT INTO atividades
           (titulo, descricao, prompt, prompt_resumo, prompt_goal, prompt_modelos, estado, prioridade, agencia, cliente, origem, ordem,
            data_criacao, data_inicio, previsao_conclusao, data_conclusao,
            motivo_bloqueio, condicao_desbloqueio, data_revisao, chave_externa, atualizado_em)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
        (
            c["titulo"].strip(),
            c.get("descricao") or "",
            c.get("prompt") or "",
            c.get("prompt_resumo") or "",
            c.get("prompt_goal") or "",
            c.get("prompt_modelos") or "",
            estado,
            c.get("prioridade") or "P4",
            c["agencia"],
            c["cliente"].strip(),
            c.get("origem") or "manual",
            ordem,
            agora,
            data_inicio,
            c.get("previsao_conclusao"),
            data_conclusao,
            c.get("motivo_bloqueio") if eh_travada else None,
            c.get("condicao_desbloqueio") if eh_travada else None,
            c.get("data_revisao") if eh_travada else None,
            c.get("chave_externa"),
            agora,
        ),
    )
    eventos.mudanca_estado(conn, cur.lastrowid, "criar", autor, None, estado)
    if commit:
        conn.commit()
    return dict(_buscar(conn, cur.lastrowid))


def _por_chave(conn: sqlite3.Connection, chave: str) -> Optional[Dict]:
    row = conn.execute("SELECT * FROM atividades WHERE chave_externa = ?", (chave,)).fetchone()
    return dict(row) if row else None


def criar_atividade(
    conn: sqlite3.Connection, dados: AtividadeCriar, autor: Optional[str] = AUTOR_SISTEMA
) -> Tuple[Dict, bool]:
    """Criacao pela API. Devolve (card, ja_existia).

    Com `chave`, e idempotente: se ja existe card com essa chave (em qualquer
    estado, inclusive na lixeira), devolve ele sem criar outro.
    """
    campos = dados.model_dump(exclude={"chave"})
    if dados.chave:
        existente = _por_chave(conn, dados.chave)
        if existente:
            return existente, True
        campos["chave_externa"] = dados.chave
    try:
        return _inserir(conn, campos, autor), False
    except sqlite3.IntegrityError:
        # Corrida: outra requisicao com a mesma chave gravou primeiro.
        conn.rollback()
        existente = _por_chave(conn, dados.chave) if dados.chave else None
        if existente:
            return existente, True
        raise


def criar_interna(
    conn: sqlite3.Connection,
    *,
    titulo: str,
    agencia: str,
    cliente: str,
    descricao: str = "",
    prioridade: str = "P4",
    estado: str = "banco",
    origem: str = "manual",
    previsao_conclusao: Optional[str] = None,
    autor: Optional[str] = AUTOR_SISTEMA,
    prompt: str = "",
    prompt_resumo: str = "",
    prompt_goal: str = "",
    prompt_modelos: str = "",
) -> Dict:
    """Criacao por dentro do app (triagem, recorrencia), sem passar pelo model da API.

    Todo card nasce com data: sem previsao, cai em hoje + KANBAN_DIAS_PRAZO_PADRAO (7).
    """
    prazo = previsao_conclusao or config.data_futura_iso(config.dias_prazo_padrao())
    return _inserir(
        conn,
        {
            "titulo": titulo[:300],
            "descricao": descricao,
            "prompt": prompt,
            "prompt_resumo": prompt_resumo,
            "prompt_goal": prompt_goal,
            "prompt_modelos": prompt_modelos,
            "agencia": agencia,
            "cliente": (cliente or "interno")[:200],
            "prioridade": prioridade,
            "estado": estado,
            "origem": origem,
            "previsao_conclusao": prazo,
        },
        autor,
    )


# --- Edicao ------------------------------------------------------------------
# Quem pode constar como responsavel numa edicao (B11): a lista de delegacao, o proprio
# Dono (a triagem grava "Dono" nos cards dele) e vazio. Valor antigo fora da lista continua
# valendo enquanto nao for trocado.
RESPONSAVEL_PROPRIO = config.DONO


def _validar_responsavel(atv: sqlite3.Row, valor) -> None:
    if valor in (None, "") or valor == atv["responsavel"]:
        return
    if valor not in RESPONSAVEIS and valor != RESPONSAVEL_PROPRIO:
        raise ErroResponsavel()


def _conferir_versao(atv: sqlite3.Row, versao: Optional[str]) -> None:
    """R6: gravar sobre versao velha da 409 e nada muda (o cliente recarrega o card)."""
    if versao and versao != atv["atualizado_em"]:
        raise ErroRegra(
            "versao_velha",
            "Este card mudou depois que você abriu (outra aba, outra pessoa ou um agente). "
            "Recarregue o card, confira e salve de novo.",
            409,
            {"atualizado_em": atv["atualizado_em"]},
        )


def _editar(conn: sqlite3.Connection, atividade_id: int, campos: Dict, autor: Optional[str],
            versao: Optional[str]) -> None:
    """Corpo da edicao, sem commit (roda dentro de `_escrita`)."""
    atv = _buscar_ativa(conn, atividade_id)
    _conferir_versao(atv, versao)
    if "responsavel" in campos:
        _validar_responsavel(atv, campos["responsavel"])
    mudancas = {k: v for k, v in campos.items() if k in CAMPOS_EDITAVEIS and atv[k] != v}
    if atv["estado"] == "travada":
        # B11: card travado nao perde motivo, condicao nem data de revisao por edicao.
        faltando = _campos_bloqueio_faltando(
            mudancas.get("motivo_bloqueio", atv["motivo_bloqueio"]),
            mudancas.get("condicao_desbloqueio", atv["condicao_desbloqueio"]),
            mudancas.get("data_revisao", atv["data_revisao"]),
        )
        if faltando:
            raise ErroBloqueio(faltando)
    if mudancas:
        _aplicar_update(conn, atividade_id, mudancas)
        for campo, novo in mudancas.items():
            eventos.registrar(conn, atividade_id, "editar", autor, campo, atv[campo], novo)


def editar_atividade(
    conn: sqlite3.Connection, atividade_id: int, campos: Dict, autor: Optional[str] = AUTOR_SISTEMA,
    *, versao: Optional[str] = None,
) -> Dict:
    """Edicao parcial. Grava so o que mudou e registra um evento por campo alterado."""
    with _escrita(conn):
        _editar(conn, atividade_id, campos, autor, versao)
        conn.commit()
    return dict(_buscar(conn, atividade_id))


def salvar_atividade(
    conn: sqlite3.Connection, atividade_id: int, campos: Dict, mover: Optional[MoverPayload],
    autor: Optional[str] = AUTOR_SISTEMA, *, versao: Optional[str] = None,
    comentario: Optional[str] = None, chave_comentario: Optional[str] = None,
) -> Dict:
    """Edita, move e comenta na mesma transação."""
    aviso = None
    texto = (comentario or "").strip()
    with _escrita(conn):
        if texto and _recibo_comentario(conn, atividade_id, chave_comentario, texto):
            # A resposta se perdeu. Não repetir a edição, a troca ou o comentário.
            conn.commit()
            return {**dict(_buscar(conn, atividade_id)), "repetida": True}
        _editar(conn, atividade_id, campos, autor, versao)
        atual = _buscar_ativa(conn, atividade_id)
        if mover is not None and (mover.estado != atual["estado"] or mover.ids_coluna is not None
                                  or mover.trocar_com is not None):
            aviso = _mover(conn, atividade_id, mover, autor, None)
        if texto:
            _inserir_comentario(conn, atividade_id, texto, autor, chave_comentario)
        card = dict(_buscar(conn, atividade_id))
        conn.commit()
    if aviso:
        card["aviso"] = aviso
    return card


def _recibo_comentario(conn, atividade_id, chave, texto):
    if not chave:
        return None
    row = conn.execute(
        "SELECT c.* FROM recibos_comentario r JOIN comentarios c ON c.id=r.comentario_id "
        "WHERE r.atividade_id=? AND r.chave=?", (atividade_id, chave),
    ).fetchone()
    if row and row["texto"] != texto.strip():
        raise ErroRegra("comentario_alterado", "Esta tentativa já registrou outro comentário.", 409)
    return row


def adicionar_comentario(
    conn: sqlite3.Connection, atividade_id: int, texto: str, autor: Optional[str] = AUTOR_SISTEMA,
    chave: Optional[str] = None,
) -> Dict:
    with _escrita(conn):
        _buscar(conn, atividade_id)
        item = _recibo_comentario(conn, atividade_id, chave, texto)
        if not item:
            ident = _inserir_comentario(conn, atividade_id, texto, autor, chave)
            item = conn.execute("SELECT * FROM comentarios WHERE id = ?", (ident,)).fetchone()
        conn.commit()
    return dict(item)


def _inserir_comentario(conn, atividade_id, texto, autor, chave=None):
    cur = conn.execute(
        "INSERT INTO comentarios (atividade_id, texto, data_criacao) VALUES (?, ?, ?)",
        (atividade_id, texto.strip(), config.agora_iso()),
    )
    _tocar(conn, atividade_id)
    eventos.registrar(conn, atividade_id, "comentar", autor)
    if chave:
        conn.execute("INSERT INTO recibos_comentario VALUES (?,?,?)", (atividade_id, chave, cur.lastrowid))
    return cur.lastrowid


def registrar_foco(conn, atividade_id, dados):
    """Grava apenas tempo de trabalho. Reenvios e abas atrasadas nunca somam duas vezes."""
    inicio = datetime.fromtimestamp(dados.inicio_ms / 1000, tz=config.FUSO).replace(microsecond=0)
    fim = inicio + timedelta(seconds=dados.segundos)
    if fim > config.agora() + timedelta(minutes=5):
        raise ErroRegra("relogio_futuro", "Confira a hora do dispositivo.", 422)
    with _escrita(conn):
        _buscar(conn, atividade_id)
        while inicio < fim:
            limite = min(fim, (inicio + timedelta(days=1)).replace(hour=0, minute=0, second=0))
            conn.execute(
                "INSERT INTO foco_atividade (atividade_id,chave,dia,segundos) VALUES(?,?,?,?) "
                "ON CONFLICT(atividade_id,chave,dia) DO UPDATE SET segundos=MAX(segundos,excluded.segundos)",
                (atividade_id, dados.chave, inicio.date().isoformat(), int((limite - inicio).total_seconds())),
            )
            inicio = limite
        total = conn.execute("SELECT SUM(segundos) FROM foco_atividade WHERE atividade_id=?",
                             (atividade_id,)).fetchone()[0]
        conn.commit()
    return {"foco_segundos": total}


def registrar_cobranca(conn, atividade_id, chave, autor):
    with _escrita(conn):
        recibo = conn.execute(
            "SELECT comentario_id, data_checkin FROM cobrancas WHERE atividade_id=? AND chave=?",
            (atividade_id, chave),
        ).fetchone()
        if recibo:
            conn.commit()
            return dict(recibo)

        card = _buscar_ativa(conn, atividade_id)
        if card["estado"] != "delegada":
            raise ErroRegra("cobranca_sem_delegacao", "A atividade já saiu de Delegadas.", 409)
        prazo = config.hoje() + timedelta(days=config.dias_checkin())
        texto = f"Cobrança registrada com {card['responsavel'] or 'o time'}. Próximo check-in: {prazo:%d/%m}."
        comentario_id = _inserir_comentario(conn, atividade_id, texto, autor)
        _editar(conn, atividade_id, {"data_checkin": prazo.isoformat()}, autor, None)
        conn.execute(
            "INSERT INTO cobrancas (atividade_id, chave, comentario_id, data_checkin) VALUES (?, ?, ?, ?)",
            (atividade_id, chave, comentario_id, prazo.isoformat()),
        )
        conn.commit()
        return {"comentario_id": comentario_id, "data_checkin": prazo.isoformat()}


# --- Movimento ---------------------------------------------------------------
def mover_atividade(
    conn: sqlite3.Connection,
    atividade_id: int,
    payload: MoverPayload,
    autor: Optional[str] = AUTOR_SISTEMA,
    comentario_extra: Optional[str] = None,
) -> Dict:
    """Move o card de coluna. Teto, troca e gravacao numa transacao so.

    Com `trocar_com`, o outro card sai de Em execucao para `destino_do_outro` e este entra.
    Com `desfazer` e a vaga ja ocupada, o card cai em Priorizadas e a resposta traz `aviso`.
    """
    with _escrita(conn):
        aviso = _mover(conn, atividade_id, payload, autor, comentario_extra)
        card = dict(_buscar(conn, atividade_id))
        if payload.trocar_com is not None:
            outro = _buscar(conn, payload.trocar_com)
            card["troca"] = {"id": outro["id"], "versao": outro["atualizado_em"]}
        conn.commit()
    if aviso:
        card["aviso"] = aviso
    return card


def _sair_para_troca(conn: sqlite3.Connection, atv: sqlite3.Row, payload: MoverPayload, autor: Optional[str]) -> None:
    """Primeira metade da troca: tira o outro card de Em execucao (mesma transacao)."""
    if payload.estado != "em_execucao":
        raise _troca_invalida("A troca só vale para entrar em Em execução.")
    if atv["estado"] == "em_execucao":
        raise _troca_invalida("Este card já está em execução: não há o que trocar.")
    if payload.trocar_com == atv["id"]:
        raise _troca_invalida("Um card não troca de lugar com ele mesmo.")
    if not payload.destino_do_outro:
        raise _troca_invalida(
            "Na troca, informe destino_do_outro: priorizada, travada, finalizada ou banco."
        )
    outro = conn.execute("SELECT * FROM atividades WHERE id = ?", (payload.trocar_com,)).fetchone()
    if outro is None or outro["estado"] != "em_execucao":
        raise _troca_invalida(
            f"O card #{payload.trocar_com} não está em execução: escolha um dos que estão.",
            409,
            {"ocupantes": ocupantes_execucao(conn)},
        )
    _conferir_versao(outro, payload.versao_outro)
    saida = MoverPayload(
        estado=payload.destino_do_outro,
        motivo_bloqueio=payload.motivo_bloqueio,
        condicao_desbloqueio=payload.condicao_desbloqueio,
        data_revisao=payload.data_revisao,
    )
    _mover(conn, outro["id"], saida, autor, f"Saiu de Em execução para dar a vaga ao card #{atv['id']}.")


def _mover(
    conn: sqlite3.Connection,
    atividade_id: int,
    payload: MoverPayload,
    autor: Optional[str],
    comentario_extra: Optional[str] = None,
) -> Optional[str]:
    """Corpo do movimento, sem commit (quem chama abre e fecha a transacao). Devolve o aviso."""
    atv = _buscar_ativa(conn, atividade_id)
    _conferir_versao(atv, payload.versao)
    estado_atual = atv["estado"]
    novo = payload.estado
    aviso: Optional[str] = None

    if payload.trocar_com is not None:
        _sair_para_troca(conn, atv, payload, autor)
        comentario_extra = " ".join(
            t for t in (comentario_extra, f"Entrou em execução no lugar do card #{payload.trocar_com}.") if t
        )

    # Regra 1: teto de Em execucao (contagem global). Sem porta dos fundos.
    if novo == "em_execucao" and estado_atual != "em_execucao":
        limite = config.wip_limit()
        ocupantes = ocupantes_execucao(conn, excluir_id=atividade_id)
        if len(ocupantes) >= limite:
            if not payload.desfazer:
                raise ErroWIP(len(ocupantes), limite, ocupantes)
            novo = "priorizada"
            aviso = (
                f"Em execução já está cheia ({len(ocupantes)} de {limite}): "
                "o card voltou para Priorizadas."
            )
            comentario_extra = " ".join(t for t in (comentario_extra, f"Desfeito. {aviso}") if t)
    # A ordem enviada pela tela so vale para a coluna que ela pediu.
    ids_coluna = payload.ids_coluna if novo == payload.estado else None

    # Regra 2: destino "travada" exige os 3 campos (do payload ou ja salvos).
    motivo = payload.motivo_bloqueio or atv["motivo_bloqueio"]
    condicao = payload.condicao_desbloqueio or atv["condicao_desbloqueio"]
    revisao = payload.data_revisao or atv["data_revisao"]
    if novo == "travada":
        faltando = _campos_bloqueio_faltando(motivo, condicao, revisao)
        if faltando:
            raise ErroBloqueio(faltando)

    campos: Dict = {"estado": novo}

    # Efeitos de data.
    if novo == "em_execucao" and not atv["data_inicio"]:
        campos["data_inicio"] = config.hoje_iso()
    if novo == "finalizada":
        campos["data_conclusao"] = atv["data_conclusao"] or config.hoje_iso()
    if estado_atual in ESTADOS_FINAIS and novo in ESTADOS_ABERTOS:
        # Reabriu algo concluido/arquivado: zera conclusao e arquivamento.
        campos["data_conclusao"] = None
        campos["arquivada_em"] = None
    if estado_atual == "arquivada" and novo != "arquivada":
        campos["arquivada_em"] = None
    if estado_atual == "delegada" and novo != "delegada":
        # Saiu da mao de outra pessoa (ex.: finalizada direto da aba): nao ha mais
        # check-in a cobrar. Mantem 'responsavel' como historico de quem fez.
        campos["data_checkin"] = None

    # Campos de bloqueio.
    if novo == "travada":
        campos["motivo_bloqueio"] = motivo
        campos["condicao_desbloqueio"] = condicao
        campos["data_revisao"] = revisao
    elif estado_atual == "travada" and novo != "travada":
        campos["motivo_bloqueio"] = None
        campos["condicao_desbloqueio"] = None
        campos["data_revisao"] = None

    # Ordem: se a coluna destino nao veio ordenada, joga no fim.
    if ids_coluna is None:
        campos["ordem"] = proxima_ordem(conn, novo, excluir_id=atividade_id)

    _aplicar_update(conn, atividade_id, campos)

    if ids_coluna is not None:
        # So reordena quem de fato esta na coluna destino (ids de outra coluna sao ignorados).
        na_coluna = {r["id"] for r in conn.execute("SELECT id FROM atividades WHERE estado = ?", (novo,))}
        reordenar_coluna(conn, [i for i in ids_coluna if i in na_coluna])

    # Linha do tempo: comentarios automaticos nas transicoes que importam.
    if novo == "travada" and estado_atual != "travada":
        _comentar(
            conn,
            atividade_id,
            f"Travada. Motivo: {motivo} | Desbloqueio: {condicao} | Revisar em: {revisao}",
        )
    elif estado_atual == "travada" and novo != "travada":
        _comentar(conn, atividade_id, f"Destravada. Foi para: {_label(novo)}")
    elif novo == "finalizada" and estado_atual != "finalizada":
        _comentar(conn, atividade_id, "Finalizada.")
    if comentario_extra:
        _comentar(conn, atividade_id, comentario_extra)

    if novo != estado_atual:
        eventos.mudanca_estado(conn, atividade_id, "mover", autor, estado_atual, novo)
    return aviso


def cancelar_atividade(
    conn: sqlite3.Connection,
    atividade_id: int,
    autor: Optional[str] = AUTOR_SISTEMA,
    em_lote: bool = False,
) -> Dict:
    atv = _buscar_ativa(conn, atividade_id)
    if atv["estado"] == "cancelada":
        return dict(atv)
    _aplicar_update(conn, atividade_id, {"estado": "cancelada"})
    prefixo = "Cancelada em lote" if em_lote else "Cancelada"
    _comentar(conn, atividade_id, f"{prefixo} (estava em: {_label(atv['estado'])}).")
    eventos.mudanca_estado(conn, atividade_id, "cancelar", autor, atv["estado"], "cancelada")
    conn.commit()
    return dict(_buscar(conn, atividade_id))


def auto_arquivar(conn: sqlite3.Connection, autor: Optional[str] = AUTOR_SISTEMA) -> int:
    """Move para 'arquivada' as finalizadas concluidas ha >= KANBAN_DIAS_ARQUIVAR dias.

    Nunca deleta nada: so troca o estado e marca arquivada_em. Retorna quantas foram.
    Roda sozinho de hora em hora (autor "sistema") e pelo botao de manutencao
    (autor de quem pediu).
    """
    data_corte = (config.hoje() - timedelta(days=config.dias_arquivar())).isoformat()
    ids = [
        r["id"]
        for r in conn.execute(
            "SELECT id FROM atividades "
            "WHERE estado = 'finalizada' AND data_conclusao IS NOT NULL AND data_conclusao <= ?",
            (data_corte,),
        ).fetchall()
    ]
    if ids:
        agora = config.agora_iso()
        conn.executemany(
            "UPDATE atividades SET estado = 'arquivada', arquivada_em = ?, atualizado_em = ? WHERE id = ?",
            [(agora, agora, i) for i in ids],
        )
        for i in ids:
            eventos.mudanca_estado(conn, i, "arquivar", autor, "finalizada", "arquivada")
        conn.commit()
    return len(ids)


# --- Lixeira -----------------------------------------------------------------
def excluir_atividade(conn: sqlite3.Connection, atividade_id: int, autor: Optional[str] = AUTOR_SISTEMA) -> Dict:
    """Exclusao suave: o card vai para a lixeira (estado 'excluida').

    Guarda o estado anterior para restaurar. Comentarios e historico ficam.
    Excluir de novo algo que ja esta na lixeira nao faz nada.
    """
    atv = _buscar(conn, atividade_id)
    if atv["estado"] == "excluida":
        return dict(atv)
    _aplicar_update(
        conn,
        atividade_id,
        {"estado": "excluida", "estado_anterior": atv["estado"], "excluida_em": config.agora_iso()},
    )
    eventos.mudanca_estado(conn, atividade_id, "excluir", autor, atv["estado"], "excluida")
    conn.commit()
    return dict(_buscar(conn, atividade_id))


def restaurar_atividade(conn: sqlite3.Connection, atividade_id: int, autor: Optional[str] = AUTOR_SISTEMA) -> Dict:
    """Tira da lixeira e devolve ao estado anterior.

    Se o anterior era Em execucao e a coluna esta cheia, cai em Priorizadas, com aviso.
    """
    with _escrita(conn):
        card = _restaurar(conn, atividade_id, autor)
        conn.commit()
    return card


def _restaurar(conn: sqlite3.Connection, atividade_id: int, autor: Optional[str]) -> Dict:
    atv = _buscar(conn, atividade_id)
    if atv["estado"] != "excluida":
        raise ErroRegra("nao_excluida", "Este card não está na lixeira.", 409)
    destino = atv["estado_anterior"] if atv["estado_anterior"] in ESTADOS else "banco"
    if destino == "excluida":
        destino = "banco"
    aviso: Optional[str] = None
    if destino == "em_execucao" and not _tem_vaga(conn, excluir_id=atividade_id):
        destino = "priorizada"
        aviso = (
            f"Em execução estava cheia ({contar_em_execucao(conn, atividade_id)} de {config.wip_limit()}), "
            "então foi para Priorizadas."
        )
    campos: Dict = {
        "estado": destino,
        "estado_anterior": None,
        "excluida_em": None,
        "ordem": proxima_ordem(conn, destino, excluir_id=atividade_id),
    }
    if destino in ESTADOS_ABERTOS:
        campos["data_conclusao"] = None
        campos["arquivada_em"] = None
    _aplicar_update(conn, atividade_id, campos)
    texto = f"Restaurada da lixeira para {_label(destino)}."
    _comentar(conn, atividade_id, f"{texto} {aviso}" if aviso else texto)
    eventos.mudanca_estado(conn, atividade_id, "restaurar", autor, "excluida", destino)
    card = dict(_buscar(conn, atividade_id))
    if aviso:
        card["aviso"] = aviso
    return card


# --- Delegacao (aba "Delegadas") ---------------------------------------------
def status_checkin(data_checkin: Optional[str]) -> str:
    """Classifica o follow-up: 'vencido' (passou), 'hoje', 'futuro' ou 'sem'."""
    if not data_checkin:
        return "sem"
    hoje = config.hoje_iso()
    if data_checkin < hoje:
        return "vencido"
    if data_checkin == hoje:
        return "hoje"
    return "futuro"


def delegar_atividade(
    conn: sqlite3.Connection,
    atividade_id: int,
    responsavel: str,
    data_checkin: Optional[str] = None,
    autor: Optional[str] = AUTOR_SISTEMA,
) -> Dict:
    """Tira o card do quadro e o coloca na aba Delegadas, na mao de 'responsavel'.

    O check-in (data do proximo follow-up) cai daqui a KANBAN_DIAS_CHECKIN dias
    quando nao informado. Se vinha de 'travada', limpa os campos de bloqueio.
    """
    resp = (responsavel or "").strip()
    if resp not in RESPONSAVEIS:
        raise ErroResponsavel()
    with _escrita(conn):
        return _delegar(conn, atividade_id, resp, data_checkin, autor)


def _delegar(conn, atividade_id, resp, data_checkin, autor) -> Dict:
    atv = _buscar_ativa(conn, atividade_id)
    estado_atual = atv["estado"]
    checkin = (data_checkin or "").strip() or config.data_futura_iso(config.dias_checkin())

    campos: Dict = {
        "estado": "delegada",
        "responsavel": resp,
        "data_checkin": checkin,
        "ordem": proxima_ordem(conn, "delegada", excluir_id=atividade_id),
    }
    # Delegar uma travada a destrava (a pendencia agora e com a pessoa, nao um bloqueio).
    if estado_atual == "travada":
        campos["motivo_bloqueio"] = None
        campos["condicao_desbloqueio"] = None
        campos["data_revisao"] = None
    # Reabriu algo ja concluido para delegar: limpa a conclusao.
    if estado_atual in ("finalizada", "arquivada"):
        campos["data_conclusao"] = None
        campos["arquivada_em"] = None

    _aplicar_update(conn, atividade_id, campos)
    _comentar(conn, atividade_id, f"Delegada para {resp}. Check-in em {checkin}.")
    if estado_atual != "delegada":
        eventos.mudanca_estado(conn, atividade_id, "delegar", autor, estado_atual, "delegada")
    if atv["responsavel"] != resp:
        eventos.registrar(conn, atividade_id, "delegar", autor, "responsavel", atv["responsavel"], resp)
    conn.commit()
    return dict(_buscar(conn, atividade_id))


def devolver_atividade(
    conn: sqlite3.Connection,
    atividade_id: int,
    destino: str = "banco",
    autor: Optional[str] = AUTOR_SISTEMA,
) -> Dict:
    """Traz uma delegada de volta para o quadro (padrao: Banco), sob sua responsabilidade."""
    if destino not in ("banco", "priorizada"):
        destino = "banco"
    with _escrita(conn):
        return _devolver(conn, atividade_id, destino, autor)


def _devolver(conn, atividade_id, destino, autor) -> Dict:
    atv = _buscar_ativa(conn, atividade_id)
    quem = atv["responsavel"] or "alguém"
    campos = {
        "estado": destino,
        "responsavel": None,
        "data_checkin": None,
        "ordem": proxima_ordem(conn, destino, excluir_id=atividade_id),
    }
    _aplicar_update(conn, atividade_id, campos)
    _comentar(conn, atividade_id, f"Trazida de volta de {quem} para {_label(destino)}.")
    eventos.mudanca_estado(conn, atividade_id, "devolver", autor, atv["estado"], destino)
    conn.commit()
    return dict(_buscar(conn, atividade_id))


def listar_delegadas(conn: sqlite3.Connection) -> List[Dict]:
    """Todas as delegadas, com o status do check-in, ordenadas por urgencia
    (check-in mais antigo primeiro; sem data por ultimo)."""
    linhas = conn.execute(
        "SELECT * FROM atividades WHERE estado = 'delegada' "
        "ORDER BY (data_checkin IS NULL), data_checkin ASC, id ASC"
    ).fetchall()
    itens = []
    for r in linhas:
        d = dict(r)
        d["checkin_status"] = status_checkin(d.get("data_checkin"))
        itens.append(d)
    return itens


def contar_delegadas(conn: sqlite3.Connection) -> Dict:
    """Totais para o badge da aba: quantas ao todo e quantas com check-in vencido/hoje."""
    linhas = conn.execute(
        "SELECT data_checkin FROM atividades WHERE estado = 'delegada'"
    ).fetchall()
    total = len(linhas)
    vencidas = sum(1 for r in linhas if status_checkin(r["data_checkin"]) == "vencido")
    hoje = sum(1 for r in linhas if status_checkin(r["data_checkin"]) == "hoje")
    return {"total": total, "vencidas": vencidas, "hoje": hoje}


# --- Acoes em lote -----------------------------------------------------------
def _reagendar(conn: sqlite3.Connection, atividade_id: int, data: str, autor: Optional[str]) -> None:
    atv = _buscar_ativa(conn, atividade_id)
    if atv["previsao_conclusao"] == data:
        return
    _aplicar_update(conn, atividade_id, {"previsao_conclusao": data})
    _comentar(conn, atividade_id, f"Reagendada em lote para {_data_br(data)}.")
    eventos.registrar(
        conn, atividade_id, "reagendar", autor, "previsao_conclusao", atv["previsao_conclusao"], data
    )
    conn.commit()


def _mover_em_lote(conn: sqlite3.Connection, atividade_id: int, destino: str, autor: Optional[str]) -> None:
    atv = _buscar_ativa(conn, atividade_id)
    if atv["estado"] == destino:
        return
    texto = "Priorizada em lote." if destino == "priorizada" else f"Movida em lote para {_label(destino)}."
    # Cada id mantém suas próprias validações de estado e bloqueio.
    mover_atividade(conn, atividade_id, MoverPayload(estado=destino), autor, comentario_extra=texto)


def executar_lote(conn: sqlite3.Connection, payload: LotePayload, autor: Optional[str] = AUTOR_SISTEMA) -> Dict:
    """Aplica a acao a cada id, um de cada vez (cada um na sua transacao).

    Um id que falha nao desfaz os outros: volta em `falhas` com o motivo.
    """
    ok: List[int] = []
    falhas: List[Dict] = []
    for ident in payload.ids:
        try:
            if payload.acao == "reagendar":
                _reagendar(conn, ident, payload.data, autor)
            elif payload.acao == "priorizar":
                _mover_em_lote(conn, ident, "priorizada", autor)
            elif payload.acao == "cancelar":
                cancelar_atividade(conn, ident, autor, em_lote=True)
            elif payload.acao == "mover":
                _mover_em_lote(conn, ident, payload.estado, autor)
            ok.append(ident)
        except ErroRegra as e:
            conn.rollback()
            falhas.append({"id": ident, "motivo": e.mensagem})
        except Exception:
            conn.rollback()
            log.exception("Falha inesperada no lote (acao=%s, id=%s).", payload.acao, ident)
            falhas.append({"id": ident, "motivo": "Erro interno ao processar este card."})
    return {"ok": ok, "falhas": falhas}
