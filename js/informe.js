// Horus · Informe PDF de un servicio para el cliente: todas las visitas de la serie.
// Nunca lleva las observaciones internas, los audios ni los videos. jsPDF se baja solo al usarlo.
import { sb, H, aviso, msgError, fecha, esErrorDeRed, siHaySenal } from "./nucleo.js";

const SIN_RED = "Necesitas internet para generar el informe.";

// "Informe <cliente> <AAAA-MM-DD>.pdf", sin los caracteres que rechazan los sistemas de archivos
export const nombreArchivo = (cliente, f) =>
  `Informe ${String(cliente || "cliente").replace(/[\/\\:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim()} ${f}.pdf`;

// Visitas de la serie (ordenadas), el cliente y su total de pegajosas. null = sin señal.
// Las columnas van explícitas: las observaciones internas ni siquiera se piden.
async function datosSerie(serie) {
  const [r, peg] = await Promise.all([
    siHaySenal(sb.from("servicios")
      .select("id, fecha, iv, visita, visitas, csi, tipos, otros_detalle, pegajosas_agregadas, pegajosas_quitadas, proxima_fecha, foto, foto_obs, cliente_id, clientes(nombre, rut), servicio_personal(personal(nombre))")
      .or(`id.eq.${serie},serie_id.eq.${serie}`).order("visita")),
    siHaySenal(sb.rpc("pegajosas_por_cliente", { p_empresa: H.empresa.id })),
  ]);
  if (esErrorDeRed(r) || esErrorDeRed(peg)) return null;
  if (r.error) throw r.error;
  if (!r.data?.length) throw new Error("No se encontró el servicio");
  const visitas = r.data;
  const total = (peg.data || []).find((x) => x.cliente_id === visitas[0].cliente_id)?.total;
  return { visitas, cliente: visitas[0].clientes || {}, totalPeg: total ?? null };
}

// Imagen como dataURL, achicada a "max" px por lado, con su tamaño. null si no se pudo bajar o leer.
// Sin señal el error sube: el informe se cancela en vez de salir sin fotos.
async function imagen(url, max, tipo = "image/jpeg") {
  const r = await fetch(url);
  if (!r.ok) return null;
  const blob = await r.blob();
  try {
    const bmp = await createImageBitmap(blob);
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const c = Object.assign(document.createElement("canvas"), { width: Math.round(bmp.width * k), height: Math.round(bmp.height * k) });
    c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
    const res = { data: c.toDataURL(tipo, 0.7), w: c.width, h: c.height };
    bmp.close(); // libera la memoria al tiro: un celular modesto no aguanta muchas fotos grandes juntas
    c.width = c.height = 0;
    return res;
  } catch {
    return null;
  }
}

// Fotos de las visitas: achicadas para que el PDF pese poco aunque tenga varias visitas
const fotoJPEG = (url) => imagen(url, 1600);

const tiposTxt =(s) => s.tipos.map((t) => (t === "Otros" && s.otros_detalle ? `Otros (${s.otros_detalle})` : t)).join(", ");

// A4 en mm. Solo caracteres Latin-1 (la Helvetica de jsPDF no trae otros): por eso "-" y no "−".
// fotos: ruta → { data, w, h } o null (no se pudo bajar)
function armarPDF({ visitas, cliente, totalPeg }, logo, fotos) {
  const doc = new globalThis.jspdf.jsPDF({ unit: "mm", format: "a4" });
  const M = 15, ANCHO = 210 - 2 * M, FONDO = 280;
  let y = M;
  const espacio = (h) => { if (y + h > FONDO) { doc.addPage(); y = M; } };
  const texto = (t, { tam = 10, negrita = false } = {}) => {
    doc.setFont("helvetica", negrita ? "bold" : "normal").setFontSize(tam);
    const lineas = doc.splitTextToSize(String(t), ANCHO);
    const h = lineas.length * tam * 0.42;
    espacio(h);
    doc.text(lineas, M, y, { baseline: "top" });
    y += h + 1.2;
  };
  const raya = () => { espacio(4); doc.setDrawColor(200).line(M, y + 1, M + ANCHO, y + 1); y += 4; };

  // Encabezado
  if (logo) doc.addImage(logo.data, "PNG", M, y, (18 * logo.w) / logo.h, 18);
  doc.setFont("helvetica", "bold").setFontSize(16).text("Informe de servicio", M + ANCHO, y + 4, { align: "right", baseline: "top" });
  doc.setFont("helvetica", "normal").setFontSize(10).text(H.empresa.nombre || "", M + ANCHO, y + 12, { align: "right", baseline: "top" });
  y += 22;
  raya();
  const ultima = visitas[visitas.length - 1];
  texto(cliente.nombre || "", { tam: 13, negrita: true });
  if (cliente.rut) texto(`RUT: ${cliente.rut}`);
  texto(`Servicio: ${[...new Set(visitas.flatMap((s) => tiposTxt(s).split(", ")))].join(", ")}`);
  texto(`Visitas: ${visitas.length} de ${ultima.visitas}`);
  raya();

  for (const s of visitas) {
    espacio(30); // que el título de la visita no quede solo al final de una página
    texto(`Visita ${s.visita} · ${fecha(s.fecha)}`, { tam: 12, negrita: true });
    if (s.iv) texto(`IV (informe de visita): ${s.iv}`);
    texto(`Personal: ${s.servicio_personal.map((x) => x.personal?.nombre).filter(Boolean).join(", ") || "-"}`);
    texto(`Servicio: ${tiposTxt(s)}`);
    if (s.pegajosas_agregadas || s.pegajosas_quitadas) texto(`Pegajosas: +${s.pegajosas_agregadas} / -${s.pegajosas_quitadas}`);
    if (s.csi) texto(`CSI: ${s.csi}`);
    // Fotos de a dos por fila, cada una con su rótulo y su proporción
    const deVisita = [[s.foto, "Foto del IV"], [s.foto_obs, "Foto de las observaciones del IV"]].filter(([r]) => r);
    if (deVisita.length) {
      const anchoC = (ANCHO - 5) / 2;
      const tam = deVisita.map(([r]) => {
        const f = fotos.get(r);
        if (!f) return [anchoC, 20];
        const k = Math.min(anchoC / f.w, 80 / f.h);
        return [f.w * k, f.h * k];
      });
      const alto = Math.max(...tam.map((t) => t[1])) + 5;
      espacio(alto);
      deVisita.forEach(([r, rotulo], i) => {
        const x = M + i * (anchoC + 5), f = fotos.get(r), [w, h] = tam[i];
        doc.setFont("helvetica", "normal").setFontSize(8).setTextColor(100).text(rotulo, x, y, { baseline: "top" });
        if (f) doc.addImage(f.data, "JPEG", x, y + 5, w, h);
        else {
          doc.setDrawColor(200).rect(x, y + 5, w, h);
          doc.setFontSize(9).text("Foto no disponible", x + w / 2, y + 5 + h / 2, { align: "center", baseline: "middle" });
        }
        doc.setTextColor(0);
      });
      y += alto + 2;
    }
    raya();
  }

  if (totalPeg != null) texto(`Total de pegajosas del cliente: ${totalPeg}`);
  if (ultima.visita < ultima.visitas && ultima.proxima_fecha) texto(`Próxima visita: ${fecha(ultima.proxima_fecha)}`, { negrita: true });

  const n = doc.getNumberOfPages(), hoyTxt = fecha(new Date().toISOString());
  for (let i = 1; i <= n; i++) {
    doc.setPage(i).setFont("helvetica", "normal").setFontSize(8).setTextColor(120)
      .text(`Generado por Horus · ${hoyTxt} · Página ${i} de ${n}`, 105, 290, { align: "center" });
  }
  return doc.output("blob");
}

// En el celular abre el menú de compartir; en el PC (o si no se puede), descarga el archivo.
// El celular solo deja compartir justo después de tocar un botón: si generar tomó mucho, queda listo y se
// comparte al tocar de nuevo.
let listo = null; // { serie, file, hasta }
async function entregar(serie, file) {
  // Solo en pantallas táctiles: Windows y Mac también saben compartir, pero en el PC se espera la descarga
  if (matchMedia("(pointer: coarse)").matches && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: file.name });
    } catch (e) {
      if (e.name === "NotAllowedError") {
        listo = { serie, file, hasta: Date.now() + 120000 };
        aviso("Informe listo: toca de nuevo «Informe PDF» para compartirlo.");
      } else if (e.name !== "AbortError") throw e;
    }
    return;
  }
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(file), download: file.name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

let generando = false, estado = "";
// serie = id de la primera visita (serie_id del servicio, o su propio id si es la primera)
export async function informeServicio(serie) {
  if (listo?.serie === serie && listo.hasta > Date.now()) {
    const { file } = listo;
    listo = null;
    return entregar(serie, file).catch((e) => aviso(msgError(e), true));
  }
  if (generando) return aviso(estado);
  if (!navigator.onLine) return aviso(SIN_RED, true);
  generando = true;
  // El aviso se apaga solo a los 3 s: se repite mientras se genera (bajar las fotos con poca señal tarda)
  const avisar = (t) => aviso((estado = t));
  const vivo = setInterval(() => aviso(estado), 2500);
  try {
    avisar("Generando informe…");
    const [datos, logo] = await Promise.all([
      datosSerie(serie),
      imagen(`icons/${H.empresa.id}.png`, 600, "image/png"),
      import("./vendor/jspdf-4.2.1.umd.min.js"),
    ]);
    if (!datos) return aviso(SIN_RED, true);
    const rutas = [...new Set(datos.visitas.flatMap((s) => [s.foto, s.foto_obs]).filter(Boolean))];
    const fotos = new Map();
    if (rutas.length) {
      const f = await sb.storage.from("servicios").createSignedUrls(rutas, 600);
      if (esErrorDeRed(f)) return aviso(SIN_RED, true); // se cortó la señal a mitad: mejor nada que un PDF sin fotos
      const url = Object.fromEntries((f.data || []).filter((d) => d.signedUrl).map((d) => [d.path, d.signedUrl]));
      for (const [i, r] of rutas.entries()) { // de a una: un celular modesto no aguanta muchas fotos grandes juntas
        avisar(`Generando informe… foto ${i + 1} de ${rutas.length}`);
        fotos.set(r, url[r] ? await fotoJPEG(url[r]) : null);
      }
    }
    const blob = armarPDF(datos, logo, fotos);
    const file = new File([blob], nombreArchivo(datos.cliente.nombre, datos.visitas[0].fecha), { type: "application/pdf" });
    clearInterval(vivo);
    await entregar(serie, file);
  } catch (e) {
    aviso(esErrorDeRed({ error: e }) ? SIN_RED : msgError(e), true);
  } finally {
    clearInterval(vivo);
    generando = false;
  }
}
