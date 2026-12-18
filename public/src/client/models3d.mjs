// 3D-Fahrzeuge & Props: lädt Blender-PBR-Modelle (.glb) asynchron vor und nutzt prozedurale PBR-Modelle als Sofort-Fallback.
// Koordinaten: Fahrtrichtung = +x, oben = +y, Boden bei y = 0. Länge ca. 4,2 m, Breite ca. 1,9 m (gleich für alle).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const GLB_CACHE = new Map(), GLB_REV = new Map();
const GLB_KINDS = ['auto', 'sport', 'moto', 'scooter', 'bike', 'horse', 'squirrel', 'snail', 'tree_oak', 'lamp', 'trophy', 'rocket', 'banana', 'arch', 'ped_kid', 'ped_senior', 'item_box'];
let preloadPromise = null;

export const modelRev = kind => GLB_REV.get(kind) || 0;
export const getPropModel = name => GLB_CACHE.has(name) ? GLB_CACHE.get(name).clone(true) : null;
export function preloadModels() {
  if (preloadPromise) return preloadPromise;
  const loader = new GLTFLoader();
  preloadPromise = Promise.allSettled(GLB_KINDS.map(k =>
    loader.loadAsync(`assets/models/${k}.glb`).then(gltf => {
      GLB_CACHE.set(k, gltf.scene);
      GLB_REV.set(k, (GLB_REV.get(k) || 0) + 1);
    }).catch(() => {})
  ));
  return preloadPromise;
}

// Prozedurale Umgebungskarte (Tag, Sonnenuntergang, Nacht) für Lack-, Glas- und Metallglanz
const ENV_COLORS = {
  day: { stops: [[0.0, '#2a6ec2'], [0.35, '#7cc0f2'], [0.50, '#e8f3fb'], [0.56, '#849674'], [1.0, '#5a6650']], disc: 'rgba(255,250,232,0.95)', dy: 34 },
  sunset: { stops: [[0.0, '#272c62'], [0.30, '#d96b45'], [0.50, '#ffd18a'], [0.56, '#544140'], [1.0, '#2d2226']], disc: 'rgba(255,220,145,0.95)', dy: 54 },
  night: { stops: [[0.0, '#050a18'], [0.35, '#0f1d38'], [0.50, '#1c2d4a'], [0.56, '#0d121a'], [1.0, '#070a10']], disc: 'rgba(215,230,255,0.75)', dy: 28 },
};
export function makeSkyEnv(gl, theme = 'day') {
  const cfg = ENV_COLORS[theme] || ENV_COLORS.day;
  const pmrem = new THREE.PMREMGenerator(gl);
  pmrem.compileEquirectangularShader();
  const cv = document.createElement('canvas'); cv.width = 256; cv.height = 128;
  const g = cv.getContext('2d'), gr = g.createLinearGradient(0, 0, 0, 128);
  for (const [p, c] of cfg.stops) gr.addColorStop(p, c);
  g.fillStyle = gr; g.fillRect(0, 0, 256, 128);
  const sun = g.createRadialGradient(64, cfg.dy, 2, 64, cfg.dy, 30);
  sun.addColorStop(0, cfg.disc); sun.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = sun; g.fillRect(20, 0, 90, 90);
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
  const envScene = new THREE.Scene();
  const geo = new THREE.SphereGeometry(10, 24, 16), matSky = new THREE.MeshBasicMaterial({ map: tex, side: THREE.BackSide });
  envScene.add(new THREE.Mesh(geo, matSky));
  const env = pmrem.fromScene(envScene, 0.04).texture;
  geo.dispose(); matSky.dispose(); tex.dispose(); pmrem.dispose();
  return env;
}

const mats = new Map();
function mat(color, opts = {}) {
  const k = color + JSON.stringify(opts);
  if (!mats.has(k)) {
    const m = color === GLASS
      ? new THREE.MeshStandardMaterial({ color, roughness: 0.08, metalness: 0.15, ...opts })
      : ['#1b1b1b', '#111'].includes(color)
        ? new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0.02, ...opts })
        : new THREE.MeshStandardMaterial({ color, roughness: 0.28, metalness: 0.22, ...opts });
    mats.set(k, m);
  }
  return mats.get(k);
}
const BOX = new THREE.BoxGeometry(1, 1, 1), CYL = new THREE.CylinderGeometry(1, 1, 1, 12), SPH = new THREE.SphereGeometry(1, 12, 8), CONE = new THREE.ConeGeometry(1, 1, 10);
function part(g, geo, color, [x, y, z], [sx, sy, sz], rot, opts) {
  const m = new THREE.Mesh(geo, typeof color === 'string' ? mat(color, opts) : color);
  m.position.set(x, y, z); m.scale.set(sx, sy, sz); if (rot) m.rotation.set(rot[0] || 0, rot[1] || 0, rot[2] || 0);
  g.add(m); return m;
}
const box = (g, c, p, s, r, o) => part(g, BOX, c, p, s, r, o);
const ball = (g, c, p, s, r, o) => part(g, SPH, c, p, s, r, o);
function wheel(g, x, z, r = 0.38, w = 0.3, opts = {}) {
  const pivot = new THREE.Group();
  pivot.position.set(x, r, z);
  if (opts.front) pivot.userData.steerPivot = true;
  const spin = new THREE.Group();
  spin.userData.wheelSpin = r;
  pivot.add(spin);
  part(spin, CYL, '#1b1b1b', [0, 0, 0], [r, w, r], [Math.PI / 2, 0, 0]);
  const side = z === 0 ? 1 : Math.sign(z);
  const rimZ = z === 0 ? 0 : side * w * 0.52;
  part(spin, CYL, '#9aa3ad', [0, 0, rimZ], [r * 0.54, z === 0 ? w * 1.06 : 0.02, r * 0.54], [Math.PI / 2, 0, 0]);
  if (z === 0) {
    box(spin, '#cfd6de', [0, 0, w * 0.54], [r * 1.25, r * 0.18, 0.025]);
    box(spin, '#cfd6de', [0, 0, -w * 0.54], [r * 1.25, r * 0.18, 0.025]);
  } else {
    box(spin, '#cfd6de', [0, 0, side * (w * 0.54)], [r * 1.25, r * 0.18, 0.025]);
  }
  g.add(pivot);
  return pivot;
}
const GLASS = '#1d2b3e', SKIN = '#f1c9a0';
const lighter = (c, f) => '#' + new THREE.Color(c).lerp(new THREE.Color('#ffffff'), f).getHexString();
const darker = (c, f) => '#' + new THREE.Color(c).lerp(new THREE.Color('#000000'), f).getHexString();

function makeChassis(g) {
  const ch = new THREE.Group();
  ch.userData.isChassis = true;
  g.add(ch);
  return ch;
}
function makeBrakeMat() {
  return new THREE.MeshStandardMaterial({ color: '#e0262a', emissive: '#550000', emissiveIntensity: 0.8, roughness: 0.25, metalness: 0.1 });
}

function rider(g, x, y, jacket, helmet, lean = 0) {
  box(g, jacket, [x, y + 0.35, 0], [0.45, 0.7, 0.55], [0, 0, -lean]);
  ball(g, helmet, [x + 0.12 + lean * 0.4, y + 0.88, 0], [0.24, 0.24, 0.24]);
  box(g, '#111', [x + 0.3 + lean * 0.4, y + 0.88, 0], [0.06, 0.12, 0.3]);
}

const BUILD = {
  auto(g, c) {
    wheel(g, 1.3, 0.85, 0.38, 0.3, { front: true }); wheel(g, 1.3, -0.85, 0.38, 0.3, { front: true });
    wheel(g, -1.3, 0.85); wheel(g, -1.3, -0.85);
    const ch = makeChassis(g), bm = makeBrakeMat(); BRAKE_MATS.set(g, bm);
    box(ch, c, [0, 0.65, 0], [4.2, 0.6, 1.8]);
    box(ch, '#22252a', [2.12, 0.42, 0], [0.1, 0.18, 1.72]);   // Front-Stoßfänger / Kühlergrill
    box(ch, '#16181c', [2.13, 0.62, 0], [0.06, 0.2, 0.85]);
    box(ch, '#22252a', [-2.12, 0.42, 0], [0.1, 0.18, 1.72]);  // Heck-Stoßfänger + Auspuff
    part(ch, CYL, '#9aa3ad', [-2.18, 0.35, -0.52], [0.07, 0.16, 0.07], [0, 0, Math.PI / 2]);
    box(ch, c, [-0.25, 1.2, 0], [2.1, 0.55, 1.6]);
    box(ch, GLASS, [0.82, 1.2, 0], [0.06, 0.48, 1.5], [0, 0, 0.55]);
    box(ch, GLASS, [-1.3, 1.2, 0], [0.06, 0.46, 1.5], [0, 0, -0.5]);
    box(ch, GLASS, [-0.25, 1.22, 0.81], [1.8, 0.4, 0.02]); box(ch, GLASS, [-0.25, 1.22, -0.81], [1.8, 0.4, 0.02]);
    box(ch, '#fff6c4', [2.1, 0.7, 0.6], [0.04, 0.18, 0.35], null, { emissive: '#665a20' }); box(ch, '#fff6c4', [2.1, 0.7, -0.6], [0.04, 0.18, 0.35], null, { emissive: '#665a20' });
    box(ch, bm, [-2.1, 0.75, 0.62], [0.04, 0.16, 0.3]); box(ch, bm, [-2.1, 0.75, -0.62], [0.04, 0.16, 0.3]);
    box(ch, darker(c, 0.3), [0.7, 1.0, 0.98], [0.2, 0.1, 0.12]); box(ch, darker(c, 0.3), [0.7, 1.0, -0.98], [0.2, 0.1, 0.12]);
  },
  sport(g, c) {
    wheel(g, 1.35, 0.88, 0.36, 0.3, { front: true }); wheel(g, 1.35, -0.88, 0.36, 0.3, { front: true });
    wheel(g, -1.35, 0.9, 0.4, 0.42); wheel(g, -1.35, -0.9, 0.4, 0.42);
    const ch = makeChassis(g), bm = makeBrakeMat(); BRAKE_MATS.set(g, bm);
    box(ch, c, [0, 0.52, 0], [4.4, 0.45, 1.9]);
    box(ch, c, [1.6, 0.72, 0], [1.2, 0.12, 1.6], [0, 0, -0.18]);
    box(ch, '#16181c', [1.25, 0.79, 0], [0.45, 0.06, 0.6]);   // Lufteinlass Motorhaube
    box(ch, GLASS, [0.0, 0.95, 0], [1.8, 0.4, 1.3], [0, 0, 0]);
    box(ch, c, [-1.3, 0.85, 0], [1.2, 0.25, 1.7]);
    box(ch, '#ffffff', [0, 0.76, 0.22], [4.42, 0.02, 0.16]); box(ch, '#ffffff', [0, 0.76, -0.22], [4.42, 0.02, 0.16]);
    box(ch, '#1a1a1a', [-2.15, 1.25, 0], [0.35, 0.06, 2.0]); box(ch, '#1a1a1a', [-2.1, 1.05, 0.6], [0.1, 0.4, 0.06]); box(ch, '#1a1a1a', [-2.1, 1.05, -0.6], [0.1, 0.4, 0.06]);
    box(ch, '#16181c', [-2.22, 0.34, 0], [0.1, 0.16, 1.7]);   // Heckdiffusor + Doppelauspuff
    part(ch, CYL, '#b8c0c8', [-2.26, 0.36, 0.45], [0.07, 0.18, 0.07], [0, 0, Math.PI / 2]);
    part(ch, CYL, '#b8c0c8', [-2.26, 0.36, -0.45], [0.07, 0.18, 0.07], [0, 0, Math.PI / 2]);
    box(ch, bm, [-2.21, 0.6, 0.6], [0.03, 0.08, 0.4]); box(ch, bm, [-2.21, 0.6, -0.6], [0.03, 0.08, 0.4]);
    box(ch, '#fff6c4', [2.2, 0.56, 0.65], [0.04, 0.12, 0.32], null, { emissive: '#665a20' }); box(ch, '#fff6c4', [2.2, 0.56, -0.65], [0.04, 0.12, 0.32], null, { emissive: '#665a20' });
    box(ch, '#111', [2.22, 0.35, 0], [0.12, 0.08, 1.7]);
  },
  moto(g, c) {
    wheel(g, 1.4, 0, 0.4, 0.22, { front: true }); wheel(g, -1.4, 0, 0.42, 0.3);
    const ch = makeChassis(g);
    box(ch, c, [0.2, 0.75, 0], [2.6, 0.5, 0.5]);
    box(ch, c, [1.3, 1.0, 0], [0.7, 0.45, 0.55], [0, 0, 0.3]);
    box(ch, 'rgb(90,130,180)', [1.55, 1.3, 0], [0.08, 0.3, 0.45], [0, 0, 0.5], { transparent: true, opacity: 0.7 });
    box(ch, '#888', [-1.0, 0.55, 0.32], [1.1, 0.12, 0.12]);
    rider(ch, -0.1, 0.9, darker(c, 0.6), lighter(c, 0.4), 0.6);
  },
  scooter(g, c) {
    wheel(g, 0.95, 0, 0.18, 0.1, { front: true }); wheel(g, -0.9, 0, 0.18, 0.1);
    const ch = makeChassis(g);
    box(ch, '#2b2b2b', [0, 0.25, 0], [2.0, 0.1, 0.4]);
    box(ch, '#333', [0.95, 0.85, 0], [0.06, 1.2, 0.06]); box(ch, '#111', [0.95, 1.45, 0], [0.06, 0.06, 0.7]);
    box(ch, darker(c, 0.4), [-0.25, 1.25, 0], [0.25, 0.45, 0.45]);
    box(ch, '#334', [0.05, 0.62, 0.12], [0.16, 0.75, 0.16]); box(ch, '#334', [0.05, 0.62, -0.12], [0.16, 0.75, 0.16]);
    rider(ch, 0.0, 1.0, c, lighter(c, 0.5), 0.1);
  },
  bike(g, c) {
    for (const [x, f] of [[1.15, true], [-1.15, false]]) {
      const pv = new THREE.Group(); pv.position.set(x, 0.45, 0); if (f) pv.userData.steerPivot = true;
      const sp = new THREE.Group(); sp.userData.wheelSpin = 0.45; pv.add(sp);
      part(sp, new THREE.TorusGeometry(0.45, 0.05, 6, 16), '#1b1b1b', [0, 0, 0], [1, 1, 1]);
      box(sp, '#cfd6de', [0, 0, 0], [0.82, 0.04, 0.03]); box(sp, '#cfd6de', [0, 0, 0], [0.04, 0.82, 0.03]);
      g.add(pv);
    }
    const ch = makeChassis(g);
    box(ch, darker(c, 0.1), [0, 0.75, 0], [2.0, 0.07, 0.07], [0, 0, 0.05]);
    box(ch, darker(c, 0.1), [-0.3, 0.6, 0], [0.07, 0.6, 0.07], [0, 0, 0.3]);
    box(ch, '#222', [1.0, 1.05, 0], [0.07, 0.07, 0.6]);
    box(ch, '#222', [-0.05, 0.6, 0.15], [0.14, 0.6, 0.14]); box(ch, '#222', [-0.05, 0.6, -0.15], [0.14, 0.6, 0.14]);
    rider(ch, -0.15, 0.85, c, lighter(c, 0.5), 0.5);
  },
  horse(g, c) {
    const dk = darker(c, 0.45), mane = darker(c, 0.65);
    for (const [x, z] of [[0.9, 0.3], [0.9, -0.3], [-0.9, 0.3], [-0.9, -0.3]]) { box(g, dk, [x, 0.55, z], [0.18, 1.1, 0.18]).userData.leg = Math.sign(x) * Math.sign(z); box(g, '#2a2420', [x, 0.06, z], [0.2, 0.12, 0.2]); }
    ball(g, c, [0, 1.35, 0], [1.25, 0.5, 0.45]);
    box(g, c, [1.25, 1.75, 0], [0.4, 0.9, 0.32], [0, 0, -0.6]);
    box(g, c, [1.7, 2.05, 0], [0.75, 0.3, 0.28], [0, 0, 0.25]);
    box(g, '#f5f0e8', [1.85, 2.13, 0], [0.5, 0.05, 0.08], [0, 0, 0.25]);
    box(g, mane, [1.15, 1.95, 0], [0.55, 0.25, 0.08], [0, 0, -0.6]);
    box(g, mane, [-1.35, 1.2, 0], [0.12, 0.8, 0.14], [0, 0, 0.5]).userData.tail = true;
    box(g, '#f4f4f4', [-0.1, 1.83, 0], [0.9, 0.04, 1.0]); box(g, '#6d4426', [-0.1, 1.9, 0], [0.7, 0.12, 0.6]);
    rider(g, -0.15, 1.95, '#34495e', '#263238', 0.15);
  },
  squirrel(g, c) {
    const lt = lighter(c, 0.35), dk = darker(c, 0.4);
    ball(g, c, [0.1, 0.55, 0], [0.9, 0.5, 0.45]);
    ball(g, c, [1.0, 0.85, 0], [0.38, 0.35, 0.35]);
    for (const z of [0.18, -0.18]) { box(g, dk, [0.95, 1.25, z], [0.08, 0.25, 0.1]); ball(g, '#111', [1.32, 0.95, z * 0.9], [0.06, 0.06, 0.06]); }
    ball(g, '#e8a0a0', [1.38, 0.82, 0], [0.05, 0.05, 0.05]);
    const tail = new THREE.Group(); tail.position.set(-0.7, 0.7, 0); tail.userData.tail = true; g.add(tail);
    ball(tail, c, [-0.45, 0.55, 0], [0.55, 0.9, 0.42], [0, 0, 0.45]); ball(tail, lt, [-0.6, 1.1, 0], [0.42, 0.5, 0.38]);
    ball(g, '#a1764a', [1.45, 0.55, 0], [0.13, 0.15, 0.13]); ball(g, '#6d4c2e', [1.45, 0.67, 0], [0.12, 0.06, 0.12]);
    for (const [x, z] of [[0.6, 0.3], [0.6, -0.3], [-0.4, 0.35], [-0.4, -0.35]]) ball(g, dk, [x, 0.12, z], [0.2, 0.12, 0.12]);
  },
  snail(g, c) {
    box(g, '#cbb58c', [0.1, 0.25, 0], [3.6, 0.45, 0.8]);
    ball(g, '#cbb58c', [1.9, 0.35, 0], [0.3, 0.3, 0.4]);
    for (const z of [0.22, -0.22]) { box(g, '#8a7350', [2.1, 0.75, z], [0.06, 0.7, 0.06], [0, 0, -0.3]); ball(g, '#3a2f20', [2.22, 1.1, z], [0.1, 0.1, 0.1]); }
    const shell = ball(g, c, [-0.25, 1.05, 0], [1.05, 0.95, 0.7]);
    part(g, new THREE.TorusGeometry(0.55, 0.12, 8, 20), darker(c, 0.5), [-0.25, 1.05, 0.62], [1, 1, 1]);
    part(g, new THREE.TorusGeometry(0.55, 0.12, 8, 20), darker(c, 0.5), [-0.25, 1.05, -0.62], [1, 1, 1]);
    shell.userData.shell = true;
  }
};

const FRONT_WHEELS = new Set(['Wheel_FL', 'Wheel_FR', 'Wheel_F']);
const REAR_WHEELS = new Set(['Wheel_RL', 'Wheel_RR', 'Wheel_R']);
const HORSE_LEGS = new Set(['Leg_FL', 'Leg_FR', 'Leg_RL', 'Leg_RR']);
const BRAKE_MATS = new WeakMap();

export function makeVehicle(kind, color) {
  const c = color || '#e53935';
  const g = new THREE.Group();
  if (GLB_CACHE.has(kind)) {
    g.userData.isGlb = true;
    const src = GLB_CACHE.get(kind).clone(true);
    const brakeMat = makeBrakeMat();
    BRAKE_MATS.set(g, brakeMat);
    const c1 = new THREE.Color(c), cDark = new THREE.Color(darker(c, 0.35)), cLight = new THREE.Color(lighter(c, 0.35));
    const cloned = new Map();
    const remapMat = mt => {
      if (!mt) return mt;
      const nm = mt.name || '';
      if (nm.startsWith('BrakeLight')) return brakeMat;
      if (nm.startsWith('Paint_Primary') || nm.startsWith('Paint_Dark') || nm.startsWith('Paint_Light')) {
        if (!cloned.has(mt)) {
          const m2 = mt.clone();
          m2.color.copy(nm.startsWith('Paint_Dark') ? cDark : nm.startsWith('Paint_Light') ? cLight : c1);
          cloned.set(mt, m2);
        }
        return cloned.get(mt);
      }
      return mt;
    };
    src.traverse(o => {
      if (!o.isMesh) return;
      o.castShadow = true; o.receiveShadow = true;
      o.material = Array.isArray(o.material) ? o.material.map(remapMat) : remapMat(o.material);
    });
    const nodes = [...src.children];
    for (const node of nodes) {
      if (node.name === 'Chassis') node.userData.isChassis = true;
      else if (FRONT_WHEELS.has(node.name)) {
        const bb = new THREE.Box3().setFromObject(node);
        const r = Math.max(0.15, (bb.max.y - bb.min.y) * 0.5) || 0.38;
        const pv = new THREE.Group();
        pv.position.copy(node.position);
        pv.userData.steerPivot = true;
        node.position.set(0, 0, 0);
        node.userData.wheelSpin = r;
        pv.add(node);
        src.add(pv);
      } else if (REAR_WHEELS.has(node.name)) {
        const bb = new THREE.Box3().setFromObject(node);
        node.userData.wheelSpin = Math.max(0.15, (bb.max.y - bb.min.y) * 0.5) || 0.38;
      } else if (HORSE_LEGS.has(node.name)) {
        node.userData.leg = (node.name === 'Leg_FL' || node.name === 'Leg_RR') ? 1 : -1;
      } else if (node.name === 'Tail') {
        node.userData.tail = true;
      } else if (node.name === 'Body' && kind === 'squirrel') {
        node.userData.hopBody = true;
        node.userData.baseY = node.position.y;
      }
    }
    g.add(src);
    return g;
  }
  (BUILD[kind] || BUILD.auto)(g, c);
  g.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  return g;
}

// Kleine Bewegungen (Räder, Lenkung, Karosserie-Neigung, Bremslichter, Tier-Animationen), nur Aussehen
export function animateVehicle(g, kind, t, speed, opts = {}) {
  const root = g.userData.isGlb ? (g.children[0] || g) : g;
  if (kind === 'horse' || kind === 'squirrel' || kind === 'snail') {
    const f = Math.min(1, Math.abs(speed) / 8);
    root.traverse(o => {
      if (o.userData.leg) o.rotation.z = Math.sin(t * 12) * 0.5 * f * o.userData.leg;
      if (o.userData.tail) o.rotation.x = Math.sin(t * 6) * 0.25 * (0.3 + f);
      if (o.userData.hopBody) o.position.y = (o.userData.baseY || 0) + Math.abs(Math.sin(t * 10)) * 0.25 * f;
    });
    if (kind === 'squirrel' && !g.userData.isGlb && g.children[0]) g.children[0].position.y = 0.55 + Math.abs(Math.sin(t * 10)) * 0.25 * f;
    return;
  }
  const { dt = 1 / 60, steer = 0, braking = false, boost = false, drift = false, accel = 0 } = opts;
  const k = 1 - Math.exp(-dt * 12);
  const lean = kind === 'moto' || kind === 'bike' || kind === 'scooter';
  const latFactor = Math.min(1, Math.abs(speed) / 14) * (drift ? 1.45 : 1);
  const targetRoll = (lean ? 1 : -1) * steer * latFactor * (lean ? 0.28 : 0.11);
  const targetPitch = braking ? -0.045 : boost ? 0.04 : accel > 0 ? 0.018 : 0;
  for (const o of root.children) {
    if (o.userData.steerPivot) {
      o.rotation.y = -steer * 0.45;
      const sp = o.children[0];
      if (sp?.userData?.wheelSpin) sp.rotation.z -= (speed * dt) / sp.userData.wheelSpin;
    } else if (o.userData.wheelSpin) {
      o.rotation.z -= (speed * dt) / o.userData.wheelSpin;
    } else if (o.userData.isChassis) {
      o.rotation.x += (targetRoll - o.rotation.x) * k;
      o.rotation.z += (targetPitch - o.rotation.z) * k;
    }
  }
  const bm = BRAKE_MATS.get(g);
  if (bm) {
    bm.emissive.set(braking ? '#ff1a1a' : '#550000');
    bm.emissiveIntensity = braking ? 2.2 : 0.8;
  }
}
