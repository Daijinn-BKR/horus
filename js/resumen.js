// Horus · Administración → Resumen del mes: eficiencia y trazabilidad de la empresa activa
import { sb, H, $, esc, vista, hoy, fecha, siHaySenal, esErrorDeRed, msgError, descargarCSV } from "./nucleo.js";
import { cabecera, empresaActiva } from "./admin.js";
import { mesAnterior, comparar, cuentasOmega, cuentasLafken } from "./resumen-cuentas.js";

export const rutas = [{ patron: /^#\/admin\/resumen$/, acceso: "admin", render: () => pagina() }];

const SIN_RED = "Sin señal: el resumen necesita internet.";
const n1 = new Intl.NumberFormat("es-CL", { maximumFractionDigits: 1 });
const v = (x) => (x == null ? "—" : n1.format(x));
const pct = (a, de) => (de ? Math.round((a * 100) / de) : null);
const conPct = (a, de) => (de ? `${pct(a, de)} % (${a} de ${de})` : "—");
const siguiente = (mes) => { const [a, m] = mes.split("-").map(Number); return m === 12 ? `${a + 1}-01` : `${a}-${String(m + 1).padStart(2, "0")}`; };
const inicioLocal = (mes) => { const [a, m] = mes.split("-").map(Number); return new Date(a, m - 1, 1).toISOString(); };
const tabla = (cab, filas, num = []) => `<div class="tabla-wrap"><table class="tabla"><thead><tr>${cab.map((c, i) => `<th${num.includes(i) ? ' style="text-align:right"' : ""}>${c}</th>`).join("")}</tr></thead>
  <tbody>${filas.map((f) => `<tr>${f.map((c, i) => `<td${num.includes(i) ? ' class="num"' : ""}>${esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
const vacio = (txt) => `<p class="vacio">${txt}</p>`;

function pagina() {
  const mods = H.empresa?.modulos || [];
  const omega = mods.includes("ordenes") || mods.includes("equipos"), lafken = mods.includes("servicios");
  const meses = [];
  for (let m = hoy().slice(0, 7), i = 0; i < 12; i++, m = mesAnterior(m)) meses.push(m);
  const nombreMes = (m) => { const [a, mm] = m.split("-").map(Number); return new Date(a, mm - 1, 1).toLocaleDateString("es-CL", { month: "long", year: "numeric" }); };
  vista(cabecera("Resumen del mes", empresaActiva()) + `
    <div class="panel filtros">
      <div><label for="r-mes">Mes</label><select id="r-mes">${meses.map((m) => `<option value="${m}">${nombreMes(m)}</option>`).join("")}</select></div>
      <div><button type="button" id="r-csv">Exportar CSV</button></div>
    </div>
    <div id="r-cuerpo"></div>`, true);
  if (!omega && !lafken) return ($("#r-cuerpo").innerHTML = vacio("Esta empresa no tiene órdenes, equipos ni servicios."));
  let csv = null;
  const cargar = async () => {
    const mes = $("#r-mes").value;
    csv = null;
    $("#r-cuerpo").innerHTML = vacio("Cargando…");
    const emp = H.empresa.id, desde = inicioLocal(mesAnterior(mes)), dia = `${mesAnterior(mes)}-01`, fin = `${siguiente(mes)}-01`;
    const [o, l] = await Promise.all([omega && datosOmega(emp, desde, dia), lafken && datosLafken(emp, desde, dia, fin)]);
    if ($("#r-mes")?.value !== mes || H.empresa?.id !== emp) return; // se cambió de pantalla, de mes o de empresa mientras cargaba
    const err = [o, l].find((x) => x?.error);
    if (err) return ($("#r-cuerpo").innerHTML = vacio(esc(err.red ? SIN_RED : msgError(err.error))));
    const ant = mesAnterior(mes), filas = [];
    let html = "";
    if (o) {
      const a = cuentasOmega(o, mes), b = cuentasOmega(o, ant);
      html += seccionOmega(a, b);
      for (const d of a.detalle) filas.push({ Tipo: "Orden", "N°": d.numero, Título: d.titulo, Personal: d.personal, Asignada: fecha(d.creado_en),
        Terminada: fecha(d.terminado_en), Días: d.dias, Verificada: fecha(d.verificado_en), Devuelta: d.devuelta ? "Sí" : "No" });
    }
    if (l) {
      const a = cuentasLafken(l, mes), b = cuentasLafken(l, ant);
      html += seccionLafken(a, b);
      for (const d of a.detalle) filas.push({ Tipo: "Visita", Fecha: fecha(d.fecha), Cliente: d.cliente, Servicio: d.tipos.join(", "),
        Visita: `${d.visita} de ${d.visitas}`, IV: d.iv, Personal: d.personal, Estado: d.estado });
    }
    $("#r-cuerpo").innerHTML = html;
    const cab = [...(o ? ["Tipo", "N°", "Título", "Personal", "Asignada", "Terminada", "Días", "Verificada", "Devuelta"] : ["Tipo"]),
      ...(l ? ["Fecha", "Cliente", "Servicio", "Visita", "IV", ...(o ? [] : ["Personal"]), "Estado"] : [])];
    csv = [`resumen-${emp}-${mes}`, cab, filas.map((f) => cab.map((k) => f[k] ?? ""))];
  };
  $("#r-mes").onchange = cargar;
  $("#r-csv").onclick = () => (csv ? descargarCSV(...csv) : null);
  cargar();
}

// Devuelve las filas, o { error, red } si alguna consulta falló.
const fallo = (rs) => { const r = rs.find((x) => x.error); return r && { error: r.error, red: esErrorDeRed(r) }; };

async function datosOmega(emp, desde, dia) {
  const rs = await Promise.all([
    siHaySenal(sb.from("ordenes_trabajo").select("id, numero, titulo, creado_en, terminado_en, verificado_en, orden_personal(personal(nombre))")
      .eq("empresa_id", emp).or(`creado_en.gte."${desde}",terminado_en.gte."${desde}",verificado_en.gte."${desde}"`)),
    siHaySenal(sb.from("ot_historial").select("orden_id, fecha, ordenes_trabajo!inner(empresa_id, numero, titulo, orden_personal(personal(nombre)))")
      .eq("accion", "Devuelta").eq("ordenes_trabajo.empresa_id", emp).gte("fecha", desde)),
    siHaySenal(sb.from("equipos").select("creado_en").eq("empresa_id", emp).gte("creado_en", desde)),
    siHaySenal(sb.from("mantenciones_externas").select("fecha_salida, fecha_retorno").eq("empresa_id", emp)
      .or(`fecha_salida.gte.${dia},fecha_retorno.gte.${dia}`)),
    siHaySenal(sb.from("bobinados").select("fecha").eq("empresa_id", emp).gte("fecha", dia)),
    siHaySenal(sb.from("productos").select("stock, stock_minimo").eq("empresa_id", emp).eq("activo", true)),
  ]);
  const f = fallo(rs);
  if (f) return f;
  const [ordenes, devoluciones, equipos, mantenciones, bobinados, productos] = rs.map((r) => r.data || []);
  return { ordenes, devoluciones, equipos, mantenciones, bobinados, productos };
}

const COLS_SRV = "id, serie_id, visita, visitas, fecha, proxima_fecha, cliente_id, tipos, iv, pegajosas_agregadas, pegajosas_quitadas, clientes(nombre), servicio_personal(personal(nombre))";
async function datosLafken(emp, desde, dia, fin) {
  const hoyTxt = hoy();
  const rs = await Promise.all([
    siHaySenal(sb.from("servicios").select(COLS_SRV).eq("empresa_id", emp).gte("fecha", dia).lt("fecha", fin)),
    siHaySenal(sb.rpc("visitas_siguientes", { p_empresa: emp })),
    siHaySenal(sb.rpc("proximas_visitas", { p_empresa: emp })),
    siHaySenal(sb.from("auditoria").select("fecha, despues").eq("tabla", "sanitizaciones").eq("despues->>estado", "Finalizado")
      .neq("antes->>estado", "Finalizado").eq("despues->>empresa_id", emp).gte("fecha", desde)),
  ]);
  let f = fallo(rs);
  if (f) return f;
  const servicios = rs[0].data || [];
  // Las visitas anteriores de cada serie (pueden ser de otro mes), para saber si la visita fue a tiempo
  const ids = [...new Set(servicios.filter((s) => s.visita > 1).map((s) => s.serie_id ?? s.id))];
  if (ids.length) {
    const r = await siHaySenal(sb.from("servicios").select(COLS_SRV).or(`id.in.(${ids}),serie_id.in.(${ids})`));
    if ((f = fallo([r]))) return f;
    for (const s of r.data || []) if (!servicios.some((x) => x.id === s.id)) servicios.push(s);
  }
  const atrasadas = (rs[1].data || []).filter((x) => x.proxima && x.proxima < hoyTxt).length
    + (rs[2].data || []).filter((x) => x.activo && x.proxima && x.proxima < hoyTxt).length;
  return { servicios, atrasadas, finalizadas: rs[3].data || [] };
}

const totales = (filas, a, b) => tabla(["", "Este mes", "Vs. mes anterior"], filas.map(([t, k, foto]) =>
  foto ? [t, v(a[k]), ""] : [t, v(a[k]), comparar(a[k], b[k])]), [1, 2]);

function seccionOmega(a, b) {
  const t = totales([
    ["Órdenes creadas", "creadas"], ["Órdenes terminadas", "terminadas"], ["Días promedio hasta terminar", "diasTerminar"],
    ["Días promedio hasta verificar", "diasVerificar"], ["Devueltas por el jefe", "devueltas"], ["Equipos ingresados", "equipos"],
    ["Mantención externa: salieron", "salieron"], ["Mantención externa: volvieron", "volvieron"], ["Bobinados", "bobinados"],
    ["Productos con stock bajo (hoy)", "stockBajo", true],
  ], a.totales, b.totales);
  const p = a.personas.length ? tabla(["Persona", "Terminadas", "Días promedio hasta terminar", "Devueltas"],
    a.personas.map((x) => [x.nombre, x.terminadas, v(x.diasTerminar), x.devueltas]), [1, 2, 3]) : vacio("Nadie terminó ni tuvo devoluciones este mes.");
  const d = a.detalle.length ? tabla(["N°", "Título", "Personal", "Asignada → terminada", "Verificada", "Devuelta"],
    a.detalle.map((x) => [x.numero, x.titulo, x.personal, `${fecha(x.creado_en)} → ${x.terminado_en ? `${fecha(x.terminado_en)} (${v(x.dias)} días)` : "sin terminar"}`,
      fecha(x.verificado_en) || "—", x.devuelta ? "Sí" : ""])) : vacio("Sin órdenes este mes.");
  return `<section id="r-omega"><h2>Órdenes y taller</h2>${t}<h2>Por persona</h2>${p}<h2>Detalle</h2>${d}</section>`;
}

function seccionLafken(a, b) {
  const x = a.totales, y = b.totales, pa = pct(x.aTiempo, x.conFecha), pb = pct(y.aTiempo, y.conFecha);
  const c = comparar(pa, pb);
  const t = tabla(["", "Este mes", "Vs. mes anterior"], [
    ["Visitas realizadas", v(x.visitas), comparar(x.visitas, y.visitas)],
    ["Clientes atendidos", v(x.clientes), comparar(x.clientes, y.clientes)],
    ["Visitas a tiempo", conPct(x.aTiempo, x.conFecha), c && c !== "=" ? `${c} pts` : c],
    ["Visitas atrasadas (hoy)", v(x.atrasadas), ""],
    ["Pegajosas agregadas", v(x.pegAgregadas), comparar(x.pegAgregadas, y.pegAgregadas)],
    ["Pegajosas quitadas", v(x.pegQuitadas), comparar(x.pegQuitadas, y.pegQuitadas)],
    ["Sanitizaciones finalizadas", v(x.sanFinalizadas), comparar(x.sanFinalizadas, y.sanFinalizadas)],
    ["Estanques sanitizados", v(x.sanEstanques), comparar(x.sanEstanques, y.sanEstanques)],
  ], [1, 2]);
  const p = a.personas.length ? tabla(["Persona", "Visitas", "Clientes", "A tiempo"],
    a.personas.map((z) => [z.nombre, z.visitas, z.clientes, conPct(z.aTiempo, z.conFecha)]), [1, 2, 3]) : vacio("Sin visitas este mes.");
  const d = a.detalle.length ? tabla(["Fecha", "Cliente", "Servicio", "Visita", "IV", "Personal", "Estado"],
    a.detalle.map((z) => [fecha(z.fecha), z.cliente, z.tipos.join(", "), `${z.visita} de ${z.visitas}`, z.iv || "", z.personal, z.estado])) : vacio("Sin visitas este mes.");
  return `<section id="r-lafken"><h2>Servicios</h2>${t}<h2>Por persona</h2>${p}<h2>Detalle</h2>${d}</section>`;
}
