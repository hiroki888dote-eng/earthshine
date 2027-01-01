// ============================================================
// detail.js … 本物らしさを足す部品
//   ・コンクリートや壁の汚れ、継ぎ目、雨だれ（weather）
//   ・機体の外板のわずかな波打ちと、つやのむら（skin）
//   ・葉のある木（treeGeo）と、カメラの前の草むら（Grass）
// ============================================================
import * as THREE from 'three';

const NOISE = /* glsl */`
float dtH(vec3 p){ p=fract(p*.1031); p+=dot(p,p.zyx+31.32); return fract((p.x+p.y)*p.z); }
float dtN(vec3 p){ vec3 i=floor(p),f=p-i; f=f*f*(3.-2.*f); return mix(mix(mix(dtH(i),dtH(i+vec3(1,0,0)),f.x),mix(dtH(i+vec3(0,1,0)),dtH(i+vec3(1,1,0)),f.x),f.y),mix(mix(dtH(i+vec3(0,0,1)),dtH(i+vec3(1,0,1)),f.x),mix(dtH(i+vec3(0,1,1)),dtH(i+vec3(1,1,1)),f.x),f.y),f.z); }
float dtF(vec3 p){ return dtN(p)*.5+dtN(p*2.1+7.)*.3+dtN(p*4.7+3.)*.2; }
float dtLine(float x, float w){ float f=fwidth(x)+1e-4, d=abs(fract(x-.5)-.5); return (1.-smoothstep(w,w+f,d))*min(1.,w/f*1.5); }
varying vec3 vDt,vDn;
`;
const hook = (m, name, color, normal) => {
  if (m.userData.dt) return; m.userData.dt = 1;
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vDt,vDn;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvDt=position; vDn=normal;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\n' + NOISE).replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n' + color);
    if (normal) s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + normal);
  }; m.customProgramCacheKey = () => name; m.needsUpdate = true;
};
// 地面のコンクリート＝6mごとの継ぎ目とタイヤや油のしみ、壁＝板の継ぎ目と雨だれ
export const weather = (m, scorch = false) => hook(m, 'weather' + scorch, /* glsl */`
{ vec3 q=vDt; float up=smoothstep(.6,.9,abs(normalize(vDn).y)); float big=dtF(q*.055),mid=dtF(q*.6),fin=dtN(q*9.); float ft=1.-smoothstep(.06,.3,fwidth(q.x)+fwidth(q.z)+fwidth(q.y));
  float slab=dtH(vec3(floor(q.xz/6.),3.)); float j=max(dtLine(q.x/6.,.004),dtLine(q.z/6.,.004));
  float fl=(.74+.30*big)*(.90+.16*mid)*(.95+.10*slab)*(1.-.45*j)*(1.+(fin-.5)*.14*ft); fl*=1.-.34*smoothstep(.60,.78,dtF(q*.16+40.));
  ${scorch ? 'float r=length(q.xz); fl*=mix(.42,1.,smoothstep(3.,24.,r+(dtF(vec3(atan(q.z,q.x)*5.,r*.10,1.))-.5)*16.)); fl*=1.-.25*smoothstep(.55,.75,dtN(vec3(q.x*.9,1.,q.z*.06)))*smoothstep(40.,10.,abs(q.x));' : ''}
  float h=abs(vDn.x)>abs(vDn.z)?q.z:q.x; float st=dtF(vec3(h*1.3,q.y*.045,5.)); float w=(.88+.16*big)*(1.-.22*smoothstep(.5,.75,st))*(1.-.22*max(dtLine(q.y/3.2,.006),dtLine(h/4.8,.005)))*(.96+.05*mid);
  float k=mix(w,fl,up); diffuseColor.rgb*=k*mix(vec3(1.,.985,.95),vec3(1.),k); roughnessFactor=clamp(roughnessFactor*(.85+.3*mid),.05,1.); }`);
// 機体の外板：近くで見ると分かる、ほんの少しの波打ちと、つやのむら、流れにそったうすい汚れ
export const skin = (m) => hook(m, 'skin', /* glsl */`
{ vec3 q=vDt; float a=dtF(q*.9),s=dtF(vec3(q.x*2.6,q.y*.10,q.z*2.6)); diffuseColor.rgb*=(.965+.05*a)*(1.-.10*smoothstep(.52,.78,s)); roughnessFactor=clamp(roughnessFactor*(.72+.62*dtF(q*.45+9.))+.10*(s-.5),.24,1.); }`, /* glsl */`
{ vec3 q=vDt*.55; float e=.15,n0=dtN(q); vec3 g=vec3(dtN(q+vec3(e,0,0))-n0,dtN(q+vec3(0,e,0))-n0,dtN(q+vec3(0,0,e))-n0)/e; vec3 q2=vDt*2.3; float n1=dtN(q2); g+=.4*vec3(dtN(q2+vec3(e,0,0))-n1,dtN(q2+vec3(0,e,0))-n1,dtN(q2+vec3(0,0,e))-n1)/e; normal=normalize(normal-(viewMatrix*vec4(g,0.)).xyz*.011); }`);

// 宇宙服：布のこまかいしわと、足もとほど濃い月の砂のよごれ
const DUST = /* glsl */`
{ vec3 q=vDt; float n=dtF(q*9.), low=1.-smoothstep(.05,1.15,q.y+(n-.5)*.7); diffuseColor.rgb*=mix(vec3(1.),vec3(.17,.165,.155),clamp(low*(.25+1.1*dtF(q*6.+2.)),0.,.93))*(.70+.20*n); roughnessFactor=clamp(roughnessFactor+.25*low,.1,1.); }`;
// 探査車など、かたい物：砂よごれだけを付ける（しわは付けない）
export const dust = (m) => hook(m, 'dust', DUST);
export const cloth = (m) => hook(m, 'cloth', DUST, /* glsl */`
{ vec3 q=vDt*vec3(13.,26.,13.); vec3 fq=fwidth(q); float fa=max(fq.x,max(fq.y,fq.z)),k1=1.-smoothstep(.25,.8,fa),k2=1.-smoothstep(.1,.35,fa); float e=.2,n0=dtN(q); vec3 g=k1*vec3(dtN(q+vec3(e,0,0))-n0,dtN(q+vec3(0,e,0))-n0,dtN(q+vec3(0,0,e))-n0)/e; q=vDt*55.; n0=dtN(q); g+=.35*k2*vec3(dtN(q+vec3(e,0,0))-n0,dtN(q+vec3(0,e,0))-n0,dtN(q+vec3(0,0,e))-n0)/e; normal=normalize(normal-g*.30); }`);

const R = (() => { let s = 99; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); })();
const tex = (w, h, f) => { const c = document.createElement('canvas'); c.width = w; c.height = h; f(c.getContext('2d')); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t; };
// 草や葉の板は、裏から見ても表と同じ明るさにする（本物の葉は光が透けるため）
const leafy = (m) => { m.envMapIntensity = .25; m.onBeforeCompile = (s) => { s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_begin>', 'vec3 normal=normalize(vNormal); vec3 nonPerturbedNormal=normal;'); }; m.customProgramCacheKey = () => 'leafy'; return m; };
// ---- 木：小さな葉の絵を貼った板を、丸い樹冠の形にたくさん並べる ----
export function treeGeo(cards) {
  const p = [], n = [], uv = [], cc = []; const quad = (c, a, b, nn, s, u0 = 0) => { const P = [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]; for (const [x, y] of P) { p.push(c[0] + a[0] * x + b[0] * y, c[1] + a[1] * x + b[1] * y, c[2] + a[2] * x + b[2] * y); n.push(...nn); uv.push(u0 ? .985 : .02 + (x + 1) * .46, u0 ? .985 : (y + 1) / 2 * .96 + .01); cc.push(...(Array.isArray(s) ? s : [s, s, s])); } };
  const blobs = [[0, .68, 0, .36], [.30, .50, .12, .27], [-.27, .47, -.18, .28], [.03, .46, -.31, .25], [-.10, .55, .28, .26]];
  for (let i = 0; i < cards; i++) { const B = blobs[i % blobs.length], th = R() * 6.283, z = R() * 1.6 - .6, r = Math.sqrt(Math.max(0, 1 - z * z)), d = [Math.cos(th) * r, z, Math.sin(th) * r], k = .62 + .4 * R(), c = [B[0] + d[0] * B[3] * k, B[1] + d[1] * B[3] * k * .85, B[2] + d[2] * B[3] * k]; const t = R() * 6.283, s = .13 + .07 * R(); let a = [Math.cos(t), (R() - .5) * .8, Math.sin(t)], b = [(R() - .5) * .9, 1, (R() - .5) * .9]; a = a.map((x) => x * s); b = b.map((x) => x * s); const nx = [c[0] * 1.2, (c[1] - .42) * 1.3 + .18, c[2] * 1.2], l = Math.hypot(...nx); quad(c, a, b, nx.map((x) => x / l), (.34 + .66 * Math.min(1, Math.max(0, (c[1] - .25) / .6))) * (.6 + .4 * k) * (.8 + .4 * R())); }
  for (let i = 0; i < 3; i++) { const t = i * 1.047; quad([0, .2, 0], [Math.cos(t) * .028, 0, Math.sin(t) * .028], [0, .25, 0], [Math.cos(t + 1.57), .2, Math.sin(t + 1.57)], [1.6, .9, .9], 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(cc, 3)); return g;
}
export const leafTex = () => tex(256, 256, (k) => { for (let i = 0; i < 150; i++) { const a = R() * 6.283, r = Math.sqrt(R()) * 104, x = 126 + Math.cos(a) * r, y = 130 + Math.sin(a) * r, v = 120 + R() * 125; k.save(); k.translate(x, y); k.rotate(R() * 6.283); k.fillStyle = `rgb(${v | 0},${v | 0},${(v * .8) | 0})`; k.beginPath(); k.ellipse(0, 0, 13 + R() * 9, 5 + R() * 4, 0, 0, 7); k.fill(); k.restore(); } k.clearRect(246, 0, 10, 10); k.fillStyle = '#888'; k.fillRect(247, 0, 9, 9); });
export const leafMat = () => leafy(new THREE.MeshStandardMaterial({ map: leafTex(), vertexColors: true, roughness: 1, metalness: 0, side: THREE.DoubleSide, alphaTest: .35, alphaToCoverage: true }));
// ---- 草むら：地上カメラのすぐ前だけに植える ----
export class Grass {
  constructor(n) {
    const g = new THREE.BufferGeometry(), p = [], nn = [], uv = []; for (let i = 0; i < 2; i++) { const a = i * 1.57 + .4, c = Math.cos(a), s = Math.sin(a); for (const [x, y] of [[-1, 0], [1, 0], [1, 1], [-1, 0], [1, 1], [-1, 1]]) { p.push(c * x, y, s * x); nn.push(s * .15, 1, c * .15); uv.push((x + 1) / 2, y); } }
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nn, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    const t = tex(256, 128, (k) => { for (let i = 0; i < 110; i++) { const x = 14 + R() * 228, h = 34 + R() * 88, b = (R() - .5) * 46, v = 95 + R() * 150, w = 1.4 + R() * 1.8; k.fillStyle = `rgb(${v | 0},${v | 0},${(v * .72) | 0})`; k.beginPath(); k.moveTo(x - w, 128); k.quadraticCurveTo(x + b * .2, 128 - h * .6, x + b, 128 - h); k.quadraticCurveTo(x + b * .2 + w, 128 - h * .55, x + w, 128); k.fill(); } });
    this.m = new THREE.InstancedMesh(g, leafy(new THREE.MeshStandardMaterial({ map: t, roughness: 1, side: THREE.DoubleSide, alphaTest: .3, alphaToCoverage: true })), n); this.m.frustumCulled = false; this.m.receiveShadow = true; this.m.visible = false; this.n = n;
  }
  // (x,z)=カメラの場所、(dx,dz)=見ている向き
  place(x, z, dx, dz) {
    const key = [x, z, dx, dz].map((v) => v.toFixed(1)).join(); if (key === this.key) return; this.key = key; const o = new THREE.Object3D(), c = new THREE.Color();
    for (let i = 0; i < this.n; i++) { const d = 14 + 250 * R() ** 1.55, s = (R() - .5) * 1.5 * d, px = x + dx * d - dz * s, pz = z + dz * d + dx * s, pt = .5 + .25 * Math.sin(px * .09 + 1) + .25 * Math.sin(pz * .075 + px * .03), k = (.28 + .34 * R() + .30 * pt * R()) * (1 - .8 * Math.max(0, (d - 130) / 134)); o.position.set(px, -.10 - d * d / 1.274e7, pz); o.rotation.y = R() * 6.28; o.scale.set(k * 1.1, k * (.55 + .5 * R()), k * 1.1); o.updateMatrix(); this.m.setMatrixAt(i, o.matrix); const y = Math.min(1, Math.max(0, pt * 1.25 - .25 + (R() - .5) * .6)), b = .8 + .5 * R(); this.m.setColorAt(i, c.setRGB((.100 + .17 * y) * b, (.130 + .095 * y) * b, (.020 + .035 * y) * b)); }
    this.m.instanceMatrix.needsUpdate = this.m.instanceColor.needsUpdate = true;
  }
}
