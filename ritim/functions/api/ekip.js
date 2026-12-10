import { json } from '../../lib/http.js';

// Ekip ve bölgeler (Site Asistan › Sahalar › Ekip): bölge ve iş kalemi dağılımı, yıllara göre sorumlu.
// Ortak kayıt: oturum açan herkes okur; ilk kaydeden yönetici olur, yalnız o (ve doc.eds'teki kullanıcılar) değiştirir.
// udocs (owner '~ekip' — kullanıcı adında ~ olamaz, col 'ekip'): id 'doc' → { doc, rev, owner, by, name, at } · id 'hist' → son 30 sürüm [{ at, by, name, doc }]
// GET → { doc, rev, owner, canEdit, me, hist: [{ at, name }] } · GET ?at=<zaman> → { doc } (geçmiş sürüm)
// POST { doc, rev } → kaydeder (rev eşleşmezse 409 ve güncel kayıt döner)
const OWN = '~ekip', MAXB = 90000;
async function get(env, id) {
  const r = await env.DB.prepare("SELECT data FROM udocs WHERE owner = ? AND col = 'ekip' AND id = ?").bind(OWN, id).first();
  try { return r && r.data ? JSON.parse(r.data) : null; } catch (_) { return null; }
}
const put = (env, id, v) => env.DB.prepare("INSERT INTO udocs (owner, col, id, data, rev) VALUES (?, 'ekip', ?, ?, ?) ON CONFLICT (owner, col, id) DO UPDATE SET data = excluded.data, rev = excluded.rev")
  .bind(OWN, id, JSON.stringify(v), Date.now());
const str = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const ID = /^[a-z0-9]{1,16}$/, YR = /^20\d{2}$/;
function clean(d) {
  if (!d || typeof d !== 'object') return null;
  const yrs = [...new Set((Array.isArray(d.yrs) ? d.yrs : []).map(String).filter(y => YR.test(y)))].sort().slice(-12);
  if (!yrs.length) return null;
  const ppl = (Array.isArray(d.ppl) ? d.ppl : []).slice(0, 80).map(p => ({ i: str(p && p.i, 16), a: str(p && p.a, 60) })).filter(p => ID.test(p.i) && p.a);
  const P = new Set(ppl.map(p => p.i));
  const sMap = (s, multi) => { const o = {}; for (const y of yrs) { const v = s && s[y]; if (multi) { const a = (Array.isArray(v) ? v : []).filter(x => P.has(x)).slice(0, 6); if (a.length) o[y] = a; } else if (P.has(v)) o[y] = v; } return o; };
  const rg = (Array.isArray(d.rg) ? d.rg : []).slice(0, 300).map(r => ({ i: str(r && r.i, 16), a: str(r && r.a, 60), n: Math.max(0, Math.min(1e6, Math.round(+(r && r.n) || 0))), g: r && r.g === 'd' ? 'd' : 'a', s: sMap(r && r.s) })).filter(r => ID.test(r.i) && r.a);
  // sa-v656: rapor kalemi yıla bağlı — td teslim, yd {yıl:{f,td,nt}} o yıldan itibaren geçerli ayrıntı, y0 başladığı yıl, x kaldırıldığı yıl
  const yd = v => { const o = {}; if (v && typeof v === 'object') for (const y of Object.keys(v).filter(z => YR.test(z)).sort().slice(-12)) { const e = v[y] || {}; o[y] = { f: str(e.f, 60), td: str(e.td, 60), nt: str(e.nt, 120) }; } return o; };
  const it = (Array.isArray(d.it) ? d.it : []).slice(0, 200).map(r => { const o = { i: str(r && r.i, 16), a: str(r && r.a, 100), f: str(r && r.f, 60), nt: str(r && r.nt, 120), s: sMap(r && r.s, true) };
    const td = str(r && r.td, 60), y2 = yd(r && r.yd); if (td) o.td = td; if (Object.keys(y2).length) o.yd = y2;
    if (r && YR.test(String(r.y0))) o.y0 = String(r.y0); if (r && YR.test(String(r.x))) o.x = String(r.x); return o; }).filter(r => ID.test(r.i) && r.a);
  const eds = (Array.isArray(d.eds) ? d.eds : []).map(x => str(x, 60)).filter(Boolean).slice(0, 10);
  const pl = cleanPlan(d.pl, P), o = { v: 1, yrs, ppl, rg, it, eds };
  if (pl) o.pl = pl;
  return o;
}
// Bölge planı (sa-v641): birimler (il / ilçe, saha sayısı, planlama bölgesi sorumlusu CP) + iki ayrı eşleşme:
// k = saha sorumluluğu (birim → KS), r = rapor dağılımı (birim → KS); ap = yürürlüğe alındığı yıl ve zaman; t = son değişiklik
function cleanPlan(p, P) {
  if (!p || typeof p !== 'object' || !Array.isArray(p.u)) return null;
  const u = p.u.slice(0, 200).map(x => ({ i: str(x && x.i, 16), a: str(x && x.a, 60), n: Math.max(0, Math.min(1e6, Math.round(+(x && x.n) || 0))), cp: str(x && x.cp, 60), g: x && x.g === 'd' ? 'd' : 'a' })).filter(x => ID.test(x.i) && x.a);
  const U = new Set(u.map(x => x.i)), map = m => { const o = {}; if (m && typeof m === 'object') for (const k of Object.keys(m)) if (U.has(k) && P.has(m[k])) o[k] = m[k]; return o; };
  const ap = p.ap && YR.test(String(p.ap.y)) ? { y: String(p.ap.y), at: Math.max(0, Math.round(+p.ap.at || 0)) } : null;
  const o = { u, k: map(p.k), r: map(p.r), t: Math.max(0, Math.round(+p.t || 0)) };
  if (YR.test(String(p.y))) o.y = String(p.y); // plan yılı (ör. 2027)
  if (ap) o.ap = ap;
  // sa-v656: plan yılının rapor kalemleri (sıklık, teslim, sorumlular; x kaldırılacak, nw yeni), ti son değişiklik, ai yürürlüğe alındığı yıl ve zaman
  if (Array.isArray(p.it)) o.it = p.it.slice(0, 200).map(x => { const r = { i: str(x && x.i, 16), a: str(x && x.a, 100), f: str(x && x.f, 60), td: str(x && x.td, 60), nt: str(x && x.nt, 120), s: (Array.isArray(x && x.s) ? x.s : []).filter(z => P.has(z)).slice(0, 6) };
    if (x && x.x) r.x = 1; if (x && x.nw) r.nw = 1; return r; }).filter(x => ID.test(x.i) && x.a);
  if (+p.ti) o.ti = Math.max(0, Math.round(+p.ti));
  if (p.ai && YR.test(String(p.ai.y))) o.ai = { y: String(p.ai.y), at: Math.max(0, Math.round(+p.ai.at || 0)) };
  // sa-v645: taslak kopyaları (en çok 8) — ad, zaman, sorumluluk ve rapor eşlemesi
  if (Array.isArray(p.v)) o.v = p.v.slice(-8).map(v => ({ n: str(v && v.n, 40) || 'Taslak', at: Math.max(0, Math.round(+(v && v.at) || 0)), k: map(v && v.k), r: map(v && v.r) })).filter(v => v.at);
  return o;
}
export async function onRequestGet({ request, env, data }) {
  const me = data.user.username, at = +new URL(request.url).searchParams.get('at');
  if (at) { const h = (await get(env, 'hist')) || []; const x = h.find(v => v.at === at); return x ? json({ doc: x.doc }) : json({ error: 'Sürüm bulunamadı.' }, 404); }
  const cur = await get(env, 'doc'), h = (await get(env, 'hist')) || [];
  const canEdit = !cur || !cur.owner || cur.owner === me || (cur.doc && (cur.doc.eds || []).includes(me));
  return json({ doc: cur ? cur.doc : null, rev: cur ? cur.rev : 0, owner: cur ? cur.ownerName || cur.owner : '', canEdit, me: { username: me, name: data.user.name || '' },
    by: cur ? cur.name || cur.by : '', at: cur ? cur.at : 0, hist: h.slice().reverse().map(v => ({ at: v.at, name: v.name || v.by })) });
}
export async function onRequestPost({ request, env, data }) {
  const u = data.user, raw = await request.text();
  if (raw.length > MAXB) return json({ error: 'Kayıt çok büyük.' }, 413);
  let b; try { b = JSON.parse(raw); } catch (_) { return json({ error: 'Geçersiz istek.' }, 400); }
  const cur = await get(env, 'doc');
  if (cur && cur.owner && cur.owner !== u.username && !((cur.doc && cur.doc.eds) || []).includes(u.username)) return json({ error: 'Bu tabloyu yalnız ' + (cur.ownerName || cur.owner) + ' düzenleyebilir.' }, 403);
  if (cur && +b.rev !== cur.rev) return json({ error: 'Tablo bu arada değişti; güncel hâli yüklendi.', doc: cur.doc, rev: cur.rev }, 409);
  const doc = clean(b.doc); if (!doc) return json({ error: 'Tabloda yıl yok.' }, 400);
  const now = Date.now(), rev = (cur ? cur.rev : 0) + 1;
  const owner = cur && cur.owner ? cur.owner : u.username, ownerName = cur && cur.owner ? cur.ownerName : (u.name || u.username);
  const h = (await get(env, 'hist')) || []; h.push({ at: now, by: u.username, name: u.name || u.username, doc }); while (h.length > 30) h.shift();
  await env.DB.batch([put(env, 'doc', { doc, rev, owner, ownerName, by: u.username, name: u.name || u.username, at: now }), put(env, 'hist', h)]);
  return json({ doc, rev, owner: ownerName, canEdit: true, by: u.name || u.username, at: now, hist: h.slice().reverse().map(v => ({ at: v.at, name: v.name || v.by })) });
}
