// O mesmo gerador alimenta o painel e os WAVs para montagem.
// A renderização estéreo ocorre uma vez por escolha, fora da interface.
(() => {
  "use strict";
  const rate = 48000;
  const scenes = ["Chuva na janela", "Trovoada distante", "Bosque ao amanhecer",
                  "Ondas na enseada", "Ruído marrom", "Riacho na mata"];
  function render(id) {
    if (!Number.isInteger(id) || !scenes[id]) throw Error("Ambiente inválido");
    let seed = 3489721 + 307 * id;
    function rnd() {
      seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
      return (seed >>> 0) / 4294967296;
    }
    const pi = Math.PI, tau = 2 * pi, length = rate * 90, seam = rate * 2;
    const n = length + seam;
    const left = new Float32Array(n), right = new Float32Array(n);
    function bed(out, offset) {
      let a=0, b=0, c=0, d=0, e=0, amp=0, foam=0;
      for (let i=0; i<n; i++) {
        if (!(i % 240)) {
          const t = i/rate;
          const slow = Math.sin(t*.28) + .62*Math.sin(t*.51+offset) + .32*Math.sin(t*1.21);
          const surge = Math.sin(.69*t + .75*Math.sin(.19*t) + offset*.22);
          amp = id===3 ? .85 + .43*surge + .08*slow : 1 + (id===4 ? .008 : id===2 ? .205 : .064)*slow;
          foam = id===3 ? (.5+.5*surge)**2 : 0;
        }
        const white = rnd()*2-1;
        a += .65*(white-a); b += .21*(white-b);
        c += .045*(white-c); d += .009*(white-d); e += .0028*(white-e);
        if (id===4) out[i] = 8.8*(d-e) + .74*(c-d) + .12*(b-c);
        else if (id===3) out[i] = amp*(2.4*(c-e)+1.6*(d-e)) + foam*(.65*(b-c)+.17*(a-b));
        else if (id===2) out[i] = amp*(1.18*(c-e)+.089*(b-c)+.014*(a-b));
        else if (id===5) out[i] = amp*(.59*(b-d)+.62*(c-d)+.16*(a-b));
        else out[i] = amp*(.24*(a-b)+.6*(b-c)+1.41*(c-e)+.028*(white-a));
      }
    }
    bed(left, 0); bed(right, 1);
    function event(start, seconds, pan, fn) {
      const first=Math.round(start*rate), l=Math.sqrt(1-pan), r=Math.sqrt(pan);
      for (let j=0, m=Math.floor(seconds*rate); j<m && first+j<n; j++) {
        const y=fn(j/rate,j/m);
        left[first+j]+=y*l; right[first+j]+=y*r;
      }
    }
    // Camadas de gotas com alturas, superfícies e distâncias distintas.
    if (id===0 || id===1 || id===5) {
      const stream = id===5;
      for (let t=0; t<92; t+=rnd()*(stream ? .018 : .043)) {
        const f=stream ? 410+1900*rnd()**2 : 540+4200*rnd()**2;
        const strength=(.06+.74*rnd()**4)*(stream ? .97 : 1.08);
        let z=0;
        event(t,.012+.056*rnd(),rnd(),(s,u)=>{
          z+=.48*(rnd()*2-1-z);
          const body=Math.sin(tau*f*s*(1+u*(stream ? .43 : .08)));
          return strength*(1-Math.exp(-s*2900))*Math.exp(-6*u)*
                 ((stream ? .62 : .36)*body+z*1.6);
        });
      }
    }
    // Trovões distantes com entrada gradual e volume controlado.
    if (id===1) for (const start of [7.5,39,68]) {
      for (let k=0;k<12;k++) {
        let bass=0, sub=0, low=0;
        const filter=.009+.018*rnd(), level=.66+rnd()*.44;
        event(start+(k===0?0:rnd()**2*4.4),6+rnd()*7,.15+.7*rnd(),(s,u)=>{
          bass+=filter*(rnd()*2-1-bass); sub+=.003*(bass-sub); low+=.027*(bass-low);
          return level*(low-sub)*Math.min(1,s*3.3)*(1-u)**2.3*6.7;
        });
      }
    }
    if (id===2) {
      // Frases curtas e respostas a distâncias diferentes.
      for (let t=1;t<88;t+=2.6+rnd()*4.9) {
        const base=1560+1650*rnd(), pan=.08+.84*rnd(), count=2+Math.floor(4*rnd());
        const distance=.065+.106*rnd(), shape=rnd();
        let time=t;
        for (let k=0;k<count;k++) {
          let phase=0, echo=0;
          const f=base*(1+.16*Math.sin(k*2.4)), span=.105+rnd()*.27;
          event(time,span,pan,(s,u)=>{
            const pitch=f*(1+.18*Math.sin((1.1+shape)*pi*u)-u*.15+.024*Math.sin(95*s));
            phase+=tau*pitch/rate;
            echo=.84*echo+.16*(rnd()*2-1);
            return distance*Math.sin(pi*u)**1.7*(Math.sin(phase)+.16*Math.sin(2*phase)+.15*echo);
          });
          time+=span+.032+rnd()*.13;
        }
      }
    }
    // Costura de potência constante. O fim precede a primeira amostra da volta.
    let sum=0, peak=0;
    const pair=[left,right].map(ch=>{
      const x=ch.subarray(seam);
      for (let j=0; j<seam; j++) {
        const a=pi*j/(2*seam);
        x[length-seam+j]=x[length-seam+j]*Math.cos(a)+ch[j]*Math.sin(a);
      }
      for (let i=0;i<length;i++) {sum+=x[i]**2; peak=Math.max(peak,Math.abs(x[i]));}
      return x;
    });
    const gain=Math.min(.79/peak,(id===4 ? .109 : .082)/Math.sqrt(sum/(length*2)));
    for (const ch of pair) for (let i=0;i<length;i++) ch[i]*=gain;
    return pair;
  }
  if (typeof module !== "undefined" && module.exports) {
    module.exports={render,scenes,rate};
    return;
  }
  if (typeof document === "undefined") {
    self.onmessage = ({data}) => {
      const channels = render(data);
      self.postMessage(channels,channels.map(ch=>ch.buffer));
    };
    return;
  }
  const src = document.currentScript.src;
  function mount() {
    const panel=document.querySelector(".pomo-painel");
    const anchor=document.querySelector(".pomo-botao");
    if (!panel || !anchor || panel.querySelector(".sons-foco")) return;
    const style = document.createElement("style");
    style.textContent = `
      .pomo-painel {max-height:calc(100dvh - 30px); overflow:auto; overscroll-behavior:contain}
      @media(max-width:900px){.pomo-painel{max-height:calc(100dvh - 100px - env(safe-area-inset-bottom))}}
      .sons-foco {margin-top:14px;padding-top:12px;border-top:1px solid var(--linha);color:var(--tx-1);font-size:.82rem}
      .sons-foco header,.sons-foco label {display:flex;align-items:center;justify-content:space-between;gap:8px}
      .sons-foco header {margin-bottom:7px}
      .sons-foco small,.sons-foco output {color:var(--tx-2);font-size:.74rem;font-variant-numeric:tabular-nums}
      .sons-foco .som-escolha {display:grid;grid-template-columns: minmax(0,1fr) 44px;gap:7px}
      .sons-foco select {width:100%;min-width:0;padding:0 6px;color:var(--tx-1);background:var(--sup-base);
        border:1px solid var(--linha-forte);border-radius:var(--r-controle);font:inherit}
      .sons-foco button {display:grid;place-items:center;min-height:44px;width:44px;color:white;background:var(--destaque);border:0;border-radius:50%}
      .sons-foco button:hover {background:var(--destaque-forte)}
      .sons-foco label {margin-top:4px;color:var(--tx-2)}
      .sons-foco input {width:0;min-width:40px;flex:1;accent-color:var(--destaque);height:32px;cursor:pointer}
      .sons-foco output {min-width:34px;text-align:right}
      .pomo-botao.som-ativo::after {content:"♫";color:var(--destaque-tinta);font-size:15px}
      @media(max-height:670px){.pomo-relogio{width:124px;height:124px}.pomo-display{font-size:1.72rem}}
    `;
    document.head.appendChild(style);
    const box=document.createElement("section");
    box.className="sons-foco";
    box.setAttribute("aria-label","Sons de concentração");
    box.innerHTML=`<header><strong>Sons de concentração</strong><small role="status">Pausado</small></header>
      <div class="som-escolha"><select aria-label="Ambiente sonoro"></select><button type="button"></button></div>
      <label>Volume<input type="range" min="0" max="100" step="1" aria-label="Volume do ambiente"><output></output></label>`;
    panel.appendChild(box);
    const list=box.querySelector("select"), btn=box.querySelector("button");
    const volume=box.querySelector("input"), value=box.querySelector("output"), status=box.querySelector("small");
    scenes.forEach((name,i)=>list.add(new Option(name,String(i))));
    const key="kanban-sons-foco-v1";
    volume.value="30";
    try {
      const pref=JSON.parse(localStorage.getItem(key));
      if (pref && scenes[pref.scene]) list.selectedIndex=pref.scene;
      if (pref && Number.isInteger(pref.volume)) volume.value=pref.volume;
    } catch {}
    let ctx, master, track, worker, prepared, current=-1, state="idle", ticket=0;
    function remember() {
      try {localStorage.setItem(key,JSON.stringify({scene:list.selectedIndex,volume:+volume.value}));} catch {}
    }
    function show(next) {
      state=next;
      const on=next==="play", busy=next==="busy";
      status.textContent=({idle:"Pausado",play:"Tocando",busy:"Preparando…",error:"Tente de novo"})[next];
      anchor.classList.toggle("som-ativo",on);
      btn.title=busy?"Cancelar":on?"Pausar som":"Ouvir som";
      btn.setAttribute("aria-label",btn.title+" · "+scenes[list.selectedIndex]);
      const icon=busy?"M6 6h12v12H6z":on?"M5 4h5v16H5zM14 4h5v16h-5z":"M7 3v18l14-9z";
      btn.innerHTML='<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24"><path fill="currentColor" d="'+icon+'"/></svg>';
    }
    function level() {
      value.textContent=volume.value+"%";
      volume.setAttribute("aria-valuetext",value.textContent);
      if (master) master.gain.setTargetAtTime((+volume.value/100)**1.5,ctx.currentTime,.045);
    }
    function stop(next="idle") {
      ticket++;
      if (worker) { worker.terminate(); worker=null; }
      if (track) {
        const end=ctx.currentTime+.15;
        track.fade.gain.cancelScheduledValues(ctx.currentTime);
        track.fade.gain.setTargetAtTime(0,ctx.currentTime,.027);
        track.source.stop(end);
        track=null;
      }
      show(next);
    }
    async function play() {
      stop("busy");
      const version=ticket, id=list.selectedIndex;
      const fail=()=>{if(version===ticket) stop("error");};
      function start() {
        if (version!==ticket) return;
        const source=ctx.createBufferSource(), fade=ctx.createGain();
        source.buffer=prepared;
        source.loop=true;
        fade.gain.value=0;
        fade.gain.setTargetAtTime(1,ctx.currentTime,.085);
        source.connect(fade).connect(master);
        source.onended=()=>{source.disconnect();fade.disconnect();};
        track={source,fade};
        source.start();
        show("play");
      }
      try {
        if (!ctx) {
          ctx=new (window.AudioContext||window.webkitAudioContext)();
          master=ctx.createGain();
          master.gain.value=0;
          master.connect(ctx.destination);
          level();
        }
        await ctx.resume();
        if (version!==ticket) return;
        if (current===id && prepared) { start(); return; }
        current=-1; prepared=null;
        worker=new Worker(src);
        worker.onerror=fail;
        worker.onmessageerror=fail;
        worker.onmessage=({data})=>{
          if (version!==ticket) return;
          worker.terminate(); worker=null;
          try {
            prepared=ctx.createBuffer(2,data[0].length,rate);
            data.forEach((ch,i)=>prepared.copyToChannel(ch,i));
            current=id;
            start();
          } catch {fail();}
        };
        worker.postMessage(id);
      } catch {fail();}
    }
    btn.addEventListener("click",()=>state==="busy" || state==="play" ? stop() : play());
    list.addEventListener("change",()=>{
      remember();
      if (state==="busy" || state==="play") play(); else show("idle");
    });
    volume.addEventListener("input",()=>{level();remember();});
    window.addEventListener("pagehide",()=>stop());
    level();show("idle");
  }
  if (document.readyState==="loading") document.addEventListener("DOMContentLoaded",mount,{once:true});
  else mount();
})();
