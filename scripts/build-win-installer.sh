#!/bin/sh
# Windows kurulum sihirbazi (CodeV-Kurulum-<surum>.exe) - Linux/macOS'ta wine olmadan.
# Once: npx electron-builder --win dir --x64   (dist/win-unpacked olusur)
# Sonra: sh scripts/build-win-installer.sh
set -e
cd "$(dirname "$0")/.."
VERSION=$(node -p "require('./package.json').version")
[ -f dist/win-unpacked/CodeV.exe ] || { echo "dist/win-unpacked yok: once 'npx electron-builder --win dir --x64'"; exit 1; }
MAKENSIS="${MAKENSIS:-$(command -v makensis || true)}"
if [ -z "$MAKENSIS" ]; then
  # electron-builder'in indirdigi NSIS paketi (Linux/mac makensis icerir)
  D=$(ls -d "$HOME"/.cache/electron-builder/nsis-*/nsis-* 2>/dev/null | head -n 1)
  case "$(uname -s)" in Darwin) MAKENSIS="$D/mac/makensis" ;; *) MAKENSIS="$D/linux/makensis" ;; esac
  export NSISDIR="$D"
fi
[ -x "$MAKENSIS" ] || { echo "makensis bulunamadi (apt install nsis ya da bir kez 'npm run electron:build:win')"; exit 1; }
SIZE_KB=$(du -sk dist/win-unpacked | cut -f1)
"$MAKENSIS" -V2 -DVERSION="$VERSION" -DSIZE_KB="$SIZE_KB" installer/windows.nsi
ls -la "dist/CodeV-Kurulum-$VERSION.exe"
