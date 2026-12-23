// Filtros do quadro e sua persistência. Módulo nativo (R8); a entrada é /static/app.js.
import { estado } from "./estado.js";
import { $, fimDaSemanaISO, hojeISO } from "./util.js";
import { bancoAgendado, estaAtrasada, popularSelectClientes } from "./regras.js";
import { render } from "./quadro.js";

/* ---- Filtros ------------------------------------------------------------ */
function textoDeBusca(valor) {
  return (valor || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR");
}

export function aplicarFiltros(lista, incluirAgendadas) {
  const f = estado.filtros;
  const fimSemana = f.semana ? fimDaSemanaISO() : null;
  const hoje = hojeISO();
  const busca = textoDeBusca(f.busca.trim());
  // A busca sempre acha o card agendado: escondido do quadro, nunca perdido.
  const mostraAgendadas = incluirAgendadas || f.agendadas || !!busca;
  return lista.filter((a) => {
    if (!mostraAgendadas && bancoAgendado(a, hoje)) return false;
    if (f.ocultas.includes(a.agencia)) return false;
    if (f.atrasadas && !estaAtrasada(a, hoje)) return false;
    if (f.cliente && a.cliente !== f.cliente) return false;
    if (f.prioridade && a.prioridade !== f.prioridade) return false;
    if (f.esconderConcluidas && a.estado === "finalizada") return false;
    if (busca && !(textoDeBusca(a.titulo).includes(busca) || textoDeBusca(a.cliente).includes(busca))) return false;
    if (fimSemana && (!a.previsao_conclusao || a.previsao_conclusao > fimSemana)) return false;
    return true;
  });
}
export function contarFiltrosAtivos() {
  const f = estado.filtros;
  return (f.busca.trim() ? 1 : 0) + f.ocultas.length + (f.cliente ? 1 : 0) + (f.prioridade ? 1 : 0) +
    (f.esconderConcluidas ? 1 : 0) + (f.semana ? 1 : 0) + (f.atrasadas ? 1 : 0) + (f.agendadas ? 1 : 0);
}
export function atualizarFiltrosUI(qtd) {
  const f = estado.filtros;
  const nPop = (window.matchMedia("(max-width: 860px)").matches ? f.ocultas.length : 0) + (f.cliente ? 1 : 0) + (f.prioridade ? 1 : 0) + (f.esconderConcluidas ? 1 : 0) + (f.semana ? 1 : 0) + (f.atrasadas ? 1 : 0) + (f.agendadas ? 1 : 0);
  const btn = $("btn-filtros");
  btn.textContent = "Filtros" + (nPop ? " · " + nPop : "");
  btn.classList.toggle("is-ativo", nPop > 0);
  const n = contarFiltrosAtivos();
  const res = $("filtros-resultado");
  res.hidden = n === 0;
  if (n) res.textContent = "mostrando " + qtd + " de " + estado.atividades.length;
}
export function lerFiltros() {
  estado.filtrando = true;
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
export function limparFiltros() {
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
export function salvarFiltros() {
  try {
    const f = estado.filtros;
    localStorage.setItem("kanban-filtros", JSON.stringify({ ocultas: f.ocultas, prioridade: f.prioridade, esconderConcluidas: f.esconderConcluidas }));
  } catch (e) {}
}
export function restaurarFiltros() {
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
export function abrirFiltros(abrir) {
  const pop = $("filtros-conteudo");
  const vai = abrir == null ? pop.hidden : abrir;
  pop.hidden = !vai;
  $("btn-filtros").setAttribute("aria-expanded", vai ? "true" : "false");
}
