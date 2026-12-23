// A visão diária usa os mesmos cartões, filtros, cronômetro e operações do quadro completo.
import { estado, LABELS_AGENCIA } from "./estado.js";
import { apiJSON } from "./api.js";
import { $, clienteVisivel, compararPorPrazo, diasDesde, duracaoFoco, el, fmtData, hojeISO, inicioSemanaISO, plural, somarDias, toast } from "./util.js";
import { abrirFiltros, aplicarFiltros, lerFiltros, limparFiltros } from "./filtros.js";
import { bancoAgendado, execCheia, pedirMovimento, limiteExec, contarEstado, datasDoCard } from "./regras.js";
import { abrirEdicao, recarregarModo } from "./drawer.js";
import { abrirRevisar } from "./revisar.js";
import { escolherColunaMovel, render } from "./quadro.js";

const celular = window.matchMedia("(max-width: 860px)");
let layout = "dia", grupo = "bloqueios";
function acao(txt, classe, fn) {
  const b = el("button", classe, txt);
  b.type = "button";
  b.addEventListener("click", e => { e.stopPropagation(); fn(b); });
  return b;
}
export function mudarLayout(modo) {
  const destino = ["banco", "finalizada"].includes(modo) ? modo : null;
  layout = destino ? "completo" : modo;
  // Um atalho abre a etapa por enquanto. Só os botões de visão mudam a preferência.
  if (!destino) {
    try { localStorage.setItem("kanban-layout", layout); } catch {}
  }
  if (destino && celular.matches) escolherColunaMovel(destino);
  render();
  if (celular.matches) window.scrollTo(0, 0);
  if (destino) {
    const col = $("board").querySelector(".coluna--" + destino);
    col?.querySelector(".coluna__nome")?.focus({ preventScroll: true });
    if (!celular.matches) col?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
}
function sugestao(exec, fila) {
  const proxima = [...exec, ...fila].sort(compararPorPrazo)[0];
  if (!proxima) return acao("Escolher uma tarefa do Banco", "proxima", () => {
    if (estado.modo === "hoje") $("btn-quadro").click();
    mudarLayout("banco");
  });
  const b = acao("", "proxima", () => abrirEdicao(proxima.id));
  b.append(el("b", "", proxima.estado === "em_execucao" ? "Em execução" : "Próxima tarefa"),
    el("span", "", proxima.titulo));
  b.title = proxima.titulo + " · Prazo, prioridade e ordem da fila";
  return b;
}
export function painelDecisao(exec, fila, travadas) {
  const p = el("section", "hpainel h-decisao");
  p.append(sugestao(exec, fila), acao(travadas.length ? "Revisar bloqueios" : "Revisão semanal",
    "btn btn--ghost", () => abrirSemana(travadas.length ? "bloqueios" : "p1")));
  return p;
}
export function botaoIniciar(a) {
  const b = acao(execCheia(a.id) ? "Escolher troca" : "Iniciar atividade", "dia-iniciar", async btn => {
    if (btn.disabled) return;
    btn.disabled = true;
    try {
      const r = await pedirMovimento(a.id, { estado: "em_execucao", versao: a.atualizado_em }, a.titulo);
      if (!r) return;
      if (r.troca) window.focoAtividade?.encerrar(r.troca.id);
      toast(r.troca ? "Troca concluída." : "Atividade em execução.", null, {
        rotulo: "Desfazer", fn: async () => {
          try {
            const mover = r.troca
              ? { estado: "em_execucao", trocar_com: a.id, destino_do_outro: "priorizada", versao: r.troca.versao, versao_outro: r.atualizado_em }
              : { estado: "priorizada", versao: r.atualizado_em };
            await apiJSON("/api/atividades/" + (r.troca?.id || a.id) + "/mover", { method: "PATCH", body: JSON.stringify(mover) });
            toast("Movimento desfeito.");
          } catch (e) { toast("Não consegui desfazer. " + e.message, "erro"); }
          await recarregarModo();
        },
      });
      if (celular.matches) escolherColunaMovel("em_execucao");
      await recarregarModo();
    } catch (e) { toast(e.message, "erro"); await recarregarModo(); }
    finally { btn.disabled = false; }
  });
  b.title = b.textContent + " · " + a.titulo;
  return b;
}
export function botaoFoco(a) {
  const b = acao("Focar", "dia-focar", () => window.focoAtividade?.alternar(a.id));
  b.dataset.focoId = String(a.id);
  b.title = "Cronometrar " + a.titulo;
  return b;
}
async function reverAmanha(a, btn) {
  btn.disabled = true;
  try {
    await apiJSON("/api/atividades/" + a.id, { method: "PUT",
      body: JSON.stringify({ data_revisao: somarDias(1), versao: a.atualizado_em }) });
    toast("Revisão agendada para amanhã. O prazo foi mantido.");
    await recarregarModo();
  } catch (e) { toast(e.message, "erro"); }
  finally { btn.disabled = false; }
}
export function acoesDoDia(card, a) {
  if (!["em_execucao", "priorizada", "travada"].includes(a.estado)) return;
  const rodape = el("div", "dia-acoes");
  if (a.estado === "em_execucao") {
    rodape.append(botaoFoco(a));
    rodape.append(el("small", "foco-total", a.foco_segundos ? duracaoFoco(a.foco_segundos) : ""));
    const concluir = card.querySelector(".card-check");
    concluir.append(el("span", "", "Concluir"));
    rodape.append(concluir);
    card.querySelector(".card__acoes").remove();
  } else if (a.estado === "priorizada") {
    rodape.append(botaoIniciar(a));
  } else {
    rodape.append(acao("Revisar", "dia-rever", () => abrirEdicao(a.id)));
    if (a.data_revisao <= hojeISO()) rodape.append(acao("Rever amanhã", "dia-amanha", b => reverAmanha(a, b)));
  }
  card.append(rodape);
}
function desenharResumo(visiveis, filtra) {
  const banco = aplicarFiltros(estado.atividades, true).filter(a => a.estado === "banco");
  const depois = banco.filter(a => bancoAgendado(a)).length;
  const fim = visiveis.filter(a => a.estado === "finalizada");
  const hoje = hojeISO(), daSemana = somarDias(-6);
  const atalho = $("abrir-banco");
  atalho.querySelector("span").textContent = plural(banco.length, "atividade", "atividades");
  atalho.title = (banco.length - depois) + " até 7 dias · " + depois + " depois";
  const feitas = $("abrir-finalizadas");
  feitas.querySelector("span").textContent = fim.filter(a => a.data_conclusao === hoje).length + " hoje";
  feitas.title = fim.length + " finalizadas · " + fim.filter(a => a.data_conclusao >= daSemana && a.data_conclusao <= hoje).length + " em 7 dias";
  feitas.hidden = estado.filtros.esconderConcluidas;
  // O Banco inclui lembretes futuros. Indicar o recorte ao lado do total.
  const col = $("board").querySelector(".coluna--banco");
  if (!col) return;
  let periodo = col.querySelector(".periodo-banco");
  if (!periodo) {
    periodo = acao("", "periodo-banco", () => {
      $("filtro-agendadas").checked = !estado.filtros.agendadas;
      lerFiltros();
      render();
    });
    col.querySelector(".coluna__cabecalho").after(periodo);
  }
  periodo.hidden = filtra || !depois;
  if (!periodo.hidden) {
    col.querySelector(".coluna__contador").textContent = String(banco.length);
    periodo.setAttribute("aria-expanded", String(estado.filtros.agendadas));
    periodo.textContent = estado.filtros.agendadas ? "Ocultar " + depois + " após 7 dias" :
      (banco.length - depois) + " até 7 dias · Ver +" + depois;
    periodo.title = atalho.title;
  }
}

// Sem data-id, dentro da área de arraste. A abertura persiste enquanto as sugestões não mudam.
export function filaVazia(visiveis) {
  const banco = visiveis.filter(a => a.estado === "banco").sort(compararPorPrazo).slice(0, 3);
  const sig = JSON.stringify(banco.map(a => [a.id, a.atualizado_em, a.previsao_conclusao, a.titulo]));
  return { chave: "fila-vazia", sig, criar: () => {
    const painel = el("div", "fila-vazia");
    painel.innerHTML = '<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m12 3 3 6 6.5.9-4.8 4.5 1.2 6.6-5.9-3.2L6 21l1.2-6.6-4.7-4.5L9 9z"/></svg>';
    painel.append(el("span", "", "Nenhuma priorizada"));
    if (!banco.length) return painel;
    painel.append(el("small", "dica-arraste", "Arraste uma atividade do Banco para cá."));
    const opcoes = el("details", "sugestoes-banco");
    opcoes.append(el("summary", "", "Ver sugestões do Banco"));
    for (const a of banco) {
      const b = acao("", "sugestao-banco", () => abrirEdicao(a.id));
      b.title = "Abrir para revisar ou priorizar";
      b.append(el("span", "", a.titulo), el("small", "", [a.prioridade, clienteVisivel(a.cliente) || LABELS_AGENCIA[a.agencia],
        fmtData(a.previsao_conclusao)].filter(Boolean).join(" · ")));
      opcoes.append(b);
    }
    opcoes.append(acao("Ver Banco", "btn btn--texto", () => mudarLayout("banco")));
    painel.append(opcoes);
    return painel;
  } };
}

export function atualizarDia(visiveis, filtra) {
  const board = $("board");
  board.dataset.layout = filtra ? "resultados" : layout;
  board.classList.toggle("sem-acertos", filtra && !visiveis.length);
  $("data-diaria").textContent = new Date().toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" }).replace("-feira", "");
  $("titulo-visao").textContent = "Quadro";
  $("modos-quadro").hidden = filtra;
  board.classList.toggle("sem-finalizadas", estado.filtros.esconderConcluidas);
  $("modos-quadro").querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", String(layout === b.dataset.layout)));
  $("decisao").textContent = filtra ? plural(visiveis.length, "resultado", "resultados") : "";
  $("limpar-resultados").hidden = !filtra;
  $("col-abas").hidden = filtra || layout !== "completo";
  $("atalhos-dia").hidden = filtra || layout !== "dia";
  const hoje = hojeISO();
  const vencidas = visiveis.filter(a => a.estado === "travada" && a.data_revisao && a.data_revisao < hoje);
  const pulo = $("ir-revisoes");
  pulo.hidden = filtra || layout !== "dia" || !vencidas.length;
  if (!pulo.hidden) pulo.querySelector("span").textContent = plural(vencidas.length, "revisão vencida", "revisões vencidas") + " em Travadas";
  const ativas = [...$("filtro-agencias").querySelectorAll('[aria-pressed="true"]')];
  const total = $("filtro-agencias").querySelectorAll("button").length;
  $("frentes-rotulo").textContent = ativas.length === total ? "Todos os espaços" :
    ativas.length === 1 ? ativas[0].textContent : ativas.length ? ativas.length + " espaços" : "Nenhum espaço";
  const cheia = contarEstado("em_execucao") >= limiteExec();
  board.querySelectorAll(".dia-iniciar").forEach(b => {
    b.textContent = cheia ? "Escolher troca" : "Iniciar";
    b.title = b.textContent + " · " + b.closest(".card").querySelector(".card__titulo").textContent;
  });
  marcarSemana();
  desenharResumo(visiveis, filtra);
  window.focoAtividade?.atualizar();
  if ($("dlg-semana").open) renderSemana();
}
function listaSemana() {
  const base = estado.atividades.filter(a => !estado.filtros.ocultas.includes(a.agencia));
  return {
    bloqueios: base.filter(a => a.estado === "travada").sort((a,b) => String(a.data_revisao).localeCompare(String(b.data_revisao))),
    p1: base.filter(a => a.estado === "banco" && a.prioridade === "P1").sort(compararPorPrazo),
    antigas: base.filter(a => ["priorizada","banco","em_execucao"].includes(a.estado) && diasDesde(a.atualizado_em || a.data_criacao) >= 7).sort(compararPorPrazo),
  };
}
export function renderSemana() {
  const grupos = listaSemana();
  const lista = $("lista-semana");
  $("nota-semana").textContent = ({
    bloqueios: "Confira o prazo, a próxima revisão e o que falta para liberar.",
    p1: "Confira as prioridades máximas, inclusive as agendadas. Abra uma tarefa para mudar a prioridade.",
    antigas: "Tarefas sem atualização há pelo menos sete dias.",
  })[grupo] + (estado.filtros.ocultas.length ? " Somente espaços visíveis." : "");
  document.querySelectorAll(".semana-grupos button").forEach(b => {
    b.classList.toggle("on", b.dataset.grupo === grupo);
    b.setAttribute("aria-pressed", String(b.dataset.grupo === grupo));
    b.dataset.nome ||= b.textContent;
    b.textContent = b.dataset.nome + " · " + grupos[b.dataset.grupo].length;
  });
  lista.replaceChildren();
  for (const a of grupos[grupo]) {
    const row = acao("", "semana-item", () => abrirEdicao(a.id));
    const datas = datasDoCard(a, hojeISO()).map(d => d.txt);
    row.append(el("small", "", [a.prioridade, LABELS_AGENCIA[a.agencia], clienteVisivel(a.cliente)].filter(Boolean).join(" · ")), el("b", "", a.titulo));
    if (a.estado === "travada") row.append(el("span", "", a.motivo_bloqueio + " → " + a.condicao_desbloqueio));
    row.append(el("small", "", datas.join("   /   ")));
    lista.append(row);
  }
  if (!lista.children.length) lista.append(el("p", "semana-vazia", "Nenhuma atividade para revisar neste grupo."));
}
function abrirSemana(chave) {
  grupo = chave;
  renderSemana();
  $("dlg-semana").showModal();
}
function marcarSemana() {
  let feita = false;
  try { feita = localStorage.getItem("kanban-revisao") === inicioSemanaISO(); } catch {}
  $("abrir-semana").querySelector("span").textContent = feita ? "Revisão feita ✓" : "Revisão semanal";
  $("abrir-semana").title = feita ? "Revisão marcada como feita neste navegador" : "Revisar prioridades e bloqueios desta semana";
}
function ajustarCabecalho() {
  const agencias = $("filtro-agencias"), semana = $("abrir-semana");
  $("frentes-quadro").open = false;
  if (celular.matches) {
    $("filtros-conteudo").prepend(agencias);
    $("filtros-conteudo").append(semana);
  } else {
    $("frentes-quadro").append(agencias);
    $("ir-revisoes").before(semana);
  }
}
export function iniciarDiario() {
  ajustarCabecalho();
  celular.addEventListener("change", ajustarCabecalho);
  const frentes = $("frentes-quadro");
  const fechar = e => { if (!frentes.contains(e.target)) frentes.open = false; };
  document.addEventListener("click", fechar, true);
  document.addEventListener("focusin", fechar);
  frentes.addEventListener("keydown", e => {
    if (e.key === "Escape" && frentes.open) {
      e.stopPropagation();
      frentes.open = false;
      frentes.querySelector("summary").focus();
    }
  });
  $("menu-quadro").onclick = () => $("btn-mais").click();
  $("modos-quadro").querySelectorAll("button").forEach(b => b.onclick = () => mudarLayout(b.dataset.layout));
  $("limpar-resultados").onclick = limparFiltros;
  $("resumo-fluxo").addEventListener("click", e => { if (e.target.closest("button")) abrirFiltros(false); }, true);
  $("ir-revisoes").onclick = () => {
    const alvo = $("board").querySelector(".coluna--travada .revisao-vencida");
    if (!alvo) return;
    alvo.scrollIntoView({ block: "center" });
    alvo.focus({ preventScroll: true });
  };
  try { if (localStorage.getItem("kanban-layout") === "completo") layout = "completo"; } catch {}
  $("abrir-banco").onclick = () => mudarLayout("banco");
  $("abrir-finalizadas").onclick = () => mudarLayout("finalizada");
  $("abrir-semana").onclick = () => {
    abrirFiltros(false);
    abrirSemana(listaSemana().bloqueios.length ? "bloqueios" : "p1");
  };
  $("fechar-semana").onclick = () => $("dlg-semana").close();
  $("encerrar-semana").onclick = () => {
    try { localStorage.setItem("kanban-revisao", inicioSemanaISO()); } catch {}
    marcarSemana();
    $("dlg-semana").close();
  };
  $("datas-semana").onclick = () => { $("dlg-semana").close(); abrirRevisar("todos"); };
  $("dlg-card").addEventListener("close", () => { if ($("dlg-semana").open) renderSemana(); });
  document.querySelectorAll(".semana-grupos button").forEach(b => b.onclick = () => { grupo = b.dataset.grupo; renderSemana(); $("lista-semana").scrollTop = 0; });
  marcarSemana();
}
