/**
 * App-logica: schermen, compatibiliteitscontrole, foutmeldingen en
 * het welkomstscherm-effect. De AR-engine (ar.js) wordt pas geladen
 * wanneer de gebruiker op Start tikt.
 */
import { CONFIG } from './config.js';

const $ = (sel) => document.querySelector(sel);
const T = CONFIG.text;

const screens = {
  welcome: $('#welcome'),
  ar: $('#ar'),
  error: $('#error'),
};

const ui = {
  startBtn: $('#start-btn'),
  exitBtn: $('#exit-btn'),
  soundBtn: $('#sound-btn'),
  retryBtn: $('#retry-btn'),
  backBtn: $('#back-btn'),
  loading: $('#ar-loading'),
  scanning: $('#ar-scanning'),
  found: $('#ar-found'),
  warning: $('#welcome-warning'),
  errorMsg: $('#error-message'),
  container: $('#ar-container'),
  sceneBar: $('#scene-bar'),
};

/* ---------------- Scènekeuze ---------------- */
// Volgorde: ?scene=<id> in de URL → laatst gekozen scène → defaultScene
const SCENE_KEY = 'kerstkaart.scene';
const sceneIds = CONFIG.scenes.map((s) => s.id);
function initialScene() {
  const fromUrl = new URLSearchParams(location.search).get('scene');
  if (sceneIds.includes(fromUrl)) return fromUrl;
  try {
    const saved = localStorage.getItem(SCENE_KEY);
    if (sceneIds.includes(saved)) return saved;
  } catch {}
  return sceneIds.includes(CONFIG.defaultScene) ? CONFIG.defaultScene : sceneIds[0];
}
let currentScene = initialScene();

const sceneButtons = new Map();
ui.sceneBar.setAttribute('aria-label', T.sceneBarLabel);
ui.sceneBar.hidden = CONFIG.scenes.length < 2;
for (const s of CONFIG.scenes) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'scene-btn';
  b.dataset.scene = s.id;
  const icon = document.createElement('span');
  icon.className = 'icon';
  icon.setAttribute('aria-hidden', 'true');
  icon.textContent = s.icon || '✨';
  const label = document.createElement('span');
  label.textContent = s.label;
  b.append(icon, label);
  b.addEventListener('click', () => selectScene(s.id));
  ui.sceneBar.appendChild(b);
  sceneButtons.set(s.id, b);
}

function markScene(id, loading = false) {
  for (const [sid, b] of sceneButtons) {
    b.setAttribute('aria-pressed', String(sid === id));
    b.classList.toggle('loading', loading && sid === id);
  }
}
markScene(currentScene);

async function selectScene(id) {
  if (id === currentScene && experience?.active) return;
  currentScene = id;
  markScene(id);
  try {
    localStorage.setItem(SCENE_KEY, id);
  } catch {}
  if (!experience) return;
  try {
    await experience.setScene(id);
  } catch (err) {
    console.error(err);
    showToast(T.errors.sceneLoad);
  }
}

/* ---------------- Teksten invullen ---------------- */
document.title = T.pageTitle;
document.querySelectorAll('[data-text]').forEach((el) => {
  const v = T[el.dataset.text];
  if (typeof v === 'string') el.textContent = v;
});
const steps = $('#welcome-steps');
T.welcomeInstructions.forEach((line) => {
  const li = document.createElement('li');
  li.textContent = line;
  steps.appendChild(li);
});
// Scan-kader in de verhouding van de kaart
document.querySelector('.scan-frame').style.aspectRatio = `1 / ${CONFIG.tracking.aspect}`;

/* ---------------- Schermwissels ---------------- */
function show(name) {
  for (const [key, el] of Object.entries(screens)) el.classList.toggle('visible', key === name);
  welcomeSnow.setRunning(name === 'welcome' || name === 'error');
}

function showError(code) {
  ui.errorMsg.textContent = T.errors[code] || T.errors.generic;
  // "Opnieuw proberen" heeft geen zin als het toestel het niet ondersteunt
  ui.retryBtn.hidden = ['insecure', 'noCamera', 'noWebGL', 'oldBrowser'].includes(code);
  show('error');
}

/* ---------------- Compatibiliteit ---------------- */
function checkSupport() {
  if (!window.isSecureContext) return 'insecure';
  if (!(HTMLScriptElement.supports && HTMLScriptElement.supports('importmap'))) return 'oldBrowser';
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return 'noCamera';
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2') || c.getContext('webgl');
    if (!gl) return 'noWebGL';
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  } catch {
    return 'noWebGL';
  }
  return null;
}

function isInAppBrowser() {
  const ua = navigator.userAgent || '';
  return /FBAN|FBAV|FB_IAB|Instagram|Line\/|Snapchat|MicroMessenger|LinkedInApp|TikTok|musical_ly|; wv\)/i.test(ua);
}

const supportProblem = checkSupport();
if (supportProblem) {
  ui.warning.textContent = T.errors[supportProblem];
  ui.warning.hidden = false;
} else if (isInAppBrowser()) {
  ui.warning.textContent = T.errors.inApp;
  ui.warning.hidden = false;
}

/* ---------------- AR starten / stoppen ---------------- */
let experience = null;
let arModulePromise = null;
let foundTimer = null;

function loadARModule() {
  // Dynamisch laden; een fout hier (bv. netwerk) wordt netjes opgevangen.
  arModulePromise ??= import('./ar.js').catch((err) => {
    arModulePromise = null;
    throw err;
  });
  return arModulePromise;
}

// Alvast op de achtergrond voorladen zodat de start sneller gaat.
if (!supportProblem) {
  const idle = window.requestIdleCallback || ((fn) => setTimeout(fn, 800));
  idle(() => loadARModule().catch(() => {}));
}

function setSoundLabel() {
  const muted = experience?.sound?.muted;
  ui.soundBtn.textContent = muted ? `🔇 ${T.muteOff}` : `🔊 ${T.muteOn}`;
  ui.soundBtn.setAttribute('aria-pressed', String(!muted));
}

/** Korte melding onderaan (bv. "Gevonden!"). */
function showToast(text) {
  ui.found.textContent = text;
  ui.found.hidden = false;
  ui.found.style.animation = 'none';
  void ui.found.offsetWidth; // herstart CSS-animatie
  ui.found.style.animation = '';
  clearTimeout(foundTimer);
  foundTimer = setTimeout(() => (ui.found.hidden = true), 1800);
}

function onARState(state) {
  switch (state) {
    case 'loading':
      ui.loading.hidden = false;
      ui.scanning.hidden = true;
      break;
    case 'scanning':
    case 'lost':
      ui.loading.hidden = true;
      ui.scanning.hidden = false;
      break;
    case 'found':
      ui.loading.hidden = true;
      ui.scanning.hidden = true;
      showToast(T.found);
      break;
    case 'sceneLoading':
      markScene(currentScene, true);
      break;
    case 'sceneReady':
      markScene(currentScene, false);
      break;
    case 'modelFallback':
      console.warn(T.errors.modelLoad);
      break;
    case 'resume':
      // Camera werd door het systeem gestopt (bv. app gewisseld) → herstarten
      restartAR();
      break;
  }
}

async function startAR() {
  if (supportProblem) {
    showError(supportProblem);
    return;
  }
  ui.startBtn.disabled = true;
  show('ar');
  ui.loading.hidden = false;
  ui.scanning.hidden = true;
  ui.found.hidden = true;

  try {
    const { ARExperience } = await loadARModule();
    experience ??= new ARExperience(ui.container, onARState, currentScene);
    experience.sceneId = currentScene;
    // Audio ontgrendelen binnen de tik van de gebruiker
    experience.unlockAudio();
    const hasAudio = CONFIG.audio.chimeOnFound || CONFIG.audio.music;
    ui.soundBtn.hidden = !hasAudio;
    setSoundLabel();
    await experience.start();
  } catch (err) {
    if (err?.code === 'cancelled') return; // gebruiker stopte zelf
    console.error(err);
    experience?.stop();
    showError(err?.code || 'generic');
  } finally {
    ui.startBtn.disabled = false;
  }
}

function stopAR() {
  experience?.stop();
  clearTimeout(foundTimer);
  show('welcome');
}

async function restartAR() {
  experience?.stop();
  await startAR();
}

ui.startBtn.addEventListener('click', startAR);
ui.exitBtn.addEventListener('click', stopAR);
ui.retryBtn.addEventListener('click', startAR);
ui.backBtn.addEventListener('click', () => show('welcome'));
ui.soundBtn.addEventListener('click', () => {
  if (!experience) return;
  experience.setMuted(!experience.sound.muted);
  setSoundLabel();
});

// Camera altijd vrijgeven als de pagina verlaten wordt.
window.addEventListener('pagehide', () => experience?.stop());

/* ---------------- Welkomstscherm: vallende sneeuw ---------------- */
const welcomeSnow = (() => {
  const canvas = $('#welcome-snow');
  const enabled =
    CONFIG.welcomeSnow.enabled && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const ctx = canvas.getContext('2d');
  let flakes = [];
  let raf = 0;
  let running = false;
  let w = 0;
  let h = 0;

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = canvas.clientWidth;
    h = canvas.clientHeight;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function init() {
    resize();
    flakes = Array.from({ length: CONFIG.welcomeSnow.flakes }, () => ({
      x: Math.random() * w,
      y: Math.random() * h,
      r: 1 + Math.random() * 3,
      s: 20 + Math.random() * 50,
      p: Math.random() * Math.PI * 2,
    }));
  }

  let last = 0;
  function frame(t) {
    const dt = Math.min((t - last) / 1000, 0.05);
    last = t;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.beginPath();
    for (const f of flakes) {
      f.y += f.s * dt;
      f.x += Math.sin(t / 1000 + f.p) * 12 * dt;
      if (f.y > h + 5) {
        f.y = -5;
        f.x = Math.random() * w;
      }
      ctx.moveTo(f.x + f.r, f.y);
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
    }
    ctx.fill();
    raf = requestAnimationFrame(frame);
  }

  if (enabled) {
    init();
    window.addEventListener('resize', resize);
  }

  return {
    setRunning(on) {
      if (!enabled || on === running) return;
      running = on;
      if (on) {
        last = performance.now();
        raf = requestAnimationFrame(frame);
      } else {
        cancelAnimationFrame(raf);
      }
    },
  };
})();

show('welcome');
