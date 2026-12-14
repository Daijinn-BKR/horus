// Horus · Avisos push: a las 9:00 de Chile avisa al celular de jefes y operarios las visitas atrasadas de su empresa.
// La llama pg_cron a las 12:00 y 13:00 UTC con el encabezado x-clave (ver README, "Avisos en el celular").
// Secrets: AVISOS_CLAVE, VAPID_PUBLICA, VAPID_PRIVADA, VAPID_SUBJECT. Body {"forzar": true} envía aunque no sean las 9.
import webpush from "npm:web-push@3.6.7";
import { esLaHora, textoAviso, type Atrasada } from "./avisos.ts";

const env = (k: string) => (Deno.env.get(k) ?? "").trim();

async function db(ruta: string, init: RequestInit = {}) {
  const k = env("SUPABASE_SERVICE_ROLE_KEY");
  const r = await fetch(`${env("SUPABASE_URL")}/rest/v1/${ruta}`, {
    ...init, headers: { apikey: k, Authorization: `Bearer ${k}`, "Content-Type": "application/json" },
  });
  const txt = await r.text();
  if (!r.ok) throw new Error(`DB ${ruta.split("?")[0]}: ${r.status} ${txt}`);
  return txt ? JSON.parse(txt) : null;
}

type Destino = { empresa_id: string; endpoint: string; p256dh: string; auth: string };

Deno.serve(async (req) => {
  const clave = env("AVISOS_CLAVE");
  if (!clave || req.headers.get("x-clave") !== clave) return new Response("No autorizado", { status: 401 });
  let forzar = false;
  try { forzar = (await req.json())?.forzar === true; } catch { /* sin cuerpo */ }
  if (!forzar && !esLaHora(new Date())) return Response.json({ ok: true, omitido: "no son las 9 en Chile" });
  try {
    const rpc = (f: string) => db(`rpc/${f}`, { method: "POST", body: "{}" });
    const [atrasadas, destinos]: [(Atrasada & { empresa_id: string })[], Destino[]] = await Promise.all([rpc("push_atrasadas"), rpc("push_destinos")]);
    const vapidDetails = { subject: env("VAPID_SUBJECT"), publicKey: env("VAPID_PUBLICA"), privateKey: env("VAPID_PRIVADA") };
    const resumen = [];
    for (const empresa of [...new Set(atrasadas.map((a) => a.empresa_id))]) {
      const filas = atrasadas.filter((a) => a.empresa_id === empresa);
      const aviso = JSON.stringify(textoAviso(filas));
      const r = { empresa, atrasadas: filas.length, enviados: 0, borrados: 0, fallidos: 0 };
      await Promise.all(destinos.filter((d) => d.empresa_id === empresa).map(async (d) => {
        try {
          const det = webpush.generateRequestDetails({ endpoint: d.endpoint, keys: { p256dh: d.p256dh, auth: d.auth } }, aviso,
            { vapidDetails, TTL: 12 * 3600 });
          const headers = Object.fromEntries(Object.entries(det.headers).map(([k, v]) => [k, String(v)]));
          const res = await fetch(det.endpoint, { method: "POST", headers, body: det.body });
          await res.body?.cancel();
          if (res.status === 404 || res.status === 410) { // el celular ya no está suscrito
            await db(`push_suscripciones?endpoint=eq.${encodeURIComponent(d.endpoint)}`, { method: "DELETE" });
            r.borrados++;
          } else if (res.ok) r.enviados++;
          else r.fallidos++;
        } catch { r.fallidos++; }
      }));
      resumen.push(r);
    }
    return Response.json({ ok: true, resumen });
  } catch (e) {
    return Response.json({ ok: false, error: String(e) }, { status: 500 });
  }
});
