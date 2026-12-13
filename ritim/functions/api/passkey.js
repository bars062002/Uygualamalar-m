import { json } from '../../lib/http.js';
import { newSession, userFromToken, bearer, randomKey } from '../../lib/auth.js';
import { ensureMembers, memberByUser, logLogin } from '../../lib/members.js';

// Site Asistan sa-v687 · Face ID / Touch ID / Windows Hello (WebAuthn passkey).
// POST /api/passkey {op}
//   reg-opts (oturum)  → kayıt için challenge + kullanıcı bilgisi
//   reg      (oturum)  → {id, cd, ao, name} kaydı doğrular, açık anahtarı saklar
//   login-opts         → giriş challenge'ı (keşfedilebilir anahtar, kullanıcı adı gerekmez)
//   login              → {id, cd, ad, sig} imzayı doğrular, yeni oturum döner
//   list / del (oturum) → kayıtlı cihazlar / silme
const ORIGINS = ['https://site-asistan.brsakpnr.workers.dev', 'http://localhost:8791', 'http://localhost:8787'];
const enc = new TextEncoder();
const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = s => Uint8Array.from(atob(String(s || '').replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const sha256 = async b => new Uint8Array(await crypto.subtle.digest('SHA-256', b));
const eq = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

let ready = false;
async function schema(env) {
  if (ready) return;
  await env.DB.batch([
    env.DB.prepare('CREATE TABLE IF NOT EXISTS passkeys (id TEXT PRIMARY KEY, username TEXT NOT NULL, jwk TEXT NOT NULL, alg INTEGER NOT NULL, name TEXT, created INTEGER, last INTEGER)'),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS passkeys_user ON passkeys (username)'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS passkey_ch (ch TEXT PRIMARY KEY, username TEXT, at INTEGER)'),
  ]);
  ready = true;
}

// Küçük CBOR çözücü (attestationObject ve COSE anahtarı için yeterli)
function cbor(buf) {
  let p = 0; const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const len = ai => ai < 24 ? ai : ai === 24 ? buf[p++] : ai === 25 ? (p += 2, dv.getUint16(p - 2)) : ai === 26 ? (p += 4, dv.getUint32(p - 4)) : (() => { throw new Error('cbor') })();
  const item = () => {
    const b = buf[p++], mt = b >> 5, ai = b & 31;
    if (mt === 0) return len(ai);
    if (mt === 1) return -1 - len(ai);
    if (mt === 2) { const n = len(ai); const v = buf.slice(p, p + n); p += n; return v; }
    if (mt === 3) { const n = len(ai); const v = new TextDecoder().decode(buf.slice(p, p + n)); p += n; return v; }
    if (mt === 4) { const n = len(ai); const a = []; for (let i = 0; i < n; i++) a.push(item()); return a; }
    if (mt === 5) { const n = len(ai); const m = new Map(); for (let i = 0; i < n; i++) { const k = item(); m.set(k, item()); } return m; }
    if (mt === 7) return ai === 20 ? false : ai === 21 ? true : null;
    throw new Error('cbor');
  };
  return item();
}
function parseAuthData(ad) {
  const flags = ad[32], out = { rpIdHash: ad.slice(0, 32), up: !!(flags & 1), uv: !!(flags & 4), counter: new DataView(ad.buffer, ad.byteOffset + 33, 4).getUint32(0) };
  if (flags & 64) { const l = (ad[53] << 8) | ad[54]; out.credId = ad.slice(55, 55 + l); out.cose = cbor(ad.slice(55 + l)); }
  return out;
}
function coseToJwk(m) {
  const kty = m.get(1), alg = m.get(3);
  if (kty === 2 && alg === -7) return { alg, jwk: { kty: 'EC', crv: 'P-256', x: b64u(m.get(-2)), y: b64u(m.get(-3)), ext: true } };
  if (kty === 3 && alg === -257) return { alg, jwk: { kty: 'RSA', n: b64u(m.get(-1)), e: b64u(m.get(-2)), alg: 'RS256', ext: true } };
  throw new Error('alg');
}
// ES256 imzası DER gelir; WebCrypto r||s ister
function derToRaw(der) {
  let p = 2; if (der[1] & 0x80) p += der[1] & 0x7f;
  const int = () => { p++; const l = der[p++]; let v = der.slice(p, p + l); p += l; while (v.length > 32 && v[0] === 0) v = v.slice(1); const o = new Uint8Array(32); o.set(v, 32 - v.length); return o; };
  const r = int(), s = int(); const o = new Uint8Array(64); o.set(r); o.set(s, 32); return o;
}
async function takeChallenge(env, ch, username) {
  const row = await env.DB.prepare('SELECT username, at FROM passkey_ch WHERE ch = ?').bind(ch).first();
  await env.DB.prepare('DELETE FROM passkey_ch WHERE ch = ? OR at < ?').bind(ch, Date.now() - 300000).run();
  if (!row || row.at < Date.now() - 300000) return false;
  return username === undefined || row.username === username;
}
async function checkClient(env, cdB64, type, username) {
  const cdRaw = unb64u(cdB64), cd = JSON.parse(new TextDecoder().decode(cdRaw));
  if (cd.type !== type || !ORIGINS.includes(cd.origin)) return null;
  if (!(await takeChallenge(env, cd.challenge, username))) return null;
  return { cdRaw, origin: cd.origin };
}
async function newChallenge(env, username) {
  const ch = randomKey(32);
  await env.DB.prepare('INSERT INTO passkey_ch (ch, username, at) VALUES (?, ?, ?)').bind(ch, username || null, Date.now()).run();
  return ch;
}

export async function onRequestPost({ request, env }) {
  await schema(env);
  let b; try { b = await request.json(); } catch { return json({ error: 'Geçersiz istek.' }, 400); }
  const op = String(b.op || '');
  if (op === 'login-opts') return json({ ok: true, challenge: await newChallenge(env, null) });
  if (op === 'login') {
    try {
      const k = await env.DB.prepare('SELECT * FROM passkeys WHERE id = ?').bind(String(b.id || '')).first();
      if (!k) return json({ error: 'Bu cihaz anahtarı tanınmıyor. Google ile girip Ayarlar\'dan yeniden aç.', gone: true }, 401);
      const c = await checkClient(env, b.cd, 'webauthn.get'); if (!c) return json({ error: 'Doğrulama süresi doldu, yeniden dene.' }, 401);
      const ad = unb64u(b.ad), a = parseAuthData(ad);
      if (!eq(a.rpIdHash, await sha256(enc.encode(new URL(c.origin).hostname))) || !a.up) return json({ error: 'Doğrulama başarısız.' }, 401);
      const data = new Uint8Array(ad.length + 32); data.set(ad); data.set(await sha256(c.cdRaw), ad.length);
      const jwk = JSON.parse(k.jwk), sig = unb64u(b.sig);
      const ok = k.alg === -7
        ? await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']), derToRaw(sig), data)
        : await crypto.subtle.verify('RSASSA-PKCS1-v1_5', await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']), sig, data);
      if (!ok) return json({ error: 'Doğrulama başarısız.' }, 401);
      await ensureMembers(env);
      const m = await memberByUser(env, k.username);
      if (m && m.active === 0) return json({ error: 'Bu hesabın erişimi kapatıldı.' }, 403);
      await env.DB.prepare('UPDATE passkeys SET last = ? WHERE id = ?').bind(Date.now(), k.id).run();
      await logLogin(env, k.username, m ? m.email : '', 'passkey');
      const name = (await env.DB.prepare('SELECT name FROM users WHERE username = ?').bind(k.username).first())?.name || (m && m.name) || k.username;
      return json({ ok: true, token: await newSession(env, k.username), username: k.username, name, member: m ? { email: m.email, ks: m.ks, bolge: m.bolge, rol: m.rol, google: !!m.gmail } : null });
    } catch (e) { console.log('pkerr', e && e.stack); return json({ error: 'Doğrulama başarısız.' }, 401); }
  }
  const me = await userFromToken(env, bearer(request));
  if (!me) return json({ error: 'Oturum açın.', auth: true }, 401);
  if (op === 'reg-opts') {
    const ex = ((await env.DB.prepare('SELECT id FROM passkeys WHERE username = ?').bind(me.username).all()).results || []).map(x => x.id);
    return json({ ok: true, challenge: await newChallenge(env, me.username), user: { id: b64u(enc.encode(me.username)), name: me.username, displayName: me.name || me.username }, exclude: ex });
  }
  if (op === 'reg') {
    try {
      const c = await checkClient(env, b.cd, 'webauthn.create', me.username); if (!c) return json({ error: 'Kayıt süresi doldu, yeniden dene.' }, 400);
      const att = cbor(unb64u(b.ao)), ad = att.get('authData'), a = parseAuthData(ad);
      if (!eq(a.rpIdHash, await sha256(enc.encode(new URL(c.origin).hostname))) || !a.up || !a.credId) return json({ error: 'Kayıt doğrulanamadı.' }, 400);
      const { alg, jwk } = coseToJwk(a.cose), id = b64u(a.credId);
      await env.DB.prepare('INSERT OR REPLACE INTO passkeys (id, username, jwk, alg, name, created, last) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(id, me.username, JSON.stringify(jwk), alg, String(b.name || 'Cihaz').slice(0, 60), Date.now(), Date.now()).run();
      return json({ ok: true, id });
    } catch (e) { return json({ error: 'Kayıt doğrulanamadı.' }, 400); }
  }
  if (op === 'list') return json({ ok: true, items: ((await env.DB.prepare('SELECT id, name, created, last FROM passkeys WHERE username = ? ORDER BY created').bind(me.username).all()).results || []) });
  if (op === 'del') { await env.DB.prepare('DELETE FROM passkeys WHERE id = ? AND username = ?').bind(String(b.id || ''), me.username).run(); return json({ ok: true }); }
  return json({ error: 'Bilinmeyen işlem.' }, 400);
}
