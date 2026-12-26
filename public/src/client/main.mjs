import { buildWorld } from '../shared/world.mjs';
import { buildCourse } from '../shared/course.mjs';
import { COURSES, courseConfig } from '../shared/config.mjs';
import { LocalSession, NetSession, PracticeSession } from './session.mjs';
import { buildArena } from '../shared/arena.mjs';
import { createInput, aimToInput, isTouch , askTiltPermission, ACTIONS, keyOf, setKey, resetKeys, keyLabel } from './input.mjs';
import { applyLayout, startEdit, stopEdit } from './layout.mjs';
import { zoom } from './zoom.mjs';
import { TEAM_NAME, TEAM_COLOR } from '../shared/teams.mjs';
import { createRenderer as create2D } from './render.mjs';
import { createRenderer3D, webglOK } from './render3d.mjs';
import { preloadModels } from './models3d.mjs';
const USE3D = webglOK();
// 3D für Strecken, Stadion und Übungsplatz. Ohne WebGL alles in 2D.
let lost3d = false;
const want3d = () => USE3D && !lost3d && localStorage.getItem('ur-2d') !== '1' && !/[?&]2d\b/.test(location.search);
// je Strecke ein 3D- und ggf. ein 2D-Renderer (einmal vorbereitet)
const createRenderer = (_cv, world, c) => want3d() ? (c._r3 ||= createRenderer3D($('game'), world, c)) : (c._r2 ||= create2D($('game2d'), world, c));
import { createMinimap } from './minimap.mjs';
import { loadMap } from './mapsource.mjs';
import { createNet } from './net.mjs';
import { showPodium, fmtTime as fmt } from './podium.mjs';
import { createAudio } from './audio.mjs';
import { KINDS, drawVehicle } from './vehicles.mjs';
import { GREETINGS, MOTTOS } from './ustinov.mjs';
import { ITEMS, placeBoxes } from '../shared/items.mjs';
import { loadRecords, recordLap, recordFinish, clearRecords } from './records.mjs';
const audio = createAudio();

const $ = id => document.getElementById(id);
const fail = msg => { const e = $('err'); e.textContent = msg; e.classList.remove('hidden'); };
const qs0 = new URLSearchParams(location.search);
const soloMenu = qs0.get('solo') === 'menu';
const solo = qs0.has('solo') && !soloMenu;
const FALLBACK_COLORS = ['#e53935', '#fb8c00', '#fdd835', '#43a047', '#00acc1', '#1e88e5', '#8e24aa', '#ec407a', '#6d4c41', '#eceff1', '#212121', '#7cb342'];

const state = { world: null, course: null, courseId: null, courseRec: null, source: '', renderer: null, drawMini: null, session: null, readInput: null, podium: null, running: false, last: 0, courseCache: new Map(), myId: null };

async function boot() {
  const status = t => { $('center').style.fontSize = '28px'; $('center').textContent = t; $('center')._t = t; };
  if (USE3D) preloadModels();
  status('Lade Karte …');
  const { map, source, note } = await loadMap(status);
  $('center').style.fontSize = ''; setText($('center'), '');
  state.map = map; const world = state.world = buildWorld(map); state.source = source;
  $('err').onclick = () => $('err').classList.add('hidden');
  if (note) { fail(note); setTimeout(() => $('err').classList.add('hidden'), 8000); }
  if (world.synthetic) { const d = $('demo'); d.textContent = 'DEMO-KARTE (synthetisch, keine echten OSM-Daten)'; d.classList.remove('hidden'); }
  $('src').textContent = 'Karte: © OpenStreetMap-Mitwirkende' + (state.map?.b3d ? ' · Gebäude und Dachfarben: Geobasis NRW' : '');
  state.readInput = createInput(a => {         // Tastatur: nur Pfeiltasten + Leertaste (Item); ↺-Knopf für Zurücksetzen
    if (a === 'respawn') { if (state.session?.respawn) { state.session.respawn(); toast('↺ Zurück zum letzten Checkpoint'); } }
    if (a === 'item') state.session?.useItem?.();
    if (a === 'jump') jump();
    if (a === 'shootDown') shootDown(); if (a === 'shootUp') shootUp();
    if (a.startsWith?.('ab:')) ability(a.slice(3));
    if (a === 'zoomIn') zoomStep(1); if (a === 'zoomOut') zoomStep(-1);
  });
  setupControls(); setupSoccerUi();
  window.__readInput = state.readInput;
  if (solo) startSolo(); else startOnline();
}

// ---- Fußball: Schuss aufladen, Fähigkeiten ----
let shootAt = 0;
function shootDown() { if (state.session?.mode === 'soccer' && !shootAt) shootAt = performance.now(); }
function shootUp() {
  if (!shootAt) return; const p = Math.min(1, (performance.now() - shootAt) / 1200); shootAt = 0;
  if (state.session?.mode === 'soccer') state.session.send({ t: 'shoot', p: +p.toFixed(2) });
}
function ability(k) { const s = state.session; if (s?.mode === 'soccer' && (s.ch?.[k] ?? 2) > 0) s.send({ t: 'ab', k }); }
let jumpLock = 0;
function jump() { const s = state.session; if (s?.mode === 'soccer' && performance.now() > jumpLock) { jumpLock = performance.now() + 600; s.send({ t: 'jmp' }); } }
const ABIL_UI = [['boost', '⚡', 'Boost'], ['rocket', '🚀', 'Rakete'], ['shield', '🛡️', 'Schild']];
function setupSoccerUi() {
  const bar = $('abBar'); bar.innerHTML = ABIL_UI.map(([k, ic, n]) => `<button class="ab" data-ab="${k}" title="${n}"><span>${ic}</span><small><b class="key"></b>${n}</small><span class="pips"></span></button>`).join('');
  const jb = $('jumpBtn'); jb.addEventListener('pointerdown', e => { e.preventDefault(); e.stopPropagation(); jump(); });
  bar.querySelectorAll('.ab').forEach(b => b.addEventListener('pointerdown', e => { e.preventDefault(); e.stopPropagation(); ability(b.dataset.ab); }));
  const sb = $('shootBtn');
  sb.addEventListener('pointerdown', e => { e.preventDefault(); e.stopPropagation(); shootDown(); });
  for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) sb.addEventListener(ev, () => shootUp());
}
function updateSoccerUi(s) {
  for (const b of document.querySelectorAll('#abBar .ab')) { const c = s.ch?.[b.dataset.ab] ?? 2; b.classList.toggle('cool', c <= 0); setText(b.querySelector('.pips'), c > 0 ? '●'.repeat(c) : '0'); setText(b.querySelector('.key'), keyLabel(keyOf(b.dataset.ab)[0]) + ' '); }
  $('jumpBtn').classList.toggle('cool', !!s.me.airT && s.me.airT > 0);
  const p = shootAt ? Math.min(1, (performance.now() - shootAt) / 1200) : 0;
  { const sb = $('shootBtn'), pv = p.toFixed(2); if (sb._p !== pv) { sb._p = pv; sb.style.setProperty('--p', pv); } } $('shootBtn').classList.toggle('has', !!s.carry);
}
let bigT = null;
function bigMsg(html, ms = 2600) { const e = $('bigmsg'); e.innerHTML = html; e.classList.remove('hidden'); clearTimeout(bigT); bigT = setTimeout(() => e.classList.add('hidden'), ms); }
// ---- Steuerungsart (Lobby) ----
const CTRL = {
  touch: [['btn', 'Tasten: ◀ ▶ + Gas/Bremse'], ['pad', 'Pfeilblock wie Tastatur + großer Item-Knopf'], ['wheel', 'Lenkrad + Gas/Bremse'], ['finger', 'Finger: Fahrzeug fährt zum Finger'], ['tilt', 'Neigen: Gerät wie ein Lenkrad drehen + Gas/Bremse']],
  pc: [['keys', 'Tastatur (Pfeiltasten, Leertaste = Item – frei belegbar)'], ['mouse', 'Maus: fährt zum Zeiger · links Gas · rechts Bremse · Mausrad-Klick Item']]
};
function setupControls() {
  const kind = isTouch() ? 'touch' : 'pc', list = CTRL[kind], key = 'ur-ctrl-' + kind;
  let cur = localStorage.getItem(key); if (!list.some(([v]) => v === cur)) cur = list[0][0];
  const apply = v => { for (const [x] of [...CTRL.touch, ...CTRL.pc]) document.body.classList.remove('c-' + x); document.body.classList.add('c-' + v); cur = v; localStorage.setItem(key, v); for (const id of ['ctrl1', 'ctrl2']) $(id).value = v; applyLayout(); };
  for (const id of ['ctrl1', 'ctrl2']) { $(id).innerHTML = list.map(([v, l]) => `<option value="${v}">${l}</option>`).join(''); $(id).onchange = e => { if (e.target.value === 'tilt') askTiltPermission(); apply(e.target.value); }; }
  apply(cur);
  for (const el of document.querySelectorAll('.swapRow')) el.classList.toggle('hidden', kind !== 'touch');
  const L = id => keyLabel(keyOf(id)[0]);
  const helpTxt = () => ($('help').innerHTML = kind === 'touch' ? '' : `${L('up')} Gas · ${L('down')} Bremse/Rückwärts · ${L('left')} ${L('right')} Lenken · ${L('item')} Item · ${L('hb')} Drift · ${L('respawn')} zurück zum Checkpoint`);
  helpTxt(); window.__helpTxt = helpTxt;
  const itemLbl = () => { const e = document.querySelector('#itemBtn small'); if (e) e.textContent = kind === 'touch' ? 'Item' : L('item'); };
  itemLbl(); const h0 = helpTxt; window.__helpTxt = () => { h0(); itemLbl(); };
}
// Ansicht näher/weiter (alle Modi): Knöpfe ＋/－ und Tasten + / -
const ZNAME = { '-2': 'Vogelperspektive', '-1': 'weiter weg', 0: 'Standard', 1: 'näher', 2: 'Ich-Perspektive (aus dem Auto)' };
function zoomStep(d) { const z0 = zoom.get(); zoom.step(d); if (zoom.get() !== z0) toast('🔍 Ansicht: ' + (state.renderer?.is3d === false && zoom.get() === 2 ? 'ganz nah' : ZNAME[zoom.get()])); }
zoom.on(z => { $('zoomIn').classList.toggle('max', z >= 2); $('zoomOut').classList.toggle('max', z <= -2); });
for (const [id, d] of [['zoomIn', 1], ['zoomOut', -1]]) $(id).onclick = e => { zoomStep(d); e.currentTarget.blur(); };
function toggleSound() { const m = audio.toggle(); $('snd').textContent = m ? '🔇' : '🔊'; }
$('game').addEventListener('webglcontextlost', e => {       // Gerät hat die 3D-Grafik beendet (z. B. Speicher knapp): auf 2D weiter
  e.preventDefault(); if (lost3d) return; lost3d = true;
  const c = state.course; if (state.session && c) { state.renderer = createRenderer(null, c.world, c); state.renderer.reset?.(); $('game').classList.add('hidden'); $('game2d').classList.remove('hidden'); }
  try { bigMsg?.('3D-Grafik wurde vom Gerät beendet – es geht in 2D weiter'); } catch {}
});
$('snd').textContent = audio.muted ? '🔇' : '🔊'; $('snd').onclick = e => { toggleSound(); e.currentTarget.blur(); };   // blur: sonst löst die Leertaste den Knopf aus
const snd = { cd: null, ph: null, lap: 0, fin: false };
function sounds(race, car) {
  if (race.phase === 'countdown') { const n = Math.ceil(race.countdown); if (n !== snd.cd && n >= 1 && n <= 3) audio.countdown(); snd.cd = n; }
  if (race.phase === 'running' && snd.ph !== 'running') audio.go();
  snd.ph = race.phase;
  const newLap = !car.finished && car.lap > snd.lap;
  const newFin = !!car.finished && !snd.fin;
  if (newFin) audio.finish(); else if (newLap) audio.lap();
  if ((newLap || newFin) && state.courseId && !state.course?.arena) {
    const lastLap = car.lapTimes?.length ? car.lapTimes[car.lapTimes.length - 1] : car.best;
    if (Number.isFinite(lastLap) && lastLap > 1) {
      const r = recordLap(state.courseId, lastLap, car.kind || 'auto');
      state.courseRec = r.best;
      if (r.isNew) {
        if (r.prev !== null) bigMsg(`🏆 Neuer Streckenrekord: ${fmt(r.best)} (−${(r.prev - r.best).toFixed(1)} s)!`, 3200);
        else toast(`🏆 Erster Streckenrekord: ${fmt(r.best)}`);
      }
    }
    if (newFin) recordFinish(state.courseId, car.finished.place === 1);
  }
  snd.fin = !!car.finished; snd.lap = car.lap;
}
let toastT = null;
function toast(t) { const e = $('toast'); e.textContent = t; e.classList.remove('hidden'); clearTimeout(toastT); toastT = setTimeout(() => e.classList.add('hidden'), 2200); }
function onFx(m) {
  if (m.t === 'ev') {
    if (m.k === 'pick') { audio.pick(); toast(`${m.replaced && ITEMS[m.replaced] ? ITEMS[m.replaced].icon + ' → ' : ''}${m.surprise ? '❓ Überraschung: ' : ''}${ITEMS[m.item].icon} ${ITEMS[m.item].name}  –  ${document.body.classList.contains('touch') ? 'Knopf drücken' : document.body.classList.contains('c-mouse') ? 'Mausrad klicken' : keyLabel(keyOf('item')[0]) + ' drücken'}`); }
    else if (m.k === 'notarget') toast('🚀 Niemand vor dir!');
    else if (m.k === 'rammed') { audio.hit(); toast(m.soccer ? `🛡️ ${m.by} hat dich weggeschubst!` : `🐏 ${m.by} hat dich weggerammt!`); }
    else if (m.k === 'msg') { if (m.big) { audio.reveal(); bigMsg(m.text, 3500); } else toast(m.text); }
    else if (m.k === 'goal') { audio.finish(); bigMsg(`<div class="goal ${m.team}">⚽ TOR für ${m.team === 'r' ? 'Rot' : 'Blau'}!</div><div>${m.own ? 'Eigentor von ' : ''}${m.name ? String(m.name).replace(/[<>&]/g, '') : ''}</div><div class="sc"><b class="r">${m.score.r}</b> : <b class="b">${m.score.b}</b></div>`); }
    else if (m.k === 'opened') toast('🚧 Absperrung berührt – die anderen dürfen 3 s durchfahren!');
    else if (m.k === 'hit') { audio.hit(); toast(m.banana ? `🍌 ${m.who} ist auf deiner Banane ausgerutscht!` : `🚀 Treffer bei ${m.who}!`); }
    else if (m.k === 'ramHit') { audio.hit(); toast(`🐏 ${m.who} weggerammt!`); }
    else if (m.k === 'blocked') toast('⭐ Rakete abgeprallt – der Stern schützt dich!');
    else if (m.k === 'blockedBy') toast(`⭐ ${m.who} hat einen Stern – Rakete wirkungslos!`);
  } else if (m.t === 'fx') {
    if (m.k === 'boost') { audio.boost(); toast('⚡ Boost!'); }
    else if (m.k === 'ram') { audio.boost(); toast('🐏 Rammbock – 3 s lang alle wegschieben!'); }
    else if (m.k === 'shield') { audio.boost(); toast('🛡️ Schild – 3 s: Gegner wegschubsen, Ball erobern, immun!'); }
    else if (m.k === 'bump') { audio.hit(); toast('💥 Rempeln erlaubt – 3 Sekunden!'); }
    else if (m.k === 'mass') { m.mul > 1 ? audio.boost() : audio.dark(); toast(m.mul > 1 ? '⏩ Doppeltes Tempo – Lehrer-Effekt!' : '🐌 Halbes Tempo – Lehrer-Effekt!'); }
    else if (m.k === 'stun') { audio.hit(); toast(m.banana ? `🍌 Ausgerutscht – Banane von ${m.by}!` : `💫 ${m.by} hat dich erwischt!`); }
    else if (m.k === 'star') { audio.boost(); toast('⭐ Stern – 3 s unverwundbar und schneller!'); }
    else if (m.k === 'jump') { audio.boost(); toast('🦘 Sprung!'); }
    else if (m.k === 'ped') { audio.hit(); toast('🚸 Vorsicht, Fußgänger! Kurz stehen bleiben …'); }
    else if (m.k === 'pug') { audio.hit(); toast('PUG-Logo berührt – jetzt 3 s durchfahrbar'); }
    else if (m.k === 'eclipse') { audio.dark(); if (m.demo) toast('🌑 So sieht es für die anderen aus!'); const d = $('dark'); d.style.setProperty('--r', Math.round(Math.sqrt(0.25 * innerWidth * innerHeight / Math.PI)) + 'px'); d.classList.remove('hidden'); clearTimeout(d._t); d._t = setTimeout(() => d.classList.add('hidden'), m.d * 1000); }
  }
}
const itemBtn = $('itemBtn');
itemBtn.addEventListener('pointerdown', e => { e.preventDefault(); e.stopPropagation(); state.session?.useItem?.(); });
let lastItem = null;
function updateItemUi(s) {
  const it = s.item || null;
  itemBtn.classList.toggle('off', !it); setText($('itemIcon'), it ? ITEMS[it].icon : '·');
  if (lastItem && !it && lastItem === 'rocket' && s.race.phase === 'running') audio.rocket();
  lastItem = it;
}
// DOM nur anfassen, wenn sich etwas ändert (jede Änderung kostet Layout + Neuzeichnen)
function setHTML(el, h) { if (el._h !== h) { el._h = h; el.innerHTML = h; } }
function setText(el, t) { if (el._t !== t) { el._t = t; el.textContent = t; } }
let boardKey = '', boardTopAt = 0;
function drawBoard(s) {
  const el = $('board'), order = s.order; if (!order || !order.length) { el.classList.add('hidden'); return; }
  const nowT = performance.now();
  if (nowT > boardTopAt) {                // Lage nur 2× pro Sekunde messen (Messen erzwingt Layout)
    boardTopAt = nowT + 500;
    const top = document.body.classList.contains('touch') && !document.body.classList.contains('swap') ? Math.round($('hud').getBoundingClientRect().bottom + 8) + 'px' : '';
    if (el.style.top !== top) { el.style.top = top; boardKey = ''; }      // am Handy direkt unter der Anzeige oben links
    el._avail = el.clientHeight || 200;
  }
  const avail = el._avail || 200, n = order.length;
  const rh = Math.max(13, Math.min(26, Math.floor(avail / n) - 2)), fit = Math.max(3, Math.floor(avail / (rh + 2)));
  let rows;   // alle sichtbar, sonst Fenster um die eigene Position (Führender bleibt oben)
  if (n <= fit) rows = order.map((o, i) => [i, o]);
  else {
    const me = order.findIndex(o => o.id === s.localId), start = Math.max(1, Math.min(me - Math.floor((fit - 2) / 2), n - (fit - 1)));
    rows = [[0, order[0]], ...order.slice(start, start + fit - 1).map((o, k) => [start + k, o])];
  }
  const key = rows.map(([i, o]) => i + ':' + o.id + o.fin).join() + rh;
  if (key === boardKey) return; boardKey = key;
  let html = '', prev = -1;
  for (const [i, o] of rows) {
    if (prev >= 0 && i > prev + 1) html += `<div class="brow gap" style="height:${rh}px">⋮</div>`;
    const inf = s.info.get(o.id) || { name: '?', color: '#999', kind: 'auto' };
    html += `<div class="brow${o.id === s.localId ? ' me' : ''}" style="height:${rh}px;font-size:${Math.min(13, rh - 3)}px"><span class="n">${o.fin ? '🏁' : i + 1}</span><span class="d" style="background:${inf.color}"></span><span class="t">${KINDS[inf.kind]?.icon || ''} ${String(inf.name).replace(/[<>&]/g, '')}</span></div>`;
    prev = i;
  }
  el.innerHTML = html; el.classList.remove('hidden');
}
function arenaById(kind) {
  const key = 'arena:' + kind;
  if (!state.courseCache.has(key)) { const { world, course } = buildArena(kind); course.world = world; state.courseCache.set(key, course); }
  return state.courseCache.get(key);
}
// Übungsplatz in der Lobby (nur lokal)
function startSandbox() {
  const course = arenaById('practice'); setupGame(course);
  const s = state.session = new PracticeSession(state.world, course, { color: localStorage.getItem('ur-color') || '#e53935', kind: localStorage.getItem('ur-kind') || 'auto', name: localStorage.getItem('ur-name') || '' });
  state.renderer.setTheme?.(state.timeOfDay || 'day');
  state.renderer.setWeather?.(state.weather || 'clear');
  s.onFx = onFx; state.sandbox = true; lastItem = null;
  $('lobby').classList.add('hidden'); document.body.classList.remove('done', 'soccer'); document.body.classList.add('ingame', 'arena', 'sandbox'); $('sbBack').classList.remove('hidden');
  window.__game = { world: state.world, course, session: s }; startLoop();
}
function stopSandbox(showLobby = true) {
  if (!state.sandbox) return; state.sandbox = false; state.session = null; state.readInput.reset?.(); audio.stopDrive();
  document.body.classList.remove('ingame', 'arena', 'sandbox'); $('sbBack').classList.add('hidden'); setHTML($('hud'), ''); setText($('center'), ''); $('help').classList.add('hidden');
  if (showLobby) $('lobby').classList.remove('hidden');
}
$('sbBack').onclick = () => stopSandbox(true);
function courseById(id, obstacles = 'mittel') {
  // jede Strecke (und Hindernis-Menge) mit eigener Welt (der Kursbau fügt Absperrungen als Hindernisse hinzu)
  const key = id + ':' + obstacles;
  if (!state.courseCache.has(key)) { const world = buildWorld(state.map); const c = buildCourse(world, { ...courseConfig(id), obstacles }); c.world = world; state.courseCache.set(key, c); }
  return state.courseCache.get(key);
}
// Strecke schon in der Lobby vorbereiten (in Ruhephasen), damit beim Start nichts ruckelt
let warmKey = null;
function warm(st) {
  if (!st || !state.map) return;
  const key = st.mode === 'race' || !st.mode ? 'r:' + st.course + ':' + (st.obstacles || 'mittel') : 'a:' + st.mode;
  if (key === warmKey) return; warmKey = key;
  const idle = window.requestIdleCallback || (f => setTimeout(f, 400));
  idle(() => { if (warmKey !== key) return; try {
    const c = key[0] === 'r' ? courseById(st.course, st.obstacles || 'mittel') : arenaById(st.mode);
    idle(() => { if (warmKey !== key || state.session) return; createRenderer($('game'), c.world, c); c._mini ||= createMinimap($('mini'), c, c.world); });
  } catch (e) { console.warn('Vorbereitung fehlgeschlagen', e); } }, { timeout: 3000 });
}
function setupGame(course) {
  state.course = course; state.world = course.world;
  state.renderer = createRenderer($('game'), state.world, course);     // einmal pro Strecke vorbereitet (Bäume, Dächer, Kacheln)
  state.drawMini = course._mini ||= createMinimap($('mini'), course, state.world);
  state.renderer.reset?.();
  $('game').classList.toggle('hidden', !state.renderer.is3d); $('game2d').classList.toggle('hidden', !!state.renderer.is3d);
  $('help').classList.remove('hidden');
}
function startLoop() {
  if (state.running) return; state.running = true; state.last = performance.now();
  requestAnimationFrame(function frame(now) {
    const dt = Math.min((now - state.last) / 1000, 0.1); state.last = now;
    if (state.session) tickGame(dt);
    requestAnimationFrame(frame);
  });
}
function overviewView(course) {
  if (course.bb) course._bb = course.bb;
  if (!course._bb) {
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    for (const sg of course.route.segs) for (const [x, y] of [[sg.ax, sg.ay], [sg.bx, sg.by]]) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    course._bb = [x0 - 40, y0 - 40, x1 + 40, y1 + 40];
  }
  const bb = course._bb, W = innerWidth, H = innerHeight, mx = 140, mt = 120, mb = 20, uw = W - 2 * mx, uh = H - mt - mb;
  const ppm = Math.min(uw / (bb[2] - bb[0]), uh / (bb[3] - bb[1])), cx = (bb[0] + bb[2]) / 2, cy = (bb[1] + bb[3]) / 2;
  return { ppm, x: cx, y: cy - (mt + uh / 2 - H / 2) / ppm, labelPx: Math.max(11, Math.min(18, H / 40)) };
}
function tickGame(dt) {
  const s = state.session, race = s.race, car = s.me, course = state.course;
  const done = !!car.finished;       // im Ziel: Fahrzeug bleibt stehen, Anzeige wechselt auf die Tafelansicht
  document.body.classList.toggle('done', done);
  if (solo && done && s.bots?.length && !s._podiumShown) {
    s._podiumShown = true; audio.stopDrive(); audio.playMusic();
    state.podium = showPodium($('podium'), s.results(), s.localId, '<button id="soloAgain" class="btn">🔄 Nochmal fahren</button><a href="?solo=menu" class="btn grey" style="display:block;text-align:center;text-decoration:none;margin-top:8px">⚙️ Strecke / Wetter ändern</a><a href="./" class="btn grey" style="display:block;text-align:center;text-decoration:none;margin-top:8px">🏠 Zur Lobby</a>', () => audio.reveal());
    document.getElementById('soloAgain')?.addEventListener('click', () => location.reload());
  }
  let inp = state.readInput();
  if (inp.aim && !done) {              // Maus-/Finger-Steuerung: Zielpunkt auf dem Bildschirm -> Lenkung und Gas
    const w = state.renderer.screenToWorld(inp.aim.x, inp.aim.y), sc = state.renderer.worldToScreen(car.x, car.y);
    if (w && sc) inp = aimToInput(car, w, Math.hypot(inp.aim.x - sc.x, inp.aim.y - sc.y), inp.aim, inp);
  }
  s.update(dt, done ? { throttle: 0, brake: 1, steer: 0, handbrake: true } : inp);
  audio.updateDrive({ speed: car.speed, maxSpeed: 27, throttle: inp.throttle, boost: car.boostT > 0, drift: !!car.drift, slip: car.slip || 0, surf: car.surf ?? 0, active: race.phase === 'running' && !done && !car.benched, kind: car.kind || 'auto' });
  if ((car.hits || 0) > (snd.hits || 0)) { snd.hits = car.hits; if ((car.lastHit || 0) > 3.5) audio.bump(car.lastHit); }
  if (s.mode !== 'sandbox') sounds(race, car); if (s.boxes) { updateItemUi(s); if (!course.arena) drawBoard(s); }
  if (s.mode === 'soccer') updateSoccerUi(s);
  const vc = s.viewCar || car;           // Staffel: Wartende sehen ihr Team fahren
  if (done) state.renderer.render(s, null, overviewView(course)); else { state.renderer.render(s); state.drawMini(vc, state.renderer.angle(), s); }
  if (!course.arena) {                                  // aktuelle Straße (kleine Anzeige oben in der Mitte)
    const nowT = performance.now();
    if (nowT > (tickGame._st || 0)) { tickGame._st = nowT + 250; const nm = state.world.streetAt?.(vc.x, vc.y) || ''; if (nm !== tickGame._nm) { tickGame._nm = nm; setText($('street'), nm ? '📍 ' + nm : ''); $('street').classList.toggle('hidden', !nm); } }
  }
  if (course.arena) return arenaHud(s, car);
  const lapNow = Math.min(car.lap + 1, race.laps);
  const t = race.phase === 'running' ? race.time - car.lapStart : 0;
  const rl = s.relay, tn = rl ? `<span class="dot" style="display:inline-block;vertical-align:middle;background:${TEAM_COLOR[rl.k]}"></span> Team ${TEAM_NAME[rl.k]}` : '';
  const rank = rl ? `<div>Team-Platz ${s.rank} / ${s.total}<small>${tn} · Teil ${Math.min(rl.leg + 1, rl.K)} / ${rl.K}</small></div>` : s.rank ? `<div>Platz ${s.rank} / ${s.total}<small>${race.cars.size} Fahrer</small></div>` : '';
  const relayLine = !rl || car.finished ? '' : rl.bench ? `<div class="bal up">⏳ ${String(race.cars.get(rl.drv)?.name || '?').replace(/[<>&]/g, '')} fährt für euer Team. ${rl.next !== undefined ? `Du übernimmst Teil ${rl.next + 1} an Checkpoint ${rl.at === 0 ? 'Start/Ziel' : rl.at}.` : 'Dein Teil ist geschafft – feuere dein Team an!'}</div>` : `<div class="bal up">🏃 Du fährst Teil ${rl.leg + 1} von ${rl.K}</div>`;
  setHTML($('hud'), rank +
    `<div>Runde ${car.finished ? race.laps : lapNow} / ${race.laps}<small>Checkpoint ${car.next === 0 ? course.gates.length : car.next} / ${course.gates.length}</small></div>` +
    `<div>Zeit ${fmt(car.finished ? car.finished.time : t)}<small>Beste Runde ${fmt(car.best)}${state.courseRec ? ` · 🏆 ${fmt(state.courseRec)}` : ''}</small></div>` +
    `<div>${Math.round(Math.abs(car.speed) * 3.6)} km/h<small>${['Straße', 'Gehweg: etwas langsamer', 'Grünstreifen: langsamer', '⚠ Wiese: sehr langsam'][car.surf ?? (car.onRoad ? 0 : 3)]}</small></div>` +
    relayLine + (s.limit != null && !car.finished ? `<div class="bal down">⏱️ Rennende in ${s.limit} s</div>` : '') +
    (s.hunt ? (s.hunt === s.localId ? '<div class="bal down">⚠️ Du bist weit vorn – alle jagen dich!</div>' : '<div class="bal up">🎯 Weit enteilt! Jede Box gibt jetzt eine Spitzen-Rakete</div>') : '') +
    (car.bal > 1 ? '<div class="bal up">🐇 Aufholjagd +30 %</div>' : car.bal < 1 ? '<div class="bal down">🐢 Führungs-Bremse −10 %</div>' : ''));
  setText($('center'), race.phase === 'countdown' ? String(Math.ceil(race.countdown)) : (race.time < 0.9 ? 'LOS!' : (car.finished ? (s._podiumShown ? '' : solo ? `🏁 Im Ziel – ${fmt(car.finished.time)}! Für eine neue Fahrt die Seite neu laden.` : (rl ? `🏁 Team ${TEAM_NAME[rl.k]} im Ziel – Platz ${car.finished.place}!` : `🏁 Im Ziel – Platz ${car.finished.place}! Die anderen fahren noch …`)) : '')));
}

function arenaHud(s, car) {
  const race = s.race, speed = `<div>${Math.round(Math.abs(car.speed) * 3.6)} km/h</div>`;
  if (s.mode === 'soccer') {
    const sc = s.score || { r: 0, b: 0 }, tl = s.golden ? 'Golden Goal!' : s.left != null ? `noch ${Math.floor(s.left / 60)}:${String(s.left % 60).padStart(2, '0')}` : '';
    setHTML($('hud'), `<div class="score"><b class="r">${sc.r}</b> : <b class="b">${sc.b}</b></div><div class="tl">${tl}${s.balls?.length > 1 ? ` · ${s.balls.length} Bälle` : ''}</div>` +
      (s.ng > 0 ? `<div class="bal down">🔒 Tore zählen erst in ${s.ng} s</div>` : '') + (s.carry ? '<div class="bal up">⚽ Ball vor dir – Schuss!</div>' : ''));
    setText($('center'), race.phase === 'countdown' ? String(Math.ceil(race.countdown)) : (race.time < 0.9 ? 'ANSTOSS!' : ''));
  } else {
    setHTML($('hud'), `<div>🏟️ Übungsplatz<small>${s.mode === 'sandbox' ? 'Nur du siehst das – üben, bis es losgeht' : 'Freies Fahren, Items ausprobieren'}</small></div>` + speed);
    setText($('center'), race.phase === 'countdown' ? String(Math.ceil(race.countdown)) : '');
  }
}
// ---------------- Einzelspieler (?solo) ----------------
function startSolo() {
  const qs = new URLSearchParams(location.search);
  const courseId = qs.get('course') || 'lang';
  const course = courseById(courseId); course.id ||= courseId;   // z. B. ?solo&course=kurven
  state.courseId = courseId; state.courseRec = loadRecords()[courseId]?.bestLap ?? null;
  const qlaps = parseInt(qs.get('laps'), 10); if (qlaps >= 1 && qlaps <= 20) course.laps = qlaps;
  const rawBots = qs.get('bots');
  const botCount = rawBots === null ? 5 : Math.max(0, Math.min(7, parseInt(rawBots, 10) || 0));
  for (const w of course.warnings) console.warn('Kurs-Warnung:', w);
  setupGame(course); state.renderer.setTheme?.(qs.get('time') || 'day');
  state.renderer.setWeather?.(qs.get('weather') || 'clear');
  document.body.classList.remove('done'); document.body.classList.add('ingame', 'solo');
  document.body.classList.toggle('no-items', botCount === 0);
  state.session = new LocalSession(state.world, course, 'local', {
    bots: botCount,
    me: { name: localStorage.getItem('ur-name') || 'Du', color: localStorage.getItem('ur-color') || '#1e88e5', kind: localStorage.getItem('ur-kind') || 'auto' }
  });
  state.session.onFx = onFx; lastItem = null; Object.assign(snd, { cd: null, ph: null, lap: 0, fin: false, hits: 0 });
  window.__game = { world: state.world, course, session: state.session };
  startLoop();
}

// ---------------- Mehrspieler ----------------
function rotateTexts() {
  const q = $('quote'), m = $('motto'); let i = 0, j = 0;
  const show = (el, t) => { el.style.opacity = 0; setTimeout(() => { el.textContent = t; el.style.opacity = 1; }, 400); };
  q.textContent = GREETINGS[0]; m.textContent = MOTTOS[0];
  setInterval(() => { j = (j + 1) % MOTTOS.length; show(m, MOTTOS[j]); }, 5000);
  setInterval(() => { i = (i + 1) % GREETINGS.length; show(q, GREETINGS[i]); }, 9000);
}
function setupSoloMenu() {
  const escH = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  $('sCourse').innerHTML = COURSES.map(c => `<option value="${c.id}">${escH(c.label)}</option>`).join('');
  try {
    const saved = JSON.parse(localStorage.getItem('ur-solo-cfg') || '{}');
    if (saved.course && COURSES.some(c => c.id === saved.course)) $('sCourse').value = saved.course;
    if (saved.laps >= 1 && saved.laps <= 10) $('sLaps').value = String(saved.laps);
    if (saved.bots !== undefined && $('sBots').querySelector(`option[value="${saved.bots}"]`)) $('sBots').value = String(saved.bots);
    if (saved.time && $('sTime').querySelector(`option[value="${saved.time}"]`)) $('sTime').value = saved.time;
    if (saved.weather && $('sWeather').querySelector(`option[value="${saved.weather}"]`)) $('sWeather').value = saved.weather;
  } catch {}
  const renderSoloRecords = () => {
    const rec = loadRecords(), sel = $('sCourse').value;
    const any = COURSES.some(c => rec[c.id]?.bestLap != null || (rec[c.id]?.races || 0) > 0);
    const rows = COURSES.map(c => {
      const r = rec[c.id];
      return `<tr class="${sel === c.id ? 'me' : ''}"><td>${escH(c.label)}</td><td><b>${fmt(r?.bestLap)}</b></td><td>${r?.races ? `${r.wins || 0} / ${r.races}` : '–'}</td></tr>`;
    }).join('');
    $('sRecBox').innerHTML = `<h2>🏆 Deine Streckenrekorde</h2><table class="board"><tr><th>Strecke</th><th>Bestrunde</th><th>Siege / Rennen</th></tr>${rows}</table>` +
      (any ? '<button id="sRecReset" type="button" class="btn small grey" style="margin-top:8px">Bestzeiten löschen</button>' : '');
    $('sRecReset')?.addEventListener('click', () => { clearRecords(); renderSoloRecords(); });
  };
  $('soloLink').onclick = () => {
    const n = $('nameIn').value.trim(); if (n) localStorage.setItem('ur-name', n);
    renderSoloRecords(); $('soloPanel').classList.remove('hidden');
  };
  $('sCourse').onchange = renderSoloRecords;
  $('sCloseBtn').onclick = () => {
    $('soloPanel').classList.add('hidden');
    if (new URLSearchParams(location.search).get('solo') === 'menu') history.replaceState(null, '', './');
  };
  $('sStartBtn').onclick = () => {
    const c = $('sCourse').value || 'lang';
    const laps = Math.max(1, Math.min(10, parseInt($('sLaps').value, 10) || 3));
    const bots = Math.max(0, Math.min(7, parseInt($('sBots').value, 10) || 0));
    const time = $('sTime').value || 'day';
    const weather = $('sWeather').value || 'clear';
    try { localStorage.setItem('ur-solo-cfg', JSON.stringify({ course: c, laps, bots, time, weather })); } catch {}
    location.href = `./?solo&course=${encodeURIComponent(c)}&laps=${laps}&bots=${bots}&time=${encodeURIComponent(time)}&weather=${encodeURIComponent(weather)}`;
  };
  if (soloMenu) { renderSoloRecords(); $('soloPanel').classList.remove('hidden'); }
}

function startOnline() {
  rotateTexts();
  setupSoloMenu();
  const lobby = $('lobby'); lobby.classList.remove('hidden');
  let myKind = localStorage.getItem('ur-kind') || 'auto'; if (!KINDS[myKind]) myKind = 'auto';
  let swapOn = localStorage.getItem('ur-swap') === '1'; document.body.classList.toggle('swap', swapOn);
  let courses = [], colors = FALLBACK_COLORS, myColor = localStorage.getItem('ur-color') || FALLBACK_COLORS[Math.floor(Math.random() * 6)], joined = false, lobbyMsg = null, raceNo = 0;
  $('nameIn').value = localStorage.getItem('ur-name') || '';
  $('sayIn').value = $('sayIn2').value = localStorage.getItem('ur-say') || '';
  for (const id of ['sayIn', 'sayIn2']) $(id).onchange = e => { const v = e.target.value.trim(); $('sayIn').value = $('sayIn2').value = v; localStorage.setItem('ur-say', v); if (joined) net.send({ t: 'profile', say: v }); };
  // Token bleibt im Browser gespeichert: wer den Browser schließt und wiederkommt, bekommt sein Fahrzeug und seine Punkte zurück
  // Kennung pro Browser-Tab (nicht für alle Tabs gleich: zwei Tabs/zwei Kinder am selben Gerät würden sich sonst gegenseitig hinauswerfen)
  let token = sessionStorage.getItem('ur-token') || (Math.random().toString(36).slice(2) + Date.now().toString(36));
  sessionStorage.setItem('ur-token', token);
  let pendingJoin = false, joinTimer = null;

  const drawSwatches = () => {
    for (const id of ['swatches', 'swatches2']) {
      const box = $(id); box.innerHTML = '';
      for (const c of colors) { const d = document.createElement('div'); d.className = 'sw' + (c === myColor ? ' sel' : ''); d.style.background = c; d.onclick = () => { myColor = c; localStorage.setItem('ur-color', c); drawSwatches(); drawKinds(); if (joined) net.send({ t: 'profile', color: c }); }; box.appendChild(d); }
    }
  };
  const preview = (cv, k) => {          // echte Fahrzeug-Zeichnung in der gewählten Farbe als Vorschau
    const g = cv.getContext('2d'); g.clearRect(0, 0, cv.width, cv.height);
    g.setTransform(0, -19, 19, 0, cv.width / 2, cv.height / 2); drawVehicle(g, k, myColor, { speed: 0 });
  };
  const drawKinds = () => {
    for (const id of ['kinds', 'kinds2']) {
      const box = $(id); box.innerHTML = '';
      for (const [k, v] of Object.entries(KINDS)) { const b = document.createElement('button'); b.className = 'kb' + (k === myKind ? ' sel' : ''); b.innerHTML = `<canvas class="kpv" width="92" height="104"></canvas>${v.name}`; preview(b.firstChild, k); b.onclick = () => { myKind = k; localStorage.setItem('ur-kind', k); drawKinds(); if (joined) net.send({ t: 'profile', kind: k }); }; box.appendChild(b); }
    }
  };
  const opt = (ids, key, cls, inv = false) => {      // Schalter, der in localStorage gemerkt wird und eine Body-Klasse setzt
    const apply = v => { document.body.classList.toggle(cls, inv ? !v : v); };
    const stored = localStorage.getItem(key), cur = inv ? stored !== '0' : stored === '1'; apply(cur);
    for (const id of ids) { $(id).checked = cur; $(id).onchange = e => { localStorage.setItem(key, e.target.checked ? '1' : '0'); for (const j of ids) $(j).checked = e.target.checked; apply(e.target.checked); }; }
  };
  opt(['rot1', 'rot2'], 'ur-rot', 'norot', true);
  for (const id of ['g2d1', 'g2d2']) { $(id).checked = localStorage.getItem('ur-2d') === '1'; if (!USE3D) { $(id).checked = true; $(id).disabled = true; }
    $(id).onchange = e => { localStorage.setItem('ur-2d', e.target.checked ? '1' : '0'); for (const j of ['g2d1', 'g2d2']) $(j).checked = e.target.checked; warmKey = null; if (lobbyMsg) warm(lobbyMsg.settings); }; }
  for (const id of ['swap', 'swap2']) { $(id).checked = swapOn; $(id).onchange = e => { swapOn = e.target.checked; localStorage.setItem('ur-swap', swapOn ? '1' : '0'); $('swap').checked = $('swap2').checked = swapOn; document.body.classList.toggle('swap', swapOn); applyLayout(); }; }
  const drawLobby = () => {
    if (!lobbyMsg) return;
    $('cnt').textContent = lobbyMsg.players.length;
    $('plist').innerHTML = lobbyMsg.players.map(p => `<li class="${p.on ? '' : 'off'}"><span class="dot" style="background:${p.color}"></span>${KINDS[p.kind]?.icon || ''} ${p.name.replace(/[<>&]/g, '')}</li>`).join('');
    const busy = lobbyMsg.phase !== 'lobby';
    const st = lobbyMsg.settings, soccer = st.mode === 'soccer', teams = soccer || (st.mode === 'race' && (st.teamRace || st.relay));
    $('waitTitle').textContent = busy ? 'Siegerehrung läuft' : 'Warte auf den Start';
    drawTeams(teams, st);
    if (!busy && st.mode !== 'race') { $('waitInfo').textContent = soccer ? `⚽ Fußball im Ustinov-Stadion · ${st.endType === 'zeit' ? st.endValue + ' Minuten' : 'bis ' + st.endValue + ' Tore'} – die Lehrkraft startet gleich.` : '🏟️ Gemeinsamer Übungsplatz – die Lehrkraft startet gleich.'; return; }
    $('waitInfo').textContent = busy ? 'Gleich geht es mit dem nächsten Rennen weiter.' : `${st.relay ? '🏃 Staffel · ' : st.teamRace ? '🔴🔵 Team-Rennen · ' : ''}Strecke: ${courses.find(c => c.id === lobbyMsg.settings.course)?.label || lobbyMsg.settings.course} · ${lobbyMsg.settings.laps} Runden – die Lehrkraft startet, sobald alle da sind.`;
  };
  // Teams in der Lobby (Fußball, Team-Rennen, Staffel): beitreten (bei „Selbst wählen“), Tauschanfrage an Spieler eines anderen Teams
  const drawTeams = (on, st) => {
    $('teamBox').classList.toggle('hidden', !on); if (!on) return;
    const me = lobbyMsg.players.find(p => p.id === state.myId), my = me?.team || null, teams = lobbyMsg.teams?.length ? lobbyMsg.teams : [{ k: 'r', name: 'Rot', color: '#e53935' }, { k: 'b', name: 'Blau', color: '#1e88e5' }];
    const relay = st.mode === 'race' && st.relay;
    $('teamTitle').textContent = relay ? `🏃 Staffel-Teams (je ca. ${lobbyMsg.relaySize} Personen)` : st.mode === 'soccer' ? '⚽ Teams' : '🔴🔵 Teams';
    const canChoose = st.teamMode === 'wahl' && !my;
    const col = t => lobbyMsg.players.filter(p => p.team === t).map(p => `<li class="${p.id === state.myId ? 'me' : ''}">${KINDS[p.kind]?.icon || ''} ${p.name.replace(/[<>&]/g, '')}${my && t !== my && p.id !== state.myId ? ` <button class="btn small grey" data-swap="${p.id}">⇄ tauschen?</button>` : ''}</li>`).join('') || '<li class="muted">noch niemand</li>';
    $('teamCols').innerHTML = teams.map(t => `<div class="tcol" style="background:${t.color}40;border:2px solid ${t.color}"><b>Team ${t.name}</b><ul>${col(t.k)}</ul>${canChoose ? `<button class="btn small" data-join="${t.k}" style="background:${t.color};color:#fff">${t.name} beitreten</button>` : ''}</div>`).join('');
    const none = lobbyMsg.players.filter(p => !p.team);
    $('teamNone').textContent = none.length ? 'Noch ohne Team: ' + none.map(p => p.name).join(', ') : '';
    $('teamHint').textContent = (relay ? 'Jede Person fährt einen Teil der Strecke und übergibt am Checkpoint an die nächste aus dem Team. ' : '') + (st.teamMode === 'zufall' ? 'Die Teams werden zufällig eingeteilt.' : st.teamMode === 'lehrer' ? 'Die Lehrkraft teilt die Teams ein.' : my ? 'Du bist im Team. Tauschen geht nur, wenn der andere zustimmt.' : 'Wähle dein Team! Danach ist es fest.');
    $('teamBox').querySelectorAll('[data-swap]').forEach(b => b.onclick = () => net.send({ t: 'swapreq', id: +b.dataset.swap }));
    $('teamBox').querySelectorAll('[data-join]').forEach(b => b.onclick = () => net.send({ t: 'team', team: b.dataset.join }));
  };
  $('sbBtn').onclick = () => startSandbox();
  // ⌨️ Tasten belegen (PC) und 🧩 Tasten verschieben (Touch)
  const keysList = $('keysList'); let listening = null;
  const drawKeys = () => { keysList.innerHTML = ACTIONS.map(([id, label]) => `<div class="krow"><span>${label}</span><button data-key="${id}">${keyOf(id).map(keyLabel).filter((v, i, a) => a.indexOf(v) === i).join(' / ')}</button></div>`).join('');
    keysList.querySelectorAll('button').forEach(b => b.onclick = () => { listening = b.dataset.key; document.body.classList.add('keylisten'); drawKeys(); keysList.querySelector(`[data-key="${listening}"]`).classList.add('listen'); keysList.querySelector(`[data-key="${listening}"]`).textContent = 'Taste drücken …'; }); };
  addEventListener('keydown', e => { if (!listening) return; e.preventDefault(); e.stopPropagation(); if (e.code !== 'Escape') setKey(listening, e.code); listening = null; document.body.classList.remove('keylisten'); drawKeys(); window.__helpTxt?.(); }, true);
  const openKeys = () => { drawKeys(); $('keysPanel').classList.remove('hidden'); };
  for (const b of document.querySelectorAll('.keysBtn')) b.onclick = openKeys;
  $('keysDone').onclick = () => { listening = null; document.body.classList.remove('keylisten'); $('keysPanel').classList.add('hidden'); };
  $('keysReset').onclick = () => { resetKeys(); drawKeys(); window.__helpTxt?.(); };
  for (const b of document.querySelectorAll('.layBtn')) b.onclick = () => {
    startSandbox(); $('sbBack').classList.add('hidden');
    startEdit(() => { document.body.classList.remove('soccer'); stopSandbox(true); });
    const view = document.createElement('button'); view.className = 'btn small grey'; view.textContent = '⚽ Fußball-Tasten zeigen';
    view.onclick = () => { const on = document.body.classList.toggle('soccer'); view.textContent = on ? '🏁 Renn-Tasten zeigen' : '⚽ Fußball-Tasten zeigen'; applyLayout(); };
    $('layBar').insertBefore(view, $('layReset'));
  };
  const showLobby = () => { lobby.classList.remove('hidden'); $('joinBox').classList.toggle('hidden', joined); $('waitBox').classList.toggle('hidden', !joined); };
  drawSwatches(); drawKinds();

  const net = createNet(m => {
    switch (m.t) {
      case 'welcome':
        state.myId = m.id; colors = m.colors; courses = m.courses; joined = true; pendingJoin = false; clearTimeout(joinTimer); $('joinErr').textContent = ''; if (!colors.includes(myColor)) myColor = colors[0];
        drawSwatches(); $('nameIn2').value = $('nameIn').value; showLobby(); break;
      case 'lobby': lobbyMsg = m; state.timeOfDay = m.settings?.timeOfDay || 'day'; state.weather = m.settings?.weather || 'clear'; drawLobby(); warm(m.settings); break;
      case 'start': onStart(m); break;
      case 's': state.session?.onState(m); break;
      case 'reset': state.session?.reset(m.x, m.y, m.h); break;
      case 'fx': case 'ev': if (state.session?.onEvent && !state.sandbox) state.session.onEvent(m); else if (m.k === 'msg') onFx(m); break;
      case 'results': onResults(m); break;
      case 'tolobby': toLobby(); break;
      case 'pinfo': state.session?.setInfo?.(m.p); if (m.p.id === state.myId && m.p.name) { $('nameIn').value = $('nameIn2').value = m.p.name; localStorage.setItem('ur-name', m.p.name); } break;
      case 'kicked': joined = false; token = Math.random().toString(36).slice(2) + Date.now().toString(36); sessionStorage.setItem('ur-token', token); $('joinErr').textContent = 'Du wurdest von der Lehrkraft entfernt.'; toLobby(); break;
      case 'error': $('joinErr').textContent = m.msg; break;
      case 'swapreq': {
        const box = $('swapBox'); box.querySelector('p').textContent = `${m.name} (Team ${({ r: 'Rot', b: 'Blau', g: 'Grün', y: 'Gelb', v: 'Lila', o: 'Orange', t: 'Türkis', p: 'Pink', n: 'Braun', s: 'Grau' })[m.team] || ''}) möchte mit dir das Team tauschen.`; box.classList.remove('hidden');
        const ans = ok => { box.classList.add('hidden'); net.send({ t: 'swapans', from: m.from, ok }); };
        $('swapYes').onclick = () => ans(true); $('swapNo').onclick = () => ans(false); break;
      }
    }
  }, st => {
    $('conn').classList.toggle('hidden', st !== 'reconnecting');
    if (st === 'waking') {
      $('joinErr').textContent = 'Server wacht auf (kostenloser Server, ca. 30–60 s) …';
    }
    if (st === 'open') { $('joinBtn').disabled = false; $('joinBtn').textContent = 'Los geht’s!'; if (joined || pendingJoin) sendJoin(); if (!pendingJoin) $('joinErr').textContent = ''; }
    if (st === 'failed') {
      $('joinBtn').disabled = false; $('joinBtn').textContent = 'Erneut versuchen';
      $('joinErr').innerHTML = 'Der Spielserver ist nicht erreichbar (evtl. startet er gerade – kurz warten und Seite neu laden). <a href="?solo" style="color:#ffd54f">Alleine fahren</a>';
    }
  });
  const sendJoin = () => net.send({ t: 'join', name: $('nameIn').value.trim() || 'Fahrer', color: myColor, kind: myKind, token, say: $('sayIn').value.trim() });
  $('joinBtn').addEventListener('click', () => { if (document.body.classList.contains('c-tilt')) askTiltPermission(); });
  $('joinBtn').onclick = () => {
    const n = $('nameIn').value.trim(); if (!n) { $('joinErr').textContent = 'Bitte einen Namen eingeben.'; return; } localStorage.setItem('ur-name', n);
    pendingJoin = true; $('joinErr').textContent = net.open ? 'Trete bei …' : 'Verbinde mit dem Server …';
    if (net.open) sendJoin(); else net.reconnect();
    clearTimeout(joinTimer); joinTimer = setTimeout(() => {          // keine Antwort: Verbindung hängt vermutlich -> neu verbinden, Beitritt folgt automatisch
      if (joined) return; $('joinErr').textContent = 'Keine Antwort – verbinde neu …'; net.reconnect();
      joinTimer = setTimeout(() => { if (!joined) $('joinErr').innerHTML = 'Beitritt klappt gerade nicht. Bitte WLAN prüfen und die Seite neu laden. <a href="?solo" style="color:#ffd54f">Alleine fahren</a>'; }, 8000);
    }, 5000);
  };
  $('nameIn').onkeydown = e => { if (e.key === 'Enter') $('joinBtn').click(); };
  $('nameIn2').onchange = () => { const n = $('nameIn2').value.trim(); if (n) { localStorage.setItem('ur-name', n); net.send({ t: 'profile', name: n }); } };

  function onStart(m) {
    if (state.session && state.session.raceNo === m.no) return;           // erneute Verbindung während des Rennens
    state.podium?.stop(); state.podium = null;
    if (document.body.classList.contains('layoutedit')) stopEdit();      // Rennen startet, während das Kind Knöpfe verschiebt: Editor schließen (sonst reagiert die Steuerung nicht)
    document.getElementById('keysDone')?.onclick?.();                   // Tasten-Menü ebenso schließen
    const mode = m.mode || 'race';
    let course; try { course = mode === 'race' ? courseById(m.course, m.obstacles || 'mittel') : arenaById(mode); } catch (e) { return fail('Strecke konnte nicht gebaut werden: ' + e.message); }
    course.itemLevel = m.items || 'mittel';
    state.courseId = mode === 'race' ? m.course : null;
    state.courseRec = state.courseId ? (loadRecords()[state.courseId]?.bestLap ?? null) : null;
    if (m.sig !== `${course.gates.length}:${Math.round(course.route.length)}:${course.barriers.length}:${placeBoxes(course, course.world, course.itemLevel).length}`) return fail('Die Kartendaten dieses Geräts passen nicht zum Server. Bitte Seite neu laden (Karte: ' + state.source + ').');
    setupGame(course); state.renderer.setTheme?.(m.timeOfDay || 'day'); state.renderer.setWeather?.(m.weather || 'clear'); lobby.classList.add('hidden'); state.readInput.reset?.();
    stopSandbox(false);
    state.session = new NetSession(state.world, course, state.myId, m.players, m.countdown, m.laps, o => net.send(o), mode, { speed: m.speed, collide: m.collide });
    document.body.classList.toggle('soccer', mode === 'soccer'); document.body.classList.toggle('arena', mode !== 'race');
    state.session.raceNo = m.no; state.session.onFx = onFx; document.body.classList.remove('done'); document.body.classList.add('ingame'); lastItem = null; Object.assign(snd, { cd: null, ph: null, lap: 0, fin: false, hits: 0 });
    window.__game = { world: state.world, course, session: state.session };
    startLoop();
  }
  function onResults(m) {
    audio.stopDrive();
    state.podium?.stop();
    state.podium = showPodium($('podium'), m, state.myId, '<p class="muted" style="text-align:center">Die Lehrkraft startet die nächste Runde.</p>', () => audio.reveal());
  }
  function toLobby() {
    audio.stopDrive();
    stopSandbox(false);
    state.podium?.stop(); state.podium = null; state.session = null; state.readInput.reset?.(); document.body.classList.remove('ingame', 'done', 'soccer', 'arena'); $('board').classList.add('hidden'); boardKey = ''; setHTML($('hud'), ''); setText($('center'), ''); $('street').classList.add('hidden'); tickGame._nm = '';
    $('help').classList.add('hidden'); showLobby();
  }
}
boot().catch(e => { console.error(e); fail('Fehler beim Start:\n' + e.message); });
