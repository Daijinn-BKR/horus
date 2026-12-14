// Avisos push: la Edge Function corre en el runtime de Supabase (Docker) contra un Supabase y un servicio push falsos.
// Comprueba la clave, el envío cifrado (se descifra aquí como lo haría el celular) y que se borren las suscripciones vencidas.
const assert = require("assert");
const crypto = require("crypto");
const http = require("http");
const path = require("path");
const { execFileSync } = require("child_process");

const PUERTO = 8799, PUERTO_FN = 9124, NOMBRE = "horus-pruebas-edge";
const IMAGEN = "public.ecr.aws/supabase/edge-runtime:v1.79.3";
const b64u = (b) => Buffer.from(b).toString("base64url");
const CLAVE = "clave-de-prueba", SERVICIO = "servicio-falso";

// Claves VAPID y de dos "celulares" (como las que genera el navegador)
const vapid = crypto.createECDH("prime256v1"); vapid.generateKeys();
const celular = () => { const e = crypto.createECDH("prime256v1"); e.generateKeys(); return { ecdh: e, auth: crypto.randomBytes(16) }; };
const CEL = { a: celular(), b: celular(), otra: celular() };
const ENDPOINT = (k) => `http://localhost:${PUERTO}/push/${k}`;
const destino = (empresa_id, k) => ({ empresa_id, endpoint: ENDPOINT(k), p256dh: b64u(CEL[k].ecdh.getPublicKey()), auth: b64u(CEL[k].auth) });

const R = { push: [], borrados: [], apikeys: new Set() };
const ATRASADAS = [
  { empresa_id: "lafken", cliente: "CLIENTE A", proxima: "2026-11-01" },
  { empresa_id: "lafken", cliente: "CLIENTE B", proxima: "2026-11-15" },
  { empresa_id: "lafken", cliente: "CLIENTE A", proxima: "2026-12-01" },
];
const DESTINOS = [destino("lafken", "a"), destino("lafken", "b"), destino("otra", "otra")];

// Descifra aes128gcm (RFC 8188 + RFC 8291) con la clave privada del celular
function descifrar(cuerpo, { ecdh, auth }) {
  const salt = cuerpo.subarray(0, 16), idlen = cuerpo[20], clavePub = cuerpo.subarray(21, 21 + idlen), datos = cuerpo.subarray(21 + idlen);
  const secreto = ecdh.computeSecret(clavePub);
  const info = Buffer.concat([Buffer.from("WebPush: info\0"), ecdh.getPublicKey(), clavePub]);
  const ikm = Buffer.from(crypto.hkdfSync("sha256", secreto, auth, info, 32));
  const cek = Buffer.from(crypto.hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
  const nonce = Buffer.from(crypto.hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
  const d = crypto.createDecipheriv("aes-128-gcm", cek, nonce);
  d.setAuthTag(datos.subarray(-16));
  const plano = Buffer.concat([d.update(datos.subarray(0, -16)), d.final()]);
  return JSON.parse(plano.subarray(0, plano.lastIndexOf(2)).toString());
}

const servidor = http.createServer((req, res) => {
  const partes = [];
  req.on("data", (c) => partes.push(c));
  req.on("end", () => {
    const url = new URL(req.url, "http://x"), cuerpo = Buffer.concat(partes);
    const json = (o, status = 200) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
    if (url.pathname.startsWith("/rest/v1/")) R.apikeys.add(req.headers.apikey);
    if (url.pathname === "/rest/v1/rpc/push_atrasadas") return json(ATRASADAS);
    if (url.pathname === "/rest/v1/rpc/push_destinos") return json(DESTINOS);
    if (url.pathname === "/rest/v1/push_suscripciones" && req.method === "DELETE") {
      R.borrados.push(url.searchParams.get("endpoint")); res.writeHead(204); return res.end();
    }
    const m = url.pathname.match(/^\/push\/(\w+)$/);
    if (m) { R.push.push({ k: m[1], headers: req.headers, cuerpo }); res.writeHead(m[1] === "b" ? 410 : 201); return res.end(); }
    json({ error: "no encontrado" }, 404);
  });
});

const llamar = (cuerpo, headers = {}) => fetch(`http://localhost:${PUERTO_FN}/`, { method: "POST", body: cuerpo, headers: { "content-type": "application/json", ...headers } });
const docker = (...a) => execFileSync("docker", a, { stdio: ["ignore", "pipe", "pipe"] }).toString();

(async () => {
  let fallo = false;
  await new Promise((ok) => servidor.listen(PUERTO, "127.0.0.1", ok));
  try { docker("rm", "-f", NOMBRE); } catch { /* no había */ }
  try {
    // Red del equipo: la función y los falsos se hablan por localhost (sin depender del firewall)
    docker("run", "-d", "--rm", "--name", NOMBRE, "--network", "host",
      "-e", `SUPABASE_URL=http://localhost:${PUERTO}`, "-e", `SUPABASE_SERVICE_ROLE_KEY=${SERVICIO}`,
      "-e", `AVISOS_CLAVE=${CLAVE}`, "-e", `VAPID_PUBLICA=${b64u(vapid.getPublicKey())}`, "-e", `VAPID_PRIVADA=${b64u(vapid.getPrivateKey())}`,
      "-e", "VAPID_SUBJECT=mailto:pruebas@example.com",
      "-v", `${path.join(__dirname, "../supabase/functions/avisos-push")}:/home/deno/functions/main`, IMAGEN, "start", "--main-service", "/home/deno/functions/main", "--port", String(PUERTO_FN));
    // Espera a que la función responda (la primera vez descarga web-push)
    for (let i = 0; ; i++) {
      try { const r = await llamar("{}"); if (r.status === 401) break; } catch { /* todavía no */ }
      if (i > 90) throw new Error("la función no partió: " + docker("logs", NOMBRE).slice(-800));
      await new Promise((r) => setTimeout(r, 1000));
    }

    const caso = async (n, txt, fn) => { try { await fn(); console.log(`OK ${n}: ${txt}`); } catch (e) { fallo = true; console.log(`FALLA ${n}:`, e.message); } };
    await caso(1, "sin la clave responde 401 y no envía nada", async () => {
      assert.strictEqual((await llamar('{"forzar":true}', { "x-clave": "otra" })).status, 401);
      assert.strictEqual((await llamar('{"forzar":true}')).status, 401);
      assert.strictEqual(R.push.length, 0);
    });
    await caso(2, "con la clave envía el aviso cifrado al personal y borra la suscripción vencida", async () => {
      const r = await llamar('{"forzar":true}', { "x-clave": CLAVE });
      const j = await r.json();
      assert.strictEqual(r.status, 200, JSON.stringify(j));
      assert.deepStrictEqual(j.resumen, [{ empresa: "lafken", atrasadas: 3, enviados: 1, borrados: 1, fallidos: 0 }]);
      assert.deepStrictEqual(R.push.map((p) => p.k).sort(), ["a", "b"]); // "otra" no tiene atrasadas
      assert.deepStrictEqual([...R.apikeys], [SERVICIO]);
      const a = R.push.find((p) => p.k === "a");
      assert.strictEqual(a.headers["content-encoding"], "aes128gcm");
      assert.match(a.headers.authorization, new RegExp(`^vapid t=.+, k=${b64u(vapid.getPublicKey())}$`));
      assert(Number(a.headers.ttl) > 0, "sin TTL");
      assert.deepStrictEqual(descifrar(a.cuerpo, CEL.a),
        { title: "Visitas atrasadas", body: "3 visitas atrasadas: CLIENTE A y CLIENTE B", url: "#/avisos", tag: "visitas-atrasadas" });
      assert.deepStrictEqual(R.borrados, [`eq.${ENDPOINT("b")}`]);
    });
  } catch (e) { fallo = true; console.log("FALLA:", e.message); }
  try { docker("rm", "-f", NOMBRE); } catch { /* ya no está */ }
  servidor.close();
  process.exit(fallo ? 1 : 0);
})();
