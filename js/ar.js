/**
 * AR-engine: MindAR image tracking + Three.js rendering.
 * Wordt pas geladen (dynamic import) wanneer de gebruiker op "Start" tikt,
 * zodat het welkomstscherm meteen verschijnt.
 *
 * Deze module bevat GEEN kaart-specifieke instellingen: alles komt uit config.js.
 */
import * as THREE from 'three';
import { MindARThree } from './vendor/mindar/mindar-image-three.prod.js';
import { CONFIG } from './config.js';
import { createScene, preloadScene } from './scenes.js';

/* ------------------------------------------------------------------ */
/*  Camera-fouten opvangen                                              */
/*  MindAR verliest de oorspronkelijke foutmelding van getUserMedia;    */
/*  we wikkelen de functie in om de echte fout (bv. NotAllowedError)    */
/*  te bewaren en om alle geopende streams zeker te kunnen stoppen.     */
/* ------------------------------------------------------------------ */
let lastCameraError = null;
let acceptStreams = false; // false = een stream die (te laat) binnenkomt meteen stoppen
const openStreams = new Set();
if (navigator.mediaDevices?.getUserMedia && !navigator.mediaDevices.__wrapped) {
  // __origGUM is looked up at call time (makes it possible to simulate a camera in tests)
  navigator.mediaDevices.__origGUM = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = (constraints) =>
    navigator.mediaDevices.__origGUM(constraints).then(
      (stream) => {
        if (!acceptStreams) {
          stream.getTracks().forEach((t) => t.stop());
          throw new DOMException('AR gestopt', 'AbortError');
        }
        openStreams.add(stream);
        return stream;
      },
      (err) => {
        lastCameraError = err;
        throw err;
      },
    );
  navigator.mediaDevices.__wrapped = true;
}

function stopAllStreams() {
  for (const s of openStreams) s.getTracks().forEach((t) => t.stop());
  openStreams.clear();
}

export class ARError extends Error {
  constructor(code, cause) {
    super(code);
    this.code = code;
    this.cause = cause;
  }
}

function cameraErrorCode(err) {
  switch (err?.name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
    case 'SecurityError':
      return 'permissionDenied';
    case 'NotFoundError':
    case 'DevicesNotFoundError':
    case 'OverconstrainedError':
      return 'cameraNotFound';
    case 'NotReadableError':
    case 'TrackStartError':
    case 'AbortError':
      return 'cameraInUse';
    default:
      return 'cameraGeneric';
  }
}

/** Subklasse die niets meer doet na dispose (MindAR verwijdert zijn resize-listener niet). */
class SafeMindARThree extends MindARThree {
  resize() {
    if (this._disposed) return;
    super.resize();
  }
}

/* ------------------------------------------------------------------ */
/*  Geluid                                                              */
/* ------------------------------------------------------------------ */
class Sound {
  constructor() {
    this.muted = !CONFIG.audio.enabledByDefault;
    this.ctx = null;
    this.music = null;
  }
  /** Moet aangeroepen worden tijdens een tik van de gebruiker (autoplay-regels). */
  unlock() {
    try {
      this.ctx ??= new (window.AudioContext || window.webkitAudioContext)();
      this.ctx.resume();
    } catch {
      /* geen audio beschikbaar */
    }
    if (CONFIG.audio.music && !this.music) {
      this.music = new Audio(CONFIG.audio.music);
      this.music.loop = true;
      this.music.volume = CONFIG.audio.musicVolume;
      this.music.preload = 'auto';
    }
  }
  playMusic() {
    if (this.music && !this.muted) this.music.play().catch(() => {});
  }
  pauseMusic() {
    this.music?.pause();
  }
  setMuted(m) {
    this.muted = m;
    if (m) this.pauseMusic();
  }
  chime() {
    if (this.muted || !CONFIG.audio.chimeOnFound || !this.ctx) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    [1318.5, 1760, 2093].forEach((f, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'sine';
      o.frequency.value = f;
      const t0 = now + i * 0.09;
      g.gain.setValueAtTime(0, t0);
      g.gain.linearRampToValueAtTime(0.12, t0 + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 1.2);
      o.connect(g).connect(ctx.destination);
      o.start(t0);
      o.stop(t0 + 1.3);
    });
  }
  stop() {
    this.pauseMusic();
  }
}

/* ------------------------------------------------------------------ */
/*  AR-ervaring                                                         */
/* ------------------------------------------------------------------ */
export class ARExperience {
  /**
   * @param {HTMLElement} container
   * @param {(state: 'loading'|'scanning'|'found'|'lost') => void} onState
   */
  constructor(container, onState, sceneId = CONFIG.defaultScene) {
    this.container = container;
    this.onState = onState;
    this.mindar = null;
    this.running = false;
    this.sound = new Sound();
    this.sceneId = this._sceneConfig(sceneId).id;
    this.active = null; // actieve scène-instantie
    this._sceneToken = 0;
    this._onVisibility = this._onVisibility.bind(this);
  }

  _sceneConfig(id) {
    return CONFIG.scenes.find((s) => s.id === id) || CONFIG.scenes[0];
  }

  _disposeActive() {
    if (!this.active) return;
    this.root?.remove(this.active.object);
    try {
      this.active.dispose();
    } catch (err) {
      console.warn(err);
    }
    this.active = null;
  }

  /**
   * Wissel van scène. Mag ook vóór start() aangeroepen worden (onthoudt dan de keuze).
   * Snel na elkaar wisselen is veilig: enkel de laatste keuze wordt getoond.
   */
  async setScene(id) {
    const cfg = this._sceneConfig(id);
    this.sceneId = cfg.id;
    if (!this.root) return; // nog niet gestart
    const token = ++this._sceneToken;
    this.onState('sceneLoading');
    let instance;
    try {
      instance = await createScene(cfg, { aspect: this.aspect });
    } finally {
      if (token === this._sceneToken) this.onState('sceneReady');
    }
    if (token !== this._sceneToken || !this.root) {
      instance.dispose(); // intussen andere scène gekozen of gestopt
      return;
    }
    this._disposeActive();
    this.active = instance;
    this.root.add(instance.object);
    if (instance.fallback) this.onState('modelFallback');
    if (this.found) instance.onFound(); // kaart is al in beeld: meteen animeren
    // Assets van de andere scènes op de achtergrond voorladen
    CONFIG.scenes.forEach((s) => preloadScene(s));
  }

  unlockAudio() {
    this.sound.unlock();
  }

  /** Start de AR-ervaring. Gooit een ARError bij problemen. */
  async start() {
    // Een vorige (geannuleerde) start die nog bezig is eerst laten afronden.
    if (this._busy) await this._busy.catch(() => {});
    if (this.running) return;
    this._busy = this._start();
    try {
      await this._busy;
    } finally {
      this._busy = null;
    }
  }

  async _start() {
    this.running = true;
    this._cancelled = false;
    lastCameraError = null;
    acceptStreams = true;
    this.onState('loading');
    const { tracking } = CONFIG;

    // 1) Doelbestand (.mind) zelf ophalen zodat we fouten netjes kunnen melden.
    let targetUrl;
    try {
      const res = await fetch(tracking.targetFile, { cache: 'no-cache' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = await res.arrayBuffer();
      if (buf.byteLength < 100) throw new Error('Leeg .mind-bestand');
      targetUrl = URL.createObjectURL(new Blob([buf]));
    } catch (err) {
      this.running = false;
      acceptStreams = false;
      throw new ARError('targetLoad', err);
    }
    if (this._cancelled) {
      URL.revokeObjectURL(targetUrl);
      this.running = false;
      acceptStreams = false;
      throw new ARError('cancelled');
    }

    // 2) Assets van de gekozen scène alvast laden (parallel met camera-opstart).
    preloadScene(this._sceneConfig(this.sceneId));

    // 3) MindAR + Three.js opzetten.
    const mindar = new SafeMindARThree({
      container: this.container,
      imageTargetSrc: targetUrl,
      maxTrack: 1,
      uiLoading: 'no',
      uiScanning: 'no',
      uiError: 'no',
      filterMinCF: tracking.filterMinCF,
      filterBeta: tracking.filterBeta,
      warmupTolerance: tracking.warmupTolerance,
      missTolerance: tracking.missTolerance,
    });
    this.mindar = mindar;
    this._targetUrl = targetUrl;

    const { renderer, scene, camera } = mindar;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, CONFIG.render.maxPixelRatio));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = CONFIG.render.toneMappingExposure;

    // Licht
    scene.add(new THREE.HemisphereLight(0xfff4e0, 0x223344, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(0.5, 1, 1.5);
    scene.add(sun);

    // Anker op de kaart
    const anchor = mindar.addAnchor(tracking.targetIndex);
    this.anchor = anchor;

    // Inhoud van de actieve scène hangt onder 'root'.
    const root = new THREE.Group();
    anchor.group.add(root);
    this.root = root;

    // 4) Camera + tracking starten (met time-out als vangnet).
    try {
      await withTimeout(mindar.start(), 45000);
    } catch (err) {
      const camErr = lastCameraError;
      this._teardown();
      if (this._cancelled) throw new ARError('cancelled');
      if (camErr) throw new ARError(cameraErrorCode(camErr), camErr);
      if (err?.message === 'timeout') throw new ARError('generic', err);
      throw new ARError('cameraGeneric', err);
    }
    if (this._cancelled) {
      this._teardown();
      throw new ARError('cancelled');
    }

    // Echte verhouding van het doel (hoogte/breedte) uit het .mind-bestand
    const dims = mindar.controller?.markerDimensions?.[tracking.targetIndex];
    this.aspect = dims ? dims[1] / dims[0] : tracking.aspect;

    // 5) Gekozen scène bouwen
    this.found = false;
    try {
      await this.setScene(this.sceneId);
    } catch (err) {
      console.error('Scène kon niet geladen worden', err);
    }
    if (this._cancelled) {
      this._teardown();
      throw new ARError('cancelled');
    }

    // 6) Gebeurtenissen
    anchor.onTargetFound = () => {
      this.found = true;
      this.active?.onFound();
      this.sound.chime();
      this.sound.playMusic();
      this.onState('found');
    };
    anchor.onTargetLost = () => {
      this.found = false;
      this.sound.pauseMusic();
      this.onState('lost');
    };

    // 8) Render-lus
    const clock = new THREE.Clock();
    this._loop = () => {
      const dt = Math.min(clock.getDelta(), 0.1);
      const t = clock.elapsedTime;
      // Enkel animeren als de kaart in beeld is (spaart batterij).
      if (this.found) this.active?.update(dt, t);
      renderer.render(scene, camera);
    };
    renderer.setAnimationLoop(this._loop);

    document.addEventListener('visibilitychange', this._onVisibility);
    this.onState('scanning');
  }

  /** Pauzeer verwerking als het tabblad verborgen is (batterij). */
  _onVisibility() {
    const mindar = this.mindar;
    if (!mindar?.controller) return;
    if (document.hidden) {
      mindar.controller.stopProcessVideo();
      mindar.renderer.setAnimationLoop(null);
      this._pausedLoop = true;
      this.sound.pauseMusic();
      if (this.anchor) {
        this.anchor.visible = false;
        this.anchor.group.visible = false;
      }
      this.found = false;
    } else if (this._pausedLoop) {
      this._pausedLoop = false;
      const track = mindar.video?.srcObject?.getVideoTracks?.()[0];
      if (!track || track.readyState === 'ended') {
        // Camera werd door het systeem afgesloten: app.js herstart de ervaring.
        this.onState('resume');
        return;
      }
      mindar.video.play().catch(() => {});
      mindar.controller.processVideo(mindar.video);
      mindar.renderer.setAnimationLoop(this._loop);
      this.onState('scanning');
    }
  }

  setMuted(m) {
    this.sound.setMuted(m);
    if (!m && this.found) this.sound.playMusic();
  }

  /** Stopt camera, tracking en rendering en ruimt alles op. */
  stop() {
    acceptStreams = false;
    stopAllStreams();
    if (!this.running) return;
    if (this._busy) {
      // start() is nog bezig (bv. toestemmingsvraag open): die ruimt zelf op.
      this._cancelled = true;
      return;
    }
    this._teardown();
  }

  _teardown() {
    acceptStreams = false;
    document.removeEventListener('visibilitychange', this._onVisibility);
    this.sound.stop();
    const mindar = this.mindar;
    if (mindar) {
      mindar._disposed = true;
      try {
        mindar.renderer.setAnimationLoop(null);
      } catch {}
      try {
        mindar.stop(); // stopt video-tracks en verwijdert <video>
      } catch {}
      try {
        mindar.controller?.dispose();
        mindar.controller?.worker?.terminate();
      } catch {}
      this._disposeActive();
      try {
        mindar.renderer.dispose();
        mindar.renderer.forceContextLoss();
      } catch {}
    }
    stopAllStreams();
    this.container.innerHTML = '';
    if (this._targetUrl) URL.revokeObjectURL(this._targetUrl);
    this.mindar = null;
    this.anchor = null;
    this.root = null;
    this.found = false;
    this.running = false;
  }
}

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms)),
  ]);
}
