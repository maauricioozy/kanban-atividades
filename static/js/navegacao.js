// Navegação entre as visões e lateral. Módulo nativo (R8); a entrada é /static/app.js.
import { MENOS_MOVIMENTO, TITULOS_VISAO, estado } from "./estado.js";
import { $, el } from "./util.js";
import { abrirFiltros } from "./filtros.js";
import { carregarBoard, render } from "./quadro.js";
import { abrirHoje } from "./hoje.js";
import { abrirTriagem } from "./triagem.js";
import { abrirDelegadas } from "./delegadas.js";
import { abrirMetricas } from "./metricas.js";
import { abrirRecorrencias } from "./recorrencias.js";
import { abrirArquivadas } from "./arquivadas.js";

/* ---- Navegação entre visões -------------------------------------------- */
export const VISOES = { board: "board", hoje: "visao-hoje", triagem: "visao-triagem", delegadas: "visao-delegadas", recorrencias: "visao-recorrencias", metricas: "visao-metricas", arquivadas: "visao-arquivadas" };
export function mostrarVisao(modo) {
  const mudou = estado.modo !== modo;
  estado.modo = modo;
  // Trocar o conteúdo imediatamente, inclusive se outro clique vier durante a animação.
  trocarVisaoDOM(modo);
  const tela = $(VISOES[modo]);
  if (mudou && estado.carregado && !MENOS_MOVIMENTO && !document.hidden && tela?.animate) {
    tela.animate([{ opacity: .6, transform: "translateY(4px)" }, { opacity: 1, transform: "none" }],
      { duration: 155, easing: "ease-out" });
  }
}
export function trocarVisaoDOM(modo) {
  if (estado.modo !== modo) return;
  Object.keys(VISOES).forEach((m) => { $(VISOES[m]).hidden = m !== modo; });
  document.body.dataset.visao = modo;
  $("linha-dia").hidden = modo !== "board";
  if (modo !== "board") $("atalhos-dia").hidden = true;
  $("ferramentas-quadro").hidden = modo !== "board";
  $("col-abas").hidden = modo !== "board";
  if (modo !== "board" || !estado.carregado) $("titulo-visao").textContent = TITULOS_VISAO[modo] || "Quadro";
  if (modo !== "board") { $("resumo-fluxo").textContent = ""; $("faixa-banco").hidden = true; }
  abrirFiltros(false);
  document.querySelectorAll("#nav-visoes [data-visao], #nav-mobile [data-visao]").forEach((b) => {
    const ativo = b.dataset.visao === modo;
    b.classList.toggle("is-ativo", ativo);
    if (ativo) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
  });
  moverIndicadorNav();
  abrirLateral(false);
  try { localStorage.setItem("kanban-visao", modo); } catch (e) {}
}
// M15: um único realce na lateral, que desliza até o item ativo em vez de pular.
export function moverIndicadorNav(seco) {
  const nav = $("nav-visoes");
  if (!nav) return;
  let ind = nav.querySelector(".nav-indicador");
  if (!ind) {
    ind = el("span", "nav-indicador");
    ind.setAttribute("aria-hidden", "true");
    nav.prepend(ind);
    nav.classList.add("tem-indicador");
    seco = true;
  }
  const ativo = nav.querySelector(".ds-nav.is-ativo");
  if (!ativo || !ativo.offsetParent) { ind.style.opacity = "0"; return; }
  if (seco || MENOS_MOVIMENTO) ind.classList.add("is-seco");
  ind.style.opacity = "1";
  ind.style.width = ativo.offsetWidth + "px";
  ind.style.height = ativo.offsetHeight + "px";
  ind.style.transform = "translate(" + ativo.offsetLeft + "px," + ativo.offsetTop + "px)";
  if (ind.classList.contains("is-seco")) { void ind.offsetWidth; requestAnimationFrame(() => ind.classList.remove("is-seco")); }
}
export function irPara(modo) {
  if (modo === "board") { mostrarVisao("board"); render(); carregarBoard(true); }
  else if (modo === "hoje") abrirHoje();
  else if (modo === "triagem") abrirTriagem();
  else if (modo === "delegadas") abrirDelegadas();
  else if (modo === "recorrencias") abrirRecorrencias();
  else if (modo === "metricas") abrirMetricas();
  else if (modo === "arquivadas") abrirArquivadas();
}
export function abrirLateral(abrir) {
  const lat = $("lateral");
  const vai = !!abrir;
  lat.classList.toggle("is-aberta", vai);
  $("lateral-veu").hidden = !vai;
  $("btn-mais").setAttribute("aria-expanded", vai ? "true" : "false");
}
