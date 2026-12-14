// Planos de los servicios (Lafken): botón en la tarjeta, barra lateral con esta visita y otras del cliente, subir fotos o PDF.
const { chromium } = require("playwright-core");
const assert = require("assert");
const base = "http://localhost:8765/";
const UID = "00000000-0000-0000-0000-0000000000c0";
const F = { subidas: [], inserts: [], cpInserts: [], creados: [] };
let CPLANOS = [];
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const exp = () => Math.floor(Date.now() / 1000) + 3600;
const sesion = () => ({ access_token: `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: UID, exp: exp(), role: "authenticated", email: "op@x.cl" })}.firma`,
  refresh_token: "r1", token_type: "bearer", expires_in: 3600, expires_at: exp(),
  user: { id: UID, email: "op@x.cl", aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {} } });
const srv = (id, cliente_id, cliente, fecha, archivos) => ({ id, empresa_id: "lafken", cliente_id, clientes: { nombre: cliente }, fecha, visita: 1, visitas: 1,
  tipos: ["Desratización"], servicio_personal: [], servicio_archivos: archivos, creado_en: fecha + "T12:00:00Z", pegajosas_agregadas: 0, pegajosas_quitadas: 0 });
const SERVICIOS = [
  srv("s2", "c1", "SERLAC", "2026-12-14", []),
  srv("s1", "c1", "SERLAC", "2026-11-20", [{ ruta: "lafken/s1/p1.jpg", tipo: "plano" }, { ruta: "lafken/s1/a1.webm", tipo: "audio" }]),
  srv("s3", "c2", "OTRO CLIENTE", "2026-12-10", [{ ruta: "lafken/s3/p3.pdf", tipo: "plano" }]),
];
let PLANOS = [
  { id: "p1", ruta: "lafken/s1/p1.jpg", tipo: "plano", servicio_id: "s1", servicios: { cliente_id: "c1", fecha: "2026-11-20" } },
  { id: "p3", ruta: "lafken/s3/p3.pdf", tipo: "plano", servicio_id: "s3", servicios: { cliente_id: "c2", fecha: "2026-12-10" } },
];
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
  if (p === "/rest/v1/perfiles") { const x = { id: UID, email: "op@x.cl", nombre: "Operario", rol: "operario", empresa_id: "lafken", activo: true, permisos: [] }; return json(obj ? x : [x]); }
  if (p === "/rest/v1/empresas") return json([{ id: "lafken", nombre: "Lafken", modulos: ["servicios"] }]);
  if (p === "/rest/v1/recordatorios") { const x = { hecho_en: new Date().toISOString() }; return json(obj ? x : [x]); }
  if (p === "/rest/v1/servicios") return json(SERVICIOS);
  if (p === "/rest/v1/clientes") return json([{ id: "c1", nombre: "SERLAC", empresa_id: "lafken" }, { id: "c2", nombre: "OTRO CLIENTE", empresa_id: "lafken" }]);
  if (p === "/rest/v1/rpc/buscar_clientes") return json([{ id: "c1", rut: null, nombre: "SERLAC", comuna: null }].filter((c) => c.nombre.includes(body.p_texto.toUpperCase())));
  if (p === "/rest/v1/rpc/crear_cliente") { F.creados.push(body); return json("c9"); }
  if (p === "/rest/v1/cliente_planos" && m === "POST") { F.cpInserts.push(body); CPLANOS.push({ id: "cp" + CPLANOS.length, ...body }); return json(null, 201); }
  if (p === "/rest/v1/cliente_planos") { const cli = url.searchParams.get("cliente_id")?.replace("eq.", ""); return json(CPLANOS.filter((x) => x.cliente_id === cli)); }
  if (p === "/rest/v1/servicio_archivos" && m === "POST") {
    F.inserts.push(body);
    PLANOS.push({ id: "n" + F.inserts.length, ...body, servicios: { cliente_id: "c1", fecha: "2026-12-14" } });
    return json(null, 201);
  }
  if (p === "/rest/v1/servicio_archivos") {
    const cli = url.searchParams.get("servicios.cliente_id")?.replace("eq.", "");
    assert.strictEqual(url.searchParams.get("tipo"), "eq.plano");
    return json(PLANOS.filter((x) => x.servicios.cliente_id === cli));
  }
  if (m === "POST" && p.startsWith("/storage/v1/object/sign/")) return json(body.paths.map((x) => ({ path: x, signedURL: `/object/sign/servicios/${x}?token=t`, error: null })));
  if (m === "POST" && p.startsWith("/storage/v1/object/servicios/")) {
    const tipo = (req.postDataBuffer() || Buffer.alloc(0)).toString("latin1").match(/Content-Type: ([^\r\n]+)/i)?.[1];
    F.subidas.push({ ruta: p.replace("/storage/v1/object/servicios/", ""), tipo });
    return json({ Key: p, Id: "x" });
  }
  if (p.startsWith("/storage/v1/object/")) return route.fulfill({ status: 200, contentType: "image/png", body: PNG });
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
    await page.evaluate((s) => { localStorage.setItem("sb-falso-auth-token", JSON.stringify(s)); localStorage.setItem("horus.empresa", "lafken"); }, sesion());
    await page.goto(base + "index.html#/servicios");
    await page.reload();
    const [F14, F02] = await page.evaluate(async () => { const { fecha } = await import("/js/nucleo.js"); return [fecha("2026-12-14"), fecha("2026-11-20")]; });
    const tarjeta = (cli, f) => page.locator("#lista .tarjeta", { hasText: cli }).filter({ hasText: f });
    await tarjeta("SERLAC", F14).waitFor({ timeout: 10000 });
    assert.strictEqual(await tarjeta("SERLAC", F14).locator("[data-planos]").innerText(), "Planos");
    assert.strictEqual(await tarjeta("SERLAC", F02).locator("[data-planos]").innerText(), "Planos · 1");
    const lineaArchivos = await tarjeta("SERLAC", F02).innerText();
    assert.match(lineaArchivos, /1 audio\b/);
    assert.doesNotMatch(lineaArchivos, /2 audios/);

    // La barra de la visita del 14 dic: sin planos propios; el de la visita del 2 nov del mismo cliente, no el del otro cliente
    await tarjeta("SERLAC", F14).locator("[data-planos]").click();
    const d = page.locator("dialog.lateral[open]");
    await d.waitFor();
    assert.strictEqual(await d.locator("h2").innerText(), `Planos · SERLAC · ${F14}`);
    await d.locator("#pl-otras img").waitFor({ timeout: 5000 });
    assert.match(await d.locator("#pl-esta").innerText(), /Sin planos en esta visita/);
    assert(( await d.locator("#pl-otras").innerText()).includes(F02), "falta la fecha de la otra visita");
    assert.strictEqual(await d.locator("#pl-otras figure").count(), 1);
    assert.strictEqual(await d.locator(".plano-pdf").count(), 0, "aparece el plano de otro cliente");

    // Subir un PDF a esta visita
    await d.locator("#pl-subir").setInputFiles({ name: "plano bodega.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 prueba") });
    await d.locator("#pl-esta .plano-pdf").waitFor({ timeout: 5000 });
    assert.strictEqual(F.subidas.length, 1);
    assert.match(F.subidas[0].ruta, /^lafken\/s2\/[0-9a-f-]{36}\.pdf$/);
    assert.strictEqual(F.subidas[0].tipo, "application/pdf");
    assert.deepStrictEqual(F.inserts[0], { servicio_id: "s2", ruta: F.subidas[0].ruta, tipo: "plano" });

    // Un archivo que no es plano: avisa y no sube
    await d.locator("#pl-subir").setInputFiles({ name: "notas.txt", mimeType: "text/plain", buffer: Buffer.from("hola") });
    await page.locator("#aviso", { hasText: "no es un plano" }).waitFor({ timeout: 5000 });
    assert.strictEqual(F.subidas.length, 1);

    // Al cerrar, la tarjeta muestra el plano nuevo
    SERVICIOS[0].servicio_archivos = [{ ruta: F.subidas[0].ruta, tipo: "plano" }];
    await d.locator("button", { hasText: "Cerrar" }).click();
    await page.waitForFunction(() => /Planos · 1/.test(document.querySelector("#lista .tarjeta [data-planos]")?.innerText || ""), null, { timeout: 5000 });
    assert.deepStrictEqual(errores, []);
    console.log("OK 1: botón Planos, barra con esta visita y otras del cliente, subir PDF y rechazar lo que no es plano");
  } catch (e) { fallo = true; console.log("FALLA 1:", e.message); }

  // 2. Botón Planos de arriba: elegir el cliente, subir un plano sin visita y ver los de sus visitas
  try {
    const [F14, F20] = await page.evaluate(async () => { const { fecha } = await import("/js/nucleo.js"); return [fecha("2026-12-14"), fecha("2026-11-20")]; });
    await page.locator("#btn-planos").click();
    const d = page.locator("dialog.lateral[open]");
    await d.waitFor();
    assert.match(await d.innerText(), /Elige un cliente/);
    await d.locator("#pl-cli").fill("serl");
    await d.locator("#pl-cli-lista li", { hasText: "SERLAC" }).click();
    await d.locator("#pl-otras figure").nth(1).waitFor({ timeout: 5000 });
    const otras = await d.locator("#pl-otras").innerText();
    assert(otras.includes(F14) && otras.includes(F20) && otras.indexOf(F14) < otras.indexOf(F20), "las visitas no salen de la más nueva a la más antigua");
    assert.match(await d.locator("#pl-cliente").innerText(), /Sin planos del cliente/);
    await d.locator("#pl-subir").setInputFiles({ name: "local.png", mimeType: "image/png", buffer: PNG });
    await d.locator("#pl-cliente figure").waitFor({ timeout: 5000 });
    const sub = F.subidas[F.subidas.length - 1];
    assert.match(sub.ruta, /^lafken\/clientes\/c1\/[0-9a-f-]{36}\.(jpg|png)$/);
    assert.deepStrictEqual(F.cpInserts[0], { cliente_id: "c1", empresa_id: "lafken", ruta: sub.ruta });
    await d.locator("button", { hasText: "Cerrar" }).click();
    // Desde la visita se ve el plano del cliente, sin botón para subir ahí
    await page.locator("#lista .tarjeta", { hasText: "SERLAC" }).filter({ hasText: F14 }).locator("[data-planos]").click();
    await d.locator("#pl-cliente figure").waitFor({ timeout: 5000 });
    assert.strictEqual(await d.locator("#pl-cliente input[type=file]").count(), 0);
    assert.strictEqual(await d.locator("input[type=file]").count(), 1); // solo el de esta visita
    assert.deepStrictEqual(errores, []);
    console.log("OK 2: botón Planos de arriba, planos del cliente sin visita y verlos desde la visita");
  } catch (e) { fallo = true; console.log("FALLA 2:", e.message); }
  // 3. Cliente nuevo sin RUT desde la barra: se crea y se le sube un plano
  try {
    await page.locator("dialog.lateral[open] [data-cerrar]").click();
    await page.locator("#btn-planos").click();
    const d = page.locator("dialog.lateral[open]");
    await d.locator("#pl-cli").fill("Obra Nueva");
    await d.locator("#pl-cli-lista li", { hasText: "Crear cliente nuevo" }).click();
    const n = page.locator("#dlg-cliente-nuevo[open]");
    await n.locator("#cn-sin-rut").check();
    await n.locator("button[type=submit]").click();
    await d.locator("#pl-subir").waitFor({ state: "attached", timeout: 5000 });
    assert.deepStrictEqual(F.creados, [{ p_empresa: "lafken", p_nombre: "Obra Nueva", p_rut: null }]);
    await d.locator("#pl-subir").setInputFiles({ name: "obra.png", mimeType: "image/png", buffer: PNG });
    await d.locator("#pl-cliente figure").waitFor({ timeout: 5000 });
    assert.match(F.subidas[F.subidas.length - 1].ruta, /^lafken\/clientes\/c9\//);
    assert.deepStrictEqual(errores, []);
    console.log("OK 3: cliente nuevo sin RUT desde la barra de planos y subirle un plano");
  } catch (e) { fallo = true; console.log("FALLA 3:", e.message); }
  // 4. Íconos automáticos: botones según su texto (el ícono reemplaza al "+"), de nuevo si el texto cambia, y en el título
  try {
    await page.goto(base + "index.html#/servicios");
    const nuevo = page.locator("a.btn", { hasText: "Nuevo servicio" });
    await nuevo.locator("svg").waitFor({ state: "attached", timeout: 5000 });
    assert.strictEqual((await nuevo.textContent()).trim(), "Nuevo servicio");
    await page.locator("#btn-planos").evaluate((b) => { b.textContent = "Planos"; });
    await page.locator("#btn-planos svg").waitFor({ state: "attached", timeout: 5000 });
    await page.goto(base + "index.html#/servicios/calendario");
    await page.locator("h1.con-ico svg").waitFor({ state: "attached", timeout: 5000 });
    assert.deepStrictEqual(errores, []);
    console.log("OK 4: íconos en botones (también al cambiar el texto) y en el título");
  } catch (e) { fallo = true; console.log("FALLA 4:", e.message); }
  await browser.close();
  process.exit(fallo ? 1 : 0);
})();
