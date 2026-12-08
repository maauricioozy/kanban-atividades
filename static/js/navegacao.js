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
  // M1: a tela nova esmaece e sobe 8 px. Só a área principal participa (a lateral fica parada).
  if (mudou && estado.carregado && !MENOS_MOVIMENTO && document.startViewTransition && !document.hidden) {
    try {
      const vt = document.startViewTransition(() => trocarVisaoDOM(modo));
      [vt.ready, vt.finished, vt.updateCallbackDone].forEach((p) => p && p.catch(() => {}));
      return;
    } catch (e) {}
  }
  trocarVisaoDOM(modo);
}
export function trocarVisaoDOM(modo) {
  Object.keys(VISOES).forEach((m) => { $(VISOES[m]).hidden = m !== modo; });
  $("ferramentas-quadro").hidden = modo !== "board";
  $("col-abas").hidden = modo !== "board";
  $("titulo-visao").textContent = TITULOS_VISAO[modo] || "Quadro";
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
