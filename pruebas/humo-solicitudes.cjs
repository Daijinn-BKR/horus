// Humo: cada pantalla con Eliminar muestra "Solicitar eliminación" a un jefe, sin errores de página.
const { chromium } = require("playwright-core");
const base = "http://localhost:8765/";
const UID = "00000000-0000-0000-0000-0000000000c0";
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const exp = () => Math.floor(Date.now() / 1000) + 3600;
const sesion = () => ({ access_token: `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: UID, exp: exp(), role: "authenticated", email: "j@x.cl" })}.firma`,
  refresh_token: "r1", token_type: "bearer", expires_in: 3600, expires_at: exp(),
  user: { id: UID, email: "j@x.cl", aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {} } });
let EMP = "omega";
const FILA = () => ({ id: "r1", numero: 1, titulo: "T", tipo: "Mantención", estado: "Cotizado", prioridad: "Normal", empresa_id: EMP,
  clientes: { nombre: "Cliente" }, cliente_id: "c1", proyecto_materiales: [], orden_personal: [], servicio_archivos: [], servicio_personal: [],
  fecha: "2026-12-01", nombre: "Proyecto", codigo: "P1", stock: 1, stock_minimo: 0, activo: true, unidad: "un", periodo: "2026-12-01", total: 1,
  lugar: "Estanque", estanques: 1, tipos: ["Desratización"], visita: 1, visitas: 1, creado_en: "2026-12-01T12:00:00Z", actualizado_en: "2026-12-01T12:00:00Z",
  marca: "WEG", potencia: 1, potencia_unidad: "kW", agregar_iva: false });
async function falso(route) {
  const req = route.request(), p = new URL(req.url()).pathname, m = req.method();
  const json = (body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body),
    headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } });
  if (m === "OPTIONS") return json({});
  const obj = (req.headers()["accept"] || "").includes("vnd.pgrst.object");
  if (p.startsWith("/auth/v1/token")) return json(sesion());
  if (p.startsWith("/auth/v1/user")) return json(sesion().user);
  if (p === "/rest/v1/perfiles") { const x = { id: UID, email: "j@x.cl", nombre: "Jefe", rol: "jefe", empresa_id: EMP, activo: true, permisos: ["bobinado"] }; return json(obj ? x : [x]); }
  if (p === "/rest/v1/empresas") return json([{ id: "omega", nombre: "Omega", modulos: ["equipos", "inventario", "ordenes", "bobinado", "precios", "pendientes"] },
    { id: "lafken", nombre: "Lafken", modulos: ["servicios", "sanitizacion"] }]);
  if (p === "/rest/v1/solicitudes_borrado") return json([]);
  if (p === "/rest/v1/rpc/proximas_visitas") return json([{ id: "r1", cliente_id: "c1", cliente: "Cliente", tipo: "Desratización", cada: 2, unidad: "meses", inicio: "2026-11-01", activo: true, ultima: null, proxima: "2027-01-01" }]);
  if (p.startsWith("/rest/v1/rpc/")) return json([]);
  if (["/rest/v1/servicios", "/rest/v1/sanitizaciones", "/rest/v1/equipos", "/rest/v1/bobinados", "/rest/v1/proyectos_pendientes",
    "/rest/v1/listas_precios", "/rest/v1/productos"].includes(p)) return json(obj ? FILA() : [FILA()]);
  return json(obj ? null : []);
}
const CASOS = [
  ["lafken", "#/servicios", null], ["lafken", "#/sanitizacion/r1", null], ["lafken", "#/servicios/calendario", null],
  ["omega", "#/equipos/r1", null], ["omega", "#/bobinado/r1", null], ["omega", "#/pendientes/r1", null],
  ["omega", "#/precios", null], ["omega", "#/inventario", async (page) => { await page.locator("[data-edit]").first().click(); }],
];
(async () => {
  const browser = await chromium.launch();
  let fallo = false;
  for (const [emp, ruta, accion] of CASOS) {
    EMP = emp;
    const ctx = await browser.newContext({ timezoneId: "America/Santiago" });
    const page = await ctx.newPage();
    const errores = [];
    page.on("pageerror", (e) => errores.push(e.message));
    await page.route("https://falso.supabase.co/**", falso);
    await page.goto(base + "index.html");
    await page.evaluate(([s, e]) => { localStorage.setItem("sb-falso-auth-token", JSON.stringify(s)); localStorage.setItem("horus.empresa", e); }, [sesion(), emp]);
    await page.goto(base + "index.html" + ruta);
    await page.reload();
    await page.waitForTimeout(1500);
    if (accion) { await accion(page); await page.waitForTimeout(800); }
    const n = await page.locator("button", { hasText: "Solicitar eliminación" }).count();
    const ok = n > 0 && !errores.length;
    if (!ok) fallo = true;
    console.log(`${ok ? "OK" : "FALLA"} ${ruta}: botones=${n}${errores.length ? " errores=" + errores.join(" | ") : ""}`);
    await ctx.close();
  }
  await browser.close();
  process.exit(fallo ? 1 : 0);
})();
