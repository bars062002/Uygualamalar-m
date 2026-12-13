import { json } from '../../lib/http.js';
import { ensureMembers } from '../../lib/members.js';
import { SV, KINDS, PART, MAX_META, ensureVeri, isOwner, b64dec, checkParts, checkStats, partInfo, gzTrailer, partsText, partsBytes, activeOf, delta, newId, logAct, refsOf, prune } from '../../lib/veri.js';

// Site Asistan · Aylık veri yükleme (sa-v589, şema 2). Gövde ayrıştırma ve sıkıştırma tarayıcıda; sunucu yalnız denetler ve saklar.
//   POST /api/admin/upload            (sahip) küçük JSON: tür, dönem, özet sayılar, fark, kontroller, parça beyanı → 'yukleniyor' kaydı
//   PUT  /api/admin/upload/part?id=&p=&n= (sahip) gövde: tek parça, base64 metin (≤ 500.000 karakter); p: json | idx | mon | ds | raw
//   POST /api/admin/upload/done {id}  (sahip) parça sayısı + uzunluk + gzip kuyruğu (CRC32, boyut) denetimi → taslak
//   GET  /api/admin/upload/idx?kind=  (sahip) yayındaki sürümün dizini (base64 gzip; fark tarayıcıda hesaplanır)
//   GET  /api/admin/upload/raw?id=    (sahip) ham .xlsx indir
//   GET  /api/admin/uploads           (sahip) geçmiş + yayındakiler + üye sayısı
//   GET  /api/admin/upload?id=        (sahip) tek sürümün özeti
//   POST /api/admin/publish {id} · /api/admin/rollback {kind} · /api/admin/discard {id}   (sahip)
//   GET  /api/data-version            (oturum) yayındaki sürümler ("Son güncelleme")
//   GET  /api/data/file?kind=&part=&period= (oturum) yayındaki dosya (gzip bayt); Site Asistan sunucusu açık adla verir
const no = () => json({ error: 'Bu ekran yalnız yöneticiye açık.' }, 403);
async function guard(env, data) { await ensureMembers(env); await ensureVeri(env); return isOwner(env, data.user.username); }
const clip = (s, n) => String(s == null ? '' : s).slice(0, n);
const P = /^\d{4}-\d{2}$/;
const int = v => Number.isInteger(v) && v >= 0 && v < 1e7 ? v : 0;
async function body(request) { try { return await request.json(); } catch (_) { return {}; } }

function cleanDiff(kind, d) {
  if (!d || typeof d !== 'object') return null;
  if (kind === 'kira') return null;
  if (kind === 'saha') return { yeniSaha: int(d.yeniSaha), cikanSaha: int(d.cikanSaha), yeniKontrat: int(d.yeniKontrat), tutarDegisen: int(d.tutarDegisen), sureSonu: int(d.sureSonu) };
  const an = (Array.isArray(d.ankara) ? d.ankara : []).slice(0, 60).map(a => [clip(a && a[0], 60), int(a && a[1]), int(a && a[2]), Number.isFinite(a && a[3]) ? a[3] : 0]);
  return { yeniKs: int(d.yeniKs), cikanKs: int(d.cikanKs), siraDegisen: int(d.siraDegisen), ankara: an, ayni: !!d.ayni };
}

export async function onUploadPost({ request, env, data }) {
  if (!await guard(env, data)) return no();
  if (Number(request.headers.get('content-length') || 0) > MAX_META) return json({ error: 'Özet çok büyük.' }, 413);
  const t = await request.text();
  if (t.length > MAX_META) return json({ error: 'Özet çok büyük.' }, 413);
  let b; try { b = JSON.parse(t); } catch (_) { return json({ error: 'Veri okunamadı.' }, 400); }
  if (!b || b.sv !== SV) return json({ error: 'Yükleme ekranı eski sürüm; sayfayı yenileyip tekrar dene.', sv: SV }, 409);
  const kind = b.kind;
  if (!KINDS[kind]) return json({ error: 'Bilinmeyen veri türü.' }, 400);
  if (!P.test(b.period || '')) return json({ error: 'Dönem geçersiz (AAAA-AA).' }, 400);
  const errors = checkParts(kind, b.parts, b).concat(checkStats(kind, b.stats, b));
  // Focus 12: önceki aylardan taşınan ham liste başvuruları (her biri yalnız var olan, aynı türden ve aynı dönemden bir yükleme)
  const refs = {};
  if ((kind === 'f12' || kind === 'kira') && b.refs && typeof b.refs === 'object') {
    const R = Object.entries(b.refs).slice(0, 36);
    for (const [per, rid] of R) {
      if (!P.test(per) || per === b.period) { errors.push(`Geçersiz ham liste başvurusu: ${clip(per, 10)}.`); continue; }
      const u = await env.DB.prepare('SELECT kind, period, parts FROM uploads WHERE id = ?').bind(clip(rid, 40)).first();
      let ok = false; try { ok = !!(u && u.kind === kind && u.period === per && JSON.parse(u.parts || '{}').ds); } catch (_) {}
      if (ok) refs[per] = rid; else errors.push(`${per} ham listesi sunucuda yok.`);
    }
  }
  if (errors.length) return json({ error: 'Veri biçimi uygun değil; yayına alınamaz.', errors: errors.slice(0, 20) }, 422);
  const act = await activeOf(env, kind);
  let pStats = null, pLabel = '';
  if (act) { try { pStats = JSON.parse(act.summary || '{}').stats || null; } catch (_) {} pLabel = act.label || ''; }
  else if (b.base && typeof b.base === 'object') { pStats = b.base.stats && typeof b.base.stats === 'object' ? b.base.stats : null; pLabel = clip(b.base.label, 40); }
  // Fark tarayıcıda hesaplandı; yalnız şu an yayında olan sürüme göre hesaplandıysa kabul edilir
  const diffOk = act ? b.diffBase === act.id : b.diffBase === 's';
  const checks = (Array.isArray(b.checks) ? b.checks : []).slice(0, 14).map(c => ({ lvl: ['err', 'warn', 'info', 'ok'].includes(c && c.lvl) ? c.lvl : 'info', t: clip(c && c.t, 160), d: clip(c && c.d, 600), csv: c && c.csv ? 1 : 0 }));
  const parts = {}; for (const [p, d] of Object.entries(b.parts)) parts[p] = { gz: d.gz, raw: d.raw, crc: d.crc, n: d.n, b64: d.b64 };
  if (b.raw) parts.raw = { gz: b.raw.size, raw: b.raw.size, n: b.raw.n, b64: b.raw.b64 };
  const summary = { stats: b.stats, prev: pStats ? { label: pLabel, stats: pStats } : null, delta: delta(kind, b.stats, pStats), diff: diffOk ? cleanDiff(kind, b.diff) : null, checks, bad: int(b.bad), refs, sv: SV };
  const id = newId(), now = Date.now();
  await env.DB.prepare("INSERT INTO uploads (id, kind, period, label, fname, fsize, nrows, summary, status, who, created, json_size, parts, sv) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'yukleniyor', ?, ?, ?, ?, ?)")
    .bind(id, kind, b.period, clip(b.label, 40), clip(b.fname, 300), int(b.fsize), int(b.nrows), JSON.stringify(summary), data.user.username, now, b.parts.json.raw, JSON.stringify(parts), SV).run();
  return json({ ok: true, id, part: PART });
}

export async function onPartPut({ request, env, data }) {
  if (!await guard(env, data)) return no();
  const q = new URL(request.url).searchParams, id = q.get('id') || '', p = q.get('p') || '', n = Number(q.get('n'));
  const u = await env.DB.prepare('SELECT kind, status, parts FROM uploads WHERE id = ?').bind(id).first();
  if (!u) return json({ error: 'Yükleme bulunamadı.' }, 404);
  let parts = {}; try { parts = JSON.parse(u.parts || '{}'); } catch (_) {}
  const d = parts[p];
  if (!d || !Number.isInteger(n) || n < 0 || n >= d.n) return json({ error: 'Parça beklenmiyor.' }, 400);
  if (p !== 'raw' && u.status !== 'yukleniyor') return json({ error: 'Yükleme tamamlanmış; parça eklenemez.' }, 409);
  if (Number(request.headers.get('content-length') || 0) > PART + 64) return json({ error: 'Parça çok büyük.' }, 413);
  const t = await request.text();
  if (!t.length || t.length > PART || t.length % 4) return json({ error: 'Parça boyutu geçersiz.' }, 400);
  await env.DB.prepare('INSERT OR REPLACE INTO upload_parts (id, part, n, data) VALUES (?, ?, ?, ?)').bind(id, p, n, t).run();
  if (p === 'raw' && n === d.n - 1) {
    const pi = (await partInfo(env, id)).raw;
    if (pi && pi.c === d.n && pi.l === d.b64) await env.DB.prepare("UPDATE uploads SET raw_parts = ?, raw_where = 'd1' WHERE id = ?").bind(d.n, id).run();
    else return json({ error: 'Ham dosya parçaları eksik.', have: pi || null }, 409);
    return json({ ok: true, raw: 'd1' });
  }
  return json({ ok: true });
}

export async function onDonePost({ request, env, data }) {
  if (!await guard(env, data)) return no();
  const { id } = await body(request);
  const u = await env.DB.prepare('SELECT id, kind, status, parts, summary FROM uploads WHERE id = ?').bind(id || '').first();
  if (!u) return json({ error: 'Yükleme bulunamadı.' }, 404);
  if (u.status !== 'yukleniyor') return json({ ok: true, already: true });
  let parts = {}; try { parts = JSON.parse(u.parts || '{}'); } catch (_) {}
  const have = await partInfo(env, u.id), errors = [], missing = {};
  for (const [p, d] of Object.entries(parts)) {
    if (p === 'raw') continue;
    const h = have[p] || { c: 0, l: 0 };
    if (h.c !== d.n || h.l !== d.b64) { errors.push(`"${p}" parçaları eksik (${h.c}/${d.n}).`); missing[p] = h.c; continue; }
    const z = await gzTrailer(env, u.id, p, d.n);
    if (!z || !z.head) errors.push(`"${p}" gzip değil.`);
    else if (z.crc !== d.crc || z.isize !== d.raw % 4294967296) errors.push(`"${p}" sağlama toplamı tutmuyor.`);
  }
  if (errors.length) return json({ error: 'Parçalar doğrulanamadı.', errors, missing }, 422);
  await env.DB.prepare("UPDATE uploads SET status = 'taslak' WHERE id = ? AND status = 'yukleniyor'").bind(u.id).run();
  await logAct(env, u.id, u.kind, 'yukle', data.user.username);
  await prune(env, u.kind);
  let summary = {}; try { summary = JSON.parse(u.summary || '{}'); } catch (_) {}
  return json({ ok: true, id: u.id, kind: u.kind, summary });
}

export async function onIdxGet({ request, env, data }) {
  if (!await guard(env, data)) return no();
  const kind = new URL(request.url).searchParams.get('kind') || '';
  if (!KINDS[kind]) return json({ error: 'Bilinmeyen veri türü.' }, 400);
  const a = await activeOf(env, kind);
  if (!a) return new Response(null, { status: 204, headers: { 'x-static': '1', 'cache-control': 'no-store' } });   // yayında yükleme yok: fark uygulamanın kendi dosyasına göre
  const L = await partsText(env, a.id, 'idx');
  if (!L) return json({ error: 'Dizin bulunamadı.' }, 404);
  return new Response(L.join('\n'), { headers: { 'content-type': 'text/plain; charset=utf-8', 'x-upload-id': a.id, 'cache-control': 'no-store' } });
}

export async function onRawGet({ request, env, data }) {   // ham .xlsx, parça parça (?n=0…): her istek tek parça çözer (CPU sınırı)
  if (!await guard(env, data)) return no();
  const q = new URL(request.url).searchParams, id = q.get('id') || '', n = Number(q.get('n') || 0);
  const u = await env.DB.prepare('SELECT fname, raw_where, raw_parts FROM uploads WHERE id = ?').bind(id).first();
  if (!u || u.raw_where !== 'd1') return json({ error: 'Ham dosya saklanmıyor.' }, 404);
  if (!Number.isInteger(n) || n < 0 || n >= u.raw_parts) return json({ error: 'Parça yok.' }, 404);
  const p = await env.DB.prepare("SELECT data FROM upload_parts WHERE id = ? AND part = 'raw' AND n = ?").bind(id, n).first();
  if (!p) return json({ error: 'Ham dosya bulunamadı.' }, 404);
  return new Response(b64dec(p.data), { headers: { 'content-type': 'application/octet-stream', 'x-parts': String(u.raw_parts), 'x-fname': encodeURIComponent(u.fname || 'veri.xlsx'), 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
}

export async function onListGet({ env, data }) {
  if (!await guard(env, data)) return no();
  const rows = (await env.DB.prepare("SELECT id, kind, period, label, fname, fsize, nrows, summary, status, who, created, published, unpublished, raw_parts, raw_where FROM uploads WHERE status != 'yukleniyor' ORDER BY created DESC LIMIT 40").all()).results || [];
  const list = rows.map(r => { let s = {}; try { s = JSON.parse(r.summary || '{}'); } catch (_) {} const { summary, ...o } = r; return Object.assign(o, { stats: s.stats || null, bad: s.bad || 0 }); });
  const active = {}; for (const k of Object.keys(KINDS)) { const a = await activeOf(env, k); active[k] = a ? { id: a.id, label: a.label, period: a.period, at: a.published } : null; }
  const m = await env.DB.prepare('SELECT COUNT(*) n FROM members WHERE active = 1').first();
  return json({ owner: true, active, list, members: m ? m.n : 0, sv: SV });
}

export async function onUploadGet({ request, env, data }) {   // tek sürümün özeti (doğrulama ekranını yeniden açmak için)
  if (!await guard(env, data)) return no();
  const id = new URL(request.url).searchParams.get('id') || '';
  const r = await env.DB.prepare('SELECT id, kind, period, label, fname, fsize, nrows, summary, status, created, published FROM uploads WHERE id = ?').bind(id).first();
  if (!r) return json({ error: 'Yükleme bulunamadı.' }, 404);
  let s = {}; try { s = JSON.parse(r.summary || '{}'); } catch (_) {}
  return json(Object.assign({}, r, { summary: s }));
}

export async function onPublishPost({ request, env, data }) {
  if (!await guard(env, data)) return no();
  const { id } = await body(request);
  const u = await env.DB.prepare('SELECT id, kind, status FROM uploads WHERE id = ?').bind(id || '').first();
  if (!u) return json({ error: 'Yükleme bulunamadı.' }, 404);
  if (u.status === 'yukleniyor') return json({ error: 'Yükleme tamamlanmadı.' }, 409);
  const h = await env.DB.prepare("SELECT COUNT(*) c FROM upload_parts WHERE id = ? AND part = 'json'").bind(u.id).first();
  if (!h || !h.c) return json({ error: 'Sürümün verisi silinmiş; yeniden yükle.' }, 409);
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
  const prev = await env.DB.prepare("SELECT id, label, period FROM uploads WHERE kind = ? AND id != ? AND status = 'onceki' AND published IS NOT NULL ORDER BY published DESC LIMIT 1").bind(kind, act.id).first();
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
  const u = await env.DB.prepare('SELECT id, kind, status FROM uploads WHERE id = ?').bind(id || '').first();
  if (!u) return json({ ok: true });
  if (u.status !== 'taslak' && u.status !== 'yukleniyor') return json({ error: 'Yalnız yayınlanmamış taslak silinir.' }, 409);
  await env.DB.batch([env.DB.prepare('DELETE FROM upload_parts WHERE id = ?').bind(u.id), env.DB.prepare('DELETE FROM uploads WHERE id = ?').bind(u.id)]);
  await logAct(env, u.id, u.kind, 'sil', data.user.username);
  return json({ ok: true });
}

export async function onVersionGet({ env }) {
  await ensureVeri(env);
  const out = {};
  for (const k of Object.keys(KINDS)) {
    const a = await activeOf(env, k);
    if (!a) { out[k] = null; continue; }
    out[k] = { id: a.id, label: a.label, period: a.period, at: a.published };
    if (k === 'f12' || k === 'kira') { let p = {}; try { p = JSON.parse(a.parts || '{}'); } catch (_) {} out[k].ds = Object.assign({}, refsOf(a), p.ds ? { [a.period]: a.id } : {}); }   // dönem → ham listeyi tutan yükleme
  }
  return json(out);
}

// Yayındaki dosya. ?n= verilirse yalnız o parça (çözülmüş gzip baytları) döner, x-parts parça sayısını söyler: Site Asistan sunucusu
// büyük dosyayı (ör. 2,5 MB ham liste) parça parça ister; her istek yalnız bir parçayı çözer (≈ 1 ms), 10 ms sınırı aşılmaz.
export async function onFileGet({ request, env }) {
  await ensureVeri(env);
  const q = new URL(request.url).searchParams, kind = q.get('kind') || '', part = q.get('part') || 'json', nq = q.get('n');
  if (!KINDS[kind] || !KINDS[kind].parts[part]) return json({ error: 'Bilinmeyen veri türü.' }, 400);
  const a = await activeOf(env, kind);
  if (!a) return json({ error: 'Yayında yükleme yok.' }, 404);
  let id = a.id, parts = {}; try { parts = JSON.parse(a.parts || '{}'); } catch (_) {}
  if (part === 'ds') {
    const per = q.get('period') || '';
    if (!(per === a.period && parts.ds)) {
      id = refsOf(a)[per]; if (!id) return json({ error: 'Bu ayın ham listesi yüklenmedi.' }, 404);
      const u = await env.DB.prepare('SELECT parts FROM uploads WHERE id = ?').bind(id).first(); try { parts = JSON.parse((u && u.parts) || '{}'); } catch (_) { parts = {}; }
    }
  }
  const total = parts[part] && parts[part].n;
  if (!total) return json({ error: 'Sürüm verisi bulunamadı.' }, 404);
  const H = { 'content-type': 'application/octet-stream', 'x-sa-gz': '1', 'x-upload-id': a.id, 'x-part-id': id, 'x-parts': String(total), 'cache-control': 'no-store' };
  if (nq !== null) {
    const n = Number(nq); if (!Number.isInteger(n) || n < 0 || n >= total) return json({ error: 'Parça yok.' }, 404);
    const p = await env.DB.prepare('SELECT data FROM upload_parts WHERE id = ? AND part = ? AND n = ?').bind(id, part, n).first();
    if (!p) return json({ error: 'Sürüm verisi bulunamadı.' }, 404);
    return new Response(b64dec(p.data), { headers: H });
  }
  if (total > 2) return json({ error: 'Dosya büyük; parça parça iste (?n=).', parts: total }, 413);
  const L = await partsBytes(env, id, part);
  if (!L) return json({ error: 'Sürüm verisi bulunamadı.' }, 404);
  return new Response(new Blob(L), { headers: H });
}
