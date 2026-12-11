# Informe PDF del servicio: plan de implementación

> **Para agentes:** SUB-SKILL REQUERIDA: usar superpowers:subagent-driven-development (recomendado) o superpowers:executing-plans para implementar este plan tarea por tarea. Los pasos usan casillas (`- [ ]`).

**Objetivo:** un botón "Informe PDF" en cada servicio genera el PDF de la serie completa (todas sus visitas, sin observaciones internas) y lo comparte (celular) o lo descarga (PC).

**Arquitectura:** un módulo nuevo, `js/informe.js`, que pide los datos a Supabase, arma el PDF con jsPDF (cargado solo al usarlo, desde `js/vendor/`) y lo comparte. La lista de Servicios (`js/servicios.js`) solo agrega el botón y llama al módulo.

**Tecnología:** JS sin build (módulos ES), Supabase JS, jsPDF 4.2.1 UMD, prueba en Playwright contra un Supabase falso.

**Diseño:** `docs/superpowers/specs/2026-12-11-informe-pdf-servicios-design.md`

## Restricciones generales
- jsPDF **4.2.1**, archivo `js/vendor/jspdf-4.2.1.umd.min.js` (copiado de `jspdf/dist/jspdf.umd.min.js` del paquete npm). Se carga con `await import("./vendor/jspdf-4.2.1.umd.min.js")` y queda en `globalThis.jspdf.jsPDF`. No va en `BASE` de `sw.js`.
- Nunca en el PDF: `observaciones`, audios ni videos (`servicio_archivos`).
- Texto solo con caracteres Latin-1 (Helvetica de jsPDF): pegajosas como `+4 / -2`, nunca "−".
- Fotos: lado mayor ≤ **1600 px**, JPEG calidad **0.7**.
- Textos exactos: botón `Informe PDF`; sin señal `Necesitas internet para generar el informe.`; mientras genera `Generando informe…`; foto fallida `Foto no disponible`; pie `Generado por Horus · <fecha> · Página N de M`; faltan visitas `Próxima visita: <fecha>`.
- Commits a nombre del usuario, **sin** `Co-Authored-By`; **no** hacer push. Subir el caché de `sw.js` (`horus-v50` → `horus-v51`).

## Puntos a revisar (no cubiertos por el diseño)
1. Botón apretado en la **visita 2** (tiene `serie_id`): el informe debe partir de la serie (`serie_id ?? id`) e incluir la visita 1.
2. **Una foto que no baja** (URL firmada con 404): el PDF sale igual, con `Foto no disponible` en su lugar.
3. **Sin señal** al apretar: aviso, sin error en consola y sin PDF a medias.
4. **Foto enorme** (3000×2000): se achica; el PDF de 3 visitas con 2 fotos cada una pesa < 1,5 MB.
5. **Nombre de cliente con `/`, `:` o tildes**: el nombre del archivo no tiene `/ \ : * ? " < > |`.

---

### Tarea 1: Informe con texto, botón y compartir

**Archivos:**
- Crear: `js/vendor/jspdf-4.2.1.umd.min.js`, `js/informe.js`
- Modificar: `js/servicios.js` (tarjeta de la lista, ~línea 216, y los manejadores después de `$$("#lista [data-del]")`), `sw.js` (CACHE)
- Prueba: `/tmp/claude-1000/s/586917989573/scratchpad/pw/prueba.cjs` (caso 6), con la app copiada en `.../scratchpad/web`

**Interfaces:**
- Produce: `export async function informeServicio(servicioId: string): Promise<void>` en `js/informe.js`. Muestra sus propios avisos (`aviso` de `nucleo.js`) y nunca lanza error.
- Produce (internas, usadas en la Tarea 2): `async function datosSerie(servicioId) -> { visitas: Servicio[], cliente: {nombre, rut}, totalPeg: number|null }` y `function armarPDF(datos, fotos: Map<string, {data, w, h}|null>) -> Blob`. En esta tarea `fotos` llega vacío.
- Produce: `export function nombreArchivo(cliente: string, fecha: string) -> string`, que devuelve `Informe <cliente sin / \ : * ? " < > |, espacios colapsados> <fecha AAAA-MM-DD>.pdf`.

- [ ] **Paso 1: Escribir la prueba que falla (caso 6 en `prueba.cjs`)**

En el falso:
- `/rest/v1/servicios` GET devuelve `F.serie` si existe.
- `/rest/v1/rpc/pegajosas_por_cliente` devuelve `[{cliente_id:"c1", total: 12}]`.

`F.serie` tiene 2 visitas del cliente `{nombre: "CLIENTE/UNO: ÁREA", rut: "12.345.678-5"}`:
- La visita 1 lleva `observaciones: "SECRETO INTERNO"`, `iv: "7001"` y `tipos: ["Desratización"]`.
- La visita 2 lleva `serie_id` igual al id de la visita 1, `iv: "7002"`, `visitas: 3` y `proxima_fecha: "2027-01-08"`.
- Ninguna tiene fotos.

La prueba recarga `#/servicios`, espera `page.waitForEvent("download")`, aprieta el `[data-pdf]` de la tarjeta de la **visita 2** y lee el archivo:
```js
assert.strictEqual(await page.locator(`[data-pdf="${v2}"]`).innerText(), "Informe PDF");
const pdf = (await fs.promises.readFile(await descarga.path())).toString("latin1");
assert.match(pdf, /^%PDF-/);
assert(pdf.includes("7001") && pdf.includes("7002"), "faltan visitas de la serie");
assert(!pdf.includes("SECRETO INTERNO"), "se filtraron las observaciones internas");
assert(pdf.includes("Pr\xf3xima visita") || pdf.includes("Pr\\363xima visita"), "falta la próxima visita");
assert(!/[\/\\:*?"<>|]/.test(descarga.suggestedFilename()), descarga.suggestedFilename());
assert.match(descarga.suggestedFilename(), /^Informe .+ \d{4}-\d{2}-\d{2}\.pdf$/);
```
Luego, con `F.caido = true`, aprieta el botón y verifica que `#aviso` contenga `Necesitas internet para generar el informe.` y que no aparezcan nuevos `pageerror`. Vuelve a `F.caido = false`.

- [ ] **Paso 2: Correr y ver que falla**

```bash
cp -r js sw.js /tmp/claude-1000/s/586917989573/scratchpad/web/   # (config.js falso de web/js se conserva: no está en el repo)
cd /tmp/claude-1000/s/586917989573/scratchpad/web && (python3 -m http.server 8765 >/dev/null 2>&1 &)
cd ../pw && PLAYWRIGHT_BROWSERS_PATH=$PWD/navegadores node prueba.cjs
```
Resultado esperado: OK 0–5 y el caso 6 falla porque no se encuentra `[data-pdf=…]`.

- [ ] **Paso 3: Copiar jsPDF**

`npm pack jspdf@4.2.1` en una carpeta temporal; copiar `package/dist/jspdf.umd.min.js` como `js/vendor/jspdf-4.2.1.umd.min.js`.

- [ ] **Paso 4: Implementar `js/informe.js`**
- **`datosSerie`:**
  - Lee el servicio, toma `serie = s.serie_id ?? s.id` y pide `servicios` con `select("*, clientes(nombre, rut), servicio_personal(personal(nombre))")`, `.or(\`id.eq.${serie},serie_id.eq.${serie}\`)` y `.order("visita")`.
  - Pide `rpc("pegajosas_por_cliente", { p_empresa })` y filtra por el cliente.
  - Usa `siHaySenal` en cada consulta. Si `esErrorDeRed`, muestra el aviso de sin señal y termina.
- **`armarPDF`:**
  - A4 en mm, Helvetica, `splitTextToSize` para los textos largos y salto de página antes de pasarse del margen inferior.
  - **Encabezado:** logo `icons/${H.empresa.id}.png`, bajado y convertido a dataURL PNG. Si falla, se omite.
  - Debajo del logo: `Informe de servicio`, cliente y RUT, tipos de la serie y `N de M visitas`.
  - **Por visita:** `Visita N · <fecha>`, `IV`, `Personal`, `Servicio` (tipos, con `otros_detalle` si está "Otros"), `Pegajosas: +a / -q` cuando alguna es > 0, y `CSI` si hay.
  - **Final:** `Total de pegajosas del cliente: X` si `totalPeg` no es null. Si la última visita tiene `visita < visitas` y `proxima_fecha`, `Próxima visita: <fecha>`.
  - **Pie en cada página.**
  - Usar `fecha()` de `nucleo.js` para las fechas.
- **`informeServicio`:**
  - `aviso("Generando informe…")`, luego datos, `import` de jsPDF y armado.
  - Compartir: si `navigator.canShare?.({files:[file]})`, usar `navigator.share({files:[file], title})` e ignorar `AbortError`. Si no, descargar con `<a download>` y `URL.createObjectURL`.
  - Envolver todo en try/catch y mostrar `aviso(msgError(e), true)`.

- [ ] **Paso 5: Conectar el botón en `js/servicios.js`**

En la tarjeta, junto a "Editar": `<button type="button" class="chico" data-pdf="${s.id}">Informe PDF</button>`. Manejador: `b.onclick = () => informeServicio(b.dataset.pdf)` (import estático de `./informe.js`, que pesa poco; jsPDF se carga adentro). En `sw.js`, `horus-v51` y agregar `js/informe.js` a `BASE`.

- [ ] **Paso 6: Correr y ver que pasa**

Los mismos comandos del paso 2. Resultado esperado: `OK 0`…`OK 5` y `OK 6: el informe trae la serie completa, sin observaciones internas, y avisa sin señal`.

- [ ] **Paso 7: Commit**
```bash
git add js/informe.js js/vendor/jspdf-4.2.1.umd.min.js js/servicios.js sw.js
git commit -m "Servicios: informe PDF de la serie completa para el cliente"
```

### Tarea 2: Fotos en el informe

**Archivos:**
- Modificar: `js/informe.js`
- Prueba: `prueba.cjs` (caso 7)

**Interfaces:**
- Consume: `datosSerie`, `armarPDF(datos, fotos)` de la Tarea 1.
- Produce: `async function fotoJPEG(url: string) -> {data: string, w: number, h: number} | null`. Baja la imagen, la achica en un canvas (lado mayor ≤ 1600) y devuelve un dataURL JPEG 0.7. Devuelve `null` si falla.

- [ ] **Paso 1: Escribir la prueba que falla (caso 7)**

Generar en la página una imagen PNG de 3000×2000 (canvas con un degradado y ruido, para que no se comprima a nada) y servirla desde el falso en `/storage/v1/object/sign/servicios/...`.

El falso responde a `POST /storage/v1/object/sign/servicios` con `[{path, signedURL}]` por cada ruta. La ruta `lafken/rota.jpg` apunta a una URL que devuelve 404.

La serie tiene 3 visitas:
- Visitas 1 y 2: `foto` y `foto_obs` con la imagen grande.
- Visita 3: `foto: "lafken/rota.jpg"`.

```js
const pdf = await fs.promises.readFile(await descarga.path());
assert(pdf.length < 1.5 * 1024 * 1024, "PDF muy pesado: " + pdf.length);
const t = pdf.toString("latin1");
assert((t.match(/\/Subtype \/Image/g) || []).length >= 4, "faltan fotos");
assert(t.includes("Foto no disponible"), "la foto rota no quedó marcada");
assert(/\/Width (\d+)/.test(t) && Math.max(...[...t.matchAll(/\/Width (\d+)/g)].map((m) => +m[1])) <= 1600, "foto sin achicar");
```

- [ ] **Paso 2: Correr y ver que falla**

Los mismos comandos de la Tarea 1, paso 2. Resultado esperado: el caso 7 falla con "faltan fotos".

- [ ] **Paso 3: Implementar**
- En `informeServicio`, después de `datosSerie`:
  - Juntar las rutas `foto` y `foto_obs` de todas las visitas.
  - Pedir `sb.storage.from("servicios").createSignedUrls(rutas, 600)`.
  - Llamar `fotoJPEG` con todas las fotos en paralelo y armar el `Map` ruta → resultado.
- En `armarPDF`, por visita:
  - Las fotos van de a dos por fila, con su rótulo: `Foto del IV` / `Foto de las observaciones del IV`.
  - Se respeta la proporción y se cambia de página si no caben.
  - Si el valor es `null`: rectángulo con `Foto no disponible`.

- [ ] **Paso 4: Correr y ver que pasa**

Resultado esperado: `OK 0`…`OK 7`.

- [ ] **Paso 5: Probar a mano el resultado visual**

Abrir el PDF descargado del caso 7 (guardarlo en `scratchpad/informe-prueba.pdf`) y mirarlo. Revisar que los márgenes, el logo, las fotos y el pie se vean bien y que nada quede cortado.

- [ ] **Paso 6: Commit**
```bash
git add js/informe.js
git commit -m "Informe PDF: fotos de cada visita, achicadas"
```
