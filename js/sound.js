// ============================================================
// sound.js … 音はすべてその場で計算して作る（録音は使わない）
//   宇宙には空気がないので、船の外の視点では音が聞こえない。船内では床から伝わる音が聞こえる
// ============================================================
export class Sound {
  constructor() { this.on = false; this.vol = .7; }
  start() {
    if (this.x) { this.x.resume(); return; } const x = this.x = new (window.AudioContext || window.webkitAudioContext)(); const out = this.out = x.createGain(); out.gain.value = this.on ? this.vol : 0; const lim = x.createDynamicsCompressor(); out.connect(lim).connect(x.destination);
    // 雑音のもと（茶色い雑音＝低くゴーッという音）
    const n = x.sampleRate * 4, bf = x.createBuffer(1, n, x.sampleRate), wh = x.createBuffer(1, n, x.sampleRate), d = bf.getChannelData(0), e = wh.getChannelData(0); let l = 0; for (let i = 0; i < n; i++) { const w = Math.random() * 2 - 1; e[i] = w; l = (l + .02 * w) / 1.02; d[i] = l * 3.4; } for (let i = 0; i < 4000; i++) { const k = i / 4000; d[i] = d[i] * k + d[n - 4000 + i] * (1 - k); }
    const mk = (buf, type, f, q = .7) => { const s = x.createBufferSource(); s.buffer = buf; s.loop = true; const fl = x.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = q; const g = x.createGain(); g.gain.value = 0; s.connect(fl).connect(g).connect(out); s.start(0, Math.random() * 3); return { f: fl, g: g.gain }; };
    this.rum = mk(bf, 'lowpass', 120); this.roar = mk(wh, 'lowpass', 500); this.air = mk(wh, 'bandpass', 420, .4); this.hum = mk(bf, 'lowpass', 260); this.fan = mk(wh, 'bandpass', 900, .5); this.br = mk(wh, 'bandpass', 700, 1.1);
  }
  set(k, v, t = .25) { this[k].g.setTargetAtTime(v, this.x.currentTime, t); }
  // 毎フレーム、場面に合わせて音量を変える
  update(o) {
    if (!this.x) return; this.out.gain.setTargetAtTime(this.on ? this.vol : 0, this.x.currentTime, .1); const inside = o.view === 'cabin', room = o.view === 'room', eva = o.view === 'walk', inAir = o.rho > .02 && (o.view === 'ground' || o.view === 'ext'); const far = o.view === 'ground' ? Math.min(1, 700 / Math.max(500, o.dist || 700)) : .8;
    this.set('rum', inside ? o.f1 * .9 + o.f2 * .38 + Math.min(1, o.heat) * .5 : inAir ? (o.f1 + o.f2 * .7) * far * 1.1 : eva ? 0 : 0); this.set('roar', inside ? o.f1 * .035 * Math.min(1, o.rho * 4 + .15) + o.f2 * .006 : inAir ? (o.f1 * .28 + o.f2 * .14) * far : 0); this.set('air', inside ? Math.min(1, o.heat * .8 + o.q) * .07 : 0); this.air.f.frequency.setTargetAtTime(300 + 400 * Math.min(1, o.q), this.x.currentTime, .3);
    this.set('hum', inside ? .10 : room ? .07 : eva ? .05 : 0); this.set('fan', inside ? .006 : room ? .004 : eva ? .010 : 0); const b = Math.sin(o.time * (o.run ? 2.6 : 1.5)); this.set('br', eva ? Math.max(0, b) ** 2 * .035 + Math.max(0, -b) ** 2 * .022 : 0, .08); this.br.f.frequency.setTargetAtTime(b > 0 ? 900 : 520, this.x.currentTime, .1);
  }
  tone(f, t, d, v = .08) { if (!this.x || !this.on) return; const o = this.x.createOscillator(), g = this.x.createGain(), n = this.x.currentTime + t; o.frequency.value = f; o.type = 'sine'; g.gain.setValueAtTime(0, n); g.gain.linearRampToValueAtTime(v, n + .02); g.gain.exponentialRampToValueAtTime(.0004, n + d); o.connect(g).connect(this.out); o.start(n); o.stop(n + d + .05); }
  chime() { this.tone(659, 0, 1.4); this.tone(880, .22, 1.8); }
  step() { if (!this.x || !this.on) return; const s = this.x.createBufferSource(); s.buffer = this.x.createBuffer(1, 3000, this.x.sampleRate); const d = s.buffer.getChannelData(0); let l = 0; for (let i = 0; i < 3000; i++) { l = l * .93 + (Math.random() * 2 - 1) * .07; d[i] = l * Math.exp(-i / 700) * 2.4; } const g = this.x.createGain(); g.gain.value = .35; s.connect(g).connect(this.out); s.start(); }
}
