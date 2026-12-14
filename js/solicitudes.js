// Horus · Solicitudes de eliminación: el jefe/operario pide borrar un registro y el administrador decide.
// Aprobar = el admin abre el registro y lo borra con el Eliminar de siempre; la base marca la solicitud como aprobada.
import { sb, H, $, $$, esc, aviso, msgError, vista, cargando, fmtHora, esAdmin, esStaff, siHaySenal } from "./nucleo.js";

export const rutas = [{ patron: /^#\/admin\/solicitudes$/, acceso: "admin", render: () => pagina() }];

// Dónde ver cada registro (los que no tienen pantalla propia abren su lista)
const RUTA = {
  servicios: () => "#/servicios", sanitizaciones: (id) => `#/sanitizacion/${id}`, planes_visita: () => "#/servicios/calendario",
  ordenes_trabajo: (id) => `#/ordenes/${id}`, equipos: (id) => `#/equipos/${encodeURIComponent(id)}`, bobinados: (id) => `#/bobinado/${id}`,
  proyectos_pendientes: (id) => `#/pendientes/${id}`, listas_precios: () => "#/precios", productos: () => "#/inventario",
  fotos_equipo: (id, s) => `#/equipos/${encodeURIComponent(s.padre_id)}`, videos_equipo: (id, s) => `#/equipos/${encodeURIComponent(s.padre_id)}`,
};
// Fotos y videos de equipos que se pueden pedir borrar (bucket "equipos")
const MEDIOS = { fotos_equipo: "Foto", videos_equipo: "Video" };

// Hueco que cada módulo pone junto a su botón Eliminar; activarSolicitudes() lo llena.
// medios = true (equipos): la solicitud deja elegir entre el registro completo o una de sus fotos o videos.
export const solicitudHTML = (tabla, id, descripcion, medios = false) =>
  `<span class="solicitud" data-sol-tabla="${tabla}" data-sol-id="${esc(id)}" data-sol-desc="${esc(descripcion)}"${medios ? " data-sol-medios" : ""}></span>`;

export async function activarSolicitudes(raiz = document) {
  const huecos = $$("[data-sol-id]", raiz);
  if (!huecos.length || !esStaff()) return;
  const ids = [...new Set(huecos.map((h) => h.dataset.solId))];
  const { data } = await siHaySenal(sb.from("solicitudes_borrado").select("tabla, registro_id, estado, nota")
    .in("registro_id", ids).neq("estado", "aprobada").order("creado_en", { ascending: false }));
  if (!data) return; // sin señal (o sin la tabla todavía): el hueco queda vacío
  for (const h of huecos) pintarHueco(h, data.find((s) => s.tabla === h.dataset.solTabla && s.registro_id === h.dataset.solId));
}

function pintarHueco(h, s) {
  const pedir = !esAdmin() && s?.estado !== "pendiente";
  h.innerHTML = (s?.estado === "pendiente" ? `<span class="chip warn">Eliminación solicitada</span>`
    : s?.estado === "rechazada" ? `<span class="chip mal">Solicitud rechazada${s.nota ? ": " + esc(s.nota) : ""}</span>` : "")
    + (pedir ? ` <button type="button" class="chico">Solicitar eliminación</button>` : "");
  if (pedir) h.querySelector("button").onclick = () => solicitar(h);
}

async function solicitar(h) {
  if (h.dataset.solMedios !== undefined) return ventanaMedios(h);
  const motivo = prompt("¿Por qué hay que eliminarlo? Lo verá el administrador.");
  if (motivo === null) return;
  if (!motivo.trim()) return aviso("Escribe el motivo.", true);
  if ((await enviar(h.dataset.solTabla, h.dataset.solId, h.dataset.solDesc, motivo)) !== false) pintarHueco(h, { estado: "pendiente" });
}

// Devuelve true si quedó enviada, "dup" si ya había una pendiente, false si falló
async function enviar(tabla, id, descripcion, motivo) {
  const { error } = await sb.from("solicitudes_borrado").insert({
    tabla, registro_id: id, descripcion: descripcion.slice(0, 300), motivo: motivo.trim().slice(0, 500) });
  if (error?.code === "23505") {
    aviso(MEDIOS[tabla] ? "Ya hay una solicitud pendiente para esa foto o video." : "Ya hay una solicitud pendiente para este registro.", true);
    return "dup";
  }
  if (error) { aviso(msgError(error), true); return false; }
  aviso("Solicitud enviada al administrador.");
  return true;
}

// Firma las rutas del bucket de equipos: { ruta: url }
async function firmar(rutas) {
  const urls = {};
  if (!rutas.length) return urls;
  const { data } = await sb.storage.from("equipos").createSignedUrls(rutas, 3600);
  (data || []).forEach((d) => { if (d.signedUrl) urls[d.path] = d.signedUrl; });
  return urls;
}
const miniatura = (tabla, url) => tabla === "videos_equipo"
  ? `<video class="sol-mini" src="${esc(url)}" muted playsinline preload="metadata"></video>`
  : `<img class="sol-mini" src="${esc(url)}" alt="">`;

// Ventana del equipo: el equipo completo o una de sus fotos o videos
async function ventanaMedios(h) {
  const d = document.createElement("dialog");
  d.innerHTML = `<form novalidate><h2>Solicitar eliminación</h2>
    <fieldset class="sol-que"><legend>¿Qué hay que eliminar?</legend>
      <label><input type="radio" name="sol-que" value="registro" checked> El equipo completo</label>
      <label><input type="radio" name="sol-que" value="medio"> Una foto o video</label></fieldset>
    <div class="sol-medios" hidden><p class="muted small">Cargando fotos y videos…</p></div>
    <label for="sol-motivo" class="req">Motivo (lo verá el administrador)</label>
    <textarea id="sol-motivo" maxlength="500" rows="3"></textarea>
    <div class="pie"><button type="button" data-cerrar>Cancelar</button><button type="submit" class="primary">Enviar solicitud</button></div></form>`;
  document.body.append(d);
  d.addEventListener("close", () => d.remove());
  $("[data-cerrar]", d).onclick = () => d.close();
  d.showModal();
  const caja = $(".sol-medios", d);
  let items = [], elegido = null;
  const cargar = (async () => {
    const [f, v] = await Promise.all([
      sb.from("fotos_equipo").select("id, ruta").eq("equipo_id", h.dataset.solId).order("creado_en"),
      sb.from("videos_equipo").select("id, ruta").eq("equipo_id", h.dataset.solId).order("creado_en"),
    ]);
    if (f.error || v.error) { caja.innerHTML = `<p class="muted small">${esc(msgError(f.error || v.error))}</p>`; return; }
    items = [...f.data.map((x) => ({ ...x, tabla: "fotos_equipo" })), ...v.data.map((x) => ({ ...x, tabla: "videos_equipo" }))];
    if (!items.length) {
      caja.innerHTML = `<p class="muted small">Este equipo no tiene fotos ni videos.</p>`;
      $("input[value='medio']", d).disabled = true;
      $("input[value='registro']", d).checked = true;
      caja.hidden = false;
      return;
    }
    const urls = await firmar(items.map((x) => x.ruta));
    caja.innerHTML = `<p class="muted small">Toca la foto o video que hay que eliminar.</p><div class="sol-medios-grid">${items.map((x, i) =>
      `<button type="button" class="sol-medio" data-i="${i}" aria-pressed="false" aria-label="${MEDIOS[x.tabla]} ${i + 1}">${miniatura(x.tabla, urls[x.ruta] || "")}</button>`).join("")}</div>`;
    $$(".sol-medio", caja).forEach((b) => (b.onclick = () => {
      elegido = items[+b.dataset.i];
      $$(".sol-medio", caja).forEach((o) => o.setAttribute("aria-pressed", o === b));
    }));
  })();
  $$("input[name='sol-que']", d).forEach((r) => (r.onchange = () => { caja.hidden = !$("input[value='medio']", d).checked; }));
  $("form", d).onsubmit = async (ev) => {
    ev.preventDefault();
    const medio = $("input[value='medio']", d).checked, motivo = $("#sol-motivo", d).value;
    if (medio && !elegido) return aviso("Elige la foto o video que hay que eliminar.", true);
    if (!motivo.trim()) return aviso("Escribe el motivo.", true);
    const btn = $("button[type='submit']", d);
    btn.disabled = true;
    const r = medio
      ? await enviar(elegido.tabla, elegido.id, `${MEDIOS[elegido.tabla]} · ${h.dataset.solDesc}`, motivo)
      : await enviar(h.dataset.solTabla, h.dataset.solId, h.dataset.solDesc, motivo);
    btn.disabled = false;
    if (r === false) return;
    d.close();
    if (medio) marcarMedios(); else pintarHueco(h, { estado: "pendiente" });
  };
  await cargar;
}

// Marca las fotos y videos (data-sol-medio="tabla:id") que tienen una solicitud pendiente
export async function marcarMedios(raiz = document) {
  const els = $$("[data-sol-medio]", raiz);
  if (!els.length || !esStaff()) return;
  const ids = els.map((e) => e.dataset.solMedio.split(":")[1]);
  const { data } = await siHaySenal(sb.from("solicitudes_borrado").select("tabla, registro_id")
    .in("registro_id", ids).eq("estado", "pendiente"));
  if (!data) return;
  for (const e of els) {
    const pedida = data.some((s) => `${s.tabla}:${s.registro_id}` === e.dataset.solMedio);
    const chip = $(".sol-marca", e);
    if (pedida && !chip) e.insertAdjacentHTML("beforeend", `<span class="chip warn sol-marca">Eliminación solicitada</span>`);
    if (!pedida && chip) chip.remove();
  }
}

// Para la campanita del administrador
export async function contarSolicitudes() {
  if (!esAdmin()) return 0;
  const { data, error } = await sb.from("solicitudes_borrado").select("id").eq("estado", "pendiente");
  return error ? 0 : data.length;
}

// ---------- Administración → Solicitudes ----------
async function pagina() {
  cargando();
  const [p, r] = await Promise.all([
    sb.from("solicitudes_borrado").select("*").eq("estado", "pendiente").order("creado_en"),
    sb.from("solicitudes_borrado").select("*").neq("estado", "pendiente").order("resuelto_en", { ascending: false }).limit(50),
  ]);
  const volver = `<a href="#/admin" class="volver">← Administración</a><h1>Solicitudes</h1>`;
  if (p.error || r.error) return vista(`${volver}<p class="vacio">${esc(msgError(p.error || r.error))}</p>`);
  const empresa = (id) => esc(H.empresas?.find((e) => e.id === id)?.nombre || id || "");
  const quien = (s) => `Pedido por ${esc(s.pedido_nombre || "—")} · ${fmtHora(s.creado_en)}`;
  const v = vista(`${volver}
    <div class="panel"><h2>Por revisar</h2>
      <p class="muted small">“Ver registro” lo abre: si corresponde, bórralo con su botón Eliminar y la solicitud queda aprobada.</p>
      <div class="lista">${p.data.length ? p.data.map((s, i) => `<div class="tarjeta"><div class="t-top">
        <div>${MEDIOS[s.tabla] ? `<div class="sol-mini-w" data-mini="${i}"></div>` : ""}<strong>${esc(s.descripcion || s.tabla)}</strong> <span class="chip info">${empresa(s.empresa_id)}</span>
          <div class="muted small">${quien(s)}</div><div style="margin-top:4px">Motivo: ${esc(s.motivo)}</div></div>
        <div class="acciones" style="margin:0"><button type="button" class="chico primary" data-ver="${i}">Ver registro</button>
          <button type="button" class="chico" data-rechazar="${i}">Rechazar</button></div></div></div>`).join("")
        : `<p class="muted">No hay solicitudes por revisar.</p>`}</div></div>
    <div class="panel"><h2>Últimas resueltas</h2><div class="lista">${r.data.length ? r.data.map((s) => `<div class="tarjeta">
        <div><span class="chip ${s.estado === "aprobada" ? "ok" : "mal"}">${s.estado === "aprobada" ? "Eliminado" : "Rechazada"}</span>
          <strong>${esc(s.descripcion || s.tabla)}</strong> <span class="chip info">${empresa(s.empresa_id)}</span></div>
        <div class="muted small">${quien(s)}${s.resuelto_en ? ` · resuelta ${fmtHora(s.resuelto_en)}` : ""}</div>
        <div class="small">Motivo: ${esc(s.motivo)}${s.nota ? ` · Nota: ${esc(s.nota)}` : ""}</div></div>`).join("")
        : `<p class="muted">Todavía no hay solicitudes resueltas.</p>`}</div></div>`);
  $$("[data-ver]", v).forEach((b) => (b.onclick = () => {
    const s = p.data[+b.dataset.ver];
    window.horusCambiarEmpresa?.(s.empresa_id); // el registro puede ser de la otra empresa
    location.hash = RUTA[s.tabla](s.registro_id, s);
  }));
  miniaturas(p.data, v);
  $$("[data-rechazar]", v).forEach((b) => (b.onclick = async () => {
    const s = p.data[+b.dataset.rechazar];
    const nota = prompt("Nota para quien lo pidió (opcional):");
    if (nota === null) return;
    b.disabled = true;
    const { error } = await sb.from("solicitudes_borrado")
      .update({ estado: "rechazada", nota: nota.trim() || null, resuelto_por: H.perfil?.id, resuelto_en: new Date().toISOString() }).eq("id", s.id);
    if (error) { b.disabled = false; return aviso(msgError(error), true); }
    aviso("Solicitud rechazada.");
    document.dispatchEvent(new Event("horus-avisos"));
    pagina();
  }));
}

// Miniaturas de las fotos y videos pedidos (Por revisar)
async function miniaturas(pendientes, v) {
  const pedidos = pendientes.map((s, i) => ({ s, i })).filter(({ s }) => MEDIOS[s.tabla]);
  if (!pedidos.length) return;
  const filas = {};
  for (const tabla of Object.keys(MEDIOS)) {
    const ids = pedidos.filter(({ s }) => s.tabla === tabla).map(({ s }) => s.registro_id);
    if (!ids.length) continue;
    const { data } = await sb.from(tabla).select("id, ruta").in("id", ids);
    (data || []).forEach((x) => (filas[`${tabla}:${x.id}`] = x.ruta));
  }
  const urls = await firmar(Object.values(filas));
  for (const { s, i } of pedidos) {
    const caja = $(`[data-mini="${i}"]`, v), ruta = filas[`${s.tabla}:${s.registro_id}`];
    if (caja) caja.innerHTML = ruta && urls[ruta] ? miniatura(s.tabla, urls[ruta]) : `<span class="muted small">(ya no está)</span>`;
  }
}
