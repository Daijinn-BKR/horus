# Avisos en el celular (visitas atrasadas): plan

> Ejecutar con superpowers:executing-plans (inline). Spec: `docs/superpowers/specs/2026-12-14-avisos-push-design.md`.

**Objetivo:** a las 9:00 de Chile, aviso push con las visitas atrasadas a jefes y operarios suscritos de cada empresa con `servicios`.
**Arquitectura:** dos funciones SQL solo para `service_role` entregan atrasadas y destinos; la Edge Function `avisos-push`
(llamada por `pg_cron`) arma el texto y envía con `npm:web-push@3.6.7` (`generateRequestDetails` + `fetch`); el navegador
suscribe/desuscribe con dos RPC y el SW muestra el aviso.

## Restricciones
- Rama `dev`; commits a nombre del usuario, sin Co-Authored-By; sin push salvo que el usuario lo pida.
- Caché del SW `horus-v56` → `horus-v57`, con `js/avisos-push.js` en `BASE`.
- La clave privada VAPID nunca se imprime ni entra al repo.

## Rulings respecto del spec
- Las atrasadas se calculan en SQL (`push_atrasadas()`, reusa `proximas_visitas` y `visitas_siguientes`, fecha de Chile
  con `now() at time zone 'America/Santiago'`) en vez de en la función: una sola fuente, probada en `pruebas.sql`.
  La función solo arma el texto y decide la hora (módulo puro `avisos.ts`).

## Review Focus
1. Celular compartido: otra persona entra en un celular ya suscrito → la suscripción pasa a ella (al abrir el panel se re-registra).
2. Cerrar sesión sin señal no debe quedarse colgado (desuscribir con tope de 3 s).
3. Suscripción vencida (404/410) se borra; otro error no corta el envío al resto.
4. Llamada sin `x-clave` correcta → 401 y nada enviado.
5. Hora de Chile con cambio de horario (UTC−3 / UTC−4).

---

### Task 1: Base
- Files: `supabase/schema.sql` (sección nueva antes de `notify pgrst`), `supabase/pruebas.sql`.
- Produce: tabla `push_suscripciones(endpoint pk, p256dh, auth, usuario_id → perfiles on delete cascade, creado_en)`, RLS sin políticas;
  `push_suscribir(p_endpoint text, p_p256dh text, p_auth text) returns void` (definer; exige sesión, `https://`, largos ≤1000/≤200; upsert a `auth.uid()`);
  `push_desuscribir(p_endpoint text) returns void` (borra si es del usuario); `push_atrasadas() returns table(empresa_id text, cliente text, proxima date)`
  ordenada por empresa, proxima, cliente; `push_destinos() returns table(empresa_id text, endpoint text, p256dh text, auth text)`
  (perfiles activos jefe/operario de empresas con `servicios`). Las dos últimas: solo `service_role`.
- Pruebas primero (sección "Avisos push" antes de `rollback;`): suscribir guarda a nombre de quien llama; otro usuario
  re-suscribe el mismo endpoint → queda a su nombre; desuscribir de otro no borra; `http://` y endpoint de 1001 caracteres fallan;
  `authenticated` no puede ejecutar `push_atrasadas`/`push_destinos`; como `service_role`: atrasadas trae el plan activo vencido
  y la siguiente visita vencida de Lafken, no el plan inactivo ni el de fecha futura ni nada de Omega; destinos trae al operario
  de Lafken y no al admin ni a Omega.
- Run: `pruebas/sql.sh` → "Todas las pruebas pasaron."

### Task 2: Edge Function
- Files: `supabase/functions/avisos-push/avisos.ts` (puro), `supabase/functions/avisos-push/index.ts`,
  `pruebas/avisos-texto.cjs`, `pruebas/avisos-funcion.cjs`.
- `avisos.ts`: `esLaHora(ahora: Date, hora = 9): boolean` (America/Santiago); `textoAviso(filas: {cliente: string, proxima: string}[]): {title, body, url, tag} | null`
  — `url: "#/avisos"`, `tag: "visitas-atrasadas"`; textos del spec.
- `index.ts`: 401 sin `x-clave` = `AVISOS_CLAVE`; sin `{"forzar": true}` y fuera de hora → `{omitido}`; RPC con la service role;
  por empresa, envía a sus destinos; 404/410 → `DELETE push_suscripciones?endpoint=eq.…`; responde `[{empresa, atrasadas, enviados, borrados, fallidos}]`.
- Pruebas primero:
  - `avisos-texto.cjs` (Node importa el .ts): textos con 0/1/3 (2 clientes)/5 visitas; `esLaHora` a las 12:00Z de enero (9:00 en verano) y 13:00Z de julio (9:00 en invierno), y falso a las 13:00Z de enero.
  - `avisos-funcion.cjs`: la función corre en `public.ecr.aws/supabase/edge-runtime:v1.79.3` contra un Supabase y un
    servicio de push falsos en Node; sin clave → 401 y 0 envíos; con `forzar` → 2 envíos cifrados (`aes128gcm`, `vapid t=`)
    que al descifrarse traen el texto esperado; el endpoint que responde 410 se borra.

### Task 3: Navegador
- Files: `js/avisos-push.js` (nuevo), `js/calendario.js` (panel en Avisos), `js/app.js` (desuscribir al salir), `sw.js`, `pruebas/avisos-push.cjs`.
- `avisos-push.js` exporta `VAPID_PUBLICA`, `puedeRecibir()`, `panelPushHTML()`, `activarPanelPush(raiz)`, `quitarPushAlSalir()`.
- Pruebas primero (`avisos-push.cjs`, PushManager simulado): operario de Lafken ve "Activar avisos" → `push_suscribir` con las claves
  y `applicationServerKey` = `VAPID_PUBLICA` → "Desactivar avisos" → `push_desuscribir`; al abrir con suscripción existente la re-registra;
  salir llama `push_desuscribir`; admin y operario de Omega no ven el panel; sin `PushManager` sale el texto de iPhone; permiso
  bloqueado sale su texto; el SW muestra el aviso al recibir un push y al tocarlo abre `#/avisos`.
- Run: `pruebas/correr.sh` → "Todo OK."

### Task 4: Claves, README y cierre
- Generar `~/horus-avisos.env` (600) con `VAPID_PUBLICA`, `VAPID_PRIVADA`, `AVISOS_CLAVE` sin imprimir la privada; copiar la pública en `js/avisos-push.js`.
- README: sección "Avisos en el celular" (secrets, deploy, `cron.schedule('avisos-push', '0 12,13 * * *', …)` con `x-clave`, prueba con `forzar`).
- Revisión final y commit.
