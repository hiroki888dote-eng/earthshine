// ============================================================
// craft.js … 宇宙船「アースシャイン」と打上げロケット「橘」
//   ・いまが旅のどの場面か（phaseAt）
//   ・場面ごとの機体の向き（attitude）
//   ・脚・放熱板・噴射・大気圏突入の炎などの動き
// ============================================================
import * as THREE from 'three';
import { skin } from './detail.js';
import { V, MU_E, MU_M, R_E, R_M, sunPos, moonPos, earthMatrix, OMEGA_E } from './ephem.js';
import { density } from './mission.js';

const H = 3600e3, MIN = 60e3, clamp = (x, a, b) => Math.max(a, Math.min(b, x)), sm = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const smooth = sm;

// ---- 場面の一覧（始まりの時刻・題名・説明） ----
export function phases(m) {
  const e = m.ev, P = (id, t, name, desc) => ({ id, t, name, desc });
  return [
    P('pad', -Infinity, '打上げ準備', '発射台で推進剤を入れ終え、出発を待っています。'),
    P('asc1', e.launch, '打上げ（1段目）', '1段目「橘」の33基のエンジンで上昇中。体には最大3Gほどの重さがかかります。'),
    P('sep', e.meco, '1段目の切り離し', '1段目を切り離しました。1段目は発射場へ戻っていきます。'),
    P('asc2', e.ses, '上昇（アースシャイン）', '「アースシャイン」自身のエンジンで地球を回る軌道へ向かっています。'),
    P('leo', e.seco, '地球を回る軌道', '高さ約400km。約92分で地球を1周しています。'),
    P('rdv', e.dock - 40 * MIN, '補給船に接近', '月まで行く燃料を受け取るため、補給船に近づいています。'),
    P('fuel', e.dock, '燃料の補給', '補給船とつながり、液体水素を受け取っています。補給船には、先に4〜5回の打ち上げで燃料をためてあります。'),
    P('leo2', e.undock, '出発の位置へ', '補給が終わりました。月へ向けて加速する場所まで地球を回ります。'),
    P('tli', e.tli, '月へ向けて加速', 'エンジンを約6分半ふかし、秒速約10.8kmまで加速します。'),
    P('coast', e.tliEnd, '月への飛行', 'エンジンを止め、地球の引力に引かれて少しずつ減速しながら月へ向かっています。'),
    P('near', e.soi, '月が近い', '月の引力が、道すじを大きく曲げはじめる所に入りました。月までの距離が約4万kmになると、月に引かれる力のほうが強くなります。'),
    P('loi', e.loi, '月の軌道に入る', 'エンジンを逆向きにふかして減速し、月を回る軌道に入ります。'),
    P('llo', e.loiEnd, '月を回る軌道', '高さ約100km。約2時間で月を1周し、着陸のタイミングを待っています。'),
    P('desc0', e.doi, '降下の始まり', '軌道をほんの少し下げました。最も低い所（高さ15km）で本格的な減速を始めます。'),
    P('desc', e.pdi, '月面へ降下', 'エンジンで秒速1.7kmのスピードを落としながら降りています。'),
    P('gate', e.gate, '着陸地点へ接近', '測った地形と見比べながら近づいています。着陸の少し前に、立っていた機体を横向きに寝かせます。船室は逆向きに回るので、床はいつも下のままです。'),
    P('vert', e.vert, '最終降下', '横向きのまま、お腹の4つのエンジンでゆっくり降りています。まもなく着陸です。'),
    P('moon', e.land, '月面滞在', '月の南極近く、マラパート山の「月の宿」に滞在しています。この間に、月の氷から作った液体水素を船に足します。'),
    P('masc', e.ascent, '月を離れる', 'お腹のエンジンで浮き上がり、機首を上げてから、後ろの主エンジンで月を回る軌道へ上昇しています。'),
    P('llo2', e.llo2, '月を回る軌道（帰り）', '地球へ向かう出発のタイミングを待っています。'),
    P('tei', e.tei, '地球へ向けて加速', 'エンジンをふかし、月の引力をふりきります。'),
    P('back', e.teiEnd, '地球への飛行', 'はじめは月に引かれて少し遅くなり、そのあとは地球に引かれて、だんだん速くなりながら帰ります。'),
    P('prep', e.ei - 25 * MIN, '大気圏突入の準備', '放熱板をしまい、お腹の黒い耐熱面を前に向けます。'),
    P('entry', e.ei, '大気圏突入', '空気にぶつかって減速しています。機体のまわりは高温のガスに包まれます。'),
    P('flop', e.home - 75e3, '空からの降下', '平たいお腹で空気を受け、速さを落としながら降りています。'),
    P('flip', e.flip, '横向きのまま着陸', 'お腹の4つのエンジンに火をつけ、横向きのまま静かに着陸します。'),
    P('home', e.home, '帰還', '地球に帰ってきました。おかえりなさい。'),
  ];
}
export function phaseAt(list, ms) { let k = 0; while (k + 1 < list.length && list[k + 1].t <= ms) k++; return k; }

// a を b に直角な成分だけにして長さ1に
const perp = (a, b) => V.norm(V.mad(a, b, -V.dot(a, b)));
// エンジンが機体を押す向き＝「実際の加速度 − 重力」
function thrustDir(m, ms, h = 1200) {
  const a = m.state(ms - h), b = m.state(ms + h), c = m.state(ms); if (a.center !== c.center || b.center !== c.center) return null; const dt = 2 * h / 1000, r = V.len(c.r), mu = c.center === 'E' ? MU_E : MU_M;
  return V.mad(V.mul(V.sub(b.v, a.v), 1 / dt), c.r, mu / r ** 3);
}
// ============================================================
// 機体の向き。n=機首, w=背中（どちらも長さ1）。お腹は −w、客室の窓は横（w×n）
//   cu = 船室の「上」。船室は機内で回る作りで、体に重さがかかる向きがいつも床になる
//   p  = 月面の近くで、立った姿勢(0)から横向きの姿勢(π/2)へ寝かせた角度
// ============================================================
export function attitude(m, ms, id, target = 'auto') {
  const o = attitude0(m, ms, id, target); if (o.top) return o;
  // attitude0 の w は「窓を向けたい向き」。窓は横にあるので、そこから背中の向きを求める
  const W = o.w, p = o.p || 0, n = V.norm(V.add(V.mul(o.n, Math.cos(p)), V.mul(V.cross(W, o.n), Math.sin(p)))); return { ...o, n, w: V.cross(n, W), cu: o.n, p };
}
function attitude0(m, ms, id, target) {
  const e = m.ev, s = m.state(ms), up = V.norm(s.r), vh = V.norm(s.v); const north = V.norm(V.sub([0, 0, 1], V.mul(up, up[2]))), east = V.cross(north, up);
  const orbit = (dip) => { const f = perp(s.v, up), a = dip * Math.PI / 180; return { n: V.add(V.mul(up, Math.cos(a)), V.mul(f, Math.sin(a))), w: V.add(V.mul(f, Math.cos(a)), V.mul(up, -Math.sin(a))) }; };
  const coast = () => { const g = m.geo(ms).r, M = moonPos(ms), sun = V.norm(V.sub(sunPos(ms), g)); let w; const dE = V.norm(V.mul(g, -1)), dM = V.norm(V.sub(M, g)); let k = target; if (k === 'auto') k = V.len(V.sub(M, g)) * 2.2 < V.len(g) ? 'moon' : 'earth'; w = k === 'moon' ? dM : k === 'earth' ? dE : k === 'sun' ? sun : V.norm(V.cross(sun, [0, 0, 1])); let n = V.mad(sun, w, -V.dot(sun, w)); n = V.len(n) < 0.08 ? perp([0, 0, 1], w) : V.mul(V.norm(n), -1); return { n, w, look: k }; };
  switch (id) {
    case 'pad': { const f = fwdAt(m, e.launch + 40e3, up); return { n: up, w: f }; }
    case 'asc1': case 'sep': case 'asc2': { const t = (ms - e.launch) / 1000; let a = id === 'sep' ? null : thrustDir(m, ms, Math.min(1200, Math.max(300, (ms - e.launch) / 2))); if (id === 'asc2' && (ms < e.ses + 1300 || ms > e.seco - 1300)) a = thrustDir(m, clamp(ms, e.ses + 1300, e.seco - 1300)); if (id === 'asc1' && ms > e.meco - 1300) a = thrustDir(m, e.meco - 1300);
      const f = fwdAt(m, Math.max(ms, e.launch + 40e3), up); let n; if (!a) { const p = V.norm(thrustDir(m, e.meco - 1300)), q = V.norm(thrustDir(m, e.ses + 1300)); n = V.norm(V.lerp(p, q, sm(e.meco, e.ses, ms))); } else n = V.norm(a); if (t < 14) n = V.norm(V.lerp(up, n, sm(8, 14, t))); return { n, w: perp(V.mad(f, up, -.35), n) }; }
    case 'leo': case 'rdv': case 'fuel': case 'leo2': case 'llo': case 'desc0': case 'llo2': { const R = s.center === 'E' ? 6371 : R_M, dip = Math.acos(clamp(R / V.len(s.r), -1, 1)) * 180 / Math.PI; let o = orbit(dip * .72);
      if (target === 'earth' || target === 'moon' || target === 'star') { const g = m.geo(ms).r, d = target === 'star' ? up : V.norm(target === 'earth' ? V.mul(g, -1) : V.sub(moonPos(ms), g)); o = { w: d, n: perp(V.mad(up, vh, .3), d) }; }
      // 燃焼の前後は、噴射の向きへゆっくり回っておく
      const mix = (t0, k) => { const a = V.norm(thrustDir(m, t0)); const w = perp(V.mul(up, -1), a), f = k; return { n: V.norm(V.lerp(o.n, a, f)), w: V.norm(V.lerp(o.w, w, f)) }; };
      if (id === 'leo2') { const k = sm(e.tli - 6 * MIN, e.tli - 2 * MIN, ms); if (k > 0) o = mix(e.tli + 2000, k); } if (id === 'llo2') { const k = sm(e.tei - 8 * MIN, e.tei - 3 * MIN, ms); if (k > 0) o = mix(e.tei + 2000, k); } if (id === 'desc0') { const k = sm(e.pdi - 6 * MIN, e.pdi - 2 * MIN, ms); if (k > 0) o = mix(e.pdi + 2000, k); } if (id === 'leo') { const k = 1 - sm(e.seco, e.seco + 3 * MIN, ms); if (k > 0) o = mix(e.seco - 1300, k); }
      return ortho(o); }
    case 'tli': case 'loi': case 'tei': { const E = { tli: [e.tli, e.tliEnd], loi: [e.loi, e.loiEnd], tei: [e.tei, e.teiEnd] }[id]; const a = V.norm(thrustDir(m, clamp(ms, E[0] + 1300, E[1] - 1300))); return { n: a, w: perp(V.mul(up, -1), a) }; }
    case 'coast': case 'near': case 'back': { let o = coast(); const go = (t0, k) => { const a = V.norm(thrustDir(m, t0)); o = { ...o, n: V.norm(V.lerp(o.n, a, k)), w: V.norm(V.lerp(o.w, perp(V.mul(up, -1), a), k)) }; };
      if (id === 'coast') { const k = 1 - sm(e.tliEnd, e.tliEnd + 4 * MIN, ms); if (k > 0) go(e.tliEnd - 1300, k); } if (id === 'near') { const k = sm(e.loi - 12 * MIN, e.loi - 5 * MIN, ms); if (k > 0) go(e.loi + 1300, k); } if (id === 'back') { const k = 1 - sm(e.teiEnd, e.teiEnd + 4 * MIN, ms); if (k > 0) go(e.teiEnd - 1300, k); } return ortho(o); }
    case 'desc': case 'gate': case 'vert': { const a = V.norm(thrustDir(m, clamp(ms, e.pdi + 1300, e.land - 1500)) || up); const lay = sm(e.vert - 38e3, e.vert - 8e3, ms); const n = V.norm(V.lerp(a, up, lay)); const f = perp(s.v, up), k = sm(e.vert - 80e3, e.vert - 40e3, ms); const pf = V.len(V.mad(s.v, up, -V.dot(s.v, up))) < .004 ? north : f; const d = V.norm(V.lerp(V.mad(V.mul(pf, -1), up, -.7), north, k)); return { n, w: perp(d, n), p: lay * Math.PI / 2 }; }
    case 'moon': return { n: up, w: north, p: Math.PI / 2 };
    case 'masc': { const t = (ms - e.ascent) / 1000; const a = V.norm(thrustDir(m, clamp(ms, e.ascent + 1300, e.llo2 - 1300), 1000) || up); const n = V.norm(V.lerp(up, a, sm(4, 12, t))); const f = fwdAt(m, Math.max(ms, e.ascent + 60e3), up); return { n, w: perp(V.lerp(north, V.mad(f, up, -.5), sm(14, 32, t)), n), p: (1 - sm(5, 16, t)) * Math.PI / 2 }; }
    case 'prep': { const o = coast(), x = entryAtt(m, e.ei, s), k = sm(e.ei - 24 * MIN, e.ei - 16 * MIN, ms); return { ...ortho({ n: V.norm(V.lerp(o.n, x.n, k)), w: V.norm(V.lerp(V.cross(o.n, o.w), x.w, k)) }), cu: V.norm(V.lerp(o.n, x.w, k)), top: 1 }; }
    case 'entry': case 'flop': { const x = entryAtt(m, ms, s); return { ...x, cu: x.w, top: 1 }; }
    default: { const x = entryAtt(m, e.flip, m.state(e.flip)), y = entryAtt(m, Math.min(ms, e.flip), m.state(Math.min(ms, e.flip))), k = sm(e.flip, e.flip + 5000, ms), h = perp(x.n, up); return { ...ortho({ n: V.norm(V.lerp(y.n, h, k)), w: V.norm(V.lerp(y.w, up, k)) }), cu: up, top: 1 }; }   // お腹を下にしたまま、水平に着陸
  }
}
function ortho(o) { const n = V.norm(o.n); return { ...o, n, w: perp(o.w, n) }; }
function fwdAt(m, ms, up) { const s = m.state(ms), w = s.center === 'E' ? V.cross([0, 0, OMEGA_E], s.r) : [0, 0, 0]; return perp(V.sub(s.v, w), up); }
// 大気圏突入の姿勢：お腹を前に向け、機首を60度起こす（遅くなると水平に寝る）
function entryAtt(m, ms, s) { const air = V.sub(s.v, V.mul(V.cross(earthMatrix(ms)[2], s.r), OMEGA_E)), sp = V.len(air), v = V.norm(air), up = V.norm(s.r), e = m.ev, q = m.state(e.ei), h0 = perp(q.v, up), al = (62 + 26 * sm(1.2, .25, sp)) * Math.PI / 180; const L = perp(V.mad(up, h0, .25), v); return { n: V.norm(V.add(V.mul(v, Math.cos(al)), V.mul(L, Math.sin(al)))), w: V.norm(V.add(V.mul(v, -Math.sin(al)), V.mul(L, Math.cos(al)))), air: sp, v }; }

// 向き(n,w) → 3Dモデルの回転。モデルは 機首=+Y、背中=−Z、客室の窓=+X
export function quatOf(a) { const X = V.cross(a.w, a.n), m = new THREE.Matrix4(); m.set(X[0], a.n[0], -a.w[0], 0, X[1], a.n[1], -a.w[1], 0, X[2], a.n[2], -a.w[2], 0, 0, 0, 0, 1); return new THREE.Quaternion().setFromRotationMatrix(m); }

// ---- エンジンの噴射の様子 ----
const PLUME_V = `#include <common>
#include <logdepthbuf_pars_vertex>
uniform float uLen,uR0,uR1,uPow; varying vec2 vU; varying vec3 vN,vV; void main(){ float y=uv.y; float r=uR0+(uR1-uR0)*pow(max(y,0.),uPow); vec3 p=vec3(position.x*r,-y*uLen,position.z*r); vU=vec2(uv.x,y); vec4 mv=modelViewMatrix*vec4(p,1.); vN=normalMatrix*vec3(position.x,0.,position.z); vV=-mv.xyz; gl_Position=projectionMatrix*mv;
#include <logdepthbuf_vertex>
}`;
const PLUME_F = `#include <common>
#include <logdepthbuf_pars_fragment>
uniform float uI,uT,uDia,uAir; uniform vec3 uC0,uC1; varying vec2 vU; varying vec3 vN,vV; float h(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); } float n(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y); }
void main(){
#include <logdepthbuf_fragment>
float f=pow(abs(dot(normalize(vN),normalize(vV))),1.7); float y=vU.y; float a=f*pow(max(0.,1.-y),1.6)*smoothstep(0.,.015,y+.006); float w=.7+.6*n(vec2(vU.x*14.,y*9.-uT*14.)); float vac=1.-uAir; a*=mix(1.,(.10+2.2*exp(-y*16.))/(1.+5.*y),vac); { float tb=n(vec2(vU.x*22.,y*16.-uT*22.))*.6+n(vec2(vU.x*51.,y*40.-uT*40.))*.4; a*=mix(1.,smoothstep(.10,.62,f*1.25+(tb-.5)*1.1)*1.35,uAir*smoothstep(.03,.35,y)); } float d=1.+uDia*.9*pow(.5+.5*cos(y*62.),6.)*exp(-y*7.); gl_FragColor=vec4(mix(uC0,uC1,smoothstep(0.,.55,y))*a*w*d*uI,1.); }`;
function plume(c0, c1) { const g = new THREE.CylinderGeometry(1, 1, 1, 40, 24, true); const u = { uLen: { value: 50 }, uR0: { value: 1 }, uR1: { value: 4 }, uPow: { value: .7 }, uI: { value: 0 }, uT: { value: 0 }, uDia: { value: 0 }, uAir: { value: 1 }, uC0: { value: new THREE.Color(...c0) }, uC1: { value: new THREE.Color(...c1) } }; const m = new THREE.Mesh(g, new THREE.ShaderMaterial({ uniforms: u, vertexShader: PLUME_V, fragmentShader: PLUME_F, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending })); const a = g.attributes.uv; for (let i = 0; i < a.count; i++) a.setY(i, 1 - a.getY(i)); m.frustumCulled = false; m.visible = false; return m; }

export class Craft {
  constructor(q) { this.q = q; this.root = new THREE.Group(); this.root.visible = false; }
  async load(gltf, base) {
    const [s, b, c] = await Promise.all(['earthshine', 'booster', 'cabin'].map((n) => gltf.loadAsync(base + n + '.glb'))); this.ship = s.scene; this.booster = b.scene; this.cabin = c.scene; this.fix(this.ship); this.fix(this.booster); this.fix(this.cabin, true);
    const get = (r) => { const o = {}; r.traverse((x) => { o[x.name] = x; }); return o; }; this.n = get(this.ship); this.root.add(this.ship); this.stack = new THREE.Group(); this.stack.add(this.booster); this.root.add(this.stack); this.stack.position.y = -66;
    // 1段目とのつなぎ目の覆いは、1段目といっしょに離れる
    const ad = this.n.adapter; this.stack.add(ad); ad.position.set(0, 66, 0);
    // 補給船とつなぐ2本の腕と、燃料を流す太い管
    this.link = new THREE.Group(); { const mt = new THREE.MeshStandardMaterial({ color: 0xb9bcc2, metalness: .5, roughness: .45 }), dk = new THREE.MeshStandardMaterial({ color: 0x30343c, roughness: .7 }); for (const [y, r, m2] of [[8, .3, mt], [18, .3, mt], [10.2, .5, dk]]) { const c = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 7.6, 20), m2); c.rotation.z = Math.PI / 2; c.position.set(9.4, y, 0); this.link.add(c); for (const x of [6.9, 12.2]) { const k = new THREE.Mesh(new THREE.CylinderGeometry(r * 2.1, r * 2.1, .8, 24), mt); k.rotation.z = Math.PI / 2; k.position.set(x, y, 0); this.link.add(k); } } this.link.traverse((x) => { x.castShadow = x.receiveShadow = true; }); this.link.visible = false; } this.root.add(this.link);
    // 船室：窓のすぐ内側にあり、窓の向き(横)を軸にして回る
    this.room = new THREE.Group(); this.room.position.set(5.4, 35, 0); this.root.add(this.room); this.cabin.position.set(0, -1.3, 0); this.room.add(this.cabin); this.cabin.visible = false; this.rabbit = this.cabin.getObjectByName('rabbit');
    // 補給船（同じ型の無人機。人が乗らないので窓はない）
    this.tanker = this.ship.clone(true); this.tanker.visible = false; this.tanker.traverse((x) => { if (x.isMesh && /^(glass|frame|dark|lamp)$/.test(x.material.name)) x.visible = false; }); const tn = get(this.tanker); for (const k of ['radiator_L', 'radiator_R', 'ramp', 'leg_0', 'leg_1', 'leg_2', 'leg_3']) tn[k].visible = false; this.root.add(this.tanker);
    new THREE.TextureLoader().load('tex/tanker_col.jpg', (t) => { t.colorSpace = THREE.SRGBColorSpace; t.flipY = false; t.anisotropy = 4; const M = new Map(); let big = null; this.tanker.traverse((x) => { if (x.isMesh && x.material.normalMap && x.material.map && !big) big = x.material.map; }); this.tanker.traverse((x) => { if (x.isMesh && x.material.map === big && big) { if (!M.has(x.material)) { const k = x.material.clone(); k.vertexColors = false; k.map = t; t.wrapS = big.wrapS; t.wrapT = big.wrapT; M.set(x.material, k); } x.material = M.get(x.material); } }); });
    // 噴射：1段目（大気中のオレンジの炎）、アースシャイン（真空中の青白い光）
    this.pl1 = plume([1, .80, .55], [1, .36, .10]); this.pl1.position.y = -66; this.pl2 = plume([.62, .74, 1], [.20, .34, 1]); this.pl2b = plume([.9, .92, 1], [.5, .6, 1]); this.root.add(this.pl1, this.pl2, this.pl2b); this.pl2.scale.set(1.35, 1, .62); this.pl2b.scale.set(1.5, 1, .55);
    this.pl3 = [[-2.9, 9], [2.9, 9], [-3.4, 34], [3.4, 34]].map(([x, y]) => { const p = plume([.62, .74, 1], [.20, .34, 1]); p.rotation.x = -Math.PI / 2; p.position.set(x, y, 2.3); this.root.add(p); return p; });   // お腹の着陸用エンジン4基
    this.eng = new THREE.PointLight(0xffb070, 0, 400, 1.6); this.eng.position.y = -75; this.root.add(this.eng);
    this.makePlasma();
    // 船室のあかり（外の景色が見やすいよう、いつも暗めに保つ）
    this.cl = [new THREE.PointLight(0xffd9b0, .5, 9, 2), new THREE.PointLight(0xffd9b0, .35, 9, 2)]; this.cl[0].position.set(-1.2, 2.5, .3); this.cl[1].position.set(1.7, 2.4, .4); this.cabin.add(...this.cl); this.ready = true;
  }
  fix(o, inside) { o.traverse((x) => { if (!x.isMesh) return; x.castShadow = x.receiveShadow = true; x.frustumCulled = false; for (const m of [x.material].flat()) { if (m.map) m.map.anisotropy = 8; if (!inside && m.normalMap && !this.q.low) { m.vertexColors = false; skin(m); } m.envMapIntensity = inside ? .035 : 1; m.userData.em = m.emissiveIntensity; if (inside) { if (/strip/.test(m.name)) { m.emissiveIntensity = .05; m.color.set(0); } if (/iwhite/.test(m.name)) m.color.multiplyScalar(.55); if (/screen/.test(m.name)) m.emissiveIntensity = .55; } } }); }
  makePlasma() {
    const v = `#include <common>
#include <logdepthbuf_pars_vertex>
varying vec3 vP,vN,vV; void main(){ vP=position; vec4 mv=modelViewMatrix*vec4(position,1.); vN=normalMatrix*normal; vV=-mv.xyz; gl_Position=projectionMatrix*mv;
#include <logdepthbuf_vertex>
}`, nz = `float h(vec3 p){ p=fract(floor(p+.5)*.1031); p+=dot(p,p.zyx+31.32); return fract((p.x+p.y)*p.z); } float n(vec3 p){ vec3 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(mix(h(i),h(i+vec3(1,0,0)),f.x),mix(h(i+vec3(0,1,0)),h(i+vec3(1,1,0)),f.x),f.y),mix(mix(h(i+vec3(0,0,1)),h(i+vec3(1,0,1)),f.x),mix(h(i+vec3(0,1,1)),h(i+vec3(1,1,1)),f.x),f.y),f.z); }`;
    this.pu = { uI: { value: 0 }, uT: { value: 0 }, uW: { value: new THREE.Vector3(0, 0, 1) }, uCol: { value: new THREE.Color(1, .45, .25) } };
    // 外から見たとき：機体のまわりの光るガスを、奥行き方向に少しずつ足し合わせて描く
    this.wake = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.ShaderMaterial({ uniforms: { ...this.pu, uCam: { value: new THREE.Vector3() }, uV: { value: new THREE.Vector3(0, 0, 1) } }, transparent: true, depthWrite: false, depthTest: true, side: THREE.BackSide, blending: THREE.AdditiveBlending, vertexShader: `#include <common>
#include <logdepthbuf_pars_vertex>
varying vec3 vQ; void main(){ vec3 p=position*vec3(120.,130.,130.)*2.; p.y+=22.; vQ=p; gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
#include <logdepthbuf_vertex>
}`, fragmentShader: `#include <common>
varying vec3 vQ; uniform vec3 uCam,uV,uCol; uniform float uI,uT; ${nz}
float seg(vec3 p, out float h){ h=clamp(p.y/46.,0.,1.); float r=4.6*(h<.59?mix(.62,1.,sin(h/.59*1.5708)):sqrt(max(0.,1.-pow((h-.59)/.41,2.4)))); return (length(vec3(p.x/1.62,p.y-46.*h,p.z/.80))-r)*.8; }
void main(){ gl_FragDepth=0.; vec3 d=normalize(vQ-uCam); vec3 V=normalize(uV); vec3 L=vec3(0.); float t1=length(vQ-uCam); float b=dot(uCam-vec3(0.,22.,0.),d); float t0=max(0.,-b-190.); t1=min(t1,-b+190.); if(t1<=t0) discard; vec3 S=normalize(cross(V,vec3(0.,1.,0.))); vec3 W=cross(S,V);
  // 光の尾がある範囲（横±19m・縦±34m）だけを細かく調べる。むだが減り、ざらつきも消える
  { vec3 q0=uCam-vec3(0.,22.,0.); float ds=dot(d,S),dw=dot(d,W),qs=dot(q0,S),qw=dot(q0,W); ds=abs(ds)<1e-4?1e-4:ds; dw=abs(dw)<1e-4?1e-4:dw; vec2 A=vec2(-19.-qs,19.-qs)/ds,B=vec2(-34.-qw,34.-qw)/dw; t0=max(t0,max(min(A.x,A.y),min(B.x,B.y))); t1=min(t1,min(max(A.x,A.y),max(B.x,B.y))); }
  float ms=1e9,mf=0.; if(t1>t0){
  // 機体の手前だけを足す（機体の裏側は見えない）
  float dt=(t1-t0)/34.; float j=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))*dt; for(int i=0;i<34;i++){ vec3 p=uCam+d*(t0+j+dt*float(i)); float hh; float sd=seg(p,hh); 
    vec3 ax=vec3(0.,1.+44.*hh,0.); vec3 o=normalize(p-ax); float face=max(0.,dot(o,V)*.8+.25); if(sd<ms){ ms=sd; mf=face; } if(sd<0.) break;
    // 機体の後ろへのびる尾：流れに沿って機体の影の中にいるほど明るい
    vec3 q=p-vec3(0.,22.,0.); float z=-dot(q,V); float x=dot(q,S), y=dot(q,W); float half_=21.*abs(dot(vec3(0.,1.,0.),W)); float start=z+y*dot(vec3(0.,1.,0.),V)/max(.2,abs(dot(vec3(0.,1.,0.),W))); float wd=mix(1.,.55,clamp(z/140.,0.,1.)); float e=length(vec2(x/(7.6*wd),max(0.,abs(y)-(half_-4.)*wd)/(6.*wd))); float core=exp(-e*e*1.5)*smoothstep(-6.,8.,start)*exp(-max(0.,z)/62.); float s=n(vec3(x*.55,y*.42,z*.045-uT*7.))*.65+n(vec3(x*1.4,y*1.1,z*.10-uT*13.))*.35; core*=s*s*2.6;
    vec3 c=mix(uCol*1.15,vec3(1.,.34,.38),clamp(z/110.,0.,1.)); L+=c*core*.085*dt; } }
  // 機体の前面にはりつく明るい層：視線がいちばん近づく所を細かく求める
  { float a=max(0.,-b-60.),e=-b+60.; for(int k=0;k<4;k++){ float st=(e-a)/8.,bt=a,bd=1e9; for(int i=0;i<=8;i++){ float hh; vec3 p=uCam+d*(a+st*float(i)); float sd=seg(p,hh); if(sd<bd){ bd=sd; bt=a+st*float(i); } if(sd<0.) break; } a=bt-st; e=bt+st*.5; ms=bd; } float hh; vec3 p=uCam+d*((a+e)*.5+0.); seg(p,hh); vec3 o=normalize(p-vec3(0.,1.+44.*hh,0.)); mf=max(0.,dot(o,V)*.85+.2); L+=vec3(1.,.66,.42)*exp(-max(ms,0.)*.8)*mf*(ms<0.?1.1:2.4)*(.8+.4*n(vec3(p.xy*.3,p.z*.3-uT*6.))); }
  gl_FragColor=vec4(L*uI*.5,1.); }` })); this.wake.frustumCulled = false; this.wake.visible = false; this.wake.renderOrder = 5; this.wake.material.depthTest = false; this.root.add(this.wake);
    // 船内から見たとき：窓の外を流れる光
    this.glow = new THREE.Mesh(new THREE.SphereGeometry(60, 48, 32), new THREE.ShaderMaterial({ uniforms: this.pu, transparent: true, depthWrite: false, side: THREE.BackSide, blending: THREE.AdditiveBlending, vertexShader: v, fragmentShader: `#include <common>
#include <logdepthbuf_pars_fragment>
varying vec3 vP,vN,vV; uniform float uI,uT; uniform vec3 uCol; ${nz} void main(){
#include <logdepthbuf_fragment>
vec3 d=normalize(vP);
// 流れは下（お腹側）から上へ。横の位置 a と、流れにそった位置 b で考え、うずで少しゆらす
float a=atan(d.x,-d.z)*3.2,b=d.y*2.4-uT*2.6; vec2 wv=vec2(n(vec3(a*1.1,b*.55,uT*.5)),n(vec3(a*1.1+9.,b*.55+4.,uT*.5+7.)))-.5; a+=wv.x*1.5; b+=wv.y*1.2;
float f1=n(vec3(a*.8,b*.35,uT*.7)),f2=n(vec3(a*2.1+3.,b*.7-uT*.8,uT*1.3)),f3=n(vec3(a*5.5+8.,b*1.3-uT*2.2,uT*2.1)),f4=n(vec3(a*13.,b*2.2-uT*4.5,uT*3.));
float low=smoothstep(.75,-.75,d.y+.0); float k=f1*.42+f2*.30+f3*.18+f4*.10; k=smoothstep(.30,.78,k+low*.20-.06); float sheet=pow(max(0.,1.-abs(f2*2.-1.)),6.)*.5*f3;
float I=k*k*1.35*smoothstep(.02,.35,k)+sheet*.5; vec3 c=mix(vec3(.95,.10,.015),vec3(1.,.30,.045),smoothstep(.05,.5,I)); c=mix(c,vec3(1.,.62,.26),smoothstep(.5,1.25,I)); c=mix(c,uCol,.12); gl_FragColor=vec4(c*I*uI*1.25,1.); }` }));
    this.fl3 = new THREE.PointLight(0xff6a1e, 0, 14, 1.6); this.fl3.position.set(0, 0, -5); this.room.add(this.fl3);   // 炎が窓わくを照らす光
    this.glow.visible = false; this.glow.frustumCulled = false; this.room.add(this.glow);
  }
  // 場面に合わせて部品を動かす
  update(m, ms, id, o) {
    const e = m.ev, t = o.time, inside = o.view === 'cabin'; const s = o.state, alt = o.alt; const after = (x) => (ms - x) / 1000;
    // 1段目：切り離しまでは下につながっている。その後は後ろへ離れて向きを変える
    const ts = after(e.sep); this.stack.visible = ms < e.sep + 45e3 && !(inside && ts < 0); if (ts > 0) { this.stack.position.set(0, -66 - 2.2 * ts - .35 * ts * ts, -.35 * ts * ts * sm(0, 8, ts)); this.stack.rotation.x = -sm(1, 16, ts) * 1.9; } else { this.stack.position.set(0, -66, 0); this.stack.rotation.x = 0; }
    this.n.earthshine_body.visible = !inside; this.cabin.visible = inside; { const a = o.phi, c = Math.cos(a), q = Math.sin(a); this.room.quaternion.setFromRotationMatrix(new THREE.Matrix4().set(0, 0, -1, 0, q, c, 0, 0, c, -q, 0, 0, 0, 0, 0, 1)); }
    // 着陸脚：0=収納, 1=展開
    let leg = 0; if (['desc', 'gate', 'vert', 'moon'].includes(id)) leg = sm(e.gate - 60e3, e.gate - 50e3, ms); if (id === 'masc') leg = 1 - sm(e.ascent + 25e3, e.ascent + 35e3, ms); if (id === 'flip' || id === 'home') leg = sm(e.flip + 3000, e.flip + 9000, ms); this.leg = leg;
    for (let k = 0; k < 4; k++) { const l = this.n['leg_' + k], g = (1 - leg) * .89; l.visible = leg > .01; l.position.set((k % 2 ? -1 : 1) * 1.8 * g, 0, -4 * g); }   // お腹の中へ、まっすぐしまう
    this.n.ramp.visible = (id === 'moon' && ms > e.land + 60e3 && ms < e.ascent - 60e3) || (id === 'home' && ms > e.home + 20e3);
    // 放熱板：宇宙を飛ぶ間だけのばす。日光で温まらないよう、太陽には細い横側を向ける
    const open = Math.max(sm(e.seco + 4 * MIN, e.seco + 9 * MIN, ms) * (1 - sm(e.dock - 14 * MIN, e.dock - 10 * MIN, ms)), sm(e.undock + 6 * MIN, e.undock + 10 * MIN, ms) * (1 - sm(e.tli - 9 * MIN, e.tli - 6 * MIN, ms)), sm(e.tliEnd + 6 * MIN, e.tliEnd + 10 * MIN, ms) * (1 - sm(e.loi - 14 * MIN, e.loi - 9 * MIN, ms)), sm(e.loiEnd + 5 * MIN, e.loiEnd + 9 * MIN, ms) * (1 - sm(e.pdi - 12 * MIN, e.pdi - 8 * MIN, ms)), sm(e.llo2 + 5 * MIN, e.llo2 + 9 * MIN, ms) * (1 - sm(e.tei - 12 * MIN, e.tei - 8 * MIN, ms)), sm(e.teiEnd + 6 * MIN, e.teiEnd + 10 * MIN, ms) * (1 - sm(e.ei - 22 * MIN, e.ei - 18 * MIN, ms)));
    for (const k of ['radiator_L', 'radiator_R']) { const x = this.n[k]; x.visible = open > .005 && !inside; x.scale.x = Math.max(.02, open); const sl = o.sunLocal; x.rotation.x = Math.atan2(sl.z, sl.y) + Math.PI / 2; }
    // フラップ（大気圏で姿勢を保つ板）
    const fl = ['entry', 'flop'].includes(id) ? .22 + .14 * Math.sin(t * 1.3) * sm(120, 60, alt) : 0; for (const [k, am] of [['L', 1], ['R', .8]]) this.n['flap_' + k].rotation.x = -fl * am;
    // 噴射
    const X = o.exp, rho = s.center === 'E' ? density(Math.max(0, alt)) / 1.225 : 0, ig = (a, b) => sm(a - 200, a + 900, ms) * (1 - sm(b - 100, b + 350, ms));
    const f1 = ms < e.launch ? sm(e.launch - 2600, e.launch - 600, ms) : ig(e.launch - 2000, e.meco); const ex = Math.pow(Math.max(rho, 1e-5), -.17); let u = this.pl1.material.uniforms; this.pl1.visible = f1 > 0; u.uI.value = f1 * 1.5 * X * (.25 + .75 * Math.pow(rho, .22)); u.uT.value = t; u.uR0.value = 4.0; u.uR1.value = 4.6 * ex * 1.5; u.uLen.value = 135 * Math.min(2.4, ex) * f1; u.uDia.value = rho > .05 ? 1 : 0; u.uAir.value = clamp(Math.pow(rho, .22), 0, 1);
    const f2 = Math.max(ig(e.ses, e.seco), ig(e.tli, e.tliEnd), ig(e.loi, e.loiEnd), .55 * ig(e.pdi, e.land), ig(e.ascent, e.llo2), ig(e.tei, e.teiEnd), .7 * ig(e.flip + 300, e.home)); const air = clamp(Math.pow(rho, .3), 0, 1); this.f1 = f1; this.f2 = f2; const lay = ['flip', 'home'].includes(id) ? 1 : Math.sin(o.att.p || 0), fm = f2 * (1 - lay * lay), fb = f2 * lay;   // 寝かせるほど、噴射を機尾からお腹へ移す
    for (const p of this.pl3) { u = p.material.uniforms; p.visible = fb > .01; u.uI.value = fb * X * (.012 + .5 * air); u.uT.value = t; u.uR0.value = .6; u.uR1.value = 7 - 5.6 * air; u.uPow.value = .8; u.uAir.value = air; u.uLen.value = 24 - 6 * air; u.uDia.value = air > .5 ? .8 : 0; }
    u = this.pl2.material.uniforms; this.pl2.visible = fm > .01; u.uC0.value.setRGB(.62 + .12 * air, .74, 1); u.uC1.value.setRGB(.2 + .22 * air, .34 + .06 * air, 1); u.uI.value = fm * X * (.006 + .42 * air);   // 水素の炎は、ほとんど透きとおった青むらさき
    u.uT.value = t; u.uR0.value = 2.9; u.uR1.value = 30 - 27.2 * air; u.uPow.value = .75; u.uAir.value = air; u.uLen.value = 70 - 30 * air; u.uDia.value = air > .5 ? .8 : 0;
    u = this.pl2b.material.uniforms; this.pl2b.visible = fm > .01; u.uI.value = fm * X * (.035 + .55 * air); u.uT.value = t * 1.3; u.uR0.value = 2.2; u.uR1.value = 6 - 3 * air; u.uAir.value = air; u.uLen.value = 20; u.uPow.value = .8;
    this.eng.intensity = f1 * 5200 * X * Math.max(.03, rho) + 0; 
    // 補給船：窓の側から近づき、少し後ろにずれて横に並ぶ
    const td = after(e.dock), tu = after(e.undock); const tv = td > -40 * 60 && tu < 25 * 60; this.tanker.visible = tv; this.link.visible = td >= 0 && tu <= 0; if (tv) { const k = td < 0 ? sm(0, 1, clamp(-td / 2400, 0, 1)) : tu > 0 ? sm(0, 1500, tu) : 0; const far = Math.pow(k, 1.6); this.tanker.position.set(19.8 + 60 * Math.pow(k, .8) + 1500 * far, -14 + 260 * far, 0); this.tanker.rotation.set(0, Math.PI * 0, 0); }
    // 大気圏突入の光：空気の濃さと速さの3乗に比べて強くなる
    let heat = 0; if (id === 'entry' || id === 'flop') { const sp = o.att.air ?? V.len(s.v); heat = Math.sqrt(density(Math.max(0, alt))) * sp ** 3 / 11.5; heat = Math.max(0, heat - .02) ** 1.25; heat = heat / (1 + .35 * heat); } this.heat = heat; const hot = heat > .002; this.wake.visible = hot && !inside; if (hot && o.att.v) { const iq = this.root.quaternion.clone().invert(); this.wake.material.uniforms.uV.value.set(...o.att.v).applyQuaternion(iq); this.wake.material.uniforms.uCam.value.copy(this.root.position).negate().applyQuaternion(iq); } this.glow.visible = hot && inside; this.fl3.intensity = hot && inside ? heat * X * 9 * (.8 + .2 * Math.sin(t * 23) * Math.sin(t * 7.3)) : 0; this.pu.uI.value = heat * X * (inside ? 1.15 : .8); this.pu.uT.value = t; this.pu.uCol.value.setRGB(1, .42 + .22 * clamp(heat - .5, 0, 1), .20 + .30 * clamp(heat - .4, 0, 1));
    // うさぎの人形：無重力ではふわふわ浮き、重力があると棚に座る
    const g0 = ['pad', 'asc1', 'asc2', 'tli', 'loi', 'desc', 'gate', 'vert', 'moon', 'masc', 'tei', 'entry', 'flop', 'flip', 'home'].includes(id); this.fl = (this.fl ?? 0) + ((g0 ? 0 : 1) - (this.fl ?? 0)) * Math.min(1, o.dt * (g0 ? 2.5 : .5)); const w = this.fl; this.rabbit.position.set(.56 + w * (-1.0 + .16 * Math.sin(t * .11)), .672 + w * (.62 + .12 * Math.sin(t * .17 + 1)), -1.06 + w * (.10 + .09 * Math.sin(t * .13))); this.rabbit.rotation.set(w * .5 * Math.sin(t * .09), w * t * .07 % 6.283, w * .4 * Math.sin(t * .12 + 2));
  }
}
