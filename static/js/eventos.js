// Liga os eventos da página e inicia a tela. Módulo nativo (R8); a entrada é /static/app.js.
import { COLUNAS_PADRAO, LABELS_PADRAO, estado } from "./estado.js";
import { api, apiJSON, faixaRede, servidorResponde } from "./api.js";
import { $, hojeISO, plural, proximaSegundaISO, somarDias } from "./util.js";
import { atualizarDatalist, popularSelectClientes } from "./regras.js";
import { abrirFiltros, lerFiltros, limparFiltros, restaurarFiltros } from "./filtros.js";
import { atualizarFaixa, carregarBoard, desenharEsqueleto, render, verificarAtualizacao } from "./quadro.js";
import { VISOES, abrirLateral, irPara, mostrarVisao, moverIndicadorNav } from "./navegacao.js";
import { fecharComRascunho, ligarRascunhos, abrirLeitor, abrirNova, alternarEdicaoParte, ajustarAltura, ajustarAlturasDrawer, atualizarBlocoBloqueio, atualizarBotaoCadastrar, atualizarPrevias, atualizarRotuloPrazo, cadastrarClienteAtual, cancelarAtividade, cancelarRecorrenciaAtual, carregarHistorico, comentar, confirmarNoBotao, copiarCampoDrawer, copiarTexto, criarRecorrenciaAtual, devolverAtividadeAtual, excluirAtividade, fecharMenuAcoes, mostrarAbaTimeline, renderTimeline, salvarCard, setPrioridadeForm } from "./drawer.js";
import { confirmar } from "./modais.js";
import { iniciarDiario, mudarLayout } from "./diario.js";
import { alternarTema, sair } from "./tema.js";
import { abrirPop, onTeclaGlobal } from "./atalhos.js";
import { renderTriagem, atualizarBadgeTriagem } from "./triagem.js";
import { atualizarBadgeDelegadas, delegarAtividadeAtual } from "./delegadas.js";
import { abrirRevisar, dataEscolhidaRevisar, executarLote, listaRevisar, renderRevisar } from "./revisar.js";
import { carregarMetricas, popularMetClientes } from "./metricas.js";
import { carregarArquivadas, renderArquivadas } from "./arquivadas.js";

/* ---- Eventos ------------------------------------------------------------- */
export function ligarEventos() {
  $("btn-nova").addEventListener("click", abrirNova);
  $("btn-tema").addEventListener("click", () => { alternarTema(); abrirPop("menu-conta", "btn-conta", false); });
  $("btn-sair").addEventListener("click", sair);
  $("btn-conta").addEventListener("click", (e) => { e.stopPropagation(); abrirPop("pop-atalhos", "btn-atalhos", false); abrirPop("menu-conta", "btn-conta"); });
  $("btn-atalhos").addEventListener("click", (e) => { e.stopPropagation(); abrirPop("menu-conta", "btn-conta", false); abrirPop("pop-atalhos", "btn-atalhos"); });
  ["menu-conta", "pop-atalhos"].forEach((id) => $(id).addEventListener("click", (e) => e.stopPropagation()));
  document.addEventListener("click", () => { abrirPop("menu-conta", "btn-conta", false); abrirPop("pop-atalhos", "btn-atalhos", false); });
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
  window.matchMedia("(max-width: 860px)").addEventListener("change", () => {
    if (estado.modo === "triagem") renderTriagem(estado.triagem);
    else render();
  });
  let tBusca = null;
  $("filtro-busca").addEventListener("input", () => { clearTimeout(tBusca); tBusca = setTimeout(() => { lerFiltros(); render(); }, 160); });
  $("filtro-busca").addEventListener("keydown", (e) => { if (e.key === "Escape") { $("filtro-busca").value = ""; lerFiltros(); render(); e.preventDefault(); $("filtro-busca").focus({ preventScroll: true }); } });
  ["filtro-prioridade", "filtro-esconder-concluidas", "filtro-semana", "filtro-atrasadas", "filtro-cliente"].forEach((id) => {
    $(id).addEventListener("change", () => { lerFiltros(); render(); });
  });
  $("filtro-agendadas").addEventListener("change", e => {
    lerFiltros();
    if (e.target.checked) {
      abrirFiltros(false);
      mudarLayout("banco");
    } else render();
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
  ligarRascunhos();
  document.querySelectorAll("[data-fechar]").forEach((b) => b.addEventListener("click", fecharComRascunho));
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
    e.preventDefault();
    if (!$("menu-acoes").hidden) { fecharMenuAcoes(); $("btn-mais-acoes").focus(); }
    else fecharComRascunho();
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
  $("f-agencia").addEventListener("change", () => { $("f-cliente").value = ""; atualizarDatalist($("f-agencia").value); atualizarBotaoCadastrar(); });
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
  document.querySelectorAll("#acc-prompt [data-editar]").forEach((b) =>
    b.addEventListener("click", () => alternarEdicaoParte(b.dataset.editar)));
  document.querySelectorAll("#acc-prompt [data-copiar], #atalhos-ia [data-copiar]").forEach((b) =>
    b.addEventListener("click", () => copiarCampoDrawer(b.dataset.copiar, b, b.dataset.prefixo || "")));
  ["f-descricao", "f-prompt", "f-prompt-resumo", "f-prompt-goal", "f-prompt-modelos"].forEach((id) => $(id).addEventListener("input", () => { ajustarAltura(id); atualizarPrevias(); }));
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
  document.addEventListener("focusin", (e) => {
    const c = e.target.closest && e.target.closest(".card[data-id]");
    if (c) estado.cardSelecionado = c.dataset.id;
  });
  window.addEventListener("resize", () => moverIndicadorNav(true));
  document.addEventListener("visibilitychange", () => { if (!document.hidden) verificarAtualizacao(); });
  // Outra aba ou um agente mexeu no quadro: em até 20 s a tela acompanha (só com a aba visível).
  setInterval(verificarAtualizacao, 20 * 1000);
  window.addEventListener("offline", () => faixaRede(true));
  window.addEventListener("online", async () => { if (await servidorResponde()) { faixaRede(false); verificarAtualizacao(); } });
  $("dlg-sessao").addEventListener("cancel", (e) => e.preventDefault());
}

/* ---- Início --------------------------------------------------------------- */
export async function iniciar() {
  desenharEsqueleto();
  ligarEventos();
  iniciarDiario();
  $("tema-direto").addEventListener("click", alternarTema);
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
  estado.badgesEm = Date.now();
  estado.carregado = true;
}
