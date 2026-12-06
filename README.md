# ⬡ CodeV 3 — Collaborative Code Editor

Gerçek zamanlı, tarayıcı tabanlı ekip kod editörü.  
P2P host modu veya Enterprise server olarak çalışır.

Öne çıkanlar: Yjs ile çakışmasız ortak düzenleme, rol ve süre sınırlı davet bağlantıları, host'un yerel web sunucusunu herkese açan paylaşılan önizleme, canlı paylaşılan terminal, dil sunucusu desteği (TS/JS hazır; Python, Go, Rust, C/C++ kuruluysa), çoklu klasör, Git paneli, görevler, LDAP/rol yönetimi, denetim kaydı ve metrikler.
Tüm özellikler (davet, önizleme, terminal, temalar, LSP, çoklu klasör, görevler): [docs/FEATURES.md](docs/FEATURES.md).

---

## 🚀 Hızlı Başlangıç

### En kolayı: kurulum sihirbazı (Node.js gerekmez, komut yok)
| Sistem | Dosya | Kurma | Kaldırma |
|---|---|---|---|
| Windows | `CodeV-Kurulum-<sürüm>.exe` | Çift tıkla › İleri › Bitir. Yönetici izni istemez. Masaüstü ve Başlat menüsü kısayolu oluşur. SmartScreen uyarırsa **Ek bilgi › Yine de çalıştır**. | Ayarlar › Uygulamalar › CodeV › Kaldır (ya da Başlat › CodeV › CodeV'yi Kaldır) |
| Linux (Ubuntu/Debian) | `CodeV-<sürüm>-linux-amd64.deb` | Çift tıkla › Yazılım Merkezi › Yükle. Uygulamalar menüsünde CodeV görünür. | Yazılım Merkezi › Yüklü › CodeV › Kaldır |
| Linux (diğer) | `CodeV-<sürüm>-linux-x86_64.AppImage` | Kurulum yok: sağ tık › Özellikler › "Çalıştırılabilir", çift tıkla. | Dosyayı sil |
| Windows (kurulumsuz) | `CodeV-Tasinabilir-<sürüm>-x64.exe` | Çift tıkla. | Dosyayı sil |
| macOS | `.dmg` | Bir Mac'te `npm run electron:build:mac` ile üretilir. | Uygulamayı Çöp'e sürükle |

Paketleri üretmek: `npm run electron:build:win` (taşınabilir exe, zip ve `scripts/build-win-installer.sh` ile kurulum sihirbazı; Linux'ta da wine gerekmez), `npm run electron:build:linux` (AppImage + deb).

### Kaynak koddan: çift tıklanan başlatıcılar
Klasördeki başlatıcıya çift tıklaman yeterli. Başlatıcı:
- Node.js yoksa kurar.
- Paketleri kurar; yarım kalan bir kurulumu algılayıp temizden kurar.
- CodeV'yi başlatıp tarayıcıyı açar.

| Sistem | Başlatıcı |
|---|---|
| Windows | `CodeV-Baslat.cmd` |
| macOS | `CodeV-Baslat.command` (ilk seferde sağ tık › Aç) |
| Linux | `CodeV-Baslat.sh` |

Varsayılan çalışma klasörü `~/CodeV-Projeler`. Başka bir klasörü uygulamanın içinden **Klasör aç** ile açabilirsin. Komut satırından açmak için:
```bash
./install.sh /path/to/your/project                                # Linux / macOS
powershell -ExecutionPolicy Bypass -File install.ps1 -Workspace C:\proje   # Windows
```

Tarayıcı otomatik açılır. Ekibinle **Network URL'ini** paylaş.

---

## ⚙️ Çalıştırma Modları

```bash
# P2P Host (varsayılan) — kendi makinende çalışır, ekip URL ile bağlanır
node server/index.js --mode client

# Enterprise Server — Docker/VPS'e kurulur, merkezi auth, admin panel
node server/index.js --mode server
```

### Ortam değişkenleri
```bash
PORT=3030              # Dinleme portu
WORKSPACE=/path        # Varsayılan çalışma dizini
MODE=server            # server | client (Docker varsayılanı: server)
AUTH_ENABLED=true      # Kullanıcı girişi zorunlu mu
ROOM_PASSWORD=secret   # Oturuma katılmak için şifre
JWT_SECRET=            # Boş: ilk açılışta data/jwt-secret içinde rastgele üretilir
SERVER_NAME=CodeV      # Arayüzde görünen sunucu adı
TLS_CERT= TLS_KEY=     # PEM dosyaları verilirse sunucu doğrudan HTTPS/WSS dinler
TRUST_PROXY=1          # yalnızca tüm trafik bir ters proxy'den geliyorsa (gerçek IP için)
CODEV_LOGIN_MAX=10     # IP+kullanıcı başına 15 dk'da hatalı giriş sınırı
CODEV_WS_PER_MIN=60    # IP başına dakikada WebSocket bağlantı denemesi
```

---

## 🏢 Enterprise / Docker

```bash
# 1. Konfigürasyon
cp .env.example .env
# .env içini düzenle

# 2. Docker ile başlat
docker-compose up -d

# 3. Admin paneli
http://localhost:3030/admin
# İlk kayıt olan kullanıcı otomatik admin olur
```

### HTTPS (production)
```bash
# Sertifikaları ssl/cert.pem ve ssl/key.pem olarak koy, .env içinde TRUST_PROXY=1 ve CODEV_BIND=127.0.0.1
docker compose --profile production up -d
```
Ayrıntılar ve Let's Encrypt / doğrudan TLS / kendinden imzalı seçenekleri: [docs/TLS.md](docs/TLS.md).
Konteyner ayrıcalıksız `node` kullanıcısıyla (uid 1000) çalışır; bağlanan `./workspace` bu kullanıcı tarafından yazılabilir olmalı.

---

## ⚡ Electron Desktop App

```bash
npm install        # electron ve electron-builder devDependencies içinde

# Çalıştır
npm run electron

# Native paket üret (.exe / .dmg / .AppImage)
npm run electron:build
```

Çıktılar `dist/` klasörüne gelir. İşletim sistemine göre `npm run electron:build:win|mac|linux`.
Kod imzalama, otomatik güncelleme ve verilerin konumu: [docs/DESKTOP.md](docs/DESKTOP.md).

---

## 🔐 Kimlik Doğrulama

### Lokal Kullanıcılar
- İlk kayıt olan kullanıcı **admin** olur; sonrasında kayıt kapalıdır (Admin → Settings → "Allow Self Sign-up" ile açılabilir), hesapları admin oluşturur
- Admin panel → Kullanıcılar → Ekle / Sil / Rol değiştir; rol değişikliği anında geçerli olur
- Şifre sıfırlama ve silme, kullanıcının tüm açık oturumlarını sonlandırır
- Hesaplar açıkken misafirler (oda şifresiyle katılım) yalnızca "Allow Guest Access" açıksa girebilir
- Hatalı girişler IP+kullanıcı başına sınırlanır (429 + Retry-After)

### LDAP / Active Directory
```
Admin Panel → LDAP / AD sekmesi
```

| Sistem | User Filter |
|--------|-------------|
| Active Directory | `(sAMAccountName={{username}})` |
| OpenLDAP | `(uid={{username}})` |
| FreeIPA | `(uid={{username}})` |
| Samba 4 | `(sAMAccountName={{username}})` |

Hazır preset butonları mevcuttur. Bağlantı testi ve login testi admin panelden yapılabilir.  
LDAP başarısız olursa lokal kimlik doğrulamaya düşer.

**Grup → erişim ve rol:** "Allowed groups" (boşsa Base DN altındaki herkes) ve "Admin groups" listelerine
grup DN'i ya da yalnızca CN yazılır; eşleşme tamdır (`codev-users`, `codev-users-old` ile eşleşmez).
Kullanıcıda `memberOf` yoksa (memberOf overlay'i olmayan OpenLDAP, posixGroup) gruplar `member` /
`uniqueMember` / `memberUid` ile aranır. Active Directory'de iç içe gruplar için "Nested groups" açılır.
Boş parola ile giriş (anonim bind) her zaman reddedilir.

### Oda Şifresi
Admin Panel → Security → Room Password  
veya `.env` → `ROOM_PASSWORD=sifre`  
Şifre ayarlıysa yalnızca arayüz değil, tüm API çağrıları ve WebSocket bağlantısı da `/api/auth/join` ile alınan token'ı ister.

---

## ✨ Editör Özellikleri

| Özellik | Detay |
|---------|-------|
| Monaco Editor | VS Code motoru, 50+ dil |
| 7 Tema | Dark, Light, Monokai, Dracula, Solarized, GitHub, Nord |
| Split Editor | `Ctrl+\` veya sağ tık → Open in Split |
| Çoklu sekme | Bağımsız tab yönetimi |
| Snippet sistemi | 30+ hazır + `.codevrc.json` ile özel |
| Emmet | HTML/CSS kısayolları aktif |
| Prettier | Format on save, `Shift+Alt+F` |
| Diagnostics | Monaco'nun yerleşik JS, TS, JSON, CSS hata işaretlemesi (LSP değil) |
| Minimap | Toggle edilebilir |
| Sticky scroll | Fonksiyon başlığı sabit |
| Multi-cursor | `Alt+Click` |
| Kod katlama | Fonksiyon/blok fold/unfold |

---

## 👥 İşbirliği Özellikleri

| Özellik | Detay |
|---------|-------|
| Anlık senkronizasyon | Yjs (CRDT): aynı satırda eşzamanlı yazımda bile kayma yok; bağlantı kopunca yazmaya devam, dönünce birleşir |
| Geri al | Ctrl+Z yalnızca kendi düzenlemelerini geri alır |
| Uzak imleç | Her kullanıcı farklı renk |
| Seçim görselleştirme | Anlık |
| Diff işaretleri | Eklemeler yeşil, silmeler kırmızı |
| Follow mode | Avatar'a tıkla, birini takip et |
| Host | Sunucunun çalıştığı makinedeki kişi (server modunda admin). Terminal, görevler ve oturum ayarları yalnızca host'ta |
| Per-client workspace | Her kullanıcı kendi dizinini açar |
| Satır yorumları | `Ctrl+G`, sidebar Notes sekmesi |
| Anlık chat | Sidebar sağ panel |

---

## 🔀 Git Entegrasyonu

Sidebar → Git sekmesi

- Commits / Branches / Tags / Authors istatistikleri
- Branch seçici (dropdown ile checkout)
- Stage / Unstage / Discard (dosya bazında)
- Commit + Push tek buton
- Stash / Stash Pop
- Pull / Push / Fetch
- Commit log arama
- Commit diff görünümü
- File diff (değişen dosyada `±` butonu)
- Clone (GitHub, GitLab, Gitea, özel)

- Açılan klasör bir deponun alt klasörüyse kök otomatik bulunur; klasörde birden çok depo varsa panel hangisini kullanacağınızı sorar
- Push/pull/fetch/clone kullanıcı adı ve parola/token isterse pencere açılır (bilgi diske yazılmaz; istenirse 1 saat sunucu belleğinde tutulur). SSH için sistemdeki ssh-agent anahtarları kullanılır.

> Git kurulu değilse panel platforma uygun kurulum komutunu gösterir; kurduktan sonra yeniden başlatmadan "Yenile" yeterlidir.

---

## 📜 Versiyon Geçmişi

Her `Ctrl+S` otomatik snapshot alır.  
Sidebar → Hist sekmesi

- Preview: Eski versiyon vs mevcut — yan yana diff
- Restore: Tek tıkla geri dön
- Son 50 versiyon saklanır

---

## 🔍 Arama & Değiştir

`Ctrl+Shift+F` veya header 🔍 butonu

- Proje geneli arama
- Regex / Case-sensitive / Whole word
- Include pattern (`**/*.js`)
- Replace All

---

## 🗂 Dosya Sistemi

- Open Folder: Yerel, NFS, SMB, Docker volume, SSH-FUSE
- Gitignore filtresi: `node_modules`, `.git`, `dist` otomatik gizlenir
- Image viewer: PNG, JPG, GIF, WEBP, SVG önizleme
- File watcher: Dışarıdan değiştirilen dosya otomatik yenilenir
- Windows drive listesi: C:, D: seçimi

---

## ▶️ Task Runner

Header → **Tasks** butonu

- `package.json` scripts otomatik listelenir
- `Makefile` targets otomatik listelenir
- `.codevrc.json` ile özel görevler

---

## 🖥 Terminal

Sağ panel → Terminal sekmesi

- Yalnızca host kullanabilir (client modunda sunucunun çalıştığı makinedeki kişi, server modunda admin)
- Streaming output — gerçek zamanlı
- Komut geçmişi: ↑↓
- `Ctrl+L` temizle
- Windows: `cmd /c` | Linux/macOS: `sh -c`

---

## 🏛 Admin Panel

`http://localhost:3030/admin` — sadece server modunda

| Sekme | İçerik |
|-------|--------|
| Overview | RAM, CPU, uptime, bağlı kullanıcı sayısı |
| Metrics | Son 1 saatin grafikleri (CPU, bellek, kullanıcı, açık belge, mesaj, HTTP) + tablo görünümü |
| Audit Log | Girişler, hesap/ayar değişiklikleri, bağlantılar, terminal/task komutları, git ve dosya işlemleri (data/audit.log) |
| Sessions | Aktif bağlantılar (kullanıcı, IP); "Disconnect" ya da "Sign out" (tüm cihazlarda oturumu kapatır) |
| Users | Kullanıcı listesi, rol atama, silme |
| Add User | Yeni kullanıcı oluştur |
| Settings | Sunucu adı, guest erişim, auth zorunluluğu, kendi kendine kayıt, en fazla kullanıcı, oturum süresi |
| Security | Oda şifresi, şifre sıfırlama |
| LDAP / AD | LDAP yapılandırma, test, kullanıcı arama |

---

## 🧪 Test

```bash
npm test            # fuzz (3 istemci aynı satırda), yeniden bağlanma, kalıcılık, güvenlik, git, not çapaları
npm run test:fuzz   # uzun fuzz: 50 tohum × 500 işlem
npm run test:e2e    # iki gerçek tarayıcı (Playwright gerekir)
npm run test:e2e:admin  # admin paneli tarayıcıda
npm run test:docker # imaj + compose + nginx (TLS, wss, SIGTERM, oran sınırı); Docker gerekir
CODEV_LDAP_URL=ldap://127.0.0.1:3389 npm run test:ldap   # gerçek OpenLDAP (test/ldap/seed.ldif)
npm run check       # tüm JS için sözdizimi kontrolü
```

---

## ⌨️ Kısayollar

| Kısayol | Eylem |
|---------|-------|
| `Ctrl+S` | Kaydet + snapshot al |
| `Ctrl+Z` / `Ctrl+Y` | Kendi düzenlemeni geri al / yinele |
| `Ctrl+W` | Sekmeyi kapat |
| `Ctrl+\` | Split editor aç/kapat |
| `Ctrl+Shift+F` | Proje geneli arama |
| `Shift+Alt+F` | Dosyayı formatla (Prettier) |
| `Ctrl+G` | Satıra yorum ekle |
| `Alt+Click` | Multi-cursor |
| `Ctrl+/` | Satır yorum toggle |
| `Ctrl+L` | Terminal temizle |
| `↑↓` (Terminal) | Komut geçmişi |
| `Esc` | Modal kapat |

---

## 🌍 İnternetten Erişim

```bash
# ngrok (en kolay)
ngrok http 3030

# Cloudflare Tunnel (ücretsiz)
cloudflared tunnel --url http://localhost:3030
```

---

## 🏗 Proje Yapısı

```
codev2/
├── server/
│   ├── index.js                 # Ana sunucu (mode: server|client)
│   ├── routes/
│   │   ├── auth.js              # JWT + bcrypt + LDAP fallback
│   │   ├── admin.js             # Admin API (metrics, users, sessions)
│   │   ├── ldap.js              # LDAP/AD entegrasyonu
│   │   ├── files.js             # Dosya sistemi API
│   │   ├── git.js               # Git API (simple-git)
│   │   ├── search.js            # Proje geneli arama
│   │   ├── formatter.js         # Prettier entegrasyonu
│   │   └── tasks.js             # Task runner
│   ├── lib/security.js          # Host kuralı, yol koruması, sır temizleme
│   ├── ws/
│   │   ├── collaboration.js     # WebSocket: chat, notlar, versiyon, terminal
│   │   ├── ydocs.js             # Yjs belgeleri, atomik yazım
│   │   └── yprotocol.js         # Yjs sync/awareness çerçeveleri
│   └── store/
│       ├── config.js            # Workspace config + snippets
│       └── watcher.js           # File system watcher
├── client/public/
│   ├── index.html               # Ana uygulama
│   ├── app.js                   # Client logic (~1400 satır)
│   ├── vendor/codev-yjs.js      # Yjs paketi (npm run build:collab)
│   ├── themes.css               # 7 tema
│   └── admin.html               # Admin paneli
├── electron/
│   ├── main.js                  # Electron ana süreç
│   └── preload.js               # Context bridge
├── Dockerfile                   # Production container
├── docker-compose.yml           # Tek komut deploy
├── nginx.conf                   # HTTPS reverse proxy
├── .env.example                 # Konfigürasyon şablonu
├── install.sh                   # Linux/macOS kurulum
├── install.ps1                  # Windows kurulum
└── fix-path.ps1                 # Windows Node PATH düzeltici
```

---

## 📦 Bağımlılıklar

| Paket | Versiyon | Amaç |
|-------|----------|------|
| express | ^4.18 | HTTP sunucusu |
| yjs | ^13.6 | Ortak düzenleme (CRDT) |
| y-protocols, lib0 | ^1.0 / ^0.2 | Yjs senkronizasyon protokolü |
| uuid | ^9.0 | Kimlikler |
| ws | ^8.16 | WebSocket |
| simple-git | ^3.22 | Git işlemleri |
| bcryptjs | ^2.4 | Şifre hash |
| jsonwebtoken | ^9.0 | JWT auth |
| prettier | ^3.2 | Kod formatlama |
| glob | ^10.3 | Dosya arama |
| chokidar | ^3.6 | Dosya izleme |
| mime-types | ^2.1 | MIME tipleri |
| ldapts | ^4.2 | LDAP (opsiyonel) |
| electron | ^29 | Desktop app (dev) |
| electron-builder | ^24 | Paketleme (dev) |
| esbuild | ^0.28 | Yjs paketini üretme (dev) |
| Monaco Editor | 0.44 (CDN) | Kod editörü |
