// Conversa com a API: sessão, rede caída, mensagens de erro. Módulo nativo (R8); a entrada é /static/app.js.
import { estado } from "./estado.js";
import { $, toast } from "./util.js";
import { mensagemWip } from "./regras.js";

/* ---- API ---------------------------------------------------------------- */
export const API_BASE = window.location.origin || (location.protocol + "//" + location.host);

export function irParaLogin() {
  if (estado.saindo) return;
  estado.saindo = true;
  window.location.href = "/login?expirou=1";
}

/* Conexão (v4): sem rede, a faixa avisa e o pedido espera a volta para tentar de novo.
   POST não se repete sozinho (pode ter chegado ao servidor); os demais são seguros. */
export const ESPERA_REDE_MS = 120000;
export const rede = { espera: null };
export function faixaRede(mostrar) {
  const f = $("faixa-rede");
  if (!f) return;
  if (mostrar) { f.hidden = false; return; }
  if (!f.hidden) { f.hidden = true; toast("Conexão de volta."); }
}
export async function servidorResponde() {
  try { return (await fetch(API_BASE + "/health", { cache: "no-store", credentials: "same-origin" })).ok; }
  catch (e) { return false; }
}
export function esperarConexao() {
  if (rede.espera) return rede.espera;
  rede.espera = new Promise((resolve) => {
    const fim = Date.now() + ESPERA_REDE_MS;
    let t = null;
    const encerrar = (ok) => {
      clearTimeout(t);
      window.removeEventListener("online", aoVoltar);
      rede.espera = null;
      if (ok) faixaRede(false);
      resolve(ok);
    };
    const tentar = async () => {
      if (await servidorResponde()) return encerrar(true);
      if (Date.now() >= fim) return encerrar(false);
      t = setTimeout(tentar, 4000);
    };
    const aoVoltar = () => { clearTimeout(t); tentar(); };
    window.addEventListener("online", aoVoltar);
    t = setTimeout(tentar, 1500);
  });
  return rede.espera;
}

/* Sessão (v4): quando expira, o login abre por cima da tela. O que estava aberto ou sendo
   digitado continua no lugar e o pedido que falhou é refeito depois de entrar. */
export function pedirLogin() {
  const dlg = $("dlg-sessao");
  if (estado.saindo || !dlg) return Promise.resolve(false);
  if (estado.loginPendente) return estado.loginPendente;
  estado.loginPendente = new Promise((resolve) => {
    const form = $("form-sessao"), erro = $("sessao-erro"), btn = $("btn-sessao");
    erro.hidden = true;
    $("s-senha").value = "";
    try { const u = localStorage.getItem("kanban-usuario"); if (u && !$("s-usuario").value) $("s-usuario").value = u; } catch (e) {}
    const aoEnviar = async (ev) => {
      ev.preventDefault();
      if (btn.disabled) return;
      btn.disabled = true;
      btn.textContent = "Entrando...";
      const usuario = $("s-usuario").value.trim();
      try {
        const r = await fetch(API_BASE + "/api/login", {
          method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ usuario: usuario, senha: $("s-senha").value, manter: $("s-manter").checked }),
        });
        if (r.ok) {
          form.removeEventListener("submit", aoEnviar);
          $("s-senha").value = "";
          try { localStorage.setItem("kanban-usuario", usuario); } catch (e) {}
          btn.disabled = false;
          btn.textContent = "Entrar";
          dlg.close();
          estado.loginPendente = null;
          toast("Sessão renovada. Pode continuar de onde parou.");
          resolve(true);
          return;
        }
        const c = await r.json().catch(() => ({}));
        erro.textContent = c.mensagem || (r.status === 429 ? "Muitas tentativas. Espere alguns minutos." : "Não foi possível entrar.");
      } catch (e) {
        erro.textContent = "Sem conexão com o servidor. Tente de novo.";
      }
      erro.hidden = false;
      btn.disabled = false;
      btn.textContent = "Entrar";
      $("s-senha").focus();
    };
    form.addEventListener("submit", aoEnviar);
    dlg.showModal();
    setTimeout(() => ($("s-usuario").value ? $("s-senha") : $("s-usuario")).focus(), 30);
  });
  return estado.loginPendente;
}

export async function api(url, opc, ja) {
  ja = ja || {};
  const o = Object.assign({ credentials: "same-origin" }, opc || {});
  // X-Kanban: o servidor só aceita escrita por cookie com este cabeçalho (proteção contra CSRF).
  o.headers = Object.assign({ "Content-Type": "application/json", "X-Kanban": "1" }, (opc && opc.headers) || {});
  let r;
  try {
    r = await fetch(API_BASE + url, o);
  } catch (e) {
    faixaRede(true);
    const metodo = (o.method || "GET").toUpperCase();
    if (metodo !== "POST" && !ja.rede && await esperarConexao()) return api(url, opc, Object.assign({}, ja, { rede: true }));
    throw Object.assign(new Error("Sem conexão com o servidor. Verifique a internet e tente de novo."), { status: 0, rede: true });
  }
  faixaRede(false);
  if (r.status === 401) {
    if (!ja.sessao && !url.startsWith("/api/logout") && await pedirLogin()) return api(url, opc, Object.assign({}, ja, { sessao: true }));
    irParaLogin();
    throw Object.assign(new Error("Sua sessão expirou. Entre de novo."), { status: 401 });
  }
  return r;
}
export function traduzirValidacao(d) {
  const campo = Array.isArray(d.loc) ? d.loc[d.loc.length - 1] : "";
  const nomes = { titulo: "Título", previsao_conclusao: "Prazo", cliente: "Cliente", agencia: "Espaço", prioridade: "Prioridade", data_revisao: "Data de revisão", data_inicio: "Início", data_checkin: "Check-in" };
  const msg = (d.msg || "").replace(/^Value error, /, "");
  return (nomes[campo] ? nomes[campo] + ": " : "") + msg;
}
export function mensagemDeErro(status, corpo) {
  if (corpo && corpo.erro === "wip") return mensagemWip(corpo);
  if (corpo && typeof corpo.mensagem === "string" && corpo.mensagem) return corpo.mensagem;
  if (corpo && typeof corpo.detail === "string" && corpo.detail) return corpo.detail;
  if (corpo && Array.isArray(corpo.detail) && corpo.detail.length) return corpo.detail.map(traduzirValidacao).join(" ");
  if (status === 429) return "Muitas tentativas seguidas. Espere alguns minutos.";
  if (status >= 500) return "O servidor falhou ao responder. Tente de novo em instantes.";
  return "Não deu certo (código " + status + ").";
}
export async function apiJSON(url, opc) {
  const r = await api(url, opc);
  if (!r.ok) {
    let corpo = {};
    try { corpo = await r.json(); } catch (e) {}
    throw Object.assign(new Error(mensagemDeErro(r.status, corpo)), { status: r.status, corpo });
  }
  if (r.status === 204) return null;
  return r.json();
}
