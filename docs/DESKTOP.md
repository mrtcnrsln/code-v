# Masaüstü uygulaması (Electron): derleme, imzalama, güncelleme

Electron 45 + electron-builder 26. Uygulama, içindeki CodeV sunucusunu (istemci/P2P modu) başlatır ve
pencerede `http://localhost:<port>` açar. Port, sunucunun bildirdiği gerçek porttur (3030 doluysa sıradaki).

## Derleme

Her işletim sisteminin paketi **kendi işletim sisteminde** derlenmelidir (Windows paketi Linux'ta yalnızca
`wine` ile, macOS paketi yalnızca macOS'ta derlenir).

```bash
npm install
npm run electron:build:win     # Windows: dist/CodeV-Setup-2.0.0-x64.exe (NSIS, kurulum klasörü seçilebilir)
npm run electron:build:mac     # macOS:   dist/CodeV-2.0.0-mac-{x64,arm64}.dmg + .zip (güncelleme için zip gerekir)
npm run electron:build:linux   # Linux:   dist/CodeV-2.0.0-linux-x86_64.AppImage
npx electron-builder --linux dir   # paketlemeden dene: dist/linux-unpacked/codev
```

`.deb` de isteniyorsa `package.json` içine gerçek bir `"homepage"` ekleyip `linux.target` listesine `"deb"` yazın
(Debian paketi bu alanı zorunlu tutar).

Simgeler `electron/icon.png|ico|icns` ve tepsi simgesi `electron/tray.png` depodadır; değiştirmek için
`scripts/make-icons.py` düzenlenip `npm run icons` çalıştırılır (Pillow gerekir).

## Veriler nerede?

| Ne | Yer |
|---|---|
| Hesaplar, sürüm geçmişi, notlar, JWT sırrı, denetim kaydı | `<userData>/data/` |
| Son açılan klasör, port, güncelleme adresi | `<userData>/settings.json` |
| `<userData>` | Windows `%APPDATA%\CodeV`, macOS `~/Library/Application Support/CodeV`, Linux `~/.config/CodeV` |

`settings.json` elle düzenlenebilir: `{ "workspace": "D:\\projeler\\x", "port": 3030, "updateUrl": "https://..." }`.

## Kod imzalama (bu depoda yapılmadı: sertifika gerekir)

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

`electron-updater` hazırdır ama **bir güncelleme adresi verilmedikçe kapalıdır**. En basit yol, kurum içi bir web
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
içindeki `updateUrl` ile de verilebilir. (package.json'da `build.publish` varsayılan olarak boştur: `[]`; kalıcı bir besleme için oraya yazın.) GitHub Releases için `-c.publish.provider=github` kullanılabilir.

## Test

```bash
npx electron-builder --linux dir
xvfb-run -a node test/e2e/electron.e2e.mjs   # Linux; Windows/macOS'ta xvfb-run olmadan
```
Pencerenin gömülü sunucudan yüklenmesi, verilerin paket dışına yazılması, File → Open Folder (adında tırnak
olan klasör), son klasörün hatırlanması ve kapatırken bekleyen düzenlemenin diske yazılması denetlenir.
