// Horus · Trae el nivel del estanque desde la nube de Tuya (sensor ME201W) y lo guarda con registrar_nivel().
// La llama pg_cron cada 5 min (ver README). Secrets: TUYA_ACCESS_ID, TUYA_ACCESS_SECRET, TUYA_DEVICE_ID, TUYA_REGION.
const DISPOSITIVO = "estanque-01";
const MIN_SEG_ENTRE_LECTURAS = 120; // la URL es pública: así nadie puede gastar la cuota de Tuya llamándola seguido

const env = (k: string) => (Deno.env.get(k) ?? "").trim();
const HOSTS: Record<string, string> = {
  us: "openapi.tuyaus.com", "us-e": "openapi-ueaz.tuyaus.com", eu: "openapi.tuyaeu.com",
  "eu-w": "openapi-weaz.tuyaeu.com", cn: "openapi.tuyacn.com", in: "openapi.tuyain.com",
};
const enc = new TextEncoder();
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const SHA256_VACIO = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

async function tuya(path: string, token = "") {
  const id = env("TUYA_ACCESS_ID"), t = Date.now().toString();
  const key = await crypto.subtle.importKey("raw", enc.encode(env("TUYA_ACCESS_SECRET")), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const firma = hex(await crypto.subtle.sign("HMAC", key, enc.encode(`${id}${token}${t}GET\n${SHA256_VACIO}\n\n${path}`))).toUpperCase();
  const r = await fetch(`https://${HOSTS[env("TUYA_REGION").toLowerCase()] ?? HOSTS.us}${path}`, {
    headers: { client_id: id, sign: firma, t, sign_method: "HMAC-SHA256", ...(token ? { access_token: token } : {}) },
  });
  const j = await r.json();
  if (!j.success) throw new Error(`Tuya ${path.split("?")[0]}: ${j.code} ${j.msg}`);
  return j.result;
}

async function db(ruta: string, init: RequestInit = {}) {
  const k = env("SUPABASE_SERVICE_ROLE_KEY");
  const r = await fetch(`${env("SUPABASE_URL")}/rest/v1/${ruta}`, {
    ...init, headers: { apikey: k, Authorization: `Bearer ${k}`, "Content-Type": "application/json" },
  });
  if (!r.ok) throw new Error(`DB ${ruta}: ${r.status} ${await r.text()}`);
  return r.json();
}

Deno.serve(async () => {
  try {
    const [d] = await db(`dispositivos?id=eq.${DISPOSITIVO}&select=ultima_lectura`);
    if (d?.ultima_lectura && Date.now() - Date.parse(d.ultima_lectura) < MIN_SEG_ENTRE_LECTURAS * 1000)
      return Response.json({ ok: true, omitido: "lectura reciente" });

    const { access_token } = await tuya("/v1.0/token?grant_type=1");
    const dev = await tuya(`/v1.0/devices/${env("TUYA_DEVICE_ID")}`, access_token);
    // Sensor sin conexión: no se guarda nada, así Horus lo muestra "Desconectado" al pasar offline_seg.
    if (!dev.online) return Response.json({ ok: true, omitido: "sensor desconectado" });

    const s = Object.fromEntries(dev.status.map((x: { code: string; value: unknown }) => [x.code, x.value]));
    const datos = {
      nivel_m: s.liquid_depth / 100, // scale 2 (specifications de Tuya)
      nivel_pct: s.liquid_level_percent,
      nivel_estado: s.liquid_state,
      bateria: s.battery_percentage,
    };
    await db("rpc/registrar_nivel", { method: "POST", body: JSON.stringify({ p_dispositivo: DISPOSITIVO, p_datos: datos }) });
    return Response.json({ ok: true, datos });
  } catch (e) {
    console.error(e);
    return Response.json({ ok: false, error: String(e) }, { status: 500 });
  }
});
