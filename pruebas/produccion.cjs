// Filtro producción: lectura y búsqueda (caso 1) y pantalla con subida, CSV y nada guardado (caso 2).
const { chromium } = require("playwright-core");
const assert = require("assert");
const fs = require("fs");
const base = "http://localhost:8765/";

// Libro de prueba con la forma del Informe General Producción; las fechas van como "D:AAAA-MM-DD"
const ENC = ["F.Ing.", "Empresa", "Detalle Servicio", "Encargado Recepción", "F.Ent.", "Realizado en", "Cotización N°", "PMS N°", "Fact. N°", "Valor Neto"];
const cab = () => [[], [null, null, "INFORME GENERAL PRODUCCION"], [], [], ENC];
const LIBRO = [
  ["Enero", [...cab(),
    ["D:2026-01-05", "Universidad Santo Tomas", "Reflectores Led", "Luis Almonacid", "D:2026-01-06", "Terreno", 7276, "s/pms", 2995, 285000],
    ["D:2026-01-07", "Achs - Angol", "Mantención sala de bombas", "Selin Vera", "D:2026-01-08", "Terreno", "contrato", 51, "F/M3323", 1564139],
    ["D:2026-01-09", "Cencosud - Santa Isabel 906", "Hidropack", "Yerko Sagredo", "D:2026-01-09", "Terreno", 7325, 1015, "7223 (CVC)", 1089000],
    [null, null, null, null, null, null, null, null, null, 2938139],
    ["CERRADO"]]],
  ["Marzo", [...cab(), ["D:2026-03-02", "Universidad Santo tomás", "Focos", "Luis Almonacid", "D:2026-03-03", "Terreno", 7510, "s/pms", 3093, 100000]]],
  ["Febrero", [...cab(),
    ["D:2026-02-02", "Achs Temuco", "Mantención", "Selin Vera", "D:2026-02-03", "Terreno", 7482, "s/pms", 3026, 500000],
    ["D:2026-02-04", "UNIVERSIDAD SANTO-TOMAS", "Bobinado", "Luis Almonacid", "D:2026-02-05", "Taller", 7477, "s/pms", 3013, 50000]]],
  ["Clientes", [["Empresa", "RUT"], ["Achs - Angol", "70.360.100-6"], ["Achs Temuco", "70360100-6"], ["Universidad Santo Tomas", ""]]],
  ["Buscar Cliente", [[], ["Escribe en A1 el nombre"]]],
];

async function caso1(page) {
  await page.route("https://falso.supabase.co/**", (r) => r.abort());
  await page.goto(base + "index.html");
  const r = await page.evaluate(async (LIBRO) => {
    const P = await import("/js/produccion.js");
    const d = P.leerProduccion(LIBRO.map(([nombre, filas]) => ({ nombre, filas: filas.map((f) => f.map((c) =>
      typeof c === "string" && c.startsWith("D:") ? new Date(c.slice(2) + "T00:00:00") : c)) })));
    const b = (c) => P.buscar(d, c);
    const st = b("santo tomas"), rut = b("70.360.100-6");
    return {
      norm: P.normalizar("  Universidad  Santo-Tomás "),
      ruts: [P.pareceRut("70.360.100-6"), P.pareceRut("70360100"), P.pareceRut("Achs"), P.pareceRut("1234")],
      meses: d.meses, n: d.trabajos.length,
      st: [st.filas.length, st.filas.map((f) => f.mes), st.total],
      rut: [rut.filas.map((f) => f.empresa), rut.total, rut.nombres, rut.filas[0]?.rut],
      sinDv: b("70360100").filas.length,
      noRut: b("11.111.111-1").error, vacio: b("  ").error, nada: b("zzz").filas.length,
      otra: P.leerProduccion([{ nombre: "Hoja1", filas: [["a", "b"]] }]).meses.length,
    };
  }, LIBRO);
  assert.strictEqual(r.norm, "universidad santo tomas");
  assert.deepStrictEqual(r.ruts, [true, true, false, false]);
  assert.deepStrictEqual(r.meses, ["Enero", "Febrero", "Marzo"]); // en orden de meses aunque el libro los tenga desordenados
  assert.strictEqual(r.n, 6); // sin la fila de suma ni "CERRADO"
  assert.deepStrictEqual(r.st, [3, ["Enero", "Febrero", "Marzo"], 435000]);
  assert.deepStrictEqual(r.rut, [["Achs - Angol", "Achs Temuco"], 2064139, ["Achs - Angol", "Achs Temuco"], "70.360.100-6"]);
  assert.strictEqual(r.sinDv, 2); // RUT sin dígito verificador
  assert.match(r.noRut || "", /no está en la hoja Clientes/);
  assert.match(r.vacio || "", /Escribe el nombre o el RUT/);
  assert.strictEqual(r.nada, 0);
  assert.strictEqual(r.otra, 0);
  console.log("OK 1: lectura del Excel y búsqueda por nombre o RUT");
}

// ---------- Pantalla, como admin ----------
const UID = "00000000-0000-0000-0000-0000000000ad";
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const exp = () => Math.floor(Date.now() / 1000) + 3600;
const sesion = () => ({ access_token: `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: UID, exp: exp(), role: "authenticated", email: "ad@x.cl" })}.firma`,
  refresh_token: "r1", token_type: "bearer", expires_in: 3600, expires_at: exp(),
  user: { id: UID, email: "ad@x.cl", aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {} } });
async function falso(route) {
  const req = route.request(), p = new URL(req.url()).pathname, m = req.method();
  const json = (body) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body),
    headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } });
  if (m === "OPTIONS") return json({});
  const obj = (req.headers()["accept"] || "").includes("vnd.pgrst.object");
  if (p.startsWith("/auth/v1/token")) return json(sesion());
  if (p.startsWith("/auth/v1/user")) return json(sesion().user);
  if (p === "/rest/v1/perfiles") { const x = { id: UID, email: "ad@x.cl", nombre: "Admin", rol: "admin", empresa_id: "omega", activo: true, permisos: [] }; return json(obj ? x : [x]); }
  if (p === "/rest/v1/empresas") return json([{ id: "omega", nombre: "Omega Eléctrica", modulos: ["equipos", "ordenes"] }]);
  return json(obj ? null : []);
}

async function caso2(page) {
  const errores = [];
  page.on("pageerror", (e) => errores.push(e.message));
  await page.route("https://falso.supabase.co/**", falso);
  await page.goto(base + "index.html");
  await page.evaluate((s) => { localStorage.setItem("sb-falso-auth-token", JSON.stringify(s)); localStorage.setItem("horus.empresa", "omega"); }, sesion());
  // El libro se arma con SheetJS en el navegador (la misma librería que usa Horus)
  const b64libro = await page.evaluate(async (LIBRO) => {
    const N = await import("/js/nucleo.js");
    await N.cargarScript(N.SCRIPTS.excel);
    const wb = XLSX.utils.book_new();
    for (const [nombre, filas] of LIBRO) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(filas.map((f) => f.map((c) =>
      typeof c === "string" && c.startsWith("D:") ? new Date(c.slice(2) + "T00:00:00") : c)), { cellDates: true }), nombre);
    return XLSX.write(wb, { type: "base64", bookType: "xlsx" });
  }, LIBRO);
  const subir = (name, buffer) => page.setInputFiles("#fp-archivo", { name, mimeType: "application/octet-stream", buffer });
  await page.goto(base + "index.html#/admin");
  await page.reload();
  await page.click("a.tarjeta:has-text('Filtro producción')");
  await page.waitForSelector("#fp-archivo", { state: "attached" });
  await subir("Informe_Produccion.xlsx", Buffer.from(b64libro, "base64"));
  await page.waitForFunction(() => /3 meses · 6 trabajos/.test(document.querySelector("#fp-info")?.innerText || ""), null, { timeout: 15000 });
  const buscarTxt = async (t) => { await page.fill("#fp-buscar", t); await page.press("#fp-buscar", "Enter"); };
  await buscarTxt("santo tomas");
  await page.waitForFunction(() => /3 trabajos/.test(document.querySelector("#fp-resumen")?.innerText || ""));
  assert.match(await page.locator("#fp-resumen").innerText(), /\$ 435\.000/);
  assert.match(await page.locator("#fp-tabla tbody tr").first().innerText(), /05-01-2026/);
  await buscarTxt("70.360.100-6");
  await page.waitForFunction(() => /Achs - Angol, Achs Temuco/.test(document.querySelector("#fp-resumen")?.innerText || ""));
  assert.match(await page.locator("#fp-resumen").innerText(), /2 trabajos/);
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#fp-csv")]);
  assert.match(dl.suggestedFilename(), /^filtro-produccion/);
  assert.strictEqual(fs.readFileSync(await dl.path(), "utf8").trim().split("\r\n").length, 3);
  // Otro archivo que no se puede usar: no queda la tabla ni el CSV del anterior
  await buscarTxt("santo tomas");
  await page.waitForSelector("#fp-tabla tbody tr");
  await page.fill("#fp-buscar", "");
  await subir("roto.xlsx", Buffer.from("esto no es un excel"));
  await page.waitForFunction(() => /No se pudo leer|no tiene hojas/.test(document.querySelector("#fp-info")?.innerText || ""));
  assert.strictEqual(await page.locator("#fp-tabla tbody tr").count(), 0, "quedó la tabla del archivo anterior");
  assert(await page.locator("#fp-csv").isHidden(), "quedó el CSV del archivo anterior");
  await subir("Informe_Produccion.xlsx", Buffer.from(b64libro, "base64"));
  await page.waitForFunction(() => /3 meses/.test(document.querySelector("#fp-info")?.innerText || ""));
  await buscarTxt("11.111.111-1");
  await page.waitForFunction(() => /no está en la hoja Clientes/.test(document.querySelector("#fp-resumen")?.innerText || ""));
  // Recargar: no queda nada del archivo
  await page.reload();
  await page.waitForSelector("#fp-archivo", { state: "attached" });
  assert.strictEqual((await page.locator("#fp-info").innerText()).trim(), "");
  const guardado = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }));
  assert(!/Santo|Achs|Cencosud/i.test(guardado), "quedó algo del libro guardado");
  assert.deepStrictEqual(errores, []);
  console.log("OK 2: pantalla con subida, búsqueda por nombre y RUT, CSV y nada guardado");
}

(async () => {
  const browser = await chromium.launch();
  let fallo = false;
  for (const [n, caso] of [[1, caso1], [2, caso2]]) {
    const ctx = await browser.newContext({ timezoneId: "America/Santiago", acceptDownloads: true });
    const page = await ctx.newPage();
    page.on("pageerror", (e) => console.log("pageerror:", e.stack));
    try { await caso(page); } catch (e) { fallo = true; console.log(`FALLA ${n}:`, e.message); }
    await ctx.close();
  }
  await browser.close();
  process.exit(fallo ? 1 : 0);
})();
