// Revisar datas vencidas em lote. Módulo nativo (R8); a entrada é /static/app.js.
import { estado } from "./estado.js";
import { api, apiJSON } from "./api.js";
import { $, clienteVisivel, diasDesde, el, hojeISO, plural, proximaSegundaISO, quad, somarDias, toast } from "./util.js";
import { bancoVencido, labelColuna, motivoCurto, vencidoAberto } from "./regras.js";
import { render } from "./quadro.js";
import { abrirHoje } from "./hoje.js";

/* ---- Revisar datas vencidas (lote) -------------------------------------- */
export function listaRevisar() {
  const hoje = hojeISO();
  const base = estado.revisar.escopo === "banco" ? estado.atividades.filter((a) => bancoVencido(a, hoje)) : estado.atividades.filter((a) => vencidoAberto(a, hoje));
  return base.sort((a, b) => String(a.previsao_conclusao).localeCompare(String(b.previsao_conclusao)) || a.id - b.id);
}
export function abrirRevisar(escopo) {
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
export function renderRevisar() {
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
export function atualizarSelecaoRevisar() {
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
export function dataEscolhidaRevisar() {
  const q = $("revisar-quando").value;
  if (q === "seg") return proximaSegundaISO();
  if (q === "data") return $("revisar-data").value || null;
  return somarDias(parseInt(q, 10) || 7);
}
export async function executarLote(acao, extra, botao) {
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
      $("revisar-erro").textContent = "Não foi possível: " + falhas.slice(0, 4).map((f) => "#" + f.id + " (" + motivoCurto(f.motivo) + ")").join("; ") + (falhas.length > 4 ? "..." : "");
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
