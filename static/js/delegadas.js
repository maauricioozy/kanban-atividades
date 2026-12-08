// Delegadas. Módulo nativo (R8); a entrada é /static/app.js.
import { ICONE_CHECK, ICONE_VOLTAR, LABELS_AGENCIA, estado, iniciais, responsaveis } from "./estado.js";
import { api, apiJSON } from "./api.js";
import { $, clienteVisivel, el, fmtData, plural, toast } from "./util.js";
import { comemorarConclusao, pontoDe } from "./quadro.js";
import { irPara, mostrarVisao } from "./navegacao.js";
import { TEXTO_FALHA_REDE, avisoCalmo, esqueletoLista, estadoVazio } from "./telas.js";
import { abrirEdicao, fecharMenuAcoes, mostrarErroDrawer, recarregarModo } from "./drawer.js";

/* ---- Delegadas ---------------------------------------------------------- */
export async function atualizarBadgeDelegadas() {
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
export async function abrirDelegadas() {
  mostrarVisao("delegadas");
  esqueletoLista($("lista-delegadas"), 6);
  await carregarDelegadas();
}
export async function carregarDelegadas() {
  try {
    const d = await apiJSON("/api/delegadas");
    estado.delegadas = d.itens || [];
    renderDelegadas(estado.delegadas);
  } catch (e) {
    const lista = $("lista-delegadas");
    lista.innerHTML = "";
    avisoCalmo(lista, "Não consegui carregar as delegadas agora", TEXTO_FALHA_REDE, carregarDelegadas);
  }
  atualizarBadgeDelegadas();
}
export function contarCobrar(itens) { return itens.filter((a) => a.checkin_status === "vencido" || a.checkin_status === "hoje").length; }
export function renderDelegadas(itens) {
  const lista = $("lista-delegadas");
  lista.innerHTML = "";
  if (!itens.length) {
    estadoVazio(lista, "pessoas", "Nada delegado agora. Quando você passar uma tarefa para o time, pelo card ou pela triagem, ela aparece aqui.", ["Abrir o quadro", () => irPara("board")]);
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
  // Quem tem cobrança vem primeiro; depois quem tem mais tarefas.
  grupos.sort((a, b) => (contarCobrar(b.itens) - contarCobrar(a.itens)) || (b.itens.length - a.itens.length));
  const grade = el("div", "deleg-grade");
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
    grade.appendChild(bloco);
  });
  lista.appendChild(grade);
}
export function criarLinhaDelegada(a) {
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
export function icoAcao(svg, titulo, fn, cls) {
  const b = el("button", cls || "hacao");
  b.type = "button";
  b.title = titulo;
  b.setAttribute("aria-label", titulo);
  b.innerHTML = svg;
  b.addEventListener("click", fn);
  return b;
}
export function chipCheckin(a) {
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
export async function finalizarDelegada(id, origem) {
  const ponto = pontoDe(origem);
  try {
    await apiJSON("/api/atividades/" + id + "/mover", { method: "PATCH", body: JSON.stringify({ estado: "finalizada" }) });
    comemorarConclusao(ponto, "delegada");
    toast("Delegada concluída.");
    await carregarDelegadas();
  } catch (e) { toast("Não consegui concluir: " + e.message, "erro"); }
}
export async function devolverDelegada(id) {
  try {
    await apiJSON("/api/atividades/" + id + "/devolver", { method: "POST", body: JSON.stringify({ estado: "banco" }) });
    toast("Trouxe de volta para o Banco.");
    await carregarDelegadas();
  } catch (e) { toast("Não consegui trazer de volta: " + e.message, "erro"); }
}
export function pedirDelegacao(sub) {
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
export async function delegarAtividadeAtual() {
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
