// Horus · Equipos (motores y bombas): fichas, mediciones, fotos/videos y QR
import {
  sb, H, OPC, $, $$, esc, aviso, msgError, vista, cargando, alSalirDeVista, fecha, fechaHora, hoy,
  chipEstado, unicos, linkEquipo, qrImagen, dato, descargarCSV, filtroClienteFechas, pasaClienteFechas, nombreCSV, clientesEmpresa, checksPersonal, fotosPersonal, campoCliente, activarCampoCliente, clienteElegido, esAdmin, esJefe, esCliente,
  abrirLector, cerrarLector,
} from "./nucleo.js";
import { conIcono } from "./iconos.js";
import { fichaLimitadaHTML } from "./publico.js";
import { subirMedios, pintarMedios, borrarMedio } from "./medios.js";
import { solicitudHTML, activarSolicitudes, marcarMedios } from "./solicitudes.js";

const BUCKET = "equipos";

const GENERAL = [
  { k: "tipo_motor", l: "Tipo de motor", op: "tipo_motor" },
  { k: "tipo_voltaje", l: "Tipo de voltaje" },
  { k: "tipo_mantenimiento", l: "Tipo de mantenimiento", op: "tipo_mantenimiento" },
  { k: "encargados", l: "Encargado/s" },
];
const MEDICIONES = [
  ["t_u", "T-U"], ["t_v", "T-V"], ["t_w", "T-W"],
  ["u_v", "U-V"], ["u_w", "U-W"], ["v_w", "V-W"],
  ["u_x", "U-X"], ["v_y", "V-Y"], ["w_z", "W-Z"],
];
const COMPONENTES = [
  { k: "rodamientos", l: "Rodamientos", op: "rodamientos" },
  { k: "sello", l: "Sello" },
  { k: "reten", l: "Retén" },
  { k: "placa_bornera", l: "Placa bornera" },
];
const CIERRE = [
  { k: "proceso", l: "Proceso", area: true },
  { k: "notas", l: "Notas adicionales", area: true },
];
const TEXTO = [...GENERAL, ...COMPONENTES, ...CIERRE, { k: "estado", l: "Estado" }];

export const rutas = [
  { patron: /^#\/equipos$/, modulo: "equipos", render: () => (esCliente() ? listaCliente() : lista()) },
  { patron: /^#\/equipos\/nuevo$/, modulo: "equipos", acceso: "staff", render: () => formulario(null) },
  { patron: /^#\/equipos\/([^/]+)\/editar$/, modulo: "equipos", acceso: "staff", render: (id) => formulario(id) },
  { patron: /^#\/equipos\/([^/]+)$/, modulo: "equipos", render: (id) => (esCliente() ? fichaCliente(id) : ficha(id)) },
  { patron: /^#\/escanear$/, modulo: "equipos", acceso: "staff", render: () => escaner() },
];

let equipos = []; // cache de la empresa activa
const numero = (v) => (v == null ? "—" : String(v).replace(".", ","));
const nombreCliente = (e) => e.clientes?.nombre || "(sin cliente)";
const opciones = (op) => unicos([...(OPC[op] || []), ...equipos.map((e) => e[op])]);

// ---------- Lista (personal) ----------
async function cargarEquipos() {
  const { data, error } = await sb.from("equipos").select("*, clientes(nombre)")
    .eq("empresa_id", H.empresa.id).order("creado_en", { ascending: false });
  if (error) { aviso(msgError(error), true); return false; }
  equipos = data;
  return true;
}

async function lista() {
  cargando();
  if (!(await cargarEquipos())) return;
  const clientes = await clientesEmpresa();
  vista(`
    <div class="acciones">
      <a class="btn primary" href="#/equipos/nuevo">+ Nuevo equipo</a>
      <a class="btn" href="#/escanear">Escanear QR</a>
      <button id="btn-csv">Exportar CSV</button>
    </div>
    <div class="filtros">
      <input id="buscar" type="search" placeholder="Buscar por cliente, motor, encargado o ID…" aria-label="Buscar">
      ${filtroClienteFechas("eq", clientes)}
      <select id="f-estado" aria-label="Estado"></select>
      <button type="button" id="btn-entregados" aria-pressed="false">Ver entregados</button>
    </div>
    <div id="fuera"></div>
    <p id="conteo" class="muted small"></p>
    <div id="lista" class="lista"></div>`);
  pintarFuera();
  const estados = () => {
    const sel = $("#f-estado"), v = sel.value;
    sel.innerHTML = `<option value="">Todos los estados</option>` + opciones("estado").map((o) => `<option>${esc(o)}</option>`).join("");
    sel.value = v;
  };
  const pintar = () => {
    const q = $("#buscar").value.trim().toLowerCase(), est = $("#f-estado").value;
    // Los entregados se ocultan, salvo que se pidan con el botón o eligiendo ese estado en el filtro
    const ocultos = verEntregados || est ? 0 : equipos.filter(entregado).length;
    const l = vistos = equipos.filter((e) => (!est || e.estado === est) && (verEntregados || est || !entregado(e)) && pasaClienteFechas("eq", e.cliente_id, e.creado_en) &&
      (!q || [e.id, nombreCliente(e), e.tipo_motor, e.tipo_voltaje, e.tipo_mantenimiento, e.encargados]
        .some((v) => String(v ?? "").toLowerCase().includes(q))));
    $("#conteo").textContent = `${l.length} de ${equipos.length} equipos` + (ocultos ? ` · ${ocultos} entregado${ocultos === 1 ? "" : "s"} oculto${ocultos === 1 ? "" : "s"}` : "");
    $("#lista").innerHTML = l.length ? l.map((e) => `
      <a class="tarjeta ficha-equipo" href="#/equipos/${encodeURIComponent(e.id)}">
        <div class="t-top"><span class="muted small">ID ${esc(e.id)}</span>${chipEstado(e.estado)}</div>
        <strong class="t-nombre">${conIcono("cliente", esc(nombreCliente(e)))}</strong>
        <dl class="t-datos">
          <div><dt>${conIcono("motor", "Equipo")}</dt><dd>${esc(e.tipo_motor || "—")}</dd></div>
          <div><dt>${conIcono("rayo", "Voltaje")}</dt><dd>${esc(e.tipo_voltaje || "—")}</dd></div>
          <div><dt>${conIcono("calendario", "Ingreso")}</dt><dd>${fecha(e.creado_en)}</dd></div>
          <div><dt>${conIcono("persona", "Encargado")}</dt><dd>${esc(e.encargados || "—")}</dd></div>
        </dl>
      </a>`).join("")
      : `<p class="vacio">${equipos.length ? "No hay equipos que coincidan." : "Todavía no hay equipos. Toca “+ Nuevo equipo”."}</p>`;
  };
  let vistos = [], verEntregados = false;
  const entregado = (e) => /^entregado/i.test(e.estado || "");
  $("#btn-entregados").onclick = (ev) => {
    verEntregados = !verEntregados;
    ev.currentTarget.textContent = verEntregados ? "Ocultar entregados" : "Ver entregados";
    ev.currentTarget.setAttribute("aria-pressed", verEntregados);
    pintar();
  };
  estados(); pintar();
  ["#buscar", "#f-estado", "#eq-cli", "#eq-desde", "#eq-hasta"].forEach((s) => $(s).addEventListener("input", pintar));
  $("#btn-csv").onclick = () => exportarCSV(vistos);

  // Tiempo real: lo que registra otra persona aparece sin recargar
  let t;
  const canal = sb.channel("equipos-lista")
    .on("postgres_changes", { event: "*", schema: "public", table: "equipos" }, () => {
      clearTimeout(t);
      t = setTimeout(async () => { if (await cargarEquipos()) { estados(); pintar(); } }, 300);
    }).subscribe();
  alSalirDeVista(() => { clearTimeout(t); sb.removeChannel(canal); });
}

function exportarCSV(lista) {
  const cols = [
    ["id", "ID_Equipo"], ["cliente", "Cliente"], ["tipo_motor", "Tipo_de_motor"], ["tipo_voltaje", "Tipo_de_Voltaje"],
    ["tipo_mantenimiento", "Tipo_de_Mantenimiento"], ["encargados", "Encargado/s"],
    ...MEDICIONES.map(([k]) => [k, k.toUpperCase()]),
    ["rodamientos", "Rodamientos"], ["sello", "Sello"], ["reten", "Reten"], ["placa_bornera", "Placa_Bornera"],
    ["proceso", "Proceso"], ["notas", "Notas_Adicionales"], ["estado", "Estado"],
    ["creado_en", "Creado"], ["actualizado_en", "Modificado"],
  ];
  descargarCSV(nombreCSV("equipos", "eq"), cols.map((c) => c[1]),
    lista.map((e) => cols.map(([k]) => (k === "cliente" ? nombreCliente(e) : e[k]))));
}

// ---------- Ficha completa (personal) ----------
async function buscarEquipo(id) {
  const { data, error } = await sb.from("equipos").select("*, clientes(nombre)").eq("id", id).maybeSingle();
  if (error) { aviso(msgError(error), true); return null; }
  // El admin puede abrir el QR de un equipo de otra empresa: se cambia a esa empresa
  if (data && data.empresa_id !== H.empresa.id && esAdmin() && window.horusCambiarEmpresa(data.empresa_id)) {
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    return CAMBIO;
  }
  return data;
}
const CAMBIO = Symbol("cambio de empresa");

const filaDato = (c, e) => dato(c.l, esc(e[c.k]));

async function ficha(id, refresco = false) {
  if (!refresco) cargando();
  const e = await buscarEquipo(id);
  if (e === CAMBIO) return;
  if (!e) { if (!refresco) vista(`<a href="#/equipos" class="volver">← Equipos</a><p class="vacio">No existe un equipo con ID ${esc(id)}.</p>`); return; }
  const link = linkEquipo(e.id);
  const v = vista(`
    <a href="#/equipos" class="volver">← Equipos</a>
    <div class="panel"><div class="cabecera">
      <div><h1 style="margin:0">${esc(nombreCliente(e))}</h1><div class="muted">${esc(e.tipo_motor || "")}</div></div>
      ${chipEstado(e.estado)}
    </div></div>

    <div class="panel qr-panel">
      <img id="qr-img" alt="Código QR del equipo ${esc(e.id)}">
      <div>
        <div class="muted small">ID del equipo</div>
        <div style="font-size:22px;font-weight:700;letter-spacing:1px;margin-bottom:8px">${esc(e.id)}</div>
        <div class="botones">
          <button type="button" id="btn-imprimir" class="primary">Imprimir etiqueta QR</button>
          <button type="button" id="btn-copiar">Copiar enlace</button>
        </div>
      </div>
    </div>

    <div class="panel" id="mext"><h2>Mantención externa</h2><p class="muted small" style="margin:0">Cargando…</p></div>
    <div class="panel" id="coment"><h2>Comentarios</h2><p class="muted small" style="margin:0">Cargando…</p></div>

    <div class="panel"><h2>Datos</h2><dl class="datos">
      <dt>Cliente</dt><dd>${esc(nombreCliente(e))}</dd>${GENERAL.map((c) => filaDato(c, e)).join("")}</dl></div>
    <div class="panel"><h2>Mediciones</h2><div class="medidas">
      ${MEDICIONES.map(([k, l]) => `<div class="medida"><b>${numero(e[k])}</b><span>${l}</span></div>`).join("")}</div></div>
    <div class="panel"><h2>Componentes</h2><dl class="datos">${COMPONENTES.map((c) => filaDato(c, e)).join("")}</dl></div>
    <div class="panel"><h2>Proceso y notas</h2><dl class="datos">${CIERRE.map((c) => filaDato(c, e)).join("")}</dl></div>

    <div class="panel"><h2>Fotos</h2><div id="fotos" class="galeria"></div>
      <label class="btn subir">+ Agregar fotos<input type="file" id="in-fotos" accept="image/*" multiple></label>
      <label class="btn subir">Tomar foto<input type="file" id="in-foto-cam" accept="image/*" capture="environment"></label></div>
    <div class="panel"><h2>Videos</h2><div id="videos" class="videos"></div>
      <label class="btn subir">+ Agregar video<input type="file" id="in-videos" accept="video/*" multiple></label>
      <label class="btn subir">Grabar video<input type="file" id="in-video-cam" accept="video/*" capture="environment"></label>
      <p class="muted small" style="margin:8px 0 0">Máximo 50 MB por video.</p></div>

    <div class="fila-acciones">
      <a class="btn primary" href="#/equipos/${encodeURIComponent(e.id)}/editar">Editar</a>
      ${esAdmin() ? `<button type="button" class="peligro" id="btn-eliminar">Eliminar equipo</button>` : ""}
      ${solicitudHTML("equipos", e.id, `Equipo ${e.id} · ${nombreCliente(e)}`, true)}
    </div>
    <p class="muted small">Creado ${fecha(e.creado_en)} · Última modificación ${fecha(e.actualizado_en)}</p>`);

  $("#btn-imprimir", v).onclick = () => imprimirEtiqueta(e);
  $("#btn-copiar", v).onclick = async () => {
    try { await navigator.clipboard.writeText(link); aviso("Enlace copiado."); }
    catch { prompt("Copia el enlace:", link); }
  };
  activarSolicitudes(v);
  if (esAdmin()) $("#btn-eliminar", v).onclick = () => eliminarEquipo(e);
  qrImagen(link).then((src) => { if ($("#qr-img")) $("#qr-img").src = src; })
    .catch(() => aviso("No se pudo generar el código QR (¿sin internet?).", true));
  $("#in-fotos", v).onchange = $("#in-foto-cam", v).onchange = (ev) => subirArchivos(e, ev.target.files, "foto");
  $("#in-videos", v).onchange = $("#in-video-cam", v).onchange = (ev) => subirArchivos(e, ev.target.files, "video");
  cargarMedios(e.id);
  cargarExterna(e);
  cargarComentarios(e);

  if (!refresco) {
    const canal = sb.channel("equipo-" + e.id)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "equipos", filter: `id=eq.${e.id}` },
        () => { if (!document.querySelector("#vista input:focus, #vista textarea:focus")) ficha(e.id, true); })
      .subscribe();
    alSalirDeVista(() => sb.removeChannel(canal));
  }
}

// ---------- Comentarios: los escriben el admin y el jefe eléctrico; los lee todo el personal ----------
async function cargarComentarios(e) {
  const c = $("#coment");
  if (!c) return;
  const { data, error } = await sb.from("equipo_comentarios").select("*").eq("equipo_id", e.id).order("creado_en", { ascending: false });
  if (error) { c.hidden = true; return; } // tabla aún no creada en Supabase
  c.innerHTML = `<h2>Comentarios</h2>
    ${esJefe() ? `<form id="form-com">
      <label for="com-txt">Nuevo comentario</label><textarea id="com-txt" rows="3" maxlength="2000"></textarea>
      <div class="botones"><button class="primary" type="submit">Agregar comentario</button></div></form>` : ""}
    ${data.length ? data.map((x) => `<div style="padding:8px 0;border-top:1px solid var(--line)">
      <div class="t-top"><span class="muted small">${esc(x.autor_nombre || "—")} · ${esc(fechaHora(x.creado_en))}</span>
        ${esAdmin() || x.autor === H.perfil?.id ? `<button type="button" class="peligro chico" data-borrar="${x.id}">Eliminar</button>` : ""}</div>
      <div style="white-space:pre-wrap">${esc(x.texto)}</div></div>`).join("")
    : `<p class="muted small" style="margin:0">Sin comentarios.</p>`}`;
  if ($("#form-com", c)) $("#form-com", c).onsubmit = async (ev) => {
    ev.preventDefault();
    const texto = $("#com-txt").value.trim();
    if (!texto) return aviso("Escribe el comentario.", true);
    const { error: err } = await sb.from("equipo_comentarios").insert({ equipo_id: e.id, texto });
    if (err) return aviso(msgError(err), true);
    cargarComentarios(e);
  };
  $$("[data-borrar]", c).forEach((b) => (b.onclick = async () => {
    if (!confirm("¿Eliminar este comentario?")) return;
    const { data: q, error: err } = await sb.from("equipo_comentarios").delete().eq("id", b.dataset.borrar).select("id");
    if (err || !q?.length) return aviso(err ? msgError(err) : "No se pudo eliminar el comentario.", true);
    cargarComentarios(e);
  }));
}

// ---------- Mantención externa: equipos que salen del taller y vuelven ----------
const diasFuera = (m) =>
  Math.max(0, Math.round((new Date((m.fecha_retorno || hoy()) + "T12:00:00") - new Date(m.fecha_salida + "T12:00:00")) / 864e5));
const txtDias = (n) => `${n} día${n === 1 ? "" : "s"}`;
const vencido = (m) => !m.fecha_retorno && m.fecha_estimada && m.fecha_estimada < hoy();

// Aviso en la lista: cuántos equipos están fuera y cuáles pasaron la fecha estimada de retorno
async function pintarFuera() {
  const { data, error } = await sb.from("mantenciones_externas").select("equipo_id, destino, fecha_salida, fecha_estimada, fecha_retorno")
    .eq("empresa_id", H.empresa.id).is("fecha_retorno", null).order("fecha_salida");
  const c = $("#fuera");
  if (!c || error || !data.length) return; // sin la versión nueva de schema.sql la tabla no existe: no se muestra nada
  const atrasados = data.filter(vencido).length;
  c.innerHTML = `<details class="panel" style="border-color:var(--warn)"><summary><strong>${data.length} equipo${data.length === 1 ? "" : "s"} en mantención externa</strong>
      ${atrasados ? ` <span class="chip mal">${atrasados} atrasado${atrasados === 1 ? "" : "s"}</span>` : ""}</summary>
    <div class="lista" style="margin-top:8px">${data.map((m) => `
      <a class="tarjeta" href="#/equipos/${encodeURIComponent(m.equipo_id)}">
        <div class="t-top"><strong>ID ${esc(m.equipo_id)} · ${esc(m.destino)}</strong>${vencido(m) ? `<span class="chip mal">Atrasado</span>` : ""}</div>
        <div class="muted small">${conIcono("calendario", `Salió ${fecha(m.fecha_salida)} · ${txtDias(diasFuera(m))} fuera${m.fecha_estimada ? ` · Retorno estimado ${fecha(m.fecha_estimada)}` : ""}`)}</div>
      </a>`).join("")}</div></details>`;
}

async function cargarExterna(e) {
  const c = $("#mext");
  if (!c) return;
  const { data, error } = await sb.from("mantenciones_externas").select("*").eq("equipo_id", e.id).order("fecha_salida", { ascending: false });
  if (error) { c.hidden = true; return; } // tabla aún no creada en Supabase
  const abierta = data.find((m) => !m.fecha_retorno);
  const pasadas = data.filter((m) => m.fecha_retorno);
  const estadosRetorno = unicos([...(OPC.estado || []), "En mantención", "Terminado", "Entregado"]).filter((x) => x !== "En mantención externa");
  c.innerHTML = `<h2>Mantención externa</h2>
    ${abierta ? `
      <div class="t-top"><strong>Fuera del taller: ${esc(abierta.destino)}</strong>
        ${vencido(abierta) ? `<span class="chip mal">Atrasado</span>` : `<span class="chip warn">Fuera</span>`}</div>
      <dl class="datos">
        <dt>Salió</dt><dd>${fecha(abierta.fecha_salida)} (${txtDias(diasFuera(abierta))})</dd>
        <dt>Retorno estimado</dt><dd>${abierta.fecha_estimada ? fecha(abierta.fecha_estimada) : '<span class="muted">—</span>'}</dd>
        ${abierta.contacto ? `<dt>Contacto</dt><dd>${esc(abierta.contacto)}</dd>` : ""}
        ${abierta.guia_salida ? `<dt>Guía de despacho</dt><dd>${esc(abierta.guia_salida)}</dd>` : ""}
        ${abierta.motivo ? `<dt>Motivo</dt><dd style="white-space:pre-wrap">${esc(abierta.motivo)}</dd>` : ""}
      </dl>
      <div class="botones"><button type="button" class="primary" id="mx-retorno">Registrar retorno</button></div>`
    : `<p class="muted small" style="margin:0 0 8px">El equipo está en el taller.</p>
       <div class="botones"><button type="button" id="mx-enviar">Enviar a mantención externa</button></div>`}
    ${pasadas.length ? `<details style="margin-top:10px"><summary class="small">Envíos anteriores (${pasadas.length})</summary>
      ${pasadas.map((m) => `<div style="padding:6px 0;border-top:1px solid var(--line)">
        <strong>${esc(m.destino)}</strong> <span class="muted small">· ${fecha(m.fecha_salida)} → ${fecha(m.fecha_retorno)} (${txtDias(diasFuera(m))})</span>
        ${m.motivo ? `<div class="small">Motivo: ${esc(m.motivo)}</div>` : ""}
        ${m.notas_retorno ? `<div class="small">Al volver: ${esc(m.notas_retorno)}</div>` : ""}</div>`).join("")}</details>` : ""}

    <dialog id="dlg-mx-env"><form method="dialog" id="form-mx-env">
      <h2>Enviar a mantención externa</h2>
      <label for="mx-dest" class="req">¿A dónde va?</label><input id="mx-dest" placeholder="Taller o empresa" required>
      <label for="mx-cont">Contacto</label><input id="mx-cont" placeholder="Nombre / teléfono">
      <div class="grid2">
        <div><label for="mx-sal" class="req">Fecha de salida</label><input id="mx-sal" type="date" value="${hoy()}"></div>
        <div><label for="mx-est">Retorno estimado</label><input id="mx-est" type="date"></div>
      </div>
      <label for="mx-guia">N° guía de despacho</label><input id="mx-guia">
      <label for="mx-mot">Motivo / qué se le hará</label><textarea id="mx-mot" rows="3"></textarea>
      <p class="muted small">El equipo quedará en estado "En mantención externa".</p>
      <div class="pie"><button type="button" data-cerrar>Cancelar</button><button class="primary" type="submit">Registrar salida</button></div>
    </form></dialog>
    <dialog id="dlg-mx-ret"><form method="dialog" id="form-mx-ret">
      <h2>Registrar retorno</h2>
      <label for="mx-fret" class="req">Fecha de retorno</label><input id="mx-fret" type="date" value="${hoy()}">
      <label for="mx-gret">N° guía de retorno</label><input id="mx-gret">
      <label for="mx-nret">¿Qué se le hizo? / observaciones</label><textarea id="mx-nret" rows="3"></textarea>
      <label for="mx-eret">Estado del equipo al volver</label><select id="mx-eret">
        ${estadosRetorno.map((x) => `<option${x === "En mantención" ? " selected" : ""}>${esc(x)}</option>`).join("")}</select>
      <div class="pie"><button type="button" data-cerrar>Cancelar</button><button class="primary" type="submit">Registrar retorno</button></div>
    </form></dialog>`;
  $$("[data-cerrar]", c).forEach((b) => (b.onclick = () => b.closest("dialog").close()));
  if ($("#mx-enviar", c)) $("#mx-enviar", c).onclick = () => $("#dlg-mx-env").showModal();
  if ($("#mx-retorno", c)) $("#mx-retorno", c).onclick = () => $("#dlg-mx-ret").showModal();
  $("#form-mx-env", c).onsubmit = async (ev) => {
    ev.preventDefault();
    const destino = $("#mx-dest").value.trim(), sal = $("#mx-sal").value, est = $("#mx-est").value;
    if (!destino) return aviso("Indica a dónde va el equipo.", true);
    if (!sal) return aviso("Indica la fecha de salida.", true);
    if (est && est < sal) return aviso("El retorno estimado no puede ser antes de la salida.", true);
    const { error } = await sb.from("mantenciones_externas").insert({
      equipo_id: e.id, empresa_id: e.empresa_id, destino, contacto: $("#mx-cont").value.trim() || null,
      fecha_salida: sal, fecha_estimada: est || null, guia_salida: $("#mx-guia").value.trim() || null,
      motivo: $("#mx-mot").value.trim() || null,
    });
    if (error) return aviso(msgError(error), true);
    $("#dlg-mx-env").close();
    aviso("Salida registrada.");
    ficha(e.id, true);
  };
  $("#form-mx-ret", c).onsubmit = async (ev) => {
    ev.preventDefault();
    const fret = $("#mx-fret").value;
    if (!fret) return aviso("Indica la fecha de retorno.", true);
    if (fret < abierta.fecha_salida) return aviso("La fecha de retorno es anterior a la salida.", true);
    const { error } = await sb.from("mantenciones_externas").update({
      fecha_retorno: fret, guia_retorno: $("#mx-gret").value.trim() || null,
      notas_retorno: $("#mx-nret").value.trim() || null, estado_retorno: $("#mx-eret").value,
    }).eq("id", abierta.id);
    if (error) return aviso(msgError(error), true);
    $("#dlg-mx-ret").close();
    aviso("Retorno registrado.");
    ficha(e.id, true);
  };
}

// Fotos y videos (tablas fotos_equipo y videos_equipo; ver js/medios.js)
const TABLA = { foto: "fotos_equipo", video: "videos_equipo" };
async function cargarMedios(id) {
  const [f, v] = await Promise.all([
    sb.from("fotos_equipo").select("*").eq("equipo_id", id).order("creado_en"),
    sb.from("videos_equipo").select("*").eq("equipo_id", id).order("creado_en"),
  ]);
  if (f.error || v.error) { aviso(msgError(f.error || v.error), true); return; }
  const cf = $("#fotos"), cv = $("#videos");
  if (!cf || !cv) return; // el usuario cambió de pantalla
  await pintarMedios({
    bucket: BUCKET, cf, cv, alt: "Foto del equipo", vacioFotos: "Sin fotos.", vacioVideos: "Sin videos.",
    items: [...f.data.map((x) => ({ ...x, tipo: "foto" })), ...v.data.map((x) => ({ ...x, tipo: "video" }))],
    puedeQuitar: () => esAdmin(), marca: (x) => `${TABLA[x.tipo]}:${x.id}`,
    alQuitar: async (x) => {
      if (await borrarMedio(BUCKET, x, () => sb.from(TABLA[x.tipo]).delete().eq("id", x.id).select("id"))) cargarMedios(id);
    },
  });
  marcarMedios();
}

async function subirArchivos(e, files, tipo) {
  await subirMedios({
    bucket: BUCKET, carpeta: `${e.empresa_id}/${e.id}`, files, tipo,
    registrar: (ruta, t) => sb.from(TABLA[t]).insert({ equipo_id: e.id, ruta }),
  });
  if ($("#fotos")) cargarMedios(e.id);
}

// Impresora del taller (3nStar RPT004): servicio impresora-taller/ en el PC del taller, que imprime con el QR
// nativo de la impresora. En ese PC se le habla directo; desde el celular u otro PC, por la cola en Supabase.
const IMPRESORA_LOCAL = "http://127.0.0.1:9101";
// Misma clave que usaba Control Equipos (mismo dominio): el PC del taller ya queda reconocido.
const marcaLocal = () => { try { localStorage.setItem("impresora_local", "1"); } catch (_) {} };
const esPcTaller = () => { try { return localStorage.getItem("impresora_local") === "1"; } catch (_) { return false; } };

const datosEtiqueta = (e) => ({
  qr: linkEquipo(e.id),
  id: e.id,
  cliente: e.clientes?.nombre || "",
  fecha: fechaHora(e.creado_en),
  empresa: (H.empresa?.nombre || "").toUpperCase(),
  copias: 1,
});

async function imprimirLocal(e) {
  const r = await fetch(IMPRESORA_LOCAL + "/imprimir", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(datosEtiqueta(e)),
    signal: AbortSignal.timeout(6000),
  });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "error " + r.status);
}

// Deja la etiqueta en la cola y espera hasta 15 s a que el PC del taller la retire.
async function imprimirNube(e) {
  const { data, error } = await sb.from("cola_impresion")
    .insert({ empresa_id: e.empresa_id, datos: datosEtiqueta(e) }).select("id").single();
  if (error) { aviso(msgError(error), true); return; }
  aviso("Enviando a la impresora del taller…");
  for (let i = 0; i < 10; i++) {
    await new Promise((ok) => setTimeout(ok, 1500));
    const { data: q, error: err } = await sb.from("cola_impresion").select("id").eq("id", data.id).maybeSingle();
    if (!err && !q) { aviso("Etiqueta impresa en el taller."); return; }
  }
  // Se saca de la cola para que no salga de sorpresa cuando se encienda el PC
  await sb.from("cola_impresion").delete().eq("id", data.id);
  aviso("La impresora del taller no respondió. ¿Está encendido el PC del taller?", true);
}

async function imprimirEtiqueta(e) {
  try {
    await imprimirLocal(e);
    marcaLocal();
    aviso("Etiqueta enviada a la impresora.");
    return;
  } catch (_) {
    if (esPcTaller()) { aviso("La impresora del taller no responde. ¿Está encendida y con papel?", true); return; }
  }
  await imprimirNube(e);
}

async function eliminarEquipo(e) {
  if (!confirm(`¿Eliminar el equipo ${e.id} (${nombreCliente(e)}) con todas sus fotos y videos? No se puede deshacer.`)) return;
  const [f, v] = await Promise.all([
    sb.from("fotos_equipo").select("ruta").eq("equipo_id", e.id),
    sb.from("videos_equipo").select("ruta").eq("equipo_id", e.id),
  ]);
  const { error } = await sb.from("equipos").delete().eq("id", e.id);
  if (error) { aviso(msgError(error), true); return; }
  const rutasArch = [...(f.data || []), ...(v.data || [])].map((x) => x.ruta);
  if (rutasArch.length) await sb.storage.from(BUCKET).remove(rutasArch);
  aviso("Equipo eliminado.");
  location.hash = "#/equipos";
}

// ---------- Formulario ----------
function campoHTML(c, val) {
  const id = "f-" + c.k;
  const lab = `<label for="${id}">${esc(c.l)}</label>`;
  if (c.area) return `${lab}<textarea id="${id}" name="${c.k}">${esc(val)}</textarea>`;
  const lst = c.op ? ` list="dl-${c.op}"` : "";
  const dl = c.op ? `<datalist id="dl-${c.op}">${opciones(c.op).map((o) => `<option value="${esc(o)}">`).join("")}</datalist>` : "";
  return `${lab}<input id="${id}" name="${c.k}" type="text" autocomplete="off"${lst} value="${esc(val)}">${dl}`;
}

async function formulario(id) {
  cargando();
  let e = null;
  if (id) {
    e = await buscarEquipo(id);
    if (e === CAMBIO) return;
    if (!e) { vista(`<a href="#/equipos" class="volver">← Equipos</a><p class="vacio">No existe un equipo con ID ${esc(id)}.</p>`); return; }
  }
  if (!equipos.length) await cargarEquipos();
  const [clientes, pers] = await Promise.all([
    clientesEmpresa(),
    sb.from("personal").select("*").eq("empresa_id", H.empresa.id).order("nombre"),
  ]);
  const volver = e ? "#/equipos/" + encodeURIComponent(e.id) : "#/equipos";
  // Encargados: se eligen del personal con un clic. Un nombre escrito a mano antes (que no está en Personal) se conserva.
  const yaEran = (e?.encargados || "").split(",").map((x) => x.trim()).filter(Boolean);
  const personal = (pers.data || []).filter((p) => p.activo || yaEran.includes(p.nombre));
  personal.push(...yaEran.filter((n) => !personal.some((p) => p.nombre === n)).map((nombre) => ({ nombre })));
  const val = (k) => (e ? e[k] ?? "" : "");
  const estados = opciones("estado");
  const estadoActual = e ? e.estado ?? "" : (estados[0] || "");
  const v = vista(`
    <a href="${volver}" class="volver">← Volver</a>
    <h1>${e ? `Editar equipo ${esc(e.id)}` : "Nuevo equipo"}</h1>
    <form id="form-equipo" novalidate>
      <div class="panel"><h2>Datos del equipo</h2>
        <label for="f-cliente" class="req">Cliente</label>
        ${campoCliente("f-cliente", clientes.find((c) => c.id === e?.cliente_id))}
        <div class="grid2">${GENERAL.filter((c) => c.k !== "encargados").map((c) => `<div>${campoHTML(c, val(c.k))}</div>`).join("")}</div>
        <label>Encargado/s</label>
        <div class="checks" id="f-encargados">${checksPersonal(personal, yaEran, "nombre")
          || `<span class="muted small">No hay personal registrado. ${esAdmin() ? `<a href="#/admin/personal">Agregar personal</a>` : "Pide al administrador que lo agregue."}</span>`}</div>
        <input type="hidden" name="encargados" value="${esc(yaEran.join(", "))}">
      </div>
      <div class="panel"><h2>Mediciones</h2><div class="medidas-form">
        ${MEDICIONES.map(([k, l]) => `<div><label for="f-${k}">${l}</label>
          <input id="f-${k}" name="${k}" type="text" inputmode="decimal" autocomplete="off"
            value="${e && e[k] != null ? esc(String(e[k]).replace(".", ",")) : ""}"></div>`).join("")}
      </div></div>
      <div class="panel"><h2>Componentes</h2>
        <div class="grid2">${COMPONENTES.map((c) => `<div>${campoHTML(c, val(c.k))}</div>`).join("")}</div></div>
      <div class="panel"><h2>Proceso y estado</h2>
        ${CIERRE.map((c) => campoHTML(c, val(c.k))).join("")}
        <label for="f-estado">Estado</label>
        <select id="f-estado" name="estado"><option value="">(sin estado)</option>
          ${unicos([...estados, estadoActual]).map((o) => `<option${o === estadoActual ? " selected" : ""}>${esc(o)}</option>`).join("")}
        </select></div>
      <div class="panel"><h2>Fotos y videos</h2>
        <div class="acciones" style="margin:0">
          <label class="btn subir">+ Agregar fotos<input type="file" data-medio="foto" accept="image/*" multiple></label>
          <label class="btn subir">Tomar foto<input type="file" data-medio="foto" accept="image/*" capture="environment"></label>
          <label class="btn subir">+ Agregar videos<input type="file" data-medio="video" accept="video/*" multiple></label>
          <label class="btn subir">Grabar video<input type="file" data-medio="video" accept="video/*" capture="environment"></label></div>
        <p class="muted small" id="f-medios" style="margin:6px 0 0"></p>
        <p class="muted small" style="margin:6px 0 0">Opcional. Se suben al guardar${e ? " y se suman a los que ya tiene" : ""}. Máximo 50 MB por video.</p></div>
      <div class="guardar"><a class="btn" href="${volver}">Cancelar</a>
        <button type="submit" class="primary" id="btn-guardar">${e ? "Guardar cambios" : "Guardar equipo"}</button></div>
    </form>`);
  activarCampoCliente($("#f-cliente", v));
  fotosPersonal($("#f-encargados", v));
  $("#f-encargados", v).onchange = () => {
    $("[name=encargados]", v).value = $$("#f-encargados input:checked").map((i) => i.value).join(", ");
  };
  $("#f-cliente", v).focus();
  // Fotos y videos elegidos (de la galería o de la cámara); se suben después de guardar el equipo
  const medios = { foto: [], video: [] };
  $$("[data-medio]", v).forEach((inp) => (inp.onchange = () => {
    medios[inp.dataset.medio].push(...inp.files);
    inp.value = "";
    const n = (k, uno, varios) => medios[k].length ? `${medios[k].length} ${medios[k].length === 1 ? uno : varios}` : "";
    $("#f-medios").textContent = "✓ " + [n("foto", "foto", "fotos"), n("video", "video", "videos")].filter(Boolean).join(" y ");
  }));

  $("#form-equipo", v).onsubmit = async (ev) => {
    ev.preventDefault();
    const f = ev.target;
    const cliente_id = await clienteElegido($("#f-cliente"));
    if (cliente_id === undefined) return;
    if (!cliente_id) { aviso("Falta el cliente.", true); $("#f-cliente").focus(); return; }
    const datos = { cliente_id };
    for (const c of TEXTO) {
      const x = (f.elements[c.k]?.value ?? "").trim();
      datos[c.k] = x === "" ? null : x;
    }
    for (const [k, l] of MEDICIONES) {
      const x = f.elements[k].value.trim().replace(",", ".");
      if (x === "") { datos[k] = null; continue; }
      const n = Number(x);
      if (!Number.isFinite(n)) { aviso(`La medición ${l} no es un número.`, true); f.elements[k].focus(); return; }
      datos[k] = n;
    }
    const btn = $("#btn-guardar");
    btn.disabled = true;
    const res = e
      ? await sb.from("equipos").update(datos).eq("id", e.id).select("*").single()
      : await sb.from("equipos").insert({ ...datos, empresa_id: H.empresa.id }).select("*").single();
    if (res.error) { btn.disabled = false; aviso("No se pudo guardar: " + msgError(res.error), true); return; }
    for (const t of ["foto", "video"]) if (medios[t].length) await subirArchivos(res.data, medios[t], t);
    aviso(e ? "Cambios guardados." : `Equipo ${res.data.id} creado.`);
    location.hash = "#/equipos/" + encodeURIComponent(res.data.id);
  };
}

// ---------- Escáner ----------
function extraerId(texto) {
  const t = String(texto).trim();
  const m = t.match(/#\/e\/([^/?#&]+)/) || t.match(/[#&?](?:equipo|row)=([^&]+)/);
  return m ? decodeURIComponent(m[1]) : t;
}

async function escaner() {
  vista(`<a href="#/equipos" class="volver">← Equipos</a><h1>Escanear QR</h1><div id="lector"></div>
    <p class="muted" style="text-align:center">Apunta la cámara al QR pegado en el equipo.</p>`);
  try {
    await abrirLector("lector", (texto) => { location.hash = "#/equipos/" + encodeURIComponent(extraerId(texto)); });
  } catch {
    aviso("No se pudo abrir la cámara. Revisa que la página tenga permiso de cámara (requiere HTTPS).", true);
  }
  alSalirDeVista(() => cerrarLector());
}

// ---------- Vista del cliente (solo lectura, datos limitados) ----------
async function listaCliente() {
  cargando();
  const { data, error } = await sb.rpc("mis_equipos");
  if (error) { aviso(msgError(error), true); return; }
  vista(`<h1>Mis equipos</h1>
    <input id="buscar" type="search" placeholder="Buscar por motor, estado o ID…" aria-label="Buscar">
    <div id="lista" class="lista"></div>`);
  const pintar = () => {
    const q = $("#buscar").value.trim().toLowerCase();
    const l = data.filter((e) => !q || [e.id, e.tipo_motor, e.estado, e.tipo_mantenimiento].some((v) => String(v ?? "").toLowerCase().includes(q)));
    $("#lista").innerHTML = l.length ? l.map((e) => `
      <a class="tarjeta" href="#/equipos/${encodeURIComponent(e.id)}">
        <div class="t-top"><strong>${esc(e.tipo_motor || "Equipo")}</strong>${chipEstado(e.estado)}</div>
        <div class="muted small">ID ${esc(e.id)} · ${conIcono("calendario", `Ingreso ${fecha(e.creado_en)}`)}${e.tipo_mantenimiento ? " · " + esc(e.tipo_mantenimiento) : ""}</div>
      </a>`).join("")
      : `<p class="vacio">${data.length ? "No hay equipos que coincidan." : "No tienes equipos registrados."}</p>`;
  };
  pintar();
  $("#buscar").oninput = pintar;
}

async function fichaCliente(id) {
  cargando();
  const { data, error } = await sb.rpc("mis_equipos");
  if (error) { aviso(msgError(error), true); return; }
  const f = data.find((x) => x.id === id);
  vista(`<a href="#/equipos" class="volver">← Mis equipos</a>` +
    (f ? fichaLimitadaHTML(f) + `<div class="panel"><h2>Fotos</h2><div id="fotos" class="galeria"></div></div>
      <div class="panel"><h2>Videos</h2><div id="videos" class="videos"></div></div>`
      : `<p class="vacio">Este equipo no está asociado a tu cuenta.</p>`));
  if (!f) return;
  // El cliente ve las fotos y videos de sus equipos (la base de datos solo le entrega esos); sin sesión no se ven
  const [fo, vi] = await Promise.all([
    sb.from("fotos_equipo").select("ruta").eq("equipo_id", id).order("creado_en"),
    sb.from("videos_equipo").select("ruta").eq("equipo_id", id).order("creado_en"),
  ]);
  if (!$("#fotos")) return;
  await pintarMedios({
    bucket: BUCKET, cf: $("#fotos"), cv: $("#videos"), alt: "Foto del equipo", vacioFotos: "Sin fotos.", vacioVideos: "Sin videos.",
    items: [...(fo.data || []).map((x) => ({ ...x, tipo: "foto" })), ...(vi.data || []).map((x) => ({ ...x, tipo: "video" }))],
    puedeQuitar: () => false, alQuitar: () => {},
  });
}
