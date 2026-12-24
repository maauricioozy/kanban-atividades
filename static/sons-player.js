/* ==========================================================================
   Player de sons: músicas e ambientes, sem nenhuma dependência do Pomodoro.
   Há um só som por vez. Músicas usam um único elemento de áudio, que baixa sob
   demanda; ambientes usam um único buffer, para o laço não ter emenda.

   Fontes: window.KanbanGerador (seis ambientes sintetizados, sons-foco.js) e
   window.KanbanSons (catálogo opcional de arquivos, sons-catalogo.js).
   API: window.KanbanPlayer.{abrir, fechar, definirMusicas(lista)}, com a lista no
   mesmo formato do catálogo: [{id, name, url, seconds}].
   ========================================================================== */
"use strict";
(function () {
  const CHAVE = "kanban-sons-foco-v1";
  const gerador = window.KanbanGerador || { scenes: [], rate: 48000, url: "" };

  /* ---- Catálogo e preferências ------------------------------------------- */
  function doCatalogo(lista, tipo) {
    return (Array.isArray(lista) ? lista : []).filter((x) => x && x.url && x.name).map((x) => ({
      id: tipo + ":" + (x.id || x.url), nome: String(x.name), url: x.url, segundos: Number(x.seconds) || 0, tipo,
    }));
  }
  const catalogo = window.KanbanSons || {};
  const itens = {
    musica: doCatalogo(catalogo.musicas, "musica"),
    ambiente: gerador.scenes
      .map((nome, cena) => ({ id: "ambiente:cena-" + cena, nome, cena, segundos: 0, tipo: "ambiente" }))
      .concat(doCatalogo(catalogo.ambientes, "ambiente")),
  };

  // scene e volume mantêm o formato antigo; o resto foi acrescentado.
  const prefs = { scene: null, volume: 30, item: null, aleatorio: false, repetir: false };
  try {
    const p = JSON.parse(localStorage.getItem(CHAVE)) || {};
    if (Number.isInteger(p.scene) && gerador.scenes[p.scene]) prefs.scene = p.scene;
    if (Number.isInteger(p.volume) && p.volume >= 0 && p.volume <= 100) prefs.volume = p.volume;
    if (typeof p.item === "string") prefs.item = p.item;
    prefs.aleatorio = p.aleatorio === true;
    prefs.repetir = p.repetir === true;
  } catch (e) {}
  function salvar() { try { localStorage.setItem(CHAVE, JSON.stringify(prefs)); } catch (e) {} }

  function itemSalvo() {
    return itens.musica.concat(itens.ambiente).find((x) => x.id === prefs.item)
      || itens.ambiente[prefs.scene] || itens.musica[0] || itens.ambiente[0];
  }
  let atual = itemSalvo();
  if (!atual) return;

  /* ---- Motor: uma fonte por vez ------------------------------------------ */
  let estado = "idle"; // idle, busy, play, error
  let vez = 0;         // cada troca ou parada invalida o que ainda estava a caminho
  let audio = null, carregada = null;                    // músicas: elemento e id carregado nele
  let ctx = null, mestre = null, fonte = null, preparado = null; // ambientes
  let worker = null, busca = null, repouso = null;
  let fila = null;     // ordem do modo aleatório

  const ativo = () => estado === "play" || estado === "busy";
  const ganho = () => (prefs.volume / 100) ** 1.5;
  const musicaNoAudio = () => atual.tipo === "musica" && carregada === atual.id;

  // Outra aba do quadro começou a tocar: esta se cala.
  const canal = typeof BroadcastChannel === "function" ? new BroadcastChannel("kanban-sons") : null;
  if (canal) canal.onmessage = () => pausar();

  function soltarArquivo() {
    if (!carregada) return;
    carregada = null;
    audio.pause();
    audio.removeAttribute("src");
    audio.load(); // interrompe o download e libera a memória
  }

  function parar(proximo) {
    vez++;
    if (worker) { worker.terminate(); worker = null; }
    if (busca) { busca.abort(); busca = null; }
    if (fonte) {
      const { no, fade } = fonte, agora = ctx.currentTime;
      fonte = null;
      fade.gain.cancelScheduledValues(agora);
      fade.gain.setTargetAtTime(0, agora, .027);
      no.stop(agora + .15);
    }
    // Inclui a preparação cancelada antes de haver uma fonte conectada.
    if (ctx) {
      clearTimeout(repouso);
      repouso = setTimeout(() => { if (!fonte) ctx.suspend().catch(() => {}); }, 400);
    }
    if (audio) {
      const cancelouAntesDeTocar = estado === "busy" && proximo === "idle" && !audio.currentTime;
      if (proximo === "error" || cancelouAntesDeTocar) soltarArquivo();
      else audio.pause();
    }
    mostrar(proximo);
  }
  function pausar() { if (ativo()) parar("idle"); }
  function alternar() { if (ativo()) pausar(); else tocar(); }

  function tocar() {
    parar("busy");
    if (canal) canal.postMessage("tocando");
    if (atual.tipo === "musica") tocarArquivo(vez);
    else tocarAmbiente(atual, vez);
  }

  function garantirAudio() {
    if (audio) return audio;
    audio = new Audio();
    audio.preload = "auto";
    audio.addEventListener("playing", () => { if (musicaNoAudio() && !audio.paused && estado !== "play") mostrar("play"); });
    audio.addEventListener("waiting", () => { if (musicaNoAudio() && estado === "play") mostrar("busy"); });
    audio.addEventListener("ended", () => { if (musicaNoAudio() && ativo()) pular(1); });
    audio.addEventListener("error", () => { if (musicaNoAudio() && ativo()) parar("error"); });
    // Pausa vinda de fora, como fone desconectado ou tecla de mídia do sistema.
    audio.addEventListener("pause", () => {
      if (musicaNoAudio() && ativo() && audio.paused && !audio.ended) parar("idle");
    });
    ["timeupdate", "durationchange", "seeked"].forEach((n) => audio.addEventListener(n, pintarTempo));
    return audio;
  }

  function tocarArquivo(minha) {
    preparado = null;
    garantirAudio();
    if (carregada !== atual.id) {
      audio.src = atual.url;
      carregada = atual.id;
      pintarTempo();
    }
    audio.loop = prefs.repetir;
    audio.volume = ganho();
    audio.play().catch((e) => {
      if (minha !== vez) return;
      parar(e.name === "AbortError" || e.name === "NotAllowedError" ? "idle" : "error");
    });
  }

  async function tocarAmbiente(item, minha) {
    try {
      soltarArquivo();
      clearTimeout(repouso);
      if (!ctx) {
        ctx = new (window.AudioContext || window.webkitAudioContext)();
        mestre = ctx.createGain();
        mestre.gain.value = ganho();
        mestre.connect(ctx.destination);
        // O sistema tomou o áudio (ligação no celular, por exemplo).
        ctx.addEventListener("statechange", () => { if (fonte && ctx.state !== "running") parar("idle"); });
      }
      await ctx.resume();
      if (minha !== vez) return;
      if (!preparado || preparado.id !== item.id) {
        preparado = null; // solta o anterior antes de montar o próximo
        const buffer = item.url ? await baixar(item) : await gerar(item.cena);
        if (minha !== vez) return;
        preparado = { id: item.id, buffer, ...miolo(buffer, item.segundos) };
      }
      const no = ctx.createBufferSource(), fade = ctx.createGain();
      no.buffer = preparado.buffer;
      no.loop = true;
      no.loopStart = preparado.inicio;
      no.loopEnd = preparado.fim;
      fade.gain.value = 0;
      fade.gain.setTargetAtTime(1, ctx.currentTime, .085);
      no.connect(fade).connect(mestre);
      no.onended = () => { no.disconnect(); fade.disconnect(); };
      no.start(0, preparado.inicio);
      fonte = { no, fade };
      mostrar("play");
    } catch (e) {
      if (minha === vez) parar("error");
    }
  }

  function gerar(cena) {
    return new Promise((resolve, reject) => {
      const w = worker = new Worker(gerador.url);
      w.onerror = w.onmessageerror = () => reject(new Error("Falha ao gerar o ambiente"));
      w.onmessage = ({ data }) => {
        w.terminate();
        if (worker === w) worker = null;
        try {
          const buffer = ctx.createBuffer(2, data[0].length, gerador.rate);
          data.forEach((canalSom, i) => buffer.copyToChannel(canalSom, i));
          resolve(buffer);
        } catch (e) { reject(e); }
      };
      w.postMessage(cena);
    });
  }

  async function baixar(item) {
    const controle = busca = new AbortController();
    const r = await fetch(item.url, { signal: controle.signal });
    if (!r.ok) throw new Error("HTTP " + r.status);
    const bytes = await r.arrayBuffer();
    if (busca === controle) busca = null;
    return ctx.decodeAudioData(bytes);
  }

  // O MP3 pode voltar com um respiro de codificação nas pontas. O laço usa só o trecho útil.
  function miolo(buffer, segundos) {
    const sobra = buffer.duration - segundos;
    if (!segundos || sobra < .002 || sobra > .2) return { inicio: 0, fim: 0 }; // fim 0 = buffer inteiro
    const amostras = buffer.getChannelData(0), limite = Math.floor(sobra * buffer.sampleRate);
    let i = 0;
    while (i < limite && Math.abs(amostras[i]) < 1e-4) i++;
    const inicio = i / buffer.sampleRate;
    return { inicio, fim: inicio + segundos };
  }

  /* ---- Escolha e ordem ---------------------------------------------------- */
  function embaralhar() {
    const resto = itens.musica.filter((m) => m !== atual);
    for (let i = resto.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [resto[i], resto[j]] = [resto[j], resto[i]];
    }
    return atual.tipo === "musica" ? [atual, ...resto] : resto;
  }

  function pular(passo) {
    const sorteia = atual.tipo === "musica" && prefs.aleatorio;
    if (sorteia && !fila) fila = embaralhar();
    let lista = sorteia ? fila : itens[atual.tipo];
    let i = lista.indexOf(atual) + passo;
    if (sorteia && i >= lista.length) { lista = fila = embaralhar(); i = 1; } // volta nova, ordem nova
    trocar(lista[(i + lista.length) % lista.length], ativo());
    if (!painel.hidden && aba === atual.tipo && !ui[aba].contains(document.activeElement)) rolarAteAtual();
  }

  function escolher(item) {
    if (item === atual) { alternar(); return; }
    if (item.tipo === "musica" && fila) {
      // A escolhida entra logo depois da atual: Anterior continua fazendo sentido.
      fila = fila.filter((m) => m !== item);
      fila.splice(fila.indexOf(atual) + 1, 0, item);
    }
    trocar(item, true);
  }

  function trocar(item, tocarJa) {
    if (item === atual) { if (musicaNoAudio()) audio.currentTime = 0; }
    else if (!tocarJa) soltarArquivo();
    atual = item;
    prefs.item = item.id;
    if (item.cena !== undefined) prefs.scene = item.cena;
    salvar();
    if (tocarJa) tocar(); else parar("idle");
  }

  function definirMusicas(lista) {
    itens.musica = doCatalogo(lista, "musica");
    fila = null;
    const novo = itemSalvo();
    if (novo && novo.id !== atual.id) pausar();
    if (!ativo()) soltarArquivo();
    if (novo) atual = novo;
    if (!painel) return;
    montarLista("musica");
    mostrarAba(itens[aba].length ? aba : "ambiente");
    pintar();
  }

  /* ---- Interface ----------------------------------------------------------- */
  const svg = (miolo, cheio) => '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" fill="' + (cheio ? "currentColor" : "none") + '">' + miolo + "</svg>";
  const ICO = {
    nota: svg('<path d="M9 18V5l11-2v13"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/>'),
    tocar: svg('<path d="M8 5v14l11-7z"/>', true),
    pausar: svg('<path d="M7 5h3v14H7zM14 5h3v14h-3z"/>', true),
    cancelar: svg('<path d="M7 7h10v10H7z"/>', true),
    anterior: svg('<path d="M18 6v12l-9-6zM6 6v12"/>'),
    proxima: svg('<path d="M6 6v12l9-6zM18 6v12"/>'),
    aleatorio: svg('<path d="M3 6h3.5l9 12H20M3 18h3.5l2.2-3M13.3 9l2.2-3H20M17.5 3.5 20 6l-2.5 2.5M17.5 15.5 20 18l-2.5 2.5"/>'),
    repetir: svg('<path d="m17 3 3 3-3 3M20 6H8a4 4 0 0 0-4 4v1M7 21l-3-3 3-3M4 18h12a4 4 0 0 0 4-4v-1M11 11l1.5-1v4.5"/>'),
    volume: svg('<path d="M4 9v6h4l5 4V5L8 9H4zM16.5 8.5a5 5 0 0 1 0 7M19.5 6a9 9 0 0 1 0 12"/>'),
    seta: svg('<path d="m9 6 6 6-6 6"/>'),
  };
  const STATUS = { idle: "Pausado", busy: "Preparando…", play: "Tocando", error: "Não consegui tocar. Tente de novo." };

  let painel = null, aba = atual.tipo, arrastando = false;
  let elLateral, elAbrir, elRapido, elAtalho, ui;

  const mmss = (s) => Math.floor(s / 60) + ":" + String(Math.floor(s % 60)).padStart(2, "0");
  function escrever(el, txt) { if (el.textContent !== txt) el.textContent = txt; }

  function construir() {
    const slot = document.getElementById("slot-sons") || document.querySelector(".topbar__actions");
    if (!slot) return;

    elLateral = document.createElement("div");
    elLateral.className = "sons-lateral";
    elLateral.setAttribute("role", "group");
    elLateral.setAttribute("aria-label", "Player de sons");
    elLateral.innerHTML =
      '<button type="button" class="sons-abrir" aria-haspopup="dialog" aria-expanded="false" aria-controls="sons-painel">' +
      ICO.nota + '<span class="sons-abrir__txt">Sons</span></button>' +
      '<button type="button" class="sons-rapido"></button>';
    slot.appendChild(elLateral);
    elAbrir = elLateral.querySelector(".sons-abrir");
    elRapido = elLateral.querySelector(".sons-rapido");

    painel = document.createElement("section");
    painel.className = "sons-painel";
    painel.id = "sons-painel";
    painel.hidden = true;
    painel.setAttribute("role", "dialog");
    painel.setAttribute("aria-labelledby", "sons-titulo");
    painel.innerHTML = [
      '<div class="sons-topo"><strong id="sons-titulo">Sons</strong><small class="sons-status" role="status"></small>',
      '  <button type="button" class="icon-btn fechar sons-fechar" aria-label="Fechar o painel de sons">&times;</button></div>',
      '<div class="sons-agora"><b class="sons-nome"></b><small class="sons-detalhe"></small></div>',
      '<div class="sons-tempo"><input type="range" class="sons-posicao" min="0" max="1" step="1" value="0" aria-label="Posição da música">',
      '  <div aria-hidden="true"><span class="sons-decorrido"></span><span class="sons-duracao"></span></div></div>',
      '<div class="sons-controles">',
      '  <button type="button" class="sons-aleatorio" title="Ordem aleatória" aria-label="Ordem aleatória">' + ICO.aleatorio + "</button>",
      '  <button type="button" class="sons-anterior" title="Anterior" aria-label="Anterior">' + ICO.anterior + "</button>",
      '  <button type="button" class="sons-principal"></button>',
      '  <button type="button" class="sons-proxima" title="Próxima" aria-label="Próxima">' + ICO.proxima + "</button>",
      '  <button type="button" class="sons-repetir" title="Repetir esta música" aria-label="Repetir esta música">' + ICO.repetir + "</button>",
      "</div>",
      '<label class="sons-volume">' + ICO.volume + '<input type="range" min="0" max="100" step="1" aria-label="Volume dos sons"><output></output></label>',
      '<div class="sons-abas seg" role="tablist" aria-label="Tipo de som">',
      '  <button type="button" role="tab" id="sons-aba-musica" data-tipo="musica" aria-controls="sons-lista-musica">Músicas</button>',
      '  <button type="button" role="tab" id="sons-aba-ambiente" data-tipo="ambiente" aria-controls="sons-lista-ambiente">Ambientes</button>',
      "</div>",
      '<div class="sons-lista" id="sons-lista-musica" role="tabpanel" aria-labelledby="sons-aba-musica"></div>',
      '<div class="sons-lista" id="sons-lista-ambiente" role="tabpanel" aria-labelledby="sons-aba-ambiente"></div>',
    ].join("");
    document.body.appendChild(painel);

    const q = (s) => painel.querySelector(s);
    ui = {
      status: q(".sons-status"), nome: q(".sons-nome"), detalhe: q(".sons-detalhe"),
      tempo: q(".sons-tempo"), posicao: q(".sons-posicao"), decorrido: q(".sons-decorrido"), duracao: q(".sons-duracao"),
      principal: q(".sons-principal"), aleatorio: q(".sons-aleatorio"), repetir: q(".sons-repetir"),
      volume: q(".sons-volume input"), volumeTxt: q(".sons-volume output"), abas: q(".sons-abas"),
      musica: q("#sons-lista-musica"), ambiente: q("#sons-lista-ambiente"),
    };

    elAbrir.addEventListener("click", () => { if (painel.hidden) abrir(); else fechar(true); });
    elAbrir.setAttribute("aria-keyshortcuts", "S");
    document.addEventListener("keydown", (e) => {
      if (e.defaultPrevented || e.repeat || e.isComposing || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey ||
          (e.key !== "s" && e.key !== "S") || e.target.isContentEditable ||
          e.target.closest?.("textarea, input, select, [role=textbox]") || document.querySelector("dialog[open]")) return;
      e.preventDefault();
      if (painel.hidden) abrir(); else fechar(true);
    });
    elRapido.addEventListener("click", alternar);
    ui.principal.addEventListener("click", alternar);
    q(".sons-fechar").addEventListener("click", () => fechar(true));
    q(".sons-anterior").addEventListener("click", () => pular(-1));
    q(".sons-proxima").addEventListener("click", () => pular(1));
    ui.aleatorio.addEventListener("click", () => {
      prefs.aleatorio = !prefs.aleatorio;
      fila = null;
      salvar(); pintar();
    });
    ui.repetir.addEventListener("click", () => {
      prefs.repetir = !prefs.repetir;
      if (audio) audio.loop = prefs.repetir;
      salvar(); pintar();
    });
    ui.volume.addEventListener("input", () => {
      prefs.volume = +ui.volume.value;
      if (audio) audio.volume = ganho();
      if (mestre) mestre.gain.setTargetAtTime(ganho(), ctx.currentTime, .045);
      salvar(); pintarVolume();
    });
    // Enquanto arrasta, só o relógio acompanha; o som salta ao soltar.
    ui.posicao.addEventListener("input", () => { arrastando = true; pintarPosicao(+ui.posicao.value); });
    ui.posicao.addEventListener("change", () => {
      arrastando = false;
      if (musicaNoAudio()) audio.currentTime = +ui.posicao.value;
      pintarTempo();
    });
    // Arrastar e voltar ao mesmo ponto não gera "change": sem isto o relógio pararia.
    ["pointerup", "pointercancel"].forEach((n) => ui.posicao.addEventListener(n, () => setTimeout(() => { arrastando = false; }, 60)));
    ui.abas.addEventListener("click", (e) => {
      const b = e.target.closest("[data-tipo]");
      if (b) { mostrarAba(b.dataset.tipo); rolarAteAtual(); }
    });
    painel.addEventListener("keydown", teclasDoPainel);

    // Na captura, antes de qualquer stopPropagation e de a lista mudar.
    document.addEventListener("click", (e) => {
      if (!painel.hidden && !painel.contains(e.target) && !elLateral.contains(e.target)) fechar(false);
    }, true);
    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape" || painel.hidden || document.querySelector("dialog[open]")) return;
      e.preventDefault();
      e.stopPropagation(); // Esc fecha uma camada por vez
      fechar(true);
    }, true);
    window.addEventListener("pagehide", pausar);

    montarLista("musica");
    montarLista("ambiente");
    mostrarAba(aba);
    ligarPomodoro();
    ligarTeclasDeMidia();
    pintarVolume();
    pintar();
  }

  function montarLista(tipo) {
    ui[tipo].replaceChildren(...itens[tipo].map((item) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "sons-item";
      b.dataset.id = item.id;
      b.innerHTML = '<span class="sons-ondas" aria-hidden="true"><i></i><i></i><i></i></span><span class="sons-item__nome"></span>';
      b.querySelector(".sons-item__nome").textContent = item.nome;
      if (tipo === "musica" && item.segundos) {
        const d = document.createElement("small");
        d.textContent = mmss(item.segundos);
        b.appendChild(d);
      }
      b.addEventListener("click", () => escolher(item));
      return b;
    }));
    // Sem músicas nesta instalação, as abas não têm função.
    ui.abas.hidden = !itens.musica.length || !itens.ambiente.length;
  }

  function mostrarAba(tipo) {
    aba = tipo;
    ui.abas.querySelectorAll("[data-tipo]").forEach((b) => {
      const on = b.dataset.tipo === tipo;
      b.classList.toggle("on", on);
      b.setAttribute("aria-selected", String(on));
      b.tabIndex = on ? 0 : -1;
    });
    ui.musica.hidden = tipo !== "musica";
    ui.ambiente.hidden = tipo !== "ambiente";
  }

  function rolarAteAtual() {
    const lista = ui[aba], item = lista.querySelector("[aria-current]");
    lista.scrollTop = item ? item.offsetTop - (lista.clientHeight - item.offsetHeight) / 2 : 0;
  }

  function teclasDoPainel(e) {
    const item = e.target.closest(".sons-item"), tab = e.target.closest("[role=tab]");
    if (item) {
      const todos = [...ui[aba].children], i = todos.indexOf(item);
      const alvo = { ArrowDown: todos[i + 1], ArrowUp: todos[i - 1], Home: todos[0], End: todos[todos.length - 1] }[e.key];
      if (alvo) {
        item.tabIndex = -1;
        alvo.tabIndex = 0;
        alvo.focus();
      }
      if (/^(ArrowDown|ArrowUp|Home|End)$/.test(e.key)) e.preventDefault();
    } else if (tab && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      e.preventDefault();
      mostrarAba(aba === "musica" ? "ambiente" : "musica");
      rolarAteAtual();
      ui.abas.querySelector(".on").focus();
    }
    // Estas teclas operam o player; os atalhos de letra e número seguem para o quadro.
    if (/^(Arrow|Home$|End$|Page|Enter$| $)/.test(e.key)) e.stopPropagation();
  }

  function abrir() {
    if (!painel) return;
    const pomo = document.querySelector(".pomo-painel");
    if (pomo && !pomo.hidden) pomo.querySelector(".pomo-fechar").click(); // só esconde; o cronômetro segue
    if (window.abrirLateral) window.abrirLateral(false); // no celular, o menu Mais dá lugar ao painel
    painel.hidden = false;
    elAbrir.setAttribute("aria-expanded", "true");
    painel.scrollTop = 0;
    mostrarAba(atual.tipo);
    pintarTempo();
    rolarAteAtual();
    ui.principal.focus({ preventScroll: true });
  }

  function fechar(devolverFoco) {
    if (!painel || painel.hidden) return;
    painel.hidden = true;
    arrastando = false;
    elAbrir.setAttribute("aria-expanded", "false");
    if (!devolverFoco) return;
    const noCelular = window.matchMedia("(max-width: 860px)").matches;
    ((noCelular && document.getElementById("btn-mais")) || elAbrir).focus({ preventScroll: true });
  }

  // O Pomodoro ganha só um atalho. Se ele abrir (inclusive pelo alarme), tem a vez na tela.
  function ligarPomodoro() {
    const pomo = document.querySelector(".pomo-painel");
    if (!pomo) return;
    elAtalho = document.createElement("button");
    elAtalho.type = "button";
    elAtalho.className = "sons-atalho";
    elAtalho.innerHTML = ICO.nota + "<span><b>Sons de concentração</b><small></small></span>" + ICO.seta;
    elAtalho.addEventListener("click", abrir);
    pomo.appendChild(elAtalho);
    new MutationObserver(() => { if (!pomo.hidden) fechar(false); })
      .observe(pomo, { attributes: true, attributeFilter: ["hidden"] });
  }

  function ligarTeclasDeMidia() {
    if (!navigator.mediaSession) return;
    const acoes = { play: () => { if (!ativo()) tocar(); }, pause: pausar, previoustrack: () => pular(-1), nexttrack: () => pular(1) };
    Object.keys(acoes).forEach((n) => { try { navigator.mediaSession.setActionHandler(n, acoes[n]); } catch (e) {} });
  }

  /* ---- Pintura -------------------------------------------------------------- */
  function mostrar(novo) { estado = novo; pintar(); }

  function pintarBotao(b) {
    const acao = estado === "busy" ? ["cancelar", "Cancelar"] : estado === "play" ? ["pausar", "Pausar som"] : ["tocar", "Ouvir som"];
    if (b.dataset.icone !== acao[0]) { b.dataset.icone = acao[0]; b.innerHTML = ICO[acao[0]]; }
    b.title = acao[1] + ": " + atual.nome;
    b.setAttribute("aria-label", b.title);
  }

  function pintar() {
    if (!painel) return;
    const musica = atual.tipo === "musica", tocando = estado === "play";
    const lista = itens[atual.tipo];

    elLateral.classList.toggle("tocando", tocando);
    escrever(elAbrir.querySelector(".sons-abrir__txt"), tocando ? atual.nome : "Sons");
    const rotulo = tocando ? "Sons, tocando " + atual.nome : "Sons";
    elAbrir.title = rotulo + " (S)";
    elAbrir.setAttribute("aria-label", rotulo);
    pintarBotao(elRapido);
    pintarBotao(ui.principal);
    const mais = document.getElementById("btn-mais");
    if (mais) mais.classList.toggle("com-som", tocando);
    if (elAtalho) escrever(elAtalho.querySelector("small"), atual.nome + (tocando ? ", tocando" : ""));

    painel.classList.toggle("tocando", tocando);
    escrever(ui.status, STATUS[estado]);
    ui.status.classList.toggle("erro", estado === "error");
    escrever(ui.nome, atual.nome);
    escrever(ui.detalhe, musica ? "Música " + (lista.indexOf(atual) + 1) + " de " + lista.length : "Ambiente contínuo");
    ui.tempo.hidden = !musica;
    [[ui.aleatorio, prefs.aleatorio], [ui.repetir, prefs.repetir]].forEach(([b, on]) => {
      b.classList.toggle("fora", !musica); // guarda o lugar para o play não dançar
      b.setAttribute("aria-pressed", String(on));
    });

    ["musica", "ambiente"].forEach((tipo) => {
      [...ui[tipo].children].forEach((b, i) => {
        const on = b.dataset.id === atual.id;
        if (on) b.setAttribute("aria-current", "true"); else b.removeAttribute("aria-current");
        b.tabIndex = on || (tipo !== atual.tipo && i === 0) ? 0 : -1;
      });
    });
    pintarTempo();

    const ms = navigator.mediaSession;
    if (!ms) return;
    if (ativo() && window.MediaMetadata && (!ms.metadata || ms.metadata.title !== atual.nome)) {
      ms.metadata = new MediaMetadata({ title: atual.nome, artist: "Atividades" });
    }
    ms.playbackState = ativo() ? "playing" : "paused";
  }

  function pintarVolume() {
    ui.volume.value = prefs.volume;
    ui.volumeTxt.textContent = prefs.volume + "%";
    ui.volume.setAttribute("aria-valuetext", prefs.volume + "%");
  }

  function duracaoAtual() {
    return musicaNoAudio() && Number.isFinite(audio.duration) ? audio.duration : atual.segundos;
  }
  function pintarPosicao(s) {
    escrever(ui.decorrido, mmss(s));
    ui.posicao.setAttribute("aria-valuetext", mmss(s) + " de " + mmss(duracaoAtual()));
  }
  function pintarTempo() {
    if (!painel || painel.hidden || atual.tipo !== "musica") return;
    ui.posicao.disabled = !musicaNoAudio();
    if (ui.posicao.disabled) arrastando = false;
    if (arrastando) return;
    const pos = musicaNoAudio() ? audio.currentTime : 0;
    ui.posicao.max = Math.max(1, Math.floor(duracaoAtual()));
    ui.posicao.value = Math.floor(pos);
    escrever(ui.duracao, mmss(duracaoAtual()));
    pintarPosicao(pos);
  }

  window.KanbanPlayer = { abrir, fechar: () => fechar(false), definirMusicas };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", construir, { once: true });
  else construir();
})();
