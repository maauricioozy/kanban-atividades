// Paleta de comandos (Ctrl+K). Módulo nativo (R8); a entrada é /static/app.js.
import { LABELS_ESTADO, TITULOS_VISAO, estado } from "./estado.js";
import { $, el } from "./util.js";
import { irPara } from "./navegacao.js";
import { moverDireto } from "./movimento.js";
import { abrirEdicao, abrirNova } from "./drawer.js";
import { alternarTema } from "./tema.js";

/* ---- Paleta de comandos (Ctrl+K) e M14 --------------------------------------
   Buscar card, criar, ir para tela, mover o card em foco e trocar o tema. O realce
   do resultado escolhido desliza; a paleta entra com escala 0,96 e esmaecimento. */
export function cardEmFoco() {
  const id = estado.cardSelecionado;
  return id ? estado.atividades.find((a) => String(a.id) === String(id)) : null;
}
export function comandosPaleta(q) {
  const termo = q.trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const casa = (txt) => !termo || txt.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").includes(termo);
  const lista = [];
  const sel = cardEmFoco();
  if (sel) {
    ["banco", "priorizada", "em_execucao", "finalizada"].filter((e) => e !== sel.estado).forEach((e) => {
      const t = "Mover #" + sel.id + " para " + LABELS_ESTADO[e];
      if (casa(t) || casa("mover " + LABELS_ESTADO[e])) lista.push({ grupo: "Card em foco", txt: t, dica: sel.titulo, fn: () => moverDireto(sel.id, e) });
    });
    if (casa("Abrir #" + sel.id) || casa(sel.titulo)) lista.push({ grupo: "Card em foco", txt: "Abrir #" + sel.id, dica: sel.titulo, fn: () => abrirEdicao(sel.id) });
  }
  if (casa("Nova atividade") || casa("criar")) lista.push({ grupo: "Ações", txt: "Nova atividade", tecla: "N", fn: abrirNova });
  const escuro = document.documentElement.getAttribute("data-theme") === "dark";
  const tTema = escuro ? "Tema claro" : "Tema escuro";
  if (casa(tTema) || casa("tema")) lista.push({ grupo: "Ações", txt: tTema, fn: alternarTema });
  Object.keys(TITULOS_VISAO).forEach((m, i) => {
    const t = "Ir para " + TITULOS_VISAO[m];
    if (casa(t) || casa(TITULOS_VISAO[m])) lista.push({ grupo: "Telas", txt: t, tecla: String(i + 1), fn: () => irPara(m) });
  });
  if (termo) {
    const num = termo.replace(/^#/, "");
    const achados = estado.atividades.filter((a) => a.estado !== "excluida" && (String(a.id) === num || casa(a.titulo || "") || casa(a.cliente || "")))
      .slice(0, 8);
    achados.forEach((a) => lista.push({ grupo: "Cards", txt: a.titulo, dica: "#" + a.id + " · " + (LABELS_ESTADO[a.estado] || a.estado) + (a.cliente ? " · " + a.cliente : ""), ag: a.agencia, fn: () => abrirEdicao(a.id) }));
  }
  return lista;
}
export function abrirPaleta(termo) {
  let dlg = $("paleta");
  if (!dlg) {
    dlg = el("dialog", "paleta");
    dlg.id = "paleta";
    dlg.setAttribute("aria-label", "Paleta de comandos");
    dlg.innerHTML = '<div class="paleta__busca"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/></svg>' +
      '<input id="paleta-q" type="text" autocomplete="off" spellcheck="false" placeholder="Buscar card ou comando" role="combobox" aria-expanded="true" aria-controls="paleta-lista" aria-autocomplete="list" />' +
      '<kbd>Esc</kbd></div><div class="paleta__lista" id="paleta-lista" role="listbox" aria-label="Resultados"></div>';
    document.body.appendChild(dlg);
    const q = dlg.querySelector("#paleta-q");
    q.addEventListener("input", () => { estado.paletaIdx = 0; desenharPaleta(); });
    q.addEventListener("keydown", (e) => {
      const n = estado.paletaItens.length;
      if (e.key === "ArrowDown" && n) { e.preventDefault(); estado.paletaIdx = (estado.paletaIdx + 1) % n; realcarPaleta(); }
      else if (e.key === "ArrowUp" && n) { e.preventDefault(); estado.paletaIdx = (estado.paletaIdx - 1 + n) % n; realcarPaleta(); }
      else if (e.key === "Enter" && n) { e.preventDefault(); executarPaleta(estado.paletaIdx); }
    });
    dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });
    dlg.addEventListener("close", () => { if (estado.paletaVolta && estado.paletaVolta.isConnected) estado.paletaVolta.focus({ preventScroll: true }); });
  }
  if (dlg.open) return;
  estado.paletaVolta = document.activeElement;
  estado.paletaIdx = 0;
  dlg.querySelector("#paleta-q").value = termo || "";
  desenharPaleta(true);
  dlg.showModal();
  dlg.querySelector("#paleta-q").focus();
}
export function desenharPaleta(seco) {
  const lista = $("paleta-lista");
  const q = $("paleta-q").value;
  estado.paletaItens = comandosPaleta(q);
  lista.textContent = "";
  const realce = el("span", "paleta__realce" + (seco ? " is-seco" : ""));
  realce.setAttribute("aria-hidden", "true");
  lista.appendChild(realce);
  let grupo = null;
  estado.paletaItens.forEach((c, i) => {
    if (c.grupo !== grupo) { grupo = c.grupo; lista.appendChild(el("div", "paleta__grupo", grupo)); }
    const b = el("div", "paleta__item");
    b.id = "paleta-op-" + i;
    b.setAttribute("role", "option");
    if (c.ag) { const sq = el("span", "card__sq"); sq.style.background = "var(--ag-" + c.ag + ")"; b.appendChild(sq); }
    const tx = el("span", "paleta__txt");
    tx.appendChild(el("span", "paleta__rot", c.txt));
    if (c.dica) tx.appendChild(el("span", "paleta__dica", c.dica));
    b.appendChild(tx);
    if (c.tecla) b.appendChild(el("kbd", null, c.tecla));
    b.addEventListener("mousemove", () => { if (estado.paletaIdx !== i) { estado.paletaIdx = i; realcarPaleta(); } });
    b.addEventListener("click", () => executarPaleta(i));
    lista.appendChild(b);
  });
  if (!estado.paletaItens.length) lista.appendChild(el("p", "paleta__vazio", "Nada encontrado para \u201c" + q.trim() + "\u201d."));
  realcarPaleta();
  if (seco) requestAnimationFrame(() => realce.classList.remove("is-seco"));
}
export function realcarPaleta() {
  const lista = $("paleta-lista");
  const realce = lista.querySelector(".paleta__realce");
  const alvo = $("paleta-op-" + estado.paletaIdx);
  lista.querySelectorAll(".paleta__item").forEach((b) => b.setAttribute("aria-selected", String(b === alvo)));
  $("paleta-q").setAttribute("aria-activedescendant", alvo ? alvo.id : "");
  if (!alvo) { realce.style.opacity = "0"; return; }
  realce.style.opacity = "1";
  realce.style.height = alvo.offsetHeight + "px";
  realce.style.transform = "translateY(" + alvo.offsetTop + "px)";
  const topo = alvo.offsetTop, fim = topo + alvo.offsetHeight;
  if (topo < lista.scrollTop) lista.scrollTop = topo - 8;
  else if (fim > lista.scrollTop + lista.clientHeight) lista.scrollTop = fim - lista.clientHeight + 8;
}
export function executarPaleta(i) {
  const c = estado.paletaItens[i];
  if (!c) return;
  estado.paletaVolta = null;
  $("paleta").close();
  setTimeout(() => c.fn(), 0);
}
