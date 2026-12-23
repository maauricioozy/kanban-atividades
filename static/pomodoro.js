/* ==========================================================================
   Pomodoro: cronometro de foco autocontido. Cria o proprio botao na topbar e
   o painel flutuante (nao depende de marcacao no index alem da inclusao deste
   arquivo). Persiste no localStorage e sobrevive a recarga da pagina.
   Tecnica classica: 25 min de foco, 5 de pausa curta, 15 de pausa longa a cada
   4 focos. Os tempos sao ajustaveis no proprio painel.
   ========================================================================== */
"use strict";
(function () {
  const CHAVE = "kanban-pomodoro";
  const PADRAO = { foco: 25, curta: 5, longa: 15, ate_longa: 4 };
  const ORDEM_LABEL = { foco: "Foco", curta: "Pausa curta", longa: "Pausa longa" };
  const ALARME_LIMITE_MS = 60 * 1000;

  // Estado persistido
  let s = carregar();

  // Runtime
  let handle = null;

  function carregar() {
    let base = {
      cfg: Object.assign({}, PADRAO),
      modo: "foco",
      atividade: null, trecho: null,
      restante: PADRAO.foco * 60, // segundos
      rodando: false,
      fim_ts: null, // epoch ms do termino quando rodando
      focos_data: hojeStr(),
      focos_n: 0,
      ciclo: 0, // focos concluidos no ciclo atual (para a pausa longa)
      alarme: false,
      alarme_inicio_ts: null,
      alarme_origem: null,
    };
    try {
      const salvo = JSON.parse(localStorage.getItem(CHAVE) || "{}");
      base = Object.assign(base, salvo);
      base.cfg = Object.assign({}, PADRAO, salvo.cfg || {});
    } catch (e) {}
    // Zera o contador de focos quando vira o dia.
    if (base.focos_data !== hojeStr()) { base.focos_data = hojeStr(); base.focos_n = 0; }
    // Se estava rodando, recalcula o restante pelo timestamp de termino.
    if (base.rodando && base.fim_ts) {
      base.restante = Math.max(0, Math.round((base.fim_ts - Date.now()) / 1000));
    }
    // O alerta persiste após recarga, mas nunca deixa a próxima fase rodando.
    if (base.alarme) {
      base.rodando = false;
      base.fim_ts = null;
      if (!base.alarme_inicio_ts) base.alarme_inicio_ts = Date.now();
    }
    return base;
  }
  function salvar() { try { localStorage.setItem(CHAVE, JSON.stringify(s)); } catch (e) {} }
  function hojeStr() {
    // Data LOCAL (a de UTC virava o dia às 21h de Brasília e zerava os focos antes da hora).
    const d = new Date();
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }
  function totalDoModo(modo) { return (s.cfg[modo === "foco" ? "foco" : modo] || PADRAO[modo]) * 60; }
  function mmss(seg) {
    const m = Math.floor(seg / 60), x = seg % 60;
    return String(m).padStart(2, "0") + ":" + String(x).padStart(2, "0");
  }

  /* ---- Som (Web Audio, sem arquivo externo) ----------------------------- */
  let audioCtx = null;
  let alarmeHandle = null;
  let alarmeOsciladores = [];

  function garantirAudio() {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    return audioCtx;
  }

  function pararSomAlarme() {
    clearTimeout(alarmeHandle);
    alarmeHandle = null;
    alarmeOsciladores.forEach((o) => { try { o.stop(); } catch (e) {} });
    alarmeOsciladores = [];
  }

  function agendarTom(ctx, quando, frequencia) {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.connect(g); g.connect(ctx.destination);
    o.type = "sine";
    o.frequency.value = frequencia;
    g.gain.setValueAtTime(0.0001, quando);
    g.gain.exponentialRampToValueAtTime(0.24, quando + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, quando + 0.25);
    o.start(quando); o.stop(quando + 0.26);
    alarmeOsciladores.push(o);
  }

  function agendarSequencia(ctx, inicio, duracao) {
    for (let t = 0; t < duracao; t += 2) {
      agendarTom(ctx, inicio + t, 880);
      if (t + 0.32 < duracao) agendarTom(ctx, inicio + t + 0.32, 1046);
    }
  }

  function prepararSomFim(fimTs) {
    pararSomAlarme();
    const atrasoMs = Math.max(0, fimTs - Date.now());
    try {
      const ctx = garantirAudio();
      const agendar = () => {
        if (!s.rodando || s.fim_ts !== fimTs || ctx.state !== "running") return;
        const atraso = Math.max(0, (fimTs - Date.now()) / 1000);
        // O relógio do áudio mantém o alarme pontual mesmo com a aba em segundo plano.
        agendarSequencia(ctx, ctx.currentTime + atraso, ALARME_LIMITE_MS / 1000);
      };
      if (ctx.state === "suspended") ctx.resume().then(agendar).catch(() => {});
      else agendar();
    } catch (e) {}
    alarmeHandle = setTimeout(pararSomAlarme, atrasoMs + ALARME_LIMITE_MS + 250);
  }

  function tocarAlarme() {
    pararSomAlarme();
    if (!s.alarme || !s.alarme_inicio_ts) return;
    const restanteMs = ALARME_LIMITE_MS - (Date.now() - s.alarme_inicio_ts);
    if (restanteMs <= 0) return;

    const agendar = () => {
      if (!s.alarme || Date.now() - s.alarme_inicio_ts >= ALARME_LIMITE_MS || audioCtx.state !== "running") return;
      const duracao = Math.max(0, (ALARME_LIMITE_MS - (Date.now() - s.alarme_inicio_ts)) / 1000);
      const inicio = audioCtx.currentTime + 0.05;
      // Agenda a sequência inteira no relógio do áudio, que não é atrasado por aba em segundo plano.
      agendarSequencia(audioCtx, inicio, duracao);
    };

    try {
      const ctx = garantirAudio();
      if (ctx.state === "suspended") ctx.resume().then(agendar).catch(() => {});
      else agendar();
    } catch (e) {}
    alarmeHandle = setTimeout(pararSomAlarme, restanteMs + 250);
  }

  function silenciarAlarme() {
    if (!s.alarme) return;
    s.alarme = false;
    s.alarme_inicio_ts = null;
    s.alarme_origem = null;
    pararSomAlarme();
    salvar();
    pintar();
  }

  /* ---- Construcao da interface ------------------------------------------ */
  let elBtn, elTempoBtn, elPainel, elDisplay, elModoNome, elAnel, elFocos, elBtnPrincipal, elAbas;
  let elAlerta, elAlertaTexto, elBtnSilenciar;
  const CIRC = 2 * Math.PI * 52; // raio 52 do anel

  function construir() {
    // Botao na topbar (entre as acoes, antes de "Nova atividade")
    const slot = document.getElementById("slot-foco");
    const acoes = slot || document.querySelector(".topbar__actions");
    elBtn = document.createElement("button");
    elBtn.className = "btn btn--ghost pomo-botao";
    elBtn.type = "button";
    elBtn.title = "Cronometro de foco (Pomodoro)";
    elBtn.innerHTML = '<span class="pomo-tomate" aria-hidden="true"></span><span class="pomo-botao__txt">Foco</span>';
    elTempoBtn = elBtn.querySelector(".pomo-botao__txt");
    const ancora = document.getElementById("btn-nova");
    if (acoes && ancora && ancora.parentNode === acoes) acoes.insertBefore(elBtn, ancora);
    else if (acoes) acoes.appendChild(elBtn);

    // Painel flutuante
    elPainel = document.createElement("div");
    elPainel.className = "pomo-painel";
    elPainel.hidden = true;
    elPainel.innerHTML = [
      '<div class="pomo-painel__topo">',
      '  <strong class="pomo-painel__titulo">Pomodoro</strong>',
      '  <button class="icon-btn fechar pomo-fechar" type="button" aria-label="Fechar">&times;</button>',
      '</div>',
      '<div class="pomo-vinculo" hidden><span></span><button type="button" title="Desvincular a atividade" aria-label="Desvincular a atividade">×</button></div>',
      '<div class="pomo-abas" role="tablist">',
      '  <button class="pomo-aba" data-modo="foco" type="button">Foco</button>',
      '  <button class="pomo-aba" data-modo="curta" type="button">Pausa</button>',
      '  <button class="pomo-aba" data-modo="longa" type="button">Longa</button>',
      '</div>',
      '<div class="pomo-relogio">',
      '  <svg viewBox="0 0 120 120" class="pomo-anel">',
      '    <circle class="pomo-anel__trilho" cx="60" cy="60" r="52"></circle>',
      '    <circle class="pomo-anel__progresso" cx="60" cy="60" r="52" transform="rotate(-90 60 60)"></circle>',
      '  </svg>',
      '  <div class="pomo-relogio__centro">',
      '    <span class="pomo-display">25:00</span>',
      '    <span class="pomo-modo-nome">Foco</span>',
      '  </div>',
      '</div>',
      '<div class="pomo-acoes">',
      '  <button class="btn btn--primario pomo-principal" type="button">Iniciar</button>',
      '  <button class="btn btn--ghost pomo-pular" type="button" title="Pular para o proximo">Pular</button>',
      '  <button class="btn btn--ghost pomo-zerar" type="button" title="Zerar o tempo">Zerar</button>',
      '</div>',
      '<div class="pomo-alerta" role="alert" hidden>',
      '  <span class="pomo-alerta__texto"></span>',
      '  <button class="btn btn--ghost pomo-silenciar" type="button">Silenciar alarme</button>',
      '</div>',
      '<div class="pomo-rodape">',
      '  <span class="pomo-focos">0 focos hoje</span>',
      '  <button class="pomo-ajustar" type="button">Ajustar tempos</button>',
      '</div>',
      '<div class="pomo-cfg" hidden>',
      '  <label>Foco <input type="number" min="1" max="90" class="pomo-cfg-foco"></label>',
      '  <label>Pausa <input type="number" min="1" max="60" class="pomo-cfg-curta"></label>',
      '  <label>Longa <input type="number" min="1" max="60" class="pomo-cfg-longa"></label>',
      '</div>',
    ].join("");
    document.body.appendChild(elPainel);

    elDisplay = elPainel.querySelector(".pomo-display");
    elModoNome = elPainel.querySelector(".pomo-modo-nome");
    elAnel = elPainel.querySelector(".pomo-anel__progresso");
    elFocos = elPainel.querySelector(".pomo-focos");
    elBtnPrincipal = elPainel.querySelector(".pomo-principal");
    elAbas = Array.from(elPainel.querySelectorAll(".pomo-aba"));
    elAlerta = elPainel.querySelector(".pomo-alerta");
    elAlertaTexto = elPainel.querySelector(".pomo-alerta__texto");
    elBtnSilenciar = elPainel.querySelector(".pomo-silenciar");
    elAnel.style.strokeDasharray = CIRC;

    // Eventos
    elPainel.querySelector(".pomo-vinculo button").addEventListener("click", () => encerrar(s.atividade));
    elBtn.addEventListener("click", abreFecha);
    elPainel.querySelector(".pomo-fechar").addEventListener("click", () => mostrarPainel(false));
    elBtnPrincipal.addEventListener("click", alternarRodar);
    elBtnSilenciar.addEventListener("click", silenciarAlarme);
    elPainel.querySelector(".pomo-pular").addEventListener("click", pular);
    elPainel.querySelector(".pomo-zerar").addEventListener("click", zerar);
    elAbas.forEach((b) => b.addEventListener("click", () => trocarModo(b.dataset.modo, true)));
    elPainel.querySelector(".pomo-ajustar").addEventListener("click", toggleCfg);
    elPainel.querySelector(".pomo-cfg-foco").addEventListener("change", aplicarCfg);
    elPainel.querySelector(".pomo-cfg-curta").addEventListener("change", aplicarCfg);
    elPainel.querySelector(".pomo-cfg-longa").addEventListener("change", aplicarCfg);
    // Atalho: tecla F abre/fecha (fora de campos de texto)
    document.addEventListener("keydown", (e) => {
      const alvo = e.target || {};
      const digitando = /input|textarea|select/i.test(alvo.tagName || "") || alvo.isContentEditable;
      const dialogoAberto = !!document.querySelector("dialog[open]");
      if (e.key && e.key.toLowerCase() === "f" && !digitando && !dialogoAberto && !e.isComposing && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
        abreFecha();
      }
    });
  }

  /* ---- Visibilidade do painel ------------------------------------------- */
  function abreFecha() { mostrarPainel(elPainel.hidden); }
  function mostrarPainel(v) {
    elPainel.hidden = !v;
    elPainel.classList.toggle("is-aberto", v);
    if (v) sincronizarCfgInputs();
  }

  /* ---- Logica do cronometro --------------------------------------------- */
  function alternarRodar() {
    if (s.rodando) pausar();
    else {
      silenciarAlarme();
      iniciar();
    }
  }

  // O tempo já transcorrido de cada trecho é enviado com a mesma chave em todas as abas.
  const PREFIXO = "kanban-trecho:";
  const emEnvio = new Set();
  let avisoPendente = false;
  async function enviar(item) {
    const k = PREFIXO + item.chave;
    if (!window.apiJSON || emEnvio.has(k)) return;
    emEnvio.add(k);
    try {
      const { id, ...dados } = item;
      const resposta = await window.apiJSON("/api/atividades/" + id + "/foco", {
        method: "POST", body: JSON.stringify(dados), keepalive: true,
      });
      const a = window.estado?.atividades.find(x => x.id === id);
      if (a) a.foco_segundos = resposta.foco_segundos;
      const tag = document.querySelector('.card[data-id="' + id + '"] .foco-total');
      if (tag) tag.textContent = window.duracaoFoco(resposta.foco_segundos);
      const salvo = JSON.parse(localStorage.getItem(k));
      if (salvo && salvo.segundos <= item.segundos) localStorage.removeItem(k);
      avisoPendente = false;
    } catch (e) {
      if (!avisoPendente) window.toast?.("Tempo de foco pendente. Vou tentar sincronizar novamente.", "aviso");
      avisoPendente = true;
    } finally { emEnvio.delete(k); }
  }
  function reenviar() {
    try {
      Object.keys(localStorage).filter(k => k.startsWith(PREFIXO)).forEach(k => {
        const item = JSON.parse(localStorage.getItem(k));
        if (item) enviar(item);
      });
    } catch {}
  }
  function registrarTrecho(fechou) {
    if (!s.trecho || !s.atividade || s.modo !== "foco") return;
    const fim = Math.min(Date.now(), s.fim_ts || Date.now());
    const segundos = Math.min(5400, Math.round((fim - s.trecho.inicio_ms) / 1000));
    const item = { ...s.trecho, id: s.atividade, segundos };
    if (fechou) s.trecho = null;
    if (segundos < 1) return;
    try { localStorage.setItem(PREFIXO + item.chave, JSON.stringify(item)); } catch {}
    enviar(item);
  }
  function encerrar(id) {
    if (!id || s.atividade !== id) return;
    if (s.rodando && s.modo === "foco") pausar();
    s.atividade = null;
    s.trecho = null;
    if (s.modo === "foco") s.restante = totalDoModo("foco");
    salvar(); pintar();
  }
  function alternar(id) {
    if (s.atividade !== id || s.modo !== "foco") {
      if (s.rodando && !confirm("Interromper o cronômetro atual e começar o foco nesta atividade?")) return;
      trocarModo("foco", true);
      s.atividade = id;
    }
    alternarRodar();
    mostrarPainel(true);
  }
  function pintarVinculo() {
    const alvo = elPainel?.querySelector(".pomo-vinculo");
    if (!alvo) return;
    const tarefa = window.estado?.atividades.find(a => a.id === s.atividade);
    alvo.hidden = !s.atividade;
    const titulo = tarefa?.titulo || (s.atividade ? "Atividade #" + s.atividade : "");
    if (alvo.firstChild.textContent !== titulo) alvo.firstChild.textContent = titulo;
    document.querySelectorAll("[data-foco-id]").forEach(b => {
      const ativa = s.atividade === Number(b.dataset.focoId) && s.modo === "foco";
      const txt = ativa ? (s.rodando ? "Pausar " : "Retomar ") + mmss(s.restante) : "Focar";
      if (b.textContent !== txt) b.textContent = txt;
      b.classList.toggle("rodando", ativa && s.rodando);
      b.closest(".card")?.classList.toggle("em-foco", ativa && s.rodando);
    });
  }
  window.focoAtividade = { alternar, encerrar, atualizar() {
    if (s.atividade && window.estado?.listaCompleta &&
        !window.estado.atividades.some(a => a.id === s.atividade && a.estado === "em_execucao")) encerrar(s.atividade);
    pintarVinculo();
  } };
  window.addEventListener("pagehide", () => registrarTrecho(false));
  window.addEventListener("online", reenviar);
  window.addEventListener("storage", e => {
    if (e.key !== CHAVE || !e.newValue || !elPainel) return;
    clearTimeout(handle);
    pararSomAlarme();
    s = carregar();
    if (s.rodando) loop();
    else pintar();
  });
  async function sincronizarFoco() {
    const id = s.atividade;
    if (id && window.apiJSON) {
      try {
        const atual = await window.apiJSON("/api/atividades/" + id);
        if (atual.estado !== "em_execucao") encerrar(id);
      } catch (e) { if (e.status === 404) encerrar(id); }
    }
    registrarTrecho(false);
    reenviar();
  }
  setInterval(sincronizarFoco, 30000);
  window.addEventListener("load", reenviar);

  function iniciar() {
    if (s.restante <= 0) s.restante = totalDoModo(s.modo);
    s.rodando = true;
    s.fim_ts = Date.now() + s.restante * 1000;
    if (s.modo === "foco" && s.atividade) s.trecho = { chave: crypto.randomUUID(), inicio_ms: Date.now() };
    salvar();
    loop();
    recuarTela();
    // "Acorda" o audio no gesto do usuario (politica de autoplay dos navegadores)
    prepararSomFim(s.fim_ts);
    pintar();
  }
  // M13: ao iniciar, o resto da tela recua de leve e volta; o painel do foco fica parado.
  function recuarTela() {
    const alvo = document.querySelector(".principal");
    if (!alvo || !alvo.animate || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    alvo.animate([{ transform: "none" }, { transform: "scale(.99)", opacity: 0.92, offset: 0.4 }, { transform: "none" }],
      { duration: 520, easing: "cubic-bezier(.2,0,0,1)" });
  }
  function pulsarAnel() {
    const svg = elPainel && elPainel.querySelector(".pomo-anel");
    if (!svg || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    svg.classList.remove("is-pulso");
    void svg.getBoundingClientRect();
    svg.classList.add("is-pulso");
    setTimeout(() => svg.classList.remove("is-pulso"), 950);
  }
  function pausar() {
    registrarTrecho(true);
    s.rodando = false;
    s.restante = Math.max(0, Math.round((s.fim_ts - Date.now()) / 1000));
    s.fim_ts = null;
    clearTimeout(handle);
    pararSomAlarme();
    salvar();
    pintar();
  }
  function zerar() {
    registrarTrecho(true);
    silenciarAlarme();
    pararSomAlarme();
    s.rodando = false; s.fim_ts = null;
    s.restante = totalDoModo(s.modo);
    clearTimeout(handle);
    salvar(); pintar();
  }
  function pular() { silenciarAlarme(); concluirFase(false); }

  function trocarModo(modo, manual) {
    registrarTrecho(true);
    silenciarAlarme();
    pararSomAlarme();
    s.modo = modo;
    s.restante = totalDoModo(modo);
    s.rodando = false; s.fim_ts = null;
    clearTimeout(handle);
    salvar(); pintar();
  }

  function loop() {
    clearTimeout(handle);
    if (!s.rodando) return;
    s.restante = Math.max(0, Math.round((s.fim_ts - Date.now()) / 1000));
    pintar();
    if (s.restante <= 0) { concluirFase(true); return; }
    handle = setTimeout(loop, 250);
  }

  // Termina a fase atual. tocou=true quando chegou ao fim naturalmente.
  function concluirFase(tocou) {
    registrarTrecho(true);
    const eraFoco = s.modo === "foco";
    const fimPrevistoTs = s.fim_ts || Date.now();
    clearTimeout(handle);
    pararSomAlarme();
    s.rodando = false; s.fim_ts = null;

    if (eraFoco) {
      if (tocou) { s.focos_n += 1; s.focos_data = hojeStr(); }
      s.ciclo += 1;
      const vaiLonga = s.ciclo >= (s.cfg.ate_longa || 4);
      if (vaiLonga) s.ciclo = 0;
      s.modo = vaiLonga ? "longa" : "curta";
    } else {
      s.modo = "foco";
    }
    s.restante = totalDoModo(s.modo);
    if (tocou) {
      s.alarme = true;
      s.alarme_inicio_ts = fimPrevistoTs;
      s.alarme_origem = eraFoco ? "foco" : "pausa";
      salvar();
      pintar();
      mostrarPainel(true);
      pulsarAnel();
      tocarAlarme();
      notificar(eraFoco ? "Foco concluído. Clique para iniciar a pausa." : "Pausa encerrada. Clique para iniciar o foco.");
    } else {
      salvar(); pintar();
    }
  }

  function notificar(msg) {
    // Toast do app se existir; senao, so o titulo da aba pisca via pintar().
    try { if (typeof window.toast === "function") window.toast(msg); } catch (e) {}
    try {
      if ("Notification" in window && Notification.permission === "granted") {
        new Notification("Pomodoro", { body: msg, silent: true });
      }
    } catch (e) {}
  }

  /* ---- Pintura ----------------------------------------------------------- */
  function pintar() {
    const total = totalDoModo(s.modo);
    const txt = mmss(s.restante);
    const alarmeAtivo = !!s.alarme;
    if (elDisplay) elDisplay.textContent = txt;
    if (elModoNome) elModoNome.textContent = ORDEM_LABEL[s.modo];
    if (elBtnPrincipal) {
      elBtnPrincipal.textContent = s.rodando ? "Pausar" : (s.restante < total ? "Retomar" : (s.modo === "foco" ? "Iniciar foco" : "Iniciar pausa"));
    }
    if (elFocos) elFocos.textContent = s.focos_n + (s.focos_n === 1 ? " foco hoje" : " focos hoje");
    if (elAlerta) elAlerta.hidden = !alarmeAtivo;
    if (elAlertaTexto && alarmeAtivo) {
      elAlertaTexto.textContent = s.alarme_origem === "foco" ? "Foco concluído. A pausa está parada." : "Pausa concluída. O foco está parado.";
    }

    // Anel de progresso (quanto ja passou)
    if (elAnel) {
      // Contínuo: com o cronômetro andando, usa os milissegundos que faltam, não o segundo inteiro.
      const resta = s.rodando && s.fim_ts ? Math.max(0, (s.fim_ts - Date.now()) / 1000) : s.restante;
      const frac = total ? Math.min(1, (total - resta) / total) : 0;
      elAnel.style.strokeDashoffset = CIRC * (1 - frac);
    }
    // Estado de cor por modo no painel e no botao
    if (elPainel) elPainel.dataset.modo = s.modo;
    if (elPainel) elPainel.classList.toggle("is-rodando", s.rodando);
    if (elPainel) elPainel.classList.toggle("is-alarme", alarmeAtivo);
    elAbas.forEach((b) => b.classList.toggle("is-ativo", b.dataset.modo === s.modo));

    // Botao da topbar mostra o tempo quando rodando
    if (elBtn) {
      elBtn.dataset.modo = s.modo;
      elBtn.classList.toggle("is-rodando", s.rodando);
      elBtn.classList.toggle("is-alarme", alarmeAtivo);
      if (elTempoBtn) elTempoBtn.textContent = alarmeAtivo ? "Alarme" : (s.rodando ? txt : "Foco");
    }
    // Titulo da aba (visivel mesmo em outra aba)
    pintarVinculo();
    const baseTitulo = "Atividades";
    if (alarmeAtivo) {
      document.title = (s.alarme_origem === "foco" ? "⏰ Foco concluído" : "⏰ Pausa concluída") + " | " + baseTitulo;
    } else {
      document.title = s.rodando ? (txt + " " + (s.modo === "foco" ? "foco" : "pausa") + " | " + baseTitulo) : baseTitulo;
    }
    // Sem salvar() aqui: o laço pinta 4 vezes por segundo e o restante se recalcula
    // pelo fim_ts ao recarregar; quem muda estado já chama salvar() antes de pintar().
  }

  /* ---- Ajuste de tempos -------------------------------------------------- */
  function toggleCfg() {
    const c = elPainel.querySelector(".pomo-cfg");
    c.hidden = !c.hidden;
    if (!c.hidden) sincronizarCfgInputs();
  }
  function sincronizarCfgInputs() {
    elPainel.querySelector(".pomo-cfg-foco").value = s.cfg.foco;
    elPainel.querySelector(".pomo-cfg-curta").value = s.cfg.curta;
    elPainel.querySelector(".pomo-cfg-longa").value = s.cfg.longa;
  }
  function aplicarCfg() {
    const f = parseInt(elPainel.querySelector(".pomo-cfg-foco").value, 10);
    const c = parseInt(elPainel.querySelector(".pomo-cfg-curta").value, 10);
    const l = parseInt(elPainel.querySelector(".pomo-cfg-longa").value, 10);
    if (f > 0) s.cfg.foco = Math.min(90, f);
    if (c > 0) s.cfg.curta = Math.min(60, c);
    if (l > 0) s.cfg.longa = Math.min(60, l);
    if (!s.rodando) s.restante = totalDoModo(s.modo);
    salvar(); pintar();
  }

  /* ---- Inicio ------------------------------------------------------------ */
  function iniciarTudo() {
    construir();
    pintar();
    // Se a pagina recarregou no meio de uma contagem, retoma de onde parou.
    if (s.alarme) { mostrarPainel(true); tocarAlarme(); }
    else if (s.rodando && s.restante > 0) loop();
    else if (s.rodando) concluirFase(true);
    // Pede permissao de notificacao de forma discreta (so 1 vez)
    try {
      if ("Notification" in window && Notification.permission === "default") {
        elBtn.addEventListener("click", function once() { Notification.requestPermission(); elBtn.removeEventListener("click", once); }, { once: true });
      }
    } catch (e) {}
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", iniciarTudo);
  else iniciarTudo();
})();
