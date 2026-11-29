/**
 * Scènes die op de kaart getoond kunnen worden.
 *
 * Elke scène-fabriek krijgt (cfg, ctx) en geeft een object terug:
 *   {
 *     object:   THREE.Object3D   — wordt aan het kaart-anker gehangen
 *     update(dt, t)              — elke frame zolang de kaart in beeld is
 *     onFound()                  — kaart (opnieuw) gevonden of scène net gekozen
 *     dispose()                  — opruimen (GPU-geheugen vrijgeven)
 *   }
 * ctx = { aspect }  (hoogte/breedte van de kaart; breedte = 1 eenheid)
 *
 * Coördinaten op de kaart: oorsprong = midden, X rechts, Y boven, Z uit de kaart.
 * Een nieuw scène-type toevoegen = een fabriek toevoegen aan FACTORIES.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const deg = THREE.MathUtils.degToRad;

/* ------------------------------------------------------------------ */
/*  Gedeelde hulpmiddelen                                               */
/* ------------------------------------------------------------------ */
let flakeTexture = null;
function getFlakeTexture() {
  if (flakeTexture) return flakeTexture;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  const grd = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.4, 'rgba(255,255,255,0.8)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grd;
  ctx.fillRect(0, 0, 64, 64);
  flakeTexture = new THREE.CanvasTexture(c);
  flakeTexture.colorSpace = THREE.SRGBColorSpace;
  return flakeTexture; // gedeeld, wordt niet vrijgegeven
}

function flakeMaterial(size, color = '#ffffff', opacity = 1) {
  return new THREE.PointsMaterial({
    size,
    map: getFlakeTexture(),
    color: new THREE.Color(color),
    transparent: true,
    opacity,
    depthWrite: false,
    sizeAttenuation: true,
    toneMapped: false,
  });
}

function disposeTree(obj) {
  obj.traverse((o) => {
    o.geometry?.dispose();
    const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    for (const m of mats) {
      if (m.map && m.map !== flakeTexture && !m.map.userData.shared) m.map.dispose();
      m.dispose();
    }
  });
}

function easeOutBack(x) {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
}

/* ------------------------------------------------------------------ */
/*  Sneeuw die van boven op de kaart valt (gebruikt door 'model')       */
/* ------------------------------------------------------------------ */
class SnowAbove {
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
      pos[i * 3] = (Math.random() - 0.5) * this.w;
      pos[i * 3 + 1] = (Math.random() - 0.5) * this.d;
      pos[i * 3 + 2] = Math.random() * this.h;
      this.speed[i] = 0.6 + Math.random() * 0.8;
      this.phase[i] = Math.random() * Math.PI * 2;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.points = new THREE.Points(geo, flakeMaterial(cfg.size, cfg.color));
    this.points.frustumCulled = false;
    this.points.renderOrder = 10;
  }

  update(dt, t) {
    const p = this.points.geometry.attributes.position;
    const a = p.array;
    const { speed, wind } = this.cfg;
    for (let i = 0; i < this.speed.length; i++) {
      const k = i * 3;
      a[k + 2] -= speed * this.speed[i] * dt; // richting kaart (z)
      a[k] += Math.sin(t * 0.8 + this.phase[i]) * wind * dt;
      if (a[k + 2] < 0) {
        a[k + 2] = this.h;
        a[k] = (Math.random() - 0.5) * this.w;
        a[k + 1] = (Math.random() - 0.5) * this.d;
      }
    }
    p.needsUpdate = true;
  }
}

/* ------------------------------------------------------------------ */
/*  Scène-type 'model': GLB-model + sneeuw                              */
/* ------------------------------------------------------------------ */
const modelCache = new Map();
function loadModel(file) {
  if (!modelCache.has(file)) {
    const p = new GLTFLoader()
      .loadAsync(file)
      .then((gltf) => ({ gltf, fallback: false }))
      .catch((err) => {
        console.warn('GLB laden mislukt, fallback-boom wordt gebruikt', err);
        modelCache.delete(file); // later opnieuw proberen
        return { gltf: null, fallback: true };
      });
    modelCache.set(file, p);
  }
  return modelCache.get(file);
}

/** Eenvoudige kerstboom als het GLB-bestand niet geladen kan worden. */
function buildFallbackTree() {
  const g = new THREE.Group();
  const green = new THREE.MeshStandardMaterial({ color: 0x1d7a3a, flatShading: true });
  for (let i = 0; i < 3; i++) {
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.22 - i * 0.05, 0.22, 8), green);
    cone.position.y = 0.14 + i * 0.12;
    g.add(cone);
  }
  const star = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.045),
    new THREE.MeshStandardMaterial({ color: 0xffd34d, emissive: 0x8a6a00 }),
  );
  star.position.y = 0.5;
  star.name = 'Star';
  g.add(star);
  return g;
}

async function createModelScene(cfg, ctx) {
  const m = cfg.model;
  const { gltf, fallback } = await loadModel(m.file);
  const root = new THREE.Group();
  const holder = new THREE.Group();
  holder.position.set(m.position.x, m.position.y, m.position.z);
  holder.rotation.set(deg(m.rotation.x), deg(m.rotation.y), deg(m.rotation.z));
  holder.scale.setScalar(m.scale);
  root.add(holder);

  // Model hergebruiken uit cache: we hangen dezelfde gltf.scene opnieuw op.
  const content = fallback ? buildFallbackTree() : gltf.scene;
  holder.add(content);

  let mixer = null;
  if (!fallback && m.playAnimations && gltf.animations.length) {
    mixer = new THREE.AnimationMixer(content);
    mixer.timeScale = m.animationSpeed;
    gltf.animations.forEach((clip) => mixer.clipAction(clip).play());
  }
  const star = fallback ? content.getObjectByName('Star') : null;

  const snow = cfg.snow ? new SnowAbove(cfg.snow, ctx.aspect) : null;
  if (snow) root.add(snow.points);

  let popT = 1;
  return {
    object: root,
    fallback,
    onFound() {
      popT = m.popIn ? 0 : 1;
    },
    update(dt, t) {
      mixer?.update(dt);
      snow?.update(dt, t);
      if (star) star.rotation.y += dt * 2;
      if (popT < 1) {
        popT = Math.min(1, popT + dt / m.popInDuration);
        root.scale.setScalar(Math.max(0.001, easeOutBack(popT)));
      } else root.scale.setScalar(1);
    },
    dispose() {
      mixer?.stopAllAction();
      mixer?.uncacheRoot(content);
      holder.remove(content); // gecachet model niet vrijgeven
      if (snow) {
        snow.points.geometry.dispose();
        snow.points.material.dispose();
      }
      if (fallback) disposeTree(content);
    },
  };
}

/* ------------------------------------------------------------------ */
/*  Scène-type 'snowfall': het sneeuwt "in" de kaart                     */
/* ------------------------------------------------------------------ */
function makeFrostTexture(aspect) {
  const W = 512;
  const H = Math.round(W * aspect);
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d');
  const edge = 0.16 * W;
  // Zachte witte gloed langs de 4 randen
  const sides = [
    [0, 0, edge, 0, 0, 0, edge, H],
    [W, 0, W - edge, 0, W - edge, 0, edge, H],
    [0, 0, 0, edge, 0, 0, W, edge],
    [0, H, 0, H - edge, 0, H - edge, W, edge],
  ];
  for (const [x0, y0, x1, y1, rx, ry, rw, rh] of sides) {
    const grd = g.createLinearGradient(x0, y0, x1, y1);
    grd.addColorStop(0, 'rgba(235,245,255,0.95)');
    grd.addColorStop(0.35, 'rgba(225,240,255,0.45)');
    grd.addColorStop(1, 'rgba(225,240,255,0)');
    g.fillStyle = grd;
    g.fillRect(rx, ry, rw, rh);
  }
  // IJskristallen: kleine stervormige lijntjes, dichter bij de rand
  g.strokeStyle = 'rgba(255,255,255,0.8)';
  g.lineWidth = 1.2;
  for (let i = 0; i < 260; i++) {
    const side = i % 4;
    const depth = Math.pow(Math.random(), 2.2) * edge * 1.3;
    const along = Math.random();
    const x = side === 0 ? depth : side === 1 ? W - depth : along * W;
    const y = side === 2 ? depth : side === 3 ? H - depth : along * H;
    const r = 2 + Math.random() * 6 * (1 - depth / (edge * 1.3));
    g.beginPath();
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * Math.PI + Math.random() * 0.3;
      g.moveTo(x - Math.cos(a) * r, y - Math.sin(a) * r);
      g.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
    }
    g.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makePileGeometry() {
  // Golvende sneeuwlaag, genormaliseerd: breedte 1 (x -0.5..0.5), hoogte 0..1
  const shape = new THREE.Shape();
  shape.moveTo(-0.5, 0);
  const N = 40;
  for (let i = 0; i <= N; i++) {
    const x = -0.5 + i / N;
    const y =
      0.65 +
      0.18 * Math.sin(i * 0.9) +
      0.12 * Math.sin(i * 2.3 + 1) +
      0.25 * Math.max(0, 1 - Math.abs(x) * 1.6) * 0.4; // iets hoger in het midden
    shape.lineTo(x, y);
  }
  shape.lineTo(0.5, 0);
  shape.lineTo(-0.5, 0);
  const geo = new THREE.ShapeGeometry(shape, 1);
  // Kleurverloop: wit bovenaan, licht blauw onderaan
  const pos = geo.attributes.position;
  const col = new Float32Array(pos.count * 3);
  const top = new THREE.Color('#ffffff');
  const bottom = new THREE.Color('#cfe3f5');
  const tmp = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    tmp.copy(bottom).lerp(top, Math.min(1, pos.getY(i)));
    col.set([tmp.r, tmp.g, tmp.b], i * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}

function createSnowfallScene(cfg, ctx) {
  const aspect = ctx.aspect;
  const halfW = 0.5;
  const halfH = aspect / 2;
  const root = new THREE.Group();

  // Twee lagen vlokken (ver/klein en dichtbij/groot) voor diepte.
  const layers = [
    { share: 0.6, size: cfg.size * 0.55, zMin: 0.004, zMax: 0.03, speed: 0.7, opacity: 0.8 },
    { share: 0.4, size: cfg.size, zMin: 0.03, zMax: 0.09, speed: 1.0, opacity: 1 },
  ].map((L) => {
    const n = Math.round(cfg.flakes * L.share);
    const pos = new Float32Array(n * 3);
    const spd = new Float32Array(n);
    const ph = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      pos[i * 3] = (Math.random() - 0.5) * 2 * halfW;
      pos[i * 3 + 1] = (Math.random() - 0.5) * 2 * halfH;
      pos[i * 3 + 2] = L.zMin + Math.random() * (L.zMax - L.zMin);
      spd[i] = (0.6 + Math.random() * 0.8) * L.speed;
      ph[i] = Math.random() * Math.PI * 2;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const pts = new THREE.Points(geo, flakeMaterial(L.size, '#ffffff', L.opacity));
    pts.frustumCulled = false;
    pts.renderOrder = 12;
    root.add(pts);
    return { pts, spd, ph };
  });

  // Groeiende sneeuwlaag onderaan
  let pile = null;
  if (cfg.pile) {
    pile = new THREE.Mesh(
      makePileGeometry(),
      new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.97, toneMapped: false, depthWrite: false }),
    );
    pile.position.set(0, -halfH, 0.003);
    pile.scale.set(1, 0.0001, 1);
    pile.renderOrder = 11;
    root.add(pile);
  }

  // IJsrand
  let frost = null;
  if (cfg.frost) {
    frost = new THREE.Mesh(
      new THREE.PlaneGeometry(1, aspect),
      new THREE.MeshBasicMaterial({ map: makeFrostTexture(aspect), transparent: true, opacity: 0, toneMapped: false, depthWrite: false }),
    );
    frost.position.z = 0.002;
    frost.renderOrder = 10;
    root.add(frost);
  }

  let visibleTime = 0; // tijd dat de kaart in beeld was (laat de laag groeien)
  return {
    object: root,
    onFound() {},
    update(dt, t) {
      visibleTime += dt;
      const pileH = pile ? cfg.pile.maxHeight * Math.min(1, visibleTime / cfg.pile.growSeconds) : 0;
      if (pile) pile.scale.y = Math.max(0.0001, pileH);
      if (frost) frost.material.opacity = cfg.frost.opacity * Math.min(1, visibleTime / cfg.frost.fadeSeconds);

      const floor = -halfH + pileH * 0.6;
      for (const { pts, spd, ph } of layers) {
        const a = pts.geometry.attributes.position.array;
        for (let i = 0; i < spd.length; i++) {
          const k = i * 3;
          a[k + 1] -= cfg.speed * spd[i] * dt;
          a[k] += Math.sin(t * 0.9 + ph[i]) * cfg.wind * dt;
          if (a[k] > halfW) a[k] -= 2 * halfW;
          else if (a[k] < -halfW) a[k] += 2 * halfW;
          if (a[k + 1] < floor) {
            a[k + 1] = halfH;
            a[k] = (Math.random() - 0.5) * 2 * halfW;
          }
        }
        pts.geometry.attributes.position.needsUpdate = true;
      }
    },
    dispose() {
      disposeTree(root);
    },
  };
}

/* ------------------------------------------------------------------ */
/*  Scène-type 'overlay': 2D-afbeelding over de kaart                    */
/* ------------------------------------------------------------------ */
const textureCache = new Map();
function loadTexture(url) {
  if (!textureCache.has(url)) {
    const p = new THREE.TextureLoader().loadAsync(url).then((tex) => {
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 4;
      tex.userData.shared = true; // gecachet: niet vrijgeven bij scènewissel
      return tex;
    });
    p.catch(() => textureCache.delete(url));
    textureCache.set(url, p);
  }
  return textureCache.get(url);
}

async function createOverlayScene(cfg, ctx) {
  const tex = await loadTexture(cfg.image);
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(1, ctx.aspect),
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0, toneMapped: false, depthWrite: false }),
  );
  mesh.position.z = cfg.offsetZ ?? 0.002;
  mesh.renderOrder = 5;
  let fade = 0;
  return {
    object: mesh,
    onFound() {
      fade = 0;
    },
    update(dt) {
      if (fade < 1) {
        fade = Math.min(1, fade + dt / (cfg.fadeSeconds || 0.001));
        mesh.material.opacity = fade;
      }
    },
    dispose() {
      mesh.geometry.dispose();
      mesh.material.dispose();
    },
  };
}

/* ------------------------------------------------------------------ */
const FACTORIES = {
  model: createModelScene,
  snowfall: createSnowfallScene,
  overlay: createOverlayScene,
};

export async function createScene(cfg, ctx) {
  const factory = FACTORIES[cfg.type];
  if (!factory) throw new Error(`Onbekend scène-type: ${cfg.type}`);
  return factory(cfg, ctx);
}

/** Assets alvast laden (zonder de scène te bouwen). */
export function preloadScene(cfg) {
  if (cfg.type === 'model') return loadModel(cfg.model.file);
  if (cfg.type === 'overlay') return loadTexture(cfg.image).catch(() => {});
  return Promise.resolve();
}
