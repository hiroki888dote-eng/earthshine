// ============================================================
// bodies.js … 地球と月を描く部品
//   カメラの真下を中心に、近くは細かく遠くは粗い「円盤の網」を張り、
//   高さデータで持ち上げて天体の表面にする。地面すれすれから38万km先まで同じ網で描ける。
//   明るさは「太陽に照らされた白い板＝1」とする実際の比率（リニア値）で計算する。
// ============================================================
import * as THREE from 'three';
import { V, M3, R_M, R_E, F_E, earthFixed } from './ephem.js';
import { BASE } from './mission.js';
import { CLOUD_GLSL } from './volcloud.js';

export const COMMON = /* glsl */`
#include <common>
#ifndef PI
#define PI 3.141592653589793
#endif
float hash(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
float noise(vec2 p){ vec2 i=floor(p),f=p-i; f=f*f*f*(f*(f*6.-15.)+10.); i=mod(i,1024.); vec2 j=mod(i+1.,1024.); return mix(mix(hash(i),hash(vec2(j.x,i.y)),f.x),mix(hash(vec2(i.x,j.y)),hash(j),f.x),f.y); }   // 1024ますごとにくり返す（大きな数のままだと桁が足りず、模様が割れる）
float fbm(vec2 p){ float a=.5,s=0.; for(int i=0;i<5;i++){ s+=a*noise(p); p=mat2(1.6,1.2,-1.2,1.6)*p+7.3; a*=.5; } return s; }
// 太陽が天体 occ(中心 c, 半径 r)にどれだけ隠れているか（日食・月食）。1=全部見える
float sunVisible(vec3 p, vec3 sunDir, vec3 c, float r){
  vec3 d=c-p; float l=length(d); float t=dot(d,sunDir); if(t<=0.) return 1.;
  float a=asin(min(1.,r/l)), sep=acos(clamp(t/l,-1.,1.)), s=.004652;
  float full=smoothstep(a-s,a+s,sep); float mx=min(1.,(a*a)/(s*s)); return 1.-(1.-full)*mx; }
`;
// 円盤の網の頂点を計算する共通部分
const DISC_VERT = /* glsl */`
uniform vec3 uUp,uT1,uT2; uniform float uR,uAlt,uD0,uK,uAz0,uAzW,uMaxTh;
vec3 vDirW; float vTheta;
void discPoint(vec3 pos, out vec3 t, out float s1, out float s2){
  float d=uD0*(exp(uK*pos.x)-1.); float th=min(d/uR,uMaxTh); float az=uAz0+uAzW*pos.y;
  t=uT1*cos(az)+uT2*sin(az); s1=sin(th); float h=sin(th*.5); s2=2.*h*h; vTheta=th; }
`;
export function discGeometry(rings, segs) {
  const g = new THREE.BufferGeometry(), p = new Float32Array((rings + 1) * (segs + 1) * 3), idx = new Uint32Array(rings * segs * 6);
  let k = 0; for (let i = 0; i <= rings; i++) for (let j = 0; j <= segs; j++) { p[k++] = i / rings; p[k++] = j / segs * 2 - 1; p[k++] = 0; }
  k = 0; const n = segs + 1; for (let i = 0; i < rings; i++) for (let j = 0; j < segs; j++) { const a = i * n + j; idx[k++] = a; idx[k++] = a + n; idx[k++] = a + 1; idx[k++] = a + 1; idx[k++] = a + n; idx[k++] = a + n + 1; }
  g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setIndex(new THREE.BufferAttribute(idx, 1)); g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Infinity); return g;
}
const v3 = (a) => new THREE.Vector3(a[0], a[1], a[2]);
// 網の置き方を決める（alt: 基準球面からの高さ[m]、up: 真上の向き）
function setDisc(u, up, alt, R, look, opt) {
  let t1 = opt.ref ? V.norm(V.mad(opt.ref, up, -V.dot(opt.ref, up))) : V.norm(V.cross(Math.abs(up[2]) > 0.9 ? [1, 0, 0] : [0, 0, 1], up)); const t2 = V.cross(up, t1);
  u.uUp.value.fromArray(up); u.uT1.value.fromArray(t1); u.uT2.value.fromArray(t2); u.uR.value = R; u.uAlt.value = alt;
  const a = Math.max(alt - (opt.ground || 0), 1.2), hor = Math.acos(Math.min(1, R / (R + Math.max(0, alt)))), mx = Math.min(Math.PI / 2 + 0.1, hor + opt.extra);
  u.uMaxTh.value = mx; const d0 = Math.max(0.6, a * 0.35), D = mx * R; u.uD0.value = d0; u.uK.value = Math.log(D / d0 + 1);
  // 地面の近くでは、見ている方向だけに網を集中させて細かくする
  const lt = [V.dot(look.dir, t1), V.dot(look.dir, t2)], hl = Math.hypot(...lt), down = V.dot(look.dir, up);
  let w = Math.PI; if (a < 60000 && Math.abs(down) < 0.93) { const c = Math.sqrt(1 - down * down); w = Math.min(Math.PI, Math.atan(Math.tan(look.hfov / 2 + 0.05) / Math.max(0.12, c - Math.abs(down) * Math.tan(look.vfov / 2))) + 0.25); }
  if (w > 2.2) { u.uAzW.value = Math.PI; u.uAz0.value = 0; } else { w = Math.ceil(w * 8) / 8; const st = 2 * w / opt.segs * 4; u.uAzW.value = w; u.uAz0.value = Math.round(Math.atan2(lt[1], lt[0]) / st) * st; }
}

// 通信が一瞬切れても、少し待って3回までやり直す
export async function again(f) { for (let k = 0; ; k++) try { return await f(); } catch (e) { if (k >= 3) throw e; await new Promise((r) => setTimeout(r, 400 * 3 ** k)); } }
// ---- 縮めて保存した高さデータを元に戻す ----
export async function loadHeight(url, w, h, step) {
  const r = await again(() => fetch(url).then((x) => { if (!x.ok) throw new Error(url); return x; }));
  const b = new Uint8Array(await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
  const n = w * h, z = new Float32Array(n); let row = 0;
  for (let y = 0; y < h; y++) { let v = 0; for (let x = 0; x < w; x++) { const i = y * w + x; let d = b[i] | (b[n + i] << 8); if (d > 32767) d -= 65536; if (x === 0) { row += d; v = row; } else v += d; z[i] = v * step; } if (y % 256 === 255) await new Promise((r) => setTimeout(r)); }
  return z;
}
// 高さを「大きい部分＋細かい部分」に分けた画像にする（半精度の数でも誤差が出ない工夫）
function heightTexture(z, w, h, wrap) {
  const d = new Uint16Array(w * h * 2), H = THREE.DataUtils.toHalfFloat;
  const tab = new Map(); for (let k = -700; k <= 700; k++) tab.set(k, H(k * 16));
  for (let i = 0; i < w * h; i++) { const k = Math.round(z[i] / 16); d[2 * i] = tab.get(k); d[2 * i + 1] = H(z[i] - k * 16); }
  const t = new THREE.DataTexture(d, w, h, THREE.RGFormat, THREE.HalfFloatType); t.flipY = false; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.wrapS = wrap ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping; t.needsUpdate = true; return t;
}
export const SITE_LV = [{ half: 1024, n: 2048, step: 1 / 64, file: 'site_h1.bin' }, { half: 10240, n: 2048, step: 1 / 8, file: 'site_h2.bin' }, { half: 160000, n: 2048, step: 1, file: 'site_h3.bin' }];

const SITE_GLSL = /* glsl */`
uniform sampler2D uH1,uH2,uH3; 
float hh(sampler2D s, vec2 p, float half_, float lod){ vec2 uv=vec2(p.x,-p.y)/(2.*half_)+.5; vec2 q=textureLod(s,uv,lod).rg; return q.x+q.y; }
// 基地中心の平面座標 p[m] での高さ（基地の地面から）。px=ほしい細かさ[m]
float siteH(vec2 p, float px){
  float m=max(abs(p.x),abs(p.y)), l2=clamp(log2(px/10.),0.,8.), h;
  if(m<1024.){ h=hh(uH1,p,1024.,clamp(log2(px),0.,8.)); float e=smoothstep(930.,1015.,m); if(e>0.) h=mix(h,hh(uH2,p,10240.,l2),e); return h; }
  if(m<10240.){ h=hh(uH2,p,10240.,l2); float e=smoothstep(9200.,10150.,m); if(e>0.) h=mix(h,hh(uH3,p,160000.,clamp(log2(px/156.),0.,8.)),e); return h; }
  return hh(uH3,p,160000.,clamp(log2(px/156.),0.,8.)); }
`;

// ============================================================
// 月
// ============================================================
export class Moon {
  constructor(q) {
    this.q = q; const rings = q.low ? 300 : 460, segs = q.low ? 320 : 560; this.segs = segs;
    const la = BASE.lat * Math.PI / 180, lo = BASE.lon * Math.PI / 180;
    this.bU = [Math.cos(la) * Math.cos(lo), Math.cos(la) * Math.sin(lo), Math.sin(la)]; this.bE = [-Math.sin(lo), Math.cos(lo), 0]; this.bN = V.cross(this.bU, this.bE);
    this.z0 = BASE.h * 1000;                                  // 基地の標高
    const blank = new THREE.DataTexture(new Uint8Array([128, 128, 118, 255]), 1, 1); blank.needsUpdate = true;
    const zero = heightTexture(new Float32Array(4), 2, 2); this.blank = blank;
    const vis = new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1); vis.needsUpdate = true;
    this.u = {
      uUp: { value: new THREE.Vector3() }, uT1: { value: new THREE.Vector3() }, uT2: { value: new THREE.Vector3() }, uR: { value: 1 }, uAlt: { value: 1 }, uD0: { value: 1 }, uK: { value: 1 }, uAz0: { value: 0 }, uAzW: { value: 1 }, uMaxTh: { value: 1 },
      uX: { value: new THREE.Vector3() }, uY: { value: new THREE.Vector3() }, uZ: { value: new THREE.Vector3() },
      uBE: { value: new THREE.Vector3() }, uBN: { value: new THREE.Vector3() }, uBU: { value: new THREE.Vector3() }, uCam: { value: new THREE.Vector3() }, uZ0: { value: this.z0 },
      uH1: { value: zero }, uH2: { value: zero }, uH3: { value: zero }, uHG: { value: zero }, uColor: { value: blank }, uSlope: { value: blank }, uV1: { value: vis }, uV2: { value: vis }, uV3: { value: vis }, uD1: { value: vis }, uHasSite: { value: 0 }, uHasG: { value: 0 },
      uSun: { value: new THREE.Vector3() }, uSunE: { value: 1 }, uExp: { value: 1 }, uEarth: { value: new THREE.Vector3(1, 0, 0) }, uEarthC: { value: new THREE.Vector3() }, uEarthE: { value: new THREE.Color(0, 0, 0) },
      uShadow: { value: null }, uShadowM: { value: new THREE.Matrix4() }, uShadowOn: { value: 0 }, uShA: { value: new THREE.Vector3() }, uShB: { value: new THREE.Vector3() }, uShR: { value: 0 }, uLamp: { value: Array.from({ length: 6 }, () => new THREE.Vector4()) }, uLampC: { value: Array.from({ length: 6 }, () => new THREE.Vector3()) }, uTime: { value: 0 },
    };
    this.mat = new THREE.ShaderMaterial({ uniforms: this.u, side: THREE.DoubleSide, defines: { CR_N: q.low ? 3 : 8 },
      vertexShader: COMMON + DISC_VERT + SITE_GLSL + /* glsl */`
#include <logdepthbuf_pars_vertex>
uniform vec3 uBE,uBN,uBU,uX,uY,uZ,uCam; uniform float uZ0,uHasSite,uHasG; uniform sampler2D uHG;
varying vec3 vP,vN; varying vec2 vS; varying float vNear,vTh;
void main(){ vec3 t; float s1,s2; discPoint(position,t,s1,s2); vec3 n=normalize(uUp*(1.-s2)+t*s1);
  float R=1737400.; vec2 xy=uCam.xy+R*vec2(dot(t,uBE)*s1-dot(uUp,uBE)*s2, dot(t,uBN)*s1-dot(uUp,uBN)*s2);
  float side=dot(n,uBU); float m=max(abs(xy.x),abs(xy.y)); float near_=uHasSite*step(.5,side)*(1.-smoothstep(120000.,150000.,m));
  float px=max(.5,(uD0*(exp(uK*position.x)-1.)+uD0)*uK*.0032); float h=0.;
  if(near_<1.&&uHasG>.5){ vec3 b=vec3(dot(n,uX),dot(n,uY),dot(n,uZ)); vec2 uv=vec2(atan(b.y,b.x)/(2.*PI)+.5,.5-asin(clamp(b.z,-1.,1.))/PI); vec2 q=textureLod(uHG,uv,clamp(log2(px/3790.),0.,8.)).rg; h=q.x+q.y; }
  if(near_>0.) h=mix(h,siteH(xy,px)+uZ0,near_);
  vec3 p=t*(uR+h)*s1+uUp*(h*(1.-s2)-uAlt-uR*s2);
  vP=p; vN=n; vS=xy; vNear=near_; vTh=vTheta; gl_Position=projectionMatrix*mat4(mat3(viewMatrix))*vec4(p,1.);
  #include <logdepthbuf_vertex>
}`,
      fragmentShader: COMMON + /* glsl */`
#include <packing>
#include <logdepthbuf_pars_fragment>
uniform vec3 uX,uY,uZ,uBE,uBN,uBU,uSun,uEarth,uEarthC; uniform vec3 uEarthE; uniform float uSunE,uExp,uShadowOn,uTime; uniform sampler2D uColor,uSlope,uV1,uV2,uV3,uD1;
uniform highp sampler2DShadow uShadow; uniform mat4 uShadowM; uniform vec4 uLamp[6]; uniform vec3 uLampC[6];
varying vec3 vP,vN; varying vec2 vS; varying float vNear,vTh;
uniform vec3 uShA,uShB; uniform float uShR;
// 船が地面に落とす長い影。船を「柱」とみなし、太陽へ向かう線がその柱に当たるかを調べる
float shipShadow(vec3 p, vec3 s){ if(uShR<=0.) return 1.; vec3 u=uShB-uShA,w=p-uShA; float B=dot(s,u),C=dot(u,u),D=dot(s,w),E=dot(u,w); float k=clamp((E-B*D)/max(C-B*B,1e-3),0.,1.); float t=dot(uShA+u*k-p,s); if(t<=0.) return 1.; float d=length(p+s*t-uShA-u*k),r=uShR*mix(1.,.25,smoothstep(.76,1.,k)),pen=.25+t*.0047; return smoothstep(r-pen,r+pen,d); }
vec2 dec(vec2 e){ e=e*2.-1.; return sign(e)*e*e*1.6; }
// 観測データより細かいクレーターを、大きさの割合を実際の月に似せて足す（位置は想像）
vec3 h33(vec3 p){ p=fract(p*vec3(.1031,.1030,.0973)); p+=dot(p,p.yxz+33.33); return fract((p.xxy+p.yxx)*p.zyx); }
vec3 craters(vec3 p, float s, float seed){ vec3 q=p/s+seed, i0=floor(q-.5), g=vec3(0.); for(int k=0;k<8;k++){ vec3 c=i0+vec3(float(k&1),float((k>>1)&1),float((k>>2)&1)); vec3 h=h33(c), h2=h33(c+17.3); vec3 d=q-(c+.5+(h-.5)*.7); float R=.13+.33*h2.x*h2.x*h2.x, l=length(d)+1e-5, r=l/R; float f=.16+.78*h2.y*h2.y; if(r<2.4){ float e=r<1.?.95*r*smoothstep(1.02,.86,r)+smoothstep(.86,1.,r)*.0:-.55*exp(-(r-1.)*4.5)*smoothstep(1.,1.08,r); g+=d/l*e*f; } } return g; }
float uSoft=0.;   // 遠くから見たとき、1画素の中の細かい凸凹で明暗の境目がやわらぐ度合い
// 月の砂の反射：ロンメル・ゼーリガー則＋衝効果（太陽を背にした方向が明るくなる）
float regolith(vec3 n, vec3 l, vec3 v){ float m0=dot(n,l); if(uSoft>0.) m0=.5*(m0+sqrt(m0*m0+uSoft*uSoft)); if(m0<=0.) return 0.; float m=max(dot(n,v),.02); float a=acos(clamp(dot(l,v),-1.,1.));
  float ph=.62*exp(-a*.75)+.16+.35*exp(-a/.09)+.10*pow(max(0.,-dot(l,v)),4.); return 2.*m0/(m0+m)*ph; }
// 足もとの小石：石そのものの丸みと、低い太陽が作る長い影。戻り値 xy=傾き, z=影(1=影なし), w=石の上か
vec4 pebbles(vec2 p, float c, vec2 sh, float ta, float dens, float seed){ vec4 o=vec4(0.,0.,1.,0.); vec2 q=p/c; for(int j=0;j<7;j++){ vec2 k=floor(q+sh*float(j)*.45)+seed; float a=hash(k); if(a>dens) continue; float a1=hash(k+31.7),a2=hash(k+77.1),a3=hash(k+12.9); vec2 ce=k-seed+.3+.4*vec2(a1,a2); float r=.022+.10*a3*a3*a3*a3; vec2 d=q-ce; float wob=1.+.22*sin(atan(d.y,d.x)*3.+a*40.)+.12*sin(atan(d.y,d.x)*5.+a1*40.); float l=length(d)/wob; float al=dot(d,-sh),pe=abs(d.x*sh.y-d.y*sh.x);
  if(l<r){ o.xy=-d/r*1.5*(.35+l/r); o.w=1.; o.z=1.; return o; } float len=r*(.35+.35*a1)/ta; if(al>0.&&al<len){ float w=r*sqrt(1.-al/len); o.z=min(o.z,max(smoothstep(w*.55,w*1.05,pe),.75*al/len)); } } return o; }
void main(){
  #include <logdepthbuf_fragment>
  vec3 n=normalize(vN), v=normalize(-vP); float dist=length(vP);
  vec3 b=vec3(dot(n,uX),dot(n,uY),dot(n,uZ)); float lat=asin(clamp(b.z,-1.,1.)); vec2 uv=vec2(atan(b.y,b.x)/(2.*PI)+.5,lat/PI+.5);
  // 経度のつなぎ目と極で、縮小画像の選び方が乱れないようにする
  vec3 bx=dFdx(b),by=dFdy(b); float cl=max(length(b.xy),.004); vec2 gx=vec2((b.x*bx.y-b.y*bx.x)/(cl*cl)/(2.*PI),bx.z/cl/PI), gy=vec2((b.x*by.y-b.y*by.x)/(cl*cl)/(2.*PI),by.z/cl/PI);
  vec3 col=textureGrad(uColor,uv,gx,gy).rgb; col=pow(col,vec3(2.2));
  float al=dot(col,vec3(.3,.6,.1)); col=mix(vec3(al),col,.75); col*=.33;                 // 平均で約0.12（実際の月の反射率）
  vec3 east=normalize(uX*-b.y+uY*b.x+uX*1e-6), north=cross(n,east); vec2 sl=dec(textureGrad(uSlope,uv,gx,gy).rg)*mix(.95,1.35,smoothstep(300.,6000.,dist*.001));
  vec3 ng=normalize(n-east*sl.x-north*sl.y); float sunV=1.;
  { float px=sqrt(length(bx)*length(by))*1737.4*.8; float dm=max(abs(vS.x),abs(vS.y)); float finest=vNear>.5?(dm<10000.?0.:.30):8.; if(px<2.2&&finest>0.){ vec3 P=b*1737.4, g=vec3(0.); float s=14.; for(int i=0;i<CR_N;i++){ float w=smoothstep(.17,.05,px/s)*step(s,finest); if(w>0.) g+=craters(P,s,float(i)*7.7)*w*(mod(float(i),2.)<.5?1.:.62); s*=.45; } vec3 gw=uX*g.x+uY*g.y+uZ*g.z; gw-=n*dot(gw,n); ng=normalize(ng-gw); col*=1.+.10*dot(g,vec3(.5)); } }
  if(vNear>0.){
    float m=max(abs(vS.x),abs(vS.y)); vec4 a=texture2D(uV3,vS/320000.+.5); 
    if(m<10240.){ vec4 c=texture2D(uV2,vS/20480.+.5); a=mix(c,a,smoothstep(9200.,10150.,m)); } if(m<1024.){ vec4 c=texture2D(uV1,vS/2048.+.5); a=mix(c,a,smoothstep(930.,1015.,m)); }
    if(m<1000.&&dist<500.){ // 影のふちが階段状に見えないよう、なめらかに読み取る（3次の補間）
      vec2 t=(vS/2048.+.5)*2048.-.5,f=fract(t),i0=floor(t); vec2 w0=(1.-f)*(1.-f)*(1.-f)/6.,w1=(4.-6.*f*f+3.*f*f*f)/6.,w3=f*f*f/6.,w2=1.-w0-w1-w3; vec2 g0=w0+w1,g1=w2+w3,p0=(i0-.5+w1/g0)/2048.,p1=(i0+1.5+w3/g1)/2048.;
      // uD1 = 太陽の通り道と地形とのすき間（＋なら日なた、−なら影）。白黒ではなくなめらかな数字なので、ふちがマス目の形にならない
      float gap=g0.x*g0.y*textureLod(uD1,p0,0.).r+g1.x*g0.y*textureLod(uD1,vec2(p1.x,p0.y),0.).r+g0.x*g1.y*textureLod(uD1,vec2(p0.x,p1.y),0.).r+g1.x*g1.y*textureLod(uD1,p1,0.).r;
      // ふちの幅：太陽の見かけの大きさぶんのぼけ。画面の1点より細かくなる所では、ちらつかない幅まで広げる
      float pw=max(.0048,fwidth(gap)*.8); a.b=mix(smoothstep(-pw,pw,gap),a.b,smoothstep(300.,500.,dist)); }
    vec2 s=dec(a.rg); sunV=a.b; float ao=a.a;
    // 目の前の細かい凸凹（観測データより細かい所は想像で補う）
    if(dist<900.&&m<3000.){ float f=1.-smoothstep(200.,900.,dist); vec2 p=vS; float e=.012+dist*.0012; 
      #define DH(q) (noise((q)*.31)*.055+noise((q)*1.3+3.)*.016+noise((q)*6.1)*.0075*exp(-dist*.03)+noise((q)*21.)*.0034*exp(-dist*.10)+noise((q)*70.)*.0012*exp(-dist*.4))
      float h0=DH(p); s+=vec2(DH(p+vec2(e,0.))-h0,DH(p+vec2(0.,e))-h0)/e*f; float px=dist*.0016/max(.12,sqrt(abs(dot(n,v)))); vec2 cg=vec2(0.); float cs=11.; for(int i=0;i<5;i++){ float w=smoothstep(.11,.03,px/cs); if(w>0.) cg+=craters(vec3(p,0.),cs,float(i)*5.3+3.).xy*w*(cs>2.?.30:.42); cs*=.36; } s+=cg*f; col*=1.+(noise(p*11.)-.5)*.10*f+(noise(p*.21)-.5)*.10+(noise(p*85.)-.5)*.26*exp(-dist*.16)+(noise(p*31.)-.5)*.16*exp(-dist*.05);
      if(dist<90.){ float su=dot(uSun,uBU); vec2 sh=normalize(vec2(dot(uSun,uBE),dot(uSun,uBN))+1e-5); float ta=max(.045,su/sqrt(max(1e-4,1.-su*su))); float cc=1.5,fw=max(fwidth(p.x),fwidth(p.y)); for(int i=0;i<3;i++){ float w=smoothstep(.10,.03,fw/cc)*smoothstep(90.,45.,dist); if(w>0.){ vec4 g=pebbles(p,cc,sh,ta,(i==0?.10:.26)*(.4+1.2*noise(p*.23+float(i))),float(i)*9.); s=mix(s,mix(s,g.xy,.85),g.w*w); sunV*=su>-.02?mix(1.,g.z,w):1.; col*=1.+.22*g.w*w; } cc*=.30; } } }
    // 月面車と人が通った跡（基地・船・車庫のあいだ）
    if(dist<500.){ vec2 A=vec2(64.,-33.),pq=vS; for(int i=0;i<3;i++){ vec2 a0=i==0?vec2(29.,-12.):i==1?A:vec2(196.,-50.),b0=i==0?A:i==1?vec2(196.,-50.):vec2(322.,86.); vec2 ab=b0-a0; float L0=length(ab); ab/=L0; float al=dot(pq-a0,ab); if(al<-2.||al>L0+2.) continue; float pe=dot(pq-a0,vec2(-ab.y,ab.x))+1.6*sin(al*.05+float(i)*2.)*sin(3.14159*clamp(al/L0,0.,1.)); float fd=smoothstep(500.,150.,dist); for(int j=0;j<2;j++){ float o=pe+(j==0?0.:2.6)+.35*sin(al*.021*float(j+1)); float w=abs(abs(o)-1.25); float tr=smoothstep(.27,.20,w)*fd; float px=dist*.0016; float gr=mix(.5,smoothstep(.25,.75,abs(fract(al*2.4)-.5)*2.),smoothstep(.25,.05,px)); { float wn=noise(pq*3.1)*.6+noise(pq*9.)*.4; gr=mix(gr,wn,.45); tr*=.45+.75*wn; } col*=1.-tr*(.08+.16*gr); s+=ab*(gr-.5)*.085*tr*smoothstep(.2,.03,px); } } }
    // 着陸場：砂を熱で焼き固めた平らな床。継ぎ目、白い線、噴射のすす
    { float r0=length(vS); if(r0<36.){ float f=smoothstep(33.6,33.0,r0); float px=max(.004,dist*.0011/max(.15,sqrt(abs(dot(n,v))))); vec2 g=abs(fract(vS/4.+.5)-.5)*4.; float jt=smoothstep(.04+px,.02,min(g.x,g.y))*min(1.,.05/px); float tile=hash(floor(vS/4.+.5)); s=mix(s,vec2(0.)+(tile-.5)*.012,f*.96); vec3 pc=vec3(.165,.160,.152)*(.86+.22*tile)*(.9+.2*noise(vS*1.7)); pc*=1.-.45*jt; pc*=mix(.42+.2*noise(vS*.9),1.,smoothstep(3.,15.,r0+3.*noise(vS*.35))); float ln=max(smoothstep(.42+px,.36,abs(r0-20.35)),smoothstep(.30+px,.24,abs(r0-9.25))); vec2 ax=abs(vS); ln=max(ln,step(12.5,max(ax.x,ax.y))*step(max(ax.x,ax.y),17.5)*smoothstep(.34+px,.28,min(ax.x,ax.y))); pc=mix(pc,vec3(.52,.51,.49)*(.8+.2*noise(vS*3.)),ln*.85); col=mix(col,pc,f); } }
    vec3 ns=normalize(uBU-uBE*s.x-uBN*s.y+(n-uBU)+(ng-n)*step(10000.,m)); ng=normalize(mix(ng,ns,vNear)); 
    float r=length(vS); col*=mix(1.,1.10,smoothstep(75.,20.,r)); col*=mix(1.,.93+.07*ao,vNear); sunV=mix(1.,sunV,vNear);
  }
  if(uShadowOn>.5){ vec4 q=uShadowM*vec4(vP+ng*.05,1.); q.xyz/=q.w; if(all(greaterThan(q.xyz,vec3(0.)))&&all(lessThan(q.xyz,vec3(1.)))){ float s=0.; vec2 px=vec2(1./float(textureSize(uShadow,0).x)); for(int i=-1;i<=1;i++)for(int j=-1;j<=1;j++) s+=texture(uShadow,vec3(q.xy+vec2(i,j)*px*1.1,q.z-.0008)); s/=9.; vec2 g=abs(q.xy-.5)*2.; sunV*=mix(s,1.,smoothstep(.85,1.,max(g.x,g.y))); } }
  sunV*=shipShadow(vP,uSun);
  // 太陽の光（地球が太陽をかくす「月食」も計算）
  float ecl=sunVisible(vP,uSun,uEarthC,6420000.);
  uSoft=.11*smoothstep(8000.,60000.,dist); vec3 L=col*uSunE*regolith(ng,uSun,v)*sunV*ecl*(uSoft>0.?smoothstep(-.10,.02,dot(n,uSun)):1.); L+=col*vec3(1.,.28,.10)*(1.-ecl)*2.5e-4*max(0.,dot(ng,uSun));
  // 日かげにも、まわりの明るい地面からの照り返しがわずかに届く
  L+=col*uSunE*.011*smoothstep(-.03,.12,dot(n,uSun))*(.22+1.25*pow(max(0.,dot(ng,normalize(n*1.05-(uSun-n*dot(n,uSun))))),3.))*ecl;
  // 地球の光（地球照）
  L+=col*uEarthE*regolith(ng,uEarth,v);
  // 基地の灯り
  if(vNear>.5&&dist<4000.) for(int i=0;i<6;i++){ vec3 d=uLamp[i].xyz-vP; float r2=dot(d,d); vec3 l=d/sqrt(r2); L+=col*uLampC[i]*max(0.,dot(ng,l))*uLamp[i].w/(r2+1.5); }
  gl_FragColor=vec4(clamp(L*uExp,vec3(0.),vec3(800.)),1.); }` });
    this.mesh = new THREE.Mesh(discGeometry(rings, segs), this.mat); this.mesh.frustumCulled = false;
    this.bakeState = null; this.sunLocal = null;
  }
  async load(tl, base, onStep) {
    const low = this.q.low; const T = (f, srgb) => tl(base + f, srgb);
    this.u.uColor.value = await T(low ? 'moon_color_4k.jpg' : 'moon_color_8k.jpg'); this.u.uSlope.value = await T(low ? 'moon_slope_3k.jpg' : 'moon_slope_5k.jpg'); onStep?.();
    const g = await loadHeight(base + 'moon_h.bin', 2880, 1440, 1); this.hg = g; this.u.uHG.value = heightTexture(g, 2880, 1440, true); this.u.uHasG.value = 1; onStep?.();
  }
  async loadSite(base, renderer) {
    this.z = []; for (let i = 0; i < 3; i++) { const L = SITE_LV[i], z = await loadHeight(base + L.file, L.n, L.n, L.step); this.z.push(z); this.u['uH' + (i + 1)].value = heightTexture(z, L.n, L.n, false); }
    this.initBake(renderer); this.siteReady = true;
  }
  // 基地まわりの地面の高さ（基地の基準面から[m]）。歩くときに使う
  height(x, y) {
    if (!this.z) return 0; const m = Math.max(Math.abs(x), Math.abs(y)); const k = m < 1000 ? 0 : m < 10100 ? 1 : 2, L = SITE_LV[k], n = L.n;
    const fx = (x / (2 * L.half) + .5) * n - .5, fy = (.5 - y / (2 * L.half)) * n - .5, i = Math.max(0, Math.min(n - 2, Math.floor(fx))), j = Math.max(0, Math.min(n - 2, Math.floor(fy))), u = fx - i, v = fy - j, z = this.z[k];
    return (z[j * n + i] * (1 - u) + z[j * n + i + 1] * u) * (1 - v) + (z[(j + 1) * n + i] * (1 - u) + z[(j + 1) * n + i + 1] * u) * v;
  }
  // 平面座標(x,y)と高さ → 月固定座標[m]
  toFixed(x, y, h) { const R = 1737400, s = Math.sqrt(Math.max(0, 1 - (x * x + y * y) / R / R)), r = R + this.z0 + h; const n = [0, 1, 2].map((k) => x / R * this.bE[k] + y / R * this.bN[k] + s * this.bU[k]); return V.mul(n, r); }

  // ---- 太陽の向きに合わせて、山の影を前もって計算しておく（少しずつ進める） ----
  initBake(renderer) {
    this.rt = [0, 1, 2].map((i) => { const n = this.q.low && i === 2 ? 1024 : (this.q.low ? 1536 : 2048); const r = new THREE.WebGLRenderTarget(n, n, { depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, count: i === 0 ? 2 : 1 }); r.texture.anisotropy = 8;
      // いちばん細かい層だけ、影のふちをなめらかに引くための「すき間」の数字も2枚目に記録する
      if (i === 0) { const d = r.textures[1]; d.format = THREE.RedFormat; d.type = THREE.HalfFloatType; d.generateMipmaps = false; d.minFilter = d.magFilter = THREE.LinearFilter; d.anisotropy = 1; } return r; });
    this.bu = { uH1: this.u.uH1, uH2: this.u.uH2, uH3: this.u.uH3, uHalf: { value: 1024 }, uPx: { value: 1 }, uL: { value: new THREE.Vector3(0, 0, 1) } };
    const bake = (two) => new THREE.ShaderMaterial({ uniforms: this.bu, glslVersion: THREE.GLSL3, defines: two ? { GAP: 1 } : {}, depthTest: false, depthWrite: false, vertexShader: 'out vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }',
      fragmentShader: SITE_GLSL + /* glsl */`
in vec2 vUv; layout(location=0) out vec4 oMap;
#ifdef GAP
layout(location=1) out vec4 oGap;
#endif
uniform float uHalf,uPx; uniform vec3 uL; const float R=1742550.;
#ifdef GAP
#define LIM -.25   // 影の中もすき間を正しく測る
#else
#define LIM -.01
#endif
float surf(vec2 p,float px){ return siteH(p,px)-dot(p,p)/(2.*R)*(1.+dot(p,p)/(4.*R*R)); }
vec2 enc(vec2 s){ s/=1.6; return sign(s)*sqrt(min(abs(s),1.))*.5+.5; }
void main(){ vec2 p=(vUv*2.-1.)*uHalf; float e=uPx; float h=surf(p,e);
  vec2 s=vec2(siteH(p+vec2(e,0.),e)-siteH(p-vec2(e,0.),e),siteH(p+vec2(0.,e),e)-siteH(p-vec2(0.,e),e))/(2.*e);
  float mn=1e3,t=uPx*1.5,amb=0.; vec3 o=vec3(p,h+uPx*.08);
  for(int i=0;i<420;i++){ vec3 q=o+uL*t; if(max(abs(q.x),abs(q.y))>158000.||q.z>11000.) break; float d=(q.z-surf(q.xy,max(uPx*min(1.+t/5.,3.),t*.012)))/t; mn=min(mn,d); if(mn<LIM) break; t*=1.020; t+=uPx*.35; }
  float vis=smoothstep(-.0048,.0048,mn);
#ifdef GAP
  oGap=vec4(clamp(mn,-.25,.25));
#endif
  // くぼみの暗さ：まわり8方向の地形の高さから
  for(int k=0;k<8;k++){ float a=float(k)*.7854; vec2 d=vec2(cos(a),sin(a)); float m=0.; for(int j=1;j<5;j++){ float r=uPx*2.*float(j*j); m=max(m,(siteH(p+d*r,uPx*float(j))-siteH(p,e))/r); } amb+=1.-m/sqrt(1.+m*m); }
  oMap=vec4(enc(s),vis,clamp(amb/8.,0.,1.)); }` }); this.bm = [bake(true), bake(false)];
    this.bs = new THREE.Scene(); this.bq = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.bm[0]); this.bq.frustumCulled = false; this.bs.add(this.bq); this.bc = new THREE.Camera();
  }
  // sun: 月固定座標での太陽の向き。1回の呼び出しで tiles 個分だけ進める
  bakeStep(renderer, sun, tiles = 4, force = false) {
    if (!this.rt) return false;
    const L = [V.dot(sun, this.bE), V.dot(sun, this.bN), V.dot(sun, this.bU)];
    if (!this.bakeState) { if (!force && this.sunLocal && V.angle(this.sunLocal, L) < 0.0015) return false; this.bakeState = { L, i: 0 }; }
    const N = 8, total = 3 * N * N, st = this.bakeState; this.bu.uL.value.fromArray(st.L); const old = renderer.getRenderTarget(), ac = renderer.autoClear; renderer.autoClear = false;
    for (let k = 0; k < tiles && st.i < total; k++, st.i++) {
      const lv = Math.floor(st.i / (N * N)), q = st.i % (N * N), rt = this.rt[lv], s = rt.width / N; const ord = [2, 1, 0][lv]; const RT = this.rt[ord], S = RT.width / N;
      this.bu.uHalf.value = SITE_LV[ord].half; this.bu.uPx.value = SITE_LV[ord].half * 2 / SITE_LV[ord].n; this.bq.material = this.bm[ord ? 1 : 0]; RT.scissorTest = true; RT.scissor.set((q % N) * S, Math.floor(q / N) * S, S, S); RT.textures[0].generateMipmaps = q === N * N - 1; renderer.setRenderTarget(RT); renderer.render(this.bs, this.bc);
      if (q === N * N - 1) { this.u['uV' + (ord + 1)].value = RT.texture; if (ord === 0) this.u.uD1.value = RT.textures[1]; }
    }
    renderer.setRenderTarget(old); renderer.autoClear = ac; if (st.i >= total) { this.sunLocal = st.L; this.bakeState = null; this.u.uHasSite.value = 1; } return true;
  }
  // 毎フレームの更新。camM: 月中心から見たカメラ位置[km]、M: 月の向き
  update(camM, M, look) {
    const u = this.u, up = V.norm(camM), alt = (V.len(camM) - R_M) * 1000; const f = (k, a) => u[k].value.fromArray(M3.apply(M, a));
    u.uX.value.fromArray(M[0]); u.uY.value.fromArray(M[1]); u.uZ.value.fromArray(M[2]); f('uBE', this.bE); f('uBN', this.bN); f('uBU', this.bU);
    const bE = M3.apply(M, this.bE), bN = M3.apply(M, this.bN), bU = M3.apply(M, this.bU); const x = 1737400 * V.dot(up, bE), y = 1737400 * V.dot(up, bN), nearSide = V.dot(up, bU) > 0.5; u.uCam.value.set(x, y, 0);
    let ground = 0; if (nearSide && this.z && Math.hypot(x, y) < 150000) ground = this.z0 + this.height(x, y);
    setDisc(u, up, alt, 1737400, look, { ref: bN, extra: alt > 3e6 ? 0.03 : 0.11, segs: this.segs, ground });
  }
}

// ============================================================
// 大気（レイリー散乱・ミー散乱・オゾン吸収を、視線に沿って足し合わせる）
// ============================================================
export const ATMO = /* glsl */`
const float RG=6371., RT=6471.; const vec3 BR=vec3(5.80e-3,13.56e-3,33.1e-3); const float BM=4.0e-3; const vec3 BO=vec3(.34e-3,.95e-3,.045e-3); const float HR=8.,HM=1.2;
vec2 raySph(vec3 o, vec3 d, float r){ float b=dot(o,d); float l=dot(o,o); float c=l-r*r; vec3 q=o-b*d; float h=r*r-dot(q,q); if(h<0.) return vec2(1.,-1.); h=sqrt(max(h,0.)); return vec2(-b-h,-b+h); }
// 高さh・天頂角の余弦mの向きに抜けるまでの空気の量（チャップマン関数の近似）
float chap(float X, float h, float c){ float q=sqrt(1.5708*X); if(c>=0.) return q/((q-1.)*c+1.)*exp(-h); float s=sqrt(max(0.,1.-c*c)); return q/((q-1.)*-c+1.)*0.+2.*q*exp(min(40.,X-X*s))*exp(-h)*sqrt(s)-q/((q-1.)*(-c)+1.)*exp(-h); }
vec3 sunTrans(vec3 p, vec3 s){ float r=length(p),h=max(0.,r-RG),c=dot(p,s)/r; float sr=sqrt(max(0.,1.-c*c)); if(c<0.&&r*sr<RG-6.) return vec3(0.);
  float dr=HR*chap(r/HR,h/HR,c), dm=HM*chap((RG+h)/HM,h/HM,c), oz=chap(r/8.,h/14.,max(c,-.12))*7.*smoothstep(60.,15.,h); float edge=c<0.?smoothstep(RG-6.,RG+4.,r*sr):1.; return exp(-(BR*dr+BM*1.1*dm+BO*oz))*edge; }
// 戻り値=届く光、T=背景の透け具合
vec3 scatter(vec3 o, vec3 d, float tmax, vec3 s, out vec3 T, int N, float jitter){
  vec2 a=raySph(o,d,RT); T=vec3(1.); float t0=max(a.x,0.),t1=min(a.y,tmax); bool miss=!(t1>t0+1e-3); if(miss){ t0=0.; t1=1.; o=vec3(0.,0.,7000.); d=vec3(1.,0.,0.); }
  float mu=dot(d,s), pr=.0596831*(1.+mu*mu), g=.76, pm=.1193662*((1.-g*g)*(1.+mu*mu))/((2.+g*g)*pow(1.+g*g-2.*g*mu,1.5)); vec3 L=vec3(0.),od=vec3(0.); float msk=mix(.9,.45,smoothstep(40.,160.,length(o)-RG));
  // 空気の濃い所（視線がいちばん低くなる点）に点を集める
  float tc=clamp(-dot(o,d),t0,t1); 
  float tp=t0; for(int i=0;i<N;i++){ float u=(float(i)+1.)/float(N); float t; float f=(tc-t0)/max(t1-t0,1e-4); if(u<f){ float w=1.-u/max(f,1e-4); t=tc-(tc-t0)*w*w; } else { float w=(u-f)/max(1.-f,1e-4); t=tc+(t1-tc)*w*w; } if(i==N-1) t=t1; float ds=t-tp; float tm=tp+ds*(.5+jitter*.0); tp=t;
    vec3 p=o+d*tm; float h=max(0.,length(p)-RG); float r=exp(-h/HR),m=exp(-h/HM),oz=max(0.,1.-abs(h-25.)/15.); vec3 k=BR*r+BM*1.1*m+BO*oz; vec3 dod=k*ds; vec3 tr=exp(-od); vec3 st=sunTrans(p,s);
    float cz=dot(p,s)/length(p); vec3 ms=(BR*r+BM*m)*.0796*smoothstep(-.12,.45,cz)*(vec3(.30)+1.5*(1.-st));           // 何度も散乱した光の近似
    L+=((BR*r*pr+BM*m*pm)*st+ms*msk)*(1.-exp(-dod))/max(dod,1e-6)*tr*ds; od+=dod; }
  float dy=smoothstep(-.02,.42,dot(o+d*tc,s)/max(1.,length(o+d*tc))); T=miss?vec3(1.):exp(-od); return miss?vec3(0.):(L+(vec3(1.)-T)*vec3(.040,.050,.064)*dy)*PI; }
`;
// ============================================================
// 地球
// ============================================================
export class Earth {
  constructor(q) {
    this.q = q; const rings = q.low ? 220 : 340, segs = q.low ? 240 : 400; this.segs = segs; const blank = new THREE.DataTexture(new Uint8Array([10, 20, 60, 255]), 1, 1); blank.needsUpdate = true; const bA = new THREE.DataTexture(new Uint8Array([0, 255, 0, 255]), 1, 1); bA.needsUpdate = true;
    this.u = { uUp: { value: new THREE.Vector3() }, uT1: { value: new THREE.Vector3() }, uT2: { value: new THREE.Vector3() }, uR: { value: 1 }, uAlt: { value: 1 }, uD0: { value: 1 }, uK: { value: 1 }, uAz0: { value: 0 }, uAzW: { value: 1 }, uMaxTh: { value: 1 },
      uX: { value: new THREE.Vector3() }, uY: { value: new THREE.Vector3() }, uZ: { value: new THREE.Vector3() }, uDay: { value: blank }, uAux: { value: bA }, uLive: { value: null }, uLiveOn: { value: 0 }, uWide: { value: blank }, uNear: { value: blank }, uClose: { value: blank }, uCSea: { value: blank }, uSite: { value: new THREE.Vector4(0, 0, 1, 1) }, uSiteOn: { value: 0 }, uSite2: { value: new THREE.Vector3(1, 0, 0) },
      uSun: { value: new THREE.Vector3() }, uExp: { value: 1 }, uCamE: { value: new THREE.Vector3() }, uMoonC: { value: new THREE.Vector3() }, uMoonE: { value: 0 }, uMoonD: { value: new THREE.Vector3() }, uSpin: { value: 0 }, uTime: { value: 0 }, uAltKm: { value: 0 }, uShadow: { value: null }, uShadowM: { value: new THREE.Matrix4() }, uShadowOn: { value: 0 }, uShA: { value: new THREE.Vector3() }, uShB: { value: new THREE.Vector3() }, uShR: { value: 0 }, uPlume: { value: new THREE.Vector4() }, uN3: { value: null }, uCov: { value: .5 }, uVol: { value: 0 } };
    this.mat = new THREE.ShaderMaterial({ uniforms: this.u, side: THREE.DoubleSide,
      vertexShader: COMMON + DISC_VERT + /* glsl */`
#include <logdepthbuf_pars_vertex>
uniform vec3 uZ; varying vec3 vP,vN; varying vec2 vL;
void main(){ vec3 t; float s1,s2; discPoint(position,t,s1,s2); vec3 n=uUp*(1.-s2)+t*s1; float z0=dot(uUp,uZ), dz=dot(t,uZ)*s1-z0*s2; float h=-6378137.*.00335281*dz*(2.*z0+dz)*(1.+.0050*(z0*z0));
  vec3 p=t*(uR+h)*s1+uUp*(h*(1.-s2)-uAlt-uR*s2); vP=p; vN=n; vL=vec2(0.); gl_Position=projectionMatrix*mat4(mat3(viewMatrix))*vec4(p,1.);
  #include <logdepthbuf_vertex>
}`,
      fragmentShader: COMMON + ATMO + CLOUD_GLSL + /* glsl */`
#include <logdepthbuf_pars_fragment>
uniform float uVol; uniform sampler2D uDay,uAux,uLive,uWide,uNear,uClose,uCSea; uniform float uLiveOn,uSiteOn,uExp,uMoonE,uTime,uAltKm,uShadowOn; uniform vec4 uSite,uPlume; uniform vec3 uX,uY,uZ,uSun,uCamE,uMoonC,uMoonD,uSite2; uniform highp sampler2DShadow uShadow; uniform mat4 uShadowM; varying vec3 vP,vN;
uniform vec3 uShA,uShB; uniform float uShR;
// 船が地面に落とす長い影。船を「柱」とみなし、太陽へ向かう線がその柱に当たるかを調べる
float shipShadow(vec3 p, vec3 s){ if(uShR<=0.) return 1.; vec3 u=uShB-uShA,w=p-uShA; float B=dot(s,u),C=dot(u,u),D=dot(s,w),E=dot(u,w); float k=clamp((E-B*D)/max(C-B*B,1e-3),0.,1.); float t=dot(uShA+u*k-p,s); if(t<=0.) return 1.; float d=length(p+s*t-uShA-u*k),r=uShR*mix(1.,.25,smoothstep(.76,1.,k)),pen=.25+t*.0047; return smoothstep(r-pen,r+pen,d); }
float cloudAt(vec2 uv, vec2 gx, vec2 gy){ float a=textureGrad(uAux,uv,gx,gy).r; if(uLiveOn>0.) a=mix(a,textureGrad(uLive,uv,gx,gy).r,uLiveOn); return a; }
void main(){
  #include <logdepthbuf_fragment>
  vec3 n=normalize(vN),v=normalize(-vP); float dist=length(vP); vec3 b=vec3(dot(n,uX),dot(n,uY),dot(n,uZ)); float cxy=length(b.xy); float lat=atan(b.z,cxy*.99330562), lon=atan(b.y,b.x); vec2 uv=vec2(lon/(2.*PI)+.5,lat/PI+.5);
  vec3 bx=dFdx(b),by=dFdy(b); float cl=max(cxy,.01); vec2 gx=vec2((b.x*bx.y-b.y*bx.x)/(cl*cl)/(2.*PI),bx.z/cl/PI),gy=vec2((b.x*by.y-b.y*by.x)/(cl*cl)/(2.*PI),by.z/cl/PI);
  vec3 col=textureGrad(uDay,uv,gx,gy).rgb; vec3 aux=textureGrad(uAux,uv,gx,gy).rgb; float sea=aux.g;
  // 発射場まわりは細かい衛星写真に切りかえる（2段階）
  if(uSiteOn>0.){ vec2 q=vec2(lon-uSite.x,lat-uSite.y); q.x-=2.*PI*floor(q.x/(2.*PI)+.5); vec2 w=q*uSite.zw; float m=max(abs(w.x),abs(w.y)); 
    if(m<1.){ vec3 c=texture2D(uWide,w*.5+.5).rgb; float f=smoothstep(1.,.8,m)*uSiteOn; float sw=clamp((c.b-c.r*1.15)*18.,0.,1.)*clamp((.32-dot(c,vec3(.33)))*9.,0.,1.); col=mix(col,c,f); sea=mix(sea,sw,f); }
    float mn=m*(500./30.); if(mn<1.){ vec3 c=texture2D(uNear,w*(500./30.)*.5+.5).rgb; float sw=smoothstep(1.02,1.28,max(c.b,c.g*.92)/max(c.r,.004)); float dk=smoothstep(.34,.22,dot(c,vec3(.33))); float wideSea=sea; float f=smoothstep(1.,.75,mn)*uSiteOn; c=pow(c,vec3(1.08))*1.05; float s2=sw*dk*step(.0,1.)*smoothstep(.02,.35,wideSea+smoothstep(.05,.0,c.r)); col=mix(col,c,f); sea=mix(sea,s2,f); } }
  float clo=0.; if(uSiteOn>0.){ vec2 q=vec2(lon-uSite.x,lat-uSite.y); q.x-=2.*PI*floor(q.x/(2.*PI)+.5); vec2 w=q*uSite.zw*(500./7.); float m=max(abs(w.x),abs(w.y)); if(m<1.){ clo=smoothstep(1.,.86,m)*uSiteOn; col=mix(col,texture2D(uClose,w*.5+.5).rgb*1.22,clo); sea=mix(sea,texture2D(uCSea,w*.5+.5).r,clo); } }
  col=pow(max(col,0.),vec3(2.2)); float lum=dot(col,vec3(.33)); { vec3 cc=max(vec3(0.),mix(vec3(lum),col*vec3(1.05,1.,.70),1.12))*1.35; col=mix(vec3(lum),col,uAltKm<20.?mix(.62,.92,uAltKm/20.):.92)*(uAltKm<20.?mix(1.7,1.15,uAltKm/20.):1.15); col=mix(col,cc,clo*(1.-sea)); } col+=vec3(.016,.027,.008)*clo*(1.-sea); vec3 seaC=mix(vec3(.0035,.0105,.026),col,mix(.35,.75,clo));
  if(uAltKm<40.&&dist<30000.){ float r=dist; vec3 e1=normalize(vec3(-uSite2.y,uSite2.x,0.)),n1=cross(uSite2,e1); vec2 q=vec2(dot(b,e1),dot(b,n1))*6371000.; float gs=dot(col,vec3(.33)); col=mix(col,mix(vec3(gs),col,.45),smoothstep(12000.,2000.,r)*(1.-sea)*(1.-clo)); float d=(fbm(q*.02)+fbm(q*.21)*.6*smoothstep(4000.,500.,r)+noise(q*2.)*.4*smoothstep(300.,40.,r)); col*=mix(1.,.62+.42*d,(1.-sea)*smoothstep(30000.,6000.,r)); }
  float coast=0.; if(uAltKm<40.&&uSiteOn>0.){ vec3 e1=normalize(vec3(-uSite2.y,uSite2.x,0.)),n1=cross(uSite2,e1); vec2 q=vec2(dot(b,e1),dot(b,n1))*6371000.; float e0=sea+(fbm(q*.012)-.5)*.55*step(.01,sea)*step(sea,.99)*(1.-clo); float s2=smoothstep(.42,.58,e0); coast=(1.-clo)*(1.-abs(e0-.40)/.12)*step(abs(e0-.40),.12)*smoothstep(60000.,15000.,dist); sea=mix(sea,s2,smoothstep(60000.,20000.,dist)); col*=mix(1.,1.45,smoothstep(40000.,8000.,dist)*(1.-clo)); col=mix(col,vec3(.34,.29,.21),coast*.75); seaC*=.8+.5*fbm(q*.004); }
  // 発射台のまわりの草地（写真では粗すぎる所を、草と土の色で細かく描く）
  if(uAltKm<6.&&dist<4000.&&uSiteOn>0.){ vec3 e1=normalize(vec3(-uSite2.y,uSite2.x,0.)),n1=cross(uSite2,e1); vec2 q=vec2(dot(b,e1),dot(b,n1))*6371000.; sea*=smoothstep(700.,1050.,length(q)+260.*(fbm(q*.006)-.5)); float g1=fbm(q*.035),g2=fbm(q*.45+7.),g3=noise(q*3.7); vec3 gr=mix(vec3(.098,.098,.036),vec3(.215,.180,.095),smoothstep(.30,.70,g1))*(.55+.9*g2)*mix(1.,.65+.7*g3,smoothstep(500.,60.,dist)); float rq=length(q),gd=smoothstep(150.,112.,rq+22.*(g1-.5)); float rd=max(smoothstep(5.2,4.2,abs(rq-235.)),max(smoothstep(6.2,5.,abs(q.x-14.*sin(q.y*.006)))*step(rq,900.),smoothstep(4.6,3.6,abs(q.y-9.*sin(q.x*.008)))*step(235.,rq)*step(rq,700.))); gr=mix(gr,vec3(.21,.195,.165)*(.75+.5*g3),gd); gr=mix(gr,vec3(.12,.118,.112)*(.85+.3*g3),rd); col=mix(col,gr,smoothstep(1500.,500.,length(q))*(1.-sea)*.9); col*=mix(1.,.75+.5*g2,(1.-sea)*smoothstep(4000.,1000.,dist)); }
  if(uAltKm>12.) col=mix(col,vec3(dot(col,vec3(.4,.45,.15))),.42*smoothstep(.05,.25,col.r-col.b));   // 赤い砂漠の色が濃くなりすぎないように
  col=mix(col,seaC,sea);
  float c0=dot(n,uSun); vec3 P=uCamE+vP*.001; vec3 Ps=normalize(P)*(RG+.05); vec3 st=sunTrans(Ps,uSun); float ecl=sunVisible(vP,uSun,uMoonC,1737400.); 
  // 雲：太陽の側へ少しずらして影も落とす
  float csh=0.; float cd=cloudAt(uv,gx,gy); 
  if(dist<2.5e6){ vec2 q=uv*vec2(4000.,2000.); vec2 wq=q+vec2(fbm(q*.9+3.),fbm(q*.9+9.))*1.6; float f=fbm(wq*1.6)*.5+fbm(wq*6.3)*.32+fbm(wq*29.)*.18*smoothstep(1.2e6,2e5,dist)+.09*(1.-smoothstep(1.2e6,2e5,dist)); float c1=smoothstep(.12,.92,cd*1.12+(f-.5)*1.9*smoothstep(.01,.30,cd)*(1.15-cd)); cd=mix(cd,c1,smoothstep(3e6,8e5,dist)); csh=(f-.5)*smoothstep(1.5e6,3e5,dist); { float k=uAltKm<14.?smoothstep(4.,14.,uAltKm):1., far=smoothstep(32.,62.,dist*.001)*smoothstep(8.,18.,uAltKm), kv=max(smoothstep(16.,60.,uAltKm),far*.75); cd=mix(cd*k,smoothstep(1.-kv,2.-kv,cd+.35*kv+(csh*.8))*max(smoothstep(22.,36.,uAltKm),far),uVol*(1.-smoothstep(55.,110.,uAltKm))); } }
  vec3 sl=uSun-n*c0; vec3 b2=normalize(b-vec3(dot(sl,uX),dot(sl,uY),dot(sl,uZ))*(-.0013)/max(c0,.15)); vec2 uv2=vec2(atan(b2.y,b2.x)/(2.*PI)+.5,atan(b2.z,length(b2.xy)*.9933)/PI+.5); float cs=cloudAt(uv2,gx,gy)*smoothstep(-.02,.2,c0);
  float day=max(0.,c0); vec3 sky=vec3(.10,.16,.26)*smoothstep(-.12,.35,c0)*.9; float shp=1.;
  if(uShadowOn>.5&&dist<900.){ vec4 q=uShadowM*vec4(vP,1.); q.xyz/=q.w; if(all(greaterThan(q.xyz,vec3(0.)))&&all(lessThan(q.xyz,vec3(1.)))) shp=texture(uShadow,vec3(q.xy,q.z-.0008)); }
  if(dist<9000.) shp*=shipShadow(vP,uSun);
  // 立体の雲が地面に落とす影（発射台のすぐまわりは、機体がよく見えるよう晴れ間にする）
  if(uVol>.5&&uAltKm<36.&&dist<60000.&&c0>.03){ vec3 e1=normalize(vec3(-uSite2.y,uSite2.x,0.)),n1=cross(uSite2,e1); vec2 q=vec2(dot(b,e1),dot(b,n1))*6371.; vec2 sq=vec2(dot(uSun,uX*e1.x+uY*e1.y+uZ*e1.z),dot(uSun,uX*n1.x+uY*n1.y+uZ*n1.z))/max(c0,.12); float k=cloudD(q+sq*1.5,1.5,0.)+cloudD(q+sq*2.,2.,0.); shp*=mix(1.,exp(-k*2.2)*.9+.1,smoothstep(.9,2.2,length(q))*smoothstep(60000.,30000.,dist)); }
  vec3 E=(st*day*(1.-cs*.72)*shp+sky*(1.-cs*.5)*.55)*ecl;
  vec3 L=col*E;
  // 海面のきらめき（太陽が映りこむ所）
  vec3 hv=normalize(uSun+v); float nh=max(.05,dot(n,hv)); float rough=.018; float gl=exp((nh*nh-1.)/(rough*nh*nh))/(rough*pow(nh,4.)*4.); float fr=.02+.98*pow(1.-max(0.,dot(hv,v)),5.); L+=sea*st*ecl*min(gl,60.)*fr*.32*(1.-cs*.8)*smoothstep(0.,.1,c0); L+=sea*sky*(.02+.6*pow(1.-max(0.,dot(n,v)),5.))*ecl;
  // 夜の灯り（実際の明るさは昼の10万分の1ほど）と月明かり
  float nb=max(0.,aux.b-.13)/.87; float nl=nb*nb*smoothstep(.97,.60,aux.g); // 写真のかすかなムラを切り、海の上には灯りを出さない
  float kmp=dist*1.5e-6/max(.2,dot(n,v)); vec3 nc=vec3(1.,.66,.34);
  if(nl>.0004&&dist<3e6){ // 近くで見ると、街は「道路のすじ」と「明るい中心」のつぶに分かれて見える（全体の明るさは衛星写真のまま）
    vec2 q=vec2(lon*cos(lat),lat)*6371.; float r1=1.-abs(2.*noise(q*.16+fbm(q*.05)*3.)-1.),r2=1.-abs(2.*noise(q*.42+11.)-1.); float sp=mix(.27,noise(q*1.9+5.)*noise(q*.9+2.),smoothstep(.45,.15,kmp));
    float D=.04+3.*pow(r1,14.)+2.2*pow(r2,12.)*smoothstep(.03,.2,nl)*smoothstep(1.4,.5,kmp)+5.5*sp*sp*sp*4.+.75*smoothstep(.10,.55,nl); float k=smoothstep(3e6,7e5,dist); nl*=mix(1.,D,k); nc=mix(nc,vec3(1.,.74,.48),smoothstep(.10,.6,aux.b*aux.b)*k*smoothstep(.2,.8,noise(q*.31+40.))); }
  L+=nc*nl*1.1e-4*smoothstep(.02,-.14,c0)*(1.-cd*.75); float mo=max(0.,dot(n,uMoonD))*uMoonE; L+=mix(col,vec3(.6),cd)*mo;
  // 雲の光り方（縁は横から光が当たる）
  vec3 cst=sunTrans(normalize(P)*(RG+9.),uSun); float cday=max(0.,c0*.93+.07); vec3 CL=vec3(.80)*(cst*cday*(.70+.30*cd)*(1.+1.0*csh)+sky*.60)*ecl; L=mix(L,CL,cd*.94);
  if(uPlume.w>0.){ vec3 d=uPlume.xyz-vP; float r2=dot(d,d); L+=(col+.02)*vec3(1.,.62,.32)*uPlume.w*max(.1,dot(n,d/sqrt(r2)))/(r2+400.); }
  // 地表と目のあいだの空気
  vec3 T; vec3 rd=-v; vec3 A=scatter(uCamE,rd,dist*.001,uSun,T,uAltKm<200.?14:10,0.); L=L*T+A*ecl;
  gl_FragColor=vec4(clamp(L*uExp,vec3(0.),vec3(800.)),1.); }` });
    this.mesh = new THREE.Mesh(discGeometry(rings, segs), this.mat); this.mesh.frustumCulled = false;
    // 空（地面のない方向の大気）。画面いっぱいの板で描く
    this.sm = new THREE.ShaderMaterial({ uniforms: { ...this.u, uInv: { value: new THREE.Matrix4() }, uHaze: { value: 0 } }, depthWrite: false, depthTest: true, depthFunc: THREE.LessEqualDepth, transparent: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.SrcAlphaFactor, blendEquation: THREE.AddEquation,
      vertexShader: 'varying vec3 vD; uniform mat4 uInv; void main(){ vec4 q=uInv*vec4(position.xy,-1.,1.); vD=q.xyz/q.w; gl_Position=vec4(position.xy,1.,1.); }',
      fragmentShader: COMMON + ATMO + /* glsl */`
varying vec3 vD; uniform vec3 uSun,uCamE,uX,uY,uZ,uMoonC,uSite2; uniform float uExp,uAltKm,uLiveOn,uMoonE,uVol; uniform sampler2D uAux,uLive;
void main(){ gl_FragDepth=1.; vec3 d=normalize(vD); vec2 g=raySph(uCamE,d,6352.); float tm=1e9; if(g.x>0.&&g.y>g.x&&length(uCamE)>6352.) tm=g.x+0.; 
  vec3 T; vec3 L=scatter(uCamE,d,tm,uSun,T,uAltKm<200.?20:16,0.); float ecl=sunVisible(vec3(0.),uSun,uMoonC,1737400.); if(uAltKm<120.) L*=ecl;
  if(uAltKm<7.){ // 下から見上げた雲
    vec2 c=raySph(uCamE,d,RG+7.); if(c.y>0.){ vec3 p=uCamE+d*c.y; vec3 n=normalize(p); vec3 b=vec3(dot(n,uX),dot(n,uY),dot(n,uZ)); float lat=atan(b.z,length(b.xy)*.9933),lon=atan(b.y,b.x); vec2 uv=vec2(lon/(2.*PI)+.5,lat/PI+.5); float a=0.; for(int i=0;i<5;i++){ vec2 o=vec2(i==1?1.:i==2?-1.:0.,i==3?1.:i==4?-1.:0.)*.0006; float q0=textureLod(uAux,uv+o,3.).r; if(uLiveOn>0.) q0=mix(q0,textureLod(uLive,uv+o,3.).r,uLiveOn); a+=q0*.2; } a=min(a,.75);
      vec3 e1=normalize(vec3(-uSite2.y,uSite2.x,0.)),n1=cross(uSite2,e1); vec2 q=vec2(dot(b,e1),dot(b,n1))*6371.; float f=fbm(q*.30)*.52+fbm(q*1.1+4.)*.30+fbm(q*3.6+9.)*.18; vec2 sq=vec2(dot(uSun,normalize(uX*e1.x+uY*e1.y+uZ*e1.z)),dot(uSun,normalize(uX*n1.x+uY*n1.y+uZ*n1.z))); float fs=fbm((q+sq*.9)*.30)*.52+fbm((q+sq*.9)*1.1+4.)*.30+fbm(q*3.6+9.)*.18; float lit=clamp(.62+(f-fs)*4.5,.25,1.15);
      float cov=smoothstep(.66-a*.34,.80-a*.24,f)*mix(.94,.42,uVol); float fade=exp(-c.y*.012); vec3 st=sunTrans(p,uSun); float mu=dot(d,uSun); float c0=dot(n,uSun); st=mix(st,vec3(dot(st,vec3(.3,.5,.2))),mix(.35,.96,smoothstep(.05,.35,c0))); vec3 cl=vec3(1.35)*(st*(.62+.6*pow(max(0.,mu),6.))*smoothstep(-.12,.1,c0)+vec3(.14,.19,.27)*smoothstep(-.12,.4,c0))*(1.25-.55*smoothstep(.50,.80,f))*mix(.72,1.12,lit); cov*=fade; vec3 Tc=pow(T,vec3(.55)); L=mix(L,cl*Tc+L*(1.-Tc),cov); T*=1.-cov; } }
  if(uAltKm>60.&&dot(uCamE,d)<0.){ vec3 q=uCamE-d*dot(uCamE,d); float h=length(q)-RG; float nt=smoothstep(.02,-.18,dot(normalize(q),uSun)); L+=nt*(vec3(.55,1.,.42)*exp(-pow((h-95.)/(h>95.?3.5:6.),2.))*.75+vec3(.30,.62,.30)*smoothstep(40.,90.,h)*step(h,95.)*.12+vec3(.60,.26,.20)*exp(-pow((h-210.)/50.,2.))*.035)*2.4e-7; }
  gl_FragColor=vec4(min(L*uExp,vec3(200.)),dot(T,vec3(.33))); }` });
    this.sky = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.sm); this.sky.frustumCulled = false;
  }
  async load(tl, base) { const s = this.q.low ? '4k' : '8k'; this.u.uAux.value = await tl(base + `earth_aux_${s}.jpg`); this.u.uDay.value = await tl(base + `earth_day_${s}.jpg`); }
  async loadSite(tl, base, site) { const la = site.lat * Math.PI / 180; if (this.siteId === site.id) return; this.siteId = site.id; const [w, n, c, cs] = await Promise.all(['wide', 'site', 'close', 'csea'].map((k) => tl(base + `${k}_${site.id}.jpg`))); this.u.uClose.value = c; this.u.uCSea.value = cs; for (const t of [w, n, c, cs]) { t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.needsUpdate = true; } this.u.uWide.value = w; this.u.uNear.value = n;
    this.u.uSite.value.set(site.lon * Math.PI / 180, la, 1 / (500 / 111.32 / Math.cos(la) * Math.PI / 180), 1 / (500 / 110.8 * Math.PI / 180)); this.u.uSiteOn.value = 1; const lo = site.lon * Math.PI / 180, lc = Math.atan(.99330562 * Math.tan(la)); /* 地球の中心から見た緯度。地図の緯度とは最大で約20kmずれる */ this.u.uSite2.value.set(Math.cos(lc) * Math.cos(lo), Math.cos(lc) * Math.sin(lo), Math.sin(lc)); }
  update(camE, M, look, camera) {
    const u = this.u, up = V.norm(camE), z = V.dot(up, M[2]), b = 1 - F_E, Rloc = R_E / Math.sqrt(1 - z * z + z * z / (b * b)), alt = (V.len(camE) - Rloc) * 1000; this.alt = alt;
    u.uX.value.fromArray(M[0]); u.uY.value.fromArray(M[1]); u.uZ.value.fromArray(M[2]);
    setDisc(u, up, Math.max(alt, 1), Rloc * 1000, look, { extra: 0.02, segs: this.segs, ground: 0 });
    const k = 6371 / Rloc; u.uCamE.value.fromArray(V.mul(up, 6371 + Math.max(0.002, alt / 1000))); u.uAltKm.value = alt / 1000;
    this.sm.uniforms.uInv.value.copy(camera.projectionMatrix).multiply(new THREE.Matrix4().extractRotation(camera.matrixWorldInverse)).invert();
  }
}
