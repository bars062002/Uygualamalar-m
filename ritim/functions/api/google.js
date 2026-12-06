import { json } from '../../lib/http.js';
import { newSession, userFromToken, bearer } from '../../lib/auth.js';
import { ensureMembers, ensureUserFor, logLogin, normEmail } from '../../lib/members.js';

// Google kimlik jetonunu (Google Identity Services) Google'ın tokeninfo ucu ile doğrular
async function verify(env, cred) {
  if (!env.GOOGLE_CLIENT_ID) throw new Error('cfg');
  const r = await fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(cred));
  if (!r.ok) return null;
  const t = await r.json();
  if (t.aud !== env.GOOGLE_CLIENT_ID || !['accounts.google.com', 'https://accounts.google.com'].includes(t.iss) || +t.exp * 1000 < Date.now()) return null;
  return { sub: t.sub, email: normEmail(t.email), verified: t.email_verified === 'true' || t.email_verified === true };
}
// POST /api/google {credential}            → bağlı Google hesabıyla giriş
// POST /api/google {credential, link:true} → (oturum açıkken) Google hesabını üyeye bağla
// POST /api/google {unlink:true}           → bağlantıyı kaldır
export async function onRequestPost({ request, env }) {
  await ensureMembers(env);
  let b; try { b = await request.json(); } catch { return json({ error: 'Geçersiz istek.' }, 400); }
  const me = await userFromToken(env, bearer(request));
  if (b.unlink) {
    if (!me) return json({ error: 'Oturum açın.', auth: true }, 401);
    await env.DB.prepare('UPDATE members SET gsub = NULL, gmail = NULL WHERE username = ?').bind(me.username).run();
    return json({ ok: true });
  }
  let g; try { g = await verify(env, String(b.credential || '')); } catch { return json({ error: 'Google girişi henüz yapılandırılmadı.' }, 503); }
  if (!g) return json({ error: 'Google doğrulaması başarısız.' }, 401);
  if (b.link) {
    if (!me) return json({ error: 'Oturum açın.', auth: true }, 401);
    const m = await env.DB.prepare('SELECT email FROM members WHERE username = ? AND active = 1').bind(me.username).first();
    if (!m) return json({ error: 'Bu hesap üye listesinde değil.' }, 403);
    const other = await env.DB.prepare('SELECT username FROM members WHERE gsub = ?').bind(g.sub).first();
    if (other && other.username !== me.username) return json({ error: 'Bu Google hesabı başka bir kullanıcıya bağlı.' }, 409);
    await env.DB.prepare('UPDATE members SET gsub = ?, gmail = ? WHERE email = ?').bind(g.sub, g.email, m.email).run();
    return json({ ok: true, gmail: g.email });
  }
  let m = await env.DB.prepare('SELECT * FROM members WHERE gsub = ? AND active = 1').bind(g.sub).first();
  if (!m && g.verified) m = await env.DB.prepare('SELECT * FROM members WHERE email = ? AND active = 1').bind(g.email).first();   // kurumsal adres Google hesabıysa
  if (!m) return json({ error: 'Bu Google hesabı henüz bağlı değil. İlk girişi kurumsal e-postanla yap, sonra Google’ı bağla.', unlinked: true }, 403);
  if (!m.gsub) await env.DB.prepare('UPDATE members SET gsub = ?, gmail = ? WHERE email = ?').bind(g.sub, g.email, m.email).run();
  const username = await ensureUserFor(env, m);
  await logLogin(env, username, m.email, 'google');
  const name = (await env.DB.prepare('SELECT name FROM users WHERE username = ?').bind(username).first())?.name || m.name;
  return json({ ok: true, token: await newSession(env, username), username, name, member: { email: m.email, ks: m.ks, bolge: m.bolge, rol: m.rol, google: true } });
}
