/* =========================================================================
   Kit de microanimações da casa (prefixo mk-), parte em JS.
   Código próprio, sem dependência. Carregar com defer no <head>:
     <link rel="stylesheet" href="kit.css">
     <script src="kit.js" defer></script>
   Liga sozinho no carregamento. API pública: window.MK
     MK.submitState(botao, "idle" | "loading" | "done" | "error")
     MK.init(raiz)   para conteúdo inserido depois do carregamento
   ========================================================================= */
(function () {
  "use strict";

  var doc = document.documentElement;
  doc.classList.add("mk-js");

  var reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
  var finePointer = window.matchMedia("(hover: hover) and (pointer: fine)");

  function calmo() {
    return reduce.matches;
  }

  function easeOutQuart(t) {
    return 1 - Math.pow(1 - t, 4);
  }

  // abaixo da dobra no carregamento? só esses ganham animação de entrada
  function abaixoDaTela(el) {
    return el.getBoundingClientRect().top > window.innerHeight * 0.9;
  }

  var io =
    "IntersectionObserver" in window
      ? new IntersectionObserver(
          function (entries) {
            entries.forEach(function (e) {
              if (!e.isIntersecting) return;
              io.unobserve(e.target);
              var fn = e.target.__mkOnEnter;
              if (fn) fn(e.target);
            });
          },
          { threshold: 0.01 } // sem margem: o último item da página também precisa disparar
        )
      : null;

  function quandoEntrar(el, fn) {
    if (!io) return fn(el);
    el.__mkOnEnter = fn;
    io.observe(el);
  }

  /* ---------------------------------------------------------------------
     1. Contador: lê o número final do próprio texto ("+2.000", "98%", "4,9")
     --------------------------------------------------------------------- */
  function initCount(el) {
    if (el.__mk) return;
    el.__mk = true;
    var texto = el.textContent.trim();
    var m = texto.match(/^(\D*)([\d.,]+)(\D*)$/);
    if (!m) return;
    var bruto = m[2];
    var casas = 0;
    var num;
    if (bruto.indexOf(",") > -1) {
      casas = bruto.split(",").pop().length;
      num = parseFloat(bruto.replace(/\./g, "").replace(",", "."));
    } else {
      num = parseFloat(bruto.replace(/\./g, ""));
    }
    if (!isFinite(num)) return;
    var fmt = new Intl.NumberFormat("pt-BR", {
      minimumFractionDigits: casas,
      maximumFractionDigits: casas,
    });
    var dur = parseInt(el.getAttribute("data-mk-duration"), 10) || 1000;

    el.classList.add("mk-count");
    if (calmo()) return; // fica o número final, que já está no HTML

    // leitor de tela ouve só o valor final, nunca a contagem
    el.textContent = "";
    var vivo = document.createElement("span");
    vivo.setAttribute("aria-hidden", "true");
    vivo.textContent = m[1] + fmt.format(0) + m[3];
    var leitor = document.createElement("span");
    leitor.className = "mk-sr";
    leitor.textContent = texto;
    el.appendChild(vivo);
    el.appendChild(leitor);

    quandoEntrar(el, function () {
      var t0 = null;
      function passo(t) {
        if (t0 === null) t0 = t;
        var p = Math.min((t - t0) / dur, 1);
        vivo.textContent = m[1] + fmt.format(num * easeOutQuart(p)) + m[3];
        if (p < 1) requestAnimationFrame(passo);
        else vivo.textContent = m[1] + fmt.format(num) + m[3];
      }
      requestAnimationFrame(passo);
    });
  }

  /* ---------------------------------------------------------------------
     3. Botão magnético: mola criticamente amortecida (chega sem passar)
     data-mk-magnet="0.3"  força (0 a 1), data-mk-max="10" teto em px
     --------------------------------------------------------------------- */
  var imas = [];
  var ponteiro = null;
  var rodando = false;
  var ultimo = 0;
  var OMEGA = 2 * Math.PI * 4.5; // rigidez da mola; amortecimento crítico

  function initMagnet(el) {
    if (el.__mk) return;
    el.__mk = true;
    imas.push({
      el: el,
      forca: parseFloat(el.getAttribute("data-mk-magnet")) || 0.3,
      max: parseFloat(el.getAttribute("data-mk-max")) || 10,
      x: 0, y: 0, vx: 0, vy: 0,
    });
    if (imas.length === 1) {
      window.addEventListener("pointermove", function (e) {
        if (e.pointerType !== "mouse") return;
        ponteiro = { x: e.clientX, y: e.clientY };
        acordar();
      }, { passive: true });
      document.addEventListener("pointerleave", function () {
        ponteiro = null;
        acordar();
      });
      window.addEventListener("blur", function () {
        ponteiro = null;
        acordar();
      });
    }
  }

  function acordar() {
    if (rodando || calmo() || !finePointer.matches) return;
    rodando = true;
    ultimo = performance.now();
    requestAnimationFrame(quadroIma);
  }

  function quadroIma(t) {
    // o carimbo do rAF pode vir antes do performance.now() de quem acordou
    var dt = Math.max(0, Math.min((t - ultimo) / 1000, 1 / 30));
    ultimo = t;
    var parado = true;
    imas.forEach(function (m) {
      var alvoX = 0, alvoY = 0;
      if (ponteiro) {
        var r = m.el.getBoundingClientRect();
        var cx = r.left + r.width / 2 - m.x;
        var cy = r.top + r.height / 2 - m.y;
        var dx = ponteiro.x - cx;
        var dy = ponteiro.y - cy;
        var raio = Math.max(r.width, r.height) * 0.5 + 40;
        if (Math.hypot(dx, dy) < raio) {
          alvoX = Math.max(-m.max, Math.min(m.max, dx * m.forca));
          alvoY = Math.max(-m.max, Math.min(m.max, dy * m.forca));
        }
      }
      // x'' = w²(alvo - x) - 2w·x'  (amortecimento crítico, sem ultrapassar)
      m.vx += (OMEGA * OMEGA * (alvoX - m.x) - 2 * OMEGA * m.vx) * dt;
      m.vy += (OMEGA * OMEGA * (alvoY - m.y) - 2 * OMEGA * m.vy) * dt;
      m.x += m.vx * dt;
      m.y += m.vy * dt;
      if (Math.abs(alvoX - m.x) > 0.05 || Math.abs(alvoY - m.y) > 0.05 ||
          Math.abs(m.vx) > 0.05 || Math.abs(m.vy) > 0.05) {
        parado = false;
      } else {
        m.x = alvoX; m.y = alvoY; m.vx = 0; m.vy = 0;
      }
      m.el.style.setProperty("--mk-mx", m.x.toFixed(2) + "px");
      m.el.style.setProperty("--mk-my", m.y.toFixed(2) + "px");
    });
    if (parado) {
      rodando = false;
      return;
    }
    requestAnimationFrame(quadroIma);
  }

  /* ---------------------------------------------------------------------
     5. Estados do envio: <button data-mk-submit>Quero agendar</button>
     Mensagens para leitor de tela (opcionais):
       data-mk-loading="Enviando" data-mk-done="Enviado"
       data-mk-error="Não foi possível enviar"
     --------------------------------------------------------------------- */
  var SVG =
    '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">' +
    '<circle class="mk-spin" cx="12" cy="12" r="9"/>' +
    '<path class="mk-check" d="M5 12.5l4.5 4.5L19 7.5"/>' +
    '<path class="mk-cross" d="M7 7l10 10M17 7L7 17"/>' +
    "</svg>";

  function initSubmit(el) {
    if (el.__mk) return;
    el.__mk = true;
    if (!el.querySelector(".mk-submit__label")) {
      var label = document.createElement("span");
      label.className = "mk-submit__label";
      while (el.firstChild) label.appendChild(el.firstChild);
      el.appendChild(label);
    }
    var icon = document.createElement("span");
    icon.className = "mk-submit__icon";
    icon.innerHTML = SVG;
    el.appendChild(icon);
    var aviso = document.createElement("span");
    aviso.className = "mk-sr";
    aviso.setAttribute("role", "status");
    el.insertAdjacentElement("afterend", aviso);
    el.__mkAviso = aviso;
    if (!el.hasAttribute("data-state")) el.setAttribute("data-state", "idle");
  }

  var MSG = {
    loading: "Enviando",
    done: "Enviado",
    error: "Não foi possível enviar. Tente de novo.",
  };

  function submitState(el, estado) {
    initSubmit(el);
    if (estado !== "idle" && el.getAttribute("data-state") === "idle") {
      // não encolhe ao trocar o texto
      el.style.minWidth = el.getBoundingClientRect().width + "px";
    }
    if (estado === "idle") el.style.minWidth = "";
    el.setAttribute("data-state", estado);
    el.setAttribute("aria-busy", estado === "loading" ? "true" : "false");
    var msg = estado === "idle" ? "" : el.getAttribute("data-mk-" + estado) || MSG[estado];
    if (el.__mkAviso) el.__mkAviso.textContent = msg;
  }

  /* ---------------------------------------------------------------------
     6 e 7. Cascata e sublinhado: só anima o que está abaixo da tela
     --------------------------------------------------------------------- */
  function initReveal(el) {
    if (el.__mk) return;
    el.__mk = true;
    Array.prototype.forEach.call(el.children, function (filho, i) {
      filho.style.setProperty("--mk-i", Math.min(i, 6));
    });
    if (calmo() || !abaixoDaTela(el)) return;
    el.classList.add("mk-armed");
    quandoEntrar(el, function () {
      el.classList.add("mk-in");
    });
  }

  function initUnderline(el) {
    if (el.__mk) return;
    el.__mk = true;
    if (el.tagName === "A") {
      // liga a transição do hover só depois do primeiro quadro pintado
      requestAnimationFrame(function () {
        requestAnimationFrame(function () {
          el.classList.add("mk-ready");
        });
      });
      return;
    }
    if (calmo() || !abaixoDaTela(el)) return;
    el.classList.add("mk-armed");
    quandoEntrar(el, function () {
      setTimeout(function () {
        el.classList.add("mk-in");
      }, 150);
    });
  }

  /* ---------------------------------------------------------------------
     8. Sanfona: anima o <details> nativo, abre e fecha nos dois sentidos
     --------------------------------------------------------------------- */
  function initAccordion(det) {
    if (det.__mk) return;
    var sum = det.querySelector(":scope > summary");
    var body = det.querySelector(":scope > .mk-acc__body");
    if (!sum || !body) return;
    det.__mk = true;
    det.classList.add("mk-ready");
    if (det.open) det.classList.add("mk-open");
    var ocupado = false;

    sum.addEventListener("click", function (e) {
      e.preventDefault();
      if (ocupado) return;
      if (!det.open) {
        ocupado = true;
        det.open = true;
        body.getBoundingClientRect(); // grava o estado fechado antes de abrir
        requestAnimationFrame(function () {
          det.classList.add("mk-open");
          ocupado = false;
        });
      } else {
        det.classList.remove("mk-open");
        if (calmo()) {
          det.open = false;
          return;
        }
        ocupado = true;
        var feito = false;
        var fechar = function () {
          if (feito) return;
          feito = true;
          body.removeEventListener("transitionend", fechar);
          if (!det.classList.contains("mk-open")) det.open = false;
          ocupado = false;
        };
        body.addEventListener("transitionend", fechar);
        setTimeout(fechar, 450);
      }
    });

    // busca da página (Ctrl+F) e grupos nativos com name="" abrem/fecham sozinhos
    det.addEventListener("toggle", function () {
      if (ocupado) return;
      det.classList.toggle("mk-open", det.open);
    });
  }

  /* --------------------------------------------------------------------- */
  function init(raiz) {
    raiz = raiz || document;
    var q = function (sel, fn) {
      Array.prototype.forEach.call(raiz.querySelectorAll(sel), fn);
    };
    q("[data-mk-count]", initCount);
    q("[data-mk-magnet]", initMagnet);
    q("[data-mk-submit]", initSubmit);
    q("[data-mk-reveal]", initReveal);
    q(".mk-underline", initUnderline);
    q("details.mk-acc", initAccordion);
  }

  window.MK = { init: init, submitState: submitState };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", function () { init(); });
  } else {
    init();
  }
})();
