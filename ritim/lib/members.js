// Site Asistan üyeleri: izinli kurumsal e-postalar, bölge, rol. Giriş kodu (OTP) ve Google bağlama.
import { randomKey, sha, hashPassword, USER_RE } from './auth.js';
let ready = false;
export async function ensureMembers(env) {
  if (ready) return;
  await env.DB.batch([
    env.DB.prepare('CREATE TABLE IF NOT EXISTS members (email TEXT PRIMARY KEY, name TEXT, ks TEXT, bolge TEXT, rol TEXT NOT NULL DEFAULT \'kullanici\', username TEXT, gsub TEXT, gmail TEXT, active INTEGER NOT NULL DEFAULT 1, created INTEGER, last INTEGER)'),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS members_user ON members (username)'),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS members_gsub ON members (gsub)'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS otp (email TEXT PRIMARY KEY, h TEXT NOT NULL, exp INTEGER NOT NULL, tries INTEGER NOT NULL DEFAULT 0, sent INTEGER NOT NULL, nsent INTEGER NOT NULL DEFAULT 1, win INTEGER NOT NULL)'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS login_log (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT, email TEXT, how TEXT, at INTEGER)'),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS login_log_at ON login_log (at)'),
  ]);
  // Sahip (Barış): yönetici, Ankara, mevcut Ritim hesabına bağlı
  if (env.OWNER_EMAIL && env.OWNER_USER) await env.DB.prepare("INSERT OR IGNORE INTO members (email, name, bolge, rol, username, active, created) VALUES (?, ?, 'Ankara', 'admin', ?, 1, ?)").bind(normEmail(env.OWNER_EMAIL), env.OWNER_NAME || 'Sahip', env.OWNER_USER, Date.now()).run();
  ready = true;
}
export const normEmail = s => String(s || '').trim().toLowerCase();
export const EMAIL_RE = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/;
export const trFold = s => String(s || '').toLocaleLowerCase('tr-TR').replace(/ı/g, 'i').replace(/ş/g, 's').replace(/ğ/g, 'g').replace(/ü/g, 'u').replace(/ö/g, 'o').replace(/ç/g, 'c');
export async function memberByUser(env, username) {
  return env.DB.prepare('SELECT email, name, ks, bolge, rol, gmail, active FROM members WHERE username = ?').bind(username).first();
}
// Üyenin Ritim hesabı yoksa açılır (şifresiz: rastgele özet). Görev/Not/Kira işaretleri bu kullanıcı adına bağlı.
export async function ensureUserFor(env, m) {
  if (m.username && await env.DB.prepare('SELECT 1 FROM users WHERE username = ?').bind(m.username).first()) return m.username;
  let base = trFold(m.email.split('@')[0]).replace(/[^a-z0-9._-]/g, '').slice(0, 28) || 'uye';
  if (base.length < 3) base = base + 'uye';
  let u = base, i = 1;
  while (await env.DB.prepare('SELECT 1 FROM users WHERE username = ?').bind(u).first()) u = base + (++i);
  if (!USER_RE.test(u)) u = 'u' + randomKey(6).toLowerCase().replace(/[^a-z0-9]/g, 'x');
  const { salt, hash } = await hashPassword(randomKey(24));
  await env.DB.prepare('INSERT INTO users (username, name, salt, hash, qkey, created) VALUES (?, ?, ?, ?, ?, ?)').bind(u, m.name || u, salt, hash, randomKey(24), Date.now()).run();
  await env.DB.prepare('UPDATE members SET username = ? WHERE email = ?').bind(u, m.email).run();
  return u;
}
export async function logLogin(env, username, email, how) {
  await env.DB.batch([
    env.DB.prepare('INSERT INTO login_log (username, email, how, at) VALUES (?, ?, ?, ?)').bind(username, email || null, how, Date.now()),
    env.DB.prepare('UPDATE members SET last = ? WHERE username = ?').bind(Date.now(), username),
  ]);
}
export const codeHash = (email, code) => sha(email + ':' + code);
