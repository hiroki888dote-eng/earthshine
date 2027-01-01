// ============================================================
// notify.js … 「旅の知らせ」（アプリを閉じていても届く通知）の申し込みと取り消し
//   閉じているアプリは自分で通知を出せないので、時刻が来たら送ってくれる係（moon-trip/push）に頼む
//   係へ送るのは、通知の宛先と、場面の種類・時刻だけ。通知を使わなければ何も送らない
// ============================================================
const API = 'https://earthshine-notify.ai-web-manabi.workers.dev', MIN = 60e3;

// 旅の予定から、知らせる時刻の一覧を作る。読みこみの時間を考えて、場面の1分前に知らせる
export const eventsOf = (e) => [['launch', e.launch - MIN], ['tli', e.tli - MIN], ['loi', e.loi - MIN], ['pdi10', e.pdi - 10 * MIN], ['pdi', e.pdi - MIN], ['ascent', e.ascent - MIN], ['ei', e.ei - MIN]].map(([k, t]) => ({ k, t: Math.round(t) })).filter((x) => x.t > Date.now());
// 知らせの種類 → 「旅の予定」の場面の名前
export const PHASE_OF = { launch: 'asc1', tli: 'tli', loi: 'loi', pdi10: 'desc', pdi: 'desc', ascent: 'masc', ei: 'entry' };

// いまの端末で通知が使えるか。'ok' / 'home'（iPhoneはホーム画面に追加が必要） / 'no'
export function support() {
  if (location.protocol === 'https:' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window) return 'ok';
  const ios = /iPhone|iPad/.test(navigator.userAgent) || /Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1, alone = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  return ios && !alone && location.protocol === 'https:' ? 'home' : 'no';
}
async function call(path, body) { const r = await fetch(API + path, { ...(body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout?.(15000) }); if (!r.ok) throw new Error('係の返事 ' + r.status); return r.json(); }
const limit = (p, ms) => Promise.race([p, new Promise((_, ng) => setTimeout(() => ng(new Error('時間切れ')), ms))]);
async function current() { const g = await limit(navigator.serviceWorker.ready, 15000); return [g, await g.pushManager.getSubscription()]; }

// 通知を始める。ボタンを押した直後に呼ぶこと（端末の決まりで、許可の質問は押したときしか出せない）
export async function start(ev, old, test = true) {
  const p = await Notification.requestPermission(); if (p !== 'granted') return { ng: p === 'denied' ? 'denied' : 'asked' };
  let [g, s] = await current(); if (!s) { const { key } = await call('/key'), k = Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)); s = await limit(g.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: k }), 20000); }
  return sync(ev, old, test, s);
}
// 予定を係へ伝え直す。宛先が前と変わっていたら、古い宛先は消してもらう
export async function sync(ev, old, test = false, s) {
  s ??= (await current())[1]; if (!s || Notification.permission !== 'granted') return { ng: 'lost' };
  const r = await call('/set', { sub: s.toJSON(), events: ev, test }); if (old && old !== s.endpoint) await call('/del', { endpoint: old }).catch(() => {});
  return { ep: s.endpoint, test: r.test };
}
// 通知をやめる。係が預かっている物も消す
export async function stop(old) { const s = (await current())[1], ep = s?.endpoint || old; if (ep) await call('/del', { endpoint: ep }); await s?.unsubscribe(); }
