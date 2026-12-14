// Horus · arranque, sesión, navegación y rutas
import {
  sb, H, configurado, MODULOS, nombreRol, $, esc, modulosVisibles, moduloActivo,
  esAdmin, esStaff, esJefe, esCliente, limpiarVista, cerrarLector, sinAcceso, olvidarClientes, aviso, msgError,
  esErrorDeRed, guardarCopia, leerCopia, borrarCopias, siHaySenal,
} from "./nucleo.js";
import { quitarPushAlSalir } from "./avisos-push.js";
import { pendientes as colaPendientes } from "./cola.js";
import * as equipos from "./equipos.js";
import * as inventario from "./inventario.js";
import * as servicios from "./servicios.js";
import * as sala from "./sala.js";
import * as bobinado from "./bobinado.js";
import * as precios from "./precios.js";
import * as excel from "./excel.js";
import * as ordenes from "./ordenes.js";
import * as pendientes from "./pendientes.js";
import * as sanitizacion from "./sanitizacion.js";
import * as calendario from "./calendario.js";
import * as admin from "./admin.js";
import * as resumen from "./resumen.js";
import * as produccion from "./produccion.js";
import * as solicitudes from "./solicitudes.js";
import { renderPublico } from "./publico.js";
import { subirMedios } from "./medios.js";

// ---------- Rutas ----------
// modulo: requiere ese módulo activo · acceso: "staff" | "jefe" | "admin" (por defecto: cualquier usuario con módulo)
const RUTAS = [
  ...equipos.rutas, ...inventario.rutas, ...calendario.rutas, ...servicios.rutas, ...sala.rutas, ...bobinado.rutas, ...precios.rutas, ...ordenes.rutas, ...pendientes.rutas, ...sanitizacion.rutas, ...excel.rutas, ...admin.rutas, ...resumen.rutas, ...produccion.rutas, ...solicitudes.rutas,
];

function mostrarPantalla(cual) {
  for (const id of ["pantalla-login", "pantalla-publica", "pantalla-mensaje", "app"]) $("#" + id).hidden = id !== cual;
}
function mensaje(html) {
  $("#mensaje").innerHTML = html;
  mostrarPantalla("pantalla-mensaje");
}

async function router() {
  limpiarVista();
  await cerrarLector();
  let h = location.hash || "#/";

  // Compatibilidad con los QR antiguos de Control Equipos (#equipo=ID)
  const viejo = h.match(/^#(?:equipo|row)=([^&]+)/);
  if (viejo) { location.replace("#/e/" + viejo[1]); return; }

  // Enlace público de un equipo (QR)
  const pub = h.match(/^#\/e\/([^/?#]+)/);
  if (pub) {
    const id = decodeURIComponent(pub[1]);
    if (!H.usuario) { mostrarPantalla("pantalla-publica"); return renderPublico(id); }
    if (!H.perfil) return;
    // Operario de una empresa sin módulo Equipos (ej. Lafken): ve la ficha limitada, como un visitante
    if (esStaff() && !esAdmin() && !moduloActivo("equipos")) {
      mostrarPantalla("app"); pintarNav();
      return renderPublico(id, $("#vista"));
    }
    if (esStaff()) {
      // El admin puede escanear un equipo de la otra empresa: se cambia a esa empresa primero
      if (esAdmin()) {
        const { data } = await sb.from("equipos").select("empresa_id").eq("id", id).maybeSingle();
        if (data) cambiarEmpresa(data.empresa_id);
      }
      location.replace("#/equipos/" + encodeURIComponent(id));
      return;
    }
    if (esCliente()) { location.replace("#/equipos/" + encodeURIComponent(id)); return; }
  }

  if (!H.usuario) {
    if (h !== "#/login" && h !== "#/") sessionStorage.setItem("horus.destino", h);
    mostrarPantalla("pantalla-login");
    $("#login-correo").focus();
    return;
  }
  if (!H.perfil) return; // aún cargando el perfil
  if (H.perfil.debe_cambiar_clave) return pantallaClave(true);

  mostrarPantalla("app");
  pintarNav();

  if (h === "#/" || h === "#/login" || h === "#") {
    const destino = sessionStorage.getItem("horus.destino");
    sessionStorage.removeItem("horus.destino");
    const primero = modulosVisibles()[0];
    location.replace(destino || (primero ? MODULOS[primero].ruta : esAdmin() ? "#/admin" : "#/sin-modulos"));
    return;
  }
  if (h === "#/sin-modulos") return sinAcceso("No tienes módulos habilitados. Pide al administrador que revise tu cuenta.");

  for (const r of RUTAS) {
    const m = h.match(r.patron);
    if (!m) continue;
    if (r.acceso === "admin" && !esAdmin()) return sinAcceso();
    if (r.acceso === "staff" && !esStaff()) return sinAcceso();
    if (r.acceso === "jefe" && !esJefe()) return sinAcceso(`Esta sección es solo para el ${nombreRol("jefe", H.empresa?.id).toLowerCase()} y los administradores.`);
    if (r.acceso === "cliente" && !esCliente()) return sinAcceso();
    if (r.modulo && !moduloActivo(r.modulo)) {
      const M = MODULOS[r.modulo];
      if (esStaff() && M.permiso && (H.empresa?.modulos || []).includes(r.modulo)) {
        return sinAcceso(`No tienes permiso para ${M.titulo}. Pídeselo al administrador.`);
      }
      return sinAcceso(esCliente()
        ? `No tienes habilitado el módulo ${MODULOS[r.modulo].titulo}.`
        : `El módulo ${MODULOS[r.modulo].titulo} no está habilitado para ${H.empresa?.nombre}.`);
    }
    return r.render(...m.slice(1).map(decodeURIComponent));
  }
  sinAcceso("Esta página no existe.");
}
window.addEventListener("hashchange", router);

// ---------- Navegación ----------
// Íconos del menú (se ven en el celular, en la barra de abajo)
const svg = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const ICONOS = {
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
const icono = (ruta) => ICONOS[ruta] || ICONOS["#/pendientes"];

function pintarNav() {
  const h = location.hash;
  const links = modulosVisibles().map((m) => [MODULOS[m].ruta, MODULOS[m].titulo]);
  if (esAdmin()) links.push(["#/admin", "Administración"]);
  // En el computador se ven todos; en el celular, los 3 primeros abajo y el resto en "Más"
  const enlace = ([ruta, t], i, clase = "") => {
    const on = h === ruta || h.startsWith(ruta + "/") || (ruta === "#/equipos" && h === "#/escanear");
    return `<a href="${ruta}" class="${[on ? "on" : "", clase, i >= 3 ? "extra" : ""].join(" ").trim()}"${on ? ' aria-current="page"' : ""}>${icono(ruta)}<span>${esc(t)}</span></a>`;
  };
  const extras = links.slice(3);
  $("#nav").innerHTML = links.map((l, i) => enlace(l, i)).join("")
    + `<button type="button" class="nav-mas" aria-expanded="false" aria-controls="nav-hoja">${ICONOS.mas}<span>Más</span></button>
       <div class="nav-hoja" id="nav-hoja">
         ${extras.map((l) => enlace(l, 0, "en-hoja")).join("")}
         <button type="button" data-accion="tema">${ICONOS.tema}<span>Modo claro / oscuro</span></button>
         <button type="button" data-accion="nombre">${ICONOS.nombre}<span>Cambiar mi nombre</span></button>
         <button type="button" data-accion="clave">${ICONOS.clave}<span>Cambiar mi contraseña</span></button>
         <button type="button" data-accion="instalar"${pedidoInstalar ? "" : " hidden"}>${ICONOS.instalar}<span>Instalar app</span></button>
         <button type="button" data-accion="salir">${ICONOS.salir}<span>Salir</span></button>
       </div>`;

  pintarEmpresas();
  const p = H.perfil;
  const donde = esAdmin() ? "" : esCliente() ? H.cliente?.nombre : H.empresa?.nombre;
  $("#quien").innerHTML = `<button type="button" class="link-nombre" id="btn-mi-nombre" title="Cambiar mi nombre">${esc(p.nombre || p.email)} ✎</button><br>${esc(nombreRol(p.rol, H.empresa?.id))}${donde ? " · " + esc(donde) : ""}`;
  pintarFoto();
  pintarAvisos();
  document.documentElement.style.setProperty("--accent", H.empresa?.color || "");
  if (!H.empresa?.color) document.documentElement.style.removeProperty("--accent");
}

export function cambiarEmpresa(id) {
  const e = H.empresas.find((x) => x.id === id);
  if (!e || e.id === H.empresa?.id) return false;
  H.empresa = e;
  try { localStorage.setItem("horus.empresa", id); } catch {}
  return true;
}
window.horusCambiarEmpresa = cambiarEmpresa;

// Logos junto a "horus": el administrador cambia de empresa haciendo clic; el resto ve solo la suya
const LOGOS = { omega: "icons/omega.png", lafken: "icons/lafken.png" };
const logoEmpresa = (e) => (LOGOS[e.id] ? `<img src="${LOGOS[e.id]}" alt="${esc(e.nombre)}">` : `<span class="logo-txt">${esc(e.nombre)}</span>`);
function pintarEmpresas() {
  const cont = $("#empresas-app");
  if (esAdmin()) {
    cont.innerHTML = H.empresas.map((e) => {
      const on = e.id === H.empresa?.id;
      return `<button type="button" class="logo-empresa${on ? " on" : ""}" data-empresa="${e.id}" aria-pressed="${on}"
        title="${on ? "Viendo " : "Cambiar a "}${esc(e.nombre)}">${logoEmpresa(e)}</button>`;
    }).join("");
  } else {
    cont.innerHTML = H.empresa ? `<span class="logo-empresa on">${logoEmpresa(H.empresa)}</span>` : "";
  }
}

$("#empresas-app").addEventListener("click", (ev) => {
  const b = ev.target.closest("[data-empresa]");
  if (!b || !esAdmin() || !cambiarEmpresa(b.dataset.empresa)) return;
  const primero = modulosVisibles()[0];
  const actual = location.hash.split("/").slice(0, 2).join("/");
  const sigue = Object.values(MODULOS).some((m) => m.ruta === actual) && moduloActivo(Object.keys(MODULOS).find((k) => MODULOS[k].ruta === actual));
  const destino = actual.startsWith("#/admin") ? location.hash : sigue ? actual : primero ? MODULOS[primero].ruta : "#/admin";
  if (location.hash === destino) router(); else location.hash = destino;
});

// Campanita: clientes sin RUT (urgentes) y visitas del calendario atrasadas o de los próximos 7 días
async function pintarAvisos() {
  const b = $("#btn-avisos");
  b.hidden = !esStaff();
  if (b.hidden) return;
  const n = await calendario.contarAvisos();
  $("#avisos-n").textContent = n > 99 ? "99+" : n;
  $("#avisos-n").hidden = !n;
  b.title = n ? `${n} aviso${n === 1 ? "" : "s"}: clientes sin RUT, visitas próximas o facturas por subir` : "Sin avisos";
  b.setAttribute("aria-label", b.title);
}
$("#btn-avisos").addEventListener("click", () => (location.hash = "#/avisos"));

// Menú "Más" del celular: abre la hoja con el resto de los módulos y las acciones de la cuenta
$("#nav").addEventListener("click", (ev) => {
  const nav = $("#nav");
  if (ev.target.closest(".nav-mas")) {
    const abierto = nav.classList.toggle("abierto");
    ev.target.closest(".nav-mas").setAttribute("aria-expanded", abierto);
    return;
  }
  const accion = ev.target.closest("[data-accion]")?.dataset.accion;
  if (ev.target.closest("a") || accion) nav.classList.remove("abierto");
  if (accion === "tema") document.querySelector("#app .btn-tema").click();
  if (accion === "nombre") $("#btn-mi-nombre").click();
  if (accion === "clave") $("#btn-mi-clave").click();
  if (accion === "instalar") $("#btn-instalar").click();
  if (accion === "salir") $("#btn-salir").click();
});
document.addEventListener("horus-avisos", () => { calendario.olvidarAvisos(); pintarAvisos(); });

// Foto de perfil (bucket privado: URL firmada, guardada mientras no cambie la foto)
let fotoUrl = { ruta: null, url: null };
async function pintarFoto() {
  const b = $("#btn-mi-foto"), p = H.perfil;
  const inicial = esc((p.nombre || p.email || "?").trim()[0].toUpperCase());
  if (!p.foto) { b.innerHTML = inicial; return; }
  if (fotoUrl.ruta !== p.foto) {
    const { data } = await sb.storage.from("avatares").createSignedUrl(p.foto, 3600 * 12);
    fotoUrl = { ruta: p.foto, url: data?.signedUrl || null };
  }
  b.innerHTML = fotoUrl.url ? `<img src="${esc(fotoUrl.url)}" alt="">` : inicial;
}
$("#btn-mi-foto").addEventListener("click", () => $("#in-mi-foto").click());
$("#in-mi-foto").addEventListener("change", async (ev) => {
  const f = ev.target.files[0];
  ev.target.value = "";
  if (!f) return;
  const anterior = H.perfil.foto;
  let nueva = null;
  const ok = await subirMedios({ bucket: "avatares", carpeta: H.usuario.id, files: [f], tipo: "foto",
    registrar: async (ruta) => { nueva = ruta; return sb.rpc("cambiar_mi_foto", { p_ruta: ruta }); } });
  if (!ok) return;
  if (anterior) await sb.storage.from("avatares").remove([anterior]);
  H.perfil.foto = nueva;
  pintarFoto();
  aviso("Foto de perfil actualizada.");
});

// Cada usuario cambia su propio nombre (la base de datos solo deja tocar el nombre de quien tiene la sesión)
$("#quien").addEventListener("click", async (ev) => {
  if (!ev.target.closest("#btn-mi-nombre")) return;
  const nuevo = prompt("Tu nombre:", H.perfil.nombre || "");
  if (nuevo == null || nuevo.trim() === (H.perfil.nombre || "")) return;
  const { error } = await sb.rpc("cambiar_mi_nombre", { p_nombre: nuevo });
  if (error) return aviso(msgError(error), true);
  H.perfil.nombre = nuevo.trim();
  pintarNav();
  aviso("Nombre actualizado.");
});

// Cambiar mi contraseña. obligatorio: primer ingreso o el admin la cambió (no se puede saltar)
function pantallaClave(obligatorio) {
  mensaje(`<div class="logo"><img src="icons/emblema.png" alt="">horus</div>
    <form id="form-clave" novalidate>
      <h2 style="margin-top:16px">${obligatorio ? "Crea tu contraseña" : "Cambiar mi contraseña"}</h2>
      ${obligatorio ? `<p class="muted">Es tu primer ingreso o el administrador te dio una contraseña nueva. Elige una que solo tú conozcas.</p>` : ""}
      <label for="clave-1">Nueva contraseña (mínimo 8 caracteres)</label>
      <input id="clave-1" type="password" minlength="8" autocomplete="new-password" required>
      <label for="clave-2">Repite la contraseña</label>
      <input id="clave-2" type="password" minlength="8" autocomplete="new-password" required>
      <div class="error-txt" id="clave-error"></div>
      <button class="primary" type="submit" id="btn-clave">Guardar contraseña</button>
      <button type="button" class="ghost" id="btn-clave-salir" style="width:100%;margin-top:8px">${obligatorio ? "Salir" : "Cancelar"}</button>
    </form>`);
  $("#clave-1").focus();
  $("#btn-clave-salir").onclick = () => (obligatorio ? sb.auth.signOut() : router());
  $("#form-clave").onsubmit = async (ev) => {
    ev.preventDefault();
    const c1 = $("#clave-1").value, c2 = $("#clave-2").value, err = $("#clave-error");
    if (c1.length < 8) { err.textContent = "La contraseña debe tener al menos 8 caracteres."; return; }
    if (c1 !== c2) { err.textContent = "Las contraseñas no coinciden."; return; }
    $("#btn-clave").disabled = true;
    const { error } = await sb.auth.updateUser({ password: c1 });
    if (!error && H.perfil.debe_cambiar_clave) {
      const r = await sb.rpc("clave_cambiada");
      if (r.error) { err.textContent = msgError(r.error); $("#btn-clave").disabled = false; return; }
    }
    $("#btn-clave").disabled = false;
    if (error) { err.textContent = msgError(error); return; }
    H.perfil.debe_cambiar_clave = false;
    aviso("Contraseña cambiada.");
    router();
  };
}
$("#btn-mi-clave").addEventListener("click", () => pantallaClave(false));

// ---------- Sesión ----------
async function cargarPerfil() {
  const uid = H.usuario.id;
  const [p, e] = await Promise.all([
    siHaySenal(sb.from("perfiles").select("*").eq("id", uid).maybeSingle()),
    siHaySenal(sb.from("empresas").select("*").order("nombre")),
  ]);
  // Sin señal: el último perfil que se cargó en este celular (los permisos de verdad los revisa el servidor al enviar)
  const copia = esErrorDeRed(p) || esErrorDeRed(e) ? leerCopia("perfil:" + uid) : null;
  if (copia) { p.data = copia.perfil; e.data = copia.empresas; p.error = e.error = null; }
  if (p.error || e.error) throw p.error || e.error;
  if (!copia) guardarCopia("perfil:" + uid, { perfil: p.data, empresas: e.data });
  H.perfil = p.data;
  H.empresas = e.data || [];
  H.cliente = null;
  if (!H.perfil || !H.perfil.activo || H.perfil.rol === "pendiente") return false;
  if (H.perfil.rol === "cliente" && H.perfil.cliente_id) {
    const c = await sb.from("clientes").select("*").eq("id", H.perfil.cliente_id).maybeSingle();
    H.cliente = c.data;
  }
  let empId = H.perfil.empresa_id;
  if (esAdmin()) {
    let guardada = null;
    try { guardada = localStorage.getItem("horus.empresa"); } catch {}
    empId = H.empresas.some((x) => x.id === guardada) ? guardada : H.empresas[0]?.id;
  }
  H.empresa = H.empresas.find((x) => x.id === empId) || null;
  return true;
}

let sesionId; // undefined = todavía no se sabe si hay sesión
async function setSesion(sesion) {
  const uid = sesion?.user?.id ?? null;
  if (uid === sesionId) return;
  sesionId = uid;
  H.usuario = sesion?.user ?? null;
  H.perfil = null;
  olvidarClientes();
  if (!H.usuario) { router(); return; }
  try {
    const ok = await cargarPerfil();
    if (ok) servicios.enviarPendientes(); // lo que quedó guardado sin señal
    if (!ok) {
      mensaje(`<div class="logo"><img src="icons/emblema.png" alt="">horus</div>
        <h2 style="margin-top:16px">Tu cuenta aún no tiene acceso</h2>
        <p class="muted">${esc(H.usuario.email)}: pide al administrador que te asigne un rol.</p>
        <button class="primary" id="btn-salir-msg">Salir</button>`);
      $("#btn-salir-msg").onclick = () => sb.auth.signOut();
      return;
    }
  } catch (err) {
    mensaje(`<h2>No se pudo cargar tu perfil</h2><p class="muted">${esc(err.message)}</p>
      <button class="primary" id="btn-reintentar">Reintentar</button>`);
    $("#btn-reintentar").onclick = () => location.reload();
    return;
  }
  router();
}

$("#form-login").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const btn = $("#btn-entrar");
  btn.disabled = true;
  $("#login-error").textContent = "";
  const { error } = await sb.auth.signInWithPassword({
    email: $("#login-correo").value.trim(),
    password: $("#login-clave").value,
  });
  btn.disabled = false;
  if (error) $("#login-error").textContent = "Correo o contraseña incorrectos.";
  else if (location.hash === "#/login") location.hash = "#/";
});
$("#btn-ir-login").addEventListener("click", () => sessionStorage.setItem("horus.destino", location.hash));
$("#btn-salir").addEventListener("click", async () => {
  const n = (await colaPendientes()).filter((x) => x.usuario === H.usuario?.id).length;
  if (n && !confirm(`Tienes ${n === 1 ? "1 servicio guardado" : `${n} servicios guardados`} sin señal que todavía no se ${n === 1 ? "envía" : "envían"}. `
    + "Quedan en este celular y se enviarán cuando vuelvas a entrar con tu cuenta. ¿Salir igual?")) return;
  await cerrarLector();
  await quitarPushAlSalir();
  await sb.auth.signOut();
  borrarCopias();
  location.hash = "#/";
});

// ---------- Instalar como app (Android, iPhone, Windows) ----------
let pedidoInstalar = null;
window.addEventListener("beforeinstallprompt", (ev) => {
  ev.preventDefault();
  pedidoInstalar = ev;
  verInstalar(true);
});
$("#btn-instalar").addEventListener("click", async () => {
  if (!pedidoInstalar) return;
  pedidoInstalar.prompt();
  await pedidoInstalar.userChoice;
  pedidoInstalar = null;
  verInstalar(false);
});
window.addEventListener("appinstalled", () => verInstalar(false));
function verInstalar(ver) {
  document.querySelectorAll('#btn-instalar, #nav [data-accion="instalar"]').forEach((b) => (b.hidden = !ver));
}
if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}

// ---------- Arranque ----------
if (!configurado) {
  mensaje(`<h2>Falta configurar</h2><p>Copia <code>js/config.example.js</code> como <code>js/config.js</code>
    y pega la URL y la clave <b>publicable</b> de tu proyecto Supabase.</p>`);
} else {
  // INITIAL_SESSION llega siempre al cargar (con o sin sesión). Sin señal y con la sesión vencida llega sin sesión,
  // pero Supabase la conserva en el celular (solo la borra al cerrar sesión o si el servidor la rechaza): se usa esa
  // para abrir Horus sin internet. Cuando vuelve la señal, Supabase la renueva sola.
  const sesionGuardada = () => {
    try { const x = JSON.parse(localStorage.getItem(sb.auth.storageKey)); return x?.user ? x : null; } catch { return null; }
  };
  sb.auth.onAuthStateChange((ev, sesion) => setTimeout(() =>
    setSesion(sesion || (ev === "INITIAL_SESSION" ? sesionGuardada() : null)), 0));
  // Sin señal, Supabase reintenta renovar la sesión ~30 s antes de avisar: no se espera, se abre al tiro
  if (!navigator.onLine && sesionGuardada()) setSesion(sesionGuardada());
  // Señal: al volver se envía lo guardado; cada minuto se reintenta por si la señal es débil
  window.addEventListener("online", () => servicios.enviarPendientes());
  window.addEventListener("offline", () => {
    if (H.empresa?.modulos?.includes("servicios")) aviso("Sin señal: los servicios nuevos se guardan en este celular y se envían solos después.");
  });
  setInterval(() => { if (document.visibilityState === "visible") servicios.enviarPendientes(); }, 60000);
}

// ---------- Tema claro / oscuro ----------
const sistemaOscuro = matchMedia("(prefers-color-scheme: dark)");
const temaActual = () => document.documentElement.dataset.theme || (sistemaOscuro.matches ? "dark" : "light");
// Iconos de Control Equipos: muestran a qué modo se cambia (luna en modo claro, sol en modo oscuro)
const ICONO_SOL = `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>`;
const ICONO_LUNA = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>`;
function pintarBotonesTema() {
  const oscuro = temaActual() === "dark";
  document.querySelectorAll(".btn-tema").forEach((b) => {
    b.innerHTML = oscuro ? ICONO_SOL : ICONO_LUNA;
    b.setAttribute("aria-label", oscuro ? "Cambiar a modo claro" : "Cambiar a modo oscuro");
  });
}
document.querySelectorAll(".btn-tema").forEach((b) => b.addEventListener("click", () => {
  const nuevo = temaActual() === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = nuevo;
  try { localStorage.setItem("horus.tema", nuevo === "dark" ? "oscuro" : "claro"); } catch (e) { /* sin almacenamiento */ }
  pintarBotonesTema();
  if (location.hash.startsWith("#/sala/")) router(); // los gráficos toman los colores al dibujarse
}));
sistemaOscuro.addEventListener("change", pintarBotonesTema);
pintarBotonesTema();
