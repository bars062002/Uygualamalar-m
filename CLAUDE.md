# Ritim — çalışma notları

## Tasarım ve arayüz: UI UX Pro Max (zorunlu)
Arayüzü, görünümü ya da etkileşimi etkileyen her işte `.claude/skills/ui-ux-pro-max` becerisini kullan:
- Başlamadan `SKILL.md`'yi oku; denetimde `references/quick-reference.md` kurallarını uygula.
- Kontrol listesi: kontrast ≥ 4.5:1, dokunma alanı ≥ 44×44 px, giriş yazısı ≥ 16 px, emoji yerine çizgi simge,
  görünür odak çerçevesi, `prefers-reduced-motion`.

## Hareket ve dokunma: Apple Design (zorunlu)
Kaydırma, sürükleme, alt panel, yay animasyonu, basma geri bildirimi ya da geçiş içeren her işte `.claude/skills/apple-design` becerisini oku ve uygula (kaynak: github.com/emilkowalski/skills, MIT).
- Yay ekrandaki değerden başlar, parmağın hızını devralır; hareket hâlindeki öğe yakalanabilir.
- Karar konuma değil gidiş yönüne göre (momentum izdüşümü, d≈0,99); sınırda lastik direnç.
- Varsayılan yay sönüm 1,0 (sekmesiz); sekme yalnız fiskeden sonra (sönüm ≈0,8, tepki 0,3).
- Geri bildirim basışta anında; geri alınabilir işlemde "Geri al" bildirimi; "hareketi azalt" ve "saydamlığı azalt" ayarlarına uy.

## Site Asistan içindeki görünüm (16–17 Kasım 2026 kararları)
- Site Asistan'daki tema adı artık **Nöromorfik** (eski "Ritim" teması); bu uygulamanın adı "Ritim" olarak kalır.
- Bölüm sekmeleri (`.embed-nav`, sa-v630 başlık A, kullanıcı 9 Aralık 2026): başlık satırında sağda, simge + ad, yuva yok: her sekme düz zeminde ayrı **kabarık düğme** (sa-v638, Site Asistan üst menüsü gibi); gün şeridi (`hkDays`) kapalı, seçili sekme vurgu renginde kalın yazı; üst etiket/tarih yok. Görevler'de yeni görev + ara + Süzgeçler tek satır, listeler ve filtreler Süzgeçler panelinde (`ajTop`, `.aj-*`). Telefonda sekmeler başlığın altında tam genişlik, seçili simge + ad, diğerleri yalnız simge.
- Vurgu rengi ev sahibinden `accHex` ile gelir (paletin tepe tonu ya da seçili vurgu); seçili bölüm artık dolgu almaz, yalnız vurgu yazı (sa-v630).
- Nöromorfik + palet: yüzeyler nöromorfik gri kalır, yalnız vurgu/veri rengi değişir.

## Simetri ve tutarlı düzen (kullanıcı talebi, 17 Kasım 2026 — her işte zorunlu)
- **Sık düzen (23 Kasım 2026, kullanıcı kararı):** bilgisayarda hiçbir liste satırı tam genişliğe yayılmaz. Satırlar sık kartlara dönüşür ve ekran genişledikçe 2–3 sütuna dizilir (`repeat(auto-fill,minmax(300–420px,1fr))`); özet ve liste kartları yan yana. Kartın içinde bilgi ile düğmeler birbirine yakın durur (ör. Sahada OK / NOK yan yana, kartın altında). Yeni ekranda da sorulmadan uygulanır.
- Kullanıcı için simetri ve tutarlı tasarım "çok çok önemli": yeni özellik ya da özelleştirme ne kadar iyi olursa olsun mevcut tasarım diline ve düzene uymalı.
- Boş kalan alan bırakma: bir sütun kısa kalıyorsa içerik yan yana dizilir ya da alanı dolduracak şekilde yerleşir (ör. aday ayrıntısında fotoğraf + harita bilgi kartının altında yan yana, aynı boyda).
- Yan yana öğeler aynı boyda, aynı köşe yarıçapında, aynı aralıkla; hizalar ortak çizgide biter.
- Her işten önce ve sonra ekranı bilgisayar ve telefon boyutunda gözle kontrol et; asimetri, boşluk, tutarsız düğme/kart görünümü varsa sorulmadan düzelt ve kullanıcıya söyle.

## Proje kuralları
- Tek kaynak `ritim-gorevler.html`; değişiklikten sonra `node ritim/build.mjs` ile `ritim/public/index.html` üretilir (ikisi birlikte commit edilir).
- Ritim, Site Asistan içinde `?embed=1` ile iframe olarak açılır; `html.embed` kuralları orada geçerlidir.
- Ana dala birleştirince Cloudflare Workers Builds `ritim-app`'i yayınlar.
- Commit/PR'larda model adı geçmez.

## Yayın düzeni (kullanıcı onayı, 13 Kasım 2026)
- Değişiklikler dalda birikir; **günde en çok bir kez** ya da kullanıcı "yayınla" deyince ana dala birleştirilir (her sürüm, kurum ağında ~16 sn ilk açılış beklemesine yol açıyor).
- Uygulamayı bozan acil düzeltmeler hemen yayınlanabilir; kullanıcıya bildirilir.
- Her yayından önce kullanıcıya değişiklik listesi ve sürüm numarası verilir.
- PR açma ve birleştirme için ayrıca onay istenmez (kullanıcının kalıcı talimatı).

## Notlar kategorileri (sa-v550, kullanıcı 2 Aralık 2026 "BEĞENDİM YAPALIM")
- Not nesnesine yalnız `cat` eklenir: '' = otomatik (metinden çıkarılan kategori gösterilir, yazılmaz), '-' = kategorisiz, diğer = kategori adı. Başlık/metin/saha değişmez; eski sürüm `cat`'i tanımaz ama notu aynen okur (o sürümde düzenlenirse yalnız kategori düşer).
- Varsayılan: Saha · Kira · Kişiler · Toplantı · Kişisel; "+ Yeni" ile eklenen boş kategori o cihazda `ritim.noteCats`, notta kullanılınca her yerde görünür.
- Öneri (`ncHints`/`ncInfer`): saha alanı ya da metinde saha kodu (5 büyük harf ya da harf+rakam) → Saha (kod saha alanına yazılır), kira/ödeme/yenileme → Kira, toplantı/meet → Toplantı, telefon → Kişiler (başlık kişi anlatıyorsa öncelikli).
- Liste: çipler sarılır (kaydırma yok, boş varsayılan kategori gizli), Sabitlenen / Bu hafta / Daha önce, kartta kategori + saha kodu + sabit + Ara (tel). Editörde metnin altında öneri kutusu + Kategori çipleri. Hark'ta yazı ≥13 px, çip 44 px.

## sa-v551 (2 Aralık 2026, kullanıcı "tüm işleri yap ve tek pakette yayınla")
- Site Asistan Bugün › Notlarım kategori gösterir: `postSum` notlarına `c` (noteCat) ve `cc` (renk) eklendi.
- Özel kategori silinir (`ncDelete`, seçili özel kategoride "Kategoriyi sil"): boşsa hemen; notu varsa yerinde onay, notlar silinmez, `cat='-'` (Kategorisiz). Varsayılan beşli silinmez.
- Otomatik öneri yalnız bilinen saha kodunu saha sayar: kabuk `sa-sites` iletisiyle Sahalar verisindeki 5 karakterlik kodları yollar (`ritim.siteCodes`); liste yoksa metinden saha önerilmez. Görev ekleme alanında ayraçsız 5 büyük harf de (liste varsa) bilinen kod olmalı.
- Görev modülü (her tema): liste çipleri sarılır (yatay kaydırma yok), 12,5–12,8 px yazılar 13 px, yıldız / grup başlığı / filtre kaldırma ≥ 44 px, kategori çipi 44 px.

## sa-v589 · Site Asistan Aylık veri yükleme (6 Aralık 2026, şema 2)
- `lib/veri.js` + `functions/api/veri.js`: yalnız sahip (members admin + OWNER_EMAIL / OWNER_USER) yükler, yayınlar, geri alır; `GET /api/data-version` ve `GET /api/data/file` oturumu olan herkese. Tablolar kodda CREATE IF NOT EXISTS (`ensureVeri`) ve `ritim/migrations/0001_veri_yukleme.sql`.
- **CPU sınırı (ücretsiz plan, istek başına 10 ms):** sunucu büyük gövdeyi ayrıştırmaz, sıkıştırmaz, fark hesaplamaz — bunlar Site Asistan'da tarayıcıda. Akış: `POST /api/admin/upload` (≤64 KB özet: `sv:2`, özet sayılar, fark, parça beyanı; tutarlılık denetimi `checkStats`/`checkParts`) → `PUT /api/admin/upload/part?id=&p=&n=` (tek parça, base64 metin ≤500.000 karakter) → `POST /api/admin/upload/done` (parça sayısı + `length()` toplamı + gzip kuyruğu CRC32/ISIZE: yalnız ilk 4 ve son 16 karakter okunur). Okuma da parça parça (`/api/data/file?…&n=`, `/api/admin/upload/raw?id=&n=`), her istek tek parça çözer.
- Parçalar D1'de **TEXT (base64)**: D1 bağlaması BLOB'u okurken/yazarken Array.from ile sayı dizisine çevirir (MB başına on ms CPU). Yeni büyük veri saklarken de BLOB kullanma.
- Focus 12 parçaları: json (f12-sum.json), idx, mon (f12-ay.js), ds (f12-ds/<ay>.json); önceki ayların ham listeleri `summary.refs` ile başvurulur, `prune` bunları silmez. Ham Excel D1'de son 3 sürüm (R2 eklenmedi); JSON son 12 sürüm.
- **Yenileme · Tekrarlama** (`kira` türü, sa-v708): parçalar `json` (kira/index.json) + `ds` (o ayın kira/<ay>.dat içeriği); önceki yüklenen aylar `summary.refs` ile (f12 gibi), `data-version` `kira.ds` dönem → yükleme eşlemesini verir.
- Bu depo herkese açık: anahtar/sır yazılmaz; iş verisi (Excel, JSON) depoya konmaz.

## sa-v639 · Tek iskelet (9 Aralık 2026, kullanıcı)
- Hark düzeni her temada: `[data-tvar="hark"]` kuralları `:not([data-hk0])` kapısıyla geçer; renkler `--k-*` belirteçlerinden. Site Asistan `tools/birlik/birlik.py --ritim ritim-gorevler.html` ile dönüştürülür; Hark kuralı eklenince yeniden çalıştır.
- Cam: tek açık ton (Pencere ışığı), lacivert vurgu. Kart şeritleri vurgu renginde, Gecikmiş kırmızı; şeritte hale yok.


## sa-v795 · Site Asistan "Yeni" tema (20 Aralık 2026)
- Kabuk `sa-insets` iletisinde `yt` ('a' Açık | 'k' Koyu | '') ve `ytc` (vurgu tonları: ac, tx, fill, on, txon) gönderir; `ytApply` yalnız `yt` gelince `html[data-yt]` koyar ve `#rtYt` stilini (200 kimlikli `html.embed[data-yt]` öneki, her bildirim !important) bir kez ekler. `yt` anahtarı yoksa (eski kabuk) hiçbir şey değişmez; diğer temalar aynen kalır.
- Renkler: Açık zemin/kart #ECEDF1 + yumuşak kabarık gölge, yazı #1F2024 / #62656D; Koyu zemin #0B0C0E, kart #141518 + 1 px #1F2125, yazı #F2F2F3 / #8B8D94. Vurgu yalnız seçili sekme, onay, yıldız ve küçük vurgularda; Gecikmiş başlığı dolgusuz (--bad yazı), giriş alanları kart rengi + ince çerçeve.
- Kendi alt menüsü embed'de zaten gizli; alt boşluk kabuğun `#ytNav` yüksekliğinden gelen `--sa-bottom` ile.
