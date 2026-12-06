# CodeV v2 — Devir Teslim Dosyası

Tarih: 2026-12-06 (v3.1.1) · Sürüm: 3.1.1 · Hazırlayan: Claude (claude.ai oturumu) · Proje sahibi: mrtcnrsln

Bu dosya, projeyi Claude Code'da (veya herhangi bir geliştirici ortamında) kaldığı yerden sürdürmek için gereken her şeyi içerir. Önce bu dosyayı, sonra `CLAUDE.md` dosyasını okuyun.

---

## 1. Amaç ve vizyon

**CodeV**, tarayıcıda ve Electron masaüstü uygulaması olarak çalışan, **gerçek zamanlı ortak kod düzenleme** aracıdır (Monaco Editor + WebSocket). Referans ürün: CodeTogether (kapalı kaynak; IDE eklentisi, LSP relay ve CRDT/Yjs kullanıyor — kaynağına erişilemedi).

**Tek kod tabanı, iki çalışma modu:**

| Mod | Komut | Kullanım |
|---|---|---|
| Client (P2P host) | `node server/index.js --mode client` | Biri kendi makinesinde host olur, ekip URL ile bağlanır, kurulum gerekmez |
| Server (kurumsal) | `node server/index.js --mode server` | Docker/VPS, merkezi kimlik doğrulama, yönetim paneli (`/admin`), LDAP/AD, code-server benzeri |

İstemciler hem tarayıcı hem Electron uygulaması olarak sunulur.

**Temel ilkeler**
1. **Kod editörü çekirdeği en önemli parçadır.** Eşzamanlı düzenlemede kayma, bozulma, kaybolan karakter olmamalı. Kullanıcı bunu defalarca vurguladı.
2. Her işletim sistemi desteklenmeli (Windows, macOS, Linux). `install.sh` POSIX olmalı; `install.ps1` saf ASCII olmalı.
3. Her istemci kendi çalışma dizinini (workspace) bağımsız açabilir. Terminal yalnızca host içindir.
4. Tema/yazı tipi kişiseldir (localStorage); paylaşılan ayarları yalnızca host değiştirebilir.

Arayüz ve kullanıcı iletişimi **Türkçedir**.

---

## 2. Mimari

```
codev2/
├─ server/
│  ├─ index.js              Mod tespiti, findFreePort, route kayıtları, WS kurulumu
│  ├─ ws/collaboration.js   WebSocket mesajları: oturum, sohbet, notlar, sürümler, terminal
│  ├─ ws/ydocs.js           Yjs belge yöneticisi: dosya başına Y.Doc, atomik yazım, discard ← ÇEKİRDEK
│  ├─ ws/yprotocol.js       İkili Yjs çerçeveleri (sync + awareness) aynı WS üzerinde
│  ├─ lib/security.js       Host tespiti, workspace kökleri, yol kaçışı koruması, config temizleme
│  ├─ routes/
│  │  ├─ auth.js            login/register/join/verify/config (JWT, bcryptjs, LDAP geri dönüşü)
│  │  ├─ files.js           ağaç (.gitignore duyarlı), oku/yaz/oluştur/yeniden adlandır/sil, drives, raw
│  │  ├─ git.js             simple-git sarmalayıcı (status/log/diff/commit/push/pull/clone/branch/stash)
│  │  ├─ admin.js           yalnızca server modu: kullanıcı/oturum/metrik
│  │  ├─ ldap.js            AD/OpenLDAP/FreeIPA/Samba ön ayarları (ldapts, lazy require)
│  │  ├─ search.js, formatter.js (Prettier), tasks.js
│  └─ store/config.js, watcher.js (chokidar)
├─ client/src/collab/       Yjs sağlayıcı + Monaco bağlayıcı (kaynak)
│  ├─ provider.js, monaco-binding.js, index.js
├─ client/public/
│  ├─ index.html, app.js (~1400 satır), themes.css (7 tema), admin.html
│  ├─ vendor/codev-yjs.js   Üretilen paket (npm run build:collab), repoya dahil
├─ scripts/                 build-collab.mjs, check.mjs
├─ test/                    node --test: fuzz, yeniden bağlanma, kalıcılık, güvenlik; e2e/ (Playwright)
├─ electron/main.js, preload.js   Gömülü sunucuyu fork eder, tray, menüler
├─ install.sh, install.ps1, fix-path.ps1, Dockerfile, docker-compose.yml, nginx.conf, .env.example
└─ package.json
```

### Önemli tasarım kararları
- **Yjs/CRDT** (`ws/ydocs.js`, `client/src/collab/`): açık her dosya için sunucuda bir `Y.Doc` (anahtar: mutlak yol). İçeriği **yalnızca sunucu** diskten tohumlar. İstemci `open_file` → sunucu `doc_open {docId, epoch}` → ikili sync adımları. Metin farkı yerine CRDT olduğu için eşzamanlı düzenleme her zaman yakınsar. Eski OT kodu tamamen kaldırıldı.
- **Epoch:** her `Y.Doc` örneğinin kimliği. Sunucu yeniden başlarsa epoch değişir; çevrimdışı düzenleme yapmış istemci sunucu kopyasını alır, kendi metnini tek bir metin değişikliği olarak yeniden uygular (ikilenme olmaz).
- **Geri alma:** `Y.UndoManager` (Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z ve Electron Edit menüsü) yalnızca kendi düzenlemelerinizi geri alır.
- **Discard:** son açık kaydetmeye (veya dosyanın açıldığı hale) döner ve hemen diske yazar; 2 sn'lik otomatik yazım artık bunu geri alamaz.
- **Dosya yazımı atomik:** `.codev_tmp_<ts>_<pid>` dosyasına yazılıp rename edilir, dosya izinleri korunur. 2 sn debounce ile otomatik yazım; açık kaydetme sürüm anlık görüntüsü alır (dosya başına en fazla 50, numaralar artık tekrar etmez). Sunucu SIGINT/SIGTERM ve Electron `shutdown` mesajında bekleyen yazımları boşaltır.
- **Dış değişiklik:** izleyici (chokidar) açık bir dosyanın diskte değiştiğini görürse metin paylaşılan belgeye uygulanır; sunucunun kendi yazımları yok sayılır (eski "yankı" hatası).
- **Kalıcılık:** geçmiş ve notlar `data/history.json` / `data/comments.json` (30 sn aralık + kaydetmede). Son istemci ayrılınca bekleyen yazımlar boşaltılır (flush).
- **Workspace:** `X-Workspace` başlığı (HTTP) ve `set_workspace` (WS) ile istemci başına; belgeler artık istemcinin workspace'ine göre çözülür. Misafirler yalnızca varsayılan workspace'i ve host'un açtığı klasörleri kullanabilir.
- **Oda şifresi:** oda şifresi varsa ya da hesaplar açıksa her API çağrısı ve WS bağlantısı geçerli token ister (`/api/auth/join` ile alınır; WS için `?token=`).
- **Host:** client modunda sunucunun çalıştığı makineden (loopback, yönlendirme başlığı olmadan) bağlanan kişi; server modunda `admin` rolü. Terminal, görevler (tasks), paylaşılan ayarlar ve her klasörü açma yalnızca host'a açık. Host ayrılınca kimse terfi etmez.
- **Sırlar:** `roomPassword`, `jwtSecret`, LDAP ayarları `data/server-config.json` içinde (0600); proje klasöründeki `.codevrc.json`'a yazılmaz, istemcilere gönderilmez. JWT sırrı verilmezse `data/jwt-secret` rastgele üretilir.
- **Git:** commit sırasında yerel `user.name/email` isteğin `author/email` alanından otomatik ayarlanır; pull açık `remote/branch` ile; clone `GIT_SSL_NO_VERIFY` (sslVerify:false) ve URL içine gömülü kimlik bilgisi destekler.
- **Terminal:** yalnızca host; Windows `cmd /c`, diğerleri `sh -c`; 30 sn zaman aşımı.
- **Port:** `findFreePort`; Electron sunucuyu `PORT_FILE`/`ELECTRON=1` ortam değişkenleriyle fork eder.
- **İlk kayıt olan kullanıcı admin olur.**

---

## 3. İlerleme durumu

### Tamamlanan (kullanıcı onayladı veya kodla doğrulandı)
- Karşılama akışı (host / katıl / şifre), oda şifresi zorunluluğu (kullanıcı onayı: "room password oldu")
- Gerçek zamanlı düzenleme, imleç/seçim paylaşımı, sohbet, takip modu
- Notlar (yorumlar): herkese görünür, satıra git dosyayı açar
- Sürüm geçmişi + diff: herkese görünür, kapatma çubuğu çalışıyor
- Bölünmüş editör (split), Emmet, görsel görüntüleyici
- Kaydedilmemiş kapatmada "iptal" → sunucuda `discard` (diskten yeniden yükle + yayın)
- Uzak işlemde imleç ofset dönüşümü (satır ekleme kaymasını azaltır)
- Git paneli (status/log/commit/push/pull/clone/branch/stash), SSL atlama, kimlik bilgisi alanları
- Kişisel tema/yazı tipi, paylaşılan ayarlar yalnızca host
- Yeniden boyutlandırma: kenar çubuğu, sağ panel, split, sohbet
- Server modu: admin paneli (özet, oturumlar, kullanıcılar, ayarlar, güvenlik, LDAP)
- Electron: tray (ağ IP'leri), tam menü, README ve kısayollar
- Kurulum betikleri (macOS/Linux/Windows), Docker, nginx

### Faz 1 (2026-12-05) — kodla ve testle doğrulandı
- Yjs/CRDT geçişi; `npm test` 21 test (fuzz 10×3×200, uzun fuzz `npm run test:fuzz` 50×3×500), iki tarayıcılı Playwright testi 13/13
- Bulunan ve kapanan kayma nedenleri: istemci uzak işlemi dönüştürmüyordu; seçip yazınca silme gönderilmiyordu (`_del`); otomatik yazım `fs_changed` ile modeli geri sarıyordu; Prettier sonucu paylaşılmıyordu; çoklu imleç ofsetleri; arka plan sekmeleri ve split paneli eskiyordu
- Güvenlik: WS kimlik doğrulaması, oda şifresinin API'de de uygulanması, `/login` ile şifre atlatma kapatıldı, sabit JWT sırrı kaldırıldı, host kuralı, yol kaçışı koruması, git clone hedefi, tasks yalnızca host, LDAP ayarları yalnızca admin, config'ten sır sızıntısı, kullanıcı listesinde XSS
- Open Folder boş dosya sorununun kök nedeni (WS belgesi sabit WORKSPACE'e göre açılıyordu) düzeltildi
- HTTPS arkasında `wss://`; nginx WS zaman aşımı; Docker artık gerçekten server modunda

### v3.1 (2026-12-06) — arayüz yenilemesi
- Yeni tasarım sistemi (`themes.css` sonundaki "v3.1 — TASARIM SİSTEMİ" bölümü), SVG ikonlar (`client/public/ui.js`), aktivite çubuğu, katlanabilir kenar çubuğu ve sağ panel, odak modu
- Yeni başlayanlar için: Başlarken sayfası (ilk adımlar listesi, ipuçları), 7 adımlı tanıtım turu, kavramlar sözlüğü, hata bildirimlerinde "ne yapmalı" ipucu, boş durum yönlendirmeleri
- Profesyoneller için: komut paleti (Ctrl+Shift+P / Ctrl+K, Ctrl+P'de `>`), Ctrl+B, Ctrl+J, yoğunluk seçenekleri, ipuçlarında kısayollar
- Testler: two-browsers 57/57 (12 yeni arayüz kontrolü), npm test 54, admin 7, LSP 6, electron 9

### v3.1.1 (2026-12-06) — Windows düzeltmeleri ve tek tık
- **Windows'ta dosya açınca donma:** Monaco Windows'ta modelleri CRLF açıyor; CRLF/karışık dosyada model ile Y.Text eşitlenemiyor, binding döngüde belgeyi büyütüyordu (>32MB mesaj sunucuyu düşürüyordu). Artık paylaşılan metin hep LF (`server/ws/ydocs.js`: `detectEol`, `toLF`, BOM ayrı), dosyanın CRLF'i/BOM'u yazarken geri konur; istemci modelleri LF'e sabit; binding'de döngü koruması; ws bağlantılarında `error` dinleyicisi. Testler: `test/line-endings.test.mjs`, `npm run test:e2e:eol` (Windows UA ile).
- **Tek tık:** `CodeV-Baslat.cmd/.command/.sh`; `install.ps1`/`install.sh` yarım `node_modules`'u algılayıp `npm ci` ile kurar, paketleri `require` ile doğrular, npm uyarılarını hata saymaz, gerçek portu `PORT_FILE` ile okuyup tarayıcıyı açar, varsayılan çalışma klasörü `~/CodeV-Projeler`.
- **Windows paketleri** Linux'ta üretilebiliyor: taşınabilir `.exe` ve `.zip` (wine gerekmez). NSIS kurucusu wine ister; bu sandbox'ta wine çöktüğü için kurucu Windows'ta `npm run electron:build:win` ile üretilmeli.
- npm 11 `allowScripts` (esbuild, electron-winstaller kapalı); `overrides.tar ^8.1.3` (yüksek açık). Kalan 11 orta açık yalnızca electron-builder geliştirme zincirinde (glob/minimatch), çalışan uygulamada 0.

### Çözülen hatalar (tekrar etmemesi için)
| Hata | Çözüm |
|---|---|
| macOS `mapfile`/`grep -P` yok | install.sh POSIX'e (awk/node) yeniden yazıldı |
| EADDRINUSE (3030) | `findFreePort`; Electron gerçek portu okur |
| Oda şifresi atlanıyor | `joinSession` her zaman `/api/info` kontrol eder |
| `notify is not defined` (restore_version) | Sunucudaki `notify` çağrısı kaldırıldı |
| Git "Author identity unknown" | Yerel kimlik otomatik ayarlanıyor |
| Git "no tracking information" | Pull açık remote+branch ile |
| Git clone SSL | sslVerify:false onay kutusu |
| Clone "destination exists" | Önceden kontrol |
| Windows: "Node.js hala bulunamadi" (Node 26, npm uyarıları) | `install.ps1` harici komutları `Invoke-Native` ile çalıştırır (stderr uyarısı hata sayılmaz, karar çıkış kodu); `fix-path.ps1` yalnızca Node yoksa "bulunamadı" der, diğer hatalarda gerçek mesajı gösterir |
| Diff'te çift kaydırma çubuğu / kapat düğmesi örtüşmesi | Kapatma çubuğu editör üstüne alındı, overviewRuler kaldırıldı |

---

## 4. Bilinen sorunlar ve eksikler (öncelik sırasıyla)

1. ~~Eşzamanlı düzenlemede kayma~~ — Faz 1'de Yjs ile çözüldü. ~~Notlar satır numarasına bağlı~~ — Faz 2'de `Y.RelativePosition` ile bağlandı (sunucu) ve Monaco dekorasyonu ile izleniyor (istemci).
2. ~~Git paneli kök uyuşmazlığı~~ — Faz 2: kök `git rev-parse --show-toplevel` ile bulunuyor, yollar workspace'e göre; klasörde birden çok depo varsa panel seçtiriyor (`?repo=`).
3. **Electron "Open Folder"**: Faz 2'de menü ve "Browse…" düğmesi aynı `openFolderPath()` akışına bağlandı (yetki kaydı + `set_workspace` + git/ağaç yenileme; tırnaklı klasör adlarında JS enjeksiyonu kapatıldı). Sonradan açılan klasörler de izleniyor. **Gerçek Electron penceresinde elle doğrulanmadı** (bu ortamda masaüstü yok).
4. ~~Discard/flush zamanlaması~~ — Faz 1'de düzeltildi ve test edildi.
5. **Git paketlenmemiş:** gömülü ikili yerine net uyarı seçildi: panel platforma göre kurulum komutu gösteriyor, git 30 sn'de bir yeniden aranıyor (yeniden başlatma gerekmez); kurulum betikleri uyarıyor.
6. **Test edilmeyenler:** gerçek Active Directory, `npm run electron:build` (Faz 4). Docker/nginx/OpenLDAP Faz 3'te test edildi. Docker server modunda hesaplar kapalıyken kimse host değildir (terminal/paylaşılan ayar yok); `AUTH_ENABLED=true` ile ilk kayıt olan admin olur.
13. ~~Git rotaları varsayılan WORKSPACE~~ — Faz 2'de istemci workspace'ine bağlandı.
14. ~~Kurucular Node 18~~ — Faz 2: en az 20, kurulan 22 (Windows MSI sürümü nodejs.org'dan bulunuyor).
7. ~~Sekme genişliği~~ — Faz 2: sekmenin sağ kenarı sürüklenir (tüm sekmeler, hatırlanır), çift tık sıfırlar.
8. ~~Git kimlik bilgisi~~ — Faz 2: uzak depo isteyince pencere açılıyor; bilgi `GIT_ASKPASS` yardımcısıyla yalnızca o git sürecine veriliyor (diske/URL'ye yazılmaz), "1 saat hatırla" sunucu belleğinde. SSH için ajan anahtarları kullanılır, etkileşimli SSH sorusu beklenmez.
9. **Terminal:** komutu yalnızca host çalıştırır (v3: çıktı herkese canlı akar, `shareTerminal` ile kapatılabilir); Windows'ta Unix komutları (`ip`, `ssh`) doğal olarak çalışmaz. Her kullanıcıya yalıtılmış terminal yok (konteyner gerekir).
10. Diff'te Monaco'nun iç çift kaydırma çubuğu kalıntıları olabilir.
11. **Tasks paneli** kullanıcı için anlaşılır değil; açıklama/onboarding eksik.
12. Yeniden bağlanma: Faz 1'de çevrimdışı düzenleme birleştirme eklendi. Sayfa **yenilenirse** gönderilmemiş çevrimdışı düzenlemeler kaybolur (yerel kalıcılık yok, `y-indexeddb` eklenebilir).

---

## 5. Yapılacaklar listesi (yol haritası)

### Faz 1 — Editör çekirdeği (önce bu)
- [x] OT'yi Yjs/CRDT ile değiştir (belge başına `Y.Doc`, Monaco bağlama, imleç farkındalığı `awareness`)
- [x] Sunucuda Y.Doc + diske atomik yazım + sürüm anlık görüntüleri (Y.Doc durumu diske değil bellekte, 10 dk tutulur; sunucu yeniden başlarsa epoch ile metin birleştirme)
- [x] Otomatik test: 3 sanal istemci aynı satırda rastgele ekleme/silme (fuzz)
- [x] Yeniden bağlanma ve çevrimdışı düzenleme birleştirme
- [x] Discard/flush yarışlarını testle doğrula
- [x] Ek: WS kimlik doğrulaması, host kuralı, yol kaçışı, sır yönetimi, XSS

### Faz 2 — Hata kapatma
- [x] Git kök tespiti (`--show-toplevel`), dal/log doldurma, çoklu depo seçimi
- [x] Electron Open Folder (tek akış; Electron'da elle doğrulanmalı)
- [x] Git ikilisi için net uyarı + kurulum komutu
- [x] Sekme genişliği sürükleme
- [x] Etkileşimli git kimlik bilgisi (Credential UI, `GIT_ASKPASS`)
- [x] Ek: notlar `Y.RelativePosition` ile satıra bağlı, görsel önizleme token/CSP, sonradan açılan klasörlerin izlenmesi, misafirin host yolu yoklaması kapatıldı

### Faz 3 — Kurumsal
- [x] Docker/compose/nginx uçtan uca test (`npm run test:docker`: TLS, wss upgrade, SIGTERM ile yazma, gerçek IP, nginx oran sınırı, uid 1000)
- [x] LDAP gerçek dizinle test (OpenLDAP konteyneri, `npm run test:ldap`), grup → erişim/rol eşleme (tam eşleşme, grup araması, AD iç içe grup seçeneği). **Active Directory ile test edilmedi.**
- [x] Admin paneli: oturum sonlandırma (Disconnect / Sign out = token iptali), metrik grafikleri, denetim günlüğü
- [x] Oran sınırlama (giriş, katılım, kayıt, WS bağlantısı, en fazla kullanıcı), JWT iptali (`data/revocations.json`), HTTPS/TLS rehberi (`docs/TLS.md`) ve doğrudan TLS (`TLS_CERT`/`TLS_KEY`)
- [x] Ek: kayıt ilk hesaptan sonra kapalı; hesaplar açıkken `/join` yalnızca misafir izni varsa; rol her istekte güncel okunur; kullanıcı adı doğrulama; admin panelinde XSS; LDAP bind parolasının her kayıtta silinmesi; misafirlerin `tasks` ayarını değiştirebilmesi; konteyner root çalışıyordu

### Faz 4 — Masaüstü paketleme
- [x] `electron/icon.ico|icns|png` + tepsi simgesi (`scripts/make-icons.py`)
- [x] Electron 29 → 45, electron-builder 24 → 26; Linux AppImage derlendi ve sanal ekranda test edildi (`test/e2e/electron.e2e.mjs`). **Windows/macOS paketleri bu ortamda derlenemedi** (wine / macOS gerekir) — `docs/DESKTOP.md`
- [x] Otomatik güncelleme (electron-updater, generic feed; adres verilmezse kapalı)
- [ ] Kod imzalama — sertifika gerekir; adımlar `docs/DESKTOP.md`
- [x] Ek: uygulama verisi paket dışına (`userData/data`), sunucu portu IPC ile (sabit 3030 yoklaması başka programı bulabiliyordu), tek örnek kilidi, dış bağlantılar tarayıcıda, son klasör hatırlanır, kapatmayı sessizce engelleyen `beforeunload` düzeltildi, askpass paket içinden çalışır
- [x] Ek: güvenlik açıklı bağımlılıklar (simple-git 4 kritik, glob 15, ldapts 8, uuid kaldırıldı) → `npm audit --omit=dev` 0; arama/değiştir istemci workspace'inde, worker + zaman sınırıyla (ReDoS), açık belgeleri paylaşılan doküman üzerinden değiştirir

### v2.1 — Birlikte çalışma, temalar, Türkçe arayüz (2026-12-06)
- [x] Yalnızca izleme izni (genel + kişi bazında), oturumdan çıkarma, "beni izleyin", not dizileri, sohbet bağlantıları, hızlı aç, davet adresleri, otomatik kayıt göstergesi — `docs/FEATURES.md`
- [x] Tema motoru (`client/public/theme.js`): 14 tema + tema düzenleyici + içe/dışa aktarma; kişisel tercihler yalnızca tarayıcıda
- [x] İstemci hataları: sekme kapatınca herkesin değişikliğini silme, yeniden bağlantıda çift sohbet, ağaç yenilenince klasörlerin kapanması, boş belgeyle fark, ham yama görünümü, misafir tercihlerinin ortak ayara yazılması
- [x] Testler: `test/session.test.mjs` (6), iki tarayıcı e2e 36/36

### v3.0 — CodeTogether düzeyine doğru (2026-12-06)
- [x] Davet bağlantıları: rol (düzenler/izler), süre, kullanım sayısı, iptal (iptal edilince katılanlar çıkarılır, anahtarları geçersiz) — `server/lib/invites.js`, `POST /api/auth/invite`, `/api/invites`
- [x] Paylaşılan önizleme: host'un yerel web sunucusu herkesin panelinde (port başına proxy, WebSocket/HMR, çerezle erişim, `CODEV_PREVIEW_PORTS`) — `server/lib/preview.js`, `/api/previews`
- [x] Paylaşılan terminal: host'un komut/görev çıktısı herkese canlı (`shareTerminal` ile kapatılabilir)
- [x] Yönetim paneli Türkçe + seçili tema
- [x] Testler: `test/v3.test.mjs` (3), iki tarayıcı e2e 45/45, admin 7/7

### Faz 5 — Özellikler
- [x] LSP köprüsü (/lsp; TS/JS hazır, Python/Go/Rust/C++ kuruluysa): tamamlama, hover, imza, tanıma git, tanılar — docs/FEATURES.md
- [x] Çoklu kök workspace (@ad/yol, data/mounts.json; dosya/ortak düzenleme/arama/git/görev/LSP)
- [ ] Her kullanıcı için kısıtlı/sandbox terminal — yapılmadı (konteyner yalıtımı gerekir); terminal host'a özel kalıyor
- [x] Tasks paneli: istemci klasöründe + eklenen klasörlerde, canlı çıktı, ■ durdur (süreç ağacı), pnpm/yarn/bun tespiti

---

## 6. Çalıştırma ve test

```bash
npm install
npm run client      # P2P host modu  → http://localhost:3030 (dolu ise otomatik başka port)
npm run server      # kurumsal mod   → /admin paneli
npm run electron    # masaüstü
docker-compose up   # server modu (.env.example → .env)
npm test            # 54 test, ~25 sn (LSP testleri typescript-language-server/pyright yoksa atlanır)
npm run test:fuzz   # uzun fuzz (50 tohum × 500 işlem)
npm run test:e2e    # iki tarayıcı (Playwright gerekir, dosyanın başına bakın)
npm run test:e2e:lsp  # LSP + çoklu klasör tarayıcıda
npm run build:collab  # client/src/collab değişince paketi yeniden üret
npm run check       # node --check tüm JS
```
Ortam değişkenleri `.env.example` içinde (PORT, MODE, JWT sırrı vb.). `ldapts` isteğe bağlı bağımlılıktır.

## 7. Test kontrol listesi (kullanıcı testlerinden)

- [ ] İki tarayıcı, aynı dosya, aynı satırda eşzamanlı yazma → kayma yok
- [ ] Biri üste satır ekler, diğerinin imleci doğru kalır
- [ ] Oda şifresi boş bırakılıp katılma reddedilir
- [ ] Sekme kapatma kimsenin değişikliğini silmez; durum çubuğu "✓ diske yazıldı" gösterir
- [ ] Davet et → ağ adresi diğer bilgisayardan açılır; "Katılanlar düzenleyebilir" kapalıyken misafir yazamaz
- [ ] Tema seç / tema düzenleyicide renk değiştir → yalnızca kendi ekranınızda değişir
- [ ] Ctrl+P hızlı aç, sohbette `dosya.js:3` bağlantısı, "Beni izleyin"
- [ ] Geçmiş/notlar tüm kullanıcılarda görünür; geri yükleme hatasız
- [ ] Git: klon (SSL atlama dahil), commit, push, pull, dal listesi dolu
- [ ] Windows/macOS/Linux kurulum betikleri
- [ ] Server modu: ilk kullanıcı admin, LDAP girişi, admin paneli
- [ ] Sayfa yenileme sonrası oturum korunur
- [ ] Davet bağlantısı (Yalnızca izler, 1 kullanım) başka bilgisayarda açılır, ikinci açılışta reddedilir; İptal edince kişi çıkarılır
- [ ] `npm run dev` ile açılan bir proje Önizleme sekmesinde misafirde görünür, kaydedince sıcak yeniden yükleme çalışır (gerekirse güvenlik duvarında `CODEV_PREVIEW_PORTS` aralığını açın)
- [ ] Host terminalde komut çalıştırınca misafir çıktıyı görür
- [ ] İlk açılışta tanıtım turu çıkar; Yardım (?) menüsünden tekrar açılır
- [ ] Ctrl+Shift+P komut paleti, Ctrl+B kenar çubuğu, Ctrl+J sağ panel, odak modu (Esc ile çıkış)

## 8. Teslim paketinin içeriği
`codev2-final.zip`: tüm kaynak kod + `HANDOFF.md` + `CLAUDE.md` + `package-lock.json` + üretilmiş `client/public/vendor/codev-yjs.js`. `node_modules`, log ve `data/` dahil değildir; `npm install` ile oluşur.
