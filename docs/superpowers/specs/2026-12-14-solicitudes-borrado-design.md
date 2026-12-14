# Solicitudes de eliminación — diseño

## Para qué
Hoy solo el administrador puede borrar, y el resto se lo pide por WhatsApp. Esto lo pasa a Horus: el jefe/supervisor
y el operario piden que se borre un registro, con un motivo, y el administrador lo aprueba o lo rechaza.

## Metas y límites
- Solo borrar (no otros tipos de pedido). No incluye fotos ni archivos sueltos.
- Nadie más que el administrador borra: la solicitud no borra nada por sí sola.
- Una sola solicitud pendiente por registro.

## Formas consideradas
- **A (elegida): aprobar = ir al registro y borrarlo con el Eliminar de siempre.** Al borrarse, la base marca la
  solicitud como aprobada. Reutiliza el borrado de cada módulo (con sus fotos) y el admin ve el registro antes.
- **B: aprobar borra desde la lista.** Un clic, pero repite el borrado de cada módulo; riesgo de fotos huérfanas.

## Diseño
**Dónde se pide:** donde el administrador ve "Eliminar": servicios, sanitizaciones, planes de visita (Lafken);
órdenes de trabajo, equipos, bobinados, proyectos pendientes, listas de precios y productos (Omega).
- Jefe u operario: botón **"Solicitar eliminación"** → motivo obligatorio. Mientras espera, el registro muestra
  **"Eliminación solicitada"** (lo ven todos, también el admin, para encontrarlo en las listas).
- Rechazada: el registro muestra **"Solicitud rechazada"** con la nota del admin, y se puede volver a pedir.

**Administrador:**
- La campanita suma las solicitudes pendientes; la página de avisos muestra "N solicitudes de eliminación" con
  enlace a Administración → **Solicitudes**.
- Solicitudes: pendientes de todas las empresas (qué es, empresa, quién, cuándo, motivo) con **Ver registro**
  (cambia a la empresa del registro y abre su pantalla, o su lista si no tiene pantalla propia) y **Rechazar** (nota
  opcional). Abajo, las últimas 50 resueltas.

**Base (Supabase, se pega `schema.sql`):** tabla `solicitudes_borrado` (tabla, registro_id, empresa_id, descripcion,
motivo, estado pendiente/aprobada/rechazada, nota, pedido_por, pedido_nombre, creado_en, resuelto_por, resuelto_en).
- Al insertar, la base toma la empresa del propio registro (rechaza si no existe), fija quién pide, la fecha y el
  estado "pendiente". Solo tablas de la lista.
- Pide: staff de esa empresa. Ve: staff de esa empresa y admin. Rechaza: solo admin.
- Al borrar un registro de esas tablas, su solicitud pendiente pasa a "aprobada".
