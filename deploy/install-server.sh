#!/usr/bin/env bash
# CodeV server edition: install as a systemd service on Linux (no Docker).
#   sudo ./deploy/install-server.sh            install or update
#   sudo ./deploy/install-server.sh --uninstall remove the service (data stays in /var/lib/codev)
# Needs Node.js 20+ and git. Run from the unpacked CodeV-Sunucu folder.
set -euo pipefail
APP=/opt/codev; ETC=/etc/codev; VAR=/var/lib/codev
SRC="$(cd "$(dirname "$0")/.." && pwd)"
[ "$(id -u)" = 0 ] || { echo "Root olarak çalıştırın: sudo $0"; exit 1; }

if [ "${1:-}" = "--uninstall" ]; then
  systemctl disable --now codev 2>/dev/null || true
  rm -f /etc/systemd/system/codev.service; systemctl daemon-reload
  rm -rf "$APP"
  echo "CodeV hizmeti kaldırıldı. Veriler $VAR ve ayarlar $ETC içinde duruyor (elle silebilirsiniz)."
  exit 0
fi

command -v node >/dev/null || { echo "Node.js 20+ gerekli (https://nodejs.org ya da paket yöneticiniz)."; exit 1; }
major=$(node -p 'process.versions.node.split(".")[0]')
[ "$major" -ge 20 ] || { echo "Node.js 20+ gerekli, bulunan: $(node -v)"; exit 1; }
command -v git >/dev/null || echo "Uyarı: git yok; Git paneli çalışmaz (apt install git)."

id codev >/dev/null 2>&1 || useradd --system --home "$VAR" --shell /usr/sbin/nologin codev
mkdir -p "$APP" "$ETC" "$VAR/data" "$VAR/workspace"
# Copy the app (server, client, package files); keep nothing old around.
rm -rf "$APP/server" "$APP/client"
cp -r "$SRC/server" "$SRC/client" "$SRC/package.json" "$SRC/package-lock.json" "$APP/"
cd "$APP" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund
chown -R root:root "$APP"
chown -R codev:codev "$VAR"; chmod 750 "$VAR"

if [ ! -f "$ETC/codev.env" ]; then
  cp "$SRC/deploy/codev.env.example" "$ETC/codev.env"
  pw=$(head -c 18 /dev/urandom | base64 | tr -d '/+=' | head -c 20)
  sed -i "s/^CODEV_ADMIN_PASSWORD=.*/CODEV_ADMIN_PASSWORD=$pw/" "$ETC/codev.env"
  echo "İlk yönetici: admin / $pw   (ayarlar: $ETC/codev.env)"
fi
chown root:codev "$ETC/codev.env"; chmod 640 "$ETC/codev.env"
cp "$SRC/deploy/codev.service" /etc/systemd/system/codev.service
systemctl daemon-reload
systemctl enable --now codev
systemctl restart codev
sleep 2
port=$(grep -E '^PORT=' "$ETC/codev.env" | cut -d= -f2); port=${port:-3030}
if systemctl is-active --quiet codev; then
  echo "CodeV çalışıyor: http://$(hostname -I 2>/dev/null | awk '{print $1}'):$port  (yönetim: /admin)"
else
  echo "Başlatılamadı. Günlük: journalctl -u codev -n 50"; exit 1
fi
