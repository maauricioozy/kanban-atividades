"""Resposta JSON padrao do app: UTF-8 com acentos crus (ensure_ascii=False)."""
import json

from starlette.responses import JSONResponse


class JSONUtf8(JSONResponse):
    """Respostas JSON com acentos crus (ensure_ascii=False) em UTF-8."""

    media_type = "application/json; charset=utf-8"

    def render(self, content) -> bytes:
        return json.dumps(content, ensure_ascii=False, allow_nan=False).encode("utf-8")


def erro(codigo: str, mensagem: str, status: int, **extra) -> JSONUtf8:
    """Corpo de erro unico do app: {"erro": <codigo>, "mensagem": <texto PT-BR>, ...}."""
    return JSONUtf8({"erro": codigo, "mensagem": mensagem, **extra}, status_code=status)
