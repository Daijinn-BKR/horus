# Planos en los servicios: plan

> Ejecutar con superpowers:executing-plans (inline). Spec: `docs/superpowers/specs/2026-12-14-planos-servicios-design.md`.
**Restricciones:** rama `dev`; commits a nombre del usuario, sin Co-Authored-By, sin push. SW `horus-v57` → `horus-v58`, `js/planos.js` en `BASE`.

### Task 1: Base
- `supabase/schema.sql`: check de `servicio_archivos.tipo` con `'plano'` (drop/add `servicio_archivos_tipo_check`); `allowed_mime_types` del bucket `servicios` + `application/pdf`.
- Prueba primero en `supabase/pruebas.sql`: el operario de Lafken registra un plano en un servicio de Lafken; un tipo inventado falla; el bucket acepta PDF.
- Run: `pruebas/sql.sh` → "Todas las pruebas pasaron."

### Task 2: Navegador
- `js/planos.js` (nuevo): `abrirPlanos(servicio)`; `js/medios.js`: `preparar` con tipo `plano`; `js/servicios.js`: botón y conteo; `css/horus.css`: `dialog.lateral`; `sw.js`.
- Prueba primero `pruebas/planos.cjs` (Supabase falso): botón `Planos · 1` en la visita con plano; la barra muestra el plano de esta visita y el de otra visita del mismo cliente (no el de otro cliente); subir un PDF → upload `lafken/<servicio>/<uuid>.pdf` con `application/pdf` e insert `tipo: "plano"`; un `.txt` avisa y no sube; la línea de archivos no cuenta el plano como audio.
- Run: `pruebas/correr.sh` → "Todo OK."
