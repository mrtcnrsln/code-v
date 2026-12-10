# Masaüstü uygulaması (Electron): derleme, imzalama, güncelleme

Electron 45 + electron-builder 26. Uygulama, içindeki CodeV sunucusunu (istemci/P2P modu) başlatır ve
pencerede `http://localhost:<port>` açar. Port, sunucunun bildirdiği gerçek porttur (3030 doluysa sıradaki).
Açılışta son açılan klasör, yoksa kullanıcının Belgeler klasörü açılır. Hazır paketler:
[Releases › Latest](https://github.com/mrtcnrsln/codev/releases/latest).

## Derleme

```bash
npm install
npm run electron:build:win     # Windows: dist/CodeV-Tasinabilir-<sürüm>-x64.exe (taşınabilir), dist/CodeV-<sürüm>-win-x64.zip
                               #          ve kurulum sihirbazı dist/CodeV-Kurulum-<sürüm>.exe
npm run electron:build:linux   # Linux:   dist/CodeV-<sürüm>-linux-x86_64.AppImage ve dist/CodeV-<sürüm>-linux-amd64.deb
npm run electron:build:mac     # macOS:   dist/CodeV-<sürüm>-mac-{x64,arm64}.dmg + .zip (güncelleme için zip gerekir)
npx electron-builder --linux dir   # paketlemeden dene: dist/linux-unpacked/codev
```

- **Windows kurulum sihirbazı** electron-builder'ın NSIS hedefiyle değil, depodaki `installer/windows.nsi` betiğiyle üretilir.
  `npm run electron:build:win` önce taşınabilir exe ve zip'i üretir, sonra `scripts/build-win-installer.sh` çalışır.
  Bu betik `dist/win-unpacked` klasörünü `makensis` ile paketler; `makensis` sistemde yoksa electron-builder'ın
  önbelleğindeki NSIS kullanılır. Bu yüzden Windows paketleri Linux'ta da **wine olmadan** derlenir.
  Sihirbaz Türkçedir, yönetici izni istemez, `%LOCALAPPDATA%\Programs\CodeV` altına kurar, masaüstü ve Başlat menüsü
  kısayolu oluşturur ve Ayarlar › Uygulamalar listesine kaldırıcıyla birlikte eklenir.
- **Linux** paketleri herhangi bir Linux makinesinde derlenir. `.deb` bağımlılıkları `package.json` › `build.deb.depends` içindedir.
- **macOS** paketi yalnızca macOS'ta derlenebilir. Depoda hazır macOS paketi yoktur.

Simgeler `electron/icon.png|ico|icns` ve tepsi simgesi `electron/tray.png` depodadır; değiştirmek için
`scripts/make-icons.py` düzenlenip `npm run icons` çalıştırılır (Pillow gerekir).

## Veriler nerede?

| Ne | Yer |
|---|---|
| Hesaplar, sürüm geçmişi, notlar, JWT sırrı, denetim kaydı | `<userData>/data/` |
| Son açılan klasör, port, güncelleme adresi | `<userData>/settings.json` |
| `<userData>` | Windows `%APPDATA%\CodeV`, macOS `~/Library/Application Support/CodeV`, Linux `~/.config/CodeV` |

`settings.json` elle düzenlenebilir: `{ "workspace": "D:\\projeler\\x", "port": 3030, "updateUrl": "https://...", "closeAction": "ask" }`.
`closeAction`: bağlı biri varken pencere kapatılınca ne olacağı: `ask` (sor, varsayılan), `tray` (arka planda çalışsın), `quit` (oturumu sonlandırıp çık).

## Oturum, pencere ve tepsi

- Uygulama gömülü sunucuyu **oturum kapalı** başlatır (`CODEV_START_CLOSED=1`). Karşılama ekranında **Yeni oturum başlat** ya da **Kaldığın yerden devam et** denene kadar başka bilgisayarlar giremez.
- Oturum kapalıyken sunucu yalnızca `127.0.0.1`'i dinler (`CODEV_NETWORK=session`): ağdan hiç erişilemez. Oturum başlayınca bilgisayarın ağ adresleri (IPv4) açılır, sonlandırılınca kapanır. Eski davranış (hep açık) için uygulamayı `CODEV_NETWORK=always` ile başlatın.
- Bilgisayarda tek oturum vardır: host'unki. Başka bilgisayardan "Yeni oturum başlat" yapılamaz; misafirler yalnızca davet bağlantısıyla ya da oda parolasıyla girer. İstenirse her katılım host onayı bekler (Davet et › Katılmadan önce onayımı iste).
- **Oturum** menüsü: durum, Oturuma katıl… (`Ctrl+Shift+J`), Kendi oturumuma dön, Davet et…, Oturumu sonlandır…, Adresi kopyala, Pencere kapatılınca, Oturumu sonlandır ve çık.
- **Tepsi** menüsü: durum, Pencereyi göster, Oturuma katıl…, Kendi oturumuma dön, Oturumu sonlandır…, Adresi kopyala, Çıkış.
- Başka birinin oturumu aynı pencerede açılır; o sayfa `open-folder-dialog`, `workspace-changed`, `get-network-ips` köprülerini kullanamaz (yalnızca `http://localhost:<port>` sayfası kullanabilir).
- Uygulama ile gömülü sunucu IPC ile konuşur: `status` (açık mı, kaç misafir), `end-session`, `shutdown` (misafirlere "Host CodeV'yi kapattı" der, bekleyen düzenlemeleri yazar; `endSession: true` ile oturumu da sonlandırır).

## Kod imzalama (yayınlanan paketler imzasız: sertifika gerekir)

İmzasız paketlerde Windows SmartScreen "tanınmayan uygulama" uyarısı verir, macOS Gatekeeper açılışı engeller
(sağ tık → Aç ile geçilir) ve macOS'ta otomatik güncelleme çalışmaz.

**Windows** (OV/EV kod imzalama sertifikası, .pfx):
```powershell
$env:CSC_LINK="C:\certs\codev.pfx"; $env:CSC_KEY_PASSWORD="..."
npm run electron:build:win
```
EV sertifikası donanım anahtarındaysa veya Azure Trusted Signing kullanılıyorsa electron-builder'ın
`win.azureSignOptions` / `win.signtoolOptions` ayarlarına bakın.

**macOS** (Apple Developer hesabı, "Developer ID Application" sertifikası anahtar zincirinde):
```bash
export APPLE_ID="ad@sirket.com" APPLE_APP_SPECIFIC_PASSWORD="xxxx-xxxx-xxxx-xxxx" APPLE_TEAM_ID="ABCDE12345"
npm run electron:build:mac     # hardenedRuntime açık; notarization bu değişkenlerle yapılır
```

## Otomatik güncelleme

`electron-updater` hazırdır ama **bir güncelleme adresi verilmedikçe kapalıdır**. Releases'te yayınlanan paketlerde
adres yoktur; yeni sürümler elle indirilip kurulur. En basit yol, kurum içi bir web
sunucusundaki bir klasör (generic provider):

1. Derlerken adresi pakete gömün:
   ```bash
   npx electron-builder --win nsis -c.publish.provider=generic -c.publish.url=https://guncelleme.sirket.com/codev/
   ```
2. `dist/` içindeki kurulum dosyalarını **ve** `latest.yml` (Windows), `latest-mac.yml` (macOS), `latest-linux.yml`
   dosyalarını o klasöre yükleyin. Yeni sürümde `package.json` içindeki `version` artırılır.
3. Uygulama açılışta ve 6 saatte bir kontrol eder, indirir ve "Restart now" sorar; yeniden başlamadan önce
   bekleyen düzenlemeler diske yazılır. Menü: Help → Check for Updates…

Adres pakete gömülmediyse kullanıcı makinesinde `CODEV_UPDATE_URL` ortam değişkeni veya `settings.json`
içindeki `updateUrl` ile de verilebilir.

> Windows'ta electron-updater, electron-builder'ın kendi NSIS kurulumunu (`--win nsis`, yukarıdaki komut) bekler.
> Depodaki Türkçe kurulum sihirbazı (`installer/windows.nsi`) ve taşınabilir exe `latest.yml` üretmez; bunlarla
> otomatik güncelleme denenmedi. (package.json'da `build.publish` varsayılan olarak boştur: `[]`; kalıcı bir besleme için oraya yazın.) GitHub Releases için `-c.publish.provider=github` kullanılabilir.

## Test

```bash
npx electron-builder --linux dir
xvfb-run -a node test/e2e/electron.e2e.mjs   # Linux; Windows/macOS'ta xvfb-run olmadan
```
27 kontrol: pencerenin gömülü sunucudan yüklenmesi, verilerin paket dışına yazılması, Dosya › Klasör aç (adında tırnak
olan klasör), son klasörün hatırlanması, kapatırken bekleyen düzenlemenin diske yazılması; ayrıca misafir varken
pencereyi kapatınca sorma ve tepsiye küçülme, menüden oturumu sonlandırma, başka bir oturuma aynı pencerede katılıp
geri dönme, kapanışta misafirlerin bilgilendirilmesi ve yeniden açılışta karşılama ekranı (Kaldığın yerden devam et).
