// Unit-Tests für persönliche Streckenrekorde (public/src/client/records.mjs).
import { RECORDS_KEY, loadRecords, recordLap, recordFinish, clearRecords } from '../public/src/client/records.mjs';

const ok = (c, m) => { console.log((c ? 'OK   ' : 'FEHL ') + m); if (!c) process.exitCode = 1; };

function makeStorage(seed = {}) {
  const map = new Map(Object.entries(seed));
  return {
    getItem: k => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: k => { map.delete(k); }
  };
}

{
  const st = makeStorage({ [RECORDS_KEY]: '{kaputt' });
  const r = loadRecords(st);
  ok(r && typeof r === 'object' && Object.keys(r).length === 0, 'loadRecords ignoriert ungültiges JSON sicher');
}

{
  const st = makeStorage();
  const inv = recordLap('', 50, 'auto', st);
  const tooFast = recordLap('kurz', 0.5, 'auto', st);
  ok(!inv.isNew && inv.best === null && !tooFast.isNew && tooFast.best === null, 'recordLap ignoriert ungültige Strecke / <= 1 s');

  const r1 = recordLap('kurz', 54.326, 'sport', st);
  ok(r1.isNew && r1.prev === null && r1.best === 54.33, 'Erster Rekord gespeichert und auf 2 Nachkommastellen gerundet (54.33)');

  const r2 = recordLap('kurz', 56.1, 'auto', st);
  ok(!r2.isNew && r2.best === 54.33 && r2.prev === 54.33, 'Langsamere Runde überschreibt den Rekord nicht');

  const r3 = recordLap('kurz', 51.84, 'moto', st);
  ok(r3.isNew && r3.prev === 54.33 && r3.best === 51.84, 'Schnellere Runde ersetzt bisherigen Rekord');

  const f1 = recordFinish('kurz', true, st);
  const f2 = recordFinish('kurz', false, st);
  ok(f1.races === 1 && f1.wins === 1 && f2.races === 2 && f2.wins === 1, 'recordFinish zählt Rennen und Siege korrekt');

  const rec = loadRecords(st);
  ok(rec.kurz.bestLap === 51.84 && rec.kurz.bestLapKind === 'moto' && rec.kurz.races === 2 && rec.kurz.wins === 1, 'loadRecords liefert gespeicherte Struktur');

  clearRecords(st);
  ok(Object.keys(loadRecords(st)).length === 0, 'clearRecords entfernt alle Bestzeiten');
}
