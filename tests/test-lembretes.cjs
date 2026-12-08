'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { spawnSync } = require('node:child_process');
const root = path.join(__dirname, '..');
const zones = ['America/Sao_Paulo', 'UTC', 'America/New_York', 'Pacific/Kiritimati'];
if (!process.argv.includes('--zone')) {
  const results = zones.map(zone => {
    const r = spawnSync(process.execPath, [__filename, '--zone'], {
      env: { ...process.env, TZ: zone }, encoding: 'utf8'
    });
    if (r.status !== 0) throw new Error(zone + '\n' + r.stdout + r.stderr);
    return JSON.parse(r.stdout);
  });
  console.log(JSON.stringify({ passed: results.reduce((n, r) => n + r.passed, 0), zones: results }, null, 2));
  process.exit(0);
}
let instant = '2026-10-01T12:00:00';
class Clock extends Date {
  constructor(...args) { super(...(args.length ? args : [instant])); }
  static now() { return new Date(instant).getTime(); }
}
function node() {
  return {
    children: [], classList: { toggle() {} },
    appendChild(child) { this.children.push(child); return child; },
    addEventListener(name, fn) { this[name] = fn; },
    setAttribute() {},
    set textContent(text) { this.text = text; this.children = []; },
    get textContent() { return this.text; }
  };
}
const dom = new Map();
const document = {
  documentElement: { dataset: { espacos: '{"atlas":"Atlas","pessoal":"Pessoal"}', dono: "dono" } },
  readyState: 'loading', addEventListener() {},
  getElementById(id) { if (!dom.has(id)) dom.set(id, node()); return dom.get(id); },
  createElement: node, createTextNode(text) { return { textContent: text }; },
  querySelectorAll() { return []; }
};
// R8: static/app.js virou a entrada de módulos nativos. Para o vm (script clássico), junta os
// módulos na ordem dos imports da entrada, sem as linhas de import e sem a palavra export.
function fonte(file) {
  const txt = fs.readFileSync(file, 'utf8');
  const mods = Array.from(txt.matchAll(/^import \* as \w+ from "(\.\/js\/[\w-]+\.js)";$/gm), m => m[1]);
  if (!mods.length) return txt;
  return '"use strict";\n' + mods.map(rel => fs.readFileSync(path.join(path.dirname(file), rel), 'utf8')
    .replace(/^import\s[^;]*;[ \t]*$/gm, '').replace(/^export\s+/gm, '')).join('\n');
}
function load(file) {
  const context = vm.createContext({
    Date: Clock, document,
    window: { matchMedia: () => ({ matches: false }), location: { origin: 'http://localhost' } },
    location: { protocol: 'http:', host: 'localhost' },
    localStorage: { setItem() {}, getItem() { return null; } }
  });
  vm.runInContext(fonte(file), context, { filename: file });
  const api = vm.runInContext('({ estado, bancoAgendado, aplicarFiltros, hojeISO, atualizarResumo, lerFiltros })', context);
  api.context = context;
  return api;
}
const app = load(path.join(root, 'static/app.js'));
const original = load(path.join(root, 'tests/fixtures/app-lembretes-antes.js'));
let passed = 0;
function test(name, fn) { fn(); passed++; }
const card = (date, agencia = 'pessoal', estado = 'banco') => ({
  id: date || 'sem-data', titulo: 'Lembrete Nira', cliente: 'Lunaris', prioridade: 'P2',
  previsao_conclusao: date, agencia, estado
});
const reset = (extra = {}) => Object.assign(app.estado.filtros, {
  busca: '', ocultas: [], cliente: '', prioridade: '', esconderConcluidas: false,
  semana: false, atrasadas: false, agendadas: false, ...extra
});
const ids = (list, include) => Array.from(app.aplicarFiltros(list, include), a => a.id);
const calendars = [
  ['2026-10-01', '2026-09-30', '2026-10-02', '2026-10-08', '2026-10-09', '2026-12-01'],
  ['2026-10-28', '2026-10-27', '2026-10-29', '2026-11-04', '2026-11-05', '2027-01-01'],
  ['2026-12-28', '2026-12-27', '2026-12-29', '2027-01-04', '2027-01-05', '2027-03-01'],
  ['2028-02-25', '2028-02-24', '2028-02-26', '2028-03-03', '2028-03-04', '2028-06-01'],
  ['2026-03-07', '2026-03-06', '2026-03-08', '2026-03-14', '2026-03-15', '2026-06-01'],
  ['2026-10-31', '2026-10-30', '2026-11-01', '2026-11-07', '2026-11-08', '2027-01-01']
];
for (const [today, overdue, tomorrow, day7, day8, months] of calendars) {
  for (const [date, hidden] of [[overdue, false], [today, false], [tomorrow, false], [day7, false], [day8, true], [months, true], [null, false], ['', false]]) {
    test(today + '/' + date, () => assert.equal(app.bancoAgendado(card(date), today), hidden));
  }
}
test('original reproduz bug amanhã; patch corrige', () => {
  assert.equal(original.bancoAgendado(card('2026-10-02'), '2026-10-01'), true);
  assert.equal(app.bancoAgendado(card('2026-10-02'), '2026-10-01'), false);
});
const list = ['2026-09-30', '2026-10-01', '2026-10-02', '2026-10-08', '2026-10-09', '2026-12-01', null].map(date => card(date));
const before = JSON.stringify(list);
reset();
test('padrão inclui vencidos/semdata/amanhã/+7', () => assert.deepEqual(ids(list), ['2026-09-30', '2026-10-01', '2026-10-02', '2026-10-08', 'sem-data']));
test('mostrar futuros e inclusão interna', () => {
  reset({ agendadas: true }); assert.deepEqual(ids(list), list.map(a => a.id));
  reset(); assert.deepEqual(ids(list, true), list.map(a => a.id));
});
for (const agencia of ['atlas', 'boreal', 'pessoal']) {
  test('mesmo horizonte no quadro ' + agencia, () => {
    reset(); assert.deepEqual(ids(list.map(a => ({ ...a, agencia }))), ['2026-09-30', '2026-10-01', '2026-10-02', '2026-10-08', 'sem-data']);
  });
  for (const mode of [{}, { agendadas: true }, { busca: 'NIRA' }]) {
    test('isolamento ' + agencia + JSON.stringify(mode), () => {
      reset({ ...mode, ocultas: [agencia] });
      assert.deepEqual(ids([card('2026-10-02', agencia), card('2026-12-01', agencia)]), []);
    });
  }
}
test('busca título e cliente acha futuro distante', () => {
  reset({ busca: ' NIRA ' }); assert.deepEqual(ids(list), list.map(a => a.id));
  reset({ busca: 'lunaris' }); assert.deepEqual(ids(list), list.map(a => a.id));
  reset({ busca: 'inexistente' }); assert.deepEqual(ids(list), []);
});
test('cliente, prioridade, finalizadas e atrasadas preservados', () => {
  reset({ agendadas: true, cliente: 'Outro' }); assert.deepEqual(ids(list), []);
  reset({ agendadas: true, prioridade: 'P1' }); assert.deepEqual(ids(list), []);
  reset({ esconderConcluidas: true }); assert.deepEqual(ids([card('2026-10-09', 'pessoal', 'finalizada')]), []);
  reset({ atrasadas: true }); assert.deepEqual(ids([card('2026-09-30'), card('2026-09-30', 'pessoal', 'priorizada')]), ['2026-09-30']);
});
test('filtro domingo continua distinto de horizonte móvel', () => {
  reset({ semana: true }); assert.deepEqual(ids(list), ['2026-09-30', '2026-10-01', '2026-10-02']);
});
for (const state of ['priorizada', 'em_execucao', 'travada', 'finalizada', 'delegada', 'arquivada']) {
  test('outro estado ' + state, () => assert.equal(app.bancoAgendado(card('2027-01-01', 'pessoal', state), '2026-10-01'), false));
}
test('contador e tooltip consideram só após +7', () => {
  reset(); app.estado.atividades = list; app.atualizarResumo();
  const summary = document.getElementById('resumo-fluxo');
  const texto = () => summary.children.map(n => n.textContent).join(' · ');
  assert.match(texto(), /5 no Banco/);
  const button = summary.children.find(n => (n.className || '').split(' ').includes('resumo-link'));
  assert.equal(button.textContent, '2 agendados'); assert.match(button.title, /após 7 dias/);
  reset({ agendadas: true }); app.atualizarResumo();
  assert.match(texto(), /7 no Banco/);
  assert.match(summary.children.find(n => (n.className || '').includes('resumo-link')).title, /^Esconder.*após 7 dias$/);
});
test('checkbox conectado ao filtro', () => {
  for (const id of ['filtro-busca', 'filtro-cliente', 'filtro-prioridade']) document.getElementById(id).value = '';
  document.getElementById('filtro-agendadas').checked = true; app.lerFiltros();
  assert.equal(app.estado.filtros.agendadas, true); assert.deepEqual(ids(list), list.map(a => a.id));
  document.getElementById('filtro-agendadas').checked = false; app.lerFiltros();
  assert.equal(ids(list).length, 5);
});
test('não altera datas/estados/cards', () => assert.equal(JSON.stringify(list), before));
test('hoje local e fallback, próximo da meia-noite UTC', () => {
  instant = '2026-10-02T01:30:00Z';
  const expected = { 'America/Sao_Paulo': '2026-10-01', 'UTC': '2026-10-02', 'America/New_York': '2026-10-01', 'Pacific/Kiritimati': '2026-10-02' }[process.env.TZ];
  assert.equal(app.hojeISO(), expected);
  const day7 = expected === '2026-10-01' ? '2026-10-08' : '2026-10-09';
  const day8 = expected === '2026-10-01' ? '2026-10-09' : '2026-10-10';
  assert.equal(app.bancoAgendado(card(day7)), false); assert.equal(app.bancoAgendado(card(day8)), true);
  instant = '2026-10-01T12:00:00';
});
test('horizonte avança na virada do dia local', () => {
  reset(); instant = '2026-10-01T23:59:00';
  assert.deepEqual(ids([card('2026-10-09')]), []);
  instant = '2026-10-02T00:01:00';
  assert.deepEqual(ids([card('2026-10-09')]), ['2026-10-09']);
  instant = '2026-10-01T12:00:00';
});
test('HTML preserva id e invalida cache do JS', () => {
  const html = fs.readFileSync(path.join(root, 'static/index.html'), 'utf8');
  const versao = html.match(/app\.js\?v=(\d+)/);
  assert.ok(versao && Number(versao[1]) >= 21, 'Cache do JS deve incluir a correção dos lembretes');
  assert.match(html, /id="filtro-agendadas"[^>]*\/?> <span>Mostrar também lembretes do Banco após 7 dias<\/span>/);
});
console.log(JSON.stringify({ zone: process.env.TZ, passed }));
