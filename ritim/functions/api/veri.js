import { json } from '../../lib/http.js';
import { ensureMembers } from '../../lib/members.js';
import { KINDS, MAX_JSON, MAX_RAW, ensureVeri, isOwner, gzText, unGzText, gunzip, putParts, getParts, validate, stats, index, diff, delta, activeOf, newId, logAct, prune } from '../../lib/veri.js';

// Site Asistan · Aylık veri yükleme (sa-v589)
//   POST /api/admin/upload        (sahip) gövde: JSON ya da x-sa-gz:1 ile gzip JSON → taslak sürüm + doğrulama özeti
//   PUT  /api/admin/upload/raw?id= (sahip) gövde: ham .xlsx → sürümle birlikte saklanır
//   GET  /api/admin/upload/raw?id= (sahip) ham .xlsx indir
//   GET  /api/admin/uploads       (sahip) geçmiş + yayındakiler + üye sayısı
//   POST /api/admin/publish {id}  (sahip) yayınla        POST /api/admin/rollback {kind} (sahip) geri al
//   POST /api/admin/discard {id}  (sahip) taslağı sil
//   GET  /api/data-version        (oturum) yayındaki sürümler ("Son güncelleme")
//   GET  /api/data/file?kind=     (oturum) yayındaki dosyanın kendisi, gzip (data.js metni ya da f12-sum.json); Site Asistan sunucusu verir
const no = () => json({ error: 'Bu ekran yalnız yöneticiye açık.' }, 403);
async function guard(env, data) { await ensureMembers(env); await ensureVeri(env); return isOwner(env, data.user.username); }
const clip = (s, n) => String(s == null ? '' : s).slice(0, n);
const P = /^\d{4}-\d{2}$/;

export async function onUploadPost({ request, env, data }) {
  if (!await guard(env, data)) return no();
  const len = Number(request.headers.get('content-length') || 0);
  if (len > MAX_JSON) return json({ error: 'Veri çok büyük.' }, 413);
  let b;
  try {
    const raw = new Uint8Array(await request.arrayBuffer());
    if (raw.length > MAX_JSON) return json({ error: 'Veri çok büyük.' }, 413);
    const text = request.headers.get('x-sa-gz') === '1' ? new TextDecoder().decode(await gunzip(raw)) : new TextDecoder().decode(raw);
    b = JSON.parse(text);
  } catch (e) { return json({ error: 'Veri okunamadı.' }, 400); }
  const kind = b && b.kind;
  if (!KINDS[kind]) return json({ error: 'Bilinmeyen veri türü.' }, 400);
  if (!P.test(b.period || '')) return json({ error: 'Dönem geçersiz (AAAA-AA).' }, 400);
  const errors = validate(kind, b.file);
  if (errors.length) return json({ error: 'Veri biçimi uygun değil; yayına alınamaz.', errors }, 422);
  const s = stats(kind, b.file), ix = index(kind, b.file), act = await activeOf(env, kind);
  // Karşılaştırma: yayındaki sürüm; hiç yükleme yoksa uygulamadaki mevcut dosyanın (istemcinin okuduğu) dizini
  let pIdx = null, pStats = null, pLabel = '';
  if (act) {
    try { pIdx = JSON.parse(await unGzText(await getParts(env, act.id, 'idx'))); } catch (_) {}
    try { pStats = JSON.parse(act.summary || '{}').stats || null; } catch (_) {}
    pLabel = act.label || '';
  } else if (b.base && typeof b.base === 'object') { pIdx = b.base.idx || null; pStats = b.base.stats || null; pLabel = clip(b.base.label, 40); }
  const checks = (Array.isArray(b.checks) ? b.checks : []).slice(0, 12).map(c => ({ lvl: ['err', 'warn', 'info', 'ok'].includes(c && c.lvl) ? c.lvl : 'info', t: clip(c && c.t, 160), d: clip(c && c.d, 600), csv: c && c.csv ? 1 : 0 }));
  const summary = { stats: s, prev: pStats ? { label: pLabel, stats: pStats } : null, delta: delta(kind, s, pStats), diff: diff(kind, ix, pIdx), checks, bad: Math.max(0, Number(b.bad) || 0) };
  const text = kind === 'saha' ? 'window.SK_DATA=' + JSON.stringify(b.file) + ';' : JSON.stringify(b.file), id = newId(), now = Date.now();
  const gz = await gzText(text), ig = await gzText(JSON.stringify(ix));
  const jp = await putParts(env, id, 'json', gz), ip = await putParts(env, id, 'idx', ig);
  await env.DB.prepare('INSERT INTO uploads (id, kind, period, label, fname, fsize, nrows, summary, status, who, created, json_size, json_parts, idx_parts) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(id, kind, b.period, clip(b.label, 40), clip(b.fname, 160), Number(b.fsize) || 0, Number(b.nrows) || 0, JSON.stringify(summary), 'taslak', data.user.username, now, text.length, jp, ip).run();
  await logAct(env, id, kind, 'yukle', data.user.username);
  await prune(env, kind);
  return json({ ok: true, id, kind, period: b.period, label: clip(b.label, 40), summary });
}

export async function onRawPut({ request, env, data }) {
  if (!await guard(env, data)) return no();
  const id = new URL(request.url).searchParams.get('id') || '';
  const u = await env.DB.prepare('SELECT id, kind FROM uploads WHERE id = ?').bind(id).first();
  if (!u) return json({ error: 'Yükleme bulunamadı.' }, 404);
  if (Number(request.headers.get('content-length') || 0) > MAX_RAW) return json({ error: 'Dosya 20 MB’tan büyük olamaz.' }, 413);
  const buf = new Uint8Array(await request.arrayBuffer());
  if (!buf.length) return json({ error: 'Dosya boş.' }, 400);
  if (buf.length > MAX_RAW) return json({ error: 'Dosya 20 MB’tan büyük olamaz.' }, 413);
  let where = 'd1', parts = 0;
  if (env.VERI_R2) { await env.VERI_R2.put('veri/' + id + '.xlsx', buf); where = 'r2'; parts = 1; }
  else parts = await putParts(env, id, 'raw', buf);
  await env.DB.prepare('UPDATE uploads SET raw_parts = ?, raw_where = ?, fsize = ? WHERE id = ?').bind(parts, where, buf.length, id).run();
  await prune(env, u.kind);
  return json({ ok: true, where, size: buf.length });
}

export async function onRawGet({ request, env, data }) {
  if (!await guard(env, data)) return no();
  const id = new URL(request.url).searchParams.get('id') || '';
  const u = await env.DB.prepare('SELECT fname, raw_where FROM uploads WHERE id = ?').bind(id).first();
  if (!u || !u.raw_where || u.raw_where === 'silindi') return json({ error: 'Ham dosya saklanmıyor.' }, 404);
  let body = null;
  if (u.raw_where === 'r2' && env.VERI_R2) { const o = await env.VERI_R2.get('veri/' + id + '.xlsx'); body = o ? await o.arrayBuffer() : null; }
  else body = await getParts(env, id, 'raw');
  if (!body) return json({ error: 'Ham dosya bulunamadı.' }, 404);
  return new Response(body, { headers: { 'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(u.fname || 'veri.xlsx')}`, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
}

export async function onListGet({ env, data }) {
  if (!await guard(env, data)) return no();
  const rows = (await env.DB.prepare('SELECT id, kind, period, label, fname, fsize, nrows, summary, status, who, created, published, unpublished, raw_parts, raw_where FROM uploads ORDER BY created DESC LIMIT 40').all()).results || [];
  const list = rows.map(r => { let s = {}; try { s = JSON.parse(r.summary || '{}'); } catch (_) {} const { summary, ...o } = r; return Object.assign(o, { stats: s.stats || null, bad: s.bad || 0 }); });
  const active = {}; for (const k of Object.keys(KINDS)) { const a = await activeOf(env, k); active[k] = a ? { id: a.id, label: a.label, period: a.period, at: a.published } : null; }
  const m = await env.DB.prepare('SELECT COUNT(*) n FROM members WHERE active = 1').first();
  return json({ owner: true, active, list, members: m ? m.n : 0, r2: !!env.VERI_R2 });
}

export async function onUploadGet({ request, env, data }) {   // tek sürümün özeti (doğrulama ekranını yeniden açmak için)
  if (!await guard(env, data)) return no();
  const id = new URL(request.url).searchParams.get('id') || '';
  const r = await env.DB.prepare('SELECT id, kind, period, label, fname, fsize, nrows, summary, status, created, published FROM uploads WHERE id = ?').bind(id).first();
  if (!r) return json({ error: 'Yükleme bulunamadı.' }, 404);
  let s = {}; try { s = JSON.parse(r.summary || '{}'); } catch (_) {}
  return json(Object.assign({}, r, { summary: s }));
}

async function body(request) { try { return await request.json(); } catch (_) { return {}; } }

export async function onPublishPost({ request, env, data }) {
  if (!await guard(env, data)) return no();
  const { id } = await body(request);
  const u = await env.DB.prepare('SELECT id, kind, status FROM uploads WHERE id = ?').bind(id || '').first();
  if (!u) return json({ error: 'Yükleme bulunamadı.' }, 404);
  if (!(await getParts(env, u.id, 'json'))) return json({ error: 'Sürümün verisi silinmiş; yeniden yükle.' }, 409);
  const act = await activeOf(env, u.kind), now = Date.now(), st = [];
  if (act && act.id === u.id) return json({ ok: true, already: true });
  if (act) st.push(env.DB.prepare("UPDATE uploads SET status = 'onceki' WHERE id = ?").bind(act.id));
  st.push(env.DB.prepare("UPDATE uploads SET status = 'yayinda', published = ?, unpublished = NULL WHERE id = ?").bind(now, u.id));
  st.push(env.DB.prepare('INSERT INTO data_active (kind, upload_id, at, who) VALUES (?, ?, ?, ?) ON CONFLICT(kind) DO UPDATE SET upload_id = excluded.upload_id, at = excluded.at, who = excluded.who').bind(u.kind, u.id, now, data.user.username));
  await env.DB.batch(st);
  await logAct(env, u.id, u.kind, 'yayinla', data.user.username);
  return json({ ok: true, id: u.id, kind: u.kind, at: now });
}

// Geri al: yayındaki sürüm yayından kalkar, ondan önce yayında olan sürüm geri gelir; hiç yoksa uygulamanın kendi dosyasına dönülür.
export async function onRollbackPost({ request, env, data }) {
  if (!await guard(env, data)) return no();
  const { kind } = await body(request);
  if (!KINDS[kind]) return json({ error: 'Bilinmeyen veri türü.' }, 400);
  const act = await activeOf(env, kind);
  if (!act) return json({ error: 'Bu veri için yayında yükleme yok.' }, 409);
  const now = Date.now();
  const prev = await env.DB.prepare("SELECT id, label, period FROM uploads WHERE kind = ? AND id != ? AND status = 'onceki' AND published IS NOT NULL AND json_parts > 0 ORDER BY published DESC LIMIT 1").bind(kind, act.id).first();
  const st = [env.DB.prepare("UPDATE uploads SET status = 'geri', unpublished = ? WHERE id = ?").bind(now, act.id)];
  if (prev) {
    st.push(env.DB.prepare("UPDATE uploads SET status = 'yayinda' WHERE id = ?").bind(prev.id));
    st.push(env.DB.prepare('UPDATE data_active SET upload_id = ?, at = ?, who = ? WHERE kind = ?').bind(prev.id, now, data.user.username, kind));
  } else st.push(env.DB.prepare('DELETE FROM data_active WHERE kind = ?').bind(kind));
  await env.DB.batch(st);
  await logAct(env, act.id, kind, 'geri-al', data.user.username);
  return json({ ok: true, kind, removed: act.id, active: prev ? { id: prev.id, label: prev.label, period: prev.period } : null });
}

export async function onDiscardPost({ request, env, data }) {
  if (!await guard(env, data)) return no();
  const { id } = await body(request);
  const u = await env.DB.prepare('SELECT id, kind, status, raw_where FROM uploads WHERE id = ?').bind(id || '').first();
  if (!u) return json({ ok: true });
  if (u.status !== 'taslak') return json({ error: 'Yalnız yayınlanmamış taslak silinir.' }, 409);
  await env.DB.batch([env.DB.prepare('DELETE FROM upload_parts WHERE id = ?').bind(u.id), env.DB.prepare('DELETE FROM uploads WHERE id = ?').bind(u.id)]);
  if (u.raw_where === 'r2' && env.VERI_R2) await env.VERI_R2.delete('veri/' + u.id + '.xlsx').catch(() => {});
  await logAct(env, u.id, u.kind, 'sil', data.user.username);
  return json({ ok: true });
}

export async function onVersionGet({ env }) {
  await ensureVeri(env);
  const out = {};
  for (const k of Object.keys(KINDS)) { const a = await activeOf(env, k); out[k] = a ? { id: a.id, label: a.label, period: a.period, at: a.published } : null; }
  return json(out);
}

export async function onFileGet({ request, env }) {
  await ensureVeri(env);
  const u = new URL(request.url), kind = u.searchParams.get('kind') || '';
  if (!KINDS[kind]) return json({ error: 'Bilinmeyen veri türü.' }, 400);
  const a = await activeOf(env, kind);
  if (!a) return json({ error: 'Yayında yükleme yok.' }, 404);
  const gz = await getParts(env, a.id, 'json');
  if (!gz) return json({ error: 'Sürüm verisi bulunamadı.' }, 404);
  return new Response(gz, { headers: { 'content-type': 'application/octet-stream', 'x-sa-gz': '1', 'x-upload-id': a.id, 'cache-control': 'no-store' } });
}
