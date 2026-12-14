// Prueba de las solicitudes de eliminación contra un Supabase falso (todo local).
const { chromium } = require("playwright-core");
const assert = require("assert");
const base = "http://localhost:8765/";
const UID = "00000000-0000-0000-0000-0000000000c0";
const F = { rol: "operario", sol: [], posts: [], patches: [], dup: false };
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const exp = () => Math.floor(Date.now() / 1000) + 3600;
const sesion = () => ({ access_token: `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: UID, exp: exp(), role: "authenticated", email: "op@x.cl" })}.firma`,
  refresh_token: "r1", token_type: "bearer", expires_in: 3600, expires_at: exp(),
  user: { id: UID, email: "op@x.cl", aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {} } });
const OT = { id: "ot1", numero: 7, titulo: "Motor bomba", tipo: "Correctivo", estado: "Asignada", prioridad: "Normal", empresa_id: "omega",
  descripcion: "", creado_en: "2026-12-01T12:00:00Z", clientes: { nombre: "Cliente Uno" }, orden_personal: [], devoluciones: 0 };

async function falso(route) {
  const req = route.request(), url = new URL(req.url()), p = url.pathname, m = req.method();
  const json = (body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body),
    headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } });
  if (m === "OPTIONS") return json({});
  const obj = (req.headers()["accept"] || "").includes("vnd.pgrst.object");
  let body = null; try { body = req.postDataJSON(); } catch {}
  if (p.startsWith("/auth/v1/token")) return json(sesion());
  if (p.startsWith("/auth/v1/user")) return json(sesion().user);
  if (p === "/rest/v1/perfiles") { const x = { id: UID, email: "op@x.cl", nombre: "Operario Omega", rol: F.rol, empresa_id: "omega", activo: true, permisos: [] }; return json(obj ? x : [x]); }
  if (p === "/rest/v1/empresas") return json([{ id: "omega", nombre: "Omega Eléctrica", modulos: ["equipos", "ordenes"] }, { id: "lafken", nombre: "Lafken Austral", modulos: ["servicios"] }]);
  if (p === "/rest/v1/recordatorios") { const x = { hecho_en: new Date().toISOString() }; return json(obj ? x : [x]); } // facturas al día: no suma en la campanita
  if (p === "/rest/v1/ordenes_trabajo") return json(obj ? OT : [OT]);
  if (p === "/rest/v1/solicitudes_borrado") {
    if (m === "POST") {
      F.posts.push(body);
      if (F.dup) return json({ code: "23505", message: 'duplicate key value violates unique constraint "sol_pendiente_idx"' }, 409);
      F.sol.push({ id: "s" + F.sol.length, ...body, estado: "pendiente", empresa_id: "omega", pedido_nombre: "Operario Omega", creado_en: new Date().toISOString() });
      return json(null, 201);
    }
    if (m === "PATCH") { F.patches.push({ q: url.search, body }); return json(null, 204); }
    const est = url.searchParams.get("estado");
    const l = est?.startsWith("eq.") ? F.sol.filter((s) => s.estado === est.slice(3)) : est?.startsWith("neq.") ? F.sol.filter((s) => s.estado !== est.slice(4)) : F.sol;
    return json(l);
  }
  return json(obj ? null : []);
}

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ timezoneId: "America/Santiago" });
  const page = await ctx.newPage();
  const errores = [];
  page.on("pageerror", (e) => { errores.push(e.message); console.log("pageerror:", e.stack); });
  await page.route("https://falso.supabase.co/**", falso);
  let fallo = false;
  try {
    await page.goto(base + "index.html");
    await page.evaluate((s) => { localStorage.setItem("sb-falso-auth-token", JSON.stringify(s)); localStorage.setItem("horus.empresa", "omega"); }, sesion());
    // 1. El operario pide desde la ficha de la OT
    await page.goto(base + "index.html#/ordenes/ot1");
    await page.reload();
    const pedir = page.locator("button", { hasText: "Solicitar eliminación" });
    await pedir.waitFor({ timeout: 10000 });
    page.once("dialog", (d) => d.accept("Quedó duplicada"));
    await pedir.click();
    await page.locator("text=Eliminación solicitada").waitFor({ timeout: 5000 });
    const p0 = F.posts[0];
    assert.deepStrictEqual([p0.tabla, p0.registro_id, p0.motivo], ["ordenes_trabajo", "ot1", "Quedó duplicada"]);
    assert.match(p0.descripcion, /OT.*7.*Motor bomba/);
    assert.strictEqual(await pedir.count(), 0, "sigue el botón con la solicitud pendiente");
    console.log("OK 1: el operario pide con motivo y ve «Eliminación solicitada»");

    // 2. Rechazada: se ve la nota y se puede volver a pedir; el duplicado da un aviso claro
    F.sol = [{ id: "s9", tabla: "ordenes_trabajo", registro_id: "ot1", estado: "rechazada", nota: "Todavía se usa", creado_en: "2026-12-10T12:00:00Z" }];
    await page.reload();
    await page.locator("text=Solicitud rechazada").waitFor({ timeout: 10000 });
    assert.match(await page.locator("#vista").innerText(), /Todavía se usa/);
    F.dup = true;
    page.once("dialog", (d) => d.accept("Otra vez"));
    await pedir.click();
    await page.waitForFunction(() => /Ya hay una solicitud pendiente para este registro/.test(document.querySelector("#aviso")?.textContent || ""));
    F.dup = false;
    console.log("OK 2: rechazada con nota, se vuelve a pedir y el duplicado avisa claro");

    // 3. Admin con Lafken activa: campanita, lista, Ver registro y Rechazar
    F.rol = "admin";
    F.sol = [{ id: "s1", tabla: "ordenes_trabajo", registro_id: "ot1", empresa_id: "omega", descripcion: "OT N° 7 · Motor bomba", motivo: "Quedó duplicada",
      estado: "pendiente", pedido_nombre: "Operario Omega", creado_en: "2026-12-14T12:00:00Z" }];
    await page.evaluate(() => localStorage.setItem("horus.empresa", "lafken"));
    await page.goto(base + "index.html#/admin");
    await page.reload();
    await page.click("a.tarjeta:has-text('Solicitudes')");
    await page.locator("text=OT N° 7 · Motor bomba").waitFor({ timeout: 10000 });
    assert.match(await page.locator("#vista").innerText(), /Quedó duplicada[\s\S]*|Operario Omega/);
    await page.waitForFunction(() => document.querySelector("#avisos-n")?.textContent === "1", null, { timeout: 5000 });
    await page.click("button:has-text('Ver registro')");
    await page.waitForFunction(() => location.hash === "#/ordenes/ot1");
    assert.strictEqual(await page.evaluate(() => localStorage.getItem("horus.empresa")), "omega");
    await page.locator("text=Eliminación solicitada").waitFor({ timeout: 10000 }); // el admin también la ve en el registro
    await page.goto(base + "index.html#/admin/solicitudes");
    await page.locator("text=OT N° 7 · Motor bomba").waitFor({ timeout: 10000 });
    page.once("dialog", (d) => d.accept("Todavía se usa"));
    await page.click("button:has-text('Rechazar')");
    await page.waitForFunction(() => true);
    for (let i = 0; i < 50 && !F.patches.length; i++) await page.waitForTimeout(100);
    assert.strictEqual(F.patches[0]?.body?.estado, "rechazada");
    assert.strictEqual(F.patches[0]?.body?.nota, "Todavía se usa");
    assert.match(F.patches[0].q, /id=eq\.s1/);
    assert.deepStrictEqual(errores, []);
    console.log("OK 3: el admin ve la solicitud, va al registro en su empresa y la rechaza");
  } catch (e) { fallo = true; console.log("FALLA:", e.message); }
  await browser.close();
  process.exit(fallo ? 1 : 0);
})();
