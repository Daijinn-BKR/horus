// Cuentas del Resumen del mes: funciones puras, reciben filas y un mes "AAAA-MM" y devuelven números.
const nf1 = new Intl.NumberFormat("es-CL", { maximumFractionDigits: 1 });
const r1 = (x) => Math.round(x * 10) / 10;
const promedio = (xs) => (xs.length ? r1(xs.reduce((a, b) => a + b, 0) / xs.length) : null);
const nombres = (filas) => (filas || []).map((x) => x.personal?.nombre).filter(Boolean);

export function mesAnterior(mes) {
  const [a, m] = mes.split("-").map(Number);
  return m === 1 ? `${a - 1}-12` : `${a}-${String(m - 1).padStart(2, "0")}`;
}

// Una fecha AAAA-MM-DD vale por su texto; un timestamp, por la fecha local del navegador.
export function enMes(fecha, mes) {
  if (!fecha) return false;
  if (/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return fecha.slice(0, 7) === mes;
  const d = new Date(fecha);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}` === mes;
}

export const dias = (desde, hasta) => (new Date(hasta) - new Date(desde)) / 864e5;

export function comparar(actual, anterior) {
  if (actual == null || anterior == null) return "";
  const d = r1(actual - anterior);
  return d === 0 ? "=" : `${d > 0 ? "▲" : "▼"} ${nf1.format(Math.abs(d))}`;
}

export function cuentasOmega({ ordenes, devoluciones, equipos, mantenciones, bobinados, productos }, mes) {
  const terminadas = ordenes.filter((o) => enMes(o.terminado_en, mes));
  const verificadas = ordenes.filter((o) => o.terminado_en && enMes(o.verificado_en, mes));
  const devMes = devoluciones.filter((d) => enMes(d.fecha, mes));
  const totales = {
    creadas: ordenes.filter((o) => enMes(o.creado_en, mes)).length,
    terminadas: terminadas.length,
    diasTerminar: promedio(terminadas.map((o) => dias(o.creado_en, o.terminado_en))),
    diasVerificar: promedio(verificadas.map((o) => dias(o.terminado_en, o.verificado_en))),
    devueltas: devMes.length,
    equipos: equipos.filter((e) => enMes(e.creado_en, mes)).length,
    salieron: mantenciones.filter((m) => enMes(m.fecha_salida, mes)).length,
    volvieron: mantenciones.filter((m) => enMes(m.fecha_retorno, mes)).length,
    bobinados: bobinados.filter((b) => enMes(b.fecha, mes)).length,
    stockBajo: productos.filter((p) => p.stock_minimo > 0 && p.stock <= p.stock_minimo).length,
  };

  const pp = new Map();
  const de = (n) => pp.get(n) || pp.set(n, { nombre: n, terminadas: 0, d: [], devueltas: 0 }).get(n);
  for (const o of terminadas) for (const n of nombres(o.orden_personal)) { const p = de(n); p.terminadas++; p.d.push(dias(o.creado_en, o.terminado_en)); }
  for (const d of devMes) for (const n of nombres(d.ordenes_trabajo?.orden_personal)) de(n).devueltas++;
  const personas = [...pp.values()]
    .map(({ nombre, terminadas, d, devueltas }) => ({ nombre, terminadas, diasTerminar: promedio(d), devueltas }))
    .sort((a, b) => b.terminadas - a.terminadas || a.nombre.localeCompare(b.nombre, "es"));

  const det = new Map();
  const fila = (o, devuelta) => ({
    numero: o.numero, titulo: o.titulo, personal: nombres(o.orden_personal).join(", "),
    creado_en: o.creado_en || null, terminado_en: o.terminado_en || null,
    dias: o.creado_en && o.terminado_en ? r1(dias(o.creado_en, o.terminado_en)) : null,
    verificado_en: o.verificado_en || null, devuelta,
  });
  for (const o of ordenes) if (enMes(o.creado_en, mes) || enMes(o.terminado_en, mes)) det.set(o.id, fila(o, false));
  for (const d of devMes) {
    if (det.has(d.orden_id)) det.get(d.orden_id).devuelta = true;
    else det.set(d.orden_id, fila(ordenes.find((o) => o.id === d.orden_id) || d.ordenes_trabajo || {}, true));
  }
  const detalle = [...det.values()].sort((a, b) => a.numero - b.numero);
  return { totales, personas, detalle };
}

export function cuentasLafken({ servicios, atrasadas, finalizadas }, mes) {
  const serie = (s) => s.serie_id ?? s.id;
  const estado = (s) => {
    if (!(s.visita > 1)) return "sin fecha";
    const prev = servicios.find((x) => serie(x) === serie(s) && x.visita === s.visita - 1);
    if (!prev?.proxima_fecha) return "sin fecha";
    return s.fecha <= prev.proxima_fecha ? "a tiempo" : "atrasada";
  };
  const delMes = servicios.filter((s) => enMes(s.fecha, mes)).map((s) => ({ s, estado: estado(s) }));
  const finMes = finalizadas.filter((f) => enMes(f.fecha, mes));
  const suma = (k) => delMes.reduce((a, { s }) => a + (Number(s[k]) || 0), 0);
  const totales = {
    visitas: delMes.length,
    clientes: new Set(delMes.map(({ s }) => s.cliente_id)).size,
    aTiempo: delMes.filter((x) => x.estado === "a tiempo").length,
    conFecha: delMes.filter((x) => x.estado !== "sin fecha").length,
    atrasadas,
    pegAgregadas: suma("pegajosas_agregadas"),
    pegQuitadas: suma("pegajosas_quitadas"),
    sanFinalizadas: finMes.length,
    sanEstanques: finMes.reduce((a, f) => a + (Number(f.despues?.estanques) || 0), 0),
  };

  const pp = new Map();
  for (const { s, estado } of delMes) for (const n of nombres(s.servicio_personal)) {
    const p = pp.get(n) || pp.set(n, { nombre: n, visitas: 0, c: new Set(), aTiempo: 0, conFecha: 0 }).get(n);
    p.visitas++; p.c.add(s.cliente_id);
    if (estado === "a tiempo") p.aTiempo++;
    if (estado !== "sin fecha") p.conFecha++;
  }
  const personas = [...pp.values()]
    .map(({ nombre, visitas, c, aTiempo, conFecha }) => ({ nombre, visitas, clientes: c.size, aTiempo, conFecha }))
    .sort((a, b) => b.visitas - a.visitas || a.nombre.localeCompare(b.nombre, "es"));

  const detalle = delMes
    .map(({ s, estado }) => ({ fecha: s.fecha, cliente: s.clientes?.nombre || "", tipos: s.tipos || [], visita: s.visita,
      visitas: s.visitas, iv: s.iv, personal: nombres(s.servicio_personal).join(", "), estado }))
    .sort((a, b) => a.fecha.localeCompare(b.fecha));
  return { totales, personas, detalle };
}
