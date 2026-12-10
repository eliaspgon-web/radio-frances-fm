/* =========================================================
   Rede Francês FM — motor comum dos layouts
   Player de rádios + carrossel das 5 principais notícias
   + painel gerencial (rádios, logos, notícias, aparência)
   ========================================================= */
(function () {
  "use strict";
  // ao atualizar a página, o site volta sempre para o topo
  try { if ("scrollRestoration" in history) history.scrollRestoration = "manual"; } catch (e) {}
  addEventListener("load", () => { if (!location.hash) scrollTo(0, 0); });

  const PREVIEW = !!window.RADIO_EMBED;           // versão de demonstração (sem servidor)
  const LS_CFG = "radioapp.config.v1";
  const LS_LAST = "radioapp.ultimaRadio";
  const LS_VOL = "radioapp.volume";
  const API = "api/";

  let config = null;
  let ESTATICO = false; // hospedado sem PHP (ex.: GitHub Pages): só arquivos estáticos
  let sessao = null; // { token, usuario, nome, papel, papelNome }
  const LS_SES = "radioapp.sessao";
  const ehAdmin = () => !!sessao && sessao.papel === "admin";
  const authH = (extra) => Object.assign({ "X-Admin-Token": sessao ? sessao.token : "" }, extra || {});
  let atual = null;
  // iPhone/iPad ignoram audio.volume: lá a barra controla um ganho (Web Audio), com proteção —
  // se o iPhone silenciar esse caminho, o app percebe e devolve o som sozinho.
  const EH_IOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const VOL_IOS = EH_IOS || (() => { const t = new Audio(); try { t.volume = 0.5; } catch (e) {} return t.volume === 1; })();
  // Desligado de vez: no iPhone o modo CORS + Web Audio faz o stream picotar (toca 1–2 s e fica "Carregando…").
  const USAR_GANHO = false;
  let ctxAudio = null, ganho = null, analisador = null, semCors = false, falhasGanho = 0;
  const novoElemento = () => { const a = new Audio(); a.preload = "none"; if (VOL_IOS && USAR_GANHO && !semCors) a.crossOrigin = "anonymous"; return a; };
  let audio = novoElemento();
  const ouvintes = [];
  const ouvir = (ev, fn) => { ouvintes.push([ev, fn]); audio.addEventListener(ev, fn); };
  function ligarGanho() {   // só dentro de um toque do usuário (regra do iOS para áudio)
    if (ganho) return true;
    if (!USAR_GANHO || semCors || !VOL_IOS || !audio.crossOrigin) return false;
    try {
      const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return false;
      ctxAudio = new AC();
      ganho = ctxAudio.createGain(); analisador = ctxAudio.createAnalyser(); analisador.fftSize = 1024;
      const fonte = ctxAudio.createMediaElementSource(audio);
      fonte.connect(analisador); fonte.connect(ganho); ganho.connect(ctxAudio.destination);
    } catch (e) { ganho = null; analisador = null; return false; }
    return true;
  }
  const acordarGanho = () => { if (ctxAudio && ctxAudio.state !== "running") ctxAudio.resume().catch(() => {}); };
  // Troca por um elemento de áudio novo, sem desvio (devolve o som se o caminho do ganho falhar)
  function trocarElemento() {
    const velho = audio, mudo = velho.muted;
    ouvintes.forEach(([e, f]) => velho.removeEventListener(e, f));
    try { velho.pause(); velho.removeAttribute("src"); velho.load(); } catch (e) {}
    try { if (ctxAudio) ctxAudio.close(); } catch (e) {}
    ctxAudio = null; ganho = null; analisador = null;
    audio = novoElemento(); audio.muted = mudo;
    ouvintes.forEach(([e, f]) => audio.addEventListener(e, f));
  }

  // ---------- utilidades ----------
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const uid = () => Math.random().toString(36).slice(2, 9);
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const iniciais = (t) => String(t || "?").replace(/FM|Rádio|Radio/gi, "").trim().split(/\s+/).slice(0, 2).map((p) => p[0]).join("").toUpperCase() || "FM";
  const lsGet = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} };
  const safeUrl = (u) => { const s = String(u || "").trim(); return /^(https?:|data:image\/|uploads\/|assets\/|\.\/|\/(?!\/))/i.test(s) && !/^javascript:/i.test(s) ? s : ""; };

  function imgHTML(src, alt, cls = "") {
    const s = safeUrl(src);
    const ini = esc(iniciais(alt));
    if (!s) return `<span class="img-fallback ${cls}">${ini}</span>`;
    return `<img class="${cls}" src="${esc(s)}" alt="${esc(alt)}" loading="lazy" onerror="this.outerHTML='<span class=&quot;img-fallback ${cls}&quot;>${ini}</span>'">`;
  }

  function toast(msg, tipo = "") {
    let t = $("#ra-toast");
    if (!t) { t = document.createElement("div"); t.id = "ra-toast"; document.body.appendChild(t); }
    t.className = "show " + tipo; t.textContent = msg;
    clearTimeout(t._h); t._h = setTimeout(() => (t.className = ""), 3200);
  }

  // ---------- configuração ----------
  async function carregarConfig() {
    if (PREVIEW) {
      const salvo = lsGet(LS_CFG);
      try { return salvo ? JSON.parse(salvo) : clone(window.RADIO_EMBED); } catch (e) { return clone(window.RADIO_EMBED); }
    }
    for (const url of [API + "config.php", "data/config.json"]) {
      try {
        const r = await fetch(url + "?t=" + Date.now(), { cache: "no-store" });
        if (r.ok) { const j = await r.json(); if (j && j.radios) { ESTATICO = !url.startsWith(API); return j; } }
      } catch (e) {}
    }
    return { site: { nome: "Rádio" }, radios: [], noticias: { limite: 5, feeds: [], manuais: [] } };
  }

  // ---------- paletas caribenhas ----------
  const PALETAS = {
    frances:  { nome: "Francês FM (site)",   desc: "Preto, vermelho e o degradê do logo", corPrimaria: "#e6231d", corDestaque: "#ff632a", corSol: "#fcb91d", corEscura: "#000000", corAreia: "#13110f" },
    caribe:   { nome: "Mar do Caribe",       desc: "Azul oceano, turquesa e coral", corPrimaria: "#0a7ea4", corDestaque: "#ff6f61", corSol: "#2ec4b6", corEscura: "#053b50", corAreia: "#eefafa" },
    porDoSol: { nome: "Pôr do Sol Tropical", desc: "Papaia, hibisco e manga",       corPrimaria: "#f2613f", corDestaque: "#d63a6a", corSol: "#ffc94d", corEscura: "#2d1e4a", corAreia: "#fff5ea" },
    coqueiro: { nome: "Coqueiro & Areia",    desc: "Verde palmeira, areia e sol",   corPrimaria: "#1f8a7d", corDestaque: "#e76f51", corSol: "#e9c46a", corEscura: "#1e3d4a", corAreia: "#faf3e6" },
  };
  const VARS = { corPrimaria: "--primary", corDestaque: "--accent", corSol: "--sun", corEscura: "--deep", corAreia: "--sand" };

  function aplicarCores(s) {
    const root = document.documentElement.style;
    const base = PALETAS[s.paleta] || PALETAS.frances;
    Object.entries(VARS).forEach(([k, v]) => root.setProperty(v, s[k] || base[k]));
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = s.corPrimaria || base.corPrimaria;
  }

  function aplicarTema() {
    const s = config.site || {};
    aplicarCores(s);
    const fundo = safeUrl(s.fundo);
    document.documentElement.style.setProperty("--bg-photo", fundo ? `url("${fundo.replace(/"/g, "%22")}")` : "none");
    document.title = (s.nome || "Rádio") + " — Ao vivo";
    $$("[data-site]").forEach((el) => {
      const k = el.dataset.site;
      if (k === "logo") el.innerHTML = imgHTML(s.logo, s.nome, "site-logo");
      else if (["instagram", "youtube", "facebook", "portal"].includes(k)) {
        if (s[k]) { el.href = s[k]; el.hidden = false; } else el.hidden = true;
      } else el.textContent = s[k] || "";
    });
  }

  // ---------- rádios ----------
  // endereço do streaming: sem "https://" ele é completado; em site https, "http://" vira "https://" (o navegador bloqueia áudio http)
  const urlStream = (u) => { u = String(u || "").trim(); if (!u) return ""; if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(u)) u = "https://" + u.replace(/^\/+/, ""); if (location.protocol === "https:" && /^http:\/\//i.test(u)) u = "https://" + u.slice(7); return u; };
  const radiosAtivas = () => (config.radios || []).filter((r) => r.ativo !== false).map((r) => { if (r.stream) r.stream = urlStream(r.stream); return r; });

  function renderRadios() {
    const lista = radiosAtivas();
    $$("[data-stations]").forEach((box) => {
      box.innerHTML = lista.length ? lista.map((r) => `
        <button class="station ${atual && atual.id === r.id ? "active" : ""}" data-id="${esc(r.id)}" aria-label="Ouvir ${esc(r.nome)}">
          <span class="station-logo">${imgHTML(r.logo, r.nome)}</span>
          <span class="station-info">
            <strong>${esc(r.nome)}</strong>
            <small>${esc([r.frequencia, r.cidade].filter(Boolean).join(" · "))}</small>
          </span>
          <span class="station-state"><span class="station-eq" aria-hidden="true"><i></i><i></i><i></i></span><em class="st-play">▶</em><em class="st-on">No ar</em></span>
        </button>`).join("") : `<p class="empty">Nenhuma rádio cadastrada. Abra o painel para adicionar.</p>`;
    });
    $$("[data-stations] .station").forEach((b) => b.addEventListener("click", () => {
      const r = radiosAtivas().find((x) => x.id === b.dataset.id);
      if (!r) return;
      $$(".sheet.open").forEach((x) => x.classList.remove("open"));
      if (atual && atual.id === r.id) alternar(); else selecionar(r, true);
    }));
    $$("[data-count]").forEach((el) => (el.textContent = lista.length));
  }

  function renderAgora() {
    const r = atual;
    $$("[data-np=logo]").forEach((el) => (el.innerHTML = r ? imgHTML(r.logo, r.nome, "np-img") : `<span class="img-fallback np-img">FM</span>`));
    $$("[data-np=name]").forEach((el) => (el.textContent = r ? r.nome : "Escolha uma rádio"));
    $$("[data-np=sub]").forEach((el) => (el.textContent = r ? [r.frequencia, r.cidade].filter(Boolean).join(" · ") : "Toque em uma emissora para ouvir"));
    $$("[data-np=city]").forEach((el) => (el.textContent = r ? String(r.cidade || r.nome).split(/\s+-\s+|,/)[0] : "Rádios"));
    $$("[data-np=freq]").forEach((el) => (el.textContent = r ? r.frequencia || "" : ""));
    $$(".station").forEach((b) => b.classList.toggle("active", !!r && b.dataset.id === r.id));
  }

  // App das lojas (Capacitor): controles nativos na tela de bloqueio/notificação e áudio em segundo plano
  const NATIVO = !!(window.Capacitor && typeof Capacitor.isNativePlatform === "function" && Capacitor.isNativePlatform());
  const MS_NATIVO = NATIVO ? (Capacitor.registerPlugin ? Capacitor.registerPlugin("MediaSession") : (Capacitor.Plugins || {}).MediaSession) : null;
  if (NATIVO) document.documentElement.classList.add("app-nativo");
  const nativo = (metodo, ...args) => { try { const r = MS_NATIVO && MS_NATIVO[metodo] && MS_NATIVO[metodo](...args); if (r && r.catch) r.catch(() => {}); } catch (e) {} };
  function setEstado(estado, texto) {
    document.body.dataset.player = estado; // idle | loading | playing | paused | error
    if (MS_NATIVO) nativo("setPlaybackState", { playbackState: estado === "playing" || estado === "loading" ? "playing" : estado === "paused" ? "paused" : "none" });
    $$("[data-np=status]").forEach((el) => (el.textContent = texto));
    $$("[data-np=play]").forEach((b) => b.setAttribute("aria-label", estado === "playing" || estado === "loading" ? "Pausar" : "Tocar"));
  }

  function selecionar(r, tocarJa) {
    atual = r;
    lsSet(LS_LAST, r.id);
    renderAgora();
    renderContato(); // a mensagem do WhatsApp cita a rádio atual
    if (config.banners && (config.banners.itens || []).some((x) => x.radios && x.radios.length)) renderBanners();   // banners por rádio
    atualizarTocando();
    querTocar = false; clearTimeout(vigia);
    audio.pause();
    if (!r.stream) { setEstado("error", "Endereço de streaming não cadastrado"); return; }
    if (PREVIEW) { setEstado("paused", "Prévia do layout"); if (tocarJa) ouvirNaPrevia(r); return; }
    audio.src = r.stream;
    if (tocarJa) tocar(); else setEstado("paused", "Pronto para tocar");
    mediaSession();
  }

  let querTocar = false, tentativas = 0, vigia = null;
  function reconectar(motivo) {
    if (!querTocar || !atual || !atual.stream || PREVIEW) return;
    clearTimeout(vigia);
    const espera = Math.min(15000, 1500 * Math.pow(2, Math.min(tentativas, 4)));   // 1,5s · 3s · 6s · 12s · 15s
    tentativas++;
    setEstado("loading", "Reconectando…");
    vigia = setTimeout(() => { if (!querTocar) return; audio.src = atual.stream; audio.play().catch(() => {}); }, tentativas === 1 ? 300 : espera);
  }
  function tocar() {
    querTocar = true; tentativas = 0;
    if (!atual) { const p = radiosAtivas()[0]; if (p) selecionar(p, true); return; }
    if (PREVIEW) { ouvirNaPrevia(atual); return; }
    if (!atual.stream) { selecionar(atual, false); return; }
    // reconecta ao vivo (evita tocar áudio "atrasado" do buffer)
    audio.src = atual.stream;
    setEstado("loading", "Conectando…");
    audio.play().catch((err) => { if (err && err.name === "AbortError") return; if (err && err.name === "NotAllowedError") { querTocar = false; setEstado("paused", "Toque para ouvir"); return; } reconectar("play falhou"); });
  }
  // Toca sozinho ao abrir. Se o navegador bloquear som automático (regra do iPhone/Android),
  // o primeiro toque em qualquer lugar da tela começa a rádio.
  function autoTocar() {
    const comecar = (e) => {
      soltar();
      if (e && e.target && e.target.closest && e.target.closest("[data-np=play],[data-np=loud],[data-np=mute],[data-np=next],[data-np=prev],[data-np=vol],.station,[data-stations] button,[data-watch]")) return;   // o próprio botão toca
      if (document.body.dataset.player !== "playing" && document.body.dataset.player !== "loading") tocar();
    };
    const soltar = () => { ["pointerdown", "keydown", "touchend"].forEach((ev) => document.removeEventListener(ev, comecar, true)); const d = $("#toque-ouvir"); if (d) d.remove(); };
    if (!atual || !atual.stream) return;
    querTocar = true; tentativas = 0;
    audio.src = atual.stream;
    setEstado("loading", "Conectando…");
    audio.play().then(soltar).catch((err) => {
      if (err && err.name !== "NotAllowedError") return;   // carga interrompida/trocada: não é bloqueio de som automático
      querTocar = false;
      setEstado("paused", "Toque para ouvir");
      // sem aviso na tela: o primeiro toque em qualquer lugar começa a rádio
      ["pointerdown", "keydown", "touchend"].forEach((ev) => document.addEventListener(ev, comecar, { capture: true, once: false }));
    });
  }

  function pausar() { querTocar = false; clearTimeout(vigia); audio.pause(); setEstado("paused", "Pausado"); }
  function alternar() { (document.body.dataset.player === "playing" || document.body.dataset.player === "loading") ? pausar() : tocar(); }

  ouvir("playing", () => { querTocar = true; tentativas = 0; clearTimeout(vigia); clearTimeout(vigiaRede); setEstado("playing", "AO VIVO"); });
  // Stream ao vivo caiu (sinal fraco, troca de wi-fi/4G, servidor): volta sozinho
  ouvir("ended", () => reconectar("fim"));
  let vigiaRede = null;   // separado do "vigia" para não cancelar uma reconexão já agendada
  ouvir("stalled", () => { clearTimeout(vigiaRede); vigiaRede = setTimeout(() => { if (audio.readyState < 3) reconectar("travou"); }, 8000); });
  ouvir("waiting", () => { clearTimeout(vigiaRede); vigiaRede = setTimeout(() => { if (audio.readyState < 3) reconectar("esperando"); }, 10000); });
  // Pausa que não veio do app (ligação, outro app tocando, fone desconectado): respeita e mostra pausado
  ouvir("pause", () => { if (querTocar && !audio.ended && audio.error == null && document.body.dataset.player === "playing") { querTocar = false; setEstado("paused", "Pausado"); } });
  let ultimoTempo = -1, parado = 0;
  setInterval(() => {
    const st = document.body.dataset.player;
    if (!querTocar || PREVIEW || (st !== "playing" && st !== "loading")) { parado = 0; ultimoTempo = -1; return; }
    if (st === "loading") { if (++parado >= 5) { parado = 0; reconectar("conectando demais"); } return; }   // ~15 s preso em "Conectando…"
    if (audio.paused && !audio.ended) { audio.play().catch(() => reconectar("pausou")); return; }
    if (audio.currentTime === ultimoTempo) { if (++parado >= 3) { parado = 0; reconectar("congelou"); } }   // ~9 s sem avançar
    else parado = 0;
    ultimoTempo = audio.currentTime;
  }, 3000);
  // Guarda do volume do iPhone: se o caminho do ganho ficar mudo com o player tocando, devolve o som
  let mudoSeg = 0;
  const amostra = new Float32Array(1024);
  setInterval(() => {
    if (!ganho || !querTocar || document.hidden || document.body.dataset.player !== "playing" || audio.muted) { mudoSeg = 0; return; }
    let silencio = ctxAudio.state !== "running";
    if (!silencio) { analisador.getFloatTimeDomainData(amostra); silencio = amostra.every((x) => x === 0); }
    if (!silencio) { mudoSeg = 0; return; }
    acordarGanho();
    if (++mudoSeg < 3) return;   // ~4,5 s em silêncio total
    mudoSeg = 0; falhasGanho++;
    trocarElemento();
    if (atual && atual.stream) { audio.src = atual.stream; audio.play().catch(() => {}); }
    $$("[data-np=vol]").forEach((o) => { o.value = 1; o.style.setProperty("--pos", "100%"); });
    if (falhasGanho >= 2) { semCors = true; trocarElemento(); if (atual && atual.stream) { audio.src = atual.stream; audio.play().catch(() => {}); } document.body.classList.add("vol-fixo"); toast("Neste aparelho use os botões de volume do celular"); }
    else toast("Som restaurado");
  }, 1500);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) acordarGanho(); });
  window.addEventListener("online", () => { if (querTocar && audio.readyState < 3) reconectar("online"); });
  ouvir("waiting", () => setEstado("loading", "Carregando…"));
  let testeSemCors = false;
  ouvir("error", () => {
    if (!audio.src) return;
    if (audio.crossOrigin && !ganho && !testeSemCors) {   // pode ser stream sem CORS: tenta tocar sem ele
      testeSemCors = true; audio.removeAttribute("crossorigin");
      audio.src = audio.src; audio.play().catch(() => {}); return;
    }
    if (testeSemCors) { testeSemCors = false; if (VOL_IOS && !semCors) audio.crossOrigin = "anonymous"; }   // falha de rede, não de CORS
    if (querTocar && tentativas < 8) { reconectar("erro"); return; }
    setEstado("error", "Streaming indisponível no momento");
  });
  ouvir("playing", () => {
    if (testeSemCors) { testeSemCors = false; semCors = true; document.body.classList.add("vol-fixo"); }   // só tocou sem CORS: volume nos botões
  });
  ouvir("play", acordarGanho);
  ["touchend", "click"].forEach((ev) => document.addEventListener(ev, acordarGanho, true));   // iOS só libera o áudio em toques
  document.addEventListener("visibilitychange", acordarGanho);

  function mediaSession() {
    if (!("mediaSession" in navigator) || !atual) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({ title: atual.nome, artist: atual.frequencia || "", album: config.site.nome || "" });
      npChave = ""; // a música atual é aplicada de novo pelo "Tocando agora"
      navigator.mediaSession.setActionHandler("play", tocar);
      navigator.mediaSession.setActionHandler("pause", pausar);
      navigator.mediaSession.setActionHandler("nexttrack", () => pular(1));
      navigator.mediaSession.setActionHandler("previoustrack", () => pular(-1));
    } catch (e) {}
    if (MS_NATIVO && !mediaSession.ligado) {
      mediaSession.ligado = true;
      nativo("setActionHandler", { action: "play" }, () => tocar());
      nativo("setActionHandler", { action: "pause" }, () => pausar());
      nativo("setActionHandler", { action: "stop" }, () => pausar());
      nativo("setActionHandler", { action: "nexttrack" }, () => pular(1));
      nativo("setActionHandler", { action: "previoustrack" }, () => pular(-1));
    }
    if (MS_NATIVO) nativo("setMetadata", { title: atual.nome, artist: atual.frequencia || "", album: config.site.nome || "", artwork: [{ src: new URL("assets/icons/icon-512.png", location.href).href, sizes: "512x512", type: "image/png" }] });
  }
  function pular(d) {
    const l = radiosAtivas(); if (!l.length) return;
    const i = atual ? l.findIndex((r) => r.id === atual.id) : -1;
    selecionar(l[(i + d + l.length) % l.length], true);
  }

  function definirMudo(m) { audio.muted = m; pintarMudo(); toast(m ? "Som desligado" : "Som ligado"); }
  function pintarMudo() {
    document.body.classList.toggle("mudo", audio.muted);
    $$("[data-np=mute]").forEach((b) => { b.textContent = audio.muted ? "🔇" : (document.body.classList.contains("vol-fixo") ? "🔊" : "🔈"); b.setAttribute("aria-label", audio.muted ? "Ativar o som" : "Silenciar"); b.setAttribute("aria-pressed", audio.muted ? "true" : "false"); });
  }

  function ligarControles() {
    $$("[data-np=play]").forEach((b) => b.addEventListener("click", alternar));
    $$("[data-np=next]").forEach((b) => b.addEventListener("click", () => pular(1)));
    $$("[data-np=prev]").forEach((b) => b.addEventListener("click", () => pular(-1)));
    // iPhone/iPad não deixam a página mudar o volume (só os botões do aparelho): detecta e avisa
    if (VOL_IOS && (!USAR_GANHO || !(window.AudioContext || window.webkitAudioContext))) document.body.classList.add("vol-fixo");
    // Barra de volume com curva de áudio (como num aparelho de som): metade da barra ≈ metade do volume que se ouve.
    // O som final = volume do celular × volume da barra. (Páginas web não podem ler/mudar o volume do sistema.)
    const aplicarVolume = (pos, origem) => {
      pos = Math.min(1, Math.max(0, +pos || 0));
      if (pos < 0.04) pos = 0; else if (pos > 0.97) pos = 1;   // encaixa nas pontas (fácil zerar ou ir ao máximo no dedo)
      if (VOL_IOS) {
        // no iPhone, 100% toca direto; abaixo disso liga o ganho (precisa ser num toque — a barra é um toque)
        if (ganho) { ganho.gain.setValueAtTime(pos * pos, ctxAudio.currentTime); ganho.gain.value = pos * pos; acordarGanho(); }
      } else audio.volume = pos * pos;
      lsSet(LS_VOL, String(pos));
      $$("[data-np=vol]").forEach((o) => { if (o !== origem) o.value = pos; o.style.setProperty("--pos", pos * 100 + "%"); o.setAttribute("aria-valuetext", Math.round(pos * 100) + "%"); });
      if (pos > 0 && audio.muted) definirMudo(false);
      document.body.classList.toggle("vol-zero", pos === 0);
    };
    const salvo = VOL_IOS ? 1 : parseFloat(lsGet(LS_VOL) ?? "0.8");   // iPhone: abre sempre em 100% (toca direto, sem desvio)
    $$("[data-np=vol]").forEach((v) => {
      v.value = isNaN(salvo) ? 0.8 : salvo;
      v.addEventListener("input", () => aplicarVolume(v.value, v));
      v.addEventListener("change", () => aplicarVolume(v.value, v));
      if (VOL_IOS) {   // liga o controle de volume no próprio toque da barra (regra do iPhone) e reaplica ao soltar
        ["touchend", "pointerup", "click"].forEach((ev) => v.addEventListener(ev, () => { if (+v.value < 1 && ligarGanho()) acordarGanho(); aplicarVolume(v.value, v); }, { passive: true }));
      }
    });
    aplicarVolume(isNaN(salvo) ? 0.8 : salvo);
    window.__volumeApp = { aplicarVolume, get audio() { return audio; }, trocarElemento, get ganho() { return ganho; }, get estado() { return { querTocar, tentativas, parado, ultimoTempo }; } };
    if (location.hash === "#diag") {
      const d = document.createElement("pre"); d.style.cssText = "position:fixed;left:6px;bottom:6px;z-index:99999;background:#000c;color:#0f0;font:11px monospace;padding:6px;border-radius:6px;max-width:95vw;white-space:pre-wrap;pointer-events:none";
      document.body.appendChild(d);
      setInterval(() => { d.textContent = `iOS:${EH_IOS} volIOS:${VOL_IOS} semCors:${semCors} cross:${audio.crossOrigin}\nbarra:${($("[data-np=vol]") || {}).value} audio.volume:${audio.volume.toFixed(2)} mudo:${audio.muted}\nganho:${ganho ? ganho.gain.value.toFixed(2) : "-"} ctx:${ctxAudio ? ctxAudio.state : "-"} player:${document.body.dataset.player}`; }, 500);
    }   // usado nos testes automáticos
    $$("[data-watch]").forEach((b) => b.addEventListener("click", (e) => { e.preventDefault(); abrirVideo(); }));
    // 🔈 silencia / ativa · 🔊 ativa o som (e começa a tocar se estiver parado)
    $$("[data-np=mute]").forEach((b) => b.addEventListener("click", (e) => {
      e.stopPropagation();
      const ligar = audio.muted;
      definirMudo(!audio.muted);
      // iPhone: o autofalante é o único controle — ao ativar o som, começa a tocar se estiver parado
      if (ligar && document.body.classList.contains("vol-fixo") && document.body.dataset.player !== "playing" && document.body.dataset.player !== "loading") tocar();
    }));
    $$("[data-np=loud]").forEach((b) => b.addEventListener("click", (e) => {
      e.stopPropagation();
      definirMudo(false);
      const nivel = ganho ? ganho.gain.value : audio.volume;
      if (nivel < 0.05 && !document.body.classList.contains("vol-fixo")) window.__volumeApp.aplicarVolume(0.8, b);
      if (document.body.dataset.player !== "playing" && document.body.dataset.player !== "loading") tocar();
    }));
    pintarMudo();
    $$("[data-open-admin]").forEach((b) => b.addEventListener("click", () => { $$(".sheet.open").forEach((x) => x.classList.remove("open")); abrirAdmin(); }));
    // Acesso ao painel escondido do ouvinte: só para quem usa #admin / ?admin, já está logado, ou toca 5x na logo
    const LS_ADM = "radioapp.admVisivel";
    const mostrarAdm = () => { document.body.classList.add("modo-adm"); lsSet(LS_ADM, "1"); };
    if (location.hash === "#admin" || /[?&]admin\b/.test(location.search) || lsGet(LS_ADM) === "1" || lsGet(LS_SES) || sessionStorage.getItem(LS_SES)) document.body.classList.add("modo-adm");
    window.__mostrarAdm = mostrarAdm;
    let toquesLogo = 0, tLogo = null;
    document.addEventListener("click", (e) => {
      if (!e.target.closest || !e.target.closest(".h-logo, .brand, .logo, [data-site=logo]")) return;
      toquesLogo++; clearTimeout(tLogo); tLogo = setTimeout(() => (toquesLogo = 0), 2500);
      if (toquesLogo >= 5) { e.preventDefault(); toquesLogo = 0; mostrarAdm(); abrirAdmin(); }
    });
    $$("[data-toggle]").forEach((b) => b.addEventListener("click", () => { const t = $(b.dataset.toggle); if (t) t.classList.toggle("open"); }));
    $$(".sheet").forEach((sh) => sh.addEventListener("click", (e) => { if (e.target === sh || e.target.closest("[data-close-sheet]")) sh.classList.remove("open"); }));
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") { $$(".sheet.open").forEach((x) => x.classList.remove("open")); const m = $("#ra-modal.open"); if (m && m._fechar) m._fechar(); } });
    document.addEventListener("keydown", (e) => { if (e.code === "Space" && !/INPUT|TEXTAREA|SELECT|BUTTON/.test(e.target.tagName)) { e.preventDefault(); alternar(); } });
  }

  // ---------- "Tocando agora" (música atual) ----------
  const mountDe = (r) => { if (r && r.mount) return String(r.mount).replace(/[^A-Za-z0-9_]/g, ""); const m = String((r && r.stream) || "").split("?")[0].split("/").pop().replace(/\.(aac|mp3|m3u8?|ogg)$/i, ""); return /^[A-Za-z0-9_]+$/.test(m) ? m : ""; };
  // ---------- "Tocando agora": metadados do stream (RDS) ----------
  // Fonte principal: serviço público da Triton/StreamTheWorld (o mesmo provedor do stream), lido direto pelo app.
  // Os nomes vêm em maiúsculas e às vezes com acento quebrado; o catálogo do iTunes corrige a grafia e traz a capa.
  const npCache = {};
  let npChave = "";
  // O stream manda acentos em outra codificação: cada letra acentuada vira "\uFFFD". Conserta as palavras mais comuns.
  const PALAVRAS = ["VOCÊ", "VOCÊS", "NÃO", "SÃO", "MÃE", "MÃO", "MÃOS", "IRMÃO", "CORAÇÃO", "PAIXÃO", "SOLIDÃO", "ILUSÃO", "TRAIÇÃO", "EMOÇÃO", "CANÇÃO", "SERTÃO", "SAFADÃO", "PISEIRO", "ATÉ", "É", "JÁ", "LÁ", "SÓ", "TÁ", "AÍ", "DÁ", "NÓS", "VÓS", "ALÔ", "CAMBORIÚ", "SAÚDE", "MÚSICA", "ÚLTIMA", "ÚNICA", "PRÓXIMA", "SÁBADO", "PÔR", "ESTÁ", "ESTÃO", "VIDA", "FÉ", "BEBÊ", "NENÊ", "CAFÉ", "PORQUÊ", "TAMBÉM", "NINGUÉM", "ALGUÉM", "ALÉM", "PARABÉNS", "MÊS", "TRÊS", "FORRÓ", "XOTE", "MAIARA", "SIMONE", "MARÍLIA", "MENDONÇA", "HENRIQUE", "JULIANO", "ZÉ", "NETO", "CRISTIANO", "JOÃO", "GUSTAVO", "LÉO", "SANTANA", "CALCINHA", "DEVINHO", "VITINHO", "KAUAN", "SÃO", "LOUCO", "MALOKA", "VAQUEIRO", "VAQUEJADA", "CORAÇÕES", "PAIXÕES", "AVIÕES", "MILHÕES", "LIGAÇÃO", "SEPARAÇÃO", "RECAÍDA", "SAUDADE", "BÊBADO", "BÊBADA", "CACHAÇA", "MOÇA", "MOÇO", "PRAÇA", "DANÇA", "DANÇAR", "BALANÇA", "ESPERANÇA", "CONFIANÇA", "LEMBRANÇA", "ABRAÇO", "ABRAÇA", "COMEÇO", "COMEÇAR", "PEÇO", "PREÇO", "CABEÇA", "AGORA"];
  const consertarPalavra = (w) => {
    if (!w.includes("\uFFFD")) return w;
    const re = new RegExp("^" + w.toUpperCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\uFFFD/g, ".") + "$");
    const achou = PALAVRAS.find((p) => p.length === w.length && re.test(p));
    if (achou) return w === w.toUpperCase() ? achou : achou.toLowerCase();
    return w.replace(/\uFFFD\uFFFDO$/i, "ÇÃO").replace(/\uFFFD\uFFFDES$/i, "ÇÕES").replace(/\uFFFDO(S?)$/i, "ÃO$1").replace(/\uFFFDES$/i, "ÕES").replace(/\uFFFD/g, "");
  };
  const limparNp = (t) => String(t || "").replace(/^["'\s]+|["'\s]+$/g, "").split(/(\s+)/).map(consertarPalavra).join("").replace(/\s+/g, " ").trim();
  const norm = (t) => String(t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\(.*?\)|\[.*?\]/g, "").replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
  // Padrão do RDS: primeira letra de cada palavra maiúscula ("FALTA VOCÊ" / "falta você" → "Falta Você")
  const titleCase = (t) => String(t || "").toLocaleLowerCase("pt-BR").replace(/(^|[\s(\[\-\/"“&+.,])(\p{L})/gu, (m, a, b) => a + b.toLocaleUpperCase("pt-BR"));

  async function metaTriton(mount) {
    const r = await fetch("https://np.tritondigital.com/public/nowplaying?mountName=" + encodeURIComponent(mount) + "&numberToFetch=1&eventType=track", { cache: "no-store" });
    if (!r.ok) return null;
    const d = new DOMParser().parseFromString(await r.text(), "application/xml");
    const info = d.querySelector("nowplaying-info"); if (!info) return null;
    const p = {}; info.querySelectorAll("property").forEach((x) => (p[x.getAttribute("name")] = x.textContent));
    const titulo = limparNp(p.cue_title), artista = limparNp(p.track_artist_name);
    return titulo || artista ? { titulo, artista } : null;
  }
  // O RDS também manda vinhetas, comerciais e o nome da própria rádio: isso não é música e não vira "Tocando agora"
  const NAO_MUSICA = /\b(franc[eê]s\s*fm|intervalo|comercia(l|is)|vinheta|spot|propaganda|publicidade|patroc[ií]nio|hora certa|chamada|promo[cç][aã]o|jingle|unknown|desconhecid[oa]|sem t[ií]tulo|advert|commercial|station id)\b/i;
  function ehMusica(m, r) {
    if (!m || !(m.titulo || m.artista)) return false;
    const t = norm(m.titulo), a = norm(m.artista), nomeRadio = norm(r && r.nome);
    if (NAO_MUSICA.test(m.titulo + " " + m.artista)) return false;
    if (!t || /^[\d\s:-]+$/.test(t)) return false;                    // só números/horário
    if (nomeRadio && (t === nomeRadio || a === nomeRadio)) return false;
    return true;
  }

  async function enriquecer(m) {   // grafia correta + capa do álbum (iTunes Search, com cache)
    const k = norm(m.titulo) + "|" + norm(m.artista);
    if (k in npCache) return npCache[k] || m;
    npCache[k] = null;
    const art = norm(m.artista).split(" ").filter((w) => w.length > 2).slice(0, 2).join(" ");
    for (const termo of [m.titulo + " " + art, m.titulo]) {
      try {
        const r = await fetch("https://itunes.apple.com/search?entity=song&limit=8&country=BR&term=" + encodeURIComponent(termo));
        const j = await r.json();
        const alvoT = norm(m.titulo), alvoA = norm(m.artista).slice(0, 5);
        const ok = (j.results || []).find((x) => { const t = norm(x.trackName); return (t === alvoT || t.startsWith(alvoT) || alvoT.startsWith(t)) && (!alvoA || norm(x.artistName).startsWith(alvoA) || norm(x.artistName).includes(alvoA)); });
        if (ok) { npCache[k] = { titulo: ok.trackName.replace(/\s*\((Ao Vivo|Live)\)\s*$/i, ""), artista: ok.artistName, capa: (ok.artworkUrl100 || "").replace("100x100bb", "300x300bb") }; return npCache[k]; }
      } catch (e) { break; }
    }
    npCache[k] = { titulo: titleCase(m.titulo), artista: titleCase(m.artista), capa: "" };
    return npCache[k];
  }

  async function atualizarTocando() {
    const r = atual, mount = mountDe(r);
    let m = null;
    if (r && r.tocandoTexto) m = { titulo: r.tocandoTexto, artista: "" };
    else if (!PREVIEW && mount) {
      try { m = await metaTriton(mount); } catch (e) {}
      if (!m) {   // reserva: proxy PHP do app ou endpoint do site
        const base = (config.site && config.site.tocandoBase) || "https://francesfm.com.br/playing/";
        for (const url of ESTATICO ? [base + mount] : [API + "tocando.php?mount=" + mount, "/playing/" + mount]) {
          try { const x = await fetch(url, { cache: "no-store" }); if (x.ok) { const j = await x.json(); const t = limparNp(j.text); if (t) { const [ti, ...ar] = t.split(/,\s*/); m = { titulo: ti, artista: ar.join(", ") }; break; } } } catch (e) {}
        }
      }
      if (m && !ehMusica(m, r)) m = null;
      if (m && m.titulo) m = await enriquecer(m);
      if (m) m = { ...m, titulo: titleCase(m.titulo), artista: titleCase(m.artista) };
    }
    if (atual !== r) return;                       // trocou de rádio durante a busca
    // Programa no ar (jornalismo, futebol, humor…): aparece quando não há música, ou sempre se marcado no painel
    const prog = r && !r.tocandoTexto ? programaAtual(r) : null;
    if (prog && (!m || prog.mostrarComMusica)) {
      const [, emoji, tipoNome] = tipoProg(prog.tipo);
      const sub = [prog.apresentador ? "Com " + prog.apresentador : "", prog.descricao].filter(Boolean).join(" · ");
      m = { titulo: prog.nome, artista: `${emoji} ${tipoNome}${sub ? " · " + sub : ""}`, capa: safeUrl(prog.imagem) || "", programa: true };
    }
    const chave = m ? m.titulo + "|" + m.artista + "|" + (m.capa || "") : "";
    document.body.classList.toggle("np-programa", !!(m && m.programa));
    const texto = m ? [m.titulo, m.artista].filter(Boolean).join(" — ") : "";
    $$("[data-np=song]").forEach((e) => (e.textContent = texto || (r ? r.slogan || config.site.slogan || "" : "")));
    $$("[data-np=track]").forEach((e) => (e.textContent = m ? m.titulo : ((r && r.slogan) || config.site.slogan || "")));
    $$("[data-np=artist]").forEach((e) => (e.textContent = m ? m.artista : ""));
    // Música no RDS sem imagem: a bola da logo da rádio. Sem informação de música: sem capa.
    const bola = safeUrl((r && r.logo) || (config.site && config.site.icone) || "") || "assets/site/icone.svg";
    $$("[data-np=cover]").forEach((e) => {
      const temCapa = !!(m && m.capa);
      e.innerHTML = m ? `<img src="${esc(temCapa ? m.capa : bola)}" alt="${esc(temCapa ? "Capa: " + m.titulo : ((r && r.nome) || "Logo da rádio"))}" ${temCapa ? `onerror="this.onerror=null;this.src='${esc(bola)}';this.parentNode.classList.add('bola')"` : ""}>` : "";
      e.classList.toggle("on", !!m); e.classList.toggle("bola", !!m && !temCapa);
    });
    document.body.classList.toggle("has-song", !!texto);
    if (chave !== npChave && ("mediaSession" in navigator || MS_NATIVO) && r) {   // tela de bloqueio / central de controle
      npChave = chave;
      if (MS_NATIVO) nativo("setMetadata", { title: m ? m.titulo : r.nome, artist: m ? m.artista || r.nome : (r.frequencia || ""), album: r.nome,
        artwork: [{ src: m && m.capa ? new URL(m.capa, location.href).href : new URL("assets/icons/icon-512.png", location.href).href, sizes: "512x512", type: m && m.capa ? "image/jpeg" : "image/png" }] });
      if (!("mediaSession" in navigator)) return;
      try {
        navigator.mediaSession.metadata = new MediaMetadata({ title: m ? m.titulo : r.nome, artist: m ? m.artista || r.nome : (r.frequencia || ""), album: r.nome,
          artwork: m && m.capa ? [{ src: new URL(m.capa, location.href).href, sizes: "512x512" }] : [{ src: new URL("assets/icons/icon-512.png", location.href).href, sizes: "512x512", type: "image/png" }] });
      } catch (e) {}
    }
  }
  setInterval(() => { if (!document.hidden) atualizarTocando(); }, 20000);

  // ---------- prévia: o visualizador do claude.ai bloqueia áudio externo ----------
  // Em vez de um botão que "não faz nada", oferece links reais para ouvir cada rádio.
  function ouvirNaPrevia(r) {
    const lista = radiosAtivas().filter((x) => x.stream);
    modal(`<div class="rm-msg"><span class="rm-ico">📻</span><h3>Ouvir ao vivo</h3>
      <p>Nesta prévia o navegador bloqueia o áudio. Toque abaixo para ouvir agora em uma nova aba. No app publicado, o som toca aqui mesmo, sem sair da página.</p>
      <div class="rm-links">${lista.map((x) => `<a class="btn ${r && x.id === r.id ? "primary" : "ghost"}" href="${esc(x.stream)}" target="_blank" rel="noopener">▶ ${esc(x.nome)}${x.frequencia ? " · " + esc(x.frequencia) : ""}</a>`).join("")}</div></div>`);
  }

  // ---------- VEJA: transmissão ao vivo do YouTube ----------
  const urlCanal = () => { const y = (config.site && config.site.youtube) || ""; return /^https?:/i.test(y) ? y.replace(/\/+$/, "") : ""; };
  let estadoVideo = null;

  // Status da transmissão: no servidor vem do aovivo.php; no GitHub Pages, do data/aovivo.json (atualizado a cada 5 min)
  async function obterAoVivo() {
    if (PREVIEW) return null;
    const urls = ESTATICO ? ["data/aovivo.json?t=" + Date.now()] : [API + "aovivo.php?t=" + Date.now(), "data/aovivo.json?t=" + Date.now()];
    for (const u of urls) {
      try { const r = await fetch(u, { cache: "no-store" }); if (r.ok) { const j = await r.json(); if (j && !j.erro) { j._t = Date.now(); return j; } } } catch (e) {}
    }
    return null;
  }
  async function checarAoVivo() {
    const v = await obterAoVivo();
    if (v) estadoVideo = v;
    marcarVideo(estadoVideo || { aoVivo: false });
  }
  function marcarVideo(v) {
    document.body.dataset.video = v.aoVivo ? "live" : "off";
    $$("[data-watch-sub]").forEach((el) => (el.textContent = v.aoVivo ? "Ao vivo agora" : "Canal no YouTube"));
    $$("[data-watch]").forEach((el) => (el.hidden = !urlCanal()));
  }
  setInterval(() => { if (!document.hidden) checarAoVivo(); }, 120000);

  let retomarAposVideo = false;   // a rádio estava tocando quando o VEJA abriu
  function modal(html, cls = "") {
    let m = $("#ra-modal");
    if (!m) { m = document.createElement("div"); m.id = "ra-modal"; document.body.appendChild(m); }
    m.className = "open " + cls;
    m.innerHTML = `<div class="rm-box"><button class="rm-x" aria-label="Fechar">×</button>${html}</div>`;
    const fechar = () => {
      clearInterval(vigiaLive);
      try { if (m._player) { m._player.destroy(); m._player = null; } } catch (e) {}
      const eraVideo = m.classList.contains("video");
      m.className = ""; m.innerHTML = "";                       // remove o vídeo (para o som dele)
      if (eraVideo && retomarAposVideo) { retomarAposVideo = false; tocar(); toast("Voltando para " + (atual ? atual.nome : "a rádio")); }
    };
    $(".rm-x", m).onclick = fechar;
    m.onclick = (e) => { if (e.target === m) fechar(); };
    m._fechar = fechar;
    return m;
  }

  const idCanalYT = () => { const m = String((config.site && config.site.youtube) || "").match(/UC[\w-]{22}/); return m ? m[0] : ""; };

  let vigiaLive = null, ytApi = null;
  function carregarYT() {
    if (window.YT && YT.Player) return Promise.resolve();
    if (ytApi) return ytApi;
    ytApi = new Promise((ok, erro) => {
      const ant = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => { if (ant) try { ant(); } catch (e) {} ok(); };
      const sc = document.createElement("script"); sc.src = "https://www.youtube.com/iframe_api"; sc.onerror = () => { ytApi = null; erro(new Error("api")); };
      document.head.appendChild(sc);
      setTimeout(() => { if (!(window.YT && YT.Player)) { ytApi = null; erro(new Error("timeout")); } }, 10000);
    });
    return ytApi;
  }
  // A lista de envios do canal (UU…) começa pela transmissão que está no ar: o player oficial diz se o 1º vídeo é ao vivo
  const listaEnvios = (canalId) => "UU" + canalId.slice(2);
  // Sonda escondida e sem som: devolve {videoId, titulo} se houver live, null se não houver, undefined se não deu para saber
  function sondarLive(canalId) {
    return carregarYT().then(() => new Promise((ok) => {
      const box = document.createElement("div");
      box.style.cssText = "position:fixed;left:-9999px;top:0;width:320px;height:180px;opacity:0;pointer-events:none";
      const alvo = document.createElement("div"); box.appendChild(alvo); document.body.appendChild(box);
      let fim = false, pl = null;
      const terminar = (r) => { if (fim) return; fim = true; try { pl && pl.destroy(); } catch (e) {} box.remove(); ok(r); };
      const avaliar = () => { try { const d = pl.getVideoData(); if (d && d.video_id && d.isLive === true) return terminar({ videoId: d.video_id, titulo: d.title || "" }); if (d && d.video_id && d.isLive === false) return terminar(null); } catch (e) {} };
      pl = new YT.Player(alvo, {
        width: 320, height: 180,
        playerVars: { listType: "playlist", list: listaEnvios(canalId), autoplay: 1, mute: 1, playsinline: 1, controls: 0 },
        events: {
          onReady: () => { avaliar(); setTimeout(() => { avaliar(); setTimeout(() => { avaliar(); terminar(undefined); }, 3000); }, 1500); },
          onStateChange: (e) => { if (e.data === 1 || e.data === 3) avaliar(); },
          onError: () => terminar(undefined),
        },
      });
      setTimeout(() => terminar(undefined), 12000);
    })).catch(() => undefined);
  }
  // Player visível da aba "Ao vivo": abre a live e dá play sozinho
  function playerVivo(m, vivo, canalId) {
    const alvo = $("#yt-vivo", m); if (!alvo) return;
    const conhecido = !!(vivo && vivo.aoVivo && vivo.videoId);
    const vars = { autoplay: 1, playsinline: 1, rel: 0, modestbranding: 1 };
    const opts = { width: "100%", height: "100%", playerVars: vars, events: {} };
    if (conhecido) opts.videoId = vivo.videoId; else { vars.listType = "playlist"; vars.list = listaEnvios(canalId); }
    let decidido = false, pl = null;
    const tirarAviso = () => { const o = $(".rm-procura", m); if (o) o.remove(); };
    const confirmar = (d) => {
      if (decidido) return; decidido = true; tirarAviso();
      estadoVideo = { aoVivo: true, videoId: d.video_id, titulo: d.title || (vivo && vivo.titulo) || "", embed: true, _t: Date.now() }; marcarVideo(estadoVideo);
      const st = $(".rm-info strong", m); if (st) st.textContent = estadoVideo.titulo || "Transmissão ao vivo";
      const a = $(".rm-info a", m); if (a) a.href = "https://www.youtube.com/watch?v=" + d.video_id;
      garantirPlay();
    };
    const naoEsta = () => { if (decidido) return; decidido = true; try { pl.destroy(); } catch (e) {} if (m.classList.contains("open")) telaVideo("vivo", { aoVivo: false }, true); };
    const avaliar = () => {
      let d; try { d = pl.getVideoData(); } catch (e) {}
      if (!d || !d.video_id) return false;
      if (conhecido || d.isLive === true) { confirmar(d); return true; }
      if (d.isLive === false) { naoEsta(); return true; }
      return false;
    };
    const garantirPlay = () => setTimeout(() => {   // celular bloqueou o play com som: toca sem som e oferece "Ativar som"
      try {
        if (!m.classList.contains("open") || pl.getPlayerState() === 1) return;
        pl.mute(); pl.playVideo();
        if (!$(".rm-som", m)) {
          const b = document.createElement("button"); b.className = "rm-som"; b.textContent = "🔊 Toque para ativar o som";
          b.onclick = () => { try { pl.unMute(); pl.setVolume(100); pl.playVideo(); } catch (e) {} b.remove(); };
          $(".rm-video", m).appendChild(b);
        }
      } catch (e) {}
    }, 2500);
    opts.events.onReady = () => {
      try { pl.playVideo(); } catch (e) {}
      if (!avaliar()) setTimeout(() => { if (!avaliar() && !decidido) { let d; try { d = pl.getVideoData(); } catch (e) {} if (d && d.video_id) confirmar(d); else naoEsta(); } }, 2500);
    };
    opts.events.onStateChange = (e) => { if (e.data === 1) { const b = $(".rm-som", m); if (b && !pl.isMuted()) b.remove(); } if (!decidido && (e.data === 1 || e.data === 3)) avaliar(); };
    opts.events.onError = () => naoEsta();
    pl = new YT.Player(alvo, opts);
    m._player = pl;
  }
  function telaVideo(ativa, vivo, sondado) {
    clearInterval(vigiaLive);
    const id = idCanalYT(), canal = urlCanal();
    const temLive = !!(vivo && vivo.aoVivo && vivo.videoId);
    const semEmbed = temLive && vivo.embed === false;
    const sabeQueNao = vivo && vivo.aoVivo === false;
    const linkLive = temLive ? `https://www.youtube.com/watch?v=${encodeURIComponent(vivo.videoId)}` : `${canal}/live`;
    const abas = `<div class="rm-tabs"><button data-v="vivo" class="${ativa === "vivo" ? "on" : ""}">🔴 Ao vivo</button><button data-v="videos" class="${ativa === "videos" ? "on" : ""}">▶ Últimos vídeos</button></div>`;
    const iframe = (src) => `<div class="rm-video"><iframe src="${src}" title="YouTube" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe></div>`;
    let corpo, info;
    if (ativa === "videos") {
      corpo = iframe(`https://www.youtube.com/embed/videoseries?list=UU${id.slice(2)}&rel=0&playsinline=1`);
      info = `<strong>Vídeos do canal</strong><a href="${esc(canal)}/videos" target="_blank" rel="noopener">Abrir no YouTube ↗</a>`;
    } else if (temLive && !semEmbed) {
      corpo = `<div class="rm-video"><div id="yt-vivo"></div></div>`;
      info = `<span class="live-pill">● AO VIVO</span><strong>${esc(vivo.titulo || "Transmissão ao vivo")}</strong><a href="${esc(linkLive)}" target="_blank" rel="noopener">Abrir no YouTube ↗</a>`;
    } else if (semEmbed) {
      corpo = `<div class="rm-espera"><span class="live-pill">● AO VIVO AGORA</span><h3>${esc(vivo.titulo || "Transmissão ao vivo")}</h3><p>O canal só permite assistir esta transmissão no YouTube.</p><a class="btn primary" href="${esc(linkLive)}" target="_blank" rel="noopener">▶ Assistir ao vivo no YouTube</a></div>`;
      info = "";
    } else if (!sondado && id) {
      corpo = `<div class="rm-video"><div id="yt-vivo"></div><div class="rm-espera rm-procura"><span class="rm-pulso"></span><h3>Abrindo a transmissão ao vivo…</h3></div></div>`;
      info = `<span class="live-pill">● AO VIVO</span><strong>Transmissão ao vivo</strong><a href="${esc(linkLive)}" target="_blank" rel="noopener">Abrir no YouTube ↗</a>`;
    } else if (sondado === true || (sabeQueNao && sondado !== "falhou")) {
      corpo = `<div class="rm-espera"><span class="rm-pulso"></span><h3>O canal não está ao vivo agora</h3><p>Deixe esta tela aberta: quando a transmissão começar, ela abre aqui sozinha.</p><button class="btn primary" data-v="videos">▶ Ver os últimos vídeos</button></div>`;
      info = `<small class="rm-dica">Verificando a cada minuto…</small>`;
    } else {   // player oficial não carregou: abre a lista do canal (começa pela live que estiver no ar)
      corpo = iframe(`https://www.youtube.com/embed/videoseries?list=${listaEnvios(id)}&autoplay=1&rel=0&playsinline=1`);
      info = `<span class="live-pill">● AO VIVO</span><strong>Transmissão ao vivo</strong><a href="${esc(linkLive)}" target="_blank" rel="noopener">Abrir no YouTube ↗</a>`;
    }
    const m = modal(`${abas}${corpo}${info ? `<div class="rm-info">${info}</div>` : ""}`, "video");
    $$("[data-v]", m).forEach((b) => (b.onclick = () => telaVideo(b.dataset.v, estadoVideo || vivo)));
    const aberta = () => m.classList.contains("open") && m.classList.contains("video") && $("[data-v=vivo].on", m);
    const comLive = (r) => { estadoVideo = { aoVivo: true, videoId: r.videoId, titulo: r.titulo || (estadoVideo && estadoVideo.titulo) || "", embed: true, _t: Date.now() }; marcarVideo(estadoVideo); telaVideo("vivo", estadoVideo); };
    // aba "Ao vivo": player oficial abre a live e dá play sozinho
    if (ativa === "vivo" && !semEmbed && !sondado && id && (temLive || true)) {
      const montar = () => { if (aberta()) playerVivo(m, temLive ? vivo : null, id); };
      if (window.YT && YT.Player) montar();
      else carregarYT().then(montar).catch(() => { if (aberta()) telaVideo("vivo", { aoVivo: null }, "falhou"); });
    }
    // insiste na transmissão: com a aba "Ao vivo" aberta sem live, confere de minuto em minuto e abre quando começar
    if (ativa === "vivo" && !temLive && sondado === true) {
      vigiaLive = setInterval(async () => {
        if (!aberta()) return clearInterval(vigiaLive);
        const v = await obterAoVivo();
        if (v && v.aoVivo && v.videoId) { estadoVideo = v; marcarVideo(v); return telaVideo("vivo", v); }
        const r = id ? await sondarLive(id) : null;
        if (r && aberta()) comLive(r);
      }, 60000);
    }
  }

  async function abrirVideo() {
    const canal = urlCanal();
    if (!canal) return toast("Canal do YouTube não cadastrado no painel");
    if (PREVIEW) {
      modal(`<div class="rm-msg"><span class="rm-ico">📺</span><h3>Transmissão ao vivo</h3><p>Nesta prévia o claude.ai bloqueia vídeos de outros sites. No app publicado, o vídeo ao vivo e os últimos vídeos abrem aqui dentro, sem sair do app.</p><a class="btn primary" href="${esc(canal)}/live" target="_blank" rel="noopener">Abrir canal no YouTube</a></div>`);
      return;
    }
    if (document.body.dataset.player === "playing" || document.body.dataset.player === "loading") { retomarAposVideo = true; pausar(); }   // não tocar rádio e vídeo juntos
    const v = await obterAoVivo();
    if (v) { estadoVideo = v; marcarVideo(v); }
    if (!idCanalYT()) {   // canal cadastrado como @nome: só dá para embutir quando sabemos o vídeo da live
      if (estadoVideo && estadoVideo.aoVivo && estadoVideo.videoId) return telaVideo("vivo", estadoVideo);
      return modal(`<div class="rm-msg"><span class="rm-ico">📺</span><h3>Abrir o canal</h3><p>Para abrir o vídeo dentro do app, cadastre no painel o link do canal com o ID (youtube.com/channel/UC…).</p><a class="btn primary" href="${esc(canal)}/live" target="_blank" rel="noopener">Abrir no YouTube</a></div>`);
    }
    telaVideo("vivo", estadoVideo);
  }

  // ---------- notícias ----------
  function top5(itens, limite) {
    return itens
      .filter((n) => n && n.titulo)
      .sort((a, b) => (b.destaque ? 1 : 0) - (a.destaque ? 1 : 0) || String(b.data || "").localeCompare(String(a.data || "")))
      .slice(0, limite || 5);
  }

  async function carregarNoticias() {
    const lim = (config.noticias && config.noticias.limite) || 5;
    const manuais = (config.noticias && config.noticias.manuais) || [];
    if (PREVIEW && Array.isArray(config.noticias && config.noticias.previa)) return config.noticias.previa.slice(0, lim);
    if (!PREVIEW) {
      // com PHP: api/noticias.php · sem PHP (GitHub Pages): data/noticias.json, gerado pela rotina do GitHub
      for (const url of ESTATICO ? ["data/noticias.json"] : [API + "noticias.php", "data/noticias.json"]) {
        try {
          const r = await fetch(url + "?t=" + Date.now(), { cache: "no-store" });
          if (r.ok) { const j = await r.json(); const l = Array.isArray(j) ? j : j && j.itens; if (Array.isArray(l) && l.length) return l.slice(0, lim); }
        } catch (e) {}
      }
    }
    return top5(manuais.slice(), lim);
  }

  const fmtData = (d) => { if (!d) return ""; const x = new Date(d.length === 10 ? d + "T12:00:00" : d); return isNaN(x) ? "" : x.toLocaleDateString("pt-BR", { day: "2-digit", month: "short" }); };

  const TITULOS = { instagram: "Últimas do Instagram", rss: "Últimas notícias", misto: "Destaques", manual: "Destaques" };
  async function renderNoticias() {
    const itens = await carregarNoticias();
    const modo = (config.noticias && config.noticias.modo) || "instagram";
    const fonte = itens[0] && itens[0].fonte;
    $$("[data-news-title]").forEach((el) => (el.textContent = modo === "rss" && fonte ? "Últimas do " + fonte : TITULOS[modo] || "Destaques"));
    $$(".sec-h h2 .ig, .sec-h h2 .tag-ig").forEach((el) => {      // ícone: Instagram ou jornal
      const ig = modo === "instagram";
      el.classList.toggle("ic-news", !ig);
      if (!ig) el.innerHTML = `<svg viewBox="0 0 24 24"><path fill="#fff" d="M4 4h13v15a1 1 0 0 0 2 0V8h2v11a3 3 0 0 1-3 3H6a2 2 0 0 1-2-2zm3 4v3h7V8zm0 5v2h7v-2zm0 4v2h7v-2z"/></svg>`;
    });
    $$("[data-news-more]").forEach((el) => { const ig = config.site.instagram; el.href = modo === "instagram" && ig ? ig : (config.site.portal || ig || "#"); });
    $$("[data-news]").forEach((box) => montarCarrossel(box, itens));
  }

  function montarCarrossel(box, itens) {
    clearInterval(box._timer);
    if (!itens.length) { box.innerHTML = `<p class="empty">Nenhuma notícia cadastrada.</p>`; return; }
    if (box.dataset.variant === "cards") return montarCards(box, itens);
    box.innerHTML = `
      <div class="nc-viewport"><div class="nc-track">
        ${itens.map((n, i) => `
          <a class="nc-slide" href="${esc(safeUrl(n.link) || "#")}" target="_blank" rel="noopener" data-i="${i}">
            <div class="nc-media">${safeUrl(n.imagem) ? `<img src="${esc(safeUrl(n.imagem))}" alt="" loading="lazy" onerror="this.remove()">` : ""}<span class="nc-num">${String(i + 1).padStart(2, "0")}</span></div>
            <div class="nc-body">
              <span class="nc-meta">${n.destaque ? `<b class="nc-badge">Destaque</b>` : ""}${esc(n.categoria || n.fonte || "Notícias")}${n.data ? " · " + esc(fmtData(n.data)) : ""}</span>
              <h3>${esc(n.titulo)}</h3>
              ${n.resumo ? `<p>${esc(n.resumo)}</p>` : ""}
            </div>
          </a>`).join("")}
      </div></div>
      <button class="nc-nav prev" aria-label="Anterior">‹</button>
      <button class="nc-nav next" aria-label="Próxima">›</button>
      <div class="nc-dots">${itens.map((_, i) => `<button aria-label="Notícia ${i + 1}" data-go="${i}"></button>`).join("")}</div>`;
    const track = $(".nc-track", box);
    let idx = 0;
    const ir = (i) => {
      idx = (i + itens.length) % itens.length;
      track.style.transform = `translateX(-${idx * 100}%)`;
      $$(".nc-dots button", box).forEach((d, k) => d.classList.toggle("on", k === idx));
      $$(".nc-slide", box).forEach((s, k) => s.classList.toggle("on", k === idx));
    };
    const auto = () => { clearInterval(box._timer); box._timer = setInterval(() => ir(idx + 1), 6000); };
    $(".prev", box).onclick = () => { ir(idx - 1); auto(); };
    $(".next", box).onclick = () => { ir(idx + 1); auto(); };
    $$(".nc-dots button", box).forEach((d) => (d.onclick = () => { ir(+d.dataset.go); auto(); }));
    box.onmouseenter = () => clearInterval(box._timer);
    box.onmouseleave = auto;
    let x0 = null, moved = false;
    track.addEventListener("pointerdown", (e) => { x0 = e.clientX; moved = false; });
    track.addEventListener("pointerup", (e) => { if (x0 == null) return; const dx = e.clientX - x0; if (Math.abs(dx) > 40) { moved = true; ir(idx + (dx < 0 ? 1 : -1)); auto(); } x0 = null; });
    track.addEventListener("click", (e) => { if (moved) { e.preventDefault(); moved = false; } });
    ir(0); auto();
  }

  // ---------- contato via WhatsApp ----------
  const ICON_WA = `<svg viewBox="0 0 32 32" aria-hidden="true"><path fill="currentColor" d="M16 3C9 3 3.3 8.6 3.3 15.6c0 2.4.7 4.7 1.9 6.7L3 29l6.9-2.2a12.7 12.7 0 0 0 6.1 1.5c7 0 12.7-5.6 12.7-12.6S23 3 16 3Zm0 23.1c-2 0-3.9-.6-5.5-1.6l-.4-.2-4.1 1.3 1.3-4-.3-.4a10.4 10.4 0 0 1-1.6-5.6C5.4 9.8 10.2 5.1 16 5.1s10.6 4.7 10.6 10.5S21.8 26.1 16 26.1Zm5.8-7.8c-.3-.2-1.9-.9-2.2-1-.3-.1-.5-.2-.7.2l-1 1.2c-.2.2-.4.2-.7.1a8.6 8.6 0 0 1-4.3-3.7c-.3-.6.3-.5.9-1.7.1-.2 0-.4 0-.5l-1-2.4c-.3-.6-.5-.5-.7-.5h-.6c-.2 0-.6.1-.9.4-.3.3-1.2 1.1-1.2 2.8s1.2 3.2 1.4 3.5c.2.2 2.4 3.6 5.8 5 2.1.9 3 1 4 .8.7-.1 1.9-.8 2.2-1.5.3-.7.3-1.4.2-1.5-.1-.1-.3-.2-.6-.3Z"/></svg>`;
  const contatos = () => (config.contato || []).filter((c) => c.ativo !== false);
  const linkWA = (c) => {
    const num = String(c.numero || "").replace(/\D/g, "");
    if (!num) return "";
    const msg = String(c.mensagem || "").replace(/\{radio\}/g, atual ? atual.nome : (config.site.nome || ""));
    return `https://wa.me/${num.length <= 11 ? "55" + num : num}${msg ? "?text=" + encodeURIComponent(msg) : ""}`;
  };
  const ICON_CAT = { comercial: "💼", promocional: "🎁", jornalismo: "🎙️", "peça sua música": "🎵", "mande seu alô": "📣" };
  const iconeDe = (c) => c.icone || ICON_CAT[(c.tipo || "").toLowerCase()] || "💬";

  function renderContato() {
    const lista = contatos();
    const item = (c) => {
      const href = linkWA(c);
      return `<a class="contact-btn ${href ? "" : "disabled"}" ${href ? `href="${esc(href)}" target="_blank" rel="noopener"` : `href="#" data-sem-numero`}>
        <span class="contact-ico ${safeUrl(c.iconeImg) ? "com-fig" : ""}">${safeUrl(c.iconeImg) ? `<img src="${esc(safeUrl(c.iconeImg))}" alt="">` : esc(iconeDe(c))}</span>
        <span class="contact-txt"><strong>${esc(c.tipo)}</strong><small>${esc(c.descricao || "Fale pelo WhatsApp")}</small></span>
        <span class="contact-wa">${ICON_WA}</span></a>`;
    };
    const normais = lista.filter((c) => !c.atalho), atalhos = lista.filter((c) => c.atalho);
    $$("[data-contact]").forEach((box) => (box.innerHTML = normais.length ? normais.map(item).join("") : `<p class="empty">Nenhum canal de contato ativo.</p>`));
    $$("[data-shortcuts]").forEach((box) => {
      box.innerHTML = atalhos.map((c) => { const h = linkWA(c); const img = safeUrl(c.iconeImg);
        return `<a class="shortcut ${img ? "com-fig" : ""}" ${h ? `href="${esc(h)}" target="_blank" rel="noopener"` : `href="#" data-sem-numero`}>${img ? `<span class="sc-fig"><img src="${esc(img)}" alt="" loading="lazy"></span>` : `<span>${esc(iconeDe(c))}</span>`}<b class="sc-txt">${esc(c.tipo)}</b></a>`; }).join("");
      box.hidden = !atalhos.length;
    });
    // botão flutuante + seletor
    let fab = $("#wa-fab");
    if (!lista.length) { if (fab) fab.remove(); return; }
    if (!fab) {
      fab = document.createElement("div"); fab.id = "wa-fab";
      document.body.appendChild(fab);
    }
    fab.innerHTML = `<div class="wa-pop" role="dialog" aria-label="Fale conosco"><header><strong>Fale conosco</strong><small>Escolha o assunto</small></header>${lista.map(item).join("")}</div>
      <button class="wa-btn" aria-label="Contato pelo WhatsApp">${ICON_WA}</button>`;
    $(".wa-btn", fab).onclick = () => fab.classList.toggle("open");
    $$("[data-sem-numero]").forEach((a) => (a.onclick = (e) => { e.preventDefault(); toast("Número de WhatsApp ainda não cadastrado no painel"); }));
  }
  document.addEventListener("click", (e) => { const f = $("#wa-fab"); if (f && !f.contains(e.target)) f.classList.remove("open"); });

  function montarCards(box, itens) {
    box.innerHTML = `<div class="nk-row">${itens.map((n, i) => `
      <a class="nk-card" href="${esc(safeUrl(n.link) || "#")}" target="_blank" rel="noopener">
        <div class="nk-img"><i class="nk-brand" aria-hidden="true">${esc(n.fonte || n.categoria || (config.site && config.site.nome) || "Notícias")}</i>${safeUrl(n.imagem) ? `<img src="${esc(safeUrl(n.imagem))}" alt="" loading="lazy" onerror="this.remove()">` : ""}<span>${String(i + 1).padStart(2, "0")}</span>${n.destaque ? `<b>Destaque</b>` : ""}${n.video ? `<em class="nk-play">▶</em>` : ""}</div>
        <div class="nk-txt"><small>${n.fonte === "Instagram" ? `<i class="ig-dot"></i>` : ""}${esc([n.fonte || n.categoria, fmtData(n.data)].filter(Boolean).join(" · "))}</small>
        <h3>${esc(n.titulo)}</h3></div>
      </a>`).join("")}</div>
      <div class="nc-dots">${itens.map((_, i) => `<button aria-label="Notícia ${i + 1}" data-go="${i}"></button>`).join("")}</div>`;
    const row = $(".nk-row", box), cards = $$(".nk-card", box), dots = $$(".nc-dots button", box);
    const ir = (i) => { const c = cards[(i + cards.length) % cards.length]; row.scrollTo({ left: c.offsetLeft - row.offsetLeft, behavior: "smooth" }); };
    const atualDot = () => { let k = 0, best = 1e9; cards.forEach((c, i) => { const d = Math.abs(c.offsetLeft - row.offsetLeft - row.scrollLeft); if (d < best) { best = d; k = i; } }); dots.forEach((d, i) => d.classList.toggle("on", i === k)); return k; };
    row.addEventListener("scroll", () => { clearTimeout(row._t); row._t = setTimeout(atualDot, 80); }, { passive: true });
    dots.forEach((d) => (d.onclick = () => ir(+d.dataset.go)));
    const auto = () => { clearInterval(box._timer); box._timer = setInterval(() => { const k = atualDot(); const fim = row.scrollLeft + row.clientWidth >= row.scrollWidth - 4; ir(fim ? 0 : k + 1); }, 5000); };
    ["pointerdown", "touchstart", "mouseenter"].forEach((ev) => row.addEventListener(ev, () => clearInterval(box._timer), { passive: true }));
    ["mouseleave", "touchend"].forEach((ev) => row.addEventListener(ev, auto, { passive: true }));
    atualDot(); auto();
  }

  // =========================================================
  //  PAINEL GERENCIAL
  // =========================================================
  let rascunho = null;
  let aba = "radios";

  async function abrirAdmin() {
    let ov = $("#ra-admin");
    if (!ov) { ov = document.createElement("div"); ov.id = "ra-admin"; document.body.appendChild(ov); }
    ov.className = "open";
    if (!sessao) { try { sessao = JSON.parse(sessionStorage.getItem(LS_SES) || localStorage.getItem(LS_SES) || "null"); } catch (e) { sessao = null; } }
    if (sessao && !PREVIEW && !ESTATICO) {   // confere se a sessão ainda vale
      try { const r = await fetch(API + "auth.php", { method: "POST", headers: authH({ "Content-Type": "application/json" }), body: JSON.stringify({ acao: "eu" }) }); if (r.ok) Object.assign(sessao, (await r.json()).usuario); else sessao = null; } catch (e) {}
    }
    if (!sessao) return telaLogin(ov);
    rascunho = clone(config);
    telaPainel(ov);
  }
  function fecharAdmin() { pararAudiencia(); limparImpressao(); const ov = $("#ra-admin"); if (ov) ov.className = ""; document.documentElement.classList.remove("adm-aberto"); }
  function guardarSessao() {
    try {
      sessionStorage.removeItem(LS_SES); localStorage.removeItem(LS_SES);
      if (sessao) (sessao.lembrar ? localStorage : sessionStorage).setItem(LS_SES, JSON.stringify(sessao));
    } catch (e) {}
  }
  function sessaoExpirou() { sessao = null; guardarSessao(); toast("Sua sessão expirou. Entre novamente.", "err"); telaLogin($("#ra-admin")); }

  function telaLogin(ov, msg = "") {
    ov.classList.remove("pagina"); document.documentElement.classList.remove("adm-aberto");
    ov.innerHTML = `
      <div class="adm-login">
        <button class="adm-x" data-close aria-label="Fechar">×</button>
        <div class="adm-lock">⚙</div>
        <h2>Painel gerencial</h2>
        <p>${PREVIEW ? "Prévia: usuário <b>admin</b> e senha <b>frances2026</b>. As alterações ficam salvas só neste navegador." : "Entre com seu usuário e senha."}</p>
        <form id="adm-form" class="adm-login-form" autocomplete="on">
          <label class="f"><span>Usuário</span><input id="adm-user" name="username" autocomplete="username" autocapitalize="none" spellcheck="false" required></label>
          <label class="f"><span>Senha</span><span class="pw"><input type="password" id="adm-senha" name="password" autocomplete="current-password" required><button type="button" class="pw-eye" aria-label="Mostrar senha">👁</button></span></label>
          <label class="lembrar"><input type="checkbox" id="adm-lembrar" checked> <span>Manter conectado neste aparelho (30 dias)</span></label>
          <button class="btn primary">Entrar</button>
        </form>
        <small id="adm-err">${esc(msg)}</small>
      </div>`;
    $("[data-close]", ov).onclick = fecharAdmin;
    olhinho(ov);
    $("#adm-user", ov).focus();
    $("#adm-form", ov).onsubmit = async (e) => {
      e.preventDefault();
      const btn = $("#adm-form button.primary", ov); btn.disabled = true; btn.textContent = "Entrando…";
      const lembrar = $("#adm-lembrar", ov).checked;
      const r = await entrar($("#adm-user", ov).value.trim().toLowerCase(), $("#adm-senha", ov).value, lembrar);
      btn.disabled = false; btn.textContent = "Entrar";
      if (r.erro) { $("#adm-err", ov).textContent = r.erro; $("#adm-senha", ov).select(); return; }
      sessao = Object.assign(r, { lembrar }); guardarSessao(); rascunho = clone(config); aba = "radios"; telaPainel(ov);
      toast(`Olá, ${sessao.nome}!`, "ok");
    };
  }
  function olhinho(root) { $$(".pw-eye", root).forEach((b) => (b.onclick = () => { const i = b.previousElementSibling; i.type = i.type === "password" ? "text" : "password"; })); }

  async function entrar(usuario, senha, lembrar) {
    if (PREVIEW || ESTATICO) {   // sem servidor: usuários guardados neste navegador (publicar exige o token do GitHub)
      const u = (await usuariosPrevia()).find((x) => x.usuario === usuario);
      if (!u || !(await senhaConfere(u, senha))) return { erro: "Usuário ou senha incorretos." };
      return { token: "previa", usuario: u.usuario, nome: u.nome, papel: u.papel, papelNome: PAPEIS[u.papel] };
    }
    try {
      const r = await fetch(API + "auth.php", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ acao: "login", usuario, senha, lembrar: !!lembrar }) });
      const j = await r.json();
      if (!r.ok) return { erro: j.erro || "Não foi possível entrar." };
      return Object.assign({ token: j.token }, j.usuario);
    } catch (e) { return { erro: "Servidor indisponível." }; }
  }
  async function sair() {
    if (!PREVIEW && !ESTATICO && sessao) { try { await fetch(API + "auth.php", { method: "POST", headers: authH({ "Content-Type": "application/json" }), body: JSON.stringify({ acao: "sair" }) }); } catch (e) {} }
    sessao = null; guardarSessao(); telaLogin($("#ra-admin")); toast("Você saiu do painel.");
  }

  // ---- usuários na prévia (sem servidor): ficam neste navegador, com senha em hash ----
  const PAPEIS = { admin: "Administrador", editor: "Editor" };
  const LS_USERS = "radioapp.usuarios.previa";
  async function sha(t) { const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)); return Array.from(new Uint8Array(b)).map((x) => x.toString(16).padStart(2, "0")).join(""); }
  // Senha guardada com PBKDF2 (sal + 150 mil rodadas): o arquivo de usuários pode ficar no repositório sem expor a senha.
  async function pbkdf2(senha, sal) {
    const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(senha), "PBKDF2", false, ["deriveBits"]);
    const b = await crypto.subtle.deriveBits({ name: "PBKDF2", salt: new TextEncoder().encode(sal), iterations: 150000, hash: "SHA-256" }, k, 256);
    return Array.from(new Uint8Array(b)).map((x) => x.toString(16).padStart(2, "0")).join("");
  }
  async function definirSenha(u, senha) { u.sal = Array.from(crypto.getRandomValues(new Uint8Array(16))).map((x) => x.toString(16).padStart(2, "0")).join(""); u.pbkdf2 = await pbkdf2(senha, u.sal); delete u.hash; }
  async function senhaConfere(u, senha) { return u.pbkdf2 ? u.pbkdf2 === (await pbkdf2(senha, u.sal || "")) : u.hash === (await sha(senha)); }
  // Site no ar (sem servidor): os usuários ficam em data/usuarios.json no repositório, iguais em todos os aparelhos.
  // Enquanto esse arquivo não existe, vale o acesso inicial. Na prévia do Claude, ficam só neste navegador.
  let usuariosRepo = null;
  async function usuariosPrevia() {
    if (ESTATICO && !PREVIEW) {
      try { const r = await fetch("data/usuarios.json?t=" + Date.now(), { cache: "no-store" }); if (r.ok) { const j = await r.json(); if (Array.isArray(j.usuarios) && j.usuarios.length) return (usuariosRepo = j.usuarios); } } catch (e) {}
      if (usuariosRepo) return usuariosRepo;
      return [{ usuario: "admin", nome: "Administrador", papel: "admin", hash: await sha("frances2026"), ultimoAcesso: null }];
    }
    try { const l = JSON.parse(lsGet(LS_USERS) || "null"); if (Array.isArray(l) && l.length) return l; } catch (e) {}
    const l = [{ usuario: "admin", nome: "Administrador", papel: "admin", hash: await sha("frances2026"), ultimoAcesso: null }];
    lsSet(LS_USERS, JSON.stringify(l)); return l;
  }
  // grava a lista de usuários: no site, publica no repositório (precisa do GitHub conectado neste aparelho)
  async function guardarUsuarios(l) {
    if (ESTATICO && !PREVIEW) {
      if (!ghPronto()) return "Para a senha valer em todos os aparelhos, conecte o GitHub neste aparelho (aba 🔗 Publicar no GitHub) e tente de novo.";
      const limpo = l.map((u) => { const x = Object.assign({}, u); delete x.ultimoAcesso; return x; });
      try { await ghGravar("data/usuarios.json", b64Texto(JSON.stringify({ usuarios: limpo }, null, 2) + "\n"), "Painel: usuários e senhas"); }
      catch (e) { return "Não salvou no GitHub: " + e.message; }
      usuariosRepo = limpo; return "";
    }
    lsSet(LS_USERS, JSON.stringify(l)); return "";
  }

  function telaPainel(ov) {
    pararAudiencia();
    ov.classList.add("pagina"); document.documentElement.classList.add("adm-aberto");
    ov.innerHTML = `
      <div class="adm">
        <div class="adm-fixo">
        <header class="adm-top">
          <div><strong>Painel gerencial</strong><small>${esc(rascunho.site.nome || "")}</small></div>
          <div class="adm-user" title="${esc(sessao.usuario)}"><span class="av">${esc(iniciais(sessao.nome))}</span><span><b>${esc(sessao.nome)}</b><small>${esc(sessao.papelNome || PAPEIS[sessao.papel] || "")}</small></span><button class="btn ghost sm" data-act="sair">Sair</button></div>
          <div class="adm-actions">
            <button class="btn ghost" data-act="export">Exportar</button>
            <button class="btn ghost" data-act="import">Importar</button>
            <button class="btn primary" data-act="save">Salvar alterações</button>
            <button class="adm-x" data-close aria-label="Fechar">×</button>
          </div>
        </header>
        <nav class="adm-tabs">
          ${[["radios", "📻 Rádios / Streaming"], ["noticias", "📰 Notícias"], ["contato", "💬 WhatsApp"], ["programacao", "📅 Programação"], ["banners", "🖼 Banners"], ["aparencia", "🎨 Aparência"], ...(ESTATICO || PREVIEW ? [["github", "🔗 Publicar no GitHub"]] : []), ["audiencia", "📊 Audiência"], ...(ehAdmin() ? [["usuarios", "👥 Usuários"]] : []), ["conta", "🔒 Minha senha"]].map(([k, t]) => `<button data-tab="${k}" class="${aba === k ? "on" : ""}">${t}</button>`).join("")}
        </nav>
        </div>
        <section class="adm-body"></section>
      </div>`;
    $("[data-close]", ov).onclick = fecharAdmin;
    $$("[data-tab]", ov).forEach((b) => (b.onclick = () => { aba = b.dataset.tab; telaPainel(ov); ov.scrollTop = 0; }));
    $("[data-act=save]", ov).onclick = async () => { await salvar(); if (aba === "programacao") abaProgramacao($(".adm-body", ov)); };
    $("[data-act=export]", ov).onclick = exportar;
    $("[data-act=import]", ov).onclick = importar;
    $("[data-act=sair]", ov).onclick = sair;
    if (aba === "usuarios" && !ehAdmin()) aba = "radios";
    ({ radios: abaRadios, noticias: abaNoticias, contato: abaContato, programacao: abaProgramacao, banners: abaBanners, github: abaGitHub, aparencia: abaAparencia, audiencia: abaAudiencia, usuarios: abaUsuarios, conta: abaConta }[aba] || abaRadios)($(".adm-body", ov));
  }

  // ----- aba Contato / WhatsApp -----
  function abaContato(body) {
    const cs = rascunho.contato = rascunho.contato || [];
    body.innerHTML = `
      <div class="adm-head"><h3>Contato pelo WhatsApp</h3><button class="btn primary sm" data-add>+ Novo canal</button></div>
      <p class="hint">Canais marcados como <b>Atalho</b> viram os botões grandes da faixa (ex.: “Peça sua música”, “Mande seu alô”). Cada canal abre uma conversa no WhatsApp com o número e a mensagem definidos. Use <b>{radio}</b> na mensagem para inserir a rádio que o ouvinte está escutando. Número com DDD (ex.: 82 99999-0000); o código 55 é adicionado automaticamente.</p>
      <div class="adm-list">
        ${cs.map((c, i) => `
          <article class="adm-card ${c.ativo === false ? "off" : ""}" data-i="${i}">
            <div class="adm-card-top">
              <span class="drag">${esc(iconeDe(c))}</span>
              <strong>${esc(c.tipo || "Canal")}</strong>
              <label class="switch" title="Mostrar como botão grande na faixa de atalhos (ex.: Peça sua música)"><input type="checkbox" data-k="atalho" ${c.atalho ? "checked" : ""}><i></i><span>Atalho</span></label>
              <label class="switch"><input type="checkbox" data-k="ativo" ${c.ativo !== false ? "checked" : ""}><i></i><span>Ativo</span></label>
              <button class="icon" data-move="-1" ${i === 0 ? "disabled" : ""}>↑</button>
              <button class="icon" data-move="1" ${i === cs.length - 1 ? "disabled" : ""}>↓</button>
              <button class="icon danger" data-del title="Excluir">🗑</button>
            </div>
            <div class="grid">
              <label class="f"><span>Assunto</span><input data-k="tipo" value="${esc(c.tipo)}" placeholder="Comercial"></label>
              <label class="f"><span>Ícone (emoji)</span><input data-k="icone" value="${esc(c.icone || "")}" placeholder="${esc(iconeDe(c))}" maxlength="4"></label>
              ${campoImagem("Imagem do ícone (PNG transparente, opcional)", c.iconeImg, "iconeImg")}
              <label class="f"><span>Número do WhatsApp</span><input data-k="numero" value="${esc(c.numero)}" inputmode="tel" placeholder="82 99999-0000"></label>
              <label class="f"><span>Descrição curta</span><input data-k="descricao" value="${esc(c.descricao)}" placeholder="Anuncie na rádio"></label>
              <label class="f full"><span>Mensagem inicial</span><textarea data-k="mensagem" rows="2">${esc(c.mensagem)}</textarea></label>
            </div>
          </article>`).join("") || `<p class="empty">Nenhum canal cadastrado.</p>`}
      </div>`;
    $("[data-add]", body).onclick = () => { cs.push({ id: uid(), tipo: "Novo canal", numero: "", descricao: "", mensagem: "Olá! Vim pelo app da {radio}.", ativo: true }); abaContato(body); irParaNovo(body, ".adm-card[data-i]", true); };
    $$(".adm-card", body).forEach((card) => {
      const i = +card.dataset.i, c = cs[i];
      $$("[data-k]", card).forEach((inp) => inp.addEventListener(inp.type === "checkbox" ? "change" : "input", () => {
        c[inp.dataset.k] = inp.type === "checkbox" ? inp.checked : inp.value.trim();
        if (inp.dataset.k === "tipo") $(".adm-card-top strong", card).textContent = inp.value || "Canal";
        if (inp.dataset.k === "ativo") card.classList.toggle("off", !inp.checked);
      }));
      $$("[data-move]", card).forEach((b) => (b.onclick = () => { const j = i + +b.dataset.move; [cs[i], cs[j]] = [cs[j], cs[i]]; abaContato(body); }));
      $("[data-del]", card).onclick = () => { if (card.dataset.confirm) { cs.splice(i, 1); abaContato(body); } else { card.dataset.confirm = 1; toast("Clique na lixeira de novo para confirmar"); setTimeout(() => delete card.dataset.confirm, 3000); } };
      ligarImagens(card);
    });
  }

  // campo de imagem: URL + envio de arquivo + prévia
  function campoImagem(label, valor, key) {
    return `
      <label class="f full img-field" data-imgkey="${key}">
        <span>${label}</span>
        <div class="img-row">
          <span class="img-prev">${imgHTML(valor, "Logo")}</span>
          <input type="text" data-k="${key}" value="${esc(valor || "")}" placeholder="https://… ou envie um arquivo">
          <button type="button" class="btn ghost sm" data-upload="${key}">Enviar</button>
        </div>
      </label>`;
  }

  function ligarImagens(root, onChange) {
    $$("[data-upload]", root).forEach((b) => (b.onclick = () => {
      const inp = document.createElement("input");
      inp.type = "file"; inp.accept = "image/png,image/jpeg,image/webp,image/gif";
      inp.onchange = async () => {
        const f = inp.files[0]; if (!f) return;
        b.textContent = "…";
        try {
          const url = await enviarImagem(f);
          const field = $(`input[data-k="${b.dataset.upload}"]`, root);
          field.value = url; field.dispatchEvent(new Event("input", { bubbles: true }));
          if (ghPrevias[url]) { const pv = $(".img-prev", field.closest(".img-field")); if (pv) pv.innerHTML = `<img src="${ghPrevias[url]}" alt="">`; }
        } catch (e) { toast(e.message || "Falha no envio", "err"); }
        b.textContent = "Enviar";
      };
      inp.click();
    }));
    $$(".img-field input[data-k]", root).forEach((i) => i.addEventListener("input", () => {
      $(".img-prev", i.closest(".img-field")).innerHTML = imgHTML(i.value, "Logo");
      onChange && onChange();
    }));
  }

  async function enviarImagem(file) {
    if (file.size > 3 * 1024 * 1024) throw new Error("Imagem muito grande (máx. 3 MB)");
    if ((ESTATICO || PREVIEW) && ghPronto()) { try { return await ghEnviarImagem(file); } catch (e) { if (!PREVIEW || e.status) throw e; } }
    if (!PREVIEW && !ESTATICO) {
      const fd = new FormData(); fd.append("arquivo", file); fd.append("token", sessao ? sessao.token : "");
      try {
        const r = await fetch(API + "upload.php", { method: "POST", body: fd });
        const j = await r.json();
        if (r.ok && j.url) return j.url;
        if (j && j.erro) throw new Error(j.erro);
      } catch (e) { if (e.message && !/fetch|JSON/i.test(e.message)) throw e; }
    }
    return reduzirImagem(file, 800); // sem servidor: guarda a imagem embutida
  }

  function reduzirImagem(file, max) {
    return new Promise((ok, ko) => {
      const fr = new FileReader();
      fr.onload = () => {
        const im = new Image();
        im.onload = () => {
          const k = Math.min(1, max / Math.max(im.width, im.height));
          const c = document.createElement("canvas");
          c.width = Math.round(im.width * k); c.height = Math.round(im.height * k);
          c.getContext("2d").drawImage(im, 0, 0, c.width, c.height);
          ok(c.toDataURL(file.type === "image/png" ? "image/png" : "image/jpeg", 0.85));
        };
        im.onerror = () => ko(new Error("Arquivo de imagem inválido"));
        im.src = fr.result;
      };
      fr.readAsDataURL(file);
    });
  }

  // ----- aba Rádios -----
  function abaRadios(body) {
    const rs = rascunho.radios;
    body.innerHTML = `
      <div class="adm-head"><h3>Rádios e endereços de streaming</h3><span class="adm-actions"><button class="btn ghost sm" data-checkall>📡 Verificar se estão no ar</button><button class="btn primary sm" data-add>+ Adicionar rádio</button></span></div>
      <div class="check-resumo" data-checkres hidden></div>
      <details class="adm-card ordem-card" open><summary><b>↕ Ordem das rádios no site e no app</b> <small>arraste pelo ⠿ ou use as setas</small></summary>
        <ol class="ordem-lista" data-ordem>${rs.map((r, i) => `<li data-oi="${i}" class="${r.ativo === false ? "off" : ""}"><span class="ordem-alca" title="Arrastar">⠿</span><span class="ordem-n">${i + 1}</span><span class="ordem-nome">${esc(r.nome || "Nova rádio")}${r.frequencia ? ` <small>${esc(r.frequencia)}</small>` : ""}</span><button type="button" class="icon" data-omove="-1" ${i === 0 ? "disabled" : ""} title="Subir">↑</button><button type="button" class="icon" data-omove="1" ${i === rs.length - 1 ? "disabled" : ""} title="Descer">↓</button></li>`).join("")}</ol>
        <p class="hint" style="margin:8px 0 0">A ordem vale para a lista "Rádios ao vivo", o seletor de rádio e o app. Depois clique em <b>Salvar alterações</b>.</p>
      </details>
      <details class="adm-card mon-card"${rascunho.monitor && rascunho.monitor.ntfy ? "" : " open"}><summary><b>🔔 Avisos de queda no celular e e-mail</b> <small data-monres>— carregando status…</small></summary>
        <p class="hint">A cada 5 minutos o sistema confere todos os streams (inclusive rádios novas). Se algum cair ou voltar, chega um aviso no celular e no e-mail.</p>
        <div class="grid">
          <label class="f"><span>Monitor</span><label class="switch" style="margin-top:8px"><input type="checkbox" data-mon="ativo" ${(rascunho.monitor || {}).ativo !== false ? "checked" : ""}><i></i><span>Ligado</span></label></label>
          <label class="f"><span>Canal no app ntfy (celular)</span><input data-mon="ntfy" value="${esc((rascunho.monitor || {}).ntfy || "")}" placeholder="ex.: francesfm-alerta-123"></label>
          <label class="f"><span>E-mail para avisos</span><input type="email" data-mon="email" value="${esc((rascunho.monitor || {}).email || "")}" placeholder="seu@email.com"></label>
        </div>
        <ol class="hint mon-passos"><li>Instale o app <b>ntfy</b> no celular (Play Store ou App Store).</li><li>No app, toque em <b>+</b> e assine o canal acima (copie exatamente).</li><li>Clique em <b>Salvar alterações</b> e depois em <b>Enviar aviso de teste</b>.</li></ol>
        <div class="adm-actions"><button type="button" class="btn ghost sm" data-montest>📲 Enviar aviso de teste</button><small class="test-out" data-monout></small></div>
      </details>
      <div class="adm-card"><div class="grid">
        <label class="f"><span>Rádio que toca ao abrir o app</span><select data-ini>${rs.filter((r) => r.ativo !== false).map((r) => `<option value="${esc(r.id)}" ${(rascunho.site.radioInicial || "maceio") === r.id ? "selected" : ""}>${esc(r.nome)}${r.frequencia ? " · " + esc(r.frequencia) : ""}</option>`).join("")}</select></label>
        <label class="f"><span>Tocar sozinho ao abrir</span><label class="switch" style="margin-top:8px"><input type="checkbox" data-auto ${rascunho.site.autoplay !== false ? "checked" : ""}><i></i><span>${"Ligado"}</span></label></label>
      </div><p class="hint" style="margin:10px 0 0">iPhone e Android podem bloquear som automático; nesse caso o primeiro toque na tela já começa a rádio.</p></div>
      <p class="hint">Aceita links diretos de áudio (MP3/AAC/OGG, Icecast, Shoutcast, Zeno, StreamTheWorld). Use <b>Testar</b> para conferir se o stream responde.</p>
      <div class="adm-list">
        ${rs.map((r, i) => `
          <article class="adm-card ${r.ativo === false ? "off" : ""}" data-i="${i}">
            <div class="adm-card-top">
              <span class="drag">${i + 1}</span>
              <strong>${esc(r.nome || "Nova rádio")}</strong>
              <label class="switch"><input type="checkbox" data-k="ativo" ${r.ativo !== false ? "checked" : ""}><i></i><span>Ativa</span></label>
              <button class="icon" data-move="-1" title="Subir" ${i === 0 ? "disabled" : ""}>↑</button>
              <button class="icon" data-move="1" title="Descer" ${i === rs.length - 1 ? "disabled" : ""}>↓</button>
              <button class="icon danger" data-del title="Excluir">🗑</button>
            </div>
            <div class="grid">
              <label class="f"><span>Nome</span><input data-k="nome" value="${esc(r.nome)}"></label>
              <label class="f"><span>Frequência</span><input data-k="frequencia" value="${esc(r.frequencia)}" placeholder="106.1 FM"></label>
              <label class="f"><span>Cidade</span><input data-k="cidade" value="${esc(r.cidade)}" placeholder="Maceió - AL"></label>
              <label class="f full"><span>Endereço do streaming</span>
                <div class="img-row"><input data-k="stream" value="${esc(r.stream)}" placeholder="https://…/stream.mp3"><button type="button" class="btn ghost sm" data-test>▶ Testar</button></div>
                <small class="test-out"></small>
              </label>
              ${campoImagem("Logo / ícone", r.logo, "logo")}
              <label class="f"><span>Slogan da rádio</span><input data-k="slogan" value="${esc(r.slogan || "")}" placeholder="Ex.: A voz do Rancho do Maia"></label>
              <label class="f"><span>ID do “Tocando agora” (RDS)</span><input data-k="mount" value="${esc(r.mount || "")}" placeholder="${esc(mountDe(Object.assign({}, r, { mount: "" })) || "ex.: FRANCESFM_MACAAC")}"><small class="f-dica">Vazio = descobre pelo endereço do streaming.</small></label>
              <label class="f full"><span>Texto fixo no “Tocando agora” (opcional)</span><input data-k="tocandoTexto" value="${esc(r.tocandoTexto || "")}" placeholder="Use quando a rádio não envia o nome das músicas"></label>
            </div>
          </article>`).join("") || `<p class="empty">Nenhuma rádio. Clique em “Adicionar rádio”.</p>`}
      </div>`;
    $("[data-ini]", body).onchange = (e) => (rascunho.site.radioInicial = e.target.value);
    $("[data-auto]", body).onchange = (e) => (rascunho.site.autoplay = e.target.checked);
    $("[data-checkall]", body).onclick = (e) => verificarTodas(body, e.currentTarget);
    ordenarArrastando($("[data-ordem]", body), (de, para) => { const [x] = rs.splice(de, 1); rs.splice(para, 0, x); abaRadios(body); toast("Ordem alterada: clique em Salvar alterações para publicar"); });
    $$("[data-omove]", body).forEach((b) => (b.onclick = () => { const i = +b.closest("li").dataset.oi, j = i + +b.dataset.omove; [rs[i], rs[j]] = [rs[j], rs[i]]; abaRadios(body); }));
    rascunho.monitor = rascunho.monitor || { ativo: true, ntfy: "francesfm-alerta-" + Math.random().toString(16).slice(2, 10), email: "" };
    $$("[data-mon]", body).forEach((inp) => inp.addEventListener("input", () => { rascunho.monitor[inp.dataset.mon] = inp.type === "checkbox" ? inp.checked : inp.value.trim(); }));
    $$("[data-mon=ativo]", body).forEach((c) => c.addEventListener("change", () => c.dispatchEvent(new Event("input"))));
    { const ni = $("[data-mon=ntfy]", body); if (ni && !ni.value) ni.value = rascunho.monitor.ntfy; }
    $("[data-montest]", body).onclick = async () => {
      const m = rascunho.monitor, out = $("[data-monout]", body);
      if (!m.ntfy) { out.textContent = "Informe o canal do ntfy."; out.className = "test-out err"; return; }
      out.textContent = "Enviando…"; out.className = "test-out";
      try {
        const h = { Title: "Teste do monitor Francês FM", Tags: "white_check_mark" }; if (m.email) h.Email = m.email;
        const r = await fetch("https://ntfy.sh/" + encodeURIComponent(m.ntfy), { method: "POST", headers: h, body: "Se você recebeu esta mensagem, os avisos de queda das rádios estão funcionando." });
        out.textContent = r.ok ? "✓ Enviado: confira o celular" + (m.email ? " e o e-mail" : "") : "✗ Não enviou (" + r.status + ")"; out.className = "test-out " + (r.ok ? "ok" : "err");
      } catch (e) { out.textContent = "✗ Não enviou: sem conexão com o ntfy"; out.className = "test-out err"; }
    };
    fetch("data/status-streams.json?t=" + Date.now(), { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((st) => {
      const el = $("[data-monres]", body); if (!el) return;
      if (!st || !st.radios) { el.textContent = "— ainda sem verificação"; return; }
      const l = Object.values(st.radios), caidas = l.filter((x) => !x.ok);
      el.textContent = caidas.length ? `— ✗ fora do ar: ${caidas.map((x) => x.nome).join(", ")}` : `— ✓ todas no ar`;
      el.className = caidas.length ? "mon-err" : "mon-ok";
    }).catch(() => {});
    $("[data-add]", body).onclick = () => { rs.push({ id: uid(), nome: "Nova rádio", cidade: "", frequencia: "", stream: "", logo: rascunho.site.logo || "", ativo: true }); abaRadios(body); irParaNovo(body, ".adm-card[data-i]", true); };
    $$(".adm-card[data-i]", body).forEach((card) => {
      const i = +card.dataset.i, r = rs[i];
      $$("[data-k]", card).forEach((inp) => inp.addEventListener("input", () => {
        r[inp.dataset.k] = inp.type === "checkbox" ? inp.checked : inp.value.trim();
        if (inp.dataset.k === "nome") $(".adm-card-top strong", card).textContent = inp.value || "Nova rádio";
        if (inp.dataset.k === "ativo") card.classList.toggle("off", !inp.checked);
      }));
      $$("[data-k=ativo]", card).forEach((c) => c.addEventListener("change", () => c.dispatchEvent(new Event("input"))));
      $("[data-del]", card).onclick = () => { if (card.dataset.confirm) { rs.splice(i, 1); abaRadios(body); } else { card.dataset.confirm = 1; toast("Clique na lixeira de novo para confirmar a exclusão"); setTimeout(() => delete card.dataset.confirm, 3000); } };
      $$("[data-move]", card).forEach((b) => (b.onclick = () => { const j = i + +b.dataset.move; [rs[i], rs[j]] = [rs[j], rs[i]]; abaRadios(body); }));
      $$("[data-k=stream]", card).forEach((inp) => inp.addEventListener("change", () => { const n = urlStream(inp.value); if (n !== inp.value) { inp.value = n; r.stream = n; } }));
      $("[data-test]", card).onclick = () => { const inp = $("[data-k=stream]", card); if (inp) { inp.value = r.stream = urlStream(inp.value); } testarStream(r.stream, $(".test-out", card)); };
      ligarImagens(card);
      $$(".img-field input[data-k]", card).forEach((inp) => inp.addEventListener("input", () => (r[inp.dataset.k] = inp.value.trim())));
    });
  }

  // depois de "+ Adicionar": rola o painel até o item novo, destaca e já põe o cursor no primeiro campo
  function irParaNovo(body, sel, ultimo) {
    const l = $$(sel, body), el = ultimo ? l[l.length - 1] : l[0]; if (!el) return;
    requestAnimationFrame(() => {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      el.classList.add("adm-novo"); setTimeout(() => el.classList.remove("adm-novo"), 2200);
      const f = $("input:not([type=checkbox]):not([type=color]):not([type=file]), textarea", el); if (f) setTimeout(() => { f.focus({ preventScroll: true }); if (f.select) f.select(); }, 450);
    });
  }

  // verifica um stream sem tocar som: ok quando o navegador consegue carregar o áudio
  function checarStream(url, ms = 12000) {
    return new Promise((res) => {
      if (!url) return res({ ok: false, msg: "sem endereço" });
      const a = new Audio(); a.muted = true; a.preload = "auto"; let feito = false;
      const fim = (ok, msg) => { if (feito) return; feito = true; clearTimeout(t); a.removeAttribute("src"); a.load(); res({ ok, msg }); };
      const t = setTimeout(() => fim(false, "sem resposta em " + Math.round(ms / 1000) + " s"), ms);
      a.addEventListener("canplay", () => fim(true, "no ar"), { once: true });
      a.addEventListener("error", () => { const c = a.error ? a.error.code : 0; fim(false, c === 2 ? "servidor não respondeu" : c === 4 ? "endereço não toca (link errado ou sem https)" : "erro ao carregar"); }, { once: true });
      a.src = urlStream(url); a.load();
    });
  }
  async function verificarTodas(body, btn) {
    if (PREVIEW) { toast("Na prévia a verificação não roda. Funciona no painel do site."); return; }
    const cards = $$(".adm-card[data-i]", body), res = $("[data-checkres]", body);
    btn.disabled = true; btn.textContent = "📡 Verificando…"; res.hidden = false; res.className = "check-resumo"; res.textContent = "Verificando " + cards.length + " rádios…";
    const out = await Promise.all(cards.map(async (card) => {
      const r = rascunho.radios[+card.dataset.i], o = $(".test-out", card);
      if (r.ativo === false) { if (o) { o.textContent = "— desativada"; o.className = "test-out"; } return null; }
      if (o) { o.textContent = "Verificando…"; o.className = "test-out"; }
      const x = await checarStream(r.stream);
      if (o) { o.textContent = (x.ok ? "✓ No ar" : "✗ Fora do ar: " + x.msg) + " · " + new Date().toLocaleTimeString("pt-BR"); o.className = "test-out " + (x.ok ? "ok" : "err"); }
      return { nome: r.nome, ok: x.ok };
    }));
    const l = out.filter(Boolean), caidas = l.filter((x) => !x.ok);
    res.className = "check-resumo " + (caidas.length ? "err" : "ok");
    res.textContent = caidas.length ? `✗ ${caidas.length} de ${l.length} fora do ar: ${caidas.map((x) => x.nome).join(", ")}` : `✓ Todas as ${l.length} rádios estão no ar (${new Date().toLocaleTimeString("pt-BR")})`;
    btn.disabled = false; btn.textContent = "📡 Verificar de novo";
  }

  // arrastar para reordenar (mouse e toque): segura a alça ⠿ e solta na nova posição
  function ordenarArrastando(lista, aoSoltar) {
    if (!lista) return;
    $$(".ordem-alca", lista).forEach((alca) => alca.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      const item = alca.closest("li"), de = +item.dataset.oi;
      item.classList.add("arrastando");
      const mover = (ev) => {
        const alvo = document.elementFromPoint(ev.clientX, ev.clientY); const li = alvo && alvo.closest && alvo.closest("li[data-oi]");
        if (!li || li === item || li.parentNode !== lista) return;
        const r = li.getBoundingClientRect();
        lista.insertBefore(item, ev.clientY < r.top + r.height / 2 ? li : li.nextSibling);
      };
      const soltar = () => {
        removeEventListener("pointermove", mover); removeEventListener("pointerup", soltar); removeEventListener("pointercancel", soltar);
        item.classList.remove("arrastando");
        const para = [...lista.children].indexOf(item);
        if (para !== de && para >= 0) aoSoltar(de, para);
      };
      addEventListener("pointermove", mover); addEventListener("pointerup", soltar); addEventListener("pointercancel", soltar);   // na janela: mover o item no DOM não interrompe o arraste
    }));
  }

  function testarStream(url, out) {
    if (!url) { out.textContent = "Informe o endereço."; out.className = "test-out err"; return; }
    if (PREVIEW) { out.textContent = "Na prévia o teste não roda. Funciona com o app hospedado."; out.className = "test-out"; return; }
    const a = new Audio(); a.volume = 0.4; out.textContent = "Testando…"; out.className = "test-out";
    let feito = false;
    const fim = (ok, msg) => { if (feito) return; feito = true; clearTimeout(t); out.textContent = msg; out.className = "test-out " + (ok ? "ok" : "err"); a.pause(); a.removeAttribute("src"); a.load(); };   // "feito": limpar o áudio depois do teste dispara um "erro" que não deve apagar o ✓
    const t = setTimeout(() => fim(false, "✗ Sem resposta em 10 s"), 10000);
    a.addEventListener("playing", () => setTimeout(() => fim(true, "✓ Stream funcionando"), 1500), { once: true });
    a.addEventListener("error", () => {
      const c = a.error ? a.error.code : 0;
      fim(false, c === 2 ? "✗ O servidor do streaming não respondeu (pode estar fora do ar agora)" : c === 4 ? "✗ O navegador não conseguiu tocar esse endereço: confira se o link é o do áudio (termina em /live, /stream, .mp3 ou .aac) e se o servidor aceita https" : "✗ Não foi possível tocar este endereço");
    }, { once: true });
    a.src = url; a.play().catch((e) => { if (e && e.name === "NotAllowedError") fim(false, "✗ O navegador bloqueou o som: clique em Testar de novo"); });
  }

  // ----- aba Notícias -----
  const MODOS = [
    ["instagram", "📸", "Instagram", "Os últimos posts do perfil"],
    ["rss", "🌐", "Sites (RSS)", "Notícias de portais por RSS"],
    ["misto", "🔀", "Instagram + Sites", "Os mais recentes de todos"],
    ["manual", "✍️", "Manual", "Só as cadastradas aqui"],
  ];
  function abaNoticias(body) {
    const n = rascunho.noticias = rascunho.noticias || { limite: 5, feeds: [], manuais: [] };
    n.feeds = n.feeds || []; n.manuais = n.manuais || []; n.modo = n.modo || "instagram";
    const usaIG = n.modo === "instagram" || n.modo === "misto", usaRSS = n.modo === "rss" || n.modo === "misto";
    body.innerHTML = `
      <div class="adm-head"><h3>De onde vêm as notícias do carrossel?</h3>
        <label class="f inline"><span>Quantidade</span><input type="number" min="1" max="10" data-lim value="${n.limite || 5}"></label></div>
      <div class="pal-grid modos">${MODOS.map(([k, ic, t, d]) => `<button type="button" class="pal-card ${n.modo === k ? "on" : ""}" data-modo="${k}"><span class="modo-ic">${ic}</span><strong>${t}</strong><small>${d}</small></button>`).join("")}</div>
      <p class="hint">Atualização automática a cada 10 minutos. Notícias manuais marcadas como <b>Destaque</b> sempre entram na frente.</p>

      ${usaIG && !ehAdmin() ? `<p class="hint">📸 A conexão com o Instagram é configurada por um <b>administrador</b>.</p>` : ""}
      ${usaIG && ehAdmin() ? `<div class="adm-card ig-box">
        <div class="adm-card-top"><span class="drag ig">📸</span><strong>Conexão com o Instagram</strong><span class="ig-status" data-igstatus>${PREVIEW ? "prévia" : "verificando…"}</span></div>
        <p class="hint">Use o <b>token de acesso</b> da API oficial do Instagram (conta Profissional: Comercial ou Criador de conteúdo). O token fica guardado só no servidor e nunca aparece no site.
        <br>• Login com Instagram: deixe o ID em branco. • Login pelo Facebook (Graph API): informe o ID numérico da conta do Instagram.</p>
        <div class="grid">
          <label class="f full"><span>Token de acesso</span><input type="password" data-igtoken placeholder="Cole o token aqui (deixe vazio para manter o atual)" autocomplete="off"></label>
          <label class="f"><span>ID da conta (opcional)</span><input data-igid inputmode="numeric" placeholder="17841400000000000"></label>
          <label class="f"><span>Link do perfil (botão “+”)</span><input data-iglink value="${esc(rascunho.site.instagram || "")}" placeholder="https://instagram.com/seuperfil"></label>
        </div>
        <div class="adm-actions" style="margin-top:10px"><button class="btn primary sm" data-igsave ${PREVIEW ? "disabled" : ""}>Salvar token</button><button class="btn ghost sm" data-igtest ${PREVIEW ? "disabled" : ""}>Testar conexão</button><button class="btn ghost sm" data-igdel ${PREVIEW ? "disabled" : ""}>Desconectar</button></div>
        <small class="test-out" data-igout></small>
      </div>` : ""}

      ${usaRSS ? `<h4>Feeds RSS de sites</h4>
      <div class="feeds">
        ${n.feeds.map((f, i) => `<div class="img-row"><input data-feed="${i}" value="${esc(f)}" placeholder="https://seuportal.com.br/feed/"><button class="icon danger" data-delfeed="${i}">🗑</button></div>`).join("")}
        <button class="btn ghost sm" data-addfeed>+ Adicionar feed RSS</button>
        <small class="hint" style="margin:0">Dica: sites WordPress costumam ter o feed em <b>/feed/</b>. Exemplo: https://francesnews.com.br/feed/</small>
      </div>` : ""}

      <div class="adm-head"><h4>Notícias manuais ${n.modo === "manual" ? "" : "<small style='font-weight:400;color:#6b7180'>(use “Destaque” para fixar no topo)</small>"}</h4><button class="btn primary sm" data-addnews>+ Nova notícia</button></div>
      <div class="adm-list">
        ${n.manuais.map((x, i) => `
          <article class="adm-card" data-i="${i}">
            <div class="adm-card-top">
              <span class="drag ${x.destaque ? "top" : ""}">${x.destaque ? "★" : "·"}</span>
              <strong>${esc(x.titulo || "Sem título")}</strong>
              <label class="switch"><input type="checkbox" data-k="destaque" ${x.destaque ? "checked" : ""}><i></i><span>Destaque</span></label>
              <button class="icon danger" data-del title="Excluir">🗑</button>
            </div>
            <div class="grid">
              <label class="f full"><span>Título</span><input data-k="titulo" value="${esc(x.titulo)}"></label>
              <label class="f full"><span>Resumo</span><textarea data-k="resumo" rows="2">${esc(x.resumo)}</textarea></label>
              <label class="f"><span>Categoria</span><input data-k="categoria" value="${esc(x.categoria)}"></label>
              <label class="f"><span>Data</span><input type="date" data-k="data" value="${esc(x.data)}"></label>
              <label class="f"><span>Link da matéria</span><input data-k="link" value="${esc(x.link)}" placeholder="https://…"></label>
              ${campoImagem("Imagem", x.imagem, "imagem")}
            </div>
          </article>`).join("")}
      </div>`;
    $("[data-lim]", body).oninput = (e) => (n.limite = Math.max(1, Math.min(10, +e.target.value || 5)));
    $$("[data-modo]", body).forEach((b) => (b.onclick = () => { n.modo = b.dataset.modo; abaNoticias(body); }));
    const fa = $("[data-addfeed]", body); if (fa) fa.onclick = () => { n.feeds.push(""); abaNoticias(body); };
    $$("[data-feed]", body).forEach((i) => (i.oninput = () => (n.feeds[+i.dataset.feed] = i.value.trim())));
    $$("[data-delfeed]", body).forEach((b) => (b.onclick = () => { n.feeds.splice(+b.dataset.delfeed, 1); abaNoticias(body); }));
    $("[data-addnews]", body).onclick = () => { n.manuais.unshift({ id: uid(), titulo: "", resumo: "", imagem: "", link: "", categoria: "", data: new Date().toISOString().slice(0, 10), destaque: false }); abaNoticias(body); irParaNovo(body, ".adm-card[data-i]", false); };
    $$(".adm-card[data-i]", body).forEach((card) => {
      const x = n.manuais[+card.dataset.i];
      $$("[data-k]", card).forEach((inp) => inp.addEventListener(inp.type === "checkbox" ? "change" : "input", () => {
        x[inp.dataset.k] = inp.type === "checkbox" ? inp.checked : inp.value.trim();
        if (inp.dataset.k === "titulo") $(".adm-card-top strong", card).textContent = inp.value || "Sem título";
      }));
      $("[data-del]", card).onclick = () => { if (card.dataset.confirm) { n.manuais.splice(+card.dataset.i, 1); abaNoticias(body); } else { card.dataset.confirm = 1; toast("Clique na lixeira de novo para confirmar"); setTimeout(() => delete card.dataset.confirm, 3000); } };
      ligarImagens(card);
    });
    // Instagram
    const il = $("[data-iglink]", body); if (il) il.oninput = () => (rascunho.site.instagram = il.value.trim());
    if (usaIG && ehAdmin() && !PREVIEW) {
      const st = $("[data-igstatus]", body), out = $("[data-igout]", body);
      const api = async (dados) => { const r = await fetch(API + "segredos.php", { method: "POST", headers: authH({ "Content-Type": "application/json" }), body: JSON.stringify(dados) }); if (r.status === 401) sessaoExpirou(); return r.json(); };
      const pintar = (j) => { st.textContent = j.token ? "● conectado" : "○ sem token"; st.className = "ig-status " + (j.token ? "ok" : ""); if (j.user_id !== undefined) $("[data-igid]", body).value = j.user_id || ""; };
      api({ acao: "status" }).then(pintar).catch(() => (st.textContent = "servidor indisponível"));
      $("[data-igsave]", body).onclick = async () => { const j = await api({ acao: "salvar", instagram_token: $("[data-igtoken]", body).value.trim(), instagram_user_id: $("[data-igid]", body).value.trim() }); pintar(j); $("[data-igtoken]", body).value = ""; toast("Token salvo no servidor", "ok"); };
      $("[data-igtest]", body).onclick = async () => { out.textContent = "Testando…"; out.className = "test-out"; const j = await api({ acao: "testar" }); out.textContent = j.ok ? `✓ ${j.posts} posts encontrados. Último: “${j.exemplo || ""}”` : "✗ " + (j.erro || "falhou"); out.className = "test-out " + (j.ok ? "ok" : "err"); };
      $("[data-igdel]", body).onclick = async () => { pintar(await api({ acao: "salvar", remover: true })); toast("Instagram desconectado"); };
    }
  }

  // =====================================================================
  // BANNERS — carrossel de propaganda/destaques, todo configurável no painel
  // =====================================================================
  const BNR_POS = [["topo", "Topo da página (antes do player)"], ["apos-player", "Logo abaixo do player"], ["apos-radios", "Depois da lista de rádios"], ["apos-atalhos", "Depois do atalho do WhatsApp"], ["apos-noticias", "Depois das notícias"], ["rodape", "Final da página"]];
  const BNR_FMT = [["8:1", "8:1 · faixa de site, até 720×90 (arte 1440×180)"], ["16:9", "16:9 · vídeo/TV (1920×1080)"], ["21:9", "21:9 · ultra largo (2100×900)"], ["4:1", "4:1 · faixa (1600×400)"], ["3:1", "3:1 · banner (1500×500)"], ["2:1", "2:1 · destaque (1200×600)"], ["4:3", "4:3 · (1200×900)"], ["1:1", "1:1 · quadrado (1080×1080)"], ["4:5", "4:5 · retrato (1080×1350)"], ["9:16", "9:16 · story (1080×1920)"]];
  const BNR_DIAS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
  const bnrPadrao = () => ({ ativo: true, posicao: "apos-player", formato: "3:1", formatoCelular: "", intervalo: 6, transicao: "deslizar", velocidade: 600, autoplay: true, pausarInteracao: true, setas: true, pontos: true, ajuste: "cobrir", raio: 16, largura: "conteudo", embaralhar: false, maxItens: 0, contarMetricas: true, itens: [] });
  const bnrNovo = () => ({ id: uid(), titulo: "", imagem: "", imagemCelular: "", alt: "", legenda: "", corFundo: "#000000", acao: "link", link: "", whatsapp: "", mensagem: "", radio: "", novaAba: true, duracao: 0, prioridade: 0, inicio: "", fim: "", dias: [], horaIni: "", horaFim: "", radios: [], dispositivos: { celular: true, computador: true, tv: true }, ativo: true });
  const proporcao = (f) => (String(f || "3:1").split(":").map(Number).filter(Boolean).join("/") || "3/1");
  const dispositivoAtual = () => (window.RADIO_TV ? "tv" : matchMedia("(max-width:760px)").matches ? "celular" : "computador");
  const minutos = (h) => { if (!/^\d{1,2}:\d{2}/.test(String(h || ""))) return null; const [a, b] = String(h).split(":").map(Number); return a * 60 + b; };

  function bannersVisiveis() {
    const b = config.banners; if (!b || !b.ativo) return [];
    const agora = new Date(), hm = agora.getHours() * 60 + agora.getMinutes(), dev = dispositivoAtual();
    let l = (b.itens || []).filter((x) => {
      if (x.ativo === false || !safeUrl(x.imagem || x.imagemCelular)) return false;
      if (x.inicio && new Date(x.inicio) > agora) return false;               // ainda não começou
      if (x.fim && new Date(x.fim) < agora) return false;                     // campanha encerrada
      if (x.dias && x.dias.length && !x.dias.includes(agora.getDay())) return false;
      const hi = minutos(x.horaIni), hf = minutos(x.horaFim);
      if (hi !== null && hf !== null) { const dentro = hi <= hf ? hm >= hi && hm < hf : hm >= hi || hm < hf; if (!dentro) return false; }
      if (x.radios && x.radios.length && !(atual && x.radios.includes(atual.id))) return false;
      if (x.dispositivos && x.dispositivos[dev] === false) return false;
      return true;
    });
    l = l.map((x, i) => ({ x, i, r: b.embaralhar ? Math.random() : 0 })).sort((p, q) => (q.x.prioridade || 0) - (p.x.prioridade || 0) || p.r - q.r || p.i - q.i).map((o) => o.x);
    if (+b.maxItens > 0) l = l.slice(0, +b.maxItens);
    return l;
  }

  const bnrVistos = new Set();
  function eventoBanner(id, tipo) {
    if (PREVIEW || ESTATICO || !config.banners || config.banners.contarMetricas === false) return;
    if (tipo === "exibicao") { if (bnrVistos.has(id)) return; bnrVistos.add(id); }
    try { fetch(API + "audiencia.php", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ did: DID, sid: SID, banner: id, evento: tipo }), keepalive: true }).catch(() => {}); } catch (e) {}
  }

  let bnrTimer = null, bnrAssinatura = "";
  function lugarBanner(pos) {
    if (window.RADIO_TV) return { ref: $(".tvnp-ctrl"), modo: "afterend" };
    const m = { topo: [".hero", "beforebegin"], "apos-player": [".hero", "afterend"], "apos-radios": ["#radios-sec", "afterend"], "apos-atalhos": ["[data-shortcuts]", "afterend", ".sec"], "apos-noticias": ["#noticias", "afterend"], rodape: ["#contato", "afterend"] }[pos] || [".hero", "afterend"];
    let ref = $(m[0]); if (ref && m[2]) ref = ref.closest(m[2]);
    return { ref, modo: m[1] };
  }
  function renderBanners(forcar) {
    const b = config.banners, lista = bannersVisiveis();
    const assinatura = JSON.stringify([b && { ...b, itens: undefined }, lista.map((x) => x.id + x.imagem + x.imagemCelular + x.legenda + x.duracao), dispositivoAtual()]);
    if (!forcar && assinatura === bnrAssinatura && $("#bnr-app")) return;
    bnrAssinatura = assinatura;
    clearTimeout(bnrTimer);
    const velho = $("#bnr-app"); if (velho) velho.remove();
    if (!lista.length) return;
    const { ref, modo } = lugarBanner(b.posicao); if (!ref) return;
    const fx = b.transicao === "esmaecer" ? "fade" : b.transicao === "nenhuma" ? "nada" : "slide";
    const el = document.createElement("section");
    el.id = "bnr-app";
    el.className = `bnr bnr-${fx} bnr-${b.largura === "tela" && !window.RADIO_TV ? "tela" : "conteudo"} ${b.ajuste === "conter" ? "bnr-conter" : ""}`;
    el.style.setProperty("--bnr-ratio", proporcao(b.formato));
    el.style.setProperty("--bnr-ratio-cel", proporcao(b.formatoCelular || b.formato));
    if (b.formato === "8:1") el.classList.add("bnr-faixa");
    el.style.setProperty("--bnr-raio", (+b.raio >= 0 ? +b.raio : 16) + "px");
    el.style.setProperty("--bnr-vel", (+b.velocidade || 600) + "ms");
    el.setAttribute("aria-roledescription", "carrossel"); el.setAttribute("aria-label", "Destaques");
    const href = (x) => {
      if (x.acao === "link" && x.link && !/^[a-z]+:/i.test(x.link)) x = Object.assign({}, x, { link: "https://" + x.link });
      if (x.acao === "link" && safeUrl(x.link)) return `href="${esc(safeUrl(x.link))}" ${x.novaAba !== false ? 'target="_blank" rel="noopener"' : ""}`;
      if (x.acao === "whatsapp" && x.whatsapp) return `href="https://wa.me/${esc(String(x.whatsapp).replace(/\D/g, ""))}?text=${encodeURIComponent((x.mensagem || "").replace(/\{radio\}/g, atual ? atual.nome : ""))}" target="_blank" rel="noopener"`;
      if (x.acao === "radio" && x.radio) return `href="#" data-bnr-radio="${esc(x.radio)}"`;
      return "";
    };
    el.innerHTML = `<div class="bnr-janela"><div class="bnr-trilho">${lista.map((x, i) => {
      const h = href(x), tag = h ? "a" : "div", img = safeUrl(x.imagem || x.imagemCelular), cel = safeUrl(x.imagemCelular);
      return `<${tag} class="bnr-item ${i === 0 ? "on" : ""}" data-bid="${esc(x.id)}" ${h} style="background:${esc(/^#[0-9a-f]{3,8}$/i.test(x.corFundo || "") ? x.corFundo : "#000")}" aria-label="${esc(x.alt || x.titulo || "Banner " + (i + 1))}" role="group" aria-roledescription="slide">
        <picture>${cel && !window.RADIO_TV ? `<source media="(max-width:760px)" srcset="${esc(cel)}">` : ""}<img src="${esc(img)}" alt="${esc(x.alt || x.titulo || "")}" ${i ? 'loading="lazy"' : ""} draggable="false"></picture>
        ${x.legenda ? `<span class="bnr-leg">${esc(x.legenda)}</span>` : ""}</${tag}>`;
    }).join("")}</div></div>
      ${lista.length > 1 && b.setas !== false ? `<button class="bnr-seta ant" aria-label="Anterior">‹</button><button class="bnr-seta prox" aria-label="Próximo">›</button>` : ""}
      ${lista.length > 1 && b.pontos !== false ? `<div class="bnr-pontos">${lista.map((x, i) => `<button class="${i === 0 ? "on" : ""}" aria-label="Banner ${i + 1}"></button>`).join("")}</div>` : ""}`;
    ref.insertAdjacentElement(modo, el);
    let idx = 0, pausado = false;
    const itens = $$(".bnr-item", el), pontos = $$(".bnr-pontos button", el), trilho = $(".bnr-trilho", el);
    const agendar = () => {
      clearTimeout(bnrTimer);
      if (lista.length < 2 || b.autoplay === false || pausado) return;
      const seg = +lista[idx].duracao > 0 ? +lista[idx].duracao : +b.intervalo > 0 ? +b.intervalo : 6;
      bnrTimer = setTimeout(() => { if (!document.hidden && el.isConnected) ir(idx + 1); else agendar(); }, seg * 1000);
    };
    const ir = (i) => {
      idx = (i + lista.length) % lista.length;
      if (fx === "slide") trilho.style.transform = `translateX(${-idx * 100}%)`;
      itens.forEach((it, k) => it.classList.toggle("on", k === idx));
      pontos.forEach((p, k) => p.classList.toggle("on", k === idx));
      eventoBanner(lista[idx].id, "exibicao");
      agendar();
    };
    eventoBanner(lista[0].id, "exibicao");
    pontos.forEach((p, k) => (p.onclick = () => ir(k)));
    const ant = $(".bnr-seta.ant", el), prox = $(".bnr-seta.prox", el);
    if (ant) ant.onclick = () => ir(idx - 1);
    if (prox) prox.onclick = () => ir(idx + 1);
    if (b.pausarInteracao !== false) {
      el.addEventListener("mouseenter", () => { pausado = true; clearTimeout(bnrTimer); });
      el.addEventListener("mouseleave", () => { pausado = false; agendar(); });
    }
    // arrastar com o dedo
    let x0 = null, arrastou = false;
    el.addEventListener("touchstart", (e) => { x0 = e.touches[0].clientX; arrastou = false; if (b.pausarInteracao !== false) clearTimeout(bnrTimer); }, { passive: true });
    el.addEventListener("touchend", (e) => { if (x0 === null) return; const dx = e.changedTouches[0].clientX - x0; x0 = null; if (Math.abs(dx) > 40) { arrastou = true; ir(idx + (dx < 0 ? 1 : -1)); } else agendar(); }, { passive: true });
    itens.forEach((it) => it.addEventListener("click", (e) => {
      if (arrastou) { e.preventDefault(); arrastou = false; return; }
      eventoBanner(it.dataset.bid, "clique");
      const rid = it.dataset.bnrRadio;
      if (rid) { e.preventDefault(); const r = radiosAtivas().find((z) => z.id === rid); if (r) selecionar(r, true); }
    }));
    agendar();
  }
  // reavalia agenda (início/fim, dias, horários) a cada minuto e ao trocar de rádio/tamanho de tela
  setInterval(() => { if (config && !document.hidden) renderBanners(); }, 60000);
  addEventListener("resize", () => { clearTimeout(window.__bnrRs); window.__bnrRs = setTimeout(() => config && renderBanners(), 300); });

  // ----- aba Banners (painel) -----
  function abaBanners(body) {
    const b = rascunho.banners = Object.assign(bnrPadrao(), rascunho.banners || {});
    b.itens = (b.itens || []).map((x) => Object.assign(bnrNovo(), x, { dispositivos: Object.assign({ celular: true, computador: true, tv: true }, x.dispositivos || {}) }));
    const radiosAdm = rascunho.radios || [];
    const opt = (lista, v) => lista.map(([k, t]) => `<option value="${k}" ${String(v) === k ? "selected" : ""}>${t}</option>`).join("");
    const sw = (k, v, t) => `<label class="switch"><input type="checkbox" data-g="${k}" ${v ? "checked" : ""}><i></i><span>${t}</span></label>`;
    const dt = (v) => (v ? String(v).slice(0, 16) : "");
    body.innerHTML = `
      <div class="adm-head"><h3>Banners em carrossel</h3>${sw("ativo", b.ativo, "Mostrar banners no app")}</div>
      <article class="adm-card">
        <div class="adm-card-top"><span class="drag">⚙</span><strong>Configuração do carrossel</strong></div>
        <div class="grid">
          <label class="f"><span>Posição na página</span><select data-g="posicao">${opt(BNR_POS, b.posicao)}</select></label>
          <label class="f"><span>Largura</span><select data-g="largura">${opt([["conteudo", "Alinhado ao conteúdo"], ["tela", "Tela inteira (de ponta a ponta)"]], b.largura)}</select></label>
          <label class="f"><span>Formato (computador e TV)</span><select data-g="formato">${opt(BNR_FMT, b.formato)}</select></label>
          <label class="f"><span>Formato no celular</span><select data-g="formatoCelular"><option value="">Igual ao do computador</option>${opt(BNR_FMT, b.formatoCelular)}</select></label>
          <label class="f"><span>Tempo de exibição padrão (segundos)</span><input type="number" min="2" max="120" data-g="intervalo" value="${b.intervalo}"></label>
          <label class="f"><span>Transição</span><select data-g="transicao">${opt([["deslizar", "Deslizar"], ["esmaecer", "Esmaecer (fade)"], ["nenhuma", "Sem animação"]], b.transicao)}</select></label>
          <label class="f"><span>Velocidade da transição (ms)</span><input type="number" min="0" max="3000" step="100" data-g="velocidade" value="${b.velocidade}"></label>
          <label class="f"><span>Ajuste da imagem</span><select data-g="ajuste">${opt([["cobrir", "Preencher (corta as bordas se precisar)"], ["conter", "Mostrar inteira (com fundo colorido)"]], b.ajuste)}</select></label>
          <label class="f"><span>Arredondamento dos cantos (px)</span><input type="number" min="0" max="40" data-g="raio" value="${b.raio}"></label>
          <label class="f"><span>Máximo de banners no carrossel (0 = todos)</span><input type="number" min="0" max="30" data-g="maxItens" value="${b.maxItens}"></label>
        </div>
        <div class="sw-row">${sw("autoplay", b.autoplay, "Passar sozinho")}${sw("pausarInteracao", b.pausarInteracao, "Pausar ao passar o mouse ou tocar")}${sw("setas", b.setas, "Setas")}${sw("pontos", b.pontos, "Pontinhos")}${sw("embaralhar", b.embaralhar, "Ordem aleatória (mesma prioridade)")}${sw("contarMetricas", b.contarMetricas, "Contar exibições e cliques")}</div>
        <p class="hint">Tamanho recomendado da arte: veja o número entre parênteses no formato escolhido. Use JPG ou WebP de até 3 MB. Com <b>Mostrar inteira</b>, a sobra é preenchida com a cor de fundo do banner.</p>
      </article>
      <div class="adm-head"><h4>Banners (${b.itens.length})</h4><button class="btn primary sm" data-bnr-add>+ Novo banner</button></div>
      <div class="adm-list">${b.itens.map((x, i) => `
        <article class="adm-card bnr-adm" data-i="${i}">
          <div class="adm-card-top">
            <span class="bnr-thumb" style="aspect-ratio:${proporcao(b.formato)}">${safeUrl(x.imagem) ? `<img src="${esc(safeUrl(x.imagem))}" alt="">` : "🖼"}</span>
            <strong>${esc(x.titulo || "Banner sem nome")}</strong>
            <small class="bnr-stats" data-stats="${esc(x.id)}"></small>
            <label class="switch"><input type="checkbox" data-k="ativo" ${x.ativo ? "checked" : ""}><i></i><span>Ativo</span></label>
            <button class="icon" data-move="-1" title="Subir" ${i === 0 ? "disabled" : ""}>↑</button><button class="icon" data-move="1" title="Descer" ${i === b.itens.length - 1 ? "disabled" : ""}>↓</button>
            <button class="icon" data-dup title="Duplicar">⧉</button><button class="icon danger" data-del title="Excluir">🗑</button>
          </div>
          <div class="grid">
            <label class="f"><span>Nome interno</span><input data-k="titulo" value="${esc(x.titulo)}" placeholder="Ex.: Promoção Dia das Mães"></label>
            <label class="f"><span>Texto alternativo (acessibilidade)</span><input data-k="alt" value="${esc(x.alt)}" placeholder="Descreva a imagem"></label>
            ${campoImagem("Imagem (computador e TV)", x.imagem, "imagem")}
            ${campoImagem("Imagem para celular (opcional)", x.imagemCelular, "imagemCelular")}
            <label class="f full"><span>Legenda sobre a imagem (opcional)</span><input data-k="legenda" value="${esc(x.legenda)}" placeholder="Ex.: Sorteio sábado às 10h"></label>
            <label class="f"><span>Ao tocar no banner</span><select data-k="acao">${opt([["link", "🔗 Abrir um link"], ["whatsapp", "💬 Abrir WhatsApp"], ["radio", "📻 Tocar uma rádio"], ["nenhuma", "Nada (só imagem)"]], x.acao)}</select></label>
            ${x.acao === "link" || x.acao === "nenhuma" ? `<label class="f"><span>🔗 Link do banner ${x.acao === "nenhuma" ? "(opcional)" : ""}</span><input data-k="link" value="${esc(x.link)}" inputmode="url" placeholder="Ex.: www.loja.com.br ou https://instagram.com/…"><small class="f-dica">Ao tocar no banner, abre este endereço.</small></label>` : ""}
            ${x.acao === "whatsapp" ? `<label class="f"><span>Número do WhatsApp</span><input data-k="whatsapp" value="${esc(x.whatsapp)}" inputmode="tel" placeholder="5582999999999"></label><label class="f full"><span>Mensagem pronta</span><input data-k="mensagem" value="${esc(x.mensagem)}" placeholder="Olá! Vi o banner no app da {radio}…"></label>` : ""}
            ${x.acao === "radio" ? `<label class="f"><span>Rádio</span><select data-k="radio"><option value="">Escolha…</option>${radiosAdm.map((r) => `<option value="${esc(r.id)}" ${x.radio === r.id ? "selected" : ""}>${esc(r.nome + " " + (r.frequencia || ""))}</option>`).join("")}</select></label>` : ""}
            ${x.acao === "link" || x.acao === "nenhuma" ? `<label class="f check"><input type="checkbox" data-k="novaAba" ${x.novaAba ? "checked" : ""}> Abrir em nova aba</label>` : ""}
            <label class="f"><span>Tempo deste banner (s) — 0 usa o padrão</span><input type="number" min="0" max="120" data-k="duracao" value="${+x.duracao || 0}"></label>
            <label class="f"><span>Prioridade (maior aparece primeiro)</span><input type="number" min="0" max="100" data-k="prioridade" value="${+x.prioridade || 0}"></label>
            <label class="f"><span>Cor de fundo</span><input type="color" data-k="corFundo" value="${esc(x.corFundo || "#000000")}"></label>
            <label class="f"><span>Início da exibição</span><input type="datetime-local" data-k="inicio" value="${esc(dt(x.inicio))}"></label>
            <label class="f"><span>Fim da exibição</span><input type="datetime-local" data-k="fim" value="${esc(dt(x.fim))}"></label>
            <label class="f"><span>Das (hora)</span><input type="time" data-k="horaIni" value="${esc(x.horaIni)}"></label>
            <label class="f"><span>Até (hora)</span><input type="time" data-k="horaFim" value="${esc(x.horaFim)}"></label>
            <div class="f full"><span>Dias da semana <small>(nenhum marcado = todos)</small></span><div class="chips">${BNR_DIAS.map((d, k) => `<label class="chip"><input type="checkbox" data-dia="${k}" ${x.dias.includes(k) ? "checked" : ""}><span>${d}</span></label>`).join("")}</div></div>
            <div class="f full"><span>Mostrar quando estiver tocando <small>(nenhuma marcada = todas)</small></span><div class="chips">${radiosAdm.map((r) => `<label class="chip"><input type="checkbox" data-radioalvo="${esc(r.id)}" ${x.radios.includes(r.id) ? "checked" : ""}><span>${esc((r.frequencia || "").replace(" FM", "") + " " + (r.cidade || r.nome).split(" - ")[0])}</span></label>`).join("")}</div></div>
            <div class="f full"><span>Aparelhos</span><div class="chips">${[["celular", "📱 Celular"], ["computador", "💻 Computador"], ["tv", "📺 TV"]].map(([k, t]) => `<label class="chip"><input type="checkbox" data-disp="${k}" ${x.dispositivos[k] !== false ? "checked" : ""}><span>${t}</span></label>`).join("")}</div></div>
            <p class="hint full bnr-status">${bnrStatus(x)}</p>
          </div>
        </article>`).join("") || `<p class="hint">Nenhum banner ainda. Clique em <b>+ Novo banner</b>.</p>`}</div>`;
    $$("[data-g]", body).forEach((inp) => inp.addEventListener(inp.type === "checkbox" ? "change" : "input", () => {
      const k = inp.dataset.g; b[k] = inp.type === "checkbox" ? inp.checked : inp.type === "number" ? +inp.value : inp.value;
      if (k === "formato") abaBanners(body);
    }));
    $("[data-bnr-add]", body).onclick = () => { b.itens.unshift(bnrNovo()); abaBanners(body); irParaNovo(body, ".bnr-adm", false); };
    $$(".adm-card.bnr-adm", body).forEach((card) => {
      const i = +card.dataset.i, x = b.itens[i];
      const atualizarStatus = () => ($(".bnr-status", card).innerHTML = bnrStatus(x));
      $$("[data-k]", card).forEach((inp) => inp.addEventListener(inp.type === "checkbox" || inp.tagName === "SELECT" ? "change" : "input", () => {
        const k = inp.dataset.k;
        x[k] = inp.type === "checkbox" ? inp.checked : inp.type === "number" ? +inp.value : inp.value.trim();
        if (k === "link") {
          if (x.link && !/^[a-z]+:/i.test(x.link) && /^[\w-]+(\.[\w-]+)+/.test(x.link)) x.link = "https://" + x.link;   // www.loja.com → https://www.loja.com
          const sel = $("[data-k=acao]", card);
          if (x.link && x.acao === "nenhuma") { x.acao = "link"; if (sel) sel.value = "link"; }
          if (!x.link && x.acao === "link") { x.acao = "nenhuma"; if (sel) sel.value = "nenhuma"; }
        }
        if (k === "titulo") $(".adm-card-top strong", card).textContent = inp.value || "Banner sem nome";
        if (k === "imagem") $(".bnr-thumb", card).innerHTML = safeUrl(x.imagem) ? `<img src="${esc(safeUrl(x.imagem))}" alt="">` : "🖼";
        if (k === "acao") abaBanners(body); else atualizarStatus();
      }));
      $$("[data-dia]", card).forEach((c) => (c.onchange = () => { x.dias = $$("[data-dia]", card).filter((z) => z.checked).map((z) => +z.dataset.dia); atualizarStatus(); }));
      $$("[data-radioalvo]", card).forEach((c) => (c.onchange = () => { x.radios = $$("[data-radioalvo]", card).filter((z) => z.checked).map((z) => z.dataset.radioalvo); atualizarStatus(); }));
      $$("[data-disp]", card).forEach((c) => (c.onchange = () => { x.dispositivos[c.dataset.disp] = c.checked; atualizarStatus(); }));
      $$("[data-move]", card).forEach((bt) => (bt.onclick = () => { const j = i + +bt.dataset.move; [b.itens[i], b.itens[j]] = [b.itens[j], b.itens[i]]; abaBanners(body); }));
      $("[data-dup]", card).onclick = () => { b.itens.splice(i + 1, 0, Object.assign(clone(x), { id: uid(), titulo: (x.titulo || "Banner") + " (cópia)" })); abaBanners(body); };
      $("[data-del]", card).onclick = () => { if (card.dataset.confirm) { b.itens.splice(i, 1); abaBanners(body); } else { card.dataset.confirm = 1; toast("Clique na lixeira de novo para confirmar"); setTimeout(() => delete card.dataset.confirm, 3000); } };
      ligarImagens(card);
    });
    // métricas (servidor com PHP)
    if (!PREVIEW && !ESTATICO && b.itens.length) {
      fetch(API + "audiencia.php?acao=banners", { headers: authH() }).then((r) => r.json()).then((j) => {
        $$("[data-stats]", body).forEach((s) => { const m = (j.banners || {})[s.dataset.stats]; if (!m) return; const ctr = m.exibicoes ? ((m.cliques / m.exibicoes) * 100).toFixed(1) : "0"; s.textContent = `👁 ${m.exibicoes} · 👆 ${m.cliques} · ${ctr}% (30 dias)`; });
      }).catch(() => {});
    }
  }
  function bnrStatus(x) {
    const agora = new Date(), p = [];
    if (!x.ativo) return "⏸ Desativado";
    if (!safeUrl(x.imagem || x.imagemCelular)) return "⚠ Falta a imagem";
    if (x.inicio && new Date(x.inicio) > agora) p.push("⏳ Começa em " + new Date(x.inicio).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }));
    else if (x.fim && new Date(x.fim) < agora) p.push("⛔ Encerrado em " + new Date(x.fim).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }));
    else p.push("✅ No ar" + (x.fim ? " até " + new Date(x.fim).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : ""));
    const hm = agora.getHours() * 60 + agora.getMinutes(), hi = minutos(x.horaIni), hf = minutos(x.horaFim);
    const foraDia = x.dias && x.dias.length && !x.dias.includes(agora.getDay());
    const foraHora = hi !== null && hf !== null && !(hi <= hf ? hm >= hi && hm < hf : hm >= hi || hm < hf);
    if ((foraDia || foraHora) && p[0].startsWith("✅")) p[0] = "🕒 Agendado — fora do dia/horário agora";
    if (x.dias && x.dias.length) p.push(x.dias.map((d) => BNR_DIAS[d]).join(", "));
    if (x.horaIni && x.horaFim) p.push(`${x.horaIni}–${x.horaFim}`);
    if (x.radios && x.radios.length) p.push(x.radios.length + " rádio(s)");
    const off = ["celular", "computador", "tv"].filter((k) => x.dispositivos && x.dispositivos[k] === false);
    if (off.length) p.push("sem " + off.join(", "));
    return p.join(" · ");
  }

  // =====================================================================
  // PROGRAMAÇÃO — programas por rádio, dias e horários (aparece no "Tocando agora" quando não há música)
  // =====================================================================
  const PROG_TIPOS = [["jornalismo", "📰", "Jornalismo"], ["futebol", "⚽", "Futebol"], ["esporte", "🏆", "Esporte"], ["humor", "😂", "Humor / Comédia"], ["entrevista", "🎙️", "Entrevista"], ["variedades", "🎉", "Variedades"], ["religioso", "🙏", "Religioso"], ["musical", "🎵", "Musical"], ["outro", "📻", "Outro"]];
  const tipoProg = (k) => PROG_TIPOS.find((t) => t[0] === k) || PROG_TIPOS[PROG_TIPOS.length - 1];
  const progNovo = () => ({ id: uid(), nome: "", tipo: "jornalismo", apresentador: "", descricao: "", imagem: "", dias: [1, 2, 3, 4, 5], inicio: "", fim: "", mostrarComMusica: false, ativo: true });
  function programaAtual(r, quando) {
    const lista = (r && r.programas) || []; if (!lista.length) return null;
    const d = quando || new Date(), hm = d.getHours() * 60 + d.getMinutes(), dia = d.getDay(), ontem = (dia + 6) % 7;
    const ativos = lista.filter((p) => {
      if (p.ativo === false || !p.nome) return false;
      const a = minutos(p.inicio), b = minutos(p.fim); if (a === null || b === null) return false;
      const dias = p.dias && p.dias.length ? p.dias : [0, 1, 2, 3, 4, 5, 6];
      if (a < b) return dias.includes(dia) && hm >= a && hm < b;
      return (dias.includes(dia) && hm >= a) || (dias.includes(ontem) && hm < b);   // atravessa a meia-noite
    });
    const dur = (p) => { const a = minutos(p.inicio), b = minutos(p.fim); return a < b ? b - a : 1440 - a + b; };
    return ativos.sort((x, y) => dur(x) - dur(y))[0] || null;   // o mais curto vence (ex.: boletim dentro de um programa longo)
  }

  // ----- aba Programação (painel) -----
  let progRadio = null;
  function abaProgramacao(body) {
    const rs = rascunho.radios || [];
    if (!rs.length) { body.innerHTML = `<p class="empty">Cadastre uma rádio primeiro.</p>`; return; }
    if (!progRadio || !rs.find((r) => r.id === progRadio)) progRadio = rs[0].id;
    const r = rs.find((x) => x.id === progRadio);
    r.programas = (r.programas || []).map((p) => Object.assign(progNovo(), p));
        const agora = programaAtual(r);
    body.innerHTML = `
      <div class="adm-head"><h3>Programação das rádios</h3><button class="btn primary sm" data-pg-add>+ Novo programa</button></div>
      <div class="chips pg-radios">${rs.map((x) => `<label class="chip"><input type="radio" name="pgr" value="${esc(x.id)}" ${x.id === progRadio ? "checked" : ""}><span>${esc((x.frequencia || "").replace(" FM", "") + " " + ((x.cidade || x.nome).split(" - ")[0]))} (${(x.programas || []).length})</span></label>`).join("")}</div>
      <p class="hint">Nos dias e horários de cada programa, o "Tocando agora" mostra a imagem, o nome e a descrição do programa quando a rádio não estiver mandando o nome de uma música. ${agora ? `<br><b>No ar agora nesta rádio:</b> ${esc(tipoProg(agora.tipo)[1] + " " + agora.nome)}` : ""}</p>
      <div class="adm-list">${r.programas.map((p, i) => `
        <article class="adm-card pg-card ${p.ativo ? "" : "off"}" data-i="${i}">
          <div class="adm-card-top">
            <span class="pg-thumb">${safeUrl(p.imagem) ? `<img src="${esc(safeUrl(p.imagem))}" alt="">` : tipoProg(p.tipo)[1]}</span>
            <strong>${esc(p.nome || "Programa sem nome")}</strong>
            <small class="pg-quando">${esc(resumoProg(p))}</small>
            <label class="switch"><input type="checkbox" data-k="ativo" ${p.ativo ? "checked" : ""}><i></i><span>Ativo</span></label>
            <button class="icon" data-dup title="Duplicar">⧉</button><button class="icon danger" data-del title="Excluir">🗑</button>
          </div>
          <div class="grid">
            <label class="f"><span>Nome do programa</span><input data-k="nome" value="${esc(p.nome)}" placeholder="Ex.: Jornal da Francês"></label>
            <label class="f"><span>Tipo</span><select data-k="tipo">${PROG_TIPOS.map(([k, e, t]) => `<option value="${k}" ${p.tipo === k ? "selected" : ""}>${e} ${t}</option>`).join("")}</select></label>
            <label class="f"><span>Apresentador(es)</span><input data-k="apresentador" value="${esc(p.apresentador)}" placeholder="Ex.: João Silva"></label>
            <label class="f"><span>Início</span><input type="time" data-k="inicio" value="${esc(p.inicio)}"></label>
            <label class="f"><span>Fim</span><input type="time" data-k="fim" value="${esc(p.fim)}"></label>
            <label class="f full"><span>Descrição</span><textarea data-k="descricao" rows="2" placeholder="Ex.: As principais notícias de Alagoas e do Brasil">${esc(p.descricao)}</textarea></label>
            ${campoImagem("Imagem do programa (quadrada, 600×600)", p.imagem, "imagem")}
            <div class="f full"><span>Dias da semana</span><div class="chips">${BNR_DIAS.map((d, k) => `<label class="chip"><input type="checkbox" data-dia="${k}" ${p.dias.includes(k) ? "checked" : ""}><span>${d}</span></label>`).join("")}
              <button type="button" class="btn ghost sm" data-dias="1,2,3,4,5">Seg–Sex</button><button type="button" class="btn ghost sm" data-dias="0,6">Fim de semana</button><button type="button" class="btn ghost sm" data-dias="0,1,2,3,4,5,6">Todos</button></div></div>
            <label class="f full check"><input type="checkbox" data-k="mostrarComMusica" ${p.mostrarComMusica ? "checked" : ""}> Mostrar o programa mesmo se a rádio mandar nome de música nesse horário</label>
            <div class="f full"><span>Copiar este programa para</span><div class="chips">${rs.filter((x) => x.id !== r.id).map((x) => `<button type="button" class="btn ghost sm" data-copiar="${esc(x.id)}">${esc((x.frequencia || "").replace(" FM", "") + " " + ((x.cidade || x.nome).split(" - ")[0]))}</button>`).join("")}</div></div>
          </div>
          <p class="pg-conflito" data-conflito ${avisoConflito(r.programas, p) ? "" : "hidden"}>${esc(avisoConflito(r.programas, p))}</p>
          <div class="adm-actions pg-salvar"><button type="button" class="btn primary sm" data-pg-save>💾 Salvar e publicar</button></div>
        </article>`).join("") || `<p class="hint">Nenhum programa nesta rádio. Clique em <b>+ Novo programa</b>.</p>`}</div>`;
    $$("[name=pgr]", body).forEach((c) => (c.onchange = () => { progRadio = c.value; abaProgramacao(body); }));
    $("[data-pg-add]", body).onclick = () => { r.programas.unshift(progNovo()); abaProgramacao(body); irParaNovo(body, ".pg-card", false); };
    const atualizarConflitos = () => $$(".pg-card", body).forEach((c) => { const q = r.programas[+c.dataset.i], el = $("[data-conflito]", c); if (!q || !el) return; const t = avisoConflito(r.programas, q); el.textContent = t; el.hidden = !t; c.classList.toggle("pg-choque", !!t); });
    atualizarConflitos();
    $$(".pg-card", body).forEach((card) => {
      const p = r.programas[+card.dataset.i];
      const resumo = () => { $(".pg-quando", card).textContent = resumoProg(p); atualizarConflitos(); };
      $$("[data-k]", card).forEach((inp) => inp.addEventListener(inp.type === "checkbox" || inp.tagName === "SELECT" ? "change" : "input", () => {
        const k = inp.dataset.k; p[k] = inp.type === "checkbox" ? inp.checked : inp.value.trim();
        if (k === "nome") $(".adm-card-top strong", card).textContent = inp.value || "Programa sem nome";
        if (k === "ativo") card.classList.toggle("off", !inp.checked);
        if (k === "imagem" || k === "tipo") $(".pg-thumb", card).innerHTML = safeUrl(p.imagem) ? `<img src="${esc(safeUrl(p.imagem))}" alt="">` : tipoProg(p.tipo)[1];
        resumo();
      }));
      const marcarDias = () => $$("[data-dia]", card).forEach((z) => (z.checked = p.dias.includes(+z.dataset.dia)));
      $$("[data-dia]", card).forEach((c) => (c.onchange = () => { p.dias = $$("[data-dia]", card).filter((z) => z.checked).map((z) => +z.dataset.dia); resumo(); }));
      $$("[data-dias]", card).forEach((bt) => (bt.onclick = () => { p.dias = bt.dataset.dias.split(",").map(Number); marcarDias(); resumo(); }));
      $("[data-dup]", card).onclick = () => { r.programas.push(Object.assign(clone(p), { id: uid(), nome: (p.nome || "Programa") + " (cópia)" })); abaProgramacao(body); };
      $("[data-del]", card).onclick = () => { if (card.dataset.confirm) { r.programas.splice(+card.dataset.i, 1); abaProgramacao(body); } else { card.dataset.confirm = 1; toast("Clique na lixeira de novo para confirmar"); setTimeout(() => delete card.dataset.confirm, 3000); } };
      $$("[data-copiar]", card).forEach((bt) => (bt.onclick = () => { const alvo = rs.find((x) => x.id === bt.dataset.copiar); alvo.programas = alvo.programas || []; alvo.programas.push(Object.assign(clone(p), { id: uid() })); toast(`Copiado para ${alvo.nome}`); abaProgramacao(body); }));
      ligarImagens(card);
      $$(".img-field input[data-k]", card).forEach((inp) => inp.addEventListener("input", () => { p[inp.dataset.k] = inp.value.trim(); $(".pg-thumb", card).innerHTML = safeUrl(p.imagem) ? `<img src="${esc(safeUrl(p.imagem))}" alt="">` : tipoProg(p.tipo)[1]; }));
    });
    // salvar e publicar direto do programa; a lista se organiza pela hora só depois de salvar
    $$("[data-pg-save]", body).forEach((bt) => (bt.onclick = async () => {
      const prog = r.programas[+bt.closest(".pg-card").dataset.i], id = prog.id;
      if (conflitosProg(r.programas, prog).length && !bt.dataset.mesmoAssim) {
        bt.dataset.mesmoAssim = 1; bt.textContent = "⚠ Salvar mesmo assim"; toast("Este horário já tem programação ativa. Ajuste o horário ou clique de novo para salvar mesmo assim.", "err");
        setTimeout(() => { delete bt.dataset.mesmoAssim; if (!bt.disabled) bt.textContent = "💾 Salvar e publicar"; }, 6000); return;
      }
      bt.disabled = true; bt.textContent = "Publicando…";
      await salvar();
      abaProgramacao(body);
      const i = r.programas.findIndex((x) => x.id === id), c = $$(".pg-card", body)[i];
      if (c) { c.scrollIntoView({ behavior: "smooth", block: "center" }); c.classList.add("adm-novo"); setTimeout(() => c.classList.remove("adm-novo"), 2200); }
    }));
  }
  // conflitos: outro programa ativo da mesma rádio, em dia em comum, com horário que se sobrepõe
  function faixasProg(p) {
    const ini = minutos(p.inicio), fim = minutos(p.fim); if (ini == null || fim == null) return [];
    const dias = p.dias && p.dias.length ? p.dias : [0, 1, 2, 3, 4, 5, 6], f = [];
    dias.forEach((d) => { if (fim > ini) f.push([d * 1440 + ini, d * 1440 + fim]); else { f.push([d * 1440 + ini, d * 1440 + 1440]); f.push([((d + 1) % 7) * 1440, ((d + 1) % 7) * 1440 + fim]); } });   // passa da meia-noite
    return f;
  }
  function conflitosProg(lista, p) {
    if (!p.ativo) return [];
    const a = faixasProg(p);
    return lista.filter((q) => q !== p && q.ativo && faixasProg(q).some(([i2, f2]) => a.some(([i1, f1]) => i1 < f2 && i2 < f1)));
  }
  function avisoConflito(lista, p) {
    const c = conflitosProg(lista, p);
    return c.length ? "⚠ Já existe programação ativa neste horário: " + c.map((q) => `${q.nome || "Programa sem nome"} (${resumoProg(q).replace(/^\S+\s/, "")})`).join("; ") : "";
  }
  function resumoProg(p) {
    const d = p.dias && p.dias.length ? p.dias : [];
    const dias = d.length === 7 || !d.length ? "Todos os dias" : d.join() === "1,2,3,4,5" ? "Seg–Sex" : d.join() === "0,6" ? "Fim de semana" : d.map((k) => BNR_DIAS[k]).join(", ");
    return `${tipoProg(p.tipo)[1]} ${dias}${p.inicio && p.fim ? ` · ${p.inicio}–${p.fim}` : " · defina o horário"}`;
  }

  // =====================================================================
  // PUBLICAR NO GITHUB — o painel grava data/config.json (e as imagens enviadas) direto no repositório.
  // O token fica só neste navegador; nunca vai para o config.json nem para o site.
  // =====================================================================
  const LS_GH = "radioapp.github.v1";
  const ghCfg = () => { try { return Object.assign({ repo: "eliaspgon-web/radio-frances-fm", ramo: "main", token: "" }, JSON.parse(lsGet(LS_GH) || "{}")); } catch (e) { return { repo: "eliaspgon-web/radio-frances-fm", ramo: "main", token: "" }; } };
  const ghPronto = () => { const g = ghCfg(); return !!(g.token && /^[\w.-]+\/[\w.-]+$/.test(g.repo)); };
  async function ghApi(caminho, opcoes = {}) {
    const g = ghCfg();
    const r = await fetch("https://api.github.com/repos/" + g.repo + caminho, Object.assign({}, opcoes, { headers: Object.assign({ Authorization: "Bearer " + g.token, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" }, opcoes.headers || {}) }));
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      const msg = r.status === 401 ? "token inválido ou vencido" : r.status === 403 ? "o token não tem permissão de escrita neste repositório" : r.status === 404 ? "repositório ou arquivo não encontrado (confira o nome e as permissões do token)" : r.status === 409 ? "o arquivo mudou no GitHub ao mesmo tempo; tente de novo" : j.message || "erro " + r.status;
      const e = new Error(msg); e.status = r.status; throw e;
    }
    return j;
  }
  const b64Texto = (txt) => { const b = new TextEncoder().encode(txt); let s = ""; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(s); };
  const b64Arquivo = (file) => new Promise((ok, ko) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(",")[1]); fr.onerror = ko; fr.readAsDataURL(file); });
  async function ghGravar(caminho, conteudoB64, mensagem) {
    const g = ghCfg();
    for (let tentativa = 0; tentativa < 2; tentativa++) {
      let sha;
      try { sha = (await ghApi("/contents/" + caminho + "?ref=" + encodeURIComponent(g.ramo))).sha; } catch (e) { if (e.status !== 404) throw e; }
      try {
        return await ghApi("/contents/" + caminho, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message: mensagem, content: conteudoB64, branch: g.ramo, sha }) });
      } catch (e) { if (e.status !== 409 || tentativa) throw e; }   // conflito (ex.: robô das notícias): busca o sha de novo e repete
    }
  }
  async function publicarNoGitHub(cfg) {
    const autor = sessao ? (sessao.nome || sessao.usuario) : "painel";
    const limpo = clone(cfg); if (limpo.noticias) delete limpo.noticias.previa;   // notícias de amostra só da prévia
    let txt = JSON.stringify(limpo, null, 2);
    // prévia do Claude: as imagens do app vêm embutidas; volta para o caminho original do arquivo
    Object.entries(window.RADIO_ASSETS || {}).forEach(([caminho, dados]) => { txt = txt.split(dados).join(caminho); });
    await ghGravar("data/config.json", b64Texto(txt + "\n"), `Painel: alterações de ${autor}`);
  }
  const ghPrevias = {};   // imagens recém-enviadas: mostra a cópia local até o GitHub Pages publicar (~1 min)
  async function ghEnviarImagem(file) {
    const ext = (file.name.split(".").pop() || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "") || "jpg";
    const nome = file.name.replace(/\.[^.]+$/, "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "imagem";
    const caminho = `assets/uploads/${new Date().toISOString().slice(0, 10)}-${Date.now().toString(36)}-${nome}.${ext}`;
    await ghGravar(caminho, await b64Arquivo(file), "Painel: imagem " + file.name);
    ghPrevias[caminho] = URL.createObjectURL(file);
    return caminho;
  }

  const urlAppAdmin = () => { const repo = ghCfg().repo || "eliaspgon-web/radio-frances-fm"; if (repo === "eliaspgon-web/radio-frances-fm") return "https://francesfm.com.br/#admin"; const [dono, nome] = repo.split("/"); return `https://${dono}.github.io/${nome}/#admin`; };
  // ----- aba Publicar no GitHub (painel) -----
  function abaGitHub(body) {
    const g = ghCfg();
    body.innerHTML = `
      <div class="adm-head"><h3>Publicar no GitHub</h3><span class="gh-status ${ghPronto() ? "ok" : ""}">${ghPronto() ? "✅ Conectado: Salvar alterações publica no app" : "⚪ Não conectado"}</span></div>
      ${PREVIEW ? `<article class="adm-card gh-aviso"><strong>⚠ Esta prévia do Claude não consegue se conectar ao GitHub</strong><p>O visualizador de artefatos bloqueia conexões com outros sites. Conecte e publique pelo painel do app publicado — lá funciona.</p><a class="btn primary" href="${esc(urlAppAdmin())}" target="_blank" rel="noopener">Abrir o painel no app publicado ↗</a></article>` : ""}
      <article class="adm-card">
        <p class="hint" style="margin-top:0">Com o GitHub conectado, cada <b>Salvar alterações</b> grava a configuração no repositório e o app no ar se atualiza para todos os ouvintes em cerca de 1 minuto. As imagens enviadas pelo painel também vão para o repositório. O token fica guardado <b>só neste navegador</b>.</p>
        <div class="grid">
          <label class="f"><span>Repositório (dono/nome)</span><input data-gh="repo" value="${esc(g.repo)}" placeholder="eliaspgon-web/radio-frances-fm"></label>
          <label class="f"><span>Ramo</span><input data-gh="ramo" value="${esc(g.ramo)}" placeholder="main"></label>
          <label class="f full"><span>Token de acesso do GitHub</span><span class="pw"><input type="password" data-gh="token" value="${esc(g.token)}" placeholder="github_pat_…" autocomplete="off" spellcheck="false"><button type="button" class="pw-eye" aria-label="Mostrar token">👁</button></span></label>
        </div>
        <div class="adm-actions" style="margin-top:12px"><button class="btn primary" data-gh-salvar>Salvar e testar conexão</button>${g.token ? `<button class="btn ghost" data-gh-sair>Desconectar</button>` : ""}</div>
        <small class="test-out" data-gh-out></small>
      </article>
      <article class="adm-card gh-passos">
        <div class="adm-card-top"><span class="drag">?</span><strong>Como criar o token (uma vez só)</strong></div>
        <ol>
          <li>Entre no GitHub com a conta dona do repositório e abra <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">github.com/settings/personal-access-tokens/new</a>.</li>
          <li>Em <b>Token name</b> escreva <i>Painel Francês FM</i>. Em <b>Expiration</b> escolha a validade (ex.: 1 ano).</li>
          <li>Em <b>Repository access</b> marque <b>Only select repositories</b> e escolha <b>radio-frances-fm</b>.</li>
          <li>Em <b>Permissions › Repository permissions</b>, mude <b>Contents</b> para <b>Read and write</b>. Não precisa de mais nada.</li>
          <li>Clique em <b>Generate token</b>, copie o código (começa com <code>github_pat_</code>) e cole no campo acima.</li>
        </ol>
        <p class="hint">Esse token só consegue mexer nos arquivos deste repositório. Se perder o celular ou computador, apague o token em <a href="https://github.com/settings/personal-access-tokens" target="_blank" rel="noopener">github.com/settings/personal-access-tokens</a>.</p>
      </article>`;
    olhinho(body);
    const out = $("[data-gh-out]", body);
    $("[data-gh-salvar]", body).onclick = async () => {
      const novo = {}; $$("[data-gh]", body).forEach((i) => (novo[i.dataset.gh] = i.value.trim()));
      novo.repo = novo.repo.replace(/^https?:\/\/github\.com\//, "").replace(/\.git$|\/$/g, "");
      lsSet(LS_GH, JSON.stringify(novo));
      out.className = "test-out"; out.textContent = "Testando…";
      try {
        const repo = await ghApi("");
        if (!repo.permissions || !repo.permissions.push) throw new Error("o token não tem permissão de escrita (Contents: Read and write)");
        out.className = "test-out ok"; out.textContent = `✓ Conectado a ${repo.full_name}. Agora "Salvar alterações" publica no app.`;
        $(".gh-status", body).className = "gh-status ok"; $(".gh-status", body).textContent = "✅ Conectado: Salvar alterações publica no app";
      } catch (e) {
        out.className = "test-out err";
        out.innerHTML = e.status ? "✗ " + esc(e.message) : PREVIEW
          ? `✗ A prévia do Claude bloqueou a conexão. Use o painel do app: <a href="${esc(urlAppAdmin())}" target="_blank" rel="noopener">abrir ↗</a>`
          : "✗ Sem conexão com o GitHub. Confira a internet e tente de novo.";
      }
    };
    const sair = $("[data-gh-sair]", body);
    if (sair) sair.onclick = () => { const g2 = ghCfg(); g2.token = ""; lsSet(LS_GH, JSON.stringify(g2)); abaGitHub(body); toast("Token removido deste navegador"); };
  }

  // ----- aba Aparência -----
  function abaAparencia(body) {
    const s = rascunho.site;
    const cards = Object.entries(PALETAS).map(([k, p]) => `
      <button type="button" class="pal-card ${s.paleta === k ? "on" : ""}" data-pal="${k}">
        <span class="pal-sw">${["corPrimaria", "corDestaque", "corSol", "corEscura", "corAreia"].map((c) => `<i style="background:${p[c]}"></i>`).join("")}</span>
        <strong>${esc(p.nome)}</strong><small>${esc(p.desc)}</small>
      </button>`).join("");
    const cor = (k, label) => `<label class="f"><span>${label}</span><input type="color" data-k="${k}" value="${esc(s[k] || (PALETAS[s.paleta] || PALETAS.frances)[k])}"></label>`;
    body.innerHTML = `
      <div class="adm-head"><h3>Paleta de cores</h3></div>
      <p class="hint">Escolha uma paleta pronta ou ajuste cada cor. A mudança aparece na hora; clique em <b>Salvar alterações</b> para publicar.</p>
      <div class="pal-grid">${cards}</div>
      <div class="adm-card"><div class="grid">
        ${cor("corPrimaria", "Principal")}${cor("corDestaque", "Destaque (botões e selos)")}${cor("corSol", "Detalhes")}${cor("corEscura", "Tom escuro")}${cor("corAreia", "Fundo claro")}
      </div></div>
      <div class="adm-head"><h3>Identidade</h3></div>
      <div class="adm-card"><div class="grid">
        <label class="f"><span>Nome da rede</span><input data-k="nome" value="${esc(s.nome)}"></label>
        <label class="f"><span>Slogan</span><input data-k="slogan" value="${esc(s.slogan)}"></label>
        ${campoImagem("Logo principal", s.logo, "logo")}
        ${campoImagem("Imagem de fundo (foto à direita)", s.fundo, "fundo")}
        <label class="f"><span>Instagram</span><input data-k="instagram" value="${esc(s.instagram)}"></label>
        <label class="f"><span>Canal do YouTube (usado no VEJA)</span><input data-k="youtube" value="${esc(s.youtube)}" placeholder="https://www.youtube.com/@seucanal"></label>
        <label class="f"><span>Portal de notícias</span><input data-k="portal" value="${esc(s.portal || "")}" placeholder="https://francesnews.com.br"></label>
        <label class="f"><span>Facebook</span><input data-k="facebook" value="${esc(s.facebook)}"></label>
      </div></div>`;
    $$("[data-pal]", body).forEach((b) => (b.onclick = () => {
      const p = PALETAS[b.dataset.pal]; s.paleta = b.dataset.pal; Object.keys(VARS).forEach((k) => (s[k] = p[k])); aplicarCores(s); abaAparencia(body);
    }));
    $$("[data-k]", body).forEach((i) => i.addEventListener("input", () => {
      s[i.dataset.k] = i.value.trim();
      if (i.type === "color") aplicarCores(s);
    }));
    ligarImagens(body);
  }

  // ----- aba Audiência: ao vivo + relatórios com gráficos, impressão/PDF e CSV -----
  let audSub = "vivo", audTimer = null, audPeriodo = null, graficos = [];
  const COR_SERIE = ["#2a78d6", "#eb6834", "#1baf7a", "#eda100", "#e87ba4", "#008300", "#6250d6", "#e34948"]; // ordem fixa (paleta validada)
  const NOME_PLAT = { android: "Android", iphone: "iPhone / iPad", computador: "Computador", outro: "Outros" };
  function pararAudiencia() { clearInterval(audTimer); audTimer = null; graficos.forEach((g) => g.destroy()); graficos = []; }
  function limparImpressao() { const p = $("#relatorio-print"); if (p) p.remove(); }
  const nomeRadio = (id) => { const r = (config.radios || []).find((x) => x.id === id); return r ? r.nome + (r.frequencia ? " · " + r.frequencia : "") : id; };
  const nomeCurto = (id) => { const r = (config.radios || []).find((x) => x.id === id); if (!r) return id; const f = String(r.frequencia || "").replace(/\s*FM$/i, ""); const c = String(r.cidade || r.nome || "").split(/\s+-\s+|,/)[0].replace(/^Francês FM\s*/i, ""); return [f, c].filter(Boolean).join(" ") || r.nome; };
  const corRadio = (id) => { const i = (config.radios || []).findIndex((x) => x.id === id); return COR_SERIE[(i < 0 ? 7 : i) % 8]; };
  const n0 = (v) => Number(v || 0).toLocaleString("pt-BR");
  const hojeISO = (d = new Date()) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const somaDias = (iso, n) => { const d = new Date(iso + "T12:00:00"); d.setDate(d.getDate() + n); return hojeISO(d); };
  const fmtDia = (iso) => new Date(iso + "T12:00:00").toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric" });

  function carregarChart() {
    if (window.Chart) return Promise.resolve(window.Chart);
    return new Promise((ok, ko) => { const sc = document.createElement("script"); sc.src = "https://cdnjs.cloudflare.com/ajax/libs/Chart.js/4.4.1/chart.umd.min.js"; sc.onload = () => { try { window.Chart.defaults.locale = "pt-BR"; window.Chart.defaults.font.family = "Inter, system-ui, sans-serif"; } catch (e) {} ok(window.Chart); }; sc.onerror = () => ko(new Error("Não foi possível carregar os gráficos")); document.head.appendChild(sc); });
  }

  // dados de demonstração (prévia e versão sem servidor) — sempre identificados como tal
  function demoAud(acao, de, ate) {
    const rnd = (k) => { let x = Math.sin(k * 9301 + 49297) * 233280; return x - Math.floor(x); };
    const curva = (h) => Math.max(0.05, Math.exp(-((h - 8.5) ** 2) / 6) * 0.95 + Math.exp(-((h - 17.5) ** 2) / 5) * 0.8 + 0.12);
    const ids = (config.radios || []).map((r) => r.id);
    if (acao === "agora") {
      const ag = new Date(), h = ag.getHours() + ag.getMinutes() / 60, base = Math.round(140 * curva(h));
      const serie = Array.from({ length: 60 }, (_, i) => { const t = new Date(ag - (59 - i) * 60000); const o = Math.round(140 * curva(t.getHours() + t.getMinutes() / 60) * (0.9 + rnd(t.getMinutes()) * 0.2)); return { hora: t.toTimeString().slice(0, 5), ouvintes: o, conectados: Math.round(o * 1.25) }; });
      const ouv = serie[59].ouvintes, porRadio = {}; ids.forEach((id, i) => (porRadio[id] = i === 0 ? Math.round(ouv * 0.72) : Math.round(ouv * 0.28 / Math.max(1, ids.length - 1))));
      return { demo: true, conectados: Math.round(ouv * 1.25), ouvintes: ouv, porRadio, porPlataforma: { android: Math.round(ouv * 0.62), iphone: Math.round(ouv * 0.28), computador: Math.round(ouv * 0.1) }, noApp: Math.round(ouv * 0.35), ultimos60: serie, atualizado: ag.toISOString(), base, locais: demoLocais(ouv) };
    }
    const dias = []; for (let d = de; d <= ate; d = somaDias(d, 1)) dias.push(d);
    const porDia = dias.map((d, i) => { const k = rnd(d.split("-").join("") * 1); const fim = [0, 6].includes(new Date(d + "T12:00:00").getDay()) ? 0.8 : 1; const u = Math.round((900 + k * 400) * fim); return { dia: d, ouvintesUnicos: u, sessoes: Math.round(u * 1.7), pico: Math.round((120 + k * 60) * fim), horas: Math.round(u * 0.62) }; });
    const tot = porDia.reduce((a, x) => ({ u: a.u + x.ouvintesUnicos, s: a.s + x.sessoes, h: a.h + x.horas, p: Math.max(a.p, x.pico) }), { u: 0, s: 0, h: 0, p: 0 });
    const out = { demo: true, de, ate, gerado: new Date().toISOString(),
      kpi: { ouvintesUnicos: dias.length > 1 ? Math.round(tot.u * 0.55) : tot.u, sessoes: tot.s, sessoesComAudio: Math.round(tot.s * 0.82), horasOuvidas: tot.h, mediaMinutos: 31.4, picoSimultaneo: tot.p, picoQuando: de + "T08:35:00", aberturasNoApp: Math.round(tot.s * 0.34) },
      porRadio: ids.map((id, i) => ({ radio: id, horas: Math.round(tot.h * (i === 0 ? 0.72 : 0.28 / Math.max(1, ids.length - 1))) })),
      porPlataforma: [{ plataforma: "android", aparelhos: Math.round(tot.u * 0.6) }, { plataforma: "iphone", aparelhos: Math.round(tot.u * 0.29) }, { plataforma: "computador", aparelhos: Math.round(tot.u * 0.11) }],
      picoPorHora: Array.from({ length: 24 }, (_, h) => Math.round(150 * curva(h + 0.5))) };
    if (de === ate) out.simultaneos5min = Array.from({ length: 288 }, (_, i) => { const h = i / 12; return { hora: String(Math.floor(h)).padStart(2, "0") + ":" + String((i % 12) * 5).padStart(2, "0"), ouvintes: Math.round(150 * curva(h) * (0.92 + rnd(i) * 0.16)) }; });
    else out.porDia = porDia;
    return out;
  }

  function demoRadio(j, radio) {   // demonstração: recorta a parte da rádio escolhida
    if (!radio || !j.kpi) return j;
    const ids = (config.radios || []).map((r) => r.id), f = ids.indexOf(radio) === 0 ? 0.72 : 0.28 / Math.max(1, ids.length - 1);
    const esc2 = (v) => Math.round(v * f), k = j.kpi;
    Object.assign(k, { ouvintesUnicos: esc2(k.ouvintesUnicos), sessoes: esc2(k.sessoes), sessoesComAudio: esc2(k.sessoesComAudio), horasOuvidas: esc2(k.horasOuvidas), picoSimultaneo: esc2(k.picoSimultaneo), aberturasNoApp: esc2(k.aberturasNoApp) });
    j.porPlataforma = j.porPlataforma.map((p) => ({ ...p, aparelhos: esc2(p.aparelhos) }));
    j.picoPorHora = j.picoPorHora.map(esc2);
    if (j.simultaneos5min) j.simultaneos5min = j.simultaneos5min.map((x) => ({ ...x, ouvintes: esc2(x.ouvintes) }));
    if (j.porDia) j.porDia = j.porDia.map((d) => ({ ...d, ouvintesUnicos: esc2(d.ouvintesUnicos), sessoes: esc2(d.sessoes), pico: esc2(d.pico), horas: esc2(d.horas) }));
    j.radio = radio; return j;
  }

  async function apiAud(acao, de, ate, radio = "") {
    if (PREVIEW || ESTATICO) { const j = demoRadio(demoAud(acao, de, ate), radio); if (acao !== "agora") { const g = demoGeo(de, ate, radio, { origem: "", pais: "", uf: "" }); j.geo = { total: g.total, paises: g.paises.slice(0, 15), estados: g.estados.slice(0, 15), cidades: g.cidades.slice(0, 15), origens: g.origens }; } return j; }
    const q = acao === "agora" ? "acao=agora" : `acao=relatorio&de=${de}&ate=${ate}&radio=${encodeURIComponent(radio)}`;
    const r = await fetch(API + "audiencia.php?" + q + "&t=" + Date.now(), { headers: authH(), cache: "no-store" });
    if (r.status === 401) { sessaoExpirou(); throw new Error("Sessão expirada"); }
    const j = await r.json(); if (!r.ok) throw new Error(j.erro || "Erro ao carregar"); return j;
  }

  // estilo comum dos gráficos: linhas 2 px, barras com cantos de 4 px, grade discreta, 1 eixo
  function opcoesGrafico(extra = {}) {
    return Object.assign({ responsive: true, maintainAspectRatio: false, animation: { duration: 250 }, interaction: { mode: "index", intersect: false },
      plugins: { legend: { display: false }, tooltip: { backgroundColor: "#14181f", padding: 10, cornerRadius: 8, titleFont: { weight: "700" }, displayColors: true, boxPadding: 4 } },
      scales: { x: { grid: { display: false }, ticks: { color: "#6b7180", maxRotation: 0, autoSkip: true, maxTicksLimit: 8 }, border: { color: "#d9dce4" } },
                y: { beginAtZero: true, grid: { color: "#eef0f4" }, ticks: { color: "#6b7180", precision: 0 }, border: { display: false } } } }, extra);
  }
  function grafico(canvas, cfg) { const g = new window.Chart(canvas, cfg); graficos.push(g); return g; }
  const linha = (rotulos, dados, nome, cor = COR_SERIE[0]) => ({ type: "line", data: { labels: rotulos, datasets: [{ label: nome, data: dados, borderColor: cor, backgroundColor: cor + "22", fill: true, borderWidth: 2, tension: 0.3, pointRadius: 0, pointHoverRadius: 5, pointHoverBorderWidth: 2, pointHoverBorderColor: "#fff" }] }, options: opcoesGrafico() });
  const barras = (rotulos, dados, nome, cores, horizontal) => ({ type: "bar", data: { labels: rotulos, datasets: [{ label: nome, data: dados, backgroundColor: cores, borderRadius: 4, borderSkipped: false, maxBarThickness: horizontal ? 26 : 34, categoryPercentage: 0.8, barPercentage: 0.9 }] },
    options: opcoesGrafico(horizontal ? { indexAxis: "y", interaction: { mode: "nearest", intersect: true }, scales: { x: { beginAtZero: true, grid: { color: "#eef0f4" }, ticks: { color: "#6b7180", precision: 0 }, border: { display: false } }, y: { grid: { display: false }, afterFit: (sc) => { sc.width = Math.max(sc.width, 96); }, ticks: { color: "#2b3040", font: { weight: "600" }, callback: function (v) { const t = this.getLabelForValue(v); return t.length > 18 ? t.slice(0, 17) + "…" : t; } }, border: { color: "#d9dce4" } } } } : {}) });

  async function abaAudiencia(body) {
    pararAudiencia();
    body.innerHTML = `
      <div class="adm-head"><h3>Audiência do app</h3>
        <div class="seg"><button data-sub="vivo" class="${audSub === "vivo" ? "on" : ""}">● Ao vivo</button><button data-sub="relatorio" class="${audSub === "relatorio" ? "on" : ""}">📈 Relatórios</button><button data-sub="mapa" class="${audSub === "mapa" ? "on" : ""}">🗺 Mapa</button></div></div>
      ${PREVIEW || ESTATICO ? `<p class="hint demo">🧪 <b>Dados de demonstração.</b> A medição real funciona com o app no servidor com PHP (ex.: francesfm.com.br/app): cada aparelho envia um sinal anônimo a cada 30 s.</p>` : ""}
      <div data-aud></div>`;
    $$("[data-sub]", body).forEach((b) => (b.onclick = () => { audSub = b.dataset.sub; abaAudiencia(body); }));
    const alvo = $("[data-aud]", body);
    if (audSub === "mapa") return audMapa(alvo);   // o mapa é desenhado pelo próprio app, sem biblioteca externa
    try { await carregarChart(); } catch (e) { alvo.innerHTML = `<p class="hint">${esc(e.message)}</p>`; return; }
    if (audSub === "vivo") return audVivo(alvo);
    return audRelatorio(alvo);
  }

  async function audVivo(alvo) {
    alvo.innerHTML = `
      <div class="kpis" data-k></div>
      <div class="viz-card"><div class="viz-h"><h4>Ouvintes simultâneos — últimos 60 minutos</h4><small data-upd></small></div><div class="viz-box"><canvas data-c1></canvas></div></div>
      <div class="viz-2">
        <div class="viz-card"><div class="viz-h"><h4>Ouvindo agora, por rádio</h4></div><div class="viz-box sm"><canvas data-c2></canvas></div></div>
        <div class="viz-card"><div class="viz-h"><h4>Conectados agora, por aparelho</h4></div><div class="viz-box sm"><canvas data-c3></canvas></div></div>
      </div>`;
    let g1, g2, g3;
    const pintar = async () => {
      let j; try { j = await apiAud("agora"); } catch (e) { $("[data-upd]", alvo).textContent = e.message; return; }
      const radios = Object.keys(j.porRadio || {}).sort((a, b) => (config.radios || []).findIndex((r) => r.id === a) - (config.radios || []).findIndex((r) => r.id === b));
      const plats = Object.entries(j.porPlataforma || {}).sort((a, b) => b[1] - a[1]);
      $("[data-k]", alvo).innerHTML = [
        ["Conectados agora", n0(j.conectados), "app aberto nos últimos 2 min"],
        ["Ouvindo agora", n0(j.ouvintes), "com a rádio tocando", true],
        ...radios.map((id) => [nomeRadio(id), n0(j.porRadio[id]), "ouvintes", false, corRadio(id)]),
        ["No app instalado", n0(j.noApp), "abriram pela tela inicial"],
      ].map(([t, v, d, dest, cor]) => `<div class="kpi ${dest ? "dest" : ""}">${cor ? `<i style="background:${cor}"></i>` : ""}<span>${esc(t)}</span><b>${v}</b><small>${esc(d)}</small></div>`).join("");
      $("[data-upd]", alvo).innerHTML = `<span class="pulse"></span> atualizado às ${new Date(j.atualizado).toLocaleTimeString("pt-BR")} · a cada 10 s`;
      const rot = j.ultimos60.map((x) => x.hora), dad = j.ultimos60.map((x) => x.ouvintes);
      if (!g1) g1 = grafico($("[data-c1]", alvo), linha(rot, dad, "Ouvintes")); else { g1.data.labels = rot; g1.data.datasets[0].data = dad; g1.update("none"); }
      const r2 = radios.map(nomeCurto), d2 = radios.map((id) => j.porRadio[id]), c2 = radios.map(corRadio);
      if (!g2) g2 = grafico($("[data-c2]", alvo), barras(r2, d2, "Ouvintes", c2, true)); else { g2.data.labels = r2; g2.data.datasets[0].data = d2; g2.data.datasets[0].backgroundColor = c2; g2.update("none"); }
      const r3 = plats.map(([p]) => NOME_PLAT[p] || p), d3 = plats.map(([, v]) => v);
      if (!g3) g3 = grafico($("[data-c3]", alvo), barras(r3, d3, "Conectados", COR_SERIE[0], true)); else { g3.data.labels = r3; g3.data.datasets[0].data = d3; g3.update("none"); }
    };
    await pintar();
    audTimer = setInterval(pintar, 10000);
  }

  async function audRelatorio(alvo) {
    const hoje = hojeISO();
    audPeriodo = audPeriodo || { de: hoje, ate: hoje, rotulo: "hoje", radio: "" };
    const radioSel = audPeriodo.radio || "";
    const atalho = (r, de, ate) => `<button data-p="${r}" data-de="${de}" data-ate="${ate}" class="${audPeriodo.rotulo === r ? "on" : ""}">${{ hoje: "Hoje", ontem: "Ontem", d7: "7 dias", d30: "30 dias" }[r]}</button>`;
    alvo.innerHTML = `
      <div class="rel-ctrl">
        <div class="seg">${atalho("hoje", hoje, hoje)}${atalho("ontem", somaDias(hoje, -1), somaDias(hoje, -1))}${atalho("d7", somaDias(hoje, -6), hoje)}${atalho("d30", somaDias(hoje, -29), hoje)}</div>
        <label class="f inline"><span>Rádio</span><select data-radio><option value="">Todas as rádios</option>${(config.radios || []).map((r) => `<option value="${esc(r.id)}" ${radioSel === r.id ? "selected" : ""}>${esc(nomeRadio(r.id))}</option>`).join("")}</select></label>
        <label class="f inline"><span>De</span><input type="date" data-de value="${audPeriodo.de}" max="${hoje}"></label>
        <label class="f inline"><span>Até</span><input type="date" data-ate value="${audPeriodo.ate}" max="${hoje}"></label>
        <span class="grow"></span>
        <button class="btn ghost sm" data-csv>⬇ CSV</button>
        <button class="btn primary sm" data-print>🖨 Imprimir / PDF</button>
      </div>
      <div data-rel><p class="hint">Carregando relatório…</p></div>`;
    const recarregar = () => audRelatorio(alvo);
    $$("[data-p]", alvo).forEach((b) => (b.onclick = () => { audPeriodo = { de: b.dataset.de, ate: b.dataset.ate, rotulo: b.dataset.p, radio: radioSel }; recarregar(); }));
    const mudouData = () => { const de = $("[data-de]", alvo).value, ate = $("[data-ate]", alvo).value; if (de && ate) { audPeriodo = { de: de <= ate ? de : ate, ate: de <= ate ? ate : de, rotulo: "", radio: radioSel }; recarregar(); } };
    $("[data-radio]", alvo).onchange = (e) => { audPeriodo = Object.assign({}, audPeriodo, { radio: e.target.value }); recarregar(); };
    $("[data-de]", alvo).onchange = mudouData; $("[data-ate]", alvo).onchange = mudouData;
    let j; try { j = await apiAud("relatorio", audPeriodo.de, audPeriodo.ate, radioSel); } catch (e) { $("[data-rel]", alvo).innerHTML = `<p class="hint">${esc(e.message)}</p>`; return; }
    graficos.forEach((g) => g.destroy()); graficos = [];
    const umDia = j.de === j.ate, k = j.kpi;
    const periodoTxt = (umDia ? fmtDia(j.de) : `${fmtDia(j.de)} a ${fmtDia(j.ate)}`) + (radioSel ? " · " + nomeRadio(radioSel) : " · todas as rádios");
    const corPrincipal = radioSel ? corRadio(radioSel) : COR_SERIE[0];
    const picoTxt = k.picoQuando ? new Date(k.picoQuando).toLocaleString("pt-BR", umDia ? { hour: "2-digit", minute: "2-digit" } : { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—";
    const kpis = [
      ["Ouvintes únicos", n0(k.ouvintesUnicos), "aparelhos diferentes", true],
      ["Pico simultâneo", n0(k.picoSimultaneo), "às " + picoTxt, true],
      ["Horas ouvidas", n0(k.horasOuvidas), "soma de todos os ouvintes"],
      ["Tempo médio", n0(k.mediaMinutos) + " min", "por sessão com áudio"],
      ["Sessões", n0(k.sessoes), n0(k.sessoesComAudio) + " com áudio"],
      ["Pelo app instalado", n0(k.aberturasNoApp), k.sessoes ? Math.round((k.aberturasNoApp / k.sessoes) * 100) + "% das sessões" : "—"],
    ];
    const linhasTabela = umDia
      ? j.picoPorHora.map((v, h) => [String(h).padStart(2, "0") + ":00", v])
      : j.porDia.map((d) => [fmtDia(d.dia), d.ouvintesUnicos, d.pico, d.horas, d.sessoes]);
    const cab = umDia ? ["Hora", "Pico de ouvintes simultâneos"] : ["Dia", "Ouvintes únicos", "Pico simultâneo", "Horas ouvidas", "Sessões"];
    // geografia (pelo IP) e origem do acesso, no mesmo período e rádio do relatório
    const geo = j.geo || null, temLocal = !!(geo && geo.total.sessoesLocalizadas), nums = (r) => [r.ouvintes, r.sessoes, r.horas], colsGeo = ["Ouvintes únicos", "Sessões", "Horas ouvidas"];
    const rotUF = (e) => e.nome + (e.pais !== "BR" ? " · " + e.pais : ""), rotCid = (c) => c.cidade + (c.uf && c.uf.length <= 3 ? " – " + c.uf : "") + (c.pais !== "BR" ? " · " + c.pais : "");
    const tabGeo = !geo ? [] : [
      ...(temLocal ? [{ titulo: "Países", cab: ["País", ...colsGeo], linhas: geo.paises.map((r) => [nomePais(r.pais), ...nums(r)]) },
                      { titulo: "Estados", cab: ["Estado", ...colsGeo], linhas: geo.estados.map((r) => [rotUF(r), ...nums(r)]) },
                      { titulo: "Cidades", cab: ["Cidade", ...colsGeo], linhas: geo.cidades.map((r) => [rotCid(r), ...nums(r)]) }] : []),
      { titulo: "Origem do acesso", cab: ["Origem", ...colsGeo], linhas: geo.origens.map((r) => [NOME_ORIGEM[r.origem] || r.origem, ...nums(r)]) }];
    $("[data-rel]", alvo).innerHTML = `
      <div class="rel" id="rel-atual">
        <div class="rel-tit"><h4>Relatório de audiência — ${esc(periodoTxt)}</h4>${j.demo ? `<em class="tag">demonstração</em>` : ""}</div>
        <div class="kpis">${kpis.map(([t, v, d, dest]) => `<div class="kpi ${dest ? "dest" : ""}"><span>${esc(t)}</span><b>${v}</b><small>${esc(d)}</small></div>`).join("")}</div>
        ${umDia ? `<div class="viz-card"><div class="viz-h"><h4>Ouvintes simultâneos ao longo do dia</h4><small>máximo a cada 5 min</small></div><div class="viz-box"><canvas data-g="dia"></canvas></div></div>`
                : `<div class="viz-2"><div class="viz-card"><div class="viz-h"><h4>Ouvintes únicos por dia</h4></div><div class="viz-box"><canvas data-g="unicos"></canvas></div></div>
                   <div class="viz-card"><div class="viz-h"><h4>Pico simultâneo por dia</h4></div><div class="viz-box"><canvas data-g="picos"></canvas></div></div></div>`}
        <div class="viz-2">
          <div class="viz-card"><div class="viz-h"><h4>${radioSel ? "Horas ouvidas: comparação entre as rádios" : "Horas ouvidas por rádio"}</h4></div><div class="viz-box sm"><canvas data-g="radio"></canvas></div></div>
          <div class="viz-card"><div class="viz-h"><h4>Aparelhos por plataforma</h4></div><div class="viz-box sm"><canvas data-g="plat"></canvas></div></div>
        </div>
        ${umDia ? `<div class="viz-card"><div class="viz-h"><h4>Pico de ouvintes por hora</h4></div><div class="viz-box"><canvas data-g="hora"></canvas></div></div>` : ""}
        ${geo ? `<div class="viz-h rel-sub"><h4>Onde estão os ouvintes e por onde chegam</h4><button class="btn ghost sm" data-vermapa>🗺 Abrir o mapa interativo</button></div>
        <div class="viz-2 rel-mapas" data-relmapas><div class="viz-card"><p class="hint">Desenhando os mapas…</p></div></div>
        ${temLocal ? `<div class="viz-2">
          <div class="viz-card"><div class="viz-h"><h4>Ouvintes por estado — ${geo.estados.slice(0, 10).length} maiores</h4></div><div class="viz-box sm alto"><canvas data-g="uf"></canvas></div></div>
          <div class="viz-card"><div class="viz-h"><h4>Ouvintes por cidade — ${geo.cidades.slice(0, 10).length} maiores</h4></div><div class="viz-box sm alto"><canvas data-g="cid"></canvas></div></div>
          <div class="viz-card"><div class="viz-h"><h4>Ouvintes por origem do acesso</h4></div><div class="viz-box sm alto"><canvas data-g="orig"></canvas></div></div>
        </div>` : `<p class="hint">Ainda não há acessos localizados neste período. A localização por IP vale para os acessos feitos a partir desta atualização.</p>`}` : ""}
        <details class="viz-card tabela" ${umDia ? "" : "open"}><summary>Tabela de dados</summary>
          <table><thead><tr>${cab.map((c) => `<th>${c}</th>`).join("")}</tr></thead><tbody>${linhasTabela.map((l) => `<tr>${l.map((c, i) => `<td>${i ? n0(c) : esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>
        </details>
        ${tabGeo.map((b) => `<details class="viz-card tabela geo"><summary>${b.titulo} <small>(${b.linhas.length})</small></summary>
          <table><thead><tr>${b.cab.map((c) => `<th>${c}</th>`).join("")}</tr></thead><tbody>${b.linhas.map((l) => `<tr>${l.map((c) => `<td>${typeof c === "number" ? n1(c) : esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></details>`).join("")}
      </div>`;
    const G = (n) => $(`[data-g="${n}"]`, alvo);
    if (umDia) {
      grafico(G("dia"), linha(j.simultaneos5min.map((x) => x.hora), j.simultaneos5min.map((x) => x.ouvintes), "Ouvintes simultâneos", corPrincipal));
      grafico(G("hora"), barras(j.picoPorHora.map((_, h) => String(h).padStart(2, "0") + "h"), j.picoPorHora, "Pico de ouvintes", corPrincipal));
    } else {
      const rot = j.porDia.map((d) => d.dia.slice(8, 10) + "/" + d.dia.slice(5, 7));
      grafico(G("unicos"), barras(rot, j.porDia.map((d) => d.ouvintesUnicos), "Ouvintes únicos", corPrincipal));
      grafico(G("picos"), barras(rot, j.porDia.map((d) => d.pico), "Pico simultâneo", corPrincipal));
    }
    grafico(G("radio"), barras(j.porRadio.map((r) => nomeCurto(r.radio)), j.porRadio.map((r) => r.horas), "Horas ouvidas", j.porRadio.map((r) => (!radioSel || r.radio === radioSel ? corRadio(r.radio) : "#c9cdd6")), true));
    grafico(G("plat"), barras(j.porPlataforma.map((p) => NOME_PLAT[p.plataforma] || p.plataforma), j.porPlataforma.map((p) => p.aparelhos), "Aparelhos", corPrincipal, true));

    if (geo) {
      const v = $("[data-vermapa]", alvo); if (v) v.onclick = () => { audSub = "mapa"; mapaEst.agora = false; abaAudiencia(alvo.closest(".adm-body")); };
      if (temLocal) {
        const e10 = geo.estados.slice(0, 10), c10 = geo.cidades.slice(0, 10);
        grafico(G("uf"), barras(e10.map(rotUF), e10.map((r) => r.ouvintes), "Ouvintes únicos", corPrincipal, true));
        grafico(G("cid"), barras(c10.map(rotCid), c10.map((r) => r.ouvintes), "Ouvintes únicos", corPrincipal, true));
        grafico(G("orig"), barras(geo.origens.map((r) => NOME_ORIGEM[r.origem] || r.origem), geo.origens.map((r) => r.ouvintes), "Ouvintes únicos", corPrincipal, true));
      }
    }

    // mapas do relatório (mundo e Brasil) com os dados completos do período; as tabelas passam a ter todos os locais
    let mapasHTML = "";
    if (geo) {
      Promise.all([carregarGeo(), apiGeo(j.de, j.ate, radioSel, { origem: "", pais: "", uf: "" })]).then(([base, g]) => {
        const caixaM = $("[data-relmapas]", alvo); if (!caixaM) return;
        if (!g.total || !g.total.sessoesLocalizadas) { caixaM.innerHTML = `<div class="viz-card"><p class="hint">Sem acessos localizados neste período.</p></div>`; return; }
        const mundo = mapaEstatico(base, g, "mundo"), brasil = mapaEstatico(base, g, "BR");
        mapasHTML = `<div class="rp-mapas"><figure><figcaption>Ouvintes por país</figcaption>${mundo}</figure>${brasil ? `<figure><figcaption>Brasil: ouvintes por estado e cidade</figcaption>${brasil}</figure>` : ""}</div>`;
        caixaM.innerHTML = `<div class="viz-card"><div class="viz-h"><h4>Ouvintes por país</h4><small>${n0(g.paises.length)} países</small></div>${mundo}</div>` +
          (brasil ? `<div class="viz-card"><div class="viz-h"><h4>Brasil: estados e cidades</h4><small>${n0(g.estados.filter((e) => e.pais === "BR").length)} estados · ${n0(g.cidades.filter((c) => c.pais === "BR").length)} cidades</small></div>${brasil}</div>` : "");
        // tabelas completas (todas as linhas do período)
        const blocosG = [{ titulo: "Países", cab: ["País", ...colsGeo], linhas: g.paises.map((r) => [nomePais(r.pais), ...nums(r)]) },
          { titulo: "Estados", cab: ["Estado", ...colsGeo], linhas: g.estados.map((r) => [rotUF(r), ...nums(r)]) },
          { titulo: "Cidades", cab: ["Cidade", ...colsGeo], linhas: g.cidades.map((r) => [rotCid(r), ...nums(r)]) },
          { titulo: "Origem do acesso", cab: ["Origem", ...colsGeo], linhas: g.origens.map((r) => [NOME_ORIGEM[r.origem] || r.origem, ...nums(r)]) }];
        tabGeo.splice(0, tabGeo.length, ...blocosG);
        $$("details.tabela.geo", alvo).forEach((x) => x.remove());
        $("#rel-atual", alvo).insertAdjacentHTML("beforeend", blocosG.map((b) => `<details class="viz-card tabela geo"><summary>${b.titulo} <small>(${b.linhas.length})</small></summary>
          <table><thead><tr>${b.cab.map((c) => `<th>${c}</th>`).join("")}</tr></thead><tbody>${b.linhas.map((l) => `<tr>${l.map((c) => `<td>${typeof c === "number" ? n1(c) : esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></details>`).join(""));
      }).catch(() => { const c = $("[data-relmapas]", alvo); if (c) c.innerHTML = `<div class="viz-card"><p class="hint">Não foi possível desenhar os mapas agora.</p></div>`; });
    }
    $("[data-print]", alvo).onclick = () => imprimirRelatorio(j, periodoTxt, kpis, cab, linhasTabela, { tabelas: tabGeo, mapa: mapasHTML });
    $("[data-csv]", alvo).onclick = () => {
      const csv = [["Relatório de audiência", periodoTxt], [], ["Indicador", "Valor"], ...kpis.map(([t, v]) => [t, v]), [], cab, ...linhasTabela, ...tabGeo.flatMap((b) => [[], b.cab, ...b.linhas])]
        .map((l) => l.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(";")).join("\r\n");
      const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" }));
      a.download = `audiencia_${radioSel || "todas"}_${j.de}${umDia ? "" : "_a_" + j.ate}.csv`; document.body.appendChild(a); a.click(); a.remove();
      if (PREVIEW) toast("Na prévia o download é bloqueado; no app publicado o CSV é baixado.");
    };
  }

  // versão para impressão: abre o diálogo do navegador (escolha "Salvar como PDF" para gerar o arquivo)
  function imprimirRelatorio(j, periodoTxt, kpis, cab, linhas, extra = {}) {
    const celula = (c) => (typeof c === "number" ? n1(c) : esc(c));
    const imgs = graficos.map((g) => ({ titulo: g.canvas.closest(".viz-card").querySelector("h4").textContent, src: g.toBase64Image("image/png", 1) }));
    let p = $("#relatorio-print"); if (p) p.remove();
    p = document.createElement("div"); p.id = "relatorio-print";
    p.innerHTML = `
      <header><div>${imgHTML(config.site.logo, config.site.nome, "rp-logo")}</div><div><h1>${esc(extra.titulo || "Relatório de audiência")}</h1><p>${esc(config.site.nome || "")} · ${esc(periodoTxt)}</p></div></header>
      ${j.demo ? `<p class="rp-demo">Dados de demonstração</p>` : ""}
      <section class="rp-kpis">${kpis.map(([t, v, d]) => `<div><span>${esc(t)}</span><b>${v}</b><small>${esc(d)}</small></div>`).join("")}</section>
      ${extra.mapa ? `<section class="rp-mapa">${extra.mapa}</section>` : ""}
      ${imgs.length ? `<section class="rp-graficos">${imgs.map((i) => `<figure><figcaption>${esc(i.titulo)}</figcaption><img src="${i.src}" alt="${esc(i.titulo)}"></figure>`).join("")}</section>` : ""}
      ${cab ? `<section class="rp-tabela"><h2>Dados</h2><table><thead><tr>${cab.map((c) => `<th>${c}</th>`).join("")}</tr></thead><tbody>${linhas.map((l) => `<tr>${l.map((c, i) => `<td>${i ? n0(c) : esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></section>` : ""}
      ${(extra.tabelas || []).filter((b) => b.linhas.length).map((b) => `<section class="rp-tabela"><h2>${esc(b.titulo)}</h2><table><thead><tr>${b.cab.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead><tbody>${b.linhas.map((l) => `<tr>${l.map(celula).join("</td><td>").replace(/^/, "<td>")}</td></tr>`).join("")}</tbody></table></section>`).join("")}
      <footer>Gerado em ${new Date().toLocaleString("pt-BR")} por ${esc(sessao ? sessao.nome : "")} · Medição anônima: cada aparelho é contado por um código aleatório, sem dados pessoais. A localização é aproximada (cidade do provedor de internet); o IP não é gravado.</footer>`;
    document.body.appendChild(p);   // fica oculto na tela; só aparece na impressão (removido ao fechar o painel)
    setTimeout(() => { try { window.print(); } catch (e) {} if (PREVIEW) toast("Na prévia a impressão é bloqueada; no app publicado abre o diálogo de impressão/PDF."); }, 300);
  }

  // ----- Audiência › Mapa: onde estão os ouvintes (país, estado, cidade pelo IP) e por onde chegam (origem) -----
  const NOME_ORIGEM = { instagram: "Instagram", facebook: "Facebook", whatsapp: "WhatsApp", youtube: "YouTube", tiktok: "TikTok", x: "X (Twitter)", telegram: "Telegram", busca: "Busca (Google etc.)", site: "Site da rádio", app: "App instalado", tv: "TV", direto: "Acesso direto", outro: "Outros sites" };
  const AZUIS = ["#cde2fb", "#86b6ef", "#3987e5", "#1c5cab", "#0d366b"];   // sequencial de um matiz: claro = pouco, escuro = muito
  const COR_BOLHA = "#eb6834", SEM_DADO = "#e9ecf1";
  const METRICAS = { ouvintes: "Ouvintes únicos", sessoes: "Sessões", horas: "Horas ouvidas", conectados: "Conectados agora" };
  let geoBase = null, mapaEst = { metrica: "ouvintes", origem: "", pais: "", uf: "", ufNome: "", agora: false, lista: "" };
  const nomesPais = (() => { try { return new Intl.DisplayNames(["pt-BR"], { type: "region" }); } catch (e) { return null; } })();
  const nomePais = (c) => { try { return (nomesPais && nomesPais.of(c)) || c; } catch (e) { return c; } };
  const enc = encodeURIComponent;
  const n1 = (v) => Number(v || 0).toLocaleString("pt-BR", { maximumFractionDigits: 1 });

  // projeção de Mercator em "graus": x = longitude, y cresce para o sul
  const mercY = (lat) => { const f = (Math.max(-84, Math.min(84, lat)) * Math.PI) / 180; return -(180 / Math.PI) * Math.log(Math.tan(Math.PI / 4 + f / 2)); };
  const MUNDO = [-180, mercY(84), 180, mercY(-58)];
  function prepararForma(geom) {
    const pols = geom.type === "Polygon" ? [geom.coordinates] : geom.coordinates, caixas = []; let d = "";
    for (const pol of pols) {
      let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
      pol.forEach((anel, i) => { d += "M" + anel.map(([lo, la]) => { const y = mercY(la); if (!i) { x0 = Math.min(x0, lo); x1 = Math.max(x1, lo); y0 = Math.min(y0, y); y1 = Math.max(y1, y); } return lo.toFixed(2) + " " + y.toFixed(2); }).join("L") + "Z"; });
      caixas.push({ x0, y0, x1, y1, a: (x1 - x0) * (y1 - y0) });
    }
    const amax = Math.max(...caixas.map((c) => c.a)), g = caixas.filter((c) => c.a >= amax * 0.25);   // ignora ilhas e territórios distantes ao enquadrar
    return { d, caixa: [Math.min(...g.map((c) => c.x0)), Math.min(...g.map((c) => c.y0)), Math.max(...g.map((c) => c.x1)), Math.max(...g.map((c) => c.y1))] };
  }
  async function carregarGeo() {
    if (geoBase) return geoBase;
    const [m, e] = window.RADIO_GEO ? window.RADIO_GEO : await Promise.all(["assets/geo/mundo.json", "assets/geo/estados.json"].map((u) => fetch(u).then((r) => { if (!r.ok) throw new Error("x"); return r.json(); }))).catch(() => { throw new Error("Não foi possível carregar o desenho do mapa (assets/geo/)."); });
    geoBase = { paises: m.features.map((f) => Object.assign({ id: f.properties.id }, prepararForma(f.geometry))),
                estados: e.features.map((f) => Object.assign({ pais: f.properties.pais, uf: f.properties.uf, nome: f.properties.nome }, prepararForma(f.geometry))) };
    return geoBase;
  }

  // demonstração (prévia e versão sem servidor)
  const DEMO_CIDADES = [["Maceió", "AL", "Alagoas", "BR", -9.67, -35.74, 300], ["Arapiraca", "AL", "Alagoas", "BR", -9.75, -36.66, 60], ["Marechal Deodoro", "AL", "Alagoas", "BR", -9.71, -35.9, 35], ["Rio Largo", "AL", "Alagoas", "BR", -9.48, -35.85, 25], ["Penedo", "AL", "Alagoas", "BR", -10.29, -36.59, 14],
    ["Caruaru", "PE", "Pernambuco", "BR", -8.28, -35.97, 120], ["Recife", "PE", "Pernambuco", "BR", -8.05, -34.88, 70], ["Bonito", "PE", "Pernambuco", "BR", -8.47, -35.73, 30], ["Rio Formoso", "PE", "Pernambuco", "BR", -8.66, -35.16, 22], ["Garanhuns", "PE", "Pernambuco", "BR", -8.89, -36.49, 16],
    ["Aracaju", "SE", "Sergipe", "BR", -10.91, -37.07, 18], ["João Pessoa", "PB", "Paraíba", "BR", -7.12, -34.86, 12], ["Salvador", "BA", "Bahia", "BR", -12.97, -38.5, 14], ["São Paulo", "SP", "São Paulo", "BR", -23.55, -46.63, 40], ["Rio de Janeiro", "RJ", "Rio de Janeiro", "BR", -22.91, -43.17, 18],
    ["Brasília", "DF", "Distrito Federal", "BR", -15.79, -47.88, 9], ["Belo Horizonte", "MG", "Minas Gerais", "BR", -19.92, -43.94, 7], ["Curitiba", "PR", "Paraná", "BR", -25.43, -49.27, 4],
    ["Lisboa", "11", "Lisboa", "PT", 38.72, -9.14, 9], ["Porto", "13", "Porto", "PT", 41.15, -8.61, 4], ["Orlando", "FL", "Florida", "US", 28.54, -81.38, 7], ["Boston", "MA", "Massachusetts", "US", 42.36, -71.06, 5], ["Newark", "NJ", "New Jersey", "US", 40.74, -74.17, 4],
    ["Toronto", "ON", "Ontario", "CA", 43.65, -79.38, 3], ["Londres", "ENG", "Inglaterra", "GB", 51.51, -0.13, 3], ["Paris", "IDF", "Île-de-France", "FR", 48.86, 2.35, 2], ["Tóquio", "13", "Tóquio", "JP", 35.68, 139.69, 2], ["Luanda", "LUA", "Luanda", "AO", -8.84, 13.23, 2], ["Buenos Aires", "C", "Buenos Aires", "AR", -34.6, -58.38, 2], ["Sydney", "NSW", "New South Wales", "AU", -33.87, 151.21, 1]];
  const DEMO_ORIGENS = { app: 0.34, direto: 0.2, instagram: 0.16, whatsapp: 0.1, site: 0.08, facebook: 0.05, busca: 0.04, youtube: 0.02, tv: 0.01 };
  function demoGeo(de, ate, radio, f) {
    let dias = 1; for (let d = de; d < ate; d = somaDias(d, 1)) dias++;
    const ids = (config.radios || []).map((r) => r.id), fr = !radio ? 1 : ids.indexOf(radio) === 0 ? 0.72 : 0.28 / Math.max(1, ids.length - 1);
    const k = 3 * Math.pow(dias, 0.75) * fr, linha = (peso) => { const o = Math.round(peso * k); return { ouvintes: o, sessoes: Math.round(o * 1.7), horas: Math.round(o * 6.2) / 10 }; };
    const soma = (l) => l.reduce((a, x) => ({ ouvintes: a.ouvintes + x.ouvintes, sessoes: a.sessoes + x.sessoes, horas: Math.round((a.horas + x.horas) * 10) / 10 }), { ouvintes: 0, sessoes: 0, horas: 0 });
    const agrupar = (l, chave, base) => { const m = new Map(); l.forEach((c) => { const kk = chave(c); if (!m.has(kk)) m.set(kk, { b: base(c), l: [] }); m.get(kk).l.push(c); }); return [...m.values()].map((g) => Object.assign(g.b, soma(g.l))).sort((a, b) => b.ouvintes - a.ouvintes); };
    const fo = f.origem ? DEMO_ORIGENS[f.origem] || 0 : 1;
    const todas = DEMO_CIDADES.map(([cidade, uf, nome, pais, lat, lon, peso]) => Object.assign({ pais, uf, nome, cidade, lat, lon, peso }, linha(peso * fo))).filter((c) => c.ouvintes > 0);
    const noLocal = todas.filter((c) => (!f.pais || c.pais === f.pais) && (!f.uf || c.uf === f.uf));
    const pesoLocal = DEMO_CIDADES.filter((c) => (!f.pais || c[3] === f.pais) && (!f.uf || c[1] === f.uf)).reduce((a, c) => a + c[6], 0);
    const tot = soma(noLocal);
    return { demo: true, de, ate, radio, origem: f.origem, pais: f.pais, uf: f.uf, total: Object.assign(tot, { sessoesLocalizadas: Math.round(tot.sessoes * 0.94) }),
      paises: agrupar(todas, (c) => c.pais, (c) => ({ pais: c.pais })), estados: agrupar(noLocal, (c) => c.pais + "|" + c.uf, (c) => ({ pais: c.pais, uf: c.uf, nome: c.nome })),
      cidades: noLocal.map(({ pais, uf, cidade, lat, lon, ouvintes, sessoes, horas }) => ({ pais, uf, cidade, lat, lon, ouvintes, sessoes, horas })).sort((a, b) => b.ouvintes - a.ouvintes),
      origens: Object.entries(DEMO_ORIGENS).map(([origem, p]) => Object.assign({ origem }, linha(pesoLocal * p))).filter((o) => o.ouvintes > 0) };
  }
  const demoLocais = (ouv) => DEMO_CIDADES.map(([cidade, uf, , pais, lat, lon, peso]) => { const c = Math.round((peso / 857) * ouv * 1.25); return { pais, uf, cidade, lat, lon, conectados: c, ouvintes: Math.round(c * 0.8) }; }).filter((c) => c.conectados > 0);

  async function apiGeo(de, ate, radio, f) {
    if (PREVIEW || ESTATICO) return demoGeo(de, ate, radio, f);
    const r = await fetch(API + `audiencia.php?acao=geo&de=${de}&ate=${ate}&radio=${enc(radio)}&origem=${enc(f.origem)}&pais=${enc(f.pais)}&uf=${enc(f.uf)}&t=${Date.now()}`, { headers: authH(), cache: "no-store" });
    if (r.status === 401) { sessaoExpirou(); throw new Error("Sessão expirada"); }
    const j = await r.json(); if (!r.ok) throw new Error(j.erro || "Erro ao carregar"); return j;
  }
  // "agora": monta o mesmo formato do relatório a partir de quem está conectado
  function geoDeAgora(locais, f) {
    const junta = (l, chave, base) => { const m = new Map(); l.forEach((c) => { const k = chave(c); const g = m.get(k) || m.set(k, Object.assign(base(c), { conectados: 0, ouvintes: 0 })).get(k); g.conectados += c.conectados; g.ouvintes += c.ouvintes; }); return [...m.values()].sort((a, b) => b.conectados - a.conectados); };
    const noLocal = locais.filter((c) => (!f.pais || c.pais === f.pais) && (!f.uf || c.uf === f.uf));
    return { total: noLocal.reduce((a, c) => ({ conectados: a.conectados + c.conectados, ouvintes: a.ouvintes + c.ouvintes }), { conectados: 0, ouvintes: 0 }),
      paises: junta(locais, (c) => c.pais, (c) => ({ pais: c.pais })), estados: junta(noLocal.filter((c) => c.uf), (c) => c.pais + "|" + c.uf, (c) => ({ pais: c.pais, uf: c.uf, nome: c.uf })), cidades: noLocal.filter((c) => c.cidade), origens: [] };
  }

  // zoom e arrasto do mapa (mouse, roda e pinça); a proporção da vista acompanha a caixa na tela
  function vistaMapa(svg, aoMudar) {
    let v = { x: -180, y: -150, w: 360, h: 220 }, moveu = false;
    const caixa = () => { const r = svg.getBoundingClientRect(); return { l: r.left, t: r.top, w: Math.max(1, r.width), h: Math.max(1, r.height) }; };
    const aplicar = () => { const c = caixa(); v.h = (v.w * c.h) / c.w; svg.setAttribute("viewBox", `${v.x.toFixed(3)} ${v.y.toFixed(3)} ${v.w.toFixed(3)} ${v.h.toFixed(3)}`); aoMudar(v.w / c.w); };
    const centrar = (cx, cy, w) => { const c = caixa(), wmax = Math.max(MUNDO[2] - MUNDO[0], ((MUNDO[3] - MUNDO[1]) * c.w) / c.h) * 1.04; v.w = Math.max(0.6, Math.min(wmax, w)); v.h = (v.w * c.h) / c.w;
      v.x = Math.max(MUNDO[0] - v.w * 0.5, Math.min(MUNDO[2] - v.w * 0.5, cx - v.w / 2)); v.y = Math.max(MUNDO[1] - v.h * 0.5, Math.min(MUNDO[3] - v.h * 0.5, cy - v.h / 2)); aplicar(); };
    const enquadrar = (b, margem = 0.1) => { const c = caixa(), bw = Math.max(b[2] - b[0], 0.8), bh = Math.max(b[3] - b[1], 0.8); centrar((b[0] + b[2]) / 2, (b[1] + b[3]) / 2, Math.max(bw, (bh * c.w) / c.h) * (1 + 2 * margem)); };
    const zoom = (fator, px, py) => { const c = caixa(), fx = px == null ? 0.5 : (px - c.l) / c.w, fy = py == null ? 0.5 : (py - c.t) / c.h, mx = v.x + fx * v.w, my = v.y + fy * v.h, w = v.w * fator; const h = (w * c.h) / c.w; centrar(mx - fx * w + w / 2, my - fy * h + h / 2, w); };
    svg.addEventListener("wheel", (e) => { e.preventDefault(); zoom(e.deltaY > 0 ? 1.3 : 1 / 1.3, e.clientX, e.clientY); }, { passive: false });
    const pts = new Map(); let dist0 = 0;
    const mover = (e) => {
      if (!pts.has(e.pointerId)) return; const ant = pts.get(e.pointerId), c = caixa(); pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size === 1) { const dx = e.clientX - ant.x, dy = e.clientY - ant.y; if (Math.abs(e.clientX - ant.x0) + Math.abs(e.clientY - ant.y0) > 6) moveu = true; pts.get(e.pointerId).x0 = ant.x0; pts.get(e.pointerId).y0 = ant.y0; if (moveu) centrar(v.x + v.w / 2 - (dx * v.w) / c.w, v.y + v.h / 2 - (dy * v.h) / c.h, v.w); }
      else if (pts.size === 2) { const [a, b] = [...pts.values()], d = Math.hypot(a.x - b.x, a.y - b.y); moveu = true; if (dist0 > 0 && d > 0) zoom(dist0 / d, (a.x + b.x) / 2, (a.y + b.y) / 2); dist0 = d; }
    };
    const soltar = (e) => { pts.delete(e.pointerId); dist0 = 0; if (!pts.size) { removeEventListener("pointermove", mover); removeEventListener("pointerup", soltar); removeEventListener("pointercancel", soltar); setTimeout(() => (moveu = false), 0); } };
    svg.addEventListener("pointerdown", (e) => { if (!pts.size) { moveu = false; addEventListener("pointermove", mover); addEventListener("pointerup", soltar); addEventListener("pointercancel", soltar); } pts.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY }); dist0 = 0; });
    svg.addEventListener("click", (e) => { if (moveu) { e.stopPropagation(); e.preventDefault(); } }, true);
    return { enquadrar, centrar, zoom, redesenhar: aplicar };
  }

  // Mapa estático (relatório e PDF): recorte em cores + bolhas de cidades com nomes, sem interação
  function mapaEstatico(base, d, nivel, larguraPx = 560) {
    const val = (r) => Number(r && r.ouvintes) || 0;
    let caixa, formas, serie, chave, cidades;
    if (nivel === "BR") {
      const br = base.paises.find((x) => x.id === "BR"); if (!br) return "";
      caixa = br.caixa; serie = d.estados.filter((e) => e.pais === "BR"); chave = (f) => f.uf;
      formas = base.estados.filter((e) => e.pais === "BR").map((e) => ({ k: e.uf, d: e.d }));
      cidades = d.cidades.filter((c) => c.pais === "BR");
    } else {
      caixa = [-170, mercY(78), 190, mercY(-56)]; serie = d.paises; chave = (f) => f.pais;
      formas = base.paises.map((x) => ({ k: x.id, d: x.d })); cidades = d.cidades;
    }
    const m = 0.04, w = (caixa[2] - caixa[0]) * (1 + 2 * m), h = (caixa[3] - caixa[1]) * (1 + 2 * m), x0 = caixa[0] - (caixa[2] - caixa[0]) * m, y0 = caixa[1] - (caixa[3] - caixa[1]) * m;
    const esc1 = w / larguraPx;   // unidades do mapa por pixel
    const porK = new Map(serie.map((r) => [chave(r), r])), max = Math.max(0, ...serie.map(val));
    const passo = (v) => (v > 0 && max > 0 ? Math.min(4, Math.max(0, Math.ceil(5 * Math.sqrt(v / max) - 1e-9) - 1)) : -1);
    const fundo = nivel === "BR" ? base.paises.filter((x) => x.id !== "BR").map((x) => `<path d="${x.d}" fill="#eef1f6" stroke="#fff" stroke-width="${(0.6 * esc1).toFixed(3)}"/>`).join("") : "";
    const recorte = formas.map((f) => { const r = porK.get(f.k), cor = r && val(r) > 0 ? AZUIS[passo(val(r))] : nivel === "BR" ? "#f7f9fc" : SEM_DADO;
      return `<path d="${f.d}" fill="${cor}" stroke="#fff" stroke-width="${((nivel === "BR" ? 0.9 : 0.5) * esc1).toFixed(3)}"/>`; }).join("");
    const bol = cidades.filter((c) => c.lat != null && c.lon != null && val(c) > 0).sort((a, b) => val(b) - val(a));
    const bmax = Math.max(1, ...bol.map(val)), raio = (c) => (3 + 15 * Math.sqrt(val(c) / bmax)) * esc1;
    const bolhas = bol.slice().reverse().map((c) => `<circle cx="${c.lon}" cy="${mercY(c.lat).toFixed(3)}" r="${raio(c).toFixed(3)}" fill="${COR_BOLHA}" fill-opacity=".8" stroke="#fff" stroke-width="${(1.5 * esc1).toFixed(3)}"/>`).join("");
    const postos = [], fs = 11 * esc1;
    const rotulos = bol.slice(0, nivel === "BR" ? 14 : 8).map((c) => { const x = c.lon, y = mercY(c.lat) - raio(c) - 3 * esc1, tw = (c.cidade.length * 6.4 + 6) * esc1;
      if (postos.some((q) => x - tw / 2 < q[2] && x + tw / 2 > q[0] && y - fs < q[3] && y > q[1])) return ""; postos.push([x - tw / 2, y - fs, x + tw / 2, y]);
      return `<text x="${x}" y="${y.toFixed(3)}" text-anchor="middle" font-family="Inter, system-ui, sans-serif" font-weight="700" font-size="${fs.toFixed(3)}" fill="#14181f" stroke="#fff" stroke-width="${(3 * esc1).toFixed(3)}" stroke-linejoin="round" paint-order="stroke">${esc(c.cidade)}</text>`; }).join("");
    const corte = (i) => (i === 4 ? max : max * Math.pow((i + 1) / 5, 2));
    const faixas = max > 0 ? AZUIS.map((c, i) => ({ c, de: i ? Math.floor(corte(i - 1)) + 1 : 1, ate: Math.floor(corte(i)) })).filter((f) => f.ate >= f.de) : [];
    const legenda = `<div class="mapa-leg"><span><b>${nivel === "BR" ? "Estados" : "Países"}</b> · ouvintes únicos</span><span class="lg"><i style="background:${nivel === "BR" ? "#f7f9fc" : SEM_DADO}"></i>sem acessos</span>${faixas.map((f) => `<span class="lg"><i style="background:${f.c}"></i>${f.de === f.ate ? n0(f.de) : n0(f.de) + "–" + n0(f.ate)}</span>`).join("")}<span class="lg"><i class="bo" style="background:${COR_BOLHA}"></i>cidades (tamanho = ouvintes)</span></div>`;
    return `<svg class="mapa-est" xmlns="http://www.w3.org/2000/svg" viewBox="${x0.toFixed(3)} ${y0.toFixed(3)} ${w.toFixed(3)} ${h.toFixed(3)}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Mapa: ${nivel === "BR" ? "ouvintes por estado do Brasil" : "ouvintes por país"}"><rect x="${x0}" y="${y0}" width="${w}" height="${h}" fill="#f4f7fb"/>${fundo}${recorte}${bolhas}${rotulos}</svg>${legenda}`;
  }

  async function audMapa(alvo) {
    const hoje = hojeISO(), E = mapaEst;
    audPeriodo = audPeriodo || { de: hoje, ate: hoje, rotulo: "hoje", radio: "" };
    const radioSel = audPeriodo.radio || "";
    const atalho = (r, de, ate) => `<button data-p="${r}" data-de="${de}" data-ate="${ate}" class="${!E.agora && audPeriodo.rotulo === r ? "on" : ""}">${{ hoje: "Hoje", ontem: "Ontem", d7: "7 dias", d30: "30 dias" }[r]}</button>`;
    alvo.innerHTML = `
      <div class="rel-ctrl">
        <div class="seg"><button data-agora class="${E.agora ? "on" : ""}">● Agora</button>${atalho("hoje", hoje, hoje)}${atalho("ontem", somaDias(hoje, -1), somaDias(hoje, -1))}${atalho("d7", somaDias(hoje, -6), hoje)}${atalho("d30", somaDias(hoje, -29), hoje)}</div>
        ${E.agora ? "" : `<label class="f inline"><span>Rádio</span><select data-radio><option value="">Todas as rádios</option>${(config.radios || []).map((r) => `<option value="${esc(r.id)}" ${radioSel === r.id ? "selected" : ""}>${esc(nomeRadio(r.id))}</option>`).join("")}</select></label>
        <label class="f inline"><span>Origem</span><select data-origem><option value="">Todas as origens</option>${Object.entries(NOME_ORIGEM).map(([k, n]) => `<option value="${k}" ${E.origem === k ? "selected" : ""}>${n}</option>`).join("")}</select></label>
        <label class="f inline"><span>De</span><input type="date" data-de value="${audPeriodo.de}" max="${hoje}"></label>
        <label class="f inline"><span>Até</span><input type="date" data-ate value="${audPeriodo.ate}" max="${hoje}"></label>`}
        <span class="grow"></span>
        <button class="btn ghost sm" data-csv>⬇ CSV</button>
        <button class="btn primary sm" data-print>🖨 Imprimir / PDF</button>
      </div>
      <div data-rel><p class="hint">Carregando mapa…</p></div>`;
    const recarregar = () => { pararAudiencia(); audMapa(alvo); };
    $("[data-agora]", alvo).onclick = () => { E.agora = true; recarregar(); };
    $$("[data-p]", alvo).forEach((b) => (b.onclick = () => { E.agora = false; audPeriodo = { de: b.dataset.de, ate: b.dataset.ate, rotulo: b.dataset.p, radio: radioSel }; recarregar(); }));
    if (!E.agora) {
      const mudouData = () => { const de = $("[data-de]", alvo).value, ate = $("[data-ate]", alvo).value; if (de && ate) { audPeriodo = { de: de <= ate ? de : ate, ate: de <= ate ? ate : de, rotulo: "", radio: radioSel }; recarregar(); } };
      $("[data-radio]", alvo).onchange = (e) => { audPeriodo = Object.assign({}, audPeriodo, { radio: e.target.value }); recarregar(); };
      $("[data-origem]", alvo).onchange = (e) => { E.origem = e.target.value; recarregar(); };
      $("[data-de]", alvo).onchange = mudouData; $("[data-ate]", alvo).onchange = mudouData;
    }
    const rel = $("[data-rel]", alvo);
    let base; try { base = await carregarGeo(); } catch (e) { rel.innerHTML = `<p class="hint">${esc(e.message)}</p>`; return; }
    const buscar = async () => (E.agora ? geoDeAgora((await apiAud("agora")).locais || [], E) : apiGeo(audPeriodo.de, audPeriodo.ate, radioSel, E));
    let d; try { d = await buscar(); } catch (e) { rel.innerHTML = `<p class="hint">${esc(e.message)}</p>`; return; }
    if (!rel.isConnected) return;

    const M = E.agora ? "conectados" : E.metrica, val = (r) => Number(r[M] || 0), fmt = (v) => (M === "horas" ? n1(v) : n0(v));
    const umDia = audPeriodo.de === audPeriodo.ate;
    const periodoTxt = E.agora ? "agora (últimos 2 min)" : (umDia ? fmtDia(audPeriodo.de) : `${fmtDia(audPeriodo.de)} a ${fmtDia(audPeriodo.ate)}`) + (radioSel ? " · " + nomeRadio(radioSel) : " · todas as rádios") + (E.origem ? " · origem: " + NOME_ORIGEM[E.origem] : "");
    const temEstados = (p) => base.estados.some((s) => s.pais === p);
    const nomeUF = (p, uf, nome) => { const s = base.estados.find((x) => x.pais === p && x.uf === uf); return (p === "BR" && s && s.nome) || (nome && nome !== uf ? nome : (s && s.nome) || uf); };
    const localTxt = E.pais ? nomePais(E.pais) + (E.uf ? " › " + (E.ufNome || E.uf) : "") : "Mundo", noLocalTxt = E.pais ? "em " + (E.uf ? E.ufNome || E.uf : nomePais(E.pais)) : "no mundo todo";
    const cols = E.agora ? [["conectados", "Conectados"], ["ouvintes", "Ouvindo"]] : [["ouvintes", "Ouvintes"], ["sessoes", "Sessões"], ["horas", "Horas"]];
    const listaPadrao = E.uf ? "cidades" : E.pais ? (d.estados.length ? "estados" : "cidades") : "paises";
    let lista = E.lista && (E.lista !== "origens" || !E.agora) ? E.lista : listaPadrao;
    const pctLoc = d.total.sessoes ? Math.round((d.total.sessoesLocalizadas / d.total.sessoes) * 100) : 0;
    const kpis = E.agora
      ? [["Conectados localizados", n0(d.total.conectados), localTxt, true], ["Ouvindo agora", n0(d.total.ouvintes), "com a rádio tocando", true], ["Países", n0(d.paises.length), "com alguém conectado"], ["Cidades", n0(d.cidades.length), noLocalTxt]]
      : [["Ouvintes únicos", n0(d.total.ouvintes), localTxt, true], ["Países", n0(d.paises.length), "com ouvintes no período", true], [E.pais ? "Estados" : "Estados / regiões", n0(d.estados.length), noLocalTxt], ["Cidades", n0(d.cidades.length) + (d.cidades.length >= 500 ? "+" : ""), noLocalTxt], ["Horas ouvidas", n1(d.total.horas), noLocalTxt], ["Sessões localizadas", pctLoc + "%", n0(d.total.sessoesLocalizadas) + " de " + n0(d.total.sessoes)]];

    rel.innerHTML = `
      <div class="rel">
        <div class="rel-tit"><h4>Mapa da audiência — ${esc(periodoTxt)}</h4>${d.demo || ((PREVIEW || ESTATICO) && E.agora) ? `<em class="tag">demonstração</em>` : ""}</div>
        <div class="kpis">${kpis.map(([t, v, s, dest]) => `<div class="kpi ${dest ? "dest" : ""}"><span>${esc(t)}</span><b>${v}</b><small>${esc(s)}</small></div>`).join("")}</div>
        <div class="mapa-grid">
          <div class="viz-card mapa-card">
            <div class="viz-h"><nav class="mapa-trilha"><button data-ir="mundo" ${E.pais ? "" : "disabled"}>🌍 Mundo</button>${E.pais ? `<span>›</span><button data-ir="pais" ${E.uf ? "" : "disabled"}>${esc(nomePais(E.pais))}</button>` : ""}${E.uf ? `<span>›</span><button disabled>${esc(E.ufNome || E.uf)}</button>` : ""}</nav>
              ${E.agora ? `<small><span class="pulse"></span> <span data-upd>ao vivo · a cada 10 s</span></small>` : `<div class="seg sm">${["ouvintes", "sessoes", "horas"].map((m) => `<button data-m="${m}" class="${M === m ? "on" : ""}">${{ ouvintes: "Ouvintes", sessoes: "Sessões", horas: "Horas" }[m]}</button>`).join("")}</div>`}</div>
            <div class="mapa-box"><svg class="mapa" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Mapa da audiência: ${esc(localTxt)}"><rect class="m-fundo" x="-400" y="-400" width="800" height="800" fill="#f4f7fb"/><g data-c="paises"></g><g data-c="estados"></g><g data-c="bolhas"></g><g data-c="rotulos"></g></svg>
              <div class="mapa-zoom"><button data-z="in" title="Aproximar" aria-label="Aproximar">+</button><button data-z="out" title="Afastar" aria-label="Afastar">−</button><button data-z="reset" title="Enquadrar" aria-label="Enquadrar">⤢</button></div>
              <div class="mapa-tip" hidden></div></div>
            <div class="mapa-leg" data-leg></div>
          </div>
          <div class="viz-card mapa-lista">
            <div class="seg sm" data-abas></div>
            <div class="mapa-rol" data-rol></div>
          </div>
        </div>
        ${!E.agora && !d.total.sessoesLocalizadas ? `<p class="hint">Ainda não há acessos localizados neste recorte. A localização por IP vale para os acessos feitos a partir desta atualização, com o app no servidor com PHP.</p>` : ""}
        <p class="hint">A localização vem do IP da conexão: indica a cidade aproximada do provedor de internet (em rede móvel ou VPN pode apontar outra cidade). O IP não é gravado.</p>
      </div>`;

    const svg = $("svg.mapa", rel), tip = $(".mapa-tip", rel), G = (n) => $(`[data-c="${n}"]`, svg), dicas = new Map();
    const ir = (pais, uf = "", ufNome = "") => { E.pais = pais; E.uf = uf; E.ufNome = ufNome; E.lista = ""; recarregar(); };
    let bolhas = [], escalaAtual = 1;
    const aoMudar = (s) => { escalaAtual = s;
      $$("circle", G("bolhas")).forEach((c) => c.setAttribute("r", (c.dataset.r * s).toFixed(3)));
      const postos = [];   // rótulos em ordem de tamanho; o que bater em outro já colocado fica só na dica e na lista
      $$("text", G("rotulos")).forEach((t) => { const x = Number(t.getAttribute("x")), y = Number(t.dataset.y) - (Number(t.dataset.r) + 4) * s, w = (t.textContent.length * 6.6 + 6) * s, h = 14 * s;
        t.setAttribute("font-size", (11 * s).toFixed(3)); t.setAttribute("stroke-width", (3 * s).toFixed(3)); t.setAttribute("y", y.toFixed(3));
        const bate = postos.some((q) => x - w / 2 < q[2] && x + w / 2 > q[0] && y - h < q[3] && y > q[1]);
        t.style.display = bate ? "none" : ""; if (!bate) postos.push([x - w / 2, y - h, x + w / 2, y]); }); };
    const vista = vistaMapa(svg, aoMudar);

    function pintar() {
      dicas.clear();
      const linhasDica = (r) => cols.map(([k, n]) => `<span>${n}</span><b>${k === "horas" ? n1(r[k]) : n0(r[k])}</b>`).join("");
      const dica = (k, titulo, r, extra = "") => dicas.set(k, `<strong>${esc(titulo)}</strong>${r ? `<div>${linhasDica(r)}</div>` : `<em>sem acessos${E.agora ? " agora" : " no período"}</em>`}${extra}`);
      // recorte em cores: países no mundo; estados dentro do país
      const nivelEstados = E.pais && temEstados(E.pais);
      const serie = nivelEstados ? d.estados.filter((s) => s.pais === E.pais) : d.paises;
      const max = Math.max(0, ...serie.map(val)), passo = (v) => (v > 0 && max > 0 ? Math.min(4, Math.max(0, Math.ceil(5 * Math.sqrt(v / max) - 1e-9) - 1)) : -1);
      const porPais = new Map(d.paises.map((p) => [p.pais, p])), porUF = new Map(d.estados.filter((s) => s.pais === E.pais).map((s) => [s.uf, s]));
      G("paises").innerHTML = base.paises.map((p) => { const r = porPais.get(p.id), sel = E.pais === p.id; dica("p:" + p.id, nomePais(p.id), r, sel ? "" : `<small>toque para abrir o país</small>`);
        const cor = E.pais ? (sel ? "#f7f9fc" : SEM_DADO) : r && val(r) > 0 ? AZUIS[passo(val(r))] : SEM_DADO;
        return `<path d="${p.d}" data-k="p:${p.id}" data-pais="${p.id}" fill="${cor}" stroke="${sel ? "#8a90a0" : "#ffffff"}" stroke-width="${sel ? 1.2 : 0.6}" vector-effect="non-scaling-stroke" class="${sel ? "sel" : ""}"${E.pais && !sel ? ' opacity=".75"' : ""}/>`; }).join("");
      G("estados").innerHTML = !nivelEstados ? "" : base.estados.filter((s) => s.pais === E.pais).map((s) => { const r = porUF.get(s.uf), sel = E.uf === s.uf; dica("e:" + s.uf, s.nome + " (" + s.uf + ")", r, sel ? "" : `<small>toque para abrir o estado</small>`);
        const cor = E.uf && !sel ? "#eef1f6" : r && val(r) > 0 ? AZUIS[E.uf ? 0 : passo(val(r))] : "#f7f9fc";
        return `<path d="${s.d}" data-k="e:${s.uf}" data-uf="${esc(s.uf)}" data-nome="${esc(s.nome)}" fill="${cor}" stroke="${sel ? "#14181f" : "#ffffff"}" stroke-width="${sel ? 1.8 : 0.8}" vector-effect="non-scaling-stroke"/>`; }).join("");
      // cidades: bolhas com área proporcional
      bolhas = d.cidades.filter((c) => c.lat != null && c.lon != null && val(c) > 0).sort((a, b) => val(b) - val(a));
      const bmax = Math.max(1, ...bolhas.map(val));
      G("bolhas").innerHTML = bolhas.slice().reverse().map((c, i) => { const k = "c:" + i; dica(k, c.cidade + (c.uf && c.uf.length <= 3 ? " – " + c.uf : "") + (E.pais ? "" : ", " + nomePais(c.pais)), c);
        return `<circle cx="${c.lon}" cy="${mercY(c.lat).toFixed(3)}" data-r="${(3.5 + 18 * Math.sqrt(val(c) / bmax)).toFixed(1)}" r="1" data-k="${k}" data-pais="${c.pais}" data-uf="${esc(c.uf || "")}" fill="${COR_BOLHA}" fill-opacity=".78" stroke="#ffffff" stroke-width="2" vector-effect="non-scaling-stroke"${E.agora ? ' class="vivo"' : ""}/>`; }).join("");
      G("rotulos").innerHTML = bolhas.slice(0, E.pais ? 14 : 6).map((c) => `<text x="${c.lon}" y="0" data-y="${mercY(c.lat).toFixed(3)}" data-r="${(3.5 + 18 * Math.sqrt(val(c) / bmax)).toFixed(1)}" text-anchor="middle" font-family="Inter, system-ui, sans-serif" font-weight="700" fill="#14181f" stroke="#ffffff" stroke-linejoin="round" paint-order="stroke" pointer-events="none">${esc(c.cidade)}</text>`).join("");
      // legenda
      const corte = (i) => (i === 4 ? max : max * Math.pow((i + 1) / 5, 2)), inteiro = M !== "horas";   // mesmas faixas usadas para pintar
      const faixas = max > 0 ? AZUIS.map((c, i) => (inteiro ? { c, de: i ? Math.floor(corte(i - 1)) + 1 : 1, ate: Math.floor(corte(i)) } : { c, de: i ? corte(i - 1) : 0, ate: corte(i) })).filter((f) => (inteiro ? f.ate >= f.de : f.ate > 0)) : [];
      const semRecorte = !!E.uf || (E.pais && !nivelEstados);   // dentro de um estado (ou país sem divisão no mapa) só as cidades variam
      $("[data-leg]", rel).innerHTML = (semRecorte ? "" : `<span><b>${nivelEstados ? "Estados" : "Países"}</b> · ${esc(METRICAS[M].toLowerCase())}</span>
        <span class="lg"><i style="background:${nivelEstados ? "#f7f9fc" : SEM_DADO}"></i>sem acessos</span>${faixas.map((f) => `<span class="lg"><i style="background:${f.c}"></i>${f.de === f.ate ? fmt(f.de) : fmt(f.de) + "–" + fmt(f.ate)}</span>`).join("")}`) + `
        <span class="lg"><i class="bo" style="background:${COR_BOLHA}"></i>cidades (tamanho = ${esc(METRICAS[M].toLowerCase())})</span>`;
      // lista ao lado
      const tabelas = { paises: ["Países", d.paises, (r) => nomePais(r.pais)], estados: ["Estados", d.estados, (r) => nomeUF(r.pais, r.uf, r.nome) + (E.pais ? "" : " · " + r.pais)], cidades: ["Cidades", d.cidades, (r) => r.cidade + (r.uf && r.uf.length <= 3 ? " – " + r.uf : "") + (E.pais ? "" : " · " + r.pais)] };
      if (!E.agora) tabelas.origens = ["Origem", d.origens, (r) => NOME_ORIGEM[r.origem] || r.origem];
      $("[data-abas]", rel).innerHTML = Object.entries(tabelas).map(([k, [n, l]]) => `<button data-l="${k}" class="${lista === k ? "on" : ""}">${n} <small>${l.length}</small></button>`).join("");
      const [, linhas, nome] = tabelas[lista] || tabelas.paises, lmax = Math.max(1, ...linhas.map(val)), soma = linhas.reduce((a, r) => a + val(r), 0);
      $("[data-rol]", rel).innerHTML = !linhas.length ? `<p class="hint">Sem dados neste recorte.</p>` : `<table><thead><tr><th>${tabelas[lista][0]}</th>${cols.map(([k, n]) => `<th class="${k === M ? "on" : ""}">${n}</th>`).join("")}<th>%</th></tr></thead><tbody>${linhas.slice(0, 200).map((r, i) =>
        `<tr data-i="${i}" tabindex="0"><td><span class="barra" style="width:${Math.max(2, (val(r) / lmax) * 100).toFixed(1)}%"></span><span class="nm">${esc(nome(r))}</span></td>${cols.map(([k]) => `<td>${k === "horas" ? n1(r[k]) : n0(r[k])}</td>`).join("")}<td>${soma ? Math.round((val(r) / soma) * 100) : 0}%</td></tr>`).join("")}</tbody></table>`;
      $$("[data-l]", rel).forEach((b) => (b.onclick = () => { lista = E.lista = b.dataset.l; pintar(); vista.redesenhar(); }));
      $$("[data-rol] tr[data-i]", rel).forEach((tr) => { const r = linhas[tr.dataset.i]; const abrir = () => {
          if (lista === "paises") ir(r.pais); else if (lista === "estados") ir(r.pais, r.uf, nomeUF(r.pais, r.uf, r.nome));
          else if (lista === "cidades" && r.lat != null) vista.centrar(r.lon, mercY(r.lat), 4);
          else if (lista === "origens") { E.origem = E.origem === r.origem ? "" : r.origem; recarregar(); } };
        tr.onclick = abrir; tr.onkeydown = (e) => { if (e.key === "Enter") abrir(); }; });
    }
    function enquadrar() {
      const pts = bolhas.filter((c) => (!E.pais || c.pais === E.pais)), caixaPts = () => [Math.min(...pts.map((c) => c.lon)) - 0.4, Math.min(...pts.map((c) => mercY(c.lat))) - 0.4, Math.max(...pts.map((c) => c.lon)) + 0.4, Math.max(...pts.map((c) => mercY(c.lat))) + 0.4];
      if (E.uf) { const s = base.estados.find((x) => x.pais === E.pais && x.uf === E.uf); if (s) return vista.enquadrar(s.caixa, 0.12); if (pts.length) return vista.enquadrar(caixaPts(), 0.35); }
      if (E.pais) { const p = base.paises.find((x) => x.id === E.pais); if (p) return vista.enquadrar(p.caixa, 0.06); if (pts.length) return vista.enquadrar(caixaPts(), 0.35); }
      const c = svg.getBoundingClientRect(), topo = mercY(78);   // mundo: ocupa a altura e corta no máximo um pouco do Pacífico
      vista.centrar(8, (topo + MUNDO[3]) / 2, Math.max((MUNDO[2] - MUNDO[0]) * 0.8, ((MUNDO[3] - topo) * c.width) / Math.max(1, c.height)));
    }
    pintar(); enquadrar();

    // interação: dica ao passar, toque abre o recorte
    const mostrarDica = (e) => { const el = e.target.closest("[data-k]"); if (!el || !dicas.has(el.dataset.k)) { tip.hidden = true; return; }
      tip.innerHTML = dicas.get(el.dataset.k); tip.hidden = false; const b = $(".mapa-box", rel).getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top;
      tip.style.left = Math.max(4, Math.min(b.width - tip.offsetWidth - 4, x + 14)) + "px"; tip.style.top = Math.max(4, y - tip.offsetHeight - 12 < 4 ? y + 16 : y - tip.offsetHeight - 12) + "px"; };
    svg.addEventListener("pointermove", mostrarDica); svg.addEventListener("pointerdown", mostrarDica); svg.addEventListener("pointerleave", () => (tip.hidden = true));
    svg.addEventListener("click", (e) => { const el = e.target.closest("[data-k]"); if (!el) return; const k = el.dataset.k;
      if (k[0] === "e") { if (E.uf !== el.dataset.uf) ir(E.pais, el.dataset.uf, el.dataset.nome); }
      else if (k[0] === "c") { if (!E.pais || E.pais !== el.dataset.pais) ir(el.dataset.pais); else if (el.dataset.uf && E.uf !== el.dataset.uf) ir(E.pais, el.dataset.uf, nomeUF(E.pais, el.dataset.uf, "")); }
      else if (k[0] === "p" && E.pais !== el.dataset.pais) ir(el.dataset.pais); });
    $$("[data-z]", rel).forEach((b) => (b.onclick = () => (b.dataset.z === "reset" ? enquadrar() : vista.zoom(b.dataset.z === "in" ? 1 / 1.6 : 1.6))));
    $$("[data-ir]", rel).forEach((b) => (b.onclick = () => (b.dataset.ir === "mundo" ? ir("") : ir(E.pais))));
    $$("[data-m]", rel).forEach((b) => (b.onclick = () => { E.metrica = b.dataset.m; recarregar(); }));
    const aoRedimensionar = () => { if (!svg.isConnected) { removeEventListener("resize", aoRedimensionar); return; } vista.redesenhar(); };
    addEventListener("resize", aoRedimensionar);
    if (E.agora) audTimer = setInterval(async () => { if (!svg.isConnected) return; try { d = await buscar(); pintar(); vista.redesenhar(); const u = $("[data-upd]", rel); if (u) u.textContent = "atualizado às " + new Date().toLocaleTimeString("pt-BR") + " · a cada 10 s"; } catch (e) {} }, 10000);

    // exportação: as quatro tabelas do recorte
    const blocos = () => [["Países", d.paises, (r) => [nomePais(r.pais), r.pais]], ["Estados", d.estados, (r) => [nomeUF(r.pais, r.uf, r.nome), r.pais]], ["Cidades", d.cidades, (r) => [r.cidade, [r.uf, r.pais].filter(Boolean).join(" / ")]], ...(E.agora ? [] : [["Origem do acesso", d.origens, (r) => [NOME_ORIGEM[r.origem] || r.origem, ""]]])]
      .map(([t, l, f]) => ({ titulo: t, cab: [t, t === "Países" ? "Código" : t === "Estados" ? "País" : t === "Cidades" ? "Estado / país" : "", ...cols.map(([, n]) => n)], linhas: l.map((r) => [...f(r), ...cols.map(([k]) => r[k])]) }));
    $("[data-csv]", alvo).onclick = () => {
      const csv = [["Mapa da audiência", periodoTxt], ["Recorte", localTxt], [], ["Indicador", "Valor"], ...kpis.map(([t, v]) => [t, v]), ...blocos().flatMap((b) => [[], b.cab, ...b.linhas])]
        .map((l) => l.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(";")).join("\r\n");
      const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" }));
      a.download = `audiencia_mapa_${(E.pais || "mundo").toLowerCase()}${E.uf ? "_" + E.uf.toLowerCase().replace(/[^a-z0-9]+/g, "-") : ""}_${E.agora ? "agora" : audPeriodo.de + (umDia ? "" : "_a_" + audPeriodo.ate)}.csv`; document.body.appendChild(a); a.click(); a.remove();
      if (PREVIEW) toast("Na prévia o download é bloqueado; no app publicado o CSV é baixado.");
    };
    $("[data-print]", alvo).onclick = () => {
      const copia = svg.cloneNode(true); copia.removeAttribute("class"); copia.setAttribute("preserveAspectRatio", "xMidYMid meet");
      imprimirRelatorio({ demo: d.demo }, periodoTxt + " · " + localTxt, kpis, null, null,
        { titulo: "Mapa da audiência", mapa: copia.outerHTML + `<div class="mapa-leg">${$("[data-leg]", rel).innerHTML}</div>`, tabelas: blocos().map((b) => Object.assign(b, { linhas: b.linhas.slice(0, 40) })) });
    };
  }

  // ----- aba Usuários (só administradores) -----
  async function apiUsuarios(dados) {
    if (PREVIEW || ESTATICO) {
      let l = await usuariosPrevia();
      if (dados.acao === "salvar") {
        const login = String(dados.usuario || "").trim().toLowerCase();
        if (!/^[a-z0-9._-]{3,30}$/.test(login)) return { erro: "Usuário inválido: use 3 a 30 letras minúsculas, números, ponto, hífen ou _." };
        const ex = l.find((u) => u.usuario === login);
        if (dados.novo && ex) return { erro: "Já existe um usuário com esse nome." };
        if (dados.novo && (dados.senha || "").length < 8) return { erro: "Defina uma senha com pelo menos 8 caracteres." };
        if (dados.senha && dados.senha.length < 8) return { erro: "A senha precisa ter pelo menos 8 caracteres." };
        const u = ex || { usuario: login, ultimoAcesso: null };
        u.nome = (dados.nome || login).slice(0, 60); u.papel = dados.papel;
        if (dados.senha) await definirSenha(u, dados.senha);
        if (!ex) l.push(u);
        if (!l.some((x) => x.papel === "admin")) return { erro: "É preciso manter pelo menos um administrador." };
      }
      if (dados.acao === "excluir") {
        if (dados.usuario === sessao.usuario) return { erro: "Você não pode excluir o próprio usuário." };
        l = l.filter((u) => u.usuario !== dados.usuario);
        if (!l.some((x) => x.papel === "admin")) return { erro: "É preciso manter pelo menos um administrador." };
      }
      if (dados.acao === "salvar" || dados.acao === "excluir") { const er = await guardarUsuarios(l); if (er) return { erro: er }; }
      return { usuarios: l.map((u) => ({ usuario: u.usuario, nome: u.nome, papel: u.papel, papelNome: PAPEIS[u.papel], ultimoAcesso: u.ultimoAcesso })), papeis: PAPEIS };
    }
    try {
      const r = await fetch(API + "usuarios.php", { method: "POST", headers: authH({ "Content-Type": "application/json" }), body: JSON.stringify(dados) });
      if (r.status === 401) { sessaoExpirou(); return { erro: "Sessão expirada." }; }
      const j = await r.json(); return r.ok ? j : { erro: j.erro || "Erro" };
    } catch (e) { return { erro: "Servidor indisponível." }; }
  }

  async function abaUsuarios(body, editar = null) {
    body.innerHTML = `<p class="hint">Carregando usuários…</p>`;
    const j = await apiUsuarios({ acao: "listar" });
    if (j.erro) { body.innerHTML = `<p class="hint">${esc(j.erro)}</p>`; return; }
    const fmt = (d) => d ? new Date(d).toLocaleString("pt-BR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "nunca entrou";
    const form = (u) => `
      <form class="adm-card user-form" data-form>
        <div class="adm-card-top"><span class="drag">${u ? "✎" : "+"}</span><strong>${u ? "Editar " + esc(u.nome) : "Novo usuário"}</strong></div>
        <div class="grid">
          <label class="f"><span>Nome</span><input name="nome" value="${esc(u ? u.nome : "")}" placeholder="Ex.: Maria Souza" required maxlength="60"></label>
          <label class="f"><span>Usuário (login)</span><input name="usuario" value="${esc(u ? u.usuario : "")}" ${u ? "readonly" : ""} placeholder="ex.: maria" autocapitalize="none" spellcheck="false" pattern="[a-z0-9._\-]{3,30}" required></label>
          <label class="f"><span>Nível de acesso</span><select name="papel">${Object.entries(PAPEIS).map(([k, v]) => `<option value="${k}" ${u && u.papel === k ? "selected" : !u && k === "editor" ? "selected" : ""}>${v}</option>`).join("")}</select></label>
          <label class="f"><span>${u ? "Nova senha (deixe vazio para manter)" : "Senha"}</span><span class="pw"><input type="password" name="senha" minlength="8" autocomplete="new-password" ${u ? "" : "required"} placeholder="mínimo 8 caracteres"><button type="button" class="pw-eye" aria-label="Mostrar senha">👁</button></span></label>
        </div>
        <p class="hint" style="margin:10px 0 0"><b>Administrador:</b> tudo, inclusive usuários e conexão do Instagram. <b>Editor:</b> rádios, notícias, WhatsApp e aparência.</p>
        <div class="adm-actions" style="margin-top:10px"><button class="btn primary sm">${u ? "Salvar usuário" : "Criar usuário"}</button>${u ? `<button type="button" class="btn ghost sm" data-cancel>Cancelar</button>` : ""}</div>
        <small class="test-out" data-out></small>
      </form>`;
    body.innerHTML = `
      <div class="adm-head"><h3>Usuários do painel</h3><small style="color:#6b7180">${j.usuarios.length} cadastrado(s)</small></div>
      <div class="adm-list users">
        ${j.usuarios.map((u) => `
          <article class="adm-card user-row" data-u="${esc(u.usuario)}">
            <span class="av">${esc(iniciais(u.nome))}</span>
            <div class="user-info"><strong>${esc(u.nome)} ${u.usuario === sessao.usuario ? `<em class="tag">você</em>` : ""}</strong><small>@${esc(u.usuario)} · último acesso: ${esc(fmt(u.ultimoAcesso))}</small></div>
            <span class="role ${u.papel}">${esc(u.papelNome || PAPEIS[u.papel])}</span>
            <button class="icon" data-edit title="Editar">✎</button>
            <button class="icon danger" data-del title="Excluir" ${u.usuario === sessao.usuario ? "disabled" : ""}>🗑</button>
          </article>`).join("")}
      </div>
      ${form(editar ? j.usuarios.find((u) => u.usuario === editar) : null)}`;
    olhinho(body);
    $$("[data-edit]", body).forEach((b) => (b.onclick = () => abaUsuarios(body, b.closest("[data-u]").dataset.u)));
    $$("[data-del]", body).forEach((b) => (b.onclick = async () => {
      const row = b.closest("[data-u]");
      if (!row.dataset.confirm) { row.dataset.confirm = 1; toast("Clique na lixeira de novo para excluir @" + row.dataset.u); setTimeout(() => delete row.dataset.confirm, 3000); return; }
      const r = await apiUsuarios({ acao: "excluir", usuario: row.dataset.u });
      if (r.erro) return toast(r.erro, "err");
      toast("Usuário excluído", "ok"); abaUsuarios(body);
    }));
    const c = $("[data-cancel]", body); if (c) c.onclick = () => abaUsuarios(body);
    $("[data-form]", body).onsubmit = async (e) => {
      e.preventDefault();
      const f = e.target, out = $("[data-out]", f);
      const dados = { acao: "salvar", novo: !editar, nome: f.nome.value.trim(), usuario: f.usuario.value.trim().toLowerCase(), papel: f.papel.value, senha: f.senha.value };
      if (editar === sessao.usuario && dados.papel !== "admin") { out.textContent = "Você não pode tirar o seu próprio acesso de administrador."; out.className = "test-out err"; return; }
      const r = await apiUsuarios(dados);
      if (r.erro) { out.textContent = r.erro; out.className = "test-out err"; return; }
      toast(editar ? "Usuário atualizado" : `Usuário @${dados.usuario} criado`, "ok");
      if (editar === sessao.usuario) { sessao.nome = dados.nome; guardarSessao(); }
      abaUsuarios(body);
    };
  }

  // ----- aba Minha senha -----
  function abaConta(body) {
    body.innerHTML = `
      <div class="adm-head"><h3>Minha conta</h3></div>
      <div class="adm-card user-row me"><span class="av">${esc(iniciais(sessao.nome))}</span><div class="user-info"><strong>${esc(sessao.nome)}</strong><small>@${esc(sessao.usuario)}</small></div><span class="role ${sessao.papel}">${esc(sessao.papelNome || PAPEIS[sessao.papel])}</span></div>
      <form class="adm-card" id="f-senha" style="margin-top:12px">
        <div class="adm-card-top"><span class="drag">🔒</span><strong>Trocar minha senha</strong></div>
        <div class="grid">
          <label class="f"><span>Senha atual</span><span class="pw"><input type="password" id="s0" autocomplete="current-password" required><button type="button" class="pw-eye" aria-label="Mostrar senha">👁</button></span></label>
          <label class="f"><span>Nova senha</span><span class="pw"><input type="password" id="s1" minlength="8" autocomplete="new-password" required placeholder="mínimo 8 caracteres"><button type="button" class="pw-eye" aria-label="Mostrar senha">👁</button></span></label>
          <label class="f"><span>Repita a nova senha</span><span class="pw"><input type="password" id="s2" minlength="8" autocomplete="new-password" required><button type="button" class="pw-eye" aria-label="Mostrar senha">👁</button></span></label>
        </div>
        <div class="adm-actions" style="margin-top:10px"><button class="btn primary">Trocar senha</button></div>
        <small class="test-out" data-out></small>
      </form>`;
    olhinho(body);
    $("#f-senha", body).onsubmit = async (e) => {
      e.preventDefault();
      const out = $("[data-out]", body), atual = $("#s0", body).value, a = $("#s1", body).value, b = $("#s2", body).value;
      const erro = (m) => { out.textContent = m; out.className = "test-out err"; };
      if (a !== b) return erro("As novas senhas não conferem.");
      if (a.length < 8) return erro("A nova senha precisa ter pelo menos 8 caracteres.");
      if (PREVIEW || ESTATICO) {
        const l = await usuariosPrevia(), u = l.find((x) => x.usuario === sessao.usuario);
        if (!u || !(await senhaConfere(u, atual))) return erro("Senha atual incorreta.");
        await definirSenha(u, a);
        const er = await guardarUsuarios(l); if (er) return erro(er);
      } else {
        try {
          const r = await fetch(API + "auth.php", { method: "POST", headers: authH({ "Content-Type": "application/json" }), body: JSON.stringify({ acao: "trocarSenha", atual, nova: a }) });
          if (r.status === 401) return sessaoExpirou();
          const j = await r.json(); if (!r.ok) return erro(j.erro || "Não foi possível trocar a senha.");
        } catch (er) { return erro("Servidor indisponível."); }
      }
      e.target.reset(); out.textContent = ESTATICO && !PREVIEW ? "✓ Senha alterada em todos os aparelhos (vale em 1 a 2 minutos)." : "✓ Senha alterada."; out.className = "test-out ok"; toast("Senha alterada", "ok");
    };
  }

  // ----- salvar / exportar / importar -----
  async function salvar() {
    rascunho.radios.forEach((r) => (r.id = r.id || uid()));
    rascunho.radios.forEach((r) => { if (Array.isArray(r.programas)) r.programas.sort((a, b) => (minutos(a.inicio) ?? 9999) - (minutos(b.inicio) ?? 9999)); });   // programação em ordem de horário
    if (PREVIEW) {
      lsSet(LS_CFG, JSON.stringify(rascunho));
      aplicarNovaConfig();
      if (!ghPronto()) { toast("Salvo neste navegador (prévia). Para publicar no app, conecte o GitHub na aba 🔗 Publicar no GitHub."); return; }
      try { await publicarNoGitHub(rascunho); toast("Publicado no GitHub. O app atualiza para todos em cerca de 1 minuto.", "ok"); }
      catch (e) { toast(e.status ? "Não publicou: " + e.message : "Salvo aqui, mas esta prévia do Claude bloqueia o envio ao GitHub. Publique pelo painel do app (endereço do app + #admin).", "err"); }
      return;
    }
    if (ESTATICO) {   // GitHub Pages (sem servidor PHP): publica gravando no repositório
      if (!ghPronto()) { toast("Para publicar, conecte o GitHub na aba 🔗 Publicar no GitHub", "err"); return; }
      const bt = $("[data-act=save]"); const txt = bt ? bt.textContent : ""; if (bt) { bt.disabled = true; bt.textContent = "Publicando…"; }
      try {
        await publicarNoGitHub(rascunho);
        aplicarNovaConfig(); toast("Publicado no GitHub. O app atualiza para todos em cerca de 1 minuto.", "ok");
      } catch (e) { toast("Não publicou: " + e.message, "err"); }
      if (bt) { bt.disabled = false; bt.textContent = txt; }
      return;
    }
    try {
      const r = await fetch(API + "config.php", { method: "POST", headers: authH({ "Content-Type": "application/json" }), body: JSON.stringify(rascunho) });
      if (r.status === 401) return sessaoExpirou();
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).erro || "Erro ao salvar");
      aplicarNovaConfig(); toast("Alterações publicadas para todos os ouvintes", "ok");
    } catch (e) { toast(e.message + ". Use Exportar para baixar o config.json.", "err"); }
  }

  function aplicarNovaConfig() {
    config = clone(rascunho);
    aplicarTema(); renderRadios(); renderContato(); renderBanners(true); marcarVideo(estadoVideo || { aoVivo: false });
    if (atual) { const n = config.radios.find((r) => r.id === atual.id); if (n) { const mudouStream = n.stream !== atual.stream; atual = n; renderAgora(); if (mudouStream && document.body.dataset.player === "playing") tocar(); } }
    renderNoticias();
  }

  function exportar() {
    const ov = $("#ra-admin"), json = JSON.stringify(rascunho, null, 2);
    const box = document.createElement("div"); box.className = "adm-modal";
    box.innerHTML = `<div><h3>Exportar configuração</h3><p class="hint">Copie o conteúdo e salve como <code>data/config.json</code> no servidor (ou guarde como backup).</p><textarea readonly rows="14">${esc(json)}</textarea><div class="adm-actions">${PREVIEW ? "" : `<button class="btn ghost" data-dl>Baixar arquivo</button>`}<button class="btn primary" data-copy>Copiar</button><button class="btn ghost" data-x>Fechar</button></div></div>`;
    ov.appendChild(box);
    $("[data-x]", box).onclick = () => box.remove();
    $("[data-copy]", box).onclick = () => { navigator.clipboard.writeText(json).then(() => toast("Copiado", "ok"), () => { $("textarea", box).select(); toast("Selecione e copie com Ctrl+C"); }); };
    if ($("[data-dl]", box)) $("[data-dl]", box).onclick = () => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([json], { type: "application/json" })); a.download = "config.json"; a.click(); };
  }

  function importar() {
    const ov = $("#ra-admin");
    const box = document.createElement("div"); box.className = "adm-modal";
    box.innerHTML = `<div><h3>Importar configuração</h3><p class="hint">Cole um config.json exportado ou escolha o arquivo.</p><textarea rows="12" placeholder='{ "site": …, "radios": [ … ] }'></textarea><div class="adm-actions"><input type="file" accept=".json,application/json"><button class="btn primary" data-ok>Aplicar</button><button class="btn ghost" data-x>Cancelar</button></div></div>`;
    ov.appendChild(box);
    const ta = $("textarea", box);
    $("input[type=file]", box).onchange = (e) => { const f = e.target.files[0]; if (f) f.text().then((t) => (ta.value = t)); };
    $("[data-x]", box).onclick = () => box.remove();
    $("[data-ok]", box).onclick = () => {
      try { const j = JSON.parse(ta.value); if (!j.radios || !j.site) throw 0; rascunho = j; box.remove(); telaPainel(ov); toast("Importado. Clique em Salvar para aplicar.", "ok"); }
      catch (e) { toast("JSON inválido", "err"); }
    };
  }

  // ---------- faixa da prévia (troca de paleta ao vivo) ----------
  function barraPrevia() {
    const bar = document.createElement("div");
    bar.id = "prev-bar";
    const pintar = () => {
      bar.innerHTML = `<span class="pv-tag">PRÉVIA</span><span class="pv-lbl">Paleta:</span>
        ${Object.entries(PALETAS).map(([k, p]) => `<button data-pv="${k}" class="${(config.site.paleta || "frances") === k ? "on" : ""}" title="${esc(p.desc)}"><span>${["corPrimaria", "corDestaque", "corSol"].map((c) => `<i style="background:${p[c]}"></i>`).join("")}</span>${esc(p.nome)}</button>`).join("")}
        <span class="pv-note">Senha do painel ⚙: <b>frances2026</b> · áudio, foto de fundo, live e Instagram funcionam com o app hospedado</span>`;
      $$("[data-pv]", bar).forEach((b) => (b.onclick = () => {
        const p = PALETAS[b.dataset.pv]; config.site.paleta = b.dataset.pv;
        Object.keys(VARS).forEach((k) => (config.site[k] = p[k]));
        aplicarCores(config.site); lsSet(LS_CFG, JSON.stringify(config)); pintar();
      }));
    };
    pintar();
    document.body.prepend(bar);
  }

  // ---------- medição de audiência (anônima) ----------
  // Um código aleatório por aparelho (sem nome, e-mail ou IP). Sinal a cada 30 s e ao tocar/pausar/fechar.
  // O servidor usa o IP da conexão só para descobrir país/estado/cidade e não o grava (api/geo.php).
  const novoId = () => (window.crypto && crypto.randomUUID ? crypto.randomUUID().replace(/-/g, "") : Math.random().toString(36).slice(2) + Date.now().toString(36) + Math.random().toString(36).slice(2)).slice(0, 32);
  let DID = lsGet("radioapp.did"); if (!/^[a-z0-9]{8,40}$/.test(DID || "")) { DID = novoId(); lsSet("radioapp.did", DID); }
  const SID = novoId();
  const UA = navigator.userAgent;
  const PLATAFORMA = /iphone|ipad|ipod/i.test(UA) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1) ? "iphone" : /android/i.test(UA) ? "android" : /windows|macintosh|linux|cros/i.test(UA) ? "computador" : "outro";
  const NO_APP = (window.matchMedia && matchMedia("(display-mode: standalone)").matches) || navigator.standalone === true;
  // por onde o ouvinte chegou: link marcado (?o=instagram ou utm_source), navegador interno da rede social, site de origem ou app instalado
  const ORIGEM = (() => {
    try {
      const regras = [["instagram", /instagram|^ig$/], ["facebook", /facebook|^fb$|fb\.com|fb\.me|messenger/], ["whatsapp", /whatsapp|wa\.me|^wa$|^zap$/], ["youtube", /youtube|youtu\.be|^yt$/], ["tiktok", /tiktok/], ["x", /twitter|^x$|^t\.co$|^x\.com$/], ["telegram", /telegram|^t\.me$/], ["busca", /google|bing\.|duckduckgo|yahoo/], ["site", /francesfm|francesnews|^site$/], ["tv", /^tv$/], ["app", /^app$/]];
      const achar = (t) => { const r = t && regras.find(([, re]) => re.test(t)); return r ? r[0] : ""; };
      const q = new URLSearchParams(location.search), marca = achar((q.get("o") || q.get("utm_source") || "").toLowerCase().trim());
      if (marca) return marca;
      if (/tv\.html$/i.test(location.pathname) || /tizen|web0s|webos|smart-?tv|googletv|android tv|bravia|hbbtv/i.test(UA)) return "tv";
      if (/Instagram/i.test(UA)) return "instagram";
      if (/FBAN|FBAV|FB_IAB/i.test(UA)) return "facebook";
      if (/TikTok|musical_ly|Bytedance/i.test(UA)) return "tiktok";
      if (NO_APP) return "app";
      if (!document.referrer) return "direto";
      const ref = new URL(document.referrer), pasta = location.pathname.replace(/[^/]*$/, "");
      if (ref.origin === location.origin) return pasta !== "/" && !ref.pathname.startsWith(pasta) ? "site" : "direto";
      return achar(ref.hostname.toLowerCase()) || "outro";
    } catch (e) { return "direto"; }
  })();
  let ultimoSinal = "";
  function sinal(fim) {
    if (PREVIEW || ESTATICO || !config || config.site.medicao === false) return;
    const tocando = document.body.dataset.player === "playing";
    const d = JSON.stringify({ did: DID, sid: SID, radio: atual ? atual.id : "", tocando, plataforma: PLATAFORMA, app: NO_APP, origem: ORIGEM, fim: !!fim });
    try {
      if (fim && navigator.sendBeacon) { navigator.sendBeacon(API + "audiencia.php", new Blob([d], { type: "application/json" })); return; }
      fetch(API + "audiencia.php", { method: "POST", headers: { "Content-Type": "application/json" }, body: d, keepalive: true }).catch(() => {});
    } catch (e) {}
  }
  function iniciarMedicao() {
    sinal();
    setInterval(() => sinal(), 30000);
    new MutationObserver(() => { const e = document.body.dataset.player; if ((e === "playing" || e === "paused") && e !== ultimoSinal) { ultimoSinal = e; sinal(); } }).observe(document.body, { attributes: true, attributeFilter: ["data-player"] });
    addEventListener("pagehide", () => sinal(true));
    document.addEventListener("visibilitychange", () => { if (!document.hidden) sinal(); });
  }

  // ---------- início ----------
  async function iniciar() {
    config = await carregarConfig();
    config.site = config.site || {};
    aplicarTema();
    ligarControles();
    renderRadios();
    // rádio de abertura: a definida no painel ("radioInicial", padrão 106.1 Maceió); sem ela, a última ouvida
    const lista = radiosAtivas(), cfgIni = config.site.radioInicial || "maceio";
    const ini = lista.find((r) => r.id === cfgIni) || lista.find((r) => r.id === lsGet(LS_LAST)) || lista[0];
    if (ini) selecionar(ini, false); else { renderAgora(); setEstado("idle", ""); }
    if (ini && !PREVIEW && config.site.autoplay !== false) autoTocar();
    if (PREVIEW) { setEstado("paused", "Prévia do layout"); barraPrevia(); }
    renderContato();
    renderBanners(true);
    renderNoticias();
    checarAoVivo();
    if (!PREVIEW && idCanalYT()) setTimeout(() => carregarYT().catch(() => {}), 1500);   // deixa o player do YouTube pronto para o VEJA abrir na hora
    iniciarMedicao();
    if (!PREVIEW && !NATIVO && "serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) navigator.serviceWorker.register("sw.js").catch(() => {});
    if (location.hash === "#admin" || window.RADIO_ABRIR_ADMIN) { document.body.classList.add("modo-adm"); abrirAdmin(); }
  }
  document.readyState === "loading" ? document.addEventListener("DOMContentLoaded", iniciar) : iniciar();
})();
