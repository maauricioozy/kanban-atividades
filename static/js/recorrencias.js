// Recorrências. Módulo nativo (R8); a entrada é /static/app.js.
import { LABELS_AGENCIA, estado } from "./estado.js";
import { api, apiJSON } from "./api.js";
import { $, clienteVisivel, el, fmtData, toast } from "./util.js";
import { irPara, mostrarVisao } from "./navegacao.js";
import { TEXTO_FALHA_REDE, avisoCalmo, cabTabela, esqueletoLista, estadoVazio } from "./telas.js";
import { confirmar } from "./modais.js";

/* ---- Recorrências -------------------------------------------------------- */
export async function abrirRecorrencias() {
  mostrarVisao("recorrencias");
  if (!(estado.recorrencias || []).length) esqueletoLista($("lista-recorrencias"), 5);
  await carregarRecorrencias();
}
export async function carregarRecorrencias() {
  const cont = $("lista-recorrencias");
  try {
    const dados = await apiJSON("/api/recorrencias");
    estado.recorrencias = dados.itens || [];
    renderRecorrencias();
  } catch (e) {
    cont.innerHTML = "";
    avisoCalmo(cont, "Não consegui carregar as recorrências agora", TEXTO_FALHA_REDE, carregarRecorrencias);
  }
}
export async function carregarRecorrenciasSilencioso() {
  try { estado.recorrencias = (await apiJSON("/api/recorrencias")).itens || []; } catch (e) {}
  if (estado.modo === "recorrencias") renderRecorrencias();
}
export function renderRecorrencias() {
  const cont = $("lista-recorrencias");
  cont.innerHTML = "";
  const itens = estado.recorrencias || [];
  if (!itens.length) {
    estadoVazio(cont, "ciclo", "Nenhuma atividade se repete ainda. Abra um card e use o bloco Recorrência para fazê-lo voltar sozinho.", ["Abrir o quadro", () => irPara("board")]);
    return;
  }
  const tab = el("div", "tabela");
  cabTabela(tab, "rec-cols", ["", "Atividade", "Cadência", "Próxima", ""]);
  itens.forEach((r) => {
    const linha = el("div", "tabela__linha tabela__linha--estatica rec-cols rec-linha");
    linha.appendChild(el("span", "rec-linha__traco sq sq--" + r.agencia));
    const centro = el("div", "titulo-linha");
    centro.appendChild(el("b", null, r.titulo));
    centro.appendChild(el("small", null, clienteVisivel(r.cliente) || LABELS_AGENCIA[r.agencia] || r.agencia));
    linha.appendChild(centro);
    const cad = el("span", null);
    cad.appendChild(el("span", "selo selo--mudo", r.label_cadencia || r.cadencia));
    linha.appendChild(cad);
    linha.appendChild(el("span", "tabela__num", r.proxima_geracao ? fmtData(r.proxima_geracao) : "sem data"));
    const acoes = el("div", "tabela__acoes");
    const del = el("button", "ico-btn ico-btn--perigo rec-linha__del");
    del.type = "button";
    del.title = "Parar de repetir";
    del.setAttribute("aria-label", "Parar de repetir " + r.titulo);
    del.innerHTML = "&times;";
    del.addEventListener("click", async () => {
      const ok = await confirmar("Parar de repetir", "Esta atividade deixa de se repetir. As ocorrências já criadas continuam no quadro.", "Parar");
      if (!ok) return;
      try {
        await apiJSON("/api/recorrencias/" + r.id, { method: "DELETE" });
        toast("Recorrência encerrada.");
        await carregarRecorrencias();
      } catch (e) { toast("Não consegui encerrar: " + e.message, "erro"); }
    });
    acoes.appendChild(del);
    linha.appendChild(acoes);
    tab.appendChild(linha);
  });
  cont.appendChild(tab);
}
