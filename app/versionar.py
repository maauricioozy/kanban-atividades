"""Versão dos estáticos pelo conteúdo (R7 do plano v4).

O HTML servido troca cada `/static/<arquivo>` (com ou sem `?v=`) por `?v=<hash do arquivo>`.
Assim o navegador guarda o arquivo para sempre e baixa de novo assim que ele muda, sem
número trocado à mão. O resultado fica em memória até algum arquivo citado mudar de data.
"""
import hashlib
import re
from pathlib import Path

_REF = re.compile(r'((?:src|href)=")(/static/([^"?#]+))(?:\?v=[^"#]*)?(")')
_cache = {}


def _assinatura(pasta: Path, nome: str, refs):
    itens = [(nome, (pasta / nome).stat().st_mtime_ns)]
    for r in refs:
        arq = pasta / r
        itens.append((r, arq.stat().st_mtime_ns if arq.is_file() else None))
    return tuple(itens)


def _hash(arq: Path) -> str:
    return hashlib.sha256(arq.read_bytes()).hexdigest()[:12]


def html(pasta: Path, nome: str) -> str:
    pasta = Path(pasta)
    guardado = _cache.get((str(pasta), nome))
    if guardado:
        try:
            if _assinatura(pasta, nome, guardado[1]) == guardado[0]:
                return guardado[2]
        except OSError:
            pass
    texto = (pasta / nome).read_text(encoding="utf-8")
    refs = sorted({m.group(3) for m in _REF.finditer(texto)})

    def trocar(m):
        arq = pasta / m.group(3)
        if not arq.is_file():
            return m.group(0)
        return m.group(1) + m.group(2) + "?v=" + _hash(arq) + m.group(4)

    pronto = _REF.sub(trocar, texto)
    _cache[(str(pasta), nome)] = (_assinatura(pasta, nome, refs), refs, pronto)
    return pronto
