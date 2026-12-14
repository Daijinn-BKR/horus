# Planos en los servicios de Lafken (diseño corto)

**Para qué:** los operarios de Lafken necesitan subir los planos del lugar (estaciones de cebo, etc.) a cada visita y
encontrarlos en las visitas siguientes al mismo cliente sin buscar.

**Decidido con el usuario (opción C):**
- En cada tarjeta de la lista de Servicios, un botón **Planos** junto a "Informe PDF" (con el número si ya tiene: `Planos · 2`).
- Abre una **barra lateral** (a la derecha) "Planos · CLIENTE · fecha" con:
  - **Esta visita**: sus planos y **Subir plano** (lo que se sube queda en esa visita).
  - **Otras visitas de este cliente**: los planos subidos en sus otras visitas, agrupados por fecha (la más nueva primero).

**Enfoques:** (a) guardar los planos como un tipo más de `servicio_archivos` (elegido: misma carpeta, permisos y borrado
que los videos y audios del servicio); (b) tabla nueva de planos por cliente (descartado: el usuario quiere que se suban
a la visita; la vista por cliente sale igual de (a)).

**Decisiones del constructor:**
- Formatos: fotos (se reducen a 3200 px en JPEG para que el plano se siga leyendo; HEIC queda como JPEG) y **PDF** (hasta 50 MB).
  El bucket `servicios` acepta además `application/pdf`.
- Fotos se ven como miniaturas que abren la imagen; PDF como recuadro "PDF" que lo abre en otra pestaña.
- Sube cualquier persona del personal de la empresa; borra solo el admin (✕), como los demás archivos.
- Sin señal: "Sin señal: los planos necesitan internet." (no se guardan en el celular).
- La línea "N videos · N audios" de la tarjeta deja de contar los planos como audios.
- No entran al Informe PDF del cliente.

## Agregado: planos del cliente, sin visita
**Pedido:** poder subir planos sin una visita asociada, pero siempre de un cliente.
- Botón **Planos** junto a "Calendario" en Servicios: abre la misma barra lateral con un selector de cliente (parte con el
  del filtro, si hay), **Planos del cliente (sin visita)** con **Subir plano**, y **Planos de sus visitas** agrupados por fecha.
- Desde la tarjeta de una visita, la barra agrega la sección **Planos del cliente (sin visita)** (solo para ver; se suben desde el botón de arriba).
- Base (decisión del constructor): tabla `cliente_planos` (cliente, empresa, ruta única, quién y cuándo), archivos en
  `<empresa>/clientes/<cliente>/` del bucket `servicios`. Ve y sube el personal de la empresa (solo en la carpeta de ese
  cliente y si el cliente es de esa empresa); borra el admin. `ruta_registrada` la incluye para que nadie borre el archivo
  de un plano registrado.
