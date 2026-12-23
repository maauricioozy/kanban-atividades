"""Autenticacao do app (o Caddy so faz TLS e repassa).

Tres formas de entrar, cada uma com o seu autor no historico dos cards:
- cookie de sessao da tela de login  -> autor "dono";
- Basic Auth (scripts antigos)        -> autor "basic";
- Bearer token de agente (tokens_api) -> autor "token:<nome>".

A senha vem de KANBAN_PASSWORD. Sem ela, Basic e login sao sempre negados
(fail-closed), para nunca subir um quadro aberto por engano. Comparacoes em tempo
constante sobre BYTES UTF-8 (usuario ou senha com acento nao pode dar 500).
"""
import base64
import binascii
import re
import secrets
from typing import Optional, Tuple

from starlette.requests import Request
from starlette.responses import Response

from . import config, tokens
from .limitador import mensagem_bloqueio
from .respostas import erro

# Rotas liberadas sem login: monitoramento, a tela de login e o que ela carrega.
ROTAS_PUBLICAS = {
    "/health",
    "/login",
    "/api/login",
    "/static/interface.css",
    "/static/tokens.css",
    "/static/favicon.svg",
    "/static/login.css",
}

METODOS_ESCRITA = {"POST", "PUT", "PATCH", "DELETE"}
CABECALHO_APP = "x-kanban"


def _iguais(a: str, b: str) -> bool:
    return secrets.compare_digest(a.encode("utf-8"), b.encode("utf-8"))


def credenciais_ok(usuario: str, senha: str) -> bool:
    """Confere usuario e senha contra o .env. Fail-closed sem senha configurada."""
    senha_config = config.senha()
    if not senha_config:
        return False
    # Avalia os dois lados sempre (sem curto-circuito) para nao vazar tempo.
    usuario_ok = _iguais(usuario or "", config.usuario())
    senha_ok = _iguais(senha or "", senha_config)
    return usuario_ok and senha_ok


def ip_cliente(request: Request) -> str:
    # Atras do Caddy, o uvicorn (--proxy-headers) ja coloca o IP real aqui.
    return request.client.host if request.client else "desconhecido"


def eh_loopback(request: Request) -> bool:
    return ip_cliente(request) in ("127.0.0.1", "::1", "localhost")


def acesso_local(request: Request) -> bool:
    """Pedido feito neste computador, pela tela do app ou por um programa do dono.

    Uma página de outro site aberta no navegador também chega por 127.0.0.1. O que a
    denuncia é o nome no Host, a Origin e o Sec-Fetch-Site, que ela não controla.
    """
    host = request.headers.get("host", "")
    if not eh_loopback(request) or not re.fullmatch(r"(127\.0\.0\.1|localhost|\[::1\])(:\d+)?", host):
        return False
    origem = request.headers.get("origin")
    if origem and origem != f"{request.url.scheme}://{host}":
        return False
    if request.headers.get("sec-fetch-site", "none") in ("none", "same-origin"):
        return True
    # Link de outro site que só abre a página do quadro.
    return request.method == "GET" and request.headers.get("sec-fetch-mode") == "navigate"


def separar_authorization(header: Optional[str]) -> Tuple[str, str]:
    """('basic'|'bearer'|'', valor). Esquema sem diferenciar maiusculas."""
    if not header:
        return "", ""
    esquema, _, valor = header.strip().partition(" ")
    esquema = esquema.lower()
    if esquema not in ("basic", "bearer"):
        return "", ""
    return esquema, valor.strip()


def _autenticar_basic(valor: str) -> Optional[str]:
    try:
        decodificado = base64.b64decode(valor, validate=True).decode("utf-8")
    except (binascii.Error, ValueError, UnicodeDecodeError):
        return None
    usuario, sep, senha = decodificado.partition(":")
    if not sep:
        return None
    return "basic" if credenciais_ok(usuario, senha) else None


def autenticar_header(esquema: str, valor: str) -> Optional[str]:
    """Autor da requisicao (basic ou token:<nome>) ou None se a credencial nao vale."""
    if esquema == "basic":
        return _autenticar_basic(valor)
    if esquema == "bearer":
        nome = tokens.validar_bearer(valor)
        return f"token:{nome}" if nome else None
    return None


# --- respostas de erro --------------------------------------------------------
def resposta_401() -> Response:
    # Sem WWW-Authenticate de proposito: nao queremos o popup nativo do navegador.
    # A navegacao nao autenticada e levada para a tela de login; a API responde 401.
    return erro("nao_autorizado", "Login necessário.", 401)


def resposta_429(segundos: int) -> Response:
    resp = erro("muitas_tentativas", mensagem_bloqueio(segundos), 429)
    resp.headers["Retry-After"] = str(int(segundos))
    return resp


def resposta_403_csrf() -> Response:
    return erro("csrf", "Requisição sem o cabeçalho do app.", 403)
