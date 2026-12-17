// Horus · íconos de línea (mismo estilo que el menú). ico("calendario") devuelve el SVG; los botones los reciben solos por su texto.
export const svg = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;

// Menú: un ícono por módulo (también va junto al título de cada pantalla)
export const ICONOS = {
  "#/equipos": svg('<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/>'),
  "#/inventario": svg('<path d="M3 7l9-4 9 4-9 4-9-4z"/><path d="M3 7v10l9 4 9-4V7"/>'),
  "#/servicios": svg('<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 12l2 2 4-4"/>'),
  "#/sala": svg('<path d="M14 14.8V5a2 2 0 0 0-4 0v9.8a4 4 0 1 0 4 0z"/>'),
  "#/bobinado": svg('<circle cx="12" cy="12" r="8"/><path d="M12 8a4 4 0 1 1-4 4"/>'),
  "#/precios": svg('<path d="M20 13l-7 7-9-9V4h7z"/><circle cx="8.5" cy="8.5" r="1.5"/>'),
  "#/ordenes": svg('<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 8h6M9 12h6M9 16h4"/>'),
  "#/pendientes": svg('<path d="M9 6h11M9 12h11M9 18h11"/><path d="M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2"/>'),
  "#/sanitizacion": svg('<path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/>'),
  "#/admin": svg('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'),
  mas: svg('<circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/>'),
  tema: svg('<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>'),
  nombre: svg('<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>'),
  clave: svg('<circle cx="8" cy="15" r="4"/><path d="M10.8 12.2 20 3M16 7l3 3M18 5l2 2"/>'),
  instalar: svg('<path d="M12 3v12M7 10l5 5 5-5"/><path d="M5 21h14"/>'),
  salir: svg('<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M16 17l5-5-5-5M21 12H9"/>'),
};

const D = {
  mas: '<path d="M12 5v14M5 12h14"/>',
  calendario: '<rect x="3" y="4" width="18" height="17" rx="2"/><path d="M8 2v4M16 2v4M3 10h18"/>',
  planos: '<path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2z"/><path d="M9 4v14M15 6v14"/>',
  descargar: '<path d="M12 3v12M7 10l5 5 5-5"/><path d="M5 21h14"/>',
  subir: '<path d="M12 21V9M7 14l5-5 5 5"/><path d="M5 3h14"/>',
  escanear: '<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M4 12h16"/>',
  editar: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  documento: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h6"/>',
  basura: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-13M9 7V4h6v3"/>',
  check: '<path d="M5 12l5 5 9-10"/>',
  cerrar: '<path d="M6 6l12 12M18 6 6 18"/>',
  imprimir: '<path d="M7 9V3h10v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M7 14h10v7H7z"/>',
  enlace: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  ojo: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  play: '<path d="M8 5v14l11-7z"/>',
  bandera: '<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>',
  enviar: '<path d="M22 2 11 13M22 2l-7 20-4-9-9-4z"/>',
  persona: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  personas: '<circle cx="9" cy="8" r="3.5"/><path d="M2 20a7 7 0 0 1 14 0M16 4.5a3.5 3.5 0 0 1 0 7M18 13.5a7 7 0 0 1 4 6.5"/>',
  ubicacion: '<path d="M12 21s-7-6.3-7-12a7 7 0 0 1 14 0c0 5.7-7 12-7 12z"/><circle cx="12" cy="9" r="2.5"/>',
  cliente: '<rect x="4" y="3" width="16" height="18" rx="1"/><path d="M9 7h2M13 7h2M9 11h2M13 11h2M9 15h2M13 15h2"/>',
  reloj: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  nota: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  microfono: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
  buscar: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
  volver: '<path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>',
  salir: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M16 17l5-5-5-5M21 12H9"/>',
  llave: '<circle cx="8" cy="15" r="4"/><path d="M10.8 12.2 20 3M16 7l3 3M18 5l2 2"/>',
  menos: '<path d="M5 12h14"/>',
  comentario: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><path d="M8 9h8M8 13h5"/>',
  telefono: '<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z"/>',
  recargar: '<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>',
  rayo: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',
  motor: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/>',
  caja: '<path d="M3 7l9-4 9 4-9 4-9-4z"/><path d="M3 7v10l9 4 9-4V7"/>',
};
export const ico = (n) => svg(D[n]);

// Ícono de cada botón según su texto (el primero que calce)
const REGLAS = [
  [/^\+/, "mas"], [/^[−-] /, "menos"],
  [/^(Exportar|Descargar)/, "descargar"], [/^(Cargar|Subir)/, "subir"],
  [/calendario/i, "calendario"], [/^Planos/, "planos"], [/^Escanear/, "escanear"],
  [/^(Editar|Renombrar)/, "editar"], [/PDF/, "documento"], [/^Imprimir/, "imprimir"], [/^Copiar enlace/, "enlace"],
  [/^Solicitar elim/, "bandera"], [/^(Eliminar|Dar de baja|Descartar|Quitar)/, "basura"],
  [/^(Cancelar|Cerrar|Rechazar)$/, "cerrar"], [/^(Guardar|Crear|Agregar|Verificar|Terminar|Marcar como terminado)/, "check"],
  [/^Iniciar/, "play"], [/^(Enviar|Pasar a)/, "enviar"], [/^(Ver|Mostrar|Ocultar|Revisar)/, "ojo"],
  [/^(Grabar|Detener grabación)/, "microfono"], [/^Buscar/, "buscar"], [/^(Devolver|Registrar retorno)/, "volver"],
  [/^Registrar salida/, "salir"], [/^Clave/, "llave"], [/^Contacto/, "telefono"], [/^(Reintentar|Reactivar)/, "recargar"],
  [/^Limpiar/, "cerrar"],
];
function decorar(b) {
  if (b.querySelector("svg, img") || b.closest("nav, .nav-hoja, .combo")) return;
  const t = b.textContent.trim(), r = t && REGLAS.find(([re]) => re.test(t));
  if (!r) return;
  // "+ Nuevo servicio": el ícono reemplaza al "+" escrito
  const nodo = [...b.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim());
  if (nodo && /^\s*[+−]\s/.test(nodo.textContent)) nodo.textContent = nodo.textContent.replace(/^\s*[+−]\s+/, "");
  b.insertAdjacentHTML("afterbegin", ico(r[1]));
}
// Título de la pantalla: el ícono de su módulo (#/servicios/calendario → el de servicios)
function titulo(h) {
  const ruta = Object.keys(ICONOS).find((k) => k.startsWith("#/") && (location.hash === k || location.hash.startsWith(k + "/")));
  const icono = /\/calendario/.test(location.hash) ? ico("calendario") : ICONOS[ruta];
  if (icono) { h.insertAdjacentHTML("afterbegin", icono); h.classList.add("con-ico"); }
}
// Íconos en todo lo que se pinte (pantallas, listas, diálogos), sin tocar cada módulo
export function iconosAutomaticos() {
  let pendiente = false;
  const pasar = () => {
    pendiente = false;
    document.querySelectorAll("button, a.btn, label.btn").forEach(decorar); // sin marca: si cambia el texto ("Ver" → "Ocultar"), vuelve a ponerlo
    document.querySelectorAll("#vista h1:not(.con-ico)").forEach(titulo);
  };
  new MutationObserver(() => { if (!pendiente) { pendiente = true; requestAnimationFrame(pasar); } })
    .observe(document.body, { childList: true, subtree: true });
  pasar();
}
// Dato de una tarjeta con su ícono chico: conIcono("calendario", "14 dic 2026")
export const conIcono = (n, html) => `<span class="dato">${ico(n)}<span>${html}</span></span>`;
