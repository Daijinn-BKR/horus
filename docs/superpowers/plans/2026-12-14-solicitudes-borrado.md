# Solicitudes de eliminación: plan de implementación

> **Para agentes:** SUB-SKILL REQUERIDA: usar superpowers:executing-plans para implementar este plan tarea por tarea.

**Objetivo:** el jefe/operario pide borrar un registro con un motivo; el admin lo ve en la campanita y en
Administración → Solicitudes, lo rechaza o lo borra con el Eliminar de siempre (y la solicitud se aprueba sola).

**Arquitectura:** tabla `solicitudes_borrado` con triggers (completar al pedir, aprobar al borrar) y RLS en
`schema.sql`. `js/solicitudes.js`: un hueco `solicitudHTML(tabla, id, desc)` que cada módulo pone junto a su
Eliminar y `activarSolicitudes(raiz)` que lo llena (chip o botón), más la página del admin y el conteo de la campanita.

**Diseño:** `docs/superpowers/specs/2026-12-14-solicitudes-borrado-design.md`

## Restricciones generales
- Tablas: `servicios, sanitizaciones, planes_visita, ordenes_trabajo, equipos, bobinados, proyectos_pendientes, listas_precios, productos`.
- Textos: `Solicitar eliminación`, `Eliminación solicitada`, `Solicitud rechazada`, `Solicitudes de eliminación`.
- `sw.js`: `horus-v53` → `horus-v54`, `js/solicitudes.js` en `BASE`.
- Commits a nombre del usuario, sin `Co-Authored-By`, sin push.

## Puntos a revisar
1. Operario de otra empresa no puede pedir ni ver solicitudes ajenas.
2. No se puede falsificar quién pide ni pedir con estado "aprobada".
3. Doble pedido del mismo registro: mensaje claro, no error crudo.
4. Admin con otra empresa activa: "Ver registro" cambia a la empresa del registro.
5. Sin señal: la pantalla del registro sigue funcionando (el hueco queda vacío).

---

### Task 1: Base de datos
**Archivos:** `supabase/schema.sql` (sección nueva al final, antes de `notify pgrst`), `supabase/pruebas.sql`.
- [ ] **Paso 1: pruebas que fallan** en `pruebas.sql` (antes del `rollback`), con el operario de Omega (`…0c`), el de
  Lafken (`…0b`) y el admin (`…0a`): pide `eqomega1` → queda `pendiente`, `empresa_id = omega`, `pedido_por` = él aunque
  mande otro y aunque mande `estado = 'aprobada'`; segundo pedido pendiente → error de índice único; Lafken no puede
  pedir `eqomega1` y no ve la solicitud; registro inexistente → error; tabla `perfiles` → error; motivo vacío → error;
  operario no puede rechazar (0 filas); admin rechaza con nota; se puede volver a pedir; admin borra `eqomega2` con
  solicitud pendiente → queda `aprobada` con `resuelto_por` = admin.
- [ ] **Paso 2:** correr en Docker (`postgres:16`, mismos pasos que `.github/workflows/pruebas.yml`): falla.
- [ ] **Paso 3:** tabla, índice único parcial `(tabla, registro_id) where estado = 'pendiente'`, trigger `before insert`
  (security definer: empresa del registro por SQL dinámico con `%I` y la tabla en una lista fija, `pedido_por =
  auth.uid()`, `pedido_nombre = ot_nombre_usuario()`, `estado = 'pendiente'`, `creado_en = now()`), trigger `after
  delete` en las 9 tablas, auditoría, RLS: ver `es_staff(empresa_id)`, crear `es_staff(empresa_id) and pedido_por =
  auth.uid()`, editar `es_admin()`.
- [ ] **Paso 4:** correr: pasa, y `schema.sql` se puede correr dos veces.
- [ ] **Paso 5:** commit `Solicitudes de eliminación: tabla y permisos en la base`.

### Task 2: Pantallas
**Archivos:** crear `js/solicitudes.js`; modificar `js/admin.js` (tarjeta `["solicitudes", "Solicitudes", "Pedidos de eliminación del personal: revisa el registro y bórralo, o recházalo.", icono]` antes de `"auditoria"`), `js/app.js` (rutas), `js/calendario.js` (campanita y avisos), los 9 módulos, `sw.js`. Prueba: `scratchpad/pw/prueba-solicitudes.cjs`.
**Interfaces:** `solicitudHTML(tabla, id, descripcion) -> string`, `activarSolicitudes(raiz) -> Promise`,
`contarSolicitudes() -> Promise<number>` (0 si no es admin o falla), `rutas` con `#/admin/solicitudes`.
- [ ] **Paso 1: prueba que falla.** Supabase falso con `solicitudes_borrado`. Como operario de Omega en la ficha de
  una OT: botón "Solicitar eliminación" → motivo (prompt) → POST con `tabla, registro_id, descripcion, motivo` → chip
  "Eliminación solicitada". Con una rechazada: chip "Solicitud rechazada" con la nota y el botón otra vez. Error de
  duplicado (código 23505) → aviso "Ya hay una solicitud pendiente para este registro.". Como admin con Lafken activa:
  campanita cuenta la pendiente; Administración → Solicitudes la lista; "Ver registro" deja Omega activa y abre
  `#/ordenes/<id>`; "Rechazar" hace PATCH con `estado: "rechazada"` y la nota. Sin `pageerror`.
- [ ] **Paso 2:** correr: falla.
- [ ] **Paso 3:** implementar y conectar los 9 módulos (hueco junto a su Eliminar y `activarSolicitudes` tras pintar;
  en listas de precios e inventario se actualiza al cambiar de lista o abrir el producto).
- [ ] **Paso 4:** correr: pasa; `correr.sh`, `prueba-resumen.cjs` y `prueba-produccion.cjs` siguen pasando.
- [ ] **Paso 5:** commit `Solicitudes de eliminación: pedir desde cada registro y revisarlas en Administración`.
