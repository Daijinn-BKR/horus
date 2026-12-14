// Solicitud de eliminación en la ficha del equipo: elegir el equipo completo o una foto/video (Supabase falso).
const { chromium } = require("playwright-core");
const assert = require("assert");
const base = "http://localhost:8765/";
const UID = "00000000-0000-0000-0000-0000000000c0";
const F = { rol: "operario", sol: [], posts: [] };
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const exp = () => Math.floor(Date.now() / 1000) + 3600;
const sesion = () => ({ access_token: `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: UID, exp: exp(), role: "authenticated", email: "op@x.cl" })}.firma`,
  refresh_token: "r1", token_type: "bearer", expires_in: 3600, expires_at: exp(),
  user: { id: UID, email: "op@x.cl", aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {} } });
const EQ = { id: "e1", estado: "En mantención", cliente_id: "c1", clientes: { nombre: "CLIENTE UNO" }, empresa_id: "omega", tipo_motor: "Bomba",
  creado_en: "2026-12-01T12:00:00Z", actualizado_en: "2026-12-01T12:00:00Z" };
const FOTOS = [{ id: "f1", equipo_id: "e1", ruta: "omega/e1/a.jpg", creado_en: "2026-12-01T12:00:00Z" },
  { id: "f2", equipo_id: "e1", ruta: "omega/e1/b.jpg", creado_en: "2026-12-02T12:00:00Z" }];
const VIDEOS = [{ id: "v1", equipo_id: "e1", ruta: "omega/e1/c.mp4", creado_en: "2026-12-03T12:00:00Z" }];
// PNG de 1x1 para que las miniaturas carguen
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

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
  if (p === "/rest/v1/empresas") return json([{ id: "omega", nombre: "Omega Eléctrica", modulos: ["equipos"] }]);
  if (p === "/rest/v1/recordatorios") { const x = { hecho_en: new Date().toISOString() }; return json(obj ? x : [x]); }
  if (p === "/rest/v1/equipos") return json(obj ? EQ : [EQ]);
  if (p === "/rest/v1/fotos_equipo") { const ids = url.searchParams.get("id"); return json(ids ? FOTOS.filter((f) => ids.includes(f.id)) : FOTOS); }
  if (p === "/rest/v1/videos_equipo") { const ids = url.searchParams.get("id"); return json(ids ? VIDEOS.filter((f) => ids.includes(f.id)) : VIDEOS); }
  if (m === "POST" && p.startsWith("/storage/v1/object/sign/")) return json(body.paths.map((x) => ({ path: x, signedURL: `/object/sign/equipos/${x}?token=t`, error: null })));
  if (p.startsWith("/storage/v1/object/")) return route.fulfill({ status: 200, contentType: "image/png", body: PNG });
  if (p === "/rest/v1/solicitudes_borrado") {
    if (m === "POST") {
      F.posts.push(body);
      F.sol.push({ id: "s" + F.sol.length, ...body, estado: "pendiente", empresa_id: "omega", pedido_nombre: "Operario Omega", creado_en: new Date().toISOString() });
      return json(null, 201);
    }
    const est = url.searchParams.get("estado");
    const l = est?.startsWith("eq.") ? F.sol.filter((s) => s.estado === est.slice(3)) : est?.startsWith("neq.") ? F.sol.filter((s) => s.estado !== est.slice(4)) : F.sol;
    return json(l);
  }
  return json(obj ? null : []);
}

async function abrirFicha(page) {
  await page.goto(base + "index.html#/equipos/e1");
  await page.reload();
  await page.locator("#fotos figure").nth(1).waitFor({ timeout: 10000 });
  const b = page.locator("button", { hasText: "Solicitar eliminación" });
  await b.waitFor();
  await b.click();
  await page.waitForSelector("dialog[open] .sol-que");
}

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ timezoneId: "America/Santiago" });
  const page = await ctx.newPage();
  const errores = [];
  page.on("pageerror", (e) => { errores.push(e.message); console.log("pageerror:", e.stack); });
  page.on("dialog", (d) => { errores.push("prompt del navegador: " + d.message()); d.dismiss(); });
  await page.route("https://falso.supabase.co/**", falso);
  let fallo = false;
  const caso = async (n, txt, fn) => {
    try { await fn(); console.log(`OK ${n}: ${txt}`); } catch (e) { fallo = true; console.log(`FALLA ${n}:`, e.message); }
  };
  await page.goto(base + "index.html");
  await page.evaluate((s) => { localStorage.setItem("sb-falso-auth-token", JSON.stringify(s)); localStorage.setItem("horus.empresa", "omega"); }, sesion());

  await caso(1, "el operario elige una foto, escribe el motivo y la foto queda marcada", async () => {
    await abrirFicha(page);
    const d = page.locator("dialog[open]");
    assert(await d.locator("input[value='registro']").isChecked(), "no venía marcado el equipo completo");
    await d.locator("input[value='medio']").check();
    await d.locator(".sol-medio").nth(2).waitFor(); // 2 fotos + 1 video
    await d.locator("#sol-motivo").fill("Salió movida");
    await d.locator("button", { hasText: "Enviar solicitud" }).click();
    assert.match(await page.locator("#aviso").innerText(), /Elige la foto o video/);
    assert.strictEqual(F.posts.length, 0);
    await d.locator(".sol-medio").nth(1).click();
    assert.strictEqual(await d.locator(".sol-medio").nth(1).getAttribute("aria-pressed"), "true");
    await d.locator("#sol-motivo").fill("  ");
    await d.locator("button", { hasText: "Enviar solicitud" }).click();
    assert.match(await page.locator("#aviso").innerText(), /Escribe el motivo/);
    assert.strictEqual(F.posts.length, 0);
    await d.locator("#sol-motivo").fill("Salió movida");
    await d.locator("button", { hasText: "Enviar solicitud" }).click();
    await page.waitForFunction(() => !document.querySelector("dialog[open]"));
    assert.deepStrictEqual(F.posts[0], { tabla: "fotos_equipo", registro_id: "f2", descripcion: "Foto · Equipo e1 · CLIENTE UNO", motivo: "Salió movida" });
    await page.locator("#fotos [data-sol-medio='fotos_equipo:f2'] .chip", { hasText: "Eliminación solicitada" }).waitFor({ timeout: 5000 });
    assert.strictEqual(await page.locator("#fotos [data-sol-medio='fotos_equipo:f1'] .chip").count(), 0);
    // Al volver a la ficha, la marca sigue
    await page.reload();
    await page.locator("#fotos [data-sol-medio='fotos_equipo:f2'] .chip", { hasText: "Eliminación solicitada" }).waitFor({ timeout: 10000 });
  });

  await caso(2, "el equipo completo se pide igual que antes", async () => {
    await abrirFicha(page);
    const d = page.locator("dialog[open]");
    await d.locator("#sol-motivo").fill("Quedó duplicado");
    await d.locator("button", { hasText: "Enviar solicitud" }).click();
    await page.waitForFunction(() => !document.querySelector("dialog[open]"));
    assert.deepStrictEqual(F.posts[1], { tabla: "equipos", registro_id: "e1", descripcion: "Equipo e1 · CLIENTE UNO", motivo: "Quedó duplicado" });
    await page.locator(".solicitud .chip", { hasText: "Eliminación solicitada" }).waitFor({ timeout: 5000 });
  });

  await caso(3, "el admin ve la miniatura y Ver registro abre la ficha del equipo", async () => {
    F.rol = "admin";
    F.sol = F.sol.filter((s) => s.tabla === "fotos_equipo").map((s) => ({ ...s, padre_id: "e1" }));
    await page.goto(base + "index.html#/admin/solicitudes");
    await page.reload();
    const t = page.locator(".tarjeta", { hasText: "Foto · Equipo e1" });
    await t.locator("img").waitFor({ timeout: 10000 });
    await t.locator("button", { hasText: "Ver registro" }).click();
    await page.waitForFunction(() => location.hash === "#/equipos/e1");
  });

  assert.deepStrictEqual(errores, []);
  await browser.close();
  process.exit(fallo ? 1 : 0);
})().catch((e) => { console.log("FALLA:", e.message); process.exit(1); });
