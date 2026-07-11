/* ===== Max Sbatte Marmellino ===== */
(function () {
  "use strict";

  // ---------------- CONFIG ----------------
  var CFG = {
    STAGE_W: 960, STAGE_H: 540,
    GROUND_Y: 448,            // y del terreno (mondo)
    PLAYER_X: 150,            // ancora del giocatore
    BARREL_R: 15,
    G: 0.5,                   // gravita' per frame
    VMIN: 11, VMAX: 34,       // velocita' lancio min/max
    MAX_DRAG: 240,            // px di trascinamento per forza piena
    ANG_MIN: 5, ANG_MAX: 85,  // limiti angolo (gradi)
    RESTITUTION: 0.45,
    HIT_FRICTION: 0.72,
    ROLL_FRICTION: 0.965,
    STOP_SPEED: 0.6,
    MIN_HIT_SPEED: 4,         // sotto questa velocita' la statua non si danneggia
    SPEED: 0.7,               // rallenta tutto il movimento (traiettoria identica, piu' lenta)
    MAX_SHOTS: 5,
    STATUE_HP: 3,
    WIND_UNIT: 0.011,         // accelerazione per "tacca" di vento
    PC_WIN: 5, PC_LOSE: -5
  };

  // livelli: distanza statua, tacche max vento, ostacolo
  var LEVELS = {
    1: { name: "FACILE",    statueX: 1450, windMax: 1, obstacle: null,   defend: 0.2,
         desc: "Statua vicina e Marmellino sonnecchia" },
    2: { name: "MEDIO",     statueX: 1850, windMax: 2, obstacle: "tree", defend: 0.35,
         desc: "Un albero di mezzo e Marmellino si difende" },
    3: { name: "DIFFICILE", statueX: 2250, windMax: 3, obstacle: "tent", defend: 0.5,
         desc: "Lontano, tenda alta e Marmellino tira sassi" }
  };

  // statua: immagini per danno 0..3 e altezze di disegno
  var STATUE_IMG = ["statue-0.png", "statue-1.png", "statue-2.png", "statue-3.png"];
  var STATUE_H   = [360, 360, 356, 295];

  // ---------------- DOM ----------------
  var $ = function (id) { return document.getElementById(id); };
  var screens = {
    intro: $("screen-intro"), menu: $("screen-menu"), level: $("screen-level"),
    game: $("screen-game"), end: $("screen-end")
  };
  var stageEl = $("stage"), cameraEl = $("camera"), world = $("world");
  var skyL = document.querySelector(".sky"), tentsL = document.querySelector(".tents");
  var groundEl = $("ground"), statueEl = $("statue"), obstacleEl = $("obstacle");
  var playerEl = $("player"), armEl = $("arm"), barrelEl = $("barrel"), trajEl = $("traj");
  var rockEl = $("rock");
  var shotIcons = $("shot-icons"), windArrow = $("wind-arrow"), windPips = $("wind-pips");
  var integrityEl = $("integrity"), aimHint = $("aim-hint"), bannerEl = $("banner");
  var btnMute = $("btn-mute");

  // ---------------- UTIL ----------------
  function show(name) {
    for (var k in screens) screens[k].classList.toggle("is-active", k === name);
  }
  function rnd(a, b) { return a + Math.random() * (b - a); }
  function ri(a, b) { return Math.floor(rnd(a, b + 1)); }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

  // ---------------- SCALA STAGE ----------------
  var BASE_W = 960;
  function fit() {
    var vw = window.innerWidth, vh = window.innerHeight;
    if (vw < 50 || vh < 50) { setTimeout(fit, 300); return; }  // pannello non ancora visibile
    // RESPONSIVE: la scena si adatta allo schermo scalando, senza mai zoomare.
    //  - schermo largo (PC/telefono orizzontale): riempie tutto, campo più ampio
    //  - schermo stretto/alto (telefono verticale): scena intera visibile, scalata
    var scaleH = vh / CFG.STAGE_H;
    var designW = vw / scaleH;
    var s, dw;
    if (designW >= BASE_W) { s = scaleH; dw = designW; }   // orizzontale: riempie
    else { s = vw / BASE_W; dw = BASE_W; }                 // verticale: adatta alla larghezza
    CFG.STAGE_W = Math.round(dw);
    stageEl.style.width = CFG.STAGE_W + "px";
    stageEl.style.height = CFG.STAGE_H + "px";
    stageEl.style.transform = "translate(-50%,-50%) scale(" + s + ")";
    setCamera(camX);
  }
  window.addEventListener("resize", fit);
  window.addEventListener("orientationchange", function () { setTimeout(fit, 200); });
  window.addEventListener("load", fit);
  requestAnimationFrame(fit);

  // ================================================================
  //  SOUND DESIGN (Web Audio, nessun file)
  // ================================================================
  var SND = (function () {
    var ctx = null, master = null, sfx = null, musicG = null;
    var muted = localStorage.getItem("msm-mute") === "1";

    function ensure() {
      if (!ctx) {
        var AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return false;
        ctx = new AC();
        master = ctx.createGain(); master.gain.value = muted ? 0 : 0.9;
        master.connect(ctx.destination);
        sfx = ctx.createGain(); sfx.gain.value = 1; sfx.connect(master);
        musicG = ctx.createGain(); musicG.gain.value = 0.16; musicG.connect(master);
      }
      if (ctx.state === "suspended") ctx.resume();
      return true;
    }

    function tone(o) {
      // o: {f, f2, t, dur, gain, type, when, curve}
      if (!ensure()) return;
      var t0 = ctx.currentTime + (o.when || 0);
      var osc = ctx.createOscillator(), g = ctx.createGain();
      osc.type = o.type || "sine";
      osc.frequency.setValueAtTime(o.f, t0);
      if (o.f2) osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.f2), t0 + o.dur);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(o.gain || 0.2, t0 + (o.att || 0.008));
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + o.dur);
      osc.connect(g); g.connect(o.dest || sfx);
      osc.start(t0); osc.stop(t0 + o.dur + 0.05);
    }

    function noise(o) {
      // o: {dur, gain, when, type, f, q, f2}
      if (!ensure()) return;
      var t0 = ctx.currentTime + (o.when || 0);
      var len = Math.max(1, Math.floor(ctx.sampleRate * o.dur));
      var buf = ctx.createBuffer(1, len, ctx.sampleRate);
      var d = buf.getChannelData(0);
      for (var i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      var src = ctx.createBufferSource(); src.buffer = buf;
      var fl = ctx.createBiquadFilter();
      fl.type = o.type || "lowpass";
      fl.frequency.setValueAtTime(o.f || 1000, t0);
      if (o.f2) fl.frequency.exponentialRampToValueAtTime(o.f2, t0 + o.dur);
      fl.Q.value = o.q || 0.8;
      var g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(o.gain || 0.2, t0 + (o.att || 0.01));
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + o.dur);
      src.connect(fl); fl.connect(g); g.connect(sfx);
      src.start(t0); src.stop(t0 + o.dur + 0.05);
    }

    // ------- effetti -------
    var api = {
      unlock: function () { ensure(); },
      click: function () {
        tone({ f: 620, f2: 900, dur: 0.07, gain: 0.15, type: "square" });
      },
      slide: function () {
        noise({ dur: 0.5, gain: 0.10, type: "bandpass", f: 500, f2: 1600, q: 1.2 });
      },
      stretch: function (p) {
        tone({ f: 220 + 420 * p, dur: 0.045, gain: 0.07, type: "triangle" });
      },
      launch: function (p) {
        noise({ dur: 0.32, gain: 0.28, type: "bandpass", f: 700, f2: 2600, q: 1.5 });
        tone({ f: 180, f2: 70, dur: 0.18, gain: 0.22, type: "sawtooth" }); // "hup!"
      },
      thud: function (v) {
        var g = clamp(0.08 + v * 0.03, 0.08, 0.4);
        tone({ f: 130, f2: 45, dur: 0.16, gain: g, type: "sine" });
        noise({ dur: 0.12, gain: g * 0.6, f: 420, f2: 160 });
      },
      rustle: function () {
        noise({ dur: 0.45, gain: 0.22, type: "highpass", f: 2200, q: 0.6 });
      },
      boing: function () {
        tone({ f: 300, f2: 90, dur: 0.3, gain: 0.22, type: "triangle" });
        tone({ f: 450, f2: 140, dur: 0.28, gain: 0.10, type: "triangle", when: 0.03 });
      },
      crack: function (head) {
        noise({ dur: 0.28, gain: 0.4, type: "highpass", f: 1400, q: 0.7 });
        tone({ f: 100, f2: 38, dur: 0.32, gain: 0.4, type: "sine", when: 0.01 });
        noise({ dur: 0.16, gain: 0.22, f: 800, f2: 250, when: 0.05 });
        if (head) { // "clang" comico sul colpo in testa
          tone({ f: 1150, f2: 900, dur: 0.4, gain: 0.13, type: "square", when: 0.02 });
          tone({ f: 1730, f2: 1300, dur: 0.3, gain: 0.07, type: "square", when: 0.02 });
        }
        for (var i = 0; i < 4; i++)
          noise({ dur: 0.05, gain: 0.10, f: rnd(500, 1800), when: 0.12 + i * 0.05 });
      },
      rockThrow: function () {
        noise({ dur: 0.28, gain: 0.2, type: "bandpass", f: 500, f2: 2000, q: 1.4 });
        tone({ f: 130, f2: 75, dur: 0.22, gain: 0.18, type: "sawtooth" }); // grugnito di pietra
      },
      deflect: function () {
        tone({ f: 750, f2: 210, dur: 0.13, gain: 0.3, type: "square" });
        noise({ dur: 0.14, gain: 0.24, type: "highpass", f: 1800 });
        tone({ f: 95, f2: 50, dur: 0.18, gain: 0.2, type: "sine", when: 0.02 });
      },
      crumble: function () {
        for (var i = 0; i < 7; i++)
          noise({ dur: 0.07, gain: 0.14, f: rnd(300, 1200), when: i * 0.055 });
        tone({ f: 90, f2: 45, dur: 0.5, gain: 0.25, type: "sine" });
      },
      collapse: function () {
        noise({ dur: 1.6, gain: 0.5, f: 320, f2: 70, att: 0.04 });
        tone({ f: 75, f2: 30, dur: 1.5, gain: 0.42, type: "sine" });
        for (var i = 0; i < 12; i++)
          noise({ dur: 0.06, gain: rnd(0.06, 0.16), f: rnd(300, 1500), when: rnd(0.1, 1.3) });
      },
      wind: function (ticks) {
        if (ticks > 0) noise({ dur: 0.8, gain: 0.05 + ticks * 0.035, type: "bandpass", f: 700, f2: 1300, q: 0.4 });
      },
      win: function () {
        var seq = [[523, 0], [659, 0.13], [784, 0.26], [1047, 0.42]];
        seq.forEach(function (n) {
          tone({ f: n[0], dur: 0.22, gain: 0.16, type: "square", when: n[1] });
        });
        tone({ f: 1047, dur: 0.7, gain: 0.18, type: "square", when: 0.62 });
        tone({ f: 1319, dur: 0.7, gain: 0.12, type: "square", when: 0.62 });
        [131, 165, 196].forEach(function (f, i) {
          tone({ f: f, dur: 0.5, gain: 0.14, type: "triangle", when: 0.62 + i * 0.01 });
        });
        noise({ dur: 0.8, gain: 0.09, type: "highpass", f: 4000, when: 0.62 });
      },
      lose: function () {
        var seq = [[233, 0], [220, 0.4], [208, 0.8], [196, 1.2]];
        seq.forEach(function (n, i) {
          tone({ f: n[0], f2: i === 3 ? 150 : n[0] * 0.97, dur: i === 3 ? 0.9 : 0.36,
                 gain: 0.16, type: "sawtooth", when: n[1] });
        });
      },

      // ------- musichetta oompah -------
      musicOn: false, _timer: null, _next: 0, _step: 0,
      startMusic: function () {
        if (!ensure() || api.musicOn) return;
        api.musicOn = true;
        api._next = ctx.currentTime + 0.1;
        api._step = 0;
        api._timer = setInterval(api._sched, 200);
      },
      stopMusic: function () {
        api.musicOn = false;
        if (api._timer) { clearInterval(api._timer); api._timer = null; }
      },
      _sched: function () {
        if (!api.musicOn) return;
        var bpm = 112, spb = 60 / bpm;
        // giro: F  Bb  C7  F  (radici e triadi)
        var bars = [
          { b: 87.31,  c: [349.2, 440.0, 523.3] },
          { b: 116.54, c: [349.2, 466.2, 587.3] },
          { b: 130.81, c: [392.0, 523.3, 659.3] },
          { b: 87.31,  c: [349.2, 440.0, 523.3] }
        ];
        while (api._next < ctx.currentTime + 0.6) {
          var beat = api._step % 4;                 // battito nella misura
          var bar = bars[Math.floor(api._step / 4) % 4];
          var when = api._next - ctx.currentTime;
          if (beat === 0 || beat === 2) {           // basso "oom"
            var f = (beat === 0) ? bar.b : bar.b * 1.5;
            tone({ f: f, dur: 0.24, gain: 0.5, type: "triangle", when: when, dest: musicG });
            tone({ f: f / 2, dur: 0.24, gain: 0.25, type: "sine", when: when, dest: musicG });
          } else {                                  // "pah" in levare
            bar.c.forEach(function (cf) {
              tone({ f: cf, dur: 0.09, gain: 0.11, type: "triangle", when: when, dest: musicG });
            });
          }
          api._next += spb;
          api._step++;
        }
      },

      toggleMute: function () {
        muted = !muted;
        localStorage.setItem("msm-mute", muted ? "1" : "0");
        if (master) master.gain.value = muted ? 0 : 0.9;
        return muted;
      },
      isMuted: function () { return muted; }
    };
    return api;
  })();

  btnMute.textContent = SND.isMuted() ? "🔇" : "🔊";
  btnMute.addEventListener("click", function () {
    btnMute.textContent = SND.toggleMute() ? "🔇" : "🔊";
  });

  // ================================================================
  //  STATO DI GIOCO
  // ================================================================
  var state = "idle";       // idle | cine | aim | drag | fly | resolve | wait
  var level = 1, L = LEVELS[1];
  var shot = 0, damage = 0, wind = 0;
  var FIELD_LEN = 2000;
  var camX = 0, camTweenId = 0;
  var bx = 0, by = 0, vx = 0, vy = 0, brot = 0, rolling = false, inTree = false;
  var rafId = 0, lastT = 0;
  var particles = [];
  var defendPlan = null, rock = null;   // difesa di Marmellino
  var lastParry = false;                // ha parato il tiro precedente?
  var G_ROCK = 0.16, ROCK_SPEED = 20;
  var bPrevX = 0, bPrevY = 0;           // posizione barilotto al frame precedente

  // geometria giocatore (coerente col CSS)
  var PLAYER_W = 130, PLAYER_H = 184;
  var playerLeft = CFG.PLAYER_X - 60;
  var SHOULDER_X = playerLeft + 29;   // perno sulla manica vuota (spalla dietro)
  var SHOULDER_Y = CFG.GROUND_Y - 123;
  var ARM_LEN = 72;                   // spalla -> barilotto in mano
  var ARM_REST = -18;

  // ---------------- CAMERA ----------------
  function setCamera(x) {
    camX = clamp(x, 0, Math.max(0, FIELD_LEN - CFG.STAGE_W));
    world.style.transform = "translateX(" + (-camX) + "px)";
    skyL.style.backgroundPositionX = (-camX * 0.18) + "px";
    tentsL.style.backgroundPositionX = (-camX * 0.45) + "px";
  }
  function tweenCamera(to, ms, done) {
    cancelAnimationFrame(camTweenId);
    var from = camX, t0 = performance.now();
    function step(now) {
      var p = clamp((now - t0) / ms, 0, 1);
      var e = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
      setCamera(from + (to - from) * e);
      if (p < 1) camTweenId = requestAnimationFrame(step);
      else if (done) done();
    }
    camTweenId = requestAnimationFrame(step);
  }

  // ================================================================
  //  INTRO
  // ================================================================
  var introSteps = [
    { i: 0, cap: "Alla festa spunta una statua gigante… di Marmellino?!", t: 300 },
    { i: 1, cap: "«Anche no!» Max si rimbocca le maniche.", t: 3400 },
    { i: 2, cap: "Un barilotto in spalla e una mira da campione: SI ABBATTE! 🛢️", t: 6500 }
  ];
  var introTimers = [];
  function runIntro() {
    show("intro");
    introTimers.forEach(clearTimeout); introTimers = [];
    var slides = document.querySelectorAll(".intro-slide");
    slides.forEach(function (s) { s.classList.remove("show"); });
    $("intro-caption").classList.remove("show");
    introSteps.forEach(function (st) {
      introTimers.push(setTimeout(function () {
        slides.forEach(function (s, idx) { s.classList.toggle("show", idx === st.i); });
        $("intro-caption").textContent = st.cap;
        $("intro-caption").classList.add("show");
        SND.slide();
      }, st.t));
    });
    introTimers.push(setTimeout(toMenu, 9800));
  }
  function toMenu() {
    introTimers.forEach(clearTimeout);
    SND.stopMusic();
    show("menu");
  }
  $("btn-skip").addEventListener("click", function () { SND.unlock(); SND.click(); toMenu(); });

  // ================================================================
  //  MENU -> LIVELLO
  // ================================================================
  $("btn-play").addEventListener("click", function () { SND.unlock(); SND.click(); drawLevel(); });
  $("btn-again").addEventListener("click", function () { SND.click(); drawLevel(); });

  function drawLevel() {
    level = ri(1, 3);
    L = LEVELS[level];
    var box = document.querySelector(".level-box");
    box.style.animation = "none"; void box.offsetWidth; box.style.animation = "";
    $("level-num").textContent = level;
    $("level-name").textContent = L.name;
    $("level-name").className = "level-name l" + level;
    $("level-badge").className = "level-badge l" + level;
    $("level-desc").textContent = L.desc;
    var pips = document.querySelectorAll("#level-pips .pip");
    pips.forEach(function (p, i) {
      p.className = "pip" + (i < level ? " on l" + level : "");
    });
    SND.crumble();
    show("level");
  }
  $("btn-go").addEventListener("click", function () { SND.click(); startGame(); });

  // ================================================================
  //  COSTRUZIONE MONDO
  // ================================================================
  var obstacleBox = null; // {x0,x1,yTop,kind}

  function buildWorld() {
    FIELD_LEN = L.statueX + 520;
    world.style.width = FIELD_LEN + "px";
    groundEl.style.width = FIELD_LEN + "px";

    // statua
    setStatue(0);

    // ostacolo
    inTree = false;
    if (L.obstacle) {
      var midX = CFG.PLAYER_X + (L.statueX - CFG.PLAYER_X) * 0.56;
      if (L.obstacle === "tree") {
        var h = 250, w = Math.round(1558 * h / 900);
        obstacleEl.src = "assets/tree.png";
        obstacleEl.style.width = w + "px"; obstacleEl.style.height = h + "px";
        obstacleEl.style.left = (midX - w / 2) + "px";
        obstacleEl.style.top = (CFG.GROUND_Y - h + 6) + "px";
        obstacleBox = { x0: midX - w * 0.42, x1: midX + w * 0.42, yTop: CFG.GROUND_Y - h + 30, kind: "tree" };
      } else {
        var h2 = 300, w2 = Math.round(893 * h2 / 900);
        obstacleEl.src = "assets/tent.png";
        obstacleEl.style.width = w2 + "px"; obstacleEl.style.height = h2 + "px";
        obstacleEl.style.left = (midX - w2 / 2) + "px";
        obstacleEl.style.top = (CFG.GROUND_Y - h2 + 4) + "px";
        obstacleBox = { x0: midX - w2 * 0.40, x1: midX + w2 * 0.40, yTop: CFG.GROUND_Y - h2 + 26, kind: "tent" };
      }
      obstacleEl.style.display = "block";
    } else {
      obstacleEl.style.display = "none";
      obstacleBox = null;
    }

    $("statue-dist").textContent = "a " + Math.round((L.statueX - CFG.PLAYER_X) / 11.5) + " m →";

    // giocatore
    playerEl.style.left = playerLeft + "px";
    playerEl.style.top = (CFG.GROUND_Y - PLAYER_H) + "px";
    armEl.style.transform = "rotate(" + ARM_REST + "deg)";

    barrelEl.style.display = "none";
    clearTraj();
    clearParticles();
  }

  function setStatue(dmg) {
    var n = clamp(dmg, 0, 3);
    var h = STATUE_H[n];
    statueEl.src = "assets/" + STATUE_IMG[n];
    statueEl.style.height = h + "px";
    statueEl.style.width = "auto";
    statueEl.style.top = (CFG.GROUND_Y - h + 8) + "px";
    // centrata sul piedistallo
    statueEl.onload = function () {
      statueEl.style.left = (L.statueX - statueEl.offsetWidth / 2) + "px";
    };
    if (statueEl.complete) statueEl.onload();
  }

  function statueBox() {
    var h = STATUE_H[clamp(damage, 0, 3)];
    return { x0: L.statueX - 82, x1: L.statueX + 82, yTop: CFG.GROUND_Y - h + 10 };
  }
  var HEAD_LIMIT_Y = function () { return CFG.GROUND_Y - 175; };

  // ================================================================
  //  PARTITA
  // ================================================================
  function startGame(skipCine) {
    shot = 0; damage = 0;
    buildWorld();
    updateShotIcons(0);
    updateIntegrity();
    show("game");
    fit();   // assicura HUD e scala corretti all'apertura della partita
    if (skipCine) { setCamera(0); nextShot(); return; }
    state = "cine";
    // panoramica: dalla statua indietro fino al giocatore
    setCamera(FIELD_LEN);
    banner("ABBATTI MARMELLINO!", "gold", 1400);
    SND.startMusic();
    setTimeout(function () {
      tweenCamera(0, 1900, function () { nextShot(); });
    }, 900);
  }

  function nextShot() {
    if (damage >= CFG.STATUE_HP) return;
    if (shot >= CFG.MAX_SHOTS) return endGame(false);
    shot++;
    updateShotIcons(shot - 1);   // il barilotto in mano non è ancora speso
    rollWind();
    destroyRock();
    defendPlan = null;
    barrelEl.style.display = "none";
    armEl.style.transform = "rotate(" + ARM_REST + "deg)";
    tweenCamera(0, 500);
    state = "aim";
    aimHint.classList.add("show");
  }

  function rollWind() {
    var mag = ri(level === 1 ? 0 : 1, L.windMax);
    var dir = Math.random() < 0.5 ? -1 : 1;
    wind = mag * dir;
    windArrow.classList.toggle("flip", wind < 0);
    windArrow.style.opacity = mag === 0 ? 0.35 : 1;
    windPips.innerHTML = "";
    for (var i = 0; i < L.windMax; i++) {
      var s = document.createElement("span");
      if (i < mag) s.className = "on";
      windPips.appendChild(s);
    }
    SND.wind(mag);
  }

  // ---------------- HUD ----------------
  function updateShotIcons(consumed) {
    shotIcons.innerHTML = "";
    for (var i = 0; i < CFG.MAX_SHOTS; i++) {
      var im = document.createElement("img");
      im.src = "assets/barrel.png";
      if (i < consumed) im.className = "used";
      shotIcons.appendChild(im);
    }
  }
  function updateIntegrity() {
    var segs = integrityEl.querySelectorAll(".seg");
    segs.forEach(function (s, i) {
      s.classList.toggle("off", i < damage);
    });
  }

  // ---------------- INPUT (mira alla Worms) ----------------
  var dragP0 = null, dragCur = null, lastStretchP = -1;

  function stagePoint(e) {
    var r = stageEl.getBoundingClientRect();
    return {
      x: (e.clientX - r.left) / r.width * CFG.STAGE_W,
      y: (e.clientY - r.top) / r.height * CFG.STAGE_H
    };
  }

  screens.game.addEventListener("pointerdown", function (e) {
    if (e.target.closest("button")) return;
    if (state !== "aim") return;
    e.preventDefault();
    try { screens.game.setPointerCapture(e.pointerId); } catch (err) {}
    dragP0 = stagePoint(e); dragCur = dragP0;
    state = "drag";
    aimHint.classList.remove("show");
    SND.unlock();
  });

  screens.game.addEventListener("pointermove", function (e) {
    if (state !== "drag" || !dragP0) return;
    e.preventDefault();
    dragCur = stagePoint(e);
    updateAim();
  });

  function endDrag(e) {
    if (state !== "drag") return;
    var a = aimFromDrag();
    clearTraj();
    if (!a || a.power < 0.09) {          // trascinamento troppo corto: annulla
      state = "aim";
      armEl.style.transform = "rotate(" + ARM_REST + "deg)";
      aimHint.classList.add("show");
      return;
    }
    launch(a);
  }
  screens.game.addEventListener("pointerup", endDrag);
  screens.game.addEventListener("pointercancel", endDrag);

  function aimFromDrag() {
    if (!dragP0 || !dragCur) return null;
    var dx = dragP0.x - dragCur.x, dy = dragP0.y - dragCur.y;
    var len = Math.sqrt(dx * dx + dy * dy);
    if (len < 6) return null;
    var ang = Math.atan2(-dy, dx) * 180 / Math.PI;  // direzione di lancio
    ang = clamp(ang, CFG.ANG_MIN, CFG.ANG_MAX);
    var power = clamp(len / CFG.MAX_DRAG, 0, 1);
    return { ang: ang, power: power };
  }

  function updateAim() {
    var a = aimFromDrag();
    if (!a) { clearTraj(); return; }
    armEl.style.transform = "rotate(" + (-a.ang) + "deg)";
    drawTraj(a);
    var p = Math.round(a.power * 12);
    if (p !== lastStretchP) { lastStretchP = p; SND.stretch(a.power); }
  }

  // ---------------- traiettoria tratteggiata ----------------
  function clearTraj() { trajEl.innerHTML = ""; }
  function drawTraj(a) {
    var rad = a.ang * Math.PI / 180;
    var v = CFG.VMIN + a.power * (CFG.VMAX - CFG.VMIN);
    var tvx = v * Math.cos(rad), tvy = -v * Math.sin(rad);
    var tx = SHOULDER_X + Math.cos(rad) * ARM_LEN;
    var ty = SHOULDER_Y - Math.sin(rad) * ARM_LEN;
    var html = "";
    var steps = 0, dots = 0;
    while (dots < 15 && steps < 90) {
      tx += tvx * 2; ty += tvy * 2; tvy += CFG.G * 2;  // passi doppi (niente vento: il vento è la sorpresa)
      steps += 2;
      if (steps % 6 === 0) {
        if (ty > CFG.GROUND_Y - 4) break;
        var op = 1 - dots / 17;
        html += '<div class="tdot" style="left:' + tx.toFixed(1) + 'px;top:' + ty.toFixed(1) +
                'px;opacity:' + op.toFixed(2) + '"></div>';
        dots++;
      }
    }
    trajEl.innerHTML = html;
  }

  // ---------------- LANCIO ----------------
  function launch(a) {
    state = "fly";
    updateShotIcons(shot);
    var rad = a.ang * Math.PI / 180;
    var v = CFG.VMIN + a.power * (CFG.VMAX - CFG.VMIN);
    // swing del braccio: carica e frusta
    var from = -a.ang;
    armEl.animate([
      { transform: "rotate(" + from + "deg)" },
      { transform: "rotate(" + (from - 26) + "deg)", offset: 0.35 },
      { transform: "rotate(" + (from + 42) + "deg)" }
    ], { duration: 260, easing: "cubic-bezier(.3,0,.4,1)", fill: "forwards" });

    bx = SHOULDER_X + Math.cos(rad) * ARM_LEN;
    by = SHOULDER_Y - Math.sin(rad) * ARM_LEN;
    vx = v * Math.cos(rad); vy = -v * Math.sin(rad);
    brot = 0; rolling = false; inTree = false;

    // Marmellino decide se difendersi in questo tiro (mai troppo spesso:
    // dopo una parata la probabilita' crolla, e comunque max un sasso a tiro)
    var prob = L.defend * (lastParry ? 0.3 : 1);
    if (window.MSM_FORCE_DEFENSE) prob = 1;
    lastParry = false;
    defendPlan = Math.random() < prob
      ? { triggerX: L.statueX - rnd(520, 820), left: 1 }
      : null;
    setTimeout(function () {
      barrelEl.style.display = "block";
      drawBarrel();
      SND.launch(a.power);
    }, 90);
  }

  function drawBarrel() {
    barrelEl.style.left = (bx - 15) + "px";
    barrelEl.style.top = (by - 12) + "px";
    barrelEl.style.transform = "rotate(" + brot + "deg)";
  }

  // ---------------- LOOP ----------------
  function loop(now) {
    var dt = Math.min(2.2, (now - lastT) / 16.67); lastT = now;
    if (state === "fly") physics(dt);
    stepRock(dt);
    stepParticles(dt);
    rafId = requestAnimationFrame(loop);
  }

  // ---------------- DIFESA DI MARMELLINO ----------------
  function throwRock() {
    var rx = L.statueX - 14, ry = statueBox().yTop + 62;
    // punto d'incontro: dove passerà il barilotto, poco davanti alla statua
    var px = L.statueX - rnd(160, 280);
    var tHit = clamp((px - bx) / Math.max(vx, 1), 4, 80);
    var py = clamp(by + vy * tHit + 0.5 * CFG.G * tHit * tHit, -160, CFG.GROUND_Y - 26);
    // il sasso arriva li' nello stesso momento del barilotto
    var t = Math.max(tHit, 5);
    rock = {
      x: rx, y: ry, rot: 0,
      vx: (px - rx) / t,
      vy: (py - ry) / t - 0.5 * G_ROCK * t
    };
    rockEl.style.display = "block";
    drawRock();
    statueEl.classList.remove("throwing"); void statueEl.offsetWidth;
    statueEl.classList.add("throwing");
    SND.rockThrow();
  }

  function drawRock() {
    rockEl.style.left = (rock.x - 15) + "px";
    rockEl.style.top = (rock.y - 13) + "px";
    rockEl.style.transform = "rotate(" + rock.rot + "deg)";
  }

  function destroyRock(withFx) {
    if (withFx && rock) {
      spawnShards(rock.x, rock.y, "stone", 7, 3.5);
      spawnPuff(rock.x, rock.y, 55);
    }
    rock = null;
    rockEl.style.display = "none";
  }

  function stepRock(dt) {
    if (!rock) return;
    dt *= CFG.SPEED;
    var rPrevX = rock.x, rPrevY = rock.y;
    rock.vy += G_ROCK * dt;
    rock.x += rock.vx * dt; rock.y += rock.vy * dt;
    rock.rot -= rock.vx * 2.6 * dt;

    // impatto col barilotto in volo: distanza minima lungo il movimento del
    // frame (entrambi veloci: il controllo puntuale li farebbe "bucare")
    if (state === "fly") {
      var p0x = bPrevX - rPrevX, p0y = bPrevY - rPrevY;
      var p1x = bx - rock.x, p1y = by - rock.y;
      var mx = p1x - p0x, my = p1y - p0y;
      var s = (mx * mx + my * my) > 0.001 ? -(p0x * mx + p0y * my) / (mx * mx + my * my) : 0;
      s = clamp(s, 0, 1);
      var qx = p0x + mx * s, qy = p0y + my * s;
      if (qx * qx + qy * qy < 27 * 27) {
        var d = Math.max(1, Math.sqrt(qx * qx + qy * qy));
        vx = -Math.abs(qx / d) * 8 - 2;         // sempre respinto indietro
        vy = Math.min((qy / d) * 8, -2.5);
        rolling = false;
        lastParry = true;
        SND.deflect();
        banner("PARATA DI MARMELLINO!", "bad", 1100);
        destroyRock(true);
        return;
      }
    }
    if (rock && rock.y >= CFG.GROUND_Y - 8) { SND.thud(3); destroyRock(true); return; }
    if (rock && (rock.x < camX - 220 || rock.x < 10)) { destroyRock(false); return; }
    if (rock) drawRock();
  }

  function physics(dt) {
    dt *= CFG.SPEED;            // rallenta il volo mantenendo la traiettoria
    var prevX = bx, prevY = by;
    bPrevX = bx; bPrevY = by;
    // Marmellino scaglia il sasso quando il barilotto entra in zona,
    // ma solo se la traiettoria sta davvero per colpirlo
    if (defendPlan && defendPlan.left > 0 && !rolling && vx > 0 &&
        bx > defendPlan.triggerX && bx < L.statueX - 200) {
      var sbx = statueBox();
      var t0 = (sbx.x0 - bx) / Math.max(vx, 1);
      var yA = by + vy * t0 + 0.5 * CFG.G * t0 * t0;
      var threatening = yA > sbx.yTop - 40 && yA < CFG.GROUND_Y + 90;
      if (threatening || Math.random() < 0.25) {
        defendPlan.left--;
        defendPlan.triggerX = L.statueX - rnd(230, 380);
        throwRock();
      } else {
        defendPlan = null;   // tiro innocuo: Marmellino non si scomoda
      }
    }
    if (!rolling) {
      vy += CFG.G * dt;
      vx += wind * CFG.WIND_UNIT * dt;
      bx += vx * dt; by += vy * dt;
      brot += vx * 2.4 * dt;
    } else {
      bx += vx * dt;
      vx *= Math.pow(CFG.ROLL_FRICTION, dt);
      brot += vx * 2.4 * dt;
      if (Math.abs(vx) < CFG.STOP_SPEED) { return shotMiss(); }
    }

    // statua
    var sb = statueBox();
    if (bx + CFG.BARREL_R > sb.x0 && bx - CFG.BARREL_R < sb.x1 &&
        by + CFG.BARREL_R > sb.yTop) {
      var speed = Math.sqrt(vx * vx + vy * vy);
      if (speed >= CFG.MIN_HIT_SPEED) return onStatueHit();
      // troppo piano: si ferma contro il piedistallo senza far danno
      bx = sb.x0 - CFG.BARREL_R; vx = 0; vy = 0; rolling = true;
      drawBarrel();
      SND.thud(2);
      return shotMiss("Tocca il piedistallo… troppo piano per far danno!");
    }

    // ostacolo
    if (obstacleBox) {
      var ob = obstacleBox;
      var inside = bx + CFG.BARREL_R > ob.x0 && bx - CFG.BARREL_R < ob.x1 && by + CFG.BARREL_R > ob.yTop;
      if (ob.kind === "tree") {
        if (inside && !inTree) {
          inTree = true;
          vx *= 0.32; vy *= 0.5;
          SND.rustle();
          spawnShards(bx, by, "#3f9b45", 7, 2.5);
        } else if (!inside) inTree = false;
      } else if (inside) {
        // tenda: rimbalzo elastico dal lato d'ingresso
        if (prevX + CFG.BARREL_R <= ob.x0 && vx > 0) {
          bx = ob.x0 - CFG.BARREL_R; vx = -Math.abs(vx) * 0.5;
        } else if (prevY + CFG.BARREL_R <= ob.yTop && vy > 0) {
          by = ob.yTop - CFG.BARREL_R; vy = -Math.abs(vy) * 0.55; vx *= 0.8;
        } else {
          vx = -vx * 0.4;
          bx = (prevX < ob.x0 ? ob.x0 : ob.x1) + (prevX < ob.x0 ? -1 : 1) * CFG.BARREL_R;
        }
        SND.boing();
      }
    }

    // terreno
    var floor = CFG.GROUND_Y - CFG.BARREL_R;
    if (by >= floor) {
      by = floor;
      if (Math.abs(vy) > 1.6) {
        vy = -vy * CFG.RESTITUTION;
        vx *= CFG.HIT_FRICTION;
        spawnPuff(bx, CFG.GROUND_Y, 70);
        SND.thud(Math.abs(vy));
      } else { vy = 0; rolling = true; }
    }

    // fine campo
    if (bx > FIELD_LEN - 30) { bx = FIELD_LEN - 30; return shotMiss(); }
    if (bx < 20) { bx = 20; vx = Math.abs(vx) * 0.4; }

    drawBarrel();
    setCamera(bx - CFG.STAGE_W * 0.45);
  }

  // ---------------- ESITI ----------------
  function shotMiss(custom) {
    if (state !== "fly") return;
    state = "resolve";
    drawBarrel();
    var msgs = ["Mancato…", "Troppo lontano dal bersaglio…", "Il barilotto rotola nel prato…"];
    if (bx < statueBox().x0) msgs = ["Troppo corto…", "Mancato…", "Serve più forza…"];
    else if (bx > statueBox().x1) msgs = ["Troppo lungo!", "Oltre la statua!"];
    banner(custom || msgs[ri(0, msgs.length - 1)], "bad", 1300);
    setTimeout(function () {
      if (shot >= CFG.MAX_SHOTS) endGame(false);
      else nextShot();
    }, 1500);
  }

  function onStatueHit() {
    if (state !== "fly") return;
    state = "resolve";
    var head = by < HEAD_LIMIT_Y();
    var dmg = head ? 2 : 1;
    damage += dmg;
    updateIntegrity();

    // barilotto in mille pezzi
    barrelEl.style.display = "none";
    spawnShards(bx, by, "wood", 9, 4);
    spawnShards(bx, by, "stone", 10, 5);
    spawnPuff(bx, by, 100);

    statueEl.classList.remove("flash"); void statueEl.offsetWidth;
    statueEl.classList.add("flash");
    shake(false);
    SND.crack(head);

    var destroyed = damage >= CFG.STATUE_HP;
    setTimeout(function () {
      setStatue(damage);
      if (!destroyed) SND.crumble();
      spawnPuff(L.statueX, CFG.GROUND_Y - 100, 130);
    }, 420);

    if (destroyed) {
      setTimeout(function () {
        shake(true);
        SND.collapse();
        spawnPuff(L.statueX - 70, CFG.GROUND_Y, 150);
        spawnPuff(L.statueX + 70, CFG.GROUND_Y, 150);
        spawnPuff(L.statueX, CFG.GROUND_Y - 60, 190);
        spawnShards(L.statueX, CFG.GROUND_Y - 120, "stone", 16, 6);
      }, 700);
      setTimeout(function () { spawnSparkle(L.statueX, CFG.GROUND_Y - 180); }, 1500);
      setTimeout(function () { endGame(true); }, 2400);
    } else {
      banner(head ? "IN PIENA FACCIA! ×2" : "COLPITA!", head ? "gold" : "good", 1300);
      setTimeout(nextShot, 1600);
    }
  }

  function endGame(win) {
    state = "wait";
    SND.stopMusic();
    destroyRock();
    defendPlan = null;
    var bg = $("end-bg");
    if (win) {
      bg.style.backgroundImage = "url('assets/result-win.jpg')";
      bg.className = "end-bg";
      $("end-title").textContent = "STATUA ABBATTUTA!";
      $("end-sub").textContent = "Max sbatte Marmellino giù dal piedistallo — la festa impazzisce di gioia!";
      $("end-pc-value").textContent = "+" + CFG.PC_WIN;
      $("end-pc-value").style.color = "#ffd257";
      SND.win();
    } else {
      bg.style.backgroundImage = "url('assets/bg-menu.jpg')";
      bg.className = "end-bg lost";
      $("end-title").textContent = "LA STATUA RESISTE…";
      $("end-sub").textContent = "Barilotti finiti! Marmellino ti guarda dall'alto con il suo sorrisetto di pietra.";
      $("end-pc-value").textContent = String(CFG.PC_LOSE);
      $("end-pc-value").style.color = "#ff6b5a";
      SND.lose();
    }
    show("end");
  }

  // ---------------- EFFETTI ----------------
  function banner(txt, kind, ms) {
    bannerEl.textContent = txt;
    bannerEl.className = "banner " + kind;
    void bannerEl.offsetWidth;
    bannerEl.classList.add("show");
    setTimeout(function () { bannerEl.className = "banner"; }, ms || 1200);
  }

  function shake(big) {
    cameraEl.classList.remove("shake", "shake-big"); void cameraEl.offsetWidth;
    cameraEl.classList.add(big ? "shake-big" : "shake");
  }

  function spawnPuff(x, y, w) {
    var im = document.createElement("img");
    im.src = "assets/puff.png"; im.className = "fx-img";
    im.style.width = w + "px";
    im.style.left = (x - w / 2) + "px"; im.style.top = (y - w / 2 - 20) + "px";
    world.appendChild(im);
    requestAnimationFrame(function () {
      im.style.transform = "scale(1.5) translateY(-14px)";
      setTimeout(function () { im.style.opacity = "0"; }, 300);
    });
    setTimeout(function () { im.remove(); }, 800);
  }

  function spawnSparkle(x, y) {
    var im = document.createElement("img");
    im.src = "assets/sparkle.png"; im.className = "fx-img";
    im.style.width = "170px";
    im.style.left = (x - 85) + "px"; im.style.top = (y - 85) + "px";
    world.appendChild(im);
    requestAnimationFrame(function () {
      im.style.transform = "scale(1.35)";
      setTimeout(function () { im.style.opacity = "0"; }, 700);
    });
    setTimeout(function () { im.remove(); }, 1200);
  }

  function spawnShards(x, y, kind, n, speed) {
    for (var i = 0; i < n; i++) {
      var el = document.createElement("div");
      var sz = rnd(5, 12);
      if (kind === "wood" || kind === "stone") el.className = "shard " + kind;
      else { el.className = "shard"; el.style.background = kind; el.style.borderRadius = "50%"; }
      el.style.width = sz + "px"; el.style.height = sz * rnd(0.5, 1) + "px";
      world.appendChild(el);
      particles.push({
        el: el, x: x, y: y,
        vx: rnd(-speed, speed), vy: rnd(-speed * 1.4, -speed * 0.3),
        rot: rnd(0, 360), vr: rnd(-14, 14), life: rnd(38, 60)
      });
    }
  }
  function stepParticles(dt) {
    for (var i = particles.length - 1; i >= 0; i--) {
      var p = particles[i];
      p.vy += 0.42 * dt;
      p.x += p.vx * dt; p.y += p.vy * dt;
      p.rot += p.vr * dt; p.life -= dt;
      if (p.y > CFG.GROUND_Y + 6 || p.life <= 0) {
        p.el.remove(); particles.splice(i, 1); continue;
      }
      p.el.style.transform = "translate(" + p.x + "px," + p.y + "px) rotate(" + p.rot + "deg)";
      p.el.style.opacity = Math.min(1, p.life / 16);
    }
  }
  function clearParticles() {
    particles.forEach(function (p) { p.el.remove(); });
    particles = [];
  }

  // ================================================================
  //  AVVIO
  // ================================================================
  fit();
  lastT = performance.now();
  rafId = requestAnimationFrame(loop);

  // aggancio di debug per screenshot (#menu, #lvl, #g1/#g2/#g3). Innocuo in gioco.
  var h = location.hash;
  if (h === "#menu") { show("menu"); }
  else if (h === "#lvl") { drawLevel(); }
  else if (/^#g[123]$/.test(h)) { level = +h[2]; L = LEVELS[level]; startGame(true); }
  else if (/^#aim(\d+)?$/.test(h)) {
    level = 1; L = LEVELS[1]; startGame(true);
    var deg = h.length > 4 ? +h.slice(4) : 45;   // #aim / #aim45 / #aim70
    armEl.style.transform = "rotate(" + (-deg) + "deg)";
  }
  else { runIntro(); }
})();
