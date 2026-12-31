// Config, trava de 3 em execução e regras de data do card. Módulo nativo (R8); a entrada é /static/app.js.
import { COLUNAS_PADRAO, ESTADOS_ABERTOS, ESTADOS_ALARME, LABELS_ESTADO, LIMIAR_PARADO, estado } from "./estado.js";
import { api, apiJSON } from "./api.js";
import { $, clienteVisivel, diasDesde, el, fmtData, hojeISO, localISO, plural } from "./util.js";
import { pedirBloqueio } from "./modais.js";

/* ---- Config e clientes -------------------------------------------------- */
export function colunas() { return (estado.config && estado.config.estados_colunas) || COLUNAS_PADRAO; }
export function labelColuna(e) { return (estado.config && estado.config.labels_colunas && estado.config.labels_colunas[e]) || LABELS_ESTADO[e] || e; }
export function contarEstado(est) { return estado.atividades.filter((a) => a.estado === est).length; }

/* ---- Trava de 3 em execução (v4). O servidor decide; a tela explica e oferece a troca. */
export function limiteExec() {
  const n = estado.config && estado.config.wip_limit;
  return n > 0 ? n : 3;
}
export function mensagemWip(corpo) {
  const atual = corpo && corpo.atual != null ? corpo.atual : limiteExec();
  const lim = corpo && corpo.limite ? corpo.limite : limiteExec();
  return "Em execução está cheia (" + atual + " de " + lim + "). Termine, trave ou troque um card antes de puxar outro.";
}
export function motivoCurto(m) {
  return /^Limite de trabalho em execução/.test(m || "") ? "Em execução está cheia" : m;
}
export function ocupantesLocais(excluirId) {
  return estado.atividades.filter((a) => a.estado === "em_execucao" && a.id !== excluirId)
    .sort((a, b) => (a.ordem - b.ordem) || (a.id - b.id));
}
export function execCheia(excluirId) { return ocupantesLocais(excluirId).length >= limiteExec(); }
export function textoVagas(n) {
  const vagas = Math.max(0, limiteExec() - n);
  return vagas ? plural(vagas, "vaga", "vagas") : "cheia";
}
export function pintarContadorExec(cont, col) {
  const n = contarEstado("em_execucao"), lim = limiteExec();
  cont.textContent = n + "/" + lim;
  cont.title = n >= lim
    ? "Em execução está cheia. Termine, trave ou troque um card para puxar outro."
    : textoVagas(n) + " em execução (conta também os cards escondidos pelos filtros).";
  if (col) col.classList.toggle("is-cheia", n >= lim);
}
export const DESTINOS_TROCA = [["priorizada", "Priorizadas"], ["travada", "Travadas"], ["finalizada", "Finalizadas"], ["banco", "Banco"]];
// Pergunta qual card sai de Em execução para `titulo` entrar. Resolve com
// { trocar_com, destino_do_outro, ...bloqueio } ou null (cancelou, Esc ou Voltar).
export function escolherTroca(titulo, info) {
  return new Promise((resolve) => {
    const dlg = $("dlg-troca");
    const ocupantes = (info && info.ocupantes) || [];
    const lim = (info && info.limite) || limiteExec();
    const atual = info && info.atual != null ? info.atual : ocupantes.length;
    $("troca-titulo").textContent = "Em execução está cheia (" + atual + " de " + lim + ")";
    $("troca-sub").textContent = "Qual destes sai para \u201c" + titulo + "\u201d entrar?";
    $("troca-erro").hidden = true;
    const lista = $("troca-lista");
    lista.innerHTML = "";
    ocupantes.forEach((o, i) => {
      const linha = el("div", "troca-item");
      const rot = el("label", "troca-item__escolha");
      const r = document.createElement("input");
      r.type = "radio"; r.name = "troca-sai"; r.value = String(o.id); r.checked = false;
      rot.appendChild(r);
      const txt = el("span", "troca-item__texto");
      txt.appendChild(el("b", null, o.titulo));
      txt.appendChild(el("small", null, [clienteVisivel(o.cliente), o.prioridade].filter(Boolean).join(" · ")));
      rot.appendChild(txt);
      linha.appendChild(rot);
      const sel = document.createElement("select");
      sel.className = "troca-item__destino";
      sel.setAttribute("aria-label", "Para onde vai " + o.titulo);
      DESTINOS_TROCA.forEach(([v, l]) => sel.appendChild(new Option(l, v)));
      sel.addEventListener("change", () => { r.checked = true; marcar(); });
      linha.appendChild(sel);
      lista.appendChild(linha);
    });
    function marcar() {
      $("form-troca").querySelector('[type="submit"]').disabled = !lista.querySelector("input:checked");
      lista.querySelectorAll(".troca-item").forEach((l) => l.classList.toggle("is-selecionado", l.querySelector("input").checked));
    }
    lista.addEventListener("change", marcar);
    marcar();
    const form = $("form-troca"), voltar = $("btn-troca-cancela");
    function fechar(v) {
      form.removeEventListener("submit", aoEnviar);
      voltar.removeEventListener("click", aoCancelar);
      dlg.removeEventListener("cancel", aoCancelar);
      lista.removeEventListener("change", marcar);
      if (dlg.open) dlg.close();
      resolve(v);
    }
    async function aoEnviar(e) {
      e.preventDefault();
      const r = lista.querySelector("input:checked");
      if (!r) { $("troca-erro").textContent = "Escolha qual card sai."; $("troca-erro").hidden = false; return; }
      const destino = r.closest(".troca-item").querySelector("select").value;
      const troca = { trocar_com: parseInt(r.value, 10), destino_do_outro: destino };
      const versao = ocupantes.find(o => o.id === troca.trocar_com)?.atualizado_em;
      if (versao) troca.versao_outro = versao;
      if (destino === "travada") {
        const b = await pedirBloqueio();
        if (!b) return; // volta para a escolha, sem fechar
        Object.assign(troca, b);
      }
      fechar(troca);
    }
    function aoCancelar(e) { if (e) e.preventDefault(); fechar(null); }
    form.addEventListener("submit", aoEnviar);
    voltar.addEventListener("click", aoCancelar);
    dlg.addEventListener("cancel", aoCancelar);
    dlg.showModal();
    setTimeout(() => { if (dlg.open) lista.querySelector("input")?.focus(); }, 50);
  });
}
export function ehWip(e) { return e && e.status === 409 && e.corpo && e.corpo.erro === "wip"; }
export function tituloDe(id) { const a = estado.atividades.find((x) => x.id === id); return a ? a.titulo : "este card"; }
// Move pelo servidor; se a execução estiver cheia, oferece a troca e repete com ela.
// Devolve o card (com `aviso`, se houver) ou null se o Dono cancelou a troca.
export async function pedirMovimento(id, payload, titulo) {
  const url = "/api/atividades/" + id + "/mover";
  try {
    return await apiJSON(url, { method: "PATCH", body: JSON.stringify(payload) });
  } catch (e) {
    if (!ehWip(e) || payload.trocar_com) throw e;
    const troca = await escolherTroca(titulo || tituloDe(id), e.corpo);
    if (!troca) return null;
    // Quando a troca surgiu no servidor, a ordem enviada no primeiro pedido ficou desatualizada.
    const pedido = Object.assign({}, payload, troca);
    delete pedido.ids_coluna;
    return await apiJSON(url, { method: "PATCH", body: JSON.stringify(pedido) });
  }
}

export function popularSelectClientes() {
  const sel = $("filtro-cliente");
  const atual = sel.value;
  const lista = estado.clientes.filter((c) => !estado.filtros.ocultas.includes(c.agencia));
  sel.innerHTML = "";
  sel.appendChild(new Option("Todos os clientes", ""));
  lista.forEach((c) => sel.appendChild(new Option(c.nome, c.nome)));
  if ([...sel.options].some((o) => o.value === atual)) sel.value = atual;
}
export function atualizarDatalist(agencia) {
  const dl = $("lista-clientes");
  dl.innerHTML = "";
  dl.appendChild(new Option("interno"));
  estado.clientes.filter((c) => c.agencia === agencia).forEach((c) => dl.appendChild(new Option(c.nome)));
}

/* ---- Regras de data ----------------------------------------------------- */
export function estaAtrasada(a, hoje) {
  return !!a.previsao_conclusao && a.previsao_conclusao < (hoje || hojeISO()) && ESTADOS_ALARME.includes(a.estado);
}
export function bancoVencido(a, hoje) {
  return a.estado === "banco" && !!a.previsao_conclusao && a.previsao_conclusao < (hoje || hojeISO());
}
// No Banco, os próximos 7 dias ficam no radar; só os lembretes mais distantes são ocultos.
export function bancoAgendado(a, hoje) {
  if (a.estado !== "banco" || !a.previsao_conclusao) return false;
  const limite = new Date((hoje || hojeISO()) + "T12:00:00");
  limite.setDate(limite.getDate() + 7);
  return a.previsao_conclusao > localISO(limite);
}
export function vencidoAberto(a, hoje) {
  return ESTADOS_ABERTOS.includes(a.estado) && !!a.previsao_conclusao && a.previsao_conclusao < (hoje || hojeISO());
}
export function rotuloAtraso(a) {
  const d = diasDesde(a.previsao_conclusao);
  return (d === 1 ? "atrasada 1 dia" : "atrasada " + d + " dias") + " (" + fmtData(a.previsao_conclusao) + ")";
}
// Data relativa curta para o card; a data exata vai no title.
export const DIAS_SEMANA = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
export const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
export function diffDias(iso, hoje) {
  return Math.round((new Date(iso + "T12:00:00") - new Date(hoje + "T12:00:00")) / 86400000);
}
export function relData(iso, hoje) {
  const n = diffDias(iso, hoje);
  const d = new Date(iso + "T12:00:00");
  if (n === 0) return "hoje";
  if (n === 1) return "amanhã";
  if (n === -1) return "ontem";
  if (n > 1 && n < 7) return DIAS_SEMANA[d.getDay()];
  if (n < 0 && n > -31) return "há " + (-n) + " d";
  const ano = d.getFullYear() !== new Date(hoje + "T12:00:00").getFullYear() ? " " + d.getFullYear() : "";
  return d.getDate() + " " + MESES[d.getMonth()] + ano;
}
export function dataExata(iso) {
  if (!iso) return "";
  const d = new Date(iso.slice(0, 10) + "T12:00:00");
  if (isNaN(d)) return "";
  return d.toLocaleDateString("pt-BR", { weekday: "long", day: "2-digit", month: "2-digit", year: "numeric" });
}
// A data do card: uma só, a que importa na coluna, em forma relativa.
export function datasDoCard(a, hoje) {
  const p = a.previsao_conclusao;
  const item = (txt, iso, cls, rotulo) => [{ txt, cls, title: iso ? rotulo + ": " + dataExata(iso) : rotulo }];
  if (a.estado === "finalizada") {
    return []; // o cabeçalho de dia da coluna já diz quando foi concluída
  }
  if (a.estado === "travada") {
    const r = a.data_revisao;
    const prazo = p ? item("Prazo " + fmtData(p) + (p < hoje ? " · " + (-diffDias(p, hoje)) + " d de atraso" : ""),
      p, p < hoje ? "data--vencida" : "", "Prazo") : item("Sem prazo", null, "", "Sem prazo");
    return prazo.concat(item(r ? "Revisão " + fmtData(r) + (r < hoje ? " · vencida" : r === hoje ? " · hoje" : "") : "Sem revisão",
      r, r && r < hoje ? "data--vencida" : r === hoje ? "data--hoje" : "", "Revisão"));
  }
  if (a.estado === "banco") {
    if (!p) {
      const dias = diasDesde(a.data_criacao);
      return item(dias >= LIMIAR_PARADO ? "parado há " + dias + " d" : "sem data", null, null, "Sem data de lembrete");
    }
    if (p < hoje) return item(relData(p, hoje), p, null, "Lembrete venceu");
    if (p === hoje) return item("hoje", p, "data--hoje", "Lembrete");
    return item(relData(p, hoje), p, null, "Lembrete");
  }
  if (!p) return item("sem prazo", null, null, "Sem prazo");
  if (p < hoje) return item(estado.filtros.atrasadas ? rotuloAtraso(a) : relData(p, hoje), p, "data--vencida", "Prazo venceu");
  if (p === hoje) return item("hoje", p, "data--hoje", "Prazo");
  return item(relData(p, hoje), p, null, "Prazo");
}
