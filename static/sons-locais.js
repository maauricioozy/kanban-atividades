// A lista vive nesta página. URLs de objeto não enviam os arquivos ao servidor.
(() => {
  "use strict";
  const player = window.KanbanPlayer;
  const painel = document.getElementById("sons-painel");
  if (!painel || !player) return;
  const escolher = document.createElement("button");
  escolher.type = "button";
  escolher.className = "btn btn--ghost sons-locais";
  escolher.textContent = "Escolher músicas do aparelho";
  const arquivos = document.createElement("input");
  arquivos.type = "file";
  arquivos.accept = "audio/*";
  arquivos.multiple = true;
  arquivos.hidden = true;
  painel.append(escolher, arquivos);
  let lista = [];
  escolher.addEventListener("click", () => arquivos.click());
  arquivos.addEventListener("change", () => {
    const files = Array.from(arquivos.files);
    if (!files.length) return;
    const anterior = lista;
    lista = files.map((f) => ({
      name: f.name.replace(/\.[^.]+$/, "") || f.name,
      url: URL.createObjectURL(f),
    }));
    player.definirMusicas(lista);
    anterior.forEach((f) => URL.revokeObjectURL(f.url));
    arquivos.value = "";
    escolher.textContent = "Trocar músicas do aparelho";
    painel.querySelector("#sons-aba-musica").click();
    painel.querySelector("#sons-lista-musica button")?.focus({ preventScroll: true });
  });
})();
