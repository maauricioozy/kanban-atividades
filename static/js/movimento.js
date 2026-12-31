// Arrastar e soltar, fila de movimentos e reverter. Módulo nativo (R8); a entrada é /static/app.js.
import { estado } from "./estado.js";
import { $, toast } from "./util.js";
import { colunas, escolherTroca, execCheia, labelColuna, limiteExec, ocupantesLocais, pedirMovimento, pintarContadorExec, tituloDe } from "./regras.js";
import { aplicarFiltros } from "./filtros.js";
import { atualizarResumo, carregarBoard, comemorarConclusao, oferecerDesfazer, pontoDe, recusarColunaCheia, render } from "./quadro.js";
import { pedirBloqueio } from "./modais.js";

/* ---- Arrastar e soltar -------------------------------------------------- */
export function idsDaColuna(corpo) {
  return Array.from(corpo.children).filter((c) => c.dataset && c.dataset.id).map((c) => parseInt(c.dataset.id, 10));
}
export function limparArrasteVisual() {
  document.querySelectorAll(".coluna__corpo").forEach((c) => c.classList.remove("arraste-ativo"));
}
export function agendarRenderPendente() {
  // onUnchoose ocorre antes de onEnd e da limpeza interna do Sortable.
  setTimeout(() => {
    const bloqueio = $("dlg-bloqueio");
    if (estado.renderPendente && !(bloqueio && bloqueio.open)) render();
  }, 0);
}
export function enfileirar(fn) {
  estado.fila = (estado.fila || Promise.resolve()).then(fn).catch((e) => console.error(e));
  return estado.fila;
}
export function onDrop(evt) {
  limparArrasteVisual();
  estado.arrastando = false;
  estado.houveDrag = true;
  setTimeout(() => { estado.houveDrag = false; }, 80);
  const id = parseInt(evt.item.dataset.id, 10);
  const origem = evt.from.dataset.estado;
  const destino = evt.to.dataset.estado;
  if (origem === destino) { setTimeout(() => { if (estado.modo === "board") render(); }, 0); return; }

  if (destino === "travada") {
    pedirBloqueio().then((dados) => {
      if (!dados) { reverterDrag(evt); return; }
      aplicarMoveLocal(id, destino);
      persistirMover(id, origem, { estado: "travada", ids_coluna: idsDaColuna(evt.to), ...dados });
    });
    return;
  }
  if (destino === "em_execucao" && origem !== "em_execucao" && execCheia(id)) {
    const ocupantes = ocupantesLocais(id);
    recusarColunaCheia().then(() => escolherTroca(tituloDe(id), { atual: ocupantes.length, limite: limiteExec(), ocupantes })).then((troca) => {
      if (!troca) { reverterDrag(evt); toast("Nada mudou: o card voltou para " + labelColuna(origem) + ".", "aviso"); return; }
      aplicarMoveLocal(id, destino);
      const outro = estado.atividades.find((x) => x.id === troca.trocar_com);
      if (outro) { outro.estado = troca.destino_do_outro; atualizarContadores(); }
      persistirMover(id, origem, Object.assign({ estado: destino, ids_coluna: idsDaColuna(evt.to) }, troca));
    });
    return;
  }
  const ponto = pontoDe(evt.item);
  estado.assentar = id;
  aplicarMoveLocal(id, destino);
  persistirMover(id, origem, { estado: destino, ids_coluna: idsDaColuna(evt.to) }, ponto);
}
export function aplicarMoveLocal(id, destino) {
  const a = estado.atividades.find((x) => x.id === id);
  if (a) a.estado = destino;
  atualizarContadores();
}
export function persistirMover(id, origem, payload, ponto) {
  const antes = { ...estado.atividades.find(a => a.id === id), id, estado: origem };
  if (antes.atualizado_em) payload.versao = antes.atualizado_em;
  // O servidor ordena por prazo e prioridade. Uma coluna filtrada não pode renumerar os demais.
  if (payload.trocar_com && payload.ids_coluna) {
    payload.ids_coluna = payload.ids_coluna.filter(idColuna => idColuna !== payload.trocar_com);
  }
  if (payload.ids_coluna && payload.ids_coluna.length !== estado.atividades.filter(a => a.estado === payload.estado).length) delete payload.ids_coluna;
  enfileirar(async () => {
    try {
      const r = await pedirMovimento(id, payload);
      if (r === null) {
        const a = estado.atividades.find((x) => x.id === id);
        if (a) a.estado = origem;
        toast("Nada mudou: o card voltou para " + labelColuna(origem) + ".", "aviso");
      } else {
        if (r.aviso) toast(r.aviso, "aviso");
        if (payload.estado === "finalizada") {
          comemorarConclusao(ponto, origem);
          oferecerDesfazer(antes, r);
        }
      }
    } catch (e) {
      // Falhou: o card volta para onde estava (o reSync reconstrói do servidor).
      const a = estado.atividades.find((x) => x.id === id);
      if (a) a.estado = origem;
      toast(e.status === 409 ? e.message : "Não consegui salvar o movimento: " + e.message, e.status === 409 ? "aviso" : "erro");
    }
    reSync();
  });
}
export function moverDireto(id, destino, extra) {
  const a = estado.atividades.find(x => x.id === id);
  if (a && destino === "finalizada") return persistirMover(id, a.estado, { estado: destino });
  enfileirar(async () => {
    try {
      const r = await pedirMovimento(id, Object.assign({ estado: destino, versao: a?.atualizado_em }, extra || {}));
      if (r && r.aviso) toast(r.aviso, "aviso");
    } catch (e) { toast("Não consegui mover o card: " + e.message, "erro"); }
    reSync();
  });
}
export function atualizarContadores() {
  const visiveis = aplicarFiltros(estado.atividades);
  colunas().forEach((est) => {
    const corpo = document.querySelector('.coluna__corpo[data-estado="' + est + '"]');
    if (!corpo) return;
    const col = corpo.closest(".coluna");
    const cont = col.querySelector(".coluna__contador");
    if (est === "em_execucao") {
      pintarContadorExec(cont, col);
    } else {
      cont.textContent = String(visiveis.filter((a) => a.estado === est).length);
    }
  });
  atualizarResumo();
}
export function reSync() { setTimeout(() => { if (estado.modo === "board") carregarBoard(); }, 0); }
export function reverterDrag(evt) {
  const ref = evt.from.children[evt.oldIndex] || null;
  evt.from.insertBefore(evt.item, ref);
  atualizarContadores();
  agendarRenderPendente();
}
