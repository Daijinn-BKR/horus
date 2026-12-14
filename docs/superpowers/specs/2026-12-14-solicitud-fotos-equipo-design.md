# Solicitud de eliminación: elegir el equipo o una foto/video (diseño corto)

**Para qué:** hoy la solicitud de eliminación de un equipo solo puede pedir borrar el equipo completo. El usuario
quiere que, en la ficha del equipo (Omega), quien pide pueda elegir entre el equipo completo o una foto o video.

**Aprobado por el usuario:**
- "Solicitar eliminación" en la ficha del equipo abre una ventana: `(•) El equipo completo` / `( ) Una foto o video`
  (al elegirla se ven las miniaturas y se toca una) + motivo + `Enviar solicitud`. Reemplaza los `prompt` en equipos.
- Administración → Solicitudes muestra la miniatura de la foto/video pedido; "Ver registro" abre la ficha del equipo,
  donde esa foto/video sale marcado "Eliminación solicitada". El admin la borra con la ✕ de siempre y la solicitud queda
  aprobada sola.
- Solo equipos (fotos de órdenes y servicios quedan igual).

**Enfoques:** (a) nuevas tablas permitidas `fotos_equipo`/`videos_equipo` en `solicitudes_borrado` (elegido: reutiliza
todo el flujo, triggers incluidos); (b) un campo "qué borrar" dentro de la solicitud del equipo (descartado: la
aprobación automática al borrar y el índice de pendientes dejan de calzar).

**Decisiones del constructor:**
- Base: `tabla` acepta también `fotos_equipo` y `videos_equipo` (se reemplaza el check, idempotente); columna nueva
  `padre_id text` = id del equipo, la pone el trigger; la empresa sale del equipo. El trigger de borrado se agrega a
  las dos tablas (al borrar el equipo, sus fotos se borran en cascada y sus solicitudes quedan aprobadas).
- Descripción: `Foto · Equipo X · Cliente` / `Video · …`, recortada a 300. Motivo con `maxlength` 500.
- La marca en la ficha la ve todo el personal (así nadie pide dos veces lo mismo).
- Duplicado: "Ya hay una solicitud pendiente para esa foto o video."
- Equipo sin fotos ni videos: la opción "Una foto o video" queda desactivada con el texto "Este equipo no tiene fotos ni videos."
