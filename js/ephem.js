// ============================================================
// ephem.js … 天体の位置と向きを計算する部品
//   ・座標は「J2000赤道座標（EQJ）」、単位は km と 秒
//   ・時刻は JavaScript のミリ秒（UTC）で受け渡しする
// ============================================================
import * as A from '../vendor/astronomy.js';

export const AU = 149597870.7;            // 1天文単位 [km]
export const MU_E = 398600.4418;          // 地球の重力定数 GM [km^3/s^2]
export const MU_M = 4902.800066;          // 月の重力定数
export const MU_S = 132712440018;         // 太陽の重力定数
export const R_E = 6378.137;              // 地球の赤道半径 [km]
export const F_E = 1 / 298.257223563;     // 地球のつぶれ具合（扁平率）
export const R_M = 1737.4;                // 月の基準半径 [km]
export const J2_E = 1.08262668e-3;        // 地球の赤道のふくらみによる重力の補正
export const OMEGA_E = 7.292115e-5;       // 地球の自転の速さ [rad/s]
export const G0 = 9.80665e-3;             // 地上の重力 [km/s^2]

// ---- ベクトル計算の小道具（配列 [x,y,z] を使う） ----
export const V = {
  add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  mul: (a, s) => [a[0] * s, a[1] * s, a[2] * s],
  // a + b*s
  mad: (a, b, s) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s],
  dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  len: (a) => Math.hypot(a[0], a[1], a[2]),
  norm: (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; },
  lerp: (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t],
  // 軸 k のまわりに角度 ang だけ回す（ロドリゲスの公式）
  rot: (a, k, ang) => {
    const c = Math.cos(ang), s = Math.sin(ang), d = V.dot(a, k) * (1 - c), x = V.cross(k, a);
    return [a[0] * c + x[0] * s + k[0] * d, a[1] * c + x[1] * s + k[1] * d, a[2] * c + x[2] * s + k[2] * d];
  },
  angle: (a, b) => Math.atan2(V.len(V.cross(a, b)), V.dot(a, b)),
};
// 3x3行列（列ベクトル3本 [X,Y,Z] で持つ）
export const M3 = {
  // 天体に固定した座標 → J2000座標
  apply: (m, v) => [m[0][0] * v[0] + m[1][0] * v[1] + m[2][0] * v[2], m[0][1] * v[0] + m[1][1] * v[1] + m[2][1] * v[2], m[0][2] * v[0] + m[1][2] * v[1] + m[2][2] * v[2]],
  // J2000座標 → 天体に固定した座標
  applyT: (m, v) => [V.dot(m[0], v), V.dot(m[1], v), V.dot(m[2], v)],
};

export const T = (ms) => A.MakeTime(new Date(ms));

// ---- 月（地球の中心から見た位置と速度）。30分おきの表を作り、なめらかに補間する ----
const MOON_STEP = 1800e3;
const moonCache = new Map();
function moonNode(i) {
  let n = moonCache.get(i);
  if (!n) {
    const s = A.GeoMoonState(T(i * MOON_STEP));
    const k = AU, kv = AU / 86400;
    n = [[s.x * k, s.y * k, s.z * k], [s.vx * kv, s.vy * kv, s.vz * kv]];
    if (moonCache.size > 6000) moonCache.clear();
    moonCache.set(i, n);
  }
  return n;
}
// 両端の位置と速度を使った「エルミート補間」。h は間隔[秒]
export function hermite(p0, v0, p1, v1, h, u) {
  const u2 = u * u, u3 = u2 * u;
  const a = 2 * u3 - 3 * u2 + 1, b = (u3 - 2 * u2 + u) * h, c = -2 * u3 + 3 * u2, d = (u3 - u2) * h;
  return [a * p0[0] + b * v0[0] + c * p1[0] + d * v1[0], a * p0[1] + b * v0[1] + c * p1[1] + d * v1[1], a * p0[2] + b * v0[2] + c * p1[2] + d * v1[2]];
}
export function hermiteV(p0, v0, p1, v1, h, u) {
  const u2 = u * u, a = (6 * u2 - 6 * u) / h, b = 3 * u2 - 4 * u + 1, d = 3 * u2 - 2 * u;
  return [a * (p0[0] - p1[0]) + b * v0[0] + d * v1[0], a * (p0[1] - p1[1]) + b * v0[1] + d * v1[1], a * (p0[2] - p1[2]) + b * v0[2] + d * v1[2]];
}
export function moonPos(ms) {
  const f = ms / MOON_STEP, i = Math.floor(f), a = moonNode(i), b = moonNode(i + 1);
  return hermite(a[0], a[1], b[0], b[1], MOON_STEP / 1000, f - i);
}
export function moonVel(ms) {
  const f = ms / MOON_STEP, i = Math.floor(f), a = moonNode(i), b = moonNode(i + 1);
  return hermiteV(a[0], a[1], b[0], b[1], MOON_STEP / 1000, f - i);
}
// ---- 太陽（地球の中心から見た位置）。6時間おきの表 ----
const SUN_STEP = 6 * 3600e3;
const sunCache = new Map();
function sunNode(i) {
  let n = sunCache.get(i);
  if (!n) { const s = A.GeoVector(A.Body.Sun, T(i * SUN_STEP), true); n = [s.x * AU, s.y * AU, s.z * AU]; sunCache.set(i, n); }
  return n;
}
export function sunPos(ms) {
  // 4点の3次補間（ラグランジュ）
  const f = ms / SUN_STEP, i = Math.floor(f), u = f - i;
  const p = [sunNode(i - 1), sunNode(i), sunNode(i + 1), sunNode(i + 2)];
  const w = [-u * (u - 1) * (u - 2) / 6, (u + 1) * (u - 1) * (u - 2) / 2, -(u + 1) * u * (u - 2) / 2, (u + 1) * u * (u - 1) / 6];
  const r = [0, 0, 0];
  for (let k = 0; k < 4; k++) for (let j = 0; j < 3; j++) r[j] += w[k] * p[k][j];
  return r;
}
// ---- 惑星（地球中心から見た位置。光が届くまでの時間と光行差は引数で選ぶ） ----
export const PLANETS = ['Mercury', 'Venus', 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune'];
export function planetGeo(name, ms) {
  const v = A.GeoVector(A.Body[name], T(ms), false);
  return [v.x * AU, v.y * AU, v.z * AU];
}
export function planetHelio(name, ms) {
  const v = A.HelioVector(A.Body[name], T(ms));
  return [v.x * AU, v.y * AU, v.z * AU];
}
export function planetAxis(name, ms) { return A.RotationAxis(A.Body[name], T(ms)); }
export function jupiterMoons(ms) {
  const j = A.JupiterMoons(T(ms));
  return [j.io, j.europa, j.ganymede, j.callisto].map((s) => [s.x * AU, s.y * AU, s.z * AU]);
}

// ---- 地球の向き：地球固定座標（北緯・東経）→ J2000 の行列 ----
//   歳差・章動は1時間おきに計算して使い回し、自転だけ毎回計算する
let pn = { key: null };
export function earthMatrix(ms) {
  const key = Math.round(ms / 3600e3);
  if (pn.key !== key) {
    const t = T(key * 3600e3), R = A.Rotation_EQD_EQJ(t);
    const col = (x, y, z) => { const v = A.RotateVector(R, new A.Vector(x, y, z, t)); return [v.x, v.y, v.z]; };
    pn = { key, X: col(1, 0, 0), Y: col(0, 1, 0), Z: col(0, 0, 1), gst: A.SiderealTime(t) * Math.PI / 12, ms: key * 3600e3 };
  }
  const g = pn.gst + OMEGA_E * (ms - pn.ms) / 1000, c = Math.cos(g), s = Math.sin(g);
  return [V.add(V.mul(pn.X, c), V.mul(pn.Y, s)), V.add(V.mul(pn.X, -s), V.mul(pn.Y, c)), pn.Z];
}
// ---- 月の向き：月固定座標（x軸=地球側の中央, z軸=北極）→ J2000 の行列 ----
export function moonMatrix(ms) {
  const ax = A.RotationAxis(A.Body.Moon, T(ms)), Z = [ax.north.x, ax.north.y, ax.north.z];
  return axisMatrix(Z, ax.spin);
}
// 北極の向きと自転角 W から行列を作る（IAU の決め方）
export function axisMatrix(Z, spinDeg) {
  const N = V.norm(V.cross([0, 0, 1], Z)), Q = V.cross(Z, N), w = spinDeg * Math.PI / 180;
  return [V.add(V.mul(N, Math.cos(w)), V.mul(Q, Math.sin(w))), V.add(V.mul(N, -Math.sin(w)), V.mul(Q, Math.cos(w))), Z];
}
// ---- 緯度・経度・高さ → 天体固定座標 ----
export function earthFixed(latDeg, lonDeg, hKm = 0) {
  const la = latDeg * Math.PI / 180, lo = lonDeg * Math.PI / 180, e2 = F_E * (2 - F_E);
  const n = R_E / Math.sqrt(1 - e2 * Math.sin(la) ** 2);
  return [(n + hKm) * Math.cos(la) * Math.cos(lo), (n + hKm) * Math.cos(la) * Math.sin(lo), (n * (1 - e2) + hKm) * Math.sin(la)];
}
export function moonFixed(latDeg, lonDeg, hKm = 0) {
  const la = latDeg * Math.PI / 180, lo = lonDeg * Math.PI / 180, r = R_M + hKm;
  return [r * Math.cos(la) * Math.cos(lo), r * Math.cos(la) * Math.sin(lo), r * Math.sin(la)];
}
// 楕円体の地球の、ある方向での海面までの半径
export function earthRadiusAt(fixedDir) {
  const z = V.norm(fixedDir)[2], b = 1 - F_E;
  return R_E / Math.sqrt(1 - z * z + z * z / (b * b));
}
// 方位・高度（観測点の「上・北・東」から見た角度）
export function azAlt(up, north, dir) {
  const d = V.norm(dir), east = V.cross(north, up);
  return { alt: Math.asin(Math.max(-1, Math.min(1, V.dot(d, up)))) * 180 / Math.PI, az: (Math.atan2(V.dot(d, east), V.dot(d, north)) * 180 / Math.PI + 360) % 360 };
}
export { A as Astronomy };
