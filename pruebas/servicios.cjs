// Servicios sin señal (Lafken) contra un Supabase falso: envío, cola en el celular, series, errores e informe PDF.
const { chromium } = require("playwright-core");
const assert = require("assert");
const fs = require("fs");
const base = "http://localhost:8765/";
const UID = "00000000-0000-0000-0000-0000000000a1";
const F = { caido: false, llamadas: [], servicios: [], cuerpos: [] };
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const sesion = (exp) => ({ access_token: `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: UID, exp, role: "authenticated", email: "op@x.cl" })}.firma`,
  refresh_token: "r1", token_type: "bearer", expires_in: 3600, expires_at: exp,
  user: { id: UID, email: "op@x.cl", aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {} } });
const ahora = () => Math.floor(Date.now() / 1000);

async function falso(route) {
  const req = route.request(), url = new URL(req.url()), m = req.method(), p = url.pathname;
  const json = (body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body),
    headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } });
  if (m === "OPTIONS") return json({});
  if (F.caido) return route.abort("internetdisconnected");
  let body = null; try { body = req.postDataJSON(); } catch {}
  F.llamadas.push(`${m} ${p}`);
  if (body) F.cuerpos.push({ p, body });
  const obj = (req.headers()["accept"] || "").includes("vnd.pgrst.object");
  if (p.startsWith("/auth/v1/token")) return json(sesion(ahora() + 3600));
  if (p.startsWith("/auth/v1/user")) return json(sesion(0).user);
  if (p === "/rest/v1/perfiles") { const x = { id: UID, email: "op@x.cl", nombre: "Operario Uno", rol: "operario", empresa_id: "lafken", activo: true, permisos: [] }; return json(obj ? x : [x]); }
  if (p === "/rest/v1/empresas") return json([{ id: "lafken", nombre: "Lafken Austral", modulos: ["servicios"], color: "#1f7a5a" }]);
  if (p === "/rest/v1/clientes") return json([{ id: "c1", empresa_id: "lafken", nombre: "CLIENTE UNO", rut: null, modulos: [] }]);
  if (p === "/rest/v1/personal") return json([{ id: "e1", empresa_id: "lafken", nombre: "Operario Uno", activo: true, usuario_id: UID }]);
  if (p === "/rest/v1/rpc/buscar_clientes") return json([{ id: "c1", rut: null, nombre: "CLIENTE UNO", comuna: null }]);
  if (p === "/rest/v1/rpc/srv_guardar") {
    if (F.rechazar) return json({ message: "SEAP: el cliente no tiene una sanitización coordinada", code: "P0001" }, 400);
    const id = body.p_datos.id;
    if (!F.servicios.some((s) => s.id === id)) F.servicios.push({ ...body.p_datos, servicio_personal: [{ personal_id: "e1", personal: { nombre: "Operario Uno" } }],
      clientes: { nombre: "CLIENTE UNO" }, servicio_archivos: [], creado_en: new Date().toISOString() });
    return json(id);
  }
  if (p === "/rest/v1/rpc/pegajosas_por_cliente") return json([{ cliente_id: "c1", total: 12 }]);
  if (p === "/rest/v1/servicios" && m === "GET") return json(obj ? null : F.serie || F.servicios);
  if (p.startsWith("/storage/v1/object/servicios/")) return json({ Key: p, Id: "x" });
  if (p === "/storage/v1/object/sign/servicios" && m === "POST" && F.caerFirma) return route.abort("internetdisconnected");
  if (p === "/storage/v1/object/sign/servicios" && m === "POST" && F.lentoFirma) await new Promise((r) => setTimeout(r, F.lentoFirma));
  if (p === "/storage/v1/object/sign/servicios" && m === "POST")
    return json(body.paths.map((x) => ({ path: x, signedURL: `/object/sign/servicios/${x}?token=t`, error: null })));
  if (p.startsWith("/storage/v1/object/sign/servicios/")) {
    const img = F.imagenes?.[p.slice("/storage/v1/object/sign/servicios/".length)];
    if (req.resourceType() === "fetch") { // las del informe (las miniaturas de la lista son <img>)
      F.enVuelo = (F.enVuelo || 0) + 1; F.maxEnVuelo = Math.max(F.maxEnVuelo || 0, F.enVuelo);
      await new Promise((r) => setTimeout(r, 150)); F.enVuelo--;
    }
    return img ? route.fulfill({ status: 200, contentType: "image/jpeg", body: img, headers: { "access-control-allow-origin": "*" } })
      : json({ error: "not_found" }, 404);
  }
  if (m === "POST" || m === "PATCH") return json(null, 201);
  return json(obj ? null : []);
}

async function nuevoServicio(page, iv, audio = false) {
  await page.goto(base + "index.html#/servicios/nuevo");
  await page.waitForSelector("#form-srv");
  await page.fill("#f-cliente", "CLI");
  await page.waitForSelector("#f-cliente-lista li[data-i='0']", { timeout: 8000 });
  await page.click("#f-cliente-lista li[data-i='0']");
  await page.fill("#f-iv", iv);
  await page.fill("#f-csi", "12345");
  await page.check("#f-tipos input[value='Desratización']");
  assert(await page.isChecked("#f-ops input[value='e1']"), "el personal propio no venía marcado");
  if (audio) await page.setInputFiles("#f-audio", { name: "a.webm", mimeType: "audio/webm", buffer: Buffer.from("audio de prueba") });
  await page.click("#btn-guardar");
  await page.waitForFunction(() => location.hash === "#/servicios", null, { timeout: 25000 });
  return page.locator("#aviso").innerText();
}
const enCelular = (page) => page.evaluate(() => new Promise((ok) => {
  const r = indexedDB.open("horus"); r.onsuccess = () => { const q = r.result.transaction("servicios_pendientes").objectStore("servicios_pendientes").count(); q.onsuccess = () => ok(q.result); };
}));
const ivs = () => F.servicios.map((s) => s.iv);

(async () => {
  const b = await chromium.launch({ headless: true });
  const ctx = await b.newContext({ permissions: ["geolocation"], geolocation: { latitude: -41.47, longitude: -72.94, accuracy: 12 } });
  await ctx.route("https://falso.supabase.co/**", falso);
  const page = await ctx.newPage();
  globalThis.P = page;
  const errores = [];
  page.on("pageerror", (e) => { errores.push(e.message); console.log("PAGEERROR:", e.stack); });
  await page.goto(base + "index.html");
  await page.evaluate((s) => localStorage.setItem("sb-falso-auth-token", JSON.stringify(s)), sesion(ahora() + 3600));
  await page.goto(base + "index.html#/servicios");
  await page.reload();
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForSelector("#lista");
  // 0. Con solo abrir la lista (sin abrir el formulario) el personal queda guardado para usarlo sin señal
  await page.waitForFunction(() => localStorage.getItem("horus.copia.personal:lafken"), null, { timeout: 5000 });
  console.log("OK 0: la lista deja guardado el personal");

  // 1. Con señal: se envía al tiro, con ubicación
  let av = await nuevoServicio(page, "1111");
  assert.match(av, /Servicio registrado/, "1: " + av);
  assert.deepStrictEqual(ivs(), ["1111"]);
  const ub = F.cuerpos.find((c) => c.p === "/rest/v1/servicio_ubicacion");
  assert(ub && ub.body.lat === -41.47 && ub.body.servicio_id === F.servicios[0].id, "1: no llegó la ubicación");
  assert.strictEqual(await enCelular(page), 0);
  console.log("OK 1: con señal se envía al tiro (servicio + ubicación)");

  // 2. Señal débil (el celular cree tener internet pero nada llega): queda en el celular; "Enviar ahora" lo manda con su audio
  await page.goto(base + "index.html#/servicios"); await page.waitForTimeout(800);
  F.caido = true;
  av = await nuevoServicio(page, "2222", true);
  assert.match(av, /quedó guardado en este celular/, "2: " + av);
  assert.strictEqual(await enCelular(page), 1);
  await page.waitForSelector("#pend-enviar");
  assert.match(await page.locator("#pend").innerText(), /Por enviar[\s\S]*CLIENTE UNO[\s\S]*1 archivo por subir/);
  F.caido = false;
  await page.click("#pend-enviar");
  await page.waitForFunction(() => !document.querySelector("#pend-enviar"), null, { timeout: 20000 });
  assert.deepStrictEqual(ivs(), ["1111", "2222"]);
  const s2 = F.servicios[1].id;
  assert(F.llamadas.some((l) => l.startsWith(`POST /storage/v1/object/servicios/lafken/${s2}/`)), "2: no se subió el audio");
  assert(F.cuerpos.some((c) => c.p === "/rest/v1/servicio_archivos" && c.body.servicio_id === s2 && c.body.tipo === "audio"), "2: no se registró el audio");
  assert.strictEqual(await enCelular(page), 0);
  console.log("OK 2: con señal débil queda en el celular y 'Enviar ahora' lo manda con su audio");

  // 3. Sin señal de verdad y con la sesión vencida: Horus abre igual, guarda en el celular y envía solo al volver la señal
  await page.evaluate((s) => localStorage.setItem("sb-falso-auth-token", JSON.stringify(s)),
    { ...sesion(ahora() - 600), expires_at: ahora() - 600 });
  page.on("requestfailed", (r) => console.log("FALLÓ:", r.url().slice(0, 110)));
  await ctx.setOffline(true); F.caido = true;
  await page.reload();
  await page.waitForSelector("#lista", { timeout: 15000 });
  assert.match(await page.locator("#conteo").innerText(), /Sin señal: es la última lista guardada/);
  av = await nuevoServicio(page, "3333");
  assert.match(av, /quedó guardado en este celular/, "3: " + av);
  assert.strictEqual(await enCelular(page), 1);
  F.caido = false; await ctx.setOffline(false);
  await page.waitForFunction(() => !document.querySelector("#pend-enviar"), null, { timeout: 20000 });
  assert.deepStrictEqual(ivs(), ["1111", "2222", "3333"]);
  assert(F.llamadas.some((l) => l.startsWith("POST /auth/v1/token")), "3: no se renovó la sesión");
  assert.strictEqual(await enCelular(page), 0);
  console.log("OK 3: sin señal y con sesión vencida abre, guarda y se envía solo al volver la señal");

  // 4. Segunda visita sin señal: sale de la última lista guardada y no se puede iniciar dos veces
  await page.goto(base + "index.html#/servicios/nuevo");
  await page.waitForSelector("#form-srv");
  await page.fill("#f-cliente", "CLI");
  await page.waitForSelector("#f-cliente-lista li[data-i='0']");
  await page.click("#f-cliente-lista li[data-i='0']");
  await page.fill("#f-iv", "4444");
  await page.fill("#f-visitas", "2");
  await page.fill("#f-prox", "2027-03-03");
  await page.check("#f-tipos input[value='Desratización']");
  await page.click("#btn-guardar");
  await page.waitForFunction(() => location.hash === "#/servicios", null, { timeout: 25000 });
  const primera = F.servicios.find((x) => x.iv === "4444");
  await page.waitForSelector(`a[href="#/servicios/${primera.id}/siguiente"]`); // la lista (con señal) queda guardada
  await ctx.setOffline(true); F.caido = true;
  await page.reload();
  await page.waitForSelector(`a[href="#/servicios/${primera.id}/siguiente"]`, { timeout: 15000 });
  await page.click(`a[href="#/servicios/${primera.id}/siguiente"]`);
  await page.waitForSelector("#form-srv");
  assert.match(await page.locator("h1").innerText(), /Segunda visita/);
  assert.strictEqual(await page.inputValue("#f-cliente"), "CLIENTE UNO");
  await page.fill("#f-iv", "4445");
  await page.fill("#f-csi", "54321");
  await page.click("#btn-guardar");
  await page.waitForFunction(() => location.hash === "#/servicios", null, { timeout: 25000 });
  await page.waitForSelector("#pend-enviar");
  assert.strictEqual(await page.locator(`a[href="#/servicios/${primera.id}/siguiente"]`).count(), 0, "4: se puede iniciar la segunda visita otra vez");
  F.caido = false; await ctx.setOffline(false);
  await page.waitForFunction(() => !document.querySelector("#pend-enviar"), null, { timeout: 20000 });
  const segunda = F.servicios.find((x) => x.iv === "4445");
  assert(segunda && segunda.visita === 2 && segunda.serie_id === primera.id && segunda.csi === "54321", "4: la segunda visita llegó mal: " + JSON.stringify(segunda));
  console.log("OK 4: la segunda visita se inicia sin señal, no se duplica y llega como visita 2 de la misma serie");

  // 5. El servidor rechaza el servicio: se ve el error, el formulario sigue ahí y no queda nada pendiente
  F.rechazar = true;
  await page.goto(base + "index.html#/servicios/nuevo");
  await page.waitForSelector("#form-srv");
  await page.fill("#f-cliente", "CLI");
  await page.waitForSelector("#f-cliente-lista li[data-i='0']");
  await page.click("#f-cliente-lista li[data-i='0']");
  await page.fill("#f-iv", "5555"); await page.fill("#f-csi", "12345");
  await page.check("#f-tipos input[value='Desratización']");
  await page.click("#btn-guardar");
  await page.waitForFunction(() => /Error al guardar/.test(document.querySelector("#aviso").textContent), null, { timeout: 25000 });
  assert.match(await page.locator("#aviso").innerText(), /sanitización coordinada/);
  assert.strictEqual(await page.evaluate(() => location.hash), "#/servicios/nuevo");
  assert.strictEqual(await page.inputValue("#f-iv"), "5555");
  assert(!(await page.isDisabled("#btn-guardar")), "5: el botón quedó desactivado");
  assert.strictEqual(await enCelular(page), 0);
  F.rechazar = false;
  console.log("OK 5: si el servidor rechaza el servicio, se ve el error y el formulario queda para corregir");

  // 6. Informe PDF: desde la visita 2 trae la serie completa, sin observaciones internas; sin señal avisa
  const hoyISO = new Date().toISOString().slice(0, 10);
  const v1 = "00000000-0000-0000-0000-0000000000b1", v2 = "00000000-0000-0000-0000-0000000000b2";
  const cli = { nombre: "CLIENTE/UNO: ÁREA", rut: "12.345.678-5" };
  const base6 = { empresa_id: "lafken", cliente_id: "c1", fecha: hoyISO, visitas: 3, clientes: cli, csi: null, foto: null, foto_obs: null,
    servicio_personal: [{ personal_id: "e1", personal: { nombre: "Operario Uno" } }], servicio_archivos: [], creado_en: new Date().toISOString(),
    pegajosas_agregadas: 4, pegajosas_quitadas: 2, otros_detalle: null };
  F.serie = [
    { ...base6, id: v1, visita: 1, serie_id: null, iv: "7001", tipos: ["Desratización"], observaciones: "SECRETO INTERNO", proxima_fecha: hoyISO },
    { ...base6, id: v2, visita: 2, serie_id: v1, iv: "7002", tipos: ["Desratización"], observaciones: null, proxima_fecha: "2027-01-08" },
  ];
  await page.goto(base + "index.html#/servicios"); await page.reload();
  await page.waitForSelector(`[data-pdf="${v2}"]`, { timeout: 8000 });
  assert.strictEqual(await page.locator(`[data-pdf="${v2}"]`).innerText(), "Informe PDF");
  const [descarga] = await Promise.all([page.waitForEvent("download", { timeout: 20000 }), page.click(`[data-pdf="${v2}"]`)]);
  const pdf = (await fs.promises.readFile(await descarga.path())).toString("latin1");
  fs.writeFileSync(require("os").tmpdir() + "/horus-informe-prueba.pdf", pdf, "latin1");
  assert.match(pdf, /^%PDF-/);
  assert(pdf.includes("7001") && pdf.includes("7002"), "6: faltan visitas de la serie");
  assert(!pdf.includes("SECRETO INTERNO"), "6: se filtraron las observaciones internas");
  assert(pdf.includes("Pr\xf3xima visita") || pdf.includes("Pr\\363xima visita"), "6: falta la próxima visita");
  assert(!/[\/\\:*?"<>|]/.test(descarga.suggestedFilename()), descarga.suggestedFilename());
  assert.match(descarga.suggestedFilename(), /^Informe .+ \d{4}-\d{2}-\d{2}\.pdf$/);
  F.caido = true;
  await page.click(`[data-pdf="${v2}"]`);
  await page.waitForFunction(() => /Necesitas internet para generar el informe\./.test(document.querySelector("#aviso").textContent), null, { timeout: 10000 });
  F.caido = false;
  console.log("OK 6: el informe trae la serie completa, sin observaciones internas, y avisa sin señal");

  // 7. Fotos: se achican (lado mayor <= 1600), el PDF pesa poco y una foto que no baja queda marcada
  const grande = (semilla) => page.evaluate((k) => {
    const c = Object.assign(document.createElement("canvas"), { width: 3000, height: 2000 }), g = c.getContext("2d");
    const d = g.createLinearGradient(0, 0, 3000, 2000); d.addColorStop(0, `hsl(${k * 80},60%,40%)`); d.addColorStop(1, `hsl(${k * 80 + 40},60%,70%)`);
    g.fillStyle = d; g.fillRect(0, 0, 3000, 2000);
    g.fillStyle = "#fff"; g.font = "bold 300px sans-serif"; g.fillText("FOTO " + k, 300, 1100);
    return c.toDataURL("image/jpeg", 0.92).split(",")[1];
  }, semilla).then((b64) => Buffer.from(b64, "base64"));
  F.imagenes = { "lafken/g1.jpg": await grande(1), "lafken/g2.jpg": await grande(2), "lafken/g3.jpg": await grande(3), "lafken/g4.jpg": await grande(4) };
  const v3 = "00000000-0000-0000-0000-0000000000b3";
  F.serie = [
    { ...F.serie[0], foto: "lafken/g1.jpg", foto_obs: "lafken/g2.jpg" },
    { ...F.serie[1], foto: "lafken/g3.jpg", foto_obs: "lafken/g4.jpg" },
    { ...base6, id: v3, visita: 3, serie_id: v1, iv: "7003", tipos: ["Desratización"], observaciones: null, proxima_fecha: null, csi: "12345", foto: "lafken/rota.jpg" },
  ];
  await page.goto(base + "index.html#/servicios"); await page.reload();
  await page.waitForSelector(`[data-pdf="${v3}"]`, { timeout: 8000 });
  const [descarga7] = await Promise.all([page.waitForEvent("download", { timeout: 30000 }), page.click(`[data-pdf="${v3}"]`)]);
  const pdf7 = await fs.promises.readFile(await descarga7.path());
  fs.writeFileSync(require("os").tmpdir() + "/horus-informe-fotos.pdf", pdf7);
  assert(pdf7.length < 1.5 * 1024 * 1024, "7: PDF muy pesado: " + pdf7.length);
  const t7 = pdf7.toString("latin1");
  assert((t7.match(/\/Subtype \/Image/g) || []).length >= 5, "7: faltan fotos");
  assert(t7.includes("Foto no disponible"), "7: la foto rota no quedó marcada");
  assert(Math.max(...[...t7.matchAll(/\/Width (\d+)/g)].map((x) => +x[1])) <= 1600, "7: foto sin achicar");
  console.log("OK 7: las fotos van achicadas, el PDF pesa " + Math.round(pdf7.length / 1024) + " KB y la foto que no baja queda marcada");

  // 8. Revisión: fotos de a una, PC descarga aunque pueda compartir, el aviso sigue mientras genera, y si se corta
  //    la señal a mitad no sale un PDF sin fotos
  assert(F.maxEnVuelo <= 2, "8: se bajaron " + F.maxEnVuelo + " fotos a la vez");
  await page.evaluate(() => { window.__compartido = 0; navigator.canShare = () => true; navigator.share = async () => { window.__compartido++; }; });
  F.lentoFirma = 4000;
  const bajada = page.waitForEvent("download", { timeout: 30000 });
  await page.click(`[data-pdf="${v3}"]`);
  await page.waitForTimeout(3600);
  assert.match(await page.locator("#aviso").getAttribute("class"), /ver/, "8: el aviso de 'Generando' se apagó antes de terminar");
  assert.match(await page.locator("#aviso").innerText(), /Generando informe/);
  await bajada;
  F.lentoFirma = 0;
  assert.strictEqual(await page.evaluate(() => window.__compartido), 0, "8: en el PC abrió compartir en vez de descargar");
  await page.evaluate(() => { delete navigator.canShare; delete navigator.share; });
  F.caerFirma = true;
  let bajo = false; const marca = () => (bajo = true); page.on("download", marca);
  await page.click(`[data-pdf="${v3}"]`);
  await page.waitForFunction(() => /Necesitas internet para generar el informe\./.test(document.querySelector("#aviso").textContent), null, { timeout: 10000 });
  await page.waitForTimeout(1500);
  page.off("download", marca); F.caerFirma = false;
  assert(!bajo, "8: con la señal cortada a mitad salió un PDF igual");
  console.log("OK 8: fotos de a una, el PC descarga, el aviso sigue mientras genera y sin señal a mitad no sale PDF");

  assert.deepStrictEqual(errores, [], "errores en la página: " + JSON.stringify(errores));
  await b.close();
})().catch(async (e) => { console.error("FALLA:", e.message.split("\n")[0]); try { console.error("PANTALLA:", await P.evaluate(() => location.hash + " | " + document.body.innerText.slice(0, 400))); } catch (x) { console.error("sin pantalla", x.message); } process.exit(1); });
