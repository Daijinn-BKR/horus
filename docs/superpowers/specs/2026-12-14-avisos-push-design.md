# Avisos en el celular: visitas atrasadas (diseño)

## Para qué
En Lafken se pasan visitas: la campanita de Horus las muestra, pero solo si alguien abre la app. El usuario quiere que
a **todos los operarios y jefes de Lafken** les llegue al celular, aunque Horus esté cerrado, un aviso con las visitas
atrasadas.

## Qué hace
- Todos los días a las **9:00 (hora de Chile)**, si la empresa tiene visitas atrasadas, cada celular suscrito de su
  personal recibe **un** aviso:
  - título: `Visitas atrasadas`
  - texto: cuenta visitas y nombra clientes distintos, el más atrasado primero, hasta 2 nombres (decisión del constructor):
    `1 visita atrasada: CLIENTE A` · `3 visitas atrasadas: CLIENTE A y CLIENTE B` (A tiene dos) ·
    `5 visitas atrasadas: CLIENTE A, CLIENTE B y 2 clientes más`.
  - al tocarlo abre Horus en `#/avisos` (la página de la campanita, que operarios y jefes ya ven).
- Si no hay atrasadas, no llega nada.
- **Atrasada** = con fecha anterior a hoy (fecha de Chile), contando lo mismo que la campanita:
  - planes de visita activos (`proximas_visitas(empresa)`, `activo` y `proxima < hoy`);
  - siguientes visitas de servicios con varias visitas (`visitas_siguientes(empresa)`, `proxima < hoy`).
  (La campanita además cuenta lo de los próximos 7 días; el aviso, solo lo atrasado.)
- **Quién recibe**: perfiles activos con rol `jefe` u `operario` de cada empresa que tenga el módulo `servicios`
  (hoy solo Lafken). No se escribe "lafken" en el código. El admin no recibe.
- **Activarlo** (una vez por celular): en la página Avisos, un panel "Avisos en este celular" con el botón
  **Activar avisos** (pide el permiso del navegador). Si ya está activo: **Desactivar avisos**. Solo se muestra a
  quienes pueden recibir (jefe u operario de una empresa con `servicios`).
  - Sin soporte (iPhone sin instalar Horus, navegador viejo): en vez del botón, el texto
    "Para recibir avisos en iPhone, instala Horus en la pantalla de inicio (Compartir → Agregar a inicio)."
  - Permiso bloqueado: "Los avisos están bloqueados en este navegador. Actívalos en los ajustes del sitio."
- **Cerrar sesión** quita la suscripción de ese celular (para que un celular prestado no siga recibiendo).

## Cómo (decidido con el usuario)
**Enfoque A**: función de Supabase (Edge Function `avisos-push`) que llama `pg_cron`, igual que `tuya-nivel`.
- Descartado B (tarea programada en GitHub como el respaldo): GitHub atrasa esas tareas y las claves quedarían
  repartidas. Descartados servicios externos (OneSignal/Firebase): mandarían datos de clientes a terceros.
- **9:00 de Chile con cambio de horario**: `pg_cron` usa UTC. Se programa `0 12,13 * * *` y la función solo envía si
  en `America/Santiago` son las 9 (la otra llamada no hace nada).
- **Protección**: la función se despliega `--no-verify-jwt` (como `tuya-nivel`) pero exige el encabezado
  `x-clave` igual al secret `AVISOS_CLAVE`; si no, responde 401 y no envía nada. Body `{"forzar": true}` se salta la
  hora (para probar después de desplegar).
- **Claves VAPID** (decisión del constructor): se generan una sola vez al construir, en este equipo, directo a un
  archivo fuera del repo (`~/horus-avisos.env`, permisos 600) con `VAPID_PUBLICA`, `VAPID_PRIVADA` y `AVISOS_CLAVE`
  (aleatoria); la privada no se muestra en pantalla. La pública se copia como constante en `js/avisos-push.js`
  (es pública). El usuario sube el archivo con `npx supabase secrets set --env-file ~/horus-avisos.env` y lo borra.
  `VAPID_SUBJECT` (`mailto:` del usuario) lo agrega el usuario en ese mismo paso; no va al repo.
- **Base** (al final de `schema.sql`, antes de `notify pgrst`):
  - tabla `push_suscripciones`: `endpoint text primary key`, `p256dh text not null`, `auth text not null`,
    `usuario_id uuid not null references perfiles(id) on delete cascade`, `creado_en timestamptz default now()`.
    RLS activa, sin políticas para `authenticated` (solo se toca por las funciones de abajo y por la Edge Function
    con la service role).
  - `push_suscribir(p_endpoint, p_p256dh, p_auth)` security definer: upsert por `endpoint` dejando
    `usuario_id = auth.uid()` (si el celular pasa a otra persona, queda a nombre de la nueva). Valida largos
    (endpoint ≤ 1000, `https://`; claves ≤ 200).
  - `push_desuscribir(p_endpoint)` security definer: borra esa fila si es del usuario.
  - Ninguna de las dos para `anon`.
- **Función** (`supabase/functions/avisos-push/`): con la service role, por cada empresa con `servicios`: pide las dos
  RPC, filtra atrasadas, arma el texto; si hay, envía a las suscripciones del personal (jefe/operario activos).
  Suscripción que responde 404/410 se borra. Responde un JSON con lo enviado (`{empresa, atrasadas, enviados, borrados}`).
  La parte de cálculo (atrasadas, texto, ¿son las 9?) va en un módulo aparte sin dependencias, para probarla.
- **Navegador**: módulo nuevo `js/avisos-push.js` (panel, activar, desactivar, quitar al salir); `sw.js` recibe el
  aviso (`push` → `showNotification`, con `tag: "visitas-atrasadas"` para no apilar) y al tocarlo enfoca o abre Horus en
  `#/avisos` (`notificationclick`). Caché del SW: `horus-v55`, con el archivo nuevo en `BASE`.
- **README**: sección "Avisos en el celular" con los pasos únicos: generar las claves VAPID, secrets, desplegar,
  `cron.schedule`.

## No es parte de esto
- Otros avisos (solicitudes, clientes sin RUT, facturas): después, si el usuario los pide.
- Elegir la hora desde la app, o avisos por persona según quién hizo el servicio (el usuario eligió "a todos").
- Aviso para el admin.

## Riesgos y límites
- iPhone: solo con Horus instalado en la pantalla de inicio (iOS 16.4+).
- La base es una sola: pegar `schema.sql` y programar el cron afecta a producción. Los cambios solo agregan
  (tabla y dos funciones nuevas), no tocan nada existente.
- Librería de envío en Deno: probar primero `npm:web-push@3.6.7`; si no corre en el runtime de Supabase, usar
  `jsr:@negrel/webpush` (solo WebCrypto). Lo decide quien construya, verificándolo.

## Pruebas
- **Base** (`supabase/pruebas.sql`): suscribir crea la fila a nombre del usuario; otro usuario no la ve ni la borra;
  suscribir el mismo endpoint con otro usuario la pasa a él; `anon` no puede; largos inválidos fallan.
- **Cálculo** (Deno, en Docker): atrasadas solo `< hoy` en fecha de Chile (borde de medianoche UTC), planes inactivos
  fuera, texto con 1, 2 y 5 visitas, "son las 9" en verano e invierno.
- **Navegador** (`pruebas/`, Playwright con Supabase falso): el panel aparece al operario de Lafken y no al admin ni a
  Omega; Activar llama `push_suscribir` con las claves (suscripción del navegador simulada); Desactivar llama
  `push_desuscribir`; cerrar sesión desuscribe; sin `PushManager` sale el texto de iPhone; el SW muestra el aviso al
  recibir un `push` y al tocarlo abre `#/avisos`.
- **Envío real**: a mano después de desplegar, con `{"forzar": true}`.
