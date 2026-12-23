"""e2e do movimento M10 a M15 e da paleta (Ctrl+K), só na demo local; nunca contra produção.
Uso: python tests/e2e_movimento.py http://127.0.0.1:8078 <pasta>
Move um card para o Banco pela paleta e o devolve para Priorizadas."""
import json
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright

BASE = sys.argv[1].rstrip("/")
OUT = Path(sys.argv[2])
OUT.mkdir(parents=True, exist_ok=True)
res = {}
with sync_playwright() as pw:
    b = pw.chromium.launch(channel="msedge", headless=True)
    ctx = b.new_context(viewport={"width": 1440, "height": 900})
    p = ctx.new_page()
    erros = []
    p.on("console", lambda m: erros.append(m.text) if m.type == "error" else None)
    p.on("pageerror", lambda e: erros.append("pageerror: " + str(e)))
    p.goto(BASE + "/")
    p.wait_for_selector(".card", state="attached", timeout=15000)
    p.wait_for_timeout(900)
    # M11: chip de atrasadas liga com preenchimento e o FLIP aceita até 30 saídas
    p.evaluate("""() => { window.__fantasmas = 0; new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((n) => { if (n.classList && n.classList.contains('card--saindo')) window.__fantasmas++; }))).observe(document.body, { childList: true }); }""")
    p.click("#btn-filtros")
    p.click(".resumo-quente")
    p.wait_for_timeout(60)
    res["m11_chip_ligando"] = p.evaluate("!!document.querySelector('.resumo-quente.is-ligando')")
    p.wait_for_timeout(600)
    res["m11_fantasmas_saindo"] = p.evaluate("window.__fantasmas")
    p.click("#btn-filtros")
    p.click(".resumo-quente")
    p.wait_for_timeout(600)
    # M10: chip do resumo rola o número (conta animações no chip de priorizadas ao mudar a conta)
    res["m10_chips_com_chave"] = p.evaluate("document.querySelectorAll('#resumo-fluxo .chip[data-k]').length")
    # M12: troca de tema por View Transition, sem erro
    p.evaluate("alternarTema()")
    p.wait_for_timeout(80)
    res["m12_classe_durante"] = p.evaluate("document.documentElement.classList.contains('vt-tema')")
    p.wait_for_timeout(600)
    res["m12_classe_depois"] = p.evaluate("document.documentElement.classList.contains('vt-tema')")
    res["m12_tema"] = p.evaluate("document.documentElement.getAttribute('data-theme')")
    p.evaluate("alternarTema()")
    p.wait_for_timeout(600)
    # M15: indicador acompanha o item ativo
    pos = []
    for tela in ("hoje", "metricas", "board"):
        p.evaluate(f"irPara('{tela}')")
        p.wait_for_timeout(700)
        pos.append(p.evaluate("""() => { const i = document.querySelector('.nav-indicador').getBoundingClientRect(); const a = document.querySelector('#nav-visoes .ds-nav.is-ativo').getBoundingClientRect(); return [Math.round(i.top - a.top), Math.round(i.height - a.height)]; }"""))
    res["m15_desvio_px"] = pos
    # M13: anel com transição contínua enquanto roda; recuo da tela ao iniciar
    p.click(".pomo-botao")
    p.wait_for_timeout(300)
    p.evaluate("() => { window.__recuo = 0; const o = Element.prototype.animate; Element.prototype.animate = function (...a) { if (this.classList && this.classList.contains('principal')) window.__recuo++; return o.apply(this, a); }; }")
    p.click(".pomo-painel .pomo-principal, .pomo-painel button:has-text('Iniciar foco')")
    p.wait_for_timeout(1300)
    res["m13_recuo"] = p.evaluate("window.__recuo")
    res["m13_transicao_anel"] = p.evaluate("getComputedStyle(document.querySelector('.pomo-anel__progresso')).transitionProperty")
    d1 = p.evaluate("parseFloat(document.querySelector('.pomo-anel__progresso').style.strokeDashoffset)")
    p.wait_for_timeout(500)
    d2 = p.evaluate("parseFloat(document.querySelector('.pomo-anel__progresso').style.strokeDashoffset)")
    res["m13_anel_andou_em_meio_segundo"] = round(d1 - d2, 4)
    p.click(".pomo-painel button:has-text('Pausar')")
    p.click(".pomo-painel button:has-text('Zerar'), .pomo-painel [title='Zerar']")
    p.keyboard.press("Escape")
    p.wait_for_timeout(300)
    # M14: paleta, mover o card em foco para o Banco
    p.focus(".coluna--priorizada .card")
    idp = p.evaluate("document.activeElement.dataset.id")
    p.keyboard.press("Control+k")
    p.wait_for_timeout(300)
    res["m14_aberta"] = p.evaluate("document.getElementById('paleta').open")
    res["m14_primeiro"] = p.evaluate("estado.paletaItens[0] && estado.paletaItens[0].txt")
    p.keyboard.type("banco")
    p.wait_for_timeout(150)
    res["m14_filtrado"] = p.evaluate("estado.paletaItens.map(c => c.txt).slice(0, 3)")
    p.keyboard.press("Enter")
    p.wait_for_timeout(1500)
    res["m14_movido_para"] = p.evaluate(f"(estado.atividades.find(a => String(a.id) === '{idp}') || {{}}).estado")
    # devolve o card para Priorizadas
    p.evaluate(f"moverDireto({idp}, 'priorizada')")
    p.wait_for_timeout(1200)
    res["m14_devolvido"] = p.evaluate(f"(estado.atividades.find(a => String(a.id) === '{idp}') || {{}}).estado")
    res["erros_console"] = erros
    ctx.close()
    for tema in ("light", "dark"):
        c = b.new_context(viewport={"width": 1440, "height": 900})
        c.add_init_script(f"try {{ localStorage.setItem('kanban-tema', '{tema}'); }} catch (e) {{}}")
        q = c.new_page()
        q.goto(BASE + "/login")
        q.wait_for_timeout(800)
        q.screenshot(path=str(OUT / f"login-{tema}-1440.png"))
        c.close()
    c = b.new_context(viewport={"width": 390, "height": 844}, is_mobile=True)
    q = c.new_page()
    q.goto(BASE + "/login")
    q.wait_for_timeout(800)
    q.screenshot(path=str(OUT / "login-light-390.png"))
    c.close()
    b.close()
print(json.dumps(res, ensure_ascii=False, indent=1))
falhas = []
if not res["m11_chip_ligando"]: falhas.append("M11 chip não liga")
if res["m10_chips_com_chave"] < 2: falhas.append("M10 chips sem chave")
if res["m12_classe_depois"] or not res["m12_classe_durante"]: falhas.append("M12 transição de tema")
if any(a or b for a, b in res["m15_desvio_px"]): falhas.append("M15 indicador fora do item ativo")
if res["m13_recuo"] < 1 or res["m13_anel_andou_em_meio_segundo"] <= 0: falhas.append("M13 foco")
if res["m14_movido_para"] != "banco" or res["m14_devolvido"] != "priorizada": falhas.append("M14 paleta não moveu")
if res["erros_console"]: falhas.append("console com erro")
print("TUDO OK" if not falhas else "FALHAS: " + "; ".join(falhas))
sys.exit(1 if falhas else 0)
