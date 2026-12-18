// WebSocket-Verbindung mit automatischem Wiederverbinden. Nachrichten sind JSON-Objekte {t: ...}.
export function serverOrigin() {
  const q = new URLSearchParams(location.search).get('server');
  const base = q || (window.SERVER_URL || '') || location.origin;
  return base.replace(/\/+$/, '');
}
export function serverUrl() {
  return serverOrigin().replace(/^http/, 'ws') + '/ws';
}
export function createNet(onMsg, onStatus) {
  let ws = null, closed = false, tries = 0, timer = null, wakeTimer = null, everOpen = false;
  let lastRx = performance.now(), pingedAt = 0;
  const queue = [];
  const clearWake = () => { if (wakeTimer) { clearTimeout(wakeTimer); wakeTimer = null; } };
  const watchdog = setInterval(() => {
    if (closed || !ws || ws.readyState !== 1) return;
    const idle = performance.now() - lastRx;
    if (idle > 11000) { reconnect(); return; }
    if (idle > 7000 && pingedAt < lastRx) {
      pingedAt = performance.now();
      try { ws.send('{"t":"ping"}'); } catch {}
    }
  }, 2000);
  function open() {
    let w; try { w = new WebSocket(serverUrl()); } catch (e) { onStatus('error'); return; }
    ws = w;
    if (!everOpen && !wakeTimer) wakeTimer = setTimeout(() => { if (!closed && !everOpen) onStatus('waking'); }, 3000);
    w.onopen = () => {
      tries = 0; everOpen = true; clearWake(); lastRx = performance.now(); pingedAt = 0;
      onStatus('open');
      while (queue.length) w.send(queue.shift());
    };
    w.onmessage = e => {
      lastRx = performance.now();
      try { const m = JSON.parse(e.data); if (m?.t !== 'pong') onMsg(m); } catch (err) { console.error(err); }
    };
    w.onclose = () => { if (closed || ws !== w) return; tries++; onStatus(everOpen ? 'reconnecting' : tries >= 3 ? 'failed' : 'connecting'); timer = setTimeout(open, Math.min(1000 * tries, 5000)); };   // nie aufgeben: weiter versuchen
    w.onerror = () => {};
  }
  function reconnect() { clearTimeout(timer); const w = ws; ws = null; try { w && w.close(); } catch {} open(); }
  open();
  return {
    send(o) {
      const s = JSON.stringify(o);
      if (ws && ws.readyState === 1) { ws.send(s); return; }
      if (o.t === 'p' || o.t === 'ping') return;
      if (o.t === 'join' || o.t === 'host' || o.t === 'hello') {
        const last = queue[queue.length - 1];
        if (last && last.startsWith(`{"t":"${o.t}"`)) queue[queue.length - 1] = s;
        else queue.push(s);
      } else {
        queue.push(s);
      }
      if (queue.length > 16) queue.shift();
    },
    get open() { return !!ws && ws.readyState === 1; },
    reconnect,   // hängende Verbindung (z. B. Schul-WLAN) neu aufbauen
    close() { closed = true; clearTimeout(timer); clearWake(); clearInterval(watchdog); ws && ws.close(); }
  };
}
