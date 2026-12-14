// Horus · Solicitudes de eliminación: el jefe/operario pide borrar un registro y el administrador decide.
// Aprobar = el admin abre el registro y lo borra con el Eliminar de siempre; la base marca la solicitud como aprobada.
import { sb, H, $$, esc, aviso, msgError, vista, cargando, fmtHora, esAdmin, esStaff, siHaySenal } from "./nucleo.js";

export const rutas = [{ patron: /^#\/admin\/solicitudes$/, acceso: "admin", render: () => pagina() }];

// Dónde ver cada registro (los que no tienen pantalla propia abren su lista)
const RUTA = {
  servicios: () => "#/servicios", sanitizaciones: (id) => `#/sanitizacion/${id}`, planes_visita: () => "#/servicios/calendario",
  ordenes_trabajo: (id) => `#/ordenes/${id}`, equipos: (id) => `#/equipos/${encodeURIComponent(id)}`, bobinados: (id) => `#/bobinado/${id}`,
  proyectos_pendientes: (id) => `#/pendientes/${id}`, listas_precios: () => "#/precios", productos: () => "#/inventario",
};

// Hueco que cada módulo pone junto a su botón Eliminar; activarSolicitudes() lo llena
export const solicitudHTML = (tabla, id, descripcion) =>
  `<span class="solicitud" data-sol-tabla="${tabla}" data-sol-id="${esc(id)}" data-sol-desc="${esc(descripcion)}"></span>`;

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
  const motivo = prompt("¿Por qué hay que eliminarlo? Lo verá el administrador.");
  if (motivo === null) return;
  if (!motivo.trim()) return aviso("Escribe el motivo.", true);
  const { error } = await sb.from("solicitudes_borrado").insert({
    tabla: h.dataset.solTabla, registro_id: h.dataset.solId, descripcion: h.dataset.solDesc, motivo: motivo.trim() });
  if (error?.code === "23505") { aviso("Ya hay una solicitud pendiente para este registro.", true); return pintarHueco(h, { estado: "pendiente" }); }
  if (error) return aviso(msgError(error), true);
  aviso("Solicitud enviada al administrador.");
  pintarHueco(h, { estado: "pendiente" });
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
        <div><strong>${esc(s.descripcion || s.tabla)}</strong> <span class="chip info">${empresa(s.empresa_id)}</span>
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
    location.hash = RUTA[s.tabla](s.registro_id);
  }));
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
