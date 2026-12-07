#!/bin/bash
# Instala el servicio de impresión de etiquetas QR en el PC del taller (Linux Mint).
# No necesita permisos de administrador: queda como servicio del usuario y
# se inicia solo al entrar a la sesión.
set -e
DIR="$HOME/impresora-taller"
mkdir -p "$DIR" "$HOME/.config/systemd/user"
cp "$(dirname "$0")/servidor.py" "$DIR/servidor.py"
cp "$(dirname "$0")/logo_etiqueta.bin" "$DIR/logo_etiqueta.bin"

# Impresión desde el celular: datos de Supabase (los mismos de la app publicada) y una clave propia de este PC.
# Se crea una sola vez; para cambiar la clave, borra ~/impresora-taller/nube.json y vuelve a instalar.
if [ ! -f "$DIR/nube.json" ]; then
  HASH=$(curl -fsS https://daijinn-bkr.github.io/horus/js/config.js | python3 -c '
import json, re, secrets, hashlib, sys
c = sys.stdin.read()
clave = secrets.token_urlsafe(32)
cfg = {"url": re.search(r"SUPABASE_URL:\s*\"([^\"]+)", c).group(1),
       "clave_anon": re.search(r"SUPABASE_ANON_KEY:\s*\"([^\"]+)", c).group(1),
       "clave_impresora": clave}
open(sys.argv[1], "w").write(json.dumps(cfg))
print(hashlib.sha256(clave.encode()).hexdigest())' "$DIR/nube.json")
  chmod 600 "$DIR/nube.json"
  echo
  echo "Para imprimir desde el celular, pega esto UNA vez en Supabase → SQL Editor → Run:"
  echo
  echo "  insert into impresora_claves values ('$HASH');"
  echo
fi

cat > "$HOME/.config/systemd/user/impresora-taller.service" <<UNIT
[Unit]
Description=Impresión de etiquetas QR (Omega Eléctrica)

[Service]
ExecStart=/usr/bin/python3 $DIR/servidor.py
Restart=always
RestartSec=3

[Install]
WantedBy=default.target
UNIT

systemctl --user daemon-reload
systemctl --user enable impresora-taller.service
systemctl --user restart impresora-taller.service
sleep 1
echo
if curl -fsS http://127.0.0.1:9101/ping; then
  echo
  echo "Listo: el servicio está funcionando."
else
  echo "El servicio no respondió. Revisa con: systemctl --user status impresora-taller.service"
  exit 1
fi
