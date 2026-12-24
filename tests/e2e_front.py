"""Teste de ponta a ponta da tela contra uma instância LOCAL (nunca produção).

Uso: python tests/e2e_front.py http://127.0.0.1:8078 <pasta_prints>
A instância precisa rodar com KANBAN_DEV_TRUST_LOCAL=1 e um banco de teste (cópia).
Imprime uma linha por verificação (OK ou FALHA) e sai com código 1 se algo falhar.
"""
import json
import sys
import time
from datetime import date, timedelta
from pathlib import Path

from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8078"
PRINTS = Path(sys.argv[2] if len(sys.argv) > 2 else "shots-front")
PRINTS.mkdir(parents=True, exist_ok=True)
falhas = []
TITULO = "Teste E2E %d (apagar)" % int(time.time())


def ok(cond, nome, detalhe=""):
    print(("OK    " if cond else "FALHA ") + nome + (("  [" + str(detalhe) + "]") if detalhe else ""))
    if not cond:
        falhas.append(nome)


def esperar(p, ms=500):
    p.wait_for_timeout(ms)


def acabamento(p, onde):
    """Nada encosta na borda da linha e o texto fica no meio dos botões que mostram "enviando"."""
    r = p.evaluate("""() => {
      const cx = (e) => e.getBoundingClientRect(), visivel = (e) => cx(e).width > 0;
      const linhas = [...document.querySelectorAll('.hpainel--exec .hlinha')].filter(visivel);
      const rotulos = [...document.querySelectorAll('[data-mk-submit] > .mk-submit__label')].filter(visivel);
      const folga = (l) => { const c = [...l.children].filter(visivel).map(cx), f = cx(l);
        return Math.min(...c.map((x) => x.left - f.left), ...c.map((x) => f.right - x.right)); };
      const desvio = (t) => { const a = cx(t), b = cx(t.parentElement); return Math.abs(a.left + a.right - b.left - b.right) / 2; };
      return { linhas: linhas.length, folga: Math.round(Math.min(99, ...linhas.map(folga))),
               botoes: rotulos.map((t) => t.textContent), desvio: Math.round(Math.max(0, ...rotulos.map(desvio))) }; }""")
    ok(r["folga"] >= 8 and r["desvio"] <= 1, "margem das linhas e texto no meio do botão, " + onde, r)
    return r


def rodar():
    with sync_playwright() as pw:
        b = pw.chromium.launch(channel="msedge", headless=True)
        ctx = b.new_context(viewport={"width": 1440, "height": 900})
        ctx.add_init_script("try { localStorage.setItem('kanban-layout', 'completo'); } catch (e) {}")
        p = ctx.new_page()
        erros = []
        p.on("console", lambda m: erros.append(m.text) if m.type == "error" else None)
        p.on("pageerror", lambda e: erros.append("pageerror: " + str(e)))
        p.goto(BASE + "/")
        p.wait_for_selector(".coluna", timeout=15000)
        esperar(p, 800)
        p.screenshot(path=str(PRINTS / "quadro-claro.png"))

        m = p.evaluate("""() => ({sw: document.documentElement.scrollWidth, vw: innerWidth,
            colunas: document.querySelectorAll('.coluna').length, cards: document.querySelectorAll('.card').length,
            tema: document.documentElement.dataset.theme})""")
        ok(m["sw"] <= m["vw"], "sem rolagem horizontal na página (1440)", m)
        ok(m["colunas"] == 5, "5 colunas", m["colunas"])
        ok(m["cards"] > 0, "cards renderizados", m["cards"])
        ok(m["tema"] == "light", "tema claro como padrão")

        # O limite conta mesmo com o espaço oculto
        wip_antes = p.inner_text(".coluna--em_execucao .coluna__contador")
        p.click("#frentes-quadro summary")
        p.click('#filtro-agencias [data-agencia="atlas"]')
        esperar(p, 400)
        wip_depois = p.inner_text(".coluna--em_execucao .coluna__contador")
        ok(wip_antes == wip_depois, "contador do limite ignora filtro", (wip_antes, wip_depois))
        p.click('#filtro-agencias [data-agencia="atlas"]')
        esperar(p, 300)

        # Faixa do Banco e revisão em lote
        faixa = p.is_visible("#faixa-banco")
        ok(True, "faixa do Banco " + ("visível" if faixa else "oculta (sem vencidos)"))
        if faixa:
            p.click("#btn-revisar-banco")
            esperar(p, 500)
            ok(p.is_visible("#dlg-revisar"), "diálogo Revisar abre")
            linhas = p.locator("#revisar-lista .rev-linha").count()
            ok(linhas > 0, "lista de vencidos no Revisar", linhas)
            p.screenshot(path=str(PRINTS / "revisar.png"))
            if linhas:
                p.locator("#revisar-lista .rev-linha input").first.check()
                esperar(p, 200)
                ok(p.is_enabled("#btn-lote-reagendar"), "botão Reagendar habilita com seleção")
                p.select_option("#revisar-quando", "14")
                p.click("#btn-lote-reagendar")
                esperar(p, 1600)
                depois = p.locator("#revisar-lista .rev-linha").count()
                ok(depois == linhas - 1, "reagendar em lote tira o card da lista", (linhas, depois))
            p.click("#btn-revisar-fechar")
            esperar(p, 300)

        # Abrir card pelo teclado e ver o drawer
        p.locator(".coluna--priorizada .card, .coluna--banco .card").first.focus()
        p.keyboard.press("Enter")
        p.wait_for_selector("#dlg-card[open]", timeout=5000)
        esperar(p, 600)
        ok(p.is_visible("#f-previsao"), "prazo visível na primeira tela do drawer")
        acabamento(p, "cartão aberto")
        box = p.locator("#f-previsao").bounding_box()
        ok(box and box["y"] < 900, "prazo acima da dobra", box and round(box["y"]))
        ok(p.is_hidden("#menu-acoes"), "menu Mais ações fechado")
        p.click("#btn-mais-acoes")
        ok(p.is_visible("#menu-acoes"), "menu Mais ações abre")
        p.screenshot(path=str(PRINTS / "drawer.png"))
        p.keyboard.press("Escape")
        esperar(p, 200)
        p.click('#timeline-aba [data-aba="historico"]')
        esperar(p, 800)
        ok(p.locator("#timeline-lista").inner_text().strip() != "", "aba Histórico carrega")
        p.click("[data-fechar] >> nth=0")
        esperar(p, 300)

        # Nova atividade: exige data; cria; vai para a lixeira; restaura
        p.keyboard.press("n")
        p.wait_for_selector("#dlg-card[open]", timeout=5000)
        p.fill("#f-titulo", TITULO)
        p.click("#btn-salvar")
        esperar(p, 400)
        ok(p.is_visible("#drawer-erro"), "salvar sem data mostra erro dentro do drawer", p.inner_text("#drawer-erro") if p.is_visible("#drawer-erro") else "")
        # Lembrete do Banco só sai do quadro depois de 7 dias: +10 dias fica agendado.
        p.fill("#f-previsao", (date.today() + timedelta(days=10)).isoformat())
        p.select_option("#f-agencia", "pessoal")
        p.click("#btn-salvar")
        p.wait_for_function("!document.getElementById('dlg-card').open", timeout=8000)
        esperar(p, 900)
        card = p.locator(".card", has_text=TITULO)
        # Banco com lembrete daqui a mais de 7 dias fica fora do quadro até a data, com aviso no toast.
        ok(card.count() == 0, "card do Banco com data futura fica agendado (fora do quadro)")
        ok("Fica fora do quadro" in p.locator("#toasts").inner_text(), "toast avisa que o card foi agendado")
        p.click("#btn-filtros")
        p.click("#resumo-fluxo .resumo-link")
        esperar(p, 400)
        ok(card.count() == 1, "card criado aparece no quadro (pelo atalho agendados)")
        card.first.click()
        p.wait_for_selector("#dlg-card[open]", timeout=5000)
        esperar(p, 400)
        p.click("#btn-mais-acoes")
        p.click("#btn-excluir-atividade")
        p.wait_for_selector("#dlg-confirma[open]")
        p.click("#confirma-sim")
        esperar(p, 1200)
        ok(p.locator(".card", has_text=TITULO).count() == 0, "mover para a lixeira tira do quadro")
        p.click("#btn-arquivadas")
        esperar(p, 800)
        p.click('#arq-aba [data-aba="lixeira"]')
        esperar(p, 900)
        linha = p.locator(".arq-linha", has_text=TITULO)
        ok(linha.count() == 1, "card aparece na lixeira")
        p.screenshot(path=str(PRINTS / "lixeira.png"))
        if linha.count():
            linha.first.locator("button", has_text="Restaurar").click()
            esperar(p, 1000)
            ok(p.locator(".arq-linha", has_text=TITULO).count() == 0, "restaurar tira da lixeira")

        # Demais visões
        for visao, sel in [("hoje", "#hoje-grade .hpainel"), ("delegadas", "#lista-delegadas"), ("recorrencias", "#lista-recorrencias"),
                           ("metricas", "#met-conteudo .met-panel"), ("triagem", "#lista-triagem")]:
            p.click('#nav-visoes [data-visao="%s"]' % visao)
            esperar(p, 1200)
            ok(p.locator(sel).count() > 0, "visão " + visao + " carrega")
            if visao == "hoje":
                r = acabamento(p, "tela Hoje no computador")
                ok(r["linhas"] > 0 and "Cobrei" in r["botoes"], "a tela Hoje do teste tem linha e botão para medir", r)
            p.screenshot(path=str(PRINTS / ("%s.png" % visao)), full_page=True)
        pad = p.evaluate("getComputedStyle(document.getElementById('visao-recorrencias')).paddingLeft")
        ok(pad not in ("0px", ""), "Recorrências com margem", pad)
        p.click('#nav-visoes [data-visao="board"]')
        esperar(p, 800)

        # Busca pelo atalho /
        p.keyboard.press("/")
        esperar(p, 200)
        ok(p.evaluate("document.activeElement.id") == "filtro-busca", "atalho / foca a busca")
        p.keyboard.press("Escape")

        # Filtros
        p.click("#btn-filtros")
        ok(p.is_visible("#filtros-conteudo"), "popover de filtros abre")
        p.check("#filtro-esconder-concluidas")
        esperar(p, 300)
        ok(p.is_visible("#filtros-conteudo"), "popover continua aberto ao mudar filtro")
        p.uncheck("#filtro-esconder-concluidas")
        p.keyboard.press("Escape")

        # Tema escuro, pelo menu de conta
        p.click("#btn-conta")
        p.click("#btn-tema")
        esperar(p, 300)
        p.screenshot(path=str(PRINTS / "quadro-escuro.png"))
        ok(p.evaluate("document.documentElement.dataset.theme") == "dark", "alterna para escuro")
        p.click("#btn-conta")
        p.click("#btn-tema")

        ok(not erros, "console sem erros", erros[:3])
        ctx.close()

        # Celular
        ctx = b.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        ctx.add_init_script("try { localStorage.setItem('kanban-layout', 'completo'); } catch (e) {}")
        p = ctx.new_page()
        p.goto(BASE + "/")
        p.wait_for_selector(".coluna.is-movel", timeout=15000)
        esperar(p, 800)
        m = p.evaluate("({sw: document.documentElement.scrollWidth, vw: innerWidth})")
        ok(p.locator(".board .coluna:visible").count() == 1, "celular mostra uma coluna por vez")
        p.click('#col-abas [data-estado="priorizada"]')
        ok(p.is_visible(".coluna--priorizada") and not p.is_visible(".coluna--em_execucao"), "aba troca a coluna no celular")
        ok(m["sw"] <= m["vw"], "celular sem rolagem horizontal", m)
        p.screenshot(path=str(PRINTS / "mobile.png"))
        p.evaluate("irPara('hoje')")
        esperar(p, 1200)
        acabamento(p, "tela Hoje no celular")
        p.screenshot(path=str(PRINTS / "mobile-hoje.png"))
        p.click("#btn-mais")
        esperar(p, 400)
        ok(p.is_visible('#nav-visoes [data-visao="recorrencias"]'), "Mais dá acesso a Recorrências no celular")
        p.screenshot(path=str(PRINTS / "mobile-mais.png"))
        p.click('#nav-visoes [data-visao="arquivadas"]')
        esperar(p, 900)
        ok(p.is_visible("#visao-arquivadas"), "Arquivadas abre no celular")
        ctx.close()
        b.close()


if __name__ == "__main__":
    rodar()
    print(json.dumps({"falhas": falhas}, ensure_ascii=False))
    sys.exit(1 if falhas else 0)
