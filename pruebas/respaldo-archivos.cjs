// Respaldo de archivos (supabase/archivos.py): bajar todo lo de Storage con la clave secreta, fallar si algo no llega
// completo y volver a subirlo al restaurar. Usa un Storage falso local.
const http = require("http");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");
const assert = require("assert");

const CLAVE = "sb_secret_prueba";
const SCRIPT = path.join(__dirname, "..", "supabase", "archivos.py");
const ARCH = {
  "equipos/omega/E-12/foto 1 ñandú.jpg": Buffer.from("jpg-1"),
  "equipos/omega/E-12/video.mp4": Buffer.alloc(200000, 7),
  "servicios/lafken/clientes/c1/plano.pdf": Buffer.from("%PDF-1.4 plano"),
};
const pedidos = [], subidos = {};
let roto = null; // "falta" | "corto"

const server = http.createServer((req, res) => {
  const ruta = decodeURIComponent(new URL(req.url, "http://x").pathname.replace(/^\/storage\/v1\/object\//, ""));
  pedidos.push({ metodo: req.method, ruta, apikey: req.headers.apikey, auth: req.headers.authorization });
  if (req.headers.apikey !== CLAVE) { res.writeHead(401); return res.end(); }
  if (req.method === "GET") {
    if (roto === "falta" && ruta.endsWith("video.mp4")) { res.writeHead(404); return res.end("{}"); }
    const b = ARCH[ruta];
    if (!b) { res.writeHead(404); return res.end("{}"); }
    res.writeHead(200);
    return res.end(roto === "corto" && ruta.endsWith("video.mp4") ? b.subarray(0, 10) : b);
  }
  if (req.method === "POST") {
    const partes = [];
    req.on("data", (c) => partes.push(c));
    req.on("end", async () => { subidos[ruta] = { cuerpo: Buffer.concat(partes), tipo: req.headers["content-type"], upsert: req.headers["x-upsert"] }; res.writeHead(200); res.end("{}"); });
    return;
  }
  res.writeHead(405); res.end();
});

const carpeta = (filas) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "horus-arch-"));
  fs.writeFileSync(path.join(d, "archivos.tsv"), filas.map((f) => f.join("\t")).join("\n") + "\n");
  return d;
};
const lista = () => Object.entries(ARCH).map(([k, b]) => {
  const [bucket, ...resto] = k.split("/");
  return [bucket, resto.join("/"), b.length, k.endsWith(".pdf") ? "application/pdf" : k.endsWith(".mp4") ? "video/mp4" : "image/jpeg"];
});
// Asíncrono: el Storage falso corre en este mismo proceso y tiene que poder contestar
const correr = (modo, d, port) => new Promise((ok) => {
  const h = spawn("python3", [SCRIPT, modo, d], { env: { ...process.env, SUPABASE_URL: `http://127.0.0.1:${port}`, SUPABASE_SECRET_KEY: CLAVE } });
  let stdout = "", stderr = "";
  h.stdout.on("data", (c) => (stdout += c)); h.stderr.on("data", (c) => (stderr += c));
  h.on("close", (status) => ok({ status, stdout, stderr }));
});

server.listen(0, "127.0.0.1", async () => {
  const port = server.address().port;
  let fallo = false;
  const caso = async (n, txt, fn) => { try { await fn(); console.log(`OK ${n}: ${txt}`); } catch (e) { fallo = true; console.log(`FALLA ${n}:`, e.message); } };

  await caso(1, "baja todos los archivos (nombres con espacios y ñ) con la clave secreta", async () => {
    const d = carpeta(lista()), r = await correr("bajar", d, port);
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    for (const [k, b] of Object.entries(ARCH)) assert(fs.readFileSync(path.join(d, "archivos", k)).equals(b), "distinto: " + k);
    assert(pedidos.every((p) => p.apikey === CLAVE && p.auth === `Bearer ${CLAVE}`));
    assert.match(r.stdout, /3 archivos/);
  });

  await caso(2, "si falta un archivo, el respaldo falla", async () => {
    roto = "falta";
    const r = await correr("bajar", carpeta(lista()), port);
    roto = null;
    assert.notStrictEqual(r.status, 0);
    assert.match(r.stdout + r.stderr, /video\.mp4/);
  });

  await caso(3, "si un archivo llega incompleto, el respaldo falla", async () => {
    roto = "corto";
    const r = await correr("bajar", carpeta(lista()), port);
    roto = null;
    assert.notStrictEqual(r.status, 0);
    assert.match(r.stdout + r.stderr, /video\.mp4/);
  });

  await caso(4, "un nombre que intenta salir de la carpeta se rechaza", async () => {
    const d = carpeta([["equipos", "../../fuera.txt", 3, "text/plain"]]), r = await correr("bajar", d, port);
    assert.notStrictEqual(r.status, 0);
    assert.match(r.stderr, /fuera de la carpeta/);
    assert(!pedidos.some((p) => p.ruta.includes("fuera.txt")), "lo pidió a Supabase");
    assert(!fs.existsSync(path.join(d, "..", "fuera.txt")));
  });

  await caso(5, "al restaurar sube cada archivo a su bucket, con su tipo, reemplazando si ya está", async () => {
    const d = carpeta(lista());
    assert.strictEqual((await correr("bajar", d, port)).status, 0);
    const r = await correr("subir", d, port);
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    for (const [k, b] of Object.entries(ARCH)) {
      assert(subidos[k], "no subió " + k);
      assert(subidos[k].cuerpo.equals(b), "subió distinto " + k);
      assert.strictEqual(subidos[k].upsert, "true");
    }
    assert.strictEqual(subidos["servicios/lafken/clientes/c1/plano.pdf"].tipo, "application/pdf");
  });

  server.close();
  process.exit(fallo ? 1 : 0);
});
