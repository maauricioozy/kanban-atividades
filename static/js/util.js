// Datas, utilitários de DOM e toasts. Módulo nativo (R8); a entrada é /static/app.js.
import { LABELS_AGENCIA, MENOS_MOVIMENTO } from "./estado.js";
import { sair } from "./tema.js";

/* ---- Datas -------------------------------------------------------------- */
export function localISO(d) {
  const ajust = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  return ajust.toISOString().slice(0, 10);
}
export function hojeISO() { return localISO(new Date()); }
export function somarDias(n) { const d = new Date(); d.setDate(d.getDate() + n); return localISO(d); }
export function proximaSegundaISO() {
  const d = new Date();
  const dow = d.getDay(); // 0 = domingo
  const falta = ((8 - dow) % 7) || 7;
  d.setDate(d.getDate() + falta);
  return localISO(d);
}
export function fimDaSemanaISO() {
  const d = new Date();
  const dow = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() + (6 - dow));
  return localISO(d);
}
export function inicioSemanaISO() {
  const d = new Date();
  const dow = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - dow);
  return localISO(d);
}
export function fmtData(iso) {
  if (!iso) return "";
  const d = iso.length > 10 ? new Date(iso) : new Date(iso + "T00:00:00");
  if (isNaN(d)) return "";
  return d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
}
export function fmtDataHora(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d)) return "";
  return d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "2-digit" }) + " " +
    d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}
export function diasDesde(iso) {
  if (!iso) return 0;
  const d = new Date(iso.length > 10 ? iso : iso + "T00:00:00");
  if (isNaN(d)) return 0;
  const hoje = new Date(hojeISO() + "T00:00:00");
  return Math.max(0, Math.round((hoje - new Date(localISO(d) + "T00:00:00")) / 86400000));
}
export function compararPorPrazo(a, b) {
  const pa = a.previsao_conclusao || "", pb = b.previsao_conclusao || "";
  if (pa && !pb) return -1;
  if (!pa && pb) return 1;
  if (pa && pb) {
    const c = pa.localeCompare(pb);
    if (c) return c;
    const p = (a.prioridade || "P9").localeCompare(b.prioridade || "P9");
    if (p) return p;
  }
  return ((a.ordem ?? 0) - (b.ordem ?? 0)) || ((a.id ?? 0) - (b.id ?? 0));
}

/* ---- Util DOM ----------------------------------------------------------- */
export function el(tag, cls, txt) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (txt != null) e.textContent = txt;
  return e;
}
export function $(id) { return document.getElementById(id); }
export function escapar(s) { const d = document.createElement("div"); d.textContent = s == null ? "" : String(s); return d.innerHTML; }
export function plural(n, um, varios) { return n + " " + (n === 1 ? um : varios); }
export function quad(agencia) {
  const q = el("i", "sq sq--" + agencia);
  q.title = LABELS_AGENCIA[agencia] || agencia;
  return q;
}
export function clienteVisivel(c) {
  const t = (c || "").trim();
  return t && t.toLowerCase() !== "interno" ? t : "";
}

/* ---- Toasts ------------------------------------------------------------- */
export function toast(msg, tipo, acao) {
  const cont = $("toasts");
  const t = el("div", "toast" + (tipo ? " toast--" + tipo : ""));
  t.setAttribute("role", tipo === "erro" ? "alert" : "status");
  const ic = el("span", "toast__icone", tipo === "erro" || tipo === "aviso" ? "!" : "✓");
  ic.setAttribute("aria-hidden", "true");
  t.appendChild(ic);
  t.appendChild(el("span", null, msg));
  const dur = acao ? 8000 : (tipo === "erro" ? 6000 : 3600);
  let restante = dur, inicio = 0, timer = null;
  const sair = () => {
    if (t.dataset.saindo) return;
    t.dataset.saindo = "1";
    clearTimeout(timer);
    if (MENOS_MOVIMENTO || !t.animate) { t.remove(); return; }
    t.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateY(4px) scale(.98)" }],
      { duration: 160, easing: "cubic-bezier(.4,0,1,1)", fill: "forwards" }).onfinish = () => t.remove();
  };
  const armar = () => { inicio = Date.now(); clearTimeout(timer); timer = setTimeout(sair, restante); };
  const pausar = () => { if (t.classList.contains("is-pausado")) return; clearTimeout(timer); restante = Math.max(800, restante - (Date.now() - inicio)); t.classList.add("is-pausado"); };
  const seguir = () => { if (!t.classList.contains("is-pausado") || t.matches(":hover, :focus-within")) return; t.classList.remove("is-pausado"); armar(); };
  if (acao) {
    const b = el("button", "toast__acao", acao.rotulo);
    b.type = "button";
    b.addEventListener("click", () => { sair(); acao.fn(); });
    t.appendChild(b);
    const barra = el("span", "toast__tempo");
    barra.setAttribute("aria-hidden", "true");
    barra.style.setProperty("--toast-dur", dur + "ms");
    t.appendChild(barra);
  }
  // Passar o mouse (ou o foco) segura o aviso: dá tempo de ler e de clicar em Desfazer.
  t.addEventListener("mouseenter", pausar);
  t.addEventListener("focusin", pausar);
  t.addEventListener("mouseleave", () => setTimeout(seguir, 0));
  t.addEventListener("focusout", () => setTimeout(seguir, 0));
  cont.appendChild(t);
  armar();
}
window.toast = toast;

export function duracaoFoco(segundos) {
  const h = Math.floor(segundos / 3600), m = Math.floor(segundos / 60) % 60;
  if (!h && !m) return segundos + " s";
  return h ? h + " h " + (m ? m + " min" : "") : m + " min";
}
