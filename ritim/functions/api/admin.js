import { json } from '../../lib/http.js';
import { ensureMembers, normEmail, EMAIL_RE } from '../../lib/members.js';
const ROLES = new Set(['kullanici', 'yonetici', 'admin']);
const isAdmin = async (env, u) => (await env.DB.prepare("SELECT 1 FROM members WHERE username = ? AND rol = 'admin' AND active = 1").bind(u).first()) || (env.ADMIN_USERS || '').split(',').map(s => s.trim()).includes(u);

// GET /api/admin → üyeler + son 30 gün giriş istatistiği (yalnız admin)
export async function onRequestGet({ env, data }) {
  await ensureMembers(env);
  if (!await isAdmin(env, data.user.username)) return json({ error: 'Yetkin yok.' }, 403);
  const members = (await env.DB.prepare('SELECT email, name, ks, bolge, rol, username, gmail, active, created, last FROM members ORDER BY bolge, name').all()).results || [];
  const since = Date.now() - 30 * 864e5;
  const logins = (await env.DB.prepare('SELECT username, COUNT(*) n, MAX(at) last FROM login_log WHERE at > ? GROUP BY username').bind(since).all()).results || [];
  const daily = (await env.DB.prepare("SELECT date(at/1000,'unixepoch','+3 hours') d, COUNT(DISTINCT username) n FROM login_log WHERE at > ? GROUP BY d ORDER BY d").bind(since).all()).results || [];
  return json({ members, logins, daily });
}
// POST /api/admin {members:[{email,name,ks,bolge,rol,username?,active?}], replace?:false} → toplu ekle/güncelle
export async function onRequestPost({ request, env, data }) {
  await ensureMembers(env);
  if (!await isAdmin(env, data.user.username)) return json({ error: 'Yetkin yok.' }, 403);
  let b; try { b = await request.json(); } catch { return json({ error: 'Geçersiz istek.' }, 400); }
  const list = Array.isArray(b.members) ? b.members.slice(0, 2000) : [];
  const bad = [], st = [];
  for (const x of list) {
    const email = normEmail(x.email), rol = ROLES.has(x.rol) ? x.rol : 'kullanici';
    if (!EMAIL_RE.test(email)) { bad.push(x.email); continue; }
    st.push(env.DB.prepare(`INSERT INTO members (email, name, ks, bolge, rol, username, active, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(email) DO UPDATE SET name = excluded.name, ks = excluded.ks, bolge = excluded.bolge, rol = excluded.rol, username = COALESCE(excluded.username, members.username), active = excluded.active`)
      .bind(email, String(x.name || '').slice(0, 80), String(x.ks || x.name || '').slice(0, 120), String(x.bolge || '').slice(0, 40), rol, x.username || null, x.active === 0 ? 0 : 1, Date.now()));
  }
  for (let i = 0; i < st.length; i += 50) await env.DB.batch(st.slice(i, i + 50));
  return json({ ok: true, saved: st.length, bad });
}
