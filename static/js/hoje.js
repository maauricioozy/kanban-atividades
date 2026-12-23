// Visão Hoje e badge da lateral. Módulo nativo (R8); a entrada é /static/app.js.
import { ICONE_CHECK, LABELS_AGENCIA, estado, iniciais } from "./estado.js";
import { api, apiJSON } from "./api.js";
import { $, clienteVisivel, compararPorPrazo, el, fmtData, hojeISO, inicioSemanaISO, plural, toast } from "./util.js";
import { bancoVencido, limiteExec, pedirMovimento, textoVagas } from "./regras.js";
import { botaoIniciar, botaoFoco, painelDecisao } from "./diario.js";
import { finalizarCardRapido } from "./quadro.js";
import { mostrarVisao } from "./navegacao.js";
import { TEXTO_FALHA_REDE, avisoCalmo, esqueletoPaineis, estadoVazio, iniciarDicas } from "./telas.js";
import { abrirEdicao } from "./drawer.js";
import { atualizarBadgeDelegadas, icoAcao } from "./delegadas.js";
import { abrirRevisar } from "./revisar.js";

/* ---- Hoje: badge da lateral -------------------------------------------- */
export function atualizarBadgeHoje() {
  // A lateral não mostra número em "Hoje": o quadro já traz o resumo. Mantido como gancho.
}

/* ---- Hoje ---------------------------------------------------------------- */
export function saudacao() {
  const h = new Date().getHours();
  return h < 5 ? "Boa noite" : h < 12 ? "Bom dia" : h < 18 ? "Boa tarde" : "Boa noite";
}
export async function abrirHoje() {
  mostrarVisao("hoje");
  const cab = $("hoje-data");
  cab.innerHTML = "";
  cab.appendChild(el("b", null, saudacao()));
  const dataLonga = new Date().toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" });
  cab.appendChild(document.createTextNode(". " + dataLonga.charAt(0).toUpperCase() + dataLonga.slice(1)));
  const grade = $("hoje-grade");
  esqueletoPaineis(grade, 4);
  try {
    let delegadasErro = false;
    const [atividades, deleg] = await Promise.all([
      apiJSON("/api/atividades"),
      apiJSON("/api/delegadas").catch(() => { delegadasErro = true; return { itens: [] }; }),
    ]);
    if (estado.modo !== "hoje") return false;
    estado.atividades = atividades;
    estado.listaCompleta = true;
    estado.cargaPendente = delegadasErro;
    renderHoje(atividades, deleg.itens || [], { delegadasErro });
    return !delegadasErro;
  } catch (e) {
    estado.cargaPendente = true;
    grade.innerHTML = "";
    $("hoje-resumo").textContent = "";
    avisoCalmo(grade, "Não consegui montar o painel de hoje", TEXTO_FALHA_REDE, abrirHoje);
    return false;
  }
}
export function painelHoje(titulo, sub, cont) {
  const p = el("section", "hpainel");
  const cab = el("div", "hpainel__cab");
  cab.appendChild(el("h3", "hpainel__titulo", titulo));
  if (cont != null) cab.appendChild(el("span", "hpainel__cont", String(cont)));
  p.appendChild(cab);
  if (sub) p.appendChild(el("p", "hpainel__sub", sub));
  return p;
}
export function chipHoje(cls, txt) { return el("span", "hchip" + (cls ? " " + cls : ""), txt); }
export function linhaHoje(a, o) {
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
export function chipPrazo(a, hoje) {
  if (!a.previsao_conclusao) return chipHoje("", "sem prazo");
  if (a.previsao_conclusao < hoje) return chipHoje("hchip--vencido", "venceu " + fmtData(a.previsao_conclusao));
  if (a.previsao_conclusao === hoje) return chipHoje("hchip--hoje", "vence hoje");
  return chipHoje("", fmtData(a.previsao_conclusao));
}
export function escolhaPriorizada(priorizadas, hoje) {
  const caixa = el("div", "hpuxar-caixa");
  caixa.id = "hoje-escolher-priorizada";
  const cab = el("div", "hpuxar-caixa__cab");
  cab.appendChild(el("strong", null, "Escolha o que entra em execução"));
  cab.appendChild(el("span", null, plural(priorizadas.length, "priorizada", "priorizadas")));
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
export function controlePuxarPriorizada(painel, emExec, priorizadas, hoje) {
  if (!priorizadas.length) { painel.appendChild(el("p", "hpuxar-estado", "Nenhuma atividade priorizada para puxar.")); return; }
  const btn = el("button", "hpuxar", "Escolher uma priorizada");
  btn.type = "button";
  btn.setAttribute("aria-expanded", "false");
  btn.addEventListener("click", () => {
    const aberta = painel.querySelector("#hoje-escolher-priorizada");
    if (aberta) { aberta.remove(); btn.setAttribute("aria-expanded", "false"); btn.textContent = "Escolher uma priorizada"; return; }
    painel.appendChild(escolhaPriorizada(priorizadas, hoje));
    btn.setAttribute("aria-expanded", "true");
    btn.textContent = "Fechar escolha";
  });
  painel.appendChild(btn);
}
export function focosDeHoje() {
  try {
    const s = JSON.parse(localStorage.getItem("kanban-pomodoro") || "{}");
    return s.focos_data === hojeISO() ? (s.focos_n || 0) : 0;
  } catch (e) { return 0; }
}
export function renderHoje(atividades, delegadas, opts) {
  opts = opts || {};
  const grade = $("hoje-grade");
  grade.innerHTML = "";
  const hoje = hojeISO();
  const emExec = atividades.filter(a => a.estado === "em_execucao").sort(compararPorPrazo);
  const devido = a => a.previsao_conclusao && a.previsao_conclusao <= hoje;
  const execDevidas = emExec.filter(devido);
  const vencem = atividades.filter(a => a.estado === "priorizada" && devido(a)).sort(compararPorPrazo);
  const revisar = atividades.filter(a => a.estado === "travada" && (devido(a) || !a.data_revisao || a.data_revisao <= hoje))
    .sort(compararPorPrazo);
  const cobrar = delegadas.filter((a) => a.checkin_status === "vencido" || a.checkin_status === "hoje");
  const priorizadas = atividades.filter((a) => a.estado === "priorizada").sort(compararPorPrazo);
  const bancoVencidos = atividades.filter((a) => bancoVencido(a, hoje)).length;

  const resumo = $("hoje-resumo");
  resumo.innerHTML = "";
  const addR = (t, c) => resumo.appendChild(el("span", c || "", t));
  addR(emExec.length + " de " + limiteExec() + " em execução, " + textoVagas(emExec.length), emExec.length >= limiteExec() ? "morno" : "");
  if (execDevidas.length) addR(plural(execDevidas.length, "prazo em execução até hoje", "prazos em execução até hoje"), "quente");
  if (vencem.length) addR(plural(vencem.length, "priorizada vence ou venceu", "priorizadas vencem ou venceram"), "quente");
  if (revisar.length) addR(plural(revisar.length, "travada para revisar", "travadas para revisar"), "morno");
  if (cobrar.length) addR(plural(cobrar.length, "delegada para cobrar", "delegadas para cobrar"), "quente");
  if (opts.delegadasErro) addR("cobranças indisponíveis", "morno");

  const esq = el("div", "hoje__col"), dir = el("div", "hoje__col");
  grade.appendChild(esq);
  grade.appendChild(dir);

  esq.appendChild(painelDecisao(emExec, priorizadas, revisar));
  const pExec = painelHoje("Em execução agora", "O que está na sua mão neste momento. Cabem " + limiteExec() + ".", emExec.length + " de " + limiteExec());
  pExec.classList.add("hpainel--exec");
  if (!emExec.length) pExec.appendChild(el("p", "hpainel__vazio", "Nada em execução agora."));
  emExec.forEach(a => pExec.appendChild(linhaHoje(a, {
    meta: clienteVisivel(a.cliente), chip: a.previsao_conclusao ? chipPrazo(a, hoje) : null,
    acoes: [botaoFoco(a), icoAcao(ICONE_CHECK, "Concluir " + a.titulo, e => { e.stopPropagation(); finalizarCardRapido(a.id, a.estado, e.currentTarget); })]
  })));
  controlePuxarPriorizada(pExec, emExec, priorizadas, hoje);
  esq.appendChild(pExec);

  if (vencem.length) {
    const p = painelHoje("Priorizadas que vencem", "Puxe para a execução, mude o prazo ou conclua.", vencem.length);
    vencem.forEach((a) => {
      const acao = icoAcao(ICONE_CHECK, "Concluir " + a.titulo, (e) => { e.stopPropagation(); finalizarCardRapido(a.id, a.estado, e.currentTarget); });
      p.appendChild(linhaHoje(a, { meta: clienteVisivel(a.cliente), chip: chipPrazo(a, hoje), acoes: [botaoIniciar(a), acao], acesa: a.previsao_conclusao < hoje }));
    });
    esq.appendChild(p);
  }

  if (revisar.length) {
    const p = painelHoje("Bloqueios", "Confira a condição de liberação e as duas datas.", revisar.length);
    revisar.forEach(a => {
      const acesa = (a.data_revisao && a.data_revisao < hoje) || (devido(a) && a.previsao_conclusao < hoje);
      const datas = ["Prazo " + (fmtData(a.previsao_conclusao) || "em aberto"), "Revisão " + (fmtData(a.data_revisao) || "pendente")];
      p.appendChild(linhaHoje(a, { meta: datas.join("  ·  "), motivo: [a.motivo_bloqueio, a.condicao_desbloqueio].filter(Boolean).join(" → "), acesa }));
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
  const concluida = (a) => a.data_conclusao && ["finalizada", "arquivada"].includes(a.estado);
  const finHoje = atividades.filter((a) => concluida(a) && a.data_conclusao === hoje).length;
  const finSemana = atividades.filter((a) => concluida(a) && a.data_conclusao >= inicioSemanaISO()).length;
  const pRitmo = painelHoje("Ritmo", "O que saiu do quadro nos últimos 7 dias.");
  const linha = el("div", "hritmo");
  const contador = (n, l, cls) => {
    const st = el("div", "hstat" + (cls ? " " + cls : ""));
    const num = el("div", "hstat__n");
    const v = el("span", null, String(n));
    v.setAttribute("data-mk-count", "");
    v.setAttribute("data-mk-duration", "700");
    num.appendChild(v);
    st.appendChild(num);
    st.appendChild(el("div", "hstat__l", l));
    return st;
  };
  linha.appendChild(contador(finHoje, finHoje === 1 ? "finalizada hoje" : "finalizadas hoje", "hritmo__grande"));
  // Minigráfico: concluídas por dia, de 6 dias atrás até hoje. Hoje em grafite cheio.
  const dias = [];
  for (let i = 6; i >= 0; i--) { const d = new Date(); d.setDate(d.getDate() - i); dias.push(d); }
  const iso = (d) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  const porDia = dias.map((d) => { const k = iso(d); return atividades.filter((a) => concluida(a) && a.data_conclusao === k).length; });
  const maxDia = Math.max(1, ...porDia);
  const spark = el("div", "hspark met-cresce");
  const barras = el("div", "hspark__barras");
  const rotulos = el("div", "hspark__dias");
  dias.forEach((d, i) => {
    const b = el("span", "hspark__barra" + (i === 6 ? " is-hoje" : ""));
    b.style.height = Math.max(2, Math.round((porDia[i] / maxDia) * 48)) + "px";
    b.style.setProperty("--i", i);
    b.dataset.dicaT = d.toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "short" });
    b.dataset.dica = plural(porDia[i], "concluída", "concluídas");
    barras.appendChild(b);
    rotulos.appendChild(el("span", null, d.toLocaleDateString("pt-BR", { weekday: "narrow" }).toUpperCase()));
  });
  spark.appendChild(barras);
  spark.appendChild(rotulos);
  linha.appendChild(spark);
  pRitmo.appendChild(linha);
  const menores = el("div", "hritmo__menores");
  menores.appendChild(contador(finSemana, "nesta semana"));
  menores.appendChild(contador(focosDeHoje(), focosDeHoje() === 1 ? "foco hoje" : "focos hoje"));
  pRitmo.appendChild(menores);
  dir.appendChild(pRitmo);
  iniciarDicas();
  if (!opts.delegadasErro && !execDevidas.length && !vencem.length && !revisar.length && !cobrar.length && !bancoVencidos) estadoVazio(esq, "sol", "Nenhum prazo, revisão ou cobrança pendente. Dia limpo para executar.", null, true);
  if (window.MK) window.MK.init(grade);
  window.focoAtividade?.atualizar();
  if ($("dlg-semana").open) window.renderSemana?.();
}
export async function puxarPriorizadaSelecionada(id, titulo, botao, erro) {
  botao.disabled = true;
  botao.textContent = "Puxando...";
  erro.hidden = true;
  try {
    const r = await pedirMovimento(id, { estado: "em_execucao" }, titulo);
    if (r === null) { botao.disabled = false; botao.textContent = "Puxar selecionada"; return; }
    toast('"' + titulo + '" entrou em execução.');
    abrirHoje();
  } catch (e) {
    erro.textContent = e.message;
    erro.hidden = false;
    botao.disabled = false;
    botao.textContent = "Puxar selecionada";
  }
}
const chavesCobranca = new Map();

function chaveDaCobranca(id) {
  const nome = "kanban-cobranca-" + id;
  let chave = chavesCobranca.get(id);
  try { chave = chave || sessionStorage.getItem(nome); } catch (_) {}
  if (!chave) {
    chave = crypto.randomUUID();
    try { sessionStorage.setItem(nome, chave); } catch (_) {}
  }
  chavesCobranca.set(id, chave);
  return chave;
}

export async function registrarCobranca(a, botao) {
  if (botao.disabled) return;
  botao.disabled = true;
  if (window.MK) window.MK.submitState(botao, "loading");
  try {
    const recibo = await apiJSON("/api/atividades/" + a.id + "/cobrancas", {
      method: "POST", body: JSON.stringify({ chave: chaveDaCobranca(a.id) }),
    });
    chavesCobranca.delete(a.id);
    try { sessionStorage.removeItem("kanban-cobranca-" + a.id); } catch (_) {}
    if (window.MK) window.MK.submitState(botao, "done");
    botao.disabled = true;
    toast("Cobrança registrada. Próximo check-in " + fmtData(recibo.data_checkin) + ".");
    atualizarBadgeDelegadas();
    if (estado.modo === "hoje") abrirHoje();
  } catch (e) {
    if (window.MK) window.MK.submitState(botao, "error");
    botao.disabled = false;
    toast("Não consegui confirmar a cobrança. " + e.message, "erro");
    setTimeout(() => { if (window.MK && !botao.disabled) window.MK.submitState(botao, "idle"); }, 2500);
  }
}
