// 3D-Darstellung mit Three.js. Spiellogik bleibt flach (x, y in Metern); hier: Welt-x -> 3D-x, Welt-y -> 3D-z, oben = 3D-y.
// Gleiche Schnittstelle wie der 2D-Renderer: render(session, hud, view), reset(), screenToWorld(), worldToScreen(), angle().
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ITEMS } from '../shared/items.mjs';
import { kidsAt, KID, PLACE_ICON } from '../shared/places.mjs';
import { buildScenery } from './scenery.mjs';
import { PHYS } from '../shared/config.mjs';
import { footOnRoad } from '../shared/world.mjs';
import { makeVehicle, animateVehicle, modelRev, makeSkyEnv, getPropModel } from './models3d.mjs';
import { hopOf } from './session.mjs';
import { soccerStations, STATION_R } from '../shared/arena.mjs';
import { zoom } from './zoom.mjs';
import { pointInPoly } from '../shared/geometry.mjs';

export function webglOK() {
  try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch { return false; }
}

const SKY = '#a9d4f5';
let GL = null;
function getGL(canvas) {
  if (!GL) {
    GL = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    GL.outputColorSpace = THREE.SRGBColorSpace; GL.shadowMap.type = THREE.PCFSoftShadowMap;
    GL.toneMapping = THREE.ACESFilmicToneMapping; GL.toneMappingExposure = 1.06;
    GL.toneMapping = THREE.ACESFilmicToneMapping; GL.toneMappingExposure = 1.06;
  }
  return GL;
}

// ---- Qualität (automatisch, je Gerät gemerkt) ----
const LV = [{ dpr: 1.5, far: 260, shadows: true, trees: true }, { dpr: 1.0, far: 170, shadows: false, trees: true }, { dpr: 0.75, far: 115, shadows: false, trees: false }];
const Q = { lvl: 0, ema: 16, bad: 0, t: 0 };
try { const s = +localStorage.getItem('ur-q3'); if (s > 0) Q.lvl = Math.min(2, s); } catch {}
function adapt() {
  const now = performance.now(), dt = now - (Q.t || now); Q.t = now;
  if (dt <= 0 || dt > 250) return;
  Q.ema += (dt - Q.ema) * 0.08;
  Q.bad = Q.ema > 25 ? Q.bad + dt : Math.max(0, Q.bad - dt * 0.5);
  if (Q.bad > 1500 && Q.lvl < 2) { Q.lvl++; Q.bad = 0; Q.ema = 16; try { localStorage.setItem('ur-q3', Q.lvl); } catch {} }
}

// ---- Geometrie-Helfer: Dreiecke in Arrays sammeln, am Ende EIN Mesh pro Farbe/Ebene ----
class Bucket {
  constructor() { this.p = []; this.c = []; this.uv = []; }
  tri(a, b, c, col) {           // a,b,c = [x,y,z]; Normale aus dem Dreieck
    this.p.push(...a, ...b, ...c); if (col) for (let i = 0; i < 3; i++) this.c.push(col.r, col.g, col.b);
  }
  triUp(a, b, c, col) {         // flaches Dreieck immer mit Vorderseite nach oben (sonst dunkel/unsichtbar)
    const cy = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
    cy >= 0 ? this.tri(a, b, c, col) : this.tri(a, c, b, col);
  }
  quadFlat(x1, z1, x2, z2, x3, z3, x4, z4, y) { this.triUp([x1, y, z1], [x3, y, z3], [x2, y, z2]); this.triUp([x1, y, z1], [x4, y, z4], [x3, y, z3]); }
  mesh(material, flatUp = false, worldUV = 0) {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    if (worldUV && !this.uv.length) { const uv = new Float32Array(this.p.length / 3 * 2); for (let i = 0, j = 0; i < this.p.length; i += 3, j += 2) { uv[j] = this.p[i] / worldUV; uv[j + 1] = this.p[i + 2] / worldUV; } g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); }
    if (this.c.length) g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    if (this.uv.length) g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    if (flatUp) { const n = new Float32Array(this.p.length); for (let i = 1; i < n.length; i += 3) n[i] = 1; g.setAttribute('normal', new THREE.BufferAttribute(n, 3)); }
    else g.computeVertexNormals();
    return new THREE.Mesh(g, material);
  }
}
const flatMat = color => new THREE.MeshLambertMaterial({ color });
// Kleine, kachelbare Oberflächen-Texturen (einmal im Browser gezeichnet, keine Dateien): Asphalt, Gehwegplatten, Rasen, Dachziegel
function surfTex(kind) {
  const N = kind === 'asphalt' ? 512 : 256, cv = document.createElement('canvas'); cv.width = cv.height = N; const g = cv.getContext('2d');
  let seed = kind.length * 977; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const speck = (cols, n, rMax) => { for (let i = 0; i < n; i++) { g.fillStyle = cols[i % cols.length]; const r = 0.6 + rnd() * rMax; g.fillRect(rnd() * N, rnd() * N, r, r); } };
  if (kind === 'asphalt') {
    g.fillStyle = '#60646b'; g.fillRect(0, 0, N, N);
    speck(['#52565c', '#6e7279', '#5a5e65', '#7b7f86'], 14000, 1.8);
    g.fillStyle = 'rgba(42,45,50,.12)';
    for (let i = 0; i < 18; i++) g.fillRect(0, rnd() * N, N, 6 + rnd() * 14);
    g.strokeStyle = 'rgba(35,38,42,.32)'; g.lineWidth = 1.2;
    for (let k = 0; k < 5; k++) { g.beginPath(); let x = rnd() * N, y = rnd() * N; g.moveTo(x, y); for (let j = 0; j < 7; j++) { x += (rnd() - 0.5) * 70; y += (rnd() - 0.5) * 70; g.lineTo(x, y); } g.stroke(); }   // feine Risse
  } else if (kind === 'walk') {
    g.fillStyle = '#cfcac0'; g.fillRect(0, 0, N, N); speck(['#c4bfb5', '#d8d3c9'], 1800, 1.2);
    g.strokeStyle = 'rgba(110,104,92,.45)'; g.lineWidth = 2;
    for (let k = 0; k <= 4; k++) { g.beginPath(); g.moveTo(k * N / 4, 0); g.lineTo(k * N / 4, N); g.moveTo(0, k * N / 4); g.lineTo(N, k * N / 4); g.stroke(); }   // Gehwegplatten 50 cm
  } else {
    g.fillStyle = '#a2cb88'; g.fillRect(0, 0, N, N); speck(['#93bf78', '#b0d695', '#8ab670', '#9bc681'], 6000, 2.2);
  }
  const t = new THREE.CanvasTexture(cv); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
const texMat = kind => new THREE.MeshStandardMaterial({ map: surfTex(kind), roughness: kind === 'asphalt' ? 0.86 : 0.92, metalness: kind === 'asphalt' ? 0.04 : 0.0 });
let _roofTex = null;
function roofTex() {
  if (_roofTex) return _roofTex;
  const N = 256, cv = document.createElement('canvas'); cv.width = cv.height = N; const g = cv.getContext('2d');
  g.fillStyle = '#f2f2f2'; g.fillRect(0, 0, N, N);
  const rows = 8, cols = 8, rh = N / rows, cw = N / cols;
  for (let r = 0; r < rows; r++) {
    const off = (r % 2) * (cw * 0.5);
    for (let c = -1; c <= cols; c++) {
      const v = 228 + Math.floor(hash(c + 13, r + 7) * 26);
      g.fillStyle = `rgb(${v},${v},${v})`;
      g.fillRect(c * cw + off + 1, r * rh + 1, cw - 2, rh - 2);
    }
    g.fillStyle = 'rgba(0,0,0,.18)'; g.fillRect(0, (r + 1) * rh - 3, N, 3);
  }
  _roofTex = new THREE.CanvasTexture(cv); _roofTex.wrapS = _roofTex.wrapT = THREE.RepeatWrapping; _roofTex.colorSpace = THREE.SRGBColorSpace; _roofTex.anisotropy = 4;
  return _roofTex;
}

// Band entlang einer Linie (Welt x,y) mit runden Gelenken, flach auf Höhe y
function ribbon(bk, pts, hw, y, caps = true) {
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[i + 1], dx = bx - ax, dz = bz - az, l = Math.hypot(dx, dz); if (l < 1e-6) continue;
    const nx = -dz / l * hw, nz = dx / l * hw;
    bk.quadFlat(ax + nx, az + nz, bx + nx, bz + nz, bx - nx, bz - nz, ax - nx, az - nz, y);
  }
  if (!caps || hw < 0.4) return;
  const seg = hw > 3 ? 12 : 8;
  for (let i = 0; i < pts.length; i++) {
    const [cx, cz] = pts[i];
    for (let k = 0; k < seg; k++) { const a0 = k / seg * Math.PI * 2, a1 = (k + 1) / seg * Math.PI * 2; bk.triUp([cx, y, cz], [cx + Math.cos(a1) * hw, y, cz + Math.sin(a1) * hw], [cx + Math.cos(a0) * hw, y, cz + Math.sin(a0) * hw]); }
  }
}
// Polygon (Welt x,y) als flache Fläche
function polyFlat(bk, pts, y) {
  const shape = pts.map(([x, z]) => new THREE.Vector2(x, z)), tris = THREE.ShapeUtils.triangulateShape(shape, []);
  for (const [a, b, c] of tris) bk.triUp([pts[a][0], y, pts[a][1]], [pts[c][0], y, pts[c][1]], [pts[b][0], y, pts[b][1]]);
}

function textSprite(text, { size = 48, color = '#fff', bg = 'rgba(0,0,0,.55)', h = 1.4, pad = 14 } = {}) {
  const cv = document.createElement('canvas'), g = cv.getContext('2d'), font = `bold ${size}px system-ui, "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", Arial`;
  g.font = font; const w = Math.ceil(g.measureText(text).width) + pad * 2; cv.width = w; cv.height = size + pad * 1.4;
  g.font = font; g.textAlign = 'center'; g.textBaseline = 'middle';
  if (bg) { g.fillStyle = bg; g.beginPath(); g.roundRect(0, 0, cv.width, cv.height, cv.height / 2.5); g.fill(); }
  g.lineWidth = size / 8; g.strokeStyle = 'rgba(0,0,0,.8)'; g.strokeText(text, w / 2, cv.height / 2 + 2); g.fillStyle = color; g.fillText(text, w / 2, cv.height / 2 + 2);
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthWrite: false, transparent: true }));
  sp.scale.set(h * cv.width / cv.height, h, 1); sp.renderOrder = 5; sp.userData.w = h * cv.width / cv.height / h * 1.1;
  return sp;
}

const hash = (x, y) => { let h = Math.imul((x | 0) ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(y | 0, 0xc2b2ae35); h ^= h >>> 15; h = Math.imul(h, 0x27d4eb2f); h ^= h >>> 13; return (h >>> 0) / 4294967296; };
const ROOF = ['#b5533c', '#a24a37', '#8e4433', '#c0664a', '#5a5e66', '#4a4e55', '#7a4f3e'].map(c => new THREE.Color(c));
const WALL = ['#f3e7d3', '#ead8bd', '#f6f1e8', '#e9d2b4', '#dcd6cc', '#f2dcc2', '#e8c9a8'].map(c => new THREE.Color(c));
const FLAT_SMALL = new Set(['garage', 'garages', 'carport', 'shed', 'roof', 'service']);

// ---- Echte 3D-Gebäude (LoD2) mit Dachfarben aus dem Luftbild und Fassaden-Typen + PBR-Fenster ----
function facadeTex(kind) {
  const N = 256, cv = document.createElement('canvas'), rc = document.createElement('canvas');
  cv.width = cv.height = rc.width = rc.height = N;
  const g = cv.getContext('2d'), rg = rc.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, N, N);
  rg.fillStyle = '#e0e0e0'; rg.fillRect(0, 0, N, N);
  if (kind === 'brick') {                 // Klinker: feines Fugenraster
    g.fillStyle = '#d4d0cb';
    for (let y = 0; y < N; y += 12) {
      g.fillRect(0, y, N, 2);
      for (let x = ((y / 12) % 2) ? 0 : 12; x < N; x += 24) g.fillRect(x, y, 2, 12);
    }
  } else {
    for (let i = 0; i < 2200; i++) {
      g.fillStyle = `rgba(0,0,0,${hash(i, 4) * 0.045})`;
      g.fillRect(hash(i, 5) * N, hash(i, 6) * N, 3, 3);
    }
  }
  // Dezente Geschoss-/Sockelschattierung
  const ao = g.createLinearGradient(0, 0, 0, N);
  ao.addColorStop(0, 'rgba(0,0,0,0.08)'); ao.addColorStop(0.12, 'rgba(0,0,0,0)');
  ao.addColorStop(0.88, 'rgba(0,0,0,0)'); ao.addColorStop(1, 'rgba(0,0,0,0.12)');
  g.fillStyle = ao; g.fillRect(0, 0, N, N);
  if (kind !== 'plain') {                 // Fenster: Rahmen, Fensterbank und spiegelndes Glas
    g.fillStyle = '#f2f0ec'; g.fillRect(64, 70, 128, 128);
    const gr = g.createLinearGradient(0, 78, 0, 190);
    gr.addColorStop(0, '#5a7fa6'); gr.addColorStop(0.55, '#2b4159'); gr.addColorStop(1, '#1d2b3a');
    g.fillStyle = gr; g.fillRect(72, 78, 112, 112);
    rg.fillStyle = '#1e1e1e'; rg.fillRect(72, 78, 112, 112);   // Glas glatt -> fängt Himmelsreflexe ein
    g.fillStyle = '#eae8e4'; g.fillRect(124, 78, 8, 112); g.fillRect(72, 130, 112, 6);
    g.fillStyle = '#b4b0a8'; g.fillRect(58, 194, 140, 10);
    rg.fillStyle = '#d8d8d8'; rg.fillRect(124, 78, 8, 112); rg.fillRect(72, 130, 112, 6);
  }
  const map = new THREE.CanvasTexture(cv); map.wrapS = map.wrapT = THREE.RepeatWrapping; map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 4;
  const roughMap = new THREE.CanvasTexture(rc); roughMap.wrapS = roughMap.wrapT = THREE.RepeatWrapping; roughMap.anisotropy = 4;
  return { map, roughMap };
}
const PLASTER = ['#f4efe6', '#efe6d2', '#e9e2d6', '#f2e6c9', '#ddd8d0', '#f6f2ea'].map(c => new THREE.Color(c));
const BRICKC = ['#9c5a45', '#a8735c', '#b0603f', '#d6c08e', '#c8ad7a', '#cdb88f', '#a99886'].map(c => new THREE.Color(c));
function makeFlagCloth(w, h, segX, segY, mat) {
  const geo = new THREE.PlaneGeometry(w, h, segX, segY);
  geo.translate(w / 2, 0, 0);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.userData.basePos = new Float32Array(geo.attributes.position.array);
  mesh.userData.fw = w;
  return mesh;
}
function waveFlag(mesh, t, speed = 5.5, amp = 0.24, phase = 0) {
  const pos = mesh.geometry?.attributes?.position, base = mesh.userData?.basePos, fw = mesh.userData?.fw || 1;
  if (!pos || !base) return;
  const arr = pos.array;
  for (let i = 0; i < arr.length; i += 3) {
    const bx = base[i], by = base[i + 1], bz = base[i + 2], u = bx / fw;
    const w = Math.sin(u * 4.8 - t * speed + phase + by * 1.1);
    arr[i + 1] = by + w * u * amp * 0.16;
    arr[i + 2] = bz + w * (u * amp);
  }
  pos.needsUpdate = true;
}

// OSM-Gebäude 1343556260 = Neubau der Peter-Ustinov-Gesamtschule an der Falkenstraße (seit 2026, noch nicht in den LoD2-Daten).
// Aussehen nach Foto der AG: 3 Geschosse, Flachdach, graubeiger Klinker, dunkles Vordach mit weißer Schrift, buntes Logo rechts oben.
const NEUBAU_ID = 1343556260;
function addNeubauFront(world, grp, pts) {
  // Straßenseite = längste Kante, deren Außenseite der Straße am nächsten ist
  let best = null;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], q = pts[(i + 1) % pts.length], L = Math.hypot(q[0] - a[0], q[1] - a[1]); if (L < 20) continue;
    const ux = (q[0] - a[0]) / L, uz = (q[1] - a[1]) / L, mx = (a[0] + q[0]) / 2, mz = (a[1] + q[1]) / 2;
    for (const sg of [1, -1]) { const nx = -uz * sg, nz = ux * sg, d = world.roadDist(mx + nx * 6, mz + nz * 6, 60); if (!best || d < best.d) best = { d, a, q, L, ux, uz, nx, nz }; }
  }
  if (!best) return { glowMats: [], flags: [] };
  // Kante von West nach Ost ausrichten (wer davor steht und nach Süden schaut, hat Osten links)
  let { a, q, L, ux, uz, nx, nz } = best; if (ux < 0) { [a, q] = [q, a]; ux = -ux; uz = -uz; }
  const at = (f, out, y) => new THREE.Vector3(a[0] + ux * L * f + nx * out, y, a[1] + uz * L * f + nz * out), yaw = Math.atan2(nx, nz);

  const darkMetal = new THREE.MeshStandardMaterial({ color: '#2b2f33', roughness: 0.45, metalness: 0.35 });
  const schoolGlowMat = new THREE.MeshStandardMaterial({ color: '#405d76', emissive: '#ffcb72', emissiveIntensity: 0, roughness: 0.14, metalness: 0.52 });
  const schoolLedMat = new THREE.MeshStandardMaterial({ color: '#fff3d6', emissive: '#ffd584', emissiveIntensity: 0.15, roughness: 0.4 });
  schoolLedMat.userData.isLed = true;
  const glowMats = [schoolGlowMat, schoolLedMat], flags = [];

  // Dach-Attika (umlaufendes dunkles Gesims auf allen Neubau-Kanten)
  for (let i = 0; i < pts.length; i++) {
    const p0 = pts[i], p1 = pts[(i + 1) % pts.length], segL = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
    if (segL < 1) continue;
    const beam = new THREE.Mesh(new THREE.BoxGeometry(segL + 0.3, 0.65, 0.42), darkMetal);
    beam.position.set((p0[0] + p1[0]) / 2, 11.325, (p0[1] + p1[1]) / 2);
    beam.rotation.y = -Math.atan2(p1[1] - p0[1], p1[0] - p0[0]);
    grp.add(beam);
  }

  // Vordach: 0,27–0,60 der Länge ab West, 2,6 m tief, Unterkante 3,1 m + 4 Stahlstützen + LED-Band
  const f0 = 0.27, f1 = 0.60, cl = L * (f1 - f0), c = at((f0 + f1) / 2, 1.3, 3.45);
  const roof = new THREE.Mesh(new THREE.BoxGeometry(cl, 0.7, 2.6), darkMetal);
  roof.position.copy(c); roof.rotation.y = yaw; grp.add(roof);
  const colGeo = new THREE.CylinderGeometry(0.14, 0.14, 3.15, 8);
  for (const fc of [f0 + 0.015, f0 + (f1 - f0) * 0.35, f0 + (f1 - f0) * 0.65, f1 - 0.015]) {
    const col = new THREE.Mesh(colGeo, darkMetal); col.position.copy(at(fc, 2.35, 1.575)); grp.add(col);
  }
  const led = new THREE.Mesh(new THREE.BoxGeometry(cl, 0.08, 0.14), schoolLedMat);
  led.position.copy(at((f0 + f1) / 2, 2.45, 3.06)); led.rotation.y = yaw; grp.add(led);

  // Eingangs-Glasfront im Erdgeschoss unter dem Vordach + Treppenhaus-Glasfassade darüber + Klassenraum-Fensterbänder
  const foyer = new THREE.Mesh(new THREE.BoxGeometry(cl * 0.94, 3.05, 0.12), schoolGlowMat);
  foyer.position.copy(at((f0 + f1) / 2, 0.12, 1.55)); foyer.rotation.y = yaw; grp.add(foyer);
  for (const fm of [f0 + 0.01, (f0 + f1) / 2, f1 - 0.01]) {
    const mul = new THREE.Mesh(new THREE.BoxGeometry(0.16, 3.1, 0.2), darkMetal);
    mul.position.copy(at(fm, 0.14, 1.55)); mul.rotation.y = yaw; grp.add(mul);
  }
  const stairW = L * 0.13;
  const stair = new THREE.Mesh(new THREE.BoxGeometry(stairW, 6.7, 0.14), schoolGlowMat);
  stair.position.copy(at(0.495, 0.14, 7.25)); stair.rotation.y = yaw; grp.add(stair);
  for (const sf of [0.43, 0.56]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.22, 6.8, 0.24), darkMetal);
    post.position.copy(at(sf, 0.16, 7.25)); post.rotation.y = yaw; grp.add(post);
  }
  for (const [ra, rb] of [[0.05, 0.24], [0.74, 0.95]]) {
    const rw = L * (rb - ra);
    for (const ry of [4.65, 7.65]) {
      const rib = new THREE.Mesh(new THREE.BoxGeometry(rw, 1.3, 0.08), schoolGlowMat);
      rib.position.copy(at((ra + rb) / 2, 0.07, ry)); rib.rotation.y = yaw; grp.add(rib);
    }
  }

  // 6-farbige PUG-Fassadenlamellen rechts neben dem Treppenhaus
  const PUG_FINS = ['#e94e1b', '#2a9fd6', '#f4b400', '#8bb83a', '#b4318e', '#0097a7'];
  const finGeo = new THREE.BoxGeometry(0.36, 6.4, 0.55);
  for (let i = 0; i < PUG_FINS.length; i++) {
    const fin = new THREE.Mesh(finGeo, new THREE.MeshLambertMaterial({ color: PUG_FINS[i] }));
    fin.position.copy(at(0.61 + i * 0.022, 0.28, 7.1)); fin.rotation.y = yaw; grp.add(fin);
  }

  // Dach-Oberlicht und Photovoltaik-Anlage auf dem Haupttrakt
  const skyFrame = new THREE.Mesh(new THREE.BoxGeometry(13.8, 1.38, 5.1), darkMetal);
  skyFrame.position.copy(at(0.45, -7.2, 11.6)); skyFrame.rotation.y = yaw; grp.add(skyFrame);
  const skyGlass = new THREE.Mesh(new THREE.BoxGeometry(13.3, 1.32, 4.6), schoolGlowMat);
  skyGlass.position.copy(at(0.45, -7.2, 11.72)); skyGlass.rotation.y = yaw; grp.add(skyGlass);
  const solarMat = new THREE.MeshStandardMaterial({ color: '#1a2d50', roughness: 0.22, metalness: 0.55 });
  const solarGeo = new THREE.BoxGeometry(3.2, 0.08, 1.9);
  for (const fx of [0.15, 0.22, 0.29, 0.68, 0.75, 0.82]) for (const fo of [-5.5, -9.5]) {
    const pv = new THREE.Mesh(solarGeo, solarMat);
    pv.position.copy(at(fx, fo, 11.45)); pv.rotation.set(0.34, yaw, 0, 'YXZ'); grp.add(pv);
  }

  // 3 bunte PUG-Fahnenmasten auf dem Schulvorplatz (sicher abseits der Straße)
  const poleMat = new THREE.MeshStandardMaterial({ color: '#cfd6de', roughness: 0.35, metalness: 0.7 });
  const mastGeo = new THREE.CylinderGeometry(0.06, 0.09, 7.4, 8);
  const flagCols = ['#e94e1b', '#2a9fd6', '#f4b400'];
  for (let i = 0; i < 3; i++) {
    const fg = new THREE.Group();
    fg.position.copy(at(0.14 + i * 0.04, 4.0, 0)); fg.rotation.y = yaw;
    const mast = new THREE.Mesh(mastGeo, poleMat); mast.position.y = 3.7; fg.add(mast);
    const cloth = makeFlagCloth(2.2, 1.25, 8, 4, new THREE.MeshLambertMaterial({ color: flagCols[i], side: THREE.DoubleSide }));
    cloth.position.set(0, 6.45, 0); cloth.rotation.y = 0.25;
    fg.add(cloth); flags.push(cloth); grp.add(fg);
  }

  const cv = document.createElement('canvas'); cv.width = 1024; cv.height = 64; const g = cv.getContext('2d');
  g.fillStyle = '#2b2f33'; g.fillRect(0, 0, 1024, 64); g.fillStyle = '#fff'; g.textBaseline = 'middle'; g.textAlign = 'center';
  g.font = 'bold 40px system-ui, Arial'; const w1 = g.measureText('PETER-USTINOV-').width; g.font = '40px system-ui, Arial'; const w2 = g.measureText('GESAMTSCHULE').width;
  g.textAlign = 'left'; let x = 512 - (w1 + w2) / 2; g.font = 'bold 40px system-ui, Arial'; g.fillText('PETER-USTINOV-', x, 34); g.font = '40px system-ui, Arial'; g.fillText('GESAMTSCHULE', x + w1, 34);
  const tt = new THREE.CanvasTexture(cv); tt.colorSpace = THREE.SRGBColorSpace; tt.anisotropy = 4;
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(cl, 0.7), new THREE.MeshBasicMaterial({ map: tt }));
  sign.position.copy(at((f0 + f1) / 2, 2.62, 3.45)); sign.rotation.y = yaw; grp.add(sign);
  // Schwarz-weißes Schachbrett-Pflaster zwischen Gehweg und Vorplatz (Foto der AG), 1,2 m breit, über die ganze Front
  let D = 0; for (let o = 0; o < 30; o += 0.25) { const p = at(0.5, o, 0); if (world.roadDist(p.x, p.z, 60) < 3.6) { D = o; break; } }
  if (D > 2) {
    const cb = document.createElement('canvas'); cb.width = 256; cb.height = 16; const h = cb.getContext('2d');
    for (let i = 0; i < 32; i++) for (let j = 0; j < 2; j++) { h.fillStyle = (i + j) % 2 ? '#26282b' : '#eeeeea'; h.fillRect(i * 8, j * 8, 8, 8); }
    const ct = new THREE.CanvasTexture(cb); ct.colorSpace = THREE.SRGBColorSpace; ct.wrapS = THREE.RepeatWrapping; ct.magFilter = THREE.NearestFilter; ct.repeat.set(L / 19.2, 1); ct.anisotropy = 4;
    const band = new THREE.Mesh(new THREE.PlaneGeometry(L, 1.2), new THREE.MeshLambertMaterial({ map: ct, polygonOffset: true, polygonOffsetFactor: -4 }));
    band.rotation.order = 'YXZ'; band.rotation.y = yaw; band.rotation.x = -Math.PI / 2; band.position.copy(at(0.5, D - 0.6, 0.05)); band.receiveShadow = true; grp.add(band);
  }
  // Logo an der Fassade (oben, rechts vom Vordach von der Straße aus gesehen = westlich)
  const m = new THREE.MeshBasicMaterial({ transparent: true }); const lg = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), m);
  lg.position.copy(at(0.34, 0.08, 8.4)); lg.rotation.y = yaw; lg.visible = false; grp.add(lg);
  const img = new Image(); img.onload = () => { const t = new THREE.Texture(img); t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true; m.map = t; m.needsUpdate = true; lg.scale.set(2.8, 2.8 * img.naturalHeight / img.naturalWidth, 1); lg.visible = true; }; img.src = 'assets/pug-logo.png';
  return { glowMats, flags };
}
// Kamera-Stufen (Faktoren für Abstand, Höhe, Blick nach vorn): −2 Vogelperspektive … +1 nah; +2 = Ich-Perspektive (eigener Zweig)
const ZOOM3D = { '-2': { d: 2.5, h: 6.5, l: 2.6 }, '-1': { d: 1.6, h: 2.6, l: 1.6 }, 0: { d: 1, h: 1, l: 1 }, 1: { d: 0.66, h: 0.78, l: 0.8 } };
function buildLod2(world, grp) {
  const D = world.map.b3d, s = 1 / (D.scale || 10), CH = 200, chunks = new Map();
  const chunkOf = (x, y) => { const k = Math.floor(x / CH) + ':' + Math.floor(y / CH); if (!chunks.has(k)) chunks.set(k, { roof: new Bucket(), plaster: new Bucket(), brick: new Bucket(), plain: new Bucket() }); return chunks.get(k); };   // Kacheln: weit entfernte werden gar nicht gezeichnet
  const feet = [], grid = new Map(), G = 25, key = (i, j) => i + ':' + j;
  const schoolC = world.buildings.filter(b => b.main || b.school).map(b => ({ main: !!b.main, c: b.pts.reduce((a, p) => [a[0] + p[0] / b.pts.length, a[1] + p[1] / b.pts.length], [0, 0]) }));
  const inPoly = (x, y, P) => { let c = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const [xi, yi] = P[i], [xj, yj] = P[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c; } return c; };
  const N = new THREE.Vector3(), U = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);
  const neuPts = world.buildings.find(b => b.id === NEUBAU_ID)?.pts || null;
  // Fassaden je Straße (public/facades.json, von der AG gepflegt): nächstgelegene benannte Straße bestimmt Klinker-Anteil und Farben
  const FAC = world.map.facades || {}, segG = new Map(), SG = 30;
  for (const r of world.roads) if (r.name && FAC[r.name] && Object.keys(FAC[r.name]).length) for (let i = 0; i < r.pts.length - 1; i++) { const a = r.pts[i], q = r.pts[i + 1], k = Math.floor((a[0] + q[0]) / 2 / SG) + ':' + Math.floor((a[1] + q[1]) / 2 / SG); if (!segG.has(k)) segG.set(k, []); segG.get(k).push([a[0], a[1], q[0], q[1], r.name]); }
  const streetOf = (x, y) => { let best = null, bd = 45; const gx = Math.floor(x / SG), gy = Math.floor(y / SG);
    for (let i = gx - 2; i <= gx + 2; i++) for (let j = gy - 2; j <= gy + 2; j++) for (const sg of segG.get(i + ':' + j) || []) { const dx = sg[2] - sg[0], dy = sg[3] - sg[1], l2 = dx * dx + dy * dy || 1, u = Math.max(0, Math.min(1, ((x - sg[0]) * dx + (y - sg[1]) * dy) / l2)), d = Math.hypot(x - sg[0] - u * dx, y - sg[1] - u * dy); if (d < bd) { bd = d; best = sg[4]; } }
    return best ? FAC[best] : null; };
  const cols = a => Array.isArray(a) && a.length ? a.map(c => new THREE.Color(c)) : null;
  for (const b of D.b) {
    const rings = (b.fp || []).map(r => { const o = []; for (let i = 0; i < r.length; i += 2) o.push([r[i] * s, r[i + 1] * s]); return o; }).filter(r => r.length > 2);
    if (rings.length && rings.every(r => footOnRoad(world, r))) continue;        // steht auf der Fahrbahn: weglassen (wie bei der Kollision)
    if (neuPts && rings.length && inPoly(rings[0].reduce((q, p) => q + p[0], 0) / rings[0].length, rings[0].reduce((q, p) => q + p[1], 0) / rings[0].length, neuPts)) continue;   // alter Bestand, wo jetzt der Neubau steht
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9, zmax = 0;
    for (const f of b.f) for (let i = 1; i < f.length; i += 3) { const x = f[i] * s, y = f[i + 1] * s; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); zmax = Math.max(zmax, f[i + 2] * s); }
    if (rings.length) { const fi = feet.push(rings) - 1; for (let i = Math.floor(x0 / G); i <= Math.floor(x1 / G); i++) for (let j = Math.floor(y0 / G); j <= Math.floor(y1 / G); j++) { const k = key(i, j); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(fi); } }
    const h = hash(Math.round(x0 * 7), Math.round(y0 * 7));
    const cxb = (x0 + x1) / 2, cyb = (y0 + y1) / 2;
    const sc = schoolC.find(q => rings.some(r => inPoly(q.c[0], q.c[1], r))) || (world.mainSchool?.type === 'school' && inPoly(cxb, cyb, world.mainSchool.pts) ? { main: true } : null);   // alles auf dem Schulgelände = Schulgebäude
    const fac = streetOf((x0 + x1) / 2, (y0 + y1) / 2), brickShare = Number.isFinite(fac?.klinker) ? fac.klinker : 0.3;
    const kind = zmax < 3.6 ? 'plain' : sc ? 'plaster' : h < 1 - brickShare ? 'plaster' : 'brick';
    const PC = cols(fac?.putzfarben) || PLASTER, BC = cols(fac?.klinkerfarben) || BRICKC;
    const wallC = sc ? new THREE.Color('#efe9de')          /* Schulgebäude: helle Wände wie auf den Luftbildern */ : kind === 'brick' ? BC[Math.floor(hash(Math.round(y0), 3) * BC.length)] : PC[Math.floor(hash(Math.round(x0), 5) * PC.length)];
    const ck = chunkOf((x0 + x1) / 2, (y0 + y1) / 2), roof = ck.roof, walls = ck;
    const roofC = b.c ? new THREE.Color().setRGB(b.c[0] / 255, b.c[1] / 255, b.c[2] / 255, THREE.SRGBColorSpace) : ROOF[Math.floor(h * ROOF.length)];
    for (const f of b.f) {
      const isRoof = f[0] === 1, P = [];
      for (let i = 1; i < f.length; i += 3) P.push([f[i] * s, f[i + 2] * s, f[i + 1] * s]);   // 3D: (x, Höhe, y)
      if (P.length > 3 && P[0][0] === P.at(-1)[0] && P[0][1] === P.at(-1)[1] && P[0][2] === P.at(-1)[2]) P.pop();
      if (P.length < 3) continue;
      N.set(0, 0, 0); for (let i = 0; i < P.length; i++) { const a = P[i], c = P[(i + 1) % P.length]; N.x += (a[1] - c[1]) * (a[2] + c[2]); N.y += (a[2] - c[2]) * (a[0] + c[0]); N.z += (a[0] - c[0]) * (a[1] + c[1]); }
      if (N.lengthSq() < 1e-9) continue; N.normalize();
      // Ebene für die Zerlegung in Dreiecke: Dach -> Grundriss, Wand -> (waagerecht, Höhe)
      let flat2;
      if (isRoof || Math.abs(N.y) > 0.5) flat2 = P.map(p => new THREE.Vector2(p[0], p[2]));
      else { U.crossVectors(UP, N).normalize(); flat2 = P.map(p => new THREE.Vector2(p[0] * U.x + p[2] * U.z, p[1])); }
      let tris; try { tris = THREE.ShapeUtils.triangulateShape(flat2, []); } catch { continue; }
      if (isRoof) { for (const [a, b2, c] of tris) roof.tri(P[a], P[b2], P[c], roofC); continue; }
      const bk = walls[kind];
      for (const [a, b2, c] of tris) { bk.tri(P[a], P[b2], P[c], wallC); for (const k of [a, b2, c]) bk.uv.push(flat2[k].x / 3.2, P[k][1] / 3.0); }
    }
  }
  const roofMat = new THREE.MeshStandardMaterial({ vertexColors: true, map: roofTex(), roughness: 0.78, metalness: 0.04, side: THREE.DoubleSide }), wallMat = {};
  for (const k of ['plaster', 'brick', 'plain']) {
    const ft = facadeTex(k);
    wallMat[k] = new THREE.MeshStandardMaterial({ vertexColors: true, map: ft.map, roughnessMap: ft.roughMap, roughness: 1.0, metalness: 0.12, side: THREE.DoubleSide });
  }
  for (const ck of chunks.values()) {
    if (ck.roof.p.length) { const rm = ck.roof.mesh(roofMat, false, 3.0); rm.receiveShadow = true; grp.add(rm); }
    for (const k of ['plaster', 'brick', 'plain']) if (ck[k].p.length) grp.add(ck[k].mesh(wallMat[k]));
  }
  return {
    covers(pts) {          // OSM-Gebäude liegt in einem echten 3D-Gebäude -> nicht doppelt zeichnen
      const cx = pts.reduce((a, p) => a + p[0], 0) / pts.length, cy = pts.reduce((a, p) => a + p[1], 0) / pts.length;
      return (grid.get(key(Math.floor(cx / G), Math.floor(cy / G))) || []).some(fi => feet[fi].some(r => inPoly(cx, cy, r)));
    }
  };
}

// ---- Statische Welt (Boden, Straßen, Häuser, Bäume): einmal pro Karte, von allen Strecken geteilt ----
const STATIC = new WeakMap();
function buildStatic(world) {
  if (STATIC.has(world.map)) return STATIC.get(world.map);
  const grp = new THREE.Group(), B = world.bounds;
  const cx = (B.minx + B.maxx) / 2, cz = (B.miny + B.maxy) / 2, size = Math.max(B.maxx - B.minx, B.maxy - B.miny) + 800;
  // Boden mit dezenter Rasen-Textur
  const cv = document.createElement('canvas'); cv.width = cv.height = 256; const g = cv.getContext('2d');
  g.fillStyle = '#8fbf7a'; g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 2600; i++) { g.fillStyle = hash(i, 1) < 0.5 ? 'rgba(70,120,55,.25)' : 'rgba(190,225,160,.25)'; g.fillRect(hash(i, 2) * 256, hash(i, 3) * 256, 2, 2); }
  const tex = new THREE.CanvasTexture(cv); tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.repeat.set(size / 30, size / 30); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshLambertMaterial({ map: tex }));
  ground.rotation.x = -Math.PI / 2; ground.position.set(cx, 0, cz); ground.receiveShadow = true; grp.add(ground);

  // Flächen: Schulhof, Sportplätze
  const area = new Bucket(), pitch = new Bucket();
  for (const s of world.schools) polyFlat(area, s.pts, 0.01);
  for (const p of world.pitches) polyFlat(pitch, p.pts, 0.02);
  grp.add(area.mesh(flatMat('#cfe3a6', 1), true), pitch.mesh(flatMat('#7cbf6a', 2), true));

  // Straßen: Gehweg, Bordstein, Fahrbahn je Farbe, Fußwege, Mittellinien
  const walk = new Bucket(), verge = new Bucket(), curb = new Bucket(), path = new Bucket(), lines = new Bucket(), asph = new Map();
  for (const r of world.decorRoads) ribbon(path, r.pts, 0.75, 0.03);
  for (const r of world.roads) {
    ribbon(walk, r.pts, r.hw + 2.5, 0.05);       // Gehweg: 75 % Tempo
    ribbon(verge, r.pts, r.hw + 6, 0.02);        // Grünstreifen: halbes Tempo
    ribbon(curb, r.pts, r.hw + 0.28, 0.072);     // Bordstein rund um die Fahrbahn
    const col = '#6a6d73'; if (!asph.has(col))     // eine Asphaltfarbe: keine flimmernden Überlappungen an Kreuzungen
      asph.set(col, new Bucket());
    ribbon(asph.get(col), r.pts, r.hw, 0.08);
    if (r.hw * 2 >= 6) {                                     // gestrichelte Mittellinie
      let acc = 0;
      for (let i = 0; i < r.pts.length - 1; i++) {
        const [ax, az] = r.pts[i], [bx, bz] = r.pts[i + 1], l = Math.hypot(bx - ax, bz - az); if (l < 1e-6) continue;
        const ux = (bx - ax) / l, uz = (bz - az) / l, nx = -uz * 0.11, nz = ux * 0.11;
        for (let s = (7 - acc % 7) % 7; s < l; s += 7) { const e = Math.min(l, s + 3), x0 = ax + ux * s, z0 = az + uz * s, x1 = ax + ux * e, z1 = az + uz * e; lines.quadFlat(x0 + nx, z0 + nz, x1 + nx, z1 + nz, x1 - nx, z1 - nz, x0 - nx, z0 - nz, 0.11); }
        acc += l;
      }
    }
  }
  const vergeM = verge.mesh(texMat('verge'), true, 4), walkM = walk.mesh(texMat('walk'), true, 2), curbM = curb.mesh(new THREE.MeshStandardMaterial({ color: '#b8b4ac', roughness: 0.88 }), true);
  vergeM.receiveShadow = walkM.receiveShadow = curbM.receiveShadow = true;
  grp.add(vergeM, path.mesh(flatMat('#c2b6a2', 1), true), walkM, curbM);
  const asphMats = [];
  for (const [, bk] of asph) { const mt = texMat('asphalt'); asphMats.push(mt); const am = bk.mesh(mt, true, 7); am.receiveShadow = true; grp.add(am); }
  grp.add(lines.mesh(flatMat('#f4f4f4', 4), true));

  // Häuser: Wände hochgezogen, Wohnhäuser mit Satteldach, sonst Flachdach. Ein Mesh mit Vertex-Farben.
  const hb = new Bucket(), win = new Bucket(), up = new THREE.Vector3();
  const wallTri = (a, b, c, col) => hb.tri(a, b, c, col);
  const lod = world.map.b3d?.b?.length ? buildLod2(world, grp) : null;
  let neubau = null;      // echte 3D-Gebäude (Geobasis NRW), falls geladen
  for (const b of world.buildings) {
    const pts = b.pts; if (pts.length < 3) continue;
    if (lod && lod.covers(b.pts)) continue;                                  // schon als echtes 3D-Gebäude da
    let area = 0, cxb = 0, czb = 0; for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; area += p[0] * q[1] - q[0] * p[1]; cxb += p[0]; czb += p[1]; }
    const sgn = Math.sign(area) || 1; area = Math.abs(area) / 2; cxb /= pts.length; czb /= pts.length;
    const typ = b.tags?.building || 'yes', h0 = hash(Math.round(cxb * 3), Math.round(czb * 3));
    const levels = parseFloat(b.tags?.['building:levels']);
    const neu = b.id === NEUBAU_ID; if (neu) neubau = b;
    const main = !!b.main, school = !!b.school, flat = main || school || FLAT_SMALL.has(typ) || area > 320 || typ === 'apartments' || typ === 'commercial' || typ === 'retail';
    const H = neu ? 11 : Number.isFinite(levels) ? levels * 3 : main ? 10 : school ? 7 : FLAT_SMALL.has(typ) ? 2.8 : area > 320 ? 9 : 5.6;
    const wall = neu ? new THREE.Color('#a89d8e') : main ? new THREE.Color('#f0a060') : school ? new THREE.Color('#f5cfa6') : WALL[Math.floor(h0 * WALL.length)];
    const roofC = neu ? new THREE.Color('#77797b') : main ? new THREE.Color('#d9894a') : flat ? new THREE.Color(h0 < 0.5 ? '#bdbab3' : '#aeaba4') : typ === 'church' ? new THREE.Color('#4f5660') : ROOF[Math.floor(h0 * ROOF.length)];
    // Wände
    for (let i = 0; i < pts.length; i++) {
      const [x1, z1] = pts[i], [x2, z2] = pts[(i + 1) % pts.length];
      wallTri([x1, 0, z1], [x2, 0, z2], [x2, H, z2], wall); wallTri([x1, 0, z1], [x2, H, z2], [x1, H, z1], wall);
      // Fenster: dunkle Rechtecke, 3 cm vor der Wand (nach außen)
      const len = Math.hypot(x2 - x1, z2 - z1); if (len < 2.6 || FLAT_SMALL.has(typ)) continue;
      const ux2 = (x2 - x1) / len, uz2 = (z2 - z1) / len, ox = uz2 * sgn * 0.04, oz = -ux2 * sgn * 0.04, nW = Math.floor(len / 3.2), gap = len / nW;
      for (let f = 1.0; f + 1.4 < H - 0.5; f += 3) for (let k = 0; k < nW; k++) {
        const m = (k + 0.5) * gap, a0 = m - 0.6, a1 = m + 0.6, X = a => x1 + ux2 * a + ox, Z = a => z1 + uz2 * a + oz;
        win.tri([X(a0), f, Z(a0)], [X(a1), f, Z(a1)], [X(a1), f + 1.35, Z(a1)]); win.tri([X(a0), f, Z(a0)], [X(a1), f + 1.35, Z(a1)], [X(a0), f + 1.35, Z(a0)]);
      }
    }
    if (flat) { polyFlat({ triUp: (a, b2, c) => hb.triUp(a, b2, c, roofC) }, pts, H); continue; }
    // Satteldach über dem ausgerichteten Rechteck (First entlang der längsten Seite)
    let ux = 1, uz = 0, best = 0;
    for (let i = 0; i < pts.length; i++) { const a = pts[i], q = pts[(i + 1) % pts.length], l = Math.hypot(q[0] - a[0], q[1] - a[1]); if (l > best) { best = l; ux = (q[0] - a[0]) / l; uz = (q[1] - a[1]) / l; } }
    const nx = -uz, nz = ux; let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9;
    for (const [x, z] of pts) { const u = (x - cxb) * ux + (z - czb) * uz, v = (x - cxb) * nx + (z - czb) * nz; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
    u0 -= 0.3; u1 += 0.3; v0 -= 0.4; v1 += 0.4;
    const vm = (v0 + v1) / 2, rise = Math.min(3.2, (v1 - v0) * 0.38);
    const P = (u, v, y) => [cxb + ux * u + nx * v, y, czb + uz * u + nz * v];
    const e00 = P(u0, v0, H), e10 = P(u1, v0, H), e01 = P(u0, v1, H), e11 = P(u1, v1, H), r0 = P(u0, vm, H + rise), r1 = P(u1, vm, H + rise);
    const dark = roofC.clone().multiplyScalar(0.82);
    for (const [a, b2, c] of [[e00, e10, r1], [e00, r1, r0]]) hb.tri(a, b2, c, roofC);
    for (const [a, b2, c] of [[e01, r1, e11], [e01, r0, r1]]) hb.tri(a, b2, c, dark);
    for (const [a, b2, c] of [[e00, r0, e01], [e10, e11, r1]]) hb.tri(a, b2, c, wall);    // Giebel
  }
  const houses = hb.mesh(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0.04, side: THREE.DoubleSide }));
  houses.receiveShadow = true; grp.add(houses);       // Häuser werfen keine Schatten (spart Rechenzeit, keine Flecken)
  grp.add(win.mesh(new THREE.MeshStandardMaterial({ color: '#35495e', roughness: 0.10, metalness: 0.35, side: THREE.DoubleSide })));

  // Neubau an der Falkenstraße (2026, Foto der AG): dunkles Vordach mit Schriftzug, PUG-Logo an der Fassade
  const schoolInfo = neubau ? addNeubauFront(world, grp, neubau.pts) : { glowMats: [], flags: [] };
  // Schullogo groß auf dem Schulhof
  if (world.mainSchoolCenter) {
    const img = new Image(); img.src = 'assets/pug-logo.png';
    const m = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6 });
    const logo = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), m); logo.rotation.x = -Math.PI / 2; logo.position.set(world.mainSchoolCenter[0], 0.04, world.mainSchoolCenter[1]); logo.visible = false;
    img.onload = () => { const t = new THREE.Texture(img); t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true; m.map = t; m.needsUpdate = true; logo.scale.set(64, 64 * img.naturalHeight / img.naturalWidth, 1); logo.visible = true; };
    grp.add(logo);
  }

  // Bäume und Büsche (mehrstufige stilisierte Baumkrone, in 200-m-Kacheln)
  const trees = buildScenery(world).trees, treeGrp = new THREE.Group(); grp.add(treeGrp);
  const crownGeo = (() => {
    const lobes = [[0, 0, 0, 0.78], [0.42, -0.18, 0.25, 0.54], [-0.40, -0.15, 0.22, 0.52], [0.15, -0.18, -0.42, 0.52], [-0.15, 0.32, -0.18, 0.50]];
    const parts = lobes.map(([x, y, z, r]) => { const g2 = new THREE.IcosahedronGeometry(r, 0); g2.translate(x, y, z); return g2; });
    const merged = mergeGeometries(parts, false);
    parts.forEach(p => p.dispose());
    return merged;
  })(), trunkGeo = new THREE.CylinderGeometry(0.16, 0.28, 1, 7);
  const crownMat = new THREE.MeshStandardMaterial({ flatShading: true, roughness: 0.82, metalness: 0.0 }), trunkMat = new THREE.MeshStandardMaterial({ color: '#6d4c35', roughness: 0.92 });
  const M = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), pos = new THREE.Vector3(), TC = ['#4f8a3c', '#5b9a45', '#467d36', '#64a04c'].map(c => new THREE.Color(c)), BUSH = new THREE.Color('#3f7230');
  const tchunks = new Map(); for (const t of trees) { const k = Math.floor(t.x / 200) + ':' + Math.floor(t.y / 200); if (!tchunks.has(k)) tchunks.set(k, []); tchunks.get(k).push(t); }
  for (const list of tchunks.values()) {         // je 200-m-Kachel eigene Instanzen: weit entfernte Kacheln fallen aus dem Bild
    const tr = list.filter(t => !t.bush), bu = list.filter(t => t.bush);
    const crowns = new THREE.InstancedMesh(crownGeo, crownMat, list.length), trunks = tr.length ? new THREE.InstancedMesh(trunkGeo, trunkMat, tr.length) : null;
    tr.forEach((t, i) => {
      const th = 1.6 + t.r * 0.5;
      trunks.setMatrixAt(i, M.compose(pos.set(t.x, th / 2, t.y), q.identity(), sc.set(1, th, 1)));
      q.setFromAxisAngle(up.set(0, 1, 0), t.s * 6); crowns.setMatrixAt(i, M.compose(pos.set(t.x, th + t.r * 0.7, t.y), q, sc.set(t.r, t.r * 0.95, t.r)));
      crowns.setColorAt(i, TC[Math.floor(t.s * TC.length)]);
    });
    bu.forEach((t, j) => { const i = tr.length + j; crowns.setMatrixAt(i, M.compose(pos.set(t.x, t.r * 0.55, t.y), q.identity(), sc.set(t.r, t.r * 0.7, t.r))); crowns.setColorAt(i, BUSH); });
    crowns.computeBoundingSphere(); treeGrp.add(crowns); if (trunks) { trunks.computeBoundingSphere(); treeGrp.add(trunks); }
  }

  const st = { grp, treeGrp, asphMats, schoolGlowMats: schoolInfo.glowMats, schoolFlags: schoolInfo.flags, center: [cx, cz], size };
  STATIC.set(world.map, st);
  return st;
}

// ---- Stadion / Übungsplatz (statisch, je Art einmal) ----
const ARENA_ST = new Map();
function bannerTex() {
  const cv = document.createElement('canvas'); cv.width = 512; cv.height = 64; const g = cv.getContext('2d');
  const C = ['#e94e1b', '#2a9fd6', '#f4b400', '#8bb83a', '#b4318e', '#0097a7'];
  for (let i = 0; i < 2; i++) { g.fillStyle = C[i * 3 % 6]; g.fillRect(i * 256, 0, 256, 64); g.fillStyle = '#fff'; g.font = 'bold 34px system-ui, Arial'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(i ? 'PETER-USTINOV' : 'PUG MONHEIM', i * 256 + 128, 34); }
  const t = new THREE.CanvasTexture(cv); t.wrapS = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; return t;
}
function buildArenaStatic(world) {
  const A = world.arena; if (ARENA_ST.has(A.kind)) return ARENA_ST.get(A.kind);
  const grp = new THREE.Group(), hl = A.L / 2, hw = A.W / 2, PX = 8;
  // Umgebung: Rasen
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(A.L + 400, A.W + 400), new THREE.MeshLambertMaterial({ color: '#86b86f' })); ground.rotation.x = -Math.PI / 2; ground.position.y = -0.02; grp.add(ground);
  // Spielfläche als gemalte Textur (Streifen, Linien, Logo)
  const fw = A.L + (A.goalD || 0) * 2 + 8, fh = A.W + 8, cv = document.createElement('canvas'); cv.width = Math.min(2048, fw * PX); cv.height = Math.round(cv.width * fh / fw); const g = cv.getContext('2d'), k = cv.width / fw;
  g.setTransform(k, 0, 0, k, cv.width / 2, cv.height / 2);
  if (A.kind === 'soccer') {
    g.fillStyle = '#5aa04a'; g.fillRect(-fw / 2, -fh / 2, fw, fh);
    for (let i = 0; i < A.L / 10; i++) { g.fillStyle = i % 2 ? '#5aa04a' : '#66b055'; g.fillRect(-hl + i * 10, -hw, 10, A.W); }
    g.strokeStyle = 'rgba(255,255,255,.95)'; g.lineWidth = 0.45; const s = A.W / 68;
    g.strokeRect(-hl, -hw, A.L, A.W); g.beginPath(); g.moveTo(0, -hw); g.lineTo(0, hw); g.stroke();
    g.beginPath(); g.arc(0, 0, 9.15 * s, 0, Math.PI * 2); g.stroke(); g.fillStyle = '#fff'; g.beginPath(); g.arc(0, 0, 0.6, 0, 7); g.fill();
    for (const sg of [-1, 1]) { g.strokeRect(sg < 0 ? -hl : hl - 16.5 * s, -20 * s, 16.5 * s, 40 * s); g.strokeRect(sg < 0 ? -hl : hl - 5.5 * s, -9.2 * s, 5.5 * s, 18.4 * s); g.beginPath(); g.arc(sg * (hl - 11 * s), 0, 0.6, 0, 7); g.fill(); }
    for (const sg of [-1, 1]) { g.fillStyle = sg < 0 ? 'rgba(229,57,53,.45)' : 'rgba(30,136,229,.45)'; g.fillRect(sg < 0 ? -hl - A.goalD : hl, -A.goalW / 2, A.goalD, A.goalW); }
    for (const st of soccerStations(A)) {                      // Aufladestationen: Ecken und Mitte der Längsseiten
      const col = { boost: '#ffc400', rocket: '#e53935', shield: '#1e88e5' }[st.k];
      g.globalAlpha = .4; g.fillStyle = col; g.beginPath(); g.arc(st.x, st.y, STATION_R, 0, 7); g.fill(); g.globalAlpha = 1; g.strokeStyle = '#fff'; g.lineWidth = .6; g.setLineDash([2, 1.2]); g.stroke(); g.setLineDash([]);
      g.font = '9px "Segoe UI Emoji","Apple Color Emoji","Noto Color Emoji",sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#000'; g.fillText({ boost: '⚡', rocket: '🚀', shield: '🛡️' }[st.k], st.x, st.y + 0.5);
    }
  } else {
    g.fillStyle = '#6d7178'; g.fillRect(-fw / 2, -fh / 2, fw, fh);
    g.strokeStyle = 'rgba(255,255,255,.6)'; g.lineWidth = 0.3; g.setLineDash([2, 2]); for (let x = -hl + 15; x < hl; x += 15) { g.beginPath(); g.moveTo(x, -hw); g.lineTo(x, hw); g.stroke(); } g.setLineDash([]);
    g.font = 'bold 9px system-ui, Arial'; g.textAlign = 'center'; g.fillStyle = 'rgba(255,255,255,.25)'; g.fillText('ÜBUNGSPLATZ', 0, 40);
  }
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
  const field = new THREE.Mesh(new THREE.PlaneGeometry(fw, fh), new THREE.MeshLambertMaterial({ map: tex })); field.rotation.x = -Math.PI / 2; field.position.y = 0.02; grp.add(field);
  const img = new Image(); img.src = 'assets/pug-ring.png';
  const lm = new THREE.MeshBasicMaterial({ transparent: true, opacity: A.kind === 'soccer' ? 0.55 : 0.35, depthWrite: false }); const ls = A.kind === 'soccer' ? 16 * A.W / 68 : 20;
  const logo = new THREE.Mesh(new THREE.PlaneGeometry(ls, ls), lm); logo.rotation.x = -Math.PI / 2; logo.position.y = 0.05; logo.visible = false; grp.add(logo);
  img.onload = () => { const t = new THREE.Texture(img); t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true; lm.map = t; lm.needsUpdate = true; logo.visible = true; };
  // Banden mit Werbeband
  const bt = bannerTex(), wallMat = new THREE.MeshLambertMaterial({ color: '#3b4048' });
  for (const o of world.obstacles) {
    const xs = o.pts.map(p => p[0]), ys = o.pts.map(p => p[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    if (o.kind === 'wall') {
      const len = Math.max(x1 - x0, y1 - y0), tb = bt.clone(); tb.repeat.set(len / 16, 1); tb.needsUpdate = true;
      const m = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, 1.2, y1 - y0), [wallMat, wallMat, wallMat, wallMat, new THREE.MeshLambertMaterial({ map: tb }), new THREE.MeshLambertMaterial({ map: tb })]);
      if (y1 - y0 > x1 - x0) { const tb2 = bt.clone(); tb2.repeat.set(len / 16, 1); tb2.needsUpdate = true; m.material = [new THREE.MeshLambertMaterial({ map: tb2 }), new THREE.MeshLambertMaterial({ map: tb2 }), wallMat, wallMat, wallMat, wallMat]; }
      m.position.set((x0 + x1) / 2, 0.6, (y0 + y1) / 2); grp.add(m);
    } else if (o.kind === 'cone') {
      const c = new THREE.Mesh(new THREE.ConeGeometry(0.7, 1.6, 12), new THREE.MeshLambertMaterial({ color: '#ff7a1a' })); c.position.set((x0 + x1) / 2, 0.8, (y0 + y1) / 2); grp.add(c);
      const st = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.5, 0.25, 12), new THREE.MeshLambertMaterial({ color: '#fff' })); st.position.set(c.position.x, 0.95, c.position.z); grp.add(st);
    }
  }
  if (A.kind === 'soccer') {
    // Tore: Pfosten, Latte, Netz
    const post = new THREE.MeshLambertMaterial({ color: '#ffffff' }), GH = 4.5, g2 = A.goalW / 2;
    const netTex = (() => { const c = document.createElement('canvas'); c.width = c.height = 64; const q = c.getContext('2d'); q.strokeStyle = 'rgba(255,255,255,.9)'; q.lineWidth = 3; for (let i = 0; i <= 64; i += 16) { q.beginPath(); q.moveTo(i, 0); q.lineTo(i, 64); q.moveTo(0, i); q.lineTo(64, i); q.stroke(); } const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; return t; })();
    for (const sg of [-1, 1]) {
      const x = sg * hl, bx = x + sg * A.goalD, gg = new THREE.Group();
      for (const z of [-g2, g2]) { const p = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.25, GH, 10), post); p.position.set(x, GH / 2, z); gg.add(p); }
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, A.goalW), post); bar.position.set(x, GH, 0); gg.add(bar);
      const nm = (w, h) => { const t = netTex.clone(); t.repeat.set(w / 1.2, h / 1.2); t.needsUpdate = true; return new THREE.MeshBasicMaterial({ map: t, transparent: true, side: THREE.DoubleSide, depthWrite: false }); };
      const back = new THREE.Mesh(new THREE.PlaneGeometry(A.goalW, GH), nm(A.goalW, GH)); back.position.set(bx, GH / 2, 0); back.rotation.y = Math.PI / 2; gg.add(back);
      const top = new THREE.Mesh(new THREE.PlaneGeometry(A.goalD, A.goalW), nm(A.goalD, A.goalW)); top.position.set((x + bx) / 2, GH, 0); top.rotation.x = -Math.PI / 2; gg.add(top);
      for (const z of [-g2, g2]) { const sd = new THREE.Mesh(new THREE.PlaneGeometry(A.goalD, GH), nm(A.goalD, GH)); sd.position.set((x + bx) / 2, GH / 2, z); gg.add(sd); }
      grp.add(gg);
    }
    // Tribünen an den Längsseiten mit bunten Zuschauer-Punkten
    const crowd = (() => { const c = document.createElement('canvas'); c.width = 512; c.height = 64; const q = c.getContext('2d'); q.fillStyle = '#5b6470'; q.fillRect(0, 0, 512, 64); const C = ['#e53935', '#1e88e5', '#fdd835', '#43a047', '#fff', '#8e24aa', '#fb8c00']; for (let i = 0; i < 700; i++) { q.fillStyle = C[i % C.length]; q.fillRect(Math.random() * 512, Math.random() * 64, 4, 5); } const t = new THREE.CanvasTexture(c); t.wrapS = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; return t; })();
    for (const sg of [-1, 1]) for (let row = 0; row < 6; row++) {
      const t = crowd.clone(); t.repeat.set(A.L / 30, 1); t.offset.x = row * 0.37; t.needsUpdate = true;
      const m = new THREE.Mesh(new THREE.BoxGeometry(A.L + 20, 1.1, 3.2), [new THREE.MeshLambertMaterial({ color: '#4a525d' }), new THREE.MeshLambertMaterial({ color: '#4a525d' }), new THREE.MeshLambertMaterial({ color: '#6b7480' }), new THREE.MeshLambertMaterial({ color: '#4a525d' }), new THREE.MeshLambertMaterial({ map: t }), new THREE.MeshLambertMaterial({ map: t })]);
      m.position.set(0, 0.55 + row * 1.1, sg * (hw + 6 + row * 3.2)); grp.add(m);
    }
    // Flutlichtmasten
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.6, 28, 8), new THREE.MeshLambertMaterial({ color: '#9aa3ad' })); mast.position.set(sx * (hl + 14), 14, sz * (hw + 14)); grp.add(mast);
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(5, 3, 1), new THREE.MeshLambertMaterial({ color: '#eeeeee', emissive: '#777766' })); lamp.position.set(sx * (hl + 14), 28, sz * (hw + 14)); lamp.lookAt(0, 0, 0); grp.add(lamp);
    }
  }
  const st = { grp, treeGrp: new THREE.Group(), center: [0, 0], size: A.L };
  ARENA_ST.set(A.kind, st);
  return st;
}

// Fans auf den Tribünen im Stadion (6 Stufen je Längsseite, ca. 70 % besetzt): hinter der roten Hälfte eher rot, hinter der blauen eher blau
function stadiumFans(A) {
  const out = [], hw = A.W / 2, hl = A.L / 2; let k = 0; const rnd = () => { k = (k * 1103515245 + 12345) % 2147483648; return k / 2147483648; };
  const MIX = ['#fdd835', '#43a047', '#ffffff', '#8e24aa', '#fb8c00'];
  for (const sg of [-1, 1]) for (let row = 0; row < 6; row++) for (let x = -hl - 8; x <= hl + 8; x += 1.7) {
    if (rnd() > 0.7) continue;
    const r = rnd(), team = x < 0 ? '#e53935' : '#1e88e5', c = r < 0.6 ? team : r < 0.75 ? (x < 0 ? '#1e88e5' : '#e53935') : MIX[Math.floor(rnd() * MIX.length)];
    out.push({ x: x + (rnd() - 0.5) * 0.5, y: sg * (hw + 6 + row * 3.2) + (rnd() - 0.5) * 0.8, h: 1.1 + row * 1.1, face: sg < 0 ? Math.PI / 2 : -Math.PI / 2, c });
  }
  return out;
}
// ---- Tageszeit-Themen (Tag, Sonnenuntergang, Nacht) ----
const THEMES = {
  day: { sky: SKY, top: '#3b82cf', mid: '#7dbbeb', stars: false, fog: SKY, sunCol: '#fff5e2', sunI: 1.75, sunPos: [-40, 80, -25], hemiSky: '#d9eeff', hemiGnd: '#7d8a6e', hemiI: 1.1, exp: 1.06, envI: 0.85, lampOp: 0, bulb: '#fff3cc', beamOp: 0, spotI: 0 },
  sunset: { sky: '#f49d6e', top: '#2c3168', mid: '#d96a48', stars: false, fog: '#e69b75', sunCol: '#ffb36b', sunI: 1.9, sunPos: [-70, 26, -40], hemiSky: '#ffc299', hemiGnd: '#4f3c42', hemiI: 0.95, exp: 1.02, envI: 0.80, lampOp: 0.35, bulb: '#ffd875', beamOp: 0.18, spotI: 2.8 },
  night: { sky: '#162238', top: '#040814', mid: '#0d1930', stars: true, fog: '#111b2e', sunCol: '#9ab6e8', sunI: 0.42, sunPos: [35, 65, -35], hemiSky: '#243a66', hemiGnd: '#121822', hemiI: 0.55, exp: 0.98, envI: 0.42, lampOp: 0.82, bulb: '#ffdf85', beamOp: 0.45, spotI: 16.0 }
};
const _skyTexCache = new Map();
function makeSkyTex(name) {
  if (_skyTexCache.has(name)) return _skyTexCache.get(name);
  const th = THEMES[name] || THEMES.day;
  const W = 1024, H = 512, cv = document.createElement('canvas'); cv.width = W; cv.height = H; const g = cv.getContext('2d'), gr = g.createLinearGradient(0, 0, 0, H);
  gr.addColorStop(0.0, th.top); gr.addColorStop(0.32, th.mid); gr.addColorStop(0.50, th.sky); gr.addColorStop(1.0, th.sky);
  g.fillStyle = gr; g.fillRect(0, 0, W, H);
  if (th.stars) {
    for (let i = 0; i < 220; i++) {
      g.fillStyle = `rgba(235,245,255,${0.35 + hash(i, 31) * 0.65})`;
      const r = hash(i, 32) < 0.18 ? 1.4 : 0.85;
      g.beginPath(); g.arc(hash(i, 33) * W, hash(i, 34) * (H * 0.44), r, 0, Math.PI * 2); g.fill();
    }
    const mg = g.createRadialGradient(760, 84, 6, 760, 84, 48);
    mg.addColorStop(0, 'rgba(235,245,255,0.95)'); mg.addColorStop(0.35, 'rgba(210,228,255,0.35)'); mg.addColorStop(1, 'rgba(210,228,255,0)');
    g.fillStyle = mg; g.beginPath(); g.arc(760, 84, 48, 0, Math.PI * 2); g.fill();
  } else {
    const cloudCol = name === 'sunset' ? '255,215,180' : '255,255,255';
    for (let i = 0; i < 28; i++) {
      const cx = hash(i, 11) * W, cy = 108 + hash(i, 12) * 112, rx = 48 + hash(i, 13) * 84, ry = 12 + hash(i, 14) * 20;
      const cg = g.createRadialGradient(cx, cy, 2, cx, cy, rx);
      cg.addColorStop(0, `rgba(${cloudCol},0.52)`); cg.addColorStop(0.6, `rgba(${cloudCol},0.22)`); cg.addColorStop(1, `rgba(${cloudCol},0)`);
      g.fillStyle = cg; g.beginPath(); g.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2); g.fill();
    }
  }
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace;
  _skyTexCache.set(name, t);
  return t;
}

// ---- Renderer für eine Strecke ----
export function createRenderer3D(canvas, world, course) {
  const gl = getGL(canvas), st = world.arena ? buildArenaStatic(world) : buildStatic(world);
  const scene = new THREE.Scene();
  GL._skyEnvs ||= {};
  let themeName = 'day', curTheme = THEMES.day, weatherName = 'clear';
  scene.environment = GL._skyEnvs.day ||= makeSkyEnv(gl, 'day');
  scene.environmentIntensity = curTheme.envI;
  const skyDome = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), new THREE.MeshBasicMaterial({ map: makeSkyTex('day'), side: THREE.BackSide, depthWrite: false, fog: false }));
  skyDome.renderOrder = -10; scene.add(skyDome); scene.userData.skyDome = skyDome;
  scene.background = new THREE.Color(SKY);
  scene.fog = new THREE.Fog(SKY, 130, 260);
  const hemi = new THREE.HemisphereLight(curTheme.hemiSky, curTheme.hemiGnd, curTheme.hemiI); scene.add(hemi);
  const sun = new THREE.DirectionalLight(curTheme.sunCol, curTheme.sunI); sun.position.set(...curTheme.sunPos); scene.add(sun, sun.target);
  sun.shadow.mapSize.set(2048, 2048); Object.assign(sun.shadow.camera, { left: -42, right: 42, top: 42, bottom: -42, near: 1, far: 200 }); sun.shadow.bias = -0.0008; sun.shadow.normalBias = 0.04;
  const headSpot = new THREE.SpotLight('#fff4d2', 0, 62, Math.PI / 4.2, 0.55, 1.25);
  scene.add(headSpot, headSpot.target);
  const camera = new THREE.PerspectiveCamera(70, 1, 0.5, 300);
  // Straßenlaternen entlang der Strecke (3 InstancedMeshes + Lichtschein am Boden bei Sonnenuntergang/Nacht)
  const lampGrp = new THREE.Group();
  let lampGlows = null, lampBulbMat = null;
  if (!world.arena && course.route?.length > 80) {
    const spots = [];
    for (let s = 18, idx = 0; s < course.route.length - 18; s += 38, idx++) {
      const p = course.route.pointAt(s), side = (idx % 2) ? 1 : -1;
      const nx = -p.ty * side, ny = p.tx * side, lx = p.x + nx * (p.hw + 2.3), ly = p.y + ny * (p.hw + 2.3);
      if (world.onRoad(lx, ly)) continue;
      let blocked = false;
      world.queryObstacles(lx - 1.6, ly - 1.6, lx + 1.6, ly + 1.6, o => { if (o.pts) blocked = true; });
      if (!blocked) spots.push({ x: lx, z: ly, yaw: Math.atan2(ny, -nx) });
    }
    if (spots.length) {
      const poleGeo = new THREE.CylinderGeometry(0.07, 0.11, 6.2, 8), poleMat = new THREE.MeshStandardMaterial({ color: '#585e66', roughness: 0.45, metalness: 0.6 });
      const armGeo = new THREE.BoxGeometry(1.5, 0.09, 0.10), bulbGeo = new THREE.BoxGeometry(0.45, 0.08, 0.22);
      lampBulbMat = new THREE.MeshBasicMaterial({ color: curTheme.bulb });
      const poles = new THREE.InstancedMesh(poleGeo, poleMat, spots.length);
      const arms = new THREE.InstancedMesh(armGeo, poleMat, spots.length);
      const bulbs = new THREE.InstancedMesh(bulbGeo, lampBulbMat, spots.length);
      const gcv = document.createElement('canvas'); gcv.width = gcv.height = 128; const gg = gcv.getContext('2d'), grd = gg.createRadialGradient(64, 64, 2, 64, 64, 62);
      grd.addColorStop(0, 'rgba(255,225,135,0.95)'); grd.addColorStop(0.5, 'rgba(255,205,95,0.35)'); grd.addColorStop(1, 'rgba(255,205,95,0)');
      gg.fillStyle = grd; gg.fillRect(0, 0, 128, 128);
      const glowTex = new THREE.CanvasTexture(gcv); glowTex.colorSpace = THREE.SRGBColorSpace;
      const glowGeo = new THREE.PlaneGeometry(11, 11); glowGeo.rotateX(-Math.PI / 2);
      lampGlows = new THREE.InstancedMesh(glowGeo, new THREE.MeshBasicMaterial({ map: glowTex, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }), spots.length);
      lampGlows.visible = false;
      const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), pos = new THREE.Vector3(), sc = new THREE.Vector3(1, 1, 1);
      spots.forEach((sp, i) => {
        q.setFromAxisAngle(up, sp.yaw);
        const ax = Math.cos(sp.yaw), az = -Math.sin(sp.yaw);
        poles.setMatrixAt(i, m4.compose(pos.set(sp.x, 3.1, sp.z), q, sc));
        arms.setMatrixAt(i, m4.compose(pos.set(sp.x + ax * 0.72, 6.18, sp.z + az * 0.72), q, sc));
        bulbs.setMatrixAt(i, m4.compose(pos.set(sp.x + ax * 1.38, 6.10, sp.z + az * 1.38), q, sc));
        lampGlows.setMatrixAt(i, m4.compose(pos.set(sp.x + ax * 1.38, 0.095, sp.z + az * 1.38), q, sc));
      });
      lampGrp.add(poles, arms, bulbs, lampGlows);
      scene.add(lampGrp);
    }
  }
  // Zuschauer auf dem Schulgelände: 3 Instanz-Meshes (Körper, Kopf, hochgerissene Arme) = nur 3 Zeichenaufrufe
  const fans = course.spectators || (world.arena?.kind === 'soccer' ? stadiumFans(world.arena) : []), fanObj = fans.length ? (() => {
    const n = fans.length, body = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.26, 0.3, 0.85, 7), new THREE.MeshLambertMaterial({ color: '#ffffff' }), n);
    const head = new THREE.InstancedMesh(new THREE.SphereGeometry(0.22, 8, 6), new THREE.MeshLambertMaterial({ color: '#f2c9a0' }), n);
    const arms = new THREE.InstancedMesh(new THREE.BoxGeometry(0.12, 0.6, 0.9), new THREE.MeshLambertMaterial({ color: '#f2c9a0' }), n);
    const FC = ['#e53935', '#1e88e5', '#fdd835', '#43a047', '#8e24aa', '#fb8c00', '#00acc1', '#f06292'].map(c => new THREE.Color(c));
    fans.forEach((f, i) => body.setColorAt(i, f.c ? new THREE.Color(f.c) : FC[i % FC.length])); body.instanceColor.needsUpdate = true;
    for (const m of [body, head, arms]) { m.frustumCulled = false; m.castShadow = true; scene.add(m); }
    return { body, head, arms, m4: new THREE.Matrix4(), q: new THREE.Quaternion(), e: new THREE.Euler(), p: new THREE.Vector3(), sc: new THREE.Vector3(1, 1, 1) };
  })() : null;
  function updateFans(t, cheer, boost = 0) {
    if (!fanObj) return;
    const { body, head, arms, m4, q, e, p, sc } = fanObj;
    if (camera.position.distanceTo(p.set(fans[0].x, 0, fans[0].y)) > 260) return;      // weit weg: nicht animieren
    fans.forEach((f, i) => {
      const ph = i * 0.35;
      const j = cheer ? Math.abs(Math.sin(t * (5 + (i % 3)) + ph)) * (0.35 + boost * 0.45) : 0;
      const wave = cheer ? Math.sin(t * (8 + boost * 7) + ph) * (0.4 + boost * 0.35) : 0;
      q.setFromEuler(e.set(0, -f.face, 0));
      const h0 = f.h || 0;
      body.setMatrixAt(i, m4.compose(p.set(f.x, h0 + 0.45 + j, f.y), q, sc));
      head.setMatrixAt(i, m4.compose(p.set(f.x, h0 + 1.12 + j, f.y), q, sc));
      q.setFromEuler(e.set(wave, -f.face, 0)); arms.setMatrixAt(i, m4.compose(p.set(f.x, h0 + (cheer ? 1.25 + j : 0.6), f.y), q, sc));
    });
    body.instanceMatrix.needsUpdate = head.instanceMatrix.needsUpdate = arms.instanceMatrix.needsUpdate = true;
  }
  const chicLamps = [], lampMat = new THREE.MeshBasicMaterial({ color: '#ffb300' });
  const pugObjs = [];   // PUG-Logos auf der Strecke (Materialien für Durchfahrbar-Anzeige)

  const floatNames = [];                                  // schwebende Straßennamen (werden unten mit der Strecke gefüllt)
  // Strecke: Fahrlinie mit Pfeilen, Start/Ziel, Zebrastreifen
  const route = new Bucket(), chev = new Bucket(), zebra = new Bucket();
  const rpts = course.route.segs.map(s => [s.ax, s.ay]); if (rpts.length) { rpts.push(rpts[0]); ribbon(route, rpts, 0.45, 0.12, true); }
  for (let s = 6; s < course.route.length; s += 9) {
    const p = course.route.pointAt(s), nx = -p.ty, nz = p.tx;
    const tip = [p.x + p.tx * 0.4, 0.14, p.y + p.ty * 0.4], l = [p.x - p.tx * 0.3 + nx * 0.4, 0.14, p.y - p.ty * 0.3 + nz * 0.4], r = [p.x - p.tx * 0.3 - nx * 0.4, 0.14, p.y - p.ty * 0.3 - nz * 0.4];
    chev.triUp(tip, l, r);
  }
  for (const sp of course.places?.spots || []) if (sp.zebra) {
    for (let i = -3; i <= 3; i++) { const a = i * 1.3, nx = -sp.ty, nz = sp.tx, x0 = sp.x + sp.tx * (a - 0.45), z0 = sp.y + sp.ty * (a - 0.45), x1 = sp.x + sp.tx * (a + 0.45), z1 = sp.y + sp.ty * (a + 0.45); zebra.quadFlat(x0 + nx * sp.hw, z0 + nz * sp.hw, x1 + nx * sp.hw, z1 + nz * sp.hw, x1 - nx * sp.hw, z1 - nz * sp.hw, x0 - nx * sp.hw, z0 - nz * sp.hw, 0.12); }
  }
  const trk = new THREE.Group(); scene.add(trk);
  trk.add(route.mesh(flatMat('#ffd54f', 5), true), chev.mesh(flatMat('#a87800', 6), true), zebra.mesh(flatMat('#ffffff', 5), true));

  // Kurven: große, aufrechte Pfeile über der Fahrbahn kurz vor jeder Kurve (zeigen in die neue Richtung)
  const curveArrows = [];
  {
    const L = course.route.length, turns = course.curves || [];
    const tex = right => { const cv = document.createElement('canvas'); cv.width = cv.height = 128; const g = cv.getContext('2d');
      if (!right) { g.translate(128, 0); g.scale(-1, 1); }
      g.lineJoin = 'round'; g.lineCap = 'round';
      const path = () => { g.beginPath(); g.moveTo(40, 116); g.lineTo(40, 62); g.quadraticCurveTo(40, 40, 62, 40); g.lineTo(84, 40); };
      g.strokeStyle = '#1b1b1b'; g.lineWidth = 30; path(); g.stroke(); g.strokeStyle = '#ffd54f'; g.lineWidth = 20; path(); g.stroke();
      g.fillStyle = '#ffd54f'; g.strokeStyle = '#1b1b1b'; g.lineWidth = 5; g.beginPath(); g.moveTo(80, 14); g.lineTo(120, 40); g.lineTo(80, 66); g.closePath(); g.fill(); g.stroke();
      const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t; };
    const signTex = right => { const cv = document.createElement('canvas'); cv.width = cv.height = 128; const g = cv.getContext('2d');      // Vorwarnschild: weiß mit rotem Rand, schwarzer Bogenpfeil
      g.fillStyle = '#fff'; g.strokeStyle = '#d32f2f'; g.lineWidth = 12; g.beginPath(); g.roundRect(6, 6, 116, 116, 14); g.fill(); g.stroke();
      if (!right) { g.translate(128, 0); g.scale(-1, 1); }
      g.strokeStyle = '#111'; g.lineWidth = 14; g.lineCap = 'round'; g.lineJoin = 'round'; g.beginPath(); g.moveTo(46, 104); g.lineTo(46, 66); g.quadraticCurveTo(46, 44, 68, 44); g.lineTo(78, 44); g.stroke();
      g.fillStyle = '#111'; g.beginPath(); g.moveTo(76, 24); g.lineTo(104, 44); g.lineTo(76, 64); g.closePath(); g.fill();
      const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t; };
    const chevTex = right => { const cv = document.createElement('canvas'); cv.width = 256; cv.height = 64; const g = cv.getContext('2d');    // Richtungstafel: rot-weiße Winkel
      g.fillStyle = '#d32f2f'; g.fillRect(0, 0, 256, 64); if (!right) { g.translate(256, 0); g.scale(-1, 1); }
      g.fillStyle = '#fff'; for (let i = 0; i < 3; i++) { const x = 40 + i * 70; g.beginPath(); g.moveTo(x, 6); g.lineTo(x + 34, 32); g.lineTo(x, 58); g.lineTo(x + 16, 58); g.lineTo(x + 50, 32); g.lineTo(x + 16, 6); g.closePath(); g.fill(); }
      const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t; };
    const TX = { r: tex(true), l: tex(false) }, SG = { r: signTex(true), l: signTex(false) }, CV = { r: chevTex(true), l: chevTex(false) }, geo = new THREE.PlaneGeometry(3.4, 3.4);
    const poleGeo = new THREE.CylinderGeometry(0.09, 0.09, 1, 6), poleMat = new THREE.MeshLambertMaterial({ color: '#9aa3ad' }), backMat = new THREE.MeshLambertMaterial({ color: '#8a9097' });
    const board = (w, h, map) => { const g2 = new THREE.Group(); const f = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map })); f.position.z = 0.03; const b = new THREE.Mesh(new THREE.PlaneGeometry(w, h), backMat); b.rotation.y = Math.PI; g2.add(f, b); return g2; };
    const pole = (g2, x, h) => { const m = new THREE.Mesh(poleGeo, poleMat); m.scale.y = h; m.position.set(x, h / 2, 0); g2.add(m); };
    for (const c of turns) {
      const k = c.right ? 'r' : 'l';
      // schwebender Pfeil kurz vor der Kurve
      const p = course.route.pointAt(((c.s - 14) % L + L) % L);
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: TX[k], transparent: true, side: THREE.DoubleSide, depthWrite: false }));
      m.position.set(p.x, 5.2, p.y); m.rotation.y = Math.atan2(-p.tx, -p.ty); m.renderOrder = 4; scene.add(m);
      curveArrows.push({ m, x: p.x, y: p.y });
      // Vorwarnschild 45 m vorher am rechten Fahrbahnrand (hoch, früh sichtbar)
      const a = c.adv, rx = -a.ty, ry = a.tx, sg = new THREE.Group();
      const sb = board(2.0, 2.0, SG[k]); sb.position.y = 3.3; sg.add(sb); pole(sg, 0, 2.4);
      sg.position.set(a.x + rx * (a.hw + 2.2), 0, a.y + ry * (a.hw + 2.2)); sg.rotation.y = Math.atan2(-a.tx, -a.ty); scene.add(sg);
      // Richtungstafel am Scheitel, außen
      const ap = c.apex, out = c.right ? -1 : 1, q = course.route.pointAt(((c.s - 10) % L + L) % L), cg = new THREE.Group();
      const cb = board(4.0, 1.0, CV[k]); cb.position.y = 1.7; cg.add(cb); pole(cg, -1.6, 1.3); pole(cg, 1.6, 1.3);
      cg.position.set(ap.x - ap.ty * out * (ap.hw + 2.5), 0, ap.y + ap.tx * out * (ap.hw + 2.5)); cg.rotation.y = Math.atan2(-q.tx, -q.ty); scene.add(cg);
    }
    // Straßennamen: dezent auf die Fahrbahn gemalt (wichtige Straßen und alle Straßen der Strecke) und ein Namensschild nach dem Einbiegen
    const routeNames = new Set(course.info?.streetsDriven || []), nameTex = new Map(), nameMat = new Map();
    const textTex = (text, sign) => {
      const k = (sign ? 's|' : 'r|') + text; if (nameTex.has(k)) return nameTex.get(k);
      const cv = document.createElement('canvas'), g = cv.getContext('2d'), font = 'bold 56px system-ui, Arial'; g.font = font;
      const w = Math.ceil(g.measureText(text).width) + (sign ? 44 : 16), h = sign ? 84 : 72; cv.width = w; cv.height = h;
      g.font = font; g.textAlign = 'center'; g.textBaseline = 'middle';
      if (sign) { g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.strokeStyle = '#111'; g.lineWidth = 5; g.strokeRect(6, 6, w - 12, h - 12); g.fillStyle = '#111'; g.fillText(text, w / 2, h / 2 + 3); }
      else { g.fillStyle = '#fff'; g.fillText(text, w / 2, h / 2 + 3); }
      const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
      const r = { t, ar: w / h }; nameTex.set(k, r); return r;
    };
    for (const l of world.labels || []) {
      if (!l.imp && !routeNames.has(l.text)) continue;
      const { t, ar } = textTex(l.text, false), h = l.size * 0.95;
      if (!nameMat.has(l.text)) nameMat.set(l.text, new THREE.MeshBasicMaterial({ map: t, transparent: true, opacity: 0.45, depthWrite: false }));
      const m = new THREE.Mesh(new THREE.PlaneGeometry(h * ar, h), nameMat.get(l.text));
      m.rotation.set(-Math.PI / 2, -l.ang, 0, 'YXZ'); m.position.set(l.x, 0.125, l.y); m.renderOrder = 1; scene.add(m);
    }
    {
      const segs = course.route.segs; let prev = null;
      for (let i = 0; i < segs.length; i++) {
        const nm = segs[i].name; if (!nm || nm === prev) continue;
        let run = 0; for (let j = i; j < segs.length && (segs[j].name === nm || !segs[j].name); j++) run += segs[j].len;
        prev = nm; if (run < 40) continue;                                // nur bei längeren Abschnitten, nicht an jeder Kreuzung
        const p = course.route.pointAt(segs[i].s0 + Math.min(12, segs[i].len * 0.6)), rx = -p.ty, ry = p.tx, { t, ar } = textTex(nm, true), gs = new THREE.Group();
        const b = board(0.6 * ar, 0.6, t); b.position.y = 2.45; gs.add(b); pole(gs, 0, 2.2);
        gs.position.set(p.x + rx * (p.hw + 1.9), 0, p.y + ry * (p.hw + 1.9)); gs.rotation.y = Math.atan2(-p.tx, -p.ty); scene.add(gs);
      }
    }
    // Schwebende Straßennamen: groß und halbtransparent über der Strecke, damit man sofort sieht, wo man ist (wird mit Abstand größer, nah am Auto blass)
    {
      const pts = []; for (let s0 = 0; s0 < course.route.length; s0 += 25) { const p = course.route.pointAt(s0); pts.push([p.x, p.y]); }
      for (const l of world.labels || []) {
        if (!routeNames.has(l.text) || !pts.some(q => Math.hypot(q[0] - l.x, q[1] - l.y) < 22)) continue;
        const sp = textSprite(l.text, { size: 64, bg: 'rgba(15,25,40,.5)', h: 3.2 }); sp.position.set(l.x, 16.5, l.y); sp.userData.sx = sp.scale.x; sp.userData.sy = sp.scale.y; sp.userData.float = true; sp.renderOrder = 6; scene.add(sp); floatNames.push(sp);
      }
    }
    // Schleichwege: wie ein Fußweg, nur etwas breiter (unauffällig)
    if (course.shortcuts?.length) { const bk = new Bucket(); for (const c of course.shortcuts) ribbon(bk, c.pts, 1.25, 0.035); scene.add(bk.mesh(flatMat('#c2b6a2', 1), true)); }
    // Schikanen: rot-weiß gestreifte Baustellen-Absperrungen (1 m hoch)
    if (course.chicanes?.length) {
      const cv = document.createElement('canvas'); cv.width = 128; cv.height = 32; const g = cv.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, 128, 32); g.fillStyle = '#d32f2f';
      for (let x = -32; x < 160; x += 32) { g.beginPath(); g.moveTo(x, 32); g.lineTo(x + 16, 32); g.lineTo(x + 32, 0); g.lineTo(x + 16, 0); g.fill(); }
      const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.wrapS = THREE.RepeatWrapping;
      const legMat = new THREE.MeshLambertMaterial({ color: '#333' }), legGeo = new THREE.BoxGeometry(0.12, 0.6, 0.5), lampGeo = new THREE.SphereGeometry(0.2, 10, 8);
      for (const c of course.chicanes) for (const pt of c.parts) {
        const t = tex.clone(); t.repeat.set(pt.w / 2, 1); t.needsUpdate = true;
        const m = new THREE.MeshLambertMaterial({ map: t, emissive: '#ffffff', emissiveIntensity: 0.15 }), gs = new THREE.Group();
        // zwei übereinanderliegende Warnbaken-Bretter (1,9 m hoch) + gelbe Warnleuchten: schon von weitem als Hindernis erkennbar
        for (const y of [0.75, 1.5]) { const board = new THREE.Mesh(new THREE.BoxGeometry(pt.w, 0.5, 0.14), m); board.position.y = y; board.castShadow = true; gs.add(board); }
        for (let x = -pt.w / 2 + 0.3; x <= pt.w / 2 - 0.3 + 0.01; x += Math.max(1.4, (pt.w - 0.6) / 3)) {
          const l = new THREE.Mesh(legGeo, legMat); l.scale.y = 3; l.position.set(x, 0.9, 0); gs.add(l);
          const lamp = new THREE.Mesh(lampGeo, lampMat); lamp.position.set(x, 1.95, 0); gs.add(lamp); chicLamps.push(lamp);
        }
        gs.position.set(pt.x, 0, pt.y); gs.rotation.y = Math.atan2(-pt.tx, -pt.ty); scene.add(gs);
      }
    }
    // PUG-Logos auf der Strecke (Hindernisse): große runde Logo-Scheibe auf Pfosten, quer zur Fahrtrichtung; nach Berührung 3 s blass/durchfahrbar
    const pcv = document.createElement('canvas'); pcv.width = pcv.height = 256; const pctx = pcv.getContext('2d');
    const pugDisc = im => { pctx.fillStyle = '#d32f2f'; pctx.beginPath(); pctx.arc(128, 128, 128, 0, 7); pctx.fill(); pctx.fillStyle = '#fff'; pctx.beginPath(); pctx.arc(128, 128, 114, 0, 7); pctx.fill(); if (im) { pctx.save(); pctx.translate(128, 128); pctx.rotate(-Math.PI / 2); pctx.drawImage(im, -100, -100, 200, 200); pctx.restore(); } };   // gedreht, damit „PUG“ auf der Zylinder-Deckfläche waagerecht steht
    pugDisc(null); const pugTex = new THREE.CanvasTexture(pcv); pugTex.colorSpace = THREE.SRGBColorSpace;
    { const im = new Image(); im.onload = () => { pugDisc(im); pugTex.needsUpdate = true; }; im.src = 'assets/pug-ring.png'; }   // weiße Scheibe mit rotem Rand und PUG-Logo
    const discGeo = new THREE.CylinderGeometry(1, 1, 0.12, 32), postGeo = new THREE.CylinderGeometry(0.07, 0.07, 1, 6), baseGeo = new THREE.CylinderGeometry(1, 1.1, 0.25, 16);
    for (const pg of course.pugs || []) {
      const mats = { face: new THREE.MeshBasicMaterial({ map: pugTex, transparent: true }), rim: new THREE.MeshLambertMaterial({ color: '#d32f2f', transparent: true }), base: new THREE.MeshLambertMaterial({ color: '#f5f5f5', transparent: true }) };
      const g2 = new THREE.Group(), r = pg.r || 1.2;
      const base = new THREE.Mesh(baseGeo, mats.base); base.scale.set(r * 0.9, 1, r * 0.9); base.position.y = 0.12;
      const post = new THREE.Mesh(postGeo, mats.rim); post.scale.set(1.6, 1.4, 1.6); post.position.y = 0.8;
      const disc = new THREE.Mesh(discGeo, [mats.rim, mats.face, mats.face]); disc.scale.set(1.6, 1, 1.6); disc.rotation.x = Math.PI / 2; disc.position.y = 1.2 + 1.6;   // Schild groß und hoch (Aufprall nur am Fuß)
      g2.add(base, post, disc);
      g2.position.set(pg.x, 0, pg.y); g2.rotation.y = Math.atan2(-pg.tx, -pg.ty); g2.traverse(o => { if (o.isMesh) o.castShadow = true; }); g2.userData.pug = true; scene.add(g2);
      pugObjs.push({ i: pg.i, mats });
    }
  }

  // Start/Ziel: Schachbrett am Boden + Torbogen mit Banner (Blender arch.glb oder Fallback)
  const g0 = course.gates[0];
  let archWrap = null, archRev = -1;
  const archFlags = [];
  function syncStartArch() {
    if (!g0 || !archWrap) return;
    const rev = modelRev('arch');
    if (rev === archRev) return;
    archRev = rev;
    for (const ch of [...archWrap.children]) if (!ch.userData.ban && !ch.userData.flag) archWrap.remove(ch);
    const mdl = getPropModel('arch');
    if (mdl) {
      for (const ch of mdl.children) {
        if (ch.name === 'Pillar_L') ch.position.z = -(g0.hw + 1.5);
        else if (ch.name === 'Pillar_R') ch.position.z = g0.hw + 1.5;
        else if (ch.name === 'Gantry') ch.scale.z = g0.hw + 1.5;
      }
      archWrap.add(mdl);
    } else {
      const poleM = new THREE.MeshLambertMaterial({ color: '#e0e0e0' });
      for (const s of [-1, 1]) { const p = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.25, 6, 8), poleM); p.position.set(0, 3, s * (g0.hw + 1.5)); archWrap.add(p); }
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.3, g0.hw * 2 + 3), poleM); bar.position.y = 5.9; archWrap.add(bar);
    }
  }
  if (g0) {
    const cb = new Bucket(), cw = new Bucket(), n = Math.max(2, Math.round(g0.hw * 2)), csz = g0.hw * 2 / n, nx = -g0.ty, nz = g0.tx;
    for (let r = 0; r < n; r++) for (let c = 0; c < 2; c++) {
      const a = -1 + c, v = -g0.hw + r * csz, P = (u, w) => [g0.x + g0.tx * u + nx * w, g0.y + g0.ty * u + nz * w];
      const [x1, z1] = P(a, v), [x2, z2] = P(a + 1, v), [x3, z3] = P(a + 1, v + csz), [x4, z4] = P(a, v + csz);
      ((r + c) % 2 ? cb : cw).quadFlat(x1, z1, x2, z2, x3, z3, x4, z4, 0.13); ((r + c) % 2 ? cb : cw).quadFlat(x1, z1, x4, z4, x3, z3, x2, z2, 0.13);
    }
    trk.add(cb.mesh(flatMat('#111', 6), true), cw.mesh(flatMat('#fff', 6), true));
    archWrap = new THREE.Group();
    const ban = textSprite('🏁 START / ZIEL 🏁', { size: 64, bg: 'rgba(20,20,20,.85)', h: 1.6 }); ban.position.set(0, 6.65, 0); ban.userData.ban = true; archWrap.add(ban);
    {
      const fcv = document.createElement('canvas'); fcv.width = 128; fcv.height = 80; const fg = fcv.getContext('2d');
      for (let ix = 0; ix < 8; ix++) for (let iy = 0; iy < 5; iy++) {
        fg.fillStyle = (ix + iy) % 2 ? '#141414' : '#f7f7f7';
        fg.fillRect(ix * 16, iy * 16, 16, 16);
      }
      const ftex = new THREE.CanvasTexture(fcv); ftex.colorSpace = THREE.SRGBColorSpace; ftex.anisotropy = 4;
      const fmat = new THREE.MeshLambertMaterial({ map: ftex, side: THREE.DoubleSide });
      const poleM = new THREE.MeshStandardMaterial({ color: '#d8dee6', roughness: 0.35, metalness: 0.7 });
      const poleG = new THREE.CylinderGeometry(0.05, 0.08, 3.2, 8);
      for (const s of [-1, 1]) {
        const pg = new THREE.Group();
        pg.userData.flag = true;
        pg.position.set(0, 6.0, s * (g0.hw + 1.5));
        pg.rotation.x = s * 0.32;
        const p = new THREE.Mesh(poleG, poleM); p.position.y = 1.6; pg.add(p);
        const cloth = makeFlagCloth(2.3, 1.4, 10, 4, fmat);
        cloth.position.set(0, 2.45, 0); cloth.rotation.y = s < 0 ? 0.35 : -0.35;
        pg.add(cloth); archFlags.push(cloth); archWrap.add(pg);
      }
    }
    archWrap.position.set(g0.x, 0, g0.y); archWrap.rotation.y = -Math.atan2(g0.ty, g0.tx); trk.add(archWrap);
    syncStartArch();
  }
  // Nächster Checkpoint: grüner Bogen
  const nextArch = new THREE.Group(); {
    const m = new THREE.MeshLambertMaterial({ color: '#4cff8a', emissive: '#1b7a3c', transparent: true, opacity: 0.85 });
    for (const s of [-1, 1]) { const p = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 3.2, 6), m); p.position.set(0, 1.6, s); p.userData.side = s; nextArch.add(p); }
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 1), m); bar.position.y = 3.2; bar.userData.bar = true; nextArch.add(bar);
    scene.add(nextArch);
  }

  // PUG-Ring-Hindernisse: niedrige Wand mit farbigen Ringen, durchsichtig wenn geöffnet
  const PUGC = ['#e94e1b', '#2a9fd6', '#f4b400', '#8bb83a', '#b4318e', '#0097a7'];
  const barriers = course.barriers.map(b => {
    const grp = new THREE.Group(), mats = [], L = b.halfLen * 2;
    const wm = new THREE.MeshLambertMaterial({ color: '#f5f5f5', transparent: true }); mats.push(wm);
    const wall = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.8, L), wm); wall.position.y = 0.4; grp.add(wall);
    const n = Math.max(1, Math.round(L / 2.4));
    for (let i = 0; i < n; i++) { const rm = new THREE.MeshLambertMaterial({ color: PUGC[i % PUGC.length], transparent: true }); mats.push(rm); const ring = new THREE.Mesh(new THREE.TorusGeometry(0.85, 0.2, 8, 20), rm); ring.position.set(0, 1.85, -b.halfLen + (i + 0.5) * (L / n)); ring.rotation.y = Math.PI / 2; grp.add(ring); }
    grp.position.set(b.x, 0, b.y); grp.rotation.y = -Math.atan2(b.ty, b.tx); scene.add(grp);
    return { b, grp, mats };
  });

  // Orte: Symbole mit Namen
  const markSprites = [];
  // Schulname groß über dem Schulgelände (von weitem lesbar)
  let schoolSign = null;
  if (world.mainSchoolCenter) {
    const cv = document.createElement('canvas'); cv.width = 1024; cv.height = 256; const g = cv.getContext('2d'), tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
    const draw = img => { g.clearRect(0, 0, 1024, 256); g.fillStyle = 'rgba(38,42,46,.94)'; g.beginPath(); g.roundRect(4, 4, 1016, 248, 26); g.fill(); g.fillStyle = 'rgba(255,255,255,.95)'; g.beginPath(); g.roundRect(26, 24, 208, 208, 22); g.fill();
      let x0 = 262; if (img) { const k = Math.min(184 / img.naturalWidth, 184 / img.naturalHeight), w = img.naturalWidth * k, h = img.naturalHeight * k; g.drawImage(img, 130 - w / 2, 128 - h / 2, w, h); }
      g.fillStyle = '#fff'; g.textAlign = 'left'; g.textBaseline = 'middle'; g.font = 'bold 84px system-ui, Arial'; g.fillText('PETER-USTINOV-', x0, 90); g.font = '84px system-ui, Arial'; g.fillText('GESAMTSCHULE', x0, 175); tex.needsUpdate = true; };
    draw(null); const im = new Image(); im.onload = () => draw(im); im.src = 'assets/pug-logo.png';
    schoolSign = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthWrite: false, transparent: true })); schoolSign.scale.set(44, 11, 1); schoolSign.position.set(world.mainSchoolCenter[0], 26, world.mainSchoolCenter[1]); schoolSign.renderOrder = 6; scene.add(schoolSign);
  }
  for (const m of course.places?.marks || []) {
    if (m.typ === 'zebrastreifen') continue;
    const s = textSprite(`${PLACE_ICON[m.typ] || '📍'} ${m.name.length > 26 ? m.name.slice(0, 25) + '…' : m.name}`, { size: 40, h: 0.9, bg: 'rgba(255,255,255,.85)', color: '#222' });
    s.position.set(m.x, 4.5, m.y); s.userData.mark = true; scene.add(s); markSprites.push(s);
  }
  // Schulkinder & Senioren (Blender .glb oder prozeduraler Fallback)
  const KCOLS = ['#e53935', '#1e88e5', '#fdd835', '#43a047'], SCOLS = ['#8d99ae', '#7d6e63'];
  const KC = KCOLS.map(c => new THREE.MeshLambertMaterial({ color: c })), skin = new THREE.MeshLambertMaterial({ color: '#f2c9a0' });
  const kidPool = [], bodyGeo = new THREE.CylinderGeometry(0.28, 0.32, 0.9, 8), headGeo = new THREE.SphereGeometry(0.24, 10, 8);
  const warnRingGeo = new THREE.RingGeometry(1.1, 1.55, 24), warnRingMat = new THREE.MeshBasicMaterial({ color: '#ff1744', transparent: true, opacity: 0.85, depthWrite: false });
  const addRing = g => { const r = new THREE.Mesh(warnRingGeo, warnRingMat); r.rotation.x = -Math.PI / 2; r.position.y = 0.06; g.add(r); g.scale.setScalar(1.45); };   // Fußgänger größer + signalroter Ring am Boden
  const tintPed = (mdl, hex) => {
    const c1 = new THREE.Color(hex), cDk = c1.clone().multiplyScalar(0.65), cLt = c1.clone().lerp(new THREE.Color('#ffffff'), 0.35);
    const cloned = new Map();
    mdl.traverse(o => {
      if (!o.isMesh) return; o.castShadow = true;
      const remap = mt => {
        if (!mt) return mt; const nm = mt.name || '';
        if (nm.startsWith('Paint_Primary') || nm.startsWith('Paint_Dark') || nm.startsWith('Paint_Light')) {
          if (!cloned.has(mt)) { const m2 = mt.clone(); m2.color.copy(nm.startsWith('Paint_Dark') ? cDk : nm.startsWith('Paint_Light') ? cLt : c1); cloned.set(mt, m2); }
          return cloned.get(mt);
        }
        return mt;
      };
      o.material = Array.isArray(o.material) ? o.material.map(remap) : remap(o.material);
    });
  };
  let kidRev = -1, seniorRev = -1;
  const kidFig = i => {
    const g = new THREE.Group(), mdl = getPropModel('ped_kid');
    if (mdl) { tintPed(mdl, KCOLS[i % 4]); g.add(mdl); }
    else { const b = new THREE.Mesh(bodyGeo, KC[i % 4]); b.position.y = 0.55; const h = new THREE.Mesh(headGeo, skin); h.position.y = 1.25; g.add(b, h); }
    addRing(g); g.castShadow = true; scene.add(g); return g;
  };
  const SC = SCOLS.map(c => new THREE.MeshLambertMaterial({ color: c })), hair = new THREE.MeshLambertMaterial({ color: '#f0f0f0' }), cane = new THREE.MeshLambertMaterial({ color: '#5d4037' });
  const caneGeo = new THREE.CylinderGeometry(0.035, 0.035, 1.0, 5), seniorPool = [];
  const seniorFig = i => {
    const g = new THREE.Group(), mdl = getPropModel('ped_senior');
    if (mdl) { tintPed(mdl, SCOLS[i % 2]); g.add(mdl); }
    else { const b = new THREE.Mesh(bodyGeo, SC[i % 2]); b.scale.set(1.15, 1.45, 1.15); b.position.y = 0.75; const h = new THREE.Mesh(headGeo, skin); h.position.y = 1.72; const hr = new THREE.Mesh(headGeo, hair); hr.scale.set(1.08, 0.6, 1.08); hr.position.y = 1.84; const c = new THREE.Mesh(caneGeo, cane); c.position.set(0.45, 0.5, 0.15); c.rotation.z = 0.15; g.add(b, h, hr, c); }
    addRing(g); scene.add(g); return g;
  };
  const warn = []; const warnSprite = () => { const s = textSprite('⚠️', { size: 64, bg: null, h: 1.5 }); scene.add(s); return s; };

  // Item-Boxen, Raketen, Fahrzeuge
  // Item-Boxen: Farbe je Item-Art (Würfel, Lichtsäule, Schild), großes Symbol-Schild immer zur Kamera gedreht
  let boxRev = -1;
  const boxMeshes = new Map(), boxRes = new Map(), boxGeo = new THREE.BoxGeometry(2.2, 2.2, 2.2), boxEdges = new THREE.EdgesGeometry(boxGeo), beamGeo = new THREE.CylinderGeometry(0.45, 0.45, 16, 10, 1, true);
  const boxStyle = (icon, color) => {
    const k = icon + color;
    if (!boxRes.has(k)) {
      const cv = document.createElement('canvas'); cv.width = cv.height = 160; const g = cv.getContext('2d');
      g.fillStyle = color; g.beginPath(); g.arc(80, 80, 78, 0, 7); g.fill();
      g.fillStyle = '#fff'; g.beginPath(); g.arc(80, 80, 62, 0, 7); g.fill();
      g.font = '84px "Segoe UI Emoji","Apple Color Emoji","Noto Color Emoji",sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(icon, 80, 88);
      const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace;
      boxRes.set(k, {
        sign: new THREE.SpriteMaterial({ map: t, depthWrite: false, transparent: true }),
        cube: new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.65, roughness: 0.25, metalness: 0.15, transparent: true, opacity: 0.86 }),
        edge: new THREE.LineBasicMaterial({ color: '#ffffff' }),
        beam: new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.35, depthWrite: false, side: THREE.DoubleSide })
      });
      const r = boxRes.get(k);       // Vorschau-Variante: 1 s vor dem Wiedererscheinen blass
      r.ghost = { sign: new THREE.SpriteMaterial({ map: t, depthWrite: false, transparent: true, opacity: 0.35 }), cube: new THREE.MeshStandardMaterial({ color, transparent: true, opacity: 0.25, depthWrite: false }) };
    }
    return boxRes.get(k);
  };
  // Bananen & Raketen (Blender .glb oder prozeduraler Fallback)
  let bananaPool = [], bananaRev = -1;
  const bananaGeo = new THREE.TorusGeometry(0.6, 0.2, 6, 12, Math.PI * 0.85), bananaMat = new THREE.MeshLambertMaterial({ color: '#ffd600', emissive: '#6b5a00' });
  let rocketPool = [], rocketRev = -1;
  const rocketGeo = new THREE.ConeGeometry(0.35, 1.6, 8); rocketGeo.rotateZ(-Math.PI / 2);
  const rocketMat = new THREE.MeshLambertMaterial({ color: '#e0e0e0', emissive: '#ff6a00', emissiveIntensity: 0.4 });
  const beamPlaneGeo = new THREE.PlaneGeometry(10.5, 2.8); beamPlaneGeo.rotateX(-Math.PI / 2);
  const beamTex = (() => {
    const cv = document.createElement('canvas'); cv.width = 128; cv.height = 64; const g = cv.getContext('2d');
    const gr = g.createLinearGradient(0, 32, 128, 32);
    gr.addColorStop(0.0, 'rgba(255,246,205,0.85)'); gr.addColorStop(0.45, 'rgba(255,242,190,0.35)'); gr.addColorStop(1.0, 'rgba(255,242,190,0)');
    g.fillStyle = gr; g.beginPath(); g.moveTo(0, 26); g.lineTo(128, 2); g.lineTo(128, 62); g.lineTo(0, 38); g.closePath(); g.fill();
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t;
  })();
  const headBeamMat = new THREE.MeshBasicMaterial({ map: beamTex, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
  const cars = new Map();
  // Fußbälle: Kugel mit Fünfeck-Muster, rollt sichtbar
  const ballTex = (() => { const cv = document.createElement('canvas'); cv.width = 256; cv.height = 128; const g = cv.getContext('2d'); g.fillStyle = '#fafafa'; g.fillRect(0, 0, 256, 128);
    g.fillStyle = '#1b1b1b'; for (let i = 0; i < 6; i++) for (let j = 0; j < 3; j++) { const x = i * 44 + (j % 2) * 22 + 10, y = 18 + j * 44; g.beginPath(); for (let k = 0; k < 5; k++) { const a = k * 1.2566 - 1.57; g.lineTo(x + Math.cos(a) * 11, y + Math.sin(a) * 11); } g.fill(); }
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t; })();
  const ballGeo = new THREE.SphereGeometry(1.3, 20, 14), ballMat = new THREE.MeshLambertMaterial({ map: ballTex }), ballShadow = new THREE.CircleGeometry(1.3, 16), shadowMat = new THREE.MeshBasicMaterial({ color: '#000', transparent: true, opacity: 0.3, depthWrite: false });
  const ballMeshes = new Map();
  const shieldMat = new THREE.MeshBasicMaterial({ color: '#ffc107', transparent: true, opacity: 0.25, depthWrite: false });
  const shieldGeo = new THREE.SphereGeometry(2.6, 16, 10);
  const outlineMat = new THREE.MeshBasicMaterial({ color: '#00e5ff', side: THREE.BackSide });
  const flameGeo = new THREE.ConeGeometry(0.45, 1.8, 10); flameGeo.rotateZ(Math.PI / 2);
  const flameMat = new THREE.MeshBasicMaterial({ color: '#ff9800', transparent: true, opacity: 0.85 });
  // Rauch hinter Raketen
  const puffGeo = new THREE.SphereGeometry(0.45, 8, 6), puffs = [];
  const puff = (x, z) => { let p = puffs.find(q => !q.visible); if (!p) { if (puffs.length > 160) return; p = new THREE.Mesh(puffGeo, new THREE.MeshBasicMaterial({ color: '#dddddd', transparent: true, depthWrite: false })); puffs.push(p); scene.add(p); } p.visible = true; p.userData.age = 0; p.position.set(x, 1.0, z); };
  // Drift-Bremsspuren (kontinuierliches InstancedMesh-Band) & Funken (Ringpuffer ohne Allokation im Rennen)
  const SKID_MAX = 320;
  const skidGeo = new THREE.PlaneGeometry(1, 0.28); skidGeo.rotateX(-Math.PI / 2);
  const skidMat = new THREE.MeshBasicMaterial({ color: '#121418', transparent: true, opacity: 0.52, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -5 });
  const skidMesh = new THREE.InstancedMesh(skidGeo, skidMat, SKID_MAX);
  skidMesh.frustumCulled = false; skidMesh.renderOrder = 2;
  const skidM4 = new THREE.Matrix4(), skidZero = new THREE.Matrix4().makeScale(0, 0, 0), skidQ = new THREE.Quaternion(), skidEuler = new THREE.Euler(), skidPos = new THREE.Vector3(), skidSc = new THREE.Vector3(1, 1, 1);
  for (let i = 0; i < SKID_MAX; i++) skidMesh.setMatrixAt(i, skidZero);
  skidMesh.instanceMatrix.needsUpdate = true;
  scene.add(skidMesh);
  let skidIdx = 0; const skidAnchors = new Map();
  const stampSkidSeg = (x0, z0, x1, z1) => {
    const dx = x1 - x0, dz = z1 - z0, dist = Math.hypot(dx, dz);
    if (dist < 0.05) return;
    skidQ.setFromEuler(skidEuler.set(0, -Math.atan2(dz, dx), 0));
    skidSc.set(dist + 0.08, 1, 1);
    skidM4.compose(skidPos.set((x0 + x1) * 0.5, 0.118, (z0 + z1) * 0.5), skidQ, skidSc);
    skidMesh.setMatrixAt(skidIdx, skidM4);
    skidIdx = (skidIdx + 1) % SKID_MAX;
    skidMesh.instanceMatrix.needsUpdate = true;
  };
  // 3D-Konfetti bei Rundenwechsel & Zieleinlauf am Start-/Zielbogen
  const confGeo = new THREE.PlaneGeometry(0.24, 0.14);
  const confMats = ['#ffd54f', '#e53935', '#1e88e5', '#43a047', '#8e24aa', '#ff8f00'].map(c => new THREE.MeshBasicMaterial({ color: c, side: THREE.DoubleSide }));
  const confettiPool = Array.from({ length: 64 }, (_, i) => { const m = new THREE.Mesh(confGeo, confMats[i % confMats.length]); m.visible = false; m.renderOrder = 5; scene.add(m); return m; });
  let cheerBoost = 0, prevLap = 0, prevFin = false;
  const spawnConfetti = gate => {
    if (!gate) return;
    for (let i = 0; i < confettiPool.length; i++) {
      const m = confettiPool[i], s = i % 2 ? 1 : -1;
      const sx = gate.x + (-gate.ty) * s * (gate.hw + 1.4), sz = gate.y + gate.tx * s * (gate.hw + 1.4);
      m.visible = true; m.position.set(sx + (Math.random() - 0.5) * 0.8, 5.4 + Math.random() * 0.9, sz + (Math.random() - 0.5) * 0.8);
      m.rotation.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      m.userData.vx = -gate.ty * -s * (2 + Math.random() * 5) + (Math.random() - 0.5) * 4;
      m.userData.vy = 2.8 + Math.random() * 4.2;
      m.userData.vz = gate.tx * -s * (2 + Math.random() * 5) + (Math.random() - 0.5) * 4;
      m.userData.rx = (Math.random() - 0.5) * 14; m.userData.ry = (Math.random() - 0.5) * 14; m.userData.rz = (Math.random() - 0.5) * 14;
      m.userData.age = 0;
    }
  };
  const sparkGeo = new THREE.BoxGeometry(0.08, 0.06, 0.28);
  const sparkMatGold = new THREE.MeshBasicMaterial({ color: '#ffae2b', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
  const sparkMatCyan = new THREE.MeshBasicMaterial({ color: '#44e5ff', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
  const sparkPool = Array.from({ length: 48 }, () => { const m = new THREE.Mesh(sparkGeo, sparkMatGold); m.visible = false; m.renderOrder = 3; scene.add(m); return m; });
  let sparkIdx = 0;
  const spawnSpark = (x, y, z, vx, vy, vz, cyan = false) => {
    const m = sparkPool[sparkIdx]; sparkIdx = (sparkIdx + 1) % sparkPool.length;
    m.material = cyan ? sparkMatCyan : sparkMatGold;
    m.visible = true; m.position.set(x, y, z); m.scale.setScalar(1);
    m.userData.vx = vx; m.userData.vy = vy; m.userData.vz = vz; m.userData.age = 0;
    m.rotation.set(0, Math.atan2(vx, vz), 0);
  };
  // 3D-Regen (ein einziger LineSegments-Drawcall)
  const RAIN_N = 360, rainPos = new Float32Array(RAIN_N * 6);
  const rainDrops = Array.from({ length: RAIN_N }, (_, i) => ({ x: (hash(i, 41) - 0.5) * 44, y: hash(i, 42) * 22, z: (hash(i, 43) - 0.5) * 44, sp: 24 + hash(i, 44) * 10 }));
  const rainGeo = new THREE.BufferGeometry(), rainAttr = new THREE.BufferAttribute(rainPos, 3);
  rainGeo.setAttribute('position', rainAttr);
  const rainLines = new THREE.LineSegments(rainGeo, new THREE.LineBasicMaterial({ color: '#c8e0f8', transparent: true, opacity: 0.48, depthWrite: false }));
  rainLines.frustumCulled = false; rainLines.visible = false; rainLines.renderOrder = 3; scene.add(rainLines);
  const mine = new THREE.Group(); {               // eigenes Fahrzeug: gelber Leuchtring + „DU“
    const ring = new THREE.Mesh(new THREE.RingGeometry(2.7, 3.0, 40), new THREE.MeshBasicMaterial({ color: '#ffeb3b', transparent: true, opacity: 0.7, depthWrite: false, side: THREE.DoubleSide }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.16; mine.add(ring);
    const du = textSprite('DU', { size: 64, color: '#000', bg: '#ffeb3b', h: 0.6 }); du.position.y = 2.5; du.userData.du = true; mine.add(du);
    scene.add(mine);
  }

  function carObj(c, mineCar) {
    const rev = modelRev(c.kind || 'auto');
    const key = (c.kind || 'auto') + '|' + (c.color || '') + '|' + rev;
    let o = cars.get(c.id);
    if (o && o.key !== key) { scene.remove(o.grp); o = null; }
    if (!o) {
      const grp = new THREE.Group(), body = makeVehicle(c.kind || 'auto', c.color || '#1e88e5'); grp.add(body);
      const shield = new THREE.Mesh(shieldGeo, shieldMat); shield.visible = false; shield.position.y = 1; grp.add(shield);
      const star = new THREE.Mesh(shieldGeo, new THREE.MeshBasicMaterial({ color: '#ffd600', transparent: true, opacity: 0.35, depthWrite: false })); star.visible = false; star.position.y = 1; star.scale.setScalar(1.08); grp.add(star);
      let label = null; if (!mineCar && c.name) { label = textSprite(c.name, { size: 44, h: 0.7 }); label.position.y = 2.9; grp.add(label); }   // Namen der anderen kleiner
      let out = null;
      if (mineCar) {        // eigenes Auto: leuchtende Kontur (vergrößerte Rückseiten in Signalfarbe)
        out = body.clone(true);
        const isGlb = !!body.userData.isGlb;
        out.traverse(m => { if (m.isMesh) { m.material = outlineMat; m.castShadow = false; if (isGlb) m.scale.multiplyScalar(1.045); else { m.scale.x += 0.16; m.scale.y += 0.16; m.scale.z += 0.16; } } });
        grp.add(out);
      }
      const flame = new THREE.Mesh(flameGeo, flameMat); flame.position.set(-2.5, 0.6, 0); flame.visible = false; grp.add(flame);
      const beams = new THREE.Group();
      for (const z of [-0.58, 0.58]) { const bm = new THREE.Mesh(beamPlaneGeo, headBeamMat); bm.position.set(7.2, 0.145, z); bm.renderOrder = 3; beams.add(bm); }
      beams.visible = false; grp.add(beams);
      const stars = textSprite('💫', { size: 64, bg: null, h: 1.2 }); stars.position.y = 2.6; stars.visible = false; grp.add(stars);
      scene.add(grp); o = { grp, body, shield, star, label, key, name: c.name, flame, beams, stars, out };
      cars.set(c.id, o);
    }
    return o;
  }

  // ---- Kamera ----
  const cam = { yaw: undefined, pos: new THREE.Vector3(), init: false, a: 0 };
  const EYE = { auto: [0.1, 1.15], sport: [-0.1, 0.95], moto: [0.4, 1.75], scooter: [0.3, 2.0], bike: [0.2, 1.85], horse: [1.0, 2.9], squirrel: [1.2, 1.15], snail: [1.6, 1.25] };
  const ray = new THREE.Raycaster(), plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), v3 = new THREE.Vector3(), ndc = new THREE.Vector2();
  let lastT = performance.now(), W = 0, H = 0, pr = 0, shake = 0, prevHits = 0, prevStun = false;

  function resize() {
    const p = Math.min(devicePixelRatio || 1, LV[Q.lvl].dpr), w = innerWidth, h = innerHeight;
    if (p !== pr || w !== W || h !== H) { pr = p; W = w; H = h; gl.setPixelRatio(p); gl.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); }
  }

  function render(session, hud, view) {
    if (!view) adapt();
    resize();
    const now = performance.now(), dt = Math.min(0.1, (now - lastT) / 1000), t = now / 1000; lastT = now;
    const L = LV[Q.lvl]; if (view) { scene.fog.near = 1e4; scene.fog.far = 2e4; camera.far = 4000; } else { const rf = weatherName === 'rain' ? 0.85 : 1; scene.fog.near = L.far * 0.5 * rf; scene.fog.far = L.far * rf; camera.far = L.far + 20; }   // Übersicht/Tafel: kein Nebel
    st.treeGrp.visible = L.trees; lampGrp.visible = L.trees; gl.shadowMap.enabled = L.shadows; sun.castShadow = L.shadows;
    if (st.grp.parent !== scene) scene.add(st.grp);
    const me = session.viewCar || session.me, race = session.race;

    // Kamera
    let cockpit = false;
    if (view && world.arena) {       // Stadion/Übungsplatz: fest von der Seite, leicht schräg (Fernsehblick)
      const A = world.arena; camera.fov = 45; camera.position.set(0, A.W * 0.95, A.W * 1.05); camera.lookAt(0, 0, 4); cam.a = 0;
    } else if (view && view.bb) {           // Tafel: Kamera kreist langsam schräg über der ganzen Strecke
      const [x0, y0, x1, y1] = view.bb, cx = (x0 + x1) / 2, cz = (y0 + y1) / 2, ext = Math.max(x1 - x0, y1 - y0) * 0.5;
      const a = t * 0.04, hgt = ext * 1.5, off = ext * 0.75;
      camera.fov = 50; camera.position.set(cx + Math.cos(a) * off, hgt, cz + Math.sin(a) * off); camera.lookAt(cx, 0, cz);
      cam.a = 0;
    } else if (view) {
      const hgt = Math.max(60, innerHeight / view.ppm * 0.75);
      camera.fov = 55; camera.position.set(view.x, hgt, view.y + hgt * 0.55); camera.lookAt(view.x, 0, view.y);
      cam.a = 0;
    } else {
      if (cam.yaw === undefined || !cam.init) { cam.yaw = me.heading; cam.init = true; }
      let d = me.heading - cam.yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); cam.yaw += d * (1 - Math.exp(-dt * 7));
      const sp = Math.hypot(me.vx, me.vy), boost = me.boostT > 0 || (me.flags & 2);
      if ((me.hits || 0) > prevHits) { prevHits = me.hits || 0; if ((me.lastHit || 0) > 4) shake = Math.min(0.65, shake + Math.min(0.45, me.lastHit * 0.025)); }
      const isStun = me.stunT > 0 || !!(me.flags & 1);
      if (isStun && !prevStun) shake = Math.min(0.65, shake + 0.38);
      prevStun = isStun;
      shake *= Math.exp(-dt * 12); if (shake < 0.004) shake = 0;
      const sx = Math.sin(t * 53) * 0.5 * shake, sy = Math.cos(t * 67) * 0.35 * shake;
      const speedFov = Math.min(8, sp / 3.4) + (boost ? 7 : 0);
      const zl = zoom.get(); cockpit = zl >= 2;
      const fx = Math.cos(cam.yaw), fz = Math.sin(cam.yaw);
      if (cockpit) {
        const [fwd, eye] = EYE[me.kind] || EYE.auto, hx = Math.cos(me.heading), hz = Math.sin(me.heading);
        camera.position.set(me.x + hx * fwd + sx * 0.35, eye + sy * 0.35, me.y + hz * fwd);
        camera.lookAt(me.x + hx * 20, eye - 0.6, me.y + hz * 20);
        camera.fov += ((70 + speedFov) - camera.fov) * (1 - Math.exp(-dt * 5));
      } else {
        const ar = !!world.arena, Z = ZOOM3D[zl] || ZOOM3D[0];
        let dist = ((ar ? 12 : 7.5) + Math.min(sp / PHYS.maxSpeed, 1) * 2.5) * Z.d, ht = ((ar ? 7.5 : 3.3) + Math.min(sp / PHYS.maxSpeed, 1) * 0.6) * Z.h;   // Stadion: höher und weiter weg = mehr Überblick
        if (!ar && ht < 14) {            // Hauswand zwischen Auto und Kamera: Kamera davor ziehen und etwas anheben (Sicht frei)
          for (let i = 3; i <= 12; i++) {
            const u = i / 12, qx = me.x - fx * dist * u, qz = me.y - fz * dist * u; let hit = false;
            world.queryObstacles(qx - 0.3, qz - 0.3, qx + 0.3, qz + 0.3, o => { if (!hit && o.pts && (o.kind === 'building' || o.kind === 'school') && pointInPoly(qx, qz, o.pts)) hit = true; });
            if (hit) { const nd = Math.max(2.8, dist * u - 1.2); ht += (dist - nd) * 0.35; dist = nd; break; }
          }
        }
        const tx = me.x - fx * dist, tz = me.y - fz * dist;
        if (!cam.posInit) { cam.pos.set(tx, ht, tz); cam.posInit = true; }
        const k = 1 - Math.exp(-dt * 10); cam.pos.x += (tx - cam.pos.x) * k; cam.pos.z += (tz - cam.pos.z) * k; cam.pos.y += (ht - cam.pos.y) * k;
        if (race.phase === 'countdown') {           // Anflug: von hoch hinten zur Verfolgerkamera
          const u = Math.max(0, Math.min(1, 1 - race.countdown / Math.max(1, course.countdown || 3))), e = u * u * (3 - 2 * u);
          const hx = me.x - fx * 55, hz = me.y - fz * 55;
          cam.pos.set(hx + (tx - hx) * e, 38 + (ht - 38) * e, hz + (tz - hz) * e);
        }
        camera.position.set(cam.pos.x + sx, cam.pos.y + sy, cam.pos.z); const la = (world.arena ? 12 : 6) * (ZOOM3D[zl] || ZOOM3D[0]).l; camera.lookAt(me.x + fx * la, world.arena ? 0 : 1.0, me.y + fz * la);
        camera.fov += ((68 + speedFov) - camera.fov) * (1 - Math.exp(-dt * 5));
      }
      cam.a = -Math.PI / 2 - cam.yaw;
      const spSun = curTheme.sunPos;
      sun.position.set(me.x + spSun[0], spSun[1], me.y + spSun[2]); sun.target.position.set(me.x, 0, me.y);
      if (curTheme.spotI > 0) {
        const hfx = Math.cos(me.heading), hfz = Math.sin(me.heading);
        headSpot.intensity = curTheme.spotI;
        headSpot.position.set(me.x + hfx * 1.8, 0.9, me.y + hfz * 1.8);
        headSpot.target.position.set(me.x + hfx * 24, 0, me.y + hfz * 24);
      } else headSpot.intensity = 0;
    }
    if (view) headSpot.intensity = 0;
    syncStartArch();
    if (view?.ox) camera.setViewOffset(W, H, W * view.ox, 0, W, H); else if (camera.view?.enabled) camera.clearViewOffset();   // Tafel: Bild nach links, weg von der Rangliste
    if (scene.userData.skyDome) { scene.userData.skyDome.position.copy(camera.position); scene.userData.skyDome.scale.setScalar(camera.far * 0.9); }
    camera.updateProjectionMatrix();

    // Nächster Checkpoint
    const ng = !view && course.gates.find(g => g.i === me.next);
    nextArch.visible = !!(ng && ng.i !== 0);
    if (nextArch.visible) {
      nextArch.position.set(ng.x, 0, ng.y); nextArch.rotation.y = -Math.atan2(ng.ty, ng.tx);
      for (const c of nextArch.children) { if (c.userData.bar) c.scale.z = ng.hw * 2 + 1; else c.position.z = c.userData.side * (ng.hw + 0.5); }
    }
    // Hindernisse offen/zu
    for (const { b, mats } of barriers) {
      const open = session.openSet?.has(b.i), mineOpen = open && !me.open?.has(b.i);
      const op = !open ? 1 : mineOpen ? 0.75 : 0.25 + 0.12 * Math.sin(now / 90);
      for (const m of mats) m.opacity = op;
    }
    for (const po of pugObjs) { const op = session.me?.pugT?.[po.i] > 0 ? 0.3 : 1; if (po.mats.face.opacity !== op) for (const k in po.mats) po.mats[k].opacity = op; }
    if (chicLamps.length) lampMat.color.set(Math.floor(now / 350) % 2 ? '#ffb300' : '#5a3d00');   // Warnleuchten blinken
    // Kurvenpfeile: leicht wippend, ganz nah ausblenden (sonst fährt man „durch“ den Pfeil)
    for (const a of curveArrows) { const d = camera.position.distanceTo(a.m.position); a.m.visible = !view; a.m.material.opacity = Math.max(0, Math.min(1, (d - 7) / 10)); a.m.position.y = 5.2 + Math.sin(t * 2.5 + a.x) * 0.2; }
    // Schulkinder & Senioren
    { const kr = modelRev('ped_kid'), sr = modelRev('ped_senior');
      if (kr !== kidRev) { for (const f of kidPool) scene.remove(f); kidPool.length = 0; kidRev = kr; }
      if (sr !== seniorRev) { for (const f of seniorPool) scene.remove(f); seniorPool.length = 0; seniorRev = sr; }
      const clk = race?.time || 0; let n = 0, ns = 0, w = 0;
      if (clk > KID.startAfter) for (const sp of course.places?.spots || []) {
        for (const k of kidsAt(sp, clk)) {
          const f = k.senior ? (seniorPool[ns] || (seniorPool[ns] = seniorFig(ns))) : (kidPool[n] || (kidPool[n] = kidFig(n))); if (k.senior) ns++; else n++;
          f.visible = true; f.position.set(k.x, k.walking ? Math.abs(Math.sin(clk * (k.senior ? 4 : 9) + k.i)) * (k.senior ? 0.05 : 0.12) : 0, k.y);
          if (!k.walking) { const s = warn[w] || (warn[w] = warnSprite()); w++; s.visible = true; s.position.set(k.x, 2.6, k.y); }
        }
      }
      for (let i = n; i < kidPool.length; i++) kidPool[i].visible = false;
      for (let i = ns; i < seniorPool.length; i++) seniorPool[i].visible = false;
      for (let i = w; i < warn.length; i++) warn[i].visible = false;
    }
    // Item-Boxen
    { const br = modelRev('item_box');
      if (br !== boxRev) { for (const m0 of boxMeshes.values()) scene.remove(m0, m0.userData.beam, m0.userData.sign); boxMeshes.clear(); boxRev = br; } }
    if (session.boxes) for (const b of session.boxes) {
      if (b.type === 'catchup' && !session.cu) { const m0 = boxMeshes.get(b.id); if (m0) m0.visible = m0.userData.sign.visible = m0.userData.beam.visible = false; continue; }   // Katapult sehen nur die Letzten
      let m = boxMeshes.get(b.id);
      if (!m) {
        const st = boxStyle(b.icon || ITEMS[b.type]?.icon || '?', ITEMS[b.type]?.color || '#ffc400');
        const mdl = getPropModel('item_box');
        if (mdl) { m = mdl; const core = mdl.getObjectByName('Core'); if (core) { core.material = st.cube; m.userData.core = core; } }
        else { m = new THREE.Mesh(boxGeo, st.cube); m.add(new THREE.LineSegments(boxEdges, st.edge)); }
        m.userData.beam = new THREE.Mesh(beamGeo, st.beam); m.userData.sign = new THREE.Sprite(st.sign); m.userData.sign.renderOrder = 4;
        boxMeshes.set(b.id, m); scene.add(m, m.userData.beam, m.userData.sign);
      }
      const ghost = session.taken.has(b.id) && !!session.soon?.has(b.id), vis = !session.taken.has(b.id) || ghost;
      m.visible = m.userData.sign.visible = vis; m.userData.beam.visible = vis && !ghost;
      if (!vis) continue;
      if (m.userData.ghost !== ghost) {
        const st = boxStyle(b.icon || ITEMS[b.type]?.icon || '?', ITEMS[b.type]?.color || '#ffc400');
        if (m.userData.core) m.userData.core.material = ghost ? st.ghost.cube : st.cube; else m.material = ghost ? st.ghost.cube : st.cube;
        m.userData.sign.material = ghost ? st.ghost.sign : st.sign; m.userData.ghost = ghost;
      }
      const bob = Math.sin(t * 3 + b.id) * 0.25;
      m.position.set(b.x, 1.7 + bob, b.y); m.rotation.set(0.4, t * 1.5 + b.id, 0.3);
      m.userData.beam.position.set(b.x, 8, b.y);         // Lichtsäule in Item-Farbe: schon von weitem zu sehen
      const dist = Math.hypot(b.x - camera.position.x, b.y - camera.position.z), sz = Math.max(2.4, dist * 0.085) * (1 + Math.sin(t * 5 + b.id) * 0.06);
      m.userData.sign.scale.set(sz, sz, 1); m.userData.sign.position.set(b.x, 3.2 + sz / 2 + bob, b.y);   // Symbol wächst mit Entfernung: früh lesbar
    }
    // Bananen
    { const rev = modelRev('banana');
      if (rev !== bananaRev) { for (const m of bananaPool) scene.remove(m); bananaPool = []; bananaRev = rev; }
      const bs = session.bananas || [];
      bs.forEach((b, i) => {
        let m = bananaPool[i];
        if (!m) {
          const g2 = getPropModel('banana');
          if (g2) { g2.traverse(o => { if (o.isMesh) o.castShadow = true; }); m = bananaPool[i] = g2; m.userData.isGlb = true; }
          else { m = bananaPool[i] = new THREE.Mesh(bananaGeo, bananaMat); m.rotation.x = -Math.PI / 2; m.castShadow = true; }
          scene.add(m);
        }
        m.visible = true;
        const rot = (b[0] * 7 + b[1] * 3) % 6.28;
        if (m.userData.isGlb) { m.position.set(b[0], 0.02, b[1]); m.rotation.set(0, rot, 0); }
        else { m.position.set(b[0], 0.3, b[1]); m.rotation.z = rot; }
      });
      for (let i = bs.length; i < bananaPool.length; i++) bananaPool[i].visible = false; }
    // Raketen
    { const rev = modelRev('rocket');
      if (rev !== rocketRev) { for (const m of rocketPool) scene.remove(m); rocketPool = []; rocketRev = rev; }
      const rs = session.rockets ? [...session.rockets, ...(session.srk || [])] : [];
      for (const p of puffs) if (p.visible) { p.userData.age += dt; const a = p.userData.age; p.material.opacity = Math.max(0, 0.6 - a * 0.75); p.scale.setScalar(1 + a * 2.5); p.position.y += dt * 0.6; if (a > 0.8) p.visible = false; }
      rs.forEach(r => puff(r[0] - Math.cos(r[2]) * 1.2, r[1] - Math.sin(r[2]) * 1.2));
      rs.forEach((r, i) => {
        let m = rocketPool[i];
        if (!m) { const g2 = getPropModel('rocket'); m = rocketPool[i] = g2 || new THREE.Mesh(rocketGeo, rocketMat); scene.add(m); }
        m.visible = true; m.position.set(r[0], 1.0, r[1]); m.rotation.y = -r[2];
      });
      for (let i = rs.length; i < rocketPool.length; i++) rocketPool[i].visible = false; }
    // Bälle
    { const ids = new Set();
      for (const b of session.balls || []) {
        ids.add(b.id); let o = ballMeshes.get(b.id);
        if (!o) { const m = new THREE.Mesh(ballGeo, ballMat), sh = new THREE.Mesh(ballShadow, shadowMat), mk = textSprite('▼', { size: 64, color: '#ffeb3b', bg: null, h: 1.6 }); sh.rotation.x = -Math.PI / 2; m.castShadow = true; scene.add(m, sh, mk); o = { m, sh, mk, x: b.x, y: b.y }; ballMeshes.set(b.id, o); }
        const q = session.ballPos(b), dx = q.x - o.x, dz = q.y - o.y, d = Math.hypot(dx, dz);
        if (d > 0.001 && d < 8) { const ax = new THREE.Vector3(dz, 0, -dx).normalize(); o.m.rotateOnWorldAxis(ax, d / 1.3); }
        o.x = q.x; o.y = q.y; o.m.position.set(q.x, 1.3, q.y); o.sh.position.set(q.x + 0.3, 0.05, q.y + 0.3);
        { const d = camera.position.distanceTo(o.m.position), k = Math.max(1, d / 25); o.mk.visible = !view && !b.carrier; o.mk.scale.set(1.6 * k * o.mk.userData.w / 1.1, 1.6 * k, 1); o.mk.position.set(q.x, 3.4 + k * 0.8 + Math.sin(t * 5) * 0.3, q.y); }   // Ball-Markierung, von weitem sichtbar
      }
      for (const [id, o] of ballMeshes) if (!ids.has(id)) { scene.remove(o.m, o.sh, o.mk); ballMeshes.delete(id); } }
    // Fahrzeuge
    const seen = new Set();
    for (const c of race.cars.values()) {
      if ((c.flags & 128) || c.benched) continue;            // Staffel: wartende Teammitglieder sind nicht auf der Strecke
      const isMe = c === me; seen.add(c.id);
      const o = carObj(c, c === session.me);
      const hop = hopOf(c);                                   // Treffer: Auto hüpft (Rakete: hoch, Salto, Rauch), Banane: kleiner Hopser, Sprung: hoch ohne Drehung
      o.grp.position.set(c.x, hop ? Math.sin(Math.PI * hop.f) * (hop.big ? 3.6 : hop.jump ? 2.4 : 1.2) : 0, c.y); o.grp.rotation.y = -c.heading;
      const stunned = c.stunT > 0 || (c.flags & 1); o.body.rotation.y = stunned ? t * 12 : 0;
      o.body.rotation.z = hop?.big ? hop.f * Math.PI * 2 : 0;
      if (hop?.big && hop.f < 0.45 && Math.random() < 0.6) puff(c.x + (Math.random() - 0.5) * 2, c.y + (Math.random() - 0.5) * 2);   // Rauchwolken beim Hochgeschleudert-Werden
      o.stars.visible = !!stunned && !(isMe && cockpit); if (o.stars.visible) o.stars.position.y = 2.6 + Math.sin(t * 8) * 0.15;
      const boosting = c.boostT > 0 || (c.flags & 2); o.flame.visible = !!boosting && !(isMe && cockpit);
      if (o.flame.visible) { const f = 0.8 + Math.random() * 0.5; o.flame.scale.set(f, 1, 1); }
      o.body.visible = !(isMe && cockpit); if (o.out) o.out.visible = !(isMe && cockpit);      // Ich-Perspektive: auch die Kontur ausblenden
      if (o.beams) o.beams.visible = curTheme.beamOp > 0 && !(isMe && cockpit);
      o.shield.visible = !!((c.flags & 8) || (isMe && c.ramT > 0)) && !(isMe && cockpit);
      o.star.visible = !!((c.flags & 16) || (isMe && c.starT > 0)) && !(isMe && cockpit); if (o.star.visible) o.star.material.color.setHSL((t * 0.9) % 1, 1, 0.55);
      if (o.label) { const d = camera.position.distanceTo(o.grp.position); if (view) { o.label.visible = true; const k = Math.max(1, d / 30); o.label.scale.set(o.label.userData.w * k, 1.1 * k, 1); o.label.position.y = 3.3 * Math.min(k, 4); } else { o.label.visible = d < 70; const dm = me ? Math.hypot(c.x - me.x, c.y - me.y) : 99; o.label.material.opacity = dm < 9 ? 0.3 : 1; } }   // nah am eigenen Auto: blass, damit es nichts verdeckt
      const sp = c.speed ?? Math.hypot(c.vx || 0, c.vy || 0);
      const animOpts = { dt, steer: c.steer || 0, braking: !!c.braking, boost: !!boosting, drift: !!c.drift, accel: c.accelVisual || 0 };
      animateVehicle(o.body, c.kind, t, sp, animOpts);
      if (o.out) animateVehicle(o.out, c.kind, t, sp, animOpts);
    }
    for (const [id, o] of cars) if (!seen.has(id)) { scene.remove(o.grp); cars.delete(id); }
    mine.visible = !view && !cockpit && !!me && me === session.me;
    if (mine.visible) { mine.position.set(me.x, 0, me.y); const s = 1 + 0.08 * Math.sin(t * 5); mine.children[0].scale.set(s, s, 1); mine.children[1].position.y = 2.5 + Math.sin(t * 4) * 0.1; mine.children[1].visible = race?.phase === 'countdown'; }   // „DU“ nur im Countdown: verdeckt sonst Hindernisse direkt voraus
    for (const s of markSprites) { const d = camera.position.distanceTo(s.position); s.visible = d > 14 && d < 90; }
    for (const s of floatNames) { const d = camera.position.distanceTo(s.position), k = Math.max(1, Math.min(3, d / 60)); s.visible = d > 14 && d < 210 && !view; s.scale.set(s.userData.sx * k, s.userData.sy * k, 1); s.material.opacity = d < 30 ? 0.3 : 0.75; }
    if (schoolSign) { const d = camera.position.distanceTo(schoolSign.position), k = Math.max(1, Math.min(2.6, d / 120)); schoolSign.visible = d > 25 && d < 420; schoolSign.scale.set(44 * k, 11 * k, 1); schoolSign.material.opacity = d < 60 ? 0.35 : 1; }

    if (race?.phase === 'running' && me) {
      if (me.lap > prevLap || (me.finished && !prevFin)) { cheerBoost = 1.0; if (g0 && !view) spawnConfetti(g0); }
      prevLap = me.lap || 0; prevFin = !!me.finished;
      if (g0 && Math.hypot(me.x - g0.x, me.y - g0.y) < 35 && Math.hypot(me.vx || 0, me.vy || 0) > 4) cheerBoost = Math.max(cheerBoost, 0.55);
    } else if (race?.phase === 'countdown') { prevLap = 0; prevFin = false; cheerBoost = 0; }
    cheerBoost = Math.max(0, cheerBoost - dt / 3.5);
    if (!view) {
      for (let i = 0; i < archFlags.length; i++) waveFlag(archFlags[i], t, 5.5 + cheerBoost * 4.5, 0.24 + cheerBoost * 0.16, i * 1.4);
      for (let i = 0; i < (st.schoolFlags?.length || 0); i++) waveFlag(st.schoolFlags[i], t, 4.6, 0.2, i * 1.1);
    }
    for (const cm of confettiPool) {
      if (!cm.visible) continue;
      cm.userData.age += dt;
      if (cm.userData.age > 3.4 || cm.position.y < 0.08) { cm.visible = false; continue; }
      cm.position.x += cm.userData.vx * dt; cm.position.y += cm.userData.vy * dt; cm.position.z += cm.userData.vz * dt;
      cm.userData.vx *= Math.exp(-dt * 0.9); cm.userData.vz *= Math.exp(-dt * 0.9); cm.userData.vy -= 4.5 * dt;
      cm.rotation.x += cm.userData.rx * dt; cm.rotation.y += cm.userData.ry * dt; cm.rotation.z += cm.userData.rz * dt;
    }

    updateFans(t, !view && race && race.phase !== 'lobby', cheerBoost);
    if (Q.lvl < 2 && !view) {
      for (const c of race.cars.values()) {
        if ((c.flags & 128) || c.benched) { skidAnchors.delete(c.id); continue; }
        const sp = Math.hypot(c.vx || 0, c.vy || 0);
        if (c.drift && sp > 6 && Math.random() < 0.5) puff(c.x - Math.cos(c.heading) * 2.1, c.y - Math.sin(c.heading) * 2.1);
        if (camera.position.distanceToSquared(v3.set(c.x, 0, c.y)) > 75 * 75) { skidAnchors.delete(c.id); continue; }
        const fx = Math.cos(c.heading), fz = Math.sin(c.heading), nx = -fz, nz = fx;
        const latV = Math.abs(-(c.vx || 0) * fz + (c.vy || 0) * fx), onPaved = (c.surf ?? 0) < 2;
        const skidding = onPaved && sp > 4.5 && (c.drift || (c.slip || 0) > 2.4 || latV > 2.4 || (c.braking && sp > 7));
        if (!skidding) { skidAnchors.delete(c.id); continue; }
        const lx = c.x - fx * 1.25 - nx * 0.76, lz = c.y - fz * 1.25 - nz * 0.76;
        const rx = c.x - fx * 1.25 + nx * 0.76, rz = c.y - fz * 1.25 + nz * 0.76;
        const prev = skidAnchors.get(c.id);
        const dl = prev ? Math.hypot(lx - prev.lx, lz - prev.lz) : 99;
        if (prev && dl > 0.25 && dl < 4.0) {
          stampSkidSeg(prev.lx, prev.lz, lx, lz);
          stampSkidSeg(prev.rx, prev.rz, rx, rz);
          prev.lx = lx; prev.lz = lz; prev.rx = rx; prev.rz = rz;
        } else if (!prev || dl >= 4.0) {
          skidAnchors.set(c.id, { lx, lz, rx, rz });
        }
      }
      if (me && (me.surf ?? 0) < 2) {
        const spNow = Math.hypot(me.vx || 0, me.vy || 0), fx = Math.cos(me.heading), fz = Math.sin(me.heading), nx = -fz, nz = fx;
        if (me.drift && spNow > 6) {
          for (const side of [-0.78, 0.78]) {
            spawnSpark(me.x - fx * 1.45 + nx * side, 0.22, me.y - fz * 1.45 + nz * side, -fx * (5 + Math.random() * 4) + (Math.random() - 0.5) * 3, 2.2 + Math.random() * 2.5, -fz * (5 + Math.random() * 4) + (Math.random() - 0.5) * 3, false);
          }
        }
        if ((me.boostT > 0 || (me.flags & 2)) && spNow > 2) {
          spawnSpark(me.x - fx * 2.2, 0.55, me.y - fz * 2.2, -fx * (7 + Math.random() * 5) + (Math.random() - 0.5) * 2.5, 1.2 + Math.random() * 2.0, -fz * (7 + Math.random() * 5) + (Math.random() - 0.5) * 2.5, true);
        }
      }
    }
    for (const spk of sparkPool) {
      if (!spk.visible) continue;
      spk.userData.age += dt;
      if (spk.userData.age > 0.30 || spk.position.y < 0.04) { spk.visible = false; continue; }
      spk.position.x += spk.userData.vx * dt; spk.position.y += spk.userData.vy * dt; spk.position.z += spk.userData.vz * dt;
      spk.userData.vy -= 14 * dt;
      spk.scale.setScalar(Math.max(0.15, 1 - spk.userData.age / 0.30));
    }
    rainLines.visible = weatherName === 'rain' && !view;
    if (rainLines.visible) {
      const nDraw = Q.lvl >= 2 ? (RAIN_N >> 1) : RAIN_N;
      rainGeo.setDrawRange(0, nDraw * 2);
      const rcx = camera.position.x, rcz = camera.position.z;
      for (let i = 0; i < nDraw; i++) {
        const d = rainDrops[i];
        d.y -= d.sp * dt; d.x += 3.5 * dt;
        if (d.y < 0) d.y += 22;
        if (d.x > 22) d.x -= 44;
        const k = i * 6, px = rcx + d.x, py = d.y, pz = rcz + d.z;
        rainPos[k] = px; rainPos[k + 1] = py; rainPos[k + 2] = pz;
        rainPos[k + 3] = px - 0.14; rainPos[k + 4] = py + 0.95; rainPos[k + 5] = pz - 0.04;
      }
      rainAttr.needsUpdate = true;
    }
    if (warmLvl !== Q.lvl) warmUp();
    gl.render(scene, camera);
    return cam;
  }
  // Ruckler vermeiden: alle Shader EINMAL vorab übersetzen (sonst passiert das beim ersten Kind/Rakete/Banane mitten im Rennen
  // und das Bild steht auf Tablets kurz still). Danach nur noch bei Wechsel der Qualitätsstufe (Schatten an/aus).
  let warmLvl = -1;
  function warmUp() {
    warmLvl = Q.lvl;
    try {
      for (let i = 0; i < 4; i++) kidPool[i] ||= kidFig(i);
      for (let i = 0; i < 2; i++) { seniorPool[i] ||= seniorFig(i); warn[i] ||= warnSprite(); }
      for (let i = 0; i < 2; i++) { if (!rocketPool[i]) { rocketPool[i] = new THREE.Mesh(rocketGeo, rocketMat); scene.add(rocketPool[i]); } if (!bananaPool[i]) { const m = bananaPool[i] = new THREE.Mesh(bananaGeo, bananaMat); m.rotation.x = -Math.PI / 2; scene.add(m); } }
      puff(0, 0);
      const shown = [];
      const show = o => { if (o && !o.visible) { o.visible = true; shown.push(o); } };
      [...kidPool, ...seniorPool, ...warn, ...rocketPool, ...bananaPool, ...puffs, confettiPool[0], sparkPool[0]].forEach(show);
      for (const o of cars.values()) [o.flame, o.shield, o.star, o.stars, o.label].forEach(show);
      for (const m of boxMeshes.values()) { show(m); show(m.userData.beam); show(m.userData.sign); }
      gl.compile(scene, camera);
      for (const o of shown) o.visible = false;
    } catch (e) { console.warn('Vorwärmen fehlgeschlagen', e); }
  }

  function screenToWorld(sx, sy) {
    if (!W) return null;
    ndc.set(sx / W * 2 - 1, -(sy / H) * 2 + 1); ray.setFromCamera(ndc, camera);
    const hit = ray.ray.intersectPlane(plane, v3); return hit ? { x: hit.x, y: hit.z } : null;
  }
  function worldToScreen(x, y) {
    if (!W) return null;
    v3.set(x, 0, y).project(camera); return { x: (v3.x + 1) / 2 * W, y: (1 - v3.y) / 2 * H };
  }
  function setTheme(name) {
    const next = THEMES[name] ? name : 'day';
    if (next === themeName) return;
    themeName = next;
    curTheme = THEMES[next];
    scene.environment = GL._skyEnvs[next] ||= makeSkyEnv(gl, next);
    scene.environmentIntensity = curTheme.envI;
    skyDome.material.map = makeSkyTex(next);
    skyDome.material.needsUpdate = true;
    scene.background.set(curTheme.sky);
    scene.fog.color.set(curTheme.fog);
    sun.color.set(curTheme.sunCol);
    sun.intensity = curTheme.sunI * (weatherName === 'rain' ? 0.72 : 1);
    hemi.color.set(curTheme.hemiSky);
    hemi.groundColor.set(curTheme.hemiGnd);
    hemi.intensity = curTheme.hemiI;
    gl.toneMappingExposure = curTheme.exp;
    headBeamMat.opacity = curTheme.beamOp;
    if (lampBulbMat) lampBulbMat.color.set(curTheme.bulb);
    if (lampGlows) { lampGlows.visible = curTheme.lampOp > 0; lampGlows.material.opacity = curTheme.lampOp; }
    for (const m of st.schoolGlowMats || []) m.emissiveIntensity = next === 'night' ? 0.95 : next === 'sunset' ? 0.55 : (m.userData.isLed ? 0.15 : 0);
  }
  function setWeather(name) {
    const next = name === 'rain' ? 'rain' : 'clear';
    weatherName = next;
    const wet = next === 'rain';
    for (const m of st.asphMats || []) {
      m.roughness = wet ? 0.22 : 0.86;
      m.metalness = wet ? 0.36 : 0.04;
      m.needsUpdate = true;
    }
    sun.intensity = curTheme.sunI * (wet ? 0.72 : 1);
  }
  const reset = () => { cam.init = false; cam.posInit = false; cam.yaw = undefined; shake = 0; prevHits = 0; prevStun = false; cheerBoost = 0; prevLap = 0; prevFin = false; skidAnchors.clear(); skidIdx = 0; for (let i = 0; i < SKID_MAX; i++) skidMesh.setMatrixAt(i, skidZero); skidMesh.instanceMatrix.needsUpdate = true; for (const m of confettiPool) m.visible = false; for (const m of sparkPool) m.visible = false; };
  return { render, reset, setTheme, setWeather, is3d: true, toggleDebug: () => false, cam, screenToWorld, worldToScreen, angle: () => cam.a || 0 };
}
