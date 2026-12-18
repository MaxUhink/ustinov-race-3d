// Tests für KI-Gegner (BotDriver, LocalSession im Solo-KI-Modus und Server-Room mit Bots).
import fs from 'node:fs';
import { buildWorld } from '../public/src/shared/world.mjs';
import { buildCourse } from '../public/src/shared/course.mjs';
import { courseConfig } from '../public/src/shared/config.mjs';
import { Race } from '../public/src/shared/sim.mjs';
import { BotDriver, BOT_PROFILES, separateCars } from '../public/src/shared/bot.mjs';
import { LocalSession } from '../public/src/client/session.mjs';
import { Room } from '../server/room.mjs';

const ok = (c, m) => { console.log((c ? 'OK   ' : 'FEHL ') + m); if (!c) process.exitCode = 1; };
const map = JSON.parse(fs.readFileSync(new URL('../public/map_data.json', import.meta.url), 'utf8'));

// 1. Mehrere Bots fahren gleichzeitig auf 'kurz' eine volle Runde ins Ziel
{
  const world = buildWorld(map);
  const course = buildCourse(world, courseConfig('kurz'));
  course.laps = 1;
  const race = new Race(world, course);
  race.laps = 1;
  const bots = [0, 1, 2].map(i => {
    const car = race.addCar('b' + i, i);
    const prof = BOT_PROFILES[i];
    car.isBot = true;
    return { id: 'b' + i, car, driver: new BotDriver(course, prof, i) };
  });
  let t = 0, anyNaN = false;
  const DT = 1 / 60;
  while (t < 150 && bots.some(b => !b.car.finished)) {
    const cars = bots.map(b => b.car);
    if (race.phase === 'running') {
      for (const b of bots) {
        const inp = b.driver.steer(b.car, DT, cars);
        if (b.driver.needRespawn) { b.driver.needRespawn = false; race.respawn(b.id); }
        race.setInput(b.id, inp);
      }
    }
    race.step(DT);
    if (race.phase === 'running') separateCars(cars, { collide: true, time: race.time });
    for (const c of cars) if (!Number.isFinite(c.x) || !Number.isFinite(c.y)) anyNaN = true;
    t += DT;
  }
  ok(!anyNaN && bots.every(b => !!b.car.finished), `3 Bots gleichzeitig 1 Runde auf kurz im Ziel (${bots.map(b => b.car.finished?.time?.toFixed(1) || 'DNF').join(', ')} s)`);
}

// 2. LocalSession mit bots: 5
{
  const world = buildWorld(map);
  const course = buildCourse(world, courseConfig('kurz'));
  course.id = 'kurz';
  course.laps = 1;
  const sess = new LocalSession(world, course, 'local', { bots: 5, me: { name: 'Tester', color: '#1e88e5', kind: 'auto' } });
  ok(sess.race.cars.size === 6 && sess.bots.length === 5 && sess.me.name === 'Tester', 'LocalSession startet mit 6 Fahrzeugen (5 Bots + Spieler)');
  ok(sess.boxes && sess.boxes.length > 0 && sess.total === 6, 'LocalSession stellt Item-Boxen und Gesamtanzahl bereit');
  const startPos = sess.bots.map(b => ({ x: b.car.x, y: b.car.y }));
  for (let i = 0; i < 60 * 9; i++) {
    sess.update(1 / 60, { throttle: 1, brake: 0, steer: 0, handbrake: false });
  }
  const dists = sess.bots.map((b, i) => Math.hypot(b.car.x - startPos[i].x, b.car.y - startPos[i].y));
  ok(dists.every(d => d > 50), `Alle 5 Solo-Bots bewegen sich > 50 m (min ${Math.min(...dists).toFixed(1)} m)`);
  ok(sess.order.length === 6 && sess.rank >= 1 && sess.rank <= 6 && sess.total === 6, 'Solo-Rangliste aktualisiert (order=6)');

  sess.useLock = 0;
  sess.item = sess.me.item = 'boost';
  sess.useItem();
  ok(sess.me.boostT > 0 && sess.item === null, 'Solo-Item Boost gezündet');

  const res = sess.results();
  ok(res.t === 'results' && res.list.length === 6 && res.list.filter(e => e.isBot).length === 5, 'LocalSession results() enthält 6 Einträge (davon 5 Bots)');
}

// 3. Server-Room mit bots: 5
{
  const makeConn = () => {
    const log = [];
    return {
      log,
      send: o => log.push(o),
      sendRaw: s => log.push(JSON.parse(s)),
      close: () => {}
    };
  };
  const room = new Room(() => buildWorld(map), { hostPassword: 'pw' });
  ok(room.settings.bots === 0, 'Room startet standardmäßig mit bots: 0');

  const host = makeConn();
  room.connect(host);
  room.message(host, { t: 'host', pass: 'pw' });
  const p1 = makeConn();
  room.connect(p1);
  room.message(p1, { t: 'join', name: 'Mensch', token: 'h1', color: '#e53935', kind: 'auto' });
  room.message(host, { t: 'setup', course: 'kurz', laps: 1, bots: 5 });
  room.message(host, { t: 'start' });

  const startMsg = p1.log.find(m => m.t === 'start');
  ok(startMsg && startMsg.players.length === 6, 'Room-Startnachricht enthält 6 Fahrer (1 Mensch + 5 Bots)');

  const startPos = room.bots.map(b => ({ x: b.car.x, y: b.car.y }));
  for (let i = 0; i < 15 * 14; i++) room.tick(1 / 15);
  const botDists = room.bots.map((b, i) => Math.hypot(b.car.x - startPos[i].x, b.car.y - startPos[i].y));
  const validPos = room.bots.every(b => Number.isFinite(b.car.x) && Number.isFinite(b.car.y));
  ok(validPos && botDists.every(d => d > 80), `Room-Bots fahren nach Countdown > 80 m (min ${Math.min(...botDists).toFixed(1)} m)`);

  const human = [...room.players.values()][0];
  human.car.lap = 1;
  human.car.finished = { place: 1, time: 42 };
  room.checkEnd();
  ok(room.phase === 'finished', 'Rennen endet direkt, sobald menschliche Spieler im Ziel sind (wartet nicht auf Bots)');
  ok(room.results && room.results.list.length === 6, 'Room-Ergebnis enthält alle 6 Fahrer');
  ok(room.totals.size === 1 && room.totals.has('h1'), 'Gesamtwertung zählt nur menschliche Spieler');
}
