// Spiel-Server: liefert die Webseiten aus (public/) UND betreibt den Mehrspieler-Raum per WebSocket (/ws).
//   Start:  npm start         -> http://localhost:8080  (Spieler)   http://localhost:8080/host.html  (Lehrkraft)
//   Passwort der Lehrkraft:  Umgebungsvariable HOST_PASSWORD (sonst wird beim Start ein zufälliges ausgegeben)
import http from 'node:http';
import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { buildWorld } from './public/src/shared/world.mjs';
import { Room } from './server/room.mjs';
import QRCode from 'qrcode';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const PORT = parseInt(process.env.PORT, 10) || 8080;
const MIME = { '.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.glb': 'model/gltf-binary' };
const HEAVY_JSON = new Set(['/buildings3d.json', '/map_data.json', '/places.json', '/facades.json']);
const hostPassword = process.env.HOST_PASSWORD || Math.random().toString(36).slice(2, 8);

const map = JSON.parse(fs.readFileSync(path.join(ROOT, 'map_data.json'), 'utf8'));
try { map.places = JSON.parse(fs.readFileSync(path.join(ROOT, 'places.json'), 'utf8')); } catch { map.places = []; }
try { map.b3d = JSON.parse(fs.readFileSync(path.join(ROOT, 'buildings3d.json'), 'utf8')); } catch { map.b3d = null; }   // echte Grundrisse für die Kollision (wie im Browser)
const room = new Room(() => buildWorld(map), { hostPassword, log: m => console.log(new Date().toISOString().slice(11, 19), m) });
// Standard-Strecke beim Start bauen (schneller Kaltstart & weniger RAM im Free Tier; weitere Strecken bei Bedarf)
try { room.courseFor(room.settings.course); } catch (e) { console.error('Strecke', room.settings.course, 'nicht baubar:', e.message); }

const cacheControlFor = p => {
  if (p.startsWith('/vendor/') || p.startsWith('/assets/')) return 'public, max-age=604800, stale-while-revalidate=86400';
  if (HEAVY_JSON.has(p)) return 'public, max-age=3600, stale-while-revalidate=86400';
  return 'no-cache';
};

const server = http.createServer((req, res) => {
  let reqUrl, p;
  try { reqUrl = new URL(req.url, 'http://x'); p = decodeURIComponent(reqUrl.pathname); } catch { res.writeHead(400); return res.end(); }
  if (p === '/healthz') { res.writeHead(200, { 'Access-Control-Allow-Origin': '*' }); return res.end('ok'); }
  if (p === '/status') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' });
    return res.end(JSON.stringify({ ok: true, phase: room.phase, players: room.players.size, mode: room.settings.mode }));
  }
  if (p === '/qr.svg') {                     // QR-Code zur Spieleradresse (für Tafel und Lobby, optional ?url= für CDN)
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost').replace(/[^\w.:-]/g, '');
    const proto = String(req.headers['x-forwarded-proto'] || 'http').split(',')[0] === 'https' ? 'https' : 'http';
    const custom = reqUrl.searchParams.get('url');
    const target = custom && /^https?:\/\/[^\s"'<>]{3,200}$/.test(custom) ? custom : `${proto}://${host}/`;
    QRCode.toString(target, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' })
      .then(svg => { res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-cache', 'Access-Control-Allow-Origin': '*' }); res.end(svg); })
      .catch(() => { res.writeHead(500); res.end(); });
    return;
  }
  if (p.endsWith('/')) p += 'index.html';
  const file = path.normalize(path.join(ROOT, p));
  if (!file.startsWith(ROOT + path.sep)) { res.writeHead(403); return res.end(); }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404); return res.end('Nicht gefunden'); }
    const type = MIME[path.extname(file)] || 'application/octet-stream', etag = `"${st.size}-${Math.round(st.mtimeMs)}"`;
    const cc = cacheControlFor(p);
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, { ETag: etag, 'Cache-Control': cc, 'Access-Control-Allow-Origin': '*' }); return res.end(); }   // unverändert: nichts erneut senden (30 Geräte im Schul-WLAN)
    const ae = req.headers['accept-encoding'] || '';
    const enc = /json|javascript|html|css|svg|gltf-binary/.test(type) ? (/\bbr\b/.test(ae) ? 'br' : /\bgzip\b/.test(ae) ? 'gzip' : null) : null;
    const send = (data, usedEnc = enc) => {
      res.writeHead(200, {
        'Content-Type': type, 'Cache-Control': cc, ETag: etag, 'Access-Control-Allow-Origin': '*',
        ...(usedEnc ? { 'Content-Encoding': usedEnc, Vary: 'Accept-Encoding' } : {})
      });
      res.end(data);
    };
    const cacheKey = enc ? `${file}:${enc}` : null;
    const hit = cacheKey && encCache.get(cacheKey);
    if (hit && hit.etag === etag) return send(hit.data);
    fs.readFile(file, (e2, data) => {
      if (e2) { res.writeHead(404); return res.end('Nicht gefunden'); }
      if (!enc) return send(data, null);
      const done = (e3, z) => { if (e3) return send(data, null); encCache.set(cacheKey, { etag, data: z }); send(z); };
      if (enc === 'br') zlib.brotliCompress(data, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } }, done);
      else zlib.gzip(data, { level: 7 }, done);
    });
  });
});

const encCache = new Map();   // komprimierte Dateien (Karte, Gebäude, Three.js) einmal je Encoding packen
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 2048 });
wss.on('connection', ws => {
  const conn = { send: o => { if (ws.readyState === 1) ws.send(JSON.stringify(o)); }, sendRaw: s => { if (ws.readyState === 1 && ws.bufferedAmount < 256e3) ws.send(s); }, close: () => ws.close(), player: null };
  ws.isAlive = true; ws.on('pong', () => (ws.isAlive = true));
  room.connect(conn);
  let win = Date.now(), cnt = 0;           // höchstens 60 Nachrichten pro Sekunde je Verbindung (normal: ~20)
  ws.on('message', d => { const n = Date.now(); if (n - win > 1000) { win = n; cnt = 0; } if (++cnt > 60) return; let m; try { m = JSON.parse(d); } catch { return; } if (m?.t === 'ping') return conn.send({ t: 'pong' }); try { room.message(conn, m); } catch (e) { console.error('Fehler bei Nachricht', e); } });
  ws.on('close', () => room.disconnect(conn));
  ws.on('error', () => {});
});
// tote Verbindungen erkennen (Gerät aus, WLAN weg) und den Raum im Takt weiterlaufen lassen
setInterval(() => { for (const ws of wss.clients) { if (!ws.isAlive) { ws.terminate(); continue; } ws.isAlive = false; ws.ping(); } }, 10000);
let last = Date.now();
setInterval(() => { const n = Date.now(), dt = Math.min((n - last) / 1000, 0.5); last = n; try { room.tick(dt); } catch (e) { console.error('Tick-Fehler', e); } }, 66);

server.listen(PORT, () => {
  console.log(`Spiel läuft:   http://localhost:${PORT}`);
  console.log(`Lehrkraft:     http://localhost:${PORT}/host.html   Passwort: ${process.env.HOST_PASSWORD ? '(aus HOST_PASSWORD, wird nicht angezeigt)' : hostPassword + ' (zufällig – für Dauerbetrieb HOST_PASSWORD setzen)'}`);
});
