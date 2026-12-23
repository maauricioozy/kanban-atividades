"""R9: o render do quadro é incremental. Roda contra uma instância LOCAL (nunca produção).

Uso: python tests/e2e_render.py http://127.0.0.1:8079 <pasta_prints>
A instância precisa rodar com KANBAN_DEV_TRUST_LOCAL=1 e um banco de teste (cópia).

Marca cada nó de card (e cada coluna e Sortable) com uma propriedade JS e prova que:
- render() sem mudança nenhuma não troca nó nenhum;
- depois de mover um card (moverDireto, que passa pelo servidor), os cards que não mudaram
  são os mesmos objetos do DOM e o card movido aparece na coluna nova;
- depois de uma edição feita no servidor (PUT direto na API) e recarga, o card editado mostra
  o título novo e os outros continuam sendo os mesmos nós;
- ligar e desligar um filtro não recria os cards que nunca saíram da tela;
- o Sortable de cada coluna é o mesmo do começo ao fim.
Desfaz o que mudou no banco de teste no fim. Sai com código 1 se algo falhar.
"""
import json
import sys
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

BASE = (sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8079").rstrip("/")
PRINTS = Path(sys.argv[2] if len(sys.argv) > 2 else "shots-render")
PRINTS.mkdir(parents=True, exist_ok=True)
falhas = []


def ok(cond, nome, detalhe=""):
    print(("OK    " if cond else "FALHA ") + nome + (("  [" + str(detalhe) + "]") if detalhe else ""))
    if not cond:
        falhas.append(nome)


MARCAR = """() => {
  const ids = [];
  document.querySelectorAll('#board .card[data-id]').forEach((c) => { c.__marcaR9 = c.dataset.id; ids.push(c.dataset.id); });
  document.querySelectorAll('#board .coluna__corpo[data-estado]').forEach((c) => {
    c.__marcaR9 = c.dataset.estado;
    if (c._sortable) c._sortable.__marcaR9 = c.dataset.estado;
  });
  return ids;
}"""

CONFERIR = """(ignorar) => {
  const pular = new Set((ignorar || []).map(String));
  const r = { iguais: 0, trocados: [], novos: [], corposTrocados: 0, sortablesTrocados: 0, sortables: estado.sortables.length };
  document.querySelectorAll('#board .card[data-id]').forEach((c) => {
    if (pular.has(c.dataset.id)) return;
    if (c.__marcaR9 === c.dataset.id) r.iguais++;
    else if (c.__marcaR9) r.trocados.push(c.dataset.id);
    else r.novos.push(c.dataset.id);
  });
  document.querySelectorAll('#board .coluna__corpo[data-estado]').forEach((c) => {
    if (c.__marcaR9 !== c.dataset.estado) r.corposTrocados++;
    if (!c._sortable || c._sortable.__marcaR9 !== c.dataset.estado) r.sortablesTrocados++;
  });
  return r;
}"""


def esperar_fila(p):
    p.evaluate("async () => { await (estado.fila || Promise.resolve()); }")
    p.wait_for_timeout(400)
    p.evaluate("async () => { await (estado.fila || Promise.resolve()); }")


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
        p.wait_for_selector("#board .card[data-id]", timeout=15000)
        p.wait_for_function("() => estado.carregado", timeout=15000)
        p.wait_for_timeout(600)
        n_colunas = p.evaluate("() => document.querySelectorAll('#board .coluna__corpo[data-estado]').length")

        # 1) render() sem mudança: nada é recriado.
        ids = p.evaluate(MARCAR)
        t = p.evaluate("() => { const t0 = performance.now(); render(); return performance.now() - t0; }")
        r = p.evaluate(CONFERIR, [])
        ok(len(ids) > 5 and r["iguais"] == len(ids) and not r["trocados"] and not r["novos"],
           "render() sem mudança mantém todos os nós", {"cards": len(ids), **r, "ms": round(t, 1)})
        ok(r["corposTrocados"] == 0 and r["sortablesTrocados"] == 0 and r["sortables"] == n_colunas,
           "colunas e Sortables preservados no render()", r)

        # 2) Mover um card pelo servidor: só ele muda de lugar.
        alvo = p.evaluate("""() => {
          // Um card que continua visível no Banco (sem lembrete futuro, que o filtro esconde).
          const a = estado.atividades.filter((x) => x.estado === 'priorizada')
            .find((x) => document.querySelector('#board .card[data-id="' + x.id + '"]')
              && aplicarFiltros([Object.assign({}, x, { estado: 'banco' })]).length === 1);
          return a ? { id: a.id, titulo: a.titulo } : null;
        }""")
        ok(bool(alvo), "há card em Priorizadas para mover", alvo)
        if alvo:
          aid = alvo["id"]
          try:
            ids = p.evaluate(MARCAR)
            p.evaluate("(id) => moverDireto(id, 'banco')", aid)
            p.wait_for_selector('.coluna__corpo[data-estado="banco"] .card[data-id="%d"]' % aid, state="attached", timeout=8000)
            esperar_fila(p)
            r = p.evaluate(CONFERIR, [aid])
            ok(not r["trocados"] and not r["novos"] and r["iguais"] == len(ids) - 1,
               "depois de mover, os outros cards são os mesmos nós", {**r, "antes": len(ids)})
            movido = p.evaluate("""(id) => { const c = document.querySelector('#board .card[data-id="' + id + '"]');
              return { coluna: c.closest('.coluna__corpo').dataset.estado, mesmo: c.__marcaR9 === String(id),
                       copias: document.querySelectorAll('#board .card[data-id="' + id + '"]').length,
                       dado: estado.atividades.find((x) => x.id === id).estado }; }""", aid)
            ok(movido["coluna"] == "banco" and movido["dado"] == "banco" and movido["copias"] == 1,
               "o card movido aparece só no Banco", movido)
            ok(r["corposTrocados"] == 0 and r["sortablesTrocados"] == 0 and r["sortables"] == n_colunas,
               "Sortables preservados depois de mover", r)
            p.screenshot(path=str(PRINTS / "render-depois-de-mover.png"))

            # 3) Edição no servidor (fora da tela) e recarga: o card mostra o dado novo.
            ids = p.evaluate(MARCAR)
            novo = alvo["titulo"][:250] + " (R9 %d)" % int(time.time())
            p.evaluate("""async ([id, t]) => { await apiJSON('/api/atividades/' + id, { method: 'PUT', body: JSON.stringify({ titulo: t }) });
                         await carregarBoard(true); }""", [aid, novo])
            p.wait_for_timeout(300)
            r = p.evaluate(CONFERIR, [aid])
            ok(not r["trocados"] and not r["novos"] and r["iguais"] == len(ids) - 1,
               "depois da edição no servidor, os outros cards são os mesmos nós", {**r, "antes": len(ids)})
            ed = p.evaluate("""(id) => { const c = document.querySelector('#board .card[data-id="' + id + '"]');
              return { titulo: c.querySelector('.card__titulo').textContent, rotulo: c.getAttribute('aria-label'),
                       mesmo: c.__marcaR9 === String(id) }; }""", aid)
            ok(ed["titulo"] == novo and novo in (ed["rotulo"] or ""), "o card editado mostra o título novo", ed)
            ok(ed["mesmo"], "o card editado foi atualizado no mesmo nó (foco e posição ficam)", ed)

          finally:
            # Desfaz no banco de teste, mesmo se algo acima falhou: título e coluna de antes.
            p.evaluate("""async ([id, t]) => {
              await apiJSON('/api/atividades/' + id, { method: 'PUT', body: JSON.stringify({ titulo: t }) });
              await apiJSON('/api/atividades/' + id + '/mover', { method: 'PATCH', body: JSON.stringify({ estado: 'priorizada' }) });
              await carregarBoard(true); }""", [aid, alvo["titulo"]])
            volta = p.evaluate("(id) => estado.atividades.find((x) => x.id === id)", aid)
            ok(volta["estado"] == "priorizada" and volta["titulo"] == alvo["titulo"], "banco de teste desfeito",
               {"estado": volta["estado"]})

        # 4) Filtro liga e desliga: quem nunca saiu da tela continua o mesmo nó.
        ids = p.evaluate(MARCAR)
        p.click("#frentes-quadro summary")
        p.click('#filtro-agencias [data-agencia="atlas"]')
        p.wait_for_timeout(300)
        p.click('#filtro-agencias [data-agencia="atlas"]')
        p.wait_for_timeout(400)
        r = p.evaluate("""() => { let iguais = 0, trocados = 0;
          document.querySelectorAll('#board .card[data-id]').forEach((c) => {
            if (c.dataset.agencia === 'atlas') return;
            if (c.__marcaR9 === c.dataset.id) iguais++; else trocados++; });
          return { iguais, trocados }; }""")
        ok(r["iguais"] > 0 and r["trocados"] == 0, "filtro ida e volta não recria os cards que ficaram", r)

        # 5) Ids únicos e nenhum fantasma de saída sobrando.
        p.wait_for_timeout(400)
        fim = p.evaluate("""() => { const ids = Array.from(document.querySelectorAll('#board .card[data-id]'), (c) => c.dataset.id);
          return { total: ids.length, unicos: new Set(ids).size, fantasmas: document.querySelectorAll('.card--saindo').length,
                   esperados: aplicarFiltros(estado.atividades).filter((a) => a.estado !== 'finalizada').length,
                   naoFinal: document.querySelectorAll('#board .coluna__corpo:not([data-estado="finalizada"]) .card[data-id]').length }; }""")
        ok(fim["total"] == fim["unicos"] and fim["fantasmas"] == 0, "ids únicos e sem fantasma no fim", fim)
        ok(fim["naoFinal"] == fim["esperados"], "o quadro mostra exatamente os cards filtrados", fim)
        p.screenshot(path=str(PRINTS / "render-fim.png"))
        ok(not erros, "console sem erros", erros)
        b.close()


rodar()
print(json.dumps({"falhas": falhas}, ensure_ascii=False))
print("TUDO OK" if not falhas else "FALHAS")
sys.exit(1 if falhas else 0)
