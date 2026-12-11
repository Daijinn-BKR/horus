# Filtro producción — diseño

## Para qué
Hacer en Horus lo que hace la macro `BuscadorClientes.bas` del Excel "Informe General Producción": se sube el Excel de
producción, se escribe el nombre o el RUT de una empresa y se ven todos sus trabajos de todos los meses, con el total.

## Metas y límites
- Igual que la macro, sin guardar nada: el archivo se lee en el navegador, no se sube, y se olvida al recargar o al
  salir de la pantalla. Horus no guarda nombres, RUT ni filas.
- Solo administradores. Sin parte contable.
- Horus no modifica el Excel: los nombres nuevos se siguen agregando a la hoja "Clientes" con la macro, en Excel.

## Formas consideradas
- **Lista de RUT en Horus (Supabase):** compartida y se completa una vez, pero guarda nombres de clientes en la base.
  Descartada por el usuario: no se debe guardar nada.
- **Lista de RUT en la hoja "Clientes" del mismo Excel (elegida):** igual que la macro; no guarda nada.
- **Ampliar el Buscador de Excel:** toma una hoja por archivo y no busca por RUT; mezclarlo lo complica. Va aparte.

## Diseño
- Administración → **Filtro producción** (`#/admin/produccion`, solo admin).
- Zona para elegir o arrastrar el Excel (.xlsx, .xlsm, .xls). Muestra nombre del archivo, meses leídos y trabajos.
- **Hojas:** las de meses en orden Enero → Diciembre y después cualquier otra con la misma forma; se ignoran "Clientes"
  y "Buscar Cliente". En cada hoja, la fila de encabezados es la que tiene una celda "Empresa"; las columnas se
  reconocen por su encabezado (F.Ing., Empresa, Detalle Servicio, Encargado Recepción, F.Ent., Realizado en,
  Cotización N°, PMS N°, Fact. N°, Valor Neto). Se saltan las filas sin empresa (sumas, "CERRADO").
- **Nombre:** coincidencia parcial sin mayúsculas, tildes, signos ni espacios dobles (la `Normalizar` de la macro).
- **RUT:** con o sin puntos, guion o dígito verificador (7 a 10 caracteres, K solo al final). Se traduce a los nombres
  que tienen ese RUT en la hoja "Clientes" del archivo (Empresa | RUT). Si ninguno lo tiene:
  "El RUT … no está en la hoja Clientes del archivo. Escríbelo en la columna RUT, al lado del nombre del cliente."
- **Resultado:** "N trabajos · Total Valor Neto $ …" (con el RUT, los nombres que lo tienen), y la tabla Empresa, RUT,
  Mes, F.Ing., Detalle Servicio, Encargado Recepción, F.Ent., Realizado en, Cotización N°, PMS N°, Fact. N°, Valor Neto.
  Fechas dd-mm-aaaa, montos con `$`. Sin coincidencias: "No se encontraron registros para «…»". Exportar CSV.
- Sin archivo o con un archivo sin hojas de producción: mensaje claro, sin errores.

## A cargo de quien lo construya
- Archivo propio `js/produccion.js` con funciones puras (leer hojas, normalizar, RUT, buscar) separadas de la pantalla,
  reutilizando `leerArchivo`, `aFecha` y `aNumero` de `excel.js`.
