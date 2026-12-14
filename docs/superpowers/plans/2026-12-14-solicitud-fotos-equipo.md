# Solicitud de eliminación de fotos/videos de equipos: plan

> Ejecutar con superpowers:executing-plans (inline). Spec: `docs/superpowers/specs/2026-12-14-solicitud-fotos-equipo-design.md`.

**Restricciones:** rama `dev`; commits a nombre del usuario, sin Co-Authored-By, sin push. Caché del SW `horus-v55` → `horus-v56`.

### Task 1: Base
- Files: `supabase/schema.sql` (sección solicitudes), `supabase/pruebas.sql` (antes de `rollback;`).
- Pruebas primero (`pruebas/sql.sh`): con una foto y un video de un equipo de Omega:
  - operario de Omega pide la foto → `empresa_id = 'omega'`, `padre_id` = id del equipo;
  - operario de Lafken no puede pedirla (falla la política);
  - id de foto inexistente → "El registro ya no existe.";
  - el admin borra la foto → la solicitud queda `aprobada`; borrar el equipo aprueba la del video.
- Cambio: check de `tabla` con las 11 tablas (`alter table … drop constraint if exists solicitudes_borrado_tabla_check, add constraint …`),
  `add column if not exists padre_id text`, `sol_al_pedir` con rama para las dos tablas (join a `equipos`), lista del trigger de borrado con las dos tablas.
- Esperado: "Todas las pruebas pasaron." y `schema.sql` corre dos veces.

### Task 2: Navegador
- Files: `js/solicitudes.js`, `js/medios.js` (`pintarMedios` acepta `marca(x)` → atributo `data-sol-medio="tabla:id"`),
  `js/equipos.js` (hueco con medios, `marca`, `marcarMedios()` tras pintar), `css/horus.css`, `sw.js`.
- Interfaces: `solicitudHTML(tabla, id, desc, medios = false)`; `marcarMedios(raiz = document)`.
- Prueba primero `pruebas/solicitudes-medios.cjs` (Supabase falso):
  1. operario en `#/equipos/e1`: la ventana abre con "El equipo completo" marcado; elige "Una foto o video", toca la 2.ª
     miniatura, motivo, enviar → POST con `tabla: "fotos_equipo"`, `registro_id` de esa foto, descripción `Foto · Equipo e1 · …`;
     la foto queda marcada "Eliminación solicitada"; sin motivo o sin elegir, avisa y no envía.
  2. "El equipo completo" → POST con `tabla: "equipos"`.
  3. admin en Solicitudes: la pendiente de `fotos_equipo` muestra `<img>`; "Ver registro" lleva a `#/equipos/e1`.
- Esperado: OK 1–3 y `pruebas/correr.sh` → "Todo OK."
