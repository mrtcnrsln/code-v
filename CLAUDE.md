# CodeV (v3) — Claude Code için proje notları

Önce `HANDOFF.md` dosyasını oku (amaç, ilerleme, hatalar, yol haritası).

## Proje
Gerçek zamanlı ortak kod editörü: Node.js (Express + `ws`), Monaco 0.44 (CDN), Electron 45. İki mod: `--mode client` (P2P host) ve `--mode server` (kurumsal). Kullanıcı arayüzü ve iletişim **Türkçe**.

## Komutlar
- `npm install` · `npm run client` · `npm run server` · `npm run electron` · `docker-compose up`
- Sözdizimi kontrolü: `npm run check`
- Testler: `npm test` (node --test, ek çerçeve yok), `npm run test:fuzz` (uzun), `npm run test:e2e` (Playwright, iki tarayıcı)
- `client/src/collab/` değişince `npm run build:collab` çalıştır ve `client/public/vendor/codev-yjs.js` dosyasını da commit et.

## En önemli kural
**Editör çekirdeği (`server/ws/ydocs.js`, `server/ws/yprotocol.js`, `client/src/collab/`) uygulamanın temelidir.** Eşzamanlı düzenlemede kayma/bozulma kabul edilemez. Bu alandaki her değişiklikten sonra `npm test` ve `npm run test:e2e` çalıştır.
- Belge içeriğini yalnızca sunucu tohumlar; istemci asla başlangıç metnini `insert` etmez (ikilenir).
- Açık bir dosyaya diske doğrudan yazma: `docs.replaceText()` kullan, yoksa paylaşılan belge ile disk ayrışır.
- Monaco modeline `setValue` / `_skip` ile değişiklik yapma; her düzenleme normal model düzenlemesi olarak yapılmalı ki Yjs'e gitsin.

## Kısıtlar ve tuzaklar
- `install.sh` **POSIX sh** olmalı (`mapfile`, `grep -P`, `[[ ]]` yok; macOS uyumu). `install.ps1` **saf ASCII** olmalı.
- Windows'ta komutlar `cmd /c`, diğerlerinde `sh -c`; yol ayırıcıları ve sürücü harflerini düşün.
- Dosya yazımı atomik kalmalı (`.codev_tmp_<ts>` → rename). 2 sn debounce'lu otomatik yazımı bozma.
- Sürüm anlık görüntüsü dosya başına en fazla 50.
- Host = client modunda sunucu makinesinden (loopback, `X-Forwarded-For` vb. yok) bağlanan kişi; server modunda `admin`. Terminal, tasks, paylaşılan ayarlar yalnızca host (`requireHost`, `c.isHost`).
- Sırlar (`roomPassword`, `jwtSecret`, LDAP) `data/server-config.json`'da; istemciye `sanitizeConfig()` ile gönder, `.codevrc.json`'a yazma.
- Yollar: her zaman `resolveInside(workspace, p)` (server/lib/security.js); `null` dönerse reddet. Paylaşılan ayarlar (`roomPassword`, `serverName`, `authEnabled`, `allowGuestAccess`) yalnızca host değiştirir; tema/yazı tipi kişisel (localStorage).
- Oda şifresi: istemci `/api/info`.hasRoomPassword'u kontrol etmeden katılmamalı; `/api/auth/join` zorunlu.
- İstemci başına workspace `X-Workspace` başlığı / `set_workspace` ile gelir; misafirler yalnızca `WorkspaceRoots` içindeki klasörleri açabilir.
- `ldapts` isteğe bağlı (lazy require); yoksa sunucu çökmemeli.
- Çoklu klasör: istemci yolu `@ad/rest` olabilir; mutlak yoldan istemci yoluna `relativeTo()` kullan (`path.relative` değil).
- LSP köprüsü (`server/lsp/bridge.js`): yalnızca ön ayarlar; yeni LSP metodu açacaksan `CLIENT_METHODS` listesine bilinçli ekle. URI'ler istemcide `codev:///`.
- Görevler WS `terminal_run` + `task:true` + `cwd` ile çalışır; `terminal_kill` süreç grubunu öldürür.
- Git: `GIT_SSL_NO_VERIFY` yalnızca kullanıcı sslVerify:false seçerse. Commit'te yerel kimlik otomatik ayarlanır.
- Kullanıcıya görünen metinler Türkçe kalmalı. Büyük `app.js` tek dosya; bölmek istersen ES modülleriyle ve CDN Monaco yükleyicisini bozmadan yap.
- İzin sırası (`server/lib/permissions.js`): host > kişi bazında override > token'daki `perm` (davet bağlantısı) > `guestsCanEdit`. Davet token'ları `invite:<id>` taşır; `verifyToken` iptal edilmiş/silinmiş davetin token'ını reddeder.
- Önizleme proxy'si (`server/lib/preview.js`) paylaşılan porta yalnızca 127.0.0.1 üzerinden gider; `codev_pv` çerezini ve `x-forwarded-for`'u uygulamaya iletme. Yeni paylaşım/kaldırma `previews` WS mesajıyla herkese duyurulur.
- Terminal çıktısı `shareTerminal` açıkken `broadcastAll` ile herkese gider (`terminal_start/chunk/done`, `id` = istemcinin çalıştırma kimliği); istemci kendi başlattıklarını `myRunIds` ile ayırır.
- Testlerde veri klasörü `CODEV_DATA_DIR`, autosave gecikmesi `CODEV_SAVE_DEBOUNCE_MS` ile değiştirilebilir.

## Bilinen açık sorunlar (özet)
Windows/macOS paketleri ve kod imzalama bu ortamda yapılamadı; gerçek Active Directory denenmedi; Electron Open Folder gerçek pencerede elle doğrulanmalı; sayfa yenilenince gönderilmemiş çevrimdışı düzenlemeler kaybolur; kullanıcı başına sandbox terminal yok. Git: `server/routes/git.js` istemci workspace'inin deposunu kullanır; kimlik bilgisi `server/lib/git-askpass.js` ile yalnızca o git sürecine verilir. simple-git v4'e env verirken `allowEnvironment` listesi gerekir.

## Arayüz notları
- Arayüz metinleri Türkçe. Tema renkleri yalnızca `client/public/theme.js` içinde; CSS'te sabit renk yerine değişken (`--bg0`, `--on-accent`, `--term-bg`…) kullan. Monaco teması her zaman `codev-active`.
- Kişisel tercihler `localStorage` (`codev-prefs`, `codev-theme`, `codev-custom-themes`); sunucuya yazılmaz.
- Yazma yetkisi sunucuda denetlenir (`server/lib/permissions.js`); istemcideki kontroller yalnızca kullanıcıya bilgi içindir.

- `client/public/ui.js` app.js'ten önce yüklenir: `icon(name)` / `<i data-icon="x">` SVG ikonları, `data-tip` (+`data-kbd`) ipuçları, `codevCommands()` komut kaydı (palete yeni komut buraya), `onboardMark(k)` Başlarken listesi, `errorHint()` hata ipuçları, `emptyState()`. Bildirimlerde emoji kullanma; ikon `notify` içinde seçilir.

## Çalışma biçimi
Değişiklikten sonra `node --check` çalıştır, sunucuyu başlat, iki tarayıcı sekmesiyle elle dene. Commit mesajları kısa ve açıklayıcı olsun.
