// E-posta: Barış'ın Gmail hesabındaki Google Apps Script köprüsü (MailApp; günde ~100 alıcı).
// Köprü yalnız @turkcell.com.tr alıcılarına gönderir; env.MAIL_URL + env.MAIL_KEY.
export async function sendMail(env, { to, subject, text, html }) {
  // Güvenlik kilidi: MAIL_ALLOW (virgüllü adres listesi) dışındaki alıcılara gönderilmez; '*' herkese açar.
  const allow = String(env.MAIL_ALLOW || 'brsakpnr@gmail.com').toLowerCase().split(',').map(x => x.trim());
  if (!allow.includes('*') && !allow.includes(String(to).toLowerCase())) return { ok: true, held: true };
  if (!env.MAIL_URL || !env.MAIL_KEY) throw new Error('E-posta köprüsü yapılandırılmamış.');
  const r = await fetch(env.MAIL_URL, { method: 'POST', redirect: 'follow', headers: { 'content-type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ key: env.MAIL_KEY, to, subject, text, html }) });
  const j = await r.json().catch(() => ({}));
  if (!j.ok) throw new Error('mail köprüsü: ' + (j.error || r.status));
  return j;
}
