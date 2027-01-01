// ============================================================
// engine.js … 画面に描く土台
//   1) 実際の明るさの比率のまま、大きな数も入る画像（HDR）に描く
//   2) 明るすぎる光がにじむ様子（カメラや目のにじみ）を足す
//   3) 人が見て自然な明るさ・色に直して画面へ出す
//   4) 画面の明るさを測り、カメラの「自動露出」のように明るさを合わせる
// ============================================================
import * as THREE from 'three';

const FS_VERT = 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }';

export class Engine {
  constructor(canvas, q) {
    this.q = q; this.canvas = canvas;
    const r = this.r = new THREE.WebGLRenderer({ canvas, antialias: false, logarithmicDepthBuffer: true, powerPreference: 'high-performance' });
    r.toneMapping = THREE.NoToneMapping; r.outputColorSpace = THREE.LinearSRGBColorSpace; r.setClearColor(0, 1); r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFShadowMap; r.shadowMap.autoUpdate = true;
    r.debug.onShaderError = (gl, prog, vs, fs) => { const e = [gl.getShaderInfoLog(vs), gl.getShaderInfoLog(fs), gl.getProgramInfoLog(prog)].filter(Boolean).join('\n'); console.error('SHADER ' + e); (window.__sh ||= []).push(e); };
    this.maxAniso = r.capabilities.getMaxAnisotropy();
    this.exp = 1; this.expT = 1; this.mode = 'auto'; this.manualEV = 0; this.fade = 1; this.sunDir = null; this.grain = 1;
    const quad = this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)); quad.frustumCulled = false; this.qs = new THREE.Scene(); this.qs.add(quad); this.qc = new THREE.Camera();
    const M = (fs, u) => new THREE.ShaderMaterial({ uniforms: u, vertexShader: FS_VERT, fragmentShader: fs, depthTest: false, depthWrite: false });
    // 画像を半分に縮める（13か所を混ぜて、ちらつきを防ぐ）
    this.mDown = M(`varying vec2 vUv; uniform sampler2D t; uniform vec2 px; uniform float first; vec3 s(vec2 o){ vec3 c=texture2D(t,vUv+o*px).rgb; if(!(c.r+c.g+c.b>=0.)) c=vec3(0.); return min(c,vec3(first>.5?700.:6e4)); }
      void main(){ vec3 a=s(vec2(-1.,-1.))+s(vec2(1.,-1.))+s(vec2(-1.,1.))+s(vec2(1.,1.)); vec3 b=s(vec2(-2.,-2.))+s(vec2(2.,-2.))+s(vec2(-2.,2.))+s(vec2(2.,2.)); vec3 c=s(vec2(0.,-2.))+s(vec2(0.,2.))+s(vec2(-2.,0.))+s(vec2(2.,0.)); gl_FragColor=vec4(a*.125+b*.03125+c*.0625+s(vec2(0.))*.125,1.); }`, { t: { value: null }, px: { value: new THREE.Vector2() }, first: { value: 0 } });
    this.mUp = M(`varying vec2 vUv; uniform sampler2D t,b; uniform vec2 px; uniform float k; vec3 s(vec2 o){ return texture2D(t,vUv+o*px).rgb; }
      void main(){ vec3 c=(s(vec2(-1.,-1.))+s(vec2(1.,-1.))+s(vec2(-1.,1.))+s(vec2(1.,1.)))+(s(vec2(0.,-1.))+s(vec2(0.,1.))+s(vec2(-1.,0.))+s(vec2(1.,0.)))*2.+s(vec2(0.))*4.; gl_FragColor=vec4(mix(texture2D(b,vUv).rgb,c/16.,k),1.); }`, { t: { value: null }, b: { value: null }, px: { value: new THREE.Vector2() }, k: { value: .62 } });
    this.mMeter = M(`varying vec2 vUv; uniform sampler2D t; uniform vec2 cell; float enc(float v){ return clamp((log2(max(v,1e-6))+14.)/26.,0.,1.); }
      void main(){ float m=0.,a=0.; for(int i=0;i<5;i++)for(int j=0;j<5;j++){ vec3 c=texture2D(t,vUv+(vec2(float(i),float(j))/4.-.5)*cell*.9).rgb; float l=dot(c,vec3(.2126,.7152,.0722)); m=max(m,l); a+=min(l,6.); } gl_FragColor=vec4(enc(m),enc(a/25.),0.,1.); }`, { t: { value: null }, cell: { value: new THREE.Vector2(1 / 32, 1 / 20) } });
    // すき間の影：画面の奥行きから「まわりを囲まれて光が届きにくい所」を見つけて暗くする（半分の細かさで計算）
    const AOH = `varying vec2 vUv; uniform highp sampler2D d; uniform vec2 px,tn; float w(vec2 u){ return exp2(textureLod(d,u,0.).r*39.863137)-1.; } `;
    this.mAO = M(AOH + `uniform float uR; vec3 P(vec2 u,float z){ return vec3((u*2.-1.)*tn*z,-z); }
      void main(){ float z=w(vUv); if(z>6000.){ gl_FragColor=vec4(1.); return; } vec3 p=P(vUv,z); float sr=uR/(z*tn.y*2.); if(sr<px.y*1.5){ gl_FragColor=vec4(1.); return; } sr=min(sr,.16);
        vec2 ex=vec2(px.x,0.),ey=vec2(0.,px.y); vec3 a=P(vUv+ex,w(vUv+ex))-p,b=p-P(vUv-ex,w(vUv-ex)),c=P(vUv+ey,w(vUv+ey))-p,e=p-P(vUv-ey,w(vUv-ey)); vec3 n=normalize(cross(abs(a.z)<abs(b.z)?a:b,abs(c.z)<abs(e.z)?c:e));
        float ph=fract(52.9829189*fract(dot(floor(gl_FragCoord.xy),vec2(.06711056,.00583715))))*6.2831853,o=0.; for(int i=0;i<14;i++){ float k=(float(i)+.5)/14.,an=ph+float(i)*2.3999632; vec2 q=vUv+vec2(cos(an)*tn.y/tn.x,sin(an))*sr*k; vec3 v=P(q,w(q))-p; float l=dot(v,v); o+=max(0.,dot(v,n)-.0015*z-.02*uR)/(l/uR+.12*uR)*max(0.,1.-l/(uR*uR*2.)); }
        gl_FragColor=vec4(clamp(1.-o/14.*1.9,0.,1.)); }`, { d: { value: null }, px: { value: new THREE.Vector2() }, tn: { value: new THREE.Vector2() }, uR: { value: 2.5 } });
    // 影のざらつきをならす。奥行きが大きく違う所とは混ぜない
    this.mAOb = M(AOH + `uniform sampler2D t; void main(){ float z=w(vUv),s=0.,k=0.; for(int i=-2;i<2;i++)for(int j=-2;j<2;j++){ vec2 q=vUv+(vec2(float(i),float(j))+.5)*px; float g=exp(-abs(w(q)-z)/(.02*z+.05)*3.)+1e-3; s+=texture2D(t,q).r*g; k+=g; } gl_FragColor=vec4(s/k); }`, { d: { value: null }, t: { value: null }, px: { value: new THREE.Vector2() }, tn: { value: new THREE.Vector2() } });
    this.aoR = 2.5; this.useAO = !q.low;
    // 仕上げ：にじみを足し、フィルムのように明暗をまとめる（AgX という方式）
    this.mOut = M(`varying vec2 vUv; uniform sampler2D t,b,t2,uAO; uniform float uBloom,uAOk,uFade,uTime,uAsp,uGrain,uVig,uGain; uniform vec3 uSun,uWB; uniform vec4 uHelm;
      vec3 agxC(vec3 x){ vec3 x2=x*x,x4=x2*x2; return 15.5*x4*x2-40.14*x4*x+31.96*x4-6.868*x2*x+.4298*x2+.1191*x-.00232; }
      vec3 agx(vec3 v){ const mat3 mi=mat3(.842479062253094,.0423282422610123,.0423756549057051,.0784335999999992,.878468636469772,.0784336,.0792237451477643,.0791661274605434,.879142973793104);
        const mat3 mo=mat3(1.19687900512017,-.0528968517574562,-.0529716355144438,-.0980208811401368,1.15190312990417,-.0980434501171241,-.0990297440797205,-.0989611768448433,1.15107367264116);
        v=mi*max(v,vec3(1e-10)); v=clamp((log2(v)+12.47393)/16.5,0.,1.); v=agxC(v); float l=dot(v,vec3(.2126,.7152,.0722)); v=pow(max(v,0.),vec3(1.24)); v=l+(v-l)*1.18; v=mo*v; return clamp(v,0.,1.); }
      float h(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
      void main(){ vec3 c=texture2D(t,vUv).rgb; if(!(c.r+c.g+c.b>=0.)) c=vec3(0.); vec3 bl=texture2D(b,vUv).rgb; if(uAOk>0.){ float l0=dot(c,vec3(.2126,.7152,.0722)); c*=mix(1.,texture2D(uAO,vUv).r,uAOk*mix(1.,.55,smoothstep(.1,.9,l0))*(1.-smoothstep(1.5,5.,l0))); } c=mix(c,bl,uBloom); { vec3 lm=texture2D(t2,vUv).rgb; float lb=max(dot(lm,vec3(.2126,.7152,.0722)),dot(c,vec3(.2126,.7152,.0722))*.35); c*=pow(1.+max(0.,lb-1.3)/1.8,-.72); }
        if(uSun.z>0.){ float v=0.; for(int i=0;i<9;i++){ vec2 o=vec2(float(i%3)-1.,float(i/3)-1.)*.0022; vec2 q=uSun.xy+o*vec2(1.,uAsp); if(q.x>0.&&q.x<1.&&q.y>0.&&q.y<1.) v+=smoothstep(60.,400.,texture2D(t,q).g); } v/=9.; v=pow(v,.6)*uSun.z;
          vec2 d=(vUv-uSun.xy)*vec2(1.,1./uAsp); float r=length(d)+1e-4; float a=atan(d.y,d.x); float ray=.75+.55*pow(abs(cos(a*3.+.3)),40.)+.18*pow(abs(cos(a*8.+1.)),20.); c+=vec3(1.,.96,.90)*v*(.0022/(r*r+.0007)*.075*ray*exp(-r*3.2)+.005*exp(-r*2.4)); }
        float vg=length((vUv-.5)*vec2(1.,.9)); c*=1.-uVig*smoothstep(.35,.95,vg);
        c=agx(c*uWB*uFade*uGain); c=min(c*1.045,1.); c+=(h(gl_FragCoord.xy+fract(uTime)*91.)+h(gl_FragCoord.xy*1.7+fract(uTime)*37.)-1.)*(.0045+.008*uGrain); gl_FragColor=vec4(c,1.); }`,
      { t: { value: null }, b: { value: null }, t2: { value: null }, uAO: { value: null }, uAOk: { value: 0 }, uGain: { value: 2.3 }, uBloom: { value: .055 }, uFade: { value: 1 }, uTime: { value: 0 }, uAsp: { value: 1 }, uGrain: { value: .4 }, uVig: { value: .28 }, uSun: { value: new THREE.Vector3(0, 0, 0) }, uHelm: { value: new THREE.Vector4() }, uWB: { value: new THREE.Vector3(1, 1, 1) } });
    this.meterRT = new THREE.WebGLRenderTarget(32, 20, { depthBuffer: false }); this.meterBuf = new Uint8Array(32 * 20 * 4); this.busy = false; this.frame = 0;
  }
  // 画面の大きさが変わったら画像も作り直す
  resize(w, h, dpr) {
    const W = Math.max(2, Math.round(w * dpr)), H = Math.max(2, Math.round(h * dpr)); if (this.W === W && this.H === H) return; this.W = W; this.H = H; this.r.setPixelRatio(1); this.r.setSize(W, H, false);
    this.hdr?.dispose(); this.hdr = new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType, samples: this.q.low ? 2 : 4 });
    if (this.useAO) { const dt = new THREE.DepthTexture(W, H, THREE.UnsignedIntType); dt.minFilter = dt.magFilter = THREE.NearestFilter; this.hdr.depthTexture = dt; this.ao?.forEach((x) => x.dispose()); this.ao = [0, 1].map(() => new THREE.WebGLRenderTarget(W >> 1, H >> 1, { format: THREE.RedFormat, depthBuffer: false })); }
    this.mips?.forEach((m) => { m.a.dispose(); m.b.dispose(); }); this.mips = []; let a = W, b = H; for (let i = 0; i < 7; i++) { a = Math.max(2, a >> 1); b = Math.max(2, b >> 1); const mk = () => new THREE.WebGLRenderTarget(a, b, { type: THREE.HalfFloatType, depthBuffer: false }); this.mips.push({ a: mk(), b: mk() }); }
  }
  pass(mat, target) { this.quad.material = mat; this.r.setRenderTarget(target); this.r.render(this.qs, this.qc); }
  // 1枚描く
  render(scene, camera, time) {
    const r = this.r; r.setRenderTarget(this.hdr); r.clear(); r.render(scene, camera);
    const ao = this.useAO && this.aoR > 0; this.mOut.uniforms.uAOk.value = ao ? 1 : 0;
    if (ao) { const ty = Math.tan(camera.fov * Math.PI / 360); for (const m of [this.mAO, this.mAOb]) { const u = m.uniforms; u.d.value = this.hdr.depthTexture; u.px.value.set(2 / this.W, 2 / this.H); u.tn.value.set(ty * camera.aspect, ty); } this.mAO.uniforms.uR.value = this.aoR; this.pass(this.mAO, this.ao[0]); this.mAOb.uniforms.t.value = this.ao[0].texture; this.pass(this.mAOb, this.ao[1]); this.mOut.uniforms.uAO.value = this.ao[1].texture; }
    const scene0 = this.useAO && this.clouds?.on ? this.clouds.render(this, this.hdr, camera) : this.hdr.texture;   // 厚みのある雲を重ねる
    let src = scene0, sw = this.W, sh = this.H; const M = this.mips;
    for (let i = 0; i < M.length; i++) { const u = this.mDown.uniforms; u.t.value = src; u.px.value.set(1 / sw, 1 / sh); u.first.value = i ? 0 : 1; this.pass(this.mDown, M[i].a); src = M[i].a.texture; sw = M[i].a.width; sh = M[i].a.height; }
    let up = M[M.length - 1].a; for (let i = M.length - 2; i >= 0; i--) { const u = this.mUp.uniforms; u.t.value = up.texture; u.b.value = M[i].a.texture; u.px.value.set(1 / up.width, 1 / up.height); this.pass(this.mUp, M[i].b); up = M[i].b; }
    const u = this.mOut.uniforms; u.t.value = scene0; u.b.value = up.texture; u.t2.value = M[1].b.texture; u.uTime.value = time % 1; u.uAsp.value = this.W / this.H; u.uFade.value = this.fade * (1 - (this.hold || 0));
    // 太陽が画面のどこにあるか
    if (this.sunDir) { const v = this.sunDir.clone().applyMatrix4(new THREE.Matrix4().extractRotation(camera.matrixWorldInverse)); if (v.z < 0) { v.applyMatrix4(camera.projectionMatrix); u.uSun.value.set(v.x * .5 + .5, v.y * .5 + .5, this.sunGlare ?? 1); } else u.uSun.value.z = 0; } else u.uSun.value.z = 0;
    this.pass(this.mOut, null);
    if (this.frame++ % (this.set ? 2 : 6) === 0 && !this.busy) this.meter(M[Math.min(2, M.length - 1)].a);
  }
  // 明るさを測る（結果は少し遅れて届く。待たないので動きは止まらない）
  meter(src) {
    this.mMeter.uniforms.t.value = src.texture; this.pass(this.mMeter, this.meterRT); this.busy = true; const e = this.exp;
    this.r.readRenderTargetPixelsAsync(this.meterRT, 0, 0, 32, 20, this.meterBuf).then((b) => {
      this.busy = false; const mx = [], n = 640; let sum = 0; for (let i = 0; i < n; i++) { const m = 2 ** (b[4 * i] / 255 * 26 - 14), a = 2 ** (b[4 * i + 1] / 255 * 26 - 14); mx.push(Math.min(m, 40)); sum += Math.min(a, 4); }
      mx.sort((x, y) => y - x); let hi = 0; for (let i = 4; i < 20; i++) hi += mx[i]; hi = hi / 16 / e; this.peak = mx[1] > 39 ? 9 : (mx[0] + mx[1]) / 2 / e;   /* 39を超えたら「明るすぎて測れない」＝とても明るい物がある */ const av = sum / n / e; this.fresh = true; this.lum = { hi, av }; this.want = Math.min((this.key || .80) / Math.max(hi, 1e-9), .26 / Math.max(av, 1e-9));
    }).catch(() => { this.busy = false; });
  }
  // 露出（明るさの倍率）を目標へなめらかに近づける
  // 場面が切りかわった直後：明るさが合うまで画面を黒くしておき、合ったら見せる
  settle() { this.set = { n: 0, f: 0 }; this.hold = 1; }
  stepExposure(dt, snap) {
    let t = this.exp; if (this.mode === 'auto') { if (this.want) t = Math.min(this.autoMax || 2.5e5, this.cap && this.peak > this.cap.L * .10 ? this.cap.x : 1e9, Math.max(.35, this.want)) * 2 ** this.manualEV; } else if (this.mode === 'star') t = 9e5 * 2 ** this.manualEV; else t = 2 ** this.manualEV;
    if (this.set) { const S = this.set; S.f++; if (this.fresh) { this.fresh = false; const r = Math.log2(t / this.exp); this.exp *= 2 ** Math.max(-7, Math.min(7, r)); S.n = Math.abs(r) < .3 ? S.n + 1 : 0; } if (S.n >= 2 || S.f > 90) { this.set = null; } return; }
    this.hold = Math.max(0, (this.hold || 0) - dt * 2.5);
    if (snap) { this.exp = t; return; } const d = Math.log2(t / this.exp), q = performance.now() < (this.fastUntil || 0) ? 5 : 1, k = (d < 0 ? 5 : 2.2) * q; this.exp *= 2 ** (Math.sign(d) * Math.min(Math.abs(d) * (1 - Math.exp(-dt * k)), dt * 14 * q));   // 場面が切りかわった直後（q=5）は、すばやく目を慣らす
  }
  // 画像を読み込む。色は自分で変換するので、そのままの数で受け取る
  loadTex(url) {
    return new Promise((ok, ng) => new THREE.TextureLoader().load(url, (t) => { t.colorSpace = THREE.NoColorSpace; t.anisotropy = Math.min(this.q.low ? 4 : 12, this.maxAniso); t.wrapS = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; ok(t); }, undefined, () => ng(new Error(url + ' を読み込めませんでした'))));
  }
}
