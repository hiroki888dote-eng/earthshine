// ============================================================
// app.js … 画面のボタンや文字、旅の保存、時間の進め方をまとめる「司令塔」
//   ・出発時刻はこの端末の中（localStorage）に保存する。
//     外へ送るのは「旅の知らせ」を使うときだけ（notify.js）
//   ・ふだんは「本当の今の時刻」で動く。見直し・予行演習のときだけ別の時刻を表示する
// ============================================================
import { Engine } from './engine.js';
import { World } from './world.js';
import { SITES, buildMission, density } from './mission.js';
import { V, M3, moonMatrix, earthMatrix, OMEGA_E, sunPos, moonPos, Astronomy as A, T, azAlt } from './ephem.js';
import { OrbitMap } from './map.js';
import { Sound } from './sound.js';
import { ZUKAN } from './zukan.js';
import { PLANET_JP } from './sky.js';
import * as N from './notify.js';

const $ = (s, r = document) => r.querySelector(s), KEY = 'tsukitabi.v1', HOUR = 3600e3, DAY = 24 * HOUR, clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html !== undefined) e.innerHTML = html; return e; };
const S = Object.assign({ q: 'auto', sound: true, labels: false, live: true, trip: null, last: 0, hints: {}, notify: false, ep: '' }, JSON.parse(localStorage.getItem(KEY) || '{}'));
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch { /* 保存できなくても動かす */ } };

// ---- 日付や数字を読みやすくする道具 ----
const dt = (ms, tz) => new Intl.DateTimeFormat('ja-JP', { month: 'numeric', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit', timeZone: tz }).format(ms);
const span = (ms) => { let s = Math.max(0, Math.round(ms / 1000)); const d = Math.floor(s / 86400); s -= d * 86400; const h = Math.floor(s / 3600); s -= h * 3600; const m = Math.floor(s / 60); s -= m * 60; return d ? `${d}日${h}時間${m}分` : h ? `${h}時間${m}分` : m ? `${m}分${String(s).padStart(2, '0')}秒` : `${s}秒`; };
const km = (x) => x >= 1e5 ? (x / 1e4).toFixed(2) + '万km' : x >= 100 ? Math.round(x).toLocaleString() + 'km' : x >= 1 ? x.toFixed(1) + 'km' : Math.max(0, Math.round(x * 1000)) + 'm';
const DIRS = ['北', '北北東', '北東', '東北東', '東', '東南東', '南東', '南南東', '南', '南南西', '南西', '西南西', '西', '西北西', '北西', '北北西'], dirName = (a) => DIRS[Math.round(a / 22.5) % 16];
const ICON = { map: '<circle cx="8" cy="12" r="3"/><path d="M8 5a7 7 0 1 0 7 7"/><circle cx="19" cy="7" r="1.6"/><path d="M11 10l6.500-2.500"/>', list: '<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.500" cy="6" r="1"/><circle cx="4.500" cy="12" r="1"/><circle cx="4.500" cy="18" r="1"/>', gauge: '<path d="M4 17a8.500 8.500 0 1 1 16 0"/><path d="M12 14l4-5"/>', sun: '<circle cx="12" cy="12" r="3.600"/><path d="M12 3v2.500M12 18.500V21M3 12h2.500M18.500 12H21M5.600 5.600l1.800 1.800M16.600 16.600l1.800 1.800M5.600 18.400l1.800-1.800M16.600 7.400l1.800-1.800"/>', tag: '<path d="M4 12l8-8h7v7l-8 8z"/><circle cx="15.500" cy="8.500" r="1"/>', book: '<path d="M4 5.500c3-1 5.500-.5 8 1.500 2.500-2 5-2.500 8-1.500V18c-3-1-5.500-.5-8 1.500C9.500 17.500 7 17 4 18z"/><path d="M12 7v12.500"/>', gear: '<path d="M4 7h9M19 7h1M4 12h2M12 12h8M4 17h7M17 17h3"/><circle cx="16" cy="7" r="2.200"/><circle cx="9" cy="12" r="2.200"/><circle cx="14" cy="17" r="2.200"/>', eye: '<path d="M2.500 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12z"/><circle cx="12" cy="12" r="2.600"/>' };
const svg = (k) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[k]}</svg>`;

class App {
  constructor() {
    this.ui = $('#ui'); this.canvas = $('#view'); this.lab = $('#labels'); this.phone = Math.min(screen.width, screen.height) < 700 || navigator.maxTouchPoints > 2 && /Mobi|Android|iPhone|iPad/.test(navigator.userAgent); this.q = { low: S.q === 'low' || (S.q === 'auto' && (/Mobi|Android|iPhone|iPad/.test(navigator.userAgent) || /Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)) };   // スマホとタブレットだけ、自動で軽い画質にする
    this.eng = new Engine(this.canvas, this.q); this.w = new World(this.eng, this.q); this.snd = new Sound(); this.snd.on = S.sound; this.scale = 1; this.rate = 0; this.vt = null; this.keys = new Set(); this.mode = 'title'; this.frames = [];
    this.resize(); addEventListener('resize', () => this.resize()); this.input(); addEventListener('pointerdown', () => this.snd.start(), { once: false, passive: true }); addEventListener('keydown', () => this.snd.start(), { once: true });
    this.boot();
  }
  async boot() {
    try { await this.w.load((p, s) => { { const k = 1 - 2 * p * .98; $('#ml').setAttribute('d', `M0-1A1 1 0 0 1 0 1A${Math.abs(k) + 1e-3} 1 0 0 ${k > 0 ? 0 : 1} 0-1Z`); }   /* 読みこみが進むほど、月が満ちていく */
      if (s) $('#loadt').textContent = s + 'を読みこみました'; }); if (S.trip) { $('#loadt').textContent = '軌道を計算しています'; await new Promise((r) => setTimeout(r, 30)); this.board(S.trip, true); } else this.title(); } catch (e) { $('#loadt').innerHTML = '読みこみに失敗しました。通信を確かめて、もう一度開いてください。<br><small>' + String(e.message || e).replace(/</g, '&lt;') + '</small>'; console.error(e); return; }
    if (S.live) import('./clouds.js').then((m) => m.liveClouds(Date.now(), 'tex/earth_day_4k.jpg')).then((r) => { if (r) { this.liveDay = r.day; this.w.earth.u.uLive.value = r.tex; this.liveOK = true; } }).catch(() => {});
    this.last = performance.now(); requestAnimationFrame((t) => this.loop(t)); setTimeout(() => $('#load').classList.add('off'), 350);
    if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
    // 通知を押して開いたときは、その場面へ。開くたびに、係が覚えている予定も合わせ直す
    navigator.serviceWorker?.addEventListener('message', (e) => this.scene(e.data?.scene)); const sc = /^#scene=(\w+)/.exec(location.hash); if (sc) { history.replaceState(null, '', location.pathname); this.scene(sc[1]); } this.nsync();
  }
  // いま表示している時刻
  now() { return this.vt ?? Date.now(); }
  resize() { const w = innerWidth, h = innerHeight, m = this.q.low ? 1.5 : 2; this.eng.resize(w, h, Math.min(devicePixelRatio || 1, m) * this.scale); const d = Math.min(2, devicePixelRatio || 1); this.lab.width = w * d; this.lab.height = h * d; this.ld = d; }

  // ============================================================
  // 毎フレームの処理
  // ============================================================
  loop(t) {
    requestAnimationFrame((x) => this.loop(x)); const raw = (t - this.last) / 1000; if (raw < .012) return; this.last = t; const d = Math.min(.1, raw); if (this.hold) return; this.tick(d); this.adapt(raw);
  }
  tick(d) {
    if (this.vt !== null) { this.vt += d * 1000 * this.rate; if (this.vt > this.m.ev.home + 10 * 60e3) this.vt = this.m.ev.home + 10 * 60e3; } this.w.rate = this.vt !== null ? this.rate : 1; const ms = this.now(); if (this.w.view === 'walk') this.walk(d);
    this.w.earth.u.uLiveOn.value = this.liveOK && Math.abs(ms - Date.now()) < 4 * DAY ? 1 : 0; this.w.update(ms, d); this.w.draw(); this.labels(); if (this.m) this.hud(ms); this.sound(ms);
  }
  // 動きが重いときは、画面の細かさを自動で少し下げる
  adapt(d) { const f = this.frames; f.push(d); if (f.length < 50) return; f.sort((a, b) => a - b); const mid = f[25]; f.length = 0; if (document.hidden || mid > .2 || this.vt !== null && this.rate > 60) return; if (mid > .040 && this.scale > .55) { this.scale = Math.max(.55, this.scale * .85); this.resize(); } else if (mid < .0185 && this.scale < 1 && (this.upT = (this.upT || 0) + 1) > 6) { this.upT = 0; this.scale = Math.min(1, this.scale * 1.1); this.resize(); } }
  sound(ms) { const w = this.w, c = w.craft, s = this.snd, a = w.alt || 0, rho = this.m && w.state?.center === 'E' ? density(Math.max(0, a)) / 1.225 : 0, v = w.state ? V.len(w.state.v) : 0; const run = this.m && w.view !== 'attract'; s.update({ view: run ? w.view : '', f1: run ? c.f1 || 0 : 0, f2: run ? c.f2 || 0 : 0, heat: run ? c.heat || 0 : 0, rho, q: Math.min(1, rho * v * v * 2.5), time: w.time, dist: w.off ? V.len(w.off) : 700, run: this.run }); }

  // ============================================================
  // 表紙と旅の計画
  // ============================================================
  title() {
    this.mode = 'title'; this.eng.settle(); this.m = null; this.w.setMission(null); this.w.setView('attract'); this.ui.className = ''; const now = Date.now(); this.draft = { siteId: this.draft?.siteId || 'tanegashima', stay: this.draft?.stay || 3, when: 'now', at: now };
    const p = el('div', 'plan'); p.innerHTML = `<div class="ttl"><h1 lang="en">Earthshine<small>Voyage to the Moon</small></h1><p>本物の時間で、月まで行って帰ってくる旅</p></div>
    <div class="sheet form" id="fm">
      <div class="f"><label for="site">出発地</label><select id="site">${SITES.map((s) => `<option value="${s.id}">${s.name}（${s.place}）</option>`).join('')}</select><small id="sn"></small></div>
      <div class="f"><span class="lb">出発する日時</span><div class="seg" id="wh"><button aria-pressed="true" data-w="now">いますぐ</button><button aria-pressed="false" data-w="day">日を選ぶ</button></div>
        <div id="dayb" hidden><div class="days" id="days" style="margin-top:10px"></div><input type="datetime-local" id="at" aria-label="出発する日時" style="margin-top:8px"><small>金色の丸は、月に着くころ基地に日が当たる出発日です。灰色の日は「月の夜」に着き、灯りと地球の光の中の滞在になります。</small></div></div>
      <div class="f"><label for="stay">月での滞在</label><select id="stay">${[2, 3, 4, 5, 6, 7].map((n) => `<option value="${n}">約${n}日</option>`).join('')}</select><small>往復の飛行に、あわせて8日ほどかかります。</small></div>
      <div class="acts"><button class="btn main" id="mk">飛行計画を作る</button><button class="btn txt" id="zk">図鑑</button></div></div>`;
    this.ui.replaceChildren(p); const site = $('#site', p), note = () => { $('#sn', p).textContent = SITES.find((s) => s.id === site.value).note; this.draft.siteId = site.value; }; site.value = this.draft.siteId; note(); site.onchange = note; $('#stay', p).value = this.draft.stay; $('#stay', p).onchange = (e) => { this.draft.stay = +e.target.value; };
    const at = $('#at', p), loc = (ms) => { const d = new Date(ms - new Date(ms).getTimezoneOffset() * 60e3); return d.toISOString().slice(0, 16); }; at.value = loc(now + HOUR); at.onchange = () => { this.draft.at = new Date(at.value).getTime(); mark(); };
    p.querySelectorAll('#wh button').forEach((b) => b.onclick = () => { this.draft.when = b.dataset.w; p.querySelectorAll('#wh button').forEach((x) => x.setAttribute('aria-pressed', x === b)); $('#dayb', p).hidden = b.dataset.w === 'now'; if (b.dataset.w === 'day') { this.draft.at = new Date(at.value).getTime(); fill(); mark(); } });
    const days = $('#days', p), mark = () => [...days.children].forEach((x) => x.setAttribute('aria-pressed', new Date(+x.dataset.t).toDateString() === new Date(this.draft.at).toDateString())); const fill = () => { if (days.children.length) return; for (let i = 0; i < 14; i++) { const t = now + i * DAY, lit = this.baseSun(t + 4.3 * DAY); const D = new Date(t), b = el('button', lit > .5 ? 'lit' : '', `<i></i>${D.getDate()}`); b.title = `${D.getMonth() + 1}月${D.getDate()}日 出発：${lit > .5 ? '明るい月面に到着' : '月の夜に到着'}`; b.setAttribute('aria-label', b.title); b.dataset.t = t; b.onclick = () => { const h = new Date(at.value); D.setHours(h.getHours(), h.getMinutes(), 0, 0); this.draft.at = Math.max(D.getTime(), Date.now() + 120e3); at.value = loc(this.draft.at); mark(); }; days.append(b); } };
    $('#zk', p).onclick = () => this.panel('zukan'); $('#mk', p).onclick = () => this.compute();
  }
  // 基地に日が当たっているか（0〜1）。山のかげも計算する
  baseSun(ms) { const M = moonMatrix(ms), s = V.norm(V.sub(sunPos(ms), moonPos(ms))), m = this.w.moon, L = [m.bE, m.bN, m.bU].map((a) => V.dot(s, M3.apply(M, a))); return this.w.terrainSun([0, 0, 30], L); }
  // 基地から地球が見えるか。月はわずかに首をふるので、日によって地球が山のかげに入る
  earthUp(ms) { const M = moonMatrix(ms), s = V.norm(V.mul(moonPos(ms), -1)), m = this.w.moon, L = [m.bE, m.bN, m.bU].map((a) => V.dot(s, M3.apply(M, a))); return this.w.terrainSun([30, -14, m.height(30, -14) + 2], L) > .5; }
  earthNote(e) { let n = 0; for (let i = 0; i < 24; i++) n += this.earthUp(e.land + (e.ascent - e.land) * i / 23) ? 1 : 0; return n === 24 ? '' : n === 0 ? '滞在中、地球は山のかげで見えない' : '滞在中、地球は山のかげに入る時間がある'; }
  async compute() {
    const f = $('#fm'), d = this.draft, launch = d.when === 'now' ? Date.now() + 120e3 : d.at; if (!(launch > Date.now() + 20e3)) return this.note(f, '出発時刻は、今より先の時刻にしてください。'); if (launch > Date.now() + 730 * DAY) return this.note(f, '出発日は2年以内にしてください。');
    const b = $('#mk'); b.disabled = true; b.textContent = '軌道を計算しています…'; await new Promise((r) => setTimeout(r, 60)); let m; try { m = buildMission({ launchMs: Math.round(launch / 1000) * 1000, siteId: d.siteId, stayDays: d.stay }); } catch (e) { console.error(e); b.disabled = false; b.textContent = '飛行計画を作る'; return this.note(f, 'この日時では道すじが見つかりませんでした。時刻を少しずらしてください。'); }
    const e = m.ev, i = m.info, lit = this.baseSun(e.land), ph = Math.round((1 + Math.cos(V.angle(V.mul(V.norm(moonPos(e.land)), 1), V.norm(sunPos(e.land))))) / 2 * 100); const tz = i.site.tz, same = i.home.id === i.site.id;
    f.innerHTML = `<h2>飛行計画</h2><dl class="rows"><div><dt>出発</dt><dd>${dt(e.launch)}<br><small>${i.site.name}・現地 ${dt(e.launch, tz)}</small></dd></div><div><dt>飛び立つ方角</dt><dd>${dirName(i.azimuth)}（${Math.round(i.azimuth)}度）</dd></div><div><dt>月へ出発</dt><dd>${dt(e.tli)}</dd></div><div><dt>月面着陸</dt><dd>${dt(e.land)}<br><small>出発から ${span(e.land - e.launch)}</small></dd></div><div><dt>着いたときの基地</dt><dd>${lit > .5 ? '日が当たっている（低い太陽）' : '月の夜（灯りと地球の光）'}<br><small>${this.earthNote(e) || `空の地球は ${ph}% 光って見える`}</small></dd></div><div><dt>月を離れる</dt><dd>${dt(e.ascent)}</dd></div><div><dt>地球へ帰還</dt><dd>${dt(e.home)}<br><small>${i.home.name}${same ? '' : '（この日程では出発地に届かないため）'}</small></dd></div><div><dt>全部で</dt><dd>${span(e.home - e.launch)}</dd></div></dl><div class="acts"><button class="btn main" id="go">この計画で出発する</button><button class="btn" id="bk">選び直す</button></div><small style="color:var(--dim)">出発すると、アプリを閉じていても旅は実際の時間で進みます。</small>`; f.scrollTop = 0;
    $('#bk', f).onclick = () => this.title(); $('#go', f).onclick = () => { if (m.launchMs < Date.now() + 5e3) return this.title(); S.trip = { launchMs: m.launchMs, siteId: m.siteId, stay: m.stayDays }; S.last = Date.now(); save(); this.board(S.trip, false, m); this.nask(); };
  }
  note(f, t) { let n = $('.er', f); if (!n) { n = el('p', 'er'); n.setAttribute('role', 'alert'); n.style.cssText = 'color:var(--warn);margin:0;font-size:14px'; f.append(n); } n.textContent = t; }

  // ============================================================
  // 旅の画面
  // ============================================================
  board(t, back, m) {
    this.m = m || buildMission({ launchMs: t.launchMs, siteId: t.siteId, stayDays: t.stay }); this.w.setMission(this.m); this.mode = 'trip'; this.vt = null; this.pi = -1; this.map = null; this.buildHud(); const n = Date.now(); this.setView(this.defaultView(n)); this.w.walker.x = 96; this.w.walker.y = -30; this.w.V.walk.yaw = -1.2;   // 船・月面車・仲間が見える場所から歩きはじめる
   
    if (back && S.last && n - S.last > 20 * 60e3 && n < this.m.ev.home) { const L0 = S.last; setTimeout(() => this.toast('おかえりなさい', this.since(L0, n)), 1500); }; if (n > this.m.ev.home && !S.trip.seen) setTimeout(() => this.finish(), 2500); S.last = n; save();
  }
  // 前に開いたときから今までに、どれだけ進み、何があったか
  since(a, b) {
    const m = this.m, t0 = Math.max(a, m.ev.launch), t1 = Math.min(b, m.ev.home); let d = 0; if (t1 > t0) for (let i = 0; i < 200; i++) d += V.len(m.geo(t0 + (t1 - t0) * (i + .5) / 200).v) * (t1 - t0) / 2e5; const ev = this.w.ph.filter((p) => p.t > a && p.t <= b).map((p) => p.name);
    return `前に開いてから ${span(b - a)} たちました。${d > 1000 ? `その間に約${Math.round(d / 1e4).toLocaleString()}万km 進みました。` : ''}${ev.length ? `あったこと：${ev.slice(-3).join('、')}` : ''}`;
  }
  defaultView(ms) { const e = this.m.ev; return ms < e.launch + 20e3 ? 'ground' : ms > e.home ? 'ext' : ms > e.land && ms < e.ascent ? 'room' : 'cabin'; }
  buildHud() {
    const u = this.ui; u.className = ''; u.replaceChildren(); this.h = {}; const H = this.h; H.hud = el('div', 'hud', '<h2></h2><p class="d"></p><p class="next num"></p>'); H.hud.setAttribute('aria-live', 'off'); H.side = el('nav', 'side'); H.side.setAttribute('aria-label', '道具'); const ic = (k, name, fn) => { const b = el('button', 'ic', svg(k) + `<span>${name}</span>`); b.setAttribute('aria-label', name); b.onclick = fn; H.side.append(b); return b; };
    ic('map', '軌道図', () => this.panel('map')); ic('list', '旅の予定', () => this.panel('plan')); H.gb = ic('gauge', '計器', () => { this.tele = !this.tele; H.tele.hidden = !this.tele; H.gb.setAttribute('aria-pressed', !!this.tele); }); H.eb = ic('sun', '明るさ', () => this.panel('light')); H.lb = ic('tag', '天体の名前', () => { S.labels = !S.labels; H.lb.setAttribute('aria-pressed', S.labels); save(); }); H.lb.setAttribute('aria-pressed', S.labels); ic('book', '図鑑', () => this.panel('zukan')); ic('gear', '設定', () => this.panel('set')); H.ob = ic('eye', '文字をかくす', () => { u.classList.add('hide'); this.hidden = true; });
    H.bot = el('div', 'bot'); H.rep = el('div', 'replay'); H.rep.hidden = true; H.mini = el('div', 'mini'); H.views = el('div', 'views'); H.bot.append(H.rep, H.mini, H.views); H.tele = el('div', 'tele num'); H.tele.hidden = !this.tele; H.toast = el('div', 'toast', '<h2></h2><p></p>'); H.toast.setAttribute('aria-live', 'polite'); u.append(H.hud, H.side, H.tele, H.bot, H.toast); this.vkey = '';
  }
  viewsFor(id, ms) { const e = this.m.ev, v = []; const ground = ms < e.meco || ms > e.home - 150e3; if (id === 'moon') v.push(['room', '部屋'], ['walk', '月面を歩く'], ['cabin', '船の窓'], ['ext', '外から']); else v.push(['cabin', '船の窓'], ['ext', '外から']); if (ground) v.push(['ground', '地上カメラ']); return v; }
  setView(v) {
    const w = this.w; if (w.view !== v) { if (v === 'ext') { w.V.ext.yaw0 = undefined; w.V.ext.pitch = .12; w.V.ext.dist = 105; } w.setView(v); } this.snd.start?.bind(this.snd); this.vkey = ''; this.evaUI(); if (v === 'walk') this.hint('walk', this.phone ? '左の丸で歩く・画面をなぞって見回す' : 'WASDで歩く・ドラッグで見回す・スペースでジャンプ'); else this.hint('look', this.phone ? '画面をなぞると見回せます。2本指で広げると望遠鏡になります' : 'ドラッグで見回す・ホイールで望遠鏡のように拡大');
  }
  hint(k, t) { if (S.hints[k] || !this.m) return; S.hints[k] = 1; save(); const h = el('div', 'hint', t); this.ui.append(h); setTimeout(() => { h.style.opacity = 0; setTimeout(() => h.remove(), 900); }, 6500); }
  evaUI() {
    this.ui.querySelectorAll('.stick,.eva,.visor').forEach((x) => x.remove()); this.ui.classList.toggle('wk', this.w.view === 'walk'); if (this.w.view !== 'walk') return; const vz = el('div', 'visor'); this.ui.prepend(vz); this.vz = vz; const ev = el('div', 'eva', '<button id="jp">ジャンプ</button><button id="tp">自分を見る</button>'); $('#jp', ev).onpointerdown = () => { this.jump = true; }; $('#jp', ev).onclick = () => { this.jump = true; }; $('#tp', ev).onclick = () => { this.w.third = !this.w.third; vz.hidden = this.w.third; }; vz.hidden = !!this.w.third; this.ui.append(ev);
    const st = el('div', 'stick', '<i></i>'), k = $('i', st); this.joy = [0, 0]; const mv = (e) => { const r = st.getBoundingClientRect(), R = r.width / 2; let x = (e.clientX - r.left - R) / R, y = (e.clientY - r.top - R) / R; const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; } this.joy = [x, -y]; k.style.transform = `translate(${x * R * .6}px,${y * R * .6}px)`; }; st.onpointerdown = (e) => { st.setPointerCapture(e.pointerId); mv(e); st.onpointermove = mv; }; st.onpointerup = st.onpointercancel = () => { st.onpointermove = null; this.joy = [0, 0]; k.style.transform = ''; }; if (this.phone || matchMedia('(pointer:coarse)').matches) this.ui.append(st);
  }
  walk(d) { const K = this.keys, j = this.joy || [0, 0], W = this.w.walker, c = this.w.V.walk; const f = clamp((K.has('w') || K.has('arrowup') ? 1 : 0) - (K.has('s') || K.has('arrowdown') ? 1 : 0) + j[1], -1, 1), s = clamp((K.has('d') || K.has('arrowright') ? 1 : 0) - (K.has('a') || K.has('arrowleft') ? 1 : 0) + j[0], -1, 1); this.run = Math.hypot(f, s) > .1; if (!this.w.base.moon) return; const yaw = c.yaw; if (this.run) W.face = Math.atan2(W.vx, W.vy); W.update(d, f, s, yaw, this.jump || K.has(' '), K.has('shift') || Math.hypot(...j) > .92, this.w.base); this.jump = false; if (W.stepped || W.land) { this.snd.step(); W.stepped = W.land = false; } }

  // ---- 文字の更新（1秒に4回） ----
  hud(ms) {
    const t = performance.now(); if (t - (this.ht || 0) < 250) return; this.ht = t; const w = this.w, H = this.h, m = this.m, ph = w.ph, p = ph[w.pi], nx = ph[w.pi + 1]; if (!p || !H) return;
    if (this.pi !== w.pi) { const first = this.pi < 0; const adv = w.pi === this.pi + 1; this.pi = w.pi; if (!first && adv) { this.toast(p.name); this.snd.chime(); } const ok = this.viewsFor(p.id, ms).map((x) => x[0]); if (!ok.includes(w.view)) this.setView(p.id === 'moon' ? 'cabin' : p.id === 'home' ? 'ext' : 'cabin'); this.vkey = ''; if (p.id === 'home' && this.vt === null && !S.trip.seen) setTimeout(() => this.finish(), 9000); if (this.pnl === 'plan') this.panel('plan', true); }
    $('h2', H.hud).textContent = p.name; $('.d', H.hud).textContent = p.desc; $('.next', H.hud).textContent = nx ? `${nx.name}まで ${span(nx.t - ms)}` : ''; const vs = this.viewsFor(p.id, ms), key = vs.map((x) => x[0]).join() + w.view + p.id + w.target;
    if (key !== this.vkey) { this.vkey = key; if (!vs.some((x) => x[0] === w.view)) this.setView(vs[0][0]); H.views.replaceChildren(...vs.map(([v, n]) => { const b = el('button', '', n); b.setAttribute('aria-pressed', w.view === v); b.onclick = () => this.setView(v); return b; })); const co = ['coast', 'near', 'back', 'leo', 'leo2', 'llo', 'llo2'].includes(p.id) && w.view === 'cabin'; H.mini.hidden = !co; if (co) { const L = [['auto', 'おまかせ'], ['earth', '地球'], ['moon', '月'], ['star', '星空']]; H.mini.innerHTML = '<em>窓を向ける</em>'; for (const [k, n] of L) { const b = el('button', '', n); b.setAttribute('aria-pressed', w.target === k); b.onclick = () => { w.target = k; this.vkey = ''; }; H.mini.append(b); } } }
    if (this.tele) { const I = w.info, s = I.s, low = s.center === 'E' && I.alt < 100, v = V.len(low ? V.sub(s.v, V.cross(V.mul(earthMatrix(ms)[2], OMEGA_E), s.r)) : s.v), e = m.ev, g = this.gload(ms, p.id); const R = [['出発からの時間', ms < e.launch ? '出発前' : span(Math.min(ms, e.home) - e.launch)], ['地球の地面から', km(Math.max(0, s.center === 'E' ? I.alt : I.dE - 6371))], ['月面から', km(p.id === 'moon' ? 0 : Math.max(0, s.center === 'M' ? I.alt - 5.15 * clamp((300 - I.alt) / 200, 0, 1) : I.dM - 1737.4))], [s.center !== 'E' ? '速さ（月に対して）' : low ? '速さ（地面に対して）' : '速さ（宇宙から見て）', '秒速' + (v < .1 ? Math.round(v * 1000) + 'm' : v.toFixed(2) + 'km')], ['体に感じる重さ', g < .005 ? '0（無重力）' : g.toFixed(2) + ' G'], ['地球との通信のおくれ', (Math.max(0, I.dE - 6371) / 299792.458).toFixed(2) + '秒']]; H.tele.innerHTML = R.map(([a, b]) => `<div><b>${a}</b><span>${b}</span></div>`).join(''); }
  }
  // 体に感じる重さ：実際の加速度から重力を引いて求める
  gload(ms, id) { if (['pad', 'home'].includes(id)) return 1; if (id === 'moon') return .165; if (['leo', 'rdv', 'fuel', 'leo2', 'coast', 'near', 'llo', 'desc0', 'llo2', 'back', 'prep', 'sep'].includes(id)) return 0; if (id === 'entry' || id === 'flop') { const q = this.w.info, sp = V.len(V.sub(q.s.v, V.cross(V.mul(earthMatrix(ms)[2], OMEGA_E), q.s.r))); return Math.min(5, .5 * density(Math.max(0, q.alt)) * (sp * 1000) ** 2 / (sp < .5 ? 220 + 260 * Math.max(0, (sp - .12) / .38) : 480) / 9.807 * (sp > 1.2 ? 1.14 : 1)); }   // 空気の濃さと速さから、受ける力を出す
    const m = this.m, a = m.state(ms - 400), b = m.state(ms + 400), c = m.state(ms); if (a.center !== b.center) return 0; const r = V.len(c.r), mu = c.center === 'E' ? 398600.44 : 4902.8; const f = V.mad(V.mul(V.sub(b.v, a.v), 1 / .8), c.r, mu / r ** 3); return Math.min(8, V.len(f) / 9.80665e-3); }
  toast(a, b) { const t = this.h?.toast; if (!t) return; $('h2', t).textContent = a; $('p', t).textContent = b || ''; t.classList.add('on'); clearTimeout(this.tt); this.tt = setTimeout(() => t.classList.remove('on'), 5200); }

  // ============================================================
  // 見直し・予行演習（表示する時刻だけを動かす。本当の旅の時刻は変わらない）
  // ============================================================
  replay(ms, view, rate = 1) { this.eng.settle(); this.vt = ms; this.rate = rate; this.pi = -1; this.w.snap = true; this.w.q0 = null; const k = this.w.ph.filter((p) => p.t <= ms).at(-1); const vs = this.viewsFor(k.id, ms).map((x) => x[0]); this.setView(view && vs.includes(view) ? view : vs.includes(this.w.view) ? this.w.view : vs[0]); this.w.setView(this.w.view); this.closePanel(); this.repUI(); }
  repUI() { const r = this.h.rep; r.hidden = this.vt === null; this.ui.classList.toggle('rep', !r.hidden); if (r.hidden) return; r.replaceChildren(el('b', '', this.vt > Date.now() ? '先に見ています' : 'もう一度見ています')); for (const [x, n] of [[0, this.phone ? '停止' : '一時停止'], [1, this.phone ? '1倍' : '実際の速さ'], [10, '10倍'], [60, '60倍'], [600, '600倍']]) { const b = el('button', '', n); b.setAttribute('aria-pressed', this.rate === x); b.onclick = () => { this.rate = x; this.repUI(); }; r.append(b); } const n = el('button', 'now', this.phone ? '戻る' : 'いまにもどる'); n.onclick = () => this.live(); r.append(n); }
  live() { this.eng.settle(); this.vt = null; this.rate = 0; this.pi = -1; this.w.snap = true; this.setView(this.defaultView(Date.now())); this.w.setView(this.w.view); this.repUI(); }

  // ============================================================
  // 右側に開く画面
  // ============================================================
  closePanel() { this.pel?.remove(); this.pel = null; this.pnl = null; this.map = null; }
  panel(k, keep) {
    if (this.pnl === k && !keep) return this.closePanel(); const top = keep ? $('.body', this.pel)?.scrollTop : 0; this.closePanel(); this.pnl = k; const names = { map: '軌道図', plan: '旅の予定', light: '明るさ', zukan: '図鑑', set: '設定' }; const p = this.pel = el('section', 'panel sheet' + (k === 'map' ? ' wide' : '')); p.setAttribute('role', 'dialog'); p.setAttribute('aria-label', names[k]); p.innerHTML = `<header><h2>${names[k]}</h2><button aria-label="閉じる">×</button></header>`; $('button', p).onclick = () => this.closePanel(); const b = el('div', 'body'); p.append(b); this.ui.append(p); this['p_' + k](b, p); if (top) b.scrollTop = top; if (!keep) $('button', p).focus({ preventScroll: true });
  }
  p_map(b, p) { b.className = 'map'; const o = this.map = new OrbitMap(b); o.set(this.m); const f = el('div', 'seg'); f.style.margin = '0 16px calc(var(--b) + 14px)'; for (const [k, n] of [['all', '全体'], ['earth', '地球のまわり'], ['moon', '月のまわり'], ['ship', 'アースシャイン']]) { const x = el('button', '', n); x.setAttribute('aria-pressed', k === 'all'); x.onclick = () => { o.focus = k; o.zoom = 1; [...f.children].forEach((y) => y.setAttribute('aria-pressed', y === x)); }; f.append(x); } p.append(f); const dr = () => { if (this.map !== o) return; o.sun = V.norm(sunPos(this.now())); o.draw(this.now()); requestAnimationFrame(dr); }; dr(); }
  p_plan(b) {
    const n = Date.now(), ph = this.w.ph, e = this.m.ev; const intro = el('p'); intro.style.cssText = 'margin:0 0 14px;color:var(--sub);font-size:13.5px'; intro.textContent = '時刻はこの端末の時刻です。過ぎた場面はもう一度見られ、先の場面は先に見られます。どちらを見ても、本当の旅の時刻は変わりません。'; const ol = el('ol', 'tl'), cur = ph.filter((p) => p.t <= n).length - 1;
    ph.forEach((p, i) => { if (!i) return; const li = el('li', i < cur ? 'done' : i === cur ? 'cur' : '', `<div><strong>${p.name}</strong><small class="num">${dt(p.t)}</small></div>`); const x = el('button', '', p.t <= n ? 'もう一度見る' : '先に見る'); x.setAttribute('aria-label', p.name + 'を' + x.textContent); const lead = { asc1: 12e3, sep: 9e3, asc2: 4e3, vert: 6e3, near: 5e3, tli: 15e3, loi: 15e3, desc: 20e3, gate: 5e3, moon: -20e3, masc: 10e3, tei: 15e3, entry: -20e3, flip: 6e3, home: -10e3, fuel: 5 * 60e3 }[p.id] || -30e3; x.onclick = () => this.replay(p.t - lead, { asc1: 'ground', flip: 'ground', moon: 'room', home: 'ext' }[p.id], 1); li.append(x); ol.append(li); }); b.append(intro, ol);
    const a = el('div', 'acts'); a.style.marginTop = '18px'; const c = el('button', 'btn', 'カレンダーに入れる'); c.onclick = () => this.ics(); a.append(c); b.append(a); setTimeout(() => $('.cur', ol)?.scrollIntoView({ block: 'center' }), 30);
  }
  // 主な出来事を、カレンダーに取りこめるファイルにする
  ics() { const f = (t) => new Date(t).toISOString().replace(/[-:]|\.\d+/g, ''); const E = this.m.ev, L = [['launch', '月旅行：出発'], ['tli', '月旅行：月へ向けて加速'], ['loi', '月旅行：月の軌道に入る'], ['pdi', '月旅行：月面へ降下・着陸'], ['ascent', '月旅行：月を離れる'], ['ei', '月旅行：大気圏突入・帰還']]; const s = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//earthshine//JA', ...L.flatMap(([k, n]) => ['BEGIN:VEVENT', `UID:${E[k]}-${k}@earthshine.local`, `DTSTAMP:${f(Date.now())}`, `DTSTART:${f(E[k])}`, `DTEND:${f(E[k] + 20 * 60e3)}`, `SUMMARY:${n}`, 'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${n}`, 'TRIGGER:-PT10M', 'END:VALARM', 'END:VEVENT']), 'END:VCALENDAR'].join('\r\n'); const a = el('a'); a.href = URL.createObjectURL(new Blob([s], { type: 'text/calendar' })); a.download = 'tsuki-ryokou.ics'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }
  p_light(b) {
    const g = this.eng; b.innerHTML = `<div class="sets"><div><div class="lb">明るさの合わせ方</div><div class="seg" id="md"></div></div><div><label class="lb" for="ev">明るさの調整 <span class="num" id="evn"></span></label><input type="range" id="ev" min="-5" max="8" step="0.25"></div><div class="art"><p>宇宙の写真に星が写っていないことが多いのは、日の当たる地球や月、船がとても明るいからです。明るいものに合わせると、星は暗すぎて見えません。</p><p>「自動」は、明るいものが窓から外れると目が慣れるように明るくなり、星が見えてきます。「星を見る」は長い時間シャッターを開けた写真と同じで、天の川まで写るかわりに、地球や月は白く光ります。</p></div></div>`;
    const md = $('#md', b), r = $('#ev', b), up = () => { $('#evn', b).textContent = (g.manualEV > 0 ? '+' : '') + g.manualEV; }; for (const [k, n] of [['auto', '自動'], ['star', '星を見る'], ['manual', '太陽に合わせる']]) { const x = el('button', '', n); x.setAttribute('aria-pressed', g.mode === k); x.onclick = () => { g.mode = k; [...md.children].forEach((y) => y.setAttribute('aria-pressed', y === x)); }; md.append(x); } r.value = g.manualEV; up(); r.oninput = () => { g.manualEV = +r.value; up(); };
  }
  p_zukan(b) { b.classList.add('art'); b.innerHTML = ZUKAN(this.m, { dt, span, liveDay: this.liveDay }); }
  p_set(b) {
    b.innerHTML = '<div class="sets"></div>'; const c = b.firstChild, seg = (label, opts, cur, fn, note) => { const d = el('div', '', `<div class="lb">${label}</div>`), s = el('div', 'seg'); for (const [k, n] of opts) { const x = el('button', '', n); x.setAttribute('aria-pressed', k === cur); x.onclick = () => { [...s.children].forEach((y) => y.setAttribute('aria-pressed', y === x)); fn(k); save(); }; s.append(x); } d.append(s); if (note) d.append(el('small', '', note)); c.append(d); };
    seg('音', [[true, '出す'], [false, '消す']], S.sound, (v) => { S.sound = this.snd.on = v; this.snd.start(); }, '宇宙では空気がないため、船の外からの視点は無音です。'); seg('画質', [['auto', '自動'], ['high', '高い'], ['low', '軽い']], S.q, (v) => { S.q = v; save(); location.reload(); }, '変えると読みこみ直します。旅は続きます。'); seg('地球の雲', [[true, '最近の実際の雲'], [false, '内蔵の雲']], S.live, (v) => { S.live = v; save(); if (!v) { this.liveOK = false; } else location.reload(); }, this.liveDay ? `いまは ${this.liveDay} の衛星写真の雲です（NASA GIBS）。` : 'NASAの公開データを読みこみます。つながらないときは内蔵の雲を使います。');
    this.nset(c);
    if (this.m) { const d = el('div', 'acts'), x = el('button', 'btn', Date.now() > this.m.ev.home ? '新しい旅へ' : 'この旅をやめる'); x.onclick = () => { if (Date.now() > this.m.ev.home) return this.reset(); this.dialog('この旅をやめますか', '最初の画面にもどり、新しい旅を計画できます。今の旅の続きには戻れません。', [['旅を続ける', null, 1], ['旅をやめる', () => this.reset()]]); }; d.append(x); c.append(d); }
  }
  // ============================================================
  // 旅の知らせ（くわしい仕組みは notify.js）
  // ============================================================
  nev() { return this.m && S.trip ? N.eventsOf(this.m.ev) : []; }
  // いまの旅の予定を係へ伝え直す。通知を使っていなければ何もしない
  async nsync() { clearTimeout(this.nt); if (!S.notify) return; try { const r = await N.sync(this.nev(), S.ep); if (r.ng) { S.notify = false; S.ep = ''; } else { S.ep = r.ep; this.nerr = false; } save(); } catch (e) { console.warn(e); this.nerr = true; this.nt = setTimeout(() => this.nsync(), 60e3); } if (this.pnl === 'set') this.panel('set', true); }
  // 通知を始める。成功したら true
  async non() {
    if (this.nbusy) return; this.nbusy = true; let r; try { r = await N.start(this.nev(), S.ep); } catch (e) { console.warn(e); r = { ng: 'net' }; } this.nbusy = false;
    if (!r.ng) { S.notify = true; S.ep = r.ep; this.nerr = false; save(); this.toast('旅の知らせを始めました', r.test >= 200 && r.test < 300 ? 'お試しの通知を送りました。数秒で届きます。' : ''); }
    else this.dialog('通知を始められませんでした', { denied: 'この端末で、Earthshineの通知が止められています。端末の「設定」の「通知」でEarthshineを選び、通知を許可してから、もう一度お試しください。', asked: '通知が許可されませんでした。使いたくなったら「設定」の「旅の知らせ」から始められます。' }[r.ng] || '通信がうまくいきませんでした。少し待って、「設定」の「旅の知らせ」からもう一度お試しください。', [['わかりました', null, 1]]);
    if (this.pnl === 'set') this.panel('set', true); return !r.ng;
  }
  async noff() { if (this.nbusy) return; this.nbusy = true; try { await N.stop(S.ep); S.notify = false; S.ep = ''; save(); } catch (e) { console.warn(e); this.dialog('通知を止められませんでした', '通信がうまくいきませんでした。電波の良い所で、もう一度お試しください。', [['わかりました', null, 1]]); } this.nbusy = false; if (this.pnl === 'set') this.panel('set', true); }
  // 出発したときに、通知を使うか聞く。使っている人には聞かずに予定だけ伝える
  nask() { if (S.notify) return this.nsync(); if (N.support() !== 'ok' || Notification.permission === 'denied') return; this.dialog('大事な場面を知らせますか', 'アプリを閉じていても、月面着陸などの少し前に通知が届きます。通知の宛先と場面の時刻だけを、知らせを送る係へ預けます。', [['知らせを受け取る', () => this.non(), 1], ['あとで', null]]); }
  // 知らせの場面を開く。始まって5分以内なら今の様子を、過ぎていれば見直しを出す
  scene(k) { const id = N.PHASE_OF[k], p = id && this.m && this.w.ph.find((x) => x.id === id); if (!p) return; const n = Date.now(); if (n - p.t > 5 * 60e3 && n - p.t < 20 * DAY) this.replay(p.t - 15e3, { launch: 'ground' }[k], 1); else if (this.vt !== null) this.live(); else this.closePanel(); }
  nset(c) {
    const d = el('div', '', '<div class="lb">旅の知らせ（通知）</div>'), sp = N.support(), t = (x) => d.append(el('small', '', x));
    if (sp === 'ok') {
      const s = el('div', 'seg'); for (const [on, n] of [[true, '受け取る'], [false, '受け取らない']]) { const x = el('button', '', n); x.setAttribute('aria-pressed', S.notify === on); x.onclick = () => { if (on) this.non(); else if (S.notify) this.noff(); }; s.append(x); } d.append(s);
      t(this.nerr ? '知らせを送る係につながりません。1分ごとにつなぎ直しています。' : S.notify ? '打上げ、月へ出発、月の軌道、月面着陸、月を離れる、帰還の少し前に届きます。「受け取る」をもう一度押すと、お試しの通知が届きます。' : 'アプリを閉じていても、月面着陸などの少し前に通知が届きます。使うときだけ、通知の宛先と場面の時刻を、知らせを送る係へ預けます。やめるか旅が終わると消えます。');
    } else t(sp === 'home' ? 'iPhoneやiPadでは、共有ボタンから「ホーム画面に追加」し、そのアイコンから開くと使えます（iOS 16.4以降）。旅の記録は別になるので、アイコンから開いて出発してください。' : 'この開き方では通知を使えません。「旅の予定」の「カレンダーに入れる」で、予定としてお知らせできます。');
    c.append(d);
  }
  reset() { S.trip = null; save(); if (S.notify) { this.m = null; this.nsync(); } this.vt = null; this.closePanel(); this.title(); }
  dialog(t, p, bs) { const d = el('div', 'dlg', `<div class="sheet" role="alertdialog" aria-label="${t}"><h2>${t}</h2><div>${p.startsWith('<') ? p : `<p>${p}</p>`}</div><div class="acts"></div></div>`); for (const [n, f, m] of bs) { const b = el('button', 'btn' + (m ? ' main' : ''), n); b.onclick = () => { d.remove(); f?.(); }; $('.acts', d).append(b); } this.ui.append(d); $('.acts button', d).focus(); }
  finish() { if (!this.m || $('.dlg')) return; S.trip.seen = 1; save(); const e = this.m.ev, i = this.m.info; this.dialog('おかえりなさい', `<dl class="rows"><div><dt>旅の長さ</dt><dd>${span(e.home - e.launch)}</dd></div><div><dt>月にいた時間</dt><dd>${span(e.ascent - e.land)}</dd></div><div><dt>いちばん速かったとき</dt><dd>秒速 ${i.vEI.toFixed(2)}km</dd></div><div><dt>突入で感じた重さ</dt><dd>最大 ${i.entry.peakG.toFixed(1)}G</dd></div><div><dt>月面を歩いた距離</dt><dd>${Math.round(this.w.walker.dist)}m</dd></div></dl><p style="margin-top:14px">旅の場面は「旅の予定」からいつでも見直せます。</p>`, [['景色を見る', null, 1], ['新しい旅へ', () => this.reset()]]); }

  // ============================================================
  // 見回す・拡大する操作
  // ============================================================
  input() {
    const c = this.canvas, P = new Map(); let pd = 0, moved = 0; c.addEventListener('pointerdown', (e) => { if (this.hidden) { this.ui.classList.remove('hide'); this.hidden = false; } c.setPointerCapture(e.pointerId); P.set(e.pointerId, [e.clientX, e.clientY]); pd = 0; moved = 0; });
    c.addEventListener('pointermove', (e) => { const o = P.get(e.pointerId); if (!o) return; const dx = e.clientX - o[0], dy = e.clientY - o[1]; P.set(e.pointerId, [e.clientX, e.clientY]); moved += Math.abs(dx) + Math.abs(dy); const w = this.w, v = w.V[w.view]; if (P.size === 1) { const ext = w.view === 'ext', k = ext ? .0055 : w.cam.fov * Math.PI / 180 / innerHeight; v.yaw -= dx * k * (ext ? 1 : 1); v.pitch += dy * k; this.lim(v, w.view); } else if (P.size === 2) { const a = [...P.values()], d = Math.hypot(a[0][0] - a[1][0], a[0][1] - a[1][1]); if (pd) this.zoom(pd / d); pd = d; } });
    const up = (e) => { P.delete(e.pointerId); pd = 0; }; c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up); c.addEventListener('wheel', (e) => { e.preventDefault(); this.zoom(Math.exp(e.deltaY * .0011)); }, { passive: false }); c.addEventListener('dblclick', () => { const v = this.w.V[this.w.view]; v.fov = { cabin: 62, walk: 65, room: 62, ext: 45, ground: 40, attract: 45 }[this.w.view]; });
    addEventListener('keydown', (e) => { if (/INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return; const k = e.key.toLowerCase(); if (k === 'escape') { if (this.hidden) { this.ui.classList.remove('hide'); this.hidden = false; } else this.closePanel(); return; } this.keys.add(k); if (this.w.view === 'walk' && (k === ' ' || k.startsWith('arrow'))) { e.preventDefault(); return; } const v = this.w.V[this.w.view], s = v.fov / 62 * .08; if (this.mode === 'trip' && !/BUTTON/.test(e.target.tagName)) { if (k === 'arrowleft') v.yaw -= s; if (k === 'arrowright') v.yaw += s; if (k === 'arrowup') v.pitch += s; if (k === 'arrowdown') v.pitch -= s; if (k === '+' || k === ';') this.zoom(.85); if (k === '-') this.zoom(1.18); this.lim(v, this.w.view); } }); addEventListener('keyup', (e) => this.keys.delete(e.key.toLowerCase())); addEventListener('blur', () => this.keys.clear());
    document.addEventListener('visibilitychange', () => { if (document.hidden) { if (S.trip) { S.last = Date.now(); save(); } this.snd.x?.suspend(); } else { this.last = performance.now(); this.snd.x?.resume(); if (this.m && S.trip && this.vt === null && Date.now() - S.last > 20 * 60e3) { const n = Date.now(); this.toast('おかえりなさい', this.since(S.last, n)); S.last = n; save(); this.w.snap = true; } } });
  }
  lim(v, view) { if (view === 'cabin') { v.yaw = clamp(v.yaw, -1.5, 1.5); v.pitch = clamp(v.pitch, -.9, .9); } else if (view === 'room') { v.yaw = clamp(v.yaw, -1.7, 1.7); v.pitch = clamp(v.pitch, -.9, .8); } else if (view === 'ground') { v.yaw = clamp(v.yaw, -.6, .6); v.pitch = clamp(v.pitch, -.4, .6); } else if (view === 'attract') { v.yaw = clamp(v.yaw, -1, 1); v.pitch = clamp(v.pitch, -1, 1); } else v.pitch = clamp(v.pitch, -1.45, 1.45); }
  zoom(k) { const w = this.w, v = w.V[w.view]; if (w.view === 'ext') { v.dist = clamp(v.dist * k, 32, 1500); return; } v.fov = clamp(v.fov * k, .6, w.view === 'ground' ? 60 : 78); }

  // ============================================================
  // 天体の名前
  // ============================================================
  labels() {
    const g = this.lab.getContext('2d'), d = this.ld, W = innerWidth, Hh = innerHeight; g.setTransform(d, 0, 0, d, 0, 0); if (this.lbOn) g.clearRect(0, 0, W, Hh); this.lbOn = false; if (!S.labels || this.mode !== 'trip' || this.hidden) return; this.lbOn = true; const w = this.w, c = V.mul(w.camE, 1); g.font = '13px "Hiragino Sans","Yu Gothic UI",sans-serif'; g.textBaseline = 'middle'; g.shadowColor = '#000'; g.shadowBlur = 4;
    const put = (dir, name, ang, col) => { const p = w.project(dir); if (!p || p[0] < 0 || p[0] > 1 || p[1] < 0 || p[1] > 1) return; if (!this.clear(dir)) return; const x = p[0] * W, y = p[1] * Hh, r = Math.max(6, ang / (w.cam.fov * Math.PI / 180) * Hh + 4); if (r > Hh * .6) return; g.strokeStyle = col; g.fillStyle = col; g.lineWidth = 1; g.beginPath(); g.arc(x, y, Math.min(r, 200), 0, 7); g.stroke(); g.fillText(name, x + Math.min(r, 200) * .71 + 6, y + Math.min(r, 200) * .71 + 6); };
    const dE = V.len(c), M = moonPos(w.ms), cm = V.sub(M, c), dM = V.len(cm); const inM = w.state?.center === 'M'; if (dE > 9000) put(V.norm(V.mul(c, -1)), '地球', Math.asin(6371 / dE), '#a9cdf5'); if (dM > 2400) put(V.norm(cm), '月', Math.asin(1737 / dM), '#eee6d2'); put(w.sunD, '太陽', .00465, '#ffd98a'); if (w.sky.dirs) for (const k in w.sky.dirs) if (w.cam.fov < 25 || (k !== 'Neptune' && k !== 'Uranus')) put(w.sky.dirs[k], PLANET_JP[k], 0, '#e6c88f'); if (this.stars) for (const s of this.stars) { if (this.eng.exp < 2500 && w.cam.fov > 20) break; if (s[4] > (w.cam.fov < 25 ? 3 : 1.9)) continue; put([s[1], s[2], s[3]], s[0], 0, '#a9b0bbcc'); } else if (!this.stl) { this.stl = 1; fetch('tex/star_names.json').then((r) => r.json()).then((j) => { this.stars = j; }).catch(() => {}); }
  }
  // 地球・月・壁・船のうしろにある天体の名前は出さない
  clear(dir) { const w = this.w;
    // 月面では、山や地平線のうしろにある天体も名前を出さない（計算が重いので0.6秒ごとに確かめる）
    if ((w.view === 'walk' || w.view === 'room' || w.view === 'ext' && w.state?.center === 'M' && w.alt < 8) && w.base.E && w.base.root.visible) { const B = w.base, t = performance.now(), K = dir.map((x) => x.toFixed(2)).join(); this.occ ??= new Map(); if (this.occ.size > 300) this.occ.clear(); let o = this.occ.get(K); if (!o || t - o[0] > 600) { const L = [B.E, B.N, B.U].map((a) => V.dot(dir, a)), W = w.walker, p = w.view === 'walk' ? [W.x, W.y, W.z + 2] : [0, 0, 12]; o = [t, w.terrainSun(p, L)]; this.occ.set(K, o); } if (o[1] < .5) return false; }
    const hid = (c, r) => { const l = V.len(c), a = Math.asin(Math.min(1, r / l)), s = V.angle(c, dir); return s < a * .985 && s > 1e-3; }; if (hid(V.mul(w.camE, -1), 6371) || hid(V.mul(w.camM, -1), 1736)) return false; if (w.view === 'cabin' || w.view === 'room') { const q = w.view === 'cabin' ? w.qc : null; let f; if (q) { const v = new w.sun.position.constructor(...dir).applyQuaternion(q.clone().invert()); f = [v.x, -v.z, v.y]; if (f[1] <= 0) return false; const e = [clamp(w.V.cabin.yaw, -1.2, 1.2) * -.25, .18, 1.45], t = (1.42 + .1 + .18) / f[1], x = e[0] + f[0] * t, z = e[2] + f[2] * t; return Math.abs(z - 1.52) < .64 && (Math.abs(x) < .84 || (Math.abs(Math.abs(x) - 2.02) < .72)); } const B = w.base, n = V.dot(dir, B.N); if (n <= 0) return false; const x = V.dot(dir, B.E) / n * 4.7, z = V.dot(dir, B.U) / n * 4.7; return Math.abs(x) < 3 && z > -.5 && z < 1.3; } return true; }
}
window.app = new App();
