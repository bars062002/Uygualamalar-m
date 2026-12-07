-- Site Asistan · Aylık veri yükleme (sa-v589, şema 2: parçalar base64 METİN, gzip ve fark tarayıcıda). D1 'ritim' (c34b265d-5467-48a1-ab11-05c0182a0aee).
-- Worker aynı tabloları ilk yönetici isteğinde CREATE IF NOT EXISTS ile kurar (lib/veri.js ensureVeri);
-- bu dosya elle/önceden uygulamak için. UZAKTAN UYGULAMA ONAYSIZ YAPILMAZ:
--   npx wrangler d1 execute ritim --remote --file=ritim/migrations/0001_veri_yukleme.sql
CREATE TABLE IF NOT EXISTS uploads (id TEXT PRIMARY KEY, kind TEXT NOT NULL, period TEXT, label TEXT, fname TEXT, fsize INTEGER, nrows INTEGER, summary TEXT, status TEXT NOT NULL DEFAULT 'taslak', who TEXT, created INTEGER, published INTEGER, unpublished INTEGER, json_size INTEGER, parts TEXT, raw_parts INTEGER NOT NULL DEFAULT 0, raw_where TEXT, sv INTEGER);
CREATE INDEX IF NOT EXISTS uploads_kind ON uploads (kind, created);
CREATE TABLE IF NOT EXISTS upload_parts (id TEXT NOT NULL, part TEXT NOT NULL, n INTEGER NOT NULL, data TEXT, PRIMARY KEY (id, part, n));
CREATE TABLE IF NOT EXISTS data_active (kind TEXT PRIMARY KEY, upload_id TEXT NOT NULL, at INTEGER, who TEXT);
CREATE TABLE IF NOT EXISTS upload_log (id INTEGER PRIMARY KEY AUTOINCREMENT, upload_id TEXT, kind TEXT, act TEXT, who TEXT, at INTEGER);
