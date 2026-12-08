"""Kanban de Atividades: API REST + servidor do frontend (FastAPI)."""
import asyncio
import contextlib
import contextvars
import json
import logging
import re
import sqlite3
import time
import uuid
from datetime import datetime, timezone
from typing import Optional

from fastapi import BackgroundTasks, FastAPI, Request, Response
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, HTMLResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from starlette.concurrency import run_in_threadpool

from . import auth, clientes, config, db, eventos, metricas, recorrencia, regras, sessao, triagem, triagem_recibos, historico_triagem, versionar
from .eventos import AUTOR_SISTEMA
from .limitador import limitador
from .models import (
    AtividadeCriar,
    AtividadeEditar,
    ClienteCriar,
    ComentarioCriar,
    CobrancaCriar,
    DelegarPayload,
    DevolverPayload,
    EstadoQualquer,
    LoginReq,
    LotePayload,
    MoverPayload,
    RecorrenciaCriar,
    ReordenarPayload,
    SalvarPayload,
    TriagemAcaoManual,
    TriagemAdiar,
    TriagemAprovar,
    TriagemContexto,
    TriagemDescartar,
    TriagemDescarteLote,
    TriagemLimpar,
    TriagemReabrir,
    TriagemTarefa,
)
from .respostas import JSONUtf8, erro

STATIC_DIR = config.RAIZ / "static"


# Id de cada requisição: vai no log de tudo que ela gera e volta no cabeçalho X-Request-Id.
REQ_ID: contextvars.ContextVar[str] = contextvars.ContextVar("kanban_req_id", default="-")
_RE_REQ_ID = re.compile(r"[A-Za-z0-9._-]{6,64}")


class _ComReqId(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        record.req_id = REQ_ID.get()
        return True


log = logging.getLogger("kanban")
if not log.handlers:
    _h = logging.StreamHandler()
    _h.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(name)s [%(req_id)s]: %(message)s"))
    log.addHandler(_h)
    log.setLevel(logging.INFO)
    log.propagate = False
# No logger (não só no handler): todo registro do "kanban" leva o id, em qualquer saída.
log.addFilter(_ComReqId())

# Estado do laço de fundo, lido pelo /health.
LACO = {"tarefa": None, "ultimo_ciclo": None}


# --- ciclo de vida -----------------------------------------------------------
async def _sincronizar_reunioes() -> None:
    try:
        await run_in_threadpool(triagem.sincronizar_automatico)
    except Exception as err:
        log.warning('Reuniões: ciclo será retomado após falha (%s: %s).', type(err).__name__, err, exc_info=True)


async def _loop_arquivamento(parar: asyncio.Event) -> None:
    """Ciclo existente: reuniões por minuto; manutenção do quadro por hora."""
    REQ_ID.set("laco")
    relogio = asyncio.get_running_loop()
    ultima_manutencao = relogio.time()
    espera = config.REUNIOES_PRIMEIRA_LEITURA_S
    LACO["ultimo_ciclo"] = datetime.now(timezone.utc).isoformat()
    while not parar.is_set():
        with contextlib.suppress(asyncio.TimeoutError):
            await asyncio.wait_for(parar.wait(), timeout=espera)
        espera = 60
        if parar.is_set():
            break
        # Uma volta com erro não pode matar o laço: registra e segue para a próxima.
        try:
            if config.historico_url() or triagem.CONECTOR_ATIVO:
                await _sincronizar_reunioes()
            if relogio.time() - ultima_manutencao >= 3600:
                await run_in_threadpool(_rodar_manutencao)
                ultima_manutencao = relogio.time()
        except Exception:
            log.exception("Laço de fundo: volta com erro, segue no próximo minuto.")
        LACO["ultimo_ciclo"] = datetime.now(timezone.utc).isoformat()


def _laco_terminou(tarefa: asyncio.Task) -> None:
    if not tarefa.cancelled() and tarefa.exception() is not None:
        log.error("Laço de fundo parou com erro.", exc_info=tarefa.exception())


def _rodar_manutencao() -> None:
    """Passos independentes: um erro em um nao impede os outros e vai para o log."""
    passos = (
        ("arquivar finalizadas antigas", regras.auto_arquivar),
        ("gerar recorrências", recorrencia.gerar_pendentes),
        ("limpar sessões expiradas", sessao.limpar_expiradas),
    )
    for nome, funcao in passos:
        try:
            with db.conectar() as conn:
                funcao(conn)
        except Exception:
            log.exception("Falha na manutenção periódica (%s).", nome)


@contextlib.asynccontextmanager
async def lifespan(app: FastAPI):
    db.init_db()
    if not sessao.configurada():
        log.warning("KANBAN_SESSION_SECRET ausente: o login por tela fica fechado (fail-closed).")
    try:
        with db.conectar() as conn:
            if config.caminho_clientes_yaml():
                clientes.sincronizar_cache(conn)
    except clientes.CatalogoIndisponivel:
        log.warning("Cadastro de clientes indisponível na subida. Cache preservado.")
    except Exception:
        log.exception("Falha ao sincronizar o cache de clientes na subida.")
    _rodar_manutencao()
    # A leitura das reuniões depende de rede: roda no laço de fundo, nunca segura a subida.
    parar = asyncio.Event()
    tarefa = asyncio.create_task(_loop_arquivamento(parar))
    tarefa.add_done_callback(_laco_terminou)
    LACO["tarefa"] = tarefa
    try:
        yield
    finally:
        parar.set()
        tarefa.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await tarefa


app = FastAPI(title="Kanban de Atividades", lifespan=lifespan, default_response_class=JSONUtf8)

_METODOS_SEGUROS = {"GET", "HEAD", "OPTIONS"}
_TENTATIVAS_TRAVADO = 3


def _banco_travado(err: BaseException) -> bool:
    return isinstance(err, sqlite3.OperationalError) and "locked" in str(err).lower()


class Requisicao:
    """Por fora de tudo (menos do ServerErrorMiddleware do Starlette).

    1. Dá um id a cada requisição (ou aceita o X-Request-Id de quem chamou) e o devolve.
    2. "database is locked" em leitura: repete até 3 vezes, com espera curta. Escrita não
       se repete aqui (poderia gravar duas vezes): o SQLite já espera 15 s pelo lock e,
       se ainda assim travar, a resposta é 503 em JSON com Retry-After para o cliente refazer.
    3. Qualquer erro não tratado vira 500 em JSON, com o id, em vez de texto puro.
    """

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        recebido = dict((k.decode("latin-1").lower(), v.decode("latin-1")) for k, v in scope.get("headers", []))
        rid = recebido.get("x-request-id", "")
        if not _RE_REQ_ID.fullmatch(rid):
            rid = uuid.uuid4().hex[:12]
        REQ_ID.set(rid)
        metodo = scope.get("method", "GET")

        corpo = b""
        desligou = False
        while True:
            msg = await receive()
            if msg["type"] == "http.request":
                corpo += msg.get("body", b"")
                if not msg.get("more_body"):
                    break
            else:
                desligou = True
                break

        iniciado = False

        async def enviar(msg):
            nonlocal iniciado
            if msg["type"] == "http.response.start":
                iniciado = True
                msg.setdefault("headers", [])
                msg["headers"] = list(msg["headers"]) + [(b"x-request-id", rid.encode("ascii"))]
            await send(msg)

        tentativas = _TENTATIVAS_TRAVADO if metodo in _METODOS_SEGUROS else 1
        for n in range(1, tentativas + 1):
            entregue = False

            async def repetir_corpo():
                nonlocal entregue
                if not entregue and not desligou:
                    entregue = True
                    return {"type": "http.request", "body": corpo, "more_body": False}
                return await receive()

            iniciado = False
            try:
                await self.app(scope, repetir_corpo, enviar)
                return
            except Exception as err:
                if iniciado:
                    raise
                if _banco_travado(err) and n < tentativas:
                    log.warning("Banco ocupado em %s %s, tentativa %d de %d.", metodo, scope.get("path"), n, tentativas)
                    await asyncio.sleep(0.15 * n)
                    continue
                if _banco_travado(err):
                    log.warning("Banco ocupado em %s %s: respondeu 503.", metodo, scope.get("path"))
                    return await self._json(send, rid, 503, "banco_ocupado",
                                            "O banco está ocupado agora. Tente de novo em alguns segundos.",
                                            [(b"retry-after", b"2")])
                log.exception("Erro não tratado em %s %s.", metodo, scope.get("path"))
                return await self._json(send, rid, 500, "interno",
                                        f"Erro interno no Kanban. Tente de novo; se repetir, informe o código {rid}.")

    @staticmethod
    async def _json(send, rid, status, codigo, mensagem, extra=()):
        corpo = json.dumps({"erro": codigo, "mensagem": mensagem, "req_id": rid}, ensure_ascii=False).encode("utf-8")
        cabecalhos = [(b"content-type", b"application/json; charset=utf-8"), (b"content-length", str(len(corpo)).encode()),
                      (b"cache-control", b"no-store"), (b"x-content-type-options", b"nosniff"),
                      (b"x-request-id", rid.encode("ascii")), *extra]
        await send({"type": "http.response.start", "status": status, "headers": cabecalhos})
        await send({"type": "http.response.body", "body": corpo})


def _nao_autenticado(eh_api: bool):
    if eh_api:
        return auth.resposta_401()
    # Navegacao sem login vai para a tela de login (sem popup do navegador).
    return RedirectResponse("/login", status_code=303)


@app.middleware("http")
async def middleware_auth(request: Request, call_next):
    """Quem e o autor da requisicao: cookie de sessao, Basic ou Bearer.

    Grava o autor em request.state.autor ("dono", "basic" ou "token:<nome>").
    Falhas de Basic/Bearer contam no limite por IP; cookie invalido nao conta
    (um cookie velho no navegador nao pode bloquear o dono).
    """
    request.state.autor = None
    request.state.sessao_id = None
    caminho = request.url.path
    if caminho in auth.ROTAS_PUBLICAS:
        return await call_next(request)
    if config.dev_trust_local() and auth.eh_loopback(request):
        request.state.autor = config.DONO
        return await call_next(request)

    eh_api = caminho.startswith("/api/")
    ip = auth.ip_cliente(request)
    esquema, valor = auth.separar_authorization(request.headers.get("authorization"))
    if esquema:
        restante = limitador.bloqueio_restante(ip)
        if restante:
            return auth.resposta_429(restante)
        autor = await run_in_threadpool(auth.autenticar_header, esquema, valor)
        if autor is None:
            limitador.registrar_falha(ip)
            return _nao_autenticado(eh_api)
        limitador.registrar_sucesso(ip)
        request.state.autor = autor
        return await call_next(request)

    cookie = request.cookies.get(sessao.COOKIE)
    sid = await run_in_threadpool(sessao.validar_cookie, cookie) if cookie else None
    if sid is None:
        return _nao_autenticado(eh_api)
    # CSRF: escrita autenticada por cookie precisa do cabecalho do app. Um site
    # de fora nao consegue mandar cabecalho proprio sem preflight de CORS.
    if eh_api and request.method in auth.METODOS_ESCRITA and request.headers.get(auth.CABECALHO_APP) != "1":
        return auth.resposta_403_csrf()
    request.state.autor = config.DONO
    request.state.sessao_id = sid
    return await call_next(request)


@app.middleware("http")
async def middleware_cabecalhos(request: Request, call_next):
    """Cabecalhos de seguranca e de cache em TODA resposta (inclusive 401/429).

    Registrado depois do de auth, entao fica por fora dele e ve todas as respostas.
    """
    resp = await call_next(request)
    h = resp.headers
    h["X-Content-Type-Options"] = "nosniff"
    h["X-Frame-Options"] = "DENY"
    h["Referrer-Policy"] = "same-origin"
    if request.url.scheme == "https":
        h["Strict-Transport-Security"] = "max-age=31536000"
    estatico_ok = request.url.path.startswith("/static/") and (resp.status_code < 300 or resp.status_code == 304)
    if estatico_ok:
        # Com ?v= a URL muda a cada versao do arquivo: pode guardar para sempre.
        if "v" in request.query_params:
            h["Cache-Control"] = "public, max-age=31536000, immutable"
        else:
            h["Cache-Control"] = "no-cache"
    else:
        h["Cache-Control"] = "no-store"
    return resp


app.add_middleware(Requisicao)


@app.exception_handler(regras.ErroRegra)
async def handler_erro_regra(request: Request, exc: regras.ErroRegra):
    return JSONUtf8(
        {"erro": exc.codigo, "mensagem": exc.mensagem, **exc.extra},
        status_code=exc.http_status,
    )


# Erros de validacao do Pydantic que NAO sao nossos (os nossos ja vem em PT-BR).
def _traduzir_erro(err: dict) -> dict:
    partes = [str(p) for p in err.get("loc", ()) if p not in ("body", "query", "path")]
    campo = ".".join(partes) or "corpo"
    tipo = err.get("type", "")
    ctx = err.get("ctx") or {}
    msg_original = err.get("msg", "")
    if tipo in _TIPOS_PROPRIOS:
        mensagem = msg_original
    elif tipo == "missing":
        mensagem = f"Campo obrigatório ausente: {campo}."
    elif tipo == "literal_error":
        esperado = str(ctx.get("expected", "")).replace(" or ", " ou ")
        mensagem = f"Valor inválido em {campo}: use {esperado}."
    elif tipo == "string_too_short":
        mensagem = f"{campo} não pode ficar vazio."
    elif tipo == "string_too_long":
        mensagem = f"{campo} passou do limite de {ctx.get('max_length')} caracteres."
    elif tipo == "too_long":
        mensagem = f"{campo} passou do limite de {ctx.get('max_length')} itens."
    elif tipo in ("int_parsing", "int_type", "int_from_float"):
        mensagem = f"{campo} deve ser um número inteiro."
    elif tipo in ("string_type",):
        mensagem = f"{campo} deve ser texto."
    elif tipo in ("bool_parsing", "bool_type"):
        mensagem = f"{campo} deve ser verdadeiro ou falso."
    elif tipo in ("list_type",):
        mensagem = f"{campo} deve ser uma lista."
    elif tipo in ("greater_than_equal", "less_than_equal", "greater_than", "less_than"):
        mensagem = f"{campo} está fora do intervalo permitido."
    elif tipo in ("json_invalid",):
        mensagem = "JSON inválido no corpo da requisição."
    elif tipo in ("model_attributes_type", "dict_type"):
        mensagem = "O corpo da requisição deve ser um objeto JSON."
    else:
        mensagem = f"Valor inválido em {campo}."
    return {"campo": campo, "mensagem": mensagem}


_TIPOS_PROPRIOS = {
    "data_invalida", "previsao_obrigatoria", "nao_nulo", "vazio", "chave_invalida",
    "lote_vazio", "lote_grande", "data_obrigatoria", "estado_obrigatorio",
}


@app.exception_handler(RequestValidationError)
async def handler_validacao(request: Request, exc: RequestValidationError):
    """422 no formato do app: {"erro": "validacao", "mensagem", "campos", "detail"}.

    `mensagem` junta as mensagens (PT-BR) de todos os campos com problema; `detail`
    mantem o formato original do FastAPI para quem ja dependia dele.
    """
    campos = [_traduzir_erro(e) for e in exc.errors()]
    mensagens = list(dict.fromkeys(c["mensagem"] for c in campos))
    return JSONUtf8(
        {
            "erro": "validacao",
            "mensagem": " ".join(mensagens) or "Dados inválidos.",
            "campos": campos,
            "detail": jsonable_encoder(exc.errors()),
        },
        status_code=422,
    )


def _autor(request: Request) -> str:
    return getattr(request.state, "autor", None) or AUTOR_SISTEMA


# --- saude e metadados -------------------------------------------------------
@app.get("/health")
def health(response: Response):
    """Banco e laço de fundo decidem o `ok` (503 se um falhar). Atraso ou falha na leitura das
    reuniões vira aviso: o histórico é outro serviço e o quadro segue funcionando sem ele."""
    avisos = []
    banco = True
    sinc = {}
    try:
        with db.conectar() as conn:
            conn.execute("SELECT count(*) FROM atividades").fetchone()
            row = conn.execute("SELECT valor FROM triagem_estado WHERE chave='historico'").fetchone()
            sinc = json.loads(row["valor"]) if row else {}
    except Exception:
        log.exception("/health: banco não respondeu.")
        banco = False
    tarefa = LACO["tarefa"]
    laco = tarefa is not None and not tarefa.done()
    if not laco:
        avisos.append("O laço de fundo (reuniões e manutenção) não está rodando.")
    sucesso = sinc.get("ultimo_sucesso")
    try:
        atraso = (datetime.now(timezone.utc) - datetime.fromisoformat(sucesso)).total_seconds() if sucesso else None
    except ValueError:
        atraso = None
    if config.historico_url() and banco and (atraso is None or atraso > config.HISTORICO_ATRASO_AVISO_S):
        avisos.append("Reuniões sem leitura completa recente." if sucesso else "Reuniões ainda não foram lidas desde a subida.")
    if sinc.get("erro"):
        avisos.append("O histórico de reuniões não respondeu na última tentativa.")
    if sinc.get("falhas"):
        avisos.append(f"{sinc['falhas']} reunião(ões) ficaram fora da última leitura.")
    if not triagem.CONECTOR_ATIVO:
        avisos.append("Baixa no Todoist dos cards antigos desligada (KANBAN_CONECTOR_LEGADO=0).")
    ok = banco and laco
    if not ok:
        response.status_code = 503
    return {
        "ok": ok,
        "sessao_configurada": sessao.configurada(),
        "banco": banco,
        "laco": {"rodando": laco, "ultimo_ciclo": LACO["ultimo_ciclo"]},
        "reunioes": {"ultimo_sucesso": sucesso, "ultima_tentativa": sinc.get("ultima_tentativa"),
                     "falhas": sinc.get("falhas", 0), "erro": bool(sinc.get("erro"))},
        "avisos": avisos,
    }


@app.get("/api/config")
def obter_config():
    return {
        "wip_limit": config.wip_limit(),
        "dias_arquivar": config.dias_arquivar(),
        "estados_colunas": regras.ESTADOS_COLUNAS,
        "labels_colunas": regras.LABELS_COLUNAS,
        "estados": regras.ESTADOS,
        "labels_estados": regras.LABELS_ESTADOS,
        "prioridades": regras.PRIORIDADES,
        "agencias": regras.AGENCIAS,
        "labels_agencias": regras.LABELS_AGENCIAS,
        "responsaveis": regras.RESPONSAVEIS,
        "cadencias": recorrencia.CADENCIAS,
        "labels_cadencia": recorrencia.LABELS_CADENCIA,
    }


@app.get("/api/versao")
def obter_versao():
    """Barato: o front compara com a ultima versao vista para saber se recarrega."""
    with db.conectar() as conn:
        return {"versao": eventos.versao(conn)}


@app.get("/api/clientes")
def listar_clientes():
    with db.conectar() as conn:
        return clientes.listar_cache(conn)


@app.post("/api/clientes", status_code=201)
def cadastrar_cliente(dados: ClienteCriar):
    """Cadastro manual pelo quadro. Nao mexe no master (clientes.yaml)."""
    with db.conectar() as conn:
        novo = clientes.cadastrar_extra(conn, dados.nome, dados.agencia)
    return {"ok": True, "nome": dados.nome.strip(), "agencia": dados.agencia, "ja_existia": not novo}


@app.post("/api/clientes/sincronizar")
def sincronizar_clientes():
    with db.conectar() as conn:
        try:
            n = clientes.sincronizar_cache(conn)
        except clientes.CatalogoIndisponivel:
            raise regras.ErroRegra("catalogo_indisponivel", "Cadastro indisponível. A última lista foi preservada.", 503)
    return {"sincronizados": n}


# --- metricas ----------------------------------------------------------------
@app.get("/api/metricas")
def obter_metricas(periodo: int = 30, agencia: Optional[str] = None, cliente: Optional[str] = None):
    """Agrega o que ja foi concluido (finalizadas/dia, por agencia, por cliente,
    tempo de ciclo), entrada x saida, idade dos abertos e tempo por coluna.
    Cards na lixeira ficam de fora de tudo."""
    with db.conectar() as conn:
        return metricas.coletar(conn, periodo, agencia, cliente)


# --- atividades --------------------------------------------------------------
@app.get("/api/atividades")
def listar_atividades(
    agencia: Optional[str] = None,
    cliente: Optional[str] = None,
    prioridade: Optional[str] = None,
    incluir_arquivadas: bool = False,
    incluir_canceladas: bool = False,
    apenas_arquivadas: bool = False,
    estado: Optional[EstadoQualquer] = None,
):
    """Cards do quadro. `estado=<x>` lista so aquele estado (ex.: `excluida` = lixeira).

    Sem `estado`, a lixeira e as delegadas nunca aparecem (as delegadas tem aba propria).
    """
    # n_comentarios alimenta o contador de conversa no card (subconsulta barata).
    sql = (
        "SELECT a.*, "
        "(SELECT COUNT(*) FROM comentarios c WHERE c.atividade_id = a.id) AS n_comentarios "
        "FROM atividades a WHERE 1=1"
    )
    params: list = []
    if estado:
        sql += " AND estado = ?"
        params.append(estado)
    elif apenas_arquivadas:
        sql += " AND estado = 'arquivada'"
    else:
        sql += " AND estado NOT IN ('delegada', 'excluida')"
        if not incluir_arquivadas:
            sql += " AND estado != 'arquivada'"
        if not incluir_canceladas:
            sql += " AND estado != 'cancelada'"
    if agencia:
        sql += " AND agencia = ?"
        params.append(agencia)
    if cliente:
        sql += " AND cliente = ?"
        params.append(cliente)
    if prioridade:
        sql += " AND prioridade = ?"
        params.append(prioridade)
    if estado == "excluida":
        sql += " ORDER BY excluida_em DESC, id DESC"
    else:
        sql += " ORDER BY ordem ASC, id ASC"
    with db.conectar() as conn:
        return [dict(r) for r in conn.execute(sql, params).fetchall()]


@app.post("/api/atividades", status_code=201)
def criar_atividade(dados: AtividadeCriar, request: Request, response: Response):
    """Cria um card (previsao_conclusao obrigatoria). Com `chave`, e idempotente:
    se ja existe card com a chave, devolve 200 com ele e `ja_existia: true`."""
    with db.conectar() as conn:
        card, ja_existia = regras.criar_atividade(conn, dados, _autor(request))
    if ja_existia:
        response.status_code = 200
    return {**card, "ja_existia": ja_existia}


@app.post("/api/atividades/lote")
def acao_em_lote(payload: LotePayload, request: Request, tarefas_fundo: BackgroundTasks):
    """Reagendar, priorizar, cancelar ou mover ate 200 cards de uma vez."""
    with db.conectar() as conn:
        antes: dict = {}
        finalizando = payload.acao == "mover" and payload.estado == "finalizada"
        if finalizando:
            marcas = ",".join("?" for _ in payload.ids)
            antes = {
                r["id"]: r["estado"]
                for r in conn.execute(f"SELECT id, estado FROM atividades WHERE id IN ({marcas})", payload.ids)
            }
        resultado = regras.executar_lote(conn, payload, _autor(request))
        # Mesma baixa do mover individual: cards antigos com [todoist:ID] fecham la.
        for ident in resultado["ok"] if finalizando else []:
            if antes.get(ident) != "finalizada":
                row = conn.execute("SELECT descricao FROM atividades WHERE id = ?", (ident,)).fetchone()
                if row:
                    tarefas_fundo.add_task(triagem.sincronizar_conclusao, row["descricao"])
    return resultado


@app.post("/api/atividades/reordenar")
def reordenar(payload: ReordenarPayload, request: Request):
    with db.conectar() as conn:
        return regras.reordenar(conn, payload.estado, payload.ids, _autor(request))


@app.get("/api/atividades/{atividade_id}")
def obter_atividade(atividade_id: int):
    with db.conectar() as conn:
        row = conn.execute("SELECT * FROM atividades WHERE id = ?", (atividade_id,)).fetchone()
        if row is None:
            raise regras.ErroNaoEncontrado()
        comentarios = [
            dict(r)
            for r in conn.execute(
                "SELECT * FROM comentarios WHERE atividade_id = ? ORDER BY id ASC",
                (atividade_id,),
            ).fetchall()
        ]
    resultado = dict(row)
    resultado["comentarios"] = comentarios
    return resultado


@app.put("/api/atividades/{atividade_id}")
def editar_atividade(atividade_id: int, dados: AtividadeEditar, request: Request):
    campos = dados.model_dump(exclude_unset=True)
    versao = campos.pop("versao", None)
    with db.conectar() as conn:
        return regras.editar_atividade(conn, atividade_id, campos, _autor(request), versao=versao)


@app.post("/api/atividades/{atividade_id}/salvar")
def salvar_atividade(
    atividade_id: int, payload: SalvarPayload, tarefas_fundo: BackgroundTasks, request: Request
):
    """Edita e move numa transacao so (Salvar do drawer). Ver API-V3.md."""
    campos = payload.campos.model_dump(exclude_unset=True)
    versao = payload.versao or campos.pop("versao", None)
    campos.pop("versao", None)
    with db.conectar() as conn:
        antes = conn.execute("SELECT estado FROM atividades WHERE id = ?", (atividade_id,)).fetchone()
        estado_antes = antes["estado"] if antes else None
        resultado = regras.salvar_atividade(
            conn, atividade_id, campos, payload.mover, _autor(request), versao=versao
        )
    if resultado.get("estado") == "finalizada" and estado_antes != "finalizada":
        tarefas_fundo.add_task(triagem.sincronizar_conclusao, resultado.get("descricao"))
    return resultado


@app.get("/api/atividades/{atividade_id}/eventos")
def listar_eventos(atividade_id: int):
    """Historico do card, do mais recente para o mais antigo."""
    with db.conectar() as conn:
        regras._buscar(conn, atividade_id)  # 404 se nao existir
        return eventos.listar(conn, atividade_id)


@app.patch("/api/atividades/{atividade_id}/mover")
def mover_atividade(
    atividade_id: int, payload: MoverPayload, tarefas_fundo: BackgroundTasks, request: Request
):
    with db.conectar() as conn:
        antes = conn.execute("SELECT estado FROM atividades WHERE id = ?", (atividade_id,)).fetchone()
        estado_antes = antes["estado"] if antes else None
        resultado = regras.mover_atividade(conn, atividade_id, payload, _autor(request))
    # Baixa sincronizada (so cards antigos com [todoist:ID]): se acabou de ser
    # finalizado, fecha a tarefa no Todoist (best-effort, fora da resposta).
    if resultado.get("estado") == "finalizada" and estado_antes != "finalizada":
        tarefas_fundo.add_task(triagem.sincronizar_conclusao, resultado.get("descricao"))
    return resultado


@app.post("/api/atividades/{atividade_id}/cancelar")
def cancelar_atividade(atividade_id: int, request: Request):
    with db.conectar() as conn:
        return regras.cancelar_atividade(conn, atividade_id, _autor(request))


@app.delete("/api/atividades/{atividade_id}")
def excluir_atividade(atividade_id: int, request: Request):
    """Exclusao suave: vai para a lixeira (estado 'excluida'), pode ser restaurado."""
    with db.conectar() as conn:
        card = regras.excluir_atividade(conn, atividade_id, _autor(request))
    return {"ok": True, "id": card["id"], "estado": card["estado"], "estado_anterior": card["estado_anterior"]}


@app.post("/api/atividades/{atividade_id}/restaurar")
def restaurar_atividade(atividade_id: int, request: Request):
    with db.conectar() as conn:
        return regras.restaurar_atividade(conn, atividade_id, _autor(request))


# --- delegacao (aba Delegadas) -----------------------------------------------
@app.get("/api/delegadas")
def listar_delegadas():
    """Cards que estao na mao de outra pessoa, com o status do check-in."""
    with db.conectar() as conn:
        return {"itens": regras.listar_delegadas(conn), "contador": regras.contar_delegadas(conn)}


@app.get("/api/delegadas/contador")
def contador_delegadas():
    with db.conectar() as conn:
        return regras.contar_delegadas(conn)


@app.post("/api/atividades/{atividade_id}/delegar")
def delegar_atividade(atividade_id: int, payload: DelegarPayload, request: Request):
    with db.conectar() as conn:
        return regras.delegar_atividade(
            conn, atividade_id, payload.responsavel, payload.data_checkin, _autor(request)
        )


@app.post("/api/atividades/{atividade_id}/devolver")
def devolver_atividade(atividade_id: int, payload: DevolverPayload, request: Request):
    with db.conectar() as conn:
        return regras.devolver_atividade(conn, atividade_id, payload.estado, _autor(request))


# --- triagem de reunioes (integra com a triagem do Conector, porta 8051) -------
@app.get('/api/triagem/status')
def estado_triagem():
    return triagem.estado_integracao()


@app.get("/api/triagem")
def listar_triagem(sincronizar: bool = True):
    """Reunioes aguardando triagem. `erro` preenchido = fonte externa fora do ar."""
    itens, falha = triagem.listar_pendentes(sincronizar=sincronizar)
    return {"itens": itens, "erro": falha}


@app.post("/api/triagem/sincronizar")
def sincronizar_triagem():
    """Forca sincronizacao imediata do historico de reunioes."""
    erro_sync = triagem.sincronizar_automatico()
    itens, falha = triagem.listar_pendentes(sincronizar=False)
    return {"itens": itens, "erro": falha or erro_sync}


@app.get("/api/triagem/contador")
def contador_triagem():
    n, falha = triagem.contador()
    return {"contador": n, "erro": falha}


@app.post('/api/triagem-duplicatas')
def revisar_duplicatas(dados: TriagemTarefa):
    """Consulta somente, após a revisão humana de espaço e cliente."""
    with db.conectar() as conn:
        return {'itens': historico_triagem.duplicatas(conn, dados.texto, dados.agencia, (dados.projeto or '').strip())}


@app.put('/api/triagem/{triage_id}/contexto')
def salvar_contexto_triagem(triage_id: str, dados: TriagemContexto, request: Request):
    """Salva agencia, cliente e titulo da reuniao para propagar as sugestoes pendentes."""
    with db.conectar() as conn:
        return historico_triagem.salvar_contexto_reuniao(
            conn, triage_id, dados.agencia, dados.cliente, dados.titulo, _autor(request)
        )


@app.post("/api/triagem/{triage_id}/aprovar")
def aprovar_triagem(triage_id: str, dados: TriagemAprovar, request: Request):
    """Grava cards e recibo juntos, com recuperação verificável no próprio Kanban."""
    with db.conectar() as conn:
        return triagem.aprovar(conn, triage_id, dados.titulo_reuniao, dados.tarefas, _autor(request), dados.recibo_id)


@app.get('/api/triagem-recibos/{ident}')
def recibo_triagem(ident: str):
    with db.conectar() as conn:
        return triagem_recibos.ler(conn, ident)


@app.post('/api/triagem-recibos/{ident}/recuperar')
def recuperar_triagem(ident: str, request: Request):
    if _autor(request) not in (config.DONO, 'basic'):
        raise regras.ErroRegra('aprovacao_humana', 'A recuperação deve ser feita pelo dono do quadro.', 403)
    with db.conectar() as conn:
        return triagem_recibos.recuperar(conn, ident, triagem._req if triagem.CONECTOR_ATIVO else None)


@app.post("/api/triagem/{triage_id}/descartar")
async def descartar_triagem(triage_id: str, request: Request):
    if _autor(request) not in (config.DONO, 'basic'):
        raise regras.ErroRegra('aprovacao_humana', 'O descarte deve ser feito pelo dono do quadro.', 403)
    motivo = ''
    try:
        raw = await request.body()
        if raw:
            corpo = json.loads(raw)
            if isinstance(corpo, dict):
                motivo = str(corpo.get('motivo') or '')[:500]
    except Exception:
        pass
    return await run_in_threadpool(triagem.descartar, triage_id, _autor(request), motivo)


# --- comentarios -------------------------------------------------------------
@app.post('/api/triagem-acoes/{ident}/descartar')
def descartar_sugestao(ident: str, dados: TriagemDescartar, request: Request):
    with db.conectar() as conn:
        return historico_triagem.decidir(conn, ident, dados.revisao, dados.motivo, _autor(request))


@app.post('/api/triagem-acoes/descartar-lote')
def descartar_sugestoes_lote(dados: TriagemDescarteLote, request: Request):
    with db.conectar() as conn:
        return historico_triagem.descartar_lote(
            conn,
            [{'acao_id': x.acao_id, 'revisao': x.revisao} for x in dados.itens],
            dados.motivo,
            _autor(request),
            dados.motivo_codigo,
        )


@app.get('/api/triagem-limpezas/previa')
def previa_limpeza_triagem():
    triagem.exigir_limpeza_local()
    with db.conectar() as conn:
        return historico_triagem.previa_limpeza(conn)


@app.post('/api/triagem-limpezas')
def limpar_triagem(dados: TriagemLimpar, request: Request):
    autor = _autor(request)
    if autor not in (config.DONO, 'basic'):
        raise regras.ErroRegra('aprovacao_humana', 'O descarte deve ser feito pelo dono do quadro.', 403)
    triagem.exigir_limpeza_local()
    with db.conectar() as conn:
        return historico_triagem.limpar(conn, dados.assinatura, autor)


@app.post('/api/triagem-limpezas/{lote_id}/restaurar')
def restaurar_limpeza_triagem(lote_id: str, request: Request):
    with db.conectar() as conn:
        return historico_triagem.restaurar_lote(conn, lote_id, _autor(request), somente_limpeza=True)


@app.post('/api/triagem-lotes/{lote_id}/restaurar')
def restaurar_lote_triagem(lote_id: str, request: Request):
    with db.conectar() as conn:
        return historico_triagem.restaurar_lote(conn, lote_id, _autor(request))


@app.post('/api/triagem-acoes/adiar')
def adiar_sugestoes_triagem(dados: TriagemAdiar, request: Request):
    with db.conectar() as conn:
        return historico_triagem.adiar_acoes(conn, dados.acao_ids, dados.ate, _autor(request))


@app.post('/api/triagem-acoes/reabrir')
def reabrir_sugestoes_triagem(dados: TriagemReabrir, request: Request):
    with db.conectar() as conn:
        return historico_triagem.reabrir_acoes(conn, dados.acao_ids, _autor(request))


@app.get('/api/triagem-descartadas')
def listar_sugestoes_descartadas():
    with db.conectar() as conn, conn:
        conn.execute('BEGIN')
        return {
            'itens': [d for d in historico_triagem.descartadas(conn) if not d.get('restaurado_em')],
            'fontes_descartadas': historico_triagem.fontes_descartadas(conn),
            'limpezas': historico_triagem.limpezas_restauraveis(conn),
        }


@app.post('/api/triagem-acoes/{ident}/restaurar')
def restaurar_sugestao(ident: str, request: Request):
    with db.conectar() as conn:
        return historico_triagem.restaurar(conn, ident, _autor(request))


@app.post('/api/triagem-fontes/{triage_id}/restaurar')
def restaurar_fonte_triagem(triage_id: str, request: Request):
    with db.conectar() as conn:
        return historico_triagem.restaurar_fonte(conn, triage_id, _autor(request))


@app.get('/api/triagem/documentos/{doc_id}')
def ler_documento_triagem(doc_id: str, offset: int = 0, limit: int = 40000):
    with db.conectar() as conn:
        return historico_triagem.ler_documento(conn, doc_id, offset=offset, limit=limit)


@app.post('/api/triagem/{triage_id}/acoes')
def criar_acao_triagem(triage_id: str, dados: TriagemAcaoManual, request: Request):
    with db.conectar() as conn:
        return historico_triagem.criar_acao_manual(
            conn,
            triage_id,
            dados.texto,
            dados.trecho,
            documento_id=dados.documento_id,
            responsavel=dados.responsavel,
            previsao=dados.previsao,
            autor=_autor(request),
            extrator=dados.extrator,
        )


@app.post("/api/atividades/{atividade_id}/cobrancas")
def registrar_cobranca(atividade_id: int, dados: CobrancaCriar, request: Request):
    with db.conectar() as conn:
        return regras.registrar_cobranca(conn, atividade_id, dados.chave, _autor(request))


@app.get("/api/atividades/{atividade_id}/comentarios")
def listar_comentarios(atividade_id: int):
    with db.conectar() as conn:
        return [
            dict(r)
            for r in conn.execute(
                "SELECT * FROM comentarios WHERE atividade_id = ? ORDER BY id ASC",
                (atividade_id,),
            ).fetchall()
        ]


@app.post("/api/atividades/{atividade_id}/comentarios", status_code=201)
def comentar(atividade_id: int, dados: ComentarioCriar, request: Request):
    with db.conectar() as conn:
        return regras.adicionar_comentario(conn, atividade_id, dados.texto, _autor(request))


# --- recorrencia (regras que geram ocorrencias em Priorizadas) ---------------
@app.get("/api/recorrencias")
def listar_recorrencias():
    """Todas as regras de recorrencia (as ativas primeiro, pela proxima ocorrencia)."""
    with db.conectar() as conn:
        return {"itens": recorrencia.listar(conn)}


@app.post("/api/atividades/{atividade_id}/recorrencia", status_code=201)
def criar_recorrencia(atividade_id: int, dados: RecorrenciaCriar):
    """Marca a atividade como recorrente: cria/atualiza a regra a partir do card."""
    with db.conectar() as conn:
        return recorrencia.criar_regra(
            conn, atividade_id, dados.cadencia, dados.intervalo_dias, dados.proxima_geracao
        )


@app.delete("/api/recorrencias/{regra_id}")
def remover_recorrencia(regra_id: int):
    """Cancela a recorrencia. As ocorrencias ja criadas continuam no quadro."""
    with db.conectar() as conn:
        if not recorrencia.remover(conn, regra_id):
            raise regras.ErroNaoEncontrado()
    return {"ok": True}


# --- manutencao --------------------------------------------------------------
@app.post("/api/manutencao/arquivar")
def manutencao_arquivar(request: Request):
    """Arquivamento manual (o mesmo do automatico, com o autor de quem pediu)."""
    with db.conectar() as conn:
        return {"arquivadas": regras.auto_arquivar(conn, _autor(request))}


@app.post("/api/manutencao/gerar-recorrencias")
def manutencao_gerar_recorrencias():
    with db.conectar() as conn:
        return {"geradas": recorrencia.gerar_pendentes(conn)}


# --- login e sessao ----------------------------------------------------------
@app.get("/login")
def pagina_login():
    return HTMLResponse(versionar.html(STATIC_DIR, "login.html"))


@app.post("/api/login")
def fazer_login(dados: LoginReq, request: Request):
    ip = auth.ip_cliente(request)
    restante = limitador.bloqueio_restante(ip)
    if restante:
        return auth.resposta_429(restante)
    if not sessao.configurada():
        return erro("sessao_nao_configurada", "Configuração de sessão ausente no servidor.", 503)
    if not auth.credenciais_ok(dados.usuario.strip(), dados.senha):
        limitador.registrar_falha(ip)
        return erro("credenciais", "Usuário ou senha incorretos.", 401)
    limitador.registrar_sucesso(ip)
    with db.conectar() as conn:
        sessao.limpar_expiradas(conn)
        valor, max_age = sessao.criar(conn, dados.manter, request.headers.get("user-agent", ""))
    resp = JSONUtf8({"ok": True})
    resp.set_cookie(
        sessao.COOKIE,
        valor,
        max_age=max_age,
        httponly=True,
        secure=request.url.scheme == "https",
        samesite="lax",
        path="/",
    )
    return resp


def _apagar_cookie(resp, request: Request) -> None:
    resp.delete_cookie(
        sessao.COOKIE, path="/", httponly=True, secure=request.url.scheme == "https", samesite="lax"
    )


@app.post("/api/logout")
def fazer_logout(request: Request):
    """Apaga a sessao atual no servidor: o cookie antigo deixa de valer."""
    with db.conectar() as conn:
        sessao.apagar(conn, request.cookies.get(sessao.COOKIE))
    resp = JSONUtf8({"ok": True})
    _apagar_cookie(resp, request)
    return resp


@app.post("/api/logout-todas")
def fazer_logout_todas(request: Request):
    """Encerra TODAS as sessoes (todos os navegadores e dispositivos)."""
    with db.conectar() as conn:
        n = sessao.apagar_todas(conn)
    resp = JSONUtf8({"ok": True, "sessoes_encerradas": n})
    _apagar_cookie(resp, request)
    return resp


# --- frontend ----------------------------------------------------------------
app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")


@app.get("/")
def raiz():
    from html import escape
    import json
    pagina = versionar.html(STATIC_DIR, "index.html")
    opcoes = []
    botoes = []
    cores = []
    for chave, rotulo in config.ESPACOS.items():
        cores.append(f".sq--{chave} {{ background: hsl({(190 + len(cores) * 79) % 360} 35% 48%); }}")
        nome = escape(rotulo)
        opcoes.append(f'<option value="{chave}">{nome}</option>')
        botoes.append(f'<button type="button" class="ag-toggle" data-agencia="{chave}" aria-pressed="true">{nome}</button>')
    return HTMLResponse(pagina.replace("CONFIG_ESPACOS", escape(json.dumps(config.ESPACOS)))
                        .replace("CONFIG_DONO", escape(config.DONO))
                        .replace("<!-- cores-espacos -->", "<style>" + "".join(cores) + "</style>")
                        .replace("<!-- opcoes-espacos -->", "".join(opcoes))
                        .replace("<!-- botoes-espacos -->", "".join(botoes)))
