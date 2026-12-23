// Métricas. Módulo nativo (R8); a entrada é /static/app.js.
import { LABELS_AGENCIA, estado } from "./estado.js";
import { api, apiJSON } from "./api.js";
import { $, clienteVisivel, duracaoFoco, el, escapar, fmtData, plural } from "./util.js";
import { labelColuna } from "./regras.js";
import { mostrarVisao } from "./navegacao.js";
import { TEXTO_FALHA_REDE, avisoCalmo, esqueletoPaineis, estadoVazio, iniciarDicas } from "./telas.js";

/* ---- Métricas ------------------------------------------------------------ */
// Séries por espaço em grafite (tons do tokens.css); a cor do espaço só no quadradinho.
export const AGENCIAS_MET = Object.keys(LABELS_AGENCIA);
export const SERIE_AG = Object.fromEntries(AGENCIAS_MET.map((k, i) => [k, `hsl(${(190 + i * 79) % 360} 35% 48%)`]));
export function sqAg(ag) { return '<i class="sq sq--' + escapar(ag) + '" aria-hidden="true"></i>'; }
export function fmtNum(x) {
  if (x == null) return "0";
  return Number.isInteger(x) ? String(x) : String(Math.round(x * 10) / 10).replace(".", ",");
}
export function popularMetClientes() {
  const sel = $("met-cliente");
  const ag = $("met-agencia").value;
  const atual = sel.value;
  sel.innerHTML = "";
  sel.appendChild(new Option("Todos", ""));
  estado.clientes.filter((c) => !ag || c.agencia === ag).forEach((c) => sel.appendChild(new Option(c.nome, c.nome)));
  if ([...sel.options].some((o) => o.value === atual)) sel.value = atual;
}
export async function abrirMetricas() {
  mostrarVisao("metricas");
  popularMetClientes();
  await carregarMetricas();
}
export async function carregarMetricas() {
  const cont = $("met-conteudo");
  const ag = $("met-agencia").value, cli = $("met-cliente").value;
  estado.met.agencia = ag;
  estado.met.cliente = cli;
  estado.met.ocultas = estado.met.ocultas || {};
  const P = Number(estado.met.periodo) || 0;
  const filtro = (ag ? "&agencia=" + encodeURIComponent(ag) : "") + (cli ? "&cliente=" + encodeURIComponent(cli) : "");
  const ticket = (estado.met.ticket || 0) + 1;
  estado.met.ticket = ticket;
  esqueletoPaineis(cont, 4);
  try {
    // O período anterior sai da janela dobrada: os dias antes de "de" são o período de comparação.
    const [d, dobro] = await Promise.all([
      apiJSON("/api/metricas?periodo=" + encodeURIComponent(estado.met.periodo) + filtro),
      P > 0 ? apiJSON("/api/metricas?periodo=" + (2 * P) + filtro).catch(() => null) : Promise.resolve(null),
    ]);
    if (ticket !== estado.met.ticket) return;
    renderMetricas(d, anteriorDe(d, dobro));
  } catch (e) {
    if (ticket !== estado.met.ticket) return;
    cont.innerHTML = "";
    avisoCalmo(cont, "Não consegui calcular as métricas agora", TEXTO_FALHA_REDE, carregarMetricas);
  }
}
export function anteriorDe(d, dobro) {
  if (!dobro || !d || !d.de) return null;
  const dias = (dobro.por_dia || []).filter((x) => String(x.data) < String(d.de));
  if (!dias.length) return null;
  const es = (dobro.entrada_saida || []).filter((x) => String(x.data) < String(d.de));
  return {
    total: dias.reduce((s, x) => s + (x.total || 0), 0),
    criados: es.reduce((s, x) => s + (x.criados || 0), 0),
    dias_com_conclusao: dias.filter((x) => (x.total || 0) > 0).length,
    melhor_dia: Math.max(0, ...dias.map((x) => x.total || 0)),
  };
}
export function metStat(n, sub, label, primario, variacao) {
  const w = el("div", "met-stat" + (primario ? " met-stat--p" : ""));
  const big = el("div", "met-stat__n");
  const num = el("span", null, String(n));
  num.setAttribute("data-mk-count", "");
  big.appendChild(num);
  if (sub) { big.appendChild(document.createTextNode(" ")); big.appendChild(el("small", null, sub)); }
  w.appendChild(big);
  w.appendChild(el("div", "met-stat__l", label));
  if (variacao) w.appendChild(variacao);
  return w;
}
// Variação contra o período anterior. Queda em conclusão é o único caso que acende o âmbar.
export function metVar(atual, anterior, quedaPesa) {
  if (anterior == null) return null;
  const dif = (atual || 0) - anterior;
  const P = Number(estado.met.periodo) || 0;
  const v = el("span", "met-var" + (dif > 0 ? " met-var--sobe" : (dif < 0 && quedaPesa ? " met-var--cai" : "")));
  const seta = dif > 0 ? "▲ " : dif < 0 ? "▼ " : "";
  v.textContent = seta + (dif === 0 ? "igual" : String(Math.abs(dif))) + " vs. " + P + " dias antes";
  v.title = "No período anterior: " + anterior;
  return v;
}
export function renderMetricas(d, ant) {
  const cont = $("met-conteudo");
  cont.innerHTML = "";
  const r = d.resumo || {};
  const es = Array.isArray(d.entrada_saida) ? d.entrada_saida : [];
  const criados = es.reduce((s, x) => s + (x.criados || 0), 0);
  const resumo = el("div", "met-resumo");
  resumo.appendChild(metStat(r.total || 0, "", "finalizadas no período", true, ant && metVar(r.total || 0, ant.total, true)));
  resumo.appendChild(metStat(criados, "", "criadas no período", false, ant && metVar(criados, ant.criados, false)));
  resumo.appendChild(metStat(r.dias_com_conclusao || 0, "de " + (r.dias_periodo || 0), "dias com conclusão", false, ant && metVar(r.dias_com_conclusao || 0, ant.dias_com_conclusao, true)));
  resumo.appendChild(metStat(r.melhor_dia || 0, "", "no dia de pico", false, ant && metVar(r.melhor_dia || 0, ant.melhor_dia, false)));
  cont.appendChild(resumo);
  cont.appendChild(el("p", "met-range", "Período: " + fmtData(d.de) + " a " + fmtData(d.ate) + (r.total ? ". Média de " + fmtNum(r.media_dia) + " por dia, mas o trabalho sai concentrado em " + plural(r.dias_com_conclusao || 0, "dia", "dias") + "." : "")));
  if (!r.total && !criados && !d.foco?.length) {
    estadoVazio(cont, "grafico", "Nada criado nem finalizado nesse período. Escolha um período maior para ver o ritmo.", ["Ver os últimos 90 dias", () => { const b = document.querySelector('#met-periodo [data-d="90"]'); if (b) b.click(); }]);
    return;
  }
  const grid = el("div", "met-grid met-cresce");
  const ritmo = cabPainel("Produtividade por espaço", "Entregas, ciclo médio em dias corridos e foco registrado pelo cronômetro.", true);
  const linhas = el("div", "ritmo-frentes");
  for (const a of d.por_agencia || []) {
    if (d.agencia && a.agencia !== d.agencia) continue;
    const linha = el("div");
    linha.append(el("b", "", LABELS_AGENCIA[a.agencia]), el("strong", "", plural(a.total, "entrega", "entregas")),
      el("span", "", a.ciclo_dias == null ? "Sem ciclo medido" : fmtNum(a.ciclo_dias) + " d de ciclo · " + a.com_inicio + " com início"),
      el("span", "", a.foco_segundos ? duracaoFoco(a.foco_segundos) + " de foco" : "Sem foco registrado"));
    linhas.append(linha);
  }
  ritmo.append(linhas);
  if (d.foco?.length) {
    const lista = el("details", "lista-tempo");
    lista.append(el("summary", "", "Tempo por atividade · " + d.foco.length));
    for (const a of d.foco) {
      const linha = el("div");
      linha.append(el("span", "", [LABELS_AGENCIA[a.agencia], clienteVisivel(a.cliente), a.titulo].filter(Boolean).join(" · ")),
        el("b", "", duracaoFoco(a.segundos)));
      lista.append(linha);
    }
    ritmo.append(lista);
  }
  grid.append(ritmo);
  if (es.length) grid.appendChild(metPainelEntradaSaida(es));
  grid.appendChild(metPainelBarras(d));
  grid.appendChild(metPainelAgencia(d));
  grid.appendChild(metPainelCliente(d));
  if (d.idade_abertos) grid.appendChild(metPainelIdade(d.idade_abertos));
  grid.appendChild(metPainelColuna(d.tempo_por_coluna));
  grid.appendChild(metPainelCiclo(d));
  cont.appendChild(grid);
  iniciarDicas();
  if (window.MK) window.MK.init(cont);
}
export function cabPainel(titulo, sub, largo) {
  const p = el("section", "met-panel" + (largo ? " met-panel--wide" : ""));
  const head = el("div", "met-phead");
  const h = el("h3", "met-ptitulo", titulo);
  if (sub) h.appendChild(el("b", null, sub));
  head.appendChild(h);
  p.appendChild(head);
  return p;
}
export function eixo(dias) {
  const axis = el("div", "met-axis");
  const n = dias.length, step = Math.max(1, Math.ceil(n / 8));
  dias.forEach((x, i) => axis.appendChild(el("span", null, (i % step === 0 || i === n - 1) ? String(x.data).slice(8, 10) + "/" + String(x.data).slice(5, 7) : "")));
  return axis;
}
// Grade leve: linha no topo da escala e no meio, com o valor no eixo.
export function gradeLeve(teto, H) {
  const g = el("div", "met-grade");
  [[teto, H], [Math.round(teto / 2), H / 2]].forEach(([v, y]) => {
    const s = el("span");
    s.dataset.v = String(v);
    s.style.bottom = Math.round(y) + "px";
    g.appendChild(s);
  });
  return g;
}
// Escala que não se deixa achatar por um dia fora da curva: acima de 3x o percentil 90, o teto vira 1,5x o p90.
export function tetoEscala(valores) {
  const max = Math.max(1, ...valores);
  const nz = valores.filter((v) => v > 0).sort((a, b) => a - b);
  if (nz.length < 5) return { teto: max, cortou: false };
  const p90 = nz[Math.floor(nz.length * 0.9) - 1] || nz[nz.length - 1];
  if (max > 3 * p90) return { teto: Math.max(1, Math.ceil(p90 * 1.5)), cortou: true };
  return { teto: max, cortou: false };
}
export function chaveLegenda(rotulo, marca, grupo, chave, aoMudar) {
  const b = el("button", "met-key");
  b.type = "button";
  const oculto = !!(estado.met.ocultas[grupo] || {})[chave];
  b.setAttribute("aria-pressed", oculto ? "false" : "true");
  b.title = oculto ? "Mostrar " + rotulo : "Esconder " + rotulo;
  b.innerHTML = marca + escapar(rotulo);
  b.addEventListener("click", () => {
    const g = estado.met.ocultas[grupo] = estado.met.ocultas[grupo] || {};
    g[chave] = !g[chave];
    aoMudar();
  });
  return b;
}
export function metPainelEntradaSaida(es) {
  const p = cabPainel("Entrada e saída", "Cards criados e concluídos por dia. Se a entrada passa da saída por semanas, o Banco incha.", true);
  const oc = estado.met.ocultas.es || {};
  const vis = (x) => [oc.e ? 0 : (x.criados || 0), oc.s ? 0 : (x.concluidos || 0)];
  const { teto, cortou } = tetoEscala(es.flatMap(vis));
  const H = 140;
  const plot = el("div", "met-plot");
  plot.appendChild(gradeLeve(teto, H));
  const bars = el("div", "met-es");
  const cortados = [];
  es.forEach((x, i) => {
    const dia = el("div", "met-es__dia");
    dia.dataset.dicaT = fmtData(x.data);
    dia.dataset.dica = (x.criados || 0) + " criados, " + (x.concluidos || 0) + " concluídos";
    [["e", x.criados || 0, oc.e], ["s", x.concluidos || 0, oc.s]].forEach(([cls, v, escondido]) => {
      if (escondido) return;
      const s = el("span", cls);
      s.style.height = Math.round(Math.min(1, v / teto) * H) + "px";
      s.style.setProperty("--i", i);
      if (v > teto) { s.classList.add("is-corte"); cortados.push(fmtData(x.data) + " (" + v + (cls === "e" ? " criados" : " concluídos") + ")"); }
      dia.appendChild(s);
    });
    bars.appendChild(dia);
  });
  plot.appendChild(bars);
  p.appendChild(plot);
  p.appendChild(eixo(es));
  const keys = el("div", "met-keys");
  const refaz = () => p.replaceWith(metPainelEntradaSaida(es));
  keys.appendChild(chaveLegenda("Criados", '<i style="background:var(--linha-forte)"></i>', "es", "e", refaz));
  keys.appendChild(chaveLegenda("Concluídos", '<i style="background:var(--tx-1)"></i>', "es", "s", refaz));
  p.appendChild(keys);
  if (cortou && cortados.length) p.appendChild(el("p", "met-nota", "A escala corta " + plural(cortados.length, "dia fora da curva", "dias fora da curva") + " para não achatar o resto: " + cortados.slice(0, 3).join(", ") + "."));
  return p;
}
export function metPainelBarras(d) {
  const p = cabPainel("Finalizadas por dia", "Quantos cards você concluiu a cada dia, e de qual espaço.", true);
  if (!(d.resumo && d.resumo.total)) { estadoVazio(p, "grafico", "Nada finalizado nesse período.", null, true); return p; }
  const oc = estado.met.ocultas.ag || {};
  const dias = (d.por_dia || []).map((x) => {
    const v = {};
    AGENCIAS_MET.forEach((k) => { v[k] = oc[k] ? 0 : (x[k] || 0); });
    return { ...x, vis: v, totVis: AGENCIAS_MET.reduce((s, k) => s + v[k], 0) };
  });
  const maxTot = Math.max(1, ...dias.map((x) => x.totVis));
  const H = 150, mostrarVal = dias.length <= 31;
  const plot = el("div", "met-plot");
  plot.appendChild(gradeLeve(maxTot, H));
  const bars = el("div", "met-chart__bars");
  dias.forEach((x, i) => {
    const col = el("div", "met-barcol");
    col.dataset.dicaT = fmtData(x.data);
    col.dataset.dica = x.total ? AGENCIAS_MET.map(k => LABELS_AGENCIA[k] + ": " + (x[k] || 0)).join(", ") : "Nenhuma finalizada";
    col.appendChild(el("span", "met-barval", mostrarVal && x.totVis > 0 ? String(x.totVis) : ""));
    const bar = el("div", "met-bar");
    const hpx = x.totVis > 0 ? Math.max((x.totVis / maxTot) * H, 8) : 0;
    bar.style.height = hpx + "px";
    bar.style.setProperty("--i", i);
    AGENCIAS_MET.forEach((k) => {
      const v = x.vis[k];
      if (v <= 0) return;
      const s = el("div", "met-bseg");
      s.style.flex = v;
      s.style.background = SERIE_AG[k];
      if ((v / x.totVis) * hpx >= 15) s.appendChild(el("span", null, String(v)));
      bar.appendChild(s);
    });
    col.appendChild(bar);
    bars.appendChild(col);
  });
  plot.appendChild(bars);
  p.appendChild(plot);
  p.appendChild(eixo(dias));
  const keys = el("div", "met-keys");
  const refaz = () => p.replaceWith(metPainelBarras(d));
  AGENCIAS_MET.forEach((k) => keys.appendChild(chaveLegenda(LABELS_AGENCIA[k] || k, '<i style="background:' + SERIE_AG[k] + '"></i>' + sqAg(k), "ag", k, refaz)));
  p.appendChild(keys);
  return p;
}
export function metPainelAgencia(d) {
  const p = cabPainel("De quem você concluiu", "Quebra por espaço no período.");
  if (!(d.resumo && d.resumo.total)) { estadoVazio(p, "grafico", "Sem conclusões no período.", null, true); return p; }
  (d.por_agencia || []).forEach((a, i) => {
    const row = el("div", "met-agrow");
    row.innerHTML = '<span class="met-agrow__name">' + sqAg(a.agencia) + escapar(LABELS_AGENCIA[a.agencia] || a.agencia) + '</span>' +
      '<span class="met-track"><span class="met-fill" style="width:' + (a.pct || 0) + '%;--i:' + i + '"></span></span>' +
      '<span class="met-num">' + a.total + "<small>" + a.pct + "%</small></span>";
    p.appendChild(row);
  });
  const iso = el("p", "met-iso");
  iso.innerHTML = "<b>Isolamento:</b> Os resultados por cliente são agrupados dentro de cada espaço.";
  p.appendChild(iso);
  return p;
}
export function metPainelCliente(d) {
  const p = cabPainel("Por cliente ou projeto", "Os que mais consumiram conclusões.");
  const lista = (d.por_cliente || []).filter((c) => clienteVisivel(c.cliente) || c.total);
  if (!lista.length) { estadoVazio(p, "grafico", "Sem conclusões no período.", null, true); return p; }
  const maxN = Math.max(1, ...lista.map((c) => c.total));
  lista.forEach((c, i) => {
    const row = el("div", "met-cli");
    row.innerHTML = '<div class="met-cli__top"><span class="met-cli__name">' + sqAg(c.agencia) + '<span>' + escapar(clienteVisivel(c.cliente) || "Interno (" + (LABELS_AGENCIA[c.agencia] || c.agencia) + ")") + '</span></span><span class="met-num">' + c.total + '</span></div>' +
      '<div class="met-cli__bar"><span class="met-fill" style="width:' + Math.round(c.total / maxN * 100) + '%;--i:' + i + '"></span></div>';
    p.appendChild(row);
  });
  return p;
}
export function metPainelIdade(idade) {
  const p = cabPainel("Idade dos abertos", "Há quantos dias os cards abertos existem. O que passa de 60 dias pede decisão.");
  // Aceita {faixas:[{faixa,total}]} ou {"0-7": n, ...} ou lista.
  let faixas = [];
  if (Array.isArray(idade)) faixas = idade;
  else if (Array.isArray(idade.faixas)) faixas = idade.faixas;
  else faixas = Object.keys(idade).filter((k) => typeof idade[k] === "number").map((k) => ({ faixa: k, total: idade[k] }));
  faixas = faixas.map((f) => ({ faixa: f.faixa || f.rotulo || f.nome, total: f.total != null ? f.total : (f.n || 0) }));
  const max = Math.max(1, ...faixas.map((f) => f.total));
  if (!faixas.length) { estadoVazio(p, "caixa", "Sem cards abertos.", null, true); return p; }
  faixas.forEach((f, i) => {
    const velho = /60/.test(String(f.faixa)) && />|mais|\+/.test(String(f.faixa));
    const row = el("div", "met-idade" + (velho ? " met-idade--velho" : ""));
    row.appendChild(el("span", null, rotuloFaixa(f.faixa)));
    const tr = el("span", "met-idade__track");
    const fill = el("span", "met-idade__fill");
    fill.style.width = Math.round((f.total / max) * 100) + "%";
    fill.style.setProperty("--i", i);
    tr.appendChild(fill);
    row.appendChild(tr);
    row.appendChild(el("b", null, String(f.total)));
    p.appendChild(row);
  });
  return p;
}
export function rotuloFaixa(f) {
  const s = String(f);
  if (/^>\s*60|60\+|mais_60|>60/.test(s)) return "mais de 60 dias";
  const m = s.match(/(\d+)\D+(\d+)/);
  return m ? m[1] + " a " + m[2] + " dias" : s;
}
export function metPainelColuna(tpc) {
  const p = cabPainel("Tempo por coluna", "Média de dias que um card fica em cada etapa, pelo histórico de movimentos.");
  let itens = [];
  if (Array.isArray(tpc)) itens = tpc;
  else if (tpc && typeof tpc === "object") itens = Object.keys(tpc).map((k) => ({ estado: k, dias: tpc[k] && typeof tpc[k] === "object" ? tpc[k].media_dias : tpc[k], n: tpc[k] && tpc[k].n }));
  itens = itens.filter((x) => x && x.dias != null);
  if (!itens.length) {
    estadoVazio(p, "ciclo", "Ainda sem histórico suficiente. Em algumas semanas este painel mostra onde os cards param.", null, true);
    return p;
  }
  const max = Math.max(1, ...itens.map((x) => x.dias || x.media_dias || 0));
  itens.forEach((x, i) => {
    const dias = x.dias != null ? x.dias : x.media_dias;
    const row = el("div", "met-trow");
    row.innerHTML = '<span class="met-trow__t"><span>' + escapar(labelColuna(x.estado)) + '</span></span><span class="met-trow__v">' + fmtNum(dias) + ' <small>dias</small></span>' +
      '<span class="met-trow__bar"><span class="met-trow__fill" style="width:' + Math.round(dias / max * 100) + '%;--i:' + i + '"></span></span>';
    p.appendChild(row);
  });
  return p;
}
export function metPainelCiclo(d) {
  const cic = d.ciclo || {};
  const p = cabPainel("Tempo de ciclo", "Dias entre entrar em execução e concluir.", true);
  if (!cic.considerados) { estadoVazio(p, "ciclo", "Nenhuma conclusão do período passou por Em execução com data registrada.", null, true); return p; }
  const lead = el("div", "met-lead");
  lead.appendChild(metStat(cic.mediana, "dias", "mediana"));
  lead.appendChild(metStat(fmtNum(cic.media), "dias", "média"));
  lead.appendChild(metStat(cic.max, "dias", "mais longa"));
  p.appendChild(lead);
  const maxD = Math.max(1, ...(cic.itens || []).map((i) => i.dias));
  (cic.itens || []).forEach((it, i) => {
    const row = el("div", "met-trow");
    row.innerHTML = '<span class="met-trow__t">' + sqAg(it.agencia) + '<span>' + escapar(it.titulo) + '</span></span><span class="met-trow__v">' + it.dias + " <small>" + (it.dias === 1 ? "dia" : "dias") + '</small></span>' +
      '<span class="met-trow__bar"><span class="met-trow__fill" style="width:' + Math.round(it.dias / maxD * 100) + '%;--i:' + i + '"></span></span>';
    p.appendChild(row);
  });
  const nota = el("p", "met-nota");
  nota.innerHTML = "<b>Como ler:</b> dias corridos de calendário, não horas de esforço." + (cic.sem_inicio > 0 ? " " + plural(cic.sem_inicio, "conclusão ficou", "conclusões ficaram") + " de fora por não ter início registrado." : "");
  p.appendChild(nota);
  return p;
}
