// Horus · Planos de los servicios (Lafken), en una barra lateral. Dos formas de abrirla:
// - desde una visita: sus planos (se suben ahí), los del cliente sin visita y los de sus otras visitas;
// - desde el botón "Planos" de Servicios: se elige el cliente, se suben planos sin visita y se ven los de sus visitas.
// Planos de visita: servicio_archivos tipo "plano". Planos sin visita: cliente_planos. Fotos o PDF en el bucket "servicios".
import { sb, H, $, $$, esc, aviso, msgError, fecha, esAdmin, clientesEmpresa, campoCliente, activarCampoCliente, clienteElegido } from "./nucleo.js";
import { subirMedios, borrarMedio } from "./medios.js";

const BUCKET = "servicios";
const SIN_SENAL = "Sin señal: los planos necesitan internet.";

// Barra lateral vacía; alCambiar() se llama al cerrar si se subió o borró algo
function barra(titulo, cuerpo, alCambiar) {
  $("#dlg-planos")?.remove();
  const d = document.createElement("dialog");
  d.id = "dlg-planos";
  d.className = "lateral";
  d.setAttribute("aria-labelledby", "pl-titulo");
  d.innerHTML = `<div class="lateral-top"><h2 id="pl-titulo">${titulo}</h2>
    <button type="button" class="chico" data-cerrar>Cerrar</button></div>${cuerpo}`;
  document.body.append(d);
  d.cambio = false;
  d.addEventListener("close", () => { d.remove(); if (d.cambio) alCambiar?.(); });
  $("[data-cerrar]", d).onclick = () => d.close();
  d.showModal();
  return d;
}

// Planos de las visitas del cliente y los suyos sin visita, con sus URLs firmadas
async function leer(clienteId) {
  const [v, c] = await Promise.all([
    sb.from("servicio_archivos").select("id, ruta, tipo, servicio_id, servicios!inner(cliente_id, fecha)")
      .eq("tipo", "plano").eq("servicios.cliente_id", clienteId).order("creado_en"),
    sb.from("cliente_planos").select("id, ruta, creado_en").eq("cliente_id", clienteId).order("creado_en"),
  ]);
  const error = v.error || c.error;
  if (error) return { error: msgError(error) === "Sin conexión a internet." ? SIN_SENAL : msgError(error) };
  const urls = {}, rutas = [...v.data, ...c.data].map((x) => x.ruta);
  if (rutas.length) {
    const f = await sb.storage.from(BUCKET).createSignedUrls(rutas, 3600);
    (f.data || []).forEach((x) => { if (x.signedUrl) urls[x.path] = x.signedUrl; });
  }
  return { visitas: v.data, cliente: c.data, urls };
}

const tile = (x, urls, tabla) => {
  const u = esc(urls[x.ruta] || "#");
  const quitar = esAdmin() ? `<button type="button" class="quitar" data-quitar="${x.id}" data-tabla="${tabla}" aria-label="Borrar plano">✕</button>` : "";
  return /\.pdf$/i.test(x.ruta)
    ? `<figure><a class="plano-pdf" href="${u}" target="_blank" rel="noopener">PDF<span class="small">Abrir</span></a>${quitar}</figure>`
    : `<figure><a href="${u}" target="_blank" rel="noopener"><img src="${u}" alt="Plano" loading="lazy"></a>${quitar}</figure>`;
};
const vacio = (t) => `<p class="muted small">${t}</p>`;
// Planos de visitas agrupados por fecha, la más nueva primero
function porVisita(items, urls) {
  const g = {};
  for (const x of items) (g[x.servicio_id] ||= { fecha: x.servicios.fecha, items: [] }).items.push(x);
  return Object.values(g).sort((a, b) => b.fecha.localeCompare(a.fecha)).map((v) => `<p class="muted small" style="margin:8px 0 4px">${fecha(v.fecha)}</p>
    <div class="planos">${v.items.map((x) => tile(x, urls, "servicio_archivos")).join("")}</div>`).join("");
}
// ✕ del admin: borra el archivo y su fila
function activarBorrar(d, datos, recargar) {
  $$("[data-quitar]", d).forEach((b) => (b.onclick = async () => {
    const x = [...datos.visitas, ...datos.cliente].find((y) => y.id === b.dataset.quitar);
    if (await borrarMedio(BUCKET, { ...x, tipo: "plano" }, () => sb.from(b.dataset.tabla).delete().eq("id", x.id).select("id"))) {
      d.cambio = true;
      recargar();
    }
  }));
}
function alSubir(d, input, opciones, recargar) {
  input.onchange = async () => {
    const n = await subirMedios({ bucket: BUCKET, files: input.files, tipo: "plano", ...opciones });
    input.value = "";
    if (n) { d.cambio = true; recargar(); }
  };
}

// Desde la tarjeta de una visita (s trae clientes.nombre)
export function abrirPlanos(s, alCambiar) {
  const d = barra(`Planos · ${esc(s.clientes?.nombre || "")} · ${fecha(s.fecha)}`, `
    <h3>Esta visita</h3><div id="pl-esta" class="planos">${vacio("Cargando…")}</div>
    <label class="btn primary subir">+ Subir plano<input type="file" id="pl-subir" accept="image/*,application/pdf" multiple></label>
    <p class="muted small">Fotos o PDF.</p>
    <h3>Planos del cliente (sin visita)</h3><div id="pl-cliente"></div>
    <h3>Otras visitas de este cliente</h3><div id="pl-otras"></div>`, alCambiar);
  const cargar = async () => {
    const r = await leer(s.cliente_id);
    if (!d.isConnected) return;
    if (r.error) { $("#pl-esta", d).innerHTML = vacio(esc(r.error)); return; }
    const propios = r.visitas.filter((x) => x.servicio_id === s.id);
    $("#pl-esta", d).innerHTML = propios.length ? propios.map((x) => tile(x, r.urls, "servicio_archivos")).join("") : vacio("Sin planos en esta visita.");
    $("#pl-cliente", d).innerHTML = r.cliente.length ? `<div class="planos">${r.cliente.map((x) => tile(x, r.urls, "cliente_planos")).join("")}</div>`
      : vacio("Sin planos del cliente. Se suben con el botón Planos de Servicios.");
    $("#pl-otras", d).innerHTML = porVisita(r.visitas.filter((x) => x.servicio_id !== s.id), r.urls) || vacio("No hay planos de otras visitas.");
    activarBorrar(d, r, cargar);
  };
  alSubir(d, $("#pl-subir", d), { carpeta: `${s.empresa_id}/${s.id}`,
    registrar: (ruta, tipo) => sb.from("servicio_archivos").insert({ servicio_id: s.id, ruta, tipo }) }, cargar);
  cargar();
}

// Desde el botón "Planos" de Servicios: se elige el cliente (parte con clienteId, si viene)
export async function abrirPlanosCliente(clienteId, alCambiar) {
  const emp = H.empresa?.id, inicial = clienteId ? (await clientesEmpresa()).find((c) => c.id === clienteId) : null;
  // Mismo campo que en los formularios: busca por nombre o RUT, o crea un cliente nuevo (con o sin RUT)
  const d = barra("Planos", `
    <label for="pl-cli">Cliente</label>${campoCliente("pl-cli", inicial)}
    <div id="pl-cuerpo"></div>`, alCambiar);
  const cuerpo = $("#pl-cuerpo", d), sel = $("#pl-cli", d);
  activarCampoCliente(sel);
  const cargar = async () => {
    // Uno de RUT Clientes se registra como cliente de la empresa al elegirlo
    const cid = sel.dataset.id || sel.dataset.rut ? await clienteElegido(sel) : null;
    if (!cid) { cuerpo.innerHTML = vacio("Elige un cliente para ver y subir sus planos."); return; }
    cuerpo.innerHTML = vacio("Cargando…");
    const r = await leer(cid);
    if (!d.isConnected || sel.dataset.id !== cid) return; // cerró o eligió otro cliente mientras cargaba
    if (r.error) { cuerpo.innerHTML = vacio(esc(r.error)); return; }
    cuerpo.innerHTML = `<h3>Planos del cliente (sin visita)</h3>
      <div id="pl-cliente" class="planos">${r.cliente.length ? r.cliente.map((x) => tile(x, r.urls, "cliente_planos")).join("") : vacio("Sin planos del cliente.")}</div>
      <label class="btn primary subir">+ Subir plano<input type="file" id="pl-subir" accept="image/*,application/pdf" multiple></label>
      <p class="muted small">Fotos o PDF. Quedan en el cliente, sin visita.</p>
      <h3>Planos de sus visitas</h3><div id="pl-otras">${porVisita(r.visitas, r.urls) || vacio("No hay planos en sus visitas.")}</div>`;
    alSubir(d, $("#pl-subir", d), { carpeta: `${emp}/clientes/${cid}`,
      registrar: (ruta) => sb.from("cliente_planos").insert({ cliente_id: cid, empresa_id: emp, ruta }) }, cargar);
    activarBorrar(d, r, cargar);
  };
  sel.onchange = cargar;
  cargar();
}
