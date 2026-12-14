// Resumen del mes: cuentas puras (caso 1), página contra un Supabase falso (caso 2) y cambios a media carga (caso 3).
const { chromium } = require("playwright-core");
const assert = require("assert");
const fs = require("fs");
const base = "http://localhost:8765/";

const per = (...n) => n.map((nombre) => ({ personal: { nombre } }));
const O1 = { id: "o1", numero: 1, titulo: "Motor", creado_en: "2026-11-03T12:00", terminado_en: "2026-11-05T12:00", verificado_en: "2026-11-06T12:00", orden_personal: per("Juan", "Pedro") };
const O2 = { id: "o2", numero: 2, titulo: "Bomba", creado_en: "2026-10-20T12:00", terminado_en: "2026-11-10T12:00", verificado_en: null, orden_personal: per("Pedro") };
const O3 = { id: "o3", numero: 3, titulo: "Tablero", creado_en: "2026-11-25T12:00", terminado_en: null, verificado_en: null, orden_personal: per("Juan") };
const O4 = { id: "o4", numero: 4, titulo: "Rebobinado", creado_en: "2026-10-01T12:00", terminado_en: "2026-10-04T12:00", verificado_en: "2026-10-05T12:00", orden_personal: per("Juan") };
const D = {
  ordenes: [O1, O2, O3, O4],
  devoluciones: [{ orden_id: "o2", fecha: "2026-11-08T12:00", ordenes_trabajo: { numero: 2, titulo: "Bomba", orden_personal: per("Pedro") } }],
  equipos: [{ creado_en: "2026-11-02T10:00" }, { creado_en: "2026-10-30T10:00" }],
  mantenciones: [{ fecha_salida: "2026-11-04", fecha_retorno: "2026-11-20" }, { fecha_salida: "2026-10-15", fecha_retorno: null }],
  bobinados: [{ fecha: "2026-11-15" }],
  productos: [{ stock: 2, stock_minimo: 5 }, { stock: 9, stock_minimo: 5 }, { stock: 0, stock_minimo: 0 }],
};
const srv = (id, serie_id, visita, visitas, fecha, proxima_fecha, cliente_id, cliente, nombres, pa = 0, pq = 0) => ({
  id, serie_id, visita, visitas, fecha, proxima_fecha, cliente_id, clientes: { nombre: cliente }, tipos: ["desratizacion"], iv: null,
  pegajosas_agregadas: pa, pegajosas_quitadas: pq, servicio_personal: per(...nombres) });
const L = {
  servicios: [
    srv("a1", null, 1, 3, "2026-10-28", "2026-11-10", "c1", "Santo Tomás", ["Ana"], 2, 0),
    srv("a2", "a1", 2, 3, "2026-11-09", "2026-11-30", "c1", "Santo Tomás", ["Ana", "Luis"], 4, 1),
    srv("b1", null, 1, 2, "2026-11-05", "2026-11-12", "c2", "Colegio", ["Luis"]),
    srv("b2", "b1", 2, 2, "2026-11-15", null, "c2", "Colegio", ["Luis"]),
    srv("d1", null, 1, 1, "2026-10-10", null, "c1", "Santo Tomás", ["Ana"]),
  ],
  atrasadas: 3,
  finalizadas: [{ fecha: "2026-11-20T15:00", despues: { estanques: 6 } }, { fecha: "2026-10-02T10:00", despues: { estanques: 4 } }],
};

async function caso1(page) {
  await page.route("https://falso.supabase.co/**", (r) => r.abort());
  await page.goto(base + "index.html");
  const r = await page.evaluate(async ({ D, L }) => {
    const C = await import("/js/resumen-cuentas.js");
    const vacio = { ordenes: [], devoluciones: [], equipos: [], mantenciones: [], bobinados: [], productos: [] };
    return {
      n: C.cuentasOmega(D, "2026-11"), o: C.cuentasOmega(D, "2026-10"),
      cmp: [C.comparar(2, 1), C.comparar(11.5, 3), C.comparar(1, 1), C.comparar(null, 3)],
      ant: C.mesAnterior("2026-01"),
      borde: [C.enMes("2026-11-01T02:00:00Z", "2026-10"), C.enMes("2026-11-01T02:00:00Z", "2026-11")],
      vacio: C.cuentasOmega(vacio, "2026-11").totales.diasTerminar,
      l: C.cuentasLafken(L, "2026-11"), lo: C.cuentasLafken(L, "2026-10"),
    };
  }, { D, L });
  assert.deepStrictEqual(r.n.totales, { creadas: 2, terminadas: 2, diasTerminar: 11.5, diasVerificar: 1, devueltas: 1, equipos: 1, salieron: 1, volvieron: 1, bobinados: 1, stockBajo: 1 });
  assert.deepStrictEqual(r.o.totales, { creadas: 2, terminadas: 1, diasTerminar: 3, diasVerificar: 1, devueltas: 0, equipos: 1, salieron: 1, volvieron: 0, bobinados: 0, stockBajo: 1 });
  assert.deepStrictEqual(r.n.personas, [{ nombre: "Pedro", terminadas: 2, diasTerminar: 11.5, devueltas: 1 }, { nombre: "Juan", terminadas: 1, diasTerminar: 2, devueltas: 0 }]);
  assert.deepStrictEqual(r.n.detalle.map((d) => [d.numero, d.devuelta]), [[1, false], [2, true], [3, false]]);
  assert.deepStrictEqual(r.cmp, ["▲ 1", "▲ 8,5", "=", ""]);
  assert.strictEqual(r.ant, "2025-12");
  assert.deepStrictEqual(r.borde, [true, false]); // en hora de Chile, el 1 de noviembre 02:00 UTC es octubre
  assert.strictEqual(r.vacio, null);
  assert.deepStrictEqual(r.l.totales, { visitas: 3, clientes: 2, aTiempo: 1, conFecha: 2, atrasadas: 3, pegAgregadas: 4, pegQuitadas: 1, sanFinalizadas: 1, sanEstanques: 6 });
  assert.deepStrictEqual([r.lo.totales.visitas, r.lo.totales.clientes, r.lo.totales.conFecha, r.lo.totales.sanEstanques], [2, 1, 0, 4]);
  assert.deepStrictEqual(r.l.personas, [{ nombre: "Luis", visitas: 3, clientes: 2, aTiempo: 1, conFecha: 2 }, { nombre: "Ana", visitas: 1, clientes: 1, aTiempo: 1, conFecha: 1 }]);
  assert.deepStrictEqual(r.l.detalle.map((d) => [d.fecha, d.estado]), [["2026-11-05", "sin fecha"], ["2026-11-09", "a tiempo"], ["2026-11-15", "atrasada"]]);
  console.log("OK 1: cuentas de Omega y Lafken");
}

// ---------- Supabase falso, como admin ----------
const UID = "00000000-0000-0000-0000-0000000000ad";
const F = { caido: false };
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const exp = () => Math.floor(Date.now() / 1000) + 3600;
const sesion = () => ({ access_token: `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: UID, exp: exp(), role: "authenticated", email: "ad@x.cl" })}.firma`,
  refresh_token: "r1", token_type: "bearer", expires_in: 3600, expires_at: exp(),
  user: { id: UID, email: "ad@x.cl", aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {} } });
const TABLAS = {
  ordenes_trabajo: D.ordenes, ot_historial: D.devoluciones, equipos: D.equipos, mantenciones_externas: D.mantenciones,
  bobinados: D.bobinados, productos: D.productos, servicios: L.servicios, auditoria: L.finalizadas,
  empresas: [{ id: "omega", nombre: "Omega Eléctrica", modulos: ["equipos", "inventario", "ordenes"] }, { id: "lafken", nombre: "Lafken Austral", modulos: ["servicios"] }],
};
const RPC = {
  visitas_siguientes: [{ proxima: "2026-12-01" }, { proxima: "2099-01-01" }],
  proximas_visitas: [{ activo: true, proxima: "2026-12-01" }, { activo: false, proxima: "2026-01-01" }, { activo: true, proxima: null }],
};
async function falso(route) {
  const req = route.request(), p = new URL(req.url()).pathname, m = req.method();
  const json = (body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body),
    headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } });
  if (m === "OPTIONS") return json({});
  if (F.caido) return route.abort("internetdisconnected");
  const obj = (req.headers()["accept"] || "").includes("vnd.pgrst.object");
  (F.urls ||= []).push(req.url());
  if (F.lento && p === "/rest/v1/ordenes_trabajo") await new Promise((r) => setTimeout(r, F.lento));
  if (p.startsWith("/auth/v1/token")) return json(sesion());
  if (p.startsWith("/auth/v1/user")) return json(sesion().user);
  if (p === "/rest/v1/perfiles") { const x = { id: UID, email: "ad@x.cl", nombre: "Admin", rol: "admin", empresa_id: "omega", activo: true, permisos: [] }; return json(obj ? x : [x]); }
  const t = p.replace("/rest/v1/", "").replace("rpc/", "");
  if (TABLAS[t] || RPC[t]) return json(TABLAS[t] || RPC[t]);
  return json(obj ? null : []);
}
async function entrar(page, empresa, ruta) {
  await page.route("https://falso.supabase.co/**", falso);
  await page.goto(base + "index.html");
  await page.evaluate(([s, e]) => { localStorage.setItem("sb-falso-auth-token", JSON.stringify(s)); localStorage.setItem("horus.empresa", e); }, [sesion(), empresa]);
  await page.goto(base + "index.html" + ruta);
  await page.reload();
}

async function caso2(page) {
  const errores = [];
  page.on("pageerror", (e) => errores.push(e.message));
  await entrar(page, "omega", "#/admin");
  await page.click("a.tarjeta:has-text('Resumen del mes')");
  await page.waitForSelector("#r-mes");
  await page.selectOption("#r-mes", "2026-11");
  const fila = (t) => page.locator("#r-omega tr", { hasText: t }).first().innerText();
  await page.waitForFunction(() => /Pedro/.test(document.querySelector("#r-omega")?.innerText || ""));
  assert.match(await fila("Órdenes terminadas"), /\t2\t▲ 1/);
  assert.match(await fila("Días promedio hasta terminar"), /11,5/);
  const txt = await page.locator("#r-omega").innerText();
  assert(txt.indexOf("Pedro") < txt.indexOf("Juan", txt.indexOf("Por persona")), "Pedro antes que Juan");
  assert.strictEqual(await page.locator("#r-lafken").count(), 0); // una empresa solo ve su sección
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#r-csv")]);
  assert.match(dl.suggestedFilename(), /^resumen-omega-2026-11/);
  const csv = fs.readFileSync(await dl.path(), "utf8").trim().split("\r\n");
  assert.strictEqual(csv.length, 4, csv.join("\n"));

  await page.evaluate(() => localStorage.setItem("horus.empresa", "lafken"));
  await page.reload();
  await page.waitForSelector("#r-mes");
  await page.selectOption("#r-mes", "2026-11");
  await page.waitForFunction(() => /Luis/.test(document.querySelector("#r-lafken")?.innerText || ""));
  assert.match(await page.locator("#r-lafken tr", { hasText: "Visitas a tiempo" }).first().innerText(), /50 % \(1 de 2\)/);
  assert.match(await page.locator("#r-lafken tr", { hasText: "Visitas atrasadas" }).first().innerText(), /\t2\b/);
  assert.strictEqual(await page.locator("#r-omega").count(), 0);

  await page.context().setOffline(true); F.caido = true;
  await page.selectOption("#r-mes", "2026-10");
  await page.waitForSelector("text=Sin señal: el resumen necesita internet.", { timeout: 5000 });
  await page.context().setOffline(false); F.caido = false;
  assert.deepStrictEqual(errores, []);
  console.log("OK 2: página de resumen con totales, comparación, personas, CSV y sin señal");
}

async function caso3(page) {
  const errores = [];
  page.on("pageerror", (e) => errores.push(e.message));
  await entrar(page, "omega", "#/admin/resumen");
  await page.waitForSelector("#r-omega");
  // Las órdenes terminadas antes del período pero verificadas dentro también se piden
  const ot = decodeURIComponent(F.urls.filter((u) => u.includes("/rest/v1/ordenes_trabajo")).pop());
  assert.match(ot, /verificado_en\.gte\./, ot);
  // Cambiar de empresa mientras carga: no se pintan los números de la empresa anterior
  F.lento = 1500;
  await page.reload(); // mismo mes por defecto en las dos empresas
  await page.waitForSelector("#r-mes");
  await page.click('[data-empresa="lafken"]');
  await page.waitForSelector("#r-lafken");
  await page.waitForTimeout(2500);
  F.lento = 0;
  assert.strictEqual(await page.locator("#r-omega").count(), 0, "quedó la sección de Omega bajo Lafken");
  assert.deepStrictEqual(errores, []);
  console.log("OK 3: pide las verificadas del período y no mezcla empresas al cambiar mientras carga");
}

(async () => {
  const browser = await chromium.launch();
  let fallo = false;
  for (const [n, caso] of [[1, caso1], [2, caso2], [3, caso3]]) {
    const ctx = await browser.newContext({ timezoneId: "America/Santiago" });
    const page = await ctx.newPage();
    page.on("pageerror", (e) => console.log("pageerror:", e.stack));
    try { await caso(page); } catch (e) { fallo = true; console.log(`FALLA ${n}:`, e.message); }
    await ctx.close();
  }
  await browser.close();
  process.exit(fallo ? 1 : 0);
})();
