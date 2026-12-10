// Horus · servicios guardados en el celular (sin señal) hasta que se puedan enviar.
// Se guardan en IndexedDB con sus fotos, videos y audios; cada paso enviado se anota, así un corte de señal
// a mitad de camino no repite ni pierde nada.
const BD = "horus", TIENDA = "servicios_pendientes";
let bd;
const abrir = () => (bd ||= new Promise((ok, mal) => {
  const r = indexedDB.open(BD, 1);
  r.onupgradeneeded = () => r.result.createObjectStore(TIENDA, { keyPath: "id" });
  r.onsuccess = () => ok(r.result);
  r.onerror = () => { bd = null; mal(r.error); };
}));
async function tx(modo, fn) {
  const db = await abrir();
  return new Promise((ok, mal) => {
    const t = db.transaction(TIENDA, modo), req = fn(t.objectStore(TIENDA));
    t.oncomplete = () => ok(req.result);
    t.onerror = t.onabort = () => mal(t.error || new Error("No se pudo guardar en el celular"));
  });
}

export const pendientes = () => tx("readonly", (s) => s.getAll()).catch(() => []);
export const guardarPendiente = (item) => tx("readwrite", (s) => s.put(item));
export const quitarPendiente = (id) => tx("readwrite", (s) => s.delete(id));

// Que el navegador no borre lo guardado cuando el celular se queda sin espacio (si lo permite)
export const pedirGuardadoPersistente = () => navigator.storage?.persist?.().catch(() => false);
