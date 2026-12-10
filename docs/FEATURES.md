# CodeV özellikleri

Sürüm sürüm, en yenisi en üstte. Genel bakış ve kurulum için: [README](../README.md).

- [v3.2.3: katılma ekranı, onay akışı ve Linux ikonu düzeltmeleri](#v323-katılma-ekranı-onay-akışı-ve-linux-ikonu-düzeltmeleri-2026-12-10)
- [v3.2.2: tek oturum güvenliği ve sunucu sürümü](#v322-tek-oturum-güvenliği-ve-sunucu-sürümü-2026-12-10)
- [v3.2.1: 10 kişilik test ve düzeltmeler](#v321-10-kişilik-test-ve-düzeltmeler-2026-12-07)
- [v3.2: oturumu sonlandır, başka oturuma katıl](#v32-oturumu-sonlandır-başka-oturuma-katıl-2026-12-07)
- [v3.1.1: Windows düzeltmeleri ve tek tıkla kurulum](#v311-windows-düzeltmeleri-ve-tek-tıkla-kurulum-2026-12-06)
- [v3.1: arayüz yenilemesi](#v31-arayüz-yenilemesi-2026-12-06)
- [v3.0: davet bağlantıları, paylaşılan önizleme, paylaşılan terminal](#v30-davet-bağlantıları-paylaşılan-önizleme-paylaşılan-terminal-2026-12-06)
- [v2.1: birlikte çalışma, temalar, arayüz](#v21-birlikte-çalışma-temalar-arayüz-2026-12-06)
- [v2.0: dil sunucuları, çoklu klasör, Görevler paneli](#v20-dil-sunucuları-çoklu-klasör-görevler-paneli-2026-12-05)

## v3.2.3: katılma ekranı, onay akışı ve Linux ikonu düzeltmeleri (2026-12-10)

### Katılma ekranı (başka birinin adresi)
- "Bu adres başka birinin bilgisayarı" açıklaması düzenli bir panel oldu (simge, başlık, iki maddelik "nasıl katılırım" listesi, alt not); koyu ve açık temada aynı düzen. Önceki sürümde kalın yazılar ayrı sütunlara bölünüyordu.
- Tek seçenek kaldığında **Bir oturuma katıl** kartı tam genişlikte, simge solda.
- Oda parolası olmayan oturumda listede parola maddesi gösterilmez.

### Oturum adresi alanı: parola yalnızca sayfayı veren host'a gider
- Tarayıcıda host A'nın sayfasındayken **Oturum adresi** A'ya sabittir (salt okunur). Altındaki not parolanın yalnızca bu adrese gittiğini söyler.
- **Başka bir adres ya da davet bağlantısı gir** alanı açar. Başka bir host (B) yazılırsa parola alanı gizlenir ve boşaltılır; **Katıl** tarayıcıyı B'nin kendi sayfasına götürür (düz bir sayfa açılışı). A'nın sayfası B'ye hiçbir istek (fetch, WebSocket) göndermez, parola B'ye hiç gitmez; B'de parola B'nin kendi sayfasında girilir. Aynı host'un davet bağlantısı yapıştırılırsa doğrudan katılınır.
- Sunucu tarafı: CodeV sunucusu kullanıcının verdiği bir adrese hiçbir zaman bağlanmaz (önizleme yalnızca 127.0.0.1, git uzak işlemleri yalnızca host). Bu yüzden A'nın sayfası iç ağdaki başka makinelere erişmek için kullanılamaz.
- Masaüstü uygulamasında kendi CodeV'nizin katılma formunda adres düzenlenebilir ve doğrudan bağlanır. Başka birinin oturum sayfasındayken "Başka bir adres" kendi CodeV'nizin katılma formuna döner.

### Hata mesajları
- Her yeni denemede (Katıl, onay bekleme, adım değişimi, alana yazma) önceki hata silinir. "Oda parolası yanlış" artık bir sonraki denemede ya da "Host'un onayı bekleniyor" satırının yanında kalmaz.
- Sunucunun misafire ve kullanıcıya döndürdüğü hatalar Türkçe (oda parolası, yetki, dosya, git, yönetim, LDAP, hız sınırı). Eski (3.2.2) bir host'a bağlanan 3.2.3 sayfası bilinen İngilizce mesajları Türkçe gösterir.

### Host onayı (bekleme odası)
- Bekleyen misafirde **Vazgeç** düğmesi. Vazgeçince ya da sayfa kapanınca host'un ekranındaki istek kartı kalkar.
- İstekler bir zamanlayıcıyla da düşer: kimse sormasa bile 5 dakika sonra host'un kartı kalkar.
- Tek kullanımlık davet bağlantısı, host reddederse, yanıt vermezse ya da misafir vazgeçerse **geri verilir** (bağlantı yanmaz). Kabul edilince kullanılmış sayılır.
- Oturum sonlandırılınca bekleyenlere "Host oturumu sonlandırdı" denir (önceden "kabul etmedi" yazıyordu). Host uygulamayı kapatırsa misafir yaklaşık 20 saniye sonra "Host'a ulaşılamıyor" uyarısı alır, 5 dakika beklemez. Host uygulamayı yeniden başlattıysa açık bir mesaj çıkar.
- Beklerken ikinci kez **Katıl**'a basmak ikinci bir istek açmaz. Host'un **Kabul et / Reddet** düğmelerine çift tıklamak ikinci karar vermez. Host'un bağlantısı kopup geri gelince, arada karara bağlanan istek kartları kaldırılır.

### Eşzamanlı yazma: imleçler
- Bir bağlantı yalnızca kendi imlecini gösterebilir. Başkasının imleç kimliğiyle gönderilen durum yok sayılır. İmlecin yanındaki ad ve renk, sunucunun o kişi için bildiği değerlerdir, böylece misafir "Host" adıyla imleç gösteremez.

### Yeniden bağlanma
- Bağlantı tekrar tekrar kurulamazsa CodeV nedenini sorar. Host oturumu kapattıysa "Oturum sona erdi" penceresi çıkar. Anahtar geçersizse (davet iptal edildi, oda parolası değişti) misafire yeni davet istemesi söylenir. Önceden sonsuza dek "yeniden bağlanılıyor" deniyordu.

### Linux paketleri: uygulama ikonu
- .deb ve AppImage artık 16, 24, 32, 48, 64, 128, 256 ve 512 piksellik ikonları `hicolor` altına koyuyor. 3.2.2 yalnızca 1024 px ikon taşıyordu. `hicolor` temasında 1024x1024 klasörü olmadığından menüde boş bir dişli ikonu görünüyordu.
- `desktopName: codev.desktop` ve `syncDesktopName` ile çalışan pencere (`WM_CLASS` / Wayland `app_id` = `codev`) menüdeki CodeV kaydıyla eşleşir.
- .deb kurulumu ve kaldırması ikon önbelleğini yeniler (`gtk-update-icon-cache`).

### Testler
- `npm test` 96: `test/v323.test.mjs` (Türkçe hatalar, vazgeç, zaman aşımı, davet iadesi, oturum sonu, imleç sahteciliği) ve `test/linux-icons.test.mjs`.
- `npm run test:e2e:join` 22 kontrol (gerçek tarayıcı, iki ayrı host): panel düzeni, salt okunur adres, eski hatanın silinmesi, Vazgeç, B'nin adresinde parolanın gönderilmemesi.

## v3.2.2: tek oturum güvenliği ve sunucu sürümü (2026-12-10)

### Güvenlik açığı düzeltmesi: başkasının bilgisayarında oturum açılamaz
Önceden host'un adresini bilen biri karşılama ekranındaki **Yeni oturum başlat** ile host'un bilgisayarı üzerinden oturum açabiliyor, oda parolası yoksa davetsiz girebiliyordu. Artık:
- Masaüstü / P2P modunda **tek oturum** vardır: host'un. Başka bilgisayardan gelen istekler için sunucu oturum başlatmayı, açık girişi (`/api/auth/login`) ve parolasız katılmayı (`/api/auth/join`) reddeder (`invite_required`); oturum açık olsa da olmasa da.
- Başka bilgisayardan gelen her REST, WebSocket, dil sunucusu (`/lsp`) ve paylaşılan önizleme isteği geçerli bir anahtar ister. Anahtar yalnızca **davet bağlantısıyla** ya da host'un koyduğu **oda parolasıyla** alınır. Tünel / ters proxy üzerinden gelenler de (yönlendirme başlıkları) başka bilgisayar sayılır.
- Arayüz: başkasının adresinde **Yeni oturum başlat** gösterilmez; "Bu adres başka birinin bilgisayarı… davet bağlantısını açın" açıklaması çıkar.
- **"Katılanlar düzenleyebilir"** kapalıyken düzenleme davetiyle gelenler de yalnızca izler (artık herkes davetle geldiği için bu anahtar yine işe yarıyor); kişiye özel izin Katılımcılar listesinden verilir.

### Masaüstü: oturum kapalıyken ağdan erişilemez
Masaüstü uygulaması (`CODEV_NETWORK=session`) yalnızca `127.0.0.1` adresini dinler; ağ adresleri host oturum başlattığında açılır, oturum sonlandırılınca kapanır ve bağlı olanların bağlantısı kesilir.

### Host onayı (bekleme odası)
Davet et › **Katılmadan önce onayımı iste**: davet bağlantısı ya da parolası doğru olan kişi, host **Kabul et** diyene kadar bekler (en çok 5 dakika, aynı anda en çok 30 istek). Host'un ekranında katılma isteği kartı çıkar; oturum sonlandırılınca bekleyen istekler düşer.

### Sunucu sürümü: herkes kendi oturumunu açar
- Giriş yapan kullanıcı **Oturumlarım** ekranında kendi oturumlarını açar; oturumun klasörü sunucuda ayrı durur (`data/spaces/<kimlik>`).
- Üye ekleme (yerel, LDAP ya da AD hesabı; düzenler / izler), oturuma özel davet bağlantısı (yalnızca o oturumu görür), yeniden adlandırma, silme (klasör `data/spaces-trash`'e taşınır, bağlı herkes bilgilendirilir).
- Her oturumun katılımcı listesi, sohbeti ve paylaşılan terminali kendi içinde kalır.
- Kotalar: kişi başına oturum (`CODEV_SPACE_QUOTA`), oturum başına disk (`CODEV_SPACE_MAX_MB`, aşılınca salt okunur), yalnızca yöneticiler açabilsin (`CODEV_SPACE_CREATE=admins`), ortak alan açık/kapalı (`CODEV_SHARED_WORKSPACE`).
- Yönetim paneli › **Oturumlar (projeler)**: tüm oturumlar, sahibi, üyeleri, bağlı kişi, disk; silme, sahibini değiştirme ve kurallar.
- LDAP / Active Directory ortam değişkenleriyle (`LDAP_URL`, `LDAP_TYPE=ad`, …); ilk yönetici `CODEV_ADMIN_USER` / `CODEV_ADMIN_PASSWORD`.
- Kurulum: Docker Compose (varsayılan olarak hesaplar açık) ya da Docker'sız Linux için `CodeV-Sunucu-<sürüm>.tar.gz` + `deploy/install-server.sh` (systemd hizmeti). Kılavuz: [SERVER.md](SERVER.md).

### Testler
`npm test` 90 test (yeni: 10 kişilik oturumda davetsiz kimsenin oturum açamaması ve giremesi, kendi oturumları, odalar, kotalar, oturum davetleri, ilk yönetici, host onayı, ağ açma/kapama). Tarayıcıda: iki tarayıcı, oturum, 10 kişi, sunucu sürümü (`test:e2e:spaces`), Electron. Gerçek OpenLDAP ile ortam değişkenleriyle giriş ve kendi oturumları.

## v3.2.1: 10 kişilik test ve düzeltmeler (2026-12-07)

Tüm sistem aynı anda 10 kişiyle (1 host + 9 misafir: oda parolası, düzenleme daveti, yalnızca izleme daveti) test edildi: 10 gerçek tarayıcı ve protokol düzeyinde 10 istemci. Bulunan hatalar düzeltildi.

### Düzeltmeler
- **İzni alınan misafirde "hayalet metin":** host, yazmakta olan birinin düzenleme iznini aldığında, sunucunun kabul etmediği son tuşlar o kişinin ekranında kalıyordu; izin geri verilince bu metin herkese geri geliyordu. Artık sunucu reddettiği düzenlemeyi bildirir (`doc_reset`), misafirin ekranı herkesinkiyle aynı metne döner.
- **Sunucu yeniden başlarken çevrimdışı yazılanlar:** iki kişi bağlantısızken yazdıysa ve bu arada sunucu yeniden başladıysa, ikinci dönen kişi ilkinin (ve bu arada yazan herkesin) değişikliğini siliyordu. Artık yalnızca kişinin kendi değişiklikleri güncel metnin üstüne birleştirilir (3 yollu birleştirme, `server/lib/merge3.js`).
- **Ara ve değiştir yazılanı siliyordu:** açık bir dosyada "Tümünü değiştir", diskteki (en fazla 2 sn eski) kopyadan çalışıp o arada yazılanları siliyordu. Artık canlı metin üzerinde çalışır ve o anda yazılanlar korunur.
- **Oturumdan çıkarılan kişi aynı anahtarla geri giremez:** önceden sayfayı yenileyip geri dönebiliyordu. Artık yeni parola ya da davet gerekir; dil sunucusu bağlantısı da kapanır.
- **Git push / pull / fetch / klonlama / uzak depo ekleme yalnızca host:** bunlar host'un bilgisayarındaki git kimliğini (SSH anahtarı, kayıtlı giriş) kullanır; misafirler host adına push yapabiliyordu. Commit ve diğer yerel işlemler düzenleme izni olanlarda kalır. Sunucu modunda değişiklik yok.
- **Not seli:** notlara sohbet gibi sınır kondu (kişi başı 10 sn'de 20, dosya başı 1000). Notlar ve kaydetmeler artık geçmiş dosyasını her seferinde değil, 1 sn içinde toplu yazar.
- Yönetim paneli sürüm numarasını doğru gösterir (eskiden sabit "2.0.0").

### Ölçümler (bu makinede, 4 çekirdek)
- 10 kişi, kişi başı saniyede 8 harf, 120 sn: bir tuşun diğerlerine ulaşma süresi ortanca 17 ms, en kötü 70 ms (30 ms'ye kadar yapay ağ gecikmesi dahil); sunucu CPU ortalama %3, bellek 67→73 MB; kopma yok, herkes aynı metinde, disk eşit.
- 10 kişi, 1 MB dosyada kişi başı saniyede 30 harf, 60 sn: ortanca 19 ms, en kötü 171 ms; sunucu CPU %7, bellek 99→109 MB.
- 10 gerçek tarayıcı: herkesin katılması 4 sn; tuşun 9 misafirde görünmesi ortanca 87 ms (10 Chrome aynı makinede).

### Testler
- `npm test` 81 test (yeni: `test/ten-users*.test.mjs`, `test/merge3.test.mjs`).
- `npm run test:e2e:ten`: 10 gerçek tarayıcı, 30 kontrol. `npm run test:load`: yük testi.

## v3.2: oturumu sonlandır, başka oturuma katıl (2026-12-07)

Sorun: masaüstü uygulaması her açılışta doğrudan kendi oturumunu açıyordu; başka birinin oturumuna katılmanın kolay yolu yoktu (adres yazınca tarayıcı açılıyordu) ve oturumu kapatmanın açık bir yolu yoktu.

### Oturumu sonlandır (host)
- Sağ üstteki **güç düğmesi** › **Oturumu sonlandır…**, komut paleti (`Oturumu sonlandır`), masaüstünde **Oturum** menüsü ve **tepsi** menüsü.
- Onay penceresi kaç kişinin bağlı olduğunu ve neler olacağını söyler. Sonlandırınca:
  - bağlı herkes "Oturum sona erdi" mesajını görür ve çıkarılır (WebSocket kodu `4003`; tekrar bağlanmaya çalışmaz), mesajda "Başka bir oturuma katıl" düğmesi vardır,
  - davet bağlantıları iptal edilir, oda parolası temizlenir (`ROOM_PASSWORD` ortam değişkeniyle verildiyse kalır), paylaşılan önizlemeler kapanır,
  - o ana kadar verilen misafir anahtarları geçersiz olur (yeniden başlatmada da: `data/session.json`),
  - kaydedilmemiş değişiklikler diske yazılır,
  - host yeni oturum başlatana kadar başka bilgisayarlardan gelen API ve WebSocket istekleri `403` "Oturum kapalı" ile reddedilir; `/api/info` yanıt vermeye devam eder (`sessionOpen`), misafirin karşılama ekranı nedenini söyler.
- Host karşılama ekranına döner: "Oturum sonlandırıldı; N kişi bilgilendirilip çıkarıldı."
- Sunucu modunda (hesaplar) oturum sonlandırılmaz; güç düğmesi **Çıkış yap** olur.

### Oturumdan ayrıl, başka oturuma katıl
- Misafir: güç düğmesi › **Oturumdan ayrıl**. Anahtar saklanır; karşılama ekranındaki **Kaldığın yerden devam et** ile geri dönülür.
- **Başka bir oturuma katıl…** (güç düğmesi, komut paleti, masaüstünde `Ctrl+Shift+J`): host isen önce kendi oturumun sonlandırılır (onay sorulur), sonra katılma formu açılır.
- Katılma formu davet bağlantısını da kabul eder (`http://192.168.1.10:3030/?invite=…`). Kendi bilgisayarındayken adres alanı boş gelir; boş bırakmak ya da kendi adresini yazmak açıklamayla reddedilir.

### Açılış
- Kayıtlı oturum anahtarı artık doğrudan içeri sokmaz: uygulamayı ya da sekmeyi yeniden açınca karşılama ekranı gelir ve **Kaldığın yerden devam et** kartı çıkar (host için "Kendi oturumunuzu yeniden açın"). Aynı pencerede yenilemek (F5) oturumda tutar. Sunucu modunda eskisi gibi doğrudan girilir.
- Masaüstü uygulaması oturumu kapalı başlatır (`CODEV_START_CLOSED=1`): **Yeni oturum başlat** ya da **Kaldığın yerden devam et** denene kadar kimse katılamaz. CodeV'yi yalnızca birine katılmak için açınca kendi klasörün ağa açılmaz.

### Masaüstü uygulaması
- Başka birinin oturumu **aynı pencerede** açılır (önceden tarayıcıya gidiyordu). Uzak sayfa bilgisayarındaki klasörlere ve ayarlara erişemez. Oturum › **Kendi oturumuma dön**. Adrese ulaşılamazsa nedeni söylenir ve katılma formuna dönülür.
- **Pencereyi kapatınca:** bağlı kimse yoksa CodeV kapanır. Varsa sorar: **Arka planda çalışsın** (tepside kalır, ilk seferde bildirim gösterir) / **Oturumu sonlandır ve çık** / İptal; "Seçimimi hatırla" ile kaydedilir (`settings.json` › `closeAction`: `ask` | `tray` | `quit`), Oturum › **Pencere kapatılınca** menüsünden değiştirilir.
- **Tepsi menüsü:** oturum durumu ("Oturumunuz açık · 2 kişi bağlı"), Pencereyi göster, Oturuma katıl…, Kendi oturumuma dön, Oturumu sonlandır…, Adresi kopyala, **Çıkış**. Tepsi simgesine tıklamak pencereyi açar; CodeV'yi ikinci kez başlatmak da arka plandaki pencereyi gösterir.
- CodeV kapanırken bağlı misafirler "Host CodeV'yi kapattı" mesajını alır (artık boşuna yeniden bağlanmaya çalışmazlar); davet bağlantıları bir sonraki açılışta çalışmaya devam eder. **Oturumu sonlandır ve çık** bağlantıları da iptal eder.
- Menüler Türkçe.

### API
- `GET /api/session` → `{ open, guests, isHost, mode, openedAt, endedAt }`
- `POST /api/session/start`, `POST /api/session/end` (yalnızca host; sunucu modunda `end` 400 döner)
- `GET /api/info` artık `sessionOpen` içerir.

### Testler
- `test/session-end.test.mjs` (4 test): sonlandırma, kapalı durum, sunucu modu, masaüstü IPC (durum, sonlandır, kapanış mesajı).
- `test/e2e/session.e2e.mjs` (20 kontrol, gerçek tarayıcı) ve masaüstü testine 18 yeni kontrol (tepsiye küçültme, menüden sonlandırma, uzak oturuma aynı pencerede katılma, yeniden açılışta karşılama ekranı).

## v3.1.1: Windows düzeltmeleri ve tek tıkla kurulum (2026-12-06)

### Düzeltmeler
- **Windows'ta dosya açınca sayfanın donması ve sunucunun çökmesi giderildi.** Editör Windows'ta dosyaları CRLF satır sonuyla açıyordu; satır sonları karışık bir dosyada editör ile ortak belge eşitlenemiyor ve döngüye giriyordu.
  - Ortak metin artık her zaman LF. Dosyanın kendi CRLF'i ve BOM'u kaydederken geri yazılır; yalnızca açmak dosyayı değiştirmez.
  - Durum çubuğunda dosyanın satır sonu (LF/CRLF) görünür.
  - Editörde eşitleme döngüsüne karşı koruma var; tek bir istemcinin bozuk mesajı sunucuyu çökertmez.

### Kurulum
- **Kurulum sihirbazı (Windows):** `CodeV-Kurulum-<sürüm>.exe`. Türkçe; hoş geldin, klasör seçimi, kurulum ve "CodeV'yi şimdi başlat" adımları. Yönetici izni istemez (`%LOCALAPPDATA%\Programs\CodeV`), masaüstü ve Başlat menüsü kısayolu oluşturur, Ayarlar › Uygulamalar listesinden kaldırılır. Kaynağı `installer/windows.nsi`; `scripts/build-win-installer.sh` ile Linux'ta wine olmadan derlenir.
- **Linux:** `.deb` paketi (menü girişi, paket yöneticisiyle kaldırma) ve AppImage.
- **Çift tıklanan başlatıcılar:** `CodeV-Baslat.cmd` (Windows), `CodeV-Baslat.command` (macOS), `CodeV-Baslat.sh` (Linux). Node.js yoksa kurar, yarım kalan `node_modules` kurulumunu algılayıp `npm ci` ile temizden kurar, sunucuyu başlatır ve tarayıcıyı sunucunun gerçekten açtığı portla açar.
- Kaynak koddan çalıştırırken varsayılan çalışma klasörü `~/CodeV-Projeler`; böylece CodeV'nin kendi dosyaları yanlışlıkla düzenlenmez.

## v3.1: arayüz yenilemesi (2026-12-06)

### Herkes için
- Yeni görünüm: cam efektli karşılama ekranı, SVG ikonlar, renkli dosya türü rozetleri, alt ortada zamanlayıcılı bildirimler, başlığın altında kimlerin çevrimiçi olduğunu gösteren renk şeridi.
- **Aktivite çubuğu** (sol): Gezgin, Ara, Git, Sürümler, Notlar, Görevler. Etkin simgeye tekrar tıklamak kenar çubuğunu gizler.
- **Hata ipuçları:** ağ, izin, şifre, git, dosya erişimi, zaman aşımı gibi hatalarda bildirimin altında ne yapılacağı yazar.

### Yeni başlayanlar için
- **Başlarken sayfası:** dosya açık değilken hızlı eylem kartları, ilerleme gösteren "İlk adımlar" listesi (dosya aç, davet et, takip et, sohbet, not, komut paleti) ve dönen ipuçları.
- **Tanıtım turu:** ilk açılışta 7 adımda arayüzü tanıtır (← → Esc). Üst çubuktaki **?** menüsünden tekrar açılır.
- **Kavramlar sözlüğü:** host, misafir, takip, çağır, not, sürüm, önizleme gibi terimlerin kısa açıklamaları.
- Boş panellerde ne yapılacağını anlatan yönlendirmeler (ör. git deposu yoksa "Depo oluştur" düğmesi).

### Profesyoneller için
- **Komut paleti:** Ctrl+Shift+P veya Ctrl+K (Ctrl+P içinde `>` ile de). 40'a yakın komut, tema değiştirme dahil; kısayollar yanında yazar. Ctrl+P'de dosya ararken eşleşen komutlar da çıkar.
- **Ctrl+B** kenar çubuğu, **Ctrl+J** sağ panel, **odak modu** (durum çubuğundaki düğme veya palet; Esc ile çıkış).
- Kısayollar penceresi gruplara ayrıldı; ipuçları kısayolu da gösterir.

## v3.0: davet bağlantıları, paylaşılan önizleme, paylaşılan terminal (2026-12-06)

### Davet bağlantıları
- **Davet et** penceresinde "Davet bağlantısı" bölümü: rol (Düzenleyebilir / Yalnızca izler), süre (1 saat, 1 gün, 7 gün, süresiz) ve kullanım sayısı (1, 5, 25, sınırsız) seçilip **Oluştur**'a basılır. Bağlantı (`…/?invite=KOD`) panoya kopyalanır ve yalnızca o an gösterilir; sunucu kodun yalnızca SHA-256 özetini tutar (`data/invites.json`, izin 0600).
- Bağlantıyı açan kişi yalnızca adını yazar; oda parolası sorulmaz. Kod adres çubuğundan hemen silinir.
- Rol kişiye bağlıdır: "Yalnızca izler" bağlantısıyla gelen kişi, "Katılanlar düzenleyebilir" açık olsa bile yazamaz (REST yazma istekleri de 403 alır); "Düzenleyebilir" bağlantısı genel ayar kapalıyken bile yazdırır. Host, kişi bazında izni yine değiştirebilir.
- **İptal**: bağlantı hemen geçersiz olur, o bağlantıyla katılmış herkes oturumdan çıkarılır ve oturum anahtarları artık kabul edilmez. Süresi biten bağlantılar bir gün sonra listeden silinir; o andan sonra o bağlantının anahtarları da geçersizdir.
- Sınırlar: en fazla 100 etkin bağlantı, süre en çok 30 gün, kullanım en çok 1000. Kod denemeleri oran sınırına tabidir; katılım ve hatalı denemeler denetim kaydına yazılır (`invite.join`, `invite.fail`, `invite.create`, `invite.revoke`).

### Paylaşılan önizleme (port paylaşımı)
- Sağ paneldeki **Önizleme** sekmesi. Host, kendi bilgisayarında çalışan bir web sunucusunu (ör. `npm run dev` → 5173) port numarasını yazarak ya da "Bulunan" listesindeki porta tıklayarak paylaşır; CodeV yaygın geliştirme portlarını (3000, 5173, 8080 …) kendisi yoklar.
- Paylaşılan her port herkesin panelinde açılır (sohbete de duyurulur); "yeni sekmede aç" ve "paneli genişlet" düğmeleri var. Host × ile paylaşımı durdurur.
- Her paylaşım ayrı bir proxy portundan sunulur; böylece `/assets/…` gibi mutlak yollar ve sıcak yeniden yükleme WebSocket'leri değişmeden çalışır. Erişim için geçerli CodeV oturumu gerekir (ilk istekteki belirteç HttpOnly çereze taşınır; bu çerez paylaşılan uygulamaya iletilmez).
- En fazla 10 port. CodeV'in kendi portu ve proxy portları paylaşılamaz. Proxy portları varsayılan olarak işletim sisteminin verdiği boş portlardır; güvenlik duvarı için sabit aralık: `CODEV_PREVIEW_PORTS=41000-41020`. Sunucu TLS ile çalışıyorsa önizleme de HTTPS'tir.
- Docker'da "localhost" konteynerin kendisidir; önizleme konteyner içinde çalışan sunucuları gösterir ve proxy aralığının `ports:` ile dışarı açılması gerekir.

### Paylaşılan terminal
- Host'un terminalde ve Görevler panelinde çalıştırdığı komutlar ile çıktıları herkesin ekranında canlı akar (görevlerde "● canlı" işareti). Komutu yalnızca host çalıştırır; misafirin çalıştırma isteği reddedilir.
- **Ayarlar › Oturum › Terminali paylaş** ile kapatılabilir (`shareTerminal`); kapalıyken çıktıyı yalnızca host görür.
- Her kullanıcıya ayrı, yalıtılmış terminal bu sürümde yok (konteyner yalıtımı gerekir).

### Yönetim paneli
- `/admin` tamamen Türkçe ve editörde seçilen temayı (14 tema veya kişisel tema) kullanır.

## v2.1: birlikte çalışma, temalar, arayüz (2026-12-06)

### Birlikte çalışma
- **Yalnızca izleme izni.** Host, Davet et penceresinde ya da Ayarlar › Oturum'da "Katılanlar düzenleyebilir" seçeneğini kapatabilir. Kapalıyken katılanlar izler; yazdıkları sunucuda yok sayılır. Kaydetme, geri yükleme, dosya oluşturma/silme, git yazma işlemleri ve toplu değiştir 403 döner. Kişi bazında izin katılımcı menüsünden (⋯ ya da üst çubuktaki yuvarlak) verilir. İzin oturum anahtarına (`sid`) bağlıdır, yeniden bağlanınca kaybolmaz.
- **Katılımcı menüsü:** takip et, imlecine git, sohbette seslen. Host için ayrıca düzenleme izni ver/kaldır ve oturumdan çıkar seçenekleri var.
- **"Beni izleyin" (host):** herkes host'u takip etmeye başlar. Takipte, takip edilen kişinin açtığı dosya açılır ve imleci görünür tutulur. Kendiniz yazınca ya da şeritteki "Takibi bırak" ile takip biter.
- **Kim nerede:** dosya ağacında ve sekmelerde, o dosyadaki kişilerin renkli noktaları görünür.
- **Notlar dizi oldu:** yanıtla, çözüldü / yeniden aç, sil (sahibi veya host). Çözülen notun kenar işareti kalkar. Panelde "çözülenler" ve "tümü" (bütün dosyalar) süzgeçleri, sekmede açık not sayısı var.
- **Sohbet:**
  - `dosya.js:12` biçimi o satırı açan bir bağlantıya dönüşür. Adresler bağlantı olur, `@ad` ile seslenilir.
  - ```kod``` blokları biçimli gösterilir.
  - Okunmamış mesaj rozeti ve sekme başlığında sayı görünür.
  - "Seçimi paylaş" (Ctrl+Shift+C) seçili kodu dosya:satır bilgisiyle gönderir.
  - Sel koruması: 10 saniyede en fazla 20 mesaj.
- **Davet et:** makinenin ağ adresleri kopyala düğmeleriyle listelenir. İnternetten erişim için `CODEV_PUBLIC_URL` tanımlanabilir. Pencere parola durumunu da gösterir.
- **Otomatik kayıt göstergesi:**
  - Değişiklikler yaklaşık 2 saniyede diske yazılır. Durum çubuğu "● kaydediliyor…" / "✓ diske yazıldı" gösterir; sekmedeki nokta yazılınca kalkar.
  - Ctrl+S ayrıca geçmişe bir sürüm ekler. Ctrl+S yapılmasa da uzun düzenlemelerde 10 dakikada bir otomatik sürüm alınır (`CODEV_AUTO_SNAPSHOT_MS`).
- **Sekme kapatma artık kimsenin değişikliğini silmez.** Eski sürümde İptal'e basmak herkesin kaydedilmemiş değişikliklerini geri alıyordu. Yalnızca çevrimdışıyken, gönderilmemiş yazı varsa sorar.

### Gezinme
- **Hızlı aç (Ctrl+P):** bulanık arama yapar. `ad:42` dosyayı açıp 42. satıra gider, `:42` açık dosyada satıra gider.
- **Komut paleti (F1):** "CodeV:" komutlarını içerir: dosyaya git, seçimi paylaş, not ekle, davet et, tema, kısayollar…
- **Kısayollar penceresi:** `?` tuşu ya da **?** menüsü › Klavye kısayolları.
- **Fark:**
  - ⇄ Fark düğmesi dosyayı git HEAD ile karşılaştırır, commit yoksa son kaydedilen sürümle. Sağ taraf canlıdır: başkalarının yazdıkları da görünür.
  - Git panelinde değişen dosyaya tıklanınca HEAD ile şimdiki hâl yan yana gösterilir.
  - Commit'e tıklanınca renkli yama görünümü açılır.
- **Dosya ağacı:**
  - Yenilenince açık klasörler kapanmıyor; açık klasörler tarayıcıda hatırlanır.
  - "Hepsini daralt" düğmesi var.
  - Sağ tıkla oluşturulan dosya o klasörün içinde açılır; boş alana sağ tık da çalışır.
  - "Yolu kopyala" seçeneği eklendi.
  - Sembolik bağlantılı klasörler klasör olarak görünür (↪).
- Kenar ve sağ panel genişlikleri hatırlanır.

### Temalar (kişisel; kimseye gönderilmez)
- 14 hazır tema: CodeV Koyu/Açık, GitHub Koyu/Açık, One Dark, Tokyo Night, Catppuccin Mocha, Dracula, Monokai, Gruvbox, Nord, Solarized Koyu/Açık, Yüksek Karşıtlık. Bir de "Sistemle aynı" seçeneği var (işletim sistemi açık/koyu değişince izler).
- Tek tanım hem arayüzü (CSS değişkenleri) hem editörü (Monaco teması) boyar. Terminal, durum çubuğu, fark görünümü ve yönetim paneli de temaya uyar.
- **Tema düzenleyici:**
  - 16 arayüz ve 12 kod rengi seçilebilir; değişiklikler anında önizlenir.
  - Her metin rengi için WCAG karşıtlık oranı gösterilir (⚠ düşük).
  - Var olan bir temadan kopyalayarak başlanabilir.
  - Temalar JSON olarak dışa/içe aktarılır (`*.codev-theme.json`) ve bu tarayıcıda saklanır.
- Hazır temaların hepsi karşıtlık kontrolünden geçti: metin ≥ 4.5:1, soluk metin ≥ 3:1.
- **Editör tercihleri:**
  - Yazı boyutu, yazı tipi, sekme genişliği, satır kaydırma, mini harita, bitişik harfler, boşlukları göster, kaydederken biçimlendir.
  - Artık yalnızca bu tarayıcıda (`codev-prefs`) tutulur. Eskiden misafirin seçimi host'un ortak ayarını değiştirebiliyordu. Tercihler her iki editöre de uygulanır.
- Arayüz yoğunluğu (sıkı / normal / ferah) ve "animasyonları azalt" seçenekleri var.

### Arayüz
- Bütün ana arayüz Türkçe.
- Bağlantı durumu durum çubuğunda görünür.
- Bildirimler en fazla 5 tane gösterilir; tekrarlananlar birleşir, tıklayınca kapanır.
- Terminal ve görev çıktısı sınırlı tutulur (ANSI renk kodları temizlenir); uzun çıktılar tarayıcıyı yavaşlatmaz.
- Yeniden bağlanınca sohbet geçmişi iki kez eklenmez, ayrılmış kişiler listede kalmaz.
- Esc tuşu git kimlik penceresini düzgün iptal eder; tema düzenleyicide önizlemeyi geri alır.
- Host oturumdan çıkardığı kişiye "Yeniden katıl" ekranı gösterilir.

## v2.0: dil sunucuları, çoklu klasör, Görevler paneli (2026-12-05)

### Dil sunucuları (LSP)

Editör, sunucudaki bir dil sunucusuna `/lsp` WebSocket köprüsüyle bağlanır. Şunlar çalışır: otomatik tamamlama, üzerine gelince bilgi, imza yardımı, tanıma git (F12 / Ctrl+tık, başka dosyaya da gider) ve hata/uyarı işaretleri.

| Ön ayar | Diller | Komut | Kurulum |
|---|---|---|---|
| typescript | TS, JS | `typescript-language-server --stdio` | CodeV ile gelir (isteğe bağlı bağımlılık) |
| python | Python | `pyright-langserver --stdio` | `npm i -g pyright` veya `pip install pyright` |
| go | Go | `gopls` | `go install golang.org/x/tools/gopls@latest` |
| rust | Rust | `rust-analyzer` | `rustup component add rust-analyzer` |
| cpp | C, C++ | `clangd` | LLVM / paket yöneticisi |

- Kurulu olmayan bir dilin dosyası açıldığında host'a bir kez kurulum komutu gösterilir. Ayarlar › Oturum › Dil sunucuları bölümünde hangi sunucuların bulunduğu listelenir.
- Başka bir ikili kullanmak için ortam değişkeni verilir: `CODEV_LSP_PYTHON="/opt/pylsp"` (ilk kelime komut, kalanı argümanlar). Bu ayar API üzerinden değiştirilemez.
- **Güvenlik:**
  - Bir dil sunucusu projenin kodunu çalıştırabilir (tsconfig eklentileri, build.rs …). Bu yüzden varsayılan olarak yalnızca host kullanabilir.
  - "Katılanlar da kullanabilsin" seçeneği misafirlere de açar; misafirler `workspace/executeCommand` gönderemez.
  - Aynı bölümdeki "Açık" seçeneği (`lspEnabled`) kapatılırsa özellik tamamen kapanır.
  - İstemci yalnızca `codev:///göreli/yol` adresleri gönderebilir. Çalışma alanı dışına çıkan yollar reddedilir. Dışarıdaki dosya yolları misafirlere yalnızca dosya adı olarak gider.
  - İzin verilen LSP metotları sabit bir listededir.
- **Sınırlar:**
  - Bağlantı başına bir süreç çalışır.
  - Toplam süreç sayısı `CODEV_LSP_MAX` ile belirlenir (varsayılan 8); kullanıcı başına en fazla 3 süreç açılabilir.
  - Kullanılmayan bağlantı 30 dakika sonra kapanır (`CODEV_LSP_IDLE_MS`).
  - Bağlantı kapanınca süreç de kapanır.
- Monaco'nun kendi tek dosyalık TS servisi, gerçek TS sunucusu varken kapatılır. Böylece öneriler iki kez çıkmaz ve "modül bulunamadı" gibi yanlış hatalar görünmez.

### Çoklu klasör (multi-root)

Açık klasörün yanına başka klasörler eklenebilir. Bunun için **Klasör aç** penceresindeki **Çalışma alanına ekle** düğmesi ya da masaüstü uygulamasında *File › Add Folder to Workspace…* menüsü kullanılır. Eklenen klasör ağaçta katman simgesiyle `@ad` olarak görünür.

- Dosyalar, ortak düzenleme, notlar, geçmiş, arama, git (eklenen klasördeki depo da bulunur), görevler ve LSP `@ad/yol` adreslerinde çalışır.
- Klasör eklemek ve çıkarmak yalnızca host'a açıktır. Sağ tık › "Çalışma alanından çıkar" klasörü yalnızca listeden çıkarır; diskteki dosyalara dokunmaz.
- Eklenen klasörler `data/mounts.json` dosyasında tutulur ve yeniden başlatmadan sonra da kalır. Her çalışma alanında en fazla 20 klasör olabilir. Çalışma alanının içindeki ya da onu içeren bir klasör eklenemez.

### Görevler paneli

- Açık klasörün ve eklenen klasörlerin görevlerini listeler:
  - `package.json` betikleri. Paket yöneticisi kilit dosyasından anlaşılır: pnpm, yarn, bun ya da npm.
  - Makefile hedefleri.
  - `.codevrc.json` dosyasındaki `tasks: [{ name, command, description }]` kayıtları.
- ▶ görevi host makinesinde, görevin kendi klasöründe çalıştırır. Çıktı panelde canlı akar.
- Görevler 30 saniyelik terminal sınırına takılmaz. ■ düğmesi görevi başlattığı tüm süreçlerle birlikte durdurur. Bağlantı kopunca ya da sunucu kapanınca görevler de durur.
- Misafirler listeyi görür ama görev çalıştıramaz. Eski `POST /api/tasks/run` ucu kaldırıldı: hiçbir yerde kullanılmıyordu ve çıktısı yoktu.

### Yapılmayan

- Her kullanıcı için ayrı sandbox terminal yapılmadı. Bunun için konteyner ya da namespace yalıtımı gerekir ve kurulum ortamına göre değişir. Terminal ve görevler yine yalnızca host'a açık.
