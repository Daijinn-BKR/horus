#!/usr/bin/env bash
# Copia de la base de datos de Horus. La usa .github/workflows/respaldo.yml (cada noche).
# Uso: DB_URL='postgresql://...' bash supabase/respaldo.sh <carpeta>
set -euo pipefail
d=${1:?Indica la carpeta donde dejar la copia}
mkdir -p "$d"

# Todo lo de Horus: tablas con sus datos, funciones, triggers y permisos (políticas RLS)
pg_dump "$DB_URL" -Fc --no-owner -n public -f "$d/horus.dump"
# Las cuentas de usuario (correo y contraseña cifrada), para que cada perfil vuelva a tener su login
pg_dump "$DB_URL" -Fc --no-owner --data-only -t auth.users -t auth.identities -f "$d/usuarios.dump"

# La copia se puede leer y trae lo principal (si no, el respaldo falla y GitHub avisa por correo)
h=$(pg_restore -l "$d/horus.dump")
u=$(pg_restore -l "$d/usuarios.dump")
for t in equipos servicios clientes perfiles; do
  grep -q "TABLE DATA public $t " <<<"$h" || { echo "La copia no trae la tabla $t" >&2; exit 1; }
done
grep -q "TABLE DATA auth users " <<<"$u" || { echo "La copia no trae los usuarios" >&2; exit 1; }
echo "Copia lista: $(du -sh "$d" | cut -f1)"
