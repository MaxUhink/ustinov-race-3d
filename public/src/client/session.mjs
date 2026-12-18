// Spiel-Sitzungen: LocalSession (Einzelspieler, ?solo) und NetSession (Mehrspieler) mit derselben Schnittstelle für main.mjs.
import { Race } from '../shared/sim.mjs';
import { BotDriver, BOT_PROFILES, BOT_MAX, separateCars } from '../shared/bot.mjs';
import { distPointSeg } from '../shared/geometry.mjs';

// Hüpf-Animation bei Treffer/Sprung: liefert { f: 0..1 (Fortschritt), big, jump } oder null. Gilt für das eigene Auto (stunT/airT) und für andere (Flags vom Server).
export function hopOf(c) {
  if (c.stunT > 0) { const d = c.stunD || 1; return { f: Math.max(0, Math.min(1, 1 - c.stunT / d)), big: c.stunK === 'rocket' }; }
  if (c.airT > 0) return { f: Math.max(0, Math.min(1, 1 - c.airT / 0.8)), jump: true };
  if (c.flags & 1) return { f: Math.max(0, Math.min(1, (performance.now() - (c.stunAt || 0)) / 1000)), big: !!(c.flags & 32) };
  if (c.flags & 64) return { f: Math.max(0, Math.min(1, (performance.now() - (c.airAt || 0)) / 800)), jump: true };
  return null;
}

// Boost: spürbarer Schub nach vorn beim Zünden (auch wenn man schon Höchsttempo fährt)
const kick = me => { const f = 6; me.vx += Math.cos(me.heading) * f; me.vy += Math.sin(me.heading) * f; };

export class LocalSession {
  constructor(world, course, localId = 'local', opts = {}) {
    this.localId = localId; this.course = course; this.race = new Race(world, course);
    this.acc = 0; this.DT = 1 / 60;
    const botCount = Math.max(0, Math.min(BOT_MAX, opts.bots | 0));
    this.bots = [];
    this.info = new Map();
    for (let i = 0; i < botCount; i++) {
      const prof = BOT_PROFILES[i % BOT_PROFILES.length];
      const id = 'bot' + i;
      const car = this.race.addCar(id, i);
      Object.assign(car, { name: prof.name, color: prof.color, kind: prof.kind, isBot: true, item: null, ramT: 0, flags: 0 });
      this.bots.push({ id, car, driver: new BotDriver(course, prof, i), prof });
      this.info.set(id, { id, name: prof.name, color: prof.color, kind: prof.kind });
    }
    const meCar = this.race.addCar(localId, botCount);
    const meProf = opts.me || {};
    Object.assign(meCar, { name: meProf.name || 'Du', color: meProf.color || '#1e88e5', kind: meProf.kind || 'auto', item: null, ramT: 0, flags: 0 });
    this.info.set(localId, { id: localId, name: meCar.name, color: meCar.color, kind: meCar.kind });
    this.onFx = null;
    if (botCount > 0) {
      this.boxes = placeBoxes(course, world, opts.items || 'mittel');
      this.takenAt = new Map(); this.taken = new Set(); this.soon = new Set();
      this.bnObjs = []; this.bananas = []; this.rkObjs = []; this.rockets = [];
      this.item = null; this.useLock = 0; this.openB = []; this.openSet = new Set();
      this.ramCd = new Map(); this.uid = 1;
      this.total = botCount + 1; this.rank = botCount + 1; this.order = [];
    }
  }
  get me() { return this.race.cars.get(this.localId); }
  _standings() {
    const gs = this.race.course.gates, cars = [...this.race.cars.values()];
    return cars.sort((a, b) => {
      if (a.finished && b.finished) return a.finished.place - b.finished.place;
      if (a.finished) return -1;
      if (b.finished) return 1;
      const ga = gs[a.next], gb = gs[b.next];
      const ka = (a.lap * gs.length + (a.next === 0 ? gs.length : a.next)) * 1000 - Math.hypot(a.x - ga.x, a.y - ga.y) / 10;
      const kb = (b.lap * gs.length + (b.next === 0 ? gs.length : b.next)) * 1000 - Math.hypot(b.x - gb.x, b.y - gb.y) / 10;
      return kb - ka;
    });
  }
  _pickups(c, order) {
    if (c.finished) return;
    const t = this.race.time;
    for (const b of this.boxes) {
      if ((this.takenAt.get(b.id) ?? 0) > t) continue;
      if (b.type === 'catchup') continue;
      if (c.isBot && b.type === 'eclipse') continue;
      if (c.item && c.item === b.type) continue;
      if (Math.hypot(b.x - c.x, b.y - c.y) < ITEM.boxRadius) {
        this.takenAt.set(b.id, t + (b.type === 'eclipse' ? ITEM.eclipseRespawn : ITEM.respawn));
        let item = b.type;
        if (item === 'random') {
          const act = order.filter(q => !q.finished), idx = act.indexOf(c);
          item = rollRandom(act.length > 1 && idx >= 0 ? idx / (act.length - 1) : 0.5);
        }
        const old = c.item; c.item = item;
        if (c === this.me) {
          this.item = item;
          this.onFx?.({ t: 'ev', k: 'pick', item, surprise: b.type === 'random' || undefined, replaced: old || undefined });
        }
        break;
      }
    }
  }
  _useItem(car, order) {
    const type = car?.item;
    if (!type || car.finished || this.race.phase !== 'running') return;
    const t = this.race.time;
    if (type === 'boost') { car.boostT = ITEM.boostTime; kick(car); if (car === this.me) this.onFx?.({ t: 'fx', k: 'boost', d: ITEM.boostTime }); }
    else if (type === 'star') { car.starT = ITEM.starTime; if (car === this.me) this.onFx?.({ t: 'fx', k: 'star', d: ITEM.starTime }); }
    else if (type === 'ram') { car.ramT = ITEM.ramTime; if (car === this.me) this.onFx?.({ t: 'fx', k: 'ram', d: ITEM.ramTime }); }
    else if (type === 'banana') {
      this.bnObjs.push({ id: this.uid++, x: car.x - Math.cos(car.heading) * 3.4, y: car.y - Math.sin(car.heading) * 3.4, owner: car.id, born: t });
      if (this.bnObjs.length > 40) this.bnObjs.shift();
    } else if (type === 'eclipse') {
      if (car === this.me) this.onFx?.({ t: 'fx', k: 'eclipse', d: ITEM.eclipseTime, demo: true });
    } else if (type === 'rocket' || type === 'hunt') {
      let target = null;
      for (let j = order.indexOf(car) - 1; j >= 0; j--) if (!order[j].finished) { target = order[j]; break; }
      if (!target) { if (car === this.me) this.onFx?.({ t: 'ev', k: 'notarget' }); return; }
      this.rkObjs.push({ id: this.uid++, x: car.x + Math.cos(car.heading) * 3, y: car.y + Math.sin(car.heading) * 3, h: car.heading, owner: car.id, target: target.id, born: t });
    }
    car.item = null;
    if (car === this.me) this.item = null;
  }
  useItem() {
    if (!this.item || performance.now() < (this.useLock || 0) || this.race.phase !== 'running') return;
    this.useLock = performance.now() + 350;
    this._useItem(this.me, this._standings());
  }
  update(frameDt, input) {
    this.acc = Math.min(this.acc + frameDt, 0.25);
    if (!this.bots.length) {
      while (this.acc >= this.DT) { this.race.setInput(this.localId, input); this.race.step(this.DT); this.acc -= this.DT; }
      return;
    }
    while (this.acc >= this.DT) {
      const dt = this.DT, running = this.race.phase === 'running', t = this.race.time;
      const order = this._standings();
      this.order = order.map(c => ({ id: c.id, fin: !!c.finished }));
      this.rank = order.indexOf(this.me) + 1;
      this.total = order.length;
      for (const c of order) { c.bal = 1; if (c.ramT > 0) c.ramT = Math.max(0, c.ramT - dt); }
      if (running && t > 15) {
        const act = order.filter(c => !c.finished), n = act.length;
        if (n >= 2) {
          const slow = Math.min(3, Math.floor(n / 2)), fast = Math.min(Math.max(1, Math.round(n * 0.2)), n - slow);
          act.forEach((c, i) => { if (i < slow) c.bal = 0.9; else if (i >= n - fast) c.bal = 1.3; });
        }
      }
      if (running) {
        this.race.setInput(this.localId, input);
        for (const b of this.bots) {
          const inp = b.driver.steer(b.car, dt, order, this.boxes, this.taken, !!b.car.item);
          if (b.driver.needRespawn) { b.driver.needRespawn = false; this.race.respawn(b.id); }
          this.race.setInput(b.id, inp);
        }
      }
      this.race.step(dt);
      if (this.me.touched !== undefined) this.me.touched = undefined;
      if (running) {
        const tNow = this.race.time;
        this.taken = new Set([...this.takenAt].filter(([, until]) => until > tNow).map(([id]) => id));
        this.soon = new Set([...this.takenAt].filter(([, until]) => until > tNow && until - tNow <= ITEM.preview).map(([id]) => id));
        separateCars([...this.race.cars.values()], {
          collide: true, time: tNow, ramCooldowns: this.ramCd,
          onRam: (att, vic) => {
            if (att === this.me) this.onFx?.({ t: 'ev', k: 'ramHit', who: vic.name });
            else if (vic === this.me) this.onFx?.({ t: 'ev', k: 'rammed', by: att.name });
          }
        });
        for (const c of order) this._pickups(c, order);
        for (const b of this.bots) {
          const idx = order.indexOf(b.car), rank = idx + 1;
          let hasAhead = false;
          for (let j = idx - 1; j >= 0; j--) if (!order[j].finished) { hasAhead = true; break; }
          if (b.driver.decideItem(b.car.item, b.car, rank, order.length, dt, hasAhead)) this._useItem(b.car, order);
        }
        for (let i = this.bnObjs.length - 1; i >= 0; i--) {
          const b = this.bnObjs[i];
          if (tNow - b.born > ITEM.bananaLife) { this.bnObjs.splice(i, 1); continue; }
          for (const q of order) {
            if (q.finished || (q.id === b.owner && tNow - b.born < ITEM.bananaArm)) continue;
            const ax = q.bsx ?? q.x, ay = q.bsy ?? q.y;
            if (distPointSeg(b.x, b.y, ax, ay, q.x, q.y, null) > ITEM.bananaRadius) continue;
            this.bnObjs.splice(i, 1);
            if (q.starT > 0 || q.stunT > 0) break;
            q.stunT = q.stunD = ITEM.bananaSpin; q.stunK = 'banana';
            const ownerName = this.race.cars.get(b.owner)?.name || '?';
            if (q === this.me) this.onFx?.({ t: 'fx', k: 'stun', d: ITEM.bananaSpin, by: q.id === b.owner ? 'deine eigene Banane' : ownerName, banana: true, kind: 'banana' });
            else if (b.owner === this.localId) this.onFx?.({ t: 'ev', k: 'hit', who: q.name, banana: true });
            break;
          }
        }
        for (const q of order) { q.bsx = q.x; q.bsy = q.y; }
        this.bananas = this.bnObjs.map(b => [b.x, b.y]);
        for (let i = this.rkObjs.length - 1; i >= 0; i--) {
          const r = this.rkObjs[i], tc = this.race.cars.get(r.target);
          if (!tc || tc.finished || tNow - r.born > ITEM.rocketLife) { this.rkObjs.splice(i, 1); continue; }
          const dx = tc.x - r.x, dy = tc.y - r.y, d = Math.hypot(dx, dy);
          if (d < ITEM.hitRadius) {
            if (tc.starT > 0) {
              if (tc === this.me) this.onFx?.({ t: 'ev', k: 'blocked' });
              else if (r.owner === this.localId) this.onFx?.({ t: 'ev', k: 'blockedBy', who: tc.name });
            } else if (!(tc.stunT > 0)) {
              tc.stunT = tc.stunD = ITEM.stunTime; tc.stunK = 'rocket';
              const ownerName = this.race.cars.get(r.owner)?.name || '?';
              if (tc === this.me) this.onFx?.({ t: 'fx', k: 'stun', d: ITEM.stunTime, by: ownerName, kind: 'rocket' });
              else if (r.owner === this.localId) this.onFx?.({ t: 'ev', k: 'hit', who: tc.name });
            }
            this.rkObjs.splice(i, 1); continue;
          }
          r.h = Math.atan2(dy, dx); const st = Math.min(d, ITEM.rocketSpeed * dt); r.x += dx / d * st; r.y += dy / d * st;
        }
        this.rockets = this.rkObjs.map(r => [r.x, r.y, r.h]);
      }
      for (const c of this.race.cars.values()) {
        c.flags = (c.stunT > 0 ? 1 : 0) | (c.boostT > 0 ? 2 : 0) | (c.finished ? 4 : 0) | (c.ramT > 0 ? 8 : 0) | (c.starT > 0 ? 16 : 0) | (c.stunT > 0 && c.stunK === 'rocket' ? 32 : 0);
      }
      this.item = this.me.item || null;
      this.acc -= dt;
    }
  }
  results() {
    const r2 = v => Math.round(v * 100) / 100;
    const list = this._standings().map((c, i) => ({
      id: c.id, name: c.name || (c === this.me ? 'Du' : c.id), color: c.color || '#1e88e5', kind: c.kind || 'auto',
      place: i + 1, finished: !!c.finished, time: c.finished ? r2(c.finished.time) : null,
      best: c.best == null ? null : r2(c.best), lap: c.lap, isBot: c.isBot || undefined
    }));
    const withBest = list.filter(e => e.best !== null).sort((a, b) => a.best - b.best);
    const fastest = withBest.length ? { id: withBest[0].id, name: withBest[0].name, color: withBest[0].color, time: withBest[0].best } : null;
    return { t: 'results', laps: this.race.laps, course: this.course?.id || 'lang', list, fastest, total: [], raceCount: 0 };
  }
  respawn() { this.race.respawn(this.localId); }
}

// ---------------------------------------------------------------------------------------------------------------
// Mehrspieler-Sitzung. Das eigene Auto wird lokal simuliert (direkte Steuerung, keine Verzögerung), die Position geht ~20x/s an den
// Server. Der Server zählt Checkpoints/Runden/Platzierung und liefert die Positionen der anderen (werden hier weich nachgeführt).
import { stepCar, createCar, NO_INPUT } from '../shared/sim.mjs';
import { CAR } from '../shared/config.mjs';
import { placeBoxes, ITEM, rollRandom } from '../shared/items.mjs';
import { arenaBoxes, dummyPose } from '../shared/arena.mjs';
import { ITEM_KEYS } from '../shared/items.mjs';

export class NetSession {
  constructor(world, course, localId, players, countdown, laps, send, mode = 'race', opts = {}) {
    this.mode = mode; this.collide = opts.collide !== false; this.hunt = 0; this.cu = false; this.balls = []; this.score = null; this.srk = [];
    this.world = world; this.course = course; this.localId = localId; this.send = send; this.DT = 1 / 60; this.acc = 0; this.sendAcc = 0; this.tp = false;
    this.race = { world, course, cars: new Map(), phase: 'countdown', countdown, time: 0, laps };
    this.rank = null; this.total = players.length; this.info = new Map();
    for (const p of players) {
      const car = createCar(p.id, p.pose || course.spawn(p.slot)); car.name = p.name; car.color = p.color; car.kind = p.kind; car.team = p.team; this.race.cars.set(p.id, car); this.info.set(p.id, p);
    }
    this.me = this.race.cars.get(localId); this.me.sp = (opts.speed || 100) / 100; this.p0 = { x: this.me.x, y: this.me.y, heading: this.me.heading }; this.mark = performance.now(); this.base = { countdown, time: 0 };
    this.me.tx = this.me.x; this.me.ty = this.me.y;
    this.boxes = placeBoxes(course, world, course.itemLevel || 'mittel'); this.taken = new Set(); this.soon = new Set(); this.bananas = []; this.rockets = []; this.item = null; this.useLock = 0; this.onFx = null; this.openB = []; this.openSet = new Set(); this.limit = null;
  }
  update(frameDt, input) {
    const r = this.race, now = performance.now(), el = (now - this.mark) / 1000;
    if (r.phase === 'countdown') r.countdown = Math.max(0, this.base.countdown - el); else r.time = this.base.time + el;
    const running = r.phase === 'running';
    this.acc = Math.min(this.acc + frameDt, 0.25);
    this.world.clock = running ? r.time : 0;      // Orte (Kinder, Zebrastreifen) wirken nur mit laufender Rennuhr
    const kh = this.me.kidHits || 0, pk = Object.keys(this.me.pugT || {}).length;
    const frozen = !!this.me.benched;            // Staffel: wartet aufs eigene Teilstück – das eigene Auto steht und ist unsichtbar
    if (frozen) { this.me.vx = this.me.vy = this.me.speed = 0; this.acc = 0; }
    while (this.acc >= this.DT) { stepCar(this.me, running ? input : NO_INPUT, this.DT, this.world); this.acc -= this.DT; }
    if ((this.me.kidHits || 0) > kh) this.onFx?.({ t: 'fx', k: 'ped' });
    if (Object.keys(this.me.pugT || {}).length > pk) this.onFx?.({ t: 'fx', k: 'pug' });
    if (this.me.touched !== undefined) {         // Absperrung berührt -> Server öffnet sie 3 s für alle anderen
      const i = this.me.touched; this.me.touched = undefined;
      if (running && !this.me.finished && !this.openSet.has(i) && !(this.touchLock?.[i] > now)) { (this.touchLock ||= {})[i] = now + 3500; this.send({ t: 'bh', i }); }
    }
    if (this.me.ramT > 0) this.me.ramT -= frameDt;
    if (this.bumpT > 0) this.bumpT -= frameDt;
    if (this.me.starT > 0 && !running) this.me.starT = 0;
    const immune = this.me.ramT > 0 || this.me.starT > 0 || this.me.airT > 0;      // Rammbock/Stern/Sprung: man selbst wird nicht weggeschoben
    if ((this.bumpT > 0 || this.collide || this.mode === 'soccer') && running && !this.me.finished && !immune && !frozen) this.bump();   // Autos sind fest (weich): sie prallen leicht voneinander ab
    // (Rammbock-Stöße kommen jetzt vom Server: Event 'push')
    if (running && !this.me.finished && !frozen) this.pushOthers(frameDt);
    for (const c of r.cars.values()) {          // andere Autos: zum letzten bekannten Stand (+ gedämpfte Bewegung) hinziehen
      if (c === this.me || c.tx === undefined) continue;
      const rawAge = Math.max(0, (now - c.tAt) / 1000);
      const age = Math.min(rawAge, 0.16), damp = rawAge > 0.16 ? Math.exp(-(rawAge - 0.16) * 6) : 1;
      const k = 1 - Math.exp(-frameDt * 12);
      c.x += (c.tx + c.vx * age * damp + (c.ox || 0) - c.x) * k;
      c.y += (c.ty + c.vy * age * damp + (c.oy || 0) - c.y) * k;
      let d = c.th - c.heading; d = Math.atan2(Math.sin(d), Math.cos(d)); c.heading += d * k;
      c.speed = Math.hypot(c.vx, c.vy);
      if (c.brakeT > 0) c.brakeT -= frameDt;
      c.braking = c.brakeT > 0;
      const targetSteer = c.speed > 1 && frameDt > 0 ? Math.max(-1, Math.min(1, d / (frameDt * 3.5))) : 0;
      c.steer = (c.steer || 0) + (targetSteer - (c.steer || 0)) * k;
      c.spin = (c.flags & 1) ? (c.spin || 0) + 14 * frameDt : 0;
    }
    this.sendAcc += frameDt;
    const m = this.me, moving = Math.hypot(m.vx, m.vy) > 0.15 || this.tp;
    if (this.sendAcc >= (moving ? 1 / 15 : 1 / 3)) {
      this.sendAcc = 0;
      if (running && !frozen) this.send({ t: 'p', x: +m.x.toFixed(2), y: +m.y.toFixed(2), h: +m.heading.toFixed(3), vx: +m.vx.toFixed(2), vy: +m.vy.toFixed(2), tp: this.tp ? 1 : undefined });
      this.tp = false;
    }
  }
  onState(m) {          // {ph, cd, time, cars:[[id,x,y,h,vx,vy]...], me:{...}}
    const r = this.race, was = r.phase; r.phase = m.ph; this.mark = performance.now(); this.base = { countdown: m.cd, time: m.time };
    if (m.ph === 'running' && was !== 'running') r.time = m.time;
    this.total = m.n || this.total;
    for (const a of m.cars || []) {
      if (a[0] === this.localId) continue;
      let c = r.cars.get(a[0]);
      if (!c) { const p = this.info.get(a[0]) || { name: '?', color: '#999' }; c = createCar(a[0], { x: a[1], y: a[2], heading: a[3] }); c.name = p.name; c.color = p.color; c.kind = p.kind; r.cars.set(a[0], c); }
      const was = c.flags | 0; c.tx = a[1]; c.ty = a[2]; c.th = a[3]; c.vx = a[4]; c.vy = a[5]; c.flags = a[6] | 0; c.tAt = performance.now();
      const sp = Math.hypot(c.vx, c.vy);
      if (c._lastSp > 4 && sp < c._lastSp - 0.6) c.brakeT = 0.25;
      c._lastSp = sp;
      if ((c.flags & 1) && !(was & 1)) c.stunAt = c.tAt; if ((c.flags & 64) && !(was & 64)) c.airAt = c.tAt;
      if (Math.hypot(c.tx - c.x, c.ty - c.y) > 25) { c.x = c.tx; c.y = c.ty; c.heading = c.th; }
    }
    this.order = (m.cars || []).filter(a => !(a[6] & 128)).map(a => ({ id: a[0], fin: !!(a[6] & 4) }));
    this.taken = new Set(m.bx || []); this.soon = new Set(m.bs || []); this.bananas = m.bn || []; this.rockets = m.rk || [];
    this.openB = m.ob || []; this.openSet = new Set(this.openB.map(o => o[0]));
    this.me.open = new Set(this.openB.filter(o => o[1] !== this.localId).map(o => o[0]));    // eigene Berührung öffnet nicht für einen selbst
    this.limit = m.lim ?? null; this.hunt = m.hu || 0;
    if (m.balls) {          // Fußball: Bälle (frei: weich nachführen; getragen: vor dem Träger)
      const old = new Map(this.balls.map(b => [b.id, b]));
      this.balls = m.balls.map(a => { const o = old.get(a[0]) || { x: a[1], y: a[2] }; return Object.assign(o, { id: a[0], tx: a[1], ty: a[2], vx: a[3], vy: a[4], carrier: a[5] || null, tAt: performance.now() }); });
      this.score = m.score; this.ng = m.ng || 0; this.left = m.left; this.golden = m.golden; this.pause = m.pause; this.srk = m.srk || [];
    }
    if (m.me) {
      const me = this.me; this.rank = m.me.rank; this.item = m.me.item || null; this.relay = m.me.rl || null; me.benched = !!this.relay?.bench;
      this.cu = !!m.me.cu; me.bal = m.me.bal || 1; this.ch = m.me.ch || null; this.carry = !!m.me.carry; me.lap = m.me.lap; me.next = m.me.next; me.finished = m.me.fin; me.best = m.me.best; me.lapTimes = m.me.laps; me.lapStart = m.me.lapStart;
    }
  }
  useItem() {
    if (!this.item || performance.now() < this.useLock || this.race.phase !== 'running') return;
    this.useLock = performance.now() + 350; this.send({ t: 'use' });
    if (this.item === 'boost') { this.me.boostT = ITEM.boostTime; kick(this.me); this.boostAt = performance.now(); }   // sofort zünden, nicht erst auf den Server warten
    if (this.item === 'star') this.me.starT = ITEM.starTime;
  }
  onEvent(m) {        // einmalige Meldungen vom Server: {t:'fx'|'ev', k, ...}
    const me = this.me;
    if (m.t === 'ev' && m.k === 'pick') this.item = m.item;
    if (m.t === 'fx') {
      if (m.k === 'boost') { me.boostT = m.d; if (performance.now() - (this.boostAt || 0) > 1500) kick(me); }
      else if (m.k === 'stun') { me.stunT = m.d; me.stunD = m.d; me.stunK = m.kind || (m.banana ? 'banana' : 'rocket'); }
      else if (m.k === 'push') { me.vx += m.nx * m.j; me.vy += m.ny * m.j; if (m.stun) { me.stunT = Math.max(me.stunT || 0, m.stun); me.stunD = me.stunT; me.stunK = 'kid'; } return this.onFx?.({ t: 'ev', k: 'rammed', by: m.by, soccer: m.soccer }); }
      else if (m.k === 'jump') me.airT = m.d;
      else if (m.k === 'mass') { me.mul = m.mul; me.mulT = m.d; }
      else if (m.k === 'bump') this.bumpT = m.d;
      else if (m.k === 'ram' || m.k === 'shield') me.ramT = m.d;
      else if (m.k === 'star') me.starT = m.d;
    }
    this.onFx && this.onFx(m);
  }
  // Berührung zweier Autos: je Auto drei Kreise entlang der Längsachse (wie bei Wänden). Liefert Richtung von c zu mir und Eindringtiefe.
  contact(me, c, extra = 0.25) {
    const fa = Math.cos(me.heading), ga = Math.sin(me.heading), fb = Math.cos(c.heading), gb = Math.sin(c.heading), R = 2 * CAR.circleR + extra;
    let best = null;
    for (const oa of CAR.circleOffsets) for (const ob of CAR.circleOffsets) {
      const dx = me.x + fa * oa - (c.x + fb * ob), dy = me.y + ga * oa - (c.y + gb * ob), d = Math.hypot(dx, dy);
      if (d < R && (!best || d < best.d)) best = { d, dx, dy };
    }
    if (!best) return null;
    let { d, dx, dy } = best; if (d < 0.01) { dx = me.x - c.x; dy = me.y - c.y; d = Math.hypot(dx, dy) || 1; if (d < 0.01) { dx = -Math.sin(me.heading); dy = Math.cos(me.heading); d = 1; } }
    return { nx: dx / d, ny: dy / d, pen: R - best.d };
  }
  bump() {              // Lehrer-Effekt Rempeln: das eigene Fahrzeug prallt von anderen ab (jeder Browser rechnet für sein Fahrzeug)
    const me = this.me, soccer = !(this.bumpT > 0);                                  // weich = normales Berühren; Lehrer-Effekt 'Rempeln' = kräftig
    for (const c of this.race.cars.values()) {
      if (c === me || c.finished || c.tx === undefined || (c.flags & (16 | 64 | 128))) continue;
      if (this.mode === 'soccer' && c.team === me.team) continue;          // im eigenen Team berührt man sich nicht
      const h = this.contact(me, c); if (!h) continue;
      me.x += h.nx * h.pen; me.y += h.ny * h.pen;
      const rel = (me.vx - (c.vx || 0)) * h.nx + (me.vy - (c.vy || 0)) * h.ny;     // < 0: aufeinander zu
      const kick = soccer ? 0.8 : 3;
      const j = (rel < 0 ? -rel * (soccer ? 0.7 : 1.1) : 0) + kick; me.vx += h.nx * j; me.vy += h.ny * j;
    }
  }
  pushOthers(dt) {      // Was ich bei anderen auslöse, sofort sichtbar machen (die echte Bewegung kommt ~0,2 s später vom anderen Gerät)
    const me = this.me, ram = me.ramT > 0, bump = this.bumpT > 0;
    for (const c of this.race.cars.values()) {
      if (c === me || c.tx === undefined) continue;
      if (c.ox) { const k = Math.exp(-dt * 3); c.ox *= k; c.oy *= k; if (Math.abs(c.ox) + Math.abs(c.oy) < 0.02) c.ox = c.oy = 0; }
      if ((!ram && !bump) || c.finished || (c.flags & (16 | 64 | 128)) || (this.mode === 'soccer' && c.team === me.team)) continue;
      const h = this.contact(c, me, ram ? 1.0 : 0.25); if (!h) continue;
      const f = ram ? 5 : 1.5; c.ox = (c.ox || 0) + h.nx * f; c.oy = (c.oy || 0) + h.ny * f;
      if (ram && (!c._hitT || performance.now() > c._hitT)) { c._hitT = performance.now() + 900; this.onFx?.({ t: 'ev', k: 'ramHit', who: c.name }); }
    }
  }
  setInfo(p) {          // Name/Farbe/Fahrzeug eines Spielers (neu beigetreten oder umbenannt)
    const old = this.info.get(p.id) || {}; const q = { ...old, ...p }; this.info.set(p.id, q);
    const c = this.race.cars.get(p.id); if (c) { c.name = q.name; c.color = q.color; c.kind = q.kind; }
  }
  removeCar(id) { if (id !== this.localId) this.race.cars.delete(id); }
  get viewCar() { if (!this.me.benched) return null; const c = this.race.cars.get(this.relay?.drv); return c && c !== this.me ? c : null; }   // Staffel: Kamera folgt dem eigenen Team
  reset(x, y, h, v = 0) { const m = this.me; m.benched = false; Object.assign(m, { x, y, heading: h, vx: Math.cos(h) * v, vy: Math.sin(h) * v, speed: v, steer: 0 }); }
  ballPos(b) {           // Darstellung eines Balls
    if (b.carrier) { const c = this.race.cars.get(b.carrier); if (c) return { x: c.x + Math.cos(c.heading) * 2.9, y: c.y + Math.sin(c.heading) * 2.9, carried: true }; }
    const age = Math.min((performance.now() - b.tAt) / 1000, 0.3), k = 0.25;
    b.x += (b.tx + b.vx * age - b.x) * k; b.y += (b.ty + b.vy * age - b.y) * k; return { x: b.x, y: b.y };
  }
  respawn() {
    if (this.course.arena) { if (this.mode === 'soccer') return; const m = this.me; Object.assign(m, { ...this.p0, vx: 0, vy: 0, speed: 0, steer: 0 }); this.tp = true; this.sendAcc = 1; return; }
    const gs = this.course.gates, m = this.me, g = gs[(m.next - 1 + gs.length) % gs.length];
    Object.assign(m, { x: g.x, y: g.y, heading: Math.atan2(g.ty, g.tx), vx: 0, vy: 0, speed: 0, steer: 0 }); this.tp = true; this.sendAcc = 1;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Übungsplatz in der Lobby: nur im eigenen Browser (kein Server). Items wirken hier lokal, Übungsautos sind die Ziele.
export class PracticeSession {
  constructor(world, course, me) {
    this.world = world; this.course = course; this.localId = 'me'; this.DT = 1 / 60; this.acc = 0; this.mode = 'sandbox';
    this.race = { world, course, cars: new Map(), phase: 'running', time: 0, laps: 0 };
    const car = createCar('me', course.spawn(3)); Object.assign(car, me); this.race.cars.set('me', car); this.me = car; this.p0 = course.spawn(3);
    this.dummies = [0, 1, 2].map(i => { const c = createCar('d' + i, dummyPose(i, 0)); c.name = 'Übungsauto ' + (i + 1); c.color = '#9e9e9e'; c.kind = 'auto'; c.tx = c.x; this.race.cars.set(c.id, c); return c; });
    this.boxes = arenaBoxes(ITEM_KEYS); this.takenAt = new Map(); this.taken = new Set(); this.soon = new Set(); this.bananas = []; this.bnObjs = []; this.rkObjs = []; this.rockets = []; this.item = null; this.onFx = null; this.info = new Map();
  }
  update(dt, input) {
    const r = this.race; r.time += dt; this.acc = Math.min(this.acc + dt, 0.25);
    while (this.acc >= this.DT) { stepCar(this.me, input, this.DT, this.world); this.acc -= this.DT; }
    if (this.me.ramT > 0) this.me.ramT -= dt;
    this.dummies.forEach((c, i) => { if (c.stunT > 0) { c.stunT -= dt; c.spin = (c.spin || 0) + 14 * dt; c.flags = 1; return; } c.spin = 0; c.flags = 0; Object.assign(c, dummyPose(i, r.time)); c.speed = Math.hypot(c.vx, c.vy); });
    this.taken = new Set([...this.takenAt].filter(([, t]) => t > r.time).map(([id]) => id));
    this.soon = new Set([...this.takenAt].filter(([, t]) => t > r.time && t - r.time <= ITEM.preview).map(([id]) => id));
    for (const b of this.boxes) if (!this.taken.has(b.id) && b.type !== this.item && Math.hypot(b.x - this.me.x, b.y - this.me.y) < ITEM.boxRadius) {
      this.takenAt.set(b.id, r.time + 2); const item = b.type === 'random' ? rollRandom(0.5) : b.type; this.item = item; this.onFx?.({ t: 'ev', k: 'pick', item, surprise: b.type === 'random' || undefined }); break;
    }
    for (let i = this.bnObjs.length - 1; i >= 0; i--) {         // Bananen: Übungsautos drehen sich, man selbst auch (eigene erst nach 0,8 s)
      const b = this.bnObjs[i];
      const hit = [...this.dummies, this.me].find(c => (c !== this.me || r.time - b.born > ITEM.bananaArm) && Math.hypot(c.x - b.x, c.y - b.y) < ITEM.bananaRadius);
      if (!hit && r.time - b.born < ITEM.bananaLife) continue;
      this.bnObjs.splice(i, 1);
      if (hit && !(hit.starT > 0)) { hit.stunT = hit.stunD = ITEM.bananaSpin; hit.stunK = 'banana'; if (hit === this.me) this.onFx?.({ t: 'fx', k: 'stun', d: 1, by: 'deine eigene Banane', banana: true }); else this.onFx?.({ t: 'ev', k: 'hit', who: hit.name, banana: true }); }
    }
    this.bananas = this.bnObjs.map(b => [b.x, b.y]);
    for (let i = this.rkObjs.length - 1; i >= 0; i--) {
      const k = this.rkObjs[i], d = Math.hypot(k.t.x - k.x, k.t.y - k.y);
      if (d < ITEM.hitRadius) { k.t.stunT = k.t.stunD = 1; k.t.stunK = 'rocket'; this.rkObjs.splice(i, 1); this.onFx?.({ t: 'ev', k: 'hit', who: k.t.name }); continue; }
      k.h = Math.atan2(k.t.y - k.y, k.t.x - k.x); const st = Math.min(d, ITEM.rocketSpeed * dt); k.x += Math.cos(k.h) * st; k.y += Math.sin(k.h) * st;
    }
    this.rkObjs = this.rkObjs.filter(k => r.time - k.born < ITEM.rocketLife);
    this.rockets = this.rkObjs.map(k => [k.x, k.y, k.h]);
    for (const c of this.dummies) if (this.me.ramT > 0 && Math.hypot(c.x - this.me.x, c.y - this.me.y) < 4) c.stunT = Math.max(c.stunT || 0, 0.6);   // Rammbock schubst Übungsautos
  }
  useItem() {
    const it = this.item; if (!it) return; this.item = null; const me = this.me, t = this.race.time;
    if (it === 'boost') { me.boostT = ITEM.boostTime; kick(me); this.onFx?.({ t: 'fx', k: 'boost', d: ITEM.boostTime }); }
    else if (it === 'ram') { me.ramT = ITEM.ramTime; this.onFx?.({ t: 'fx', k: 'ram', d: ITEM.ramTime }); }
    else if (it === 'star') { me.starT = ITEM.starTime; this.onFx?.({ t: 'fx', k: 'star', d: ITEM.starTime }); }
    else if (it === 'banana') this.bnObjs.push({ x: me.x - Math.cos(me.heading) * 3.4, y: me.y - Math.sin(me.heading) * 3.4, born: t });
    else if (it === 'eclipse') this.onFx?.({ t: 'fx', k: 'eclipse', d: ITEM.eclipseTime, demo: true });
    else if (it === 'rocket') { let best = null, bd = 1e9; for (const c of this.dummies) { const d = Math.hypot(c.x - me.x, c.y - me.y); if (d < bd) { bd = d; best = c; } } this.rkObjs.push({ x: me.x, y: me.y, h: me.heading, t: best, born: t }); }
  }
  respawn() { Object.assign(this.me, { ...this.p0, vx: 0, vy: 0, speed: 0, steer: 0 }); }
}
