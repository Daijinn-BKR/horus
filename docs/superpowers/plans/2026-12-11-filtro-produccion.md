# Filtro producción: plan de implementación

> **Para agentes:** SUB-SKILL REQUERIDA: usar superpowers:executing-plans para implementar este plan tarea por tarea.

**Objetivo:** Administración → Filtro producción: subir el Excel de producción y ver todos los trabajos de una empresa
por nombre o RUT, con el total de Valor Neto, sin guardar nada.

**Arquitectura:** `js/produccion.js` exporta funciones puras (`normalizar`, `pareceRut`, `leerProduccion`, `buscar`) y
la pantalla. Lee el archivo con `leerArchivo` de `excel.js` (SheetJS, en el navegador). Todo vive en memoria y se
suelta con `alSalirDeVista`.

**Tecnología:** JS sin build, SheetJS ya usado por Horus, prueba en Playwright.

**Diseño:** `docs/superpowers/specs/2026-12-11-filtro-produccion-design.md`

## Restricciones generales
- Solo admin. No se guarda nada: ni Supabase, ni localStorage, ni sessionStorage.
- Tarjeta: `["produccion", "Filtro producción", "Sube el Informe General de Producción y filtra los trabajos de una empresa por nombre o RUT. El archivo no se guarda.", <icono>]`, después de `"excel"`.
- `sw.js`: `horus-v52` → `horus-v53` y `js/produccion.js` en `BASE`.
- Commits a nombre del usuario, sin `Co-Authored-By`, sin push.

## Puntos a revisar
1. Hojas fuera de orden en el libro (Marzo antes que Febrero): el resultado sale en orden de meses.
2. Filas de suma y "CERRADO" sin empresa: no cuentan ni suman.
3. RUT sin dígito verificador ("70360100") encuentra el registrado "70.360.100-6".
4. Archivo sin hojas de producción: mensaje, sin errores.
5. Recargar la página: no queda nada del archivo.

---

### Task 1: Funciones puras

**Archivos:** Crear `js/produccion.js`. Prueba: `scratchpad/pw/prueba-produccion.cjs` (nuevo), caso 1, con
`page.evaluate(async () => { const P = await import("/js/produccion.js"); … })`.

**Interfaces (produce):**
- `normalizar(s) -> string`: minúsculas, sin tildes, todo lo que no sea a-z/0-9 pasa a espacio, sin espacios dobles.
- `pareceRut(s) -> boolean`: sin puntos/guion/espacios, 7 a 10 caracteres, dígitos y una K opcional al final.
- `leerProduccion(hojas: [{nombre, filas}]) -> { meses: string[], trabajos: Trabajo[], clientes: [{norm, nombre, rut, rutTxt}] }`.
  `Trabajo = { empresa, norm, mes, fIng, detalle, encargado, fEnt, realizado, cotizacion, pms, factura, valor }`.
- `buscar(datos, criterio) -> { error?: string, filas: (Trabajo & {rut})[], total: number, nombres: string[] }`.

- [ ] **Paso 1: prueba que falla.** Libro de prueba (hojas en este orden): `Enero` (título en la fila 2, encabezados en
  la 5, filas: Universidad Santo Tomas 285000; Achs - Angol 1564139; Cencosud - Santa Isabel 906 1089000; fila de suma
  sin empresa; fila "CERRADO"), `Marzo` (Universidad Santo tomás 100000), `Febrero` (Achs Temuco 500000;
  UNIVERSIDAD SANTO-TOMAS 50000), `Clientes` (Empresa | RUT: Achs - Angol 70.360.100-6; Achs Temuco 70360100-6;
  Universidad Santo Tomas vacío), `Buscar Cliente`.
  ```js
  normalizar("  Universidad  Santo-Tomás ") === "universidad santo tomas"
  pareceRut("70.360.100-6") && pareceRut("70360100") && !pareceRut("Achs") && !pareceRut("1234")
  d.meses ≡ ["Enero", "Febrero", "Marzo"]; d.trabajos.length === 6          // puntos 1 y 2
  buscar(d, "santo tomas"): 3 filas, meses ["Enero","Febrero","Marzo"], total 435000
  buscar(d, "70.360.100-6"): empresas ["Achs - Angol","Achs Temuco"], total 2064139, nombres iguales, filas[0].rut "70.360.100-6"
  buscar(d, "70360100").filas.length === 2                                  // punto 3
  buscar(d, "11.111.111-1").error ~ /no está en la hoja Clientes/
  buscar(d, "  ").error ~ /Escribe el nombre o el RUT/
  buscar(d, "zzz").filas.length === 0
  leerProduccion([{ nombre: "Hoja1", filas: [["a", "b"]] }]).meses.length === 0   // punto 4
  ```
- [ ] **Paso 2:** correr, falla por el import (404).
- [ ] **Paso 3:** implementar. Encabezados por `normalizar` y prefijo: `f ing`, `empresa`, `detalle`, `encargado`,
  `f ent`, `realizado`, `cotizacion`, `pms`, `fact`, `valor`. La hoja es de producción si tiene fila con celda
  `empresa` en las primeras 30 filas; se ignoran `clientes` y `buscar cliente`. Total: solo valores numéricos.
- [ ] **Paso 4:** correr, `OK 1`.
- [ ] **Paso 5:** commit `Filtro producción: lectura del Excel y búsqueda por nombre o RUT`.

### Task 2: Pantalla, menú y CSV

**Archivos:** `js/produccion.js` (pantalla y `rutas`), `js/app.js`, `js/admin.js`, `sw.js`. Prueba: caso 2.

**Interfaces:** `export const rutas = [{ patron: /^#\/admin\/produccion$/, acceso: "admin", render: () => pagina() }]`.

- Zona de archivo `#fp-archivo` (.xlsx,.xlsm,.xls), texto `#fp-info` "archivo · N meses · M trabajos",
  formulario `#fp-form` con `#fp-buscar` (Nombre o RUT) y botón Buscar, resumen `#fp-resumen`, tabla `#fp-tabla`,
  botón `#fp-csv` → `descargarCSV("filtro-produccion", columnas, filas)`.
- Fechas `dd-mm-aaaa` (Date de SheetJS o serial de Excel); Valor Neto con `$` y miles.

- [ ] **Paso 1: prueba que falla (caso 2).** El libro se arma en el navegador con SheetJS (servido desde una copia
  local) y se sube con `setInputFiles`. Como admin: tarjeta "Filtro producción" → subir → `#fp-info` contiene
  `3 meses · 6 trabajos` → buscar "santo tomas" → `3 trabajos` y `$ 435.000`, primera fecha `05-01-2026` → buscar el
  RUT → `Achs - Angol, Achs Temuco` → RUT desconocido → aviso → CSV `filtro-produccion…` con 2 filas + encabezado →
  recargar: `#fp-info` vacío y ningún valor del libro en localStorage/sessionStorage (punto 5) → sin `pageerror`.
- [ ] **Paso 2:** correr, falla porque no está la tarjeta.
- [ ] **Paso 3:** implementar y conectar.
- [ ] **Paso 4:** correr, `OK 1` y `OK 2`; `correr.sh` sigue con 9 OK.
- [ ] **Paso 5:** commit `Administración: Filtro producción (buscar trabajos por empresa o RUT en el Excel)`.
