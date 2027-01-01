// ============================================================
// clouds.js … 実際の最近の雲を、NASAの公開サービス（GIBS）から取ってくる
//   2つの衛星写真の「暗いほう」を使い、海の照り返しを雲と間違えないようにする。
//   つながらないときは、アプリに入っている雲の地図をそのまま使う
// ============================================================
import * as THREE from 'three';
const W = 2048, H = 1024;
const img = (u) => new Promise((ok, ng) => { const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => ok(i); i.onerror = ng; i.src = u; });
export async function liveClouds(now, dayTexUrl) {
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H; const g = cv.getContext('2d', { willReadFrequently: true }); const px = (i) => { g.drawImage(i, 0, 0, W, H); return g.getImageData(0, 0, W, H).data; };
  const base = px(await img(dayTexUrl));
  for (let back = 1; back < 5; back++) {
    const day = new Date(now - back * 864e5).toISOString().slice(0, 10); const u = (s) => `https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?SERVICE=WMS&REQUEST=GetMap&VERSION=1.1.1&LAYERS=VIIRS_${s}_CorrectedReflectance_TrueColor&STYLES=&FORMAT=image/jpeg&SRS=EPSG:4326&BBOX=-180,-90,180,90&WIDTH=${W}&HEIGHT=${H}&TIME=${day}`;
    try {
      const r = (await Promise.allSettled([img(u('NOAA20')), img(u('NOAA21'))])).filter((x) => x.status === 'fulfilled').map((x) => px(x.value)); if (!r.length) continue; let empty = 0; for (let i = 0; i < W * H * 4; i += 4001 * 4) if (r[0][i] + r[0][i + 1] < 6) empty++; if (empty > W * H / 4001 * .3) continue;
      const out = g.createImageData(W, H), o = out.data; for (let i = 0; i < W * H; i++) { const k = i * 4; let v = 1; let ok = false; for (const d of r) { const R = d[k], G = d[k + 1], B = d[k + 2]; if (R + G + B < 8) continue; ok = true; const mn = Math.min(R, G, B) / 255, b0 = Math.min(base[k], base[k + 1], base[k + 2]) / 255; v = Math.min(v, Math.max(0, Math.min(1, (mn - b0 * .85 - .13) / (.80 - b0 * .55)))); } const y = Math.floor(i / W), lat = 90 - y / H * 180; if (!ok) v = -1; else if (Math.abs(lat) > 66 && b0ice(base, k)) v *= .5; o[k] = v < 0 ? 0 : Math.round(v ** .85 * 255); o[k + 1] = v < 0 ? 0 : 255; o[k + 3] = 255; }
      // 極夜などで写っていない所は、となりの緯度の値で弱くうめる
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const k = (y * W + x) * 4; if (!o[k + 1]) { const yy = y < H / 2 ? Math.min(H - 1, y + 40) : Math.max(0, y - 40); const q = (yy * W + (x + 97) % W) * 4; o[k] = o[q + 1] ? o[q] * .8 : 70; } }
      g.putImageData(out, 0, 0); const c2 = document.createElement('canvas'); c2.width = W; c2.height = H; c2.getContext('2d').drawImage(cv, 0, 0); const t = new THREE.CanvasTexture(c2); t.colorSpace = THREE.NoColorSpace; t.wrapS = THREE.RepeatWrapping; t.anisotropy = 8; return { tex: t, day };
    } catch { /* 次の日付を試す */ }
  }
  return null;
}
const b0ice = (b, k) => Math.min(b[k], b[k + 1], b[k + 2]) > 150;
