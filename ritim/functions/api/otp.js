import { json } from '../../lib/http.js';
import { newSession } from '../../lib/auth.js';
import { ensureMembers, normEmail, EMAIL_RE, ensureUserFor, logLogin, codeHash } from '../../lib/members.js';
import { sendMail } from '../../lib/mail.js';

const MIN = 60e3;
const mailBody = (code, name) => {
  const hi = name ? `Merhaba ${String(name).split(' ')[0]},` : 'Merhaba,';
  const text = `${hi}\n\nSite Asistan giriş kodun: ${code}\n\nKod 10 dakika geçerli. Bu isteği sen yapmadıysan e-postayı yok sayabilirsin.\n\nSite Asistan`;
  const html = `<div style="font-family:Arial,sans-serif;background:#E4E5E9;padding:28px"><div style="max-width:440px;margin:auto;background:#F1F2F5;border-radius:20px;padding:28px;color:#2E2F35">
<div style="width:52px;height:52px;border-radius:14px;background:#9B1C1C;color:#fff;font:800 24px Arial;line-height:52px;text-align:center">sa</div>
<p style="font-size:16px;margin:22px 0 6px">${hi}</p><p style="font-size:15px;margin:0 0 18px;color:#5E616B">Site Asistan giriş kodun:</p>
<div style="font:800 34px/1 Arial;letter-spacing:8px;color:#9B1C1C;margin-bottom:18px">${code}</div>
<p style="font-size:13px;color:#7A7D86;margin:0">Kod 10 dakika geçerli. Bu isteği sen yapmadıysan e-postayı yok sayabilirsin.</p></div></div>`;
  return { text, html };
};

// POST /api/otp {email} → izinli e-postaya 6 haneli kod;  POST /api/otp {email, code} → oturum
export async function onRequestPost({ request, env }) {
  await ensureMembers(env);
  let b; try { b = await request.json(); } catch { return json({ error: 'Geçersiz istek.' }, 400); }
  const email = normEmail(b.email), now = Date.now();
  if (!EMAIL_RE.test(email)) return json({ error: 'Geçerli bir e-posta yaz.' }, 400);
  const m = await env.DB.prepare('SELECT * FROM members WHERE email = ? AND active = 1').bind(email).first();
  if (b.code == null) {
    // Listede olmayan adrese de aynı yanıt (adres taraması olmasın), ama e-posta gönderilmez
    if (!m) { await new Promise(r => setTimeout(r, 500)); return json({ ok: true, wait: 60 }); }
    const o = await env.DB.prepare('SELECT * FROM otp WHERE email = ?').bind(email).first();
    if (o && now - o.sent < MIN) return json({ error: 'Yeni kod için biraz bekle.', wait: Math.ceil((MIN - (now - o.sent)) / 1000) }, 429);
    const inWin = o && now - o.win < 60 * MIN, nsent = inWin ? o.nsent + 1 : 1;
    if (nsent > 6) return json({ error: 'Çok fazla kod istendi. Bir saat sonra tekrar dene.' }, 429);
    const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1e6).padStart(6, '0');
    if (env.OTP_DEV === '1') { await env.DB.prepare('INSERT OR REPLACE INTO otp (email, h, exp, tries, sent, nsent, win) VALUES (?, ?, ?, 0, ?, 1, ?)').bind(email, await codeHash(email, code), now + 10 * MIN, now, now).run(); return json({ ok: true, wait: 60, dev: code }); }   // yalnız yerel deneme
    try { const r = await sendMail(env, { to: email, subject: `Site Asistan giriş kodun: ${code}`, ...mailBody(code, m.name) }); if (r && r.held) return json({ error: 'Bu adrese giriş kodu henüz açılmadı. Yöneticine haber ver.' }, 403); }
    catch (e) { console.log('otp mail', String(e)); return json({ error: 'Kod e-postası gönderilemedi. Biraz sonra tekrar dene.' }, 502); }
    await env.DB.prepare('INSERT OR REPLACE INTO otp (email, h, exp, tries, sent, nsent, win) VALUES (?, ?, ?, 0, ?, ?, ?)')
      .bind(email, await codeHash(email, code), now + 10 * MIN, now, nsent, inWin ? o.win : now).run();
    return json({ ok: true, wait: 60 });
  }
  const code = String(b.code).replace(/\D/g, '');
  const o = await env.DB.prepare('SELECT * FROM otp WHERE email = ?').bind(email).first();
  const bad = async msg => { await new Promise(r => setTimeout(r, 400)); return json({ error: msg }, 401); };
  if (!m || !o || o.exp < now) return bad('Kodun süresi doldu. Yeni kod iste.');
  if (o.tries >= 5) return bad('Çok fazla yanlış deneme. Yeni kod iste.');
  if (await codeHash(email, code) !== o.h) { await env.DB.prepare('UPDATE otp SET tries = tries + 1 WHERE email = ?').bind(email).run(); return bad('Kod yanlış.'); }
  await env.DB.prepare('DELETE FROM otp WHERE email = ?').bind(email).run();
  const username = await ensureUserFor(env, m);
  await logLogin(env, username, email, 'kod');
  const name = (await env.DB.prepare('SELECT name FROM users WHERE username = ?').bind(username).first())?.name || m.name;
  return json({ ok: true, token: await newSession(env, username), username, name, member: { email, ks: m.ks, bolge: m.bolge, rol: m.rol, google: !!m.gsub } });
}
