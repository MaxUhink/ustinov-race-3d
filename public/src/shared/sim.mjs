// Spiel-Simulation: Arcade-Fahrphysik, Kollisionen, Rundenlogik.
// Deterministisch bei gleichem Input + dt. Der Client fährt damit sein eigenes Auto; Server und Client zählen Runden mit Race._progress.
import { PHYS, CAR, offroadMul } from './config.mjs';
import { polyDistance, segIntersect } from './geometry.mjs';
import { kidsAt, KID } from './places.mjs';

export const PUG_PASS = 3;     // Sekunden, die ein PUG-Logo nach der ersten Berührung durchfahrbar ist
export const NO_INPUT = Object.freeze({ throttle: 0, brake: 0, steer: 0, handbrake: false });

export function createCar(id, pose) {
  return {
    id, x: pose.x, y: pose.y, heading: pose.heading, vx: 0, vy: 0, speed: 0, steer: 0,
    onRoad: true, slip: 0, hits: 0, lastHit: 0,
    next: 1, lap: 0, lapStart: 0, lapTimes: [], best: null, finished: null
  };
}

const _n = {};
function collide(car, world) {
  const fx = Math.cos(car.heading), fy = Math.sin(car.heading), r = CAR.circleR; let hit = false;
  for (let pass = 0; pass < 2; pass++) {
    for (const off of CAR.circleOffsets) {
      const cx = car.x + fx * off, cy = car.y + fy * off;
      world.queryObstacles(cx - r, cy - r, cx + r, cy + r, o => {
        if (cx < o.bb[0] - r || cx > o.bb[2] + r || cy < o.bb[1] - r || cy > o.bb[3] + r) return;
        if (o.kind === 'barrier' && car.open && car.open.has(o.bi)) return;      // von jemand anderem geöffnet: durchfahrbar
        if (o.kind === 'pug' && car.pugT && car.pugT[o.pi] > 0) return;           // PUG-Logo nach Berührung 3 s durchfahrbar
        const d = polyDistance(cx, cy, o.pts, _n);
        if (d >= r) return;
        if (o.kind === 'barrier') car.touched = o.bi;
        if (o.kind === 'pug') (car.pugT ||= {})[o.pi] = PUG_PASS;   // abprallen, danach 3 s durchfahrbar
        const pen = r - d;
        car.x += _n.nx * pen; car.y += _n.ny * pen;
        const vn = car.vx * _n.nx + car.vy * _n.ny;
        if (vn < 0) {
          car.vx -= (1 + PHYS.restitution) * vn * _n.nx; car.vy -= (1 + PHYS.restitution) * vn * _n.ny;
          hit = true;
          if (-vn > 3) { car.hits++; car.lastHit = -vn; }
        }
      });
    }
  }
  if (hit) { car.vx *= PHYS.wallFriction; car.vy *= PHYS.wallFriction; }   // Reibung an der Wand einmal pro Schritt (früher je Kontakt: klebte)
}

// Schulkinder auf der Fahrbahn: Berührung = kurze Betäubung (wie Sonnenfinsternis), Auto wird fast gestoppt
function kidCollide(car, spots, t) {
  const fx = Math.cos(car.heading), fy = Math.sin(car.heading), lim = KID.r + CAR.circleR;
  for (const s of spots) {
    if (Math.hypot(car.x - s.x, car.y - s.y) > s.hw + 9) continue;
    for (const k of kidsAt(s, t)) {
      if (!k.walking) continue;
      for (const off of CAR.circleOffsets) if (Math.hypot(car.x + fx * off - k.x, car.y + fy * off - k.y) < lim) {
        car.stunT = car.stunD = KID.stun; car.stunK = 'kid'; car.vx *= 0.25; car.vy *= 0.25; car.kidHits = (car.kidHits || 0) + 1; return;
      }
    }
  }
}

export function stepCar(car, input, dt, world) {
  const P = PHYS;
  if (car.pugT) for (const k in car.pugT) if ((car.pugT[k] -= dt) <= 0) delete car.pugT[k];
  const rd = world.roadDist ? world.roadDist(car.x, car.y, 60) : (world.onRoad(car.x, car.y) ? 0 : 99);
  car.onRoad = rd <= 0; car.surf = rd <= 0 ? 0 : rd <= P.sidewalk ? 1 : rd <= P.verge ? 2 : 3;   // 0 Straße, 1 Gehweg, 2 Grünstreifen, 3 Wiese
  car.offMul = offroadMul(rd);                          // stufenlos: je weiter von der Straße weg, desto langsamer (mind. 20 %)
  // Effekte: Boost (schneller + stärkere Beschleunigung), Betäubung (keine Steuerung, Auto dreht sich, bremst ab)
  const boost = car.boostT > 0; if (boost) car.boostT -= dt;
  const star = car.starT > 0; if (star) car.starT -= dt;           // Stern: 20 % schneller (Immunität regeln Server/Sitzung)
  const stunned = car.stunT > 0;
  if (stunned) { car.stunT -= dt; car.spin = (car.spin || 0) + 14 * dt; input = NO_INPUT; car.vx -= car.vx * 3 * dt; car.vy -= car.vy * 3 * dt; car.recT = 1; } else { car.spin = 0; if (car.recT > 0) car.recT -= dt; }   // danach 1 s lang kräftig anfahren (damit die Pause wirklich nur ca. 1 s kostet)
  if (car.airT > 0) car.airT -= dt;
  const mul = (car.mulT > 0 ? (car.mulT -= dt, car.mul || 1) : 1) * (car.bal || 1);   // Lehrer-Effekt × Ausgleich (Letzte schneller, Erste langsamer)      // Lehrer-Effekt: Tempo ×2 / ×0,5
  const clk = world.clock || 0, placesOn = clk > KID.startAfter;     // Orte wirken erst nach der Startphase
  let zone = 1; if (placesOn && world.zones) for (const z of world.zones) if (Math.hypot(car.x - z.x, car.y - z.y) < z.r) { zone = KID.zoneMul; break; }   // Zebrastreifen: automatisch langsamer
  const sp = car.sp || 1;                                  // Fahrzeugtempo der Lehrkraft (0,8 … 1,2)
  const maxv = P.maxSpeed * sp * car.offMul * (boost ? 1.45 : 1) * (star ? 1.2 : 1) * mul * zone;
  let fx = Math.cos(car.heading), fy = Math.sin(car.heading);
  let vf = car.vx * fx + car.vy * fy, vl = -car.vx * fy + car.vy * fx;

  car.braking = !!(input.brake > 0 && vf > 0.8);
  car.accelVisual = input.throttle > 0 ? 1 : (car.braking ? -1 : 0);

  if (input.throttle > 0) {
    if (vf < -0.5) vf += P.brake * dt;
    else if (vf < maxv) vf += P.accel * sp * (boost ? 2.6 : 1) * (car.recT > 0 ? 2.2 : 1) * Math.max(mul, 1) * input.throttle * (1 - Math.max(vf, 0) / maxv) * dt;
  } else if (input.brake > 0) {
    if (vf > 0.5) vf -= P.brake * input.brake * dt; else vf = Math.max(vf - P.reverseAccel * dt, -P.maxReverse);
  } else {
    vf -= vf * (car.surf < 2 ? P.coastRoad : P.coastGrass) * dt;
  }
  if (Math.abs(vf) > maxv) vf -= (vf - Math.sign(vf) * maxv) * Math.min(1, 2.5 * dt);
  if (input.handbrake) vf -= vf * 0.5 * dt;

  // Welt-Geschwindigkeit im alten Rahmen, dann drehen -> leichtes Driften
  car.vx = fx * vf - fy * vl; car.vy = fy * vf + fx * vl;
  car.steer += (input.steer - car.steer) * Math.min(1, dt * 9);
  const sf = Math.max(-1, Math.min(1, vf / 4));       // auch langsam (z. B. rückwärts von der Wand weg) gut lenkbar
  let om = car.steer * P.maxTurn * sf * (1 - 0.45 * Math.min(Math.abs(vf) / P.maxSpeed, 1));
  const omMax = P.latGrip / Math.max(Math.abs(vf), 1); car.understeer = Math.abs(om) > omMax;   // zu schnell für die Kurve: Auto schiebt nach außen
  const drift = input.handbrake && Math.abs(vf) > 5; car.drift = drift;
  if (drift) { om *= 1.35; car.understeer = false; if (Math.abs(om) > omMax * 2.2) om = Math.sign(om) * omMax * 2.2; }   // Handbremse: Heck bricht aus, Auto dreht schneller ein
  else if (car.understeer) om = Math.sign(om) * omMax;
  car.heading += om * dt;
  fx = Math.cos(car.heading); fy = Math.sin(car.heading);
  vf = car.vx * fx + car.vy * fy; vl = -car.vx * fy + car.vy * fx;
  car.slip = Math.abs(vl);
  vl *= Math.exp(-(input.handbrake ? P.gripHandbrake : P.grip) * dt);
  car.vx = fx * vf - fy * vl; car.vy = fy * vf + fx * vl;

  car.x += car.vx * dt; car.y += car.vy * dt;
  collide(car, world);
  if (placesOn && world.kids && !(car.stunT > 0)) kidCollide(car, world.kids, clk);
  car.speed = car.vx * Math.cos(car.heading) + car.vy * Math.sin(car.heading);
}

export class Race {
  constructor(world, course) {
    this.world = world; this.course = course; this.cars = new Map(); this.inputs = new Map();
    this.time = 0; this.phase = 'countdown'; this.countdown = course.countdown; this.laps = course.laps; this.finishCount = 0;
  }
  addCar(id, slot = this.cars.size) {
    const car = createCar(id, this.course.spawn(slot)); this.cars.set(id, car); return car;
  }
  removeCar(id) { this.cars.delete(id); this.inputs.delete(id); }
  setInput(id, input) { this.inputs.set(id, input); }
  respawn(id) {
    const car = this.cars.get(id); if (!car) return;
    const g = this.course.gates[(car.next - 1 + this.course.gates.length) % this.course.gates.length];
    Object.assign(car, { x: g.x, y: g.y, heading: Math.atan2(g.ty, g.tx), vx: 0, vy: 0, speed: 0, steer: 0 });
  }
  step(dt) {
    if (this.phase === 'countdown') {
      this.countdown -= dt;
      if (this.countdown <= 0) { this.phase = 'running'; this.time = 0; for (const c of this.cars.values()) c.lapStart = 0; }
    }
    const running = this.phase === 'running';
    if (running) this.time += dt;
    this.world.clock = running ? this.time : 0;
    for (const car of this.cars.values()) {
      const px = car.x, py = car.y;
      stepCar(car, running ? (this.inputs.get(car.id) || NO_INPUT) : NO_INPUT, dt, this.world);
      if (running && !car.finished) this._progress(car, px, py);
    }
  }
  _progress(car, px, py) {
    const gates = this.course.gates, n = gates.length;
    for (let j = 0; j <= 2; j++) {              // verpasste Checkpoints verzeihen: bis zu 2 Tore weiter zählt auch (z. B. Ecke abgeschnitten)
      const idx = (car.next + j) % n, g = gates[idx];
      const hit = segIntersect(px, py, car.x, car.y, g.a[0], g.a[1], g.b[0], g.b[1]) && (car.x - px) * g.tx + (car.y - py) * g.ty > 0;   // nur in Fahrtrichtung
      if (!hit) { if (idx === 0) break; continue; }                   // hinter der Ziellinie wird nicht weitergesucht (sonst ginge eine Runde verloren)
      if (idx === 0) {
        const lt = this.time - car.lapStart; car.lapTimes.push(lt); car.lapStart = this.time;
        if (car.best === null || lt < car.best) car.best = lt;
        car.lap++; car.next = 1;
        if (car.lap >= this.laps) car.finished = { place: ++this.finishCount, time: this.time };
      } else car.next = (idx + 1) % n;
      return;
    }
  }
  // Zustand als Primitive (Debug/Tests)
  snapshot() {
    return { t: this.time, phase: this.phase, cars: [...this.cars.values()].map(c => ({ id: c.id, x: c.x, y: c.y, h: c.heading, vx: c.vx, vy: c.vy, lap: c.lap, next: c.next })) };
  }
}
