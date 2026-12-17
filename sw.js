// Service worker: permite instalar Horus como app (celular y Windows) y abrirla sin señal.
// Los datos (Supabase) nunca se guardan aquí: siempre se piden en línea.
const CACHE = "horus-v62";
// La librería de Supabase viene de un CDN y sin ella Horus no abre. La versión está fija en la URL, así que no cambia.
const SUPABASE_JS = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.119.0/dist/umd/supabase.min.js";
const BASE = [
  "./", "index.html", "css/horus.css", "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png",
  "icons/emblema.png", "icons/favicon.png", "icons/omega.png", "icons/lafken.png",
  "js/config.js", "js/app.js", "js/nucleo.js", "js/publico.js", "js/equipos.js", "js/inventario.js",
  "js/servicios.js", "js/sala.js", "js/admin.js",
  "js/bobinado.js", "js/precios.js", "js/excel.js", "js/ordenes.js", "js/pendientes.js", "js/sanitizacion.js", "js/medios.js", "js/facturas.js", "js/calendario.js", "js/tema.js", "js/cola.js", "js/informe.js", "js/resumen.js", "js/resumen-cuentas.js", "js/produccion.js", "js/solicitudes.js", "js/avisos-push.js", "js/planos.js", "js/iconos.js",
  SUPABASE_JS,
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(BASE)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Avisos push (visitas atrasadas, Edge Function avisos-push): se muestran y al tocarlos abren Horus en esa página
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { /* aviso sin datos */ }
  e.waitUntil(self.registration.showNotification(d.title || "Horus", {
    body: d.body || "", tag: d.tag || "horus", icon: "icons/icon-192.png", badge: "icons/favicon.png", data: { url: d.url || "#/avisos" },
  }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || "#/avisos", self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((l) => {
    const w = l.find((c) => c.url.startsWith(self.registration.scope));
    if (!w) return self.clients.openWindow(url);
    return w.navigate(url).then((n) => (n || w).focus()).catch(() => self.clients.openWindow(url));
  }));
});

// Primero la red (siempre la versión más nueva); si no hay conexión, la copia guardada.
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (req.url === SUPABASE_JS) {
    e.respondWith(caches.match(req).then((m) => m || fetch(req)));
    return;
  }
  if (url.origin !== location.origin) return; // Supabase, otros CDN, QR: directo a internet
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copia = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copia));
        }
        return res;
      })
      .catch(() => caches.match(req).then((m) => m || caches.match("index.html")))
  );
});
