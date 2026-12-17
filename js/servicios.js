// Horus · Servicios (registro de visitas: desratización, mantención, etc.)
import {
  sb, H, $, $$, esc, aviso, msgError, vista, cargando, fecha, hoy, descargarCSV,
  clientesEmpresa, nombreCSV, checksPersonal, fotosPersonal, campoCliente, activarCampoCliente, clienteElegido, opcionesServicio, esAdmin, esCliente,
  esErrorDeRed, guardarCopia, leerCopia, alSalirDeVista, siHaySenal,
} from "./nucleo.js";
import { subirMedios, pintarMedios, borrarMedio } from "./medios.js";
import { olvidarAvisos, sumar, habil } from "./calendario.js";
import { pendientes, guardarPendiente, quitarPendiente, pedirGuardadoPersistente } from "./cola.js";
import { informeServicio } from "./informe.js";
import { abrirPlanos, abrirPlanosCliente } from "./planos.js";
import { solicitudHTML, activarSolicitudes } from "./solicitudes.js";
import { conIcono, ico } from "./iconos.js";

export const rutas = [
  { patron: /^#\/servicios$/, modulo: "servicios", render: () => (esCliente() ? listaCliente() : lista()) },
  { patron: /^#\/servicios\/nuevo$/, modulo: "servicios", acceso: "staff", render: () => formulario(null) },
  { patron: /^#\/servicios\/([^/]+)\/editar$/, modulo: "servicios", acceso: "staff", render: (id) => formulario(id) },
  { patron: /^#\/servicios\/([^/]+)\/siguiente$/, modulo: "servicios", acceso: "staff", render: (id) => formulario(null, id) },
];

const etiquetaTipo = (t, s) => (t === "Otros" && s.otros_detalle ? "Otros: " + s.otros_detalle : t);
const ORDINAL = ["", "primera", "segunda", "tercera", "cuarta", "quinta", "sexta", "séptima", "octava", "novena", "décima"];
const visitaTxt = (s) => (s.visitas > 1 ? `Visita ${s.visita} de ${s.visitas}` : "");
const serie = (s) => s.serie_id || s.id;
const tags = (s) => `<div class="tags">${s.tipos.map((t) => `<span class="chip info">${esc(etiquetaTipo(t, s))}</span>`).join("")}</div>`;
const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
const nPlanos = (s) => (s.servicio_archivos || []).filter((x) => x.tipo === "plano").length;

// GPS del celular al registrar un servicio. Nunca falla: si no hay ubicación, devuelve el motivo.
const ubicacionActual = () => new Promise((ok) => {
  if (!navigator.geolocation) return ok({ error: "El dispositivo no entrega ubicación" });
  navigator.geolocation.getCurrentPosition(
    (p) => ok({ lat: p.coords.latitude, lng: p.coords.longitude, precision_m: Math.round(p.coords.accuracy) }),
    (e) => ok({ error: ["", "Permiso de ubicación denegado", "Ubicación no disponible", "El GPS no respondió a tiempo"][e.code] || "Error de ubicación" }),
    { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 });
});
// Solo para el admin (la tabla servicio_ubicacion solo la lee el admin)
const ubicacionTxt = (u) => !u ? "" : u.lat != null
  ? `<div class="muted small">${conIcono("ubicacion", "Ubicación al registrar:")} <a href="https://www.google.com/maps?q=${u.lat},${u.lng}" target="_blank" rel="noopener">ver en el mapa</a>${u.precision_m != null ? ` (±${u.precision_m} m)` : ""}</div>`
  : `<div class="muted small">Sin ubicación al registrar: ${esc(u.error)}</div>`;

// ---------- Servicios guardados sin señal ----------
// Un servicio nuevo se guarda primero en el celular y después se envía. Sin señal queda pendiente y se envía solo
// cuando vuelve internet (al abrir Horus, al volver la conexión, cada minuto o con "Enviar ahora").
const hayRed = async () => !esErrorDeRed(await sb.from("empresas").select("id").limit(1));
const misPendientes = async () => (await pendientes()).filter((x) => x.usuario === H.usuario?.id);
const enCurso = new Set(); // ids que se están enviando ahora (el formulario y el envío automático no se pisan)

// Envía un servicio pendiente paso a paso, anotando cada paso en el celular. Devuelve:
// "ok" (enviado; it.fallidos = archivos que el servidor rechazó) · "red" (sin señal: sigue pendiente) · "error" (el servidor rechazó el servicio)
async function enviarPendiente(it) {
  const anotar = () => guardarPendiente(it).catch(() => {});
  if (!it.enviado) {
    const r = await siHaySenal(sb.rpc("srv_guardar", { p_id: null, p_datos: { ...it.fila, id: it.id }, p_personal: it.ops }));
    if (esErrorDeRed(r)) return "red";
    if (r.error) { it.error = msgError(r.error); await anotar(); return "error"; }
    it.enviado = true; delete it.error; await anotar();
    olvidarAvisos(); // la próxima visita del calendario puede haber cambiado
  }
  // Si no se pudo guardar la ubicación, el servicio igual queda registrado
  if (it.ubic) {
    if (esErrorDeRed(await sb.from("servicio_ubicacion").insert({ servicio_id: it.id, ...it.ubic }))) return "red";
    it.ubic = null; await anotar();
  }
  while (it.archivos.length) {
    const a = it.archivos[0];
    const ok = await subirMedios({ bucket: "servicios", carpeta: a.tipo === "foto" ? it.empresa : `${it.empresa}/${it.id}`,
      files: [a.file], tipo: a.tipo,
      registrar: (ruta, t) => (a.tipo === "foto" ? sb.from("servicios").update({ foto: ruta }).eq("id", it.id)
        : sb.from("servicio_archivos").insert({ servicio_id: it.id, ruta, tipo: t })) });
    if (!ok) {
      if (!(await hayRed())) return "red";
      it.fallidos = (it.fallidos || 0) + 1; // con señal y aun así rechazado (formato, tamaño): no se reintenta
    }
    it.archivos.shift(); await anotar();
  }
  await quitarPendiente(it.id).catch(() => {});
  return "ok";
}

// Envía los pendientes de este usuario. todos=false: salta los que el servidor ya rechazó (se reintentan con "Enviar ahora").
let enviando = false;
export async function enviarPendientes({ todos = false } = {}) {
  if (enviando || !H.usuario || !navigator.onLine) return;
  enviando = true;
  try {
    const lista = (await misPendientes()).filter((x) => !enCurso.has(x.id) && (todos || !x.error)).sort((a, b) => a.creado - b.creado);
    if (!lista.length) return;
    const { data } = await sb.auth.getSession(); // renueva la sesión vencida; si aún no hay señal, se espera
    if (!data.session) return;
    let enviados = 0, fallidos = 0, rechazados = 0;
    for (const it of lista) {
      enCurso.add(it.id);
      const r = await enviarPendiente(it).finally(() => enCurso.delete(it.id));
      if (r === "red") break;
      if (r === "error") rechazados++;
      else { enviados++; fallidos += it.fallidos || 0; }
    }
    if (enviados || rechazados) aviso([
      enviados && `${plural(enviados, "servicio guardado sin señal ya se envió", "servicios guardados sin señal ya se enviaron")}.`,
      fallidos && `${plural(fallidos, "archivo no se pudo subir", "archivos no se pudieron subir")}: agrégalos editando el servicio.`,
      rechazados && `${plural(rechazados, "servicio no se pudo enviar", "servicios no se pudieron enviar")}: revisa “Por enviar” en Servicios.`,
    ].filter(Boolean).join(" "), !!(fallidos || rechazados));
    document.dispatchEvent(new Event("horus-pendientes"));
  } finally { enviando = false; }
}

// Panel "Por enviar" arriba de la lista de servicios
async function pintarPendientes() {
  const l = (await misPendientes()).filter((x) => x.empresa === H.empresa?.id).sort((a, b) => a.creado - b.creado);
  const c = $("#pend");
  if (!c) return;
  c.innerHTML = !l.length ? "" : `<div class="panel">
    <h2>Por enviar <span class="chip mal">${l.length}</span></h2>
    <p class="muted small">Se guardaron en este celular sin señal y se envían solos cuando hay internet.
      No borres los datos del navegador hasta que se envíen.</p>
    ${l.map((x) => `<div class="tarjeta"><div class="t-top"><div><strong>${esc(x.cliente)}</strong>
        <div class="muted small">${fecha(x.fila.fecha)} · IV ${esc(x.fila.iv)}${x.enviado ? " · datos ya enviados" : ""}${x.archivos.length
          ? " · " + plural(x.archivos.length, "archivo por subir", "archivos por subir") : ""}</div></div>
        <button type="button" class="peligro chico" data-descartar="${x.id}">Descartar</button></div>
      ${x.error ? `<p class="error-txt">No se pudo enviar: ${esc(x.error)}</p>` : ""}</div>`).join("")}
    <div class="acciones" style="margin:8px 0 0"><button type="button" class="primary" id="pend-enviar">Enviar ahora</button></div></div>`;
  $$("[data-descartar]", c).forEach((b) => (b.onclick = async () => {
    const x = l.find((y) => y.id === b.dataset.descartar);
    if (!confirm(x.enviado ? "Los datos de este servicio ya están en el servidor. ¿Descartar los archivos que faltan por subir?"
      : "¿Descartar este servicio? Se pierde todo lo que se registró sin señal.")) return;
    await quitarPendiente(x.id).catch(() => {});
    pintarPendientes();
  }));
  const bEnviar = $("#pend-enviar", c);
  if (bEnviar) bEnviar.onclick = async () => {
    if (!navigator.onLine) return aviso("Todavía no hay señal. Se enviarán solos cuando vuelva.", true);
    bEnviar.disabled = true;
    aviso("Enviando…");
    await enviarPendientes({ todos: true });
    pintarPendientes();
  };
}

// Personal de la empresa. Con señal deja una copia en el celular, para poder registrar servicios sin señal.
async function personalEmpresa() {
  const r = await siHaySenal(sb.from("personal").select("*").eq("empresa_id", H.empresa.id).order("nombre"));
  if (esErrorDeRed(r)) return leerCopia("personal:" + H.empresa.id) || [];
  if (r.data) guardarCopia("personal:" + H.empresa.id, r.data);
  return r.data || [];
}

// ---------- Lista (personal) ----------
async function lista() {
  cargando();
  personalEmpresa(); // solo deja la copia lista (la lista no la usa)
  const clientes = await clientesEmpresa();
  const tipos = opcionesServicio();
  vista(`
    <div class="acciones">
      <a class="btn primary" href="#/servicios/nuevo">+ Nuevo servicio</a>
      <a class="btn" href="#/servicios/calendario">Calendario</a>
      <button type="button" id="btn-planos">Planos</button>
      <button id="btn-csv">Exportar CSV</button>
    </div>
    <div id="pend"></div>
    <div class="panel filtros">
      <div><label for="h-cli">Cliente</label><select id="h-cli"><option value="">Todos</option>
        ${clientes.map((c) => `<option value="${c.id}">${esc(c.nombre)}</option>`).join("")}</select></div>
      <div><label for="h-tipo">Servicio</label><select id="h-tipo"><option value="">Todos</option>
        ${tipos.map((t) => `<option>${esc(t)}</option>`).join("")}</select></div>
      <div><label for="h-desde">Desde</label><input type="date" id="h-desde"></div>
      <div><label for="h-hasta">Hasta</label><input type="date" id="h-hasta"></div>
      <div><label><input type="checkbox" id="h-todos"> Ver todos</label>
        <p class="muted small" style="margin:2px 0 0">También los terminados hace más de 1 mes</p></div>
    </div>
    <p class="muted small" id="conteo"></p>
    <div id="lista" class="lista"></div>`);
  let datos = [], totalPeg = {};
  const cargar = async () => {
    let q = sb.from("servicios").select("*, clientes(nombre), servicio_personal(personal_id, personal(nombre)), servicio_archivos(ruta, tipo)"
      + (esAdmin() ? ", servicio_ubicacion(lat, lng, precision_m, error)" : ""))
      .eq("empresa_id", H.empresa.id)
      .order("fecha", { ascending: false }).order("creado_en", { ascending: false }).limit(300);
    if ($("#h-cli").value) q = q.eq("cliente_id", $("#h-cli").value);
    if ($("#h-tipo").value) q = q.contains("tipos", [$("#h-tipo").value]);
    if ($("#h-desde").value) q = q.gte("fecha", $("#h-desde").value);
    if ($("#h-hasta").value) q = q.lte("fecha", $("#h-hasta").value);
    const [res, peg, pend] = await Promise.all([siHaySenal(q), siHaySenal(sb.rpc("pegajosas_por_cliente", { p_empresa: H.empresa.id })), misPendientes()]);
    if (!$("#lista")) return; // cambió de pantalla mientras cargaba
    // Sin señal: la última lista que se cargó en este celular (sin filtros), para poder iniciar la siguiente visita
    const sinRed = esErrorDeRed(res), filtrada = ["#h-cli", "#h-tipo", "#h-desde", "#h-hasta"].some((x) => $(x).value);
    const data = sinRed ? leerCopia("servicios:" + H.empresa.id) : res.data;
    if (!data) { $("#lista").innerHTML = `<p class="vacio">${esc(sinRed ? "Sin señal: no se puede cargar la lista." : msgError(res.error))}</p>`; return; }
    if (!sinRed && !filtrada) guardarCopia("servicios:" + H.empresa.id, data);
    totalPeg = Object.fromEntries((peg.data || []).map((x) => [x.cliente_id, x.total]));
    // Terminados hace más de 1 mes: la última visita de la serie es la final (N de N) y tiene más de 1 mes. Se ven con "Ver todos".
    const limite = sumar(hoy(), -1, "meses"), ultima = {};
    for (const s of data) if (!ultima[serie(s)] || s.visita > ultima[serie(s)].visita) ultima[serie(s)] = s;
    const viejas = new Set(Object.values(ultima).filter((u) => u.visita >= u.visitas && u.fecha < limite).map(serie));
    const visibles = $("#h-todos").checked ? data : data.filter((s) => !viejas.has(serie(s)));
    const ocultos = data.length - visibles.length;
    datos = visibles;
    // URLs firmadas de las fotos (bucket privado)
    const fotos = {};
    const rutas = visibles.flatMap((s) => [s.foto_obs, s.foto].filter(Boolean));
    if (rutas.length && !sinRed) {
      const f = await sb.storage.from("servicios").createSignedUrls(rutas, 3600);
      (f.data || []).forEach((d) => { if (d.signedUrl) fotos[d.path] = d.signedUrl; });
    }
    if (!$("#lista")) return; // cambió de pantalla mientras cargaba
    // Visitas que ya existen, para saber si falta iniciar la siguiente
    const hechas = new Set([...data, ...pend.map((p) => ({ ...p.fila, id: p.id }))].map((s) => serie(s) + ":" + s.visita));
    const falta = (s) => s.visita < s.visitas && !hechas.has(serie(s) + ":" + (s.visita + 1));
    const archivos = (s) => {
      const nv = s.servicio_archivos.filter((x) => x.tipo === "video").length, na = s.servicio_archivos.filter((x) => x.tipo === "audio").length;
      return nv || na ? `<div class="muted small">${[nv && plural(nv, "video", "videos"), na && plural(na, "audio", "audios")].filter(Boolean).join(" · ")}
        · <a href="#/servicios/${s.id}/editar">ver</a></div>` : "";
    };
    $("#conteo").textContent = (sinRed ? "Sin señal: es la última lista guardada en este celular. " : "")
      + `${plural(visibles.length, "servicio", "servicios")}${data.length === 300 ? " (máximo mostrado)" : ""}`
      + (ocultos ? ` · ${ocultos} oculto${ocultos === 1 ? "" : "s"} por estar terminado${ocultos === 1 ? "" : "s"} hace más de 1 mes (marca “Ver todos”)` : "");
    $("#lista").innerHTML = visibles.length ? visibles.map((s) => `
      <div class="tarjeta">
        <div class="t-top">
          <div><strong>${conIcono("cliente", esc(s.clientes?.nombre))}</strong><div class="muted small">${conIcono("calendario", fecha(s.fecha))}${s.iv ? " · IV " + esc(s.iv) : ""}${s.csi ? " · CSI " + esc(s.csi) : ""}${s.visitas > 1 ? " · " + visitaTxt(s) : ""}</div></div>
          <div class="acciones" style="margin:0">
            <a class="btn chico" href="#/servicios/${s.id}/editar">Editar</a>
            <button type="button" class="chico" data-pdf="${s.id}">Informe PDF</button>
            <button type="button" class="chico" data-planos="${s.id}">Planos${nPlanos(s) ? " · " + nPlanos(s) : ""}</button>
            ${falta(s) ? `<a class="btn primary chico" href="#/servicios/${s.id}/siguiente">Iniciar ${ORDINAL[s.visita + 1] || "siguiente"} visita</a>` : ""}
            ${esAdmin() ? `<button class="peligro chico" data-del="${s.id}">Eliminar</button>` : ""}
            ${solicitudHTML("servicios", s.id, `Servicio ${fecha(s.fecha)} · ${s.clientes?.nombre || ""}`)}
          </div>
        </div>
        ${tags(s)}
        <div class="muted small">${conIcono("personas", `Personal: ${s.servicio_personal.map((x) => esc(x.personal?.nombre)).join(", ") || "—"}`)}</div>
        ${ubicacionTxt(s.servicio_ubicacion)}
        ${falta(s) && s.proxima_fecha ? `<div class="muted small"><span class="dato">${ico("reloj")}<span>${ORDINAL[s.visita + 1] ? ORDINAL[s.visita + 1][0].toUpperCase() + ORDINAL[s.visita + 1].slice(1) : "Siguiente"} visita: <b>${fecha(s.proxima_fecha)}</b></span></span></div>` : ""}
        ${s.pegajosas_agregadas || s.pegajosas_quitadas ? `<div class="muted small">Pegajosas: +${s.pegajosas_agregadas} / −${s.pegajosas_quitadas} · el cliente tiene ${totalPeg[s.cliente_id] ?? "—"}</div>` : ""}
        ${s.observaciones ? `<p style="margin:8px 0 0;white-space:pre-wrap"><span class="muted small">${conIcono("nota", "Observaciones internas:")}</span> ${esc(s.observaciones)}</p>` : ""}
        ${archivos(s)}
        ${[[s.foto_obs, "Foto de las observaciones del IV"], [s.foto, "Foto del IV"]].filter(([r]) => fotos[r]).map(([r, alt]) =>
          `<a href="${esc(fotos[r])}" target="_blank" rel="noopener"><img src="${esc(fotos[r])}" alt="${alt}" title="${alt}"
          loading="lazy" style="margin:8px 8px 0 0;max-width:160px;max-height:120px;border-radius:8px;object-fit:cover"></a>`).join("")}
      </div>`).join("") : `<p class="vacio">${ocultos ? "No hay servicios en curso ni terminados en el último mes." : "Sin servicios registrados."}</p>`;
    activarSolicitudes($("#lista"));
    $$("#lista [data-planos]").forEach((b) => (b.onclick = () => {
      const x = datos.find((y) => y.id === b.dataset.planos);
      if (x) abrirPlanos(x, cargar);
    }));
    $$("#lista [data-pdf]").forEach((b) => (b.onclick = () => {
      const x = datos.find((y) => y.id === b.dataset.pdf);
      if (x) informeServicio(x.serie_id || x.id);
    }));
    $$("#lista [data-del]").forEach((b) => (b.onclick = async () => {
      if (!confirm("¿Eliminar este servicio? No se puede deshacer.")) return;
      const x = datos.find((y) => y.id === b.dataset.del);
      const rutas = [x?.foto, x?.foto_obs, ...(x?.servicio_archivos || []).map((a) => a.ruta)].filter(Boolean);
      const { error: e } = await sb.from("servicios").delete().eq("id", b.dataset.del);
      if (e) aviso(msgError(e), true);
      else {
        if (rutas.length) await sb.storage.from("servicios").remove(rutas); // los archivos solo se borran si el servicio ya no existe
        aviso("Servicio eliminado.");
      }
      cargar();
    }));
  };
  ["#h-cli", "#h-tipo", "#h-desde", "#h-hasta", "#h-todos"].forEach((s) => ($(s).onchange = cargar));
  const alEnviar = () => { pintarPendientes(); cargar(); };
  document.addEventListener("horus-pendientes", alEnviar);
  alSalirDeVista(() => document.removeEventListener("horus-pendientes", alEnviar));
  pintarPendientes();
  $("#btn-planos").onclick = () => abrirPlanosCliente($("#h-cli").value || null, cargar);
  $("#btn-csv").onclick = () => descargarCSV(nombreCSV("servicios", "h"),
    ["Fecha", "IV", "CSI", "Visita", "Próxima visita", "Cliente", "Tipos", "Otros", "Personal",
      "Pegajosas agregadas", "Pegajosas quitadas", "Pegajosas del cliente", "Observaciones internas"],
    datos.map((s) => [s.fecha, s.iv, s.csi, `${s.visita} de ${s.visitas}`, s.proxima_fecha, s.clientes?.nombre, s.tipos, s.otros_detalle,
      s.servicio_personal.map((x) => x.personal?.nombre), s.pegajosas_agregadas, s.pegajosas_quitadas, totalPeg[s.cliente_id] ?? 0, s.observaciones]));
  cargar();
}

// ---------- Formulario ----------
// id: editar ese servicio · desde: nueva visita que sigue a ese servicio
async function formulario(id, desde = null) {
  cargando();
  let s = { cliente_id: "", fecha: hoy(), tipos: [], otros_detalle: "", observaciones: "", ops: [], iv: "", visita: 1, visitas: 1, serie_id: null,
    foto: null, pegajosas_agregadas: 0, pegajosas_quitadas: 0, proxima_fecha: null };
  if (id || desde) {
    const r = await siHaySenal(sb.from("servicios").select("*, servicio_personal(personal_id)").eq("id", id || desde).maybeSingle());
    // Sin señal se puede iniciar la siguiente visita con la última lista guardada; editar necesita internet
    const sinRed = esErrorDeRed(r);
    const data = sinRed && desde ? (leerCopia("servicios:" + H.empresa.id) || []).find((x) => x.id === desde) : r.data;
    if (!data) {
      vista(`<a href="#/servicios" class="volver">← Servicios</a><p class="vacio">${sinRed
        ? "Sin señal: para editar un servicio necesitas internet." : "No se encontró el servicio."}</p>`);
      return;
    }
    s = { ...data, ops: data.servicio_personal.map((x) => x.personal_id) };
    // Siguiente visita: mismo cliente, servicio y personal, en la fecha que se programó; lo demás nuevo. SEAP ya no se ofrece.
    if (desde) s = { ...s, id: undefined, fecha: data.proxima_fecha || hoy(), iv: "", csi: "", observaciones: "", foto: null, foto_obs: null,
      tipos: data.tipos.filter((t) => t !== "SEAP"), sanitizacion_id: null, estanques: null,
      pegajosas_agregadas: 0, pegajosas_quitadas: 0, proxima_fecha: null, visita: data.visita + 1, serie_id: serie(data) };
  }
  const [clientes, pers, arch] = await Promise.all([
    clientesEmpresa(),
    personalEmpresa(),
    id ? sb.from("servicio_archivos").select("*").eq("servicio_id", id).order("creado_en") : { data: [] },
  ]);
  let archivos = arch.data || [];
  const personal = pers.filter((p) => p.activo || s.ops.includes(p.id));
  // En un servicio nuevo, quien lo registra aparece marcado si está vinculado a Personal
  const marcados = id || desde ? s.ops : personal.filter((p) => p.activo && p.usuario_id === H.usuario.id).map((p) => p.id);
  const tipos = [...new Set([...opcionesServicio(), ...s.tipos])];
  const siguiente = ORDINAL[s.visita + 1] || "siguiente";
  const campoFoto = (k, titulo, nota) => `
      <label>${titulo} <span class="muted small">(${nota})</span>${s[k] ? ` <span class="muted small">· ya tiene una; elige otra para reemplazarla</span>` : ""}</label>
      <div class="acciones" style="margin:0;align-items:center">
        <label class="btn subir">Tomar foto<input type="file" data-foto="${k}" accept="image/*" capture="environment"></label>
        <label class="btn subir">Elegir de la galería<input type="file" data-foto="${k}" accept="image/*"></label>
        <span class="muted small" id="nombre-${k}"></span></div>`;
  const v = vista(`
    <a href="#/servicios" class="volver">← Servicios</a>
    <h1>${id ? "Editar servicio" : desde ? `${ORDINAL[s.visita] ? ORDINAL[s.visita][0].toUpperCase() + ORDINAL[s.visita].slice(1) : "Siguiente"} visita` : "Nuevo servicio"}</h1>
    <form id="form-srv" class="panel" novalidate>
      <label for="f-cliente" class="req">Cliente</label>
      ${campoCliente("f-cliente", clientes.find((c) => c.id === s.cliente_id))}
      <div class="grid2">
        <div><label for="f-fecha" class="req">Fecha</label><input id="f-fecha" type="date" value="${s.fecha}"></div>
        <div><label for="f-iv" class="req">IV (informe de visita)</label><input id="f-iv" inputmode="numeric" pattern="[0-9]{4,}" placeholder="Mínimo 4 números" value="${esc(s.iv || "")}"></div>
        <div><label for="f-visitas" class="req">Número de visitas</label><input id="f-visitas" type="number" inputmode="numeric" min="${s.visita}" step="1" value="${s.visitas}"></div>
        <div id="csi-box" ${s.visita === s.visitas ? "" : "hidden"}><label for="f-csi" class="req">CSI (última visita)</label>
          <input id="f-csi" inputmode="numeric" maxlength="5" pattern="[0-9]{5}" placeholder="5 números" value="${esc(s.csi || "")}"></div>
        <div id="prox-box" ${s.visita < s.visitas ? "" : "hidden"}><label for="f-prox" class="req">Fecha de la ${siguiente} visita</label>
          <input id="f-prox" type="date" value="${esc(s.proxima_fecha || "")}">
          <p class="muted small" style="margin:4px 0 0">De lunes a viernes: si cae sábado pasa al viernes y si cae domingo, al lunes.</p></div>
        <div><label>Esta visita</label><p style="margin:8px 0">${s.visita}${s.visita > 1 ? ` <span class="muted small">(${ORDINAL[s.visita] || "siguiente"} visita)</span>` : ""}</p></div>
      </div>
      <label class="req">Personal</label>
      <div class="checks" id="f-ops">
        ${checksPersonal(personal, marcados)
          || `<span class="muted small">No hay personal registrado. ${esAdmin() ? `<a href="#/admin/personal">Agregar personal</a>` : "Pide al administrador que lo agregue."}</span>`}
      </div>
      <label class="req">Tipo de servicio</label>
      <div class="checks" id="f-tipos">
        ${tipos.map((t) => `<label><input type="checkbox" value="${esc(t)}"${s.tipos.includes(t) ? " checked" : ""}>${esc(t)}</label>`).join("")}
      </div>
      <div id="otros-box" ${s.tipos.includes("Otros") ? "" : "hidden"}>
        <label for="f-otros" class="req">Especifica "Otros"</label><input id="f-otros" value="${esc(s.otros_detalle)}">
      </div>
      <div class="grid2">
        <div><label for="f-peg-mas">Pegajosas agregadas</label>
          <input id="f-peg-mas" type="number" inputmode="numeric" min="0" step="1" value="${s.pegajosas_agregadas || 0}"></div>
        <div><label for="f-peg-menos">Pegajosas quitadas</label>
          <input id="f-peg-menos" type="number" inputmode="numeric" min="0" step="1" value="${s.pegajosas_quitadas || 0}"></div>
      </div>
      <p class="muted small" id="f-peg-total" style="margin:4px 0 0"></p>
      <label for="f-obs">Observaciones internas <span class="muted small">(no las ve el cliente)</span></label>
      <textarea id="f-obs" rows="3">${esc(s.observaciones || "")}</textarea>
      <div id="srv-audios"></div>
      <div id="f-audios"></div>
      <div class="acciones" style="margin:0;align-items:center">
        <button type="button" id="f-grabar">Grabar audio</button>
        <label class="btn subir">Subir audio<input type="file" id="f-audio" accept="audio/*" multiple></label></div>
      <label>Videos</label>
      <div id="srv-videos" class="videos"></div>
      <div class="acciones" style="margin:0;align-items:center">
        <label class="btn subir">+ Agregar videos<input type="file" data-video accept="video/*" multiple></label>
        <label class="btn subir">Grabar video<input type="file" data-video accept="video/*" capture="environment"></label>
        <span class="muted small" id="f-videos-n"></span></div>
      <p class="muted small" style="margin:4px 0 0">Máximo 50 MB por video.</p>
      ${campoFoto("foto", "Foto", "el IV completo y otras cosas, opcional")}
      ${!id && !esAdmin() ? `<p class="muted small">Al guardar se registra tu ubicación actual (solo la ve la administración).</p>` : ""}
      <div class="guardar"><a class="btn" href="#/servicios">Cancelar</a>
        <button class="primary" type="submit" id="btn-guardar">${id ? "Guardar cambios" : "Guardar servicio"}</button></div>
    </form>`);
  fotosPersonal($("#f-ops", v));
  activarCampoCliente($("#f-cliente", v));

  // Pegajosas: el total del cliente sin contar esta visita, y cómo queda con ella
  let previo = null;
  const num = (sel) => Number($(sel).value) || 0;
  const mostrarPeg = () => {
    if (previo == null) { $("#f-peg-total").textContent = ""; return; }
    $("#f-peg-total").textContent = `El cliente tenía ${plural(previo, "pegajosa", "pegajosas")}; con esta visita quedan ${previo + num("#f-peg-mas") - num("#f-peg-menos")}.`;
  };
  const pintarPeg = async () => {
    const cid = $("#f-cliente").dataset.id;
    previo = null;
    if (cid) {
      let q = sb.from("servicios").select("pegajosas_agregadas, pegajosas_quitadas").eq("cliente_id", cid);
      if (id) q = q.neq("id", id);
      const { data, error } = await siHaySenal(q);
      if (!$("#f-peg-total") || $("#f-cliente").dataset.id !== cid) return; // cambió de pantalla o de cliente
      if (!error) previo = data.reduce((t, x) => t + x.pegajosas_agregadas - x.pegajosas_quitadas, 0);
    }
    mostrarPeg();
  };
  $("#f-cliente", v).onchange = pintarPeg;
  $("#f-peg-mas", v).oninput = $("#f-peg-menos", v).oninput = mostrarPeg;
  pintarPeg();

  // CSI en la última visita (N de N); si faltan visitas, se pide la fecha de la siguiente
  $("#f-visitas", v).oninput = () => {
    const ultima = Number($("#f-visitas").value) === s.visita;
    $("#csi-box").hidden = !ultima;
    $("#prox-box").hidden = ultima;
  };
  $("#f-prox", v).onchange = () => {
    const x = $("#f-prox"), h = x.value && habil(x.value);
    if (h && h !== x.value) { aviso(`${fecha(x.value)} cae ${h < x.value ? "sábado" : "domingo"}: la visita queda el ${fecha(h)}.`); x.value = h; }
  };

  // Foto del IV: de la cámara o de la galería (la última que se elija)
  const elegidas = {};
  $$("[data-foto]", v).forEach((inp) => (inp.onchange = () => {
    const k = inp.dataset.foto;
    elegidas[k] = inp.files[0] || elegidas[k];
    inp.value = "";
    $("#nombre-" + k).textContent = elegidas[k] ? "✓ " + elegidas[k].name : "";
  }));

  // Videos nuevos (galería o cámara): se suben al guardar
  const videos = [];
  $$("[data-video]", v).forEach((inp) => (inp.onchange = () => {
    videos.push(...inp.files);
    inp.value = "";
    $("#f-videos-n").textContent = videos.length ? "✓ " + plural(videos.length, "video nuevo", "videos nuevos") : "";
  }));

  // Audios nuevos (grabados aquí o subidos): se escuchan antes de guardar y se suben al guardar
  const audios = [];
  const pintarAudios = () => {
    const c = $("#f-audios");
    if (!c) return;
    c.innerHTML = audios.map((a, i) => `<div class="audio-item"><audio controls src="${a.url}"></audio>
      <button type="button" class="chico" data-quitar-audio="${i}">Quitar</button></div>`).join("");
  };
  const agregarAudio = (file) => { audios.push({ file, url: URL.createObjectURL(file) }); pintarAudios(); };
  $("#f-audios", v).onclick = (ev) => {
    const i = ev.target.closest("[data-quitar-audio]")?.dataset.quitarAudio;
    if (i == null) return;
    URL.revokeObjectURL(audios[i].url);
    audios.splice(Number(i), 1);
    pintarAudios();
  };
  $("#f-audio", v).onchange = (ev) => { [...ev.target.files].forEach(agregarAudio); ev.target.value = ""; };
  let rec = null;
  $("#f-grabar", v).onclick = async () => {
    const b = $("#f-grabar");
    if (rec) { rec.stop(); return; }
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) return aviso("Este navegador no puede grabar audio. Usa “Subir audio”.", true);
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
    catch { return aviso("No se pudo usar el micrófono. Revisa el permiso del navegador para este sitio.", true); }
    const trozos = [];
    rec = new MediaRecorder(stream);
    rec.ondataavailable = (e) => { if (e.data.size) trozos.push(e.data); };
    rec.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      const tipo = (rec.mimeType || trozos[0]?.type || "audio/webm").split(";")[0];
      const ext = tipo.includes("mp4") ? "m4a" : tipo.includes("ogg") ? "ogg" : "webm";
      rec = null;
      b.textContent = "Grabar audio";
      b.classList.remove("peligro");
      if (trozos.length) agregarAudio(new File(trozos, `audio-${audios.length + 1}.${ext}`, { type: tipo }));
    };
    rec.start();
    b.textContent = "Detener grabación";
    b.classList.add("peligro");
    window.addEventListener("hashchange", () => rec?.stop(), { once: true }); // al salir, se suelta el micrófono
  };

  // Videos y audios ya guardados (al editar). Solo el admin los borra.
  const pintarExistentes = () => pintarMedios({
    bucket: "servicios", items: archivos, cv: $("#srv-videos", v), ca: $("#srv-audios", v),
    puedeQuitar: () => esAdmin(),
    alQuitar: async (x) => {
      if (await borrarMedio("servicios", x, () => sb.from("servicio_archivos").delete().eq("id", x.id).select("id"))) {
        archivos = archivos.filter((y) => y.id !== x.id);
        pintarExistentes();
      }
    },
  });
  if (archivos.length) pintarExistentes();

  $("#f-tipos", v).onchange = () => {
    $("#otros-box").hidden = !$$("#f-tipos input:checked").some((i) => i.value === "Otros");
  };

  $("#form-srv", v).onsubmit = async (ev) => {
    ev.preventDefault();
    if (rec) return aviso("Detén la grabación del audio antes de guardar.", true);
    const cliente_id = await clienteElegido($("#f-cliente")), fechaS = $("#f-fecha").value;
    if (cliente_id === undefined) return;
    const tiposSel = $$("#f-tipos input:checked").map((i) => i.value);
    const ops = $$("#f-ops input:checked").map((i) => i.value);
    if (!cliente_id) return aviso("Selecciona un cliente.", true);
    if (!fechaS) return aviso("Indica la fecha.", true);
    if (!ops.length) return aviso("Selecciona al menos una persona.", true);
    if (!tiposSel.length) return aviso("Selecciona al menos un tipo de servicio.", true);
    const otros = tiposSel.includes("Otros") ? $("#f-otros").value.trim() : null;
    if (tiposSel.includes("Otros") && !otros) return aviso('Especifica qué es "Otros".', true);
    const iv = $("#f-iv").value.trim(), visitas = Number($("#f-visitas").value);
    if (!/^[0-9]{4,}$/.test(iv)) { $("#f-iv").focus(); return aviso("El IV debe tener al menos 4 números (solo números).", true); }
    if (!Number.isInteger(visitas) || visitas < s.visita) return aviso(`El número de visitas debe ser ${s.visita} o más.`, true);
    const ultima = visitas === s.visita, csi = ultima ? $("#f-csi").value.trim() : null;
    if (ultima && !/^[0-9]{5}$/.test(csi)) { $("#f-csi").focus(); return aviso("En la última visita va el CSI: 5 números.", true); }
    const prox = ultima ? null : $("#f-prox").value && habil($("#f-prox").value);
    if (!ultima && !prox) { $("#f-prox").focus(); return aviso(`Indica la fecha de la ${siguiente} visita.`, true); }
    if (prox && prox <= fechaS) { $("#f-prox").focus(); return aviso(`La ${siguiente} visita debe ser después de esta.`, true); }
    const pegMas = Number($("#f-peg-mas").value || 0), pegMenos = Number($("#f-peg-menos").value || 0);
    if (![pegMas, pegMenos].every((n) => Number.isInteger(n) && n >= 0)) return aviso("Las pegajosas deben ser números enteros (0 o más).", true);
    if (previo != null && pegMenos > previo + pegMas) return aviso(`No se pueden quitar ${pegMenos} pegajosas: el cliente tiene ${previo + pegMas}.`, true);
    // SEAP ya no se ofrece: un servicio SEAP antiguo conserva su sanitización y estanques tal cual
    const fila = { cliente_id, fecha: fechaS, tipos: tiposSel, otros_detalle: otros, observaciones: $("#f-obs").value.trim() || null, iv, visitas,
      sanitizacion_id: s.sanitizacion_id || null, estanques: s.estanques || null, csi,
      pegajosas_agregadas: pegMas, pegajosas_quitadas: pegMenos, proxima_fecha: prox || null };
    if (!id) Object.assign(fila, { empresa_id: H.empresa.id, visita: s.visita, serie_id: s.serie_id });
    const btn = $("#btn-guardar");
    btn.disabled = true;
    // Archivos: si alguno no se sube, el servicio ya quedó guardado y se abre para volver a agregarlo
    const reabrir = (sid) => {
      const destino = `#/servicios/${sid}/editar`;
      if (location.hash === destino) formulario(sid); else location.hash = destino;
    };
    if (!id) {
      // Nuevo: primero queda en el celular (con archivos y ubicación) y después se envía. Sin señal, se envía solo más tarde.
      aviso(esAdmin() ? "Guardando…" : "Guardando y tomando tu ubicación…");
      const it = { id: crypto.randomUUID(), usuario: H.usuario.id, empresa: H.empresa.id, creado: Date.now(),
        cliente: $("#f-cliente").value, fila, ops, archivos: [
          ...(elegidas.foto ? [{ file: elegidas.foto, tipo: "foto" }] : []),
          ...videos.map((file) => ({ file, tipo: "video" })), ...audios.map((a) => ({ file: a.file, tipo: "audio" }))],
        // Ubicación del personal (no del admin, que suele registrar desde la oficina). El GPS funciona sin internet.
        ubic: esAdmin() ? null : await ubicacionActual() };
      enCurso.add(it.id);
      let enCelular = true;
      try { await guardarPendiente(it); pedirGuardadoPersistente(); } catch { enCelular = false; }
      const res = await enviarPendiente(it).finally(() => enCurso.delete(it.id));
      if (res === "error") {
        await quitarPendiente(it.id).catch(() => {});
        btn.disabled = false;
        return aviso("Error al guardar: " + it.error, true);
      }
      if (res === "red") {
        if (!enCelular) { btn.disabled = false; return aviso("Sin señal, y no se pudo guardar en el celular. Inténtalo cuando tengas internet.", true); }
        aviso(it.enviado ? "El servicio se registró; los archivos quedaron en este celular y se subirán solos cuando haya señal."
          : "Sin señal: el servicio quedó guardado en este celular y se enviará solo cuando vuelva internet.");
        location.hash = "#/servicios";
        return;
      }
      if (it.fallidos) {
        aviso(`El servicio quedó guardado, pero no se ${it.fallidos === 1 ? "subió 1 archivo" : `subieron ${it.fallidos} archivos`}. Vuelve a agregarlo${it.fallidos === 1 ? "" : "s"}.`, true);
        return reabrir(it.id);
      }
      aviso("Servicio registrado.");
      location.hash = "#/servicios";
      return;
    }
    // Editar: necesita internet. El servicio y su personal se guardan juntos: si algo falla, no queda nada a medias
    const r = await sb.rpc("srv_guardar", { p_id: id, p_datos: fila, p_personal: ops });
    if (r.error) { btn.disabled = false; return aviso("Error al guardar: " + msgError(r.error), true); }
    const sid = r.data;
    olvidarAvisos(); // la próxima visita del calendario puede haber cambiado
    if (elegidas.foto) {
      const ok = await subirMedios({ bucket: "servicios", carpeta: H.empresa.id, files: [elegidas.foto], tipo: "foto",
        registrar: (ruta) => sb.from("servicios").update({ foto: ruta }).eq("id", sid) });
      if (!ok) return reabrir(sid);
      // shortcut: la foto anterior solo se borra si la subió este usuario o es admin; si no, queda sin uso en el bucket
      if (s.foto) await sb.storage.from("servicios").remove([s.foto]);
    }
    const carpeta = `${H.empresa.id}/${sid}`;
    const registrar = (ruta, t) => sb.from("servicio_archivos").insert({ servicio_id: sid, ruta, tipo: t });
    let faltan = 0;
    if (videos.length) faltan += videos.length - await subirMedios({ bucket: "servicios", carpeta, files: videos, tipo: "video", registrar });
    if (audios.length) faltan += audios.length - await subirMedios({ bucket: "servicios", carpeta, files: audios.map((a) => a.file), tipo: "audio", registrar });
    if (faltan) { aviso(`El servicio quedó guardado, pero no se ${faltan === 1 ? "subió 1 archivo" : `subieron ${faltan} archivos`}. Vuelve a agregarlo${faltan === 1 ? "" : "s"}.`, true); return reabrir(sid); }
    aviso(id ? "Cambios guardados." : "Servicio registrado.");
    location.hash = "#/servicios";
  };
}

// ---------- Vista del cliente ----------
// Las observaciones son internas: el cliente ve fecha, tipos y personal
async function listaCliente() {
  cargando();
  const { data, error } = await sb.rpc("mis_servicios");
  if (error) { aviso(msgError(error), true); return; }
  vista(`<h1>Mis servicios</h1><div class="lista">
    ${data.length ? data.map((s) => `
      <div class="tarjeta">
        <strong>${fecha(s.fecha)}</strong>
        ${tags(s)}
        <div class="muted small">Personal: ${esc((s.personal || []).join(", ") || "—")}</div>
      </div>`).join("") : `<p class="vacio">No tienes servicios registrados.</p>`}
  </div>`);
}
