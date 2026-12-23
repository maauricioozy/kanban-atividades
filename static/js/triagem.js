// Triagem de reuniões (Onda 2: mestre-detalhe, lote seguro, desfazer e leitor interno).
import { LABELS_AGENCIA, estado, responsaveis } from "./estado.js";
import { api, apiJSON, mensagemDeErro } from "./api.js";
import { $, el, fmtData, fmtDataHora, hojeISO, localISO, plural, toast } from "./util.js";
import { irPara, mostrarVisao } from "./navegacao.js";
import { avisoCalmo, esqueletoLista, estadoVazio } from "./telas.js";
import { confirmar } from "./modais.js";
import { atualizarBadgeDelegadas } from "./delegadas.js";

const ROTULOS_FONTE = {
  google_meet: "Google Meet",
  voz_local: "Voz Local",
  zoom_summary: "Zoom",
  drive_zoom_summary: "Zoom (Drive)",
  zoom_local_audio: "Zoom",
  conector: "Histórico importado",
  "histórico integral": "Fontes da reunião",
};

const ROTULOS_DONO = {
  [document.documentElement.dataset.dono]: "Você",
  compartilhada: "Compartilhada",
  definir: "A definir",
  outro: "Outra pessoa",
};

const FILAS_TRIAGEM = [
  ["atuais", "Atuais", "atuais_reunioes"],
  ["sem_extracao", "Fontes para revisar", "fontes"],
  ["legado", "Histórico legado", "legado"],
];
const ROTA_LIMPEZAS = "/api/triagem-limpezas";
let estadoLeitor = null;
let operandoLimpeza = false;

/* ---- Utilitários locais ------------------------------------------------- */
function ui() {
  return estado.triagemUI;
}

function nomeFonte(src) {
  return ROTULOS_FONTE[src] || src || "Reunião";
}

function nomeAgencia(ag) {
  return LABELS_AGENCIA[ag] || "Sem operação";
}

function proximoDiaUtilISO() {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() + 1);
  return localISO(d);
}

function somarDiasISO(n) {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return localISO(d);
}

function clientesDaAgencia(agencia) {
  if (!agencia) return [];
  return (estado.clientes || []).filter((c) => c.agencia === agencia);
}

function preencherDatalistClientes(dl, agencia) {
  dl.innerHTML = "";
  if (!agencia) return;
  if (agencia) dl.appendChild(new Option("interno"));
  clientesDaAgencia(agencia).forEach((c) => dl.appendChild(new Option(c.nome)));
}

function limparClienteIncompativel(agencia, nomeCliente) {
  const alvo = (nomeCliente || "").trim().toLowerCase();
  if (!alvo) return "";
  const conhecido = (estado.clientes || []).filter((c) => c.nome.trim().toLowerCase() === alvo);
  if (conhecido.length && !conhecido.some((c) => c.agencia === agencia)) return "";
  return (nomeCliente || "").trim();
}

function rascunhoDe(c) {
  const r = ui().rascunhos[c.acao_id];
  if (r) return r;
  return {
    texto: c.texto || "",
    agencia: c.agencia || "",
    prioridade: c.prioridade || "P3",
    projeto: c.projeto || "",
    delegar_para: c.delegavel || "",
    responsavel: c.responsavel || "",
    previsao: c.previsao || "",
    confirmar_duplicata: false,
    duplicatas: c.duplicatas || [],
  };
}

function guardarRascunho(c, patch) {
  const atual = rascunhoDe(c);
  ui().rascunhos[c.acao_id] = Object.assign({}, atual, patch);
  return ui().rascunhos[c.acao_id];
}

function filaDe(m) {
  if (m.fila) return m.fila;
  if (m.legado) return "legado";
  if (m.revisao_manual) return "sem_extracao";
  return "atuais";
}

function calcularResumoLocal(itens) {
  const atu = itens.filter((m) => filaDe(m) === "atuais");
  const atuAtivas = atu.filter((m) => (m.candidatas || []).some((c) => !c.adiada));
  return {
    atuais_reunioes: atuAtivas.length,
    atuais_sugestoes: atu.reduce((s, m) => s + (m.candidatas || []).filter((c) => !c.adiada).length, 0),
    adiadas: atu.reduce((s, m) => s + (m.candidatas || []).filter((c) => c.adiada).length, 0),
    fontes: itens.filter((m) => filaDe(m) === "sem_extracao").length,
    legado: itens.filter((m) => filaDe(m) === "legado").length,
    recibos_pendentes: itens.filter((m) => !!m.recibo).length,
  };
}

function mapaAcoesPorId() {
  const mapa = new Map();
  (estado.triagem || []).forEach((m) => {
    (m.candidatas || []).forEach((c) => mapa.set(c.acao_id, { m, c }));
  });
  return mapa;
}

function limparEstadoObsoleto(itens) {
  const ids = new Set();
  itens.forEach((m) => (m.candidatas || []).forEach((c) => ids.add(c.acao_id)));
  const u = ui();
  for (const id of [...u.selecao]) {
    if (!ids.has(id)) u.selecao.delete(id);
  }
  Object.keys(u.rascunhos).forEach((id) => {
    if (!ids.has(id)) delete u.rascunhos[id];
  });
  if (u.expandida && !ids.has(u.expandida)) u.expandida = null;
  if (u.focada && !ids.has(u.focada)) u.focada = null;
  if (u.adiandoId && !ids.has(u.adiandoId)) u.adiandoId = null;
}

function filtrarPorAgenciaEBusca(itens) {
  const u = ui();
  const ag = u.agenciaFiltro || "";
  const q = (u.busca || "").trim().toLowerCase();
  return (itens || []).map((m) => {
    let cands = m.candidatas || [];
    if (ag) {
      cands = cands.filter((c) => (ag === "pendente" ? !c.agencia : c.agencia === ag));
    }
    if (q) {
      const tit = ((m.titulo_exibicao || m.titulo || "") + " " + (m.cliente || "")).toLowerCase();
      if (!tit.includes(q)) {
        cands = cands.filter((c) => ((c.texto || "") + " " + (c.projeto || "") + " " + (c.responsavel || "")).toLowerCase().includes(q));
      }
    }
    const semAcoesMatch = !(m.candidatas || []).length && (!ag || (ag === "pendente" ? !m.agencia : m.agencia === ag));
    const titMatch = !q || ((m.titulo_exibicao || m.titulo || "") + " " + (m.cliente || "")).toLowerCase().includes(q);
    if (cands.length || (semAcoesMatch && titMatch) || m.recibo) {
      return Object.assign({}, m, {
        candidatas: cands,
        parcial: cands.length !== (m.candidatas || []).length,
      });
    }
    return null;
  }).filter(Boolean);
}

function candsVisiveisNaReuniao(m) {
  const u = ui();
  const todas = (m.candidatas || []).filter((c) => !c.adiada);
  const minhas = todas.filter((c) => c.dono !== "outro");
  const outras = todas.filter((c) => c.dono === "outro");
  let donoEfetivo = u.dono;
  let avisoFiltro = "";
  if (u.dono === "minhas" && !minhas.length && todas.length) {
    donoEfetivo = "todas";
    avisoFiltro = "Sem ações atribuídas diretamente a você aqui; exibindo todas.";
  } else if (u.dono === "outros" && !outras.length && todas.length) {
    donoEfetivo = "todas";
    avisoFiltro = "Sem ações de outras pessoas aqui; exibindo todas.";
  }
  const visiveis = donoEfetivo === "minhas" ? minhas : (donoEfetivo === "outros" ? outras : todas);
  const adiadas = (m.candidatas || []).filter((c) => !!c.adiada);
  return { todas, minhas, outras, visiveis, adiadas, donoEfetivo, avisoFiltro };
}

/* ---- Carregamento e badge ----------------------------------------------- */
export async function atualizarBadgeTriagem() {
  try {
    const d = await apiJSON("/api/triagem/contador");
    const n = d.erro ? 0 : (d.contador || 0);
    [$("badge-triagem"), $("badge-triagem-m")].forEach((b) => {
      if (b) {
        b.textContent = n;
        b.hidden = n === 0;
      }
    });
  } catch (e) {}
}

export async function carregarTriagemLocal(silencioso) {
  const lista = $("lista-triagem");
  if (!silencioso && !(estado.triagem || []).length) esqueletoLista(lista, 5);
  try {
    const [d, st] = await Promise.all([
      apiJSON("/api/triagem?sincronizar=0"),
      apiJSON("/api/triagem/status").catch(() => null),
    ]);
    if (d.erro && !(d.itens || []).length) {
      mostrarErroTriagem();
      return;
    }
    estado.triagem = d.itens || [];
    estado.triagemStatus = st;
    estado.triagemResumo = (st && st.resumo) || calcularResumoLocal(estado.triagem);
    limparEstadoObsoleto(estado.triagem);
    renderTriagem(estado.triagem);
    if (d.erro) {
      const aviso = el("div");
      avisoCalmo(aviso, "Parte do histórico de reuniões não respondeu", "As sugestões já guardadas estão aqui. Tente sincronizar novamente em Integração.", abrirTriagem);
      lista.prepend(aviso.firstChild);
    }
  } catch (e) {
    mostrarErroTriagem();
  }
  atualizarBadgeTriagem();
}

export async function abrirTriagem() {
  mostrarVisao("triagem");
  await carregarTriagemLocal(false);
}

export function mostrarErroTriagem() {
  const lista = $("lista-triagem");
  lista.innerHTML = "";
  avisoCalmo(lista, "O histórico de reuniões não respondeu agora", "As sugestões já guardadas continuam valendo e nenhuma foi descartada. Tente de novo em alguns instantes.", abrirTriagem);
}

/* ---- Ações de escrita --------------------------------------------------- */
function temItensParaLimpar(itens) {
  return (itens || []).some((m) => !m.recibo);
}

function atualizarControlesLimpeza() {
  const botao = $("btn-limpar-triagem");
  if (botao) botao.disabled = operandoLimpeza || !temItensParaLimpar(estado.triagem);
  document.querySelectorAll(".tri-desfazer-limpeza").forEach((b) => {
    b.disabled = operandoLimpeza;
  });
}

function resumirLimpeza({ reunioes, sugestoes }) {
  return plural(reunioes, "reunião", "reuniões") + " e " + plural(sugestoes, "sugestão", "sugestões");
}

function montarPreviaLimpeza(previa) {
  const texto = el("span");
  texto.append("Todas as filas, incluindo itens fora dos filtros, serão limpas. Os cartões do Kanban serão preservados. Você pode desfazer a limpeza em Decisões.");
  texto.append(el("br"), el("br"), el("strong", null, resumirLimpeza(previa)));
  FILAS_TRIAGEM.forEach(([id, rotulo]) => {
    const total = previa.filas[id];
    texto.append(el("br"), rotulo + " · " + plural(total, "reunião", "reuniões"));
  });
  return texto;
}

async function postarLimpeza(rota, dados) {
  const opc = { method: "POST", body: dados ? JSON.stringify(dados) : undefined };
  // Em caso de sessão expirada, a próxima tentativa depende de um novo clique.
  const resposta = await api(rota, opc, { sessao: true });
  if (resposta.ok) return resposta.json();
  const corpo = await resposta.json().catch(() => ({}));
  throw Object.assign(new Error(mensagemDeErro(resposta.status, corpo)), { status: resposta.status, corpo });
}

async function limparTriagem() {
  if (operandoLimpeza || !temItensParaLimpar(estado.triagem)) return;
  operandoLimpeza = true;
  atualizarControlesLimpeza();
  let enviouLimpeza = false;
  try {
    const previa = await apiJSON(ROTA_LIMPEZAS + "/previa");
    if (estado.modo !== "triagem") return;
    if (!previa.reunioes && !previa.sugestoes) {
      await carregarTriagemLocal(true);
      toast("A triagem já está vazia.");
      return;
    }
    if (!await confirmar("Limpar triagem", montarPreviaLimpeza(previa), "Limpar triagem")) return;
    enviouLimpeza = true;
    const lote = await postarLimpeza(ROTA_LIMPEZAS, { assinatura: previa.assinatura });
    await carregarTriagemLocal(true);
    if (estado.modo === "triagem") $("btn-tri-decisoes")?.focus();
    toast("Triagem limpa. " + resumirLimpeza(lote) + " no histórico de Decisões.", null, {
      rotulo: "Desfazer limpeza",
      fn: () => desfazerLimpeza(lote.lote_id),
    });
  } catch (e) {
    if (e.status === 409) {
      await carregarTriagemLocal(true);
      const motivo = e.corpo?.erro || e.corpo?.detail?.erro;
      if (motivo === "conector_legado_ativo") toast(e.message, "aviso");
      else toast("A triagem mudou. Clique em Limpar triagem para conferir a nova prévia.", "aviso");
    } else if (enviouLimpeza && (!e.status || e.status >= 500)) {
      await carregarTriagemLocal(true);
      toast("Não foi possível confirmar a limpeza. Consulte Decisões antes de tentar de novo.", "aviso");
    } else {
      toast(e.message, "erro");
    }
  } finally {
    operandoLimpeza = false;
    atualizarControlesLimpeza();
    if (estado.modo === "triagem" && document.activeElement === document.body) $("btn-limpar-triagem")?.focus();
  }
}

async function desfazerLimpeza(loteId) {
  if (operandoLimpeza) {
    toast("Aguarde esta operação e consulte Decisões para desfazer a limpeza.", "aviso");
    return;
  }
  operandoLimpeza = true;
  atualizarControlesLimpeza();
  try {
    await postarLimpeza(ROTA_LIMPEZAS + "/" + encodeURIComponent(loteId) + "/restaurar");
    await carregarTriagemLocal(true);
    toast("Limpeza desfeita. Confira os itens nas filas da Triagem.");
  } catch (e) {
    if (e.status !== 401) await carregarTriagemLocal(true);
    toast(e.message, "erro");
  } finally {
    operandoLimpeza = false;
    atualizarControlesLimpeza();
  }
}

async function sincronizarAgora(botao) {
  if (botao) {
    botao.disabled = true;
    botao.textContent = "Sincronizando...";
  }
  try {
    const d = await apiJSON("/api/triagem/sincronizar", { method: "POST" });
    estado.triagem = d.itens || [];
    limparEstadoObsoleto(estado.triagem);
    const st = await apiJSON("/api/triagem/status").catch(() => null);
    estado.triagemStatus = st;
    estado.triagemResumo = (st && st.resumo) || calcularResumoLocal(estado.triagem);
    renderTriagem(estado.triagem);
    atualizarBadgeTriagem();
    toast(d.erro ? "Sincronizado com aviso: " + d.erro : "Fontes de reuniões sincronizadas.", d.erro ? "aviso" : null);
  } catch (e) {
    toast("Falha ao sincronizar: " + e.message, "erro");
    if (botao) {
      botao.disabled = false;
      botao.textContent = "Sincronizar agora";
    }
  }
}

async function salvarContexto(m, ag, cli, tit, botao) {
  if (cli && !ag) {
    toast("Escolha a operação antes de selecionar o cliente.", "aviso");
    return;
  }
  if (botao) botao.disabled = true;
  try {
    const r = await apiJSON("/api/triagem/" + m.triage_id + "/contexto", {
      method: "PUT",
      body: JSON.stringify({ agencia: ag || null, cliente: cli || null, titulo: tit || null }),
    });
    if (r.reuniao) {
      (r.reuniao.candidatas || []).forEach((c) => {
        if (ui().rascunhos[c.acao_id]) {
          ui().rascunhos[c.acao_id].agencia = c.agencia || "";
          ui().rascunhos[c.acao_id].projeto = c.projeto || "";
        }
      });
    }
    toast("Contexto da reunião atualizado.");
    await carregarTriagemLocal(true);
  } catch (e) {
    toast(e.message, "erro");
    if (botao) botao.disabled = false;
  }
}

function alternarSelecao(c) {
  const s = ui().selecao;
  if (s.has(c.acao_id)) s.delete(c.acao_id);
  else s.add(c.acao_id);
  ui().erroAcaoId = null;
  ui().erroMsg = "";
  renderTriagem(estado.triagem);
}

async function descartarUnica(m, c, proximoFocoId) {
  const u = ui();
  try {
    await apiJSON("/api/triagem-acoes/" + c.acao_id + "/descartar", {
      method: "POST",
      body: JSON.stringify({ revisao: c.revisao, motivo: "Descartada pelo dono do quadro na Triagem." }),
    });
    u.selecao.delete(c.acao_id);
    if (u.expandida === c.acao_id) u.expandida = null;
    if (u.focada === c.acao_id) u.focada = proximoFocoId || null;
    await carregarTriagemLocal(true);
    toast("Sugestão descartada.", null, {
      rotulo: "Desfazer",
      fn: async () => {
        try {
          await apiJSON("/api/triagem-acoes/" + c.acao_id + "/restaurar", { method: "POST" });
          ui().focada = c.acao_id;
          await carregarTriagemLocal(true);
          toast("Sugestão restaurada.");
        } catch (e) { toast(e.message, "erro"); }
      },
    });
  } catch (e) {
    toast("Não consegui descartar: " + e.message, "erro");
  }
}

async function descartarOutrasPessoas(m, outras, botao) {
  if (!outras.length) return;
  if (botao) botao.disabled = true;
  try {
    const res = await apiJSON("/api/triagem-acoes/descartar-lote", {
      method: "POST",
      body: JSON.stringify({
        itens: outras.map((c) => ({ acao_id: c.acao_id, revisao: c.revisao })),
        motivo: "Compromisso de outra pessoa descartado em lote na Triagem.",
        motivo_codigo: "outras_pessoas",
      }),
    });
    outras.forEach((c) => ui().selecao.delete(c.acao_id));
    await carregarTriagemLocal(true);
    toast(plural(res.descartadas.length, "sugestão descartada", "sugestões descartadas") + ".", null, {
      rotulo: "Desfazer",
      fn: async () => {
        try {
          await apiJSON("/api/triagem-lotes/" + res.lote_id + "/restaurar", { method: "POST" });
          await carregarTriagemLocal(true);
          toast("Lote restaurado.");
        } catch (e) { toast(e.message, "erro"); }
      },
    });
  } catch (e) {
    toast(e.message, "erro");
    if (botao) botao.disabled = false;
  }
}

async function adiarSugestao(c, ateISO) {
  try {
    await apiJSON("/api/triagem-acoes/adiar", {
      method: "POST",
      body: JSON.stringify({ acao_ids: [c.acao_id], ate: ateISO || null }),
    });
    ui().selecao.delete(c.acao_id);
    ui().adiandoId = null;
    await carregarTriagemLocal(true);
    toast(ateISO ? "Sugestão adiada até " + fmtData(ateISO) + "." : "Sugestão adiada.");
  } catch (e) {
    toast(e.message, "erro");
  }
}

async function reabrirSugestao(c) {
  try {
    await apiJSON("/api/triagem-acoes/reabrir", {
      method: "POST",
      body: JSON.stringify({ acao_ids: [c.acao_id] }),
    });
    ui().focada = c.acao_id;
    await carregarTriagemLocal(true);
    toast("Sugestão reaberta na fila atual.");
  } catch (e) {
    toast(e.message, "erro");
  }
}

async function concluirFonteSemTarefas(m, botao) {
  if (botao) botao.disabled = true;
  try {
    await apiJSON("/api/triagem/" + m.triage_id + "/descartar", {
      method: "POST",
      body: JSON.stringify({ motivo: "Revisada sem tarefas pendentes." }),
    });
    await carregarTriagemLocal(true);
    toast("Fonte concluída sem tarefas.", null, {
      rotulo: "Desfazer",
      fn: async () => {
        try {
          await apiJSON("/api/triagem-fontes/" + m.triage_id + "/restaurar", { method: "POST" });
          ui().reuniaoId = m.triage_id;
          await carregarTriagemLocal(true);
          toast("Fonte restaurada para revisão.");
        } catch (e) { toast(e.message, "erro"); }
      },
    });
  } catch (e) {
    toast(e.message, "erro");
    if (botao) botao.disabled = false;
  }
}

export async function descartarReuniao(triageId, card) {
  const ok = await confirmar("Descartar reunião", "As sugestões desta reunião vão para o histórico de decisões e podem ser restauradas depois.", "Descartar");
  if (!ok) return;
  try {
    const r = await apiJSON("/api/triagem/" + triageId + "/descartar", {
      method: "POST",
      body: JSON.stringify({ motivo: "Reunião descartada na Triagem." }),
    });
    if (card && card.remove) card.remove();
    await carregarTriagemLocal(true);
    if (r && r.lote_id) {
      toast("Reunião descartada.", null, {
        rotulo: "Desfazer",
        fn: async () => {
          try {
            await apiJSON("/api/triagem-lotes/" + r.lote_id + "/restaurar", { method: "POST" });
            await carregarTriagemLocal(true);
          } catch (e) { toast(e.message, "erro"); }
        },
      });
    } else {
      toast("Reunião descartada.");
    }
  } catch (e) {
    toast("Não consegui descartar: " + e.message, "erro");
  }
}

async function gravarSelecionadasNoKanban(botao) {
  const u = ui();
  const mapa = mapaAcoesPorId();
  const porReuniao = new Map();
  for (const id of u.selecao) {
    const par = mapa.get(id);
    if (!par) continue;
    const { m, c } = par;
    const r = rascunhoDe(c);
    const ag = r.agencia || m.agencia || "";
    const cli = (r.projeto || m.cliente || "").trim();
    const resp = (r.responsavel || "").trim();
    const deleg = (r.delegar_para || "").trim();
    const faltaClassificar = !(r.texto || "").trim() || !ag || !cli || (!resp && !deleg);
    if (faltaClassificar || !r.previsao) {
      u.fila = filaDe(m);
      u.reuniaoId = m.triage_id;
      u.focada = c.acao_id;
      u.expandida = c.acao_id;
      u.erroAcaoId = c.acao_id;
      u.erroMsg = faltaClassificar ? "Preencha texto, operação, cliente e responsável (ou destino) antes de gravar."
        : "Defina o prazo do cartão antes de gravar.";
      if (!candsVisiveisNaReuniao(m).visiveis.some((cand) => cand.acao_id === id)) u.dono = "todas";
      if (!filtrarPorAgenciaEBusca([m]).some((me) => me.candidatas.some((cand) => cand.acao_id === id))) {
        u.agenciaFiltro = "";
        u.busca = "";
      }
      renderTriagem(estado.triagem);
      const edit = document.querySelector(".tri-row.is-erro .tri-edit");
      const campo = edit && edit.querySelector(faltaClassificar ? "textarea" : "input[type=date]");
      if (campo) campo.focus();
      toast("Revise os campos destacados antes de gravar no Kanban.", "aviso");
      return;
    }
    if (!porReuniao.has(m.triage_id)) porReuniao.set(m.triage_id, { m, tarefas: [] });
    porReuniao.get(m.triage_id).tarefas.push({
      texto: r.texto.trim(),
      agencia: ag,
      prioridade: r.prioridade || "P3",
      projeto: cli,
      previsao: r.previsao || null,
      delegar_para: deleg || null,
      responsavel: resp || deleg || null,
      acao_id: c.acao_id,
      revisao: c.revisao,
      confirmar_duplicata: !!r.confirmar_duplicata,
    });
  }
  if (!porReuniao.size) {
    toast("Marque ao menos uma sugestão para aprovar.", "aviso");
    return;
  }
  if (botao) {
    botao.disabled = true;
    botao.textContent = "Gravando...";
  }
  let criadas = 0, delegadas = 0, reciboPendente = false;
  for (const [triageId, grupo] of porReuniao.entries()) {
    try {
      const res = await apiJSON("/api/triagem/" + triageId + "/aprovar", {
        method: "POST",
        body: JSON.stringify({ titulo_reuniao: grupo.m.titulo_exibicao || grupo.m.titulo, tarefas: grupo.tarefas }),
      });
      if (res.estado_recibo !== "complete") {
        reciboPendente = true;
        toast("Cards gravados, mas o recibo " + res.recibo_id + " precisa de confirmação.", "aviso");
      } else {
        criadas += (res.criados && res.criados.length) || grupo.tarefas.length;
        delegadas += res.delegadas || 0;
        grupo.tarefas.forEach((t) => {
          u.selecao.delete(t.acao_id);
          delete u.rascunhos[t.acao_id];
        });
      }
    } catch (e) {
      const acaoId = e.corpo && e.corpo.acao_id;
      u.fila = filaDe(grupo.m);
      u.reuniaoId = triageId;
      if (acaoId) {
        u.focada = acaoId;
        u.expandida = acaoId;
        u.erroAcaoId = acaoId;
        u.erroMsg = e.message;
        const item = mapa.get(acaoId);
        if (item && e.corpo && e.corpo.erro === "duplicata_revisar") {
          try {
            const dup = await apiJSON("/api/triagem-duplicatas", {
              method: "POST",
              body: JSON.stringify({
                texto: rascunhoDe(item.c).texto,
                agencia: rascunhoDe(item.c).agencia || grupo.m.agencia,
                projeto: rascunhoDe(item.c).projeto || grupo.m.cliente || "",
              }),
            });
            guardarRascunho(item.c, { duplicatas: dup.itens || [] });
          } catch (_) {}
        }
      }
      await carregarTriagemLocal(true);
      toast("Não gravei " + (grupo.m.titulo_exibicao || grupo.m.titulo) + ": " + e.message, "erro");
      return;
    }
  }
  if (!reciboPendente && criadas > 0) {
    toast(delegadas > 0
      ? "Gravado: " + (criadas - delegadas) + " no Banco e " + plural(delegadas, "delegada", "delegadas") + "."
      : plural(criadas, "tarefa foi", "tarefas foram") + " para o Banco.");
  }
  if (delegadas > 0) atualizarBadgeDelegadas();
  await carregarTriagemLocal(true);
}

// Mantém compatibilidade com a assinatura legada se algum código chamar diretamente.
export async function aprovarReuniao(m, card, botao) {
  return gravarSelecionadasNoKanban(botao);
}

/* ---- Leitor interno de documento ---------------------------------------- */
function ligarEventosLeitor() {
  const dlg = $("dlg-leitor-fonte");
  if (!dlg || dlg.dataset.ligado) return;
  dlg.dataset.ligado = "1";
  $("tri-leitor-fechar").addEventListener("click", () => dlg.close());
  dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });
  $("tri-leitor-copiar").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText($("tri-leitor-corpo").textContent || "");
      toast("Texto copiado.");
    } catch (e) { toast("Não consegui copiar automaticamente.", "aviso"); }
  });
  $("tri-leitor-doc-sel").addEventListener("change", () => carregarDocNoLeitor($("tri-leitor-doc-sel").value, 0, true));
  $("tri-leitor-busca").addEventListener("input", renderizarTextoLeitor);
  $("tri-leitor-mais").addEventListener("click", () => {
    if (estadoLeitor && estadoLeitor.nextOffset != null) carregarDocNoLeitor(estadoLeitor.docId, estadoLeitor.nextOffset, false);
  });
  $("tri-leitor-criar-btn").addEventListener("click", () => {
    const sel = (window.getSelection && String(window.getSelection()).trim()) || "";
    const form = $("tri-leitor-form");
    form.hidden = false;
    if (sel) $("tri-leitor-trecho").value = sel.slice(0, 4000);
    ($("tri-leitor-trecho").value ? $("tri-leitor-texto") : $("tri-leitor-trecho")).focus();
  });
  $("tri-leitor-cancelar").addEventListener("click", () => { $("tri-leitor-form").hidden = true; });
  $("tri-leitor-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!estadoLeitor) return;
    const btn = $("tri-leitor-salvar");
    btn.disabled = true;
    try {
      const r = await apiJSON("/api/triagem/" + estadoLeitor.triageId + "/acoes", {
        method: "POST",
        body: JSON.stringify({
          texto: $("tri-leitor-texto").value.trim(),
          trecho: $("tri-leitor-trecho").value.trim(),
          documento_id: estadoLeitor.docId,
          responsavel: $("tri-leitor-resp").value.trim() || null,
          previsao: $("tri-leitor-prazo").value || null,
          extrator: "manual",
        }),
      });
      $("tri-leitor-form").reset();
      $("tri-leitor-form").hidden = true;
      dlg.close();
      ui().fila = "atuais";
      ui().reuniaoId = r.ocorrencia || estadoLeitor.triageId;
      ui().focada = r.acao_id;
      await carregarTriagemLocal(true);
      toast("Sugestão adicionada à Triagem.");
    } catch (err) {
      toast(err.message, "erro");
    } finally {
      btn.disabled = false;
    }
  });
}

function renderizarTextoLeitor() {
  if (!estadoLeitor) return;
  const q = ($("tri-leitor-busca").value || "").trim().toLowerCase();
  const corpo = $("tri-leitor-corpo");
  if (!q) {
    corpo.textContent = estadoLeitor.texto || "";
    return;
  }
  const linhas = (estadoLeitor.texto || "").split("\n");
  const filtradas = linhas.filter((l) => l.toLowerCase().includes(q));
  corpo.textContent = filtradas.length ? filtradas.join("\n") : "Nenhum trecho encontrado para '" + q + "'.";
}

async function carregarDocNoLeitor(docId, offset, substituir) {
  const corpo = $("tri-leitor-corpo");
  if (substituir) corpo.textContent = "Carregando fonte...";
  try {
    const d = await apiJSON("/api/triagem/documentos/" + encodeURIComponent(docId) + "?offset=" + offset + "&limit=40000");
    if (!estadoLeitor) return;
    estadoLeitor.docId = d.id;
    estadoLeitor.texto = substituir ? (d.text || "") : (estadoLeitor.texto + (d.text || ""));
    estadoLeitor.nextOffset = d.next_offset;
    $("tri-leitor-meta").textContent = [d.date ? fmtData(d.date) : null, nomeFonte(d.source), d.kind === "summary" ? "Resumo" : "Transcrição", d.total_characters + " caracteres"].filter(Boolean).join(" · ");
    const link = $("tri-leitor-link");
    if (d.url && /^https:\/\/(?:drive|docs)\.google\.com\//.test(d.url)) {
      link.href = d.url;
      link.hidden = false;
    } else {
      link.hidden = true;
    }
    $("tri-leitor-mais-wrap").hidden = d.next_offset == null;
    renderizarTextoLeitor();
  } catch (e) {
    corpo.textContent = "Não foi possível carregar a fonte: " + e.message;
  }
}

async function abrirLeitorFonte(m, docInicialId, abrirFormulario) {
  ligarEventosLeitor();
  const docs = m.documentos || [];
  if (!docs.length) {
    toast("Esta reunião não tem documentos anexados.", "aviso");
    return;
  }
  const docId = docInicialId || docs[0].id;
  estadoLeitor = { triageId: m.triage_id, docId, texto: "", nextOffset: null };
  $("tri-leitor-titulo").textContent = m.titulo_exibicao || m.titulo || "Fonte da reunião";
  $("tri-leitor-busca").value = "";
  $("tri-leitor-form").reset();
  $("tri-leitor-form").hidden = !abrirFormulario;
  const sel = $("tri-leitor-doc-sel");
  sel.innerHTML = "";
  docs.forEach((d) => {
    const rotulo = (d.tipo === "summary" ? "Resumo" : "Transcrição") + " · " + nomeFonte(d.fonte);
    sel.appendChild(new Option(rotulo, d.id, false, d.id === docId));
  });
  sel.hidden = docs.length < 2;
  $("dlg-leitor-fonte").showModal();
  await carregarDocNoLeitor(docId, 0, true);
}

/* ---- Renderização dos componentes --------------------------------------- */
function montarCabecalhoTopo(itensBrutos, resumo) {
  const u = ui();
  const topo = el("div", "tri-topo");
  const seg = el("div", "seg");
  FILAS_TRIAGEM.forEach(([id, rotulo, campo]) => {
    const b = el("button", u.fila === id ? "on" : "", rotulo + " (" + resumo[campo] + ")");
    b.type = "button";
    b.addEventListener("click", () => {
      u.fila = id;
      u.reuniaoId = null;
      u.focada = null;
      u.expandida = null;
      renderTriagem(estado.triagem);
    });
    seg.appendChild(b);
  });
  topo.appendChild(seg);

  const dir = el("div", "tri-topo__filtros");
  const busca = el("input", "tri-input tri-input--sm");
  busca.id = "tri-busca";
  busca.type = "search";
  busca.value = u.busca || "";
  busca.placeholder = "Buscar reunião ou tarefa (/)";
  busca.setAttribute("aria-label", "Buscar na Triagem");
  busca.addEventListener("input", () => {
    u.busca = busca.value;
    renderTriagem(estado.triagem);
    const novo = $("tri-busca");
    if (novo) {
      novo.focus();
      novo.setSelectionRange(novo.value.length, novo.value.length);
    }
  });
  dir.appendChild(busca);

  const fAg = el("select", "cand__sel");
  fAg.setAttribute("aria-label", "Filtrar operação");
  [["", "Todas operações"], ...Object.entries(LABELS_AGENCIA), ["pendente", "Sem operação"]].forEach(([v, l]) => {
    fAg.appendChild(new Option(l, v, false, u.agenciaFiltro === v));
  });
  fAg.addEventListener("change", () => {
    u.agenciaFiltro = fAg.value;
    u.reuniaoId = null;
    renderTriagem(estado.triagem);
  });
  dir.appendChild(fAg);

  const bDec = el("button", "btn btn--ghost" + (u.fila === "decisoes" ? " is-ativo" : ""), "Decisões");
  bDec.id = "btn-tri-decisoes";
  bDec.type = "button";
  bDec.addEventListener("click", () => {
    u.fila = u.fila === "decisoes" ? "atuais" : "decisoes";
    renderTriagem(estado.triagem);
  });
  dir.appendChild(bDec);

  const bInt = el("button", "btn btn--ghost" + (u.fila === "integracao" ? " is-ativo" : ""), "Integração");
  bInt.type = "button";
  bInt.addEventListener("click", () => {
    u.fila = u.fila === "integracao" ? "atuais" : "integracao";
    renderTriagem(estado.triagem);
  });
  dir.appendChild(bInt);

  if (FILAS_TRIAGEM.some(([id]) => id === u.fila)) {
    const bLimpar = el("button", "btn btn--ghost", "Limpar triagem");
    bLimpar.id = "btn-limpar-triagem";
    bLimpar.type = "button";
    bLimpar.setAttribute("aria-haspopup", "dialog");
    bLimpar.disabled = operandoLimpeza || !temItensParaLimpar(itensBrutos);
    bLimpar.addEventListener("click", limparTriagem);
    dir.appendChild(bLimpar);
  }

  topo.appendChild(dir);
  return topo;
}

function montarPainelDecisoes(cont) {
  const card = el("div", "tri-detalhe tri-painel");
  card.appendChild(el("h3", "reuniao__titulo", "Decisões tomadas e restauração"));
  card.appendChild(el("p", "reuniao__meta", "Limpezas, sugestões descartadas e fontes concluídas sem tarefas ficam guardadas aqui para auditoria e restauração."));
  const corpo = el("div", "tri-decisoes__lista");
  esqueletoLista(corpo, 3);
  card.appendChild(corpo);
  cont.appendChild(card);
  apiJSON("/api/triagem-descartadas").then((d) => {
    corpo.innerHTML = "";
    const itens = d.itens || [];
    const fontes = (d.fontes_descartadas || []).filter((fonte) => !fonte.restaurado_em);
    const limpezas = d.limpezas || [];
    if (!itens.length && !fontes.length && !limpezas.length) {
      corpo.appendChild(el("p", "reuniao__meta", "Nenhuma decisão registrada ainda."));
      return;
    }
    if (limpezas.length) {
      corpo.appendChild(el("h4", "tri-subtit", "Limpezas da triagem (" + limpezas.length + ")"));
      limpezas.forEach((lote) => {
        const row = el("div", "tri-row");
        const top = el("div", "tri-row__topo");
        const info = el("div", "tri-row__info");
        info.appendChild(el("div", "tri-row__texto", resumirLimpeza(lote)));
        const meta = [fmtDataHora(lote.data), plural(lote.fontes, "fonte", "fontes")].filter(Boolean).join(" · ");
        info.appendChild(el("span", "reuniao__meta", meta));
        const bRest = el("button", "btn btn--ghost tri-desfazer-limpeza", "Desfazer limpeza");
        bRest.type = "button";
        bRest.disabled = operandoLimpeza;
        bRest.addEventListener("click", () => desfazerLimpeza(lote.lote_id));
        top.append(info, bRest);
        row.appendChild(top);
        corpo.appendChild(row);
      });
    }
    if (fontes.length) {
      corpo.appendChild(el("h4", "tri-subtit", "Fontes concluídas sem tarefas (" + fontes.length + ")"));
      fontes.forEach((f) => {
        const row = el("div", "tri-row");
        const top = el("div", "tri-row__topo");
        const info = el("div", "tri-row__info");
        info.appendChild(el("div", "tri-row__texto", f.titulo || f.triage_id));
        info.appendChild(el("span", "reuniao__meta", [f.data_reuniao ? fmtData(f.data_reuniao) : null, f.motivo].filter(Boolean).join(" · ")));
        const bRest = el("button", "btn btn--ghost", "Restaurar fonte");
        bRest.type = "button";
        bRest.addEventListener("click", async () => {
          bRest.disabled = true;
          try {
            await apiJSON("/api/triagem-fontes/" + f.triage_id + "/restaurar", { method: "POST" });
            ui().fila = "sem_extracao";
            ui().reuniaoId = f.triage_id;
            await carregarTriagemLocal(true);
            toast("Fonte restaurada para revisão.");
          } catch (e) { toast(e.message, "erro"); bRest.disabled = false; }
        });
        top.appendChild(info);
        top.appendChild(bRest);
        row.appendChild(top);
        corpo.appendChild(row);
      });
    }
    if (itens.length) {
      corpo.appendChild(el("h4", "tri-subtit", "Sugestões descartadas (" + itens.length + ")"));
      itens.forEach((item) => {
        const row = el("div", "tri-row");
        const top = el("div", "tri-row__topo");
        const info = el("div", "tri-row__info");
        info.appendChild(el("div", "tri-row__texto", (item.candidata && item.candidata.texto) || item.acao_id));
        info.appendChild(el("span", "reuniao__meta", [item.titulo_reuniao, item.motivo, item.data ? fmtData(item.data) : null].filter(Boolean).join(" · ")));
        const bRest = el("button", "btn btn--ghost", "Restaurar sugestão");
        bRest.type = "button";
        bRest.addEventListener("click", async () => {
          bRest.disabled = true;
          try {
            await apiJSON("/api/triagem-acoes/" + item.acao_id + "/restaurar", { method: "POST" });
            ui().fila = "atuais";
            ui().focada = item.acao_id;
            await carregarTriagemLocal(true);
            toast("Sugestão restaurada.");
          } catch (e) { toast(e.message, "erro"); bRest.disabled = false; }
        });
        top.appendChild(info);
        top.appendChild(bRest);
        row.appendChild(top);
        corpo.appendChild(row);
      });
    }
  }).catch((e) => {
    corpo.textContent = "Erro ao carregar histórico de decisões: " + e.message;
  });
}

function montarPainelIntegracao(cont) {
  const st = estado.triagemStatus || {};
  const res = estado.triagemResumo || calcularResumoLocal(estado.triagem || []);
  const card = el("div", "tri-detalhe tri-painel");
  const cab = el("div", "tri-cab__linha1");
  const tit = el("div");
  tit.appendChild(el("h3", "reuniao__titulo", "Saúde da integração de reuniões"));
  tit.appendChild(el("p", "reuniao__meta", "A abertura da Triagem lê os dados locais do servidor instantaneamente. Use Sincronizar agora quando quiser puxar novos documentos na hora."));
  const bSync = el("button", "btn btn--primario", "Sincronizar agora");
  bSync.type = "button";
  bSync.addEventListener("click", () => sincronizarAgora(bSync));
  cab.appendChild(tit);
  cab.appendChild(bSync);
  card.appendChild(cab);

  const grid = el("div", "tri-int-grid");
  [
    ["Estado do histórico", st.estado || "ok"],
    ["Reuniões atuais na fila", String(res.atuais_reunioes ?? 0)],
    ["Sugestões pendentes", String(res.atuais_sugestoes ?? 0)],
    ["Sugestões adiadas", String(res.adiadas ?? 0)],
    ["Fontes sem extração", String(res.fontes ?? 0)],
    ["Histórico legado", String(res.legado ?? 0)],
  ].forEach(([k, v]) => {
    const cel = el("div", "tri-int-cel");
    cel.appendChild(el("span", "cand__rotulo", k));
    cel.appendChild(el("strong", null, v));
    grid.appendChild(cel);
  });
  card.appendChild(grid);
  if (st.ultimo_erro) {
    card.appendChild(el("p", "tri-erro-txt", "Último aviso de sincronização: " + st.ultimo_erro));
  }
  cont.appendChild(card);
}

function montarTrilhoEsquerdo(reunioesFila, ativa) {
  const rail = el("aside", "tri-rail");
  rail.setAttribute("aria-label", "Reuniões na fila");
  reunioesFila.forEach((m) => {
    const item = el("button", "tri-reuniao-item" + (ativa && ativa.triage_id === m.triage_id ? " is-ativa" : ""));
    item.type = "button";
    item.dataset.triageId = m.triage_id;
    const top = el("div", "tri-reuniao-item__topo");
    top.appendChild(el("strong", "tri-reuniao-item__tit", m.titulo_exibicao || m.titulo));
    const ativas = (m.candidatas || []).filter((c) => !c.adiada);
    const minhas = ativas.filter((c) => c.dono !== "outro").length;
    const badgeTxt = m.recibo ? "Recibo" : (m.revisao_manual ? "Revisar" : (minhas + "/" + ativas.length));
    top.appendChild(el("span", "tri-pill", badgeTxt));
    item.appendChild(top);

    const sub = [m.data ? fmtData(m.data) : null, m.hora || null, m.cliente || nomeAgencia(m.agencia)].filter(Boolean).join(" · ");
    item.appendChild(el("span", "tri-reuniao-item__meta", sub));
    item.addEventListener("click", () => {
      ui().reuniaoId = m.triage_id;
      ui().focada = (candsVisiveisNaReuniao(m).visiveis[0] || {}).acao_id || null;
      ui().expandida = null;
      ui().adiandoId = null;
      renderTriagem(estado.triagem);
    });
    rail.appendChild(item);
  });
  return rail;
}

function montarCabecalhoReuniao(m, contagemDono) {
  const cab = el("div", "tri-cab");
  const linha1 = el("div", "tri-cab__linha1");
  const titWrap = el("div", "tri-cab__titwrap");
  const titInput = el("input", "tri-tit-input");
  titInput.type = "text";
  titInput.value = m.titulo_exibicao || m.titulo || "";
  titInput.maxLength = 300;
  titInput.setAttribute("aria-label", "Título da reunião");
  titWrap.appendChild(titInput);

  const metaParts = [
    m.data ? fmtData(m.data) : null,
    m.hora || null,
    nomeFonte(m.fonte),
    (m.documentos || []).length ? (m.documentos || []).map((d) => d.tipo === "summary" ? "Resumo" : "Transcrição").join(" + ") : null,
  ].filter(Boolean);
  const metaLine = el("div", "tri-cab__meta");
  metaLine.appendChild(el("span", "reuniao__meta", metaParts.join(" · ")));
  if ((m.documentos || []).length) {
    const bLer = el("button", "btn btn--texto", "Ler fonte");
    bLer.type = "button";
    bLer.addEventListener("click", () => abrirLeitorFonte(m, null, false));
    metaLine.appendChild(bLer);
  }
  titWrap.appendChild(metaLine);
  linha1.appendChild(titWrap);

  const acoesTopo = el("div", "tri-cab__acoes");
  if (!m.revisao_manual && contagemDono.outras.length) {
    const bLoteOut = el("button", "btn btn--ghost", "Descartar de outras pessoas (" + contagemDono.outras.length + ")");
    bLoteOut.type = "button";
    bLoteOut.addEventListener("click", () => descartarOutrasPessoas(m, contagemDono.outras, bLoteOut));
    acoesTopo.appendChild(bLoteOut);
  }
  if (m.revisao_manual) {
    const bAdd = el("button", "btn btn--ghost", "Adicionar sugestão");
    bAdd.type = "button";
    bAdd.addEventListener("click", () => abrirLeitorFonte(m, null, true));
    const bSem = el("button", "btn btn--ghost", "Concluir sem tarefas");
    bSem.type = "button";
    bSem.addEventListener("click", () => concluirFonteSemTarefas(m, bSem));
    acoesTopo.appendChild(bAdd);
    acoesTopo.appendChild(bSem);
  } else if (!m.recibo) {
    const bDescReu = el("button", "btn btn--texto", "Descartar reunião");
    bDescReu.type = "button";
    bDescReu.disabled = !!m.parcial;
    if (m.parcial) bDescReu.title = "Há filtros ativos ocultando itens desta reunião.";
    bDescReu.addEventListener("click", () => descartarReuniao(m.triage_id));
    acoesTopo.appendChild(bDescReu);
  }
  linha1.appendChild(acoesTopo);
  cab.appendChild(linha1);

  if (!m.recibo) {
    const ctx = el("div", "tri-cab__ctx");
    const selAg = el("select", "cand__sel");
    selAg.setAttribute("aria-label", "Operação da reunião");
    [["", "Operação a classificar"], ...Object.entries(LABELS_AGENCIA)].forEach(([v, l]) => {
      selAg.appendChild(new Option(l, v, false, (m.agencia || "") === v));
    });
    const dlId = "tri-dl-" + String(m.triage_id).replace(/[^a-z0-9_-]/gi, "");
    const dl = el("datalist");
    dl.id = dlId;
    const inCli = el("input", "cand__sel tri-cli-input");
    inCli.type = "text";
    inCli.setAttribute("list", dlId);
    inCli.setAttribute("autocomplete", "off");
    inCli.setAttribute("aria-label", "Cliente da reunião");
    inCli.placeholder = selAg.value ? "Escolha ou digite o cliente" : "Selecione a operação primeiro";
    inCli.value = m.cliente || "";
    inCli.disabled = !selAg.value;
    preencherDatalistClientes(dl, selAg.value);

    const bSalvarCtx = el("button", "btn btn--ghost", "Aplicar contexto");
    bSalvarCtx.type = "button";
    selAg.addEventListener("change", () => {
      inCli.disabled = !selAg.value;
      inCli.placeholder = selAg.value ? "Escolha ou digite o cliente" : "Selecione a operação primeiro";
      inCli.value = selAg.value ? limparClienteIncompativel(selAg.value, inCli.value) : "";
      preencherDatalistClientes(dl, selAg.value);
    });
    bSalvarCtx.addEventListener("click", () => salvarContexto(m, selAg.value, inCli.value.trim(), titInput.value.trim(), bSalvarCtx));

    ctx.appendChild(el("span", "cand__rotulo", "Contexto:"));
    ctx.appendChild(selAg);
    ctx.appendChild(inCli);
    ctx.appendChild(dl);
    ctx.appendChild(bSalvarCtx);

    if (m.sugestao_contexto && (m.sugestao_contexto.agencia || m.sugestao_contexto.cliente)) {
      const sug = m.sugestao_contexto;
      const pil = el("span", "tri-sugestao");
      const txt = [sug.agencia ? nomeAgencia(sug.agencia) : null, sug.cliente].filter(Boolean).join(" · ");
      pil.appendChild(el("span", null, "Parece ser " + txt));
      const bUsar = el("button", "btn btn--texto", "Usar");
      bUsar.type = "button";
      bUsar.addEventListener("click", () => {
        const agFinal = sug.agencia || selAg.value;
        const cliFinal = sug.cliente || inCli.value.trim();
        salvarContexto(m, agFinal, cliFinal, titInput.value.trim(), bUsar);
      });
      pil.appendChild(bUsar);
      ctx.appendChild(pil);
    }
    const compacto = window.matchMedia("(max-width: 860px)").matches;
    if (compacto && m.agencia && m.cliente) {
      const grupo = el("details", "tri-contexto");
      grupo.open = ui().contextosAbertos.has(m.triage_id);
      grupo.appendChild(el("summary", null, nomeAgencia(m.agencia) + " · " + m.cliente));
      grupo.appendChild(ctx);
      grupo.addEventListener("toggle", () => {
        if (grupo.open) ui().contextosAbertos.add(m.triage_id);
        else ui().contextosAbertos.delete(m.triage_id);
      });
      cab.appendChild(grupo);
    } else {
      cab.appendChild(ctx);
    }
  }
  return cab;
}

function campoPrazo(c) {
  const r = rascunhoDe(c);
  const grupo = el("div", "tri-prazo");
  const label = el("label", "cand__campo");
  label.appendChild(el("span", "cand__rotulo", "Prazo do cartão"));
  const input = el("input", "cand__sel");
  input.type = "date";
  input.required = true;
  input.value = r.previsao || "";
  label.appendChild(input);
  const atalho = el("button", "btn btn--ghost", "Usar +7 dias");
  atalho.type = "button";
  const origem = el("small", "tri-prazo__origem");
  function mostrarOrigem() {
    const valor = input.value;
    const daFonte = valor && valor === c.previsao && c.extrator !== "manual";
    origem.textContent = daFonte ? "Prazo da fonte" : (valor ? "Acompanhamento definido na Triagem" : "Escolha uma data de acompanhamento.");
  }
  function atualizar() {
    const valor = input.value;
    guardarRascunho(c, { previsao: valor });
    mostrarOrigem();
    const row = grupo.closest(".tri-row");
    const tag = row?.querySelector(".tri-pill--prazo");
    if (tag) {
      tag.hidden = !valor;
      tag.textContent = valor ? "Prazo " + fmtData(valor) : "";
    }
    const aviso = row?.querySelector(".tri-erro-txt[role=alert]");
    if (valor && aviso && ui().erroMsg === "Defina o prazo do cartão antes de gravar.") {
      aviso.hidden = true;
      ui().erroMsg = "";
      ui().erroAcaoId = null;
      grupo.closest(".tri-row").classList.remove("is-erro");
    }
  }
  input.addEventListener("input", atualizar);
  atalho.addEventListener("click", () => { input.value = somarDiasISO(7); atualizar(); input.focus(); });
  grupo.append(label, atalho, origem);
  mostrarOrigem();
  return grupo;
}

function montarEditorInline(m, c, row) {
  const u = ui();
  const r = rascunhoDe(c);
  const box = el("div", "tri-edit");
  if (u.erroAcaoId === c.acao_id && u.erroMsg) {
    const erro = el("p", "tri-erro-txt", u.erroMsg);
    erro.setAttribute("role", "alert");
    box.appendChild(erro);
  }
  const tArea = el("textarea", "cand__sel cand__texto");
  tArea.value = r.texto;
  tArea.maxLength = 300;
  tArea.rows = 2;
  tArea.setAttribute("aria-label", "Texto da atividade");
  tArea.addEventListener("input", () => {
    guardarRascunho(c, { texto: tArea.value });
  });
  box.appendChild(tArea);

  const grid = el("div", "cand__meta");
  const selAg = el("select", "cand__sel");
  [["", "Revisar espaço"], ...Object.entries(LABELS_AGENCIA)].forEach(([v, l]) => {
    selAg.appendChild(new Option(l, v, false, (r.agencia || "") === v));
  });
  const dlId = "tri-dl-row-" + c.acao_id.replace(/[^a-z0-9_-]/gi, "");
  const dl = el("datalist");
  dl.id = dlId;
  const inCli = el("input", "cand__sel");
  inCli.type = "text";
  inCli.maxLength = 200;
  inCli.setAttribute("list", dlId);
  inCli.setAttribute("autocomplete", "off");
  inCli.placeholder = "Cliente não informado";
  inCli.value = r.projeto || "";
  preencherDatalistClientes(dl, selAg.value);

  const selPr = el("select", "cand__sel");
  ["P1", "P2", "P3", "P4"].forEach((p) => selPr.appendChild(new Option(p, p, false, (r.prioridade || "P3") === p)));

  const selDel = el("select", "cand__sel cand__sel--dest");
  selDel.appendChild(new Option("Eu faço", ""));
  responsaveis().forEach((n) => selDel.appendChild(new Option("Delegar: " + n, n, false, (r.delegar_para || "") === n)));

  const inResp = el("input", "cand__sel");
  inResp.type = "text";
  inResp.maxLength = 100;
  inResp.placeholder = "Responsável";
  inResp.value = r.responsavel || "";


  const dupBox = el("div", "tri-dup");
  const dupTxt = el("p", "tri-erro-txt");
  const dupChk = el("input");
  dupChk.type = "checkbox";
  dupChk.checked = !!r.confirmar_duplicata;
  const dupLbl = el("label", "cand__campo");
  dupLbl.appendChild(dupChk);
  dupLbl.appendChild(el("span", null, "Conferi os cards e esta é outra atividade"));
  dupBox.appendChild(dupTxt);
  dupBox.appendChild(dupLbl);

  const atualizarDupUI = (items) => {
    dupTxt.textContent = items && items.length
      ? "Cards semelhantes: " + items.map((d) => "#" + d.id + " " + d.titulo + " (" + d.estado + ")").join("; ")
      : "";
    dupBox.hidden = !(items && items.length);
  };
  atualizarDupUI(r.duplicatas || c.duplicatas || []);

  const reverDup = async () => {
    const ag = selAg.value;
    const cli = inCli.value.trim();
    if (!ag || !cli || !tArea.value.trim()) return;
    try {
      const data = await apiJSON("/api/triagem-duplicatas", {
        method: "POST",
        body: JSON.stringify({ texto: tArea.value.trim(), agencia: ag, projeto: cli }),
      });
      guardarRascunho(c, { duplicatas: data.itens || [], confirmar_duplicata: false });
      dupChk.checked = false;
      atualizarDupUI(data.itens || []);
    } catch (_) {}
  };

  selAg.addEventListener("change", () => {
    const cliLimpo = limparClienteIncompativel(selAg.value, inCli.value);
    inCli.value = cliLimpo;
    preencherDatalistClientes(dl, selAg.value);
    guardarRascunho(c, { agencia: selAg.value, projeto: cliLimpo });
    reverDup();
  });
  inCli.addEventListener("change", () => {
    guardarRascunho(c, { projeto: inCli.value.trim() });
    reverDup();
  });
  tArea.addEventListener("change", reverDup);
  selPr.addEventListener("change", () => guardarRascunho(c, { prioridade: selPr.value }));
  selDel.addEventListener("change", () => {
    const patch = { delegar_para: selDel.value };
    if (selDel.value && !inResp.value.trim()) {
      inResp.value = selDel.value;
      patch.responsavel = selDel.value;
    }
    guardarRascunho(c, patch);
  });
  inResp.addEventListener("input", () => guardarRascunho(c, { responsavel: inResp.value }));
  dupChk.addEventListener("change", () => guardarRascunho(c, { confirmar_duplicata: dupChk.checked }));

  [
    ["Operação", selAg],
    ["Cliente", inCli],
    ["Prioridade", selPr],
    ["Destino", selDel],
    ["Responsável", inResp],
  ].forEach(([lbl, ctrl]) => {
    const wrap = el("label", "cand__campo");
    wrap.appendChild(el("span", "cand__rotulo", lbl));
    wrap.appendChild(ctrl);
    grid.appendChild(wrap);
  });
  grid.appendChild(dl);
  box.appendChild(campoPrazo(c));
  box.appendChild(grid);
  box.appendChild(dupBox);

  if (c.dependencias) {
    box.appendChild(el("p", "reuniao__meta", "Dependências: " + c.dependencias));
  }
  (c.fontes || []).forEach((f) => {
    const det = el("details", "cand__fonte");
    det.appendChild(el("summary", null, "Trecho original · " + (f.tipo === "summary" ? "Resumo" : "Transcrição") + " · " + nomeFonte(f.fonte)));
    det.appendChild(el("blockquote", null, f.trecho));
    const bDoc = el("button", "btn btn--texto", "Abrir documento completo");
    bDoc.type = "button";
    bDoc.addEventListener("click", () => abrirLeitorFonte(m, f.documento_id, false));
    det.appendChild(bDoc);
    box.appendChild(det);
  });
  box.addEventListener("click", (e) => e.stopPropagation());
  return box;
}

function montarLinhaSugestao(m, c, proximoFocoId) {
  const u = ui();
  const aprovada = u.selecao.has(c.acao_id);
  const focada = u.focada === c.acao_id;
  const expandida = u.expandida === c.acao_id;
  const erro = u.erroAcaoId === c.acao_id;
  const r = rascunhoDe(c);

  const row = el("div", "tri-row" + (aprovada ? " is-aprovada" : "") + (focada ? " is-focada" : "") + (expandida ? " is-expandida" : "") + (erro ? " is-erro" : ""));
  row.dataset.acaoId = c.acao_id;

  const topo = el("div", "tri-row__topo");
  const info = el("div", "tri-row__info");
  info.appendChild(el("div", "tri-row__texto", r.texto || c.texto));

  const tags = el("div", "tri-row__tags");
  tags.appendChild(el("span", "tri-pill", (c.responsavel && c.dono === "outro") ? c.responsavel : (ROTULOS_DONO[c.dono] || "A definir")));
  const agFinal = r.agencia || m.agencia;
  const cliFinal = r.projeto || m.cliente;
  if (agFinal) tags.appendChild(el("span", "tri-pill", nomeAgencia(agFinal) + (cliFinal ? " · " + cliFinal : "")));
  if (r.delegar_para) tags.appendChild(el("span", "tri-pill", "Delegar: " + r.delegar_para));
  const prazo = el("span", "tri-pill tri-pill--prazo", r.previsao ? "Prazo " + fmtData(r.previsao) : "");
  prazo.hidden = !r.previsao;
  tags.appendChild(prazo);
  if (c.extrator === "assistido" || c.extrator === "manual") {
    tags.appendChild(el("span", "tri-pill", c.extrator === "assistido" ? "Extração assistida" : "Manual"));
  }
  const dups = r.duplicatas || c.duplicatas || [];
  if (dups.length) tags.appendChild(el("span", "tri-pill", "Semelhante a #" + dups[0].id));
  info.appendChild(tags);

  const acoes = el("div", "tri-row__acoes");
  const bAprov = el("button", "btn btn--ghost tri-btn-aprovar" + (aprovada ? " is-ativa" : ""), aprovada ? "Marcada ✓" : "Aprovar");
  bAprov.type = "button";
  bAprov.setAttribute("aria-pressed", aprovada ? "true" : "false");
  bAprov.addEventListener("click", (e) => {
    e.stopPropagation();
    u.focada = c.acao_id;
    alternarSelecao(c);
  });

  const bAdiar = el("button", "btn btn--texto", "Adiar");
  bAdiar.type = "button";
  bAdiar.addEventListener("click", (e) => {
    e.stopPropagation();
    u.focada = c.acao_id;
    u.adiandoId = u.adiandoId === c.acao_id ? null : c.acao_id;
    renderTriagem(estado.triagem);
  });

  const bEdit = el("button", "btn btn--texto", expandida ? "Fechar" : "Editar");
  bEdit.type = "button";
  bEdit.addEventListener("click", (e) => {
    e.stopPropagation();
    u.focada = c.acao_id;
    u.expandida = expandida ? null : c.acao_id;
    renderTriagem(estado.triagem);
  });

  const bDesc = el("button", "btn btn--texto", "Descartar");
  bDesc.type = "button";
  bDesc.addEventListener("click", (e) => {
    e.stopPropagation();
    descartarUnica(m, c, proximoFocoId);
  });

  acoes.appendChild(bAprov);
  acoes.appendChild(bAdiar);
  acoes.appendChild(bEdit);
  acoes.appendChild(bDesc);
  topo.appendChild(info);
  topo.appendChild(acoes);
  row.appendChild(topo);

  if (u.adiandoId === c.acao_id) {
    const pop = el("div", "tri-adiar-pop");
    const bUtil = el("button", "btn btn--ghost", "Próximo dia útil");
    bUtil.type = "button";
    bUtil.addEventListener("click", () => adiarSugestao(c, proximoDiaUtilISO()));
    const b7 = el("button", "btn btn--ghost", "7 dias");
    b7.type = "button";
    b7.addEventListener("click", () => adiarSugestao(c, somarDiasISO(7)));
    const inData = el("input", "cand__sel");
    inData.type = "date";
    inData.min = hojeISO();
    inData.value = proximoDiaUtilISO();
    const bData = el("button", "btn btn--ghost", "Escolher data");
    bData.type = "button";
    bData.addEventListener("click", () => adiarSugestao(c, inData.value || proximoDiaUtilISO()));
    pop.appendChild(bUtil);
    pop.appendChild(b7);
    pop.appendChild(inData);
    pop.appendChild(bData);
    pop.addEventListener("click", (e) => e.stopPropagation());
    row.appendChild(pop);
  }

  if (expandida) row.appendChild(montarEditorInline(m, c, row));
  else if (aprovada && !c.previsao) row.appendChild(campoPrazo(c));

  row.addEventListener("click", () => {
    u.focada = c.acao_id;
    document.querySelectorAll(".tri-row.is-focada").forEach((x) => x.classList.remove("is-focada"));
    row.classList.add("is-focada");
  });
  return row;
}

function montarDetalheReuniao(m) {
  const u = ui();
  const det = el("div", "tri-detalhe");
  det.dataset.triageId = m.triage_id;
  const contagemDono = candsVisiveisNaReuniao(m);
  det.appendChild(montarCabecalhoReuniao(m, contagemDono));

  if (m.recibo) {
    const box = el("div", "tri-painel");
    box.appendChild(el("p", "reuniao__meta", "Recibo " + m.recibo.recibo_id + ". Cards gravados: " + (m.recibo.criados || []).join(", ") + ". Estado: " + m.recibo.estado_recibo + "."));
    const bRec = el("button", "btn btn--primario", "Recuperar confirmação");
    bRec.type = "button";
    bRec.addEventListener("click", async () => {
      bRec.disabled = true;
      try {
        const r = await apiJSON("/api/triagem-recibos/" + m.recibo.recibo_id + "/recuperar", { method: "POST" });
        toast(r.estado_recibo === "complete" ? "Recibo confirmado." : "Confirmação ainda pendente.", r.estado_recibo === "complete" ? null : "aviso");
        await carregarTriagemLocal(true);
      } catch (e) { toast(e.message, "erro"); bRec.disabled = false; }
    });
    box.appendChild(bRec);
    det.appendChild(box);
    return det;
  }

  if (m.revisao_manual) {
    const box = el("div", "tri-painel");
    box.appendChild(el("p", "cand__texto", m.aviso || "Fonte disponível para leitura interna sem tarefas extraídas automaticamente."));
    const docsList = el("div", "tri-doc-lista");
    (m.documentos || []).forEach((d) => {
      const bDoc = el("button", "btn btn--ghost", "Ler " + (d.tipo === "summary" ? "Resumo" : "Transcrição") + " · " + nomeFonte(d.fonte));
      bDoc.type = "button";
      bDoc.addEventListener("click", () => abrirLeitorFonte(m, d.id, false));
      docsList.appendChild(bDoc);
    });
    box.appendChild(docsList);
    det.appendChild(box);
    return det;
  }

  const barraDono = el("div", "tri-dono-barra");
  const segDono = el("div", "seg seg--mini");
  [
    ["minhas", "Só minhas (" + contagemDono.minhas.length + ")"],
    ["outros", "Outras pessoas (" + contagemDono.outras.length + ")"],
    ["todas", "Todas (" + contagemDono.todas.length + ")"],
  ].forEach(([val, lbl]) => {
    const b = el("button", u.dono === val ? "on" : "", lbl);
    b.type = "button";
    b.addEventListener("click", () => {
      u.dono = val;
      u.focada = null;
      renderTriagem(estado.triagem);
    });
    segDono.appendChild(b);
  });
  barraDono.appendChild(segDono);
  if (contagemDono.avisoFiltro) {
    barraDono.appendChild(el("span", "reuniao__meta", contagemDono.avisoFiltro));
  }
  det.appendChild(barraDono);

  const lista = el("div", "tri-lista");
  if (!contagemDono.visiveis.length) {
    lista.appendChild(el("p", "tri-vazio-msg", contagemDono.adiadas.length ? "As sugestões desta reunião foram adiadas e estão abaixo." : "Nenhuma sugestão pendente nesta visão."));
  } else {
    contagemDono.visiveis.forEach((c, idx) => {
      const prox = contagemDono.visiveis[idx + 1] || contagemDono.visiveis[idx - 1];
      lista.appendChild(montarLinhaSugestao(m, c, prox ? prox.acao_id : null));
    });
  }
  det.appendChild(lista);

  if (contagemDono.adiadas.length) {
    const secAd = el("details", "tri-adiadas");
    if (u.adiadasAberto) secAd.open = true;
    secAd.addEventListener("toggle", () => { u.adiadasAberto = secAd.open; });
    secAd.appendChild(el("summary", "tri-subtit", "Adiadas (" + contagemDono.adiadas.length + ")"));
    contagemDono.adiadas.forEach((c) => {
      const row = el("div", "tri-row");
      const top = el("div", "tri-row__topo");
      const info = el("div", "tri-row__info");
      info.appendChild(el("div", "tri-row__texto", c.texto));
      info.appendChild(el("span", "reuniao__meta", c.adiada_ate ? "Adiada até " + fmtData(c.adiada_ate) : "Adiada"));
      const bReab = el("button", "btn btn--ghost", "Reabrir");
      bReab.type = "button";
      bReab.addEventListener("click", () => reabrirSugestao(c));
      top.appendChild(info);
      top.appendChild(bReab);
      row.appendChild(top);
      secAd.appendChild(row);
    });
    det.appendChild(secAd);
  }
  return det;
}

function montarRodapeLote(reuniaoAtiva) {
  const u = ui();
  const totalSel = u.selecao.size;
  if (!totalSel) return null;
  const naAtiva = reuniaoAtiva
    ? (reuniaoAtiva.candidatas || []).filter((c) => u.selecao.has(c.acao_id)).length
    : 0;
  const bar = el("div", "tri-rodape");
  const txt = naAtiva && naAtiva !== totalSel
    ? plural(naAtiva, "marcada nesta reunião", "marcadas nesta reunião") + " (" + totalSel + " no total)"
    : plural(totalSel, "sugestão marcada para aprovar", "sugestões marcadas para aprovar");
  bar.appendChild(el("span", "triagem__lote-txt", txt));
  const dir = el("div", "reuniao__acoes");
  const bLimpar = el("button", "btn btn--texto", "Limpar seleção");
  bLimpar.type = "button";
  bLimpar.addEventListener("click", () => {
    u.selecao.clear();
    renderTriagem(estado.triagem);
  });
  const bGravar = el("button", "btn btn--primario", "Gravar " + totalSel + " no Kanban");
  bGravar.type = "button";
  bGravar.addEventListener("click", () => gravarSelecionadasNoKanban(bGravar));
  dir.appendChild(bLimpar);
  dir.appendChild(bGravar);
  bar.appendChild(dir);
  return bar;
}

export function renderTriagem(itens) {
  const root = $("lista-triagem");
  root.innerHTML = "";
  const u = ui();
  const resumo = estado.triagemResumo || calcularResumoLocal(itens || []);
  root.appendChild(montarCabecalhoTopo(itens || [], resumo));

  if (u.fila === "decisoes") {
    montarPainelDecisoes(root);
    return;
  }
  if (u.fila === "integracao") {
    montarPainelIntegracao(root);
    return;
  }

  const filtradas = filtrarPorAgenciaEBusca(itens || []);
  const daFila = filtradas.filter((m) => filaDe(m) === u.fila);
  if (!daFila.length) {
    const msgs = {
      atuais: "Tudo triado na fila atual. Quando uma reunião nova trouxer compromissos, eles aparecem aqui.",
      sem_extracao: "Nenhuma fonte pendente sem extração.",
      legado: "Nenhuma reunião do histórico legado aguardando revisão.",
    };
    const acao = !temItensParaLimpar(itens)
      ? ["Ver decisões", () => $("btn-tri-decisoes").click()]
      : (u.fila === "atuais" ? ["Ver o Hoje", () => irPara("hoje")] : null);
    estadoVazio(root, "reuniao", msgs[u.fila] || msgs.atuais, acao);
    const bar = montarRodapeLote(null);
    if (bar) root.appendChild(bar);
    return;
  }

  let ativa = daFila.find((m) => m.triage_id === u.reuniaoId) || daFila[0];
  u.reuniaoId = ativa.triage_id;
  if (!u.focada) {
    const cands = candsVisiveisNaReuniao(ativa).visiveis;
    if (cands.length) u.focada = cands[0].acao_id;
  }

  const shell = el("div", "tri-shell");
  const trilho = montarTrilhoEsquerdo(daFila, ativa);
  if (window.matchMedia("(max-width: 860px)").matches) {
    const lista = el("details", "tri-escolher-reuniao");
    lista.open = u.escolherReuniao;
    lista.appendChild(el("summary", null, daFila.length === 1 ? "1 reunião nesta fila" : "Escolher reunião (" + daFila.length + ")"));
    lista.appendChild(trilho);
    lista.addEventListener("toggle", () => { if (lista.isConnected) u.escolherReuniao = lista.open; });
    trilho.addEventListener("click", () => { u.escolherReuniao = false; }, true);
    shell.appendChild(lista);
  } else {
    shell.appendChild(trilho);
  }
  shell.appendChild(montarDetalheReuniao(ativa));
  root.appendChild(shell);

  const bar = montarRodapeLote(ativa);
  if (bar) root.appendChild(bar);
}

/* ---- Atalhos de teclado da Triagem -------------------------------------- */
export function tratarTeclaTriagem(e) {
  if (estado.modo !== "triagem") return false;
  const u = ui();
  if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
    e.preventDefault();
    if (u.selecao.size) gravarSelecionadasNoKanban();
    return true;
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return false;
  if ((e.key === "Enter" || e.key === " ") && e.target?.closest?.("button")) return false;
  if (e.key === "/") {
    e.preventDefault();
    const b = $("tri-busca");
    if (b) b.focus();
    return true;
  }
  if (e.key === "Escape") {
    if (u.adiandoId) { u.adiandoId = null; renderTriagem(estado.triagem); return true; }
    if (u.expandida) { u.expandida = null; renderTriagem(estado.triagem); return true; }
    return false;
  }

  const filtradas = filtrarPorAgenciaEBusca(estado.triagem || []);
  const daFila = filtradas.filter((m) => filaDe(m) === u.fila);
  const ativa = daFila.find((m) => m.triage_id === u.reuniaoId) || daFila[0];
  if (!ativa) return false;

  if (e.key === "[" || e.key === "]") {
    e.preventDefault();
    const i = daFila.indexOf(ativa);
    const proxIdx = e.key === "]" ? Math.min(daFila.length - 1, i + 1) : Math.max(0, i - 1);
    const prox = daFila[proxIdx];
    if (prox && prox.triage_id !== ativa.triage_id) {
      u.reuniaoId = prox.triage_id;
      u.expandida = null;
      u.focada = (candsVisiveisNaReuniao(prox).visiveis[0] || {}).acao_id || null;
      renderTriagem(estado.triagem);
    }
    return true;
  }

  const { visiveis } = candsVisiveisNaReuniao(ativa);
  const k = e.key.toLowerCase();
  if (k === "o") {
    e.preventDefault();
    abrirLeitorFonte(ativa, null, false);
    return true;
  }
  if (!visiveis.length) return false;
  const idxAtual = Math.max(0, visiveis.findIndex((c) => c.acao_id === u.focada));
  const cAtual = visiveis[idxAtual] || visiveis[0];

  if (k === "j" || e.key === "ArrowDown") {
    e.preventDefault();
    const alvo = visiveis[Math.min(visiveis.length - 1, idxAtual + 1)];
    u.focada = alvo.acao_id;
    renderTriagem(estado.triagem);
    requestAnimationFrame(() => document.querySelector(".tri-row.is-focada")?.scrollIntoView({ block: "nearest" }));
    return true;
  }
  if (k === "k" || e.key === "ArrowUp") {
    e.preventDefault();
    const alvo = visiveis[Math.max(0, idxAtual - 1)];
    u.focada = alvo.acao_id;
    renderTriagem(estado.triagem);
    requestAnimationFrame(() => document.querySelector(".tri-row.is-focada")?.scrollIntoView({ block: "nearest" }));
    return true;
  }
  if (k === "a" || e.key === " ") {
    e.preventDefault();
    u.focada = cAtual.acao_id;
    alternarSelecao(cAtual);
    return true;
  }
  if (k === "d") {
    e.preventDefault();
    const prox = visiveis[idxAtual + 1] || visiveis[idxAtual - 1];
    descartarUnica(ativa, cAtual, prox ? prox.acao_id : null);
    return true;
  }
  if (k === "p") {
    e.preventDefault();
    u.focada = cAtual.acao_id;
    u.adiandoId = u.adiandoId === cAtual.acao_id ? null : cAtual.acao_id;
    renderTriagem(estado.triagem);
    return true;
  }
  if (k === "e" || e.key === "Enter") {
    e.preventDefault();
    u.focada = cAtual.acao_id;
    u.expandida = u.expandida === cAtual.acao_id ? null : cAtual.acao_id;
    renderTriagem(estado.triagem);
    return true;
  }
  return false;
}
