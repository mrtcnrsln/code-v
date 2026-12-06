# Üçüncü Taraf Bildirimleri (Third-Party Notices)

CodeV, MIT lisansıyla dağıtılır (bkz. [LICENSE](LICENSE)). CodeV aşağıdaki açık kaynak bileşenleri kullanır veya dağıtır. Her bileşen kendi lisansına tabidir; tam lisans metinleri ilgili paketin içinde (`node_modules/<paket>/LICENSE`) ve kaynak deposunda bulunur.

Bu liste CodeV 3.1.1'in `package-lock.json` dosyasından, `npm ci --omit=dev` ile kurulan paketlerin kendi `package.json` lisans alanları okunarak üretilmiştir. Toplam 132 çalışma zamanı paketi: MIT (113), ISC (7), BlueOak-1.0.0 (6), Apache-2.0 (3), BSD-3-Clause (2), Python-2.0 (1).

GPL, LGPL, AGPL veya başka bir copyleft lisans **yoktur**. Tüm lisanslar ticari ve açık kaynak kullanıma izin veren (permissive) lisanslardır.

## 1. Tarayıcı tarafında kullanılan bileşenler

| Bileşen | Sürüm | Lisans | Nasıl kullanılıyor |
|---|---|---|---|
| Monaco Editor (Microsoft) | 0.44.0 | MIT | Paketle dağıtılmaz; çalışma anında cdnjs.cloudflare.com'dan yüklenir. Monaco'nun kendi üçüncü taraf bildirimleri paketin `ThirdPartyNotices.txt` dosyasındadır. |
| Yjs | 13.6.33 | MIT | `client/public/vendor/codev-yjs.js` içine paketlenmiştir (esbuild). |
| y-protocols | 1.0.7 | MIT | Aynı paket (`codev-yjs.js`). |
| lib0 | 0.2.120 | MIT | Aynı paket (`codev-yjs.js`). |
| Inter yazı tipi | - | SIL Open Font License 1.1 | Paketle dağıtılmaz; Google Fonts'tan yüklenir. |
| JetBrains Mono yazı tipi | - | SIL Open Font License 1.1 | Paketle dağıtılmaz; Google Fonts'tan yüklenir. |

## 2. Masaüstü uygulaması (Electron)

| Bileşen | Sürüm | Lisans | Not |
|---|---|---|---|
| Electron | 45.6.1 | MIT | Windows/Linux/macOS kurulum paketlerinde dağıtılır. Electron, Chromium, Node.js, FFmpeg ve diğer bileşenlerin lisanslarını uygulama klasöründeki `LICENSE.electron.txt` ve `LICENSES.chromium.html` dosyalarında kendisi taşır. |

Geliştirme araçları (electron-builder 26.18.1, esbuild) yalnızca derleme sırasında kullanılır ve CodeV ile dağıtılmaz.

## 3. Sunucu ve uygulama bağımlılıkları (doğrudan)

`ldapts`, `typescript` ve `typescript-language-server` isteğe bağlı (optional) bağımlılıklardır.

| Paket | Sürüm | Lisans |
|---|---|---|
| bcryptjs | 2.4.3 | MIT |
| chokidar | 3.6.0 | MIT |
| electron-updater | 6.8.11 | MIT |
| express | 4.22.3 | MIT |
| glob | 15.0.0 | BlueOak-1.0.0 |
| jsonwebtoken | 9.0.3 | MIT |
| ldapts | 8.2.0 | MIT |
| lib0 | 0.2.120 | MIT |
| mime-types | 2.1.35 | MIT |
| prettier | 3.10.2 | MIT |
| simple-git | 4.2.0 | MIT |
| typescript | 5.9.3 | Apache-2.0 |
| typescript-language-server | 5.3.0 | Apache-2.0 |
| ws | 8.23.1 | MIT |
| y-protocols | 1.0.7 | MIT |
| yjs | 13.6.33 | MIT |

## 4. Dolaylı (transitive) bağımlılıklar

| Paket | Sürüm | Lisans |
|---|---|---|
| @isaacs/nonrecursive-glob-match | 1.1.0 | BlueOak-1.0.0 |
| @kwsites/file-exists | 1.1.1 | MIT |
| @kwsites/promise-deferred | 1.1.1 | MIT |
| @simple-git/args-pathspec | 1.0.4 | MIT |
| @simple-git/argv-parser | 3.1.0 | MIT |
| accepts | 1.3.8 | MIT |
| anymatch | 3.1.3 | ISC |
| argparse | 2.0.1 | Python-2.0 (PSF) |
| array-flatten | 1.1.1 | MIT |
| balanced-match | 4.0.4 | MIT |
| binary-extensions | 2.3.0 | MIT |
| body-parser | 1.20.9 | MIT |
| brace-expansion | 5.1.2 | MIT |
| braces | 3.0.3 | MIT |
| buffer-equal-constant-time | 1.0.1 | BSD-3-Clause |
| builder-util-runtime | 9.7.0 | MIT |
| bytes | 3.1.2 | MIT |
| call-bind-apply-helpers | 1.0.2 | MIT |
| call-bound | 1.0.4 | MIT |
| content-disposition | 0.5.4 | MIT |
| content-type | 1.0.5 | MIT |
| cookie | 0.7.2 | MIT |
| cookie-signature | 1.0.7 | MIT |
| debug | 2.6.9 | MIT |
| debug | 4.4.3 | MIT |
| depd | 2.0.0 | MIT |
| destroy | 1.2.0 | MIT |
| dunder-proto | 1.0.1 | MIT |
| ecdsa-sig-formatter | 1.0.11 | Apache-2.0 |
| ee-first | 1.1.1 | MIT |
| encodeurl | 2.0.3 | MIT |
| es-define-property | 1.0.1 | MIT |
| es-errors | 1.3.0 | MIT |
| es-object-atoms | 1.1.2 | MIT |
| escape-html | 1.0.3 | MIT |
| etag | 1.8.1 | MIT |
| fill-range | 7.1.1 | MIT |
| finalhandler | 1.3.2 | MIT |
| forwarded | 0.2.0 | MIT |
| fresh | 0.5.2 | MIT |
| fs-extra | 10.1.0 | MIT |
| function-bind | 1.1.2 | MIT |
| get-intrinsic | 1.3.0 | MIT |
| get-proto | 1.0.1 | MIT |
| glob-parent | 5.1.2 | ISC |
| gopd | 1.2.0 | MIT |
| graceful-fs | 4.2.12 | BlueOak-1.0.0 |
| has-symbols | 1.1.0 | MIT |
| hasown | 2.0.4 | MIT |
| http-errors | 2.0.1 | MIT |
| iconv-lite | 0.4.24 | MIT |
| inherits | 2.0.4 | ISC |
| ipaddr.js | 1.9.1 | MIT |
| is-binary-path | 2.1.0 | MIT |
| is-extglob | 2.1.1 | MIT |
| is-glob | 4.0.3 | MIT |
| is-number | 7.0.0 | MIT |
| isomorphic.js | 0.2.5 | MIT |
| js-yaml | 4.3.2 | MIT |
| jsonfile | 6.2.1 | MIT |
| jwa | 2.0.1 | MIT |
| jws | 4.0.1 | MIT |
| lazy-val | 1.0.5 | MIT |
| lodash.escaperegexp | 4.1.2 | MIT |
| lodash.includes | 4.3.0 | MIT |
| lodash.isboolean | 3.0.3 | MIT |
| lodash.isequal | 4.5.0 | MIT |
| lodash.isinteger | 4.0.4 | MIT |
| lodash.isnumber | 3.0.3 | MIT |
| lodash.isplainobject | 4.0.6 | MIT |
| lodash.isstring | 4.0.1 | MIT |
| lodash.once | 4.1.1 | MIT |
| math-intrinsics | 1.1.0 | MIT |
| media-typer | 0.3.0 | MIT |
| merge-descriptors | 1.0.3 | MIT |
| methods | 1.1.2 | MIT |
| mime | 1.6.0 | MIT |
| mime-db | 1.52.0 | MIT |
| minimatch | 11.0.10 | BlueOak-1.0.0 |
| ms | 2.0.0 | MIT |
| ms | 2.1.3 | MIT |
| negotiator | 0.6.3 | MIT |
| normalize-path | 3.0.0 | MIT |
| object-inspect | 1.14.0 | MIT |
| on-finished | 2.4.2 | MIT |
| parseurl | 1.3.3 | MIT |
| path-scurry | 4.1.0 | BlueOak-1.0.0 |
| path-to-regexp | 0.1.13 | MIT |
| picomatch | 2.3.2 | MIT |
| proxy-addr | 2.0.8 | MIT |
| qs | 6.16.2 | BSD-3-Clause |
| range-parser | 1.2.1 | MIT |
| raw-body | 2.5.3 | MIT |
| readdirp | 3.6.0 | MIT |
| safe-buffer | 5.2.1 | MIT |
| safer-buffer | 2.1.2 | MIT |
| sax | 1.6.1 | BlueOak-1.0.0 |
| semver | 7.7.4 | ISC |
| semver | 7.8.6 | ISC |
| send | 0.19.2 | MIT |
| serve-static | 1.16.3 | MIT |
| setprototypeof | 1.2.0 | ISC |
| side-channel | 1.1.1 | MIT |
| side-channel-list | 1.0.1 | MIT |
| side-channel-map | 1.0.1 | MIT |
| side-channel-weakmap | 1.0.2 | MIT |
| statuses | 2.0.2 | MIT |
| strict-event-emitter-types | 2.0.0 | ISC |
| tiny-typed-emitter | 2.1.0 | MIT |
| to-regex-range | 5.0.1 | MIT |
| toidentifier | 1.0.1 | MIT |
| type-is | 1.6.18 | MIT |
| universalify | 2.0.1 | MIT |
| unpipe | 1.0.0 | MIT |
| utils-merge | 1.0.1 | MIT |
| vary | 1.1.2 | MIT |

`fsevents` 2.3.3 (MIT) yalnızca macOS'ta kurulan isteğe bağlı bir pakettir.

## 5. MIT dışındaki lisanslar hakkında notlar

- **Apache-2.0** (typescript, typescript-language-server, ecdsa-sig-formatter): İzin veren bir lisanstır. Dağıtımda lisans metni ve varsa NOTICE dosyası korunmalıdır; npm paketleri bunları zaten içerir. TypeScript ayrıca `ThirdPartyNoticeText.txt` dosyası taşır.
- **BlueOak-1.0.0** (glob, minimatch, path-scurry, graceful-fs, sax, @isaacs/nonrecursive-glob-match): MIT'ye benzer, izin veren modern bir lisanstır.
- **ISC** ve **BSD-3-Clause**: MIT'ye eşdeğer, izin veren lisanslardır.
- **Python-2.0 (PSF)** (argparse 2.0.1, js-yaml üzerinden electron-updater'ın dolaylı bağımlılığı): Python Software Foundation lisansıdır; izin veren bir lisanstır ve OSI onaylıdır. Telif bildirimi korunmalıdır, paket bunu `LICENSE` dosyasında taşır.
- **SIL OFL 1.1** (yazı tipleri): Yazı tipleri CodeV ile dağıtılmadığı için ek bir yükümlülük yoktur. İleride yazı tipleri pakete eklenirse OFL metni de eklenmelidir.

## 6. Lisans dosyası olmayan paketler

`cookie-signature` 1.0.7, `lazy-val` 1.0.5 ve `strict-event-emitter-types` 2.0.0 paketleri lisans türünü `package.json` içinde belirtir (MIT, MIT, ISC) ancak ayrı bir LICENSE dosyası içermez. Lisans türleri açıktır; bir sorun teşkil etmez.
