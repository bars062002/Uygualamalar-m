// Workers entry point: the same app and API as the Pages project, for hosting on workers.dev.
// Static files come from ./public; /api requests reuse the Pages Functions handlers.
import { onRequest as guard } from './functions/api/_middleware.js';
import { onRequestGet as sync } from './functions/api/sync.js';
import { onRequestPost as batch } from './functions/api/batch.js';
import { onRequestPost as quick, onRequestGet as quickGet } from './functions/api/quick.js';
import { onRequestPost as register } from './functions/api/register.js';
import { onRequestPost as login } from './functions/api/login.js';
import { onRequestGet as meGet, onRequestPost as mePost } from './functions/api/me.js';
import { onRequestPost as claim } from './functions/api/claim.js';
import { onRequestPost as filePost, onRequestGet as fileGet, onRequestDelete as fileDel } from './functions/api/file.js';
import { onRequestGetKey as pushKey, onRequestPostSub as pushSub, onRequestPostUnsub as pushUnsub, onRequestPostTest as pushTest, onRequestGetStatus as pushStatusGet } from './functions/api/push.js';
import { onRequestPost as taskPost } from './functions/api/task.js';
import { onRequestGet as vaultGet, onRequestPost as vaultPost, onRequestPut as vaultPut, onRequestDelete as vaultDel } from './functions/api/vault.js';
import { onRequestPost as vaultUnlock } from './functions/api/vault-unlock.js';
import { onRequestGet as kiraGet, onRequestPost as kiraPost } from './functions/api/kira.js';
import { onRequestGet as islerGet, onRequestPost as islerPost } from './functions/api/isler.js';
import { onRequestGet as ekipGet, onRequestPost as ekipPost } from './functions/api/ekip.js';
import { onRequestGet as ilkiraGet, onRequestPost as ilkiraPost } from './functions/api/ilkira.js';
import { runSchedule } from './lib/push.js';
import { runBackup } from './lib/backup.js';
import { onRequestGet as backupGet, onRequestPost as backupPost } from './functions/api/backup.js';
import { onRequestGet as profileGet, onRequestPost as profilePost } from './functions/api/profile.js';
import { onRequestPost as otpPost } from './functions/api/otp.js';
import { onRequestPost as googlePost } from './functions/api/google.js';
import { onRequestPost as passkeyPost } from './functions/api/passkey.js';
import { onRequestGet as adminGet, onRequestPost as adminPost } from './functions/api/admin.js';
import { onUploadPost, onUploadGet, onPartPut, onDonePost, onIdxGet, onRawGet, onListGet, onPublishPost, onRollbackPost, onDiscardPost, onVersionGet, onFileGet } from './functions/api/veri.js';
import { ensureSchema } from './lib/auth.js';
import { json } from './lib/http.js';

const routes = { 'POST /api/passkey': passkeyPost, 'GET /api/profile': profileGet, 'POST /api/profile': profilePost, 'GET /api/sync': sync, 'POST /api/batch': batch, 'POST /api/quick': quick, 'GET /api/quick': quickGet, 'POST /api/register': register, 'POST /api/login': login, 'GET /api/me': meGet, 'POST /api/me': mePost, 'POST /api/claim': claim, 'POST /api/file': filePost, 'GET /api/file': fileGet, 'DELETE /api/file': fileDel, 'GET /api/push/key': pushKey, 'POST /api/push/sub': pushSub, 'POST /api/push/unsub': pushUnsub, 'POST /api/push/test': pushTest, 'GET /api/push/status': pushStatusGet, 'POST /api/task': taskPost, 'GET /api/backup': backupGet, 'POST /api/backup': backupPost, 'GET /api/vault': vaultGet, 'POST /api/vault': vaultPost, 'PUT /api/vault': vaultPut, 'DELETE /api/vault': vaultDel, 'POST /api/vault-unlock': vaultUnlock, 'GET /api/kira': kiraGet, 'GET /api/ilkira': ilkiraGet, 'POST /api/ilkira': ilkiraPost, 'POST /api/kira': kiraPost, 'GET /api/isler': islerGet, 'POST /api/isler': islerPost, 'GET /api/ekip': ekipGet, 'POST /api/ekip': ekipPost, 'POST /api/otp': otpPost, 'POST /api/google': googlePost, 'GET /api/admin': adminGet, 'POST /api/admin': adminPost,
  /* sa-v589 · Aylık veri yükleme */ 'POST /api/admin/upload': onUploadPost, 'GET /api/admin/upload': onUploadGet, 'PUT /api/admin/upload/part': onPartPut, 'POST /api/admin/upload/done': onDonePost, 'GET /api/admin/upload/idx': onIdxGet, 'GET /api/admin/upload/raw': onRawGet, 'GET /api/admin/uploads': onListGet, 'POST /api/admin/publish': onPublishPost, 'POST /api/admin/rollback': onRollbackPost, 'POST /api/admin/discard': onDiscardPost, 'GET /api/data-version': onVersionGet, 'GET /api/data/file': onFileGet };

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (!pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    const handler = routes[`${request.method} ${pathname}`];
    const ctx = { request, env, data: {} };
    ctx.next = () => (handler ? handler(ctx) : json({ error: 'Bulunamadı.' }, 404));
    return guard(ctx);
  },
  // Bildirimler: saatli görev hatırlatmaları ve 08:30 günün özeti (wrangler.toml → triggers)
  async scheduled(event, env, ctx) {
    if (!env.DB) return;
    ctx.waitUntil(ensureSchema(env).then(() => Promise.all([runSchedule(env), runBackup(env).catch(e => console.log('yedek', String(e)))])));
  },
};
