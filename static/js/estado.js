// Estado único da tela e constantes (ícones, colunas, rótulos). Módulo nativo (R8); a entrada é /static/app.js.

export const estado = {
  config: null,
  atividades: [],
  paletaItens: [],
  paletaIdx: 0,
  arquivadas: [],
  lixeira: [],
  delegadas: [],
  recorrencias: [],
  clientes: [],
  filtros: { busca: "", ocultas: [], cliente: "", prioridade: "", esconderConcluidas: false, semana: false, atrasadas: false, agendadas: false },
  met: { periodo: 30, agencia: "", cliente: "" },
  arq: { aba: "arquivadas", busca: "", limite: 150 },
  revisar: { escopo: "banco", sel: new Set() },
  triagem: [],
  triagemResumo: null,
  triagemStatus: null,
  triagemUI: {
    fila: "atuais",
    reuniaoId: null,
    dono: "minhas",
    busca: "",
    agenciaFiltro: "",
    focada: null,
    expandida: null,
    erroAcaoId: null,
    erroMsg: "",
    selecao: new Set(),
    adiadasAberto: false,
    ultimoDescarte: null,
    rascunhos: {},
    adiandoId: null,
    contextosAbertos: new Set(),
    escolherReuniao: false,
  },
  modo: "board",
  editandoId: null,
  cardEditado: null,
  prioridadeForm: "P4",
  sortables: [],
  houveDrag: false,
  arrastando: false,
  renderPendente: false,
  diarioExpandido: false,
  versao: null,
  saindo: false,
};

export const LIMIAR_PARADO = 10;
export const ICONE_CHECK = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7"/></svg>';
export const ICONE_REUNIAO = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18"/><path d="M8 3v4M16 3v4"/></svg>';
export const ICONE_COMENT = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 11.5a8.4 8.4 0 0 1-8.5 8.4 8.6 8.6 0 0 1-3.6-.8L3 20l1-5.2a8.4 8.4 0 1 1 17-3.3z"/></svg>';
export const ICONE_RECORRENTE = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 2.1l3 3-3 3"/><path d="M20 5.1H8a4 4 0 0 0-4 4v1"/><path d="M7 21.9l-3-3 3-3"/><path d="M4 18.9h12a4 4 0 0 0 4-4v-1"/></svg>';
export const ICONE_DOC = '<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M9 13h6M9 17h6"/></svg>';
export const ICONE_CADEADO = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="7" width="9" height="6.5" rx="1.5"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/></svg>';
export const ICONE_VAGA = '<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.5v9M3.5 8h9"/></svg>';
export const ICONE_VOLTAR = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 14L4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/></svg>';

export const RESPONSAVEIS_PADRAO = ["Orim", "Nira", "Lume", "Ziri", "Tavi"];
export const COLUNAS_PADRAO = ["banco", "priorizada", "em_execucao", "travada", "finalizada"];
// Onde o prazo vencido é alarme de verdade. No Banco a data é lembrete e fica calma.
export const ESTADOS_ALARME = ["priorizada", "em_execucao", "travada"];
export const ESTADOS_ABERTOS = ["banco", "priorizada", "em_execucao", "travada"];
export const LABELS_PADRAO = { banco: "Banco", priorizada: "Priorizadas", em_execucao: "Em execução", travada: "Travadas", finalizada: "Finalizadas" };
export const LABELS_ESTADO = Object.assign({}, LABELS_PADRAO, { delegada: "Delegadas", arquivada: "Arquivadas", cancelada: "Canceladas", excluida: "Lixeira" });
export const LABELS_AGENCIA = JSON.parse(document.documentElement.dataset.espacos);
export const TITULOS_VISAO = { board: "Quadro", hoje: "Hoje", triagem: "Triagem de reuniões", delegadas: "Delegadas", recorrencias: "Recorrências", metricas: "Métricas", arquivadas: "Arquivadas" };
export const VAZIO = {
  banco: "Banco vazio. Crie uma atividade nova.",
  priorizada: "A fila do que vem agora.",
  em_execucao: "O que está em andamento.",
  travada: "Nada travado.",
  finalizada: "O que você concluir aparece aqui.",
};
export const MENOS_MOVIMENTO = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function responsaveis() { return (estado.config && estado.config.responsaveis) || RESPONSAVEIS_PADRAO; }
export function iniciais(nome) {
  const p = (nome || "").trim().split(/\s+/).filter(Boolean);
  if (!p.length) return "?";
  return (p.length > 1 ? p[0][0] + p[1][0] : p[0].slice(0, 2)).toUpperCase();
}
