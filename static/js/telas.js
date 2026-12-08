// Estados das telas: esqueleto, vazio, aviso calmo e dicas. Módulo nativo (R8); a entrada é /static/app.js.
import { estado } from "./estado.js";
import { el } from "./util.js";

/* ---- Estados das telas (v4): esqueleto, vazio e aviso calmo -------------- */
// Ilustrações de traço (96x72) na cor do texto apagado, com um único traço terracota de destaque.
export const ARTE = {
  caixa: '<path d="M16 32h64v28a4 4 0 0 1-4 4H20a4 4 0 0 1-4-4z"/><path d="M16 32l9-16h46l9 16"/><path d="M40 44h16"/><path class="destaque" d="M48 4v14M43 13l5 5 5-5"/>',
  lupa: '<circle cx="42" cy="34" r="16"/><path d="M54 46l14 14"/><path class="destaque" d="M35 34h14"/>',
  pessoas: '<circle cx="34" cy="26" r="8"/><path d="M20 58c0-9 6-15 14-15s14 6 14 15"/><circle cx="62" cy="28" r="7"/><path d="M53 45c2-2 5-3 9-3 7 0 12 5 12 14"/><path class="destaque" d="M70 12l4 4 8-8"/>',
  ciclo: '<path d="M70 38a22 22 0 1 1-6-16"/><path d="M66 10v12H54"/><path class="destaque" d="M48 26v12l7 5"/>',
  reuniao: '<rect x="14" y="12" width="56" height="40" rx="4"/><path d="M26 52l-6 10 14-10"/><path d="M26 26h32M26 37h20"/><path class="destaque" d="M66 46l5 5 10-10"/>',
  sol: '<circle cx="48" cy="38" r="12"/><path d="M48 12v6M48 58v6M22 38h6M68 38h6M30 20l4 4M62 52l4 4M30 56l4-4M62 24l4-4"/><path class="destaque" d="M42 38l4 4 8-8"/>',
  grafico: '<path d="M16 62h64"/><path d="M24 54V42M38 54V32M52 54V38M66 54V24"/><path class="destaque" d="M22 30l16-10 14 6 16-12"/>',
};
export function estadoVazio(cont, arte, frase, acao, compacto) {
  const w = el("div", "estado-vazio" + (compacto ? " estado-vazio--compacto" : ""));
  w.insertAdjacentHTML("beforeend", '<svg class="estado-vazio__arte" viewBox="0 0 96 72" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (ARTE[arte] || ARTE.caixa) + "</svg>");
  w.appendChild(el("p", "estado-vazio__frase", frase));
  if (acao) {
    const b = el("button", "btn btn--ghost", acao[0]);
    b.type = "button";
    b.addEventListener("click", acao[1]);
    w.appendChild(b);
  }
  cont.appendChild(w);
  return w;
}
export function esqueletoLista(cont, n) {
  cont.innerHTML = "";
  const w = el("div", "esq-lista");
  w.setAttribute("aria-busy", "true");
  w.setAttribute("aria-label", "Carregando");
  for (let i = 0; i < (n || 6); i++) {
    const l = el("div", "esq-lista__linha");
    l.appendChild(el("span", "esq esq--q"));
    const meio = el("span", "esq esq--linha");
    meio.style.width = (48 + ((i * 17) % 36)) + "%";
    l.appendChild(meio);
    l.appendChild(el("span", "esq esq--linha esq--dir"));
    w.appendChild(l);
  }
  cont.appendChild(w);
}
export function esqueletoPaineis(cont, n) {
  cont.innerHTML = "";
  const w = el("div", "esq-paineis");
  w.setAttribute("aria-busy", "true");
  w.setAttribute("aria-label", "Carregando");
  for (let i = 0; i < (n || 4); i++) {
    const p = el("div", "esq-painel");
    p.appendChild(el("span", "esq esq--nome"));
    [78, 62, 70].forEach((x) => { const l = el("span", "esq esq--linha"); l.style.width = x + "%"; p.appendChild(l); });
    w.appendChild(p);
  }
  cont.appendChild(w);
}
export const ICONE_AVISO = '<svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><circle cx="10" cy="10" r="8"/><path d="M10 6v5M10 14h.01"/></svg>';
export const TEXTO_FALHA_REDE = "A conexão falhou ou o servidor demorou a responder. Nada do que você já salvou se perdeu.";
// Erro calmo: o que houve, o que continua valendo e uma ação. Nunca o nome técnico da falha.
export function avisoCalmo(cont, titulo, texto, tentar) {
  const w = el("div", "aviso-calmo");
  w.setAttribute("role", "status");
  w.insertAdjacentHTML("beforeend", '<span class="aviso-calmo__ico">' + ICONE_AVISO + "</span>");
  const corpo = el("div", "aviso-calmo__corpo");
  corpo.appendChild(el("p", "aviso-calmo__tit", titulo));
  if (texto) corpo.appendChild(el("p", "aviso-calmo__txt", texto));
  if (tentar) {
    const b = el("button", "btn btn--ghost", "Tentar de novo");
    b.type = "button";
    b.addEventListener("click", tentar);
    corpo.appendChild(b);
  }
  w.appendChild(corpo);
  cont.appendChild(w);
  return w;
}
export function cabTabela(cont, cls, rotulos) {
  const cab = el("div", "tabela__cab " + cls);
  cab.setAttribute("aria-hidden", "true");
  rotulos.forEach((r) => cab.appendChild(el("span", null, r)));
  cont.appendChild(cab);
}
// Dica própria dos gráficos: um balão só, segue o ponteiro, some ao rolar.
export function iniciarDicas() {
  if (estado.dicasProntas) return;
  estado.dicasProntas = true;
  const tip = el("div", "met-dica");
  tip.setAttribute("role", "tooltip");
  document.body.appendChild(tip);
  let alvo = null;
  const posicionar = (e) => {
    const r = tip.getBoundingClientRect();
    let x = e.clientX + 14, y = e.clientY - r.height - 12;
    if (x + r.width > innerWidth - 8) x = e.clientX - r.width - 14;
    if (y < 8) y = e.clientY + 18;
    tip.style.left = Math.max(8, x) + "px";
    tip.style.top = y + "px";
  };
  document.addEventListener("pointerover", (e) => {
    const t = e.target.closest ? e.target.closest("[data-dica]") : null;
    if (t === alvo) return;
    alvo = t;
    if (!t) { tip.classList.remove("is-on"); return; }
    tip.innerHTML = "";
    if (t.dataset.dicaT) tip.appendChild(el("b", null, t.dataset.dicaT));
    tip.appendChild(document.createTextNode(t.dataset.dica));
    posicionar(e);
    tip.classList.add("is-on");
  });
  document.addEventListener("pointermove", (e) => { if (alvo) posicionar(e); }, { passive: true });
  document.addEventListener("scroll", () => { alvo = null; tip.classList.remove("is-on"); }, true);
}
