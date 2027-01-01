// ============================================================
// base.js … 月面基地「月の宿」、地球の発射台、月面散歩、砂ぼこり・煙
//   基地の中の位置は (x=東, y=北) メートルで表す。地面の高さは月の実測データから
// ============================================================
import * as THREE from 'three';
import { cloth, dust, weather, treeGeo, leafMat, Grass } from './detail.js';
import { V, M3 } from './ephem.js';

const rnd = (() => { let s = 7; return () => { s = (s * 16807) % 2147483647; return s / 2147483647; }; })();   // いつも同じ並びになる乱数
export const HAB = [210, -60], SOLAR = [330, 90], ROVER = [62, -34];
const LAMPS = [[24, 24, 7, 1], [-24, 24, 7, 1], [-24, -24, 7, 1], [24, -24, 7, 1], [HAB[0] - 3, HAB[1] + 16, 4.5, 1.5], [120, -30, 5, .8]];

export class MoonBase {
  constructor(q) { this.q = q; this.root = new THREE.Group(); this.root.visible = false; this.lights = []; }
  async load(gltf, base, moon, craft) {
    const names = ['habitat', 'solartower', 'padlights', 'rocks', 'suit', 'rover', 'room']; const G = await Promise.all(names.map((n) => gltf.loadAsync(base + n + '.glb'))); const o = {}; names.forEach((n, i) => { o[n] = G[i].scene; craft.fix(o[n], n === 'room'); }); if (!this.q.low) o.suit.traverse((x) => { if (x.isMesh) for (const mm of [x.material].flat()) if (/^(shell|suit|strap|glove|rub)/.test(mm.name)) cloth(mm); }); if (!this.q.low) o.rover.traverse((x) => { if (x.isMesh) for (const mm of [x.material].flat()) if (!/lamp|glass|win|scr|red/i.test(mm.name)) dust(mm); });
    const put = (obj, x, y, dz = 0, rot = 0) => { obj.position.set(x, moon.height(x, y) + dz, -y); obj.rotation.y = rot; this.root.add(obj); return obj; };
    this.hab = put(o.habitat, ...HAB, 0); this.hab.position.y = Math.min(...[[-14, 0], [14, 0], [0, -14], [0, 10], [0, 0]].map(([a, b]) => moon.height(HAB[0] + a, HAB[1] + b))) + .25; put(o.padlights, 0, 0);
    this.towers = [0, 1, 2, 3].map((k) => { const t = k ? o.solartower.clone(true) : o.solartower; put(t, SOLAR[0] + (k % 2) * 26, SOLAR[1] + Math.floor(k / 2) * 30); return t; });
    this.rover = put(o.rover, ...ROVER, 0, .7); this.tilt(this.rover, moon, ROVER);
    // 宇宙服の人たち
    const S = {}; o.suit.traverse((x) => { if (/^suit_(stand|walk|wave)$/.test(x.name)) S[x.name.slice(5)] = x; }); this.suits = S; this.crew = []; o.suit.traverse((x) => { x.receiveShadow = false; });   // 細かいしわに影のちらつきが出るのを防ぐ

    const man = (k, x, y, rot) => { const g = new THREE.Group(), c = S[k].clone(true); c.position.set(0, 0, 0); g.add(c); put(g, x, y, 0, rot); this.crew.push(g); return g; }; man('wave', 38, -22, -.5); man('stand', 66, -28, 2.2); this.me = new THREE.Group(); this.meP = {}; for (const k of ['stand', 'walk']) { const c = S[k].clone(true); c.position.set(0, 0, 0); this.meP[k] = c; this.me.add(c); } this.me.visible = false; this.root.add(this.me);
    // 岩をばらまく（小さい岩ほど多い。実際の月面と同じ傾向）
    const kinds = []; o.rocks.traverse((x) => { if (x.isMesh) kinds.push(x); }); const N = this.q.low ? 700 : 2200, dm = new THREE.Object3D(); this.big = [];
    kinds.forEach((k, i) => { const im = new THREE.InstancedMesh(k.geometry, sunCut(k.material, this.rockU ??= { uCE: { value: new THREE.Vector4() }, uCN: { value: new THREE.Vector4() }, uV1: moon.u.uV1 }), Math.floor(N / kinds.length)); im.castShadow = im.receiveShadow = true; im.frustumCulled = false; for (let j = 0; j < im.count; j++) { let x, y, r; do { r = 26 + 520 * Math.pow(rnd(), 1.4); const a = rnd() * 6.283; x = 60 + r * Math.cos(a); y = -10 + r * Math.sin(a); } while (Math.hypot(x, y) < 34 || Math.hypot(x - HAB[0], y - HAB[1]) < 44 || Math.hypot(x - 62, y + 34) < 9 || (Math.abs(y + x * .2857) < 6 && x > 0 && x < 210)); const s = .05 * Math.pow(rnd() + .004, -.62); const sz = Math.min(s, 2.4); dm.position.set(x, moon.height(x, y) - sz * .12, -y); dm.rotation.set(rnd() * .6, rnd() * 6.28, rnd() * .6); dm.scale.setScalar(sz); dm.updateMatrix(); im.setMatrixAt(j, dm.matrix); if (sz > .6) this.big.push([x, y, sz * .8]); } this.root.add(im); });
    // 日光を地形の影で切る物の一覧（高さH mまで）
    this.cuts = [cutGroup(this.me, 2.2), ...this.crew.map((g) => cutGroup(g, 2.2)), cutGroup(this.rover, 5), cutGroup(this.hab, 9), ...this.towers.map((t) => cutGroup(t, 22))];
    // 足あと（歩いた所に残る）
    const fg = new THREE.PlaneGeometry(.17, .36); fg.rotateX(-Math.PI / 2); this.foot = new THREE.InstancedMesh(fg, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, uniforms: {}, vertexShader: `#include <common>
#include <logdepthbuf_pars_vertex>
varying vec2 v; void main(){ v=uv; gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);
#include <logdepthbuf_vertex>
}`, fragmentShader: `#include <common>
#include <logdepthbuf_pars_fragment>
varying vec2 v; void main(){
#include <logdepthbuf_fragment>
vec2 p=(v-.5)*2.; float w=.72-.16*smoothstep(-.2,.3,p.y)+.12*smoothstep(.3,.8,p.y); float d=max(abs(p.x)/w,abs(p.y)); float a=smoothstep(1.,.82,d); float t=smoothstep(.35,.5,abs(fract(p.y*5.)-.5)*2.); gl_FragColor=vec4(0.,0.,0.,a*(.35+.4*t)); }` }), 400); this.foot.count = 0; this.foot.frustumCulled = false; this.footN = 0; this.root.add(this.foot);
    // 部屋
    this.room = o.room; this.room.visible = false; this.room.position.set(HAB[0], this.hab.position.y + 1.0, -HAB[1] - 1.5); this.root.add(this.room); this.rl = [new THREE.PointLight(0xffd6a8, 1.6, 14, 1.8), new THREE.PointLight(0xffd6a8, 1.1, 14, 1.8)]; this.rl[0].position.set(0, 2.5, 1.5); this.rl[1].position.set(2.6, 2.2, 0); this.room.add(...this.rl);
    // 灯り
    this.pl = LAMPS.map(([x, y, h, k]) => { const l = new THREE.PointLight(0xfff0dc, 0, 160, 2); l.position.set(x, moon.height(x, y) + h, -y); l.userData.k = k; this.root.add(l); return l; }).slice(0, 6);
    this.makeDust(moon); this.lamps = []; this.root.traverse((x) => { if (x.isMesh && !this.inRoom(x)) for (const mm of [x.material].flat()) if (/^(lamp|warm|blue|red|scr)/.test(mm.name)) this.lamps.push(mm); });
    this.moon = moon; this.ready = true; this.root.traverse((x) => { if (x.isMesh && x.material.name === 'wh') x.visible = false; });   // 着陸場の線は地面の絵として描く
  }
  inRoom(x) { while (x) { if (x === this.room) return true; x = x.parent; } return false; }
  tilt(o, moon, [x, y]) { const e = 1.2, dx = (moon.height(x + e, y) - moon.height(x - e, y)) / (2 * e), dy = (moon.height(x, y + e) - moon.height(x, y - e)) / (2 * e); const n = new THREE.Vector3(-dx, 1, dy).normalize(); o.quaternion.premultiply(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), n)); }
  // 着陸・離陸の噴射で飛ばされる砂。空気がないので、舞い上がらず低くまっすぐ飛んでいく
  makeDust() {
    this.du = { uI: { value: 0 }, uT: { value: 0 }, uSun: { value: new THREE.Vector3() }, uL: { value: 0 }, uAge: { value: 0 } }; const g = new THREE.PlaneGeometry(1, 1, 160, 40); this.dust = new THREE.Mesh(g, new THREE.ShaderMaterial({ uniforms: this.du, transparent: true, depthWrite: false, side: THREE.DoubleSide, vertexShader: `#include <common>
#include <logdepthbuf_pars_vertex>
varying vec2 v; uniform float uAge; void main(){ v=uv; float a=uv.x*6.2831853,r=30.+6.*sin(a*5.+1.)+pow(max(uv.y,0.),1.5)*230.; vec3 p=vec3(cos(a)*r,.3+r*.055*(1.+.25*sin(a*7.)+.15*sin(a*17.+2.)),sin(a)*r); gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
#include <logdepthbuf_vertex>
}`, fragmentShader: `#include <common>
#include <logdepthbuf_pars_fragment>
varying vec2 v; uniform float uI,uT,uL; float h(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); } float n(vec2 p,float w){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); float a=mod(i.x,w),b=mod(i.x+1.,w); return mix(mix(h(vec2(a,i.y)),h(vec2(b,i.y)),f.x),mix(h(vec2(a,i.y+1.)),h(vec2(b,i.y+1.)),f.x),f.y); }
void main(){
#include <logdepthbuf_fragment>
float y=v.y; float wx=v.x+.006*(n(vec2(v.x*24.,y*3.-uT*1.5),24.)-.5); float s=n(vec2(wx*60.,y*7.-uT*5.),60.)*.45+n(vec2(wx*170.,y*16.-uT*9.),170.)*.30+n(vec2(v.x*12.,y*2.5-uT*1.6),12.)*.62; s=mix(s,.62,.35); float a=clamp(uI*(s*1.5-.35)*pow(max(0.,1.-y),2.6)*smoothstep(0.,.10,y),0.,.62); gl_FragColor=vec4(vec3(.17,.16,.15)*uL,a); }` })); this.dust.frustumCulled = false; this.dust.visible = false; this.root.add(this.dust);
  }
  // rootPos: カメラから見た基地の位置[m]、M: 月の向き
  update(o) {
    const { moon, M, exp, sunDir, view, ms, m, id, craft, dt } = o, E = M3.apply(M, moon.bE), N = M3.apply(M, moon.bN), U = M3.apply(M, moon.bU); const mt = new THREE.Matrix4().set(E[0], U[0], -N[0], 0, E[1], U[1], -N[1], 0, E[2], U[2], -N[2], 0, 0, 0, 0, 1); this.root.quaternion.setFromRotationMatrix(mt); this.E = E; this.N = N; this.U = U;
    const sl = [V.dot(sunDir, E), V.dot(sunDir, N), V.dot(sunDir, U)]; this.sunLocal = sl; for (const t of this.towers) { const x = t.getObjectByName('st_turn'); if (x) x.rotation.y = Math.atan2(sl[0], -sl[1]); }
    const day = sl[2] > .03 ? .25 : 1; for (const l of this.pl) l.intensity = l.userData.k * (l.userData.head ? 1 : 1.6) * exp * (l.userData.head ? 1 : day); for (const mm of this.lamps) mm.emissiveIntensity = Math.min(30, (/^red|^blue/.test(mm.name) ? .02 : /^warm/.test(mm.name) ? .010 : .05) * exp * (mm.userData.em || 1));
    const u = moon.u; LAMPS.forEach(([x, y, h, k], i) => { const p = this.world([x, y], h); u.uLamp.value[i].set(...p, 1); u.uLampC.value[i].set(1, .90, .76).multiplyScalar(k * 1.6 * day / Math.PI); });
    // 月面散歩で暗いときは、6つめの灯りをヘルメットのライトとして使う
    const hl = this.pl[5], W = o.walker; hl.userData.head = view === 'walk' && o.dark; if (hl.userData.head) { const x = W.x, y = W.y; hl.position.set(x, W.z + 1.95, -y); hl.intensity = o.craft && this.me.visible ? 0 : .02 * exp;   // 自分の姿を外から見るとき、自分のライトで自分が光らないように
      u.uLamp.value[5].set(...this.world([x, y], W.z - moon.height(x, y) + 1.95), 1); u.uLampC.value[5].set(1, .95, .88).multiplyScalar(.02 / Math.PI); } else { const [x, y, h] = LAMPS[5]; hl.position.set(x, moon.height(x, y) + h, -y); }
    // 物ごとに、影の終わる高さを調べる（毎回1つか2つずつ）
    { const P = this.root.position, U3 = U, up0 = V.dot([P.x, P.y, P.z], U3); this.rockU.uCE.value.set(...E, V.dot([P.x, P.y, P.z], E)); this.rockU.uCN.value.set(...N, V.dot([P.x, P.y, P.z], N));
      const all = o.shipCut ? [...this.cuts, o.shipCut] : this.cuts, n = all.length; this.ck = ((this.ck ?? -1) + 1) % n; all.forEach((c, i) => { const p = c === o.shipCut ? { x: 0, y: o.shipZ, z: 0 } : c.root.position; if (o.snap || i === this.ck || (i === 0 && view === 'walk') || !c.h) { const f = (h) => o.sunAt([p.x, -p.z, p.y + h], sl); const find = (q) => { if (f(c.H) < q) return 1e4; if (f(.15) > q) return -9; let a = .15, b = c.H; for (let k = 0; k < 9; k++) { const md = (a + b) / 2; if (f(md) < q) a = md; else b = md; } return b; }; const lo = find(.06), hi = find(.94); c.h = lo > 9e3 ? [1e4, 1e4 + 1] : [lo, hi > 9e3 ? lo + (c.H - lo) * 2 + 1 : Math.max(hi, lo + .08)]; } c.U.uCut.value.set(...U3, up0 + p.y); c.U.uCutH.value.set(...c.h); }); }
    this.room.visible = view === 'room'; this.hab.visible = view !== 'room';
    // 砂ぼこり
    let d = 0; if (m) { const e = m.ev; if (ms > e.vert - 12e3 && ms < e.land + 1200) d = Math.min(1, (ms - e.vert + 12e3) / 26e3) * (ms > e.land ? 1 - (ms - e.land) / 1200 : 1); if (ms > e.ascent - 300 && ms < e.ascent + 9e3) d = Math.max(d, 1 - Math.max(0, ms - e.ascent - 3e3) / 6e3); } this.dust.visible = d > 0; this.du.uI.value = d; this.du.uT.value = o.time; this.du.uL.value = exp * (sl[2] > 0 ? 1 : .02) * Math.max(.25, .6);
  }
  world([x, y], h) { const z = this.moon ? this.moon.height(x, y) + h : h; const p = this.root.position; return [p.x + this.E[0] * x + this.N[0] * y + this.U[0] * z, p.y + this.E[1] * x + this.N[1] * y + this.U[1] * z, p.z + this.E[2] * x + this.N[2] * y + this.U[2] * z]; }
}

// ============================================================
// 月面散歩。重力は地球の約6分の1（1.62 m/s²）
// ============================================================
// 月面の物に当たる日光を、地形の影に合わせて切る。
//   uCut = (上向き, 基準の高さ)、uCutH = 影が終わりはじめる高さと、日がすっかり当たる高さ
//   小さい岩は数が多いので、地面の影の絵（uV1）をそのまま使う
function sunCut(mat, U) {
  const m = mat.clone(), T = !!U.uV1; m.userData = { ...mat.userData };
  const pre = mat.userData.dt ? mat.onBeforeCompile : null, preKey = pre ? mat.customProgramCacheKey() : '';   // 先に付けた「よごれ」の処理も続けて使う
  m.onBeforeCompile = (sh) => { pre?.(sh); Object.assign(sh.uniforms, U); const head = T ? 'uniform vec4 uCE,uCN; uniform sampler2D uV1;' : 'uniform vec4 uCut; uniform vec2 uCutH;';
    const k = T ? 'vec2 cq=vec2(dot((viewMatrix*vec4(uCE.xyz,0.)).xyz,-vViewPosition)-uCE.w,dot((viewMatrix*vec4(uCN.xyz,0.)).xyz,-vViewPosition)-uCN.w); float cutK=smoothstep(.25,.75,textureLod(uV1,cq/2048.+.5,0.).b);' : 'float cutK=smoothstep(uCutH.x,uCutH.y,dot((viewMatrix*vec4(uCut.xyz,0.)).xyz,-vViewPosition)-uCut.w);';
    const L = THREE.ShaderChunk.lights_fragment_begin, key = 'getDirectionalLightInfo( directionalLight, directLight );'; if (!L.includes(key)) return;
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\n' + head).replace('#include <lights_fragment_begin>', k + '\n' + L.replace(key, key + ' directLight.color *= cutK;')); };
  m.customProgramCacheKey = () => (T ? 'cutT' : 'cutH') + preKey; return m;
}
export function cutGroup(root, H) { const U = { uCut: { value: new THREE.Vector4(0, 1, 0, 0) }, uCutH: { value: new THREE.Vector2(-9, -8) } }, M = new Map(); root.traverse((x) => { if (!x.isMesh) return; const one = (a) => { if (!a.isMeshStandardMaterial) return a; if (!M.has(a)) M.set(a, sunCut(a, U)); return M.get(a); }; x.material = Array.isArray(x.material) ? x.material.map(one) : one(x.material); }); return { root, U, H }; }
export class Walker {
  constructor() { this.x = 30; this.y = -14; this.z = 0; this.vz = 0; this.vx = 0; this.vy = 0; this.air = false; this.dist = 0; this.step = 0; this.side = 1; this.maxH = 0; }
  // f,s: 前後・左右の入力(-1..1)、yaw: 向き(北=0, 東回り)
  update(dt, f, s, yaw, jump, run, base) {
    const moon = base.moon, g = 1.62, sp = run ? 2.6 : 1.35; const wx = (Math.sin(yaw) * f + Math.cos(yaw) * s) * sp, wy = (Math.cos(yaw) * f - Math.sin(yaw) * s) * sp; const k = this.air ? .25 : 3.2; this.vx += (wx - this.vx) * Math.min(1, dt * k); this.vy += (wy - this.vy) * Math.min(1, dt * k);
    let nx = this.x + this.vx * dt, ny = this.y + this.vy * dt; const hit = [[-17, 0, 5.5], [-10, 0, 6.5], [-2, 0, 7], [6, 0, 7.5], [14, 0, 7], [20, 0, 4.5], [HAB_[0], HAB_[1], 17], [ROVER[0], ROVER[1], 2.6], [38, -22, .6], [66, -28, .6], ...base.big]; for (const [cx, cy, r] of hit) { const dx = nx - cx, dy = ny - cy, d = Math.hypot(dx, dy); if (d < r + .35) { nx = cx + dx / d * (r + .35); ny = cy + dy / d * (r + .35); } }
    const R = Math.hypot(nx, ny); if (R > 900) { nx *= 900 / R; ny *= 900 / R; } const mv = Math.hypot(nx - this.x, ny - this.y); this.x = nx; this.y = ny; const gz = moon.height(nx, ny); if (this.z < gz) this.z = gz;
    if (!this.air) { this.z = gz; if (jump) { this.vz = 2.1; this.air = true; this.z0 = gz; } } else { this.vz -= g * dt; this.z += this.vz * dt; this.maxH = Math.max(this.maxH, this.z - gz); if (this.z <= gz) { this.z = gz; this.air = false; this.vz = 0; this.land = true; this.print(base, yaw); this.print(base, yaw); } }
    if (!this.air) { this.dist += mv; this.step += mv; if (this.step > .62) { this.step = 0; this.print(base, yaw); this.stepped = true; } }
    // 月面では弾むように歩くので、ゆっくり上下にゆれる
    this.bob = Math.abs(Math.sin(this.dist * 2.53)) * Math.min(1, Math.hypot(this.vx, this.vy)) * .07;
  }
  print(base, yaw) { this.side *= -1; const o = new THREE.Object3D(), x = this.x + Math.cos(yaw) * .16 * this.side, y = this.y - Math.sin(yaw) * .16 * this.side; o.position.set(x, base.moon.height(x, y) + .012, -y); o.rotation.y = -yaw; base.tilt(o, base.moon, [x, y]); o.updateMatrix(); const n = this.fn = ((this.fn ?? -1) + 1) % 400; base.foot.setMatrixAt(n, o.matrix); base.foot.count = Math.max(base.foot.count, n + 1); base.foot.instanceMatrix.needsUpdate = true; }
}
const HAB_ = HAB;

// ============================================================
// 地球の発射台と、打上げの煙
// ============================================================
export class LaunchSite {
  // 発射場のまわりに木を植える。衛星写真で「陸で、緑が濃い所」を選ぶ
  async plant(site, clear) {
    if (this.plantId === site.id) return; this.plantId = site.id; const get = (u) => new Promise((ok, ng) => { const i = new Image(); i.onload = () => { const c = document.createElement('canvas'); c.width = c.height = 768; const k = c.getContext('2d', { willReadFrequently: true }); k.drawImage(i, 0, 0, 768, 768); ok(k.getImageData(0, 0, 768, 768).data); }; i.onerror = ng; i.src = u; });
    const [col, sea] = await Promise.all([get(`tex/close_${site.id}.jpg`), get(`tex/csea_${site.id}.jpg`)]); if (this.plantId !== site.id) return;
    if (!this.trees) { this.trees = new THREE.InstancedMesh(treeGeo(this.q.low ? 22 : 60), leafMat(), this.q.low ? 900 : 4200); this.trees.frustumCulled = false; this.root.add(this.trees); }
    const o = new THREE.Object3D(), c = new THREE.Color(); let n = 0; const ca = Math.sin(clear), sa = Math.cos(clear); for (let k = 0; k < 90000 && n < this.trees.instanceMatrix.count; k++) { const r = 260 + 2300 * rnd() ** 1.5, a = rnd() * 6.2832, x = Math.sin(a) * r, y = Math.cos(a) * r; const al = x * ca + y * sa, pe = Math.abs(x * sa - y * ca); if (al > -80 && al < 960 && pe < 75 + Math.max(0, 830 - al) * .16) continue;
      { const c2 = Math.sin(clear - .4363), s2 = Math.cos(clear - .4363), a2 = x * c2 + y * s2, p2 = Math.abs(x * s2 - y * c2); if (a2 > -80 && a2 < 600 && p2 < 75 + Math.max(0, 470 - a2) * .16) continue; }   // 着陸用のカメラの前もあける
      const i = (Math.floor((.5 - y / 14000) * 768) * 768 + Math.floor((x / 14000 + .5) * 768)) * 4; if (sea[i] > 40) continue; const R = col[i], G = col[i + 1], B = col[i + 2]; const patch = Math.sin(x * .011 + 2) + Math.sin(y * .013) + Math.sin((x + y) * .007) > .2; if (!(patch && G >= R * .95 && R + G + B < 215)) continue;
      const s = 4 + 5 * rnd(); o.position.set(x, -.15 - r * r / 1.274e7, -y); o.rotation.y = rnd() * 6.28; o.scale.set(s * (1 + rnd() * .7), s * (.7 + rnd() * .5), s * (1 + rnd() * .7)); o.updateMatrix(); this.trees.setMatrixAt(n, o.matrix); this.trees.setColorAt(n, c.setRGB(.055 + .060 * rnd(), .105 + .060 * rnd(), .030 + .022 * rnd())); n++; }
    this.trees.count = n; this.trees.instanceMatrix.needsUpdate = true; if (this.trees.instanceColor) this.trees.instanceColor.needsUpdate = true;
  }
  constructor(q) { this.q = q; this.root = new THREE.Group(); this.root.visible = false; }
  async load(gltf, base, craft) {
    const g = await gltf.loadAsync(base + 'launchpad.glb'); this.pad = g.scene; craft.fix(this.pad); this.root.add(this.pad); this.pad.traverse((x) => { if (x.isMesh) for (const mm of [x.material].flat()) if (!/^lamp|glass|window/.test(mm.name)) weather(mm); }); if (!this.q.low) { this.grass = new Grass(15000); this.root.add(this.grass.m); } this.lamps = []; this.pad.traverse((x) => { if (x.isMesh) for (const m of [x.material].flat()) if (/^lamp/.test(m.name)) this.lamps.push(m); });
    // 帰ってくるときの着陸場（白い円の目じるし）
    const c = document.createElement('canvas'); c.width = c.height = 2048; const k = c.getContext('2d'); k.scale(2, 2); k.fillStyle = '#a3a19a'; k.fillRect(0, 0, 1024, 1024); k.strokeStyle = '#f2efe6'; k.lineWidth = 16; k.beginPath(); k.arc(512, 512, 400, 0, 7); k.stroke(); k.beginPath(); k.arc(512, 512, 180, 0, 7); k.stroke(); k.fillStyle = '#f0b93a'; k.beginPath(); k.arc(512, 512, 120, 0, 7); k.fill(); k.fillStyle = '#a3a19a'; k.beginPath(); k.arc(560, 480, 108, 0, 7); k.fill(); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
    this.lz = new THREE.Mesh(new THREE.CylinderGeometry(42, 43, .6, 96), [new THREE.MeshStandardMaterial({ color: 0x77756f, roughness: .95 }), new THREE.MeshStandardMaterial({ map: t, roughness: .95 }), new THREE.MeshStandardMaterial({ color: 0x555555 })]); weather(this.lz.material[1], true); weather(this.lz.material[0]); this.lz.position.y = .2; this.lz.receiveShadow = true; this.lz.visible = false; this.root.add(this.lz);
    // 夜の発射台の床を照らす明かり
    this.pool = new THREE.PointLight(0xfff1dc, 0, 900, 2); this.pool.position.set(46, 38, 46); this.root.add(this.pool);
    // 夜に機体を照らす投光器（3方向から）
    this.flood = [20, 140, 260].map((a) => { const l = new THREE.SpotLight(0xfff1dc, 0, 2600, .5, .7, 2); const r = a * Math.PI / 180; l.position.set(Math.cos(r) * 88, 6, Math.sin(r) * 88); l.target.position.set(0, 80, 0); this.root.add(l, l.target); return l; });
    // 煙：たくさんの丸い雲を重ねる
    const N = this.N = this.q.low ? 220 : 480, pg = new THREE.PlaneGeometry(2, 2), ig = new THREE.InstancedBufferGeometry(); ig.index = pg.index; ig.setAttribute('position', pg.attributes.position); const r = new Float32Array(N * 4); for (let i = 0; i < N * 4; i++) r[i] = rnd(); ig.setAttribute('rd', new THREE.InstancedBufferAttribute(r, 4)); ig.instanceCount = N;
    this.su = { uA: { value: -10 }, uUp: { value: new THREE.Vector3() }, uX: { value: new THREE.Vector3() }, uZ: { value: new THREE.Vector3() }, uSun: { value: new THREE.Vector3() }, uSunC: { value: new THREE.Color() }, uSky: { value: new THREE.Color() }, uFire: { value: 0 }, uW: { value: 0 }, uThin: { value: 1 } };
    this.smoke = new THREE.Mesh(ig, new THREE.ShaderMaterial({ uniforms: this.su, transparent: true, depthWrite: false, vertexShader: `#include <common>
#include <logdepthbuf_pars_vertex>
attribute vec4 rd; uniform float uA,uThin; uniform vec3 uUp,uX,uZ; varying vec2 v; varying float vA,vF; varying vec4 vR; varying vec3 vRight,vTop,vC;
void main(){ v=position.xy; vR=rd; float born=-2.+rd.x*rd.x*24.; float a=uA-born; float w=rd.y*6.2831853; float life=max(a,0.); float k=1.-exp(-life*.30); vec3 d=uX*cos(w)+uZ*sin(w); float far=(60.+260.*rd.z)*k; float hi=(8.+70.*rd.w*rd.w)*(1.-exp(-life*.10))+rd.w*life*.7; vec3 c=d*far+uUp*(4.+hi); float s=(7.+34.*k+life*.5)*(.6+.8*rd.w); vec3 vd=normalize((modelMatrix*vec4(0.,0.,0.,1.)).xyz),dd=d*far; float lat=length(dd-vd*dot(dd,vd)); float gap=mix(mix(.05,1.,smoothstep(14.,60.,lat)),1.,max(smoothstep(9.,20.,uA),1.-uThin)); vC=c; vA=a<0.?0.:gap*smoothstep(0.,.8,a)*exp(-life*mix(.10,.022,uThin))*.85*mix(.10,1.,uThin); vF=exp(-far*.03)*exp(-max(0.,uA-4.)*.5); vec4 mv=modelViewMatrix*vec4(0.,0.,0.,1.); mv=viewMatrix*vec4((modelMatrix*vec4(0.,0.,0.,1.)).xyz+c,1.); mv.xy+=position.xy*s; vRight=vec3(viewMatrix[0].x,viewMatrix[1].x,viewMatrix[2].x); vTop=vec3(viewMatrix[0].y,viewMatrix[1].y,viewMatrix[2].y); gl_Position=projectionMatrix*mv; if(vA<=0.) gl_Position=vec4(2.,2.,2.,1.);
#include <logdepthbuf_vertex>
}`, fragmentShader: `#include <common>
#include <logdepthbuf_pars_fragment>
varying vec2 v; varying float vA,vF; varying vec4 vR; varying vec3 vRight,vTop,vC; uniform vec3 uSun,uSunC,uSky,uUp; uniform float uFire; float h(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); } float n(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y); }
void main(){
#include <logdepthbuf_fragment>
float r=length(v); if(r>1.) discard; vec2 q=v*1.7+vR.xy*50.; float f=n(q*1.5)*.32+(1.-abs(2.*n(q*2.1+5.)-1.))*.18+n(q*3.6)*.30+n(q*8.)*.13+n(q*17.)*.07; float a=vA*(1.-smoothstep(.25,1.,r+(f-.5)*.9))*pow(max(0.,1.-r*r),1.2)*1.3; a=min(a,.9); vec3 nn=normalize(vRight*v.x+vTop*v.y+cross(vRight,vTop)*sqrt(max(0.,1.-r*r))+(f-.5)*1.3); float l=pow(max(0.,dot(nn,uSun)*.55+.45),1.2)*1.2; vec3 c=vec3(.92)*(uSunC*l*(.7+.5*f)+mix(vec3(dot(uSky,vec3(.33))),uSky,.45)*(1.25+.55*dot(nn,uUp)))+vec3(1.,.45,.15)*uFire*vF*(.4+f); gl_FragColor=vec4(c,a); }` })); this.smoke.frustumCulled = false; this.smoke.renderOrder = 3; this.smoke.visible = false; this.root.add(this.smoke); this.ready = true;
  }
}
