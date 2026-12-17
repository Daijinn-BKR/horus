// Historial de cambios (Administración): carga de a 30 y "Mostrar más" al final, para no traer cientos de cambios de una vez.
const { chromium } = require("playwright-core");
const assert = require("assert");
const base = "http://localhost:8765/";
const UID = "00000000-0000-0000-0000-0000000000a0";
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const exp = () => Math.floor(Date.now() / 1000) + 3600;
const sesion = () => ({ access_token: `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: UID, exp: exp(), role: "authenticated", email: "admin@x.cl" })}.firma`,
  refresh_token: "r1", token_type: "bearer", expires_in: 3600, expires_at: exp(),
  user: { id: UID, email: "admin@x.cl", aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {} } });
// 65 cambios, del más nuevo (n0) al más viejo (n64)
const CAMBIOS = Array.from({ length: 65 }, (_, i) => ({ id: i, tabla: "clientes", accion: "INSERT", registro_id: "r" + i,
  fecha: new Date(Date.UTC(2026, 11, 17, 12) - i * 60000).toISOString(), usuario_email: "op@x.cl", despues: { nombre: "n" + i }, antes: null }));
const pedidos = [];

async function falso(route) {
  const req = route.request(), url = new URL(req.url()), p = url.pathname, m = req.method();
  const json = (body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body),
    headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } });
  if (m === "OPTIONS") return json({});
  const obj = (req.headers()["accept"] || "").includes("vnd.pgrst.object");
  if (p.startsWith("/auth/v1/token")) return json(sesion());
  if (p.startsWith("/auth/v1/user")) return json(sesion().user);
  if (p === "/rest/v1/perfiles") { const x = { id: UID, email: "admin@x.cl", nombre: "Admin", rol: "admin", empresa_id: "omega", activo: true, permisos: [] }; return json(obj ? x : [x]); }
  if (p === "/rest/v1/empresas") return json([{ id: "omega", nombre: "Omega", modulos: ["equipos"] }]);
  if (p === "/rest/v1/recordatorios") { const x = { hecho_en: new Date().toISOString() }; return json(obj ? x : [x]); }
  if (p === "/rest/v1/auditoria") {
    const desde = +(url.searchParams.get("offset") || 0), n = +(url.searchParams.get("limit") || 1000);
    pedidos.push([desde, n]);
    return json(CAMBIOS.slice(desde, desde + n));
  }
  return json(obj ? null : []);
}

(async () => {
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ timezoneId: "America/Santiago" })).newPage();
  const errores = [];
  page.on("pageerror", (e) => errores.push(e.message));
  await page.route("https://falso.supabase.co/**", falso);
  let fallo = false;
  try {
    await page.goto(base + "index.html");
    await page.evaluate((s) => { localStorage.setItem("sb-falso-auth-token", JSON.stringify(s)); localStorage.setItem("horus.empresa", "omega"); }, sesion());
    await page.goto(base + "index.html#/admin/auditoria");
    await page.reload();
    const tarjetas = page.locator("#a-lista .tarjeta"), mas = page.getByRole("button", { name: "Mostrar más" });
    await tarjetas.first().waitFor({ timeout: 8000 });
    assert.strictEqual(await tarjetas.count(), 30);
    assert.deepStrictEqual(pedidos, [[0, 30]]);
    await mas.click();
    await tarjetas.nth(59).waitFor();
    assert.match(await tarjetas.nth(30).innerText(), /n30\b/);
    await mas.click();
    await tarjetas.nth(64).waitFor();
    await page.waitForTimeout(300);
    assert.strictEqual(await tarjetas.count(), 65);
    assert.strictEqual(await mas.count(), 0, "sigue el botón aunque no quedan más");
    // Cambiar un filtro vuelve a empezar desde los 30 más nuevos
    await page.locator("#a-acc").selectOption("INSERT");
    await page.waitForFunction(() => document.querySelectorAll("#a-lista .tarjeta").length === 30);
    assert.deepStrictEqual(pedidos.at(-1), [0, 30]);
    assert.deepStrictEqual(errores, []);
    console.log("OK 1: historial de a 30, Mostrar más hasta el final y los filtros vuelven a empezar");
  } catch (e) { fallo = true; console.log("FALLA 1:", e.message); }
  await browser.close();
  process.exit(fallo ? 1 : 0);
})();
