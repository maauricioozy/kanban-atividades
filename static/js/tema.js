// Tema claro e escuro, sair da sessão. Módulo nativo (R8); a entrada é /static/app.js.
import { MENOS_MOVIMENTO, estado } from "./estado.js";
import { api } from "./api.js";

/* ---- Tema, sessão -------------------------------------------------------- */
export function alternarTema() {
  const raiz = document.documentElement;
  const novo = raiz.getAttribute("data-theme") === "dark" ? "light" : "dark";
  const aplicar = () => {
    raiz.setAttribute("data-theme", novo);
    try { localStorage.setItem("kanban-tema", novo); } catch (e) {}
  };
  // M12: a página inteira faz a transição cruzada; a área principal não desliza como na troca de tela.
  if (MENOS_MOVIMENTO || !document.startViewTransition || document.hidden) { aplicar(); return; }
  raiz.classList.add("vt-tema");
  try {
    const vt = document.startViewTransition(aplicar);
    [vt.ready, vt.updateCallbackDone].forEach((p) => p && p.catch(() => {}));
    vt.finished.catch(() => {}).finally(() => raiz.classList.remove("vt-tema"));
  } catch (e) { raiz.classList.remove("vt-tema"); aplicar(); }
}
export async function sair() {
  try { Object.keys(sessionStorage).filter(k => k.startsWith("kanban-rascunho:")).forEach(k => sessionStorage.removeItem(k)); } catch {}
  estado.saindo = true;
  try { await api("/api/logout", { method: "POST" }); } catch (e) {}
  window.location.href = "/login";
}
