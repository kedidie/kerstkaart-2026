/**
 * AR-engine: MindAR image tracking + Three.js rendering.
 * Wordt pas geladen (dynamic import) wanneer de gebruiker op "Start" tikt,
 * zodat het welkomstscherm meteen verschijnt.
 *
 * Deze module bevat GEEN kaart-specifieke instellingen: alles komt uit config.js.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MindARThree } from './vendor/mindar/mindar-image-three.prod.js';
import { CONFIG } from './config.js';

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

const deg = THREE.MathUtils.degToRad;

/* ------------------------------------------------------------------ */
/*  Model laden (één keer, daarna hergebruikt)                          */
/* ------------------------------------------------------------------ */
let modelPromise = null;
function loadModel() {
  if (!modelPromise) {
    modelPromise = new GLTFLoader()
      .loadAsync(CONFIG.model.file)
      .then((gltf) => ({ scene: gltf.scene, animations: gltf.animations, fallback: false }))
      .catch((err) => {
        console.warn('GLB laden mislukt, fallback-scène wordt gebruikt', err);
        return { scene: buildFallbackScene(), animations: [], fallback: true };
      });
  }
  return modelPromise;
}

/** Eenvoudige kerstboom als het GLB-bestand niet geladen kan worden. */
function buildFallbackScene() {
  const g = new THREE.Group();
  const green = new THREE.MeshStandardMaterial({ color: 0x1d7a3a, flatShading: true });
  for (let i = 0; i < 3; i++) {
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.22 - i * 0.05, 0.22, 8), green);
    cone.position.y = 0.14 + i * 0.12;
    g.add(cone);
  }
  const trunk = new THREE.Mesh(
    new THREE.CylinderGeometry(0.03, 0.03, 0.08, 8),
    new THREE.MeshStandardMaterial({ color: 0x6b3e1f }),
  );
  trunk.position.y = 0.04;
  g.add(trunk);
  const star = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.045),
    new THREE.MeshStandardMaterial({ color: 0xffd34d, emissive: 0x8a6a00 }),
  );
  star.position.y = 0.5;
  star.name = 'Star';
  g.add(star);
  return g;
}

/* ------------------------------------------------------------------ */
/*  Sneeuw (THREE.Points, één draw call)                                */
/* ------------------------------------------------------------------ */
function makeSnowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  const grd = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.4, 'rgba(255,255,255,0.8)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grd;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

class Snow {
  constructor(cfg, aspect) {
    this.cfg = cfg;
    const { count, area } = cfg;
    this.w = area.width;
    this.d = Math.max(area.depth, aspect);
    this.h = area.height;
    const pos = new Float32Array(count * 3);
    this.speed = new Float32Array(count);
    this.phase = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      pos[i * 3] = (Math.random() - 0.5) * this.w; // x (breedte kaart)
      pos[i * 3 + 1] = (Math.random() - 0.5) * this.d; // y (hoogte kaart)
      pos[i * 3 + 2] = Math.random() * this.h; // z (boven de kaart)
      this.speed[i] = 0.6 + Math.random() * 0.8;
      this.phase[i] = Math.random() * Math.PI * 2;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.points = new THREE.Points(
      geo,
      new THREE.PointsMaterial({
        size: cfg.size,
        map: makeSnowTexture(),
        color: new THREE.Color(cfg.color),
        transparent: true,
        depthWrite: false,
        sizeAttenuation: true,
      }),
    );
    this.points.frustumCulled = false;
    this.points.renderOrder = 10;
  }

  update(dt, t) {
    const p = this.points.geometry.attributes.position;
    const a = p.array;
    const { speed, wind } = this.cfg;
    for (let i = 0; i < this.speed.length; i++) {
      const k = i * 3;
      a[k + 2] -= speed * this.speed[i] * dt; // vallen richting kaart (z)
      a[k] += Math.sin(t * 0.8 + this.phase[i]) * wind * dt;
      if (a[k + 2] < 0) {
        a[k + 2] = this.h;
        a[k] = (Math.random() - 0.5) * this.w;
        a[k + 1] = (Math.random() - 0.5) * this.d;
      }
    }
    p.needsUpdate = true;
  }

  dispose() {
    this.points.geometry.dispose();
    this.points.material.map?.dispose();
    this.points.material.dispose();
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
  constructor(container, onState) {
    this.container = container;
    this.onState = onState;
    this.mindar = null;
    this.running = false;
    this.sound = new Sound();
    this._onVisibility = this._onVisibility.bind(this);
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
      const res = await fetch(tracking.targetFile, { cache: 'force-cache' });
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

    // 2) Model alvast laden (parallel met camera-opstart).
    const modelReady = loadModel();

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

    // Inhoud: model + sneeuw. 'root' krijgt de pop-in-animatie.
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

    // 5) Model toevoegen
    const model = await modelReady;
    if (this._cancelled) {
      this._teardown();
      throw new ARError('cancelled');
    }
    const m = CONFIG.model;
    const holder = new THREE.Group();
    holder.position.set(m.position.x, m.position.y, m.position.z);
    holder.rotation.set(deg(m.rotation.x), deg(m.rotation.y), deg(m.rotation.z));
    holder.scale.setScalar(m.scale);
    holder.add(model.scene);
    root.add(holder);
    if (model.fallback) this.onState('modelFallback');

    this.mixer = null;
    if (m.playAnimations && model.animations.length) {
      this.mixer = new THREE.AnimationMixer(model.scene);
      this.mixer.timeScale = m.animationSpeed;
      model.animations.forEach((clip) => this.mixer.clipAction(clip).play());
    }
    this.fallbackStar = model.fallback ? model.scene.getObjectByName('Star') : null;
    this.holder = holder;

    // 6) Sneeuw
    this.snow = null;
    if (CONFIG.snow.enabled) {
      this.snow = new Snow(CONFIG.snow, this.aspect);
      root.add(this.snow.points);
    }

    // 7) Gebeurtenissen
    this.found = false;
    this.popT = 1;
    anchor.onTargetFound = () => {
      this.found = true;
      this.popT = CONFIG.model.popIn ? 0 : 1;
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
      if (this.found) {
        this.mixer?.update(dt);
        this.snow?.update(dt, t);
        if (this.fallbackStar) this.fallbackStar.rotation.y += dt * 2;
        if (this.popT < 1) {
          this.popT = Math.min(1, this.popT + dt / CONFIG.model.popInDuration);
          root.scale.setScalar(easeOutBack(this.popT));
        } else {
          root.scale.setScalar(1);
        }
      }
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
      if (this.holder && this.root) this.root.remove(this.holder); // model hergebruiken
      this.snow?.dispose();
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
    this.holder = null;
    this.snow = null;
    this.mixer = null;
    this.found = false;
    this.running = false;
  }
}

function easeOutBack(x) {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
}

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms)),
  ]);
}
