"""E2E da trava de 3 em execução (v4, Fase 1) contra instância LOCAL (nunca produção).

Uso: python tests/e2e_trava.py http://127.0.0.1:8078 <pasta_prints>
Precisa de KANBAN_DEV_TRUST_LOCAL=1 e banco demo. Cria cards próprios, devolve os cards
que já estavam em execução ao fim e sai com código 1 se algo falhar.
"""
import json
import sys
import time
import urllib.request
from datetime import date, timedelta
from pathlib import Path

from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8078"
PRINTS = Path(sys.argv[2] if len(sys.argv) > 2 else "shots-trava")
PRINTS.mkdir(parents=True, exist_ok=True)
assert BASE.startswith("http://127.0.0.1") or BASE.startswith("http://localhost"), "só instância local"
falhas = []
SUF = str(int(time.time()))[-5:]
PRAZO = (date.today() + timedelta(days=5)).isoformat()


def ok(cond, nome, detalhe=""):
    print(("OK    " if cond else "FALHA ") + nome + (("  [" + str(detalhe) + "]") if detalhe else ""))
    if not cond:
        falhas.append(nome)


def api(metodo, caminho, corpo=None):
    dados = json.dumps(corpo).encode() if corpo is not None else None
    req = urllib.request.Request(BASE + caminho, data=dados, method=metodo, headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, json.loads(r.read() or b"null")
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"null")


def criar(titulo, estado="priorizada"):
    s, c = api("POST", "/api/atividades", {"titulo": titulo, "agencia": "pessoal", "cliente": "interno",
                                           "previsao_conclusao": PRAZO, "prioridade": "P2", "estado": estado})
    assert s == 201, (s, c)
    return c


def estado_de(i):
    return api("GET", f"/api/atividades/{i}")[1]["estado"]


def arrastar(p, card_sel, destino_sel):
    card = p.locator(card_sel).first
    card.scroll_into_view_if_needed()
    b = card.bounding_box()
    alvo = p.locator(destino_sel).bounding_box()
    p.mouse.move(b["x"] + 40, b["y"] + 18)
    p.mouse.down()
    p.mouse.move(b["x"] + 60, b["y"] + 38, steps=5)
    p.wait_for_function("() => estado.arrastando")
    p.mouse.move(alvo["x"] + alvo["width"] / 2, alvo["y"] + 60, steps=15)
    p.wait_for_timeout(200)  # o Sortable precisa de um instante sobre o alvo antes de soltar
    p.mouse.up()


def rodar():
    _, abertos = api("GET", "/api/atividades?estado=em_execucao")
    antigos = [a["id"] for a in abertos]
    for i in antigos:
        api("PATCH", f"/api/atividades/{i}/mover", {"estado": "priorizada"})
    ocupa = [criar(f"Ocupa {k} E2E {SUF}", "banco")["id"] for k in range(3)]
    for i in ocupa:
        assert api("PATCH", f"/api/atividades/{i}/mover", {"estado": "em_execucao"})[0] == 200
    quer = criar(f"Quer entrar E2E {SUF}")["id"]
    try:
        with sync_playwright() as pw:
            b = pw.chromium.launch(channel="msedge", headless=True)
            ctx = b.new_context(viewport={"width": 1440, "height": 900})
            p = ctx.new_page()
            erros = []
            p.on("console", lambda m: erros.append(m.text) if m.type == "error" else None)
            p.on("pageerror", lambda e: erros.append("pageerror: " + str(e)))
            p.goto(BASE + "/")
            p.wait_for_selector(".coluna--em_execucao", timeout=15000)
            p.wait_for_timeout(700)

            cont = p.inner_text(".coluna--em_execucao .coluna__contador")
            ok(cont == "3 de 3", "contador mostra 3 de 3", cont)
            ok(p.locator(".coluna--em_execucao.is-cheia").count() == 1, "coluna cheia marcada")
            p.screenshot(path=str(PRINTS / "trava-quadro-cheio.png"))

            sel = f'.card[data-id="{quer}"]'
            # 1) Arraste para a coluna cheia abre a troca; Esc cancela e devolve o card.
            arrastar(p, sel, ".coluna--em_execucao .coluna__corpo")
            p.wait_for_selector("#dlg-troca[open]", timeout=4000)
            itens = p.locator("#troca-lista .troca-item").count()
            ok(itens == 3, "diálogo lista os 3 que ocupam", itens)
            ok("Qual destes sai" in p.inner_text("#troca-sub"), "pergunta quem sai")
            p.screenshot(path=str(PRINTS / "trava-dialogo-troca.png"))
            p.keyboard.press("Escape")
            p.wait_for_timeout(600)
            ok(not p.is_visible("#dlg-troca"), "Esc fecha o diálogo")
            ok(p.locator(f'.coluna--priorizada {sel}').count() == 1, "card voltou para Priorizadas na tela")
            ok(estado_de(quer) == "priorizada", "servidor não mudou nada", estado_de(quer))

            # 2) Arraste e troca: o segundo ocupante sai para o Banco.
            arrastar(p, sel, ".coluna--em_execucao .coluna__corpo")
            p.wait_for_selector("#dlg-troca[open]", timeout=4000)
            linha = p.locator("#troca-lista .troca-item").nth(1)
            linha.locator("select").select_option("banco")
            p.click("#form-troca button[type=submit]")
            p.wait_for_timeout(1500)
            ok(estado_de(quer) == "em_execucao", "card entrou em execução", estado_de(quer))
            ok(estado_de(ocupa[1]) == "banco", "o escolhido saiu para o Banco", estado_de(ocupa[1]))
            cont = p.inner_text(".coluna--em_execucao .coluna__contador")
            ok(cont == "3 de 3", "contador segue 3 de 3 depois da troca", cont)
            comentarios = api("GET", f"/api/atividades/{ocupa[1]}")[1].get("comentarios", [])
            ok(any("dar a vaga" in c["texto"] for c in comentarios), "comentário automático no card que saiu")

            # 3) Drawer: mudar a etapa para Em execução cheia pergunta a troca; cancelar não grava nada.
            p.evaluate(f"abrirEdicao({ocupa[1]})")
            p.wait_for_selector("#dlg-card[open]", timeout=4000)
            p.fill("#f-titulo", f"Ocupa 1 editado E2E {SUF}")
            p.select_option("#f-estado", "em_execucao")
            p.click("#btn-salvar")
            p.wait_for_selector("#dlg-troca[open]", timeout=4000)
            p.click("#btn-troca-cancela")
            p.wait_for_timeout(600)
            card = api("GET", f"/api/atividades/{ocupa[1]}")[1]
            ok(card["estado"] == "banco" and "editado" not in card["titulo"], "cancelar a troca no drawer não grava nada", (card["estado"], card["titulo"]))
            ok("Nada foi salvo" in p.inner_text("#dlg-card"), "drawer explica que nada foi salvo")
            p.screenshot(path=str(PRINTS / "trava-drawer-cancelado.png"))

            # 4) Duas abas: outra aba muda o card; o Salvar desta avisa e mantém o que foi digitado.
            api("PUT", f"/api/atividades/{ocupa[1]}", {"prioridade": "P1"})
            p.select_option("#f-estado", "banco")
            p.click("#btn-salvar")
            p.wait_for_timeout(900)
            txt = p.inner_text("#dlg-card")
            ok("mudou em outra aba" in txt, "versão velha é avisada no drawer")
            ok("Atualizei aqui: Prioridade" in txt, "campo que só a outra aba mudou é atualizado no drawer")
            ok(p.input_value("#f-titulo").endswith(f"editado E2E {SUF}"), "o que foi digitado continua no drawer")
            p.screenshot(path=str(PRINTS / "trava-duas-abas.png"))
            p.click("#btn-salvar")
            p.wait_for_timeout(1500)
            card = api("GET", f"/api/atividades/{ocupa[1]}")[1]
            ok(card["titulo"].endswith(f"editado E2E {SUF}") and card["prioridade"] == "P1",
               "segundo Salvar grava o título sem desfazer a prioridade da outra aba", (card["titulo"], card["prioridade"]))

            # 5) Hoje mostra a lotação.
            if p.is_visible("#dlg-card"):
                p.keyboard.press("Escape")
            p.evaluate("abrirHoje()")
            p.wait_for_timeout(1200)
            if p.locator("#hoje-resumo").count():
                r = p.inner_text("#hoje-resumo")
                ok("3 de 3 em execução, cheia" in r, "Hoje mostra 3 de 3 em execução, cheia", r[:80])
                p.screenshot(path=str(PRINTS / "trava-hoje.png"))
            else:
                ok(False, "tela Hoje abriu")

            # 6) Celular: diálogo cabe em 390 px.
            m = ctx.new_page()
            m.set_viewport_size({"width": 390, "height": 844})
            m.goto(BASE + "/")
            m.wait_for_function("() => typeof estado !== 'undefined' && estado.atividades && estado.atividades.length > 0", timeout=15000)
            m.evaluate("() => { escolherTroca('Card de teste', {atual: 3, limite: 3, ocupantes: ocupantesLocais(-1)}); }")
            m.wait_for_selector("#dlg-troca[open]", timeout=4000)
            larg = m.evaluate("() => ({sw: document.documentElement.scrollWidth, d: document.querySelector('#dlg-troca').getBoundingClientRect().width})")
            ok(larg["d"] <= 390 and larg["sw"] <= 390, "diálogo de troca cabe em 390 px", larg)
            m.screenshot(path=str(PRINTS / "trava-dialogo-390.png"))
            m.keyboard.press("Escape")

            # O navegador loga toda resposta 409 como "Failed to load resource"; aqui as 409 são as recusas
            # esperadas do teste (wip e versão velha). Qualquer outro erro reprova.
            erros = [e for e in erros if "status of 409" not in e]
            ok(not erros, "console sem erro além das 409 esperadas", erros[:3])
            b.close()
    finally:
        for i in ocupa + [quer]:
            api("DELETE", f"/api/atividades/{i}")
        for i in antigos:
            api("PATCH", f"/api/atividades/{i}/mover", {"estado": "em_execucao"})


rodar()
print("\n" + ("TUDO OK" if not falhas else "FALHAS: " + ", ".join(falhas)))
sys.exit(1 if falhas else 0)
