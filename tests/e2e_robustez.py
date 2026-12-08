"""E2E da etapa 5 (robustez) contra uma instância LOCAL com banco demo (nunca produção).

Uso: python tests/e2e_robustez.py http://127.0.0.1:8078 <pasta_prints>
Precisa de KANBAN_DEV_TRUST_LOCAL=1 e KANBAN_PASSWORD de teste (o demo usa demo-local).
Confere: recusa do servidor, rede caída e volta, sessão expirada com login por cima,
duas abas acompanhando em até 20 s, e os atalhos 1 a 7, ?, E, M e C.
Cada card mexido volta para onde estava. Sai com código 1 se algo falhar.
"""
import json
import os
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8078"
PRINTS = Path(sys.argv[2] if len(sys.argv) > 2 else "shots-robustez")
PRINTS.mkdir(parents=True, exist_ok=True)
SENHA_TESTE = os.environ.get("KANBAN_E2E_SENHA", "demo-local")
falhas = []


def ok(cond, nome, detalhe=""):
    print(("OK    " if cond else "FALHA ") + nome + (("  [" + str(detalhe) + "]") if detalhe else ""))
    if not cond:
        falhas.append(nome)


def estado_de(p, ident):
    return p.evaluate(f"(estado.atividades.find(a => a.id === {ident}) || {{}}).estado")


def esperar_estado(p, ident, alvo, ms=8000):
    try:
        p.wait_for_function(f"(estado.atividades.find(a => a.id === {ident}) || {{}}).estado === '{alvo}'", timeout=ms)
        return True
    except Exception:
        return False


def devolver(p, ident, origem):
    p.evaluate(f"moverDireto({ident}, '{origem}')")
    esperar_estado(p, ident, origem)


def abrir(ctx):
    p = ctx.new_page()
    p.goto(BASE + "/")
    p.wait_for_selector(".card", state="attached", timeout=15000)
    p.wait_for_function("estado.carregado === true", timeout=15000)
    p.wait_for_timeout(500)
    return p


def rodar():
    with sync_playwright() as pw:
        b = pw.chromium.launch(channel="msedge", headless=True)
        ctx = b.new_context(viewport={"width": 1440, "height": 900})
        p = abrir(ctx)
        erros = []
        p.on("pageerror", lambda e: erros.append("pageerror: " + str(e)))

        alvo = p.evaluate("(estado.atividades.find(a => a.estado === 'priorizada') || {}).id")
        ok(bool(alvo), "há card em Priorizadas no demo", alvo)
        if not alvo:
            return

        # 1. Atalhos de navegação e folha
        p.locator("body").focus()
        p.keyboard.press("2")
        p.wait_for_timeout(500)
        ok(p.evaluate("estado.modo") == "hoje", "tecla 2 vai para Hoje")
        p.keyboard.press("6")
        p.wait_for_timeout(500)
        ok(p.evaluate("estado.modo") == "metricas", "tecla 6 vai para Métricas")
        p.keyboard.press("1")
        p.wait_for_timeout(700)
        ok(p.evaluate("estado.modo") == "board", "tecla 1 volta ao Quadro")
        p.keyboard.press("?")
        p.wait_for_timeout(200)
        ok(p.is_visible("#pop-atalhos"), "? abre a folha de atalhos")
        ok("Concluir o card focado" in p.inner_text("#pop-atalhos"), "folha lista os atalhos novos")
        p.screenshot(path=str(PRINTS / "atalhos.png"))
        p.keyboard.press("Escape")
        p.wait_for_timeout(200)
        ok(p.is_hidden("#pop-atalhos"), "Esc fecha a folha")

        sel = f'.card[data-id="{alvo}"]'
        p.focus(sel)
        p.keyboard.press("m")
        p.wait_for_timeout(300)
        ok(p.evaluate("document.getElementById('paleta') && document.getElementById('paleta').open"), "M abre a paleta no card")
        ok(all("Mover #" + str(alvo) in i for i in p.evaluate("estado.paletaItens.map(c => c.txt)")) and p.evaluate("estado.paletaItens.length") > 0,
           "paleta já filtrada em mover este card", p.evaluate("estado.paletaItens.map(c => c.txt)"))
        p.keyboard.press("Escape")
        p.wait_for_timeout(300)
        p.focus(sel)
        p.keyboard.press("e")
        p.wait_for_selector("#dlg-card[open]", timeout=5000)
        ok(True, "E abre o card focado")
        p.evaluate("document.getElementById('dlg-card').close()")
        p.wait_for_timeout(400)

        # 2. Recusa do servidor: o card volta e o motivo aparece
        def recusar(route):
            if route.request.method == "PATCH":
                route.fulfill(status=409, content_type="application/json",
                              body=json.dumps({"erro": "versao", "mensagem": "Outra pessoa mexeu neste card. Recarreguei a versão atual."}))
            else:
                route.continue_()
        p.route("**/api/atividades/*/mover", recusar)
        p.focus(sel)
        p.keyboard.press("c")
        p.wait_for_timeout(1500)
        ok(estado_de(p, alvo) == "priorizada", "recusa 409: o card fica onde estava", estado_de(p, alvo))
        ok("Outra pessoa mexeu" in p.inner_text("#toasts"), "recusa 409: o motivo do servidor aparece no aviso")
        p.unroute("**/api/atividades/*/mover")
        p.wait_for_timeout(300)

        # 3. Rede caída: faixa, espera e nova tentativa quando volta
        ctx.set_offline(True)
        p.wait_for_timeout(300)
        p.focus(sel)
        p.keyboard.press("c")
        p.wait_for_timeout(1200)
        ok(p.is_visible("#faixa-rede"), "sem rede: a faixa aparece")
        cor = p.evaluate("getComputedStyle(document.getElementById('faixa-rede')).backgroundColor")
        p.screenshot(path=str(PRINTS / "sem-conexao.png"))
        ok(estado_de(p, alvo) == "priorizada", "sem rede: nada foi gravado ainda")
        ctx.set_offline(False)
        voltou = esperar_estado(p, alvo, "finalizada", 15000)
        ok(voltou, "rede de volta: o movimento é refeito sozinho")
        p.wait_for_timeout(500)
        ok(p.is_hidden("#faixa-rede"), "rede de volta: a faixa some")
        ok("Conexão de volta" in p.inner_text("#toasts"), "rede de volta: aviso de conexão")
        ok(cor not in ("rgb(255, 0, 0)",), "faixa sem vermelho", cor)
        devolver(p, alvo, "priorizada")
        ok(estado_de(p, alvo) == "priorizada", "card devolvido para Priorizadas")

        # 4. Sessão expirada: login por cima, sem perder o que estava sendo digitado
        outro = p.evaluate(f"(estado.atividades.find(a => a.estado === 'priorizada' && a.id !== {alvo}) || estado.atividades.find(a => a.estado === 'banco') || {{}}).id")
        origem_outro = estado_de(p, outro)
        destino_outro = "banco" if origem_outro != "banco" else "priorizada"
        p.evaluate(f"abrirEdicao({alvo})")
        p.wait_for_selector("#dlg-card[open]", timeout=5000)
        p.wait_for_timeout(500)
        rascunho = "Rascunho que não pode sumir"
        p.fill("#f-titulo", rascunho)
        vezes = {"n": 0}

        def expirar(route):
            if route.request.method == "PATCH" and vezes["n"] == 0:
                vezes["n"] += 1
                route.fulfill(status=401, content_type="application/json", body='{"erro":"nao_autenticado"}')
            else:
                route.continue_()
        p.route("**/api/atividades/*/mover", expirar)
        p.evaluate(f"moverDireto({outro}, '{destino_outro}')")
        p.wait_for_selector("#dlg-sessao[open]", timeout=5000)
        ok(True, "401: o login abre por cima da tela")
        ok(p.url.startswith(BASE + "/") and "/login" not in p.url, "401: a página não foi trocada", p.url)
        p.screenshot(path=str(PRINTS / "sessao-expirada.png"))
        p.keyboard.press("Escape")
        p.wait_for_timeout(200)
        ok(p.evaluate("document.getElementById('dlg-sessao').open"), "Esc não fecha o login (o pedido segue pendente)")
        p.fill("#s-usuario", "dono")
        p.fill("#s-senha", "senha-errada")
        p.click("#btn-sessao")
        p.wait_for_timeout(800)
        ok(p.is_visible("#sessao-erro"), "senha errada mostra o erro dentro do login", p.inner_text("#sessao-erro") if p.is_visible("#sessao-erro") else "")
        p.fill("#s-senha", SENHA_TESTE)
        p.click("#btn-sessao")
        p.wait_for_function("!document.getElementById('dlg-sessao').open", timeout=8000)
        ok(esperar_estado(p, outro, destino_outro), "depois de entrar, o pedido que falhou é refeito")
        ok(p.evaluate("document.getElementById('dlg-card').open"), "o card aberto continua aberto")
        ok(p.input_value("#f-titulo") == rascunho, "o texto digitado continua no campo")
        p.unroute("**/api/atividades/*/mover")
        p.evaluate("document.getElementById('dlg-card').close()")
        p.wait_for_timeout(400)
        devolver(p, outro, origem_outro)
        ok(estado_de(p, outro) == origem_outro, "segundo card devolvido")

        # 5. Duas abas: a outra acompanha em até 20 s
        q = abrir(ctx)
        inicio = q.evaluate("Date.now()")
        p.evaluate(f"moverDireto({alvo}, 'banco')")
        esperar_estado(p, alvo, "banco")
        seguiu = esperar_estado(q, alvo, "banco", 25000)
        demora = (q.evaluate("Date.now()") - inicio) / 1000
        ok(seguiu, "a segunda aba mostra o movimento sem recarregar", f"{demora:.1f} s")
        ok(demora <= 22, "em até 20 s (mais a folga do teste)", f"{demora:.1f} s")
        devolver(p, alvo, "priorizada")
        q.close()

        ok(not erros, "sem erro de página", erros[:3])
        ctx.close()
        b.close()


if __name__ == "__main__":
    rodar()
    print("\n%d falha(s)" % len(falhas))
    sys.exit(1 if falhas else 0)
