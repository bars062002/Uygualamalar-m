// Site Asistan · Aylık veri yükleme (sa-v589). Yalnız sahip (Barış) yükler; herkes yayındaki sürümü okur.
// Tablolar: uploads (sürüm kayıtları), upload_parts (sıkıştırılmış JSON / dizin / ham Excel parçaları), data_active (yayındaki sürüm),
// upload_log (yayınla / geri al / sil kaydı). Şema kodda CREATE IF NOT EXISTS ile kurulur; aynı şema ritim/migrations/0001_veri_yukleme.sql.
// Ham Excel: env.VERI_R2 (R2) bağlıysa orada, değilse D1'de 1 MB parçalar hâlinde (D1 boyutu için yalnız son 3 sürüm).
import { randomKey } from './auth.js';
import { normEmail } from './members.js';

export const KINDS = { saha: { label: 'Kira raporu', file: 'data.js' }, f12: { label: 'Focus 12', file: 'f12-sum.json' } };
export const KEEP = 12, KEEP_RAW = 3, PART = 1000 * 1000, MAX_JSON = 12 * 1024 * 1024, MAX_RAW = 20 * 1024 * 1024;

let ready = false;
export async function ensureVeri(env) {
  if (ready) return;
  await env.DB.batch([
    env.DB.prepare("CREATE TABLE IF NOT EXISTS uploads (id TEXT PRIMARY KEY, kind TEXT NOT NULL, period TEXT, label TEXT, fname TEXT, fsize INTEGER, nrows INTEGER, summary TEXT, status TEXT NOT NULL DEFAULT 'taslak', who TEXT, created INTEGER, published INTEGER, unpublished INTEGER, json_size INTEGER, json_parts INTEGER, idx_parts INTEGER, raw_parts INTEGER NOT NULL DEFAULT 0, raw_where TEXT)"),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS uploads_kind ON uploads (kind, created)'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS upload_parts (id TEXT NOT NULL, part TEXT NOT NULL, n INTEGER NOT NULL, data BLOB, PRIMARY KEY (id, part, n))'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS data_active (kind TEXT PRIMARY KEY, upload_id TEXT NOT NULL, at INTEGER, who TEXT)'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS upload_log (id INTEGER PRIMARY KEY AUTOINCREMENT, upload_id TEXT, kind TEXT, act TEXT, who TEXT, at INTEGER)'),
  ]);
  ready = true;
}

// Yalnız sahip: üye kaydında e-postası OWNER_EMAIL olan, etkin, admin rolündeki kullanıcı (ya da OWNER_USER hesabı).
export async function isOwner(env, username) {
  if (!username) return false;
  const oe = normEmail(env.OWNER_EMAIL);
  const m = await env.DB.prepare("SELECT email, rol, active FROM members WHERE username = ?").bind(username).first().catch(() => null);
  if (m && m.active && m.rol === 'admin' && oe && normEmail(m.email) === oe) return true;
  return !!env.OWNER_USER && username === env.OWNER_USER;
}

/* ---------- sıkıştırma ve parça deposu ---------- */
const enc = new TextEncoder(), dec = new TextDecoder();
async function pipe(bytes, stream) { return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer()); }
export const gzip = bytes => pipe(bytes, new CompressionStream('gzip'));
export const gunzip = bytes => pipe(bytes, new DecompressionStream('gzip'));
export const gzText = s => gzip(enc.encode(s));
export const unGzText = async b => dec.decode(await gunzip(b));

export async function putParts(env, id, part, bytes) {
  const n = Math.max(1, Math.ceil(bytes.length / PART)), st = [env.DB.prepare('DELETE FROM upload_parts WHERE id = ? AND part = ?').bind(id, part)];
  for (let i = 0; i < n; i++) st.push(env.DB.prepare('INSERT INTO upload_parts (id, part, n, data) VALUES (?, ?, ?, ?)').bind(id, part, i, bytes.slice(i * PART, (i + 1) * PART).buffer));
  await env.DB.batch(st);
  return n;
}
export async function getParts(env, id, part) {
  const rows = (await env.DB.prepare('SELECT data FROM upload_parts WHERE id = ? AND part = ? ORDER BY n').bind(id, part).all()).results || [];
  if (!rows.length) return null;
  const L = rows.map(r => new Uint8Array(r.data)), out = new Uint8Array(L.reduce((a, b) => a + b.length, 0));
  let o = 0; for (const b of L) { out.set(b, o); o += b.length; }
  return out;
}

/* ---------- şema denetimi, sayılar, dizin, fark ---------- */
const YMD = /^(\d{4}-\d{2}-\d{2})?$/;
const isStr = v => typeof v === 'string';
export function validate(kind, f) {
  const err = [], e = (s) => { if (err.length < 20) err.push(s); };
  if (!f || typeof f !== 'object') return ['Veri boş.'];
  if (kind === 'saha') {
    if (!Array.isArray(f.sites)) return ['sites listesi yok.'];
    if (f.sites.length < 50 || f.sites.length > 50000) e(`Saha sayısı beklenmedik: ${f.sites.length}.`);
    if (!f.leh || typeof f.leh !== 'object') e('Lehtar rehberi (leh) yok.');
    if (!isStr(f.v) || !/^\d{4}-\d{2}-\d{2}$/.test(f.v)) e('Veri tarihi (v) geçersiz.');
    const seen = new Set();
    f.sites.forEach((s, i) => {
      if (!s || !isStr(s.no) || !s.no) return e(`Saha ${i + 1}: Saha No yok.`);
      if (seen.has(s.no)) e(`Saha No ${s.no} iki kez var.`); seen.add(s.no);
      for (const k of ['kod', 'ad', 'il', 'ilce', 'dur']) if (!isStr(s[k])) e(`Saha ${s.no}: ${k} metin değil.`);
      if (!Array.isArray(s.k)) return e(`Saha ${s.no}: sözleşme listesi yok.`);
      s.k.forEach(k => {
        if (!k || !isStr(k.no) || !k.no) return e(`Saha ${s.no}: sözleşme no yok.`);
        if (!Array.isArray(k.l)) e(`Sözleşme ${k.no}: lehtar listesi yok.`);
        if (k.son) {
          if (!YMD.test(k.son.bas || '') || !YMD.test(k.son.bit || '')) e(`Sözleşme ${k.no}: tarih biçimi geçersiz.`);
          if (k.son.tut !== '' && !isFinite(Number(k.son.tut))) e(`Sözleşme ${k.no}: tutar sayı değil.`);
        }
      });
    });
  } else if (kind === 'f12') {
    const chk = (m, nm) => {
      if (!m || typeof m !== 'object') return e(`${nm} yok.`);
      if (!/^\d{4}-\d{2}$/.test(m.key || '')) e(`${nm}: dönem (key) geçersiz.`);
      if (!Array.isArray(m.cat) || m.cat.length !== 12) e(`${nm}: 12 kalem beklenir.`);
      if (!Array.isArray(m.wt) || m.wt.length !== 12) e(`${nm}: 12 ağırlık beklenir.`);
      else { const w = m.wt.reduce((a, b) => a + Number(b || 0), 0); if (Math.abs(w - 100) > 0.01) e(`${nm}: ağırlık toplamı ${w}.`); }
      if (!Array.isArray(m.ks) || m.ks.length < 5 || m.ks.length > 500) return e(`${nm}: KS listesi beklenmedik.`);
      if (m.n !== m.ks.length) e(`${nm}: n (${m.n}) KS sayısıyla (${m.ks.length}) aynı değil.`);
      m.ks.forEach((k, i) => {
        if (!k || !isStr(k.n) || !k.n) return e(`${nm}: ${i + 1}. KS adı yok.`);
        if (!isFinite(Number(k.tot))) e(`${nm}: ${k.n} toplam puan sayı değil.`);
        if (k.rk !== i + 1) e(`${nm}: ${k.n} sırası ${k.rk} (beklenen ${i + 1}).`);
        if (!Array.isArray(k.it) || k.it.length !== 12) e(`${nm}: ${k.n} 12 kalem içermiyor.`);
      });
    };
    chk(f.cur, 'cur');
    if (f.prev) { chk(f.prev, 'prev'); if (f.cur && f.prev.key >= f.cur.key) e('prev dönemi cur döneminden önce olmalı.'); }
  } else e('Bilinmeyen veri türü.');
  return err;
}
const day = () => new Date(Date.now() + 3 * 36e5).toISOString().slice(0, 10);   // Europe/Istanbul (UTC+3, yaz saati yok)
const dayAdd = (ymd, n) => { const d = new Date(ymd + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export function stats(kind, f) {
  if (kind === 'saha') {
    const s = { sites: 0, kontrat: 0, aktif: 0, kira: 0, bit90: 0, tutarYok: 0, il: {} }, t = day(), t90 = dayAdd(t, 90);
    for (const x of f.sites) { s.sites++; s.il[x.il || '—'] = (s.il[x.il || '—'] || 0) + 1;
      for (const k of x.k) { s.kontrat++; if (!k.son || k.son.tut === '') s.tutarYok++;
        if (k.dur === 'Aktif') { s.aktif++; if (k.son && (k.son.pb || 'TRY') === 'TRY') { const v = Number(k.son.tut); if (isFinite(v)) s.kira += v; }
          if (k.son && k.son.bit >= t && k.son.bit <= t90) s.bit90++; } } }
    s.kira = Math.round(s.kira * 100) / 100; return s;
  }
  const c = f.cur, ks = c.ks, reg = new Set(ks.map(k => k.reg)), ank = ks.filter(k => k.reg === 'Ankara');
  const avg = L => L.length ? Math.round(L.reduce((a, k) => a + Number(k.tot || 0), 0) / L.length * 100) / 100 : null;
  return { key: c.key, label: c.label, ks: ks.length, bolge: reg.size, ort: avg(ks), ankara: ank.length, ankOrt: avg(ank), lider: ks[0] ? ks[0].n : '', prevKey: f.prev ? f.prev.key : null };
}
export function index(kind, f) {
  if (kind === 'saha') { const s = {}, k = {}; for (const x of f.sites) { s[x.no] = 1; for (const c of x.k) k[x.no + '|' + c.no] = [c.dur, c.son ? c.son.tut : '']; } return { s, k }; }
  const o = {}; for (const k of f.cur.ks) o[k.n] = [k.tot, k.rk, k.reg]; return { key: f.cur.key, ks: o };
}
export function diff(kind, a, b) {   // a: yeni dizin, b: önceki dizin (yoksa null)
  if (!b) return null;
  if (kind === 'saha') {
    const d = { yeniSaha: 0, cikanSaha: 0, yeniKontrat: 0, tutarDegisen: 0, sureSonu: 0 };
    for (const s in a.s) if (!b.s[s]) d.yeniSaha++;
    for (const s in b.s) if (!a.s[s]) d.cikanSaha++;
    for (const k in a.k) { const o = b.k[k], n = a.k[k]; if (!o) { d.yeniKontrat++; continue; }
      if (String(o[1]) !== String(n[1]) && o[1] !== '' && n[1] !== '') d.tutarDegisen++;
      if (n[0] === 'Süre Sonu' && o[0] !== 'Süre Sonu') d.sureSonu++; }
    return d;
  }
  const d = { yeniKs: 0, cikanKs: 0, siraDegisen: 0, ankara: [], ayni: a.key === b.key };
  for (const n in a.ks) { const o = b.ks[n]; if (!o) { d.yeniKs++; continue; } if (o[1] !== a.ks[n][1]) d.siraDegisen++;
    if (a.ks[n][2] === 'Ankara') d.ankara.push([n, a.ks[n][1], o[1], Math.round((a.ks[n][0] - o[0]) * 100) / 100]); }
  for (const n in b.ks) if (!a.ks[n]) d.cikanKs++;
  d.ankara.sort((x, y) => x[1] - y[1]);
  return d;
}
// Önceki sürümün sayıları ile yeni sayılar arasındaki farklar (özet kartlarındaki "+13 Ekim'e göre")
export function delta(kind, s, p) {
  if (!p) return null;
  const keys = kind === 'saha' ? ['sites', 'kontrat', 'aktif', 'kira', 'bit90', 'tutarYok'] : ['ks', 'bolge', 'ort', 'ankOrt'];
  const o = {}; for (const k of keys) if (typeof s[k] === 'number' && typeof p[k] === 'number') o[k] = Math.round((s[k] - p[k]) * 100) / 100;
  if (kind === 'saha' && p.kira) o.kiraPct = Math.round((s.kira - p.kira) / p.kira * 1000) / 10;
  return o;
}
export async function activeOf(env, kind) {
  return env.DB.prepare('SELECT u.id, u.kind, u.period, u.label, u.summary, u.published, u.json_size, a.at, a.who FROM data_active a JOIN uploads u ON u.id = a.upload_id WHERE a.kind = ?').bind(kind).first();
}
export const newId = () => Date.now().toString(36) + '-' + randomKey(6).replace(/[^A-Za-z0-9]/g, 'x');
export async function logAct(env, id, kind, act, who) {
  await env.DB.prepare('INSERT INTO upload_log (upload_id, kind, act, who, at) VALUES (?, ?, ?, ?, ?)').bind(id, kind, act, who, Date.now()).run();
}
// Saklama: türe göre son KEEP sürüm (yayındaki her zaman kalır); ham Excel yalnız son KEEP_RAW sürümde.
export async function prune(env, kind) {
  const act = await env.DB.prepare('SELECT upload_id FROM data_active WHERE kind = ?').bind(kind).first();
  const rows = (await env.DB.prepare('SELECT id, raw_parts, raw_where FROM uploads WHERE kind = ? ORDER BY created DESC').bind(kind).all()).results || [];
  const st = [];
  rows.forEach((r, i) => {
    if (act && r.id === act.upload_id) return;
    if (i >= KEEP) { st.push(env.DB.prepare('DELETE FROM upload_parts WHERE id = ?').bind(r.id), env.DB.prepare('DELETE FROM uploads WHERE id = ?').bind(r.id)); return; }
    if (i >= KEEP_RAW && r.raw_parts && r.raw_where === 'd1') st.push(env.DB.prepare("DELETE FROM upload_parts WHERE id = ? AND part = 'raw'").bind(r.id), env.DB.prepare("UPDATE uploads SET raw_parts = 0, raw_where = 'silindi' WHERE id = ?").bind(r.id));
  });
  if (st.length) await env.DB.batch(st);
  if (env.VERI_R2) for (const r of rows.slice(KEEP)) { if (r.raw_where === 'r2') await env.VERI_R2.delete('veri/' + r.id + '.xlsx').catch(() => {}); }
}
