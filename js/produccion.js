// Horus · Filtro producción (solo administradores): lo mismo que la macro BuscadorClientes del Informe General
// Producción. El Excel se lee en este navegador y vive solo en memoria: no se sube ni se guarda nada.
import { $, esc, vista, nf, descargarCSV, alSalirDeVista } from "./nucleo.js";
import { leerArchivo, aFecha } from "./excel.js";

export const rutas = [{ patron: /^#\/admin\/produccion$/, acceso: "admin", render: () => pagina() }];

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const IGNORAR = ["clientes", "buscar cliente"];
// [campo, inicio del encabezado normalizado]
const COLUMNAS = [["fIng", "f ing"], ["empresa", "empresa"], ["detalle", "detalle"], ["encargado", "encargado"], ["fEnt", "f ent"],
  ["realizado", "realizado"], ["cotizacion", "cotizacion"], ["pms", "pms"], ["factura", "fact"], ["valor", "valor"]];

// Minúsculas, sin tildes, signos como espacio y sin espacios dobles (la Normalizar de la macro)
export const normalizar = (s) => String(s ?? "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "")
  .replace(/[^a-z0-9]+/g, " ").trim();

const limpiarRut = (s) => String(s ?? "").toUpperCase().replace(/[.\-\s]/g, "");
export const pareceRut = (s) => /^\d{6,9}[\dK]$/.test(limpiarRut(s));
// Mismo RUT, o escrito sin dígito verificador
const rutCoincide = (buscado, registrado) => !!registrado && (buscado === registrado || buscado === registrado.slice(0, -1));

export function leerProduccion(hojas) {
  const orden = (h) => { const i = MESES.indexOf(normalizar(h.nombre)); return i < 0 ? 99 : i; };
  const meses = [], trabajos = [];
  for (const h of [...hojas].sort((a, b) => orden(a) - orden(b))) {
    if (IGNORAR.includes(normalizar(h.nombre))) continue;
    const ie = h.filas.slice(0, 30).findIndex((f) => f.some((c) => normalizar(c) === "empresa"));
    if (ie < 0) continue;
    const enc = h.filas[ie].map(normalizar);
    const col = Object.fromEntries(COLUMNAS.map(([k, p]) => [k, enc.findIndex((e) => e.startsWith(p))]));
    meses.push(h.nombre.trim());
    for (const f of h.filas.slice(ie + 1)) {
      const empresa = String(f[col.empresa] ?? "").trim(), norm = normalizar(empresa);
      if (!norm) continue; // sumas, "CERRADO" y filas vacías
      const t = { mes: h.nombre.trim(), norm };
      for (const [k] of COLUMNAS) t[k] = col[k] < 0 ? null : f[col[k]] ?? null;
      t.empresa = empresa;
      trabajos.push(t);
    }
  }
  const hc = hojas.find((h) => normalizar(h.nombre) === "clientes");
  const clientes = (hc?.filas.slice(1) || []).map((f) => ({ nombre: String(f[0] ?? "").trim(), norm: normalizar(f[0]),
    rutTxt: String(f[1] ?? "").trim(), rut: limpiarRut(f[1]) })).filter((c) => c.norm);
  return { meses, trabajos, clientes };
}

export function buscar({ trabajos, clientes }, criterio) {
  const crit = normalizar(criterio), sin = { filas: [], total: 0, nombres: [] };
  if (!crit) return { ...sin, error: "Escribe el nombre o el RUT del cliente." };
  let coincide = (t) => t.norm.includes(crit), nombres = [];
  if (pareceRut(criterio)) {
    const rb = limpiarRut(criterio), hits = clientes.filter((c) => rutCoincide(rb, c.rut));
    if (!hits.length) return { ...sin, error: `El RUT ${criterio.trim()} no está en la hoja Clientes del archivo. Escríbelo en la columna RUT, al lado del nombre del cliente.` };
    const set = new Set(hits.map((c) => c.norm));
    coincide = (t) => set.has(t.norm);
    nombres = hits.map((c) => c.nombre);
  }
  const filas = trabajos.filter(coincide).map((t) => ({ ...t, rut: clientes.find((c) => c.norm === t.norm)?.rutTxt || "" }));
  return { filas, total: filas.reduce((s, t) => s + (typeof t.valor === "number" ? t.valor : 0), 0), nombres };
}

// ---------- Pantalla ----------
const ENC = ["Empresa", "RUT", "Mes", "F.Ing.", "Detalle Servicio", "Encargado Recepción", "F.Ent.", "Realizado en",
  "Cotización N°", "PMS N°", "Fact. N°", "Valor Neto"];
// Date de SheetJS, número de serie de Excel o texto → "dd-mm-aaaa" (si no es fecha, el texto tal cual)
const fFecha = (v) => {
  if (typeof v === "number" && v > 20000 && v < 80000) v = new Date((v - 25569) * 864e5);
  const iso = aFecha(v);
  return iso ? `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}` : v ?? "";
};
const pesos = (n) => "$ " + nf.format(Math.round(n));
const celdas = (t) => [t.empresa, t.rut, t.mes, fFecha(t.fIng), t.detalle, t.encargado, fFecha(t.fEnt), t.realizado,
  t.cotizacion, t.pms, t.factura, t.valor];

function pagina() {
  let datos = null, res = null; // solo en memoria
  alSalirDeVista(() => { datos = null; res = null; });
  vista(`<a href="#/admin" class="volver">← Administración</a>
    <h1>Filtro producción</h1>
    <div class="panel">
      <label class="zona-archivo" id="fp-zona">
        <input type="file" id="fp-archivo" accept=".xlsx,.xlsm,.xls">
        <strong>Elige o arrastra el Excel de producción</strong>
        <span class="muted small">Informe General Producción: una hoja por mes y la hoja Clientes con los RUT.</span>
      </label>
      <p class="muted small" style="margin:10px 0 0">🔒 El archivo se lee solo en este navegador. No se sube a internet, no se guarda
        y se borra al recargar o al salir de esta pantalla.</p>
      <p id="fp-info" class="small" style="margin:8px 0 0"></p>
    </div>
    <form id="fp-form" class="panel filtros" novalidate>
      <div style="grid-column:1/-1"><label for="fp-buscar">Nombre o RUT de la empresa</label>
        <input id="fp-buscar" type="search" placeholder="Ej.: santo tomas  ·  76.123.456-7" autocomplete="off"></div>
      <div><button class="primary" type="submit">Buscar</button></div>
    </form>
    <div class="acciones"><span id="fp-resumen" style="flex:1"></span><button id="fp-csv" type="button" hidden>Exportar CSV</button></div>
    <div id="fp-tabla"></div>`, true);

  const input = $("#fp-archivo"), zona = $("#fp-zona");
  const cargar = async (file) => {
    if (!file) return;
    // lo del archivo anterior no debe quedar a la vista ni exportarse
    res = null; $("#fp-tabla").innerHTML = ""; $("#fp-resumen").textContent = ""; $("#fp-csv").hidden = true;
    $("#fp-info").textContent = "Leyendo…";
    try {
      datos = leerProduccion(await leerArchivo(file));
    } catch (e) {
      datos = null;
      $("#fp-info").textContent = "No se pudo leer el archivo: " + e.message;
      return;
    } finally { input.value = ""; }
    $("#fp-info").textContent = datos.meses.length
      ? `${file.name} · ${datos.meses.length} meses · ${nf.format(datos.trabajos.length)} trabajos`
      : `${file.name}: no tiene hojas de producción (con la columna Empresa).`;
    if ($("#fp-buscar").value.trim()) mostrar();
  };
  input.onchange = () => cargar(input.files[0]);
  zona.ondragover = (e) => { e.preventDefault(); zona.classList.add("encima"); };
  zona.ondragleave = () => zona.classList.remove("encima");
  zona.ondrop = (e) => { e.preventDefault(); zona.classList.remove("encima"); cargar(e.dataTransfer.files[0]); };

  function mostrar() {
    const crit = $("#fp-buscar").value;
    res = datos ? buscar(datos, crit) : { error: "Primero sube el Excel de producción.", filas: [] };
    const n = res.filas.length;
    $("#fp-csv").hidden = !n;
    $("#fp-resumen").innerHTML = res.error ? `<span style="color:var(--bad)">${esc(res.error)}</span>`
      : !n ? `<em>No se encontraron registros para «${esc(crit.trim())}».</em>`
      : `<strong>${nf.format(n)} trabajo${n === 1 ? "" : "s"}</strong> · Total Valor Neto: <strong>${pesos(res.total)}</strong>`
        + (res.nombres.length ? ` <span class="muted small">(RUT ${esc(crit.trim())}: ${esc(res.nombres.join(", "))})</span>` : "");
    $("#fp-tabla").innerHTML = n ? `<div class="tabla-wrap"><table class="tabla">
      <thead><tr>${ENC.map((e, i) => `<th${i === 11 ? ' class="num"' : ""}>${esc(e)}</th>`).join("")}</tr></thead>
      <tbody>${res.filas.map((t) => `<tr>${celdas(t).map((c, i) => `<td${i === 11 ? ' class="num"' : [1, 3, 6].includes(i) ? ' style="white-space:nowrap"' : ""}>${
        i === 11 && typeof c === "number" ? pesos(c) : esc(c)}</td>`).join("")}</tr>`).join("")}</tbody>
      <tfoot><tr><td colspan="11" style="text-align:right"><strong>TOTAL</strong></td><td class="num"><strong>${pesos(res.total)}</strong></td></tr></tfoot>
    </table></div>` : "";
  }
  $("#fp-form").onsubmit = (e) => { e.preventDefault(); mostrar(); };
  $("#fp-csv").onclick = () => res?.filas.length && descargarCSV("filtro-produccion", ENC, res.filas.map(celdas));
}
