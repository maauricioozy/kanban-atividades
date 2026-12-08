// Arquivadas e lixeira. Módulo nativo (R8); a entrada é /static/app.js.
import { LABELS_AGENCIA, estado } from "./estado.js";
import { api, apiJSON } from "./api.js";
import { $, clienteVisivel, el, fmtData, quad, toast } from "./util.js";
import { labelColuna } from "./regras.js";
import { irPara, mostrarVisao } from "./navegacao.js";
import { TEXTO_FALHA_REDE, avisoCalmo, cabTabela, esqueletoLista, estadoVazio } from "./telas.js";
import { abrirEdicao, recarregarModo } from "./drawer.js";

/* ---- Arquivadas e lixeira ---------------------------------------------- */
export async function abrirArquivadas() {
  mostrarVisao("arquivadas");
  await carregarArquivadas();
}
export async function carregarArquivadas() {
  const cont = $("lista-arquivadas");
  esqueletoLista(cont, 8);
  const lixeira = estado.arq.aba === "lixeira";
  try {
    const lista = await apiJSON(lixeira ? "/api/atividades?estado=excluida" : "/api/atividades?apenas_arquivadas=true");
    if (lixeira) estado.lixeira = lista; else estado.arquivadas = lista;
    renderArquivadas();
  } catch (e) {
    cont.innerHTML = "";
    avisoCalmo(cont, lixeira ? "Não consegui abrir a lixeira agora" : "Não consegui carregar as arquivadas agora", TEXTO_FALHA_REDE, carregarArquivadas);
  }
}
export function renderArquivadas() {
  const cont = $("lista-arquivadas");
  cont.innerHTML = "";
  const lixeira = estado.arq.aba === "lixeira";
  const busca = estado.arq.busca.trim().toLowerCase();
  let lista = (lixeira ? estado.lixeira : estado.arquivadas).slice();
  if (busca) lista = lista.filter((a) => (a.titulo || "").toLowerCase().includes(busca) || (a.cliente || "").toLowerCase().includes(busca));
  lista.sort((a, b) => String(b.excluida_em || b.arquivada_em || b.data_conclusao || "").localeCompare(String(a.excluida_em || a.arquivada_em || a.data_conclusao || "")));
  if (!lista.length) {
    if (busca) estadoVazio(cont, "lupa", "Nada encontrado com essa busca.", ["Limpar busca", () => { $("arq-busca").value = ""; estado.arq.busca = ""; renderArquivadas(); $("arq-busca").focus(); }]);
    else if (lixeira) estadoVazio(cont, "caixa", "A lixeira está vazia. O que você excluir fica aqui e pode voltar.", ["Ver arquivadas", () => { const b = document.querySelector('#arq-aba [data-aba="arquivadas"]'); if (b) b.click(); }]);
    else estadoVazio(cont, "caixa", "Nada arquivado ainda. As finalizadas chegam aqui 14 dias depois de concluídas.", ["Voltar ao quadro", () => irPara("board")]);
    return;
  }
  const tab = el("div", "tabela");
  cabTabela(tab, "arq-cols", ["", "Atividade", "Prio.", lixeira ? "Excluída" : "Concluída", ""]);
  lista.slice(0, estado.arq.limite).forEach((a) => {
    const row = el("div", "tabela__linha arq-cols arq-linha");
    row.tabIndex = 0;
    row.setAttribute("role", "button");
    row.appendChild(quad(a.agencia));
    const tit = el("div", "titulo-linha");
    tit.appendChild(el("b", null, a.titulo));
    tit.appendChild(el("small", null, clienteVisivel(a.cliente) || LABELS_AGENCIA[a.agencia] || ""));
    row.appendChild(tit);
    const pr = el("b", "prio", a.prioridade || "");
    pr.dataset.prio = a.prioridade || "";
    row.appendChild(pr);
    const quando = lixeira ? a.excluida_em : (a.data_conclusao || a.arquivada_em);
    row.appendChild(el("span", "tabela__num", quando ? fmtData(quando) : "sem data"));
    const acoes = el("div", "tabela__acoes");
    if (lixeira) {
      const b = el("button", "btn btn--ghost", "Restaurar");
      b.type = "button";
      b.addEventListener("click", (e) => { e.stopPropagation(); restaurar(a.id); });
      acoes.appendChild(b);
      acoes.style.opacity = "1";
    }
    row.appendChild(acoes);
    row.addEventListener("click", () => abrirEdicao(a.id, a));
    row.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target === row) abrirEdicao(a.id, a); });
    tab.appendChild(row);
  });
  cont.appendChild(tab);
  if (lista.length > estado.arq.limite) {
    const b = el("button", "btn btn--ghost arq-mais", "Mostrar mais " + Math.min(150, lista.length - estado.arq.limite));
    b.type = "button";
    b.addEventListener("click", () => { estado.arq.limite += 150; renderArquivadas(); });
    cont.appendChild(b);
  }
}
export async function restaurar(id) {
  try {
    const a = await apiJSON("/api/atividades/" + id + "/restaurar", { method: "POST" });
    toast(a && a.aviso ? "Restaurada. " + a.aviso : "Restaurada em " + labelColuna((a && a.estado) || "banco") + ".", a && a.aviso ? "aviso" : null);
    await recarregarModo();
  } catch (e) { toast("Não consegui restaurar: " + e.message, "erro"); }
}
