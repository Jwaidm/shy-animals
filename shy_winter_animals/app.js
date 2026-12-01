(function () {
  "use strict";

  // =========================================================
  // CONFIGURATION & STATE (WINTER EDITION)
  // =========================================================
  const STORAGE_KEY = "shy_winter_forest_settings_v1";

  const settings = {
    sensitivity: 100, // 35% .. 220%
    quietSeconds: 8,  // 3s .. 30s
    demoMode: false
  };

  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
    if (saved) {
      if (typeof saved.sensitivity === "number") settings.sensitivity = saved.sensitivity;
      if (typeof saved.quietSeconds === "number") settings.quietSeconds = saved.quietSeconds;
    }
  } catch (_) {
    // Ignore storage restrictions in private browsing / file://
  }

  function saveSettings() {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          sensitivity: settings.sensitivity,
          quietSeconds: settings.quietSeconds
        })
      );
    } catch (_) {}
  }

  // Staggered shyness: Snow Hare hides first, then Roe Deer, Red Fox, Hedgehog
  const animals = [
    {
      key: "hare",
      slotId: "slot-hare",
      coverId: "cover-hare",
      alertAt: 0.20,
      threshold: 0.28,
      recoveryFactor: 1.18,
      spot: { x: 585, y: 960 },
      state: "visible",
      loudHold: 0,
      calmProgress: 1
    },
    {
      key: "deer",
      slotId: "slot-deer",
      coverId: "cover-deer",
      alertAt: 0.32,
      threshold: 0.42,
      recoveryFactor: 1.04,
      spot: { x: 605, y: 760 },
      state: "visible",
      loudHold: 0,
      calmProgress: 1
    },
    {
      key: "fox",
      slotId: "slot-fox",
      coverId: "cover-fox",
      alertAt: 0.46,
      threshold: 0.56,
      recoveryFactor: 0.90,
      spot: { x: 968, y: 825 },
      state: "visible",
      loudHold: 0,
      calmProgress: 1
    },
    {
      key: "hedgehog",
      slotId: "slot-hedgehog",
      coverId: "cover-hedgehog",
      alertAt: 0.60,
      threshold: 0.72,
      recoveryFactor: 0.76,
      spot: { x: 938, y: 1020 },
      state: "visible",
      loudHold: 0,
      calmProgress: 1
    }
  ];

  // =========================================================
  // DOM ELEMENTS
  // =========================================================
  const svgEl = document.getElementById("forest-svg");
  const fxCanvas = document.getElementById("fx-canvas");
  const ctx = fxCanvas.getContext("2d");
  const puddleRipplesEl = document.getElementById("puddle-ripples");

  const startOverlay = document.getElementById("start-overlay");
  const securityNotice = document.getElementById("security-notice");
  const startMicBtn = document.getElementById("start-mic-btn");
  const startDemoBtn = document.getElementById("start-demo-btn");
  const resumePill = document.getElementById("resume-pill");

  const ambientIndicator = document.getElementById("ambient-indicator");
  const calmRing = document.getElementById("calm-ring");
  const reed1 = document.getElementById("reed-1");
  const reed2 = document.getElementById("reed-2");
  const reed3 = document.getElementById("reed-3");
  const reed4 = document.getElementById("reed-4");
  const reed5 = document.getElementById("reed-5");

  const demoBar = document.getElementById("demo-bar");
  const demoSlider = document.getElementById("demo-slider");

  const settingsBtn = document.getElementById("settings-btn");
  const settingsBackdrop = document.getElementById("settings-backdrop");
  const closeSettingsBtn = document.getElementById("close-settings-btn");
  const sensitivitySlider = document.getElementById("sensitivity-slider");
  const sensitivityVal = document.getElementById("sensitivity-val");
  const calibFill = document.getElementById("calib-fill");
  const quietTimeSlider = document.getElementById("quiet-time-slider");
  const quietTimeVal = document.getElementById("quiet-time-val");
  const demoToggle = document.getElementById("demo-toggle");

  animals.forEach((a) => {
    a.slotEl = document.getElementById(a.slotId);
    a.coverEl = document.getElementById(a.coverId);
    if (a.coverEl) {
      a.coverEl.addEventListener("animationend", (ev) => {
        if (ev.animationName === "bushRustle") {
          a.coverEl.classList.remove("is-rustling");
        }
      });
    }
  });

  // =========================================================
  // ADAPTIVE SVG CAMERA (Portrait iPhone <-> Wide Desktop)
  // =========================================================
  const camera = { vx: 0, vy: 0, vw: 1600, vh: 1200 };

  function updateCamera() {
    const w = window.innerWidth || 390;
    const h = window.innerHeight || 844;
    const aspect = w / h;

    // Guarantee central snowy clearing (x: ~520..1080, y: ~480..1185) is framed up-close
    const minStageW = 540;
    const minStageH = 685;

    let vw = Math.max(minStageW, minStageH * aspect);
    let vh = vw / aspect;

    if (vw > 1520) {
      vw = 1520;
      vh = 1520 / aspect;
    }
    if (vh > 1140) {
      vh = 1140;
      vw = 1140 * aspect;
    }

    const vx = 800 - vw / 2;
    const vy = Math.max(0, Math.min(1200 - vh, 1188 - vh));

    camera.vx = vx;
    camera.vy = vy;
    camera.vw = vw;
    camera.vh = vh;

    svgEl.setAttribute("viewBox", `${vx.toFixed(1)} ${vy.toFixed(1)} ${vw.toFixed(1)} ${vh.toFixed(1)}`);

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    fxCanvas.width = Math.round(w * dpr);
    fxCanvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function svgToScreen(sx, sy) {
    const w = window.innerWidth || 390;
    const h = window.innerHeight || 844;
    return {
      x: ((sx - camera.vx) / camera.vw) * w,
      y: ((sy - camera.vy) / camera.vh) * h
    };
  }

  window.addEventListener("resize", updateCamera);
  window.addEventListener("orientationchange", () => setTimeout(updateCamera, 120));
  updateCamera();

  // =========================================================
  // MICROPHONE & WEB AUDIO ENGINE
  // =========================================================
  let audioCtx = null;
  let analyser = null;
  let micStream = null;
  let floatBuf = null;
  let byteBuf = null;

  let isStarted = false;
  let startGraceTimer = 0;
  let smoothLevel = 0;
  let wakeLockSentinel = null;

  function canUseMicrophone() {
    return Boolean(
      window.isSecureContext &&
      navigator.mediaDevices &&
      typeof navigator.mediaDevices.getUserMedia === "function"
    );
  }

  if (!canUseMicrophone()) {
    securityNotice.hidden = false;
    securityNotice.innerHTML =
      "<strong>Hinweis zum Mikrofon:</strong> Browser auf dem iPhone erlauben den Mikrofonzugriff nur über eine sichere Verbindung (HTTPS / Home-Bildschirm-App), nicht direkt aus der Dateien-Vorschau. Du kannst hier sofort den <em>Demo-Modus</em> testen.";
  }

  async function requestWakeLock() {
    if (!("wakeLock" in navigator)) return;
    try {
      if (wakeLockSentinel) return;
      wakeLockSentinel = await navigator.wakeLock.request("screen");
      wakeLockSentinel.addEventListener("release", () => {
        wakeLockSentinel = null;
      });
    } catch (_) {}
  }

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && isStarted) {
      requestWakeLock();
      checkAudioState();
    }
  });

  function checkAudioState() {
    if (settings.demoMode || !isStarted) {
      resumePill.hidden = true;
      return;
    }
    const trackEnded =
      !micStream ||
      micStream.getAudioTracks().some((t) => t.readyState === "ended");
    const ctxSuspended =
      audioCtx && (audioCtx.state === "suspended" || audioCtx.state === "interrupted");

    resumePill.hidden = !(trackEnded || ctxSuspended);
  }

  async function startMicrophone() {
    if (!canUseMicrophone()) {
      enableDemoMode();
      return;
    }

    try {
      const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
      if (!audioCtx) {
        audioCtx = new AudioContextCtor();
        audioCtx.addEventListener("statechange", checkAudioState);
      }
      if (audioCtx.state !== "running") {
        await audioCtx.resume();
      }

      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: { ideal: false },
            noiseSuppression: { ideal: false },
            autoGainControl: { ideal: false }
          },
          video: false
        });
      } catch (_) {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      }

      if (micStream) {
        micStream.getTracks().forEach((t) => t.stop());
      }
      micStream = stream;
      micStream.getAudioTracks().forEach((t) => {
        t.addEventListener("ended", checkAudioState);
      });

      const source = audioCtx.createMediaStreamSource(stream);
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 1024;
      analyser.smoothingTimeConstant = 0.35;
      source.connect(analyser);

      if (typeof analyser.getFloatTimeDomainData === "function") {
        floatBuf = new Float32Array(analyser.fftSize);
      } else {
        byteBuf = new Uint8Array(analyser.fftSize);
      }

      settings.demoMode = false;
      demoToggle.checked = false;
      demoBar.hidden = true;
      resumePill.hidden = true;

      beginSession();
    } catch (err) {
      securityNotice.hidden = false;
      securityNotice.innerHTML =
        "<strong>Mikrofon nicht freigegeben:</strong> Bitte erlaube den Mikrofonzugriff in Safari oder nutze unten <em>Ohne Mikrofon testen</em>.";
    }
  }

  function enableDemoMode() {
    settings.demoMode = true;
    demoToggle.checked = true;
    demoBar.hidden = false;
    resumePill.hidden = true;
    if (micStream) {
      micStream.getTracks().forEach((t) => t.stop());
      micStream = null;
    }
    beginSession();
  }

  function beginSession() {
    isStarted = true;
    startGraceTimer = 1.1;
    startOverlay.classList.add("is-hidden");
    ambientIndicator.classList.add("is-visible");
    requestWakeLock();
  }

  function readRawAudioLevel() {
    if (!isStarted) return 0;

    if (settings.demoMode) {
      return Number(demoSlider.value) / 100;
    }

    if (!analyser || !audioCtx || audioCtx.state !== "running") {
      return 0;
    }

    let sumSq = 0;
    if (floatBuf) {
      analyser.getFloatTimeDomainData(floatBuf);
      for (let i = 0; i < floatBuf.length; i++) {
        const s = floatBuf[i];
        sumSq += s * s;
      }
      const rms = Math.sqrt(sumSq / floatBuf.length);
      return rmsToNormalized(rms);
    } else if (byteBuf) {
      analyser.getByteTimeDomainData(byteBuf);
      for (let i = 0; i < byteBuf.length; i++) {
        const s = (byteBuf[i] - 128) / 128;
        sumSq += s * s;
      }
      const rms = Math.sqrt(sumSq / byteBuf.length);
      return rmsToNormalized(rms);
    }
    return 0;
  }

  function rmsToNormalized(rms) {
    const db = 20 * Math.log10(Math.max(rms, 1e-5));
    const norm = (db - -54) / (-12 - -54);
    const scaled = Math.max(0, norm) * (settings.sensitivity / 100);
    return Math.min(1, Math.max(0, scaled));
  }

  // =========================================================
  // ANIMAL SHYNESS & RECOVERY LOGIC
  // =========================================================
  function triggerRustle(coverEl) {
    if (!coverEl) return;
    coverEl.classList.remove("is-rustling");
    void coverEl.getBoundingClientRect();
    coverEl.classList.add("is-rustling");
  }

  function setAnimalState(animal, nextState) {
    if (animal.state === nextState) return;
    const prev = animal.state;
    animal.state = nextState;
    animal.slotEl.setAttribute("data-state", nextState);

    if (
      nextState === "hidden" ||
      (prev === "hidden" && nextState === "peeking") ||
      (prev !== "visible" && nextState === "visible")
    ) {
      triggerRustle(animal.coverEl);
    }
  }

  function updateAnimals(dt, level) {
    const effectiveLevel = startGraceTimer > 0 ? Math.min(level, 0.12) : level;

    for (let i = 0; i < animals.length; i++) {
      const a = animals[i];

      if (a.state === "visible" || a.state === "alert") {
        if (effectiveLevel >= a.threshold) {
          a.loudHold += dt;
          if (a.loudHold >= 0.14) {
            a.loudHold = 0;
            a.calmProgress = 0;
            setAnimalState(a, "hidden");
          }
        } else {
          a.loudHold = Math.max(0, a.loudHold - dt * 2.5);
          setAnimalState(a, effectiveLevel >= a.alertAt ? "alert" : "visible");
        }
      } else {
        const quietCeiling = a.threshold * 0.80;
        const scareAgain = a.threshold * 0.92;
        const neededSeconds = Math.max(2, settings.quietSeconds * a.recoveryFactor);

        if (effectiveLevel >= scareAgain) {
          a.calmProgress = effectiveLevel >= a.threshold
            ? 0
            : Math.max(0, a.calmProgress - dt * 1.6);
          if (a.state === "peeking") {
            setAnimalState(a, "hidden");
          }
        } else if (effectiveLevel < quietCeiling) {
          a.calmProgress = Math.min(1, a.calmProgress + dt / neededSeconds);
          if (a.calmProgress >= 1) {
            setAnimalState(a, "visible");
          } else if (a.calmProgress >= 0.56) {
            setAnimalState(a, "peeking");
          }
        } else {
          a.calmProgress = Math.max(0, a.calmProgress - dt * 0.18);
        }
      }
    }
  }

  // =========================================================
  // WINTER ATMOSPHERIC VISUALS: ICE POND RIPPLES, SNOWFALL & SQUALLS
  // =========================================================
  const ripples = [];
  let rippleCooldown = 0;

  function updatePuddleRipples(dt, level) {
    rippleCooldown -= dt;
    if (isStarted && level > 0.07 && rippleCooldown <= 0 && ripples.length < 7) {
      const el = document.createElementNS("http://www.w3.org/2000/svg", "ellipse");
      const jitterX = (Math.random() - 0.5) * 30;
      const jitterY = (Math.random() - 0.5) * 5;
      el.setAttribute("cx", (775 + jitterX).toFixed(1));
      el.setAttribute("cy", (1096 + jitterY).toFixed(1));
      el.setAttribute("fill", "none");
      el.setAttribute("stroke", "#e3f4ff");
      el.setAttribute("stroke-width", (1.1 + level * 1.4).toFixed(2));
      puddleRipplesEl.appendChild(el);

      ripples.push({
        el,
        age: 0,
        life: 1.5 + (1 - level) * 0.7,
        maxRx: 20 + level * 48,
        strength: Math.min(0.78, 0.24 + level * 0.65)
      });

      rippleCooldown = Math.max(0.16, 0.72 - level * 0.56);
    }

    for (let i = ripples.length - 1; i >= 0; i--) {
      const r = ripples[i];
      r.age += dt;
      const t = r.age / r.life;
      if (t >= 1) {
        r.el.remove();
        ripples.splice(i, 1);
        continue;
      }
      const ease = 1 - Math.pow(1 - t, 2);
      const rx = 4 + r.maxRx * ease;
      const ry = rx * 0.25;
      const alpha = r.strength * (1 - t);
      r.el.setAttribute("rx", rx.toFixed(1));
      r.el.setAttribute("ry", ry.toFixed(1));
      r.el.setAttribute("opacity", alpha.toFixed(2));
    }
  }

  // Ambient Snowflakes, Sparkling Frost Motes, Star Crystals & Blizzard Gusts
  const snowflakes = [];
  const frostMotes = [];
  const starCrystals = [];
  const squallFlakes = [];
  const gusts = [];

  for (let i = 0; i < 46; i++) {
    snowflakes.push({
      rx: Math.random(),
      ry: Math.random(),
      radius: 1.3 + Math.random() * 2.6,
      fallSpeed: 22 + Math.random() * 34,
      swayAmp: 10 + Math.random() * 18,
      swayFreq: 0.7 + Math.random() * 1.1,
      phase: Math.random() * Math.PI * 2,
      alpha: 0.45 + Math.random() * 0.45
    });
  }

  for (let i = 0; i < 22; i++) {
    frostMotes.push({
      sx: 500 + Math.random() * 600,
      sy: 320 + Math.random() * 720,
      vx: (Math.random() - 0.5) * 10,
      vy: -4 - Math.random() * 8,
      phase: Math.random() * Math.PI * 2,
      size: 1.6 + Math.random() * 2.0
    });
  }

  for (let i = 0; i < 4; i++) {
    starCrystals.push({
      sx: 615 + i * 115,
      sy: 380 + (i % 2) * 190,
      vy: 14 + (i % 3) * 5,
      rot: Math.random() * Math.PI,
      vRot: (i % 2 === 0 ? 1 : -1) * 0.45,
      size: 5.5 + (i % 2) * 1.8,
      phase: i * 1.7
    });
  }

  function drawSixPointCrystal(x, y, radius, rot, alpha) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.strokeStyle = `rgba(235, 248, 255, ${alpha.toFixed(3)})`;
    ctx.lineWidth = 1.25;
    ctx.lineCap = "round";
    for (let a = 0; a < 3; a++) {
      const ang = (a * Math.PI) / 3;
      const dx = Math.cos(ang) * radius;
      const dy = Math.sin(ang) * radius;
      ctx.beginPath();
      ctx.moveTo(-dx, -dy);
      ctx.lineTo(dx, dy);
      ctx.stroke();
    }
    ctx.restore();
  }

  function renderParticles(dt, timeSec, level) {
    const w = window.innerWidth || 390;
    const h = window.innerHeight || 844;
    ctx.clearRect(0, 0, w, h);

    // 1. Continuous Natural Snowfall (vertical & peaceful when quiet, wind-driven when loud)
    const windPushX = level * 290;
    const extraFall = 1 + level * 0.85;
    for (let i = 0; i < snowflakes.length; i++) {
      const sf = snowflakes[i];
      const swayVx = Math.sin(timeSec * sf.swayFreq + sf.phase) * sf.swayAmp;
      sf.rx += ((swayVx + windPushX) * dt) / Math.max(w, 300);
      sf.ry += (sf.fallSpeed * extraFall * dt) / Math.max(h, 400);

      if (sf.ry > 1.03) {
        sf.ry = -0.03;
        sf.rx = Math.random();
      }
      if (sf.rx > 1.04) sf.rx -= 1.08;
      if (sf.rx < -0.04) sf.rx += 1.08;

      const px = sf.rx * w;
      const py = sf.ry * h;

      ctx.fillStyle = `rgba(244, 250, 255, ${sf.alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(px, py, sf.radius, 0, Math.PI * 2);
      ctx.fill();
    }

    // 2. Calm Diamond-Dust Frost Glints & Floating 6-Pointed Snow Crystals (when quiet)
    const calmFactor = Math.max(0, 1 - level * 2.1);
    if (calmFactor > 0.02) {
      for (let i = 0; i < frostMotes.length; i++) {
        const m = frostMotes[i];
        m.sx += (m.vx + Math.sin(timeSec * 0.8 + m.phase) * 7) * dt;
        m.sy += m.vy * dt;

        if (m.sy < 260) {
          m.sy = 1060;
          m.sx = 500 + Math.random() * 600;
        }
        if (m.sx < 460) m.sx = 1140;
        if (m.sx > 1140) m.sx = 460;

        const pos = svgToScreen(m.sx, m.sy);
        const pulse = 0.4 + 0.6 * Math.sin(timeSec * 2.6 + m.phase);
        const alpha = calmFactor * pulse * 0.82;

        const grad = ctx.createRadialGradient(pos.x, pos.y, 0, pos.x, pos.y, m.size * 4.0);
        grad.addColorStop(0, `rgba(235, 250, 255, ${alpha.toFixed(3)})`);
        grad.addColorStop(0.5, `rgba(175, 224, 255, ${(alpha * 0.42).toFixed(3)})`);
        grad.addColorStop(1, "rgba(175, 224, 255, 0)");

        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, m.size * 4.0, 0, Math.PI * 2);
        ctx.fill();
      }

      for (let i = 0; i < starCrystals.length; i++) {
        const sc = starCrystals[i];
        sc.sy += sc.vy * dt;
        sc.sx += (Math.sin(timeSec * 0.7 + sc.phase) * 12 + level * 140) * dt;
        sc.rot += sc.vRot * dt;

        if (sc.sy > 1060) {
          sc.sy = 260;
          sc.sx = 560 + Math.random() * 480;
        }
        const sp = svgToScreen(sc.sx, sc.sy);
        drawSixPointCrystal(sp.x, sp.y, sc.size, sc.rot, calmFactor * 0.72);
      }
    }

    // 3. Calm Recovery Ice-Glow Motes gathering around hiding spots
    for (let i = 0; i < animals.length; i++) {
      const a = animals[i];
      if ((a.state === "hidden" || a.state === "peeking") && a.calmProgress > 0.08) {
        const count = Math.ceil(a.calmProgress * 4);
        for (let k = 0; k < count; k++) {
          const angle = timeSec * 1.4 + k * ((Math.PI * 2) / 4) + i;
          const ox = a.spot.x + Math.cos(angle) * 28;
          const oy = a.spot.y + Math.sin(angle * 1.3) * 18 - a.calmProgress * 14;
          const p = svgToScreen(ox, oy);
          const glowAlpha = Math.min(0.88, a.calmProgress * 0.88);

          ctx.fillStyle = `rgba(205, 238, 255, ${glowAlpha.toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(p.x, p.y, 2.5, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    // 4. Blizzard Snow Squall Flurries & Icy Wind Streaks when noise rises
    if (level > 0.22 && squallFlakes.length < 34 && Math.random() < level * 0.65) {
      squallFlakes.push({
        x: -20,
        y: Math.random() * h * 0.92,
        vx: (240 + Math.random() * 280) * (0.6 + level),
        vy: 18 + Math.random() * 45,
        r: 2.0 + Math.random() * 2.8,
        alpha: 0.55 + Math.random() * 0.35
      });
    }

    if (level > 0.28 && gusts.length < 12 && Math.random() < level * 0.4) {
      gusts.push({
        x: -130,
        y: h * (0.15 + Math.random() * 0.72),
        len: 85 + Math.random() * 125,
        speed: 520 + level * 500,
        alpha: Math.min(0.28, (level - 0.22) * 0.38)
      });
    }

    for (let i = gusts.length - 1; i >= 0; i--) {
      const g = gusts[i];
      g.x += g.speed * dt;
      if (g.x - g.len > w + 40) {
        gusts.splice(i, 1);
        continue;
      }
      ctx.strokeStyle = `rgba(220, 240, 255, ${g.alpha.toFixed(3)})`;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(g.x, g.y);
      ctx.quadraticCurveTo(g.x - g.len * 0.5, g.y - 5, g.x - g.len, g.y + 3);
      ctx.stroke();
    }

    for (let i = squallFlakes.length - 1; i >= 0; i--) {
      const sf = squallFlakes[i];
      sf.x += sf.vx * dt;
      sf.y += (sf.vy + Math.sin(timeSec * 6 + i) * 20) * dt;

      if (sf.x > w + 30 || sf.y > h + 30) {
        squallFlakes.splice(i, 1);
        continue;
      }

      ctx.save();
      ctx.translate(sf.x, sf.y);
      ctx.rotate(0.08);
      ctx.fillStyle = `rgba(238, 248, 255, ${sf.alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.ellipse(0, 0, sf.r * 2.2, sf.r * 0.75, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  // =========================================================
  // MINIMAL HUD & ATMOSPHERE VARIABLES UPDATE
  // =========================================================
  const RING_CIRCUMFERENCE = 2 * Math.PI * 30; // r=30 -> 188.5

  function updateHudAndMood(level, timeSec) {
    const rootStyle = document.documentElement.style;
    const wind = Math.min(1, level * 1.15);
    const sunOpacity = Math.max(0.16, 0.94 - level * 0.8);
    const stormTint = Math.max(0, Math.min(0.68, (level - 0.22) * 0.88));

    rootStyle.setProperty("--wind", wind.toFixed(3));
    rootStyle.setProperty("--sun-opacity", sunOpacity.toFixed(3));
    rootStyle.setProperty("--storm-tint", stormTint.toFixed(3));

    const w1 = isStarted ? 0.5 + 0.5 * Math.sin(timeSec * 3.1) : 0;
    const w2 = isStarted ? 0.5 + 0.5 * Math.sin(timeSec * 3.8 + 1.1) : 0;
    const w3 = isStarted ? 0.5 + 0.5 * Math.sin(timeSec * 3.4 + 2.2) : 0;

    const h1 = 6 + Math.min(19, level * 23 + w1 * 2.0);
    const h2 = 8 + Math.min(24, level * 30 + w2 * 2.6);
    const h3 = 10 + Math.min(27, level * 36 + w3 * 3.0);
    const h4 = 8 + Math.min(24, level * 29 + (1 - w1) * 2.6);
    const h5 = 6 + Math.min(19, level * 22 + (1 - w2) * 2.0);

    reed1.style.height = `${h1.toFixed(1)}px`;
    reed2.style.height = `${h2.toFixed(1)}px`;
    reed3.style.height = `${h3.toFixed(1)}px`;
    reed4.style.height = `${h4.toFixed(1)}px`;
    reed5.style.height = `${h5.toFixed(1)}px`;

    const isLoud = level >= animals[0].threshold;
    const isAlert = !isLoud && level >= animals[0].alertAt;
    ambientIndicator.classList.toggle("is-loud", isLoud);
    ambientIndicator.classList.toggle("is-alert", isAlert);

    let hiddenCount = 0;
    let progressSum = 0;
    for (let i = 0; i < animals.length; i++) {
      if (animals[i].state === "hidden" || animals[i].state === "peeking") {
        hiddenCount++;
        progressSum += animals[i].calmProgress;
      }
    }

    ambientIndicator.classList.toggle("has-hidden", hiddenCount > 0);

    if (hiddenCount > 0) {
      const avgProgress = progressSum / hiddenCount;
      const offset = RING_CIRCUMFERENCE * (1 - avgProgress);
      calmRing.style.opacity = "0.95";
      calmRing.style.strokeDashoffset = offset.toFixed(2);
    } else {
      calmRing.style.opacity = "0";
      calmRing.style.strokeDashoffset = RING_CIRCUMFERENCE.toFixed(2);
    }

    if (!settingsBackdrop.hidden) {
      calibFill.style.width = `${Math.min(100, level * 100).toFixed(1)}%`;
    }
  }

  // =========================================================
  // MAIN ANIMATION LOOP
  // =========================================================
  let lastTime = performance.now();

  function tick(now) {
    const dt = Math.min(0.08, Math.max(0.001, (now - lastTime) / 1000));
    lastTime = now;
    const timeSec = now / 1000;

    if (startGraceTimer > 0) {
      startGraceTimer = Math.max(0, startGraceTimer - dt);
    }

    const raw = readRawAudioLevel();
    const alpha = raw > smoothLevel ? 0.36 : 0.055;
    smoothLevel += (raw - smoothLevel) * alpha;
    if (smoothLevel < 0.002) smoothLevel = 0;

    if (isStarted) {
      updateAnimals(dt, smoothLevel);
    }
    updatePuddleRipples(dt, smoothLevel);
    renderParticles(dt, timeSec, smoothLevel);
    updateHudAndMood(smoothLevel, timeSec);

    requestAnimationFrame(tick);
  }

  requestAnimationFrame(tick);

  // =========================================================
  // UI CONTROLS & SETTINGS BINDINGS
  // =========================================================
  startMicBtn.addEventListener("click", () => {
    startMicrophone();
  });

  startDemoBtn.addEventListener("click", () => {
    enableDemoMode();
  });

  resumePill.addEventListener("click", () => {
    startMicrophone();
  });

  function openSettings() {
    settingsBackdrop.hidden = false;
  }

  function closeSettings() {
    settingsBackdrop.hidden = true;
  }

  settingsBtn.addEventListener("click", openSettings);
  ambientIndicator.addEventListener("click", openSettings);
  closeSettingsBtn.addEventListener("click", closeSettings);

  settingsBackdrop.addEventListener("click", (e) => {
    if (e.target === settingsBackdrop) {
      closeSettings();
    }
  });

  sensitivitySlider.value = String(settings.sensitivity);
  sensitivityVal.textContent = `${settings.sensitivity}%`;

  quietTimeSlider.value = String(settings.quietSeconds);
  quietTimeVal.textContent = `${settings.quietSeconds} s`;

  sensitivitySlider.addEventListener("input", () => {
    settings.sensitivity = Number(sensitivitySlider.value);
    sensitivityVal.textContent = `${settings.sensitivity}%`;
    saveSettings();
  });

  quietTimeSlider.addEventListener("input", () => {
    settings.quietSeconds = Number(quietTimeSlider.value);
    quietTimeVal.textContent = `${settings.quietSeconds} s`;
    saveSettings();
  });

  demoToggle.addEventListener("change", () => {
    if (demoToggle.checked) {
      enableDemoMode();
    } else {
      startMicrophone();
    }
  });

  // =========================================================
  // iOS HOME SCREEN ICON & SCOPED OFFLINE SERVICE WORKER
  // =========================================================
  function generateAppleTouchIcon() {
    const img = new Image();
    img.onload = () => {
      try {
        const c = document.createElement("canvas");
        c.width = 180;
        c.height = 180;
        const ic = c.getContext("2d");
        ic.drawImage(img, 0, 0, 180, 180);
        const link = document.getElementById("apple-touch-icon");
        if (link) link.href = c.toDataURL("image/png");
      } catch (_) {}
    };
    img.src = "./icon.svg";
  }
  generateAppleTouchIcon();

  if (
    "serviceWorker" in navigator &&
    (location.protocol === "https:" ||
      location.hostname === "localhost" ||
      location.hostname === "127.0.0.1")
  ) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./sw.js", { scope: "./" }).catch(() => {});
    });
  }
})();
