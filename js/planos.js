// Horus · Planos de los servicios (Lafken): barra lateral con los planos de una visita (se suben ahí) y los de las otras
// visitas del mismo cliente. Son archivos del servicio con tipo "plano" (fotos o PDF) en el bucket "servicios".
import { sb, $, $$, esc, aviso, msgError, fecha, esAdmin } from "./nucleo.js";
import { subirMedios, borrarMedio } from "./medios.js";

const BUCKET = "servicios";

// s: el servicio de la tarjeta (con clientes.nombre). alCambiar(): se llama al cerrar si se subió o borró algo.
export function abrirPlanos(s, alCambiar) {
  $("#dlg-planos")?.remove();
  const d = document.createElement("dialog");
  d.id = "dlg-planos";
  d.className = "lateral";
  d.setAttribute("aria-labelledby", "pl-titulo");
  d.innerHTML = `<div class="lateral-top"><h2 id="pl-titulo">Planos · ${esc(s.clientes?.nombre || "")} · ${fecha(s.fecha)}</h2>
      <button type="button" class="chico" data-cerrar>Cerrar</button></div>
    <h3>Esta visita</h3><div id="pl-esta" class="planos"><p class="muted small">Cargando…</p></div>
    <label class="btn primary subir">+ Subir plano<input type="file" id="pl-subir" accept="image/*,application/pdf" multiple></label>
    <p class="muted small">Fotos o PDF.</p>
    <h3>Otras visitas de este cliente</h3><div id="pl-otras"></div>`;
  document.body.append(d);
  let cambio = false;
  d.addEventListener("close", () => { d.remove(); if (cambio) alCambiar?.(); });
  $("[data-cerrar]", d).onclick = () => d.close();
  d.showModal();

  const cargar = async () => {
    const { data, error } = await sb.from("servicio_archivos").select("id, ruta, tipo, servicio_id, servicios!inner(cliente_id, fecha)")
      .eq("tipo", "plano").eq("servicios.cliente_id", s.cliente_id).order("creado_en");
    if (!d.isConnected) return;
    if (error) {
      $("#pl-esta", d).innerHTML = `<p class="muted small">${esc(msgError(error) === "Sin conexión a internet." ? "Sin señal: los planos necesitan internet." : msgError(error))}</p>`;
      return;
    }
    const urls = {};
    if (data.length) {
      const f = await sb.storage.from(BUCKET).createSignedUrls(data.map((x) => x.ruta), 3600);
      (f.data || []).forEach((x) => { if (x.signedUrl) urls[x.path] = x.signedUrl; });
    }
    if (!d.isConnected) return;
    const tile = (x) => {
      const u = esc(urls[x.ruta] || "#"), quitar = esAdmin() ? `<button type="button" class="quitar" data-quitar="${x.id}" aria-label="Borrar plano">✕</button>` : "";
      return /\.pdf$/i.test(x.ruta)
        ? `<figure><a class="plano-pdf" href="${u}" target="_blank" rel="noopener">PDF<span class="small">Abrir</span></a>${quitar}</figure>`
        : `<figure><a href="${u}" target="_blank" rel="noopener"><img src="${u}" alt="Plano" loading="lazy"></a>${quitar}</figure>`;
    };
    const propios = data.filter((x) => x.servicio_id === s.id);
    $("#pl-esta", d).innerHTML = propios.length ? propios.map(tile).join("") : `<p class="muted small">Sin planos en esta visita.</p>`;
    // Otras visitas, la más nueva primero
    const visitas = {};
    for (const x of data.filter((y) => y.servicio_id !== s.id)) (visitas[x.servicio_id] ||= { fecha: x.servicios.fecha, items: [] }).items.push(x);
    const otras = Object.values(visitas).sort((a, b) => b.fecha.localeCompare(a.fecha));
    $("#pl-otras", d).innerHTML = otras.length ? otras.map((v) => `<p class="muted small" style="margin:8px 0 4px">${fecha(v.fecha)}</p>
      <div class="planos">${v.items.map(tile).join("")}</div>`).join("") : `<p class="muted small">No hay planos de otras visitas.</p>`;
    $$("[data-quitar]", d).forEach((b) => (b.onclick = async () => {
      const x = data.find((y) => y.id === b.dataset.quitar);
      if (await borrarMedio(BUCKET, { ...x, tipo: "plano" }, () => sb.from("servicio_archivos").delete().eq("id", x.id).select("id"))) {
        cambio = true;
        cargar();
      }
    }));
  };

  $("#pl-subir", d).onchange = async (ev) => {
    const n = await subirMedios({ bucket: BUCKET, carpeta: `${s.empresa_id}/${s.id}`, files: ev.target.files, tipo: "plano",
      registrar: (ruta, tipo) => sb.from("servicio_archivos").insert({ servicio_id: s.id, ruta, tipo }) });
    ev.target.value = "";
    if (n) { cambio = true; cargar(); }
  };
  cargar();
}
