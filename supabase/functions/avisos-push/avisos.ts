// Horus · Avisos push: partes sin dependencias (las prueba pruebas/avisos-texto.cjs con Node).

export type Atrasada = { cliente: string; proxima: string };
export type Aviso = { title: string; body: string; url: string; tag: string };

// pg_cron llama a las 12:00 y 13:00 UTC; solo una de las dos es las 9 en Chile (cambia con el horario de verano)
export function esLaHora(ahora: Date, hora = 9): boolean {
  const h = new Intl.DateTimeFormat("en-US", { timeZone: "America/Santiago", hour: "numeric", hourCycle: "h23" }).format(ahora);
  return Number(h) === hora;
}

// Cuenta visitas y nombra hasta 2 clientes distintos, en el orden recibido (el más atrasado primero)
export function textoAviso(filas: Atrasada[]): Aviso | null {
  if (!filas.length) return null;
  const clientes = [...new Set(filas.map((f) => f.cliente))];
  const n = filas.length, resto = clientes.length - 2;
  const nombres = resto > 0 ? `${clientes.slice(0, 2).join(", ")} y ${resto} cliente${resto === 1 ? "" : "s"} más`
    : clientes.join(" y ");
  return {
    title: "Visitas atrasadas",
    body: `${n} visita${n === 1 ? "" : "s"} atrasada${n === 1 ? "" : "s"}: ${nombres}`,
    url: "#/avisos",
    tag: "visitas-atrasadas",
  };
}
