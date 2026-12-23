import { json } from '../../lib/http.js';

// Kişisel iş takibi (Site Asistan › Kira › İşlerim): yalnız yönetici hesabı; kayıtlar hesaba özel, başka kullanıcıya hiç dönmez.
// udocs (owner, col 'isler', id 'liste') içinde tek belge: { v, at, file, rows: { <Kayıt No>: { t, k, ad, il, ic, b, d, ay, s, dt, m, kn, ie, ks, e, x } } }
//   d: son tarih (YYYY-AA-GG ya da boş) · ay: YYYY-AA | 'gecmis' | 'yok' · s: b | d | t (Bekliyor, Devam Ediyor, Tamamlandı) · dt: detay
//   e: uygulamada değiştirildiği an (0 = dosyadaki gibi) · x: Kira'dan bilerek ayrı tutulan durum
// GET → { v, at, file, rows } · POST { op: 'set', i, s, dt, x } → tek kayıt · POST { op: 'put', v, file, rows } → yüklenen kayıtları ekler/günceller (hiçbirini silmez)
const I_RE = /^[YT]-[A-Za-z0-9._-]{1,40}$/, D_RE = /^(20\d{2}-[01]\d-[0-3]\d)?$/, AY_RE = /^(20\d{2}-[01]\d|gecmis|yok)$/, S = new Set(['b', 'd', 't']);
const T = { k: 20, ad: 120, il: 40, ic: 60, b: 40, m: 60, kn: 40, ie: 40, ks: 80 };
const MAX = 1500;
const allowed = async (env, u) => (!!env.OWNER_USER && u === env.OWNER_USER) || !!(await env.DB.prepare("SELECT 1 FROM members WHERE username = ? AND rol = 'admin' AND active = 1").bind(u).first());
const txt = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b-\u001f]/g, ' ').trim().slice(0, n);
async function load(env, owner) {
  const r = await env.DB.prepare("SELECT data FROM udocs WHERE owner = ? AND col = 'isler' AND id = 'liste'").bind(owner).first();
  try { const j = r && r.data ? JSON.parse(r.data) : null; return j && j.rows ? j : { v: 0, at: 0, file: '', rows: {} }; } catch (_) { return { v: 0, at: 0, file: '', rows: {} }; }
}
async function store(env, owner, doc) {
  const s = JSON.stringify(doc); if (s.length > 900000) return false;
  await env.DB.prepare("INSERT INTO udocs (owner, col, id, data, rev) VALUES (?, 'isler', 'liste', ?, ?) ON CONFLICT (owner, col, id) DO UPDATE SET data = excluded.data, rev = excluded.rev").bind(owner, s, Date.now()).run();
  return true;
}
export async function onRequestGet({ env, data }) {
  if (!await allowed(env, data.user.username)) return json({ error: 'Yetkin yok.' }, 403);
  return json(await load(env, data.user.username));
}
export async function onRequestPost({ request, env, data }) {
  const owner = data.user.username;
  if (!await allowed(env, owner)) return json({ error: 'Yetkin yok.' }, 403);
  let b; try { b = await request.json(); } catch (_) { return json({ error: 'Geçersiz istek.' }, 400); }
  const doc = await load(env, owner), now = Date.now();
  if (b.op === 'set') {
    const r = I_RE.test(String(b.i)) && Object.hasOwn(doc.rows, b.i) ? doc.rows[b.i] : null; if (!r) return json({ error: 'Kayıt bulunamadı.' }, 404);
    if (b.s != null) { if (!S.has(b.s)) return json({ error: 'Geçersiz durum.' }, 400); r.s = b.s; }
    if (b.dt != null) r.dt = txt(b.dt, 1000);
    if (b.x != null) { if (b.x) r.x = 1; else delete r.x; }
    r.e = now; doc.v = (doc.v || 0) + 1;
    await store(env, owner, doc); return json({ v: doc.v, i: b.i, row: r });
  }
  if (b.op === 'put') {
    if ((+b.v || 0) !== (doc.v || 0)) return json({ error: 'Liste bu arada başka cihazda değişti. Dosyayı yeniden seçin.', eski: true }, 409);
    const L = Array.isArray(b.rows) ? b.rows : []; if (!L.length || L.length > MAX) return json({ error: 'Kayıt sayısı uygun değil.' }, 400);
    for (const x of L) {
      const i = String((x && x.i) || ''); if (!I_RE.test(i) || !D_RE.test(x.d || '') || !AY_RE.test(x.ay || '') || !S.has(x.s) || !/^[YT]$/.test(x.t || '')) return json({ error: 'Geçersiz kayıt: ' + i.slice(0, 44) }, 400);
      const o = { t: x.t, d: x.d || '', ay: x.ay, s: x.s, dt: txt(x.dt, 1000), e: x.e ? now : 0 }; for (const k in T) o[k] = txt(x[k], T[k]); if (x.x) o.x = 1;
      doc.rows[i] = o;
    }
    if (Object.keys(doc.rows).length > MAX) return json({ error: 'En çok ' + MAX + ' kayıt tutulur.' }, 400);
    doc.v = (doc.v || 0) + 1; doc.at = now; doc.file = txt(b.file, 120);
    if (!await store(env, owner, doc)) return json({ error: 'Liste çok büyük.' }, 413);
    return json(doc);
  }
  return json({ error: 'Geçersiz işlem.' }, 400);
}
