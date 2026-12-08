// Atalhos de teclado. Módulo nativo (R8); a entrada é /static/app.js.
import { TITULOS_VISAO, estado } from "./estado.js";
import { $ } from "./util.js";
import { abrirFiltros } from "./filtros.js";
import { pontoDe } from "./quadro.js";
import { abrirLateral, irPara } from "./navegacao.js";
import { persistirMover } from "./movimento.js";
import { abrirEdicao, abrirNova, fecharMenuAcoes } from "./drawer.js";
import { abrirPaleta } from "./paleta.js";
import { tratarTeclaTriagem } from "./triagem.js";

/* ---- Atalhos de teclado -------------------------------------------------- */
export function digitando(alvo) {
  return !!alvo && (/^(input|textarea|select)$/i.test(alvo.tagName || "") || alvo.isContentEditable);
}
export function abrirPop(id, botaoId, abrir) {
  const pop = $(id);
  const vai = abrir == null ? pop.hidden : abrir;
  pop.hidden = !vai;
  $(botaoId).setAttribute("aria-expanded", vai ? "true" : "false");
  if (vai && id === "menu-conta") { const f = pop.querySelector("button"); if (f) f.focus(); }
}
export function onTeclaGlobal(e) {
  if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === "k" || e.key === "K")) {
    const outro = document.querySelector("dialog[open]:not(#paleta)");
    if (!outro) { e.preventDefault(); abrirPaleta(); }
    return;
  }
  if (e.key === "Escape") {
    if (!$("menu-conta").hidden) { abrirPop("menu-conta", "btn-conta", false); $("btn-conta").focus(); return; }
    if (!$("pop-atalhos").hidden) { abrirPop("pop-atalhos", "btn-atalhos", false); $("btn-atalhos").focus(); return; }
    if (!$("filtros-conteudo").hidden) { abrirFiltros(false); $("btn-filtros").focus(); return; }
    if (!$("menu-acoes").hidden) { e.preventDefault(); fecharMenuAcoes(); $("btn-mais-acoes").focus(); return; }
    if ($("lateral").classList.contains("is-aberta")) { abrirLateral(false); return; }
  }
  if (estado.modo === "triagem" && !e.isComposing && !digitando(e.target) && !document.querySelector("dialog[open]")) {
    if (tratarTeclaTriagem(e)) return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing || digitando(e.target) || document.querySelector("dialog[open]")) return;
  const telas = Object.keys(TITULOS_VISAO);
  if (/^[1-9]$/.test(e.key) && telas[+e.key - 1]) { e.preventDefault(); irPara(telas[+e.key - 1]); return; }
  if (e.key === "?") {
    e.preventDefault();
    const aberta = !$("pop-atalhos").hidden;
    abrirPop("menu-conta", "btn-conta", false);
    abrirPop("pop-atalhos", "btn-atalhos", !aberta);
    return;
  }
  // E, C e M só valem com o foco num card: nada acontece com um card que não está à vista.
  const noCard = e.target.closest && e.target.closest(".card[data-id]");
  if (noCard && !e.shiftKey) {
    const id = Number(noCard.dataset.id);
    const k = e.key.toLowerCase();
    if (k === "e") { e.preventDefault(); abrirEdicao(id); return; }
    if (k === "m") { e.preventDefault(); estado.cardSelecionado = String(id); abrirPaleta("mover"); return; }
    if (k === "c") {
      e.preventDefault();
      const a = estado.atividades.find((x) => x.id === id);
      if (a && a.estado !== "finalizada") persistirMover(id, a.estado, { estado: "finalizada" }, pontoDe(noCard));
      return;
    }
  }
  if (e.key === "n" || e.key === "N") { e.preventDefault(); abrirNova(); }
  else if (e.key === "/") {
    e.preventDefault();
    if (estado.modo !== "board") irPara("board");
    setTimeout(() => $("filtro-busca").focus(), 0);
  }
}
