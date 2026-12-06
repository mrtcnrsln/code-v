# HTTPS / TLS rehberi

CodeV parolaları, oturum anahtarlarını (JWT) ve kod içeriğini ağ üzerinden taşır. Yerel makine dışında
erişilen her kurulumda **HTTPS kullanın**. Tarayıcı istemcisi sayfa `https://` ile açıldığında
WebSocket'i otomatik olarak `wss://` ile kurar; ek ayar gerekmez.

Üç yol var:

| Yol | Ne zaman | Zorluk |
|---|---|---|
| A. nginx + Let's Encrypt (önerilen) | Alan adı olan sunucu, Docker | Orta |
| B. Node'un kendi HTTPS'i (`TLS_CERT` / `TLS_KEY`) | Proxy istemiyorsanız, kurum içi CA sertifikası | Kolay |
| C. Kendinden imzalı sertifika | Yalnızca LAN / deneme | Kolay, tarayıcı uyarı verir |

---

## A. nginx + Let's Encrypt (Docker Compose)

Depodaki `nginx.conf` hazırdır: 80 → 443 yönlendirme, HTTP/2, HSTS, WebSocket upgrade, 1 saatlik
boşta bağlantı süresi, `/api/auth/` için dakikada 10 istek sınırı.

1. Alan adınızın DNS kaydı sunucuyu göstersin (ör. `codev.sirket.com`).
2. Sertifikayı alın (80 portu boşken):
   ```bash
   sudo certbot certonly --standalone -d codev.sirket.com
   mkdir -p ssl
   sudo cp /etc/letsencrypt/live/codev.sirket.com/fullchain.pem ssl/cert.pem
   sudo cp /etc/letsencrypt/live/codev.sirket.com/privkey.pem   ssl/key.pem
   ```
3. `.env` dosyasında:
   ```env
   MODE=server
   AUTH_ENABLED=true
   TRUST_PROXY=1          # gerçek istemci IP'si proxy'nin X-Forwarded-For'undan alınır
   CODEV_BIND=127.0.0.1   # 3030 portu dışarı açılmaz, herkes nginx'ten geçer
   ```
4. Başlatın: `docker compose --profile production up -d`
5. Yenileme: certbot'un zamanlayıcısı sertifikayı yeniler; kopyalayıp `docker compose exec nginx nginx -s reload`
   çalıştıran bir `--deploy-hook` ekleyin.

> **TRUST_PROXY yalnızca tüm trafik proxy'den geliyorsa açılmalı.** Port 3030 doğrudan açıkken
> açılırsa istemci `X-Forwarded-For` başlığıyla oran sınırını ve denetim kaydındaki IP'yi kandırabilir.

## B. Node'un kendi HTTPS'i

PEM biçiminde sertifika ve anahtar dosyalarını verin:

```bash
TLS_CERT=/etc/codev/cert.pem TLS_KEY=/etc/codev/key.pem MODE=server node server/index.js
```

Docker'da dosyaları veri birimine koyup `.env` içinde `TLS_CERT=/app/data/cert.pem`, `TLS_KEY=/app/data/key.pem`
ayarlayın. Kurum içi CA'dan alınan sertifikalar için en basit yol budur. Anahtar dosyası yalnızca CodeV
kullanıcısı tarafından okunabilir olmalı (`chmod 600`).

## C. Kendinden imzalı (LAN / deneme)

```bash
mkdir -p ssl && openssl req -x509 -newkey rsa:2048 -nodes -days 365 \
  -subj "/CN=codev.local" -addext "subjectAltName=DNS:codev.local,IP:192.168.1.10" \
  -keyout ssl/key.pem -out ssl/cert.pem
```

Tarayıcılar uyarı gösterir. Ekipte kalıcı kullanım için sertifikayı istemcilere güvenilen kök olarak
ekleyin ya da kurum içi CA kullanın.

## İstemci (P2P) modu

Masaüstü uygulamasında oturumu açan kişi aynı makinedeyse trafik `localhost` üzerinden gider. Ekip
arkadaşları LAN üzerinden bağlanıyorsa ve ağ güvenilir değilse B veya C yolunu kullanın; oda parolası
yalnızca kimin katılacağını sınırlar, trafiği şifrelemez.

## Kontrol listesi

- [ ] `https://` açılıyor, `http://` → `https://` yönlendiriyor
- [ ] Editörde iki kullanıcı aynı dosyayı düzenleyebiliyor (wss çalışıyor)
- [ ] Yönetim paneli › Denetim kaydı'nda IP'ler gerçek istemci IP'leri (proxy IP'si değil)
- [ ] `JWT_SECRET` boş bırakıldı (veri biriminde rastgele üretilir) ya da en az 32 karakter rastgele
- [ ] Yönetim paneli › Ayarlar: "Kendi kendine kayda izin ver" kapalı, gerekirse "En fazla eşzamanlı kullanıcı" ayarlı
