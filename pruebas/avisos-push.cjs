// Avisos push en el navegador: panel "Avisos en este celular" en la página Avisos (PushManager simulado) y el aviso en el SW.
const { chromium } = require("playwright-core");
const assert = require("assert");
const base = "http://localhost:8765/";
const UID = "00000000-0000-0000-0000-0000000000c0";
const F = { rol: "operario", emp: "lafken", rpc: [] };
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const exp = () => Math.floor(Date.now() / 1000) + 3600;
const sesion = () => ({ access_token: `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: UID, exp: exp(), role: "authenticated", email: "op@x.cl" })}.firma`,
  refresh_token: "r1", token_type: "bearer", expires_in: 3600, expires_at: exp(),
  user: { id: UID, email: "op@x.cl", aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {} } });

async function falso(route) {
  const req = route.request(), p = new URL(req.url()).pathname, m = req.method();
  const json = (body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body),
    headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } });
  if (m === "OPTIONS") return json({});
  const obj = (req.headers()["accept"] || "").includes("vnd.pgrst.object");
  let body = null; try { body = req.postDataJSON(); } catch {}
  if (p.startsWith("/auth/v1/logout")) return json({}, 204);
  if (p.startsWith("/auth/v1/token")) return json(sesion());
  if (p.startsWith("/auth/v1/user")) return json(sesion().user);
  if (p === "/rest/v1/perfiles") { const x = { id: UID, email: "op@x.cl", nombre: "Operario", rol: F.rol, empresa_id: F.emp, activo: true, permisos: [] }; return json(obj ? x : [x]); }
  if (p === "/rest/v1/empresas") return json([{ id: "omega", nombre: "Omega", modulos: ["equipos"] }, { id: "lafken", nombre: "Lafken", modulos: ["servicios"] }]);
  if (p === "/rest/v1/recordatorios") { const x = { hecho_en: new Date().toISOString() }; return json(obj ? x : [x]); }
  if (p === "/rest/v1/rpc/push_suscribir" || p === "/rest/v1/rpc/push_desuscribir") { F.rpc.push({ f: p.split("/").pop(), body }); return json(null, 204); }
  return json(obj ? null : []);
}

// PushManager y Notification simulados (el navegador de pruebas no tiene servicio push)
const SIMULADO = ({ sinPush, permiso, yaSuscrito }) => {
  if (sinPush) { delete window.PushManager; return; }
  let sub = null;
  const nueva = () => ({ endpoint: "https://push.ejemplo.cl/abc", toJSON() { return { endpoint: this.endpoint, keys: { p256dh: "P256", auth: "AUTH" } }; },
    async unsubscribe() { sub = null; window.__desuscrito = true; return true; } });
  if (yaSuscrito) sub = nueva();
  PushManager.prototype.subscribe = async function (o) { window.__opciones = { userVisibleOnly: o.userVisibleOnly, clave: Array.from(o.applicationServerKey) }; sub = nueva(); return sub; };
  PushManager.prototype.getSubscription = async function () { return sub; };
  let perm = permiso || "default";
  Object.defineProperty(Notification, "permission", { get: () => perm, configurable: true });
  Notification.requestPermission = async () => (perm = "granted");
};

async function abrir(browser, opciones = {}) {
  const ctx = await browser.newContext({ timezoneId: "America/Santiago" });
  await ctx.addInitScript(SIMULADO, opciones);
  const page = await ctx.newPage();
  const errores = [];
  page.on("pageerror", (e) => { errores.push(e.message); console.log("pageerror:", e.stack); });
  await page.route("https://falso.supabase.co/**", falso);
  await page.goto(base + "index.html");
  await page.evaluate((s) => { localStorage.setItem("sb-falso-auth-token", JSON.stringify(s)); localStorage.setItem("horus.empresa", "lafken"); }, sesion());
  await page.goto(base + "index.html#/avisos");
  await page.reload();
  await page.waitForSelector("h1:has-text('Avisos')");
  return { ctx, page, errores };
}

(async () => {
  const browser = await chromium.launch();
  let fallo = false;
  const caso = async (n, txt, fn) => {
    F.rpc = []; F.rol = "operario"; F.emp = "lafken";
    try { await fn(); console.log(`OK ${n}: ${txt}`); } catch (e) { fallo = true; console.log(`FALLA ${n}:`, e.message); }
  };

  await caso(1, "el operario de Lafken activa y desactiva los avisos de su celular", async () => {
    const { ctx, page, errores } = await abrir(browser);
    const { VAPID_PUBLICA } = await page.evaluate(() => import("/js/avisos-push.js"));
    const btn = page.locator("#push-panel button");
    await btn.filter({ hasText: /^Activar avisos$/ }).waitFor({ timeout: 10000 });
    await btn.click();
    await btn.filter({ hasText: /^Desactivar avisos$/ }).waitFor({ timeout: 5000 });
    assert.deepStrictEqual(F.rpc, [{ f: "push_suscribir", body: { p_endpoint: "https://push.ejemplo.cl/abc", p_p256dh: "P256", p_auth: "AUTH" } }]);
    assert.deepStrictEqual(await page.evaluate(() => window.__opciones), { userVisibleOnly: true, clave: Array.from(Buffer.from(VAPID_PUBLICA, "base64url")) });
    await btn.click();
    await btn.filter({ hasText: /^Activar avisos$/ }).waitFor({ timeout: 5000 });
    assert.deepStrictEqual(F.rpc[1], { f: "push_desuscribir", body: { p_endpoint: "https://push.ejemplo.cl/abc" } });
    assert.strictEqual(await page.evaluate(() => window.__desuscrito), true);
    assert.deepStrictEqual(errores, []);
    await ctx.close();
  });

  await caso(2, "con el celular ya suscrito lo vuelve a registrar a su nombre, y al salir lo quita", async () => {
    const { ctx, page, errores } = await abrir(browser, { yaSuscrito: true, permiso: "granted" });
    await page.locator("#push-panel button", { hasText: "Desactivar avisos" }).waitFor({ timeout: 10000 });
    assert.deepStrictEqual(F.rpc.map((r) => r.f), ["push_suscribir"]);
    await page.evaluate(() => document.querySelector("#btn-salir").click());
    await page.waitForFunction(() => window.__desuscrito === true, null, { timeout: 5000 });
    assert.deepStrictEqual(F.rpc.map((r) => r.f), ["push_suscribir", "push_desuscribir"]);
    assert.deepStrictEqual(errores, []);
    await ctx.close();
  });

  await caso(3, "el admin y el personal de Omega no ven el panel", async () => {
    for (const [rol, emp] of [["admin", "lafken"], ["operario", "omega"]]) {
      F.rol = rol; F.emp = emp;
      const { ctx, page, errores } = await abrir(browser);
      await page.waitForTimeout(800);
      assert.strictEqual(await page.locator("#push-panel button").count(), 0, `${rol} de ${emp} ve el botón`);
      assert.deepStrictEqual(errores, []);
      await ctx.close();
    }
  });

  await caso(4, "sin soporte explica cómo instalar en iPhone y con permiso bloqueado lo dice", async () => {
    let { ctx, page } = await abrir(browser, { sinPush: true });
    await page.locator("#push-panel", { hasText: "instala Horus en la pantalla de inicio" }).waitFor({ timeout: 10000 });
    await ctx.close();
    ({ ctx, page } = await abrir(browser, { permiso: "denied" }));
    await page.locator("#push-panel", { hasText: "Los avisos están bloqueados" }).waitFor({ timeout: 10000 });
    await ctx.close();
  });

  // chromium-headless-shell no permite notificaciones: se captura showNotification y el toque se simula con un evento armado
  await caso(5, "el service worker arma el aviso y al tocarlo abre Avisos", async () => {
    const ctx = await browser.newContext({ timezoneId: "America/Santiago" });
    const page = await ctx.newPage();
    await page.route("https://falso.supabase.co/**", falso);
    await page.goto(base + "index.html");
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload(); // queda controlada por el SW
    await page.evaluate(() => (location.hash = "#/otra"));
    const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent("serviceworker");
    const n = await sw.evaluate(async () => {
      let visto = null;
      self.registration.showNotification = async (title, o) => { visto = { title, body: o.body, tag: o.tag, url: o.data.url }; };
      self.dispatchEvent(new PushEvent("push", { data: JSON.stringify({ title: "Visitas atrasadas", body: "1 visita atrasada: A", url: "#/avisos", tag: "visitas-atrasadas" }) }));
      await new Promise((r) => setTimeout(r, 200));
      const ev = new Event("notificationclick");
      ev.notification = { data: { url: visto.url }, close() {} };
      ev.waitUntil = () => {};
      self.dispatchEvent(ev);
      return visto;
    });
    assert.deepStrictEqual(n, { title: "Visitas atrasadas", body: "1 visita atrasada: A", tag: "visitas-atrasadas", url: "#/avisos" });
    await page.waitForFunction(() => location.hash === "#/avisos", null, { timeout: 5000 });
    await ctx.close();
  });

  await browser.close();
  process.exit(fallo ? 1 : 0);
})().catch((e) => { console.log("FALLA:", e.message); process.exit(1); });
