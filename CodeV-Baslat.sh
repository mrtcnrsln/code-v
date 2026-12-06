#!/bin/sh
# CodeV - Linux icin baslatici. Dosya yoneticisinde "Calistir" deyin ya da: ./CodeV-Baslat.sh
# Terminal disinda acildiysa bir terminal penceresinde yeniden baslar.
cd "$(dirname "$0")" || exit 1
if [ ! -t 1 ] && [ -z "$CODEV_IN_TERM" ]; then
  export CODEV_IN_TERM=1
  for t in x-terminal-emulator gnome-terminal konsole xfce4-terminal xterm; do
    if command -v "$t" >/dev/null 2>&1; then
      case "$t" in
        gnome-terminal) exec "$t" -- sh "$0" "$@" ;;
        *) exec "$t" -e sh "$0" "$@" ;;
      esac
    fi
  done
fi
sh ./install.sh "$@"
status=$?
if [ $status -ne 0 ]; then printf "\nCikmak icin Enter'a basin..."; read -r _; fi
exit $status
