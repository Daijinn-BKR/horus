// Equipos (Omega): los entregados se ocultan por defecto y el botón junto a los filtros los muestra u oculta.
const { chromium } = require("playwright-core");
const assert = require("assert");
const base = "http://localhost:8765/";
const UID = "00000000-0000-0000-0000-0000000000c0";
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const exp = () => Math.floor(Date.now() / 1000) + 3600;
const sesion = () => ({ access_token: `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: UID, exp: exp(), role: "authenticated", email: "j@x.cl" })}.firma`,
  refresh_token: "r1", token_type: "bearer", expires_in: 3600, expires_at: exp(),
  user: { id: UID, email: "j@x.cl", aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {} } });
const eq = (id, estado, cliente) => ({ id, estado, cliente_id: "c1", clientes: { nombre: cliente }, empresa_id: "omega", tipo_motor: "Motor",
  creado_en: "2026-12-01T12:00:00Z", actualizado_en: "2026-12-01T12:00:00Z" });
const EQUIPOS = [eq("e1", "En mantención", "ACTIVO UNO"), eq("e2", "Entregado", "YA ENTREGADO"), eq("e3", "Terminado", "ACTIVO DOS")];
async function falso(route) {
  const req = route.request(), p = new URL(req.url()).pathname, m = req.method();
  const json = (body) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body),
    headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } });
  if (m === "OPTIONS") return json({});
  const obj = (req.headers()["accept"] || "").includes("vnd.pgrst.object");
  if (p.startsWith("/auth/v1/token")) return json(sesion());
  if (p.startsWith("/auth/v1/user")) return json(sesion().user);
  if (p === "/rest/v1/perfiles") { const x = { id: UID, email: "j@x.cl", nombre: "Jefe", rol: "jefe", empresa_id: "omega", activo: true, permisos: [] }; return json(obj ? x : [x]); }
  if (p === "/rest/v1/empresas") return json([{ id: "omega", nombre: "Omega", modulos: ["equipos"] }]);
  if (p === "/rest/v1/equipos") return json(EQUIPOS);
  return json(obj ? null : []);
}

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ timezoneId: "America/Santiago" });
  const page = await ctx.newPage();
  const errores = [];
  page.on("pageerror", (e) => errores.push(e.message));
  try {
    await page.route("https://falso.supabase.co/**", falso);
    await page.goto(base + "index.html");
    await page.evaluate((s) => { localStorage.setItem("sb-falso-auth-token", JSON.stringify(s)); localStorage.setItem("horus.empresa", "omega"); }, sesion());
    await page.goto(base + "index.html#/equipos");
    await page.reload();
    await page.waitForSelector("#lista .tarjeta");
    const nombres = () => page.locator("#lista .t-nombre").allInnerTexts();
    assert.deepStrictEqual(await nombres(), ["ACTIVO UNO", "ACTIVO DOS"]);
    assert.match(await page.locator("#conteo").innerText(), /1 entregado oculto/);
    const btn = page.locator("#btn-entregados");
    assert.strictEqual(await btn.innerText(), "Ver entregados");
    await btn.click();
    assert.deepStrictEqual(await nombres(), ["ACTIVO UNO", "YA ENTREGADO", "ACTIVO DOS"]);
    assert.strictEqual(await btn.innerText(), "Ocultar entregados");
    assert.strictEqual(await btn.getAttribute("aria-pressed"), "true");
    await btn.click();
    assert.deepStrictEqual(await nombres(), ["ACTIVO UNO", "ACTIVO DOS"]);
    // Elegir el estado "Entregado" en el filtro los muestra aunque estén ocultos
    await page.selectOption("#f-estado", "Entregado");
    assert.deepStrictEqual(await nombres(), ["YA ENTREGADO"]);
    assert.deepStrictEqual(errores, []);
    console.log("OK 1: los entregados se ocultan y el botón los muestra u oculta");
  } catch (e) { console.log("FALLA 1:", e.message); process.exitCode = 1; }
  await browser.close();
})();
