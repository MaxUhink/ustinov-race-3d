// Karte laden. Reihenfolge: echte map_data.json (vom Server/GitHub) -> Zwischenspeicher im Browser -> live von OpenStreetMap -> Demo.
// So funktioniert das Spiel auch ohne Node/Installation: Der Browser kann die OSM-Daten selbst abrufen.
import { OVERPASS_URL, buildQuery, convert, fetchOverpass } from '../shared/osm.mjs';

const KEY = 'ustinov-map-v1';
const ASSET_CACHE = 'ustinov-assets-v1';

async function fetchCachedJson(url, skipCache = false) {
  let cache = null;
  try {
    if (typeof caches !== 'undefined') {
      cache = await caches.open(ASSET_CACHE);
      if (!skipCache) {
        const hit = await cache.match(url);
        if (hit) {
          // Im Hintergrund auf Aktualisierungen prüfen (stale-while-revalidate)
          fetch(url, { cache: 'no-cache' }).then(r => { if (r.ok) cache.put(url, r.clone()); }).catch(() => {});
          return await hit.json();
        }
      }
    }
  } catch {}
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) return null;
  if (cache) { try { await cache.put(url, res.clone()); } catch {} }
  return await res.json();
}

export async function loadMap(setStatus) {
  const q = new URLSearchParams(location.search);
  const reload = q.has('reload');
  if (reload) {
    try { localStorage.removeItem(KEY); } catch {}
    try { if (typeof caches !== 'undefined') await caches.delete(ASSET_CACHE); } catch {}
  }
  setStatus?.('Lade Karte & 3D-Gebäude …');
  const [r, places, facades, b3d] = await Promise.all([
    loadMapRaw(setStatus, q, reload),
    fetchCachedJson('places.json', reload).catch(e => { console.warn('places.json nicht lesbar', e); return null; }),
    fetchCachedJson('facades.json', reload).catch(() => null),
    fetchCachedJson('buildings3d.json', reload).catch(e => { console.warn('buildings3d.json nicht lesbar (3D-Häuser werden geschätzt)', e); return null; })
  ]);
  if (places) r.map.places = places;
  if (facades) r.map.facades = facades;
  if (b3d) r.map.b3d = b3d;
  return r;
}
async function loadMapRaw(setStatus, q, reload) {
  let demo = null;
  try {
    const m = await fetchCachedJson('map_data.json', reload);
    if (m) { if (!m.meta?.synthetic) return { map: m, source: 'map_data.json' }; demo = m; }
  } catch (e) { console.warn('map_data.json nicht lesbar', e); }
  if (q.has('demo') && demo) return { map: demo, source: 'Demo' };
  try {
    const c = localStorage.getItem(KEY);
    if (c) { const m = JSON.parse(c); if (m?.ways?.length) return { map: m, source: 'Zwischenspeicher' }; }
  } catch {}
  try {
    setStatus?.('Lade Karte von OpenStreetMap …');
    const m = convert(await fetchOverpass(OVERPASS_URL, buildQuery(), 2));
    if (m.ways.length) { try { localStorage.setItem(KEY, JSON.stringify(m)); } catch {} return { map: m, source: 'OpenStreetMap (live)' }; }
  } catch (e) { console.warn('Overpass im Browser nicht erreichbar', e); }
  if (demo) return { map: demo, source: 'Demo', note: 'Echte Karte nicht erreichbar – Demo-Karte.' };
  throw new Error('Keine Karte gefunden (map_data.json fehlt und OpenStreetMap ist nicht erreichbar).');
}
