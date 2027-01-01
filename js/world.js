// ============================================================
// world.js … 「時刻」と「どこから見るか」を受け取り、1枚の景色を組み立てる
//   カメラはいつも原点 (0,0,0) に置き、まわりの物をカメラからの差で並べる。
//   こうすると、38万km先の地球と目の前の窓を同じ画面に正しく描ける
// ============================================================
import * as THREE from 'three';
import { GLTFLoader } from '../vendor/addons/loaders/GLTFLoader.js';
import { V, M3, AU, R_E, R_M, sunPos, moonPos, earthMatrix, moonMatrix, earthFixed, planetGeo } from './ephem.js';
import { BASE, SITES, density } from './mission.js';
import { Moon, Earth, again } from './bodies.js';
import { Sky } from './sky.js';
import { VolClouds } from './volcloud.js';
import { Craft, attitude, quatOf, phases, phaseAt, smooth as sm } from './craft.js';
import { MoonBase, Walker, LaunchSite, HAB, cutGroup } from './base.js';

const v3 = (a) => new THREE.Vector3(a[0], a[1], a[2]), arr = (v) => [v.x, v.y, v.z], clamp = (x, a, b) => Math.max(a, Math.min(b, x)), D2R = Math.PI / 180;
// 前(f)と上(u)の向きから、カメラの回転を作る
function camQuat(f, u) { const z = V.mul(V.norm(f), -1), x = V.norm(V.cross(u, z)), y = V.cross(z, x); return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().set(x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, 0, 0, 0, 1)); }

export class World {
  constructor(eng, q) {
    this.eng = eng; this.q = q; this.scene = new THREE.Scene(); this.cam = new THREE.PerspectiveCamera(60, 1, 0.05, 1e12); this.scene.add(this.cam);
    this.moon = new Moon(q); this.earth = new Earth(q); this.sky = new Sky(q); this.craft = new Craft(q); this.base = new MoonBase(q); this.site = new LaunchSite(q); this.walker = new Walker();
    this.scene.add(this.moon.mesh, this.earth.mesh, this.earth.sky, this.sky.g, this.craft.root, this.base.root, this.site.root);
    // 太陽の光（影つき）と、まわりの天体からの照り返し
    const s = this.sun = new THREE.DirectionalLight(0xffffff, 1); s.castShadow = true; s.shadow.mapSize.set(q.low ? 1024 : 4096, q.low ? 1024 : 4096); s.shadow.bias = -.00012; s.shadow.normalBias = .12; this.scene.add(s, s.target); this.shadowHalf = 60;
    // カメラの補助灯：太陽の当たらない所で機体の形が分かるくらいの弱い灯り
    this.aid = new THREE.PointLight(0xfff0dd, 0, 0, 0); this.scene.add(this.aid);
    this.envRT = new THREE.WebGLCubeRenderTarget(q.low ? 32 : 256, { type: THREE.HalfFloatType, generateMipmaps: false }); this.cube = new THREE.CubeCamera(.1, 1e12, this.envRT); this.cube.layers.set(1); this.cube.children.forEach((c) => c.layers.set(1)); this.scene.add(this.cube); this.pmrem = new THREE.PMREMGenerator(eng.r);
    for (const o of [this.moon.mesh, this.earth.mesh, this.earth.sky]) o.layers.enable(1);
    if (!q.low) { this.vol = eng.clouds = new VolClouds(); } const n3 = this.vol?.n3 || new THREE.Data3DTexture(new Uint8Array(4), 1, 1, 1); n3.needsUpdate = true; this.earth.u.uN3.value = n3;
    this.view = 'attract'; this.look = {}; this.shake = 0; this.target = 'auto'; this.envT = -99; this.time = 0;
    this.V = { cabin: { yaw: 0, pitch: 0, fov: 62 }, ext: { yaw: .7, pitch: .12, fov: 45, dist: 105 }, walk: { yaw: 0, pitch: -.02, fov: 65 }, room: { yaw: 0, pitch: .0, fov: 62 }, ground: { yaw: 0, pitch: 0, fov: 40 }, attract: { yaw: 0, pitch: 0, fov: 45 } };
  }
  // ---- 必要な物から順に読み込む ----
  async load(onP) {
    const tl = (u) => again(() => this.eng.loadTex(u)), g0 = new GLTFLoader(), gl = { loadAsync: (u) => again(() => g0.loadAsync(u)) }; let n = 0; const N = 9, st = (s) => onP(++n / N, s);
    await this.sky.load(this.eng, 'tex/'); st('星空'); await this.moon.load(tl, 'tex/'); st('月の地図'); await this.earth.load(tl, 'tex/'); st('地球'); await this.moon.loadSite('tex/', this.eng.r); st('月の南極の地形');
    await this.craft.load(gl, 'models/'); st('宇宙船'); await this.base.load(gl, 'models/', this.moon, this.craft); st('月面基地'); await this.site.load(gl, 'models/', this.craft); st('発射台'); this.ready = true; onP(1, '');
  }
  setMission(m) { this.m = m; this.ph = m ? phases(m) : null; this.siteId = null; this.q0 = null; this.envT = -99; }
  setView(v) { this.view = v; this.q0 = null; this.snap = true; this.envT = -99; }

  // ============================================================
  // 1回ぶんの更新
  // ============================================================
  update(ms, dt) {
    this.time += dt; const eng = this.eng, m = this.m, view = m ? this.view : 'attract', c = this.V[view], cam = this.cam; this.ms = ms;
    const Me = earthMatrix(ms), Mm = moonMatrix(ms), moonE = moonPos(ms), sunE = sunPos(ms); let id = null, s = null, off = [0, 0, 0], camE, shipE = null, up, fwd, frame = null, at = null;
    if (m) { this.pi = phaseAt(this.ph, ms); id = this.ph[this.pi].id; s = m.state(ms); shipE = s.center === 'E' ? s.r : V.add(s.r, moonE); }
    this.id = id; const aspect = eng.W / eng.H; cam.aspect = aspect; const fovK = aspect < 1 ? Math.min(1.35, 1 / Math.sqrt(aspect)) : 1;   // 縦長の画面では少し広く見せる
    let shipOff = [0, 0, 0];
    // ---- 機体の向き ----
    if (m) {
      at = attitude(m, ms, id, this.target); const qt = quatOf(at); if (!this.q0 || this.snap) this.q0 = qt.clone(); else { const a = this.q0.angleTo(qt), rate = Math.max(.35, a * .9) * dt * Math.max(1, Math.abs(this.rate || 1)); this.q0.rotateTowards(qt, rate); } this.craft.root.quaternion.copy(this.q0);
      const n = arr(new THREE.Vector3(0, 1, 0).applyQuaternion(this.q0)), w = arr(new THREE.Vector3(0, 0, -1).applyQuaternion(this.q0)); frame = { n, w }; up = V.norm(s.r);
      // 船室の回り具合：床がいつも「重さのかかる側」になるように、窓の向き(横)を軸にして回す
      { const a = Math.atan2(V.dot(at.cu, w), V.dot(at.cu, n)); if (this.phi === undefined || this.snap) this.phi = a; else { const d = Math.atan2(Math.sin(a - this.phi), Math.cos(a - this.phi)), r = Math.max(.35, Math.abs(d) * .9) * dt * Math.max(1, Math.abs(this.rate || 1)); this.phi += clamp(d, -r, r); } const c = Math.cos(this.phi), q = Math.sin(this.phi); frame.cn = V.add(V.mul(n, c), V.mul(w, q)); frame.cw = V.cross(w, n); }
      const h = { pad: 81, asc1: 81, sep: 81 }[id] ?? 0; shipOff = V.mul(id === 'pad' ? up : n, h); // 月や地球の近くでは「機体の中心」を道すじに合わせる。横向きで降りると、中心は地面から5.2m（脚の長さ）。地球の着陸台は0.5m高いので5.7m
      if (['desc', 'gate', 'vert', 'moon', 'masc', 'entry', 'flop', 'flip', 'home'].includes(id)) { const k = at.top ? 1 : Math.sin(at.p || 0); shipOff = V.add(V.mul(up, 25.5 + ((at.top ? 5.7 : 5.2) - 25.5) * k), V.mul(n, -22)); }
    }
    const inPlume = m && (this.craft.f1 > .01 || this.craft.f2 > .01); const heat = this.craft.heat || 0; const sh = m ? (this.craft.f1 || 0) * .010 * (id === 'asc1' ? 1 : .3) + (this.craft.f2 || 0) * .0012 + Math.min(1, heat) * .006 : 0; const T = this.time; const jx = sh * (Math.sin(T * 47) + Math.sin(T * 71 + 1) * .7) * .5, jy = sh * (Math.sin(T * 53 + 2) + Math.sin(T * 83) * .6) * .5;
    // ---- カメラの位置と向き ----
    const ctr = s ? (s.center === 'E' ? V.len(s.r) - 6371 : V.len(s.r) - R_M) : 0; let subj = null;
    if (view === 'cabin') {
      const n = frame.cn, w = frame.cw, r = V.cross(w, n); const e = [clamp(c.yaw, -1.2, 1.2) * -.25, .15 + clamp(c.pitch, -.6, .6) * .1, .18]; const b = V.add(V.mul(frame.n, 35), V.mul(w, 5.4)); off = V.add(b, V.add(V.add(V.mul(r, e[0]), V.mul(n, e[1])), V.mul(w, -e[2]))); fwd = dirOf(w, r, n, c.yaw + jx, c.pitch + jy); up = n; if (sh) off = V.add(off, V.mul(n, jy * .35));
    } else if (view === 'ext') {
      // 機体のまわりを回るカメラ。地面や天体の近くでは「上」を真上に合わせる
      const near = ctr < 3000, U = near ? V.norm(s.r) : V.norm([0.0, -.3978, .9175]); let ref; if (near) ref = ['moon', 'home', 'pad'].includes(id) ? V.norm(V.sub([0, 0, 1], V.mul(U, U[2]))) : V.norm(V.mad(s.v, U, -V.dot(s.v, U))); else { const d = V.norm(V.sub(at.look === 'moon' ? moonE : [0, 0, 0], shipE)); ref = V.norm(V.mad(d, U, -V.dot(d, U))); }
      const R = V.cross(ref, U); if (c.auto !== false) { const sd = V.norm(V.sub(sunE, shipE)); const q = V.add(V.mul(sd, .7), frame.w), yy = Math.atan2(-V.dot(q, R), -V.dot(q, ref)) + .3; if (this.snap || c.yaw0 === undefined) { c.yaw0 = yy; c.yaw = yy; } } fwd = dirOf(ref, R, U, c.yaw, -c.pitch); up = U; const mid = V.add(shipOff, V.mul(frame.n, id === 'pad' || id === 'asc1' ? -20 : 23)); subj = mid; off = V.mad(mid, fwd, -c.dist * (id === 'pad' || id === 'asc1' ? 1.9 : 1));
      if (ctr < 30) { const gnd = id === 'moon' || s.center === 'M' ? this.groundAt(V.add(s.r, V.mul(off, .001)), Mm) : null; const hh = V.dot(off, U); const g0 = gnd ?? 0; if (s.center === 'M') { if (hh < g0 + 1.6) off = V.mad(off, U, g0 + 1.6 - hh); } else if (hh + ctrAlt(s.r, Me) * 1000 < 2) off = V.mad(off, U, 2 - hh - ctrAlt(s.r, Me) * 1000); }
    } else if (view === 'ground') {
      // 発射場・着陸場の地上カメラ（機体を追いかける）
      const siteF = id === 'pad' || ms < m.ev.meco + 6e4 ? m.siteE(ms) : m.homeE(ms), U = V.norm(siteF), N = V.norm(V.sub(Me[2], V.mul(U, V.dot(U, Me[2])))), E = V.cross(N, U); const land = ms > m.ev.ei; const a = (LANDSIDE[(land ? m.info.home : m.info.site).id] + (land ? -25 : 0)) * D2R, D = land ? 420 : 780; const p = V.add(V.add(V.mul(E, Math.sin(a) * D), V.mul(N, Math.cos(a) * D)), V.mul(U, 6)); const camP = V.add(siteF, V.mul(p, .001)); off = V.mul(V.sub(camP, shipE), 1000); const tgt = V.sub(V.add(shipOff, V.mul(frame.n, land ? 24 : -18)), off); const dd = V.len(tgt); fwd = V.norm(tgt); up = U; const r = V.norm(V.cross(fwd, U)), u2 = V.cross(r, fwd); fwd = dirOf(fwd, r, u2, c.yaw, c.pitch); c.auto = clamp(2 * Math.atan(95 / dd) / D2R * 1.25, 2.2, 42);
    } else if (view === 'walk' || view === 'room') {
      const E = M3.apply(Mm, this.moon.bE), N = M3.apply(Mm, this.moon.bN), U = M3.apply(Mm, this.moon.bU); up = U; const W = this.walker; let p; if (view === 'walk') { p = [W.x, W.y, W.z + 1.72 + (W.bob || 0)]; if (this.third) { const k = 3.6; p = [W.x - Math.sin(c.yaw) * k, W.y - Math.cos(c.yaw) * k, 0]; p[2] = Math.max(W.z + 1.9 - c.pitch * 2, this.moon.height(p[0], p[1]) + .5); } } else p = [HAB[0] + .2 + c.yaw * .4, HAB[1] + 1.5 - 1.7, this.base.room.position.y + 1.5];
      off = V.add(V.add(V.mul(E, p[0]), V.mul(N, p[1])), V.mul(U, p[2])); fwd = dirOf(N, E, U, c.yaw, c.pitch); subj = [0, 0, 0]; this.walkP = p;
    } else {
      // 表紙：いまの月のすぐそばから、いまの地球をながめる
      const dE = V.norm(V.mul(moonE, -1)), sunD = V.norm(sunE); let side = V.norm(V.mad(sunD, dE, -V.dot(sunD, dE))); const U = V.norm(V.add(V.mul(side, Math.cos(.02 * T * .2)), V.mul(V.cross(dE, side), Math.sin(.02 * T * .2)))); const r = R_M + 420; const camM = V.add(V.mul(U, r * .93), V.mul(dE, -r * .55)); camE = V.add(moonE, camM); up = V.norm(camM); const f = V.norm(V.sub(V.mul(dE, 1), V.mul(up, aspect < 1 ? .385 : .10))); const R = V.norm(V.cross(f, up)); fwd = dirOf(f, R, V.cross(R, f), c.yaw * .3 - (aspect > 1.2 ? .16 : 0), c.pitch * .3);
    }
    if (view !== 'attract') camE = V.add(shipE, V.mul(view === 'cabin' ? (off = V.add(off, shipOff)) : off, .001));
    if (view === 'ground') fovSet(cam, Math.min(c.auto * (c.fov / 40), 70)); else fovSet(cam, Math.min(95, c.fov * (c.fov > 25 ? fovK : 1))); cam.quaternion.copy(camQuat(fwd, up)); cam.position.set(0, 0, 0); cam.updateMatrixWorld(true); cam.updateProjectionMatrix(); this.camE = camE; this.off = off; this.shipE = shipE; this.at = at;
    const camM = s && s.center === 'M' ? V.add(s.r, V.mul(off, .001)) : V.sub(camE, moonE); this.camM = camM; const hf = 2 * Math.atan(Math.tan(cam.fov * D2R / 2) * aspect), look = { dir: fwd, hfov: hf, vfov: cam.fov * D2R };
    // ---- 明るさ（露出） ----
    // 太陽に照らされた地球や月が画面に入っていれば、それが白く飛ばない明るさまでに抑える
    { eng.cap = view === 'ext' && s && !(s.center === 'M' && this.alt < 60) && eng.peak ? { L: 0, x: 1.5 / eng.peak } : null; const bodies = [[V.mul(camE, -1), 6371, .75], [V.mul(camM, -1), R_M, .20]]; const diag = Math.max(cam.fov, 2 * Math.atan(Math.tan(cam.fov * D2R / 2) * aspect) / D2R) * D2R * .5; const lunarNight = s && s.center === 'M' && this.alt < 60 && (this.sunVis ?? 1) < .3; for (const [c0, R0, L0] of bodies) { const d0 = V.len(c0), rad = Math.asin(Math.min(1, R0 / d0)), sep = V.angle(c0, fwd); if (d0 - R0 < 3000 || sep > diag + rad || rad < 3e-4) continue; const k = lunarNight ? 700 : view === 'cabin' && s && s.center === 'M' && this.alt < 60 && L0 < .5 ? 4 : 1;   // 降下中に影の上を通るときは、暗いまま見せる
      const surf = L0 === .75 && s && s.center === 'M' && this.alt < 60; const x = 1.15 / L0 * k * (surf && !lunarNight ? 5 : 1); const x2 = view === 'cabin' && rad < .03 && !surf ? x * 1.7 : x; if (!eng.cap || x2 < eng.cap.x) eng.cap = { L: L0, x: x2 }; } }
    eng.key = s && s.center === 'M' && (this.alt < 4000) ? (view === 'cabin' ? .58 : view === 'walk' && this.third !== true ? .62 : .78) : s && this.alt < 12 ? 1.2 - .4 * sm(0, 4, this.alt) : .80;   // 月の地面は「灰色」に写るように、少し暗めに合わせる
    if (id === 'entry' && this.craft.heat > .001) { const lim = 2.4 + 30 * (1 - sm(.0, .10, this.craft.heat)); if (!eng.cap || lim < eng.cap.x) eng.cap = { L: 0, x: lim }; }   // 炎の明るさが、だんだん強くなっていくように見せる
    if (view === 'ext' && id === 'moon' && (this.sunVis ?? 1) < .6) eng.key *= 3;
    if (view === 'walk' && (this.sunVis ?? 1) < .4) eng.key *= 5;   // 影の中では、目が暗さになれて足もとが見えるようにする
    if (view === 'cabin' && this.craft.heat > .02) eng.key *= 1 + .9 * sm(.02, .3, this.craft.heat);   // 突入中は、窓の外の炎がまぶしく見えるようにする
    eng.aoR = view === 'cabin' || view === 'room' ? .35 : view === 'walk' ? 1.1 : view === 'attract' ? 0 : id === 'pad' || view === 'ground' ? 5 : 3;   // すき間の影の広さ[m]
    eng.autoMax = view === 'walk' || view === 'room' || view === 'cabin' ? 2e5 : 6e4; eng.stepExposure(dt, this.snap > 1); if (this.snap) this.snap = this.snap === true ? 2 : this.snap < 14 ? this.snap + 1 : 0; const X = eng.exp;
    // ---- 天体 ----
    const sv = V.sub(sunE, camE), sunD = V.norm(sv), sunAU = V.len(sv) / AU, sE = 1 / sunAU ** 2; this.sunD = sunD; eng.sunDir = v3(sunD);
    this.sky.update(ms, camE, sunE, cam, { exp: X, H: eng.H, dpr: Math.max(1, eng.H / 900), fade: 1 });
    this.moon.update(camM, Mm, look); this.earth.update(camE, Me, look, cam); const dE = V.len(camE), dM = V.len(camM); const eAlt = dE - 6371;
    const nearE = dE < dM; this.moon.mesh.renderOrder = nearE ? -10 : -5; this.moon.mat.depthWrite = !nearE; this.earth.mesh.renderOrder = -8; this.earth.sky.renderOrder = -7;
    const mu = this.moon.u, eu = this.earth.u; mu.uSun.value.fromArray(sunD); mu.uSunE.value = sE; mu.uExp.value = X; mu.uEarth.value.fromArray(V.norm(V.mul(moonE, -1))); mu.uEarthC.value.fromArray(V.mul(camE, -1000)); const me = V.norm(moonE), sd = V.norm(sunE), ph = V.angle(V.mul(me, 1), sd), lam = (a) => (Math.sin(a) + (Math.PI - a) * Math.cos(a)) / Math.PI; const ee = .43 * (6371 / V.len(moonE)) ** 2 * lam(ph); mu.uEarthE.value.setRGB(ee * .85, ee * .98, ee * 1.25);
    eu.uSun.value.fromArray(sunD); eu.uExp.value = X * sE; eu.uMoonC.value.fromArray(V.mul(camM, -1000)); eu.uMoonD.value.fromArray(me); eu.uMoonE.value = .12 * (1737 / V.len(moonE)) ** 2 * lam(Math.PI - ph); eu.uTime.value = T;
    if (this.moon.siteReady && (V.len(V.sub(V.mul(M3.apply(Mm, this.moon.bU), R_M), camM)) < 4000)) this.moon.bakeStep(eng.r, M3.applyT(Mm, sunD), this.snap ? 192 : 3); 
    // ---- 発射場の写真 ----
    if (m) { const want = ms > m.ev.teiEnd ? m.info.home : m.info.site; if (this.siteId !== want.id) { this.siteId = want.id; this.earth.loadSite((u) => again(() => eng.loadTex(u)), 'tex/', want).then(() => { this.envT = -9; }); this.site.plant(want, LANDSIDE[want.id] * D2R).catch(() => {}); } } else eu.uSiteOn.value = 0;
    // ---- 厚みのある雲（発射場・着陸場の近くを飛ぶ間だけ） ----
    if (this.vol) { const near = m && s.center === 'E' && (ms < m.ev.launch + 9e5 || ms > m.ev.ei) && view !== 'attract', c0 = V.dot(V.norm(camE), sunD); this.vol.on = 0; if (near) this.vol.update(this.earth, sunD, sunColor(c0, 2), sm(-.12, .35, c0), X * sE, this.earth.alt / 1000, .35); eu.uVol.value = near && eu.uSiteOn.value > 0 ? 1 : 0; eu.uCov.value = this.vol.u.uCov.value; }
    // ---- 宇宙船 ----
    const rel = V.sub(shipOff, off), cr = this.craft; cr.root.visible = !!m && cr.ready && view !== 'attract'; const alt = s ? (s.center === 'E' ? ctrAlt(s.r, Me) : V.len(s.r) - R_M) : 0; this.alt = alt; this.state = s;
    if (cr.root.visible) { cr.root.position.set(...rel); const sl = v3(sunD).applyQuaternion(this.q0.clone().invert()); cr.update(m, ms, id, { time: T, dt, view, state: s, alt, sunLocal: sl, att: at, exp: X, phi: this.phi }); this.qc = this.q0.clone().multiply(cr.room.quaternion); }
    // 地上では、カメラと同じように「日光を白」とみなす色合わせをする
    { const g = s && s.center === 'E' ? 1 - sm(8, 40, alt) : 0; eng.mOut.uniforms.uWB.value.set(1 - .06 * g, 1, 1 + .17 * g); if (s && s.center === 'M' && alt < 60) eng.mOut.uniforms.uWB.value.set(.965, 1, 1.05); }
    // ---- 月面基地 ----
    const B = this.base; const moonNear = m && s.center === 'M' && B.ready && V.len(V.sub(camM, m.baseM(ms))) < 60; B.root.visible = !!moonNear; if (moonNear) { B.root.position.set(...V.mul(V.sub(m.baseM(ms), camM), 1000)); B.update({ moon: this.moon, M: Mm, exp: X, sunDir: sunD, view, ms, m, id, craft: cr, dt, time: T, walker: this.walker, snap: !!this.snap, sunAt: (p, L) => this.terrainSun(p, L), shipCut: cr.cut ??= cutGroup(cr.ship, 48), shipZ: Math.max(0, (alt - 5.15) * 1000), dark: (this.sunVis ?? 1) < .4 }); const W = this.walker; B.me.visible = view === 'walk' && this.third; if (B.me.visible) { B.me.position.set(W.x, W.z, -W.y); B.me.rotation.y = -W.face || 0; const mv = Math.hypot(W.vx, W.vy) > .2; B.meP.walk.visible = mv; B.meP.stand.visible = !mv; } } mu.uSunE.value = sE;
    // ---- 地球の発射台 ----
    const L = this.site; const pre = m && ms < m.ev.launch + 6 * 60e3, post = m && ms > m.ev.ei; L.root.visible = !!m && L.ready && (pre || post) && s.center === 'E'; if (L.root.visible) { const f = pre ? m.siteE(ms) : m.homeE(ms), U = M3.apply(Me, upFixed(pre ? m.info.site : m.info.home)), N = V.norm(V.sub(Me[2], V.mul(U, V.dot(U, Me[2])))), E = V.cross(N, U); L.root.quaternion.setFromRotationMatrix(new THREE.Matrix4().set(E[0], U[0], -N[0], 0, E[1], U[1], -N[1], 0, E[2], U[2], -N[2], 0, 0, 0, 0, 1)); L.root.position.set(...V.mul(V.sub(f, camE), 1000)); L.pad.visible = true; { const a = (270 - LANDSIDE[(pre ? m.info.site : m.info.home).id] - 75) * D2R; L.pad.rotation.y = a; } L.pad.position.set(pre ? 0 : -520, 0, pre ? 0 : -240); L.lz.visible = !pre; if (L.grass) { L.grass.m.visible = view === 'ground' && V.len(V.sub(camE, f)) < 3; if (L.grass.m.visible) { const c0 = V.mul(V.sub(camE, f), 1000), x = V.dot(c0, E), z = -V.dot(c0, N), l = Math.hypot(x, z); L.grass.place(x, z, -x / l, -z / l); } } const day = V.dot(U, sunD); for (const mm of L.lamps) mm.emissiveIntensity = Math.min(30, X * .03 * (mm.userData.em || 1));
      const fl = (1 - sm(-.08, .05, day)) * (pre ? 1 - sm(m.ev.launch + 25e3, m.ev.launch + 45e3, ms) : 1); for (const q of L.flood) { const hgt = Math.max(0, alt * 1000 - (pre ? 0 : 0)); q.intensity = 1500 * X * fl * (1 + hgt / 60); q.target.position.y = (pre ? 85 : 25) + hgt; q.angle = Math.max(.12, .55 / (1 + hgt / 150)); } L.pool.intensity = 700 * X * fl; if (fl > 0 && !(cr.f1 > 0)) this.floodG = .10 * fl; else this.floodG = 0;
      const age = pre ? (ms - m.ev.launch) / 1000 : (ms - m.ev.flip) / 1000 - 12; L.smoke.visible = age > -2 && age < 150; const su = L.su; su.uA.value = pre ? age : age * .8; su.uThin.value = pre ? 1 : 0;   // 着陸はエンジンが少ないので煙もうすい
      su.uUp.value.fromArray(U); su.uX.value.fromArray(E); su.uZ.value.fromArray(N); su.uSun.value.fromArray(sunD); const st = sunColor(day); su.uSunC.value.setRGB(...st.map((k) => k * X)); const sk = sm(-.12, .4, day); su.uSky.value.setRGB(.10 * sk * X, .14 * sk * X, .20 * sk * X); su.uFire.value = cr.f1 * .5 * X; }
    const plume = cr.f1 > 0 && m && ms < m.ev.launch + 4e4 ? cr.f1 * 6000 : 0; eu.uPlume.value.set(...V.add(rel, V.mul(frame?.n || [0, 0, 1], -80)), plume); if (this.floodG > 0 && L.root.visible && !plume) { const p = L.root.position; const U = V.norm(shipE); eu.uPlume.value.set(p.x + U[0] * 26, p.y + U[1] * 26, p.z + U[2] * 26, this.floodG * 3600 + cr.f2 * (this.alt < .4 ? 900 : 0)); }
    // ---- 太陽の光の強さ（天体や地形にかくれたら暗く） ----
    let vis = 1, visT = 1, col = [1, 1, 1]; if (m) { const p = s.center === 'E' ? s.r : camM; vis = s.center === 'E' ? eclipse(V.mul(camE, -1), sunD, 6371) : 1; if (s.center === 'M') { const lowM = alt < 60 || view === 'walk' || view === 'room'; vis = lowM ? 1 : eclipse(V.mul(camM, -1), sunD, R_M); if (B.root.visible && this.moon.z && (id === 'moon' || alt < 3)) vis *= visT = this.terrainSun(view === 'walk' ? [this.walker.x, this.walker.y, this.walker.z + 2] : [0, 0, 12 + alt * 0], B.sunLocal); vis *= eclipse(V.mul(camE, -1), sunD, 6420); } if (s.center === 'E' && alt < 100) { const c0 = V.dot(V.norm(camE), sunD); col = sunColor(c0, alt); } }
    this.sunVis = (this.sunVis ?? vis) + (vis - (this.sunVis ?? vis)) * (this.snap ? 1 : Math.min(1, dt * 3)); this.sun.color.setRGB(...col); this.sun.intensity = Math.PI * sE * X * (visT < 1 && (view === 'ext' || view === 'walk') ? eclipse(V.mul(camE, -1), sunD, 6420) : this.sunVis);   // 月面の外では、物ごとに影を切るので日光はそのまま
    if (cr.cut && !B.root.visible) cr.cut.U.uCutH.value.set(-9e9, -8e9);
    this.aid.intensity = m && view === 'ext' ? Math.min(2.2e-5 * X, .30) * (1 - Math.min(1, this.sunVis * 4)) * Math.PI : 0; { const R = V.norm(V.cross(fwd, up)); this.aid.position.set(...V.add(V.mul(R, 30), V.mul(up, 25))); }
    // 影を作るカメラを、見ている物に合わせる
    const half = view === 'walk' ? 90 : view === 'room' ? 40 : view === 'cabin' ? 4 : 62; const cc = view === 'walk' ? V.mul(fwd, 60) : view === 'cabin' ? V.add(rel, V.add(V.mul(frame.n, 35), V.mul(frame.cw, 6))) : m ? V.add(rel, V.mul(frame.n, id === 'pad' || id === 'asc1' ? -20 : 23)) : [0, 0, 0]; const S = this.sun.shadow.camera; if (this.shadowHalf !== half) { this.shadowHalf = half; } S.left = S.bottom = -half; S.right = S.top = half; S.near = 1; S.far = 6000; S.updateProjectionMatrix(); this.sun.target.position.set(...cc); this.sun.position.set(...V.add(cc, V.mul(sunD, view === 'cabin' ? 300 : 3000))); this.sun.target.updateMatrixWorld(); this.sun.shadow.normalBias = view === 'cabin' ? .01 : .14; this.sun.castShadow = !!m;
    // 船の長い影（影の地図が届かない遠くまで計算で落とす）
    { const o2 = m && cr.root.visible && alt < 30, A = o2 ? V.add(rel, V.mul(frame.n, ms < m.ev.sep ? -62 : 1.5)) : [0, 0, 0], Bq = o2 ? V.add(rel, V.mul(frame.n, 43)) : [0, 0, 1]; for (const u of [mu, eu]) { u.uShA.value.set(...A); u.uShB.value.set(...Bq); u.uShR.value = o2 ? 4.8 : 0; } }
    const sm_ = this.sun.shadow.map?.depthTexture || null, on = m && sm_ && view !== 'cabin' && alt < 5 ? 1 : 0; for (const u of [mu, eu]) { u.uShadow.value = sm_; u.uShadowM.value = this.sun.shadow.matrix; u.uShadowOn.value = on; }
    if (m && view === 'cabin') this.sun.intensity *= V.dot(sunD, frame.cw) > -.05 ? 1 : 0;
    // ---- まわりの天体からの照り返しを、数秒おきに作り直す ----
    if (m && cr.ready && (this.time - this.envT > (this.rate > 60 ? .5 : 3) || Math.abs(Math.log2(X / this.envX)) > 5 || this.snap === 3)) { this.envT = this.time; this.captureEnv(look, camM, camE, Mm, Me, X); }
    this.scene.environmentIntensity = this.envX ? X / this.envX : 0;
    this.info = { id, alt, dE, dM, s };
  }
  // 基地中心の平面座標での地面の高さ（機体の足元から）
  groundAt(rM, Mm) { const f = M3.applyT(Mm, rM), x = V.dot(f, this.moon.bE) * 1000, y = V.dot(f, this.moon.bN) * 1000; if (V.dot(f, this.moon.bU) < 0 || Math.hypot(x, y) > 9000) return null; return this.moon.height(x, y) + (this.moon.z0 / 1000 + R_M - V.len(this.state?.r || rM)) * 1000 * 1; }
  // 山にかくれず太陽が見えているか
  terrainSun(p, L) { if (!L) return 1; let mn = 1; const R = 1742550; for (let t = 1; t < 150000; t = t * 1.08 + .4) { const x = p[0] + L[0] * t, y = p[1] + L[1] * t, z = p[2] + L[2] * t; if (z > 11000) break; const h = this.moon.height(x, y) - (x * x + y * y) / (2 * R); mn = Math.min(mn, (z - h) / t); if (mn < -.01) return 0; } return sm(-.0048, .0048, mn); }
  captureEnv(look, camM, camE, Mm, Me, X) {
    const r = this.eng.r, L = { dir: look.dir, hfov: 6, vfov: 6 }; const full = (u) => { u.uAzW.value = Math.PI; u.uAz0.value = 0; }; full(this.moon.u); full(this.earth.u); const old = r.getRenderTarget(); const env = this.scene.environment; this.scene.environment = null; const se = this.earth.sm.uniforms.uInv.value.clone(); const cams = this.cube.children; const inv = this.earth.sm.uniforms.uInv.value; const sh = r.shadowMap.enabled; r.shadowMap.autoUpdate = false; const on = this.moon.u.uShadowOn.value; this.moon.u.uShadowOn.value = 0; this.earth.u.uShadowOn.value = 0;
    this.earth.sky.onBeforeRender = (rr, sc, cam) => { inv.copy(cam.projectionMatrix).multiply(new THREE.Matrix4().extractRotation(cam.matrixWorldInverse)).invert(); }; this.cube.position.set(0, 0, 0); this.cube.update(r, this.scene); this.envPM = this.pmrem.fromCubemap(this.envRT.texture, this.envPM || null); this.scene.environment = this.envPM.texture; this.envX = X; r.setRenderTarget(old); r.shadowMap.autoUpdate = true; inv.copy(se); this.moon.u.uShadowOn.value = this.earth.u.uShadowOn.value = on;
    this.moon.update(camM, Mm, look); this.earth.update(camE, Me, look, this.cam);
  }
  draw() { this.eng.render(this.scene, this.cam, this.time); }
  // 方向 → 画面の位置（名前の表示に使う）。[x,y] は0〜1。後ろ側なら null
  project(d) { const v = v3(d).applyQuaternion(this.cam.quaternion.clone().invert()); if (v.z >= 0) return null; v.applyMatrix4(this.cam.projectionMatrix); return [v.x * .5 + .5, .5 - v.y * .5]; }
}
// 発射場ごとの、陸のある方角（地上カメラを置く向き。北=0, 東=90）
const LANDSIDE = { tanegashima: 285, taiki: 310, kennedy: 250, starbase: 255, kourou: 200, sriharikota: 265, mahia: 325 };
function fovSet(cam, f) { cam.fov = f; }
// 正面f・右r・上u から、横yaw・縦pitch だけ向きを変えた方向
function dirOf(f, r, u, yaw, pitch) { const c = Math.cos(pitch); return V.norm(V.add(V.add(V.mul(f, Math.cos(yaw) * c), V.mul(r, Math.sin(yaw) * c)), V.mul(u, Math.sin(pitch)))); }
function upFixed(s) { const la = s.lat * D2R, lo = s.lon * D2R; return [Math.cos(la) * Math.cos(lo), Math.cos(la) * Math.sin(lo), Math.sin(la)]; }
function ctrAlt(r, Me) { const f = M3.applyT(Me, r), z = f[2] / V.len(f), b = 1 - 1 / 298.257; return V.len(r) - R_E / Math.sqrt(1 - z * z + z * z / (b * b)); }
// 天体（中心の向きc[km]、半径r）に太陽がかくれる割合
function eclipse(c, sd, r) { const l = V.len(c), a = Math.asin(Math.min(1, r / l)), sep = V.angle(c, sd); return sm(a - .0047, a + .0047, sep); }
// 空気を通った太陽の色（低いほど赤く弱い）
export function sunColor(c0, alt = 0) { const h = Math.asin(clamp(c0, -1, 1)) / D2R; if (h < -1.5 - Math.sqrt(Math.max(0, alt)) * 1.1) return [0, 0, 0]; const am = Math.exp(-alt / 8.5) / (Math.max(0, Math.sin(Math.max(h, 0) * D2R)) + .50572 * (Math.max(h, 0) + 6.07995) ** -1.6364); return [.062 + .02, .122 + .02, .25 + .02].map((k) => Math.exp(-k * am) * sm(-1.5, .8, h + Math.sqrt(Math.max(0, alt)) * 1.1)); }
