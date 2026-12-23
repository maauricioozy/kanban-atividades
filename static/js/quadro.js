// Quadro: card, colunas, render incremental (R9), FLIP, esqueleto e carga. Módulo nativo (R8); a entrada é /static/app.js.
import { ICONE_CADEADO, ICONE_CHECK, ICONE_COMENT, ICONE_DOC, ICONE_RECORRENTE, ICONE_REUNIAO, ICONE_VAGA, LABELS_AGENCIA, MENOS_MOVIMENTO, VAZIO, estado } from "./estado.js";
import { api, apiJSON } from "./api.js";
import { $, clienteVisivel, compararPorPrazo, el, fmtData, hojeISO, localISO, plural, quad, toast } from "./util.js";
import { bancoAgendado, bancoVencido, colunas, contarEstado, datasDoCard, estaAtrasada, labelColuna, limiteExec, pintarContadorExec } from "./regras.js";
import { aplicarFiltros, atualizarFiltrosUI, lerFiltros, limparFiltros } from "./filtros.js";
import { agendarRenderPendente, enfileirar, idsDaColuna, onDrop } from "./movimento.js";
import { abrirEdicao, copiarTexto, recarregarModo } from "./drawer.js";
import { acoesDoDia, atualizarDia, filaVazia, mudarLayout } from "./diario.js";
import { atualizarBadgeHoje } from "./hoje.js";
import { atualizarBadgeTriagem } from "./triagem.js";
import { atualizarBadgeDelegadas } from "./delegadas.js";

/* ---- Card --------------------------------------------------------------- */
export function criarCard(a) {
  const card = el("article", "card");
  card.dataset.id = a.id;
  card.dataset.agencia = a.agencia;
  card.dataset.estado = a.estado;
  card.tabIndex = 0;
  const hoje = hojeISO();

  card.appendChild(el("div", "card__titulo", a.titulo));
  if (a.estado === "travada" && a.motivo_bloqueio) {
    const bl = el("div", "card__bloqueio");
    bl.innerHTML = ICONE_CADEADO;
    bl.appendChild(el("span", null, a.motivo_bloqueio));
    bl.title = "Travada: " + a.motivo_bloqueio;
    card.appendChild(bl);
    if (a.condicao_desbloqueio) card.appendChild(el("p", "condicao", "Para liberar · " + a.condicao_desbloqueio));
  }

  // Metadados em ordem fixa: espaço, cliente, prioridade, sinais, data.
  const meta = el("div", "card__meta");
  meta.appendChild(quad(a.agencia));
  const cli = clienteVisivel(a.cliente);
  const cliEl = el("span", "card__cliente", cli || LABELS_AGENCIA[a.agencia] || a.agencia);
  if (cli) cliEl.title = cli;
  meta.appendChild(cliEl);
  if (a.prioridade) {
    const chip = el("b", "prio", a.prioridade);
    chip.dataset.prio = a.prioridade;
    chip.title = "Prioridade " + a.prioridade;
    meta.appendChild(chip);
  }

  const icones = el("span", "card__icones");
  if (a.origem === "reuniao") {
    const i = el("span", "card__icone");
    i.title = "Veio da triagem de reuniões";
    i.innerHTML = ICONE_REUNIAO;
    icones.appendChild(i);
  } else if (a.origem === "recorrente") {
    const i = el("span", "card__icone");
    i.title = "Ocorrência de uma atividade recorrente";
    i.innerHTML = ICONE_RECORRENTE;
    icones.appendChild(i);
  }
  const prompt = (a.prompt || "").trim();
  if (prompt) {
    const palavras = prompt.split(/\s+/).length;
    const b = el("button", "card__chip-prompt");
    b.type = "button";
    b.title = "Copiar o prompt (" + plural(palavras, "palavra", "palavras") + ")";
    b.setAttribute("aria-label", "Copiar o prompt de " + a.titulo);
    b.innerHTML = ICONE_DOC;
    b.addEventListener("click", async (e) => {
      e.stopPropagation();
      const ok = await copiarTexto(prompt);
      toast(ok ? "Prompt copiado." : "Não consegui copiar o prompt.", ok ? null : "erro");
    });
    icones.appendChild(b);
  }
  if (a.n_comentarios > 0) {
    const c = el("span", "card__icone");
    c.title = plural(a.n_comentarios, "comentário", "comentários");
    c.innerHTML = ICONE_COMENT + "<span>" + a.n_comentarios + "</span>";
    icones.appendChild(c);
  }
  if (icones.childNodes.length) meta.appendChild(icones);
  const datas = datasDoCard(a, hoje);
  datas.forEach((d, i) => {
    const dt = el("span", "card__data" + (d.cls ? " " + d.cls : ""), d.txt);
    if (d.title) dt.title = d.title;
    if (a.estado === "travada" && i === 1) {
      const vencida = a.data_revisao && a.data_revisao < hoje;
      card.classList.toggle("revisao-vencida", !!vencida);
      const revisao = el("div", "card__revisao" + (d.cls ? " " + d.cls : ""));
      revisao.innerHTML = '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';
      revisao.append(vencida ? "Revisão vencida em " + fmtData(a.data_revisao) : d.txt);
      revisao.title = dt.title;
      card.append(revisao);
    } else {
      if (a.estado === "travada" && a.previsao_conclusao && a.previsao_conclusao < hoje) {
        dt.textContent = "Venceu em " + fmtData(a.previsao_conclusao);
        dt.title = d.title + " · " + d.txt;
      }
      meta.appendChild(dt);
    }
  });
  card.querySelector(".card__titulo").after(meta);

  const partesRotulo = [a.titulo, LABELS_AGENCIA[a.agencia] || a.agencia, cli, a.prioridade, a.motivo_bloqueio, a.condicao_desbloqueio].concat(datas.map((d) => d.txt)).filter(Boolean);
  card.setAttribute("aria-label", partesRotulo.join(", "));

  if (a.estado !== "finalizada") {
    const acoes = el("div", "card__acoes");
    const chk = el("button", "card-check");
    chk.type = "button";
    chk.title = "Concluir";
    chk.setAttribute("aria-label", "Concluir " + a.titulo);
    chk.innerHTML = ICONE_CHECK;
    chk.addEventListener("click", (e) => { e.stopPropagation(); finalizarCardRapido(a.id, a.estado, chk); });
    acoes.appendChild(chk);
    card.appendChild(acoes);
  }

  acoesDoDia(card, a);
  card.addEventListener("click", () => { if (!estado.houveDrag) abrirEdicao(a.id); });
  card.addEventListener("keydown", (e) => {
    if (e.target !== card) return;
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); abrirEdicao(a.id); }
  });
  return card;
}

/* ---- Comemoração: só depois que o servidor confirmou -------------------- */
export function pontoDe(origem) {
  if (!origem) return {};
  if (typeof origem.clientX === "number" && origem.clientX > 0) return { x: origem.clientX, y: origem.clientY };
  if (typeof origem.getBoundingClientRect === "function") {
    const r = origem.getBoundingClientRect();
    if (r.width) return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }
  if (typeof origem.x === "number") return origem;
  return {};
}
export function comemorarConclusao(ponto, estadoAnterior) {
  if (!window.Celebracao) return;
  const emExec = contarEstado("em_execucao");
  const grande = estadoAnterior === "em_execucao" && emExec === 0;
  window.Celebracao.comemorar(Object.assign({ grande }, ponto || {}));
}

// M5: o check se desenha, o título risca e o card encolhe e sai antes de o quadro redesenhar.
export function animarConclusao(card) {
  if (!card || MENOS_MOVIMENTO || !card.animate) return Promise.resolve();
  card.classList.add("is-concluindo");
  return new Promise((ok) => {
    setTimeout(() => {
      if (!card.classList.contains("is-concluindo")) return ok();
      const a = card.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "scale(.96)" }],
        { duration: 200, easing: "cubic-bezier(.4,0,1,1)", fill: "forwards" });
      a.onfinish = ok; a.oncancel = ok;
    }, 260);
  });
}
export function oferecerDesfazer(antes, salvo, mensagem = "Concluída.") {
  window.focoAtividade?.encerrar(antes.id);
  const dados = { estado: antes.estado, desfazer: true, versao: salvo?.atualizado_em };
  if (antes.estado === "travada") {
    for (const k of ["motivo_bloqueio", "condicao_desbloqueio", "data_revisao"]) dados[k] = antes[k];
  }
  toast(mensagem, null, {
    rotulo: "Desfazer",
    fn: () => enfileirar(async () => {
      try {
        const r = await apiJSON("/api/atividades/" + antes.id + "/mover", { method: "PATCH", body: JSON.stringify(dados) });
        toast(r.aviso || "Voltou para " + labelColuna(r.estado) + ".", r.aviso ? "aviso" : null);
      } catch (e) { toast("Não consegui desfazer: " + e.message, "erro"); }
      await recarregarModo();
    }),
  });
}
export function finalizarCardRapido(id, estadoAnterior, origem) {
  const antes = { ...estado.atividades.find(x => x.id === id), id, estado: estadoAnterior };
  if (origem?.disabled) return;
  if (origem?.tagName === "BUTTON") origem.disabled = true;
  const ponto = pontoDe(origem);
  const card = origem && origem.closest ? origem.closest(".card") : null;
  const saida = animarConclusao(card);
  enfileirar(async () => {
    try {
      const [r] = await Promise.all([apiJSON("/api/atividades/" + id + "/mover", { method: "PATCH",
        body: JSON.stringify({ estado: "finalizada", versao: antes.atualizado_em }) }), saida]);
      const a = estado.atividades.find((x) => x.id === id);
      if (a) a.estado = "finalizada";
      comemorarConclusao(ponto, estadoAnterior);
      oferecerDesfazer(antes, r);
    } catch (e) {
      card?.classList.remove("is-concluindo");
      card?.getAnimations().forEach(anim => anim.cancel());
      if (origem?.tagName === "BUTTON") origem.disabled = false;
      toast("Não consegui concluir: " + e.message, "erro");
    }
    await recarregarModo();
  });
}

/* ---- Colunas ------------------------------------------------------------ */
export function alertaColuna(est, cards) {
  const hoje = hojeISO();
  if (est === "travada") {
    const n = cards.filter((a) => a.data_revisao && a.data_revisao <= hoje).length;
    return n ? alertaEl("coluna__alerta", n, " p/ revisar") : null;
  }
  if (est === "banco") {
    const n = cards.filter((a) => bancoVencido(a, hoje)).length;
    return n ? alertaEl("coluna__alerta coluna__alerta--calmo", n, n === 1 ? " vencido" : " vencidos") : null;
  }
  if (est === "finalizada" || est === "em_execucao") return null;
  const n = cards.filter((a) => a.previsao_conclusao && a.previsao_conclusao < hoje).length;
  return n ? alertaEl("coluna__alerta", n, n === 1 ? " atrasada" : " atrasadas") : null;
}
export function alertaEl(cls, n, resto) {
  const s = el("span", cls);
  s.title = n + resto;
  s.appendChild(el("b", "coluna__alerta-n", String(n)));
  s.appendChild(el("span", "coluna__alerta-txt", resto));
  return s;
}

/* ---- Render incremental (R9) ---------------------------------------------
   As colunas nascem uma vez e ficam. A cada render, cada coluna recebe a lista do
   que deve mostrar: itens com chave (card "c<id>", linha curta "m<id>", grupo do
   diário, vaga) e assinatura (o que aparece na tela). Nó com a mesma chave e a mesma
   assinatura é o mesmo objeto de antes; card que mudou troca só o miolo; o que é novo
   nasce e o que saiu vai embora. O Sortable de cada coluna é criado uma vez só. */
const ICONES_ETAPA = {
  banco: '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m3 13 3-9h12l3 9v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M3 13h5l2 3h4l2-3h5"/></svg>',
  priorizada: '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m12 3 3 6 6.5.9-4.8 4.5 1.2 6.6-5.9-3.2L6 21l1.2-6.6-4.7-4.5L9 9z"/></svg>',
  em_execucao: '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path stroke="none" fill="currentColor" d="M12 6a6 6 0 0 1 0 12z"/></svg>',
  travada: '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M10 9v6m4-6v6"/></svg>',
  finalizada: '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/></svg>',
};
export function montarEstruturaQuadro(board) {
  const chave = colunas().join(",");
  if (board._estrutura === chave && board.querySelector(".coluna__corpo[data-estado]")) return false;
  destruirSortables();
  board.innerHTML = "";
  colunas().forEach((est) => {
    const col = el("section", "coluna coluna--" + est);
    col.setAttribute("aria-label", labelColuna(est));
    const cab = el("header", "coluna__cabecalho");
    const nome = el("h2", "coluna__nome", labelColuna(est));
    nome.tabIndex = -1;
    const icone = el("span", "etapa-icone");
    icone.innerHTML = ICONES_ETAPA[est] || "";
    cab.append(icone, nome);
    cab.appendChild(el("span", "coluna__contador"));
    col.appendChild(cab);
    const corpo = el("div", "coluna__corpo");
    corpo.dataset.estado = est;
    corpo.dataset.vazia = VAZIO[est] || "Arraste cards para cá.";
    col.appendChild(corpo);
    ligarRolagem(col, corpo);
    board.appendChild(col);
  });
  const vazioBusca = el("div", "busca-vazia");
  vazioBusca.appendChild(el("p", null, "Nenhum cartão encontrado com estes filtros."));
  const limpar = el("button", "btn btn--ghost", "Limpar busca");
  limpar.type = "button";
  limpar.addEventListener("click", () => {
    if (!$("filtro-busca").value) { limparFiltros(); return; }
    const campo = $("filtro-busca");
    campo.value = "";
    campo.dispatchEvent(new Event("input"));
    campo.focus({ preventScroll: true });
  });
  vazioBusca.appendChild(limpar);
  board.appendChild(vazioBusca);
  board._estrutura = chave;
  return true;
}
export function atualizarCabecalhoColuna(col, est, cards) {
  const cab = col.querySelector(".coluna__cabecalho");
  const cont = cab.querySelector(".coluna__contador");
  const velho = cab.querySelector(".coluna__alerta");
  if (velho) velho.remove();
  const alerta = alertaColuna(est, cards);
  if (alerta) cab.insertBefore(alerta, cont);
  if (est === "em_execucao") {
    // Conta o quadro inteiro, inclusive os cards escondidos pelo filtro.
    pintarContadorExec(cont, col);
    cont.textContent = contarEstado("em_execucao") + "/" + limiteExec();
  } else {
    cont.textContent = String(cards.length);
    cont.removeAttribute("title");
  }
  col.classList.toggle("is-vazia", !cards.length);
}
// Tudo o que o card mostra. Se nada disso mudou, o nó fica como está.
export function assinaturaCard(a, hoje) {
  return [a.id, a.atualizado_em, a.titulo, a.estado, a.motivo_bloqueio, a.condicao_desbloqueio, a.foco_segundos, a.agencia, a.cliente, a.prioridade, a.origem,
    a.prompt, a.prompt_goal, a.n_comentarios, JSON.stringify(datasDoCard(a, hoje))]
    .map((x) => (x == null ? "" : String(x))).join("\u0001");
}
export function itemCard(a, hoje) {
  return { chave: "c" + a.id, sig: assinaturaCard(a, hoje), criar: () => criarCard(a), atualizar: (no) => atualizarCardNo(no, a) };
}
// Card que mudou: o nó é o mesmo (foco, rolagem e FLIP continuam), só o miolo e os atributos trocam.
export function atualizarCardNo(no, a) {
  const novo = criarCard(a);
  Array.from(no.attributes).forEach((at) => { if (!novo.hasAttribute(at.name)) no.removeAttribute(at.name); });
  Array.from(novo.attributes).forEach((at) => { if (no.getAttribute(at.name) !== at.value) no.setAttribute(at.name, at.value); });
  no.replaceChildren(...novo.childNodes);
}
export function itensDaColuna(est, cards, hoje) {
  if (est === "finalizada") return itensDiario(cards, hoje);
  const itens = cards.map((a) => itemCard(a, hoje));
  if (est === "em_execucao") itens.push(...itensVagas());
  return itens;
}
// Vagas livres de Em execução: placeholders sem data-id e sem .card (o Sortable e o
// idsDaColuna ignoram). Contam o quadro inteiro, como o contador.
export function itensVagas() {
  const livres = Math.max(0, limiteExec() - contarEstado("em_execucao"));
  if (!livres) return [];
  const txt = plural(livres, "vaga disponível", "vagas disponíveis");
  return [{ chave: "vagas", sig: txt, criar: () => {
    const v = el("div", "vaga");
    v.setAttribute("aria-hidden", "true");
    v.innerHTML = ICONE_VAGA;
    v.appendChild(el("span", null, txt));
    return v;
  } }];
}

// Cabeçalho ganha sombra só depois de rolar; o pé esmaece enquanto há mais embaixo.
export function ligarRolagem(col, corpo) {
  const pintar = () => {
    col.classList.toggle("is-rolada", corpo.scrollTop > 0);
    col.classList.toggle("tem-mais", corpo.scrollHeight - corpo.scrollTop - corpo.clientHeight > 2);
  };
  corpo._pintarRolagem = pintar;
  corpo.addEventListener("scroll", pintar, { passive: true });
  requestAnimationFrame(pintar);
}

export function itensDiario(cards, hoje) {
  const itens = [];
  if (!cards.length) return itens;
  const orden = cards.slice().sort((a, b) => String(b.data_conclusao || "").localeCompare(String(a.data_conclusao || "")) || b.id - a.id);
  const deHoje = orden.filter((a) => a.data_conclusao === hoje);
  const antigas = orden.filter((a) => a.data_conclusao !== hoje);
  const grupo = (k, rotulo, n) => ({ chave: "g" + k, sig: rotulo + "\u0001" + n, criar: () => grupoDiario(rotulo, n) });
  if (deHoje.length) {
    itens.push(grupo("hoje", "Hoje", deHoje.length));
    deHoje.forEach((a) => itens.push(itemCard(a, hoje)));
  }
  const grupos = [], porDia = {};
  antigas.forEach((a) => {
    const k = a.data_conclusao || "sem-data";
    if (!porDia[k]) { porDia[k] = []; grupos.push(k); }
    porDia[k].push(a);
  });
  const ontem = localISO(new Date(Date.now() - 86400000));
  const visiveis = estado.diarioExpandido || estado.filtros.busca.trim() ? grupos : grupos.slice(0, 1);
  visiveis.forEach((k) => {
    itens.push(grupo(k, k === ontem ? "Ontem" : (k === "sem-data" ? "Sem data" : fmtData(k)), porDia[k].length));
    porDia[k].forEach((a) => itens.push({ chave: "m" + a.id, sig: [a.titulo, a.agencia].join("\u0001"), criar: () => criarMiniFinalizada(a) }));
  });
  const ocultas = grupos.slice(visiveis.length).reduce((s, k) => s + porDia[k].length, 0);
  const botao = (txt, expandir) => ({ chave: "x", sig: txt, criar: () => {
    const b = el("button", "diario-expandir", txt);
    b.type = "button";
    b.addEventListener("click", (e) => { e.stopPropagation(); estado.diarioExpandido = expandir; render(); });
    return b;
  } });
  if (!estado.diarioExpandido && ocultas > 0) itens.push(botao("Ver as " + ocultas + " anteriores", true));
  else if (estado.diarioExpandido && grupos.length > 1) itens.push(botao("Recolher", false));
  return itens;
}
// Põe em cada coluna exatamente os itens pedidos, reaproveitando os nós pela chave.
// Um card que trocou de coluna leva o mesmo nó junto.
export function reconciliarQuadro(board, porColuna) {
  const existentes = new Map();
  board.querySelectorAll(".coluna__corpo[data-estado]").forEach((corpo) => {
    Array.from(corpo.children).forEach((n) => {
      if (!n._chave || existentes.has(n._chave)) n.remove();
      else existentes.set(n._chave, n);
    });
  });
  porColuna.forEach(([corpo, itens]) => {
    let ref = corpo.firstChild;
    itens.forEach((it) => {
      let no = existentes.get(it.chave) || null;
      existentes.delete(it.chave);
      const descartar = () => { if (no === ref) ref = ref.nextSibling; no.remove(); no = null; };
      // Card que estava concluindo saiu esmaecido (fill: forwards): nunca reaproveita.
      if (no && no.classList.contains("is-concluindo")) descartar();
      if (no && no._sig !== it.sig) {
        if (it.atualizar) { it.atualizar(no); no._sig = it.sig; }
        else descartar();
      }
      if (!no) { no = it.criar(); no._chave = it.chave; no._sig = it.sig; }
      if (no === ref) ref = ref.nextSibling;
      else corpo.insertBefore(no, ref);
    });
  });
  existentes.forEach((n) => n.remove());
}
export function grupoDiario(rotulo, n) {
  const g = el("div", "diario-grupo", rotulo);
  g.appendChild(el("span", null, String(n)));
  return g;
}
export function criarMiniFinalizada(a) {
  const row = el("div", "mini-fin");
  row.dataset.ref = a.id;
  row.tabIndex = 0;
  row.setAttribute("role", "button");
  row.appendChild(el("span", "mini-fin__tit", a.titulo)).title = a.titulo;
  row.appendChild(quad(a.agencia));
  row.addEventListener("click", () => { if (!estado.houveDrag) abrirEdicao(a.id); });
  row.addEventListener("keydown", (e) => { if (e.key === "Enter") abrirEdicao(a.id); });
  return row;
}

export function destruirSortables() {
  estado.sortables.forEach((s) => { try { s.destroy(); } catch (e) {} });
  estado.sortables = [];
}
// Cria o Sortable só nas colunas que ainda não têm um (R9: nunca recria o que já existe).
export function inicializarSortables() {
  if (typeof Sortable === "undefined") return;
  const toque = window.matchMedia("(hover: none)").matches;
  document.querySelectorAll(".coluna__corpo[data-estado]").forEach((corpo) => {
    if (corpo._sortable) return;
    corpo._sortable = new Sortable(corpo, {
      group: "kanban",
      draggable: ".card",
      filter: "button, .card-check, .card__chip-prompt",
      sort: false,
      preventOnFilter: false,
      animation: MENOS_MOVIMENTO ? 0 : 160,
      easing: "cubic-bezier(.2,0,0,1)",
      ghostClass: "sortable-ghost",
      chosenClass: "sortable-chosen",
      dragClass: "sortable-drag",
      forceFallback: true,
      fallbackTolerance: 3,
      fallbackOnBody: true,
      // No toque, segurar um instante antes de arrastar: rolar a tela não vira arraste.
      delay: toque ? 220 : 0,
      delayOnTouchOnly: true,
      scroll: true,
      scrollSensitivity: 80,
      scrollSpeed: 12,
      onStart: () => {
        estado.houveDrag = true;
        estado.arrastando = true;
        document.querySelectorAll(".coluna__corpo").forEach((c) => c.classList.add("arraste-ativo"));
      },
      onEnd: onDrop,
      onUnchoose: agendarRenderPendente,
    });
    estado.sortables.push(corpo._sortable);
  });
}

const telaDeUmaColuna = window.matchMedia("(max-width: 860px)");
let posicaoAntesDaBusca = null;

/* ---- Render do quadro --------------------------------------------------- */
export function render() {
  if (estado.modo !== "board") return;
  // Uma resposta iniciada antes do arraste pode chegar com o mouse ainda pressionado.
  // destroy() do Sortable nesse intervalo perde os eventos e deixa o clone no body.
  if (estado.arrastando || (typeof Sortable !== "undefined" && Sortable.dragged)) {
    estado.renderPendente = true;
    return;
  }
  estado.renderPendente = false;
  const board = $("board");
  const foto = fotografarQuadro(board);
  montarEstruturaQuadro(board);
  board.classList.remove("is-esqueleto");
  board.removeAttribute("aria-busy");
  const f = estado.filtros;
  const filtra = !!(f.busca.trim() || f.atrasadas || f.semana || f.prioridade || f.cliente);
  const buscaMovel = telaDeUmaColuna.matches && filtra;
  if (buscaMovel && posicaoAntesDaBusca === null) posicaoAntesDaBusca = window.scrollY;
  board.classList.toggle("com-busca-movel", buscaMovel);
  $("col-abas").classList.toggle("em-busca", buscaMovel);
  const visiveis = aplicarFiltros(estado.atividades);
  const hoje = hojeISO();
  const porColuna = [];
  board.querySelectorAll(".coluna__corpo[data-estado]").forEach((corpo) => {
    const est = corpo.dataset.estado;
    const cards = visiveis.filter((a) => a.estado === est).sort(compararPorPrazo);
    corpo.closest(".coluna").classList.toggle("tem-acerto", cards.length > 0);
    const itens = filtra && (buscaMovel || est === "em_execucao")
      ? cards.map((a) => itemCard(a, hoje)) : itensDaColuna(est, cards, hoje);
    if (est === "priorizada" && !cards.length && !filtra) itens.push(filaVazia(visiveis));
    porColuna.push([corpo, itens, cards]);
  });
  reconciliarQuadro(board, porColuna);
  // Cabeçalho depois dos cards: o contador de Em execução conta pelo quadro inteiro.
  porColuna.forEach(([corpo, , cards]) => {
    const coluna = corpo.closest(".coluna");
    atualizarCabecalhoColuna(coluna, corpo.dataset.estado, cards);
    if (filtra) {
      const contador = coluna.querySelector(".coluna__contador");
      contador.textContent = String(cards.length);
      contador.title = plural(cards.length, "resultado nesta etapa", "resultados nesta etapa");
    }
    if (corpo._pintarRolagem) requestAnimationFrame(corpo._pintarRolagem);
  });
  board.classList.toggle("is-travadas-vazia", !visiveis.some((a) => a.estado === "travada"));
  atualizarDia(visiveis, filtra);
  desenharAbasColuna(visiveis);
  animarQuadro(board, foto);
  inicializarSortables();
  atualizarResumo();
  atualizarFaixa();
  atualizarFiltrosUI(visiveis.length);
  if (!buscaMovel && posicaoAntesDaBusca !== null) {
    const anterior = posicaoAntesDaBusca;
    posicaoAntesDaBusca = null;
    if (telaDeUmaColuna.matches) requestAnimationFrame(() => window.scrollTo({ top: anterior, behavior: "instant" }));
  }
}

/* ---- Movimento do quadro (M2, M3, M6) -------------------------------------
   Antes de redesenhar, guarda onde cada card estava; depois, cada card que mudou
   de lugar sai da posição antiga e desliza até a nova (FLIP). Card novo nasce;
   card que sumiu esmaece no lugar. Só transform e opacity; nada na primeira carga. */
export function fotografarQuadro(board) {
  const f = { cards: new Map(), rolagem: {}, contadores: {} };
  board.querySelectorAll(".coluna__corpo[data-estado]").forEach((c) => { f.rolagem[c.dataset.estado] = c.scrollTop; });
  board.querySelectorAll(".coluna").forEach((col) => {
    const corpo = col.querySelector(".coluna__corpo[data-estado]");
    const n = col.querySelector(".coluna__contador");
    if (corpo && n) f.contadores[corpo.dataset.estado] = parseInt(n.textContent, 10);
  });
  if (MENOS_MOVIMENTO || document.hidden || board.classList.contains("is-esqueleto")) return f;
  const alto = window.innerHeight, largo = window.innerWidth;
  board.querySelectorAll(".card[data-id]").forEach((c) => {
    const r = c.getBoundingClientRect();
    if (!r.width || r.bottom < -40 || r.top > alto + 40 || r.right < 0 || r.left > largo) return;
    f.cards.set(c.dataset.id, { r, el: c.classList.contains("is-concluindo") ? null : c });
  });
  return f;
}
export function animarQuadro(board, foto) {
  // A rolagem de cada coluna sobrevive ao redesenho.
  board.querySelectorAll(".coluna__corpo[data-estado]").forEach((c) => {
    const y = foto.rolagem[c.dataset.estado];
    if (y) c.scrollTop = y;
  });
  const assentar = estado.assentar;
  estado.assentar = null;
  if (!foto.cards.size || !board.animate) { estado.filtrando = false; return; }
  const alto = window.innerHeight;
  const vistos = new Set();
  const novos = [];
  let movidos = 0;
  board.querySelectorAll(".card[data-id]").forEach((c) => {
    const id = c.dataset.id;
    const antes = foto.cards.get(id);
    vistos.add(id);
    const r = c.getBoundingClientRect();
    if (!r.width || r.bottom < -40 || r.top > alto + 40) return;
    if (!antes) { novos.push(c); return; }
    const dx = antes.r.left - r.left, dy = antes.r.top - r.top;
    const ehAssentar = assentar && String(assentar) === id;
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1 && !ehAssentar) return;
    if (++movidos > 80) return;
    const de = "translate(" + dx + "px," + dy + "px)" + (ehAssentar ? " scale(1.02)" : "");
    c.animate([{ transform: de }, { transform: "none" }], {
      duration: 320, easing: ehAssentar ? MOLA : "cubic-bezier(.2,0,0,1)",
    });
  });
  // Muitos cards novos de uma vez é troca de filtro, não card criado: não anima.
  const teto = estado.filtrando ? 30 : 6;
  estado.filtrando = false;
  if (novos.length && novos.length <= teto) {
    novos.forEach((c) => c.animate([{ opacity: 0, transform: "scale(.98)" }, { opacity: 1, transform: "none" }],
      { duration: 220, easing: "cubic-bezier(.2,0,0,1)" }));
  }
  const sumidos = [];
  foto.cards.forEach((v, id) => { if (!vistos.has(id) && v.el) sumidos.push(v); });
  if (sumidos.length && sumidos.length <= teto) {
    sumidos.forEach((v) => {
      const fantasma = v.el.cloneNode(true);
      fantasma.classList.add("card--saindo");
      fantasma.setAttribute("aria-hidden", "true");
      Object.assign(fantasma.style, { position: "fixed", left: v.r.left + "px", top: v.r.top + "px", width: v.r.width + "px", height: v.r.height + "px", margin: "0", zIndex: "40", pointerEvents: "none" });
      document.body.appendChild(fantasma);
      fantasma.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "scale(.96)" }],
        { duration: 160, easing: "cubic-bezier(.4,0,1,1)", fill: "forwards" }).onfinish = () => fantasma.remove();
    });
  }
  // O contador rola: o número novo entra pelo lado em que a conta andou.
  board.querySelectorAll(".coluna").forEach((col) => {
    const corpo = col.querySelector(".coluna__corpo[data-estado]");
    const n = col.querySelector(".coluna__contador");
    if (!corpo || !n) return;
    const antes = foto.contadores[corpo.dataset.estado];
    const agora = parseInt(n.textContent, 10);
    if (isNaN(antes) || isNaN(agora) || antes === agora) return;
    const sobe = agora > antes ? 6 : -6;
    n.animate([{ transform: "translateY(" + sobe + "px)", opacity: 0 }, { transform: "none", opacity: 1 }],
      { duration: 220, easing: "cubic-bezier(.2,0,0,1)" });
  });
}
// Mola do assentar (mesma do --mola do tokens.css; WAAPI não lê variável CSS).
export const MOLA = "linear(0, 0.006, 0.025 2.8%, 0.101 6.1%, 0.539 18.9%, 0.721 25.3%, 0.849 31.5%, 0.937 38.1%, 0.968 41.8%, 0.991 45.7%, 1.006 50.1%, 1.015 55%, 1.017 63.9%, 1.001 85.6%, 1)";
// M3: coluna cheia recusa o card. A coluna balança 6 px e o contador pulsa antes da troca.
export function recusarColunaCheia() {
  const col = document.querySelector(".coluna--em_execucao");
  if (!col || MENOS_MOVIMENTO || !col.animate) return Promise.resolve();
  const n = col.querySelector(".coluna__contador");
  if (n) n.animate([{ transform: "scale(1)" }, { transform: "scale(1.18)" }, { transform: "scale(1)" }], { duration: 480, easing: "cubic-bezier(.2,0,0,1)" });
  col.querySelectorAll(".card").forEach((c) => c.animate([{ opacity: 1 }, { opacity: 0.55 }, { opacity: 1 }], { duration: 480, easing: "ease-in-out" }));
  const corpo = col.querySelector(".coluna__corpo") || col;
  const a = corpo.animate([{ transform: "none" }, { transform: "translateX(-6px)" }, { transform: "translateX(6px)" }, { transform: "translateX(-3px)" }, { transform: "none" }],
    { duration: 320, easing: "cubic-bezier(.2,0,0,1)" });
  return new Promise((ok) => { a.onfinish = ok; a.oncancel = ok; setTimeout(ok, 360); });
}
// M8: esqueleto com brilho no lugar de "Carregando..." na primeira carga do quadro.
export function desenharEsqueleto() {
  const board = $("board");
  if (!board || board.children.length) return;
  board.classList.add("is-esqueleto");
  board.setAttribute("aria-busy", "true");
  [3, 2, 4, 3, 2].forEach((n) => {
    const col = el("section", "coluna coluna--esqueleto");
    col.setAttribute("aria-hidden", "true");
    const cab = el("div", "coluna__cabecalho");
    cab.appendChild(el("span", "esq esq--nome"));
    col.appendChild(cab);
    const corpo = el("div", "esq-corpo");
    for (let i = 0; i < n; i++) {
      const c = el("div", "esq esq--card");
      c.appendChild(el("span", "esq esq--linha"));
      c.appendChild(el("span", "esq esq--linha esq--curta"));
      corpo.appendChild(c);
    }
    col.appendChild(corpo);
    board.appendChild(col);
  });
}

// Celular: uma coluna por vez. As abas trocam a coluna; no computador ficam escondidas.
export function colunaMovel() {
  try { const c = localStorage.getItem("kanban-coluna-movel"); if (c && colunas().includes(c)) return c; } catch (e) {}
  return "em_execucao";
}
export function escolherColunaMovel(est) {
  try { localStorage.setItem("kanban-coluna-movel", est); } catch (e) {}
  marcarColunaMovel(est);
}
export function marcarColunaMovel(est) {
  document.querySelectorAll("#board .coluna").forEach((c) => c.classList.toggle("is-movel", c.classList.contains("coluna--" + est)));
  document.querySelectorAll("#col-abas .col-aba").forEach((b) => {
    const ativa = b.dataset.estado === est;
    b.classList.toggle("is-ativa", ativa);
    b.setAttribute("aria-selected", ativa ? "true" : "false");
    if (ativa && telaDeUmaColuna.matches && !b.parentElement.classList.contains("em-busca")) {
      b.parentElement.scrollLeft = b.offsetLeft - (b.parentElement.clientWidth - b.offsetWidth) / 2;
    }
  });
}
export function desenharAbasColuna(visiveis) {
  const abas = $("col-abas");
  if (!abas) return;
  abas.textContent = "";
  const etapas = colunas().filter(est => est !== "finalizada" || !estado.filtros.esconderConcluidas);
  etapas.forEach((est) => {
    const b = el("button", "col-aba");
    b.type = "button";
    b.setAttribute("role", "tab");
    b.dataset.estado = est;
    b.appendChild(el("span", "col-aba__nome", ({ em_execucao:"Execução", priorizada:"Fila", finalizada:"Feitas" })[est] || labelColuna(est)));
    // O Banco mostra o total e discrimina o que vem depois de sete dias no corpo.
    const total = est === "banco" ? $("board").querySelector(".coluna--banco .coluna__contador").textContent
      : String(visiveis.filter(a => a.estado === est).length);
    b.setAttribute("aria-label", labelColuna(est) + " · " + total);
    b.appendChild(el("span", "col-aba__n", total));
    b.addEventListener("click", () => escolherColunaMovel(est));
    abas.appendChild(b);
  });
  const atual = colunaMovel();
  marcarColunaMovel(etapas.includes(atual) ? atual : "em_execucao");
}

export function atualizarResumo() {
  if (estado.modo !== "board") return;
  const hoje = hojeISO();
  const base = aplicarFiltros(estado.atividades);
  const n = (e) => base.filter((a) => a.estado === e).length;
  const atrasadas = base.filter((a) => estaAtrasada(a, hoje)).length;
  const alvo = $("resumo-fluxo");
  // M10: guarda o número de cada chip para rolar o que mudou depois de redesenhar.
  const restaurar = document.activeElement?.dataset?.k;
  const antes = {};
  Array.from(alvo.children || []).forEach((b) => { if (b.dataset && b.dataset.k) antes[b.dataset.k] = parseInt(b.textContent, 10); });
  alvo.textContent = "";
  const ligando = estado.chipLigando;
  estado.chipLigando = null;
  // Cada chip leva à coluna; os de filtro (atrasadas, agendados) ligam e desligam o filtro.
  const chip = (cls, txt, titulo, fn, k) => {
    const b = el("button", "chip" + (cls ? " " + cls : ""), txt);
    b.type = "button";
    b.title = titulo;
    b.addEventListener("click", fn);
    if (k && b.dataset) {
      b.dataset.k = k;
      const agora = parseInt(txt, 10), velho = antes[k];
      if (!MENOS_MOVIMENTO && !isNaN(agora) && !isNaN(velho) && agora !== velho && b.animate) {
        const sobe = agora > velho ? 6 : -6;
        b.animate([{ transform: "translateY(" + sobe + "px)", opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 220, easing: "cubic-bezier(.2,0,0,1)" });
      }
      if (ligando === k && b.classList.contains("is-ativo") && !MENOS_MOVIMENTO) b.classList.add("is-ligando");
    }
    alvo.appendChild(b);
    if (restaurar === k) b.focus({ preventScroll: true });
    return b;
  };
  const irColuna = (est) => () => {
    const c = document.querySelector(".coluna--" + est);
    if (!c) return;
    if (!c.offsetWidth && ["banco", "finalizada"].includes(est)) return mudarLayout(est);
    escolherColunaMovel(est);
    c.scrollIntoView({ behavior: MENOS_MOVIMENTO ? "auto" : "smooth", block: "nearest", inline: "nearest" });
    const primeiro = c.querySelector(".card");
    if (primeiro) primeiro.focus({ preventScroll: true });
  };
  const exec = contarEstado("em_execucao");
  chip("", exec + " de " + limiteExec() + " em execução", "Ver Em execução. A ocupação inclui todos os espaços e filtros.", irColuna("em_execucao"), "exec");
  chip("", plural(n("priorizada"), "priorizada", "priorizadas"), "Ir para Priorizadas", irColuna("priorizada"), "prio");
  if (atrasadas || estado.filtros.atrasadas) {
    chip("chip--quente resumo-quente" + (estado.filtros.atrasadas ? " is-ativo" : ""), plural(atrasadas, "atrasada", "atrasadas"),
      estado.filtros.atrasadas ? "Voltar ao quadro inteiro" : "Ver só as atrasadas, da mais atrasada para a menos", () => {
        $("filtro-atrasadas").checked = !$("filtro-atrasadas").checked;
        estado.chipLigando = "atras";
        lerFiltros();
        render();
      }, "atras");
  }
  const revisoes = base.filter(a => a.estado === "travada" && a.data_revisao && a.data_revisao < hoje);
  if (revisoes.length) chip("chip--quente", plural(revisoes.length, "revisão vencida", "revisões vencidas"),
    "Revisar bloqueios", () => revisoes.length === 1 ? abrirEdicao(revisoes[0].id) : irColuna("travada")(), "revisao");
  const trav = n("travada");
  if (trav) chip("", plural(trav, "travada", "travadas"), "Ir para Travadas", irColuna("travada"), "trav");
  chip("", n("banco") + " no Banco", "Ir para o Banco", irColuna("banco"), "banco");
  const agendadas = aplicarFiltros(estado.atividades, true).filter((a) => bancoAgendado(a, hoje)).length;
  if (agendadas || estado.filtros.agendadas) {
    chip("resumo-link" + (estado.filtros.agendadas ? " is-ativo" : ""), plural(agendadas, "agendado", "agendados"),
      estado.filtros.agendadas ? "Esconder os lembretes do Banco após 7 dias" : "Mostrar também os lembretes do Banco após 7 dias", () => {
        $("filtro-agendadas").checked = !$("filtro-agendadas").checked;
        estado.chipLigando = "agend";
        $("filtro-agendadas").dispatchEvent(new Event("change"));
      }, "agend");
  }
}

export function faixaAdiadaHoje() {
  try { return localStorage.getItem("kanban-faixa-adiada") === hojeISO(); } catch (e) { return false; }
}
export function atualizarFaixa() {
  const n = estado.atividades.filter((a) => bancoVencido(a)).length;
  const faixa = $("faixa-banco");
  faixa.hidden = estado.modo !== "board" || n === 0 || faixaAdiadaHoje();
  if (!faixa.hidden) {
    $("faixa-banco-texto").innerHTML = "<b>" + plural(n, "card do Banco passou", "cards do Banco passaram") + " da data.</b> Decida em lote para a data voltar a avisar.";
  }
}

/* ---- Carregamento ------------------------------------------------------- */
export function mostrarErroCarga(e, fn) {
  const box = $("erro-carga");
  box.hidden = false;
  $("erro-carga-titulo").textContent = "Não consegui carregar o quadro.";
  $("erro-carga-texto").textContent = e && e.message ? e.message : "Verifique a conexão e tente de novo.";
  estado.tentarDeNovo = fn;
}
let sequenciaCarga = 0;
export async function carregarBoard(silencioso, versao) {
  const seq = ++sequenciaCarga;
  const data = hojeISO();
  try {
    // Tire a referência antes da leitura. Uma escrita durante a carga dispara a próxima atualização.
    const referencia = versao || (await apiJSON("/api/versao").catch(() => null))?.versao;
    const cards = await apiJSON("/api/atividades");
    if (seq !== sequenciaCarga) return false;
    estado.atividades = cards;
    estado.listaCompleta = true;
    window.focoAtividade?.atualizar();
    estado.versao = referencia || null;
    estado.diaLido = data;
    estado.cargaPendente = false;
    $("erro-carga").hidden = true;
  } catch (e) {
    if (seq !== sequenciaCarga) return false;
    estado.cargaPendente = true;
    if (e.status !== 401) mostrarErroCarga(e, () => carregarBoard());
    if (!silencioso && !estado.atividades.length) $("resumo-fluxo").textContent = "sem conexão";
    return false;
  }
  if (estado.modo === "board") render();
  else atualizarFaixa();
  atualizarBadgeHoje();
  return true;
}
export async function verificarAtualizacao() {
  if (document.hidden || estado.arrastando || estado.verificando || document.querySelector("dialog[open]")) return;
  estado.verificando = true;
  try {
    const v = await apiJSON("/api/versao");
    const data = hojeISO(), modo = estado.modo;
    if (estado.cargaPendente || data !== estado.diaLido || (v?.versao && v.versao !== estado.versao)) {
      if (modo === "board") await carregarBoard(true, v.versao);
      else {
        const ok = await recarregarModo();
        if (estado.modo === modo && ok !== false) {
          estado.versao = v.versao;
          estado.diaLido = data;
          estado.cargaPendente = false;
        } else estado.cargaPendente = true;
      }
    }
  } catch { estado.cargaPendente = true; }
  finally { estado.verificando = false; }
  if (Date.now() - (estado.badgesEm || 0) >= 120000) {
    estado.badgesEm = Date.now();
    atualizarBadgeTriagem();
    atualizarBadgeDelegadas();
  }
}
