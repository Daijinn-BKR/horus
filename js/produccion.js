// Horus · Filtro producción (solo administradores): lo mismo que la macro BuscadorClientes del Informe General
// Producción. El Excel se lee en este navegador y vive solo en memoria: no se sube ni se guarda nada.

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
