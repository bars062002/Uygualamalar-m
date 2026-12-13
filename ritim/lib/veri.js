// Site Asistan · Aylık veri yükleme (sa-v589, şema 2). Yalnız sahip (Barış) yükler; herkes yayındaki sürümü okur.
// Ağır iş tarayıcıda: Excel ayrıştırma, normalleştirme, önceki sürüme göre fark, gzip (CompressionStream) ve parçalama.
// Sunucu (Workers ücretsiz plan, istek başına 10 ms CPU) büyük gövdeyi hiç ayrıştırmaz: yalnız yetki, boyut, şema sürümü,
// özet sayıların tutarlılığı ve gzip kuyruğundaki sağlama toplamını (CRC32 + boyut, 8 bayt) denetler ve parçaları saklar.
// Parçalar D1'de base64 METİN olarak durur: D1 BLOB okurken/yazarken Array.from ile bayt bayt sayı dizisine çevrilir (MB başına
// on milisaniyeler CPU); metin olduğu gibi geçer. Her parça ≤ 500.000 karakter (375 KB ham): D1 satır sınırının (2 MB) çok altında ve
// istek başına iş (gövdeyi okuma + D1'e JSON olarak iletme) ~3 ms'de kalır (ölçüm: neo/v589b/bench.mjs).
// Tablolar: uploads, upload_parts, data_active, upload_log (CREATE IF NOT EXISTS; aynı şema ritim/migrations/0001_veri_yukleme.sql).
import { randomKey } from './auth.js';
import { normEmail } from './members.js';

export const SV = 2;
// Her türün parçaları: json = uygulamanın okuduğu dosya (gzip), idx = fark için dizin (gzip),
// f12: mon = Focus 12 sekmesinin yüklenen ay kayıtları (f12-ay.js), ds = o ayın ham kalem listeleri (f12-ds/<ay>.json)
export const KINDS = {
  saha: { label: 'Kira raporu', file: 'data.js', parts: { json: 1, idx: 1 }, need: ['json', 'idx'] },
  f12: { label: 'Focus 12', file: 'f12-sum.json', parts: { json: 1, idx: 1, mon: 1, ds: 1 }, need: ['json', 'idx', 'mon'] },
  // sa-v708 · Kira Takip: json = kira/index.json (ay listesi + açık işler), ds = o ayın kira/<AAAA-AA>.dat içeriği (Yenileme + Tekrarlama)
  kira: { label: 'Yenileme · Tekrarlama', file: 'kira/index.json', parts: { json: 1, ds: 1 }, need: ['json', 'ds'] },
};
export const KEEP = 12, KEEP_RAW = 3, PART = 500 * 1000;
export const MAX = { json: 16e6, idx: 12e6, mon: 8e6, ds: 16e6, raw: 20 * 1024 * 1024 };   // gzip/ham bayt (raw: .xlsx). json/ds ≤ 16 MB → ≤ 43 parça: Site Asistan sunucusu dosyayı parça parça ister (istek başına en çok 50 alt istek)
export const MAX_META = 64 * 1024;

let ready = false;
export async function ensureVeri(env) {
  if (ready) return;
  await env.DB.batch([
    env.DB.prepare("CREATE TABLE IF NOT EXISTS uploads (id TEXT PRIMARY KEY, kind TEXT NOT NULL, period TEXT, label TEXT, fname TEXT, fsize INTEGER, nrows INTEGER, summary TEXT, status TEXT NOT NULL DEFAULT 'taslak', who TEXT, created INTEGER, published INTEGER, unpublished INTEGER, json_size INTEGER, parts TEXT, raw_parts INTEGER NOT NULL DEFAULT 0, raw_where TEXT, sv INTEGER)"),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS uploads_kind ON uploads (kind, created)'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS upload_parts (id TEXT NOT NULL, part TEXT NOT NULL, n INTEGER NOT NULL, data TEXT, PRIMARY KEY (id, part, n))'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS data_active (kind TEXT PRIMARY KEY, upload_id TEXT NOT NULL, at INTEGER, who TEXT)'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS upload_log (id INTEGER PRIMARY KEY AUTOINCREMENT, upload_id TEXT, kind TEXT, act TEXT, who TEXT, at INTEGER)'),
  ]);
  ready = true;
}

// Yalnız sahip: üye kaydında e-postası OWNER_EMAIL olan, etkin, admin rolündeki kullanıcı (ya da OWNER_USER hesabı).
export async function isOwner(env, username) {
  if (!username) return false;
  const oe = normEmail(env.OWNER_EMAIL);
  const m = await env.DB.prepare('SELECT email, rol, active FROM members WHERE username = ?').bind(username).first().catch(() => null);
  if (m && m.active && m.rol === 'admin' && oe && normEmail(m.email) === oe) return true;
  return !!env.OWNER_USER && username === env.OWNER_USER;
}

/* ---------- base64 (yerleşik çözücü; yoksa atob) ---------- */
export function b64dec(s) {
  if (typeof Uint8Array.fromBase64 === 'function') return Uint8Array.fromBase64(s);
  const bin = atob(s), out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/* ---------- beyan edilen parçaların denetimi (gövde yok, yalnız sayılar) ---------- */
const isInt = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
const isNum = (v, lo, hi) => typeof v === 'number' && isFinite(v) && v >= lo && v <= hi;
const b64len = n => 4 * Math.ceil(n / 3);
// parts: { json: { gz, raw, crc, n, b64 } ... }  gz = gzip bayt, raw = açık metin bayt (gzip ISIZE), crc = CRC32 (açık metin), n = parça sayısı, b64 = toplam karakter
export function checkParts(kind, parts, extra) {
  const err = [], K = KINDS[kind];
  if (!parts || typeof parts !== 'object') return ['Parça bilgisi yok.'];
  for (const p of K.need) if (!parts[p]) err.push(`"${p}" parçası eksik.`);
  for (const [p, d] of Object.entries(parts)) {
    if (!K.parts[p]) { err.push(`Bilinmeyen parça: ${p}.`); continue; }
    if (!d || !isInt(d.gz, 20, MAX[p]) || !isInt(d.raw, 1, 512e6) || !isInt(d.crc, 0, 0xFFFFFFFF) || !isInt(d.n, 1, 400) || !isInt(d.b64, 28, 4 * MAX[p])) { err.push(`"${p}" parça bilgisi geçersiz.`); continue; }
    if (d.b64 < b64len(d.gz) || d.b64 > b64len(d.gz) + 4 * d.n) err.push(`"${p}" base64 uzunluğu gzip boyutuyla uyuşmuyor.`);
    if (Math.ceil(d.b64 / PART) > d.n) err.push(`"${p}" parça sayısı az (parça başına en çok ${PART} karakter).`);
    if (d.raw > 256 * d.gz + 1024) err.push(`"${p}" sıkıştırma oranı olağan dışı.`);
  }
  if (extra && extra.raw) { const r = extra.raw; if (!isInt(r.size, 1, MAX.raw) || !isInt(r.n, 1, 80) || !isInt(r.b64, 4, 4 * MAX.raw) || r.b64 !== b64len(r.size)) err.push('Ham dosya bilgisi geçersiz.'); }
  return err;
}

/* ---------- özet sayılarının tutarlılığı (tam satır taraması yok) ---------- */
export function checkStats(kind, s, b) {
  const err = [], e = t => { if (err.length < 12) err.push(t); };
  if (!s || typeof s !== 'object') return ['Özet sayılar yok.'];
  if (kind === 'saha') {
    if (!isInt(s.sites, 50, 50000)) e(`Saha sayısı beklenmedik: ${s.sites}.`);
    if (!isInt(s.kontrat, 0, 500000) || s.kontrat < s.sites) e('Sözleşme sayısı saha sayısından az olamaz.');
    if (!isInt(s.aktif, 0, 500000) || s.aktif > s.kontrat) e('Aktif sözleşme sayısı tutarsız.');
    if (!isInt(s.tutarYok, 0, 500000) || s.tutarYok > s.kontrat) e('Tutarı boş sözleşme sayısı tutarsız.');
    if (!isInt(s.bit90, 0, 500000) || s.bit90 > s.aktif) e('90 gün içinde biten sözleşme sayısı tutarsız.');
    if (!isNum(s.kira, 0, 1e13)) e('Kira toplamı geçersiz.');
    const il = s.il && typeof s.il === 'object' ? Object.values(s.il) : null;
    if (!il || il.length > 120 || !il.every(v => isInt(v, 0, 50000)) || il.reduce((a, v) => a + v, 0) !== s.sites) e('İl dağılımı saha sayısıyla aynı değil.');
    if (b && isInt(b.nrows, 0, 2e6) && b.nrows < s.kontrat) e('Okunan satır sayısı sözleşme sayısından az.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s.v || '')) e('Veri tarihi (v) geçersiz.');
  } else if (kind === 'f12') {
    if (!isInt(s.ks, 5, 500)) e(`KS sayısı beklenmedik: ${s.ks}.`);
    if (!isInt(s.bolge, 1, 30)) e('Bölge sayısı geçersiz.');
    if (!isInt(s.ankara, 0, 500) || s.ankara > s.ks) e('Ankara KS sayısı tutarsız.');
    if (s.ort !== null && !isNum(s.ort, 0, 100)) e('Ortalama puan 0–100 dışında.');
    if (s.ankOrt !== null && !isNum(s.ankOrt, 0, 100)) e('Ankara ortalaması 0–100 dışında.');
    if (!isNum(s.wsum, 99.99, 100.01)) e(`Kalem ağırlıkları toplamı ${s.wsum} (100 olmalı).`);
    if (!/^\d{4}-\d{2}$/.test(s.key || '') || (b && s.key !== b.period)) e('Özet dönemi yükleme dönemiyle aynı değil.');
    if (s.prevKey != null && !(String(s.prevKey) < String(s.key))) e('Önceki dönem bu dönemden sonra olamaz.');
    if (!isInt(s.months, 1, 60) || !isInt(s.dsRows, 0, 5e6)) e('Ay ya da ham liste sayısı geçersiz.');
  } else if (kind === 'kira') {
    if (!isInt(s.yen, 1, 200000)) e(`Yenileme satır sayısı beklenmedik: ${s.yen}.`);
    if (!isInt(s.tek, 1, 200000)) e(`Tekrarlama satır sayısı beklenmedik: ${s.tek}.`);
    if (!isInt(s.yenG, 0, 200000) || s.yenG > s.yen) e('Gerçekleşen yenileme sayısı tutarsız.');
    if (!isInt(s.tekG, 0, 200000) || s.tekG > s.tek) e('Gerçekleşen tekrarlama sayısı tutarsız.');
    if (!isInt(s.open, 0, 400000) || s.open > s.yen + s.tek) e('Açık iş sayısı tutarsız.');
    if (!isInt(s.months, 1, 120)) e('Ay sayısı geçersiz.');
    if (!/^\d{4}-\d{2}$/.test(s.key || '') || (b && s.key !== b.period)) e('Özet dönemi yükleme dönemiyle aynı değil.');
  } else e('Bilinmeyen veri türü.');
  return err;
}

/* ---------- parça deposu ---------- */
export async function partInfo(env, id) {   // parça başına adet + toplam karakter (uzunluğu D1 hesaplar)
  const rows = (await env.DB.prepare('SELECT part, COUNT(*) c, SUM(length(data)) l FROM upload_parts WHERE id = ? GROUP BY part').bind(id).all()).results || [];
  const o = {}; for (const r of rows) o[r.part] = { c: r.c, l: r.l }; return o;
}
// gzip başı (1f 8b 08 → "H4sI") ve kuyruğu (CRC32 + ISIZE, küçük endian). Yalnız ilk 4 ve son 16 karakter okunur.
export async function gzTrailer(env, id, part, n) {
  const a = await env.DB.prepare('SELECT substr(data, 1, 4) h FROM upload_parts WHERE id = ? AND part = ? AND n = 0').bind(id, part).first();
  const z = await env.DB.prepare('SELECT substr(data, -16) t, length(data) l FROM upload_parts WHERE id = ? AND part = ? AND n = ?').bind(id, part, n - 1).first();
  if (!a || !z || z.l < 16) return null;
  const t = b64dec(z.t), k = t.length - 8, u32 = i => (t[i] | (t[i + 1] << 8) | (t[i + 2] << 16) | (t[i + 3] << 24)) >>> 0;
  return { head: a.h === 'H4sI', crc: u32(k), isize: u32(k + 4) };
}
export async function partsText(env, id, part) {
  const rows = (await env.DB.prepare('SELECT data FROM upload_parts WHERE id = ? AND part = ? ORDER BY n').bind(id, part).all()).results || [];
  return rows.length ? rows.map(r => r.data) : null;
}
export async function partsBytes(env, id, part) {   // her parça ayrı çözülür (parçalar 3 baytın katında kesilir)
  const L = await partsText(env, id, part);
  return L ? L.map(b64dec) : null;
}

export async function activeOf(env, kind) {
  return env.DB.prepare('SELECT u.id, u.kind, u.period, u.label, u.summary, u.parts, u.published, u.json_size, a.at, a.who FROM data_active a JOIN uploads u ON u.id = a.upload_id WHERE a.kind = ?').bind(kind).first();
}
// Önceki sürümün sayıları ile yeni sayılar arasındaki farklar (özet kartlarındaki "+13 Ekim'e göre")
export function delta(kind, s, p) {
  if (!p) return null;
  const keys = kind === 'saha' ? ['sites', 'kontrat', 'aktif', 'kira', 'bit90', 'tutarYok'] : kind === 'kira' ? ['yen', 'tek', 'yenG', 'tekG', 'open'] : ['ks', 'bolge', 'ort', 'ankOrt'];
  const o = {}; for (const k of keys) if (typeof s[k] === 'number' && typeof p[k] === 'number') o[k] = Math.round((s[k] - p[k]) * 100) / 100;
  if (kind === 'saha' && p.kira) o.kiraPct = Math.round((s.kira - p.kira) / p.kira * 1000) / 10;
  return o;
}
export const newId = () => Date.now().toString(36) + '-' + randomKey(6).replace(/[^A-Za-z0-9]/g, 'x');
export async function logAct(env, id, kind, act, who) {
  await env.DB.prepare('INSERT INTO upload_log (upload_id, kind, act, who, at) VALUES (?, ?, ?, ?, ?)').bind(id, kind, act, who, Date.now()).run();
}
export function refsOf(row) { try { const r = JSON.parse(row.summary || '{}').refs; return r && typeof r === 'object' ? r : {}; } catch (_) { return {}; } }
// Saklama: türe göre son KEEP sürüm (yayındaki ve onun başvurduğu ham liste sürümleri her zaman kalır); ham Excel yalnız son KEEP_RAW sürümde.
export async function prune(env, kind) {
  const act = await activeOf(env, kind), keep = new Set(act ? [act.id, ...Object.values(refsOf(act))] : []);
  const rows = (await env.DB.prepare('SELECT id, raw_parts, raw_where FROM uploads WHERE kind = ? ORDER BY created DESC').bind(kind).all()).results || [];
  const st = [];
  rows.forEach((r, i) => {
    if (keep.has(r.id)) return;
    if (i >= KEEP) { st.push(env.DB.prepare('DELETE FROM upload_parts WHERE id = ?').bind(r.id), env.DB.prepare('DELETE FROM uploads WHERE id = ?').bind(r.id)); return; }
    if (i >= KEEP_RAW && r.raw_parts && r.raw_where === 'd1') st.push(env.DB.prepare("DELETE FROM upload_parts WHERE id = ? AND part = 'raw'").bind(r.id), env.DB.prepare("UPDATE uploads SET raw_parts = 0, raw_where = 'silindi' WHERE id = ?").bind(r.id));
  });
  const old = (await env.DB.prepare("SELECT id FROM uploads WHERE kind = ? AND status = 'yukleniyor' AND created < ?").bind(kind, Date.now() - 864e5).all()).results || [];   // yarım kalmış yüklemeler (1 gün)
  for (const r of old) st.push(env.DB.prepare('DELETE FROM upload_parts WHERE id = ?').bind(r.id), env.DB.prepare('DELETE FROM uploads WHERE id = ?').bind(r.id));
  if (st.length) await env.DB.batch(st);
}
