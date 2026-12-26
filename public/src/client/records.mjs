// Persönliche Streckenrekorde im Browser (localStorage). Läuft ohne Server in Solo- und Mehrspieler-Rennen.
export const RECORDS_KEY = 'ur-records-v1';

export function loadRecords(storage = globalThis.localStorage) {
  try {
    const raw = storage?.getItem?.(RECORDS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function saveRecords(rec, storage = globalThis.localStorage) {
  try {
    storage?.setItem?.(RECORDS_KEY, JSON.stringify(rec || {}));
    return true;
  } catch {
    return false;
  }
}

export function recordLap(courseId, lapTime, kind = 'auto', storage = globalThis.localStorage) {
  if (!courseId || typeof courseId !== 'string' || !Number.isFinite(lapTime) || lapTime <= 1) {
    return { isNew: false, prev: null, best: null };
  }
  const rec = loadRecords(storage);
  const cur = rec[courseId] && typeof rec[courseId] === 'object' ? rec[courseId] : {};
  const prev = Number.isFinite(cur.bestLap) ? cur.bestLap : null;
  if (prev === null || lapTime < prev - 0.005) {
    const best = Math.round(lapTime * 100) / 100;
    rec[courseId] = {
      ...cur,
      bestLap: best,
      bestLapAt: Date.now(),
      bestLapKind: kind || 'auto',
      races: cur.races || 0,
      wins: cur.wins || 0
    };
    saveRecords(rec, storage);
    return { isNew: true, prev, best };
  }
  return { isNew: false, prev, best: prev };
}

export function recordFinish(courseId, won = false, storage = globalThis.localStorage) {
  if (!courseId || typeof courseId !== 'string') return null;
  const rec = loadRecords(storage);
  const cur = rec[courseId] && typeof rec[courseId] === 'object' ? rec[courseId] : {};
  const next = {
    ...cur,
    races: (cur.races || 0) + 1,
    wins: (cur.wins || 0) + (won ? 1 : 0)
  };
  rec[courseId] = next;
  saveRecords(rec, storage);
  return next;
}

export function clearRecords(storage = globalThis.localStorage) {
  try {
    storage?.removeItem?.(RECORDS_KEY);
    return true;
  } catch {
    return false;
  }
}
