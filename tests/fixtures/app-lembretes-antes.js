/* ==========================================================================
   Atividades v3: lógica do quadro (vanilla JS).
   Conversa com a API do FastAPI (sessão por cookie + cabeçalho X-Kanban) e usa
   SortableJS no arraste. Pomodoro e celebração vivem nos próprios arquivos.
   ========================================================================== */
"use strict";

const estado = {
  config: null,
  atividades: [],
  arquivadas: [],
  lixeira: [],
  delegadas: [],
  recorrencias: [],
  clientes: [],
  filtros: { busca: "", ocultas: [], cliente: "", prioridade: "", esconderConcluidas: false, semana: false, atrasadas: false, agendadas: false },
  met: { periodo: 30, agencia: "", cliente: "" },
  arq: { aba: "arquivadas", busca: "", limite: 150 },
  revisar: { escopo: "banco", sel: new Set() },
  modo: "board",
  editandoId: null,
  cardEditado: null,
  prioridadeForm: "P4",
  sortables: [],
  houveDrag: false,
  arrastando: false,
  diarioExpandido: false,
  versao: null,
  saindo: false,
};

const LIMIAR_PARADO = 10;
const ICONE_CHECK = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7"/></svg>';
const ICONE_REUNIAO = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18"/><path d="M8 3v4M16 3v4"/></svg>';
const ICONE_COMENT = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 11.5a8.4 8.4 0 0 1-8.5 8.4 8.6 8.6 0 0 1-3.6-.8L3 20l1-5.2a8.4 8.4 0 1 1 17-3.3z"/></svg>';
const ICONE_RECORRENTE = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 2.1l3 3-3 3"/><path d="M20 5.1H8a4 4 0 0 0-4 4v1"/><path d="M7 21.9l-3-3 3-3"/><path d="M4 18.9h12a4 4 0 0 0 4-4v-1"/></svg>';
const ICONE_DOC = '<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M9 13h6M9 17h6"/></svg>';
const ICONE_VOLTAR = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 14L4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/></svg>';

const RESPONSAVEIS_PADRAO = ["Orim", "Nira", "Lume", "Ziri", "Tavi"];
const COLUNAS_PADRAO = ["banco", "priorizada", "em_execucao", "travada", "finalizada"];
// Onde o prazo vencido é alarme de verdade. No Banco a data é lembrete e fica calma.
const ESTADOS_ALARME = ["priorizada", "em_execucao", "travada"];
const ESTADOS_ABERTOS = ["banco", "priorizada", "em_execucao", "travada"];
const LABELS_PADRAO = { banco: "Banco", priorizada: "Priorizadas", em_execucao: "Em execução", travada: "Travadas", finalizada: "Finalizadas" };
const LABELS_ESTADO = Object.assign({}, LABELS_PADRAO, { delegada: "Delegadas", arquivada: "Arquivadas", cancelada: "Canceladas", excluida: "Lixeira" });
const LABELS_AGENCIA = { atlas: "Atlas", boreal: "Boreal", pessoal: "Pessoal" };
const TITULOS_VISAO = { board: "Quadro", hoje: "Hoje", triagem: "Triagem de reuniões", delegadas: "Delegadas", recorrencias: "Recorrências", metricas: "Métricas", arquivadas: "Arquivadas" };
const VAZIO = {
  banco: "Banco vazio. Crie uma atividade nova.",
  priorizada: "A fila do que vem agora.",
  em_execucao: "No máximo 3 de cada vez.",
  travada: "Nada travado.",
  finalizada: "O que você concluir aparece aqui.",
};
const MENOS_MOVIMENTO = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function responsaveis() { return (estado.config && estado.config.responsaveis) || RESPONSAVEIS_PADRAO; }
function iniciais(nome) {
  const p = (nome || "").trim().split(/\s+/).filter(Boolean);
  if (!p.length) return "?";
  return (p.length > 1 ? p[0][0] + p[1][0] : p[0].slice(0, 2)).toUpperCase();
}

/* ---- API ---------------------------------------------------------------- */
const API_BASE = window.location.origin || (location.protocol + "//" + location.host);

function irParaLogin() {
  if (estado.saindo) return;
  estado.saindo = true;
  window.location.href = "/login?expirou=1";
}
async function api(url, opc) {
  const o = Object.assign({ credentials: "same-origin" }, opc || {});
  // X-Kanban: o servidor só aceita escrita por cookie com este cabeçalho (proteção contra CSRF).
  o.headers = Object.assign({ "Content-Type": "application/json", "X-Kanban": "1" }, (opc && opc.headers) || {});
  let r;
  try {
    r = await fetch(API_BASE + url, o);
  } catch (e) {
    throw Object.assign(new Error("Sem conexão com o servidor. Verifique a internet e tente de novo."), { status: 0, rede: true });
  }
  if (r.status === 401) {
    irParaLogin();
    throw Object.assign(new Error("Sua sessão expirou. Entre de novo."), { status: 401 });
  }
  return r;
}
function traduzirValidacao(d) {
  const campo = Array.isArray(d.loc) ? d.loc[d.loc.length - 1] : "";
  const nomes = { titulo: "Título", previsao_conclusao: "Prazo", cliente: "Cliente", agencia: "Agência", prioridade: "Prioridade", data_revisao: "Data de revisão", data_inicio: "Início", data_checkin: "Check-in" };
  const msg = (d.msg || "").replace(/^Value error, /, "");
  return (nomes[campo] ? nomes[campo] + ": " : "") + msg;
}
function mensagemDeErro(status, corpo) {
  if (corpo && typeof corpo.mensagem === "string" && corpo.mensagem) return corpo.mensagem;
  if (corpo && typeof corpo.detail === "string" && corpo.detail) return corpo.detail;
  if (corpo && Array.isArray(corpo.detail) && corpo.detail.length) return corpo.detail.map(traduzirValidacao).join(" ");
  if (status === 429) return "Muitas tentativas seguidas. Espere alguns minutos.";
  if (status >= 500) return "O servidor falhou ao responder. Tente de novo em instantes.";
  return "Não deu certo (código " + status + ").";
}
async function apiJSON(url, opc) {
  const r = await api(url, opc);
  if (!r.ok) {
    let corpo = {};
    try { corpo = await r.json(); } catch (e) {}
    throw Object.assign(new Error(mensagemDeErro(r.status, corpo)), { status: r.status, corpo });
  }
  if (r.status === 204) return null;
  return r.json();
}

/* ---- Datas -------------------------------------------------------------- */
function localISO(d) {
  const ajust = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  return ajust.toISOString().slice(0, 10);
}
function hojeISO() { return localISO(new Date()); }
function somarDias(n) { const d = new Date(); d.setDate(d.getDate() + n); return localISO(d); }
function proximaSegundaISO() {
  const d = new Date();
  const dow = d.getDay(); // 0 = domingo
  const falta = ((8 - dow) % 7) || 7;
  d.setDate(d.getDate() + falta);
  return localISO(d);
}
function fimDaSemanaISO() {
  const d = new Date();
  const dow = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() + (6 - dow));
  return localISO(d);
}
function inicioSemanaISO() {
  const d = new Date();
  const dow = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - dow);
  return localISO(d);
}
function fmtData(iso) {
  if (!iso) return "";
  const d = iso.length > 10 ? new Date(iso) : new Date(iso + "T00:00:00");
  if (isNaN(d)) return "";
  return d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
}
function fmtDataHora(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d)) return "";
  return d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "2-digit" }) + " " +
    d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}
function diasDesde(iso) {
  if (!iso) return 0;
  const d = new Date(iso.length > 10 ? iso : iso + "T00:00:00");
  if (isNaN(d)) return 0;
  const hoje = new Date(hojeISO() + "T00:00:00");
  return Math.max(0, Math.round((hoje - new Date(localISO(d) + "T00:00:00")) / 86400000));
}
function compararPorPrazo(a, b) {
  const pa = a.previsao_conclusao || "", pb = b.previsao_conclusao || "";
  if (pa && !pb) return -1;
  if (!pa && pb) return 1;
  if (pa && pb) {
    const c = pa.localeCompare(pb);
    if (c) return c;
    const p = (a.prioridade || "P9").localeCompare(b.prioridade || "P9");
    if (p) return p;
  }
  return ((a.ordem ?? 0) - (b.ordem ?? 0)) || ((a.id ?? 0) - (b.id ?? 0));
}

/* ---- Util DOM ----------------------------------------------------------- */
function el(tag, cls, txt) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (txt != null) e.textContent = txt;
  return e;
}
function $(id) { return document.getElementById(id); }
function escapar(s) { const d = document.createElement("div"); d.textContent = s == null ? "" : String(s); return d.innerHTML; }
function plural(n, um, varios) { return n + " " + (n === 1 ? um : varios); }
function quad(agencia) {
  const q = el("i", "sq sq--" + agencia);
  q.title = LABELS_AGENCIA[agencia] || agencia;
  return q;
}
function clienteVisivel(c) {
  const t = (c || "").trim();
  return t && t.toLowerCase() !== "interno" ? t : "";
}

/* ---- Toasts ------------------------------------------------------------- */
function toast(msg, tipo, acao) {
  const cont = $("toasts");
  const t = el("div", "toast" + (tipo ? " toast--" + tipo : ""));
  t.setAttribute("role", tipo === "erro" ? "alert" : "status");
  const ic = el("span", "toast__icone", tipo === "erro" || tipo === "aviso" ? "!" : "✓");
  ic.setAttribute("aria-hidden", "true");
  t.appendChild(ic);
  t.appendChild(el("span", null, msg));
  if (acao) {
    const b = el("button", "toast__acao", acao.rotulo);
    b.type = "button";
    b.addEventListener("click", () => { t.remove(); acao.fn(); });
    t.appendChild(b);
  }
  cont.appendChild(t);
  setTimeout(() => t.remove(), acao ? 8000 : (tipo === "erro" ? 6000 : 3600));
}
window.toast = toast;

/* ---- Config e clientes -------------------------------------------------- */
function colunas() { return (estado.config && estado.config.estados_colunas) || COLUNAS_PADRAO; }
function labelColuna(e) { return (estado.config && estado.config.labels_colunas && estado.config.labels_colunas[e]) || LABELS_ESTADO[e] || e; }
function wipLimit() { return (estado.config && estado.config.wip_limit) || 3; }
function contarEstado(est) { return estado.atividades.filter((a) => a.estado === est).length; }

function popularSelectClientes() {
  const sel = $("filtro-cliente");
  const atual = sel.value;
  const lista = estado.clientes.filter((c) => !estado.filtros.ocultas.includes(c.agencia));
  sel.innerHTML = "";
  sel.appendChild(new Option("Todos os clientes", ""));
  lista.forEach((c) => sel.appendChild(new Option(c.nome, c.nome)));
  if ([...sel.options].some((o) => o.value === atual)) sel.value = atual;
}
function atualizarDatalist(agencia) {
  const dl = $("lista-clientes");
  dl.innerHTML = "";
  dl.appendChild(new Option("interno"));
  estado.clientes.filter((c) => c.agencia === agencia).forEach((c) => dl.appendChild(new Option(c.nome)));
}

/* ---- Regras de data ----------------------------------------------------- */
function estaAtrasada(a, hoje) {
  return !!a.previsao_conclusao && a.previsao_conclusao < (hoje || hojeISO()) && ESTADOS_ALARME.includes(a.estado);
}
function bancoVencido(a, hoje) {
  return a.estado === "banco" && !!a.previsao_conclusao && a.previsao_conclusao < (hoje || hojeISO());
}
// Card do Banco com "lembrar em" numa data futura: fica fora do quadro até a data chegar.
function bancoAgendado(a, hoje) {
  return a.estado === "banco" && !!a.previsao_conclusao && a.previsao_conclusao > (hoje || hojeISO());
}
function vencidoAberto(a, hoje) {
  return ESTADOS_ABERTOS.includes(a.estado) && !!a.previsao_conclusao && a.previsao_conclusao < (hoje || hojeISO());
}
function rotuloAtraso(a) {
  const d = diasDesde(a.previsao_conclusao);
  return (d === 1 ? "atrasada 1 dia" : "atrasada " + d + " dias") + " (" + fmtData(a.previsao_conclusao) + ")";
}
// Itens de data do card: cada coluna mostra a data que importa nela.
function datasDoCard(a, hoje) {
  const itens = [];
  const p = a.previsao_conclusao;
  if (a.estado === "finalizada") {
    if (a.data_conclusao) itens.push({ txt: a.data_conclusao === hoje ? "concluída hoje" : "concluída " + fmtData(a.data_conclusao) });
    return itens;
  }
  if (a.estado === "travada") {
    if (a.data_revisao) {
      if (a.data_revisao < hoje) itens.push({ txt: "revisão venceu " + fmtData(a.data_revisao), cls: "data--vencida" });
      else if (a.data_revisao === hoje) itens.push({ txt: "revisar hoje", cls: "data--hoje" });
      else itens.push({ txt: "revisar " + fmtData(a.data_revisao) });
    }
    if (p && p < hoje) itens.push({ txt: estado.filtros.atrasadas ? rotuloAtraso(a) : "venceu " + fmtData(p), cls: "data--vencida" });
    return itens;
  }
  if (a.estado === "banco") {
    if (!p) {
      const dias = diasDesde(a.data_criacao);
      itens.push({ txt: dias >= LIMIAR_PARADO ? "sem data, parado há " + dias + " d" : "sem data" });
    } else if (p < hoje) itens.push({ txt: "venceu há " + diasDesde(p) + " d" });
    else if (p === hoje) itens.push({ txt: "lembrar hoje", cls: "data--hoje" });
    else itens.push({ txt: "lembrar " + fmtData(p) });
    return itens;
  }
  if (!p) itens.push({ txt: "sem prazo" });
  else if (p < hoje) itens.push({ txt: estado.filtros.atrasadas ? rotuloAtraso(a) : "venceu " + fmtData(p), cls: "data--vencida" });
  else if (p === hoje) itens.push({ txt: "vence hoje", cls: "data--hoje" });
  else itens.push({ txt: fmtData(p) });
  return itens;
}

/* ---- Filtros ------------------------------------------------------------ */
function aplicarFiltros(lista, incluirAgendadas) {
  const f = estado.filtros;
  const fimSemana = f.semana ? fimDaSemanaISO() : null;
  const hoje = hojeISO();
  const busca = f.busca.trim().toLowerCase();
  // A busca sempre acha o card agendado: escondido do quadro, nunca perdido.
  const mostraAgendadas = incluirAgendadas || f.agendadas || !!busca;
  return lista.filter((a) => {
    if (!mostraAgendadas && bancoAgendado(a, hoje)) return false;
    if (f.ocultas.includes(a.agencia)) return false;
    if (f.atrasadas && !estaAtrasada(a, hoje)) return false;
    if (f.cliente && a.cliente !== f.cliente) return false;
    if (f.prioridade && a.prioridade !== f.prioridade) return false;
    if (f.esconderConcluidas && a.estado === "finalizada") return false;
    if (busca && !((a.titulo || "").toLowerCase().includes(busca) || (a.cliente || "").toLowerCase().includes(busca))) return false;
    if (fimSemana && (!a.previsao_conclusao || a.previsao_conclusao > fimSemana)) return false;
    return true;
  });
}
function contarFiltrosAtivos() {
  const f = estado.filtros;
  return (f.busca.trim() ? 1 : 0) + f.ocultas.length + (f.cliente ? 1 : 0) + (f.prioridade ? 1 : 0) +
    (f.esconderConcluidas ? 1 : 0) + (f.semana ? 1 : 0) + (f.atrasadas ? 1 : 0) + (f.agendadas ? 1 : 0);
}
function atualizarFiltrosUI(qtd) {
  const f = estado.filtros;
  const nPop = (f.cliente ? 1 : 0) + (f.prioridade ? 1 : 0) + (f.esconderConcluidas ? 1 : 0) + (f.semana ? 1 : 0) + (f.atrasadas ? 1 : 0) + (f.agendadas ? 1 : 0);
  const btn = $("btn-filtros");
  btn.textContent = "Filtros" + (nPop ? " · " + nPop : "");
  btn.classList.toggle("is-ativo", nPop > 0);
  const n = contarFiltrosAtivos();
  const res = $("filtros-resultado");
  res.hidden = n === 0;
  if (n) res.textContent = "mostrando " + qtd + " de " + estado.atividades.length;
}
function lerFiltros() {
  estado.filtros.busca = $("filtro-busca").value;
  estado.filtros.ocultas = Array.from(document.querySelectorAll("#filtro-agencias .ag-toggle"))
    .filter((b) => b.getAttribute("aria-pressed") === "false").map((b) => b.dataset.agencia);
  estado.filtros.cliente = $("filtro-cliente").value;
  estado.filtros.prioridade = $("filtro-prioridade").value;
  estado.filtros.esconderConcluidas = $("filtro-esconder-concluidas").checked;
  estado.filtros.semana = $("filtro-semana").checked;
  estado.filtros.atrasadas = $("filtro-atrasadas").checked;
  estado.filtros.agendadas = $("filtro-agendadas").checked;
  salvarFiltros();
}
function limparFiltros() {
  $("filtro-busca").value = "";
  document.querySelectorAll("#filtro-agencias .ag-toggle").forEach((b) => b.setAttribute("aria-pressed", "true"));
  $("filtro-cliente").value = "";
  $("filtro-prioridade").value = "";
  $("filtro-esconder-concluidas").checked = false;
  $("filtro-semana").checked = false;
  $("filtro-atrasadas").checked = false;
  $("filtro-agendadas").checked = false;
  lerFiltros();
  popularSelectClientes();
  render();
}
// Filtros sobrevivem à recarga (conveniência deste navegador; nada vai ao servidor).
function salvarFiltros() {
  try {
    const f = estado.filtros;
    localStorage.setItem("kanban-filtros", JSON.stringify({ ocultas: f.ocultas, prioridade: f.prioridade, esconderConcluidas: f.esconderConcluidas }));
  } catch (e) {}
}
function restaurarFiltros() {
  try {
    const s = JSON.parse(localStorage.getItem("kanban-filtros") || "{}");
    (s.ocultas || []).forEach((ag) => {
      const b = document.querySelector('#filtro-agencias .ag-toggle[data-agencia="' + ag + '"]');
      if (b) b.setAttribute("aria-pressed", "false");
    });
    if (s.prioridade) $("filtro-prioridade").value = s.prioridade;
    if (s.esconderConcluidas) $("filtro-esconder-concluidas").checked = true;
  } catch (e) {}
  lerFiltros();
}
function abrirFiltros(abrir) {
  const pop = $("filtros-conteudo");
  const vai = abrir == null ? pop.hidden : abrir;
  pop.hidden = !vai;
  $("btn-filtros").setAttribute("aria-expanded", vai ? "true" : "false");
}

/* ---- Card --------------------------------------------------------------- */
function criarCard(a) {
  const card = el("article", "card");
  card.dataset.id = a.id;
  card.dataset.agencia = a.agencia;
  card.tabIndex = 0;
  const hoje = hojeISO();

  card.appendChild(el("div", "card__titulo", a.titulo));
  if (a.estado === "travada" && a.motivo_bloqueio) card.appendChild(el("div", "card__bloqueio", "Travada: " + a.motivo_bloqueio));

  const meta = el("div", "card__meta");
  meta.appendChild(quad(a.agencia));
  const cli = clienteVisivel(a.cliente);
  if (cli) meta.appendChild(el("span", "meta-item meta-item--cliente", cli));
  const prio = el("span", "meta-item");
  const chip = el("b", "prio", a.prioridade);
  chip.dataset.prio = a.prioridade;
  prio.appendChild(chip);
  meta.appendChild(prio);
  const datas = datasDoCard(a, hoje);
  datas.forEach((d) => meta.appendChild(el("span", "meta-item" + (d.cls ? " " + d.cls : ""), d.txt)));

  const icones = el("span", "card__icones");
  if (a.origem === "reuniao") {
    const i = el("span", "card__icone");
    i.title = "Veio da triagem de reuniões";
    i.innerHTML = ICONE_REUNIAO;
    icones.appendChild(i);
  } else if (a.origem === "recorrente") {
    const i = el("span", "card__icone");
    i.title = "Ocorrência de uma atividade recorrente";
    i.innerHTML = ICONE_RECORRENTE;
    icones.appendChild(i);
  }
  const prompt = (a.prompt || "").trim();
  if (prompt) {
    const palavras = prompt.split(/\s+/).length;
    const b = el("button", "card__chip-prompt");
    b.type = "button";
    b.title = "Copiar o prompt (" + plural(palavras, "palavra", "palavras") + ")";
    b.setAttribute("aria-label", "Copiar o prompt de " + a.titulo);
    b.innerHTML = ICONE_DOC + "<span>Prompt</span>";
    b.addEventListener("click", async (e) => {
      e.stopPropagation();
      const ok = await copiarTexto(prompt);
      toast(ok ? "Prompt copiado." : "Não consegui copiar o prompt.", ok ? null : "erro");
    });
    icones.appendChild(b);
  }
  if (a.n_comentarios > 0) {
    const c = el("span", "card__icone");
    c.title = plural(a.n_comentarios, "comentário", "comentários");
    c.innerHTML = ICONE_COMENT + "<span>" + a.n_comentarios + "</span>";
    icones.appendChild(c);
  }
  if (icones.childNodes.length) meta.appendChild(icones);
  card.appendChild(meta);

  const partesRotulo = [a.titulo, LABELS_AGENCIA[a.agencia] || a.agencia, cli, a.prioridade].concat(datas.map((d) => d.txt)).filter(Boolean);
  card.setAttribute("aria-label", partesRotulo.join(", "));

  if (a.estado !== "finalizada") {
    const chk = el("button", "card-check");
    chk.type = "button";
    chk.title = "Concluir";
    chk.setAttribute("aria-label", "Concluir " + a.titulo);
    chk.innerHTML = ICONE_CHECK;
    chk.addEventListener("click", (e) => { e.stopPropagation(); finalizarCardRapido(a.id, a.estado, chk); });
    card.appendChild(chk);
  }

  card.addEventListener("click", () => { if (!estado.houveDrag) abrirEdicao(a.id); });
  card.addEventListener("keydown", (e) => {
    if (e.target !== card) return;
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); abrirEdicao(a.id); }
  });
  return card;
}

/* ---- Comemoração: só depois que o servidor confirmou -------------------- */
function pontoDe(origem) {
  if (!origem) return {};
  if (typeof origem.clientX === "number" && origem.clientX > 0) return { x: origem.clientX, y: origem.clientY };
  if (typeof origem.getBoundingClientRect === "function") {
    const r = origem.getBoundingClientRect();
    if (r.width) return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }
  if (typeof origem.x === "number") return origem;
  return {};
}
function comemorarConclusao(ponto, estadoAnterior) {
  if (!window.Celebracao) return;
  const emExec = contarEstado("em_execucao");
  const grande = estadoAnterior === "em_execucao" && emExec === 0;
  window.Celebracao.comemorar(Object.assign({ grande }, ponto || {}));
}

function finalizarCardRapido(id, estadoAnterior, origem) {
  const ponto = pontoDe(origem);
  enfileirar(async () => {
    try {
      await apiJSON("/api/atividades/" + id + "/mover", { method: "PATCH", body: JSON.stringify({ estado: "finalizada" }) });
      const a = estado.atividades.find((x) => x.id === id);
      if (a) a.estado = "finalizada";
      comemorarConclusao(ponto, estadoAnterior);
      toast("Concluída.", null, {
        rotulo: "Desfazer",
        fn: () => enfileirar(async () => {
          try {
            await apiJSON("/api/atividades/" + id + "/mover", { method: "PATCH", body: JSON.stringify({ estado: estadoAnterior, confirmar_wip: true }) });
          } catch (e) { toast("Não consegui desfazer: " + e.message, "erro"); }
          await recarregarModo();
        }),
      });
    } catch (e) {
      toast("Não consegui concluir: " + e.message, "erro");
    }
    await recarregarModo();
  });
}

/* ---- Colunas ------------------------------------------------------------ */
function alertaColuna(est, cards) {
  const hoje = hojeISO();
  if (est === "travada") {
    const n = cards.filter((a) => a.data_revisao && a.data_revisao <= hoje).length;
    return n ? el("span", "coluna__alerta", n + " p/ revisar") : null;
  }
  if (est === "banco") {
    const n = cards.filter((a) => bancoVencido(a, hoje)).length;
    return n ? el("span", "coluna__alerta coluna__alerta--calmo", plural(n, "vencido", "vencidos")) : null;
  }
  if (est === "finalizada") return null;
  const n = cards.filter((a) => a.previsao_conclusao && a.previsao_conclusao < hoje).length;
  return n ? el("span", "coluna__alerta", plural(n, "atrasada", "atrasadas")) : null;
}

function criarColuna(est, cards) {
  const col = el("section", "coluna coluna--" + est);
  col.setAttribute("aria-label", labelColuna(est));
  const cab = el("header", "coluna__cabecalho");
  cab.appendChild(el("h2", "coluna__nome", labelColuna(est)));
  const alerta = alertaColuna(est, cards);
  if (alerta) cab.appendChild(alerta);
  const cont = el("span", "coluna__contador");
  if (est === "em_execucao") {
    // O limite vale para o quadro inteiro: conta mesmo o que o filtro esconde.
    const n = contarEstado("em_execucao");
    cont.textContent = n + " de " + wipLimit();
    cont.title = "Limite de " + wipLimit() + " em execução";
    if (n >= wipLimit()) col.classList.add("is-cheia");
  } else {
    cont.textContent = String(cards.length);
  }
  cab.appendChild(cont);
  col.appendChild(cab);
  if (!cards.length) col.classList.add("is-vazia");

  const corpo = el("div", "coluna__corpo");
  corpo.dataset.estado = est;
  corpo.dataset.vazia = VAZIO[est] || "Arraste cards para cá.";
  if (est === "finalizada") preencherDiario(corpo, cards);
  else cards.forEach((a) => corpo.appendChild(criarCard(a)));
  col.appendChild(corpo);
  return col;
}

function preencherDiario(corpo, cards) {
  if (!cards.length) return;
  const hoje = hojeISO();
  const orden = cards.slice().sort((a, b) => String(b.data_conclusao || "").localeCompare(String(a.data_conclusao || "")) || b.id - a.id);
  const deHoje = orden.filter((a) => a.data_conclusao === hoje);
  const antigas = orden.filter((a) => a.data_conclusao !== hoje);
  if (deHoje.length) {
    corpo.appendChild(el("div", "diario-grupo", "Hoje · " + deHoje.length));
    deHoje.forEach((a) => corpo.appendChild(criarCard(a)));
  }
  const grupos = [], porDia = {};
  antigas.forEach((a) => {
    const k = a.data_conclusao || "sem-data";
    if (!porDia[k]) { porDia[k] = []; grupos.push(k); }
    porDia[k].push(a);
  });
  const ontem = localISO(new Date(Date.now() - 86400000));
  const visiveis = estado.diarioExpandido ? grupos : grupos.slice(0, 1);
  visiveis.forEach((k) => {
    corpo.appendChild(el("div", "diario-grupo", (k === ontem ? "Ontem" : (k === "sem-data" ? "Sem data" : fmtData(k))) + " · " + porDia[k].length));
    porDia[k].forEach((a) => corpo.appendChild(criarMiniFinalizada(a)));
  });
  const ocultas = grupos.slice(visiveis.length).reduce((s, k) => s + porDia[k].length, 0);
  if (!estado.diarioExpandido && ocultas > 0) {
    const b = el("button", "diario-expandir", "Ver as " + ocultas + " anteriores");
    b.type = "button";
    b.addEventListener("click", (e) => { e.stopPropagation(); estado.diarioExpandido = true; render(); });
    corpo.appendChild(b);
  } else if (estado.diarioExpandido && grupos.length > 1) {
    const b = el("button", "diario-expandir", "Recolher");
    b.type = "button";
    b.addEventListener("click", (e) => { e.stopPropagation(); estado.diarioExpandido = false; render(); });
    corpo.appendChild(b);
  }
}
function criarMiniFinalizada(a) {
  const row = el("div", "mini-fin");
  row.dataset.ref = a.id;
  row.tabIndex = 0;
  row.setAttribute("role", "button");
  row.appendChild(el("span", "mini-fin__tit", a.titulo)).title = a.titulo;
  row.appendChild(quad(a.agencia));
  row.addEventListener("click", () => { if (!estado.houveDrag) abrirEdicao(a.id); });
  row.addEventListener("keydown", (e) => { if (e.key === "Enter") abrirEdicao(a.id); });
  return row;
}

function destruirSortables() {
  estado.sortables.forEach((s) => { try { s.destroy(); } catch (e) {} });
  estado.sortables = [];
}
function inicializarSortables() {
  if (typeof Sortable === "undefined") return;
  const toque = window.matchMedia("(hover: none)").matches;
  document.querySelectorAll(".coluna__corpo").forEach((corpo) => {
    estado.sortables.push(new Sortable(corpo, {
      group: "kanban",
      draggable: ".card",
      filter: ".card-check, .card__chip-prompt",
      preventOnFilter: false,
      animation: MENOS_MOVIMENTO ? 0 : 130,
      easing: "cubic-bezier(0.22,1,0.36,1)",
      ghostClass: "sortable-ghost",
      chosenClass: "sortable-chosen",
      dragClass: "sortable-drag",
      forceFallback: true,
      fallbackTolerance: 3,
      fallbackOnBody: true,
      // No toque, segurar um instante antes de arrastar: rolar a tela não vira arraste.
      delay: toque ? 220 : 0,
      delayOnTouchOnly: true,
      scroll: true,
      scrollSensitivity: 80,
      scrollSpeed: 12,
      onStart: () => {
        estado.houveDrag = true;
        estado.arrastando = true;
        document.querySelectorAll(".coluna__corpo").forEach((c) => c.classList.add("arraste-ativo"));
      },
      onEnd: onDrop,
    }));
  });
}

/* ---- Navegação entre visões -------------------------------------------- */
const VISOES = { board: "board", hoje: "visao-hoje", triagem: "visao-triagem", delegadas: "visao-delegadas", recorrencias: "visao-recorrencias", metricas: "visao-metricas", arquivadas: "visao-arquivadas" };
function mostrarVisao(modo) {
  estado.modo = modo;
  Object.keys(VISOES).forEach((m) => { $(VISOES[m]).hidden = m !== modo; });
  $("ferramentas-quadro").hidden = modo !== "board";
  $("titulo-visao").textContent = TITULOS_VISAO[modo] || "Quadro";
  if (modo !== "board") { $("resumo-fluxo").textContent = ""; $("faixa-banco").hidden = true; }
  abrirFiltros(false);
  document.querySelectorAll("#nav-visoes [data-visao], #nav-mobile [data-visao]").forEach((b) => {
    const ativo = b.dataset.visao === modo;
    b.classList.toggle("is-ativo", ativo);
    if (ativo) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
  });
  abrirLateral(false);
  try { localStorage.setItem("kanban-visao", modo); } catch (e) {}
}
function irPara(modo) {
  if (modo === "board") { mostrarVisao("board"); render(); carregarBoard(true); }
  else if (modo === "hoje") abrirHoje();
  else if (modo === "triagem") abrirTriagem();
  else if (modo === "delegadas") abrirDelegadas();
  else if (modo === "recorrencias") abrirRecorrencias();
  else if (modo === "metricas") abrirMetricas();
  else if (modo === "arquivadas") abrirArquivadas();
}
function abrirLateral(abrir) {
  const lat = $("lateral");
  const vai = !!abrir;
  lat.classList.toggle("is-aberta", vai);
  $("lateral-veu").hidden = !vai;
  $("btn-mais").setAttribute("aria-expanded", vai ? "true" : "false");
}

/* ---- Render do quadro --------------------------------------------------- */
function render() {
  if (estado.modo !== "board") return;
  const board = $("board");
  board.innerHTML = "";
  destruirSortables();
  const visiveis = aplicarFiltros(estado.atividades);
  colunas().forEach((est) => {
    const cards = visiveis.filter((a) => a.estado === est).sort(compararPorPrazo);
    board.appendChild(criarColuna(est, cards));
  });
  board.classList.toggle("is-travadas-vazia", !visiveis.some((a) => a.estado === "travada"));
  inicializarSortables();
  atualizarResumo();
  atualizarFaixa();
  atualizarFiltrosUI(visiveis.length);
}

function atualizarResumo() {
  if (estado.modo !== "board") return;
  const hoje = hojeISO();
  const base = aplicarFiltros(estado.atividades);
  const n = (e) => base.filter((a) => a.estado === e).length;
  const atrasadas = base.filter((a) => estaAtrasada(a, hoje)).length;
  const partes = [n("em_execucao") + " em execução", plural(n("priorizada"), "priorizada", "priorizadas"), n("banco") + " no Banco"];
  const alvo = $("resumo-fluxo");
  alvo.textContent = partes.join(" · ");
  if (atrasadas || estado.filtros.atrasadas) {
    alvo.appendChild(document.createTextNode(" · "));
    const b = el("button", "resumo-quente" + (estado.filtros.atrasadas ? " is-ativo" : ""), plural(atrasadas, "atrasada", "atrasadas"));
    b.type = "button";
    b.title = estado.filtros.atrasadas ? "Voltar ao quadro inteiro" : "Ver só as atrasadas, da mais atrasada para a menos";
    b.addEventListener("click", () => {
      $("filtro-atrasadas").checked = !$("filtro-atrasadas").checked;
      lerFiltros();
      render();
    });
    alvo.appendChild(b);
  }
  const trav = n("travada");
  if (trav) alvo.appendChild(document.createTextNode(" · " + plural(trav, "travada", "travadas")));
  const agendadas = aplicarFiltros(estado.atividades, true).filter((a) => bancoAgendado(a, hoje)).length;
  if (agendadas || estado.filtros.agendadas) {
    alvo.appendChild(document.createTextNode(" · "));
    const b = el("button", "resumo-link" + (estado.filtros.agendadas ? " is-ativo" : ""), plural(agendadas, "agendado", "agendados"));
    b.type = "button";
    b.title = estado.filtros.agendadas ? "Esconder os lembretes futuros do Banco" : "Mostrar os cards do Banco com lembrete para depois";
    b.addEventListener("click", () => {
      $("filtro-agendadas").checked = !$("filtro-agendadas").checked;
      lerFiltros();
      render();
    });
    alvo.appendChild(b);
  }
}

function faixaAdiadaHoje() {
  try { return localStorage.getItem("kanban-faixa-adiada") === hojeISO(); } catch (e) { return false; }
}
function atualizarFaixa() {
  const n = estado.atividades.filter((a) => bancoVencido(a)).length;
  const faixa = $("faixa-banco");
  faixa.hidden = estado.modo !== "board" || n === 0 || faixaAdiadaHoje();
  if (!faixa.hidden) {
    $("faixa-banco-texto").innerHTML = "<b>" + plural(n, "card do Banco passou", "cards do Banco passaram") + " da data.</b> Decida em lote para a data voltar a avisar.";
  }
}

/* ---- Arrastar e soltar -------------------------------------------------- */
function idsDaColuna(corpo) {
  return Array.from(corpo.children).filter((c) => c.dataset && c.dataset.id).map((c) => parseInt(c.dataset.id, 10));
}
function limparArrasteVisual() {
  document.querySelectorAll(".coluna__corpo").forEach((c) => c.classList.remove("arraste-ativo"));
}
function enfileirar(fn) {
  estado.fila = (estado.fila || Promise.resolve()).then(fn).catch((e) => console.error(e));
  return estado.fila;
}
function onDrop(evt) {
  limparArrasteVisual();
  estado.arrastando = false;
  estado.houveDrag = true;
  setTimeout(() => { estado.houveDrag = false; }, 80);
  const id = parseInt(evt.item.dataset.id, 10);
  const origem = evt.from.dataset.estado;
  const destino = evt.to.dataset.estado;
  if (origem === destino) { setTimeout(() => { if (estado.modo === "board") render(); }, 0); return; }

  // Limite de WIP pelo modelo (conta os cards escondidos pelo filtro também).
  if (destino === "em_execucao" && contarEstado("em_execucao") + 1 > wipLimit()) {
    reverterDrag(evt);
    toast("Limite de " + wipLimit() + " em execução. Termine ou destrave algo antes de puxar mais.", "aviso", {
      rotulo: "Mover assim mesmo",
      fn: () => moverDireto(id, destino, { confirmar_wip: true }),
    });
    return;
  }
  if (destino === "travada") {
    pedirBloqueio().then((dados) => {
      if (!dados) { reverterDrag(evt); return; }
      aplicarMoveLocal(id, destino);
      persistirMover(id, origem, { estado: "travada", ids_coluna: idsDaColuna(evt.to), ...dados });
    });
    return;
  }
  const ponto = pontoDe(evt.item);
  aplicarMoveLocal(id, destino);
  persistirMover(id, origem, { estado: destino, ids_coluna: idsDaColuna(evt.to) }, ponto);
}
function aplicarMoveLocal(id, destino) {
  const a = estado.atividades.find((x) => x.id === id);
  if (a) a.estado = destino;
  atualizarContadores();
}
function persistirMover(id, origem, payload, ponto) {
  enfileirar(async () => {
    try {
      await apiJSON("/api/atividades/" + id + "/mover", { method: "PATCH", body: JSON.stringify(payload) });
      if (payload.estado === "finalizada") comemorarConclusao(ponto, origem);
    } catch (e) {
      // Falhou: o card volta para onde estava (o reSync reconstrói do servidor).
      const a = estado.atividades.find((x) => x.id === id);
      if (a) a.estado = origem;
      toast(e.status === 409 ? e.message : "Não consegui salvar o movimento: " + e.message, e.status === 409 ? "aviso" : "erro");
    }
    reSync();
  });
}
function moverDireto(id, destino, extra) {
  enfileirar(async () => {
    try {
      await apiJSON("/api/atividades/" + id + "/mover", { method: "PATCH", body: JSON.stringify(Object.assign({ estado: destino }, extra || {})) });
    } catch (e) { toast("Não consegui mover o card: " + e.message, "erro"); }
    reSync();
  });
}
function atualizarContadores() {
  const visiveis = aplicarFiltros(estado.atividades);
  colunas().forEach((est) => {
    const corpo = document.querySelector('.coluna__corpo[data-estado="' + est + '"]');
    if (!corpo) return;
    const col = corpo.closest(".coluna");
    const cont = col.querySelector(".coluna__contador");
    if (est === "em_execucao") {
      const n = contarEstado("em_execucao");
      cont.textContent = n + " de " + wipLimit();
      col.classList.toggle("is-cheia", n >= wipLimit());
    } else {
      cont.textContent = String(visiveis.filter((a) => a.estado === est).length);
    }
  });
  atualizarResumo();
}
function reSync() { setTimeout(() => { if (estado.modo === "board") carregarBoard(); }, 0); }
function reverterDrag(evt) {
  const ref = evt.from.children[evt.oldIndex] || null;
  evt.from.insertBefore(evt.item, ref);
  atualizarContadores();
}

/* ---- Carregamento ------------------------------------------------------- */
function mostrarErroCarga(e, fn) {
  const box = $("erro-carga");
  box.hidden = false;
  $("erro-carga-titulo").textContent = "Não consegui carregar o quadro.";
  $("erro-carga-texto").textContent = e && e.message ? e.message : "Verifique a conexão e tente de novo.";
  estado.tentarDeNovo = fn;
}
async function carregarBoard(silencioso) {
  try {
    estado.atividades = await apiJSON("/api/atividades");
    $("erro-carga").hidden = true;
    lembrarVersao();
  } catch (e) {
    if (e.status === 401) return;
    mostrarErroCarga(e, () => carregarBoard());
    if (!silencioso) $("resumo-fluxo").textContent = "sem conexão";
    return;
  }
  if (estado.modo === "board") render();
  else atualizarFaixa();
  atualizarBadgeHoje();
}
async function lembrarVersao() {
  try { const v = await apiJSON("/api/versao"); estado.versao = v && v.versao; } catch (e) {}
}
// Recarrega sozinho quando algo mudou fora desta aba (agente, triagem, outro aparelho).
async function verificarAtualizacao() {
  if (document.hidden || estado.arrastando || document.querySelector("dialog[open]")) return;
  try {
    const v = await apiJSON("/api/versao");
    if (v && v.versao && estado.versao && v.versao !== estado.versao) {
      estado.versao = v.versao;
      if (estado.modo === "board") await carregarBoard(true);
      else await recarregarModo();
    }
  } catch (e) {}
  atualizarBadgeTriagem();
  atualizarBadgeDelegadas();
}

/* ---- Hoje: badge da lateral -------------------------------------------- */
function atualizarBadgeHoje() {
  // A lateral não mostra número em "Hoje": o quadro já traz o resumo. Mantido como gancho.
}

/* ---- Arquivadas e lixeira ---------------------------------------------- */
async function abrirArquivadas() {
  mostrarVisao("arquivadas");
  await carregarArquivadas();
}
async function carregarArquivadas() {
  const cont = $("lista-arquivadas");
  cont.innerHTML = "";
  cont.appendChild(el("p", "carregando", "Carregando..."));
  const lixeira = estado.arq.aba === "lixeira";
  try {
    const lista = await apiJSON(lixeira ? "/api/atividades?estado=excluida" : "/api/atividades?apenas_arquivadas=true");
    if (lixeira) estado.lixeira = lista; else estado.arquivadas = lista;
    renderArquivadas();
  } catch (e) {
    cont.innerHTML = "";
    const p = el("p", "vazio vazio--erro", "Não consegui carregar: " + e.message);
    cont.appendChild(p);
  }
}
function renderArquivadas() {
  const cont = $("lista-arquivadas");
  cont.innerHTML = "";
  const lixeira = estado.arq.aba === "lixeira";
  const busca = estado.arq.busca.trim().toLowerCase();
  let lista = (lixeira ? estado.lixeira : estado.arquivadas).slice();
  if (busca) lista = lista.filter((a) => (a.titulo || "").toLowerCase().includes(busca) || (a.cliente || "").toLowerCase().includes(busca));
  lista.sort((a, b) => String(b.excluida_em || b.arquivada_em || b.data_conclusao || "").localeCompare(String(a.excluida_em || a.arquivada_em || a.data_conclusao || "")));
  if (!lista.length) {
    cont.appendChild(el("p", "vazio", busca ? "Nada encontrado com essa busca." : (lixeira ? "A lixeira está vazia." : "Nada arquivado ainda.")));
    return;
  }
  lista.slice(0, estado.arq.limite).forEach((a) => {
    const row = el("div", "arq-linha");
    row.tabIndex = 0;
    row.setAttribute("role", "button");
    row.appendChild(quad(a.agencia));
    const tit = el("div", "arq-linha__tit");
    tit.appendChild(el("b", null, a.titulo));
    tit.appendChild(el("small", null, [clienteVisivel(a.cliente) || LABELS_AGENCIA[a.agencia], a.prioridade].filter(Boolean).join(" · ")));
    row.appendChild(tit);
    const data = lixeira
      ? "excluída " + fmtData(a.excluida_em)
      : (a.data_conclusao ? "concluída " + fmtData(a.data_conclusao) : (a.arquivada_em ? "arquivada " + fmtData(a.arquivada_em) : ""));
    row.appendChild(el("span", "arq-linha__data", data));
    if (lixeira) {
      const b = el("button", "btn btn--ghost", "Restaurar");
      b.type = "button";
      b.addEventListener("click", (e) => { e.stopPropagation(); restaurar(a.id); });
      row.appendChild(b);
    } else {
      row.appendChild(el("span"));
    }
    row.addEventListener("click", () => abrirEdicao(a.id, a));
    row.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target === row) abrirEdicao(a.id, a); });
    cont.appendChild(row);
  });
  if (lista.length > estado.arq.limite) {
    const b = el("button", "btn btn--ghost arq-mais", "Mostrar mais " + Math.min(150, lista.length - estado.arq.limite));
    b.type = "button";
    b.addEventListener("click", () => { estado.arq.limite += 150; renderArquivadas(); });
    cont.appendChild(b);
  }
}
async function restaurar(id) {
  try {
    const a = await apiJSON("/api/atividades/" + id + "/restaurar", { method: "POST" });
    toast("Restaurada em " + labelColuna((a && a.estado) || "banco") + ".");
    await recarregarModo();
  } catch (e) { toast("Não consegui restaurar: " + e.message, "erro"); }
}

/* ---- Triagem de reuniões ------------------------------------------------ */
async function atualizarBadgeTriagem() {
  try {
    const d = await apiJSON("/api/triagem/contador");
    const n = d.erro ? 0 : (d.contador || 0);
    [$("badge-triagem"), $("badge-triagem-m")].forEach((b) => { if (b) { b.textContent = n; b.hidden = n === 0; } });
  } catch (e) {}
}
async function abrirTriagem() {
  mostrarVisao("triagem");
  const lista = $("lista-triagem");
  lista.innerHTML = "";
  lista.appendChild(el("p", "carregando", "Carregando reuniões..."));
  try {
    const d = await apiJSON("/api/triagem");
    if (d.erro) { mostrarErroTriagem(d.erro); return; }
    estado.triagem = d.itens || [];
    renderTriagem(estado.triagem);
  } catch (e) {
    mostrarErroTriagem(e.message);
  }
  atualizarBadgeTriagem();
}
function mostrarErroTriagem(msg) {
  const lista = $("lista-triagem");
  lista.innerHTML = "";
  const box = el("div", "vazio vazio--erro");
  box.appendChild(el("p", null, "O serviço de reuniões (Conector) não respondeu, então não dá para saber se há reuniões esperando. As pendentes continuam guardadas lá."));
  if (msg) box.appendChild(el("small", null, "Detalhe: " + msg));
  const b = el("button", "btn btn--ghost", "Tentar de novo");
  b.type = "button";
  b.style.marginTop = "8px";
  b.addEventListener("click", abrirTriagem);
  box.appendChild(b);
  lista.appendChild(box);
}
function renderTriagem(itens) {
  const lista = $("lista-triagem");
  lista.innerHTML = "";
  if (!itens.length) { lista.appendChild(el("p", "vazio", "Nenhuma reunião esperando triagem.")); return; }
  itens.forEach((m) => lista.appendChild(criarReuniaoTriagem(m)));
}
function criarReuniaoTriagem(m) {
  const card = el("div", "reuniao");
  card.dataset.triageId = m.triage_id;
  const cab = el("div", "reuniao__cab");
  const info = el("div", "reuniao__info");
  info.appendChild(el("h3", "reuniao__titulo", m.titulo));
  const n = (m.candidatas || []).length;
  info.appendChild(el("span", "reuniao__meta", [m.data ? fmtData(m.data) : null, m.fonte, plural(n, "tarefa", "tarefas")].filter(Boolean).join(" · ")));
  cab.appendChild(info);
  const acoes = el("div", "reuniao__acoes");
  const bDesc = el("button", "btn btn--texto", "Descartar reunião");
  bDesc.type = "button";
  bDesc.addEventListener("click", () => descartarReuniao(m.triage_id, card));
  const bAprov = el("button", "btn btn--primario", "Aprovar marcadas");
  bAprov.type = "button";
  bAprov.addEventListener("click", () => aprovarReuniao(m, card, bAprov));
  acoes.appendChild(bDesc);
  acoes.appendChild(bAprov);
  cab.appendChild(acoes);
  card.appendChild(cab);
  const cands = el("div", "reuniao__cands");
  (m.candidatas || []).forEach((c) => cands.appendChild(criarCandidata(c)));
  card.appendChild(cands);
  return card;
}
function criarCandidata(c) {
  const wrap = el("label", "cand");
  const chk = el("input", "cand__chk");
  chk.type = "checkbox";
  chk.checked = true;
  wrap.appendChild(chk);
  const corpo = el("div", "cand__corpo");
  corpo.appendChild(el("div", "cand__texto", c.texto));
  const metas = el("div", "cand__meta");
  const selAg = el("select", "cand__sel");
  [["atlas", "Atlas"], ["boreal", "Boreal"], ["pessoal", "Pessoal"]].forEach(([v, l]) => {
    const o = new Option(l, v);
    if (v === c.agencia) o.selected = true;
    selAg.appendChild(o);
  });
  const selPr = el("select", "cand__sel");
  ["P1", "P2", "P3", "P4"].forEach((p) => { const o = new Option(p, p); if (p === "P3") o.selected = true; selPr.appendChild(o); });
  const selDe = el("select", "cand__sel cand__sel--dest");
  selDe.appendChild(new Option("Eu faço", ""));
  responsaveis().forEach((r) => selDe.appendChild(new Option("Delegar: " + r, r)));
  metas.appendChild(rotuladoTriagem("Agência", selAg));
  metas.appendChild(rotuladoTriagem("Prioridade", selPr));
  metas.appendChild(rotuladoTriagem("Destino", selDe));
  metas.appendChild(el("span", "cand__prazo", c.previsao ? "prazo " + fmtData(c.previsao) : "sem prazo: entra com +7 dias"));
  corpo.appendChild(metas);
  wrap.appendChild(corpo);
  [selAg, selPr, selDe].forEach((s) => s.addEventListener("click", (e) => e.preventDefault()));
  Object.assign(wrap, { _cand: c, _chk: chk, _ag: selAg, _pr: selPr, _del: selDe });
  return wrap;
}
function rotuladoTriagem(txt, control) {
  const w = el("span", "cand__campo");
  w.appendChild(el("span", "cand__rotulo", txt));
  w.appendChild(control);
  return w;
}
async function aprovarReuniao(m, card, botao) {
  const tarefas = [];
  card.querySelectorAll(".cand").forEach((w) => {
    if (w._chk.checked) tarefas.push({
      texto: w._cand.texto, agencia: w._ag.value, prioridade: w._pr.value,
      projeto: w._cand.projeto || null, previsao: w._cand.previsao || null, delegar_para: (w._del && w._del.value) || null,
    });
  });
  if (!tarefas.length) { toast("Marque ao menos uma tarefa para aprovar.", "aviso"); return; }
  const total = card.querySelectorAll(".cand").length;
  const descartadas = total - tarefas.length;
  if (descartadas > 0) {
    const ok = await confirmar("Aprovar reunião",
      plural(tarefas.length, "tarefa vai", "tarefas vão") + " para o quadro. As outras " + descartadas + " não marcadas serão descartadas e não voltam para a triagem.", "Aprovar");
    if (!ok) return;
  }
  botao.disabled = true;
  try {
    const r = await apiJSON("/api/triagem/" + m.triage_id + "/aprovar", { method: "POST", body: JSON.stringify({ titulo_reuniao: m.titulo, tarefas }) });
    const qtd = (r.criados && r.criados.length) || tarefas.length;
    const del = r.delegadas || 0;
    toast(del > 0 ? "Aprovado: " + (qtd - del) + " para o Banco e " + plural(del, "delegada", "delegadas") + "." : plural(qtd, "tarefa foi", "tarefas foram") + " para o Banco.");
    if (del) atualizarBadgeDelegadas();
    card.remove();
    atualizarBadgeTriagem();
    if (!$("lista-triagem").querySelector(".reuniao")) renderTriagem([]);
  } catch (e) {
    botao.disabled = false;
    toast("Não consegui aprovar: " + e.message, "erro");
  }
}
async function descartarReuniao(triageId, card) {
  const ok = await confirmar("Descartar reunião", "As tarefas desta reunião somem da triagem e não viram card.", "Descartar");
  if (!ok) return;
  try {
    await apiJSON("/api/triagem/" + triageId + "/descartar", { method: "POST" });
    toast("Reunião descartada.");
    card.remove();
    atualizarBadgeTriagem();
    if (!$("lista-triagem").querySelector(".reuniao")) renderTriagem([]);
  } catch (e) { toast("Não consegui descartar: " + e.message, "erro"); }
}

/* ---- Delegadas ---------------------------------------------------------- */
async function atualizarBadgeDelegadas() {
  try {
    const c = await apiJSON("/api/delegadas/contador");
    const total = c.total || 0;
    const alerta = (c.vencidas || 0) + (c.hoje || 0) > 0;
    const b = $("badge-delegadas");
    b.textContent = total;
    b.hidden = total === 0;
    b.classList.toggle("is-alerta", alerta);
    b.title = alerta ? "Há check-in vencido ou para hoje" : "";
    const bm = $("badge-delegadas-m");
    bm.textContent = total;
    bm.hidden = total === 0;
    bm.classList.toggle("nav-mobile__dot--alerta", alerta);
  } catch (e) {}
}
async function abrirDelegadas() {
  mostrarVisao("delegadas");
  const lista = $("lista-delegadas");
  lista.innerHTML = "";
  lista.appendChild(el("p", "carregando", "Carregando..."));
  await carregarDelegadas();
}
async function carregarDelegadas() {
  try {
    const d = await apiJSON("/api/delegadas");
    estado.delegadas = d.itens || [];
    renderDelegadas(estado.delegadas);
  } catch (e) {
    const lista = $("lista-delegadas");
    lista.innerHTML = "";
    lista.appendChild(el("p", "vazio vazio--erro", "Não consegui carregar as delegadas: " + e.message));
  }
  atualizarBadgeDelegadas();
}
function contarCobrar(itens) { return itens.filter((a) => a.checkin_status === "vencido" || a.checkin_status === "hoje").length; }
function renderDelegadas(itens) {
  const lista = $("lista-delegadas");
  lista.innerHTML = "";
  if (!itens.length) {
    lista.appendChild(el("p", "vazio", "Nada delegado agora. Quando você passar uma tarefa para o time, pelo card ou pela triagem, ela aparece aqui."));
    return;
  }
  const pessoas = new Set(itens.map((a) => a.responsavel || "Sem responsável")).size;
  const cobrar = contarCobrar(itens);
  const bar = el("div", "deleg-resumo");
  const esq = el("div", "deleg-resumo__esq");
  esq.appendChild(el("span", "deleg-resumo__n", String(itens.length)));
  esq.appendChild(el("span", "deleg-resumo__l", (itens.length === 1 ? "tarefa" : "tarefas") + " na mão do time · " + plural(pessoas, "pessoa", "pessoas")));
  bar.appendChild(esq);
  bar.appendChild(el("span", "deleg-resumo__pill" + (cobrar ? " is-cobrar" : ""), cobrar ? cobrar + " para cobrar" : "tudo em dia"));
  lista.appendChild(bar);
  const grupos = [], porNome = {};
  itens.forEach((a) => {
    const nome = a.responsavel || "Sem responsável";
    if (!porNome[nome]) { porNome[nome] = { nome, itens: [] }; grupos.push(porNome[nome]); }
    porNome[nome].itens.push(a);
  });
  grupos.forEach((g) => {
    const bloco = el("div", "deleg-grupo");
    const cab = el("div", "deleg-grupo__cab");
    cab.appendChild(el("span", "deleg-avatar", iniciais(g.nome)));
    cab.appendChild(el("span", "deleg-grupo__nome", g.nome));
    cab.appendChild(el("span", "deleg-grupo__cont", plural(g.itens.length, "tarefa", "tarefas")));
    const c = contarCobrar(g.itens);
    cab.appendChild(el("span", "deleg-grupo__estado" + (c ? " is-cobrar" : ""), c ? c + " para cobrar" : "em dia"));
    bloco.appendChild(cab);
    const l = el("div", "deleg-lista");
    g.itens.forEach((a) => l.appendChild(criarLinhaDelegada(a)));
    bloco.appendChild(l);
    lista.appendChild(bloco);
  });
}
function criarLinhaDelegada(a) {
  const row = el("div", "deleg-linha");
  row.dataset.id = a.id;
  row.tabIndex = 0;
  if (a.checkin_status === "vencido") row.classList.add("deleg-linha--venc");
  row.appendChild(el("span", "deleg-tick sq sq--" + a.agencia));
  const pr = el("b", "prio", a.prioridade);
  pr.dataset.prio = a.prioridade;
  row.appendChild(pr);
  const tit = el("div", "deleg-linha__tit");
  tit.appendChild(el("b", null, a.titulo));
  tit.appendChild(el("small", null, clienteVisivel(a.cliente) || LABELS_AGENCIA[a.agencia] || a.agencia));
  row.appendChild(tit);
  row.appendChild(chipCheckin(a));
  const acoes = el("div", "deleg-linha__acoes");
  acoes.appendChild(icoAcao(ICONE_CHECK, "Marcar como concluída", (e) => { e.stopPropagation(); finalizarDelegada(a.id, e.currentTarget); }, "deleg-ico"));
  acoes.appendChild(icoAcao(ICONE_VOLTAR, "Trazer de volta para o quadro", (e) => { e.stopPropagation(); devolverDelegada(a.id); }, "deleg-ico"));
  row.appendChild(acoes);
  row.addEventListener("click", () => abrirEdicao(a.id));
  row.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target === row) abrirEdicao(a.id); });
  return row;
}
function icoAcao(svg, titulo, fn, cls) {
  const b = el("button", cls || "hacao");
  b.type = "button";
  b.title = titulo;
  b.setAttribute("aria-label", titulo);
  b.innerHTML = svg;
  b.addEventListener("click", fn);
  return b;
}
function chipCheckin(a) {
  const st = a.checkin_status;
  let cls = "deleg-chip", txt;
  if (st === "vencido") { cls += " deleg-chip--vencido"; txt = "venceu " + fmtData(a.data_checkin); }
  else if (st === "hoje") { cls += " deleg-chip--hoje"; txt = "é hoje"; }
  else if (st === "futuro") txt = fmtData(a.data_checkin);
  else txt = "sem data";
  const chip = el("span", cls, txt);
  chip.title = "Próximo check-in";
  return chip;
}
async function finalizarDelegada(id, origem) {
  const ponto = pontoDe(origem);
  try {
    await apiJSON("/api/atividades/" + id + "/mover", { method: "PATCH", body: JSON.stringify({ estado: "finalizada" }) });
    comemorarConclusao(ponto, "delegada");
    toast("Delegada concluída.");
    await carregarDelegadas();
  } catch (e) { toast("Não consegui concluir: " + e.message, "erro"); }
}
async function devolverDelegada(id) {
  try {
    await apiJSON("/api/atividades/" + id + "/devolver", { method: "POST", body: JSON.stringify({ estado: "banco" }) });
    toast("Trouxe de volta para o Banco.");
    await carregarDelegadas();
  } catch (e) { toast("Não consegui trazer de volta: " + e.message, "erro"); }
}
function pedirDelegacao(sub) {
  return new Promise((resolve) => {
    const dlg = $("dlg-delegar");
    const sel = $("d-responsavel");
    sel.innerHTML = "";
    sel.appendChild(new Option("Escolha uma pessoa", ""));
    responsaveis().forEach((r) => sel.appendChild(new Option(r, r)));
    $("d-checkin").value = "";
    if (sub) $("delegar-sub").textContent = sub;
    const form = $("form-delegar"), voltar = $("btn-delegar-cancela");
    function fechar(v) {
      form.removeEventListener("submit", aoEnviar);
      voltar.removeEventListener("click", aoCancelar);
      dlg.removeEventListener("cancel", aoCancelar);
      if (dlg.open) dlg.close();
      resolve(v);
    }
    function aoEnviar(e) {
      e.preventDefault();
      if (!sel.value) { sel.classList.add("is-invalido"); sel.focus(); return; }
      sel.classList.remove("is-invalido");
      fechar({ responsavel: sel.value, data_checkin: $("d-checkin").value || null });
    }
    function aoCancelar(e) { if (e) e.preventDefault(); fechar(null); }
    form.addEventListener("submit", aoEnviar);
    voltar.addEventListener("click", aoCancelar);
    dlg.addEventListener("cancel", aoCancelar);
    dlg.showModal();
    setTimeout(() => sel.focus(), 50);
  });
}
async function delegarAtividadeAtual() {
  fecharMenuAcoes();
  if (estado.editandoId == null) return;
  const dados = await pedirDelegacao();
  if (!dados) return;
  try {
    await apiJSON("/api/atividades/" + estado.editandoId + "/delegar", { method: "POST", body: JSON.stringify(dados) });
    $("dlg-card").close();
    toast("Delegada para " + dados.responsavel + ".");
    await recarregarModo();
    atualizarBadgeDelegadas();
  } catch (e) { mostrarErroDrawer("Não consegui delegar: " + e.message); }
}

/* ---- Hoje ---------------------------------------------------------------- */
async function abrirHoje() {
  mostrarVisao("hoje");
  $("hoje-data").textContent = new Date().toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" });
  const grade = $("hoje-grade");
  grade.innerHTML = "";
  grade.appendChild(el("p", "carregando", "Carregando..."));
  try {
    let delegadasErro = false;
    const [atividades, deleg] = await Promise.all([
      apiJSON("/api/atividades"),
      apiJSON("/api/delegadas").catch(() => { delegadasErro = true; return { itens: [] }; }),
    ]);
    estado.atividades = atividades;
    renderHoje(atividades, deleg.itens || [], { delegadasErro });
  } catch (e) {
    grade.innerHTML = "";
    grade.appendChild(el("p", "vazio vazio--erro", "Não consegui carregar o painel de hoje: " + e.message));
  }
}
function painelHoje(titulo, sub, cont) {
  const p = el("section", "hpainel");
  const cab = el("div", "hpainel__cab");
  cab.appendChild(el("h3", "hpainel__titulo", titulo));
  if (cont != null) cab.appendChild(el("span", "hpainel__cont", String(cont)));
  p.appendChild(cab);
  if (sub) p.appendChild(el("p", "hpainel__sub", sub));
  return p;
}
function chipHoje(cls, txt) { return el("span", "hchip" + (cls ? " " + cls : ""), txt); }
function linhaHoje(a, o) {
  o = o || {};
  const row = el("div", "hlinha" + (o.acesa ? " hlinha--acesa" : ""));
  row.tabIndex = 0;
  row.appendChild(el("span", "hlinha__tick sq sq--" + a.agencia));
  if (o.avatar) row.appendChild(el("span", "deleg-avatar", iniciais(o.avatar)));
  else { const pr = el("b", "prio", a.prioridade); pr.dataset.prio = a.prioridade; row.appendChild(pr); }
  const tit = el("div", "hlinha__tit");
  tit.appendChild(el("b", null, a.titulo));
  if (o.meta) tit.appendChild(el("small", null, o.meta));
  if (o.motivo) tit.appendChild(el("span", "hlinha__motivo", o.motivo));
  row.appendChild(tit);
  if (o.chip) row.appendChild(o.chip);
  (o.acoes || []).forEach((b) => row.appendChild(b));
  row.addEventListener("click", () => abrirEdicao(a.id));
  row.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target === row) abrirEdicao(a.id); });
  return row;
}
function chipPrazo(a, hoje) {
  if (!a.previsao_conclusao) return chipHoje("", "sem prazo");
  if (a.previsao_conclusao < hoje) return chipHoje("hchip--vencido", "venceu " + fmtData(a.previsao_conclusao));
  if (a.previsao_conclusao === hoje) return chipHoje("hchip--hoje", "vence hoje");
  return chipHoje("", fmtData(a.previsao_conclusao));
}
function escolhaPriorizada(priorizadas, hoje, vagas) {
  const caixa = el("div", "hpuxar-caixa");
  caixa.id = "hoje-escolher-priorizada";
  const cab = el("div", "hpuxar-caixa__cab");
  cab.appendChild(el("strong", null, "Escolha o que entra em execução"));
  cab.appendChild(el("span", null, plural(priorizadas.length, "priorizada", "priorizadas") + " · " + plural(vagas, "vaga", "vagas")));
  caixa.appendChild(cab);
  const lista = el("div", "hpuxar-lista");
  lista.setAttribute("role", "radiogroup");
  lista.setAttribute("aria-label", "Escolha a atividade priorizada");
  priorizadas.forEach((a) => {
    const item = el("label", "hpuxar-item");
    const radio = document.createElement("input");
    radio.type = "radio";
    radio.name = "hoje-priorizada";
    radio.value = String(a.id);
    radio.dataset.titulo = a.titulo;
    item.appendChild(radio);
    item.appendChild(el("span", "hpuxar-item__tick sq sq--" + a.agencia));
    const pr = el("b", "prio", a.prioridade); pr.dataset.prio = a.prioridade; item.appendChild(pr);
    const t = el("span", "hpuxar-item__texto");
    t.appendChild(el("b", null, a.titulo));
    t.appendChild(el("small", null, clienteVisivel(a.cliente) || LABELS_AGENCIA[a.agencia]));
    item.appendChild(t);
    item.appendChild(chipPrazo(a, hoje));
    lista.appendChild(item);
  });
  caixa.appendChild(lista);
  const rodape = el("div", "hpuxar-caixa__rodape");
  const erro = el("p", "hpuxar-erro");
  erro.hidden = true;
  erro.setAttribute("role", "alert");
  const ok = el("button", "btn btn--primario", "Puxar selecionada");
  ok.type = "button";
  ok.disabled = true;
  rodape.appendChild(erro);
  rodape.appendChild(ok);
  caixa.appendChild(rodape);
  lista.addEventListener("change", () => {
    lista.querySelectorAll(".hpuxar-item").forEach((i) => i.classList.toggle("is-selecionado", i.querySelector("input").checked));
    ok.disabled = !lista.querySelector("input:checked");
    erro.hidden = true;
  });
  ok.addEventListener("click", () => {
    const s = lista.querySelector("input:checked");
    if (s) puxarPriorizadaSelecionada(parseInt(s.value, 10), s.dataset.titulo, ok, erro);
  });
  return caixa;
}
function controlePuxarPriorizada(painel, emExec, priorizadas, hoje) {
  if (emExec.length >= wipLimit()) {
    const msg = el("p", "hpuxar-estado");
    msg.appendChild(el("strong", null, "Limite de " + wipLimit() + " atingido."));
    msg.appendChild(document.createTextNode(" Conclua ou mova uma atividade para liberar uma vaga."));
    painel.appendChild(msg);
    return;
  }
  if (!priorizadas.length) { painel.appendChild(el("p", "hpuxar-estado", "Nenhuma atividade priorizada para puxar.")); return; }
  const vagas = wipLimit() - emExec.length;
  const btn = el("button", "hpuxar", "Escolher uma priorizada");
  btn.type = "button";
  btn.setAttribute("aria-expanded", "false");
  btn.addEventListener("click", () => {
    const aberta = painel.querySelector("#hoje-escolher-priorizada");
    if (aberta) { aberta.remove(); btn.setAttribute("aria-expanded", "false"); btn.textContent = "Escolher uma priorizada"; return; }
    painel.appendChild(escolhaPriorizada(priorizadas, hoje, vagas));
    btn.setAttribute("aria-expanded", "true");
    btn.textContent = "Fechar escolha";
  });
  painel.appendChild(btn);
}
function focosDeHoje() {
  try {
    const s = JSON.parse(localStorage.getItem("kanban-pomodoro") || "{}");
    return s.focos_data === hojeISO() ? (s.focos_n || 0) : 0;
  } catch (e) { return 0; }
}
function renderHoje(atividades, delegadas, opts) {
  opts = opts || {};
  const grade = $("hoje-grade");
  grade.innerHTML = "";
  const hoje = hojeISO();
  const porOrdem = (a, b) => (a.ordem - b.ordem) || (a.id - b.id);
  const emExec = atividades.filter((a) => a.estado === "em_execucao").sort(porOrdem);
  const vencem = atividades.filter((a) => a.estado === "priorizada" && a.previsao_conclusao && a.previsao_conclusao <= hoje)
    .sort((a, b) => String(a.previsao_conclusao).localeCompare(String(b.previsao_conclusao)));
  const revisar = atividades.filter((a) => a.estado === "travada" && a.data_revisao && a.data_revisao <= hoje)
    .sort((a, b) => String(a.data_revisao).localeCompare(String(b.data_revisao)));
  const cobrar = delegadas.filter((a) => a.checkin_status === "vencido" || a.checkin_status === "hoje");
  const priorizadas = atividades.filter((a) => a.estado === "priorizada").sort(porOrdem);
  const bancoVencidos = atividades.filter((a) => bancoVencido(a, hoje)).length;

  const resumo = $("hoje-resumo");
  resumo.innerHTML = "";
  const addR = (t, c) => resumo.appendChild(el("span", c || "", t));
  addR(emExec.length + " em execução");
  if (vencem.length) addR(plural(vencem.length, "priorizada vence ou venceu", "priorizadas vencem ou venceram"), "quente");
  if (revisar.length) addR(plural(revisar.length, "travada para revisar", "travadas para revisar"), "morno");
  if (cobrar.length) addR(plural(cobrar.length, "delegada para cobrar", "delegadas para cobrar"), "quente");
  if (opts.delegadasErro) addR("cobranças indisponíveis", "morno");

  const esq = el("div", "hoje__col"), dir = el("div", "hoje__col");
  grade.appendChild(esq);
  grade.appendChild(dir);

  const pExec = painelHoje("Em execução agora", "O que está na sua mão neste momento.", emExec.length + " de " + wipLimit());
  pExec.classList.add("hpainel--exec");
  if (!emExec.length) pExec.appendChild(el("p", "hpainel__vazio", "Nada em execução agora."));
  emExec.forEach((a) => pExec.appendChild(linhaHoje(a, { meta: clienteVisivel(a.cliente), chip: a.previsao_conclusao ? chipPrazo(a, hoje) : null })));
  controlePuxarPriorizada(pExec, emExec, priorizadas, hoje);
  esq.appendChild(pExec);

  if (vencem.length) {
    const p = painelHoje("Priorizadas que vencem", "Puxe para a execução, mude o prazo ou conclua.", vencem.length);
    vencem.forEach((a) => {
      const acao = icoAcao(ICONE_CHECK, "Concluir " + a.titulo, (e) => { e.stopPropagation(); finalizarCardRapido(a.id, a.estado, e.currentTarget); });
      p.appendChild(linhaHoje(a, { meta: clienteVisivel(a.cliente), chip: chipPrazo(a, hoje), acoes: [acao], acesa: a.previsao_conclusao < hoje }));
    });
    esq.appendChild(p);
  }

  if (revisar.length) {
    const p = painelHoje("Travadas para revisar", "A data de revisão chegou: destravou, segue travada ou morre?", revisar.length);
    revisar.forEach((a) => {
      const acesa = a.data_revisao < hoje;
      p.appendChild(linhaHoje(a, { meta: clienteVisivel(a.cliente), motivo: a.motivo_bloqueio || "", chip: acesa ? chipHoje("hchip--vencido", "revisão venceu") : chipHoje("hchip--hoje", "revisar hoje"), acesa }));
    });
    dir.appendChild(p);
  }
  if (cobrar.length) {
    const p = painelHoje("Delegadas para cobrar", "Check-in venceu ou é hoje. Um clique registra a cobrança e reagenda.", cobrar.length);
    cobrar.forEach((a) => {
      const acesa = a.checkin_status === "vencido";
      const acao = el("button", "hacao hacao--txt", "Cobrei");
      acao.type = "button";
      acao.title = "Registrar a cobrança e reagendar o check-in";
      acao.dataset.mkSubmit = "";
      acao.addEventListener("click", (e) => { e.stopPropagation(); registrarCobranca(a, acao); });
      const meta = [a.responsavel, clienteVisivel(a.cliente)].filter(Boolean).join(" · ");
      p.appendChild(linhaHoje(a, { avatar: a.responsavel || "?", meta, chip: acesa ? chipHoje("hchip--vencido", "venceu " + fmtData(a.data_checkin)) : chipHoje("hchip--hoje", "é hoje"), acoes: [acao], acesa }));
    });
    dir.appendChild(p);
  }
  if (opts.delegadasErro) {
    const p = painelHoje("Delegadas indisponíveis", "Não consegui verificar as cobranças agora.");
    p.classList.add("hpainel--aviso");
    dir.appendChild(p);
  }
  if (bancoVencidos) {
    const p = painelHoje("Banco", null, bancoVencidos);
    p.appendChild(el("p", "hpainel__sub", plural(bancoVencidos, "card passou", "cards passaram") + " da data de lembrete. Uma revisão em lote devolve o sentido às datas."));
    const b = el("button", "btn btn--ghost hpainel__acao", "Revisar o Banco");
    b.type = "button";
    b.addEventListener("click", () => abrirRevisar("banco"));
    p.appendChild(b);
    dir.appendChild(p);
  }
  const finHoje = atividades.filter((a) => a.data_conclusao === hoje && ["finalizada", "arquivada"].includes(a.estado)).length;
  const finSemana = atividades.filter((a) => a.data_conclusao && a.data_conclusao >= inicioSemanaISO() && ["finalizada", "arquivada"].includes(a.estado)).length;
  const pRitmo = painelHoje("Ritmo", "Para fechar o dia com noção do que saiu.");
  const linha = el("div", "hritmo");
  [[finHoje, "finalizadas hoje"], [finSemana, "nesta semana"], [focosDeHoje(), "focos hoje"]].forEach(([n, l]) => {
    const st = el("div", "hstat");
    const num = el("div", "hstat__n");
    const v = el("span", null, String(n));
    v.setAttribute("data-mk-count", "");
    v.setAttribute("data-mk-duration", "700");
    num.appendChild(v);
    st.appendChild(num);
    st.appendChild(el("div", "hstat__l", l));
    linha.appendChild(st);
  });
  pRitmo.appendChild(linha);
  dir.appendChild(pRitmo);
  if (!vencem.length && !revisar.length && !cobrar.length) esq.appendChild(el("p", "hoje__limpo", "Nenhum prazo, revisão ou cobrança pendente. Dia limpo para executar."));
  if (window.MK) window.MK.init(grade);
}
async function puxarPriorizadaSelecionada(id, titulo, botao, erro) {
  botao.disabled = true;
  botao.textContent = "Puxando...";
  erro.hidden = true;
  try {
    await apiJSON("/api/atividades/" + id + "/mover", { method: "PATCH", body: JSON.stringify({ estado: "em_execucao" }) });
    toast('"' + titulo + '" entrou em execução.');
    abrirHoje();
  } catch (e) {
    erro.textContent = e.message;
    erro.hidden = false;
    botao.disabled = false;
    botao.textContent = "Puxar selecionada";
  }
}
async function registrarCobranca(a, botao) {
  const novo = somarDias(3);
  if (window.MK && botao) window.MK.submitState(botao, "loading");
  try {
    await apiJSON("/api/atividades/" + a.id + "/comentarios", { method: "POST", body: JSON.stringify({ texto: "Cobrança registrada com " + (a.responsavel || "o time") + ". Próximo check-in: " + fmtData(novo) + "." }) });
    await apiJSON("/api/atividades/" + a.id, { method: "PUT", body: JSON.stringify({ data_checkin: novo }) });
    if (window.MK && botao) window.MK.submitState(botao, "done");
    toast("Cobrança registrada. Próximo check-in " + fmtData(novo) + ".");
    setTimeout(() => { atualizarBadgeDelegadas(); abrirHoje(); }, 700);
  } catch (e) {
    if (window.MK && botao) window.MK.submitState(botao, "error");
    toast("Não consegui registrar a cobrança: " + e.message, "erro");
    setTimeout(() => { if (window.MK && botao) window.MK.submitState(botao, "idle"); }, 2500);
  }
}

/* ---- Revisar datas vencidas (lote) -------------------------------------- */
function listaRevisar() {
  const hoje = hojeISO();
  const base = estado.revisar.escopo === "banco" ? estado.atividades.filter((a) => bancoVencido(a, hoje)) : estado.atividades.filter((a) => vencidoAberto(a, hoje));
  return base.sort((a, b) => String(a.previsao_conclusao).localeCompare(String(b.previsao_conclusao)) || a.id - b.id);
}
function abrirRevisar(escopo) {
  estado.revisar.escopo = escopo || "banco";
  estado.revisar.sel = new Set();
  document.querySelectorAll("#revisar-escopo button").forEach((b) => {
    const on = b.dataset.escopo === estado.revisar.escopo;
    b.classList.toggle("on", on);
    b.setAttribute("aria-selected", on ? "true" : "false");
  });
  $("revisar-erro").hidden = true;
  $("revisar-quando").value = "7";
  $("revisar-data").hidden = true;
  renderRevisar();
  const dlg = $("dlg-revisar");
  if (!dlg.open) dlg.showModal();
}
function renderRevisar() {
  const cont = $("revisar-lista");
  cont.innerHTML = "";
  const itens = listaRevisar();
  const hoje = hojeISO();
  const sel = estado.revisar.sel;
  [...sel].forEach((id) => { if (!itens.some((a) => a.id === id)) sel.delete(id); });
  $("revisar-sub").textContent = itens.length
    ? plural(itens.length, "card está", "cards estão") + " com a data vencida. Marque e decida de uma vez."
    : "Nenhuma data vencida aqui.";
  if (!itens.length) cont.appendChild(el("p", "revisar__vazio", "Tudo em dia."));
  let grupoAtual = null;
  itens.forEach((a) => {
    if (estado.revisar.escopo === "todos" && a.estado !== grupoAtual) {
      grupoAtual = a.estado;
      cont.appendChild(el("div", "rev-grupo", labelColuna(a.estado)));
    }
    const row = el("label", "rev-linha");
    const chk = document.createElement("input");
    chk.type = "checkbox";
    chk.checked = sel.has(a.id);
    chk.addEventListener("change", () => { if (chk.checked) sel.add(a.id); else sel.delete(a.id); atualizarSelecaoRevisar(); });
    row.appendChild(chk);
    const tit = el("span", "rev-linha__tit");
    tit.appendChild(el("b", null, a.titulo));
    const small = el("small");
    small.appendChild(quad(a.agencia));
    small.appendChild(document.createTextNode([clienteVisivel(a.cliente), a.prioridade].filter(Boolean).join(" · ")));
    tit.appendChild(small);
    row.appendChild(tit);
    row.appendChild(el("span", "rev-linha__atraso", "venceu há " + diasDesde(a.previsao_conclusao) + " d"));
    cont.appendChild(row);
  });
  atualizarSelecaoRevisar();
}
function atualizarSelecaoRevisar() {
  const n = estado.revisar.sel.size;
  const total = listaRevisar().length;
  $("revisar-sel").textContent = n ? plural(n, "selecionado", "selecionados") : "Nenhum selecionado";
  const todos = $("revisar-todos");
  todos.checked = total > 0 && n === total;
  todos.indeterminate = n > 0 && n < total;
  $("revisar-todos-txt").textContent = total ? "Selecionar todos (" + total + ")" : "Selecionar todos";
  ["btn-lote-reagendar", "btn-lote-priorizar", "btn-lote-cancelar"].forEach((id) => { $(id).disabled = n === 0; });
  $("btn-lote-priorizar").hidden = estado.revisar.escopo !== "banco";
}
function dataEscolhidaRevisar() {
  const q = $("revisar-quando").value;
  if (q === "seg") return proximaSegundaISO();
  if (q === "data") return $("revisar-data").value || null;
  return somarDias(parseInt(q, 10) || 7);
}
async function executarLote(acao, extra, botao) {
  const ids = [...estado.revisar.sel];
  if (!ids.length) return;
  $("revisar-erro").hidden = true;
  if (botao && window.MK && botao.hasAttribute("data-mk-submit")) window.MK.submitState(botao, "loading");
  try {
    const r = await apiJSON("/api/atividades/lote", { method: "POST", body: JSON.stringify(Object.assign({ ids, acao }, extra || {})) });
    const ok = (r && r.ok) || [];
    const falhas = (r && r.falhas) || [];
    if (botao && window.MK && botao.hasAttribute("data-mk-submit")) window.MK.submitState(botao, falhas.length ? "error" : "done");
    const verbo = { reagendar: "reagendados", priorizar: "priorizados", cancelar: "cancelados", mover: "movidos" }[acao] || "atualizados";
    toast(plural(ok.length, "card " + verbo.replace(/s$/, ""), "cards " + verbo) + "." + (falhas.length ? " " + plural(falhas.length, "falhou", "falharam") + "." : ""), falhas.length ? "aviso" : null);
    if (falhas.length) {
      $("revisar-erro").textContent = "Não foi possível: " + falhas.slice(0, 4).map((f) => "#" + f.id + " (" + f.motivo + ")").join("; ") + (falhas.length > 4 ? "..." : "");
      $("revisar-erro").hidden = false;
    }
    estado.revisar.sel = new Set(falhas.map((f) => f.id));
    estado.atividades = await apiJSON("/api/atividades");
    renderRevisar();
    if (estado.modo === "board") render();
    else if (estado.modo === "hoje") abrirHoje();
  } catch (e) {
    if (botao && window.MK && botao.hasAttribute("data-mk-submit")) window.MK.submitState(botao, "error");
    $("revisar-erro").textContent = "Não consegui aplicar: " + e.message;
    $("revisar-erro").hidden = false;
  }
  if (botao && window.MK && botao.hasAttribute("data-mk-submit")) setTimeout(() => window.MK.submitState(botao, "idle"), 1400);
}

/* ---- Métricas ------------------------------------------------------------ */
const COR_AG = { atlas: "var(--ag-atlas)", boreal: "var(--ag-boreal)", pessoal: "var(--ag-pessoal)" };
function fmtNum(x) {
  if (x == null) return "0";
  return Number.isInteger(x) ? String(x) : String(Math.round(x * 10) / 10).replace(".", ",");
}
function popularMetClientes() {
  const sel = $("met-cliente");
  const ag = $("met-agencia").value;
  const atual = sel.value;
  sel.innerHTML = "";
  sel.appendChild(new Option("Todos", ""));
  estado.clientes.filter((c) => !ag || c.agencia === ag).forEach((c) => sel.appendChild(new Option(c.nome, c.nome)));
  if ([...sel.options].some((o) => o.value === atual)) sel.value = atual;
}
async function abrirMetricas() {
  mostrarVisao("metricas");
  popularMetClientes();
  await carregarMetricas();
}
async function carregarMetricas() {
  const cont = $("met-conteudo");
  const ag = $("met-agencia").value, cli = $("met-cliente").value;
  estado.met.agencia = ag;
  estado.met.cliente = cli;
  const q = "?periodo=" + encodeURIComponent(estado.met.periodo) + (ag ? "&agencia=" + encodeURIComponent(ag) : "") + (cli ? "&cliente=" + encodeURIComponent(cli) : "");
  cont.innerHTML = "";
  cont.appendChild(el("p", "carregando", "Carregando..."));
  try {
    renderMetricas(await apiJSON("/api/metricas" + q));
  } catch (e) {
    cont.innerHTML = "";
    cont.appendChild(el("p", "vazio vazio--erro", "Não consegui carregar as métricas: " + e.message));
  }
}
function metStat(n, sub, label, primario) {
  const w = el("div", "met-stat" + (primario ? " met-stat--p" : ""));
  const big = el("div", "met-stat__n");
  const num = el("span", null, String(n));
  num.setAttribute("data-mk-count", "");
  big.appendChild(num);
  if (sub) { big.appendChild(document.createTextNode(" ")); big.appendChild(el("small", null, sub)); }
  w.appendChild(big);
  w.appendChild(el("div", "met-stat__l", label));
  return w;
}
function renderMetricas(d) {
  const cont = $("met-conteudo");
  cont.innerHTML = "";
  const r = d.resumo || {};
  const es = Array.isArray(d.entrada_saida) ? d.entrada_saida : [];
  const criados = es.reduce((s, x) => s + (x.criados || 0), 0);
  const resumo = el("div", "met-resumo");
  resumo.appendChild(metStat(r.total || 0, "", "finalizadas no período", true));
  resumo.appendChild(metStat(criados, "", "criadas no período"));
  resumo.appendChild(metStat(r.dias_com_conclusao || 0, "de " + (r.dias_periodo || 0), "dias com conclusão"));
  resumo.appendChild(metStat(r.melhor_dia || 0, "", "no dia de pico"));
  cont.appendChild(resumo);
  cont.appendChild(el("p", "met-range", "Período: " + fmtData(d.de) + " a " + fmtData(d.ate) + (r.total ? ". Média de " + fmtNum(r.media_dia) + " por dia, mas o trabalho sai concentrado em " + plural(r.dias_com_conclusao || 0, "dia", "dias") + "." : "")));
  const grid = el("div", "met-grid");
  if (es.length) grid.appendChild(metPainelEntradaSaida(es));
  grid.appendChild(metPainelBarras(d));
  grid.appendChild(metPainelAgencia(d));
  grid.appendChild(metPainelCliente(d));
  if (d.idade_abertos) grid.appendChild(metPainelIdade(d.idade_abertos));
  grid.appendChild(metPainelColuna(d.tempo_por_coluna));
  grid.appendChild(metPainelCiclo(d));
  cont.appendChild(grid);
  if (window.MK) window.MK.init(cont);
}
function cabPainel(titulo, sub, largo) {
  const p = el("section", "met-panel" + (largo ? " met-panel--wide" : ""));
  const head = el("div", "met-phead");
  const h = el("h3", "met-ptitulo", titulo);
  if (sub) h.appendChild(el("b", null, sub));
  head.appendChild(h);
  p.appendChild(head);
  return p;
}
function eixo(dias) {
  const axis = el("div", "met-axis");
  const n = dias.length, step = Math.max(1, Math.ceil(n / 8));
  dias.forEach((x, i) => axis.appendChild(el("span", null, (i % step === 0 || i === n - 1) ? String(x.data).slice(8, 10) + "/" + String(x.data).slice(5, 7) : "")));
  return axis;
}
function metPainelEntradaSaida(es) {
  const p = cabPainel("Entrada e saída", "Cards criados e concluídos por dia. Se a entrada passa da saída por semanas, o Banco incha.", true);
  const max = Math.max(1, ...es.map((x) => Math.max(x.criados || 0, x.concluidos || 0)));
  const H = 140;
  const bars = el("div", "met-es");
  es.forEach((x) => {
    const dia = el("div", "met-es__dia");
    dia.title = fmtData(x.data) + ": " + (x.criados || 0) + " criados, " + (x.concluidos || 0) + " concluídos";
    const e = el("span", "e"); e.style.height = Math.round(((x.criados || 0) / max) * H) + "px";
    const s = el("span", "s"); s.style.height = Math.round(((x.concluidos || 0) / max) * H) + "px";
    dia.appendChild(e); dia.appendChild(s);
    bars.appendChild(dia);
  });
  p.appendChild(bars);
  p.appendChild(eixo(es));
  const keys = el("div", "met-keys");
  keys.innerHTML = '<span class="met-key"><i style="background:var(--ds-bar);box-shadow:inset 0 0 0 1px var(--borda)"></i>Criados</span><span class="met-key"><i style="background:var(--texto)"></i>Concluídos</span>';
  p.appendChild(keys);
  return p;
}
function metPainelBarras(d) {
  const p = cabPainel("Finalizadas por dia", "Quantos cards você concluiu a cada dia, e de qual agência.", true);
  if (!(d.resumo && d.resumo.total)) { p.appendChild(el("p", "met-vazio", "Nada finalizado nesse período.")); return p; }
  const dias = d.por_dia || [];
  const maxTot = Math.max(1, ...dias.map((x) => x.total));
  const H = 150, mostrarVal = dias.length <= 31;
  const segs = [["atlas", "met-bseg--cd"], ["boreal", "met-bseg--boreal"], ["pessoal", "met-bseg--pes"]];
  const bars = el("div", "met-chart__bars");
  dias.forEach((x) => {
    const col = el("div", "met-barcol");
    col.appendChild(el("span", "met-barval", mostrarVal && x.total > 0 ? String(x.total) : ""));
    const bar = el("div", "met-bar");
    const hpx = x.total > 0 ? Math.max((x.total / maxTot) * H, 8) : 0;
    bar.style.height = hpx + "px";
    bar.title = fmtData(x.data) + ": " + x.total + (x.total ? " (Atlas " + x.atlas + ", Boreal " + x.boreal + ", Pessoal " + x.pessoal + ")" : "");
    segs.forEach(([k, cls]) => {
      const v = x[k];
      if (v <= 0) return;
      const s = el("div", "met-bseg " + cls);
      s.style.flex = v;
      s.style.background = COR_AG[k];
      if ((v / x.total) * hpx >= 15) s.appendChild(el("span", null, String(v)));
      bar.appendChild(s);
    });
    col.appendChild(bar);
    bars.appendChild(col);
  });
  p.appendChild(bars);
  p.appendChild(eixo(dias));
  const keys = el("div", "met-keys");
  keys.innerHTML = '<span class="met-key"><i style="background:var(--ag-atlas)"></i>Atlas</span><span class="met-key"><i style="background:var(--ag-boreal)"></i>Boreal</span><span class="met-key"><i style="background:var(--ag-pessoal)"></i>Pessoal</span>';
  p.appendChild(keys);
  return p;
}
function metPainelAgencia(d) {
  const p = cabPainel("De quem você concluiu", "Quebra por agência no período.");
  if (!(d.resumo && d.resumo.total)) { p.appendChild(el("p", "met-vazio", "Sem conclusões no período.")); return p; }
  (d.por_agencia || []).forEach((a) => {
    const cor = COR_AG[a.agencia] || "var(--texto-3)";
    const row = el("div", "met-agrow");
    row.innerHTML = '<span class="met-agrow__name"><i style="background:' + cor + '"></i>' + escapar(LABELS_AGENCIA[a.agencia] || a.agencia) + '</span>' +
      '<span class="met-track"><span class="met-fill" style="width:' + (a.pct || 0) + '%;background:' + cor + '"></span></span>' +
      '<span class="met-num">' + a.total + "<small>" + a.pct + "%</small></span>";
    p.appendChild(row);
  });
  const iso = el("p", "met-iso");
  iso.innerHTML = "<b>Isolamento:</b> Atlas e Boreal aparecem sempre separados, nunca somados.";
  p.appendChild(iso);
  return p;
}
function metPainelCliente(d) {
  const p = cabPainel("Por cliente ou projeto", "Os que mais consumiram conclusões.");
  const lista = (d.por_cliente || []).filter((c) => clienteVisivel(c.cliente) || c.total);
  if (!lista.length) { p.appendChild(el("p", "met-vazio", "Sem conclusões no período.")); return p; }
  const maxN = Math.max(1, ...lista.map((c) => c.total));
  lista.forEach((c) => {
    const cor = COR_AG[c.agencia] || "var(--texto-3)";
    const row = el("div", "met-cli");
    row.innerHTML = '<div class="met-cli__top"><span class="met-cli__name"><i style="background:' + cor + '"></i><span>' + escapar(clienteVisivel(c.cliente) || "Interno (" + (LABELS_AGENCIA[c.agencia] || c.agencia) + ")") + '</span></span><span class="met-num">' + c.total + '</span></div>' +
      '<div class="met-cli__bar"><span class="met-fill" style="width:' + Math.round(c.total / maxN * 100) + '%;background:' + cor + '"></span></div>';
    p.appendChild(row);
  });
  return p;
}
function metPainelIdade(idade) {
  const p = cabPainel("Idade dos abertos", "Há quantos dias os cards abertos existem. O que passa de 60 dias pede decisão.");
  // Aceita {faixas:[{faixa,total}]} ou {"0-7": n, ...} ou lista.
  let faixas = [];
  if (Array.isArray(idade)) faixas = idade;
  else if (Array.isArray(idade.faixas)) faixas = idade.faixas;
  else faixas = Object.keys(idade).filter((k) => typeof idade[k] === "number").map((k) => ({ faixa: k, total: idade[k] }));
  faixas = faixas.map((f) => ({ faixa: f.faixa || f.rotulo || f.nome, total: f.total != null ? f.total : (f.n || 0) }));
  const max = Math.max(1, ...faixas.map((f) => f.total));
  if (!faixas.length) { p.appendChild(el("p", "met-vazio", "Sem cards abertos.")); return p; }
  faixas.forEach((f) => {
    const velho = /60/.test(String(f.faixa)) && />|mais|\+/.test(String(f.faixa));
    const row = el("div", "met-idade" + (velho ? " met-idade--velho" : ""));
    row.appendChild(el("span", null, rotuloFaixa(f.faixa)));
    const tr = el("span", "met-idade__track");
    const fill = el("span", "met-idade__fill");
    fill.style.width = Math.round((f.total / max) * 100) + "%";
    tr.appendChild(fill);
    row.appendChild(tr);
    row.appendChild(el("b", null, String(f.total)));
    p.appendChild(row);
  });
  return p;
}
function rotuloFaixa(f) {
  const s = String(f);
  if (/^>\s*60|60\+|mais_60|>60/.test(s)) return "mais de 60 dias";
  const m = s.match(/(\d+)\D+(\d+)/);
  return m ? m[1] + " a " + m[2] + " dias" : s;
}
function metPainelColuna(tpc) {
  const p = cabPainel("Tempo por coluna", "Média de dias que um card fica em cada etapa, pelo histórico de movimentos.");
  let itens = [];
  if (Array.isArray(tpc)) itens = tpc;
  else if (tpc && typeof tpc === "object") itens = Object.keys(tpc).map((k) => ({ estado: k, dias: tpc[k] && typeof tpc[k] === "object" ? tpc[k].media_dias : tpc[k], n: tpc[k] && tpc[k].n }));
  itens = itens.filter((x) => x && x.dias != null);
  if (!itens.length) {
    p.appendChild(el("p", "met-vazio", "Ainda sem histórico suficiente. O quadro passou a registrar cada movimento em 29/09/2026; em algumas semanas este painel mostra onde os cards param."));
    return p;
  }
  const max = Math.max(1, ...itens.map((x) => x.dias || x.media_dias || 0));
  itens.forEach((x) => {
    const dias = x.dias != null ? x.dias : x.media_dias;
    const row = el("div", "met-trow");
    row.innerHTML = '<span class="met-trow__t"><span>' + escapar(labelColuna(x.estado)) + '</span></span><span class="met-trow__v">' + fmtNum(dias) + ' <small>dias</small></span>' +
      '<span class="met-trow__bar"><span class="met-trow__fill" style="width:' + Math.round(dias / max * 100) + '%"></span></span>';
    p.appendChild(row);
  });
  return p;
}
function metPainelCiclo(d) {
  const cic = d.ciclo || {};
  const p = cabPainel("Tempo de ciclo", "Dias entre entrar em execução e concluir.", true);
  if (!cic.considerados) { p.appendChild(el("p", "met-vazio", "Nenhuma conclusão do período passou por Em execução com data registrada.")); return p; }
  const lead = el("div", "met-lead");
  lead.appendChild(metStat(cic.mediana, "dias", "mediana"));
  lead.appendChild(metStat(fmtNum(cic.media), "dias", "média"));
  lead.appendChild(metStat(cic.max, "dias", "mais longa"));
  p.appendChild(lead);
  const maxD = Math.max(1, ...(cic.itens || []).map((i) => i.dias));
  (cic.itens || []).forEach((it) => {
    const row = el("div", "met-trow");
    row.innerHTML = '<span class="met-trow__t"><i style="background:' + (COR_AG[it.agencia] || "var(--texto-3)") + '"></i><span>' + escapar(it.titulo) + '</span></span><span class="met-trow__v">' + it.dias + " <small>" + (it.dias === 1 ? "dia" : "dias") + '</small></span>' +
      '<span class="met-trow__bar"><span class="met-trow__fill" style="width:' + Math.round(it.dias / maxD * 100) + '%"></span></span>';
    p.appendChild(row);
  });
  const nota = el("p", "met-nota");
  nota.innerHTML = "<b>Como ler:</b> dias corridos de calendário, não horas de esforço." + (cic.sem_inicio > 0 ? " " + plural(cic.sem_inicio, "conclusão ficou", "conclusões ficaram") + " de fora por não ter início registrado." : "");
  p.appendChild(nota);
  return p;
}

/* ---- Recorrências -------------------------------------------------------- */
async function abrirRecorrencias() {
  mostrarVisao("recorrencias");
  await carregarRecorrencias();
}
async function carregarRecorrencias() {
  const cont = $("lista-recorrencias");
  try {
    const dados = await apiJSON("/api/recorrencias");
    estado.recorrencias = dados.itens || [];
    renderRecorrencias();
  } catch (e) {
    cont.innerHTML = "";
    cont.appendChild(el("p", "vazio vazio--erro", "Não consegui carregar as recorrências: " + e.message));
  }
}
async function carregarRecorrenciasSilencioso() {
  try { estado.recorrencias = (await apiJSON("/api/recorrencias")).itens || []; } catch (e) {}
  if (estado.modo === "recorrencias") renderRecorrencias();
}
function renderRecorrencias() {
  const cont = $("lista-recorrencias");
  cont.innerHTML = "";
  const itens = estado.recorrencias || [];
  if (!itens.length) { cont.appendChild(el("p", "vazio", "Nenhuma atividade recorrente. Abra um card e use o bloco Recorrência para fazê-lo se repetir.")); return; }
  itens.forEach((r) => {
    const linha = el("div", "rec-linha");
    linha.appendChild(el("span", "rec-linha__traco sq sq--" + r.agencia));
    const centro = el("div", "rec-linha__centro");
    centro.appendChild(el("div", "rec-linha__titulo", r.titulo));
    centro.appendChild(el("div", "rec-linha__meta", clienteVisivel(r.cliente) || LABELS_AGENCIA[r.agencia] || r.agencia));
    linha.appendChild(centro);
    linha.appendChild(el("span", "rec-linha__cad", r.label_cadencia || r.cadencia));
    linha.appendChild(el("span", "rec-linha__prox", r.proxima_geracao ? "próxima " + fmtData(r.proxima_geracao) : ""));
    const del = el("button", "rec-linha__del");
    del.type = "button";
    del.title = "Parar de repetir";
    del.setAttribute("aria-label", "Parar de repetir " + r.titulo);
    del.innerHTML = "&times;";
    del.addEventListener("click", async () => {
      const ok = await confirmar("Parar de repetir", "Esta atividade deixa de se repetir. As ocorrências já criadas continuam no quadro.", "Parar");
      if (!ok) return;
      try {
        await apiJSON("/api/recorrencias/" + r.id, { method: "DELETE" });
        toast("Recorrência encerrada.");
        await carregarRecorrencias();
      } catch (e) { toast("Não consegui encerrar: " + e.message, "erro"); }
    });
    linha.appendChild(del);
    cont.appendChild(linha);
  });
}

/* ---- Drawer de criar e editar ------------------------------------------- */
function setPrioridadeForm(p) {
  estado.prioridadeForm = p;
  document.querySelectorAll("#f-prioridade-grupo .prio-opt").forEach((b) => {
    const on = b.dataset.prio === p;
    b.classList.toggle("is-ativo", on);
    b.setAttribute("aria-checked", on ? "true" : "false");
    b.tabIndex = on ? 0 : -1;
  });
}
function atualizarRotuloPrazo() {
  const etapa = $("f-estado").value;
  const banco = etapa === "banco";
  $("rot-previsao").innerHTML = (banco ? "Lembrar em" : "Prazo") + '<i class="obrig">*</i>';
  $("f-previsao").title = banco ? "No Banco a data é um lembrete de revisão, não um prazo." : "";
}
function atualizarBlocoBloqueio() {
  const a = estado.cardEditado;
  const etapa = $("f-estado").value;
  $("bloco-bloqueio").hidden = !(etapa === "travada" || (a && a.estado === "travada" && $("campo-estado").hidden));
}
function limparErroDrawer() {
  $("drawer-erro").hidden = true;
  document.querySelectorAll("#form-card .is-invalido").forEach((x) => x.classList.remove("is-invalido"));
}
function mostrarErroDrawer(msg, campo) {
  const e = $("drawer-erro");
  e.textContent = msg;
  e.hidden = false;
  if (campo) { campo.classList.add("is-invalido"); campo.focus(); }
}
function previa(texto) {
  const t = (texto || "").trim();
  if (!t) return "vazio";
  const palavras = t.split(/\s+/).length;
  return t.split("\n")[0].slice(0, 90) + " (" + plural(palavras, "palavra", "palavras") + ")";
}
function atualizarPrevias() {
  $("previa-descricao").textContent = previa($("f-descricao").value);
  $("previa-prompt").textContent = previa($("f-prompt").value);
}
function abrirSanfona(det, abrir) {
  if (det.open === abrir) return;
  det.open = abrir;
  det.classList.toggle("mk-open", abrir);
}
function prepararDrawer() {
  limparErroDrawer();
  fecharMenuAcoes();
  const btn = $("btn-salvar");
  if (window.MK) window.MK.submitState(btn, "idle");
}
function abrirNova() {
  estado.editandoId = null;
  estado.cardEditado = null;
  prepararDrawer();
  $("dlg-card-titulo").textContent = "Nova atividade";
  $("form-card").reset();
  const agVisiveis = ["atlas", "boreal", "pessoal"].filter((ag) => !estado.filtros.ocultas.includes(ag));
  const ag = agVisiveis.length === 1 ? agVisiveis[0] : "atlas";
  $("f-agencia").value = ag;
  atualizarDatalist(ag);
  $("f-cliente").value = "";
  setPrioridadeForm("P4");
  $("campo-estado").hidden = false;
  $("f-estado").value = "banco";
  atualizarRotuloPrazo();
  $("bloco-bloqueio").hidden = true;
  $("bloco-delegacao").hidden = true;
  $("bloco-recorrencia").hidden = true;
  $("timeline").hidden = true;
  $("mais-acoes").hidden = true;
  abrirSanfona($("acc-descricao"), true);
  abrirSanfona($("acc-prompt"), false);
  atualizarPrevias();
  atualizarBotaoCadastrar();
  $("dlg-card").showModal();
  setTimeout(() => $("f-titulo").focus(), 50);
}
async function abrirEdicao(id, preCarregada) {
  let a = preCarregada;
  try { a = await apiJSON("/api/atividades/" + id); }
  catch (e) { if (!a) { toast("Não consegui abrir a atividade: " + e.message, "erro"); return; } }
  estado.editandoId = id;
  estado.cardEditado = a;
  estado.eventosCarregados = null;
  prepararDrawer();
  $("dlg-card-titulo").textContent = "Editar atividade";
  $("f-titulo").value = a.titulo || "";
  $("f-descricao").value = a.descricao || "";
  $("f-prompt").value = a.prompt || "";
  $("f-agencia").value = a.agencia;
  atualizarDatalist(a.agencia);
  $("f-cliente").value = a.cliente || "";
  setPrioridadeForm(a.prioridade || "P4");
  $("f-data-inicio").value = a.data_inicio || "";
  $("f-previsao").value = a.previsao_conclusao || "";

  // Etapa editável nas colunas do quadro (dá para mover sem arrastar, até pelo teclado).
  const naColuna = COLUNAS_PADRAO.includes(a.estado);
  $("campo-estado").hidden = !naColuna;
  if (naColuna) $("f-estado").value = a.estado;
  atualizarRotuloPrazo();
  $("f-motivo").value = a.motivo_bloqueio || "";
  $("f-condicao").value = a.condicao_desbloqueio || "";
  $("f-revisao").value = a.data_revisao || "";
  atualizarBlocoBloqueio();

  const delegada = a.estado === "delegada";
  $("bloco-delegacao").hidden = !delegada;
  const selResp = $("f-responsavel");
  selResp.innerHTML = "";
  responsaveis().forEach((r) => selResp.appendChild(new Option(r, r)));
  if (a.responsavel && !responsaveis().includes(a.responsavel)) selResp.appendChild(new Option(a.responsavel, a.responsavel));
  selResp.value = a.responsavel || (responsaveis()[0] || "");
  $("f-checkin").value = a.data_checkin || "";

  const fora = ["arquivada", "cancelada", "excluida"].includes(a.estado);
  $("mais-acoes").hidden = false;
  $("btn-delegar-atividade").hidden = delegada || fora || a.estado === "finalizada";
  $("btn-devolver-atividade").hidden = !delegada;
  $("btn-cancelar-atividade").hidden = fora;
  $("btn-excluir-atividade").hidden = a.estado === "excluida";
  if (a.estado === "excluida") {
    $("btn-cancelar-atividade").hidden = true;
  }

  const recorrivel = !fora;
  $("bloco-recorrencia").hidden = !recorrivel;
  if (recorrivel) montarBlocoRecorrencia(a);

  const desc = (a.descricao || "").trim(), pr = (a.prompt || "").trim();
  abrirSanfona($("acc-descricao"), !!desc && desc.length <= 600);
  abrirSanfona($("acc-prompt"), !!pr && pr.length <= 300);
  abrirSanfona($("bloco-recorrencia"), false);
  atualizarPrevias();

  $("timeline").hidden = false;
  mostrarAbaTimeline("comentarios");
  renderTimeline(a.comentarios || []);
  $("f-comentario").value = "";
  atualizarBotaoCadastrar();
  if (!$("dlg-card").open) $("dlg-card").showModal();
  ajustarAlturasDrawer();
}
function montarBlocoRecorrencia(a) {
  const regra = (estado.recorrencias || []).find((r) => r.ativa !== false && r.origem_atividade_id === a.id);
  estado.recorrenciaAtual = regra || null;
  $("rec-status").hidden = !regra;
  $("rec-form").hidden = !!regra;
  if (regra) {
    const prox = regra.proxima_geracao ? " Próxima ocorrência em " + fmtData(regra.proxima_geracao) + "." : "";
    $("rec-status-txt").textContent = "Esta atividade se repete: " + (regra.label_cadencia || regra.cadencia) + "." + prox;
    $("previa-recorrencia").textContent = (regra.label_cadencia || regra.cadencia) + (regra.proxima_geracao ? ", próxima " + fmtData(regra.proxima_geracao) : "");
  } else {
    $("f-rec-cadencia").value = "";
    $("f-rec-intervalo").value = "";
    $("campo-rec-intervalo").hidden = true;
    $("previa-recorrencia").textContent = "não repete";
  }
}
async function criarRecorrenciaAtual() {
  const id = estado.editandoId;
  if (id == null) return;
  const cad = $("f-rec-cadencia").value;
  if (!cad) { mostrarErroDrawer("Escolha uma cadência para repetir.", $("f-rec-cadencia")); return; }
  const corpo = { cadencia: cad };
  if (cad === "custom") {
    const n = parseInt($("f-rec-intervalo").value, 10);
    if (!n || n < 1) { mostrarErroDrawer("Diga de quantos em quantos dias repetir.", $("f-rec-intervalo")); return; }
    corpo.intervalo_dias = n;
  }
  try {
    const regra = await apiJSON("/api/atividades/" + id + "/recorrencia", { method: "POST", body: JSON.stringify(corpo) });
    limparErroDrawer();
    toast("Recorrência criada." + (regra.proxima_geracao ? " Próxima em " + fmtData(regra.proxima_geracao) + "." : ""));
    await carregarRecorrenciasSilencioso();
    const a = await apiJSON("/api/atividades/" + id).catch(() => null);
    if (a) montarBlocoRecorrencia(a);
  } catch (e) { mostrarErroDrawer("Não consegui criar a recorrência: " + e.message); }
}
async function cancelarRecorrenciaAtual() {
  const regra = estado.recorrenciaAtual;
  if (!regra) return;
  const ok = await confirmar("Parar de repetir", "Esta atividade deixa de se repetir. As ocorrências já criadas continuam no quadro.", "Parar");
  if (!ok) return;
  try {
    await apiJSON("/api/recorrencias/" + regra.id, { method: "DELETE" });
    toast("Recorrência encerrada.");
    await carregarRecorrenciasSilencioso();
    const a = estado.editandoId != null ? await apiJSON("/api/atividades/" + estado.editandoId).catch(() => null) : null;
    if (a) montarBlocoRecorrencia(a);
  } catch (e) { mostrarErroDrawer("Não consegui encerrar a recorrência: " + e.message); }
}

/* Linha do tempo: comentários e histórico */
function mostrarAbaTimeline(aba) {
  estado.abaTimeline = aba;
  document.querySelectorAll("#timeline-aba button").forEach((b) => {
    const on = b.dataset.aba === aba;
    b.classList.toggle("on", on);
    b.setAttribute("aria-selected", on ? "true" : "false");
  });
  $("timeline-novo").hidden = aba !== "comentarios";
}
function renderTimeline(comentarios) {
  const lista = $("timeline-lista");
  lista.innerHTML = "";
  if (!comentarios.length) { lista.appendChild(el("div", "coment coment--auto", "Sem comentários ainda.")); return; }
  comentarios.forEach((c) => {
    const auto = /^(Travada|Destravada|Finalizada|Cancelada|Delegada|Devolvida|Reagendada|Priorizada|Restaurada|Movida)\b/.test(c.texto);
    const item = el("div", "coment" + (auto ? " coment--auto" : ""));
    item.appendChild(el("div", null, c.texto));
    item.appendChild(el("div", "coment__data", fmtDataHora(c.data_criacao)));
    lista.appendChild(item);
  });
}
const NOMES_CAMPO = { titulo: "Título", prioridade: "Prioridade", previsao_conclusao: "Prazo", agencia: "Agência", cliente: "Cliente", data_revisao: "Revisão", data_checkin: "Check-in", estado: "Etapa", data_inicio: "Início", responsavel: "Responsável", motivo_bloqueio: "Motivo do bloqueio", condicao_desbloqueio: "Condição de desbloqueio", descricao: "Descrição", prompt: "Prompt", data_conclusao: "Conclusão" };
function autorLegivel(autor) {
  if (!autor || autor === "dono") return "você";
  if (autor.startsWith("token:")) return autor.slice(6);
  if (autor === "basic") return "script";
  if (autor === "sistema") return "sistema";
  return autor;
}
function valorLegivel(campo, v) {
  if (v == null || v === "") return "vazio";
  if (/data|previsao/.test(campo || "") && /^\d{4}-\d{2}-\d{2}/.test(v)) return fmtData(v);
  if (campo === "estado" || campo === "etapa") return labelColuna(v);
  if (campo === "agencia") return LABELS_AGENCIA[v] || v;
  return v;
}
function textoEvento(ev) {
  const t = ev.tipo || "";
  if (t === "criar" || t === "criada") return "Criada" + (ev.para ? " em " + labelColuna(ev.para) : "");
  if (t === "mover" || t === "movida") return "Movida de " + labelColuna(ev.de) + " para " + labelColuna(ev.para);
  if ((t === "editar" || t === "editada") && (ev.campo === "descricao" || ev.campo === "prompt")) return (NOMES_CAMPO[ev.campo]) + " alterado";
  if (t === "comentar") return "Comentou";
  if (t === "editar" || t === "editada") return (NOMES_CAMPO[ev.campo] || ev.campo || "Campo") + ": " + valorLegivel(ev.campo, ev.de) + " para " + valorLegivel(ev.campo, ev.para);
  const nomes = { delegar: "Delegada", devolver: "Trazida de volta", cancelar: "Cancelada", arquivar: "Arquivada", excluir: "Movida para a lixeira", restaurar: "Restaurada", reagendar: "Reagendada", lote: "Alterada em lote" };
  let s = nomes[t] || t;
  if (ev.para && t !== "excluir") s += " (" + valorLegivel(ev.campo, ev.para) + ")";
  return s;
}
async function carregarHistorico() {
  const lista = $("timeline-lista");
  lista.innerHTML = "";
  lista.appendChild(el("p", "carregando", "Carregando histórico..."));
  try {
    const r = await apiJSON("/api/atividades/" + estado.editandoId + "/eventos");
    const evs = Array.isArray(r) ? r : (r.itens || r.eventos || []);
    lista.innerHTML = "";
    if (!evs.length) { lista.appendChild(el("div", "coment coment--auto", "Sem histórico registrado. O quadro registra cada mudança desde 29/09/2026.")); return; }
    evs.forEach((ev) => {
      const row = el("div", "evento");
      const q = el("span", "evento__quando", fmtDataHora(ev.quando));
      row.appendChild(q);
      const txt = el("span", null, textoEvento(ev) + " ");
      txt.appendChild(el("span", "evento__autor", "por " + autorLegivel(ev.autor)));
      row.appendChild(txt);
      lista.appendChild(row);
    });
  } catch (e) {
    lista.innerHTML = "";
    lista.appendChild(el("div", "coment coment--auto", "Não consegui carregar o histórico: " + e.message));
  }
}

async function salvarCard(ev) {
  ev.preventDefault();
  limparErroDrawer();
  const btn = $("btn-salvar");
  const titulo = $("f-titulo").value.trim();
  if (!titulo) { mostrarErroDrawer("Escreva um título.", $("f-titulo")); return; }
  const previsao = $("f-previsao").value || null;
  if (!previsao) { mostrarErroDrawer("Toda atividade nasce com data: escolha o " + ($("f-estado").value === "banco" ? "lembrete" : "prazo") + ".", $("f-previsao")); return; }
  const base = {
    titulo,
    descricao: $("f-descricao").value.trim(),
    prompt: $("f-prompt").value.trim(),
    agencia: $("f-agencia").value,
    cliente: ($("f-cliente").value || "").trim() || "interno",
    prioridade: estado.prioridadeForm,
    data_inicio: $("f-data-inicio").value || null,
    previsao_conclusao: previsao,
  };
  const etapa = $("f-estado").value || "banco";
  const bloqueio = {
    motivo_bloqueio: $("f-motivo").value.trim(),
    condicao_desbloqueio: $("f-condicao").value.trim(),
    data_revisao: $("f-revisao").value || null,
  };
  const precisaBloqueio = !$("bloco-bloqueio").hidden;
  if (precisaBloqueio && (!bloqueio.motivo_bloqueio || !bloqueio.condicao_desbloqueio || !bloqueio.data_revisao)) {
    const faltando = !bloqueio.motivo_bloqueio ? $("f-motivo") : (!bloqueio.condicao_desbloqueio ? $("f-condicao") : $("f-revisao"));
    mostrarErroDrawer("Travada precisa de motivo, condição de desbloqueio e data de revisão.", faltando);
    return;
  }
  if (window.MK) window.MK.submitState(btn, "loading");
  try {
    if (estado.editandoId == null) {
      base.estado = etapa;
      if (etapa === "travada") Object.assign(base, bloqueio);
      await apiJSON("/api/atividades", { method: "POST", body: JSON.stringify(base) });
      estado.msgSalvo = "Atividade criada em " + labelColuna(etapa) + ".";
    } else {
      const a = estado.cardEditado || {};
      if (precisaBloqueio) Object.assign(base, bloqueio);
      if (!$("bloco-delegacao").hidden) {
        base.responsavel = $("f-responsavel").value || null;
        base.data_checkin = $("f-checkin").value || null;
      }
      await apiJSON("/api/atividades/" + estado.editandoId, { method: "PUT", body: JSON.stringify(base) });
      // Mudou a etapa no seletor: move pelo mesmo caminho do arraste (regras de WIP e trava).
      if (!$("campo-estado").hidden && etapa !== a.estado) {
        const corpo = { estado: etapa };
        if (etapa === "travada") Object.assign(corpo, bloqueio);
        try {
          await apiJSON("/api/atividades/" + estado.editandoId + "/mover", { method: "PATCH", body: JSON.stringify(corpo) });
        } catch (e) {
          if (e.status !== 409) throw e;
          const ok = await confirmar("Passar do limite?", e.message + " Quer mover assim mesmo?", "Mover assim mesmo");
          if (!ok) throw Object.assign(new Error("Os campos foram salvos, mas o card ficou em " + labelColuna(a.estado) + "."), { parcial: true });
          await apiJSON("/api/atividades/" + estado.editandoId + "/mover", { method: "PATCH", body: JSON.stringify(Object.assign(corpo, { confirmar_wip: true })) });
        }
        if (etapa === "finalizada") comemorarConclusao({}, a.estado);
      }
      estado.msgSalvo = "Atividade salva.";
    }
    // Lembrete futuro no Banco sai do quadro até a data: avisa, para o card não parecer perdido.
    const etapaFinal = estado.editandoId == null || !$("campo-estado").hidden ? etapa : (estado.cardEditado || {}).estado;
    if (etapaFinal === "banco" && previsao > hojeISO()) {
      estado.msgSalvo += " Fica fora do quadro até " + fmtData(previsao) + " (veja em \"agendados\", no topo).";
    }
    if (window.MK) window.MK.submitState(btn, "done");
    setTimeout(async () => {
      if ($("dlg-card").open) $("dlg-card").close();
      toast(estado.msgSalvo);
      await recarregarModo();
    }, MENOS_MOVIMENTO ? 0 : 450);
  } catch (e) {
    if (window.MK) window.MK.submitState(btn, "error");
    mostrarErroDrawer((e.parcial ? "" : "Não consegui salvar: ") + e.message);
    setTimeout(() => { if (window.MK) window.MK.submitState(btn, "idle"); }, 2200);
    if (e.parcial) await recarregarModo();
  }
}
async function comentar() {
  const txt = $("f-comentario").value.trim();
  if (!txt || estado.editandoId == null) return;
  try {
    await apiJSON("/api/atividades/" + estado.editandoId + "/comentarios", { method: "POST", body: JSON.stringify({ texto: txt }) });
    const a = await apiJSON("/api/atividades/" + estado.editandoId);
    renderTimeline(a.comentarios || []);
    $("f-comentario").value = "";
    limparErroDrawer();
  } catch (e) { mostrarErroDrawer("Não consegui comentar: " + e.message); }
}
async function cancelarAtividade() {
  fecharMenuAcoes();
  if (estado.editandoId == null) return;
  const ok = await confirmar("Cancelar atividade", "Ela sai do quadro e fica guardada no histórico, sem contar como concluída.", "Cancelar atividade");
  if (!ok) return;
  try {
    await apiJSON("/api/atividades/" + estado.editandoId + "/cancelar", { method: "POST" });
    $("dlg-card").close();
    toast("Atividade cancelada.");
    await recarregarModo();
  } catch (e) { mostrarErroDrawer("Não consegui cancelar: " + e.message); }
}
async function excluirAtividade() {
  fecharMenuAcoes();
  const id = estado.editandoId;
  if (id == null) return;
  const ok = await confirmar("Mover para a lixeira", "A atividade sai do quadro e vai para a lixeira, com os comentários. Dá para restaurar em Arquivadas, aba Lixeira.", "Mover para a lixeira");
  if (!ok) return;
  try {
    await apiJSON("/api/atividades/" + id, { method: "DELETE" });
    $("dlg-card").close();
    toast("Movida para a lixeira.", null, { rotulo: "Desfazer", fn: () => restaurar(id) });
    await recarregarModo();
  } catch (e) { mostrarErroDrawer("Não consegui mover para a lixeira: " + e.message); }
}
async function devolverAtividadeAtual() {
  fecharMenuAcoes();
  const id = estado.editandoId;
  if (id == null) return;
  try {
    await apiJSON("/api/atividades/" + id + "/devolver", { method: "POST", body: JSON.stringify({ estado: "banco" }) });
    $("dlg-card").close();
    toast("Trouxe de volta para o Banco.");
    await recarregarModo();
  } catch (e) { mostrarErroDrawer("Não consegui trazer de volta: " + e.message); }
}
function fecharMenuAcoes() {
  $("menu-acoes").hidden = true;
  $("btn-mais-acoes").setAttribute("aria-expanded", "false");
}
async function recarregarModo() {
  if (estado.modo === "arquivadas") await carregarArquivadas();
  else if (estado.modo === "delegadas") await carregarDelegadas();
  else if (estado.modo === "hoje") await abrirHoje();
  else if (estado.modo === "recorrencias") await carregarRecorrencias();
  else if (estado.modo === "metricas") await carregarMetricas();
  else await carregarBoard();
  atualizarBadgeDelegadas();
}

/* ---- Modais auxiliares --------------------------------------------------- */
function pedirBloqueio() {
  return new Promise((resolve) => {
    const dlg = $("dlg-bloqueio");
    $("b-motivo").value = "";
    $("b-condicao").value = "";
    $("b-revisao").value = "";
    $("bloqueio-erro").hidden = true;
    const form = $("form-bloqueio"), voltar = $("btn-bloqueio-cancela");
    function fechar(v) {
      form.removeEventListener("submit", aoEnviar);
      voltar.removeEventListener("click", aoCancelar);
      dlg.removeEventListener("cancel", aoCancelar);
      if (dlg.open) dlg.close();
      resolve(v);
    }
    function aoEnviar(e) {
      e.preventDefault();
      const motivo = $("b-motivo").value.trim(), condicao = $("b-condicao").value.trim(), revisao = $("b-revisao").value;
      if (!motivo || !condicao || !revisao) {
        $("bloqueio-erro").textContent = "Preencha os três campos para travar.";
        $("bloqueio-erro").hidden = false;
        (!motivo ? $("b-motivo") : (!condicao ? $("b-condicao") : $("b-revisao"))).focus();
        return;
      }
      fechar({ motivo_bloqueio: motivo, condicao_desbloqueio: condicao, data_revisao: revisao });
    }
    function aoCancelar(e) { if (e) e.preventDefault(); fechar(null); }
    form.addEventListener("submit", aoEnviar);
    voltar.addEventListener("click", aoCancelar);
    dlg.addEventListener("cancel", aoCancelar);
    dlg.showModal();
    setTimeout(() => $("b-motivo").focus(), 50);
  });
}
function confirmar(titulo, texto, rotuloSim) {
  return new Promise((resolve) => {
    const dlg = $("dlg-confirma");
    $("confirma-titulo").textContent = titulo;
    $("confirma-texto").textContent = texto;
    const sim = $("confirma-sim"), nao = $("confirma-nao");
    sim.textContent = rotuloSim || "Confirmar";
    function fechar(v) {
      sim.removeEventListener("click", aoSim);
      nao.removeEventListener("click", aoNao);
      dlg.removeEventListener("cancel", aoNao);
      if (dlg.open) dlg.close();
      resolve(v);
    }
    function aoSim() { fechar(true); }
    function aoNao(e) { if (e) e.preventDefault(); fechar(false); }
    sim.addEventListener("click", aoSim);
    nao.addEventListener("click", aoNao);
    dlg.addEventListener("cancel", aoNao);
    dlg.showModal();
    setTimeout(() => nao.focus(), 30);
  });
}

/* ---- Tema, sessão -------------------------------------------------------- */
function alternarTema() {
  const novo = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", novo);
  try { localStorage.setItem("kanban-tema", novo); } catch (e) {}
}
async function sair() {
  estado.saindo = true;
  try { await api("/api/logout", { method: "POST" }); } catch (e) {}
  window.location.href = "/login";
}

/* ---- Copiar, leitor, alturas -------------------------------------------- */
async function copiarTexto(txt) {
  if (!txt) return false;
  if (navigator.clipboard && window.isSecureContext) {
    try { await navigator.clipboard.writeText(txt); return true; } catch (e) {}
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = txt;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    const abertos = document.querySelectorAll("dialog[open]");
    (abertos.length ? abertos[abertos.length - 1] : document.body).appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch (e) { return false; }
}
const CAMPOS_TEXTO = { "f-descricao": "Descrição", "f-prompt": "Prompt" };
function ajustarAltura(id) {
  const ta = $(id);
  if (!ta.offsetParent) return;
  ta.style.height = "auto";
  ta.style.height = Math.min(ta.scrollHeight + 2, Math.round(window.innerHeight * 0.45)) + "px";
}
function ajustarAlturasDrawer() { Object.keys(CAMPOS_TEXTO).forEach(ajustarAltura); }
function confirmarNoBotao(btn, rotulo, ok) {
  const original = btn.dataset.rotulo || btn.textContent;
  btn.dataset.rotulo = original;
  btn.textContent = rotulo;
  btn.classList.toggle("is-copiado", !!ok);
  btn.disabled = true;
  setTimeout(() => { btn.textContent = original; btn.classList.remove("is-copiado"); btn.disabled = false; }, 1500);
}
async function copiarCampoDrawer(id, btn) {
  const txt = $(id).value.trim();
  if (!txt) { confirmarNoBotao(btn, "Vazio", false); return; }
  const ok = await copiarTexto(txt);
  confirmarNoBotao(btn, ok ? "Copiado" : "Não copiou", ok);
}
function abrirLeitor(id, btn) {
  const txt = $(id).value;
  if (!txt.trim()) { if (btn) confirmarNoBotao(btn, "Vazio", false); return; }
  $("leitor-titulo").textContent = $("f-titulo").value.trim() || CAMPOS_TEXTO[id] || "Texto";
  $("leitor-meta").textContent = (CAMPOS_TEXTO[id] || "Texto") + " · " + plural(txt.trim().split(/\s+/).length, "palavra", "palavras");
  $("leitor-texto").textContent = txt;
  $("dlg-leitor").showModal();
  $("leitor-texto").scrollTop = 0;
}

/* ---- Cadastro de cliente pelo drawer ------------------------------------ */
function clienteJaConhecido(nome, agencia) {
  const alvo = nome.trim().toLowerCase();
  if (!alvo || alvo === "interno") return true;
  return estado.clientes.some((c) => c.agencia === agencia && c.nome.trim().toLowerCase() === alvo);
}
function atualizarBotaoCadastrar() {
  const btn = $("btn-cadastrar-cliente");
  const nome = $("f-cliente").value.trim();
  const ag = $("f-agencia").value;
  const novo = !clienteJaConhecido(nome, ag);
  btn.hidden = !novo;
  if (novo) btn.textContent = 'Cadastrar "' + nome + '" em ' + (LABELS_AGENCIA[ag] || ag);
}
async function cadastrarClienteAtual() {
  const btn = $("btn-cadastrar-cliente");
  const nome = $("f-cliente").value.trim(), agencia = $("f-agencia").value;
  if (!nome || clienteJaConhecido(nome, agencia)) { btn.hidden = true; return; }
  try {
    const r = await apiJSON("/api/clientes", { method: "POST", body: JSON.stringify({ nome, agencia }) });
    if (!r.ja_existia) estado.clientes.push({ nome: r.nome, agencia: r.agencia });
    atualizarDatalist(agencia);
    popularSelectClientes();
    confirmarNoBotao(btn, "Cadastrado", true);
    setTimeout(atualizarBotaoCadastrar, 1550);
  } catch (e) { confirmarNoBotao(btn, "Não consegui cadastrar", false); }
}

/* ---- Atalhos de teclado -------------------------------------------------- */
function digitando(alvo) {
  return !!alvo && (/^(input|textarea|select)$/i.test(alvo.tagName || "") || alvo.isContentEditable);
}
function onTeclaGlobal(e) {
  if (e.key === "Escape") {
    if (!$("filtros-conteudo").hidden) { abrirFiltros(false); $("btn-filtros").focus(); return; }
    if (!$("menu-acoes").hidden) { e.preventDefault(); fecharMenuAcoes(); $("btn-mais-acoes").focus(); return; }
    if ($("lateral").classList.contains("is-aberta")) { abrirLateral(false); return; }
  }
  if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing || digitando(e.target) || document.querySelector("dialog[open]")) return;
  if (e.key === "n" || e.key === "N") { e.preventDefault(); abrirNova(); }
  else if (e.key === "/") {
    e.preventDefault();
    if (estado.modo !== "board") irPara("board");
    setTimeout(() => $("filtro-busca").focus(), 0);
  }
}

/* ---- Eventos ------------------------------------------------------------- */
function ligarEventos() {
  $("btn-nova").addEventListener("click", abrirNova);
  $("btn-tema").addEventListener("click", alternarTema);
  $("btn-sair").addEventListener("click", sair);
  document.querySelectorAll("#nav-visoes [data-visao], #nav-mobile [data-visao]").forEach((b) => {
    b.addEventListener("click", () => irPara(b.dataset.visao));
  });
  $("btn-mais").addEventListener("click", () => abrirLateral(!$("lateral").classList.contains("is-aberta")));
  $("btn-lateral-fechar").addEventListener("click", () => abrirLateral(false));
  $("lateral-veu").addEventListener("click", () => abrirLateral(false));

  // Filtros
  $("btn-filtros").addEventListener("click", (e) => { e.stopPropagation(); abrirFiltros(); });
  $("filtros-conteudo").addEventListener("click", (e) => e.stopPropagation());
  document.addEventListener("click", () => { if (!$("filtros-conteudo").hidden) abrirFiltros(false); if (!$("menu-acoes").hidden) fecharMenuAcoes(); });
  let tBusca = null;
  $("filtro-busca").addEventListener("input", () => { clearTimeout(tBusca); tBusca = setTimeout(() => { lerFiltros(); render(); }, 160); });
  $("filtro-busca").addEventListener("keydown", (e) => { if (e.key === "Escape") { $("filtro-busca").value = ""; lerFiltros(); render(); $("filtro-busca").blur(); } });
  ["filtro-prioridade", "filtro-esconder-concluidas", "filtro-semana", "filtro-atrasadas", "filtro-agendadas", "filtro-cliente"].forEach((id) => {
    $(id).addEventListener("change", () => { lerFiltros(); render(); });
  });
  document.querySelectorAll("#filtro-agencias .ag-toggle").forEach((b) => {
    b.addEventListener("click", () => {
      b.setAttribute("aria-pressed", b.getAttribute("aria-pressed") === "false" ? "true" : "false");
      lerFiltros();
      popularSelectClientes();
      lerFiltros();
      render();
    });
  });
  $("btn-limpar-filtros").addEventListener("click", limparFiltros);

  // Faixa do Banco e revisão em lote
  $("btn-revisar-banco").addEventListener("click", () => abrirRevisar("banco"));
  $("btn-faixa-adiar").addEventListener("click", () => {
    try { localStorage.setItem("kanban-faixa-adiada", hojeISO()); } catch (e) {}
    atualizarFaixa();
  });
  $("btn-tentar-de-novo").addEventListener("click", () => { $("erro-carga").hidden = true; (estado.tentarDeNovo || carregarBoard)(); });
  $("btn-revisar-fechar").addEventListener("click", () => $("dlg-revisar").close());
  document.querySelectorAll("#revisar-escopo button").forEach((b) => b.addEventListener("click", () => abrirRevisar(b.dataset.escopo)));
  $("revisar-todos").addEventListener("change", () => {
    const sel = estado.revisar.sel;
    if ($("revisar-todos").checked) listaRevisar().forEach((a) => sel.add(a.id)); else sel.clear();
    renderRevisar();
  });
  $("revisar-quando").addEventListener("change", () => {
    const data = $("revisar-quando").value === "data";
    $("revisar-data").hidden = !data;
    if (data) { $("revisar-data").min = hojeISO(); $("revisar-data").focus(); }
  });
  $("btn-lote-reagendar").addEventListener("click", () => {
    const data = dataEscolhidaRevisar();
    if (!data) { $("revisar-erro").textContent = "Escolha a nova data."; $("revisar-erro").hidden = false; $("revisar-data").focus(); return; }
    executarLote("reagendar", { data }, $("btn-lote-reagendar"));
  });
  $("btn-lote-priorizar").addEventListener("click", () => executarLote("priorizar", {}, $("btn-lote-priorizar")));
  $("btn-lote-cancelar").addEventListener("click", async () => {
    const n = estado.revisar.sel.size;
    const ok = await confirmar("Cancelar em lote", plural(n, "card sai", "cards saem") + " do quadro e ficam no histórico como cancelados.", "Cancelar " + plural(n, "card", "cards"));
    if (ok) executarLote("cancelar", {}, $("btn-lote-cancelar"));
  });

  // Arquivadas e lixeira
  document.querySelectorAll("#arq-aba button").forEach((b) => b.addEventListener("click", () => {
    estado.arq.aba = b.dataset.aba;
    estado.arq.limite = 150;
    document.querySelectorAll("#arq-aba button").forEach((x) => { const on = x === b; x.classList.toggle("on", on); x.setAttribute("aria-selected", on ? "true" : "false"); });
    $("arq-busca").placeholder = estado.arq.aba === "lixeira" ? "Buscar na lixeira" : "Buscar nas arquivadas";
    carregarArquivadas();
  }));
  let tArq = null;
  $("arq-busca").addEventListener("input", () => { clearTimeout(tArq); tArq = setTimeout(() => { estado.arq.busca = $("arq-busca").value; estado.arq.limite = 150; renderArquivadas(); }, 160); });

  // Métricas
  $("met-periodo").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    $("met-periodo").querySelectorAll("button").forEach((x) => { x.classList.toggle("on", x === b); x.setAttribute("aria-selected", x === b ? "true" : "false"); });
    estado.met.periodo = parseInt(b.dataset.d, 10) || 0;
    carregarMetricas();
  });
  $("met-agencia").addEventListener("change", () => { popularMetClientes(); carregarMetricas(); });
  $("met-cliente").addEventListener("change", carregarMetricas);

  // Drawer
  document.querySelectorAll("[data-fechar]").forEach((b) => b.addEventListener("click", () => $("dlg-card").close()));
  $("form-card").addEventListener("submit", salvarCard);
  $("btn-comentar").addEventListener("click", comentar);
  $("f-comentario").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); comentar(); } });
  $("btn-mais-acoes").addEventListener("click", (e) => {
    e.stopPropagation();
    const abrir = $("menu-acoes").hidden;
    $("menu-acoes").hidden = !abrir;
    $("btn-mais-acoes").setAttribute("aria-expanded", abrir ? "true" : "false");
    if (abrir) { const primeiro = $("menu-acoes").querySelector("button:not([hidden])"); if (primeiro) primeiro.focus(); }
  });
  $("menu-acoes").addEventListener("click", (e) => e.stopPropagation());
  // Esc com o menu aberto fecha só o menu, não o card inteiro.
  $("dlg-card").addEventListener("cancel", (e) => {
    if (!$("menu-acoes").hidden) { e.preventDefault(); fecharMenuAcoes(); $("btn-mais-acoes").focus(); }
  });
  $("menu-acoes").addEventListener("keydown", (e) => {
    const itens = [...$("menu-acoes").querySelectorAll("button:not([hidden])")];
    const i = itens.indexOf(document.activeElement);
    if (e.key === "ArrowDown") { e.preventDefault(); (itens[i + 1] || itens[0]).focus(); }
    if (e.key === "ArrowUp") { e.preventDefault(); (itens[i - 1] || itens[itens.length - 1]).focus(); }
  });
  $("btn-delegar-atividade").addEventListener("click", delegarAtividadeAtual);
  $("btn-devolver-atividade").addEventListener("click", devolverAtividadeAtual);
  $("btn-cancelar-atividade").addEventListener("click", cancelarAtividade);
  $("btn-excluir-atividade").addEventListener("click", excluirAtividade);
  document.querySelectorAll("#f-prioridade-grupo .prio-opt").forEach((b) => {
    b.addEventListener("click", () => setPrioridadeForm(b.dataset.prio));
    b.addEventListener("keydown", (e) => {
      const ordem = ["P1", "P2", "P3", "P4"];
      const i = ordem.indexOf(estado.prioridadeForm);
      let alvo = null;
      if (e.key === "ArrowRight" || e.key === "ArrowDown") alvo = ordem[Math.min(3, i + 1)];
      if (e.key === "ArrowLeft" || e.key === "ArrowUp") alvo = ordem[Math.max(0, i - 1)];
      if (alvo) { e.preventDefault(); setPrioridadeForm(alvo); document.querySelector('#f-prioridade-grupo [data-prio="' + alvo + '"]').focus(); }
    });
  });
  document.querySelectorAll("#atalhos-data button").forEach((b) => b.addEventListener("click", () => {
    $("f-previsao").value = b.dataset.dias === "seg" ? proximaSegundaISO() : somarDias(parseInt(b.dataset.dias, 10));
    $("f-previsao").classList.remove("is-invalido");
  }));
  $("f-agencia").addEventListener("change", () => { atualizarDatalist($("f-agencia").value); atualizarBotaoCadastrar(); });
  $("f-estado").addEventListener("change", () => { atualizarRotuloPrazo(); atualizarBlocoBloqueio(); });
  $("f-rec-cadencia").addEventListener("change", () => { $("campo-rec-intervalo").hidden = $("f-rec-cadencia").value !== "custom"; });
  $("btn-rec-criar").addEventListener("click", criarRecorrenciaAtual);
  $("btn-rec-cancelar").addEventListener("click", cancelarRecorrenciaAtual);
  document.querySelectorAll("#timeline-aba button").forEach((b) => b.addEventListener("click", () => {
    mostrarAbaTimeline(b.dataset.aba);
    if (b.dataset.aba === "historico") carregarHistorico();
    else renderTimeline((estado.cardEditado && estado.cardEditado.comentarios) || []);
  }));
  $("btn-desc-copiar").addEventListener("click", () => copiarCampoDrawer("f-descricao", $("btn-desc-copiar")));
  $("btn-desc-expandir").addEventListener("click", () => abrirLeitor("f-descricao", $("btn-desc-expandir")));
  $("btn-prompt-copiar").addEventListener("click", () => copiarCampoDrawer("f-prompt", $("btn-prompt-copiar")));
  $("btn-prompt-expandir").addEventListener("click", () => abrirLeitor("f-prompt", $("btn-prompt-expandir")));
  ["f-descricao", "f-prompt"].forEach((id) => $(id).addEventListener("input", () => { ajustarAltura(id); atualizarPrevias(); }));
  ["acc-descricao", "acc-prompt"].forEach((id) => $(id).addEventListener("toggle", () => setTimeout(ajustarAlturasDrawer, 20)));
  $("btn-leitor-copiar").addEventListener("click", async () => {
    const ok = await copiarTexto($("leitor-texto").textContent);
    confirmarNoBotao($("btn-leitor-copiar"), ok ? "Copiado" : "Não copiou", ok);
  });
  $("btn-leitor-fechar").addEventListener("click", () => $("dlg-leitor").close());
  $("dlg-leitor").addEventListener("click", (e) => { if (e.target === $("dlg-leitor")) $("dlg-leitor").close(); });
  $("f-cliente").addEventListener("input", atualizarBotaoCadastrar);
  $("btn-cadastrar-cliente").addEventListener("click", cadastrarClienteAtual);
  ["f-titulo", "f-previsao", "f-motivo", "f-condicao", "f-revisao"].forEach((id) => $(id).addEventListener("input", () => $(id).classList.remove("is-invalido")));

  document.addEventListener("keydown", onTeclaGlobal);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) verificarAtualizacao(); });
  setInterval(verificarAtualizacao, 5 * 60 * 1000);
}

/* ---- Início --------------------------------------------------------------- */
async function iniciar() {
  ligarEventos();
  restaurarFiltros();
  try { estado.config = await apiJSON("/api/config"); }
  catch (e) { estado.config = { estados_colunas: COLUNAS_PADRAO, labels_colunas: LABELS_PADRAO, wip_limit: 3 }; }
  try { estado.clientes = await apiJSON("/api/clientes"); } catch (e) { estado.clientes = []; }
  try { estado.recorrencias = (await apiJSON("/api/recorrencias")).itens || []; } catch (e) { estado.recorrencias = []; }
  popularSelectClientes();
  let inicial = "board";
  try { const v = localStorage.getItem("kanban-visao"); if (v && VISOES[v]) inicial = v; } catch (e) {}
  if (inicial === "board") { mostrarVisao("board"); await carregarBoard(); }
  else { await carregarBoard(true); irPara(inicial); }
  atualizarBadgeTriagem();
  atualizarBadgeDelegadas();
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", iniciar);
else iniciar();
