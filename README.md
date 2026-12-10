# ⬡ CodeV: Ortak Kod Editörü

[![Son sürüm](https://img.shields.io/github/v/release/mrtcnrsln/codev?label=s%C3%BCr%C3%BCm)](https://github.com/mrtcnrsln/codev/releases/latest)
[![Lisans: MIT](https://img.shields.io/badge/lisans-MIT-green.svg)](LICENSE)
[![Node.js >= 20](https://img.shields.io/badge/node-%3E%3D20-brightgreen.svg)](https://nodejs.org/)

Ekibinle aynı kod üzerinde, aynı anda çalışmanı sağlayan, tarayıcıda ve masaüstünde çalışan bir kod editörü.
İki şekilde kullanılır:

- **Kendi bilgisayarında (P2P host):** CodeV'yi açarsın, ekip arkadaşların sana davet bağlantısıyla katılır. Bilgisayarında tek oturum olur: seninki.
- **Sunucuda (sunucu sürümü):** Docker ya da systemd ile; herkes kendi hesabıyla (yerel, LDAP, Active Directory) girer ve sunucuda kendi oturumlarını açar. Yönetim paneli, kotalar, denetim kaydı ve metriklerle. Ayrıntı: [docs/SERVER.md](docs/SERVER.md).

Ürün sitesi: [codev.mrtcnrsln.com](https://codev.mrtcnrsln.com)
Güncel sürüm: **3.2.3**. İndirmeler: [Releases › Latest](https://github.com/mrtcnrsln/codev/releases/latest).

**Öne çıkanlar**
- Yjs (CRDT) ile çakışmasız ortak düzenleme. Bağlantı koparsa yazmaya devam edersin, dönünce birleşir.
- Rol ve süre sınırlı davet bağlantıları; "yalnızca izler" (view-only) izni.
- Oturumu tek tıkla sonlandırma (herkes bilgilendirilir) ve başka birinin oturumuna davet bağlantısını yapıştırarak katılma; masaüstü uygulaması sen başlatmadan kimseyi içeri almaz.
- Paylaşılan önizleme: host'un çalıştırdığı web sunucusunu (ör. `npm run dev`) herkes kendi panelinde görür.
- Paylaşılan terminal: host'un komutları ve çıktıları herkesin ekranında canlı akar.
- Dil sunucuları (LSP): TypeScript/JavaScript hazır gelir; Python, Go, Rust, C/C++ kuruluysa kullanılır.
- Çoklu klasör, Görevler paneli, Git paneli, 14 tema ve tema düzenleyici, komut paleti, tanıtım turu ve kavramlar sözlüğü.
- Sunucu sürümünde: herkesin kendi oturumları (üyeler, davet, kişi başına kota, disk sınırı), hesaplar ve roller, LDAP / Active Directory, denetim kaydı, metrik grafikleri, HTTPS, Docker ve systemd paketi.
- Güvenlik: başkasının bilgisayarında oturum başlatılamaz; adres tek başına yetmez (davet bağlantısı ya da oda parolası gerekir); istenirse her katılım host'un onayını bekler; masaüstü uygulaması oturum kapalıyken ağdan hiç erişilemez.

Tüm özelliklerin sürüm sürüm ayrıntısı: [docs/FEATURES.md](docs/FEATURES.md).

---

## İçindekiler
- [Kurulum](#-kurulum)
- [Çalıştırma modları](#️-çalıştırma-modları)
- [Ortam değişkenleri](#ortam-değişkenleri)
- [Sunucu kurulumu (Docker)](#-sunucu-kurulumu-docker)
- [Masaüstü uygulaması](#-masaüstü-uygulaması-electron)
- [Kimlik doğrulama](#-kimlik-doğrulama)
- [Özellikler](#-özellikler)
- [Kısayollar](#️-kısayollar)
- [Test](#-test)
- [Proje yapısı](#-proje-yapısı)
- [Bilinen sınırlar](#️-bilinen-sınırlar)
- [Lisans](#-lisans)

---

## 🚀 Kurulum

### En kolayı: hazır uygulama (Node.js gerekmez, komut yok)

Dosyaları [Releases › Latest](https://github.com/mrtcnrsln/codev/releases/latest) sayfasındaki **Assets** bölümünden indir.

| Sistem | Dosya | Kurma | Kaldırma |
|---|---|---|---|
| Windows | Windows zip'i (içinde `CodeV-Kurulum-3.2.3.exe`) | Zip'i aç, `CodeV-Kurulum-3.2.3.exe` dosyasına çift tıkla › İleri › Bitir. Yönetici izni istemez. Masaüstü ve Başlat menüsü kısayolu oluşur. SmartScreen uyarırsa **Ek bilgi › Yine de çalıştır**. | Ayarlar › Uygulamalar › CodeV › Kaldır (ya da Başlat › CodeV › CodeV'yi Kaldır). Projelerine dokunmaz. |
| Linux (Ubuntu/Debian) | `CodeV-3.2.3-linux-amd64.deb` | Çift tıkla › Yazılım Merkezi › Yükle. Uygulamalar menüsünde CodeV görünür. | Yazılım Merkezi › Yüklü › CodeV › Kaldır |
| Linux (diğer) | `CodeV-3.2.3-linux-x86_64.AppImage` | Kurulum yok: sağ tık › Özellikler › "Çalıştırılabilir", sonra çift tıkla. | Dosyayı sil |
| macOS | yok | Hazır `.dmg` henüz yok. Kaynak koddan çalıştır (aşağıda) ya da bir Mac'te `npm run electron:build:mac` ile üret. | |

Windows kurulumu kullanıcı klasörüne yapılır (`%LOCALAPPDATA%\Programs\CodeV`).

### Kaynak koddan: çift tıklanan başlatıcılar

1. Bu sayfada **Code › Download ZIP** ile kaynağı indir ve bir klasöre aç.
2. Sistemine uygun başlatıcıya çift tıkla:

| Sistem | Başlatıcı |
|---|---|
| Windows | `CodeV-Baslat.cmd` |
| macOS | `CodeV-Baslat.command` (ilk seferde sağ tık › Aç) |
| Linux | `CodeV-Baslat.sh` |

Başlatıcı:
- Node.js yoksa ya da 20'den eskiyse kurar (Windows'ta winget veya resmi kurulum dosyası, macOS'ta Homebrew veya nvm, Linux'ta paket yöneticisi veya nvm).
- Paketleri kurar; yarım kalmış bir kurulumu algılayıp temizden kurar.
- CodeV'yi başlatır ve tarayıcıyı açar.

Varsayılan çalışma klasörü `~/CodeV-Projeler` (Windows'ta `C:\Users\<ad>\CodeV-Projeler`). Başka bir klasörü uygulamanın içinden **Klasör aç** ile açabilirsin. Komut satırından açmak için:

```bash
./install.sh /proje/klasoru 3030                                            # Linux / macOS (klasör, port)
powershell -ExecutionPolicy Bypass -File install.ps1 -Workspace C:\proje -Port 3030   # Windows
```

Elle kurmak istersen (Node.js 20 veya üstü):

```bash
npm install
npm start            # http://localhost:3030 (3030 doluysa sıradaki boş port)
```

Tarayıcı açılınca ekibinle **Davet et** penceresindeki bağlantıyı paylaş.

---

## ⚙️ Çalıştırma Modları

```bash
# P2P host (varsayılan): kendi makinende çalışır, ekip bağlantıyla katılır
npm start                          # = node server/index.js --mode client

# Enterprise sunucu: hesaplar, yönetim paneli (/admin), LDAP, metrikler
npm run server                     # = node server/index.js --mode server
```

Mod `MODE` ortam değişkeniyle de seçilir; `MODE` verilmişse `--mode`'dan önce gelir.

| | P2P host (`client`) | Sunucu (`server`) |
|---|---|---|
| Host kimdir | CodeV'nin çalıştığı makinede tarayıcıyı açan kişi | `admin` rolündeki kullanıcılar; her oturumun sahibi kendi oturumunu yönetir |
| Kaç oturum | Tek: host'un oturumu. Başka bilgisayardan yeni oturum başlatılamaz. | Herkes kendi oturumlarını açar (kota ile) |
| Katılım | Davet bağlantısı ya da oda parolası (adres tek başına yetmez); isteğe bağlı host onayı | Hesap (yerel veya LDAP/AD) ile üye olarak, oturumun davet bağlantısıyla |
| Yönetim paneli | yok | `/admin` |

### Ortam değişkenleri

| Değişken | Varsayılan | Açıklama |
|---|---|---|
| `PORT` | `3030` | Dinleme portu. Doluysa bir sonraki boş port kullanılır. |
| `MODE` | `client` (Docker: `server`) | `client` = P2P host, `server` = Enterprise |
| `WORKSPACE` | çalışılan klasör | Paylaşılan çalışma klasörü |
| `AUTH_ENABLED` | `false` (Docker: `true`) | `true`: hesapla giriş zorunlu. Yönetim paneli ve kendi oturumları için gerekir. |
| `ROOM_PASSWORD` | boş | Oturuma katılmak için oda parolası |
| `JWT_SECRET` | boş | Boşsa ilk açılışta rastgele üretilir ve `data/jwt-secret` içinde saklanır |
| `SERVER_NAME` | `CodeV` | Arayüzde görünen sunucu adı |
| `TLS_CERT`, `TLS_KEY` | boş | İkisi de PEM dosyası olarak verilirse sunucu doğrudan HTTPS/WSS dinler |
| `TRUST_PROXY` | kapalı | `1`: gerçek istemci IP'si proxy'nin `X-Forwarded-For` başlığından alınır. Yalnızca tüm trafik bir ters proxy'den geliyorsa açın. |
| `CODEV_PUBLIC_URL` | boş | Davet bağlantılarında kullanılacak dış adres (ör. `https://codev.sirket.com`) |
| `CODEV_PREVIEW_PORTS` | sistemin verdiği boş portlar | Paylaşılan önizleme proxy portları için sabit aralık (ör. `41000-41020`) |
| `CODEV_LOGIN_MAX` | `10` | IP+kullanıcı başına 15 dakikada hatalı giriş sınırı |
| `CODEV_WS_PER_MIN` | `60` | IP başına dakikada WebSocket bağlantı denemesi |
| `CODEV_DATA_DIR` | `./data` | Hesaplar, sürüm geçmişi, notlar, davetler, denetim kaydı |
| `CODEV_AUTO_SNAPSHOT_MS` | `600000` (10 dk) | Ctrl+S yapılmasa da uzun düzenlemelerde otomatik sürüm aralığı |
| `CODEV_AUDIT_MAX_BYTES` | `10485760` (10 MB) | Denetim kaydı bu boyutu geçince döndürülür |
| `CODEV_SEARCH_TIMEOUT_MS` | `10000` | Proje geneli aramanın süre sınırı |
| `CODEV_LSP_MAX` | `8` | Aynı anda çalışabilecek en fazla dil sunucusu |
| `CODEV_LSP_IDLE_MS` | `1800000` (30 dk) | Kullanılmayan dil sunucusunun kapanma süresi |
| `CODEV_LSP_<AD>` | boş | Bir dil sunucusunun komutunu değiştirir, ör. `CODEV_LSP_PYTHON="/opt/pylsp"` (`<AD>`: `TYPESCRIPT`, `PYTHON`, `GO`, `RUST`, `CPP`) |
| `CODEV_ADMIN_USER`, `CODEV_ADMIN_PASSWORD` | boş | Sunucu sürümü: ilk açılışta oluşturulan yönetici hesabı (verilmezse ilk kayıt olan yönetici olur) |
| `CODEV_SPACE_QUOTA` | `5` | Sunucu sürümü: kişi başına en fazla oturum |
| `CODEV_SPACE_MAX_MB` | `0` | Sunucu sürümü: oturum başına disk sınırı (MB); aşılınca oturum salt okunur |
| `CODEV_SPACE_CREATE` | `all` | Sunucu sürümü: `admins` = yalnızca yöneticiler oturum açar |
| `CODEV_SHARED_WORKSPACE` | `true` | Sunucu sürümü: `false` = kullanıcılar ortak `WORKSPACE` klasörünü görmez |
| `CODEV_SPACES_DIR` | `data/spaces` | Sunucu sürümü: oturum klasörleri (WORKSPACE'in dışında olmalı) |
| `LDAP_URL` ve `LDAP_*` | boş | LDAP / Active Directory ([docs/SERVER.md](docs/SERVER.md#ldap--active-directory)) |
| `CODEV_NETWORK` | boş (masaüstü: `session`) | `session`: oturum kapalıyken yalnızca 127.0.0.1 dinlenir, ağ adresleri oturum başlayınca açılır |
| `CODEV_BIND` | `0.0.0.0` | Dinlenecek adres (ör. `127.0.0.1`: yalnızca bu bilgisayar / ters proxy) |
| `CODEV_UPDATE_URL` | boş | Yalnızca masaüstü uygulaması: otomatik güncelleme adresi ([docs/DESKTOP.md](docs/DESKTOP.md)) |

`.env` dosyasını yalnızca Docker Compose okur. Docker olmadan çalıştırırken değişkenleri komutun önüne yaz (ör. `PORT=4000 npm start`; Windows PowerShell'de `$env:PORT=4000; npm start`).
Docker Compose ayrıca `CODEV_BIND` (3030'un dinlendiği adres, varsayılan `0.0.0.0`), `HTTP_PORT` ve `HTTPS_PORT` (nginx, varsayılan 80/443) değişkenlerini okur. Şablon: [.env.example](.env.example). Compose, konteynere yalnızca `docker-compose.yml` içinde listelenen değişkenleri geçirir (`CODEV_LSP_*`, `CODEV_DATA_DIR` gibi diğerleri için o listeye satır ekle).

---

## 🏢 Sunucu Kurulumu (sunucu sürümü)

Herkes kendi hesabıyla girer ve sunucuda kendi oturumlarını açar; ayrıntılı kılavuz: [docs/SERVER.md](docs/SERVER.md).

```bash
# Docker
cp .env.example .env
#    .env içinde: CODEV_ADMIN_PASSWORD=<güçlü parola>  (ilk yönetici "admin"); LDAP/AD için LDAP_* satırları
docker compose up -d
#    http://sunucu:3030 › giriş › Oturumlarım › Yeni oturum aç.  Yönetim paneli: /admin

# Docker olmadan (Linux, systemd): Releases'teki CodeV-Sunucu-<sürüm>.tar.gz
sudo ./deploy/install-server.sh
```

- Projeler `./workspace` klasöründe, CodeV verileri `codev-data` adlı Docker biriminde tutulur.
- Konteyner ayrıcalıksız `node` kullanıcısıyla (uid 1000) çalışır; `./workspace` bu kullanıcı tarafından yazılabilir olmalı.
- İmajda Git kuruludur. `docker compose stop` bekleyen düzenlemeleri diske yazdıktan sonra kapanır.
- Docker'da "localhost" konteynerin kendisidir: paylaşılan önizleme yalnızca konteyner içinde çalışan sunucuları gösterir. Önizlemeyi dışarı açmak için `CODEV_PREVIEW_PORTS` aralığını `docker-compose.yml` içindeki `ports:` listesine de ekle.

### HTTPS (canlı ortam)

```bash
# Sertifikaları ssl/cert.pem ve ssl/key.pem olarak koy; .env içinde TRUST_PROXY=1 ve CODEV_BIND=127.0.0.1
docker compose --profile production up -d
```

Hazır `nginx.conf`: 80 → 443 yönlendirme, HTTP/2, HSTS, WebSocket, giriş uçlarına oran sınırı.
Let's Encrypt, doğrudan TLS (`TLS_CERT`/`TLS_KEY`) ve kendinden imzalı sertifika seçenekleri: [docs/TLS.md](docs/TLS.md).

### İnternetten erişim (sunucu kurmadan)

Kendi bilgisayarındaki oturumu internete açmak için bir tünel kullanılabilir. Bu durumda oda parolası ya da davet bağlantısı kullan, adresi de `CODEV_PUBLIC_URL` ile ver.

```bash
cloudflared tunnel --url http://localhost:3030     # Cloudflare Tunnel
ngrok http 3030                                    # ngrok
```

---

## ⚡ Masaüstü Uygulaması (Electron)

Masaüstü uygulaması kendi içinde CodeV sunucusunu P2P host modunda başlatır ve bir pencerede açar.

- **Açılış:** her zaman karşılama ekranı gelir: **Yeni oturum başlat**, **Bir oturuma katıl** ve (daha önce bir oturumdaysan) **Kaldığın yerden devam et**. Sen başlatana ya da devam edene kadar CodeV yalnızca `127.0.0.1` adresini dinler: ağdan hiç erişilemez. Yani CodeV'yi yalnızca birine katılmak için açtığında kendi klasörün ağa açılmaz; oturumu sonlandırınca ağ yeniden kapanır.
- **Tek oturum:** bilgisayarında yalnızca senin oturumun olur. Adresini bilen biri karşılama ekranını açsa bile "Yeni oturum başlat" görmez ve sunucu bunu reddeder; içeri yalnızca senin gönderdiğin davet bağlantısıyla (ya da oda parolasıyla) girer.
- **Birine katılmak:** Oturum › **Oturuma katıl…** (`Ctrl+Shift+J`) ya da karşılama ekranında **Bir oturuma katıl**. Arkadaşının gönderdiği adresi ya da davet bağlantısını (`http://192.168.1.10:3030/?invite=…`) yapıştır; oturum aynı pencerede açılır. Dönmek için Oturum › **Kendi oturumuma dön**.
- **Oturumu sonlandır:** Oturum menüsü, tepsi menüsü, sağ üstteki güç düğmesi ya da komut paleti. Bağlı herkes "Oturum sona erdi" mesajı alır, davet bağlantıları ve oda parolası iptal edilir, kaydedilmemiş değişiklikler diske yazılır.
- **Pencereyi kapatınca:** kimse bağlı değilse CodeV kapanır. Bağlı biri varsa sorar: **Arka planda çalışsın** (tepside kalır, katılımcılar devam eder) ya da **Oturumu sonlandır ve çık**. Seçim hatırlanabilir; Oturum › Pencere kapatılınca menüsünden değiştirilir. Arka plandayken pencereyi tepsi simgesinden ya da CodeV'yi yeniden başlatarak açarsın; tamamen kapatmak için tepside **Çıkış**.

```bash
npm install                    # electron ve electron-builder geliştirme bağımlılıklarında
npm run electron               # geliştirme modunda çalıştır

npm run electron:build:win     # Windows: taşınabilir exe + zip, ardından kurulum sihirbazı (CodeV-Kurulum-<sürüm>.exe)
npm run electron:build:linux   # Linux: AppImage + .deb
npm run electron:build:mac     # macOS: dmg + zip (yalnızca bir Mac'te)
```

Çıktılar `dist/` klasörüne gelir. Windows kurulum sihirbazı (`installer/windows.nsi`, `scripts/build-win-installer.sh`) Linux'ta da wine olmadan derlenir.
Verilerin yeri, kod imzalama ve otomatik güncelleme: [docs/DESKTOP.md](docs/DESKTOP.md).

---

## 🔐 Kimlik Doğrulama

### Yerel hesaplar (sunucu modu, `AUTH_ENABLED=true`)
- `CODEV_ADMIN_USER` / `CODEV_ADMIN_PASSWORD` verilirse ilk yönetici bu hesaptır. Verilmezse ilk kayıt olan kullanıcı **admin** olur; sonrasında kendi kendine kayıt kapalıdır (Yönetim › Ayarlar › "Kendi kendine kayda izin ver" ile açılabilir). Hesapları admin oluşturur.
- Yönetim › Kullanıcılar: ekle, sil, rol değiştir. Rol değişikliği anında geçerli olur.
- Şifre sıfırlama ve hesap silme, kullanıcının tüm açık oturumlarını sonlandırır.
- Hesaplar açıkken misafirler yalnızca "Misafir erişimine izin ver" açıksa girebilir.
- Hatalı girişler IP+kullanıcı başına sınırlanır (429 + `Retry-After`).

### LDAP / Active Directory
Yönetim paneli › **LDAP / AD** ya da ortam değişkenleri (`LDAP_URL`, `LDAP_TYPE=ad`, `LDAP_BASE_DN`, `LDAP_BIND_DN`, `LDAP_BIND_PASSWORD`, `LDAP_ALLOWED_GROUPS`, `LDAP_ADMIN_GROUPS`; ayrıntı: [docs/SERVER.md](docs/SERVER.md#ldap--active-directory)). LDAP/AD hesapları da kendi oturumlarını açar ve birbirini üye olarak ekler. Active Directory, OpenLDAP, FreeIPA ve Samba 4 için hazır ön ayar düğmeleri vardır. Bağlantı ve giriş testi panelden yapılır. LDAP başarısız olursa yerel hesaplara düşülür.

| Sistem | Kullanıcı filtresi |
|---|---|
| Active Directory | `(sAMAccountName={{username}})` |
| OpenLDAP | `(uid={{username}})` |
| FreeIPA | `(uid={{username}})` |
| Samba 4 | `(sAMAccountName={{username}})` |

- **Grup → erişim ve rol:** "İzin verilen gruplar" (boşsa Base DN altındaki herkes) ve "Yönetici grupları" listelerine grubun DN'i ya da yalnızca CN'i yazılır. Eşleşme tamdır (`codev-users`, `codev-users-old` ile eşleşmez).
- Kullanıcıda `memberOf` yoksa (memberOf eklentisi olmayan OpenLDAP, posixGroup) gruplar `member` / `uniqueMember` / `memberUid` ile aranır. Active Directory'de iç içe gruplar için "İç içe gruplar" seçeneği açılır.
- Boş parolayla giriş (anonim bind) her zaman reddedilir.
- Gerçek OpenLDAP ile test edildi; gerçek Active Directory ile henüz denenmedi.

### Oturumu sonlandırmak, ayrılmak, başka oturuma katılmak (P2P host)
- **Host:** sağ üstteki güç düğmesi › **Oturumu sonlandır…** (ya da komut paleti, masaüstünde Oturum ve tepsi menüsü). Bağlı herkes bilgilendirilip çıkarılır, davet bağlantıları ve oda parolası iptal edilir, eski misafir anahtarları geçersiz olur. Host yeni oturum başlatana kadar başka bilgisayarlardan gelen istekler `403` ile reddedilir.
- **Misafir:** güç düğmesi › **Oturumdan ayrıl**. Karşılama ekranındaki **Kaldığın yerden devam et** ile geri dönülür.
- **Başka birine katılmak:** güç düğmesi › **Başka bir oturuma katıl…**. Host isen önce kendi oturumun sonlandırılır (onay sorulur).
- Sayfayı yenilemek (F5) oturumda tutar; uygulamayı ya da sekmeyi yeniden açınca karşılama ekranı gelir. Sunucu modunda (hesaplar) her zamanki gibi doğrudan girilir.

### Davet bağlantıları ve oda parolası
- **Adres tek başına yetmez (3.2.2):** P2P oturumuna başka bir bilgisayardan yalnızca davet bağlantısıyla ya da oda parolasıyla girilir. Başka bilgisayardan oturum başlatma, parolasız katılma ve anahtarsız API/WebSocket/dil sunucusu/önizleme istekleri sunucuda reddedilir.
- **Parola yalnızca sayfayı veren host'a gider (3.2.3):** Tarayıcıda host'un sayfasındaki **Oturum adresi** o host'a sabittir. Başka bir adres yazılırsa tarayıcı o adresin kendi sayfasını açar; parola oraya buradan gönderilmez.
- **Host onayı:** Davet et › **Katılmadan önce onayımı iste**. Bağlantısı ya da parolası doğru olan kişi de host "Kabul et" diyene kadar bekler (en çok 5 dakika, **Vazgeç** ile çıkabilir); host ekranında katılma isteği kartı çıkar. Reddedilen, yanıtsız kalan ya da vazgeçilen istekte tek kullanımlık davet bağlantısı yanmaz.
- **"Katılanlar düzenleyebilir" kapalıyken** düzenleme bağlantısıyla gelenler de yalnızca izler; kişiye özel izin Katılımcılar listesinden verilir.
- **Davet et › Davet bağlantısı:** rol (Düzenleyebilir / Yalnızca izler), süre (1 saat, 1 gün, 7 gün, süresiz) ve kullanım sayısı seçilir. Bağlantıyı açan kişi yalnızca adını yazar. İptal edilen bağlantıyla katılmış herkes oturumdan çıkarılır.
- **Oda parolası:** Yönetim › Güvenlik, uygulamada Ayarlar › Oturum ya da `.env` içinde `ROOM_PASSWORD`. Parola ayarlıysa tüm API çağrıları ve WebSocket bağlantısı da `/api/auth/join` ile alınan anahtarı ister.

---

## ✨ Özellikler

Ayrıntılı liste: [docs/FEATURES.md](docs/FEATURES.md).

### Editör
| Özellik | Ayrıntı |
|---|---|
| Monaco Editor | VS Code'un editör motoru (0.44); dosya uzantısından 30'dan fazla dil tanınır |
| Dil sunucuları (LSP) | Otomatik tamamlama, üzerine gelince bilgi, imza yardımı, tanıma git (F12), hata işaretleri. TS/JS hazır; Python (pyright), Go (gopls), Rust (rust-analyzer), C/C++ (clangd) kuruluysa |
| Bölünmüş editör | `Ctrl+\` ya da sağ tık › Yan bölmede aç |
| Biçimlendirme | Prettier: `Shift+Alt+F`, isteğe bağlı kaydederken biçimlendir (JS, TS, CSS/SCSS/Less, HTML, JSON, Markdown, YAML, GraphQL) |
| Kod parçacıkları | JS, TS, Python, HTML, CSS için 25 hazır parçacık; `.codevrc.json` içindeki `snippets` ile kendi parçacıkların |
| Görünüm | Mini harita, yapışkan kaydırma, kod katlama, çoklu imleç (`Alt+tık`), satır kaydırma, bitişik harfler |
| Fark görünümü | Dosyayı git HEAD ile (commit yoksa son sürümle) yan yana karşılaştırır; sağ taraf canlıdır |
| Satır sonları | Dosyanın LF/CRLF ve BOM'u korunur; durum çubuğunda görünür |
| Resim görüntüleyici | PNG, JPG, GIF, WEBP, SVG |

### Birlikte çalışma
| Özellik | Ayrıntı |
|---|---|
| Anlık eşitleme | Yjs (CRDT): aynı satırda aynı anda yazınca bile kayma olmaz; çevrimdışı yazılanlar dönünce birleşir |
| Geri al | `Ctrl+Z` yalnızca kendi düzenlemelerini geri alır |
| Uzak imleç ve seçim | Her kişi kendi renginde; dosya ağacında ve sekmelerde kim nerede görünür |
| Takip et / Beni izleyin | Birini takip edince onun açtığı dosya ve imleci izlenir; host herkesi kendisini izlemeye çağırabilir |
| İzinler | "Katılanlar düzenleyebilir" kapalıyken herkes izler; kişi bazında düzenleme izni verilir; host birini oturumdan çıkarabilir |
| Notlar | `Ctrl+G` ile satıra not; yanıtla, çözüldü / yeniden aç; kenar işaretleri |
| Sohbet | `dosya.js:12` bağlantıları, `@ad` ile seslenme, kod blokları, "Seçimi paylaş" (`Ctrl+Shift+C`) |
| Paylaşılan önizleme | Host'un yerel web sunucusu (ör. port 5173) herkesin panelinde; en fazla 10 port |
| Paylaşılan terminal | Komutu yalnızca host çalıştırır, çıktıyı herkes canlı görür (Ayarlar › Oturum › Terminali paylaş ile kapatılır) |
| Otomatik kayıt | Değişiklikler yaklaşık 2 saniyede diske yazılır |

### Proje araçları
- **Dosya gezgini:** oluştur, yeniden adlandır, sil, yolu kopyala; `.gitignore`'a göre `node_modules`, `.git`, `dist` gizlenir; dışarıdan değişen dosyalar otomatik yenilenir; Windows'ta sürücü (C:, D:) seçimi.
- **Çoklu klasör:** Klasör aç › "Çalışma alanına ekle" ile başka klasörler `@ad` olarak eklenir; arama, git, görevler ve LSP bu klasörlerde de çalışır.
- **Arama ve değiştir** (`Ctrl+Shift+F`): proje geneli, regex, büyük/küçük harf, tam kelime, dahil edilecek dosya kalıbı (`**/*.js`), tümünü değiştir.
- **Sürüm geçmişi:** her `Ctrl+S` bir sürüm ekler (dosya başına son 50); önizle (yan yana fark) ve tek tıkla geri yükle.
- **Görevler paneli:** `package.json` betikleri (npm, pnpm, yarn, bun kilit dosyasından anlaşılır), Makefile hedefleri ve `.codevrc.json` içindeki `tasks`. Görev host makinesinde çalışır, çıktısı canlı akar, ■ ile durdurulur.
- **Terminal:** yalnızca host kullanır; Windows'ta `cmd /c`, Linux/macOS'ta `sh -c`. Tek seferlik komutlar 30 saniyede durdurulur (uzun süren işler için Görevler kullanılır). Komut geçmişi `↑ ↓`, `Ctrl+L` temizler.

### Git paneli
- Commit, dal, etiket ve yazar sayıları; dal seçici ve yeni dal.
- Dosya bazında stage / unstage / geri al (discard); commit, "commit + push".
- Pull, push, fetch, stash / stash pop, commit arama, commit ve dosya farkı.
- Klonlama (GitHub, GitLab, Gitea veya herhangi bir Git adresi); depo yoksa "Depo oluştur".
- Açılan klasör bir deponun alt klasörüyse kök otomatik bulunur; birden çok depo varsa panel hangisini kullanacağını sorar.
- Kullanıcı adı ve parola/token gerekirse pencere açılır. Bilgi diske yazılmaz; istenirse 1 saat sunucu belleğinde tutulur. SSH için sistemdeki ssh-agent kullanılır.
- Git kurulu değilse panel sistemine uygun kurulum komutunu gösterir.

### Arayüz
- 14 hazır tema (CodeV Koyu/Açık, GitHub Koyu/Açık, One Dark, Tokyo Night, Catppuccin Mocha, Dracula, Monokai, Gruvbox, Nord, Solarized Koyu/Açık, Yüksek Karşıtlık) ve "Sistemle aynı". Tema düzenleyici WCAG karşıtlık oranını gösterir; temalar JSON olarak dışa/içe aktarılır.
- Komut paleti (`Ctrl+Shift+P` / `Ctrl+K` ya da `Ctrl+P` içinde `>`): 40'a yakın komut.
- Yeni başlayanlar için: Başlarken sayfası, 7 adımlı tanıtım turu, kavramlar sözlüğü, hata bildirimlerinde "ne yapmalı" ipuçları.
- Aktivite çubuğu, odak modu, arayüz yoğunluğu (sıkı / normal / ferah), "animasyonları azalt".
- Arayüz Türkçe. Tema ve editör tercihleri yalnızca senin tarayıcında saklanır.

### Yönetim paneli (`/admin`, sunucu modu)
| Sayfa | İçerik |
|---|---|
| Genel bakış | Bellek, CPU, çalışma süresi, bağlı kullanıcılar |
| Ölçümler | Son 1 saatin grafikleri (CPU, bellek, kullanıcı, açık belge, mesaj, HTTP) ve tablo görünümü |
| Denetim kaydı | Girişler, hesap/ayar değişiklikleri, bağlantılar, davetler, terminal/görev komutları, git ve dosya işlemleri (`data/audit.log`) |
| Oturumlar | Etkin bağlantılar (kullanıcı, IP); bağlantıyı kes ya da tüm cihazlarda oturumu kapat |
| Kullanıcılar / Kullanıcı ekle | Liste, rol atama, silme, yeni hesap |
| Ayarlar | Sunucu adı, misafir erişimi, kimlik doğrulama zorunluluğu, kendi kendine kayıt, en fazla eşzamanlı kullanıcı, oturum süresi |
| Güvenlik | Oda parolası, şifre sıfırlama |
| LDAP / AD | Yapılandırma, bağlantı ve giriş testi |

Yönetim paneli editörde seçilen temayı kullanır.

---

## ⌨️ Kısayollar

| Kısayol | Eylem |
|---|---|
| `Ctrl+S` | Kaydet ve sürüm al |
| `Ctrl+Z` / `Ctrl+Y` | Kendi düzenlemeni geri al / yinele |
| `Ctrl+P` | Hızlı aç (`ad:42` satıra gider, `>` komut) |
| `Ctrl+Shift+P` / `Ctrl+K` | Komut paleti |
| `Ctrl+Shift+F` | Proje geneli arama |
| `Ctrl+B` / `Ctrl+J` | Kenar çubuğu / sağ panel |
| `` Ctrl+` `` | Terminal |
| `Ctrl+\` | Bölünmüş editör |
| `Ctrl+W` | Sekmeyi kapat |
| `Shift+Alt+F` | Biçimlendir (Prettier) |
| `Ctrl+G` | Satıra not ekle |
| `Ctrl+Shift+C` | Seçimi sohbette paylaş |
| `F12` | Tanıma git (LSP) |
| `Alt+tık` | Çoklu imleç |
| `Ctrl+/` | Satırı yorum yap / kaldır |
| `?` | Kısayollar penceresi |
| `Ctrl+Shift+J` | Oturuma katıl (masaüstü uygulaması) |
| `Esc` | Pencereyi kapat, odak modundan çık |

macOS'ta `Ctrl` yerine `Cmd` kullanılır.

---

## 🧪 Test

```bash
npm test                 # 24 dosya, 96 test: ortak düzenleme fuzz, yeniden bağlanma, kalıcılık, güvenlik,
                         # git, notlar, sunucu modu, arama, çoklu klasör, görevler, LSP, oturum, v3, satır sonları,
                         # oturumu sonlandırma, aynı anda 10 kişi (ten-users*.test.mjs), kendi oturumları
                         # (server-spaces), host onayı ve ağ açma (client-security), 3.2.3 katılma akışı (v323),
                         # Linux ikonları (linux-icons)
npm run test:fuzz        # uzun fuzz: 50 tohum × 500 işlem
npm run check            # tüm JS dosyaları için sözdizimi kontrolü
npm run test:e2e         # iki gerçek tarayıcı (Playwright gerekir)
npm run test:e2e:admin   # yönetim paneli tarayıcıda
npm run test:e2e:lsp     # dil sunucusu ve çoklu klasör tarayıcıda
npm run test:e2e:eol     # Windows satır sonu (CRLF) senaryosu
npm run test:e2e:session # oturumu başlat / devam et / sonlandır / ayrıl / başka oturuma katıl
npm run test:e2e:ten     # 10 gerçek tarayıcı aynı oturumda (1 host + 9 misafir, 32 kontrol)
npm run test:e2e:spaces  # sunucu sürümü tarayıcıda: giriş, Oturumlarım, üye, davet, yönetim paneli
npm run test:e2e:join    # misafir katılma ekranı: panel, sabit adres, eski hata, Vazgeç, başka host'a parola gitmemesi
npm run test:load        # yük: 10 kişi aynı anda yazar; gecikme, bellek, CPU (ör. npm run test:load -- 60 8 4)
npm run test:docker      # imaj + compose + nginx (TLS, wss, SIGTERM, oran sınırı); Docker gerekir
CODEV_LDAP_URL=ldap://127.0.0.1:3389 npm run test:ldap   # gerçek OpenLDAP (test/ldap/seed.ldif)
```

Masaüstü uygulaması testi: [docs/DESKTOP.md › Test](docs/DESKTOP.md#test).

---

## 🏗 Proje Yapısı

```
codev/
├── server/
│   ├── index.js              # Ana sunucu (MODE / --mode: client | server)
│   ├── routes/               # REST API
│   │   ├── auth.js           #   giriş, kayıt, katılım, davetle katılım (JWT + bcrypt + LDAP)
│   │   ├── admin.js          #   yönetim: kullanıcılar, oturumlar, metrikler, denetim, ayarlar
│   │   ├── ldap.js           #   LDAP / AD
│   │   ├── spaces.js         #   sunucu sürümü: Oturumlarım (aç, üye, davet, sil)
│   │   ├── files.js          #   dosya sistemi, çoklu klasör, sürücüler
│   │   ├── git.js            #   Git (simple-git)
│   │   ├── search.js         #   proje geneli arama / değiştir
│   │   ├── formatter.js      #   Prettier
│   │   └── tasks.js          #   görev listesi
│   ├── lib/
│   │   ├── security.js       #   host kuralı, yol koruması, çoklu klasör
│   │   ├── permissions.js    #   düzenleme / yalnızca izleme izinleri
│   │   ├── invites.js        #   davet bağlantıları
│   │   ├── preview.js        #   paylaşılan önizleme proxy'si
│   │   ├── session.js        #   oturum açık/kapalı, sonlandırma (P2P host)
│   │   ├── spaces.js         #   sunucu sürümü: kişiye özel oturumlar, üyeler, kotalar
│   │   ├── approvals.js      #   host onayı (bekleme odası)
│   │   ├── ratelimit.js      #   oran sınırları
│   │   ├── audit.js          #   denetim kaydı
│   │   ├── metrics.js        #   metrik örnekleme
│   │   └── git-askpass.js    #   git kimlik bilgisi yardımcısı
│   ├── lsp/bridge.js         # /lsp WebSocket ↔ dil sunucusu köprüsü
│   ├── ws/
│   │   ├── collaboration.js  #   WebSocket: sohbet, notlar, sürümler, terminal, görevler
│   │   ├── ydocs.js          #   Yjs belgeleri, atomik dosya yazımı
│   │   └── yprotocol.js      #   Yjs sync/awareness çerçeveleri
│   └── store/
│       ├── config.js         #   çalışma alanı ayarları, parçacıklar
│       ├── users.js          #   hesaplar
│       └── watcher.js        #   dosya izleyici (chokidar)
├── deploy/                   # sunucu sürümü: systemd hizmeti, ayar şablonu, install-server.sh
├── client/
│   ├── public/
│   │   ├── index.html        #   uygulama
│   │   ├── app.js            #   istemci mantığı
│   │   ├── ui.js             #   ikonlar, komut paleti, tur, Başlarken, ipuçları
│   │   ├── theme.js          #   tema motoru ve tema düzenleyici
│   │   ├── lsp.js            #   Monaco ↔ LSP istemcisi
│   │   ├── themes.css        #   tasarım sistemi
│   │   ├── admin.html        #   yönetim paneli
│   │   └── vendor/codev-yjs.js  # paketlenmiş Yjs (npm run build:collab)
│   └── src/collab/           #   codev-yjs.js kaynağı (Yjs sağlayıcısı, Monaco bağlantısı)
├── electron/                 # masaüstü uygulaması (main.js, preload.js, simgeler)
├── installer/windows.nsi     # Windows kurulum sihirbazı (NSIS)
├── scripts/
│   ├── build-win-installer.sh  # kurulum sihirbazını wine olmadan derler
│   ├── build-collab.mjs      #   Yjs paketini üretir
│   ├── check.mjs             #   sözdizimi kontrolü
│   └── make-icons.py         #   simgeleri üretir (npm run icons)
├── test/                     # birim, e2e, docker ve ldap testleri
├── docs/                     # FEATURES.md, DESKTOP.md, TLS.md
├── CodeV-Baslat.cmd / .command / .sh   # çift tıklanan başlatıcılar
├── install.ps1 / install.sh  # kurulum ve başlatma betikleri
├── fix-path.ps1              # Windows'ta Node PATH düzeltici
├── Dockerfile, docker-compose.yml, nginx.conf, .env.example
├── LICENSE                   # MIT
└── THIRD-PARTY-NOTICES.md    # kullanılan açık kaynak bileşenler ve lisansları
```

---

## 📦 Bağımlılıklar

| Paket | Sürüm | Amaç |
|---|---|---|
| express | ^4.18 | HTTP sunucusu |
| ws | ^8.16 | WebSocket |
| yjs, y-protocols, lib0 | ^13.6 / ^1.0 / ^0.2 | Ortak düzenleme (CRDT) |
| simple-git | ^4.2 | Git işlemleri |
| bcryptjs | ^2.4 | Parola özeti |
| jsonwebtoken | ^9.0 | Oturum anahtarları (JWT) |
| prettier | ^3.2 | Biçimlendirme |
| glob | ^15 | Dosya arama |
| chokidar | ^3.6 | Dosya izleme |
| mime-types | ^2.1 | MIME türleri |
| electron-updater | ^6.8 | Masaüstü otomatik güncelleme |
| ldapts | ^8.2 | LDAP (isteğe bağlı) |
| typescript, typescript-language-server | ^5.9 / ^5.3 | TS/JS dil sunucusu (isteğe bağlı) |
| electron | ^45 | Masaüstü uygulaması (geliştirme) |
| electron-builder | ^26 | Paketleme (geliştirme) |
| esbuild | ^0.28 | Yjs paketini üretme (geliştirme) |
| Monaco Editor | 0.44 (CDN) | Kod editörü |

Lisansları: [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md). Hepsi izin veren (permissive) lisanslardır; GPL yoktur.

---

## ⚠️ Bilinen Sınırlar

- **Kişiye özel terminal yok.** Terminal ve görevler yalnızca host makinesinde, host tarafından çalıştırılır; katılanlar çıktıyı izler. Sunucu sürümünde yönetici, oturum sahiplerine terminali açabilir ama komutlar yine CodeV'nin sunucudaki kullanıcısıyla çalışır; her kullanıcıya yalıtılmış terminal için konteyner yalıtımı gerekir, henüz yapılmadı.
- **Paketler imzasız.** Windows SmartScreen "tanınmayan uygulama" uyarısı verir (**Ek bilgi › Yine de çalıştır**). İmzalama sertifikası gerektirir: [docs/DESKTOP.md](docs/DESKTOP.md).
- **macOS için hazır paket yok.** `.dmg` yalnızca bir Mac'te üretilebilir; macOS'ta şimdilik kaynak koddan (`CodeV-Baslat.command`) çalıştırılır.
- **İnternet bağlantısı gerekir.** Monaco editörü cdnjs.cloudflare.com'dan, yazı tipleri Google Fonts'tan yüklenir; tamamen çevrimdışı ağlarda editör açılmaz.
- **Otomatik güncelleme kapalıdır.** Bir güncelleme adresi verilmedikçe masaüstü uygulaması kendini güncellemez; yeni sürümü Releases sayfasından indir.
- **Active Directory** yalnızca OpenLDAP ile test edildi; gerçek AD ortamında denenmedi.
- Windows kurulum sihirbazının ve PowerShell başlatıcısının otomatik testi yok; bunlar elle denenir.
- **Tepsi simgesi:** Linux'ta masaüstünün AppIndicator desteği gerekir (Ubuntu'da hazır gelir). Simge görünmüyorsa arka plandaki CodeV'yi yeniden başlatarak pencereyi açarsın.
- **Çıkarılan kişi:** eski anahtarıyla geri giremez, ama oda parolasını biliyorsa yeniden katılabilir. Tamamen dışarıda tutmak için parolayı değiştir, yalnızca davet bağlantısı kullan ya da host onayını aç.
- **Sunucu yeniden başlarken çevrimdışı yazmak:** bağlantısızken yazılanlar dönüşte güncel metnin üstüne birleştirilir; iki kişi aynı satırı değiştirdiyse iki sürüm de alt alta tutulur (hiçbiri silinmez), birini elle silmen gerekir.
- **Kendinden imzalı HTTPS:** masaüstü uygulaması, sertifikası güvenilir olmayan bir `https://` oturuma bağlanamaz; o oturuma tarayıcıdan katıl ya da `http://` adresini kullan.

---

## 📄 Lisans

CodeV [MIT lisansı](LICENSE) ile dağıtılır: ücretsizdir; kullanabilir, değiştirebilir ve dağıtabilirsin.
Kullanılan üçüncü taraf bileşenler ve lisansları: [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
