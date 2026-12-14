#!/bin/bash
# Pruebas de la base, igual que .github/workflows/pruebas.yml, en un postgres:16 desechable (Docker)
R="$(cd "$(dirname "$0")/.." && pwd)/supabase"
docker rm -f horus-pruebas-pg >/dev/null 2>&1
docker run -d --name horus-pruebas-pg -e POSTGRES_PASSWORD=pruebas postgres:16 >/dev/null || exit 1
until docker exec horus-pruebas-pg pg_isready -U postgres >/dev/null 2>&1; do sleep 1; done; sleep 1
run() { docker exec -i horus-pruebas-pg psql -U postgres -v ON_ERROR_STOP=1 -q "$@"; }
r=0
run -f - < "$R/pruebas_base.sql" >/dev/null 2>&1 || r=1
[ $r = 0 ] && { run -f - < "$R/schema.sql" >/dev/null 2>&1 || { echo "FALLA: schema.sql (primera vez)"; r=1; }; }
[ $r = 0 ] && { run -f - < "$R/schema.sql" >/dev/null 2>&1 || { echo "FALLA: schema.sql (segunda vez)"; r=1; }; }
if [ $r = 0 ]; then
  run -o /dev/null -f - < "$R/pruebas.sql" > /tmp/horus-pruebas-sql.log 2>&1 || r=1
  grep -E "ERROR|FALLA|pasaron" /tmp/horus-pruebas-sql.log | sed 's/^psql:<stdin>:[0-9]*: //'
fi
docker rm -f horus-pruebas-pg >/dev/null 2>&1
exit $r
