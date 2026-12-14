// Horus · Avisos en el celular: el personal de las empresas con Servicios activa aquí los avisos push de visitas atrasadas.
// Los envía la Edge Function avisos-push a las 9:00 (ver README, "Avisos en el celular"); el SW los muestra.
import { sb, H, $, aviso, msgError } from "./nucleo.js";

// Clave pública VAPID (la privada está solo en los secrets de la función)
export const VAPID_PUBLICA = "BOSq4QVc6uYSv3sR0SOUTOhBHhmcZk-ejfAJUXqkgiXbBJt2SBhaF2dlwKIbyvslYxwlu6Iuj8G9QTuumoHzr8w";

// Jefes y operarios de una empresa con Servicios (a quienes les llega el aviso)
export const puedeRecibir = () => ["jefe", "operario"].includes(H.perfil?.rol)
  && !!H.empresas?.find((e) => e.id === H.perfil?.empresa_id)?.modulos?.includes("servicios");
// En bytes: así la acepta también Safari (iPhone)
const claveBytes = () => Uint8Array.from(atob(VAPID_PUBLICA.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const hayPush = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

export const panelPushHTML = () => (puedeRecibir() ? `<div class="panel" id="push-panel"><h2>Avisos en este celular</h2>
  <p class="muted small">Todos los días a las 9:00 te llega un aviso si hay visitas atrasadas.</p><div class="push-estado"></div></div>` : "");

const suscripcion = async () => (await navigator.serviceWorker.ready).pushManager.getSubscription();
const registrar = (s) => {
  const j = s.toJSON();
  return sb.rpc("push_suscribir", { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth });
};

export async function activarPanelPush(raiz = document) {
  const caja = $("#push-panel .push-estado", raiz);
  if (!caja) return;
  if (!hayPush()) {
    caja.innerHTML = `<p class="small">Para recibir avisos en iPhone, instala Horus en la pantalla de inicio (Compartir → Agregar a inicio).</p>`;
    return;
  }
  if (Notification.permission === "denied") {
    caja.innerHTML = `<p class="small">Los avisos están bloqueados en este navegador. Actívalos en los ajustes del sitio.</p>`;
    return;
  }
  let s = await suscripcion();
  if (s) await registrar(s); // por si el celular era de otra persona: queda a nombre de quien entró
  const pintar = () => {
    caja.innerHTML = `<button type="button" class="${s ? "" : "primary"}">${s ? "Desactivar avisos" : "Activar avisos"}</button>`;
    $("button", caja).onclick = alTocar;
  };
  const alTocar = async (ev) => {
    ev.currentTarget.disabled = true;
    try {
      if (s) {
        const { error } = await sb.rpc("push_desuscribir", { p_endpoint: s.endpoint });
        if (error) throw error;
        await s.unsubscribe();
        s = null;
        aviso("Avisos desactivados en este celular.");
      } else {
        if ((await Notification.requestPermission()) !== "granted") return activarPanelPush(raiz);
        const nueva = await (await navigator.serviceWorker.ready).pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: claveBytes() });
        const { error } = await registrar(nueva);
        if (error) { await nueva.unsubscribe(); throw error; }
        s = nueva;
        aviso("Listo: te avisaremos de las visitas atrasadas.");
      }
    } catch (e) { aviso(msgError(e), true); }
    pintar();
  };
  pintar();
}

// Al cerrar sesión, este celular deja de recibir avisos (sin señal no espera más de 3 s)
export async function quitarPushAlSalir() {
  if (!hayPush()) return;
  const quitar = (async () => {
    const s = await suscripcion();
    if (!s) return;
    await sb.rpc("push_desuscribir", { p_endpoint: s.endpoint });
    await s.unsubscribe();
  })().catch(() => {});
  await Promise.race([quitar, new Promise((r) => setTimeout(r, 3000))]);
}
