// ============================================================
// sky.js … 星・天の川・太陽・惑星を、本当の方向と明るさで描く
//   明るさの単位は「太陽に照らされた白い板＝1」。0等星は 6.2e-11（立体角あたりの合計）になる
// ============================================================
import * as THREE from 'three';
import { V, AU, PLANETS, planetGeo, planetAxis, jupiterMoons, axisMatrix, T, Astronomy as A } from './ephem.js';

const E0 = 6.2e-11;   // 0等星の光の強さ
const PSF = /* glsl */`
varying vec3 vC; varying float vI,vS;
void main(){ vec2 d=(gl_PointCoord-.5)*vS; float r2=dot(d,d); float g=exp(-r2/1.15)*.75+.018/(1.+r2*r2*.05+r2*.6)*smoothstep(vS*.5,vS*.22,sqrt(r2)); gl_FragColor=vec4(min(vC*vI*g,vec3(3000.)),1.); }`;
const PSF_V = /* glsl */`
attribute float mag; attribute vec3 tint; varying vec3 vC; varying float vI,vS; uniform float uExp,uPix,uDpr; uniform vec3 uFade;
void main(){ vC=tint; vec4 p=projectionMatrix*mat4(mat3(viewMatrix))*vec4(position*1e6,1.); vI=${E0.toExponential()}*pow(10.,-.4*mag)/(uPix*uPix)*uExp*uFade.x/(uDpr*uDpr); vS=clamp(5.+sqrt(max(0.,vI))*1.9,5.,64.); if(vI<.0008) p=vec4(2.,2.,2.,1.); gl_PointSize=vS*uDpr; gl_Position=vec4(p.xy,p.w*.5,p.w); }`;

// 色指数 B-V → 色（星の温度による色のちがい）
function bvColor(bv) {
  const t = 4600 * (1 / (0.92 * bv + 1.7) + 1 / (0.92 * bv + 0.62)) / 100; let r, g, b;
  if (t <= 66) { r = 255; g = 99.47 * Math.log(t) - 161.12; b = t <= 19 ? 0 : 138.52 * Math.log(t - 10) - 305.04; } else { r = 329.7 * (t - 60) ** -0.1332; g = 288.12 * (t - 60) ** -0.0755; b = 255; }
  const f = (x) => (Math.max(0, Math.min(255, x)) / 255) ** 2.2, c = [f(r), f(g), f(b)], l = c[0] * .2126 + c[1] * .7152 + c[2] * .0722; return c.map((x) => x / l);
}
const PL = { Mercury: [2439.7, 0, [1, .92, .82]], Venus: [6051.8, 1, [1, .96, .86]], Mars: [3389.5, 2, [1, .62, .40]], Jupiter: [69911, 3, [1, .92, .80]], Saturn: [58232, 4, [1, .90, .68]], Uranus: [25362, 5, [.72, .95, 1]], Neptune: [24622, 6, [.55, .75, 1]] };
export const PLANET_JP = { Mercury: '水星', Venus: '金星', Mars: '火星', Jupiter: '木星', Saturn: '土星', Uranus: '天王星', Neptune: '海王星' };

export class Sky {
  constructor(q) {
    this.g = new THREE.Group(); this.q = q; this.u = { uExp: { value: 1 }, uPix: { value: 1e-3 }, uDpr: { value: 1 }, uFade: { value: new THREE.Vector3(1, 1, 1) } };
    // --- 太陽：縁が少し暗くなる丸い板 ---
    this.sunU = { uExp: this.u.uExp, uL: { value: 2.6e4 } };
    this.sun = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ uniforms: this.sunU, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending, vertexShader: 'varying vec2 v; void main(){ v=position.xy*1.15; vec4 p=projectionMatrix*modelViewMatrix*vec4(position,1.); gl_Position=vec4(p.xy,p.w*.5,p.w); }',
      fragmentShader: 'varying vec2 v; uniform float uExp,uL; void main(){ float r=length(v); float m=sqrt(max(0.,1.-r*r)); float a=smoothstep(1.02,.97,r); vec3 c=vec3(1.,.97,.93)*(.4+.6*m); gl_FragColor=vec4(min(c*uL*uExp,vec3(6e4))*a,1.); }' }));
    this.sun.renderOrder = -19; this.sun.frustumCulled = false; this.g.add(this.sun);
    this.planets = {}; for (const n of PLANETS) this.planets[n] = this.makePlanet(n);
    // --- 惑星と木星の衛星の「点」 ---
    const N = 7 + 4, g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 3), 3)); g.setAttribute('mag', new THREE.BufferAttribute(new Float32Array(N).fill(99), 1)); const tc = new Float32Array(N * 3); PLANETS.forEach((n, i) => tc.set(PL[n][2], i * 3)); for (let i = 7; i < 11; i++) tc.set([1, .95, .85], i * 3); g.setAttribute('tint', new THREE.BufferAttribute(tc, 3));
    this.pp = new THREE.Points(g, new THREE.ShaderMaterial({ uniforms: this.u, vertexShader: PSF_V, fragmentShader: PSF, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending })); this.pp.frustumCulled = false; this.pp.renderOrder = -18; this.g.add(this.pp); this.key = null;
  }
  async load(eng, base) {
    // 星の一覧（約2万5千個）
    const d = new Int16Array(await (await fetch(base + 'stars.bin')).arrayBuffer()), n = d.length / 5, p = new Float32Array(n * 3), m = new Float32Array(n), c = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { for (let k = 0; k < 3; k++) p[3 * i + k] = d[5 * i + k] / 32767; m[i] = d[5 * i + 3] / 1000; const q = bvColor(d[5 * i + 4] / 1000); c.set(q, 3 * i); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('mag', new THREE.BufferAttribute(m, 1)); g.setAttribute('tint', new THREE.BufferAttribute(c, 3));
    this.stars = new THREE.Points(g, this.pp.material); this.stars.frustumCulled = false; this.stars.renderOrder = -21; this.g.add(this.stars); this.starPos = p; this.starMag = m;
    // 天の川
    const t = await eng.loadTex(base + 'milkyway.jpg'); this.mwU = { t: { value: t }, uExp: this.u.uExp, uInv: { value: new THREE.Matrix4() }, uFade: this.u.uFade };
    this.mw = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ uniforms: this.mwU, depthTest: false, depthWrite: false, blending: THREE.NoBlending, vertexShader: 'varying vec3 vD; uniform mat4 uInv; void main(){ vec4 q=uInv*vec4(position.xy,-1.,1.); vD=q.xyz/q.w; gl_Position=vec4(position.xy,.5,1.); }',
      fragmentShader: 'varying vec3 vD; uniform sampler2D t; uniform float uExp; uniform vec3 uFade; void main(){ vec3 d=normalize(vD); vec2 uv=vec2(.5-atan(d.y,d.x)/6.2831853,asin(clamp(d.z,-1.,1.))/3.14159265+.5); vec3 c=pow(textureLod(t,uv,0.).rgb,vec3(2.2)); gl_FragColor=vec4(c*5.5e-8*uExp*uFade.x,1.); }' }));
    this.mw.frustumCulled = false; this.mw.renderOrder = -22; this.g.add(this.mw);
  }
  // --- 望遠鏡でのぞいたときの惑星の姿（球の計算をして模様をつける） ---
  makePlanet(name) {
    const u = { uExp: this.u.uExp, uSun: { value: new THREE.Vector3() }, uC: { value: new THREE.Vector3() }, uR: { value: 1 }, uX: { value: new THREE.Vector3() }, uY: { value: new THREE.Vector3() }, uZ: { value: new THREE.Vector3() }, uE: { value: 1 }, uType: { value: PL[name][1] }, uA: { value: 0 } };
    const m = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ uniforms: u, depthTest: false, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, vertexShader: 'varying vec3 vW; void main(){ vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; vec4 p=projectionMatrix*viewMatrix*w; gl_Position=vec4(p.xy,p.w*.5,p.w); }',
      fragmentShader: /* glsl */`varying vec3 vW; uniform vec3 uSun,uC,uX,uY,uZ; uniform float uExp,uR,uE,uType,uA;
float hash(float n){ return fract(sin(n)*43758.5453); } float n1(float x){ float i=floor(x),f=fract(x); f=f*f*(3.-2.*f); return mix(hash(i),hash(i+1.),f); }
float n2(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); float a=i.x+i.y*57.; return mix(mix(hash(a),hash(a+1.),f.x),mix(hash(a+57.),hash(a+58.),f.x),f.y); }
vec3 surf(vec3 n){ float la=asin(clamp(dot(n,uZ),-1.,1.)),lo=atan(dot(n,uY),dot(n,uX)); vec2 q=vec2(lo*3.,la*6.);
  if(uType<.5) return vec3(.16,.145,.13)*(.75+.5*n2(q*4.)); if(uType<1.5) return vec3(.80,.76,.64)*(.95+.08*n2(vec2(lo+la*2.,la*5.)));
  if(uType<2.5){ float d=n2(q*1.3+3.)*.6+n2(q*3.)*.4; vec3 c=mix(vec3(.42,.20,.10),vec3(.13,.07,.05),smoothstep(.48,.68,d)); return mix(c,vec3(.75),smoothstep(1.32,1.40,abs(la)+.05*n2(q*4.))); }
  if(uType<3.5){ float w=la+.012*n2(vec2(lo*8.,la*30.)); float b=.5+.5*sin(w*26.+1.8*sin(w*9.)); float eq=smoothstep(.10,.16,abs(w))*smoothstep(.34,.24,abs(w)); vec3 c=mix(vec3(.66,.60,.50),vec3(.46,.33,.22),eq*(.55+.45*b)); c=mix(c,vec3(.52,.47,.42),smoothstep(.7,1.2,abs(la))); vec2 s=vec2((lo-1.)*1.3,(la+.38)*2.6); return mix(c,vec3(.58,.28,.17),smoothstep(.26,.14,length(s))); }
  if(uType<4.5){ float b=.5+.5*sin(la*30.+2.*sin(la*7.)); return mix(vec3(.60,.50,.33),vec3(.70,.62,.45),b); } if(uType<5.5) return vec3(.42,.62,.66); return vec3(.26,.38,.62); }
void main(){ vec3 d=normalize(vW); float b=dot(d,uC); vec3 q=uC-d*b; float R=uR; float ob=uType>2.5&&uType<4.5?(uType<3.5?1.069:1.11):1.; vec3 o=-uC, dd=d; o+=uZ*dot(o,uZ)*(ob-1.); dd+=uZ*dot(dd,uZ)*(ob-1.); float A=dot(dd,dd),B=dot(o,dd),C=dot(o,o)-R*R; float D=B*B-A*C; vec4 col=vec4(0.); float tp=1e30;
  if(D>0.){ float t=(-B-sqrt(D))/A; tp=t; vec3 p=d*t-uC; vec3 n=normalize(p); float l=max(0.,dot(n,uSun)); float rs=1.; if(uType>3.5&&uType<4.5){ float k=-dot(p,uZ)/dot(uSun,uZ); vec3 rp=p+uSun*k; float rr=length(rp)/R; if(k>0.) rs=1.-.75*step(1.24,rr)*step(rr,2.27); } col=vec4(surf(n)*pow(l,uType<1.?.8:.75)*uE*rs,1.); }
  if(uType>3.5&&uType<4.5){ float dz=dot(d,uZ); float t=dot(uC,uZ)/dz; if(t>0.&&t<tp){ vec3 p=d*t-uC; float r=length(p)/R; if(r>1.24&&r<2.27){ float a=r<1.53?.18:r<1.95?.85+.15*n1(r*60.):r<2.03?.06:.6; a*=.8+.2*n1(r*140.); float sh=1.; float k=dot(p,uSun); vec3 c=p-uSun*k; if(k<0.&&length(c)<R) sh=.02; vec3 rc=vec3(.62,.55,.43)*a*sh*uE*abs(dot(uSun,uZ))/(abs(dot(uSun,uZ))+abs(dz))*2.; col=vec4(rc+col.rgb*(1.-a),max(col.a*(1.-a)+a,a)); } } }
  gl_FragColor=vec4(min(col.rgb*uExp,vec3(300.)),col.a)*uA; }` }));
    m.frustumCulled = false; m.renderOrder = -17; m.visible = false; this.g.add(m); return { m, u };
  }
  // 惑星の位置は10分おきに計算しなおす
  compute(ms) {
    const k = Math.round(ms / 600e3); if (this.key === k) return; this.key = k; const t = k * 600e3; this.pd = {};
    for (const n of PLANETS) { const g = planetGeo(n, t), ax = planetAxis(n, t), il = A.Illumination(A.Body[n], T(t)); this.pd[n] = { g, M: axisMatrix([ax.north.x, ax.north.y, ax.north.z], ax.spin), mag: il.mag, phase: il.phase_fraction }; }
    this.jm = jupiterMoons(t);
  }
  // camE: 地球中心から見たカメラ[km], sunE: 太陽
  update(ms, camE, sunE, camera, o) {
    this.compute(ms); const pix = 2 * Math.tan(camera.fov * Math.PI / 360) / o.H; this.u.uExp.value = o.exp; this.u.uPix.value = pix; this.u.uDpr.value = o.dpr; this.u.uFade.value.x = o.fade ?? 1;
    if (this.mwU) this.mwU.uInv.value.copy(camera.projectionMatrix).multiply(new THREE.Matrix4().extractRotation(camera.matrixWorldInverse)).invert();
    const face = (mesh, d, half) => { const D = 1e6; mesh.position.set(d[0] * D, d[1] * D, d[2] * D); mesh.up.set(0, 0, 1); mesh.lookAt(0, 0, 0); mesh.scale.setScalar(D * half); };
    const sv = V.sub(sunE, camE), sd = V.norm(sv); this.sunDir = sd; face(this.sun, sd, 695700 / V.len(sv) * 1.15);
    const P = this.pp.geometry.attributes.position, Mg = this.pp.geometry.attributes.mag; this.dirs = {};
    PLANETS.forEach((n, i) => {
      const p = this.pd[n], v = V.sub(p.g, camE), D = V.len(v), d = V.norm(v), R = PL[n][0], ang = R / D, px = ang * 2 / pix; this.dirs[n] = d; P.setXYZ(i, ...d); const a = Math.max(0, Math.min(1, (px - 1.6) / 2)); Mg.setX(i, p.mag + 5 * Math.log10(D / V.len(p.g)) + (a >= 1 ? 99 : a * 1.5)); const s = this.planets[n]; s.m.visible = a > 0; s.u.uA.value = a;
      if (a > 0) { const k = 1e6; face(s.m, d, ang * (n === 'Saturn' ? 2.5 : 1.1)); s.u.uC.value.set(d[0] * k, d[1] * k, d[2] * k); s.u.uR.value = k * ang; const h = V.sub(sunE, p.g), sl = V.len(h); s.u.uSun.value.fromArray(V.norm(h)); s.u.uE.value = (AU / sl) ** 2; ['uX', 'uY', 'uZ'].forEach((q, j) => s.u[q].value.fromArray(p.M[j])); }
    });
    this.jm.forEach((q, i) => { const v = V.sub(V.add(this.pd.Jupiter.g, q), camE), d = V.norm(v); P.setXYZ(7 + i, ...d); const sep = V.angle(d, this.dirs.Jupiter) / pix; Mg.setX(7 + i, sep > 3 ? [5.0, 5.3, 4.6, 5.7][i] : 99); }); P.needsUpdate = Mg.needsUpdate = true;
  }
}
