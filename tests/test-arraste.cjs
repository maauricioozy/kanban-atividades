'use strict';
// Interface real e SortableJS real, API sintética somente em loopback.
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assets = process.env.KANBAN_TEST_ASSETS || path.join(__dirname, '..', 'static');
const appFile = process.env.KANBAN_TEST_APP || path.join(__dirname, '..', 'static', 'app.js');
const scenarios = process.argv.slice(2);
const cards = [
  { id: 1, titulo: 'Atividade de teste A', agencia: 'pessoal', estado: 'banco', prioridade: 'P2', ordem: 0 },
  { id: 2, titulo: 'Atividade de teste B', agencia: 'pessoal', estado: 'banco', prioridade: 'P2', ordem: 1 },
  { id: 3, titulo: 'Atividade de teste C', agencia: 'pessoal', estado: 'priorizada', prioridade: 'P2', ordem: 0 }
];
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const rel = url.pathname === '/' ? 'index.html' : url.pathname.replace(/^\/static\//, '');
  const file = rel === 'app.js' ? appFile : path.join(assets, rel);
  if (!path.resolve(file).startsWith(path.resolve(assets)) && file !== appFile) { res.writeHead(403); res.end(); return; }
  try { res.setHeader('Content-Type', (mime[path.extname(file)] || 'text/plain') + '; charset=UTF-8'); if (rel === 'index.html') {
      const html = fs.readFileSync(file, 'utf8').replace('CONFIG_ESPACOS', '{&quot;atlas&quot;:&quot;Atlas&quot;,&quot;pessoal&quot;:&quot;Pessoal&quot;}').replace('CONFIG_DONO', 'dono');
      res.end(html);
    } else res.end(fs.readFileSync(file)); }
  catch { res.writeHead(404); res.end(); }
});
async function inspect(page) {
  return page.evaluate(() => ({ dragging: estado.arrastando, ghost: document.querySelectorAll('.sortable-fallback').length,
    active: document.querySelectorAll('.arraste-ativo').length,
    detached: !!Sortable.dragged && !Sortable.dragged.isConnected,
    ids: Array.from(document.querySelectorAll('#board .card'), c => c.dataset.id) }));
}
async function startDrag(page, id = 1) {
  const box = await page.locator('#board .card[data-id="' + id + '"]').boundingBox();
  await page.mouse.move(box.x + 50, box.y + 22);
  await page.mouse.down();
  await page.mouse.move(box.x + 70, box.y + 42, { steps: 5 });
  await page.waitForFunction(() => estado.arrastando && !!Sortable.dragged);
}
async function dropIn(page, column) {
  const box = await page.locator('.coluna__corpo[data-estado="' + column + '"]').boundingBox();
  await page.mouse.move(box.x + 90, box.y + 55, { steps: 12 });
  await page.waitForTimeout(180);
  await page.mouse.up();
  await page.waitForTimeout(200);
}
(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  let passed = 0;
  try {
    for (const scenario of scenarios.length ? scenarios : ['response-mid-drag', 'previous-move-response', 'render-mid-drag', 'response-before-start', 'cross-column', 'rapid-sequence', 'filter-mid-drag', 'execucao-cheia', 'block-cancel', 'block-confirm', 'move-failed']) {
      const page = await browser.newPage({ viewport: { width: 1440, height: 950 } });
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      let release = null;
      let blockRead = false;
      let moves = [];
      let data = structuredClone(cards);
      if (scenario === 'execucao-cheia') {
        data.push(...[4, 5, 6].map(id => ({ ...cards[0], id, agencia: id === 4 ? 'atlas' : 'pessoal', estado: 'em_execucao' })));
      }
      await page.route('**/api/**', async route => {
        const url = new URL(route.request().url());
        let result = {};
        if (url.pathname === '/api/config') result = { estados_colunas: ['banco', 'priorizada', 'em_execucao', 'travada', 'finalizada'], wip_limit: 3 };
        else if (url.pathname === '/api/clientes') result = [];
        else if (url.pathname === '/api/versao') result = { versao: 'fixture-1' };
        else if (url.pathname === '/api/atividades') {
          if (blockRead) { blockRead = false; await new Promise(resolve => { release = resolve; }); }
          result = structuredClone(data);
        } else if (url.pathname.endsWith('/mover')) {
          const id = Number(url.pathname.split('/')[3]);
          const payload = route.request().postDataJSON();
          moves.push({ id, payload });
          if (scenario === 'move-failed') {
            await route.fulfill({ status: 500, json: { detail: 'Falha sintética de gravação' } });
            return;
          }
          data.find(a => a.id === id).estado = payload.estado;
          result = data.find(a => a.id === id);
        } else result = { itens: [], total: 0 };
        await route.fulfill({ json: result });
      });
      await page.route('https://fonts.googleapis.com/**', route => route.abort());
      await page.route('https://fonts.gstatic.com/**', route => route.abort());
      await page.goto('http://127.0.0.1:' + server.address().port);
      await page.locator('#board .card[data-id="1"]').waitFor();
      if (['response-mid-drag', 'previous-move-response', 'response-before-start', 'block-cancel', 'block-confirm', 'execucao-cheia'].includes(scenario)) {
        blockRead = true;
        if (scenario === 'previous-move-response') {
          await startDrag(page);
          await dropIn(page, 'priorizada');
        } else await page.evaluate(() => { window.pendingBoard = carregarBoard(true); });
        while (!release) await new Promise(r => setTimeout(r, 10));
        if (scenario === 'response-before-start') {
          const box = await page.locator('#board .card[data-id="1"]').boundingBox();
          await page.mouse.move(box.x + 50, box.y + 22);
          await page.mouse.down();
        } else await startDrag(page, scenario === 'previous-move-response' ? 2 : 1);
        release();
        if (scenario === 'previous-move-response') await page.waitForTimeout(150);
        else await page.evaluate(() => window.pendingBoard);
        if (scenario === 'response-before-start') {
          await page.mouse.move(440, 430, { steps: 12 });
          await page.waitForFunction(() => estado.arrastando);
        }
        const during = await inspect(page);
        if (scenario === 'block-cancel' || scenario === 'block-confirm') {
          await dropIn(page, 'travada');
          await page.locator('#dlg-bloqueio[open]').waitFor();
          if (scenario === 'block-cancel') await page.locator('#btn-bloqueio-cancela').click();
          else {
            await page.locator('#b-motivo').fill('Motivo de teste');
            await page.locator('#b-condicao').fill('Condição de teste');
            await page.locator('#b-revisao').fill('2026-10-09');
            await page.locator('#form-bloqueio button[type="submit"]').click();
          }
          await page.waitForTimeout(200);
          assert.equal(data.find(a => a.id === 1).estado, scenario === 'block-cancel' ? 'banco' : 'travada');
          assert.equal(moves.length, scenario === 'block-cancel' ? 0 : 1);
          if (scenario === 'block-confirm') assert.deepEqual(moves[0].payload.ids_coluna, [1]);
        } else if (scenario === 'execucao-cheia') {
          await dropIn(page, 'em_execucao');
          await page.locator('#dlg-troca[open]').waitFor();
          assert.equal(moves.length, 0, 'coluna cheia não pode gravar antes da escolha');
          assert.equal(await page.locator('#troca-lista .troca-item').count(), 3);
          await page.keyboard.press('Escape');
          await page.waitForTimeout(250);
          assert.equal(moves.length, 0);
          assert.equal(data.find(a => a.id === 1).estado, 'banco');
          assert.equal(await page.locator('.coluna--banco .card[data-id="1"]').count(), 1);
          assert.equal(await page.locator('.coluna--em_execucao .coluna__contador').innerText(), '3 de 3');
          assert.equal(await page.locator('.coluna--em_execucao.is-cheia').count(), 1);
          await page.evaluate(() => { estado.filtros.ocultas = ['atlas']; render(); });
          assert.equal(await page.locator('.coluna--em_execucao .coluna__contador').innerText(), '3 de 3');
          assert.equal(await page.locator('.coluna--em_execucao .card').count(), 2);
          await page.evaluate(() => { estado.filtros.ocultas = []; render(); });
        }
        await page.mouse.up();
        await page.waitForTimeout(250);
        const after = await inspect(page);
        if (scenario === 'response-mid-drag' && process.env.KANBAN_TEST_PROOF_PREFIX) {
          await page.screenshot({ path: process.env.KANBAN_TEST_PROOF_PREFIX + '.png' });
        }
        console.log(JSON.stringify({ scenario, during, after, moves, errors }));
        assert.equal(during.detached, false, 'A resposta da API removeu o card que estava sendo arrastado');
        assert.equal(during.dragging, true, 'O arraste foi encerrado sem soltar o mouse');
        assert.equal(after.ghost, 0, 'Card flutuante ficou preso depois de soltar o mouse');
        assert.equal(after.dragging, false);
        assert.equal(after.active, 0);
        assert.deepEqual(after.ids.sort(), data.map(a => String(a.id)).sort());
      } else {
        const iterations = scenario === 'rapid-sequence' ? 12 : 1;
        for (let i = 0; i < iterations; i++) {
          await startDrag(page);
          if (scenario === 'render-mid-drag') await page.evaluate(() => render());
          if (scenario === 'filter-mid-drag') {
            await page.evaluate(() => {
              document.getElementById('filtro-busca').value = 'teste B';
              document.getElementById('filtro-busca').dispatchEvent(new Event('input'));
            });
            await page.waitForTimeout(210);
          }
          if (['cross-column', 'rapid-sequence', 'move-failed'].includes(scenario)) {
            await dropIn(page, i % 2 ? 'banco' : 'priorizada');
            await page.waitForFunction(() => !estado.arrastando && !document.querySelector('.sortable-fallback'));
            assert.equal(data.find(a => a.id === 1).estado, scenario === 'move-failed' || i % 2 ? 'banco' : 'priorizada');
          } else { await page.mouse.up(); await page.waitForTimeout(250); }
          const after = await inspect(page);
          assert.equal(after.ghost, 0, scenario + ': card flutuante preso');
          assert.equal(after.dragging, false);
          assert.equal(after.active, 0);
          assert.equal(new Set(after.ids).size, after.ids.length);
          if (scenario === 'filter-mid-drag') assert.deepEqual(after.ids, ['2']);
        }
        console.log(JSON.stringify({ scenario, iterations, moves: moves.length, errors }));
        if (scenario === 'rapid-sequence') assert.equal(moves.length, iterations);
        if (scenario === 'cross-column' || scenario === 'move-failed') assert.equal(moves.length, 1);
      }
      assert.deepEqual(errors, []);
      if (scenario === 'execucao-cheia') {
        await page.locator('#btn-hoje').click();
        await page.waitForTimeout(300);
        assert.match(await page.locator('#hoje-resumo').innerText(), /3 de 3 em execução, cheia/);
        assert.equal(moves.length, 0);
        assert.deepEqual(errors, []);
      }
      passed++;
      await page.close();
    }
    console.log(JSON.stringify({ passed }));
  } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
})().catch(e => { console.error(e.message); process.exitCode = 1; });
