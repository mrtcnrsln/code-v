# CodeV Sunucu Sürümü

Sunucu sürümü, CodeV'yi bir şirket ya da ekip sunucusunda çalıştırır. Herkes kendi hesabıyla (yerel hesap ya da LDAP / Active Directory) giriş yapar ve sunucuda **kendi oturumlarını** açar. Masaüstü uygulamasından farkı şudur: masaüstünde tek oturum vardır ve o oturum host'un bilgisayarındadır; sunucuda ise her kullanıcının kendi oturumları olur ve hepsi sunucuda çalışır.

| | Masaüstü / P2P host (`MODE=client`) | Sunucu sürümü (`MODE=server`) |
|---|---|---|
| Kaç oturum | Tek: host'un kendi oturumu | Herkesin kendi oturumları (kişi başına kota) |
| Oturumu kim başlatır | Yalnızca CodeV'nin çalıştığı bilgisayardaki kişi | Giriş yapan her kullanıcı (yönetici isterse yalnızca yöneticiler) |
| Başkaları nasıl girer | Davet bağlantısı ya da oda parolası (adres tek başına yetmez) | Üye olarak eklenir (hesabıyla) ya da oturumun davet bağlantısıyla |
| Kimlik | Ad yazılır | Yerel hesap, LDAP, Active Directory |
| Yönetim | Host | Yönetim paneli (`/admin`) |

## Kurulum

### A) Docker (önerilen)

```bash
cp .env.example .env
# .env içinde en az: CODEV_ADMIN_PASSWORD=<güçlü parola>  (ilk yönetici "admin")
docker compose up -d
# http://sunucu:3030  › admin ile giriş   ·  yönetim paneli: http://sunucu:3030/admin
```

HTTPS için `docker compose --profile production up -d` (nginx; ayrıntı: [TLS.md](TLS.md)).

### B) Docker olmadan (Linux, systemd)

`CodeV-Sunucu-<sürüm>.tar.gz` paketini sunucuya kopyalayıp açın:

```bash
tar xzf CodeV-Sunucu-3.2.2.tar.gz && cd CodeV-Sunucu-3.2.2
sudo ./deploy/install-server.sh
```

Betik Node.js 20+ ister; `codev` adlı sistem kullanıcısını, `/opt/codev` (uygulama), `/var/lib/codev` (veriler ve oturum klasörleri) ve `/etc/codev/codev.env` (ayarlar) dosyalarını oluşturur, hizmeti başlatır ve ilk yönetici parolasını ekrana yazar. Güncellemek için yeni paketle aynı komutu çalıştırın (ayarlar ve veriler korunur). Kaldırmak: `sudo ./deploy/install-server.sh --uninstall`.

Hizmet: `systemctl status codev`, günlük: `journalctl -u codev -f`.

## İlk yönetici

`CODEV_ADMIN_USER` (varsayılan `admin` örneklerde) ve `CODEV_ADMIN_PASSWORD` verilirse bu hesap ilk açılışta yönetici olarak oluşturulur. Bu yapılmazsa sunucuya ilk kayıt olan kişi yönetici olur; sunucu ağa açıkken bunu kullanmayın.

## Kendi oturumların ("Oturumlarım")

Giriş yapan kullanıcı **Oturumlarım** ekranını görür:

- **Yeni oturum aç:** ad yazılır, oturum açılır. Her oturumun klasörü sunucuda ayrı durur (`CODEV_SPACES_DIR`, varsayılan `data/spaces/<kimlik>`), ortak çalışma alanının dışında.
- **Yönet (ayar simgesi):** üye ekle (kullanıcı adı; LDAP/AD hesapları da olur) ve izin ver (**Düzenleyebilir** / **Yalnızca izler**); hesabı olmayanlar için **davet bağlantısı** oluştur (rol, süre, kişi sayısı); yeniden adlandır; sil.
- **Gizlilik:** bir oturumu yalnızca sahibi, üyeleri, davet bağlantısıyla gelenler ve yöneticiler görür. Başka biri oturumun adresini ya da klasör yolunu bilse de açamaz.
- **Ayrı odalar:** katılımcı listesi, sohbet ve paylaşılan terminal her oturumun içinde kalır.
- **Davetle gelen misafir** yalnızca o oturumu görür; başka oturuma ya da ortak alana geçemez, oturum açamaz.
- **Silme:** bağlı herkes "Bu oturum silindi" mesajıyla çıkarılır, davet bağlantıları iptal edilir. Klasör silinmez, `data/spaces-trash/` içine taşınır (yönetici geri alabilir).
- Ana ekranda **Oturumlarım**'a dönmek: komut paleti (`Ctrl+Shift+P`) › *Oturumlarım*.

### Kurallar (Yönetim › Oturumlar (projeler))

| Ayar | Ortam değişkeni | Varsayılan | Açıklama |
|---|---|---|---|
| Kişi başına en fazla oturum | `CODEV_SPACE_QUOTA` | 5 | Yöneticiler sınırsız |
| Oturum başına disk (MB) | `CODEV_SPACE_MAX_MB` | 0 (sınırsız) | Aşılınca oturum salt okunur olur; dosya silmek serbest kalır |
| Kimler oturum açabilir | `CODEV_SPACE_CREATE` | `all` | `admins`: yalnızca yöneticiler |
| Ortak çalışma alanı | `CODEV_SHARED_WORKSPACE` | açık | Kapalıyken kullanıcılar `WORKSPACE` klasörünü göremez |
| Oturum sahipleri terminal kullanabilir | (yalnızca panel) | kapalı | Komutlar sunucuda CodeV'nin kullanıcısıyla çalışır |

Yönetici panelinde tüm oturumlar sahibi, üyeleri, bağlı kişi sayısı ve disk kullanımıyla listelenir; yönetici oturumu silebilir ya da sahibini değiştirebilir.

## LDAP / Active Directory

Panelden (Yönetim › LDAP / AD) ya da ortam değişkenleriyle ayarlanır. `LDAP_URL` verilirse hesaplar kendiliğinden açılır.

```ini
LDAP_URL=ldaps://dc1.sirket.local:636
LDAP_TYPE=ad                                  # sAMAccountName + iç içe gruplar
LDAP_BASE_DN=DC=sirket,DC=local
LDAP_BIND_DN=CN=codev-svc,OU=Servis,DC=sirket,DC=local
LDAP_BIND_PASSWORD=...
LDAP_ALLOWED_GROUPS=CodeV-Kullanicilar        # ; ile ayrılır, CN ya da tam DN; boş = Base DN altındaki herkes
LDAP_ADMIN_GROUPS=CodeV-Yoneticiler
```

OpenLDAP için `LDAP_TYPE` boş bırakılır (`uid` ile arar). Diğerleri: `LDAP_USER_FILTER`, `LDAP_DISPLAY_NAME_ATTR`, `LDAP_GROUP_BASE_DN`, `LDAP_NESTED_GROUPS`, `LDAP_TLS_VERIFY`. Ortam değişkeniyle verilen değerler paneldekilerin önüne geçer; bağlama parolası istemcilere hiç gönderilmez.

Yönetici grubundaki kullanıcılar yönetici olur; izin verilen gruplarda olmayanlar giremez. Gerçek OpenLDAP ile test edildi; gerçek Active Directory ile denenmedi.

## Güvenlik notları

- Konteyner ayrıcalıksız kullanıcıyla çalışır; systemd hizmeti `ProtectSystem=strict` ile yalnızca `/var/lib/codev`'ye yazar.
- Terminal ve görevler varsayılan olarak yalnızca yöneticilere açıktır; oturum sahiplerine açmak her kullanıcıya sunucuda komut çalıştırma hakkı verir. Kullanıcıları birbirinden tam yalıtmak (kişiye özel konteyner) henüz yok.
- Tüm giriş denemeleri, oturum açma / silme / üye ve davet işlemleri denetim kaydına yazılır (Yönetim › Denetim kaydı).
- Hatalı girişler IP+kullanıcı başına sınırlanır; davet bağlantıları süre ve kişi sayısıyla sınırlanabilir.
