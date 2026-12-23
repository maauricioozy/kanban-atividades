// Drawer de criar e editar, copiar, leitor e cadastro de cliente. Módulo nativo (R8); a entrada é /static/app.js.
import { COLUNAS_PADRAO, LABELS_AGENCIA, MENOS_MOVIMENTO, estado, responsaveis } from "./estado.js";
import { api, apiJSON } from "./api.js";
import { $, duracaoFoco, el, fmtData, fmtDataHora, plural, toast } from "./util.js";
import { atualizarDatalist, bancoAgendado, colunas, ehWip, escolherTroca, labelColuna, popularSelectClientes } from "./regras.js";
import { carregarBoard, comemorarConclusao, oferecerDesfazer } from "./quadro.js";
import { esqueletoLista } from "./telas.js";
import { confirmar } from "./modais.js";
import { abrirHoje } from "./hoje.js";
import { atualizarBadgeDelegadas, carregarDelegadas } from "./delegadas.js";
import { carregarMetricas } from "./metricas.js";
import { carregarRecorrencias, carregarRecorrenciasSilencioso } from "./recorrencias.js";
import { carregarArquivadas, restaurar } from "./arquivadas.js";

/* ---- Drawer de criar e editar ------------------------------------------- */
export function setPrioridadeForm(p) {
  estado.prioridadeForm = p;
  document.querySelectorAll("#f-prioridade-grupo .prio-opt").forEach((b) => {
    const on = b.dataset.prio === p;
    b.classList.toggle("is-ativo", on);
    b.setAttribute("aria-checked", on ? "true" : "false");
    b.tabIndex = on ? 0 : -1;
  });
}
export function atualizarRotuloPrazo() {
  const etapa = $("f-estado").value;
  const banco = etapa === "banco";
  $("rot-previsao").innerHTML = (banco ? "Lembrar em" : "Prazo") + '<i class="obrig">*</i>';
  $("f-previsao").title = banco ? "No Banco a data é um lembrete de revisão, não um prazo." : "";
}
export function atualizarBlocoBloqueio() {
  const a = estado.cardEditado;
  const etapa = $("f-estado").value;
  $("bloco-bloqueio").hidden = !(etapa === "travada" || (a && a.estado === "travada" && $("campo-estado").hidden));
}
export function limparErroDrawer() {
  $("drawer-erro").hidden = true;
  document.querySelectorAll("#form-card .is-invalido").forEach((x) => x.classList.remove("is-invalido"));
}
export function mostrarErroDrawer(msg, campo) {
  const e = $("drawer-erro");
  e.textContent = msg;
  e.hidden = false;
  if (campo) { campo.classList.add("is-invalido"); campo.focus(); }
}
export function previa(texto) {
  const t = (texto || "").trim();
  if (!t) return "vazio";
  const palavras = t.split(/\s+/).length;
  return t.split("\n")[0].slice(0, 90) + " (" + plural(palavras, "palavra", "palavras") + ")";
}
export function atualizarPrevias() {
  $("previa-descricao").textContent = previa($("f-descricao").value);
  const pr = $("f-prompt").value, g = $("f-prompt-goal").value;
  $("previa-prompt").textContent = previa(pr) + (g.trim() ? " · com goal" : "");
  $("atalho-copiar-prompt").hidden = !pr.trim();
  $("atalho-copiar-goal").hidden = !g.trim();
  $("atalhos-ia").hidden = !pr.trim() && !g.trim();
  renderPartesPrompt();
}

/* ---- Card separado: leitura das partes no formato da /prompt ------------ */
const ROTULOS_RESUMO = /^(tipo|skill prim[aá]ria|skills envolvidas|retomada|palavra de retomada|gerado por)\s*:\s*(.+)$/i;
export function etiquetasResumo(texto) {
  return (texto || "").split(/\r?\n/).map((l) => l.trim().match(ROTULOS_RESUMO)).filter(Boolean)
    .map((m) => ({ rotulo: m[1], valor: m[2].trim() }));
}
export function tetoGoal(texto) {
  const m = (texto || "").match(/(\d+)\s*turnos?/i);
  return m ? Number(m[1]) : null;
}
export function lerModelos(texto) {
  const linhas = (texto || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const opiniao = linhas.find((l) => /^minha opini[aã]o\s*:/i.test(l)) || "";
  const m = opiniao.match(/\bno\s+(Codex|Claude|Grok)\b/i) || opiniao.match(/\b(Codex|Claude|Grok)\b/i);
  const recomendado = m ? m[1].toLowerCase() : null;
  const plataformas = linhas.map((l) => l.match(/^(Codex|Claude|Grok)\s*:\s*(.+)$/i)).filter(Boolean).map((x) => {
    const partes = x[2].split("|").map((p) => p.trim());
    const esforco = partes.find((p) => /^esfor[cç]o\s*:/i.test(p));
    return {
      nome: x[1][0].toUpperCase() + x[1].slice(1).toLowerCase(),
      modelo: partes[0],
      esforco: esforco ? esforco.replace(/^esfor[cç]o\s*:\s*/i, "") : "",
      recomendado: x[1].toLowerCase() === recomendado,
    };
  });
  return { plataformas, opiniao: opiniao.replace(/^minha opini[aã]o\s*:\s*/i, "") };
}
function renderPartesPrompt() {
  const etq = $("etq-resumo");
  const lista = etiquetasResumo($("f-prompt-resumo").value);
  etq.replaceChildren(...lista.map((e) => {
    const s = document.createElement("span");
    s.className = "parte__etiqueta";
    const r = document.createElement("span"); r.className = "parte__etiqueta-rot"; r.textContent = e.rotulo;
    s.append(r, document.createTextNode(e.valor));
    return s;
  }));
  etq.hidden = !lista.length;
  modoLeitura("parte-resumo", lista.length > 0);

  const teto = tetoGoal($("f-prompt-goal").value);
  $("selo-goal").hidden = teto == null;
  $("selo-goal").textContent = teto == null ? "" : "Teto: " + plural(teto, "turno", "turnos");

  const { plataformas, opiniao } = lerModelos($("f-prompt-modelos").value);
  const ul = $("lista-modelos");
  ul.replaceChildren(...plataformas.map((p) => {
    const li = document.createElement("li");
    li.className = "parte__modelo" + (p.recomendado ? " is-recomendado" : "");
    const n = document.createElement("span"); n.className = "parte__modelo-nome"; n.textContent = p.nome;
    const m = document.createElement("span"); m.className = "parte__modelo-desc"; m.textContent = p.modelo + (p.esforco ? " · " + p.esforco : "");
    li.append(n, m);
    if (p.recomendado) { const r = document.createElement("span"); r.className = "parte__modelo-selo"; r.textContent = "Recomendado"; li.append(r); }
    return li;
  }));
  ul.hidden = !plataformas.length;
  $("opiniao-modelos").textContent = opiniao;
  $("opiniao-modelos").hidden = !opiniao || !plataformas.length;
  modoLeitura("parte-modelos", plataformas.length > 0);
}
// Com leitura reconhecida, o texto cru fica atrás do botão Editar; sem ela, o campo aparece.
function modoLeitura(idParte, temLeitura) {
  const parte = $(idParte);
  const editando = parte.dataset.editando === "1";
  parte.querySelector("textarea").hidden = temLeitura && !editando;
  const b = parte.querySelector("[data-editar]");
  b.hidden = !temLeitura;
  b.textContent = editando ? "Fechar edição" : "Editar";
}
export function alternarEdicaoParte(idParte) {
  const parte = $(idParte);
  parte.dataset.editando = parte.dataset.editando === "1" ? "" : "1";
  renderPartesPrompt();
  if (parte.dataset.editando) { const ta = parte.querySelector("textarea"); ajustarAltura(ta.id); ta.focus(); }
}
export function fecharEdicaoPartes() { ["parte-resumo", "parte-modelos"].forEach((id) => { $(id).dataset.editando = ""; }); }
export function abrirSanfona(det, abrir) {
  if (det.open === abrir) return;
  det.open = abrir;
  det.classList.toggle("mk-open", abrir);
}
export function prepararDrawer() {
  limparErroDrawer();
  fecharMenuAcoes();
  const btn = $("btn-salvar");
  if (window.MK) window.MK.submitState(btn, "idle");
}
export function abrirNova() {
  estado.editandoId = null;
  estado.cardEditado = null;
  prepararDrawer();
  $("dlg-card-titulo").textContent = "Nova atividade";
  $("form-card").reset();
  fecharEdicaoPartes();
  const agVisiveis = Object.keys(LABELS_AGENCIA).filter((ag) => !estado.filtros.ocultas.includes(ag));
  const ag = agVisiveis.length === 1 ? agVisiveis[0] : "";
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
  $("diario-detalhe").hidden = true;
  prepararRascunho();
  $("dlg-card").showModal();
  setTimeout(() => $("f-titulo").focus(), 50);
}
export async function abrirEdicao(id, preCarregada) {
  let a = preCarregada;
  try { a = await apiJSON("/api/atividades/" + id); }
  catch (e) { if (!a) { toast("Não consegui abrir a atividade: " + e.message, "erro"); return; } }
  montarEdicao(id, a);
}
function montarEdicao(id, a, recuperar = true) {
  estado.editandoId = id;
  estado.cardEditado = a;
  if (a.estado !== "em_execucao") window.focoAtividade?.encerrar(id);
  estado.eventosCarregados = null;
  prepararDrawer();
  $("dlg-card-titulo").textContent = "Editar atividade";
  $("f-titulo").value = a.titulo || "";
  $("f-descricao").value = a.descricao || "";
  $("f-prompt").value = a.prompt || "";
  fecharEdicaoPartes();
  $("f-prompt-resumo").value = a.prompt_resumo || "";
  $("f-prompt-goal").value = a.prompt_goal || "";
  $("f-prompt-modelos").value = a.prompt_modelos || "";
  $("f-agencia").value = a.agencia;
  atualizarDatalist(a.agencia);
  $("f-cliente").value = a.cliente || "";
  setPrioridadeForm(a.prioridade || "P4");
  $("f-data-inicio").value = a.data_inicio || "";
  $("f-previsao").value = a.previsao_conclusao || "";

  // Etapa editável nas colunas do quadro (dá para mover sem arrastar, até pelo teclado).
  const naColuna = COLUNAS_PADRAO.includes(a.estado);
  $("campo-estado").hidden = !naColuna;
  $("f-estado").value = naColuna ? a.estado : "";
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

  const desc = (a.descricao || "").trim();
  const pr = [a.prompt, a.prompt_resumo, a.prompt_goal, a.prompt_modelos].map((t) => (t || "").trim()).join("");
  abrirSanfona($("acc-descricao"), !!desc && desc.length <= 600);
  abrirSanfona($("acc-prompt"), !!pr && pr.length <= 300);
  abrirSanfona($("bloco-recorrencia"), false);
  atualizarPrevias();

  $("timeline").hidden = false;
  mostrarAbaTimeline("comentarios");
  renderTimeline(a.comentarios || []);
  $("f-comentario").value = "";
  atualizarBotaoCadastrar();
  const det = $("diario-detalhe");
  det.hidden = !(a.foco_segundos || a.estado === "travada");
  det.textContent = [
    a.estado === "travada" && "Prazo " + (fmtData(a.previsao_conclusao) || "em aberto") + "  ·  Revisão " + fmtData(a.data_revisao),
    a.foco_segundos > 0 && "Tempo de foco " + duracaoFoco(a.foco_segundos),
  ].filter(Boolean).join("  ·  ");
  prepararRascunho(recuperar);
  if (!$("dlg-card").open) $("dlg-card").showModal();
  ajustarAlturasDrawer();
}
export function montarBlocoRecorrencia(a) {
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
export async function criarRecorrenciaAtual() {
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
export async function cancelarRecorrenciaAtual() {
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
export function mostrarAbaTimeline(aba) {
  estado.abaTimeline = aba;
  document.querySelectorAll("#timeline-aba button").forEach((b) => {
    const on = b.dataset.aba === aba;
    b.classList.toggle("on", on);
    b.setAttribute("aria-selected", on ? "true" : "false");
  });
  $("timeline-novo").hidden = aba !== "comentarios";
}
export function renderTimeline(comentarios) {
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
export const NOMES_CAMPO = { titulo: "Título", prioridade: "Prioridade", previsao_conclusao: "Prazo", agencia: "Espaço", cliente: "Cliente", data_revisao: "Revisão", data_checkin: "Check-in", estado: "Etapa", data_inicio: "Início", responsavel: "Responsável", motivo_bloqueio: "Motivo do bloqueio", condicao_desbloqueio: "Condição de desbloqueio", descricao: "Descrição", prompt: "Prompt", prompt_resumo: "Resumo do prompt", prompt_goal: "Goal", prompt_modelos: "Onde rodar", data_conclusao: "Conclusão" };
export function autorLegivel(autor) {
  if (!autor || autor === document.documentElement.dataset.dono) return "você";
  if (autor.startsWith("token:")) return autor.slice(6);
  if (autor === "basic") return "script";
  if (autor === "sistema") return "sistema";
  return autor;
}
export function valorLegivel(campo, v) {
  if (v == null || v === "") return "vazio";
  if (/data|previsao/.test(campo || "") && /^\d{4}-\d{2}-\d{2}/.test(v)) return fmtData(v);
  if (campo === "estado" || campo === "etapa") return labelColuna(v);
  if (campo === "agencia") return LABELS_AGENCIA[v] || v;
  return v;
}
export function textoEvento(ev) {
  const t = ev.tipo || "";
  if (t === "criar" || t === "criada") return "Criada" + (ev.para ? " em " + labelColuna(ev.para) : "");
  if (t === "mover" || t === "movida") return "Movida de " + labelColuna(ev.de) + " para " + labelColuna(ev.para);
  if ((t === "editar" || t === "editada") && (ev.campo === "descricao" || (ev.campo || "").startsWith("prompt"))) return (NOMES_CAMPO[ev.campo]) + " alterado";
  if (t === "comentar") return "Comentou";
  if (t === "reordenar") return "Mudou de posição na coluna";
  if (t === "editar" || t === "editada") return (NOMES_CAMPO[ev.campo] || ev.campo || "Campo") + ": " + valorLegivel(ev.campo, ev.de) + " para " + valorLegivel(ev.campo, ev.para);
  const nomes = { delegar: "Delegada", devolver: "Trazida de volta", cancelar: "Cancelada", arquivar: "Arquivada", excluir: "Movida para a lixeira", restaurar: "Restaurada", reagendar: "Reagendada", lote: "Alterada em lote" };
  let s = nomes[t] || t;
  if (ev.para && t !== "excluir") s += " (" + valorLegivel(ev.campo, ev.para) + ")";
  return s;
}
export async function carregarHistorico() {
  const lista = $("timeline-lista");
  lista.innerHTML = "";
  esqueletoLista(lista, 3);
  try {
    const r = await apiJSON("/api/atividades/" + estado.editandoId + "/eventos");
    const evs = Array.isArray(r) ? r : (r.itens || r.eventos || []);
    lista.innerHTML = "";
    if (!evs.length) { lista.appendChild(el("div", "coment coment--auto", "Sem histórico registrado.")); return; }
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

export async function salvarCard(ev) {
  ev.preventDefault();
  if (ocupado) return;
  if (!$("f-agencia").value) { mostrarErroDrawer("Escolha o espaço desta atividade.", $("f-agencia")); return; }
  limparErroDrawer();
  const btn = $("btn-salvar");
  const titulo = $("f-titulo").value.trim();
  if (!titulo) { mostrarErroDrawer("Escreva um título.", $("f-titulo")); return; }
  const previsao = $("f-previsao").value || null;
  const reuniaoSemPrazo = estado.cardEditado && estado.cardEditado.origem === 'reuniao' && !estado.cardEditado.previsao_conclusao;
  if (!previsao && !reuniaoSemPrazo) { mostrarErroDrawer("Escolha o " + ($("f-estado").value === "banco" ? "lembrete" : "prazo") + ".", $("f-previsao")); return; }
  const base = {
    titulo,
    descricao: $("f-descricao").value.trim(),
    prompt: $("f-prompt").value.trim(),
    prompt_resumo: $("f-prompt-resumo").value.trim(),
    prompt_goal: $("f-prompt-goal").value.trim(),
    prompt_modelos: $("f-prompt-modelos").value.trim(),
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
  const antes = lerFormulario();
  guardarRascunho();
  travarEdicao(true);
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
      const corpo = { campos: camposQueMudaram(a, base), versao: a.atualizado_em || null };
      if (antes.comentario.trim()) {
        corpo.comentario = antes.comentario.trim();
        corpo.chave_comentario = chaveTexto(corpo.comentario);
        guardarRascunho();
      }
      const mudouEtapa = !$("campo-estado").hidden && etapa !== a.estado;
      if (mudouEtapa) corpo.mover = { estado: etapa };
      const r = await pedirSalvar(estado.editandoId, corpo, titulo);
      if (r === null) {
        travarEdicao(false);
        // Cancelou a troca: nada foi gravado, o drawer continua aberto.
        if (window.MK) window.MK.submitState(btn, "idle");
        mostrarErroDrawer("Nada foi salvo. Em execução continua cheia: escolha outra etapa ou um card para trocar.", $("f-estado"));
        return;
      }
      if (r.repetida && (Object.keys(camposQueMudaram(r, corpo.campos)).length || (mudouEtapa && etapa !== r.estado))) {
        $("f-comentario").value = "";
        recibo = null;
        await versaoVelhaNoDrawer();
        travarEdicao(false);
        guardarRascunho();
        if (window.MK) window.MK.submitState(btn, "idle");
        mostrarErroDrawer("O comentário anterior foi recuperado. Confira as alterações restantes e salve novamente.");
        return;
      }
      if (mudouEtapa && etapa === "finalizada") {
        comemorarConclusao({}, a.estado);
        estado.desfazerDrawer = { a, r };
      }
      estado.msgSalvo = (corpo.comentario ? "Atividade e comentário salvos." : "Atividade salva.") + (r.aviso ? " " + r.aviso : "");
    }
    // Lembrete futuro no Banco sai do quadro até a data: avisa, para o card não parecer perdido.
    const etapaFinal = estado.editandoId == null || !$("campo-estado").hidden ? etapa : (estado.cardEditado || {}).estado;
    if (etapaFinal === "banco" && bancoAgendado({ estado: "banco", previsao_conclusao: previsao })) {
      estado.msgSalvo += " Fica fora do quadro até " + fmtData(previsao) + " (veja os agendados em Filtros).";
    }
    if (window.MK) window.MK.submitState(btn, "done");
    removerRascunho();
    setTimeout(async () => {
      travarEdicao(false);
      if ($("dlg-card").open) $("dlg-card").close();
      if (estado.desfazerDrawer) {
        const { a, r } = estado.desfazerDrawer;
        estado.desfazerDrawer = null;
        oferecerDesfazer(a, r, estado.msgSalvo);
      } else toast(estado.msgSalvo);
      await recarregarModo();
    }, MENOS_MOVIMENTO ? 0 : 450);
  } catch (e) {
    if (window.MK) window.MK.submitState(btn, "error");
    travarEdicao(false);
    if (e.status === 409 && e.corpo && e.corpo.erro === "versao_velha") await versaoVelhaNoDrawer();
    else mostrarErroDrawer("Não consegui salvar: " + e.message);
    setTimeout(() => { if (window.MK) window.MK.submitState(btn, "idle"); }, 2200);
  }
}
// Só manda o que o Dono mudou: assim uma aba velha não desfaz o que outra gravou.
export function camposQueMudaram(a, base) {
  const igual = (x, y) => String(x == null ? "" : x) === String(y == null ? "" : y);
  const campos = {};
  Object.keys(base).forEach((k) => { if (!igual(a[k], base[k])) campos[k] = base[k]; });
  return campos;
}
export async function pedirSalvar(id, corpo, titulo) {
  const url = "/api/atividades/" + id + "/salvar";
  try {
    return await apiJSON(url, { method: "POST", body: JSON.stringify(corpo) });
  } catch (e) {
    if (!ehWip(e) || !corpo.mover) throw e;
    const troca = await escolherTroca(titulo, e.corpo);
    if (!troca) return null;
    const novo = Object.assign({}, corpo, { mover: Object.assign({}, corpo.mover, troca) });
    return await apiJSON(url, { method: "POST", body: JSON.stringify(novo) });
  }
}
// R6: o card mudou em outra aba. Atualiza a base, mantém o que o Dono digitou e diz o que mudou lá.
export async function versaoVelhaNoDrawer() {
  const id = estado.editandoId;
  const anterior = estado.cardEditado;
  let novo = null;
  try { novo = await apiJSON("/api/atividades/" + id); } catch {}
  if (!$("dlg-card").open || anterior !== estado.cardEditado || estado.editandoId !== id) return;
  if (!novo) { mostrarErroDrawer("Este cartão mudou e não consegui recarregar. Feche e abra de novo."); return; }
  // Recriar os controles e a base de descarte com a versão salva. Reaplicar só o que foi digitado.
  const meus = camposQueMudaram(baseRascunho, lerFormulario());
  const anteriorRecibo = recibo;
  const mudouLa = [], osDois = [];
  for (const k of [...Object.keys(CAMPOS_FORM), "estado"]) {
    if (anterior[k] === novo[k]) continue;
    const destino = k !== "estado" && Object.hasOwn(meus, k) && meus[k] !== novo[k] ? osDois : mudouLa;
    destino.push(k === "estado" ? "etapa" : NOMES_CAMPO[k] || k);
  }
  if (!COLUNAS_PADRAO.includes(novo.estado) || anterior.estado !== novo.estado) delete meus.estado;
  montarEdicao(id, novo, false);
  preencher(meus);
  recibo = anteriorRecibo;
  guardarRascunho();
  let msg = "Este cartão mudou enquanto você editava.";
  if (anterior.estado !== novo.estado) msg += " A etapa atual foi mantida (" + (labelColuna(novo.estado) || novo.estado) + ").";
  if (mudouLa.length) msg += " Atualizei aqui: " + mudouLa.join(", ") + ".";
  if (osDois.length) msg += " Você e a outra aba mexeram em " + osDois.join(", ") + ": ao salvar, vale o seu.";
  mostrarErroDrawer(msg + " O que você digitou continua aqui: confira e salve de novo.");
}
// Campos do drawer, para o R6 atualizar só o que o Dono não tocou.
export const _campoTexto = (id) => ({ ler: () => $(id).value, escrever: (v) => { $(id).value = v == null ? "" : v; } });
export const CAMPOS_FORM = {
  titulo: _campoTexto("f-titulo"), descricao: _campoTexto("f-descricao"), prompt: _campoTexto("f-prompt"),
  prompt_resumo: _campoTexto("f-prompt-resumo"), prompt_goal: _campoTexto("f-prompt-goal"), prompt_modelos: _campoTexto("f-prompt-modelos"),
  agencia: _campoTexto("f-agencia"), cliente: _campoTexto("f-cliente"), data_inicio: _campoTexto("f-data-inicio"),
  previsao_conclusao: _campoTexto("f-previsao"), motivo_bloqueio: _campoTexto("f-motivo"),
  condicao_desbloqueio: _campoTexto("f-condicao"), data_revisao: _campoTexto("f-revisao"),
  responsavel: _campoTexto("f-responsavel"), data_checkin: _campoTexto("f-checkin"),
  prioridade: { ler: () => estado.prioridadeForm, escrever: (v) => setPrioridadeForm(v || "P4") },
};
// Alterações da aba sobrevivem a recargas. Nunca gravar um formulário inteiro por cima de outro cartão.
let baseRascunho, chaveRascunho, recibo, ocupado = false;
const camposLocais = { ...CAMPOS_FORM, estado: _campoTexto("f-estado"), comentario: _campoTexto("f-comentario") };
function lerFormulario() {
  return Object.fromEntries(Object.entries(camposLocais).map(([k, c]) => [k, c.ler()]));
}
function chaveTexto(texto) {
  if (!recibo || recibo.texto !== texto) recibo = { texto, chave: crypto.randomUUID() };
  return recibo.chave;
}
function travarEdicao(v) {
  ocupado = v;
  $("form-card").inert = v;
  $("form-card").setAttribute("aria-busy", String(v));
}
function removerRascunho() {
  try { sessionStorage.removeItem(chaveRascunho); } catch {}
  $("aviso-rascunho").hidden = true;
  recibo = null;
}
function guardarRascunho() {
  if (!baseRascunho || !$("dlg-card").open) return true;
  const campos = camposQueMudaram(baseRascunho, lerFormulario());
  if (!Object.keys(campos).length) { removerRascunho(); return true; }
  $("aviso-rascunho").hidden = false;
  try {
    sessionStorage.setItem(chaveRascunho, JSON.stringify({ campos, recibo, versao: estado.cardEditado?.atualizado_em }));
    $("status-rascunho").textContent = "Rascunho nesta aba";
    return true;
  } catch {
    $("status-rascunho").textContent = "Sem espaço para o rascunho. Salve antes de fechar.";
    return false;
  }
}
function preencher(campos) {
  for (const [k,v] of Object.entries(campos)) {
    if (k === "estado" && $("campo-estado").hidden) continue;
    if (Object.hasOwn(camposLocais, k)) camposLocais[k].escrever(v);
  }
  atualizarDatalist($("f-agencia").value);
  atualizarBotaoCadastrar();
  atualizarRotuloPrazo();
  atualizarBlocoBloqueio();
  atualizarPrevias();
  ajustarAlturasDrawer();
}
function prepararRascunho(recuperar = true) {
  baseRascunho = lerFormulario();
  chaveRascunho = "kanban-rascunho:" + (estado.editandoId ?? "nova");
  recibo = null;
  $("aviso-rascunho").hidden = true;
  if (!recuperar) return;
  let salvo;
  try { salvo = JSON.parse(sessionStorage.getItem(chaveRascunho)); } catch {}
  if (!salvo?.campos) return;
  preencher(salvo.campos);
  recibo = salvo.recibo;
  $("aviso-rascunho").hidden = false;
  $("status-rascunho").textContent = salvo.versao !== estado.cardEditado?.atualizado_em
    ? "O cartão mudou. Confira o rascunho recuperado antes de salvar." : "Rascunho recuperado";
}
export function ligarRascunhos() {
  const form = $("form-card");
  for (const tipo of ["input", "change"]) form.addEventListener(tipo, guardarRascunho);
  form.addEventListener("click", e => {
    if (e.target.closest(".prio-opt, #atalhos-data button")) guardarRascunho();
  });
  form.addEventListener("keyup", e => { if (e.target.closest(".prio-opt")) guardarRascunho(); });
  $("descartar-rascunho").addEventListener("click", async () => {
    if (await confirmar("Descartar rascunho?", "O cartão salvo permanece igual.", "Descartar")) {
      preencher(baseRascunho);
      limparErroDrawer();
      removerRascunho();
    }
  });
  window.addEventListener("pagehide", () => { if (!estado.saindo && !ocupado) guardarRascunho(); });
}
export async function fecharComRascunho() {
  if (ocupado) return;
  const guardado = guardarRascunho();
  if (!guardado && !await confirmar("Fechar sem salvar?", "O navegador não conseguiu guardar seu texto.", "Fechar e perder alterações")) return;
  if (guardado && !$("aviso-rascunho").hidden) toast("Rascunho guardado nesta aba. Reabra para continuar.");
  $("dlg-card").close();
}
export async function comentar() {
  const txt = $("f-comentario").value.trim();
  const id = estado.editandoId;
  if (ocupado || !txt || id == null) return;
  const chave = chaveTexto(txt);
  guardarRascunho();
  travarEdicao(true);
  try {
    const item = await apiJSON("/api/atividades/" + id + "/comentarios", { method: "POST", body: JSON.stringify({ texto: txt, chave }) });
    $("f-comentario").value = "";
    recibo = null;
    guardarRascunho();
    const comentarios = estado.cardEditado.comentarios || [];
    if (!comentarios.some(c => c.id === item.id)) comentarios.push(item);
    estado.cardEditado.comentarios = comentarios;
    renderTimeline(comentarios);
    limparErroDrawer();
    // Conferir a versão nova no Salvar protege as edições paralelas.
    const novo = await apiJSON("/api/atividades/" + id).catch(() => null);
    if (novo && Object.keys(CAMPOS_FORM).every(k => novo[k] === estado.cardEditado[k]) && novo.estado === estado.cardEditado.estado) {
      estado.cardEditado = novo;
      renderTimeline(novo.comentarios || []);
    }
  } catch (e) { mostrarErroDrawer("Não consegui comentar: " + e.message); }
  finally { travarEdicao(false); }
}
export async function cancelarAtividade() {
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
export async function excluirAtividade() {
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
export async function devolverAtividadeAtual() {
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
export function fecharMenuAcoes() {
  $("menu-acoes").hidden = true;
  $("btn-mais-acoes").setAttribute("aria-expanded", "false");
}
export async function recarregarModo() {
  if (estado.modo === "arquivadas") await carregarArquivadas();
  else if (estado.modo === "delegadas") await carregarDelegadas();
  else if (estado.modo === "hoje") return abrirHoje();
  else if (estado.modo === "recorrencias") await carregarRecorrencias();
  else if (estado.modo === "metricas") await carregarMetricas();
  else return carregarBoard();
  atualizarBadgeDelegadas();
}

/* ---- Copiar, leitor, alturas -------------------------------------------- */
export async function copiarTexto(txt) {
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
export const CAMPOS_TEXTO = { "f-descricao": "Descrição", "f-prompt": "Prompt", "f-prompt-resumo": "Resumo", "f-prompt-goal": "Goal", "f-prompt-modelos": "Onde rodar" };
export function ajustarAltura(id) {
  const ta = $(id);
  if (!ta.offsetParent) return;
  ta.style.height = "auto";
  ta.style.height = Math.min(ta.scrollHeight + 2, Math.round(window.innerHeight * 0.45)) + "px";
}
export function ajustarAlturasDrawer() { Object.keys(CAMPOS_TEXTO).forEach(ajustarAltura); }
export function confirmarNoBotao(btn, rotulo, ok) {
  const original = btn.dataset.rotulo || btn.textContent;
  btn.dataset.rotulo = original;
  btn.textContent = rotulo;
  btn.classList.toggle("is-copiado", !!ok);
  btn.disabled = true;
  setTimeout(() => { btn.textContent = original; btn.classList.remove("is-copiado"); btn.disabled = false; }, 1500);
}
export async function copiarCampoDrawer(id, btn, prefixo = "") {
  const txt = $(id).value.trim();
  if (!txt) { confirmarNoBotao(btn, "Vazio", false); return; }
  const ok = await copiarTexto(prefixo + txt);
  confirmarNoBotao(btn, ok ? "Copiado" : "Não copiou", ok);
}
export function abrirLeitor(id, btn) {
  const txt = $(id).value;
  if (!txt.trim()) { if (btn) confirmarNoBotao(btn, "Vazio", false); return; }
  $("leitor-titulo").textContent = $("f-titulo").value.trim() || CAMPOS_TEXTO[id] || "Texto";
  $("leitor-meta").textContent = (CAMPOS_TEXTO[id] || "Texto") + " · " + plural(txt.trim().split(/\s+/).length, "palavra", "palavras");
  $("leitor-texto").textContent = txt;
  $("dlg-leitor").showModal();
  $("leitor-texto").scrollTop = 0;
}

/* ---- Cadastro de cliente pelo drawer ------------------------------------ */
export function clienteJaConhecido(nome, agencia) {
  const alvo = nome.trim().toLowerCase();
  if (!alvo || alvo === "interno") return true;
  return estado.clientes.some((c) => c.agencia === agencia && c.nome.trim().toLowerCase() === alvo);
}
export function atualizarBotaoCadastrar() {
  const btn = $("btn-cadastrar-cliente");
  const nome = $("f-cliente").value.trim();
  const ag = $("f-agencia").value;
  const novo = !!ag && !clienteJaConhecido(nome, ag);
  btn.hidden = !novo;
  if (novo) btn.textContent = 'Cadastrar "' + nome + '" em ' + (LABELS_AGENCIA[ag] || ag);
}
export async function cadastrarClienteAtual() {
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
