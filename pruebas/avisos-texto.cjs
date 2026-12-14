// Avisos push: texto del aviso y "¿son las 9 en Chile?" (módulo puro de la Edge Function, importado por Node).
const assert = require("assert");
const path = require("path");

(async () => {
  const { textoAviso, esLaHora } = await import(path.join(__dirname, "../supabase/functions/avisos-push/avisos.ts"));
  const f = (cliente, proxima = "2026-12-01") => ({ cliente, proxima });
  try {
    assert.strictEqual(textoAviso([]), null);
    const base = { title: "Visitas atrasadas", url: "#/avisos", tag: "visitas-atrasadas" };
    assert.deepStrictEqual(textoAviso([f("CLIENTE A")]), { ...base, body: "1 visita atrasada: CLIENTE A" });
    assert.deepStrictEqual(textoAviso([f("CLIENTE A"), f("CLIENTE A"), f("CLIENTE B")]), { ...base, body: "3 visitas atrasadas: CLIENTE A y CLIENTE B" });
    assert.deepStrictEqual(textoAviso([f("A"), f("B"), f("A"), f("C"), f("D")]), { ...base, body: "5 visitas atrasadas: A, B y 2 clientes más" });
    assert.deepStrictEqual(textoAviso([f("A"), f("B"), f("C")]).body, "3 visitas atrasadas: A, B y 1 cliente más");
    // 9:00 de Chile: 12:00 UTC en verano (UTC−3) y 13:00 UTC en invierno (UTC−4)
    assert.strictEqual(esLaHora(new Date("2026-01-15T12:05:00Z")), true);
    assert.strictEqual(esLaHora(new Date("2026-01-15T13:05:00Z")), false);
    assert.strictEqual(esLaHora(new Date("2026-07-15T13:05:00Z")), true);
    assert.strictEqual(esLaHora(new Date("2026-07-15T12:05:00Z")), false);
    console.log("OK 1: texto del aviso y hora de Chile");
  } catch (e) { console.log("FALLA 1:", e.message); process.exitCode = 1; }
})();
