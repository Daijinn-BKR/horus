# Resumen del mes: plan de implementación

> **Para agentes:** SUB-SKILL REQUERIDA: usar superpowers:subagent-driven-development (recomendado) o superpowers:executing-plans para implementar este plan tarea por tarea. Los pasos usan casillas (`- [ ]`).

**Objetivo:** una página nueva, Administración → Resumen del mes, que muestra para la empresa activa los totales del mes comparados con el mes anterior, una tabla por persona y el detalle de cada trabajo, con Exportar CSV.

**Arquitectura:**
- `js/resumen-cuentas.js` tiene solo funciones puras: reciben filas y un mes y devuelven números. No importa nada.
- `js/resumen.js` pide los datos a Supabase (desde el inicio del mes anterior hasta el fin del mes elegido), llama a las cuentas dos veces (mes elegido y mes anterior) y pinta la página.
- `admin.js` suma la tarjeta y `app.js` la ruta.

**Tecnología:** JS sin build (módulos ES), Supabase JS, prueba en Playwright contra un Supabase falso.

**Diseño:** `docs/superpowers/specs/2026-12-11-resumen-del-mes-design.md`

## Restricciones generales
- Solo admin (`acceso: "admin"`). Usa `H.empresa`, la empresa activa. La sección Omega se muestra si `H.empresa.modulos` incluye `ordenes` o `equipos`; la sección Lafken, si incluye `servicios`.
- Mes con formato `"AAAA-MM"`. El selector ofrece los últimos 12 meses (con `hoy()`) y parte en el mes actual. Un timestamp pertenece al mes según la **hora local** del navegador; una fecha `AAAA-MM-DD`, según su texto.
- Promedios con un decimal y coma (`es-CL`). Sin datos: `—`.
- Comparación: `▲ n` / `▼ n` / `=`, con la diferencia absoluta y el mismo formato del valor. Si falta alguno de los dos valores, va vacía.
- Textos exactos:
  - Título: `Resumen del mes`.
  - Sin señal: `Sin señal: el resumen necesita internet.`
  - Tarjeta del menú: `["resumen", "Resumen del mes", "Eficiencia y trazabilidad de la empresa activa: totales, por persona y detalle de cada trabajo.", <icono>]`.
- Un trabajo con varias personas cuenta completo para cada una.
- Commits a nombre del usuario, **sin** `Co-Authored-By`; **no** hacer push. Subir el caché de `sw.js` (`horus-v51` → `horus-v52`) y agregar los dos archivos nuevos a `BASE`.

## Puntos a revisar
1. **Borde de mes en hora de Chile:** `2026-11-01T02:00:00Z` es el 31 de octubre a las 23:00 en Santiago, así que cuenta en **octubre**.
2. **Visita a tiempo con la visita anterior en otro mes:** la visita 2 de noviembre se compara con la `proxima_fecha` de la visita 1 de octubre.
3. **Orden devuelta que no se creó ni se terminó en el mes:** igual cuenta en "Devueltas", y en la persona y el detalle.
4. **Mes sin datos:** se ve `—` y `0`, sin `NaN` ni errores.
5. **Empresa con un solo tipo de módulo:** solo se ve su sección.

---

### Task 1: Cuentas puras

**Archivos:**
- Crear: `js/resumen-cuentas.js`
- Prueba: `/tmp/claude-1000/s/586917989573/scratchpad/pw/prueba-resumen.cjs` (nuevo). Con Chromium, `timezoneId: "America/Santiago"`, abre `http://localhost:8765/index.html` y prueba con `page.evaluate(async () => { const C = await import("/js/resumen-cuentas.js"); … })`.

**Interfaces (produce):**
- `mesAnterior(mes: string) -> string`: `"2026-01"` → `"2025-12"`.
- `enMes(fecha: string|null, mes: string) -> boolean`: con `AAAA-MM-DD` compara el texto; con timestamp usa la fecha local; con null devuelve false.
- `dias(desde: string, hasta: string) -> number`: diferencia en días, con decimales.
- `comparar(actual: number|null, anterior: number|null) -> string`: `"▲ 3"`, `"▼ 0,6"`, `"="` o `""`.
- `cuentasOmega({ ordenes, devoluciones, equipos, mantenciones, bobinados, productos }, mes)` devuelve:
  `{ totales: { creadas, terminadas, diasTerminar, diasVerificar, devueltas, equipos, salieron, volvieron, bobinados, stockBajo }, personas: [{ nombre, terminadas, diasTerminar, devueltas }], detalle: [{ numero, titulo, personal, creado_en, terminado_en, dias, verificado_en, devuelta }] }`.
  - `ordenes[i] = { id, numero, titulo, creado_en, terminado_en, verificado_en, orden_personal: [{ personal: { nombre } }] }`.
  - `devoluciones[i] = { orden_id, fecha, ordenes_trabajo: { numero, titulo, orden_personal } }`.
  - `diasTerminar` y `diasVerificar` valen `null` si no hay datos.
  - `personas`: todas las personas con alguna orden terminada o devuelta en el mes, ordenadas por terminadas (desc) y luego por nombre.
  - `detalle`: las órdenes creadas, terminadas o devueltas en el mes, sin repetir, ordenadas por número.
  - `stockBajo` cuenta los productos con `stock_minimo > 0 && stock <= stock_minimo`, sin mirar el mes.
- `cuentasLafken({ servicios, atrasadas, finalizadas }, mes)` devuelve:
  `{ totales: { visitas, clientes, aTiempo, conFecha, atrasadas, pegAgregadas, pegQuitadas, sanFinalizadas, sanEstanques }, personas: [{ nombre, visitas, clientes, aTiempo, conFecha }], detalle: [{ fecha, cliente, tipos, visita, visitas, iv, personal, estado }] }`.
  - `servicios[i] = { id, serie_id, visita, visitas, fecha, proxima_fecha, cliente_id, clientes: { nombre }, tipos, iv, pegajosas_agregadas, pegajosas_quitadas, servicio_personal: [{ personal: { nombre } }] }`. Incluye las visitas anteriores de cada serie, aunque sean de otro mes.
  - `estado` es `"a tiempo"`, `"atrasada"` o `"sin fecha"`. Una visita N > 1 se compara con la `proxima_fecha` de la visita N−1 de la misma serie (`serie_id ?? id`); si no hay visita N−1 o no tiene fecha, es `"sin fecha"`.
  - `atrasadas` es un número y pasa tal cual.
  - `finalizadas[i] = { fecha, despues: { estanques } }`.
  - `personas` va ordenado por visitas (desc) y luego por nombre.
  - `detalle` va ordenado por fecha.

- [ ] **Paso 1: Escribir la prueba que falla**

Datos de Omega. Las horas van sin zona, es decir, en hora local:
- `o1`: n° 1, creada `2026-11-03T12:00`, terminada `2026-11-05T12:00`, verificada `2026-11-06T12:00`. Personal: Juan y Pedro.
- `o2`: n° 2, creada `2026-10-20T12:00`, terminada `2026-11-10T12:00`, sin verificar. Personal: Pedro.
- `o3`: n° 3, creada `2026-11-25T12:00`, sin terminar. Personal: Juan.
- `o4`: n° 4, creada `2026-10-01T12:00`, terminada `2026-10-04T12:00`, verificada `2026-10-05T12:00`. Personal: Juan.
- Devoluciones: una de `o2` el `2026-11-08T12:00`, con su `ordenes_trabajo`.
- Equipos: creados el `2026-11-02T10:00` y el `2026-10-30T10:00`.
- Mantenciones: una salió el `2026-11-04` y volvió el `2026-11-20`; otra salió el `2026-10-15` y no ha vuelto.
- Bobinados: uno del `2026-11-15`.
- Productos: `{2,5}`, `{9,5}`, `{0,0}`.

```js
const n = C.cuentasOmega(D, "2026-11"), o = C.cuentasOmega(D, "2026-10");
assert.deepStrictEqual(n.totales, { creadas: 2, terminadas: 2, diasTerminar: 11.5, diasVerificar: 1, devueltas: 1, equipos: 1, salieron: 1, volvieron: 1, bobinados: 1, stockBajo: 1 });
assert.deepStrictEqual(o.totales, { creadas: 2, terminadas: 1, diasTerminar: 3, diasVerificar: 1, devueltas: 0, equipos: 1, salieron: 1, volvieron: 0, bobinados: 0, stockBajo: 1 });
assert.deepStrictEqual(n.personas, [{ nombre: "Pedro", terminadas: 2, diasTerminar: 11.5, devueltas: 1 }, { nombre: "Juan", terminadas: 1, diasTerminar: 2, devueltas: 0 }]);
assert.deepStrictEqual(n.detalle.map((d) => [d.numero, d.devuelta]), [[1, false], [2, true], [3, false]]);
assert.strictEqual(C.comparar(2, 1), "▲ 1"); assert.strictEqual(C.comparar(11.5, 3), "▲ 8,5");
assert.strictEqual(C.comparar(1, 1), "="); assert.strictEqual(C.comparar(null, 3), "");
assert.strictEqual(C.mesAnterior("2026-01"), "2025-12");
assert(C.enMes("2026-11-01T02:00:00Z", "2026-10") && !C.enMes("2026-11-01T02:00:00Z", "2026-11"));   // punto a revisar 1
assert.strictEqual(C.cuentasOmega({ ordenes: [], devoluciones: [], equipos: [], mantenciones: [], bobinados: [], productos: [] }, "2026-11").totales.diasTerminar, null); // punto 4
```

Datos de Lafken:
- Serie `a1`:
  - Visita 1 de 3: `2026-10-28`, próxima `2026-11-10`, cliente c1 "Santo Tomás", Ana, +2/0.
  - Visita 2 (`a2`): `2026-11-09`, próxima `2026-11-30`, Ana y Luis, +4/−1.
- Serie `b1`:
  - Visita 1 de 2: `2026-11-05`, próxima `2026-11-12`, cliente c2 "Colegio", Luis.
  - Visita 2 (`b2`): `2026-11-15`, Luis.
- `d1`: visita 1 de 1, `2026-10-10`, c1, Ana.
- `atrasadas: 3`.
- Finalizadas: `{ fecha: "2026-11-20T15:00", despues: { estanques: 6 } }` y `{ fecha: "2026-10-02T10:00", despues: { estanques: 4 } }`.

```js
const l = C.cuentasLafken(L, "2026-11"), lo = C.cuentasLafken(L, "2026-10");
assert.deepStrictEqual(l.totales, { visitas: 3, clientes: 2, aTiempo: 1, conFecha: 2, atrasadas: 3, pegAgregadas: 4, pegQuitadas: 1, sanFinalizadas: 1, sanEstanques: 6 });
assert.deepStrictEqual([lo.totales.visitas, lo.totales.clientes, lo.totales.conFecha, lo.totales.sanEstanques], [2, 1, 0, 4]);
assert.deepStrictEqual(l.personas, [{ nombre: "Luis", visitas: 3, clientes: 2, aTiempo: 1, conFecha: 2 }, { nombre: "Ana", visitas: 1, clientes: 1, aTiempo: 1, conFecha: 1 }]);
assert.deepStrictEqual(l.detalle.map((d) => [d.fecha, d.estado]), [["2026-11-05", "sin fecha"], ["2026-11-09", "a tiempo"], ["2026-11-15", "atrasada"]]); // punto 2
```

- [ ] **Paso 2: Correr y ver que falla**

```bash
S=/tmp/claude-1000/s/586917989573/scratchpad; cp -r js/. $S/web/js/
(ss -ltn | grep -q ":8765 ") || (cd $S/web && setsid python3 -m http.server 8765 </dev/null >/dev/null 2>&1 &)
cd $S/pw && PLAYWRIGHT_BROWSERS_PATH=$PWD/navegadores node prueba-resumen.cjs
```
Resultado esperado: FALLA, porque falla el import de `/js/resumen-cuentas.js` (404).

- [ ] **Paso 3: Implementar `js/resumen-cuentas.js`** con las firmas de arriba. Sin imports. Formatear con `new Intl.NumberFormat("es-CL", { maximumFractionDigits: 1 })`.

- [ ] **Paso 4: Correr y ver que pasa.** Mismo comando. Resultado esperado: `OK 1: cuentas de Omega y Lafken`.

- [ ] **Paso 5: Commit**
```bash
git add js/resumen-cuentas.js docs/superpowers/plans/2026-12-11-resumen-del-mes.md
git commit -m "Resumen del mes: cuentas de eficiencia de Omega y Lafken"
```

### Task 2: Página, menú y CSV

**Archivos:**
- Crear: `js/resumen.js`
- Modificar:
  - `js/app.js`: `import * as resumen` y `...resumen.rutas` en `RUTAS`.
  - `js/admin.js`: entrada en `SECCIONES`, antes de `"auditoria"`.
  - `sw.js`: CACHE y `BASE`.
- Prueba: `prueba-resumen.cjs`, caso 2.

**Interfaces:**
- Consume las cuentas de la Task 1.
- Produce: `export const rutas = [{ patron: /^#\/admin\/resumen$/, acceso: "admin", render: () => pagina() }]`.

**Consultas.** Todas con `siHaySenal`. Si alguna tiene `esErrorDeRed`, se muestra el aviso de sin señal. `desde` es el inicio local del mes anterior en ISO; `hasta`, el inicio local del mes siguiente al elegido.

Omega:
- `ordenes_trabajo`: `select("id, numero, titulo, creado_en, terminado_en, verificado_en, orden_personal(personal(nombre))")`, `.eq("empresa_id", emp)` y `.or(\`creado_en.gte.${desde},terminado_en.gte.${desde}\`)`.
- `ot_historial`: `select("orden_id, fecha, ordenes_trabajo!inner(empresa_id, numero, titulo, orden_personal(personal(nombre)))")`, `.eq("accion", "Devuelta")`, `.eq("ordenes_trabajo.empresa_id", emp)` y `.gte("fecha", desde)`.
- `equipos`: `creado_en` desde `desde`.
- `mantenciones_externas`: `fecha_salida, fecha_retorno` con `.or(fecha_salida.gte.X,fecha_retorno.gte.X)`, donde X es la fecha `AAAA-MM-DD` de `desde`.
- `bobinados`: `fecha` desde X.
- `productos`: `stock, stock_minimo` con `activo = true`.

Lafken:
- `servicios`: las columnas de `servicios[i]` con `clientes(nombre), servicio_personal(personal(nombre))`, `fecha` entre X y el fin del mes.
- Las series de las visitas con `visita > 1`: `.or(\`id.in.(${ids}),serie_id.in.(${ids})\`)`. Se juntan sin repetir por `id`.
- Atrasadas: `rpc("visitas_siguientes", { p_empresa })` con `proxima < hoy()`, más `rpc("proximas_visitas", { p_empresa })` con `activo && proxima < hoy()`.
- Finalizadas: `auditoria` con `select("fecha, despues")`, `.eq("tabla", "sanitizaciones")`, `.eq("despues->>estado", "Finalizado")`, `.neq("antes->>estado", "Finalizado")`, `.eq("despues->>empresa_id", emp)` y `.gte("fecha", desde)`.

**Pantalla:**
- `cabecera("Resumen del mes")` + chip de la empresa activa + selector `#r-mes` + botón `#r-csv` "Exportar CSV".
- Por sección:
  - Tabla de totales: concepto, valor del mes y `comparar` con el mes anterior. Stock bajo y atrasadas no tienen comparación y se marcan "(hoy)".
  - Tabla "Por persona".
  - Lista "Detalle".
- Visitas a tiempo se muestra como `92 % (37 de 40)`; la comparación va en puntos (`▲ 4 pts`).
- CSV: `descargarCSV("resumen-<empresa>-<mes>", encabezados, filas)`, con el detalle de las secciones visibles. Encabezados de Omega: `Tipo;N°;Título;Personal;Asignada;Terminada;Días;Verificada;Devuelta`. De Lafken: `Tipo;Fecha;Cliente;Servicio;Visita;IV;Personal;Estado`. Si se muestran las dos secciones, se usa la unión de columnas con `Tipo` = `Orden` o `Visita`.

- [ ] **Paso 1: Escribir la prueba que falla (caso 2)**

En el falso:
- Sesión de admin con `empresas` = omega (`modulos ["equipos","inventario","ordenes"]`) y lafken (`["servicios"]`). Antes de cargar, `localStorage["horus.empresa"]="omega"`.
- Cada tabla devuelve las filas de la Task 1, sin importar los filtros. `ot_historial` devuelve las devoluciones.

Prueba:
1. Ir a `#/admin`.
2. Verificar que la tarjeta "Resumen del mes" existe y hacerle clic.
3. Elegir `#r-mes` = `2026-11`.
4. Verificar que la fila "Órdenes terminadas" tiene `2` y `▲ 1`.
5. Verificar que "Días promedio hasta terminar" tiene `11,5`.
6. Verificar que el texto de la página contiene `Pedro` antes que `Juan` en "Por persona".
7. Verificar que no existe la sección de visitas, porque la empresa activa es Omega (punto a revisar 5).
8. Clic en `#r-csv`: `download` con nombre que empiece `resumen-omega-2026-11` y que tenga 3 filas además del encabezado.
9. Cambiar `localStorage` a lafken, recargar, ir a `#/admin/resumen` y elegir `2026-11`. Verificar que "Visitas a tiempo" muestra `50 % (1 de 2)` y que no existe la sección de órdenes.
10. Con `F.caido = true`, recargar y ver `Sin señal: el resumen necesita internet.`
11. Sin `pageerror` en todo el caso.

- [ ] **Paso 2: Correr y ver que falla.** Resultado esperado: el caso 2 falla porque no está la tarjeta.

- [ ] **Paso 3: Implementar** `js/resumen.js` y conectar `app.js`, `admin.js` y `sw.js`. Volver a pedir los datos al cambiar `#r-mes`. Si se cambió de pantalla mientras cargaba (no existe `#r-mes`), no se pinta.

- [ ] **Paso 4: Correr y ver que pasa.** Resultado esperado: `OK 1` y `OK 2: página de resumen con totales, comparación, personas, CSV y sin señal`. Además correr `correr.sh` (la suite de servicios) para ver que sigue con 9 OK.

- [ ] **Paso 5: Commit**
```bash
git add js/resumen.js js/app.js js/admin.js sw.js
git commit -m "Administración: resumen del mes (eficiencia y trazabilidad)"
```
