#!/bin/bash
# Copia la app a una carpeta temporal con un config.js falso (https://falso.supabase.co, que las pruebas interceptan)
# y la sirve en http://localhost:8765 hasta que se corta. Nunca usa el js/config.js real.
set -e
R="$(cd "$(dirname "$0")/.." && pwd)"
WEB="${TMPDIR:-/tmp}/horus-pruebas-web"
rm -rf "$WEB" && mkdir -p "$WEB"
cp -r "$R/js" "$R/icons" "$R/css" "$R/index.html" "$R/sw.js" "$R/manifest.webmanifest" "$WEB/"
sed -e 's#https://TU-PROYECTO.supabase.co#https://falso.supabase.co#' -e 's#TU-CLAVE-PUBLICABLE#sb_publishable_falso#' \
  "$R/js/config.example.js" > "$WEB/js/config.js"
exec python3 -m http.server 8765 --directory "$WEB"
