// ============================================================
// volcloud.js … 厚みのある雲（発射場と着陸場のまわりだけ）
//   目から出た線にそって少しずつ進み、雲の濃さと、太陽の光がどれだけ届くかを足しあわせる。
//   半分の細かさで計算してから、元の景色に重ねる。機体が雲の中を通り抜けることもできる
// ============================================================
import * as THREE from 'three';
import { V } from './ephem.js';

// くり返しても継ぎ目の出ない、立体のもこもこ模様を作る（R=大きな形、G=細かい形）
function noise3D(N) {
  let sd = 7; const rnd = () => ((sd = (sd * 1664525 + 1013904223) >>> 0) / 4294967296);
  const cell = (k) => { const p = new Float32Array(k * k * k * 3).map(rnd); return (x, y, z) => { const X = x * k, Y = y * k, Z = z * k, a = Math.floor(X), b = Math.floor(Y), c = Math.floor(Z); let m = 9; for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (let l = -1; l < 2; l++) { const q = (((a + i + k) % k) * k * k + ((b + j + k) % k) * k + (c + l + k) % k) * 3, dx = a + i + p[q] - X, dy = b + j + p[q + 1] - Y, dz = c + l + p[q + 2] - Z, d = dx * dx + dy * dy + dz * dz; if (d < m) m = d; } return 1 - Math.min(1, Math.sqrt(m)); }; };
  const val = (k) => { const p = new Float32Array(k * k * k).map(rnd), s = (t) => t * t * (3 - 2 * t); return (x, y, z) => { const X = x * k, Y = y * k, Z = z * k, a = Math.floor(X), b = Math.floor(Y), c = Math.floor(Z), u = s(X - a), v = s(Y - b), w = s(Z - c); let r = 0; for (let i = 0; i < 8; i++) { const e = i & 1, f = i >> 1 & 1, g = i >> 2; r += p[((a + e) % k) * k * k + ((b + f) % k) * k + (c + g) % k] * (e ? u : 1 - u) * (f ? v : 1 - v) * (g ? w : 1 - w); } return r; }; };
  const c4 = cell(4), c8 = cell(8), c16 = cell(14), v4 = val(4), v8 = val(8), v16 = val(16), d = new Uint8Array(N * N * N * 2); let k = 0;
  for (let z = 0; z < N; z++) for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const a = x / N, b = y / N, c = z / N, per = v4(a, b, c) * .55 + v8(a, b, c) * .3 + v16(a, b, c) * .15, w1 = c4(a, b, c), w2 = c8(a, b, c), w3 = c16(a, b, c); d[k++] = 255 * Math.min(1, Math.max(0, per * .5 + (w1 * .65 + w2 * .35) * .62)); d[k++] = 255 * (w2 * .5 + w3 * .5); }
  const t = new THREE.Data3DTexture(d, N, N, N); t.format = THREE.RGFormat; t.minFilter = t.magFilter = THREE.LinearFilter; t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping; t.unpackAlignment = 1; t.needsUpdate = true; return t;
}
// 雲の濃さ。q=発射場からの東西・南北[km]、h=高さ[km]
export const CLOUD_GLSL = /* glsl */`
uniform highp sampler3D uN3; uniform float uCov;
float cloudD(vec2 q, float h, float fine){
  float big=texture(uN3,vec3(q*.021,.37)).r, cov=uCov+(big-.5)*.55;
  float top=1.75+1.5*smoothstep(.35,.8,big), y=(h-1.15)/(top-1.15); if(y<=0.||y>=1.) return 0.;
  float s=texture(uN3,vec3(q*.13,h*.16)).r; float g=smoothstep(0.,.10,y)*(1.-smoothstep(.35,1.,y)*.85);
  float d=s*g-(1.-cov); if(d<=0.) return 0.;
  if(fine>.5){ float e=texture(uN3,vec3(q*.62,h*.62)).g*.6+texture(uN3,vec3(q*1.9,h*1.9)).g*.4; d-=(1.-e)*.30*(1.-smoothstep(.0,.45,d)); d-=(1.-texture(uN3,vec3(q*5.3,h*5.3)).g)*.07*(1.-smoothstep(.0,.2,d)); }
  return clamp(d*4.2,0.,1.); }
`;
const VS = 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }';
export class VolClouds {
  constructor() {
    this.n3 = noise3D(64); this.on = 0;
    const V3 = () => ({ value: new THREE.Vector3() }), DEP = 'varying vec2 vUv; uniform highp sampler2D d; float w(vec2 u){ return exp2(textureLod(d,u,0.).r*39.863137)-1.; }\n';
    this.u = { uN3: { value: this.n3 }, uCov: { value: .5 }, d: { value: null }, uF: V3(), uRt: V3(), uTp: V3(), uCam: V3(), uE: V3(), uNo: V3(), uSun: V3(), uSunC: { value: new THREE.Color() }, uSky: { value: new THREE.Color() }, uQ: { value: new THREE.Vector2() }, uFade: { value: 1 } };
    const M = (fs, u) => new THREE.ShaderMaterial({ uniforms: u, vertexShader: VS, fragmentShader: fs, depthTest: false, depthWrite: false });
    this.mat = M(DEP + CLOUD_GLSL + /* glsl */`
uniform vec3 uF,uRt,uTp,uCam,uE,uNo,uSun,uSunC,uSky; uniform vec2 uQ; uniform float uFade;
vec2 shell(vec3 o, vec3 d, float r){ float b=dot(o,d),c=dot(o,o)-r*r,h=b*b-c; if(h<0.) return vec2(1e9,-1e9); h=sqrt(h); return vec2(-b-h,-b+h); }
float hg(float c,float g){ float k=1.+g*g-2.*g*c; return (1.-g*g)/(k*sqrt(k)); }
void main(){
  vec2 n=vUv*2.-1.; vec3 f=uF+uRt*n.x+uTp*n.y; float fl=length(f); vec3 D=f/fl; float R=length(uCam),h0=R-6371.; vec2 a=shell(uCam,D,6372.15),b=shell(uCam,D,6374.4); float t0,t1;
  if(h0<1.15){ t0=a.y; t1=b.y; } else if(h0>3.4){ if(b.x<0.||b.x>1e8){ gl_FragColor=vec4(0.,0.,0.,1.); return; } t0=b.x; t1=a.x<1e8?a.x:b.y; } else { t0=0.; t1=a.x>0.&&a.x<1e8?a.x:b.y; }
  float tm=w(vUv)*fl*.001; t1=min(t1,tm); if(t0>60.||t1<=t0){ gl_FragColor=vec4(0.,0.,0.,1.); return; } t1=min(t1,t0+14.);
  float ph=fract(52.9829189*fract(dot(floor(gl_FragCoord.xy),vec2(.06711056,.00583715)))); const float N=40.; float dt=(t1-t0)/N, mu=dot(D,uSun); float P=mix(hg(mu,.72),hg(mu,-.18),.45);
  vec3 S=vec3(0.); float T=1.,ta=0.,wa=0.; vec2 dq=vec2(dot(D,uE),dot(D,uNo)),sq=vec2(dot(uSun,uE),dot(uSun,uNo)); float su=dot(uSun,normalize(uCam));
  for(float i=0.;i<N;i++){ float t=t0+(i+ph)*dt; vec3 p=uCam+D*t; float h=length(p)-6371.; vec2 q=uQ+dq*t; float c=cloudD(q,h,t<45.?1.:0.); if(c<=.002) continue;
    float l=0.; for(float j=0.;j<5.;j++){ float k=.05+j*j*.055; l+=cloudD(q+sq*k,h+su*k,j<2.?1.:0.)*(.07+j*.085); }
    float od=l*9.; float lit=exp(-od)*.62*min(P,3.2)+exp(-od*.28)*.42*(.6+.4*min(P,1.5))+exp(-od*.07)*.16; lit*=mix(1.,1.-exp(-c*7.),.35);
    float y=clamp((h-1.15)/1.6,0.,1.); vec3 L=uSunC*lit*1.12+uSky*(.62+.65*y); float e=exp(-c*dt*11.); S+=T*(1.-e)*L; ta+=T*(1.-e)*t; wa+=T*(1.-e); T*=e; if(T<.02) break; }
  float air=exp(-(wa>0.?ta/wa:0.)*.030)*uFade*(1.-smoothstep(34.,58.,wa>0.?ta/wa:0.)*smoothstep(8.,18.,length(uCam)-6371.)); gl_FragColor=vec4(S*air,1.-(1.-T)*air); }`, this.u);
    // ざらつきをならして、元の景色に重ねる。近くの機体のふちに雲がにじまないよう、奥行きの近い所だけを混ぜる
    this.comp = M(DEP + `uniform sampler2D t,c; uniform vec2 px; void main(){ vec3 o=texture2D(t,vUv).rgb; float z=min(w(vUv),4e4); vec4 s=vec4(0.); float k=0.; for(int i=-2;i<2;i++)for(int j=-2;j<2;j++){ vec2 q=vUv+(vec2(float(i),float(j))+.5)*px; float g=exp(-abs(log2(min(w(q),4e4)+1.)-log2(z+1.))*6.)+1e-4; s+=texture2D(c,q)*g; k+=g; } s/=k; gl_FragColor=vec4(o*s.a+s.rgb,1.); }`, { d: this.u.d, t: { value: null }, c: { value: null }, px: { value: new THREE.Vector2() } });
  }
  size(W, H) { if (this.W === W && this.H === H) return; this.W = W; this.H = H; this.half?.dispose(); this.full?.dispose(); this.half = new THREE.WebGLRenderTarget(W >> 1, H >> 1, { type: THREE.HalfFloatType, depthBuffer: false }); this.full = new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType, depthBuffer: false }); }
  // eng.render から呼ばれる。重ねおわった絵を返す
  render(eng, hdr, cam) {
    this.size(eng.W, eng.H); const u = this.u, t = Math.tan(cam.fov * Math.PI / 360), q = cam.quaternion; u.d.value = hdr.depthTexture; u.uF.value.set(0, 0, -1).applyQuaternion(q); u.uRt.value.set(t * cam.aspect, 0, 0).applyQuaternion(q); u.uTp.value.set(0, t, 0).applyQuaternion(q);
    eng.pass(this.mat, this.half); const c = this.comp.uniforms; c.t.value = hdr.texture; c.c.value = this.half.texture; c.px.value.set(2 / eng.W, 2 / eng.H); eng.pass(this.comp, this.full); return this.full.texture;
  }
  // 場所と光を合わせる。e=地球の部品(Earth)、alt=カメラの高さ[km]
  update(e, sun, sunC, day, X, alt, cover) {
    this.on = alt < 36 && e.u.uSiteOn.value > 0; if (!this.on) return; const u = this.u, s2 = e.u.uSite2.value, X3 = e.u.uX.value, Y3 = e.u.uY.value, Z3 = e.u.uZ.value, w = (a, b, c) => new THREE.Vector3().addScaledVector(X3, a).addScaledVector(Y3, b).addScaledVector(Z3, c);
    const l = Math.hypot(s2.x, s2.y), e1 = [-s2.y / l, s2.x / l, 0], n1 = V.cross([s2.x, s2.y, s2.z], e1); u.uE.value.copy(w(...e1)); u.uNo.value.copy(w(...n1)); u.uCam.value.copy(e.u.uCamE.value); u.uQ.value.set(u.uCam.value.dot(u.uE.value), u.uCam.value.dot(u.uNo.value)); u.uSun.value.fromArray(sun);
    u.uSunC.value.setRGB(sunC[0] * X, sunC[1] * X, sunC[2] * X); u.uSky.value.setRGB(.20 * day * X, .26 * day * X, .35 * day * X); u.uCov.value = .40 + .16 * cover; u.uFade.value = 1 - Math.min(1, Math.max(0, (alt - 22) / 13));
  }
}
