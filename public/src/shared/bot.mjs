// KI-Gegner (Pure-Pursuit mit Ausweichen, Schikanen-Linie, Boxen-Suche, Rückwärts-Befreiung und Item-Logik)
// sowie gemeinsame Fahrzeug-Kollisionstrennung. Läuft im Browser (Solo) und in Node (Server).
import { CAR } from './config.mjs';
import { chicaneLane } from './course.mjs';

export const BOT_MAX = 7;

export const BOT_PROFILES = [
  { name: '🤖 Turbo-Tom',    color: '#e53935', kind: 'sport',   skill: 0.96, lane: -1.1 },
  { name: '🤖 Blitz-Bea',    color: '#1e88e5', kind: 'moto',    skill: 0.92, lane:  1.1 },
  { name: '🤖 Drift-Dario',  color: '#fb8c00', kind: 'auto',    skill: 0.88, lane: -0.6 },
  { name: '🤖 Raketen-Ria',  color: '#8e24aa', kind: 'scooter', skill: 0.84, lane:  0.7 },
  { name: '🤖 Kurven-Kai',   color: '#43a047', kind: 'bike',    skill: 0.80, lane: -1.4 },
  { name: '🤖 Galopp-Greta', color: '#fdd835', kind: 'horse',   skill: 0.76, lane:  1.3 },
  { name: '🤖 Schnecki-Sam', color: '#00acc1', kind: 'snail',   skill: 0.72, lane:  0.0 }
];

function wrapAngle(a) {
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a < -Math.PI) a += 2 * Math.PI;
  return a;
}

// Weiche Trennung + optionaler Rammbock-Stoß zwischen aktiven Fahrzeugen
export function separateCars(cars, opts = {}) {
  const collide = opts.collide !== false;
  const fixed = opts.fixed;
  const ramCooldowns = opts.ramCooldowns;
  const now = opts.time ?? 0;

  for (let i = 0; i < cars.length; i++) {
    const a = cars[i];
    if (!a || a.finished || a.benched || (a.flags & 128)) continue;
    const aRam = a.ramT > 0 || !!(a.flags & 8);
    const aStar = a.starT > 0 || !!(a.flags & 16);
    const aAir = a.airT > 0 || !!(a.flags & 64);

    for (let j = i + 1; j < cars.length; j++) {
      const b = cars[j];
      if (!b || b.finished || b.benched || (b.flags & 128)) continue;
      const bRam = b.ramT > 0 || !!(b.flags & 8);
      if (!collide && !aRam && !bRam) continue;
      const bStar = b.starT > 0 || !!(b.flags & 16);
      const bAir = b.airT > 0 || !!(b.flags & 64);
      if (aAir || bAir) continue;

      const fa = Math.cos(a.heading), ga = Math.sin(a.heading);
      const fb = Math.cos(b.heading), gb = Math.sin(b.heading);
      const R = 2 * CAR.circleR + ((aRam || bRam) ? 1.0 : 0.25);
      let best = null;
      for (const oa of CAR.circleOffsets) {
        const ax = a.x + fa * oa, ay = a.y + ga * oa;
        for (const ob of CAR.circleOffsets) {
          const dx = ax - (b.x + fb * ob), dy = ay - (b.y + gb * ob);
          const d = Math.hypot(dx, dy);
          if (d < R && (!best || d < best.d)) best = { d, dx, dy };
        }
      }
      if (!best) continue;

      let { d, dx, dy } = best;
      if (d < 0.01) {
        dx = a.x - b.x; dy = a.y - b.y; d = Math.hypot(dx, dy) || 1;
        if (d < 0.01) { dx = -ga; dy = fa; d = 1; }
      }
      const nx = dx / d, ny = dy / d, pen = R - best.d;
      const fixA = fixed ? !!fixed(a) : false;
      const fixB = fixed ? !!fixed(b) : false;
      if (!fixA && !fixB) {
        a.x += nx * pen * 0.5; a.y += ny * pen * 0.5;
        b.x -= nx * pen * 0.5; b.y -= ny * pen * 0.5;
      } else if (!fixA) {
        a.x += nx * pen; a.y += ny * pen;
      } else if (!fixB) {
        b.x -= nx * pen; b.y -= ny * pen;
      }

      if (collide) {
        const rel = ((a.vx || 0) - (b.vx || 0)) * nx + ((a.vy || 0) - (b.vy || 0)) * ny;
        if (rel < 0) {
          const imp = -rel * 0.55 + 0.6;
          if (!fixA && !aStar && !aRam) { a.vx = (a.vx || 0) + nx * imp; a.vy = (a.vy || 0) + ny * imp; }
          if (!fixB && !bStar && !bRam) { b.vx = (b.vx || 0) - nx * imp; b.vy = (b.vy || 0) - ny * imp; }
        }
      }

      if (aRam && !bRam && !bStar) {
        const key = `${a.id}:${b.id}`;
        if (!ramCooldowns || (ramCooldowns.get(key) || 0) <= now) {
          ramCooldowns?.set(key, now + 0.3);
          const closing = Math.max(0, ((a.vx || 0) - (b.vx || 0)) * -nx + ((a.vy || 0) - (b.vy || 0)) * -ny);
          const imp = 13 + closing * 0.9;
          if (!fixB) {
            b.vx = (b.vx || 0) - nx * imp; b.vy = (b.vy || 0) - ny * imp;
            if (!(b.stunT > 0)) { b.stunT = b.stunD = 0.5; b.stunK = 'kid'; }
          }
          opts.onRam?.(a, b, -nx, -ny, imp);
        }
      } else if (bRam && !aRam && !aStar) {
        const key = `${b.id}:${a.id}`;
        if (!ramCooldowns || (ramCooldowns.get(key) || 0) <= now) {
          ramCooldowns?.set(key, now + 0.3);
          const closing = Math.max(0, ((b.vx || 0) - (a.vx || 0)) * nx + ((b.vy || 0) - (a.vy || 0)) * ny);
          const imp = 13 + closing * 0.9;
          if (!fixA) {
            a.vx = (a.vx || 0) + nx * imp; a.vy = (a.vy || 0) + ny * imp;
            if (!(a.stunT > 0)) { a.stunT = a.stunD = 0.5; a.stunK = 'kid'; }
          }
          opts.onRam?.(b, a, nx, ny, imp);
        }
      }
    }
  }
}

export class BotDriver {
  constructor(course, profile = {}, seed = 0) {
    this.course = course;
    this.route = course.route;
    this.hint = 0;
    this.skill = profile.skill || 0.85;
    this.laneBias = profile.lane || 0;
    this.stuckT = 0;
    this.revT = 0;
    this.revDir = 1;
    this.needRespawn = false;
    this.itemCd = 0;
    this.seed = seed;
  }

  arcPos(car) {
    const segs = this.route.segs;
    if (!segs.length) return [0, 0];
    let best = Infinity, bs = 0;
    const base = this.hint;
    for (let k = -4; k <= 14; k++) {
      const i = (base + k + segs.length) % segs.length;
      const s = segs[i];
      const dx = s.bx - s.ax, dy = s.by - s.ay;
      const denom = dx * dx + dy * dy || 1;
      const tt = Math.max(0, Math.min(1, ((car.x - s.ax) * dx + (car.y - s.ay) * dy) / denom));
      const d = Math.hypot(car.x - (s.ax + dx * tt), car.y - (s.ay + dy * tt));
      if (d < best) { best = d; bs = s.s0 + tt * s.len; this.hint = i; }
    }
    if (best > 18) {
      for (let i = 0; i < segs.length; i++) {
        const s = segs[i];
        const dx = s.bx - s.ax, dy = s.by - s.ay;
        const denom = dx * dx + dy * dy || 1;
        const tt = Math.max(0, Math.min(1, ((car.x - s.ax) * dx + (car.y - s.ay) * dy) / denom));
        const d = Math.hypot(car.x - (s.ax + dx * tt), car.y - (s.ay + dy * tt));
        if (d < best) { best = d; bs = s.s0 + tt * s.len; this.hint = i; }
      }
    }
    return [bs, best];
  }

  steer(car, dt, others = [], boxes = null, taken = null, hasItem = false) {
    if (car.finished) {
      return { throttle: 0, brake: car.speed > 0.5 ? 1 : 0, steer: 0, handbrake: false };
    }

    const [s] = this.arcPos(car);
    const look = 7 + Math.abs(car.speed) * 0.55;
    const tp0 = this.route.pointAt(s + look);
    const cur = this.route.pointAt(s);
    const far = this.route.pointAt(s + 28);
    const dc = wrapAngle(Math.atan2(far.ty, far.tx) - Math.atan2(cur.ty, cur.tx));
    const lo = chicaneLane(this.course, s + look);

    let effLane = lo !== 0 ? lo : this.laneBias / (1 + Math.abs(dc) * 3);

    // Überhol- und Item-Box-Ausweichen nur außerhalb von Schikanen
    if (lo === 0) {
      const fx = Math.cos(car.heading), fy = Math.sin(car.heading);
      let nudge = 0;
      for (const o of others) {
        if (!o || o === car || o.finished || o.benched || (o.flags & 128)) continue;
        const dx = o.x - car.x, dy = o.y - car.y;
        const fwd = dx * fx + dy * fy;
        if (fwd < 1 || fwd > 10) continue;
        const lat = -dx * fy + dy * fx;
        if (Math.abs(lat) < 2.3) {
          nudge = lat >= 0 ? -1.8 : 1.8;
          break;
        }
      }
      if (nudge !== 0) {
        effLane = Math.max(-2.6, Math.min(2.6, effLane + nudge));
      } else if (!hasItem && boxes) {
        let bestFwd = 15, boxLat = null;
        for (const b of boxes) {
          if (b.type === 'eclipse' || b.type === 'catchup') continue;
          if (taken && taken.has(b.id)) continue;
          const dx = b.x - car.x, dy = b.y - car.y;
          const fwd = dx * fx + dy * fy;
          if (fwd < 4 || fwd > 14 || fwd >= bestFwd) continue;
          const lat = -dx * fy + dy * fx;
          if (Math.abs(lat) < 2.6) {
            bestFwd = fwd;
            boxLat = -dx * tp0.ty + dy * tp0.tx;
          }
        }
        if (boxLat !== null) {
          const offsetFromTp0 = (bDx => Math.max(-2.6, Math.min(2.6, bDx)))(
            ((car.x + fx * bestFwd - tp0.x) * -tp0.ty + (car.y + fy * bestFwd - tp0.y) * tp0.tx) + boxLat * 0.4
          );
          effLane = Math.max(-2.6, Math.min(2.6, (effLane + offsetFromTp0) * 0.5));
        }
      }
    }

    const tp = { x: tp0.x - tp0.ty * effLane, y: tp0.y + tp0.tx * effLane };
    const da = wrapAngle(Math.atan2(tp.y - car.y, tp.x - car.x) - car.heading);

    if (!(car.stunT > 0) && Math.abs(car.speed) < 1.2) {
      this.stuckT += dt;
    } else {
      this.stuckT = Math.max(0, this.stuckT - dt * 2);
    }

    if (this.stuckT > 4.5) {
      this.needRespawn = true;
      this.stuckT = 0;
      this.revT = 0;
    } else if (this.stuckT > 1.4 && this.revT <= 0) {
      this.revT = 0.85;
      this.revDir = da >= 0 ? -1 : 1;
      this.stuckT = 0;
    }

    if (this.revT > 0) {
      this.revT -= dt;
      return { throttle: 0, brake: 1, steer: this.revDir * 0.85, handbrake: false };
    }

    const target = Math.max(7, 25 - Math.abs(dc) * 18) *
      (lo || chicaneLane(this.course, s + 25) ? 0.58 : 1) *
      this.skill * (car.sp || 1) *
      (car.boostT > 0 ? 1.45 : 1) *
      (car.starT > 0 ? 1.2 : 1) *
      (car.bal || 1);

    const handbrake = Math.abs(da) > 0.78 && car.speed > 13 && car.onRoad;
    return {
      throttle: car.speed < target ? 1 : 0,
      brake: car.speed > target + 2.5 ? 1 : 0,
      steer: Math.max(-1, Math.min(1, da * 2.2)),
      handbrake
    };
  }

  decideItem(item, car, rank, total, dt, hasTargetAhead) {
    if (!item) { this.itemCd = 0; return false; }
    if (this.itemCd <= 0) {
      this.itemCd = 0.9 + (Math.abs(this.seed * 37 + Math.floor(car.x)) % 12) * 0.1;
      return false;
    }
    this.itemCd -= dt;
    if (this.itemCd > 0) return false;
    if (item === 'eclipse') return false;
    if (item === 'boost' || item === 'star' || item === 'ram') return car.speed > 6;
    if (item === 'rocket' || item === 'hunt') return !!hasTargetAhead;
    if (item === 'banana') return rank < total;
    return true;
  }
}
