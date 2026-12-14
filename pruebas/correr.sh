#!/bin/bash
# Corre todas las pruebas: las del navegador (*.cjs) y las de la base (sql.sh).
# Primera vez: cd pruebas && npm install && npm run preparar
cd "$(dirname "$0")"
export PLAYWRIGHT_BROWSERS_PATH="$PWD/.navegadores"
./servidor.sh >/dev/null 2>&1 & SRV=$!
trap 'kill $SRV 2>/dev/null' EXIT
sleep 1
kill -0 $SRV 2>/dev/null || { echo "No se pudo servir la app en el puerto 8765 (¿está ocupado?)."; exit 1; }
fallas=0
for f in *.cjs; do
  echo "== $f"
  timeout 400 node "$f" || fallas=$((fallas + 1))
done
echo "== base de datos"
./sql.sh || fallas=$((fallas + 1))
[ $fallas = 0 ] && echo "Todo OK." || echo "$fallas grupo(s) con fallas."
exit $fallas
