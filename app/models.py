"""Schemas de entrada e saida da API (Pydantic v2).

Validacao com mensagens em PT-BR: os erros customizados usam PydanticCustomError
(a mensagem sai exatamente como escrita, sem o prefixo "Value error"), e o handler
de 422 no main traduz os erros padrao do Pydantic.
"""
import re
from datetime import date
from typing import Annotated, List, Literal, Optional

from pydantic import BaseModel, BeforeValidator, Field, ValidationInfo, field_validator, model_validator
from pydantic_core import PydanticCustomError

from . import config

Agencia = Literal[*config.ESPACOS]
Prioridade = Literal["P1", "P2", "P3", "P4"]
# Colunas visiveis do quadro (estados para onde o usuario pode arrastar).
EstadoColuna = Literal["banco", "priorizada", "em_execucao", "travada", "finalizada"]
# Todos os estados que um card pode ter (filtro ?estado= da listagem).
EstadoQualquer = Literal[
    "banco", "priorizada", "em_execucao", "travada", "finalizada",
    "delegada", "arquivada", "cancelada", "excluida",
]
Origem = Literal["manual", "reuniao", "recorrente"]
Cadencia = Literal["semanal", "quinzenal", "mensal", "custom"]
AcaoLote = Literal["reagendar", "priorizar", "cancelar", "mover"]

MAX_IDS_LOTE = 200
# Tetos de tamanho (v4, B11). Medido na copia de producao de 10/11/2026: descricao 9.094,
# prompt 20.176, comentario 7.322, motivo/condicao 468 caracteres. Folga larga de proposito.
MAX_TEXTO_LONGO = 50000
MAX_COMENTARIO = 20000
MAX_TEXTO_BLOQUEIO = 2000
MAX_IDS_COLUNA = 1000
_RE_DATA = re.compile(r"^\d{4}-\d{2}-\d{2}$")


# --- datas AAAA-MM-DD ---------------------------------------------------------
def validar_data(valor, campo: str) -> Optional[str]:
    """Aceita None/'' (sem data) ou uma data real no formato AAAA-MM-DD."""
    if valor is None:
        return None
    if not isinstance(valor, str):
        raise PydanticCustomError(
            "data_invalida", "{campo}: data inválida, use o formato AAAA-MM-DD (ex.: 2026-10-05).", {"campo": campo}
        )
    v = valor.strip()
    if v == "":
        return None
    if not _RE_DATA.match(v):
        raise PydanticCustomError(
            "data_invalida", "{campo}: data inválida, use o formato AAAA-MM-DD (ex.: 2026-10-05).", {"campo": campo}
        )
    try:
        date.fromisoformat(v)
    except ValueError:
        raise PydanticCustomError(
            "data_invalida", "{campo}: a data {valor} não existe no calendário.", {"campo": campo, "valor": v}
        )
    return v


def _data_antes(valor, info: ValidationInfo):
    return validar_data(valor, info.field_name or "data")


# Data opcional ("" vira None). Todo campo de data da API usa este tipo.
DataISO = Annotated[Optional[str], BeforeValidator(_data_antes)]


def _texto_obrigatorio(valor: Optional[str], campo: str) -> str:
    v = (valor or "").strip()
    if not v:
        raise PydanticCustomError("vazio", "{campo} não pode ficar vazio.", {"campo": campo})
    return v


# --- atividades -----------------------------------------------------------------
class AtividadeCriar(BaseModel):
    """Criacao pela API. Regra do Dono: todo card nasce com data (previsao_conclusao)."""
    titulo: str = Field(min_length=1, max_length=300)
    descricao: Optional[str] = Field(default="", max_length=MAX_TEXTO_LONGO)
    # Direcionamento de IA da atividade (campo dedicado, separado da descricao).
    prompt: Optional[str] = Field(default="", max_length=MAX_TEXTO_LONGO)
    # Partes do card separado (v4.1): explicacao, goal e onde rodar.
    prompt_resumo: Optional[str] = Field(default="", max_length=MAX_TEXTO_LONGO)
    prompt_goal: Optional[str] = Field(default="", max_length=MAX_TEXTO_LONGO)
    prompt_modelos: Optional[str] = Field(default="", max_length=MAX_TEXTO_LONGO)
    agencia: Agencia
    cliente: str = Field(min_length=1, max_length=200)
    prioridade: Prioridade = "P4"
    estado: EstadoColuna = "banco"
    data_inicio: DataISO = None
    previsao_conclusao: DataISO = None
    origem: Origem = "manual"
    # Preenchidos apenas se a atividade ja nascer travada (caso raro).
    motivo_bloqueio: Optional[str] = Field(default=None, max_length=MAX_TEXTO_BLOQUEIO)
    condicao_desbloqueio: Optional[str] = Field(default=None, max_length=MAX_TEXTO_BLOQUEIO)
    data_revisao: DataISO = None
    # Idempotencia para agentes: repetir a mesma chave devolve o card ja criado.
    chave: Optional[str] = Field(default=None, max_length=200)

    @field_validator("titulo", "cliente")
    @classmethod
    def _sem_espacos(cls, v, info: ValidationInfo):
        return _texto_obrigatorio(v, info.field_name)

    @field_validator("descricao", "prompt", "prompt_resumo", "prompt_goal", "prompt_modelos", mode="before")
    @classmethod
    def _texto_livre(cls, v):
        return "" if v is None else v

    @model_validator(mode="before")
    @classmethod
    def _previsao_sempre_validada(cls, dados):
        # Sem o campo no corpo, poe None explicito: assim o validador abaixo roda e
        # devolve a mensagem da regra, apontando o campo previsao_conclusao.
        if isinstance(dados, dict) and "previsao_conclusao" not in dados:
            dados = {**dados, "previsao_conclusao": None}
        return dados

    @field_validator("previsao_conclusao")
    @classmethod
    def _previsao_obrigatoria(cls, v):
        if v is None:
            raise PydanticCustomError(
                "previsao_obrigatoria", "previsao_conclusao é obrigatória: todo card nasce com data."
            )
        return v

    @field_validator("chave", mode="before")
    @classmethod
    def _chave_limpa(cls, v):
        if v is None:
            return None
        if not isinstance(v, str):
            raise PydanticCustomError("chave_invalida", "chave deve ser texto (até 200 caracteres).")
        return v.strip() or None


# Campos que nao podem virar NULL numa edicao (colunas NOT NULL do banco).
CAMPOS_OBRIGATORIOS_EDICAO = ("titulo", "agencia", "cliente", "prioridade")


class AtividadeEditar(BaseModel):
    """Edicao parcial: so os campos enviados sao alterados.

    Mandar null em titulo/agencia/cliente/prioridade e erro 422 (nunca 500).
    descricao/prompt com null viram texto vazio. Datas com null ou "" limpam o campo.
    """
    titulo: Optional[str] = Field(default=None, min_length=1, max_length=300)
    descricao: Optional[str] = Field(default=None, max_length=MAX_TEXTO_LONGO)
    prompt: Optional[str] = Field(default=None, max_length=MAX_TEXTO_LONGO)
    prompt_resumo: Optional[str] = Field(default=None, max_length=MAX_TEXTO_LONGO)
    prompt_goal: Optional[str] = Field(default=None, max_length=MAX_TEXTO_LONGO)
    prompt_modelos: Optional[str] = Field(default=None, max_length=MAX_TEXTO_LONGO)
    agencia: Optional[Agencia] = None
    cliente: Optional[str] = Field(default=None, min_length=1, max_length=200)
    prioridade: Optional[Prioridade] = None
    data_inicio: DataISO = None
    previsao_conclusao: DataISO = None
    data_conclusao: DataISO = None
    motivo_bloqueio: Optional[str] = Field(default=None, max_length=MAX_TEXTO_BLOQUEIO)
    condicao_desbloqueio: Optional[str] = Field(default=None, max_length=MAX_TEXTO_BLOQUEIO)
    data_revisao: DataISO = None
    responsavel: Optional[str] = Field(default=None, max_length=100)
    data_checkin: DataISO = None
    # v4 (R6): o `atualizado_em` que o cliente leu. Se o card mudou depois, a gravacao da 409
    # `versao_velha` e nada muda. Opcional: sem ele, vale o comportamento da v3.
    versao: Optional[str] = Field(default=None, max_length=40)

    @field_validator(*CAMPOS_OBRIGATORIOS_EDICAO, mode="before")
    @classmethod
    def _nao_nulo(cls, v, info: ValidationInfo):
        # So roda quando o campo VEIO no corpo (o default nao e validado).
        if v is None:
            raise PydanticCustomError(
                "nao_nulo", "{campo} é obrigatório e não pode ser nulo.", {"campo": info.field_name}
            )
        return v

    @field_validator("titulo", "cliente")
    @classmethod
    def _sem_espacos(cls, v, info: ValidationInfo):
        return _texto_obrigatorio(v, info.field_name)

    @field_validator("descricao", "prompt", "prompt_resumo", "prompt_goal", "prompt_modelos", mode="before")
    @classmethod
    def _texto_livre(cls, v):
        return "" if v is None else v


class MoverPayload(BaseModel):
    """Move um card de coluna (drag-and-drop) e opcionalmente reordena a coluna destino."""
    estado: EstadoColuna
    ids_coluna: Optional[List[int]] = Field(default=None, max_length=MAX_IDS_COLUNA)
    # Obrigatorios quando o destino e 'travada' (se ainda nao estiverem no card).
    motivo_bloqueio: Optional[str] = Field(default=None, max_length=MAX_TEXTO_BLOQUEIO)
    condicao_desbloqueio: Optional[str] = Field(default=None, max_length=MAX_TEXTO_BLOQUEIO)
    data_revisao: DataISO = None
    versao: Optional[str] = Field(default=None, max_length=40)
    # Aceito e ignorado (clientes antigos): não existe forma de furar o teto de execução.
    confirmar_wip: bool = False
    # Troca atômica: entra este card em execução e o card `trocar_com` sai para `destino_do_outro`.
    # Com destino_do_outro = "travada", os 3 campos de bloqueio acima valem para o card que sai.
    trocar_com: Optional[int] = None
    versao_outro: Optional[str] = Field(default=None, max_length=40)
    destino_do_outro: Optional[Literal["priorizada", "travada", "finalizada", "banco"]] = None
    # Desfazer do front: se a vaga de execução já foi ocupada, o card volta para Priorizadas.
    desfazer: bool = False


class ReordenarPayload(BaseModel):
    """Reordena os cards dentro de uma mesma coluna."""
    estado: EstadoColuna
    ids: List[int] = Field(max_length=MAX_IDS_COLUNA)


class FocoPayload(BaseModel):
    # Um trecho contínuo do relógio, do início até a pausa ou conclusão.
    chave: str = Field(min_length=8, max_length=80, pattern=r"^[A-Za-z0-9_-]+$")
    inicio_ms: int = Field(ge=1000000000000, le=4102444800000)
    segundos: int = Field(ge=1, le=5400)


class SalvarPayload(BaseModel):
    """v4 (B10): edita e, se pedido, move o card numa transacao so (o Salvar do drawer).

    Se a edicao ou o movimento falhar (versao velha, teto de execucao, bloqueio), nada muda.
    """
    campos: AtividadeEditar = Field(default_factory=AtividadeEditar)
    versao: Optional[str] = Field(default=None, max_length=40)
    mover: Optional[MoverPayload] = None
    comentario: Optional[str] = Field(default=None, max_length=MAX_COMENTARIO)
    chave_comentario: Optional[str] = Field(default=None, min_length=8, max_length=80, pattern=r"^[A-Za-z0-9_-]+$")


class DelegarPayload(BaseModel):
    """Delega um card: sai do quadro e vai para a aba Delegadas."""
    responsavel: str = Field(min_length=1, max_length=60)
    data_checkin: DataISO = None


class DevolverPayload(BaseModel):
    """Traz uma delegada de volta para o quadro."""
    estado: Literal["banco", "priorizada"] = "banco"


class LotePayload(BaseModel):
    """Acao em lote sobre varios cards (ate 200 ids)."""
    ids: List[int]
    acao: AcaoLote
    # Obrigatoria (e so usada) quando acao = 'reagendar'.
    data: DataISO = None
    # Obrigatorio (e so usado) quando acao = 'mover'.
    estado: Optional[EstadoColuna] = None

    @field_validator("ids")
    @classmethod
    def _limite_ids(cls, v: List[int]):
        if not v:
            raise PydanticCustomError("lote_vazio", "Informe ao menos um id em ids.")
        if len(v) > MAX_IDS_LOTE:
            raise PydanticCustomError(
                "lote_grande", "Máximo de {maximo} ids por lote.", {"maximo": MAX_IDS_LOTE}
            )
        # Remove repetidos preservando a ordem.
        return list(dict.fromkeys(v))

    @model_validator(mode="after")
    def _campos_da_acao(self):
        if self.acao == "reagendar" and not self.data:
            raise PydanticCustomError("data_obrigatoria", "Para reagendar, informe a data (AAAA-MM-DD).")
        if self.acao == "mover" and not self.estado:
            raise PydanticCustomError("estado_obrigatorio", "Para mover em lote, informe o estado de destino.")
        return self


class RecorrenciaCriar(BaseModel):
    """Marca uma atividade como recorrente. A regra nasce dos dados atuais do card."""
    cadencia: Cadencia
    # Obrigatorio (e so usado) quando a cadencia e 'custom'.
    intervalo_dias: Optional[int] = Field(default=None, ge=1, le=365)
    # Data da primeira ocorrencia futura; se omitida, cai em hoje + cadencia.
    proxima_geracao: DataISO = None


class ComentarioCriar(BaseModel):
    chave: Optional[str] = Field(default=None, min_length=8, max_length=80, pattern=r"^[A-Za-z0-9_-]+$")
    texto: str = Field(min_length=1, max_length=MAX_COMENTARIO)

    @field_validator("texto")
    @classmethod
    def _sem_espacos(cls, v, info: ValidationInfo):
        return _texto_obrigatorio(v, info.field_name)


class CobrancaCriar(BaseModel):
    chave: str = Field(min_length=1, max_length=100, pattern=r"^[A-Za-z0-9_-]+$")


class ClienteCriar(BaseModel):
    """Cadastro manual de cliente/projeto pelo quadro (nao mexe no master)."""
    nome: str = Field(min_length=1, max_length=200)
    agencia: Agencia


class TriagemTarefa(BaseModel):
    """Uma candidata de reuniao que o Dono marcou para aprovar na triagem."""
    texto: str = Field(min_length=1, max_length=300)
    agencia: Agencia = config.ESPACO_PADRAO
    prioridade: Prioridade = "P3"
    projeto: Optional[str] = Field(default=None, max_length=200)
    previsao: DataISO = None
    # Se preenchido, a tarefa ja nasce delegada para essa pessoa (aba Delegadas),
    # em vez de cair no Banco para o Dono fazer.
    delegar_para: Optional[str] = None
    acao_id: Optional[str] = None
    revisao: Optional[str] = None
    confirmar_duplicata: bool = False
    responsavel: Optional[str] = Field(default=None, max_length=100)


class TriagemAprovar(BaseModel):
    titulo_reuniao: str = ""
    tarefas: List[TriagemTarefa]
    recibo_id: Optional[str] = Field(default=None, max_length=100)


class TriagemDescartar(BaseModel):
    revisao: str = Field(min_length=1, max_length=100)
    motivo: str = Field(min_length=1, max_length=500)


class TriagemContexto(BaseModel):
    agencia: Optional[Agencia] = None
    cliente: Optional[str] = Field(default=None, max_length=200)
    titulo: Optional[str] = Field(default=None, max_length=300)


class TriagemDescarteLoteItem(BaseModel):
    acao_id: str = Field(min_length=1, max_length=120)
    revisao: str = Field(min_length=1, max_length=100)


class TriagemDescarteLote(BaseModel):
    itens: List[TriagemDescarteLoteItem]
    motivo: str = Field(default="Descartada na revisão da Triagem.", max_length=500)
    motivo_codigo: str = Field(default="lote", max_length=60)


class TriagemLimpar(BaseModel):
    assinatura: str = Field(min_length=1, max_length=100)


class TriagemAdiar(BaseModel):
    acao_ids: List[str]
    ate: DataISO = None


class TriagemReabrir(BaseModel):
    acao_ids: List[str]


class TriagemAcaoManual(BaseModel):
    texto: str = Field(min_length=4, max_length=300)
    trecho: str = Field(min_length=1, max_length=4000)
    documento_id: Optional[str] = Field(default=None, max_length=120)
    responsavel: Optional[str] = Field(default=None, max_length=100)
    previsao: DataISO = None
    extrator: str = Field(default="manual", max_length=40)


class LoginReq(BaseModel):
    usuario: str = Field(max_length=200)
    senha: str = Field(max_length=500)
    manter: bool = False
