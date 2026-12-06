#!/bin/sh
# CodeV - macOS icin cift tiklanan baslatici (Finder'da cift tikla).
# Ilk acilista macOS "dogrulanamayan gelistirici" derse: sag tik > Ac.
cd "$(dirname "$0")" || exit 1
sh ./install.sh "$@"
status=$?
if [ $status -ne 0 ]; then printf "\nCikmak icin Enter'a basin..."; read -r _; fi
exit $status
