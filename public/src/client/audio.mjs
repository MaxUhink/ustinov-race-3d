// Töne per Web Audio (selbst erzeugt, keine Dateien nötig). Wird beim ersten Tippen/Tastendruck freigeschaltet.
export function createAudio() {
  let ctx = null, muted = localStorage.getItem('ur-mute') === '1';
  const get = () => { if (!ctx) { const A = window.AudioContext || window.webkitAudioContext; if (!A) return null; ctx = new A(); } return ctx; };
  const unlock = () => { const c = get(); if (c && c.state === 'suspended') c.resume(); };
  for (const ev of ['pointerdown', 'keydown', 'touchstart']) addEventListener(ev, unlock, { passive: true });
  function tone(freq, start, dur, { type = 'square', vol = 0.18, to = null } = {}) {
    const c = get(); if (!c || muted || c.state !== 'running') return;
    const t0 = c.currentTime + start, o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t0); if (to) o.frequency.exponentialRampToValueAtTime(to, t0 + dur);
    g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(vol, t0 + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g).connect(c.destination); o.start(t0); o.stop(t0 + dur + 0.05);
  }
  let music = null;
  const mtof = n => 440 * Math.pow(2, (n - 69) / 12);
  function playMusic() {            // kurze Siegerfanfare mit Bass, zweimal, dann Ausklingen (~17 s)
    const c = get(); if (!c || muted || c.state !== 'running') return;
    stopMusic();
    const master = c.createGain(); master.gain.value = 0.9; master.connect(c.destination); music = master;
    const B = 0.5, t0 = c.currentTime + 0.1;
    const mel = [[72,.5],[76,.5],[79,.5],[84,1.5],[83,.5],[79,.5],[76,.5],[79,1.5],[77,.5],[81,.5],[84,.5],[89,1.5],[88,.5],[84,.5],[81,.5],[84,1]];
    const bass = [[48,2],[48,2],[55,2],[48,2],[53,2],[53,2],[55,2],[48,2]];
    const note = (n, st, d, type, vol) => {
      const o = c.createOscillator(), g = c.createGain(), t = t0 + st * B;
      o.type = type; o.frequency.value = mtof(n);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + d * B * 0.95);
      o.connect(g).connect(master); o.start(t); o.stop(t + d * B + 0.05);
    };
    for (let rep = 0; rep < 2; rep++) {
      const off = rep * 16;
      let s = off; for (const [n, d] of mel) { note(n, s, d, 'square', 0.12); note(n - 12, s, d, 'triangle', 0.10); s += d; }
      s = off; for (const [n, d] of bass) { note(n, s, d, 'triangle', 0.22); s += d; }
      s = off + 15; for (const n of [72, 76, 79, 84]) note(n, s, 1.2, 'triangle', 0.14);
    }
    master.gain.setValueAtTime(0.9, t0 + 31 * B); master.gain.linearRampToValueAtTime(0.0001, t0 + 33 * B);
  }
  function stopMusic() { if (music) { try { music.gain.cancelScheduledValues(0); music.gain.value = 0; music.disconnect(); } catch {} music = null; } }

  // Kontinuierlicher Fahr-Synth (Motor + Reifenquietschen beim Driften), nur aktiv im laufenden Rennen
  let drv = null;
  function ensureDrive() {
    if (drv) return drv;
    const c = get(); if (!c || c.state !== 'running') return null;
    const o1 = c.createOscillator(), o2 = c.createOscillator(), filt = c.createBiquadFilter(), eg = c.createGain();
    o1.type = 'sawtooth'; o2.type = 'triangle'; o1.frequency.value = 55; o2.frequency.value = 110;
    filt.type = 'lowpass'; filt.frequency.value = 260; filt.Q.value = 2.2;
    eg.gain.value = 0.0001;
    o1.connect(filt); o2.connect(filt); filt.connect(eg).connect(c.destination);
    o1.start(); o2.start();

    const len = Math.max(1, Math.floor(c.sampleRate));
    const buf = c.createBuffer(1, len, c.sampleRate), ch = buf.getChannelData(0);
    for (let i = 0; i < len; i++) ch[i] = Math.random() * 2 - 1;
    const nsrc = c.createBufferSource(); nsrc.buffer = buf; nsrc.loop = true;
    const df = c.createBiquadFilter(); df.type = 'bandpass'; df.frequency.value = 1250; df.Q.value = 4.5;
    const dg = c.createGain(); dg.gain.value = 0.0001;
    nsrc.connect(df).connect(dg).connect(c.destination);
    nsrc.start();
    drv = { c, o1, o2, filt, eg, dg };
    return drv;
  }
  function stopDrive() {
    if (!drv) return;
    const t = drv.c.currentTime;
    drv.eg.gain.setTargetAtTime(0.0001, t, 0.04);
    drv.dg.gain.setTargetAtTime(0.0001, t, 0.04);
  }
  function updateDrive({ speed = 0, maxSpeed = 27, throttle = 0, boost = false, drift = false, slip = 0, surf = 0, active = false, kind = 'auto' } = {}) {
    if (!active || muted) { stopDrive(); return; }
    const d = ensureDrive(); if (!d) return;
    const t = d.c.currentTime, u = Math.min(1.4, Math.abs(speed) / Math.max(1, maxSpeed));
    const animal = kind === 'horse' || kind === 'squirrel' || kind === 'snail';
    const lightEv = kind === 'scooter' || kind === 'bike';
    if (animal) {
      d.eg.gain.setTargetAtTime(0.0001, t, 0.05);
    } else if (lightEv) {
      const f = 95 + u * 155;
      d.o1.frequency.setTargetAtTime(f, t, 0.06);
      d.o2.frequency.setTargetAtTime(f * 2, t, 0.06);
      d.filt.frequency.setTargetAtTime(280 + u * 500, t, 0.06);
      d.eg.gain.setTargetAtTime(0.006 + u * 0.014, t, 0.05);
    } else {
      const base = kind === 'moto' ? 75 + u * 135 : 52 + u * 103 + (boost ? 18 : 0);
      d.o1.frequency.setTargetAtTime(base, t, 0.05);
      d.o2.frequency.setTargetAtTime(base * 2, t, 0.05);
      d.filt.frequency.setTargetAtTime(220 + u * 850 + (boost ? 350 : 0), t, 0.06);
      d.eg.gain.setTargetAtTime(0.015 + u * 0.035 + (throttle > 0 ? 0.012 : 0), t, 0.05);
    }
    const screech = surf < 2 && Math.abs(speed) > 5 && (drift || slip > 3.8);
    d.dg.gain.setTargetAtTime(screech ? 0.052 : 0.0001, t, 0.04);
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden) stopDrive(); });

  return {
    unlock, playMusic, stopMusic, updateDrive, stopDrive,
    get muted() { return muted; },
    toggle() { muted = !muted; localStorage.setItem('ur-mute', muted ? '1' : '0'); if (muted) stopDrive(); return muted; },
    bump(strength = 5) { tone(Math.min(115, 70 + strength * 4), 0, 0.14, { type: 'triangle', vol: Math.min(0.26, 0.08 + strength * 0.02), to: 38 }); },
    countdown() { tone(440, 0, 0.22, { vol: 0.2 }); },                                           // 3 – 2 – 1
    go() { tone(880, 0, 0.7, { vol: 0.22 }); },                                                  // LOS!
    lap() { tone(660, 0, 0.12, { type: 'triangle', vol: 0.25 }); tone(990, 0.12, 0.2, { type: 'triangle', vol: 0.25 }); },   // Runde geschafft
    finish() { [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.14, 0.22, { type: 'triangle', vol: 0.25 })); tone(1047, 0.6, 0.9, { type: 'triangle', vol: 0.25 }); tone(784, 0.6, 0.9, { type: 'sine', vol: 0.15 }); },
    pick() { tone(784, 0, 0.08, { type: 'triangle', vol: 0.25 }); tone(1175, 0.08, 0.14, { type: 'triangle', vol: 0.25 }); },
    boost() { tone(220, 0, 0.5, { type: 'sawtooth', vol: 0.18, to: 880 }); },
    rocket() { tone(900, 0, 0.45, { type: 'sawtooth', vol: 0.16, to: 150 }); },
    hit() { tone(160, 0, 0.35, { type: 'square', vol: 0.25, to: 50 }); },
    slip() { tone(700, 0, 0.35, { type: 'sine', vol: 0.25, to: 200 }); },
    dark() { tone(110, 0, 0.5, { type: 'sine', vol: 0.3, to: 70 }); },
    reveal() { tone(392, 0, 0.18, { type: 'triangle', vol: 0.25 }); tone(523, 0.1, 0.35, { type: 'triangle', vol: 0.25 }); }       // Siegerehrung: Platz erscheint
  };
}
