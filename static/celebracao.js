/* ==========================================================================
   Celebracao: som e efeito visual quando uma tarefa e concluida.
   Autocontido, no mesmo espirito do pomodoro.js: cria o proprio botao na
   topbar, guarda a preferencia no localStorage e nao depende de marcacao no
   index alem da inclusao deste arquivo.

   Uso pelo app.js:  Celebracao.comemorar({ x, y, grande })
     x, y    origem do efeito em coordenadas de tela (default: centro-baixo)
     grande  true forca fogos de artificio (mesa limpa, marco do dia)

   Escalada: toda conclusao ganha um som curto e confete; a cada 5 no dia, ou
   quando o app avisa que a mesa ficou limpa, viram fogos.
   ========================================================================== */
"use strict";
(function () {
  const CHAVE = "kanban-celebracao";
  const MARCO = 5; // a cada N conclusoes no dia, a comemoracao vira fogos
  // "Reduzir movimento" do sistema define o PADRAO do confete, e nao uma trava:
  // quem marca a caixa no painel quer ver, e a escolha explicita vence. Antes isso
  // travava o visual em silencio, e so o som saia (02/09/2026).
  const MENOS_MOVIMENTO = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const PADRAO = { som: true, visual: !MENOS_MOVIMENTO, volume: 0.7 };

  // Paleta da marca (terracota) + as cores semanticas das agencias.
  const CORES = ["#376878", "#F0876E", "#C24A30", "#1B1B1B", "#9C9C9C", "#E6E6E6", "#FFFFFF"];
  const CORES_FOGO = ["#376878", "#F0876E", "#C24A30", "#FBEDE9", "#FFFFFF", "#9C9C9C"];

  let s = carregar();

  function carregar() {
    let base = Object.assign({}, PADRAO, { dia: hojeStr(), n: 0 });
    try {
      const salvo = JSON.parse(localStorage.getItem(CHAVE) || "{}");
      base = Object.assign(base, salvo);
    } catch (e) {}
    if (base.dia !== hojeStr()) { base.dia = hojeStr(); base.n = 0; }
    if (typeof base.volume !== "number" || base.volume < 0 || base.volume > 1) base.volume = PADRAO.volume;
    return base;
  }
  function salvar() { try { localStorage.setItem(CHAVE, JSON.stringify(s)); } catch (e) {} }
  function hojeStr() {
    const d = new Date();
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }

  /* ---- Som (Web Audio, sem arquivo externo) ----------------------------- */
  let ctx = null;
  let mestre = null;

  function audio() {
    if (!ctx) {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      mestre = ctx.createGain();
      mestre.connect(ctx.destination);
    }
    mestre.gain.value = s.volume;
    // O navegador so libera o audio depois de um gesto; concluir sempre e um.
    if (ctx.state === "suspended") ctx.resume().catch(() => {});
    return ctx;
  }

  function env(g, t0, pico, ataque, queda) {
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0005, pico), t0 + ataque);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + ataque + queda);
  }

  /* Sino de conclusao.
     Parciais medidos no som de conclusao do Microsoft To Do (analise de espectro e
     envelope do arquivo instalado na maquina) e reconstruidos aqui por sintese
     aditiva: nada de audio de terceiro embarcado, so senoides que o navegador gera.
     E um acorde maior com timbre de sino: 1328,6 Hz de fundamental, a terca em
     1675, a quinta em 1990, a oitava em 2661 que sustenta junto, e um brilho curto
     em 7 kHz no ataque. Ataque suave de ~77 ms e cauda de cerca de 1 s.
     Colunas: frequencia, amplitude, ataque, queda, queda extra depois de CORTE.  */
  const SINO = [
    [1328.6, 1.131, 0.077, 0.363, 1.201],
    [2661.6, 0.978, 0.077, 0.300, 0.924],
    [2707.0, 0.150, 0.054, 0.225, 1.200], // batimento com o de cima: da vida ao sustain
    [1675.0, 0.950, 0.063, 0.143, 2.896],
    [1990.0, 0.261, 0.025, 0.178, 0.780],
    [3653.0, 0.136, 0.010, 0.145, 0.237],
    [7040.8, 0.507, 0.011, 0.053, 0.200],
    [7092.8, 0.175, 0.008, 0.008, 0.200],
  ];
  const SINO_SR = 48000, SINO_DUR = 1.25, SINO_CORTE = 0.6, SINO_ATRASO = 0.015;
  let onda = null;  // a forma de onda crua, independente de contexto de audio
  let sino = null;  // o AudioBuffer ja montado

  // Somar 8 senoides por 60 mil amostras custa ~40 ms. Fora do caminho do clique
  // (ver o agendamento no fim do arquivo) isso nao aparece para ninguem.
  function gerarOnda() {
    if (onda) return onda;
    const n = Math.floor(SINO_SR * SINO_DUR);
    const d = new Float32Array(n);
    for (let k = 0; k < SINO.length; k++) {
      const f = SINO[k][0], a = SINO[k][1], atq = SINO[k][2], tau = SINO[k][3], tau2 = SINO[k][4];
      const w = 2 * Math.PI * f;
      for (let i = 0; i < n; i++) {
        const t = i / SINO_SR - SINO_ATRASO;
        if (t < 0) continue;
        let e = t < atq ? t / atq : Math.exp(-(t - atq) / tau);
        if (t > SINO_CORTE) e *= Math.exp(-(t - SINO_CORTE) / tau2);
        d[i] += a * e * Math.sin(w * t);
      }
    }
    let pico = 0;
    for (let i = 0; i < n; i++) { const v = Math.abs(d[i]); if (v > pico) pico = v; }
    if (pico) for (let i = 0; i < n; i++) d[i] = (d[i] / pico) * 0.9;
    onda = d;
    return d;
  }

  // O buffer nasce a 48 kHz; se a placa rodar em outra taxa, o proprio Web Audio
  // reamostra na hora de tocar.
  function bufferSino() {
    if (sino) return sino;
    const d = gerarOnda();
    sino = ctx.createBuffer(1, d.length, SINO_SR);
    sino.getChannelData(0).set(d);
    return sino;
  }

  // taxa 1 e a nota original; 1.5 sobe uma quinta, 2 sobe uma oitava.
  function tocarSino(t0, taxa, ganho) {
    const src = ctx.createBufferSource(), g = ctx.createGain();
    src.buffer = bufferSino();
    src.playbackRate.value = taxa || 1;
    g.gain.value = ganho == null ? 0.55 : ganho;
    src.connect(g); g.connect(mestre);
    src.start(t0);
  }

  function ruido(dur) {
    const n = Math.max(1, Math.floor(ctx.sampleRate * dur));
    const buf = ctx.createBuffer(1, n, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
    return buf;
  }

  // Estouro do fogo: ruido filtrado com o corte despencando (o "pum" grave).
  function estouro(t0, pico) {
    const src = ctx.createBufferSource();
    src.buffer = ruido(0.7);
    const f = ctx.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.setValueAtTime(5400, t0);
    f.frequency.exponentialRampToValueAtTime(300, t0 + 0.5);
    const g = ctx.createGain();
    env(g, t0, pico, 0.01, 0.55);
    src.connect(f); f.connect(g); g.connect(mestre);
    src.start(t0); src.stop(t0 + 0.75);
  }

  // Assobio de subida do foguete.
  function assobio(t0, dur) {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = "sine";
    o.frequency.setValueAtTime(380, t0);
    o.frequency.exponentialRampToValueAtTime(1600, t0 + dur);
    o.connect(g); g.connect(mestre);
    env(g, t0, 0.05, 0.06, dur * 0.7);
    o.start(t0); o.stop(t0 + dur + 0.1);
  }

  function somConclusao() {
    const c = audio();
    tocarSino(c.currentTime + 0.01, 1, 0.55);
  }

  function somFogos() {
    const c = audio();
    const t0 = c.currentTime + 0.01;
    // O mesmo sino, transposto: acorde ascendente sem trocar de timbre.
    tocarSino(t0, 1, 0.55);
    tocarSino(t0 + 0.10, 1.5, 0.40);
    tocarSino(t0 + 0.20, 2, 0.28);
    [0.05, 0.45, 0.80].forEach((atraso, i) => {
      assobio(t0 + atraso, 0.62);
      estouro(t0 + atraso + 0.70, 0.26 - i * 0.04);
    });
    tocarSino(t0 + 1.70, 2, 0.16); // eco final
  }

  /* ---- Efeito visual (canvas proprio, sem biblioteca) -------------------- */
  let cv = null, cx = null, animando = false, ultimo = 0;
  const pecas = [];     // confete
  const faiscas = [];   // faiscas dos fogos
  const foguetes = [];  // subida antes de explodir
  const claroes = [];   // o brilho curto no instante da explosao
  const G = 900;        // gravidade em px/s2

  // Gradiente para "transparent" escurece no meio do caminho (o transparente do
  // CSS e preto com alfa 0); a saida e desvanecer na propria cor.
  function comAlfa(hex, alfa) {
    const h = hex.replace("#", "");
    const n = parseInt(h.length === 3 ? h.replace(/./g, "$&$&") : h, 16);
    return "rgba(" + ((n >> 16) & 255) + "," + ((n >> 8) & 255) + "," + (n & 255) + "," + alfa + ")";
  }

  function tela() {
    if (cv) return cv;
    cv = document.createElement("canvas");
    cv.className = "cel-canvas";
    cv.setAttribute("aria-hidden", "true");
    document.body.appendChild(cv);
    cx = cv.getContext("2d");
    dimensionar();
    window.addEventListener("resize", dimensionar);
    return cv;
  }

  function dimensionar() {
    if (!cv) return;
    const r = Math.min(window.devicePixelRatio || 1, 2);
    cv.width = Math.floor(window.innerWidth * r);
    cv.height = Math.floor(window.innerHeight * r);
    cv.style.width = window.innerWidth + "px";
    cv.style.height = window.innerHeight + "px";
    cx.setTransform(r, 0, 0, r, 0, 0);
  }

  function confete(x, y, n, forca) {
    for (let i = 0; i < n; i++) {
      const ang = -Math.PI / 2 + (Math.random() - 0.5) * 2.0;
      const v = forca * (0.5 + Math.random() * 0.8);
      pecas.push({
        x: x + (Math.random() - 0.5) * 16,
        y: y + (Math.random() - 0.5) * 10,
        vx: Math.cos(ang) * v,
        vy: Math.sin(ang) * v,
        l: 7 + Math.random() * 9,
        a: 5 + Math.random() * 5,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 14,
        giro: Math.random() * Math.PI * 2,
        vgiro: 5 + Math.random() * 9,
        cor: CORES[(Math.random() * CORES.length) | 0],
        vida: 0,
        total: 1.3 + Math.random() * 1.0,
      });
    }
  }

  // Chuva de confete do topo da tela, so na comemoracao grande.
  function chuva(n) {
    const L = window.innerWidth;
    for (let i = 0; i < n; i++) {
      pecas.push({
        x: Math.random() * L,
        y: -20 - Math.random() * 700,
        vx: (Math.random() - 0.5) * 110,
        vy: 90 + Math.random() * 160,
        l: 5 + Math.random() * 8,
        a: 3 + Math.random() * 5,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 10,
        giro: Math.random() * Math.PI * 2,
        vgiro: 4 + Math.random() * 7,
        cor: CORES[(Math.random() * CORES.length) | 0],
        vida: 0,
        total: 3.2 + Math.random() * 1.4,
      });
    }
  }

  // O foguete sobe em SUBIDA segundos, venha de onde vier: a velocidade sai da
  // distancia. Assim a explosao cai junto com o estouro do som.
  function lancarFoguete(atraso) {
    const L = window.innerWidth, A = window.innerHeight;
    const alvo = A * (0.16 + Math.random() * 0.22);
    const dist = A + 10 - alvo;
    foguetes.push({
      espera: atraso,
      x: L * (0.18 + Math.random() * 0.64),
      y: A + 10,
      alvo: alvo,
      v: dist / 0.554, // integral de v0 * 0.5^t ao longo de SUBIDA
      cor: CORES_FOGO[(Math.random() * CORES_FOGO.length) | 0],
      px: 0, py: 0,
    });
  }

  function explodir(x, y, cor) {
    claroes.push({ x, y, cor, vida: 0, total: 0.22, raio: 60 + Math.random() * 40 });
    const n = 58 + ((Math.random() * 26) | 0);
    const base = 340 + Math.random() * 260;
    for (let i = 0; i < n; i++) {
      const ang = (i / n) * Math.PI * 2 + Math.random() * 0.12;
      const v = base * (0.45 + Math.random() * 0.75);
      faiscas.push({
        x, y, px: x, py: y,
        vx: Math.cos(ang) * v,
        vy: Math.sin(ang) * v,
        cor: Math.random() < 0.72 ? cor : CORES_FOGO[(Math.random() * CORES_FOGO.length) | 0],
        vida: 0,
        total: 0.9 + Math.random() * 0.7,
      });
    }
  }

  function passo(agora) {
    const dt = Math.min(0.05, (agora - ultimo) / 1000 || 0.016);
    ultimo = agora;
    cx.clearRect(0, 0, window.innerWidth, window.innerHeight);

    // Foguetes subindo, com rastro.
    for (let i = foguetes.length - 1; i >= 0; i--) {
      const f = foguetes[i];
      if (f.espera > 0) { f.espera -= dt; continue; }
      f.px = f.x; f.py = f.y;
      f.y -= f.v * dt;
      f.v *= Math.pow(0.5, dt);
      cx.globalAlpha = 0.9;
      cx.strokeStyle = f.cor;
      cx.lineWidth = 2.4;
      cx.lineCap = "round";
      cx.beginPath();
      cx.moveTo(f.px, f.py);
      cx.lineTo(f.x, f.y);
      cx.stroke();
      // A velocidade minima e a rede de seguranca: foguete algum fica preso no ar.
      if (f.y <= f.alvo || f.v < 150) { explodir(f.x, f.y, f.cor); foguetes.splice(i, 1); }
    }

    // Clarao da explosao.
    for (let i = claroes.length - 1; i >= 0; i--) {
      const c = claroes[i];
      c.vida += dt;
      if (c.vida >= c.total) { claroes.splice(i, 1); continue; }
      const t = c.vida / c.total;
      const g = cx.createRadialGradient(c.x, c.y, 0, c.x, c.y, c.raio * (0.35 + t));
      g.addColorStop(0, comAlfa(c.cor, 0.85));
      g.addColorStop(0.45, comAlfa(c.cor, 0.35));
      g.addColorStop(1, comAlfa(c.cor, 0));
      cx.globalAlpha = 0.5 * (1 - t);
      cx.fillStyle = g;
      cx.beginPath();
      cx.arc(c.x, c.y, c.raio * (0.35 + t), 0, Math.PI * 2);
      cx.fill();
    }

    // Faiscas.
    cx.lineCap = "round";
    for (let i = faiscas.length - 1; i >= 0; i--) {
      const p = faiscas[i];
      p.vida += dt;
      if (p.vida >= p.total) { faiscas.splice(i, 1); continue; }
      p.px = p.x; p.py = p.y;
      p.vy += G * 0.45 * dt;
      p.vx *= Math.pow(0.5, dt);
      p.vy *= Math.pow(0.55, dt);
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      const t = p.vida / p.total;
      let alfa = 1 - t * t;
      if (t > 0.55) alfa *= 0.55 + Math.random() * 0.45; // cintilar no fim
      cx.globalAlpha = Math.max(0, alfa);
      cx.strokeStyle = p.cor;
      cx.lineWidth = 2.6 * (1 - t * 0.55);
      cx.beginPath();
      cx.moveTo(p.px, p.py);
      cx.lineTo(p.x, p.y);
      cx.stroke();
    }

    // Confete.
    const A = window.innerHeight;
    for (let i = pecas.length - 1; i >= 0; i--) {
      const p = pecas[i];
      p.vida += dt;
      if (p.vida >= p.total || p.y > A + 60) { pecas.splice(i, 1); continue; }
      p.vy += G * dt;
      p.vx *= Math.pow(0.5, dt);
      p.vy *= Math.pow(0.11, dt); // arrasto alto: o papel para de acelerar e flutua
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vrot * dt;
      p.giro += p.vgiro * dt;
      const t = p.vida / p.total;
      cx.globalAlpha = t > 0.75 ? (1 - t) / 0.25 : 1;
      cx.save();
      cx.translate(p.x, p.y);
      cx.rotate(p.rot);
      cx.scale(1, Math.cos(p.giro)); // achata: da a volta do papel no ar
      cx.fillStyle = p.cor;
      cx.fillRect(-p.l / 2, -p.a / 2, p.l, p.a);
      cx.restore();
    }

    cx.globalAlpha = 1;
    if (pecas.length || faiscas.length || foguetes.length || claroes.length) {
      requestAnimationFrame(passo);
    } else {
      animando = false;
      cx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    }
  }

  function animar() {
    if (animando) return;
    animando = true;
    ultimo = performance.now();
    requestAnimationFrame(passo);
  }

  /* ---- Porta de entrada -------------------------------------------------- */
  function comemorar(opc) {
    const o = opc || {};
    s.dia = hojeStr();
    s.n = (s.n || 0) + 1;
    const grande = !!o.grande || s.n % MARCO === 0;
    salvar();
    disparar(grande, o.x, o.y);
    return grande;
  }

  function disparar(grande, x, y) {
    if (s.som) { try { grande ? somFogos() : somConclusao(); } catch (e) {} }
    if (!s.visual || document.hidden) return;
    tela();
    const px = typeof x === "number" ? x : window.innerWidth / 2;
    const py = typeof y === "number" ? y : window.innerHeight * 0.72;
    if (grande) {
      confete(px, py, 90, 700);
      chuva(110);
      lancarFoguete(0.05);
      lancarFoguete(0.45);
      lancarFoguete(0.80);
    } else {
      confete(px, py, 70, 540);
    }
    animar();
  }

  /* ---- Botao e preferencias na topbar ------------------------------------ */
  const ICO_SOM = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M16.5 8.5a5 5 0 010 7"/><path d="M19.5 6a9 9 0 010 12"/></svg>';
  const ICO_MUDO = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M17 9.5l4 5M21 9.5l-4 5"/></svg>';

  let elBtn, elPop, elSom, elVisual, elVol;

  function construir() {
    const slot = document.getElementById("slot-som");
    const acoes = slot || document.querySelector(".topbar__actions");
    if (!acoes) return;
    const wrap = document.createElement("div");
    wrap.className = "cel-wrap";

    elBtn = document.createElement("button");
    elBtn.className = "btn btn--ghost icon-btn cel-botao";
    elBtn.type = "button";
    elBtn.setAttribute("aria-haspopup", "true");
    elBtn.setAttribute("aria-expanded", "false");
    elBtn.addEventListener("click", (e) => { e.stopPropagation(); alternarPop(); });

    elPop = document.createElement("div");
    elPop.className = "cel-pop";
    elPop.hidden = true;
    elPop.innerHTML =
      '<b class="cel-pop__tit">Ao concluir uma tarefa</b>' +
      '<label class="cel-linha"><input type="checkbox" class="cel-chk-som" /> <span>Tocar som</span></label>' +
      '<label class="cel-linha"><input type="checkbox" class="cel-chk-visual" /> <span>Soltar confete</span></label>' +
      (MENOS_MOVIMENTO
        ? '<span class="cel-aviso" style="font-size:0.72rem;line-height:1.35;color:var(--tx-3);margin:-0.15rem 0 0.1rem 1.55rem;">Seu sistema pede menos movimento. Marcada, esta caixa vence.</span>'
        : '') +
      '<label class="cel-vol"><span>Volume</span><input type="range" min="0" max="100" step="5" class="cel-range" /></label>' +
      '<button type="button" class="btn btn--texto cel-testar">Ver como fica</button>';
    elPop.addEventListener("click", (e) => e.stopPropagation());

    elSom = elPop.querySelector(".cel-chk-som");
    elVisual = elPop.querySelector(".cel-chk-visual");
    elVol = elPop.querySelector(".cel-range");

    elSom.addEventListener("change", () => { s.som = elSom.checked; salvar(); pintar(); if (s.som) disparar(false); });
    elVisual.addEventListener("change", () => { s.visual = elVisual.checked; salvar(); pintar(); });
    elVol.addEventListener("input", () => { s.volume = (parseInt(elVol.value, 10) || 0) / 100; salvar(); });
    elVol.addEventListener("change", () => { if (s.som) disparar(false); });
    elPop.querySelector(".cel-testar").addEventListener("click", () => disparar(true));

    wrap.appendChild(elBtn);
    wrap.appendChild(elPop);
    // Fica antes do "Nova atividade", junto do botao de tema.
    const tema = document.getElementById("btn-tema");
    if (slot) slot.appendChild(wrap);
    else if (tema && tema.parentNode === acoes) acoes.insertBefore(wrap, tema.nextSibling);
    else acoes.insertBefore(wrap, acoes.firstChild);

    document.addEventListener("click", () => fecharPop());
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") fecharPop(); });
    pintar();
  }

  function alternarPop() {
    if (elPop.hidden) {
      elSom.checked = !!s.som;
      elVisual.checked = !!s.visual;
      elVol.value = String(Math.round(s.volume * 100));
      elPop.hidden = false;
      elBtn.setAttribute("aria-expanded", "true");
    } else {
      fecharPop();
    }
  }

  function fecharPop() {
    if (!elPop || elPop.hidden) return;
    elPop.hidden = true;
    elBtn.setAttribute("aria-expanded", "false");
  }

  function pintar() {
    if (!elBtn) return;
    const ligado = !!s.som;
    elBtn.innerHTML = ligado ? ICO_SOM : ICO_MUDO;
    elBtn.classList.toggle("is-mudo", !ligado);
    const txt = ligado ? "Som de conclusão ligado" : "Som de conclusão desligado";
    elBtn.title = txt + " (clique para ajustar)";
    elBtn.setAttribute("aria-label", txt);
  }

  window.Celebracao = {
    comemorar,
    testar: () => disparar(true),
    prefs: () => Object.assign({}, s),
  };

  // A onda do sino fica pronta na primeira folga do navegador, para que o primeiro
  // clique do dia soe no mesmo instante que os outros.
  function prepararSom() {
    const gerar = () => { try { gerarOnda(); } catch (e) {} };
    if (window.requestIdleCallback) window.requestIdleCallback(gerar, { timeout: 4000 });
    else setTimeout(gerar, 1500);
  }

  function iniciar() { construir(); prepararSom(); }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", iniciar);
  else iniciar();
})();
