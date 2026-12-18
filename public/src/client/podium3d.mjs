// 3D-Siegerpodest: drei Stufen, die Fahrzeuge der ersten drei erscheinen nacheinander (3, 2, 1), Kamera kreist langsam.
import * as THREE from 'three';
import { makeVehicle, animateVehicle, makeSkyEnv, getPropModel } from './models3d.mjs';

export function mountPodium3D(el, byPlace) {
  const cv = document.createElement('canvas'); cv.className = 'pod3d'; el.prepend(cv);
  let gl;
  try { gl = new THREE.WebGLRenderer({ canvas: cv, antialias: true, alpha: true }); } catch { cv.remove(); return null; }
  gl.setPixelRatio(Math.min(devicePixelRatio || 1, 1.5)); gl.outputColorSpace = THREE.SRGBColorSpace;
  gl.toneMapping = THREE.ACESFilmicToneMapping; gl.toneMappingExposure = 1.06;
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(38, 2, 0.1, 100);
  const envTex = makeSkyEnv(gl);
  scene.environment = envTex; scene.environmentIntensity = 0.85;
  scene.add(new THREE.HemisphereLight('#e4f1ff', '#7d8a6e', 1.2));
  const sun = new THREE.DirectionalLight('#fff5e2', 1.85); sun.position.set(4, 10, 6); scene.add(sun);
  const POS = { 1: [0, 2.4], 2: [3.4, 1.6], 3: [-3.4, 1.1] }, COL = { 1: '#ffd54f', 2: '#cfd8dc', 3: '#d7a26b' };
  const cars = {};
  for (const p of [1, 2, 3]) {
    const [z, h] = POS[p];
    const blk = new THREE.Mesh(new THREE.BoxGeometry(3, h, 3), new THREE.MeshStandardMaterial({ color: COL[p], metalness: p === 3 ? 0.45 : 0.55, roughness: 0.30 }));
    blk.position.set(0, h / 2, z); scene.add(blk);
    const cv2 = document.createElement('canvas'); cv2.width = cv2.height = 128; const g = cv2.getContext('2d');
    g.fillStyle = '#333'; g.font = 'bold 96px system-ui, Arial'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(String(p), 64, 70);
    const tex = new THREE.CanvasTexture(cv2); tex.colorSpace = THREE.SRGBColorSpace;
    const num = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 1.4), new THREE.MeshBasicMaterial({ map: tex, transparent: true }));
    num.position.set(1.51, h / 2, z); num.rotation.y = Math.PI / 2; scene.add(num);
    const e = byPlace[p];
    if (e) { const v = makeVehicle(e.kind || 'auto', e.color || '#e53935'); v.scale.setScalar(0.75); v.position.set(0, h, z); v.rotation.y = Math.PI / 2 + 0.35; v.visible = false; scene.add(v); cars[p] = { v, kind: e.kind, h }; }
  }
  const trophy = getPropModel('trophy');
  if (trophy) { trophy.position.set(1.05, POS[1][1], POS[1][0] - 0.95); trophy.scale.setScalar(0.85); trophy.visible = false; scene.add(trophy); }
  const floor = new THREE.Mesh(new THREE.CircleGeometry(9, 40), new THREE.MeshStandardMaterial({ color: '#2e7d32', roughness: 0.85, metalness: 0.02 })); floor.rotation.x = -Math.PI / 2; scene.add(floor);
  let raf = 0, run = true; const t0 = performance.now(); let last = t0;
  const frame = () => {
    if (!run) return; raf = requestAnimationFrame(frame);
    const w = cv.clientWidth, h = cv.clientHeight; if (!w || !h) return;
    if (cv.width !== Math.round(w * gl.getPixelRatio())) { gl.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); }
    const now = performance.now(), dt = Math.min(0.1, (now - last) / 1000); last = now;
    const t = (now - t0) / 1000, a = Math.sin(t * 0.3) * 0.5;
    camera.position.set(Math.cos(a) * 10.5, 4.6, Math.sin(a) * 10.5); camera.lookAt(0, 2.0, 0);
    for (const p in cars) { const c = cars[p]; if (!c.v.visible) continue; c.v.rotation.y += 0.01; c.pop = Math.min(1, (c.pop || 0) + 0.05); const s = 0.75 * (0.4 + 0.6 * c.pop); c.v.scale.setScalar(s); c.v.position.y = c.h + (1 - c.pop) * 2; animateVehicle(c.v, c.kind, t, 4, { dt, steer: 0.25 }); }
    gl.render(scene, camera);
  };
  frame();
  return {
    reveal(p) { if (cars[p]) cars[p].v.visible = true; if (p === 1 && trophy) trophy.visible = true; },
    stop() { run = false; cancelAnimationFrame(raf); envTex.dispose(); gl.dispose(); gl.forceContextLoss?.(); cv.remove(); }
  };
}
