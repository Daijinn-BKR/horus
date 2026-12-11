# Informe PDF del servicio (Lafken)

## Para qué
Mandarle al cliente, por WhatsApp o correo, un informe con todo lo que se hizo en un servicio, en todas sus visitas.

## Objetivos
- El PDF cubre la **serie completa**: todas las visitas del servicio registradas hasta ese momento.
- Si todavía faltan visitas, el PDF lo dice e indica la fecha de la próxima.
- En el celular, un toque abre el menú de compartir con el PDF listo. En el PC, se descarga.

## Fuera de alcance
- Observaciones internas, audios y videos. Los dos primeros son internos y un PDF no puede llevar videos.
- Servicios que siguen en "Por enviar" sin señal: el informe necesita internet para bajar las fotos.
- Que el propio cliente lo descargue desde su cuenta, y el envío automático por correo.

## Formas consideradas
- **A. Imprimir desde el navegador:** sin librerías, pero en el celular son muchos pasos y no se puede compartir directo a WhatsApp.
- **B. jsPDF en el celular** (elegida por el usuario): el PDF se genera en el navegador y se comparte con un toque. Suma unos 350 KB que se bajan solo al usarla.
- **C. Edge Function en Supabase:** más piezas, consume del plan gratis y también necesita internet. No aporta nada frente a la B.

## Diseño
- **Botón "Informe PDF"** en cada tarjeta de la lista de Servicios, para el personal y el admin. Sirve desde cualquier visita de la serie y siempre genera el informe de la serie completa.
- **Datos:**
  - Los servicios de la serie, ordenados por visita: `id = serie` o `serie_id = serie`.
  - De cada visita: fecha, IV, visita N de M, tipos (con el detalle de "Otros"), personal, pegajosas +/−, CSI, foto y foto de las observaciones del IV.
  - El cliente (nombre y RUT) y el total de pegajosas del cliente (`pegajosas_por_cliente`).
- **Contenido:**
  - **Encabezado:** logo de la empresa (`icons/<empresa>.png`), "Informe de servicio", cliente con su RUT, tipos de servicio y "N de M visitas".
  - **Un bloque por visita:** fecha, IV, personal, pegajosas, CSI si es la última, y sus fotos.
  - **Al final:** el total de pegajosas del cliente y, si faltan visitas, "Próxima visita: <fecha>".
  - **Pie de página:** "Generado por Horus · <fecha>" y número de página.
- **Fotos:**
  - Se bajan con URL firmada.
  - Se achican en un canvas (lado mayor ~1600 px, JPEG ~0,7) antes de meterlas, para que el PDF pese poco.
  - Una foto que falla no detiene el informe: queda el texto "Foto no disponible".
- **Librería:**
  - jsPDF en versión UMD, autocontenida, guardada en `js/vendor/`.
  - Se carga solo al apretar el botón, como mediabunny.
- **Nombre del archivo:** `Informe <cliente> <fecha primera visita>.pdf`, sin caracteres raros.
- **Compartir:**
  - Con `navigator.canShare({ files })` se usa `navigator.share`.
  - Si no se puede, el PDF se descarga.
- **Sin señal:** aviso "Necesitas internet para generar el informe".

## A cargo de quien lo construya
- Tamaños, márgenes y tipografía. Usar la Helvetica de jsPDF, que trae tildes y ñ. No usar caracteres fuera de Latin-1: por ejemplo, "-" en vez de "−".
- Mostrar "Generando informe…" mientras baja las fotos.
- Una prueba en el navegador contra el Supabase falso: el PDF se genera, tiene las visitas de la serie y no incluye las observaciones internas.
