// ============================================================
// mission.js … 出発から帰還までの「旅の道すじ」を計算する部品
//   ・地球・月・太陽の重力を入れて、宇宙船の動きを少しずつ積み上げて求める
//   ・ロケットの噴射も「何秒間どちら向きに押すか」まで計算する
//   ・行き先に正しく届くまで、噴射の向きと長さを自動で調整する（ニュートン法）
//   座標は J2000赤道座標、単位は km・秒。
// ============================================================
import { V, M3, MU_E, MU_M, MU_S, R_E, R_M, J2_E, OMEGA_E, G0, moonPos, moonVel, sunPos, earthMatrix, moonMatrix,
  earthFixed, moonFixed, hermite, hermiteV } from './ephem.js';

// ---- 出発できる発射場（すべて2026年現在ある、または整備中の場所） ----
export const SITES = [
  { id: 'tanegashima', name: '種子島宇宙センター', place: '日本・鹿児島県', lat: 30.4008, lon: 130.9753, tz: 'Asia/Tokyo', note: 'H3ロケットの発射場。海に囲まれ「世界一美しい発射場」とも呼ばれます。' },
  { id: 'taiki', name: '北海道スペースポート', place: '日本・北海道大樹町', lat: 42.5060, lon: 143.4560, tz: 'Asia/Tokyo', note: '東と南に太平洋が開けた、民間にひらかれた宇宙港です。' },
  { id: 'kennedy', name: 'ケネディ宇宙センター', place: 'アメリカ・フロリダ州', lat: 28.6084, lon: -80.6043, tz: 'America/New_York', note: 'アポロ11号もアルテミスⅡも、ここから月へ向かいました。' },
  { id: 'starbase', name: 'スターベース', place: 'アメリカ・テキサス州', lat: 25.9970, lon: -97.1550, tz: 'America/Chicago', note: '大型の再使用ロケットを開発している、メキシコ湾岸の基地です。' },
  { id: 'kourou', name: 'ギアナ宇宙センター', place: 'フランス領ギアナ', lat: 5.2390, lon: -52.7680, tz: 'America/Cayenne', note: '赤道に近く、地球の自転の勢いをいちばん借りやすい発射場です。' },
  { id: 'sriharikota', name: 'サティシュ・ダワン宇宙センター', place: 'インド・スリハリコタ', lat: 13.7199, lon: 80.2304, tz: 'Asia/Kolkata', note: '月の南極近くに降りたチャンドラヤーン3号の出発地です。' },
  { id: 'mahia', name: 'マヒア半島発射場', place: 'ニュージーランド', lat: -39.2615, lon: 177.8649, tz: 'Pacific/Auckland', note: '南半球にある民間の発射場。月の小型探査機もここから飛びました。' },
];
// ---- 月の目的地：マラパート山の頂上（南緯86度。いつも地球が見えやすい山） ----
export const BASE = { name: 'マラパート山 月面基地', lat: -85.98383, lon: 2.35680, h: 5.150 };

// ---- 機体の性能（EARTHSHINE）。計器の数字もここから計算する ----
//   60年後（2087年ごろ）を想像した船。宇宙での主エンジンは、原子炉で熱くした水素を噴き出す「核熱ロケット」
export const SHIP = {
  veVac: 8.83,        // 主エンジンの排気速度 [km/s]（比推力900秒。今の水素エンジンの約2倍）
  veAsc: 4.55,        // 地球からの上昇では、液体酸素も混ぜて力を増す。そのぶん燃費は下がる [km/s]
  dry: 110,           // 燃料を除いた重さ [t]（乗員・荷物・原子炉こみ）
  prop: 120,          // 地球の軌道で受け取る液体水素 [t]
  moonProp: 48,       // 月の基地で足す液体水素 [t]
  thrust: 1600,       // 主エンジン3基の合計推力 [kN]
};

const S = 1000;                       // ミリ秒→秒
const smooth = (x) => { x = Math.max(0, Math.min(1, x)); return x * x * x * (x * (x * 6 - 15) + 10); };
const dsmooth = (x) => (x <= 0 || x >= 1) ? 0 : 30 * x * x * (x - 1) * (x - 1);

// ------------------------------------------------------------
// 1. 重力による加速度（位置 r は地球中心から。ms は時刻）
// ------------------------------------------------------------
function accelE(r, ms, useMoon = 1) {
  const r2 = V.dot(r, r), r1 = Math.sqrt(r2), k = -MU_E / (r2 * r1);
  let a = [k * r[0], k * r[1], k * r[2]];
  if (r1 < 60000) {                       // 地球の近くだけ、赤道のふくらみ(J2)を入れる
    const z2 = r[2] * r[2] / r2, f = 1.5 * J2_E * MU_E * R_E * R_E / (r2 * r2 * r1);
    a[0] += f * r[0] * (5 * z2 - 1); a[1] += f * r[1] * (5 * z2 - 1); a[2] += f * r[2] * (5 * z2 - 3);
  }
  const m = moonPos(ms), s = sunPos(ms);
  const third = (p, mu, direct) => {      // ほかの天体が船と地球を引っぱる力の差
    const d = V.sub(p, r), dl = V.len(d), pl = V.len(p), kd = direct * mu / dl ** 3, kp = mu / pl ** 3;
    a[0] += kd * d[0] - kp * p[0]; a[1] += kd * d[1] - kp * p[1]; a[2] += kd * d[2] - kp * p[2];
  };
  if (useMoon) third(m, MU_M * useMoon, 1);
  third(s, MU_S, 1);
  return a;
}
// 月の中心から見た座標での加速度
function accelM(r, ms) {
  const r1 = V.len(r), k = -MU_M / r1 ** 3;
  let a = [k * r[0], k * r[1], k * r[2]];
  const m = moonPos(ms), s = sunPos(ms);
  for (const [p, mu] of [[V.mul(m, -1), MU_E], [V.sub(s, m), MU_S]]) {
    const d = V.sub(p, r), dl = V.len(d), pl = V.len(p), kd = mu / dl ** 3, kp = mu / pl ** 3;
    a[0] += kd * d[0] - kp * p[0]; a[1] += kd * d[1] - kp * p[1]; a[2] += kd * d[2] - kp * p[2];
  }
  return a;
}

// ------------------------------------------------------------
// 2. 少しずつ進める計算（ルンゲ・クッタ法）
//    opt.thrust(r,v,ms,tau) で噴射、opt.stop で終了条件、opt.out に記録
// ------------------------------------------------------------
function propagate(center, r, v, ms0, ms1, opt = {}) {
  const useMoon = opt.useMoon ?? 1, dir = ms1 >= ms0 ? 1 : -1;
  const g = center === 'E' ? (r, t) => accelE(r, t, useMoon) : accelM;
  const f = opt.thrust ? (r, v, t) => V.add(g(r, t), opt.thrust(r, v, t)) : (r, v, t) => g(r, t);
  let t = ms0; const out = opt.out;
  if (out) out.push([t, r, v]);
  let prev = opt.stop ? opt.stop(r, v, t) : 0;
  for (let n = 0; n < 60000 && (ms1 - t) * dir > 1e-6; n++) {
    const rm = V.len(r); let h;
    if (center === 'E') {
      const dm = V.len(V.sub(r, moonPos(t)));
      h = 0.018 * Math.min(Math.sqrt(rm ** 3 / MU_E), Math.sqrt(dm ** 3 / MU_M));
    } else h = 0.02 * Math.sqrt(rm ** 3 / MU_M);
    if (opt.maxStep) h = Math.min(h, opt.maxStep);
    h = Math.min(h, 1800, Math.abs(ms1 - t) / S) * dir;
    const step = (h) => {
      const H = h * S, a1 = f(r, v, t), v2 = V.mad(v, a1, h / 2), a2 = f(V.mad(r, v, h / 2), v2, t + H / 2);
      const v3 = V.mad(v, a2, h / 2), a3 = f(V.mad(r, v2, h / 2), v3, t + H / 2), v4 = V.mad(v, a3, h), a4 = f(V.mad(r, v3, h), v4, t + H);
      const w = h / 6;
      return [[r[0] + w * (v[0] + 2 * v2[0] + 2 * v3[0] + v4[0]), r[1] + w * (v[1] + 2 * v2[1] + 2 * v3[1] + v4[1]), r[2] + w * (v[2] + 2 * v2[2] + 2 * v3[2] + v4[2])],
        [v[0] + w * (a1[0] + 2 * a2[0] + 2 * a3[0] + a4[0]), v[1] + w * (a1[1] + 2 * a2[1] + 2 * a3[1] + a4[1]), v[2] + w * (a1[2] + 2 * a2[2] + 2 * a3[2] + a4[2])]];
    };
    let [rn, vn] = step(h);
    if (opt.stop) {
      const s = opt.stop(rn, vn, t + h * S);
      if (prev < 0 && s >= 0) {           // 終了条件をまたいだら、その瞬間を二分法でさがす
        let lo = 0, hi = h;
        for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2, [a, b] = step(m); if (opt.stop(a, b, t + m * S) >= 0) hi = m; else lo = m; }
        [rn, vn] = step(hi); t += hi * S; if (out) out.push([t, rn, vn]); return { r: rn, v: vn, t, hit: true };
      }
      prev = s;
    }
    r = rn; v = vn; t += h * S;
    if (out) out.push([t, r, v]);
  }
  return { r, v, t, hit: false };
}

// ------------------------------------------------------------
// 3. ニュートン法（未知数を少しずつ動かして、目標とのずれを0にする）
// ------------------------------------------------------------
function solveLin(M, b) {
  const n = b.length, A = M.map((r, i) => [...r, b[i]]);
  for (let i = 0; i < n; i++) {
    let p = i; for (let k = i + 1; k < n; k++) if (Math.abs(A[k][i]) > Math.abs(A[p][i])) p = k;
    [A[i], A[p]] = [A[p], A[i]];
    for (let k = 0; k < n; k++) if (k !== i) { const q = A[k][i] / A[i][i]; for (let j = i; j <= n; j++) A[k][j] -= q * A[i][j]; }
  }
  return A.map((r, i) => r[n] / r[i]);
}
function newton(fn, x, dx, scale, tol, iters = 25, maxStep = null) {
  let e = fn(x), norm = (e) => Math.hypot(...e.map((q, i) => q / scale[i]));
  for (let it = 0; it < iters && norm(e) > tol; it++) {
    const J = e.map(() => []);
    for (let j = 0; j < x.length; j++) { const y = x.slice(); y[j] += dx[j]; const q = fn(y); for (let i = 0; i < e.length; i++) J[i][j] = (q[i] - e[i]) / dx[j]; }
    let s = solveLin(J, e.map((q) => -q));
    if (maxStep) { const m = Math.max(...s.map((q, i) => Math.abs(q) / maxStep[i])); if (m > 1) s = s.map((q) => q / m); }
    let k = 1, y, q;
    for (let b = 0; b < 8; b++) { y = x.map((a, i) => a + k * s[i]); q = fn(y); if (norm(q) < norm(e)) break; k *= 0.5; }
    x = y; e = q;
  }
  return { x, e, err: norm(e) };
}

// 噴射による加速度（燃料が減るほど強くなる）
const burnAcc = (a0, tau, ve) => a0 / Math.max(0.15, 1 - a0 * tau / ve);
const burnTime = (dv, a0, ve) => ve / a0 * (1 - Math.exp(-dv / ve));

// ------------------------------------------------------------
// 4. 打ち上げ（2段式）。鉛直面の中の動きを推力・重力・空気抵抗で計算する
// ------------------------------------------------------------
const LEO_ALT = 220;                                   // 待機軌道の高さ [km]
export const ASC = { pitchStart: 14, meco: 158, sep: 162, ses: 166 };   // 打上げ後の秒
function ascentSim(vx0, A, B, rec) {
  // vx0: 地球の自転でもらう横向きの速さ。A,B: 2段目の「線形正接則」の係数
  let h = 0, vr = 0, vt = vx0, ang = 0, t = 0, r0 = R_E, maxQ = 0;
  const dt = 0.5, rt = R_E + LEO_ALT, vc = Math.sqrt(MU_E / rt);
  const f = (t, h, vr, vt) => {
    const r = r0 + h, rho = 1.225 * Math.exp(-h / 7.6), vrel = Math.hypot(vr, vt - vx0);
    let a, pitch;
    if (t < ASC.meco) {                                // 1段目：推力重量比1.4で離陸
      const m = 1 - t / 215; a = 1.42 * G0 * (1 + 0.1 * Math.min(1, h / 30)) / m;
      const q = 0.5 * rho * vrel * vrel * 1e3;         // 動圧 [kPa]
      if (q > 24) a *= Math.max(0.68, 1 - (q - 24) * 0.05);   // 最大動圧付近でエンジンを絞る
      a = Math.min(a, 3.1 * G0);
      const u = smooth((t - ASC.pitchStart) / 190); pitch = Math.PI / 2 * (1 - 0.92 * u);
      a -= q * 1e-3 * 0.0011;                          // 空気抵抗（ごく大まか）
    } else if (t < ASC.ses) { a = 0; pitch = 0.4; }
    else { const tau = t - ASC.ses; a = burnAcc(0.92 * G0, tau, SHIP.veAsc); a = Math.min(a, 3.2 * G0); pitch = Math.atan(A - B * tau); }
    return [vr, a * Math.sin(pitch) - MU_E / (r * r) + vt * vt / r, a * Math.cos(pitch) - vr * vt / r, vt / r, a, pitch];
  };
  if (rec) rec.push([0, 0, 0, 0, vx0]);
  for (let n = 0; n < 2400; n++) {
    const k1 = f(t, h, vr, vt), k2 = f(t + dt / 2, h + k1[0] * dt / 2, vr + k1[1] * dt / 2, vt + k1[2] * dt / 2);
    const k3 = f(t + dt / 2, h + k2[0] * dt / 2, vr + k2[1] * dt / 2, vt + k2[2] * dt / 2), k4 = f(t + dt, h + k3[0] * dt, vr + k3[1] * dt, vt + k3[2] * dt);
    const w = (i) => (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]) / 6;
    let q = 1; const vt1 = vt + w(2) * dt;
    if (vt1 >= vc && t > 200) q = (vc - vt) / (vt1 - vt);
    h += w(0) * dt * q; vr += w(1) * dt * q; vt += w(2) * dt * q; ang += w(3) * dt * q; t += dt * q;
    if (h < 0) h = 0;
    if (rec) rec.push([t, h, vr, ang, vt]);
    if (q < 1) break;
  }
  return { t, h, vr, ang, vt };
}
function solveAscent(vx0) {
  const s = newton(([A, B]) => { const o = ascentSim(vx0, A, B * 1e-3); return [o.h - LEO_ALT, o.vr]; }, [0.55, 1.6], [0.002, 0.01], [1, 0.005], 1e-3, 40, [0.2, 0.6]);
  const rec = []; const end = ascentSim(vx0, s.x[0], s.x[1] * 1e-3, rec);
  return { rec, end, err: s.err };
}
// 表の値をなめらかに読む（rec の 1列目=高さ,2列目=その速さ / 3列目=角度）
function readTable(rec, t) {
  let lo = 0, hi = rec.length - 1; if (t <= rec[0][0]) return { h: rec[0][1], ang: rec[0][3] }; if (t >= rec[hi][0]) return { h: rec[hi][1], ang: rec[hi][3] };
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (rec[m][0] <= t) lo = m; else hi = m; }
  const a = rec[lo], b = rec[hi], H = b[0] - a[0], u = (t - a[0]) / H, u2 = u * u, u3 = u2 * u;
  const q = (p0, v0, p1, v1) => (2 * u3 - 3 * u2 + 1) * p0 + (u3 - 2 * u2 + u) * H * v0 + (3 * u2 - 2 * u3) * p1 + (u3 - u2) * H * v1;
  return { h: q(a[1], a[2], b[1], b[2]), ang: q(a[3], a[5], b[3], b[5]) };
}

// ------------------------------------------------------------
// 5. 記録した点列から、好きな時刻の位置と速度を取り出す
// ------------------------------------------------------------
class Track {
  constructor(center, pts) { this.center = center; this.p = pts; this.t0 = pts[0][0]; this.t1 = pts[pts.length - 1][0]; }
  at(ms) {
    const p = this.p; let lo = 0, hi = p.length - 1; ms = Math.max(this.t0, Math.min(this.t1, ms));
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (p[m][0] <= ms) lo = m; else hi = m; }
    const a = p[lo], b = p[hi], H = (b[0] - a[0]) / S || 1, u = (ms - a[0]) / (H * S);
    return { center: this.center, r: hermite(a[1], a[2], b[1], b[2], H, u), v: hermiteV(a[1], a[2], b[1], b[2], H, u) };
  }
}
class Func { // 数式で表した区間（打ち上げ・着陸など）
  constructor(center, t0, t1, fn) { this.center = center; this.t0 = t0; this.t1 = t1; this.fn = fn; }
  at(ms) {
    ms = Math.max(this.t0, Math.min(this.t1, ms)); const d = 50;
    const a = this.fn(Math.max(this.t0, ms - d)), b = this.fn(Math.min(this.t1, ms + d)), k = (Math.min(this.t1, ms + d) - Math.max(this.t0, ms - d)) / S;
    return { center: this.center, r: this.fn(ms), v: V.mul(V.sub(b, a), 1 / (k || 1)) };
  }
}

// 5次式：両端の「位置・速さ・加速度」をそろえてつなぐ
function quintic(x0, v0, a0, x1, v1, a1, H) {
  const c0 = x0, c1 = v0, c2 = a0 / 2, D = x1 - (c0 + c1 * H + c2 * H * H), Dv = v1 - (c1 + 2 * c2 * H), Da = a1 - 2 * c2;
  const c3 = (10 * D - 4 * Dv * H + 0.5 * Da * H * H) / H ** 3, c4 = (-15 * D + 7 * Dv * H - Da * H * H) / H ** 4, c5 = (6 * D - 3 * Dv * H + 0.5 * Da * H * H) / H ** 5;
  return (t) => c0 + t * (c1 + t * (c2 + t * (c3 + t * (c4 + t * c5))));
}

// ------------------------------------------------------------
// 6. 大気圏再突入（揚力の向きで飛ぶ距離を調整する「スキップ突入」）
// ------------------------------------------------------------
// 高さ・速さ・降下角を積分。bank: 揚力の上向き成分の割合を決める1つの数
function entrySim(v0, fpa0, h0, lvl, rec) {
  // 弾道係数 m/(CdA) と揚抗比。機体は腹を前に向けて降りる
  const BC0 = 480, LD = 0.55; let h = h0, v = v0, g = fpa0, s = 0, t = 0; const dt = 0.5; let peak = 0, minH1 = 0, skip = 0, dv = 0;
  if (rec) rec.push([0, h, v * Math.sin(g), 0, v, v * Math.cos(g) / (R_E + h), 0]);
  while (t < 3600) {
    const f = (h, v, g) => {
      const BC = v < .5 ? 220 + 260 * Math.max(0, (v - .12) / .38) : BC0;   // 遅くなると機体を真横に寝かせるので、空気をよく受ける
      const rho = density(h), D = 0.5 * rho * v * v * 1e6 / BC / 1e3, r = R_E + h, gr = MU_E / (r * r);  // D [km/s^2]
      // 目標の高さへ向かうように、揚力の上向き成分 u(-1〜1) を選ぶ
      let u;
      if (v > 1.2) {
        const hd = v > 7.6 ? lvl : 48 + (Math.min(v, 7.6) - 1.2) * 4.2;     // 目標高度：速いうちは lvl、遅くなると下げる
        const L = LD * D, vr = v * Math.sin(g);
        const want = (hd - h) * 0.0009 - vr * 0.055 + gr - v * v * Math.cos(g) ** 2 / r;       // ほしい上向き加速度
        u = Math.max(-1, Math.min(1, want / Math.max(1e-7, L)));
        if (h > 85) u = v > 8 ? 0.3 : 1;
      } else u = 0;
      const L = LD * D * u;
      return [v * Math.sin(g), -D - gr * Math.sin(g), (L / v) + (v / r - gr / v) * Math.cos(g), v * Math.cos(g) / r, D, L];
    };
    const k1 = f(h, v, g), k2 = f(h + k1[0] * dt / 2, v + k1[1] * dt / 2, g + k1[2] * dt / 2), k3 = f(h + k2[0] * dt / 2, v + k2[1] * dt / 2, g + k2[2] * dt / 2), k4 = f(h + k3[0] * dt, v + k3[1] * dt, g + k3[2] * dt);
    const w = (i) => (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]) / 6 * dt;
    const G = Math.hypot(k1[4], LD * k1[4]) / G0; if (G > peak) peak = G;
    h += w(0); v += w(1); g += w(2); s += w(3); t += dt;
    if (rec) rec.push([t, h, v * Math.sin(g), s, v, v * Math.cos(g) / (R_E + h), G]);
    if (h > 400 || (h < 0.85)) break;
  }
  return { t, h, v, g, s, peak };
}
export function density(h) { // 空気の濃さ [kg/m^3]（高さごとの代表値を対数でつなぐ）
  const T = [[0, 1.225], [10, 0.4135], [20, 0.0889], [30, 0.01841], [40, 3.996e-3], [50, 1.027e-3], [60, 3.097e-4], [70, 8.283e-5], [80, 1.846e-5], [90, 3.416e-6], [100, 5.604e-7], [110, 9.708e-8], [120, 2.222e-8], [150, 2.076e-9], [200, 2.541e-10], [300, 1.916e-11]];
  if (h <= 0) return 1.225; if (h >= 300) return 0;
  let i = 0; while (T[i + 1][0] < h) i++;
  const u = (h - T[i][0]) / (T[i + 1][0] - T[i][0]); return Math.exp(Math.log(T[i][1]) * (1 - u) + Math.log(T[i + 1][1]) * u);
}

// ------------------------------------------------------------
// 7. 旅の全行程を組み立てる
// ------------------------------------------------------------
const LLO = 100;            // 月を回る軌道の高さ [km]
const MAXD = 86400e3;

export function buildMission({ launchMs, siteId, stayDays = 3 }, progress = () => {}) {
  const site = SITES.find((s) => s.id === siteId) || SITES[0];
  const ev = {}, segs = [], info = { site, launchMs, stayDays };
  const siteE = (ms, h = 0) => M3.apply(earthMatrix(ms), earthFixed(site.lat, site.lon, h));
  const baseM = (ms) => M3.apply(moonMatrix(ms), moonFixed(BASE.lat, BASE.lon, BASE.h));

  // ===== A. 打ち上げの方位を決める =====
  progress('打ち上げ方位を計算しています');
  const refuelH = 3.0;                                   // 給液などに使う時間 [h]
  const tof = 3.25 * MAXD;                               // 月まで約3日と6時間
  const T0 = launchMs, rL = V.len(siteE(T0));
  const solvePlane = (Mdir, up, east, spin) => {
    // 面の法線 n を求める：n・M=0、n・up = -sin(δ)。東向き(n・北 >0)の解を選ぶ
    let del = 0, n, ang, vx, vy, asc;
    for (let i = 0; i < 12; i++) {
      const c = V.dot(Mdir, up), Mp = V.norm(V.mad(Mdir, up, -c)), Q = V.cross(up, Mp);
      // n = a*up + b*Mp + d*Q
      const a = -Math.sin(del), sM = Math.sqrt(Math.max(1e-9, 1 - c * c)); const b = -a * c / sM, d2 = 1 - a * a - b * b, d = Math.sqrt(Math.max(0, d2));
      const n1 = V.norm(V.add(V.add(V.mul(up, a), V.mul(Mp, b)), V.mul(Q, d))), n2 = V.norm(V.add(V.add(V.mul(up, a), V.mul(Mp, b)), V.mul(Q, -d)));
      n = V.dot(V.cross(n1, up), east) > V.dot(V.cross(n2, up), east) ? n1 : n2;
      const fwd = V.norm(V.cross(n, up)); vx = spin * V.dot(east, fwd); vy = spin * V.dot(east, n);
      asc = solveAscent(vx);
      const Te = asc.end.t; let y = 0; for (let k = 0; k < 400; k++) { const t = (k + 0.5) / 400 * Te; y += vy * (1 - smooth((t - 20) / (Te - 20))) * Te / 400; }
      const nd = -(-y) / R_E; if (Math.abs(nd - del) < 1e-7) { del = nd; break; } del = nd;
    }
    return { n, vx, vy, asc };
  };
  const up0 = V.norm(siteE(T0)), poleE = earthMatrix(T0)[2], east0 = V.norm(V.cross(poleE, up0));
  const spin = OMEGA_E * V.len(V.cross(poleE, siteE(T0)));
  // 地球のふくらみで軌道面が少しずつ回る分を先に見込む
  const tArr0 = T0 + refuelH * 3600e3 + 1.3 * 3600e3 + tof;
  let Mdir = V.norm(moonPos(tArr0)), pl, tTLI, leo, leoT, tArr, g0, aimM = Mdir, rI, vI, asc, vy, nA, Tasc, t1, ascFn;
  // 月へ行く道は「ほぼ半周」なので、軌道面が0.1度ずれるだけで大きな無駄になる。
  // そこで「打ち上げ→待機軌道」を実際に計算し、面と月のずれを測って方位を直す、を繰り返す
  const makeAscent = () => {
  pl = solvePlane(aimM, up0, east0, spin); nA = pl.n; asc = pl.asc; vy = pl.vy; info.ascErr = asc.err; info.inc = Math.acos(V.dot(nA, poleE)) * 180 / Math.PI;
  asc.rec.forEach((q) => { q[5] = q[4] / (R_E + q[1]); });        // 角速度
  Tasc = asc.end.t; const fwd0 = V.norm(V.cross(nA, up0));
  { const north0 = V.norm(V.cross(up0, east0)); info.azimuth = (Math.atan2(V.dot(fwd0, east0), V.dot(fwd0, north0)) * 180 / Math.PI + 360) % 360; }
  const yTab = [0]; { const N = 600; for (let k = 0; k < N; k++) { const t = (k + 0.5) / N * Tasc; yTab.push(yTab[k] + vy * (1 - smooth((t - 20) / (Tasc - 20))) * Tasc / N); } }
  const h0 = 0, rBase = rL;
  // 面内の「前」方向の基準：upを面へ落としたもの
  const upP = V.norm(V.mad(up0, nA, -V.dot(up0, nA))), fwP = V.cross(nA, upP), y0 = V.dot(siteE(T0), nA);
  ascFn = (ms) => {
    const t = (ms - T0) / S, q = readTable(asc.rec, t), f = t / Tasc * 600, i = Math.min(599, Math.max(0, Math.floor(f))), y = yTab[i] + (yTab[i + 1] - yTab[i]) * (f - i);
    // 半径は発射場の楕円体半径から、最後は軌道の半径へなめらかに移す
    const R = rBase + (R_E - rBase) * smooth(t / Tasc) + q.h, yy = y0 + y, rr = Math.sqrt(R * R - yy * yy);
    return V.add(V.mul(V.add(V.mul(upP, Math.cos(q.ang)), V.mul(fwP, Math.sin(q.ang))), rr), V.mul(nA, yy));
  };
  t1 = T0 + Tasc * S;
  rI = ascFn(t1); const uI = V.norm(rI); vI = V.mul(V.norm(V.cross(nA, uI)), Math.sqrt(MU_E / V.len(rI)));
  };
  makeAscent();
  const launchDone = () => { segs.push(new Func('E', T0, t1, ascFn));
  ev.launch = T0; ev.maxq = T0 + 62e3; ev.meco = T0 + ASC.meco * S; ev.sep = T0 + ASC.sep * S; ev.ses = T0 + ASC.ses * S; ev.seco = t1;
  asc.rec.forEach((q) => { const w = q[4] - pl.vx, dyn = 0.5 * 1.225 * Math.exp(-q[1] / 7.6) * (q[2] ** 2 + w * w); if (!(dyn <= (info.maxQ || 0))) { info.maxQ = dyn; ev.maxq = T0 + q[0] * S; } });
  };

  // ===== B. 地球を回りながら給液し、月へ向けて噴射(TLI) =====
  progress('月へ向かう噴射を計算しています');
  const aTLI = SHIP.thrust / (SHIP.dry + SHIP.prop) / 1000;       // 満タン時の加速度 [km/s^2]
  ev.dock = T0 + 1.55 * 3600e3; ev.undock = ev.dock + 1.45 * 3600e3;
  // 月へ行くには、月の反対側あたりで加速する。二体問題でおおよその位置と速度増分を出す
  const guess = (tA) => {
    const rM = V.len(moonPos(tA)), r0 = V.len(rI), TOF = tof / S;
    const timeTo = (e) => { const p = r0 * (1 + e), cn = (p / rM - 1) / e; if (Math.abs(cn) > 1) return 1e9; const a = r0 / (1 - e);
      const E = e < 1 ? 2 * Math.atan(Math.sqrt((1 - e) / (1 + e)) * Math.tan(Math.acos(cn) / 2)) : 2 * Math.atanh(Math.sqrt((e - 1) / (1 + e)) * Math.tan(Math.acos(cn) / 2));
      return e < 1 ? Math.sqrt(a ** 3 / MU_E) * (E - e * Math.sin(E)) : Math.sqrt((-a) ** 3 / MU_E) * (e * Math.sinh(E) - E); };
    let lo = (rM - r0) / (rM + r0) + 1e-6, hi = 1.3; if (Math.abs(lo - 1) < 1e-9) lo += 1e-6;
    for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (timeTo(m) > TOF) lo = m; else hi = m; }
    const e = (lo + hi) / 2, nu = Math.acos((r0 * (1 + e) / rM - 1) / e);
    return { nu, dv: Math.sqrt(MU_E * (1 + e) / r0) - Math.sqrt(MU_E / r0) };
  };
  let Boff = [0, 0, 0];                                 // 月の中心から「ねらう点」までのずれ [km]
  const findTLI = () => {
    leo = []; propagate('E', rI, vI, t1, t1 + 7.5 * 3600e3, { out: leo, maxStep: 40 }); leoT = new Track('E', leo);
    tArr = tArr0; g0 = guess(tArr); let n;
    for (let k = 0; k < 3; k++) { // 船の位置が「月から角度nuだけ手前」になる時刻をさがす
      const Mv = V.norm(moonPos(tArr)); let best = null, t = ev.undock + 0.2 * 3600e3, prev = null;
      const dAng = (t) => { const s = leoT.at(t); n = V.norm(V.cross(s.r, s.v)); const u = V.norm(s.r), Mp = V.norm(V.mad(Mv, n, -V.dot(Mv, n))); let a = Math.atan2(V.dot(V.cross(u, Mp), n), V.dot(u, Mp)); if (a < 0) a += 2 * Math.PI; return a - g0.nu; };
      for (; t < ev.undock + 2.0 * 3600e3; t += 20e3) { const d = dAng(t); if (prev !== null && prev >= 0 && d < 0 && prev - d < 1) { best = t - 20e3 * (-d) / (prev - d); break; } prev = d; }
      tTLI = best || t; tArr = tTLI + tof; g0 = guess(tArr); dAng(tTLI);
    }
    return V.mul(n, V.dot(n, V.norm(V.add(moonPos(tArr), Boff))));      // 面から見た月のずれ
  };
  const alignPlane = () => { for (let i = 0; i < 5; i++) { const off = findTLI(); if (V.len(off) < 2e-5) break; aimM = V.norm(V.add(aimM, off)); makeAscent(); if (i === 4) findTLI(); } };
  alignPlane();
  const shoot = (x, useMoon, tEnd, out, leoOut) => {
    // x = [噴射開始の遅れ(s), 速度増分(km/s), 横向きの角度(rad)]
    const dur = burnTime(x[1], aTLI, SHIP.veVac), ts = tTLI + (x[0] - dur * 0.5) * S, s0 = leoT.at(ts);
    const th = (r, v, t) => { const n = V.norm(V.cross(r, v)), d = V.add(V.mul(V.norm(v), Math.cos(x[2])), V.mul(n, Math.sin(x[2]))); return V.mul(d, burnAcc(aTLI, (t - ts) / S, SHIP.veVac)); };
    const b = propagate('E', s0.r, s0.v, ts, ts + dur * S, { thrust: th, maxStep: 10, out, useMoon });
    const e = propagate('E', b.r, b.v, b.t, tEnd, { useMoon, out: leoOut });
    return { ts, tb: b.t, dur, ...e };
  };
  // まず月の重力なしで月の中心に届く解を出し、次に月の重力を入れて狙いを合わせる
  const hitPoint = () => newton((x) => { const e = shoot(x, 0, tArr); return V.sub(e.r, V.add(moonPos(tArr), Boff)); }, [0, g0.dv, 0], [1, 1e-4, 1e-4], [1000, 1000, 1000], 1e-3, 20, [200, 0.05, 0.05]);
  let sol = hitPoint();
  const T_LOW = 100, rp = R_M + T_LOW;                  // 月面からの高さ（近月点）
  // 近月点の様子を双曲線の公式で求める
  const hyper = (r, v, mu, t) => {
    const h = V.cross(r, v), rl = V.len(r), en = V.dot(v, v) / 2 - mu / rl, evec = V.sub(V.mul(V.cross(v, h), 1 / mu), V.mul(r, 1 / rl)), e = V.len(evec), a = -mu / (2 * en), vinf = Math.sqrt(Math.max(1e-9, 2 * en));
    const n = V.norm(h), p = V.norm(evec), q = V.cross(n, p), nu = Math.acos(-1 / e);
    const Sin = V.add(V.mul(p, Math.cos(nu) * -1), V.mul(q, Math.sin(nu)));          // 入ってくる向き
    const Sout = V.add(V.mul(p, Math.cos(nu)), V.mul(q, Math.sin(nu)));              // 出ていく向き
    const b = V.len(h) / vinf, F = Math.asinh(V.dot(r, v) / Math.sqrt(-a * mu) / e), dt = Math.sqrt((-a) ** 3 / mu) * (e * Math.sinh(F) - F);
    return { h, n, e, a, vinf, Sin, Sout, b, rp: a * (1 - e), tp: t - dt * S };
  };
  const stayOrbitH = 20;                                 // 月を回ってから降りるまで [h]
  const targetN = (Svec, tLand, sgn) => V.mul(V.norm(V.cross(Svec, baseM(tLand))), sgn);
  const aim = (sgn) => (x) => {
    const tE = tArr - 14 * 3600e3, e = shoot(x, 1, tE), r = V.sub(e.r, moonPos(tE)), v = V.sub(e.v, moonVel(tE)), H = hyper(r, v, MU_M, tE);
    const n = targetN(H.Sin, tArr + stayOrbitH * 3600e3, sgn), bWant = rp * Math.sqrt(1 + 2 * MU_M / (rp * H.vinf ** 2)), Bw = V.mul(V.cross(H.Sin, n), bWant), B = V.mul(V.cross(H.Sin, H.n), H.b);
    const d = V.sub(B, Bw), X = V.norm(V.cross(H.Sin, [0, 0, 1])), Y = V.cross(H.Sin, X);
    return [V.dot(d, X), V.dot(d, Y), (H.tp - tArr) / S, d];
  };
  // 月のどちら側を通るか（sgn）を決め、ねらう点が軌道面の中に入るよう打ち上げ方位から合わせ直す
  const wantB = (sgn) => { const e = shoot(sol.x, 0, tArr), v = V.sub(e.v, moonVel(tArr)), Sd = V.norm(v), vi = V.len(v), n = targetN(Sd, tArr + stayOrbitH * 3600e3, sgn); return V.mul(V.cross(Sd, n), rp * Math.sqrt(1 + 2 * MU_M / (rp * vi * vi))); };
  const mUp = V.norm(moonPos(tArr)), sgn = V.dot(wantB(1), mUp) >= V.dot(wantB(-1), mUp) ? 1 : -1;   // 月の裏側を回りこむ側
  // 噴射の「横向き」はほぼ効かない（月がちょうど反対側にあるため）ので、
  // 噴射では時刻と強さだけを合わせ、横のずれは打ち上げ方位の側で消す
  let bestAim, Bfix = [0, 0, 0];
  for (let i = 0; i < 4; i++) {
    Boff = V.add(wantB(sgn), Bfix); alignPlane();
    const nT = () => { const s = leoT.at(tTLI); return V.norm(V.cross(s.r, s.v)); }, nn = nT();
    const f2 = (x) => { const [a, b, t, d] = aim(sgn)([x[0], x[1], 0]); return [V.dot(d, V.cross(nn, mUp)) + 0 * a * b, t]; };
    const g = i ? [bestAim.x[0], bestAim.x[1]] : [sol.x[0], g0.dv + 0.01];
    const q = newton(f2, g, [0.2, 2e-5], [10, 60], 1e-3, 20, [40, 0.01]);
    bestAim = { x: [q.x[0], q.x[1], 0], err: q.err, e: q.e };
    const d = aim(sgn)(bestAim.x)[3], off = V.dot(d, nn); info.tliOff = off; info.tliMiss = V.len(d);
    if (Math.abs(off) < 30) break;
    Bfix = V.mad(Bfix, nn, -off);
  }
  launchDone();
  info.tliErr = bestAim.err; info.tliX = bestAim.x; info.tliE = bestAim.e;
  const burn1 = [], coast = []; const sh = shoot(bestAim.x, 1, tArr - 14 * 3600e3, burn1, coast);
  // 実際に重力計算で近月点まで飛ばし、微修正（コース修正噴射 MCC）で高さをぴったり合わせる
  ev.tli = sh.ts; ev.tliEnd = sh.tb; info.tliDv = bestAim.x[1];
  segs.push(new Track('E', leo.filter((p) => p[0] < sh.ts).concat([[sh.ts, leoT.at(sh.ts).r, leoT.at(sh.ts).v]])), new Track('E', burn1));
  const tMcc = sh.tb + 24 * 3600e3; let cp = [];
  const s1 = propagate('E', burn1.at(-1)[1], burn1.at(-1)[2], sh.tb, tMcc, { out: cp }); segs.push(new Track('E', cp)); ev.mcc1 = tMcc;
  const toMoon = (dv, out, outM) => {                    // 月の引力圏に入ったら月中心の座標へ切り替える
    const tE = tArr - 14 * 3600e3, e = propagate('E', s1.r, V.add(s1.v, dv), tMcc, tE, { out });
    const r = V.sub(e.r, moonPos(tE)), v = V.sub(e.v, moonVel(tE));
    return propagate('M', r, v, tE, tArr + 4 * 3600e3, { out: outM, stop: (r, v) => V.dot(r, v) });
  };
  let nWant;
  const mcc = newton((x) => { const p = toMoon(x), n = V.norm(V.cross(p.r, p.v)); nWant = targetN(V.norm(p.v), tArr + stayOrbitH * 3600e3, Math.sign(V.dot(targetN(V.norm(p.v), tArr + stayOrbitH * 3600e3, 1), n)));
    return [V.len(p.r) - rp, V.dot(n, V.norm(baseM(tArr + stayOrbitH * 3600e3))) * R_M, (p.t - tArr) / S]; }, [0, 0, 0], [1e-6, 1e-6, 1e-6], [1, 1, 60], 1e-3, 15, [0.01, 0.01, 0.01]);
  info.mccErr = mcc.err; info.mccDv = V.len(mcc.x) * 1000;
  let oE = [], oM = []; const peri = toMoon(mcc.x, oE, oM); segs.push(new Track('E', oE));
  ev.soi = tArr - 14 * 3600e3; ev.peri = peri.t;

  // ===== C. 月の軌道に入る噴射(LOI) =====
  progress('月を回る軌道を計算しています');
  const mT = new Track('M', oM), vP = V.len(peri.v), aLOI = aTLI * Math.exp(info.tliDv / SHIP.veVac), dvL = vP - Math.sqrt(MU_M / rp), dL = burnTime(dvL, aLOI, SHIP.veVac);
  const loiShoot = (x, out) => { const ts = peri.t + (x[0] - dL / 2) * S, s0 = mT.at(ts);
    return { ts, ...propagate('M', s0.r, s0.v, ts, ts + dL * 2 * S, { out, maxStep: 5, thrust: (r, v, t) => { const u = V.norm(r), b = V.mul(V.norm(v), -1); return V.mul(V.norm(V.mad(b, u, x[1])), burnAcc(aLOI, (t - ts) / S, SHIP.veVac)); },
      stop: (r, v) => MU_M / V.len(r) - V.dot(v, v) / 2 - MU_M / (2 * (R_M + LLO)) }) }; };
  const loi = newton((x) => { const e = loiShoot(x); return [V.len(e.r) - (R_M + LLO), V.dot(e.r, e.v) / V.len(e.r) * 1000]; }, [0, 0], [1, 0.001], [1, 1], 1e-3, 20, [60, 0.1]);
  const loiP = [], le = loiShoot(loi.x, loiP); info.loiErr = loi.err;
  segs.push(new Track('M', oM.filter((p) => p[0] < le.ts).concat([[le.ts, mT.at(le.ts).r, mT.at(le.ts).v]])), new Track('M', loiP));
  ev.loi = le.ts; ev.loiEnd = le.t; info.loiDv = SHIP.veVac * -Math.log(1 - aLOI * (le.t - le.ts) / S / SHIP.veVac);

  // ===== D. 降下：軌道離脱(DOI)→動力降下(PDI)→着陸 =====
  progress('月面への降下を計算しています');
  const llo = []; propagate('M', le.r, le.v, le.t, le.t + 26 * 3600e3, { out: llo }); const lT = new Track('M', llo);
  const DR = 475 / R_M;                                  // 降下開始点から着陸点までの角度
  const downAng = (s, t) => { const n = V.norm(V.cross(s.r, s.v)), b = V.norm(baseM(t)), bp = V.norm(V.mad(b, n, -V.dot(b, n))), u = V.norm(s.r); let a = Math.atan2(V.dot(V.cross(u, bp), n), V.dot(u, bp)); return a < 0 ? a + 2 * Math.PI : a; };
  const Td = 528, Ta = 100, Tl = 40, Tv = 34;            // 減速 / 接近 / 最終 / 垂直降下 の秒数
  // 着陸予定の約20時間後に、降下開始点の180度手前を通る時刻をさがす
  let tDOI = le.t + (stayOrbitH - 2) * 3600e3, pa = null;
  for (; ; tDOI += 20e3) { const a = downAng(lT.at(tDOI), tDOI + 3600e3) - (Math.PI + DR); if (pa !== null && pa > 0 && a <= 0 && pa - a < 1) break; pa = a; if (tDOI > le.t + 25 * 3600e3) break; }
  const doiShoot = (x, out) => { const s = lT.at(tDOI + x[0] * S), v = V.mad(s.v, V.norm(s.v), -x[1]); return propagate('M', s.r, v, tDOI + x[0] * S, tDOI + 5400e3, { out, maxStep: 40, stop: (r, v, t) => (t - tDOI > 1200e3 ? V.dot(r, v) : -1) }); };
  const doi = newton((x) => { const e = doiShoot(x); return [V.len(e.r) - (R_M + 15), (downAng(e, e.t + 650e3) - DR) * R_M]; }, [0, 0.0195], [2, 1e-4], [1, 5], 1e-3, 20, [300, 0.004]);
  const dP = [], pdi = doiShoot(doi.x, dP); tDOI += doi.x[0] * S; info.doiErr = doi.err;
  segs.push(new Track('M', llo.filter((p) => p[0] < tDOI).concat([[tDOI, lT.at(tDOI).r, lT.at(tDOI).v]])), new Track('M', dP));
  ev.doi = tDOI; ev.pdi = pdi.t; ev.gate = pdi.t + Td * S; ev.vert = pdi.t + (Td + Ta + Tl) * S; ev.land = pdi.t + (Td + Ta + Tl + Tv) * S;
  const landPath = descentPath(pdi, ev, [Td, Ta, Tl, Tv]); segs.push(landPath);
  info.pdiAlt = V.len(pdi.r) - R_M;

  // ===== E. 月面滞在 → 月を離れる =====
  progress('帰り道を計算しています');
  const tAscN = ev.land + stayDays * MAXD;
  //   ふるさとの発射場が届かない位置にある日は、緯度の近い別の発射場へ降りる（実際の運用と同じ考え方）
  const others = SITES.filter((q) => q !== site && q.id !== 'mahia').sort((a, b) => Math.abs(a.lat - site.lat) - Math.abs(b.lat - site.lat));
  let ret = null, home = site;
  for (const h of [site, ...others]) {
    const hE = (ms, z = 0) => M3.apply(earthMatrix(ms), earthFixed(h.lat, h.lon, z));
    try { ret = planReturn(tAscN, h, hE, baseM, info, ev, progress); if (ret.entry.hit) { home = h; break; } } catch (e) { info.retNote = e.message; }
  }
  if (!ret) throw new Error('帰りの経路が見つかりません');
  info.home = home; const homeE = (ms, h = 0) => M3.apply(earthMatrix(ms), earthFixed(home.lat, home.lon, h));
  segs.push(new Func('M', ev.land, ev.ascent, baseM), ...ret.segs);
  info.entry = ret.entry;
  segs.sort((a, b) => a.t0 - b.t0);

  const m = { info, ev, segs, launchMs, siteId: site.id, stayDays, t0: T0, t1: ev.home, siteE, homeE, baseM,
    // 指定時刻の位置と速度。center は 'E'（地球中心）か 'M'（月中心）
    state(ms) {
      if (ms <= T0) { const r = siteE(ms); return { center: 'E', r, v: V.cross(V.mul(earthMatrix(ms)[2], OMEGA_E), r) }; }
      if (ms >= ev.home) { const r = homeE(ms); return { center: 'E', r, v: V.cross(V.mul(earthMatrix(ms)[2], OMEGA_E), r) }; }
      let i = this._i || 0; if (!(ms >= segs[i].t0 && ms < segs[i].t1)) { i = segs.findIndex((s) => ms < s.t1); if (i < 0) i = segs.length - 1; this._i = i; }
      return segs[i].at(ms);
    },
    // 地球中心の座標にそろえた位置と速度
    geo(ms) { const s = this.state(ms); return s.center === 'E' ? s : { center: 'E', r: V.add(s.r, moonPos(ms)), v: V.add(s.v, moonVel(ms)) }; },
    seleno(ms) { const s = this.state(ms); return s.center === 'M' ? s : { center: 'M', r: V.sub(s.r, moonPos(ms)), v: V.sub(s.v, moonVel(ms)) }; },
  };
  return m;
}

// ---- 月に固定した座標の中で、着陸点までの弧に沿って降りる ----
function descentPath(pdi, ev, [Td, Ta, Tl, Tv]) {
  const t0 = pdi.t, M0 = moonMatrix(t0), P = moonFixed(BASE.lat, BASE.lon, BASE.h), R = V.len(P), pB = V.norm(P);
  const r0 = M3.applyT(M0, pdi.r); const d = 1000, r1 = M3.applyT(moonMatrix(t0 + d), V.mad(pdi.r, pdi.v, 1)), v0 = V.sub(r1, r0);
  const u0 = V.norm(r0), n = V.norm(V.cross(u0, pB)), f0 = V.cross(n, u0), A = V.angle(u0, pB);
  const vf = V.dot(v0, f0), vn = V.dot(v0, n), vr = V.dot(v0, u0), rl = V.len(r0);
  // 前後方向：残り距離 x [km]（着陸点の高さで測る）、上下：着陸点からの高さ h [km]
  const x0 = A * R, vx0 = -vf * R / rl;
  const X = [quintic(x0, vx0, 0.0024, 5.6, -0.115, 0.0016, Td), quintic(5.6, -0.115, 0.0016, 0.10, -0.008, 0.0004, Ta), quintic(0.10, -0.008, 0.0004, 0, 0, 0, Tl), () => 0];
  const Hh = [quintic(rl - R, vr, -0.00002, 2.3, -0.042, 0.0003, Td), quintic(2.3, -0.042, 0.0003, 0.16, -0.009, 0.0002, Ta), quintic(0.16, -0.009, 0.0002, 0.03, -0.0014, 0, Tl), quintic(0.03, -0.0014, 0, 0, -0.0005, 0, Tv)];
  const D = [Td, Ta, Tl, Tv];
  const fn = (ms) => {
    let t = (ms - t0) / S, k = 0; while (k < 3 && t > D[k]) { t -= D[k]; k++; }
    const x = X[k](t), h = Hh[k](t), T = (ms - t0) / S, W = Td * 0.8, w = Math.min(1, T / W), y = vn * T * (1 - w) ** 3;   // 横ずれは減速中に消す
    const a = x / R, u = V.add(V.mul(pB, Math.cos(a)), V.mul(V.cross(n, pB), -Math.sin(a)));
    return M3.apply(moonMatrix(ms), V.mad(V.mul(u, R + h), n, y));
  };
  return new Func('M', t0, ev.land, fn);
}

// ---- 帰りの計画：月離陸 → 周回 → 地球へ噴射(TEI) → 再突入 → 出発地に着陸 ----
const EI_ALT = 122;                                       // 大気圏突入の高さ [km]
function planReturn(tAscN, site, siteE, baseM, info, ev, progress) {
  const segs = [], vePer = R_E + 52;                      // 空気がないと仮定したときの最接近距離
  const Tup = 440, waitRev = 2;                           // 上昇にかかる秒数、周回数
  // 1) 着地時刻をさがす：月→地球の弧の終わりに、ちょうど出発地が回ってくる時刻
  const tT0 = tAscN + 4.6 * 3600e3;                       // 噴射のおよその時刻
  const cand = [];
  const arc = (rM, TOF) => { // 近地点 vePer、月の距離から TOF 秒で近地点に来る軌道
    const tm = (e) => { const p = vePer * (1 + e), cn = (p / rM - 1) / e; if (Math.abs(cn) >= 1) return 1e9; const a = vePer / (1 - e), nu = Math.acos(cn);
      if (e < 1) { const E = 2 * Math.atan(Math.sqrt((1 - e) / (1 + e)) * Math.tan(nu / 2)); return Math.sqrt(a ** 3 / MU_E) * (E - e * Math.sin(E)); }
      const F = 2 * Math.atanh(Math.sqrt((e - 1) / (1 + e)) * Math.tan(nu / 2)); return Math.sqrt((-a) ** 3 / MU_E) * (e * Math.sinh(F) - F); };
    let lo = (rM - vePer) / (rM + vePer) + 1e-6, hi = 1.4; for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (tm(m) > TOF) lo = m; else hi = m; }
    const e = (lo + hi) / 2 + 1e-12, p = vePer * (1 + e); return { e, p, nu: Math.acos((p / rM - 1) / e), nuEI: Math.acos((p / (R_E + EI_ALT) - 1) / e) };
  };
  const EIflight = 1500;                                  // 突入から着地まで（あとで正確に計算）
  for (let t = tT0 + 2.75 * MAXD; t < tT0 + 4.3 * MAXD; t += 300e3) {
    const rm = moonPos(tT0), M = V.norm(rm), Sx = V.norm(siteE(t)), TOF = (t - tT0) / S - EIflight; const o = arc(V.len(rm), TOF);
    for (const sg of [1, -1]) {
      const n = V.mul(V.norm(V.cross(M, Sx)), sg); if (n[2] < 0.15) continue;      // 地球の自転と同じ向きに回る方だけ
      let ang = Math.atan2(V.dot(V.cross(M, Sx), n), V.dot(M, Sx)); if (ang < 0) ang += 2 * Math.PI;
      const range = (ang - (o.nu - o.nuEI)) * R_E;
      if (range > 4300 && range < 8200) cand.push({ t, n, range, o, TOF });
    }
  }
  if (!cand.length) throw new Error('帰りの経路が見つかりません');
  const score = (c) => { const d = Math.abs(c.range - 5400) / 1000; return d + Math.abs((c.t - tT0) / MAXD - 3.3) * 0.8; };
  cand.sort((a, b) => score(a) - score(b)); let c = cand[0]; let tHome = c.t;
  // 2) 月から出ていく向き（無限遠での速度）を求める
  const vinfOut = (tT, tH, dtE) => {
    const tOut = tT, rm = moonPos(tOut), vm = moonVel(tOut), TOF = (tH - tT) / S - dtE, o = arc(V.len(rm), TOF), M = V.norm(rm), n = c.nNow, r = V.len(rm);
    const h = Math.sqrt(MU_E * o.p), vt = h / r, vr = -MU_E / h * o.e * Math.sin(o.nu);
    return V.sub(V.add(V.mul(M, vr), V.mul(V.cross(n, M), vt)), vm);
  };
  const nFor = (tT, tH) => { const M = V.norm(moonPos(tT)), Sx = V.norm(siteE(tH)); const n = V.norm(V.cross(M, Sx)); return V.dot(n, c.n) > 0 ? n : V.mul(n, -1); };
  c.nNow = nFor(tT0, tHome); let vi = vinfOut(tT0, tHome, EIflight), vd = V.norm(vi), vinf = V.len(vi);
  // 3) 月の上昇：基地と vinf の向きを両方ふくむ面へ
  const up = V.norm(baseM(tAscN)); let nU = V.norm(V.cross(up, vd));
  const rO = R_M + LLO, rpH = rO, eH = 1 + rpH * vinf ** 2 / MU_M, nuInf = Math.acos(-1 / eH);
  // 噴射点は、出ていく向きから nuInf だけ手前。基地からの角度を計算し、2周ほどしてから噴射
  const angB = V.angle(up, vd); let phi = angB - nuInf; // 基地からの進み角
  while (phi < 0.5) phi += 2 * Math.PI;
  const angUp = 0.265;                                    // 上昇中に進む角度
  const om = Math.sqrt(MU_M / rO ** 3); const tCoast = (phi - angUp + 2 * Math.PI * waitRev) / om;
  const tAsc = tAscN, tIn = tAsc + Tup * S; ev.ascent = tAsc; ev.llo2 = tIn;
  { // 上昇の道すじ（5次式：最初の15秒はまっすぐ上へ）
    const P = moonFixed(BASE.lat, BASE.lon, BASE.h), R = V.len(P), pB = V.norm(P), dirFix = M3.applyT(moonMatrix(tAsc), V.cross(nU, up)), tq = V.norm(V.mad(dirFix, pB, -V.dot(dirFix, pB)));
    const vc = Math.sqrt(MU_M / rO), T1 = 14, xq = quintic(0, 0, 0, angUp * R, vc * R / rO, 0.0002, Tup - T1), hq = quintic(0, 0, 0.0022, rO - R, 0, 0, Tup);
    const fn = (ms) => { const t = (ms - tAsc) / S, x = t < T1 ? 0 : xq(t - T1), h = hq(t), a = x / R; return M3.apply(moonMatrix(ms), V.mul(V.add(V.mul(pB, Math.cos(a)), V.mul(tq, Math.sin(a))), R + h)); };
    segs.push(new Func('M', tAsc, tIn, fn));
  }
  const s0 = segs[0].at(tIn); const uN = V.norm(s0.r), nn = V.norm(V.cross(s0.r, s0.v)), vCirc = V.mul(V.cross(nn, uN), Math.sqrt(MU_M / V.len(s0.r)));
  const lo2 = []; propagate('M', s0.r, vCirc, tIn, tIn + tCoast * S + 3 * 3600e3, { out: lo2, maxStep: 60 }); const lT = new Track('M', lo2);
  // 4) TEI：噴射の時刻・大きさ・横向き角を調整して、地球の狙った場所へ
  progress('地球へ帰る噴射を計算しています');
  const aTEI = SHIP.thrust / 128 / 1000 * 0.34, tTEI = tIn + tCoast * S;              // 1基だけ使ってゆっくり噴射
  const shoot = (x, o1, o2, tStop) => {
    const dur = burnTime(x[1], aTEI, SHIP.veVac), ts = tTEI + (x[0] - dur / 2) * S, s = lT.at(ts);
    const b = propagate('M', s.r, s.v, ts, ts + dur * S, { out: o1, maxStep: 5, thrust: (r, v, t) => { const n = V.norm(V.cross(r, v)); return V.mul(V.add(V.mul(V.norm(v), Math.cos(x[2])), V.mul(n, Math.sin(x[2]))), burnAcc(aTEI, (t - ts) / S, SHIP.veVac)); } });
    const tS = b.t + 16 * 3600e3, e = propagate('M', b.r, b.v, b.t, tS, { out: o2 });
    return { ts, tb: b.t, dur, tS, r: V.add(e.r, moonPos(tS)), v: V.add(e.v, moonVel(tS)) };
  };
  const dv0 = Math.sqrt(vinf ** 2 + 2 * MU_M / rO) - Math.sqrt(MU_M / rO);
  // 第1段階：16時間後の位置・速度から地球まわりの軌道を出し、目標とのずれを見る
  let dtE = EIflight, entry = null, best;
  const elements = (r, v, t) => { const h = V.cross(r, v), rl = V.len(r), n = V.norm(h), en = V.dot(v, v) / 2 - MU_E / rl, a = -MU_E / (2 * en), p = V.dot(h, h) / MU_E, e = Math.sqrt(Math.max(0, 1 - p / a)); const per = p / (1 + e);
    const cE = (1 - rl / a) / e; let dt; if (a > 0) { const E = -Math.acos(Math.max(-1, Math.min(1, cE))); dt = -Math.sqrt(a ** 3 / MU_E) * (E - e * Math.sin(E)); } else { const F = -Math.acosh(Math.max(1, cE)); dt = -Math.sqrt((-a) ** 3 / MU_E) * (e * Math.sinh(F) - F); }
    return { n, per, tp: t + dt * S, a, e, p }; };
  // 噴射点の向きのずれを面全体で探す（最初の当たりをつける）
  const miss1 = (x) => { const e = shoot(x), o = elements(e.r, e.v, e.tS), vm = V.sub(e.v, moonVel(e.tS)), rmr = V.sub(e.r, moonPos(e.tS)); const want = vinfOut(tTEI, tHome, dtE); const H = V.dot(vm, vm) / 2 - MU_M / V.len(rmr); const w = V.mul(V.norm(want), Math.sqrt(2 * Math.max(0.01, H))); return V.sub(V.norm(vm), V.norm(want)).concat([Math.sqrt(2 * Math.max(0.01, H)) - V.len(want)]); };
  let x0 = [0, dv0, 0], bestM = 1e9;
  for (let k = -12; k <= 12; k++) for (const y of [-0.15, 0, 0.15]) { const x = [k * 120, dv0 * (1 + y * y * 0.3), y]; const m = miss1(x), q = Math.hypot(m[0], m[1], m[2]); if (q < bestM) { bestM = q; x0 = x; } }
  const full = (x, tT) => { const e = shoot(x); const q = propagate('E', e.r, e.v, e.tS, tT, {}); return { ...elements(q.r, q.v, q.t), q }; };
  for (let round = 0; round < 5; round++) {
    const tChk = tHome - 10 * 3600e3;
    const fn = (x) => { const o = full(x, tChk), Sx = V.norm(siteE(tHome)); return [(o.per - vePer), V.dot(o.n, Sx) * R_E, (o.tp - (tHome - dtE * S)) / S]; };
    best = newton(fn, best ? best.x : x0, [0.5, 2e-5, 1e-4], [200, 200, 200], 2e-4, 30, [150, 0.03, 0.05]);
    // 突入の瞬間まで飛ばして、大気中の飛行を計算
    const e = shoot(best.x), q = propagate('E', e.r, e.v, e.tS, tHome + 3600e3, { stop: (r, v) => (V.dot(r, v) < 0 ? EI_ALT - (V.len(r) - R_E) : -1) });
    entry = planEntry(q, site, siteE); const err = (entry.tHome - tHome) / S;
    // 近地点→着地の時間のずれと、飛べる距離の限界を調整
    const oT = elements(q.r, q.v, q.t); dtE = (entry.tHome - oT.tp) / S; info.retErr = best.err; info.homeErr = err;
    if (entry.short) { tHome += entry.short; continue; }
    if (Math.abs(err) < 3) break;
  }
  const o1 = [], o2 = [], o3 = []; const e = shoot(best.x, o1, o2); const q = propagate('E', e.r, e.v, e.tS, tHome + 3600e3, { out: o3, stop: (r, v) => (V.dot(r, v) < 0 ? EI_ALT - (V.len(r) - R_E) : -1) });
  segs.push(new Track('M', lo2.filter((p) => p[0] < e.ts).concat([[e.ts, lT.at(e.ts).r, lT.at(e.ts).v]])), new Track('M', o1), new Track('M', o2), new Track('E', o3), entry.seg);
  ev.tei = e.ts; ev.teiEnd = e.tb; ev.ei = q.t; ev.home = entry.tHome; info.teiDv = best.x[1]; info.range = entry.range; info.vEI = V.len(q.v); info.fpaEI = Math.asin(V.dot(q.r, q.v) / V.len(q.r) / V.len(q.v)) * 180 / Math.PI;
  ev.flip = entry.tHome - 24e3; ev.mcc2 = e.tb + 40 * 3600e3;
  return { segs, entry };
}
// 突入から着陸まで。地球に固定した座標の大円に沿って飛ぶ
function planEntry(q, site, siteE) {
  const t0 = q.t, M0 = earthMatrix(t0), r0 = M3.applyT(M0, q.r), v0 = V.sub(M3.applyT(earthMatrix(t0 + 1000), V.add(q.r, q.v)), r0);
  const P = earthFixed(site.lat, site.lon), pB = V.norm(P), u0 = V.norm(r0), n = V.norm(V.cross(u0, pB)); const f0 = V.cross(n, u0);
  let L = V.angle(u0, pB); const vf = V.dot(v0, f0), vn = V.dot(v0, n), vr = V.dot(v0, u0); const hor = Math.hypot(vf, vn), v = V.len(v0), fpa = Math.asin(vr / v), h0 = V.len(r0) - R_E;
  // 目標の飛行距離になる「水平飛行の高さ」を二分法でさがす
  const run = (lvl, rec) => entrySim(v, fpa, h0, lvl, rec);
  let grid = []; for (let l = 56; l <= 74; l += 0.5) grid.push([l, run(l)]);
  let br = null; for (let i = 0; i + 1 < grid.length; i++) { const a = grid[i][1], b = grid[i + 1][1]; if (a.h < 2 && b.h < 2 && (a.s - L) * (b.s - L) <= 0 && (!br || Math.max(a.peak, b.peak) < br[2])) br = [grid[i][0], grid[i + 1][0], Math.max(a.peak, b.peak), a.s < b.s]; }
  let lvl, short = 0;
  if (br) { let [lo, hi, , inc] = br; for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if ((run(m).s < L) === inc) lo = m; else hi = m; } lvl = (lo + hi) / 2; }
  else { const ok = grid.filter((g) => g[1].h < 2); ok.sort((a, b) => Math.abs(a[1].s - L) - Math.abs(b[1].s - L)); lvl = ok[0][0]; }
  const rec = [], end = run(lvl, rec), k = L / end.s;                      // 残りの小さなずれは全体で吸収
  const tE = end.t, Tf = 24; // 最後の24秒：機体を起こして噴射し、まっすぐ降りる
  const hv = readTable(rec, tE), vhE = end.v * Math.sin(end.g), hs = quintic(end.h, vhE, 0, 0, -0.0015, 0.002, Tf), Ls = rec.at(-1)[5] * k;
  const fn = (ms) => {
    const t = (ms - t0) / S, o = t < tE ? readTable(rec, t) : { h: Math.max(0, hs(t - tE)), ang: end.s };
    let a = o.ang * k; const w = Math.min(1, t / (tE * 0.7)), y = vn * t * (1 - w) ** 3; const rem = L - a;
    const u = V.add(V.mul(pB, Math.cos(rem)), V.mul(V.cross(n, pB), -Math.sin(rem))); // 楕円体の高さの差も入れる
    const Rs = R_E + (V.len(P) - R_E) * smooth(t / tE);
    return M3.apply(earthMatrix(ms), V.mad(V.mul(u, Rs + o.h), n, y));
  };
  const tHome = t0 + (tE + Tf) * S; let hit = !!br;
  return { seg: new Func('E', t0, tHome, fn), tHome, range: L * R_E, peakG: end.peak, rec, lvl, hit, k, tEnd: tE, short: 0, v0: v };
}
export const _test = { propagate, entrySim, solveAscent, ascentSim };
