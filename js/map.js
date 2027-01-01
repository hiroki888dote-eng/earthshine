// ============================================================
// map.js … 軌道図（上から見た地球・月・宇宙船の位置）。指やマウスで回せる
// ============================================================
import { V, moonPos } from './ephem.js';
export class OrbitMap {
  constructor(el) {
    this.el = el; this.c = document.createElement('canvas'); el.append(this.c); this.rot = .3; this.tilt = .95; this.zoom = 1; this.focus = 'all'; const P = new Map(); let pd = 0;
    this.c.addEventListener('pointerdown', (e) => { P.set(e.pointerId, [e.clientX, e.clientY]); this.c.setPointerCapture(e.pointerId); pd = 0; });
    this.c.addEventListener('pointermove', (e) => { const o = P.get(e.pointerId); if (!o) return; const dx = e.clientX - o[0], dy = e.clientY - o[1]; P.set(e.pointerId, [e.clientX, e.clientY]); if (P.size === 1) { this.rot += dx * .006; this.tilt = Math.max(.08, Math.min(1.5, this.tilt + dy * .005)); } else { const a = [...P.values()], d = Math.hypot(a[0][0] - a[1][0], a[0][1] - a[1][1]); if (pd) this.zoom = Math.max(.6, Math.min(40, this.zoom * d / pd)); pd = d; } });
    const up = (e) => { P.delete(e.pointerId); pd = 0; }; this.c.addEventListener('pointerup', up); this.c.addEventListener('pointercancel', up); this.c.addEventListener('wheel', (e) => { e.preventDefault(); this.zoom = Math.max(.6, Math.min(40, this.zoom * Math.exp(-e.deltaY * .0012))); }, { passive: false });
  }
  set(m) { // 旅の道すじを先に計算しておく
    this.m = m; this.path = []; const t0 = m.ev.tli, t1 = m.ev.home; for (let t = t0, n = 0; n < 4000; n++) { const near = t > m.ev.loi && t < m.ev.teiEnd, g = near ? null : m.geo(t); this.path.push([t, near ? moonPos(t) : g.r]); if (t >= t1) break; const c = near ? 1e9 : Math.min(V.len(g.r) / V.len(g.v), V.len(V.sub(g.r, moonPos(t))) / 1.5) * 40; t = Math.min(t1, t + Math.max(5e3, Math.min((t1 - t0) / 700, c))); }   // 地球や月の近くほど細かく点をとる
    this.moon = []; for (let i = 0; i <= 120; i++) { const t = m.launchMs + (t1 - m.launchMs) * i / 120; this.moon.push([t, moonPos(t)]); }
    const a = moonPos(m.launchMs), b = moonPos(m.launchMs + 5 * 864e5); this.N = V.norm(V.cross(a, b)); this.X = V.norm(moonPos(m.ev.loi)); this.X = V.norm(V.mad(this.X, this.N, -V.dot(this.X, this.N))); this.Y = V.cross(this.N, this.X);
    // 月のまわりの1周
    const L = (t0, n) => { const r = []; for (let i = 0; i <= n; i++) { const t = t0 + 7100e3 * i / n; r.push(m.seleno(t).r); } return r; }; this.llo = L(m.ev.loiEnd + 600e3, 90); const E = []; for (let i = 0; i <= 90; i++) E.push(m.geo(m.ev.seco + 5500e3 * i / 90).r); this.leo = E;
  }
  draw(ms) {
    const m = this.m; if (!m) return; const d = Math.min(2, devicePixelRatio || 1), w = this.el.clientWidth, h = this.el.clientHeight; if (!w) return; const c = this.c; if (c.width !== Math.round(w * d) || c.height !== Math.round(h * d)) { c.width = Math.round(w * d); c.height = Math.round(h * d); c.style.width = w + 'px'; c.style.height = h + 'px'; }
    const g = c.getContext('2d'); g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, w, h); const s = m.state(Math.max(m.t0, Math.min(m.t1, ms))), M = moonPos(ms), ship = s.center === 'E' ? s.r : V.add(s.r, M); const F = this.focus; let cen = V.mul(this.X, 200000), span = 470000; if (F === 'earth') { cen = [0, 0, 0]; span = 21000; } if (F === 'moon') { cen = M; span = 6200; } if (F === 'ship') { cen = ship; span = Math.max(4000, 2.6 * Math.min(V.len(ship), V.len(V.sub(ship, M)))); }
    const cr = Math.cos(this.rot), sr = Math.sin(this.rot), st = Math.sin(this.tilt), ct = Math.cos(this.tilt); let k = Math.min(w, h * 1.25) / span * this.zoom * .92;
    if (F === 'all') { // 道すじと月の通り道が、向きを変えてもすべて枠に入るように合わせる
      let a = 1e9, b = -1e9, e = 1e9, f = -1e9; for (const [, p] of [...this.path.filter((_, i) => i % 9 === 0), ...this.moon, [0, [0, 0, 0]]]) { const x = V.dot(p, this.X), y = V.dot(p, this.Y), z = V.dot(p, this.N), X = x * cr - y * sr, Y = (x * sr + y * cr) * st + z * ct; a = Math.min(a, X); b = Math.max(b, X); e = Math.min(e, Y); f = Math.max(f, Y); }
      const X = (a + b) / 2, Y = (e + f) / 2; k = Math.min((w - 110) / (b - a), (h - 90) / (f - e)) * this.zoom; const u = Y * st, v = Y * ct; cen = V.add(V.add(V.mul(this.X, X * cr + u * sr), V.mul(this.Y, -X * sr + u * cr)), V.mul(this.N, v)); }
    const pr = (p) => { const q = V.sub(p, cen), x = V.dot(q, this.X), y = V.dot(q, this.Y), z = V.dot(q, this.N); const X = x * cr - y * sr, Y = x * sr + y * cr; return [w / 2 + X * k, h / 2 - (Y * st + z * ct) * k, -Y * ct + z * st]; };
    const line = (a, col, wd, dash) => { g.beginPath(); a.forEach((p, i) => { const q = pr(p); i ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1]); }); g.strokeStyle = col; g.lineWidth = wd; g.setLineDash(dash || []); g.stroke(); g.setLineDash([]); };
    line(this.moon.map((x) => x[1]), '#8d95a344', 1); const past = this.path.filter((x) => x[0] <= ms).map((x) => x[1]), fut = this.path.filter((x) => x[0] > ms).map((x) => x[1]); if (ms > m.ev.tli && ms < m.ev.home) { past.push(ship); fut.unshift(ship); } if (fut.length > 1) line(fut, '#e6c88f88', 1.2, [4, 5]); if (past.length > 1) line(past, '#e6c88f', 2);
    if (F === 'earth') line(this.leo, '#7fa6d8aa', 1.2); if (F === 'moon') line(this.llo.map((p) => V.add(p, M)), '#7fa6d8aa', 1.2);
    // 1日ごとの目盛り
    g.font = '11px "Hiragino Sans","Yu Gothic UI",sans-serif'; if (F === 'all' || F === 'ship') for (let i = 1; i < 16; i++) { const t = m.launchMs + i * 864e5; if (t > m.ev.home || (t > m.ev.loi && t < m.ev.teiEnd)) continue; const q = pr(m.geo(t).r); g.fillStyle = t < ms ? '#e6c88f' : '#a9b0bb'; g.beginPath(); g.arc(q[0], q[1], 2.4, 0, 7); g.fill(); g.fillText(i + '日目', q[0] + 7, q[1] + 4); }
    const ball = (p, R, c1, c2, name, min) => { const q = pr(p), r = Math.max(min, R * k), sd = this.sun ? pr(V.add(p, V.mul(this.sun, 1e5))) : [q[0] + 1, q[1]]; const a = Math.atan2(sd[1] - q[1], sd[0] - q[0]); const gr = g.createRadialGradient(q[0] + Math.cos(a) * r * .5, q[1] + Math.sin(a) * r * .5, r * .1, q[0], q[1], r * 1.05); gr.addColorStop(0, c1); gr.addColorStop(1, c2); g.fillStyle = gr; g.beginPath(); g.arc(q[0], q[1], r, 0, 7); g.fill(); g.fillStyle = '#eef0f3'; g.font = '13px "Hiragino Sans","Yu Gothic UI",sans-serif'; g.fillText(name, q[0] + r + 7, q[1] + r * .2 + 4); };
    ball([0, 0, 0], 6371, '#a9cdf5', '#17325a', '地球', 7); ball(M, 1737, '#f2eee4', '#4b4a48', '月', 4.5); const q = pr(ship); g.strokeStyle = '#fff'; g.lineWidth = 1.6; g.beginPath(); g.arc(q[0], q[1], 7, 0, 7); g.stroke(); g.fillStyle = '#fff'; g.beginPath(); g.arc(q[0], q[1], 2.4, 0, 7); g.fill(); g.font = 'bold 13px "Hiragino Sans","Yu Gothic UI",sans-serif'; const below = F !== 'earth' && F !== 'moon'; g.fillText('アースシャイン', q[0] + 12, q[1] + (below ? -9 : 4));
    // ものさし
    const u = [100, 200, 500, 1000, 2000, 5000, 1e4, 2e4, 5e4, 1e5, 2e5].find((x) => x * k > 60) || 2e5; g.strokeStyle = '#a9b0bb'; g.lineWidth = 1; g.beginPath(); g.moveTo(18, h - 20); g.lineTo(18, h - 15); g.lineTo(18 + u * k, h - 15); g.lineTo(18 + u * k, h - 20); g.stroke(); g.fillStyle = '#a9b0bb'; g.font = '12px "Hiragino Sans","Yu Gothic UI",sans-serif'; g.fillText(u >= 1e4 ? u / 1e4 + '万km' : u.toLocaleString() + 'km', 20, h - 24);
  }
}
