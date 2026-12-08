"""Limite de falhas de autenticacao por IP (em memoria, um processo so).

Regra: 5 falhas em 15 minutos bloqueiam o IP ate a janela de 15 minutos passar,
contada a partir da 5a falha. Vale para o /api/login e para Basic/Bearer
invalidos. Enquanto bloqueado, NENHUMA tentativa com credencial e avaliada (nem a
correta), senao o bloqueio nao serviria contra forca bruta. Sessao por cookie
valida continua funcionando: ela nao e tentativa de senha.

O IP vem de `request.client.host`. Em producao o uvicorn roda atras do Caddy com
`--proxy-headers --forwarded-allow-ips=127.0.0.1`, entao esse host ja e o IP real
do cliente; nao lemos X-Forwarded-For na mao (seria forjavel).

Estado em memoria: reiniciar o servico zera os contadores (aceitavel para app de
1 usuario com 1 worker).
"""
import threading
import time
from collections import deque
from typing import Callable, Deque, Dict

from . import config


class Limitador:
    def __init__(
        self,
        max_falhas: int = config.LIMITE_FALHAS_AUTH,
        janela_seg: int = config.JANELA_FALHAS_SEG,
        relogio: Callable[[], float] = time.monotonic,
    ):
        self.max_falhas = max_falhas
        self.janela_seg = janela_seg
        self.relogio = relogio
        self._falhas: Dict[str, Deque[float]] = {}
        self._bloqueado_ate: Dict[str, float] = {}
        self._trava = threading.Lock()

    def _podar(self, ip: str, agora: float) -> None:
        fila = self._falhas.get(ip)
        if fila is not None:
            while fila and fila[0] <= agora - self.janela_seg:
                fila.popleft()
            if not fila:
                del self._falhas[ip]
        ate = self._bloqueado_ate.get(ip)
        if ate is not None and ate <= agora:
            del self._bloqueado_ate[ip]

    def bloqueio_restante(self, ip: str) -> int:
        """Segundos que faltam para o IP poder tentar de novo (0 = liberado)."""
        with self._trava:
            agora = self.relogio()
            self._podar(ip, agora)
            ate = self._bloqueado_ate.get(ip)
            return max(1, int(round(ate - agora))) if ate is not None else 0

    def registrar_falha(self, ip: str) -> None:
        with self._trava:
            agora = self.relogio()
            self._podar(ip, agora)
            fila = self._falhas.setdefault(ip, deque())
            fila.append(agora)
            if len(fila) >= self.max_falhas:
                self._bloqueado_ate[ip] = agora + self.janela_seg
                del self._falhas[ip]
            # Trava de memoria: muitos IPs distintos nao crescem o dict para sempre.
            if len(self._falhas) > 10000:
                for chave in list(self._falhas):
                    self._podar(chave, agora)

    def registrar_sucesso(self, ip: str) -> None:
        with self._trava:
            self._falhas.pop(ip, None)

    def resetar(self) -> None:
        with self._trava:
            self._falhas.clear()
            self._bloqueado_ate.clear()


limitador = Limitador()


def mensagem_bloqueio(segundos: int) -> str:
    minutos = max(1, -(-int(segundos) // 60))
    unidade = "minuto" if minutos == 1 else "minutos"
    return f"Muitas tentativas. Tente de novo em {minutos} {unidade}."
