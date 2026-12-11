# Resumen del mes (Omega y Lafken)

## Para qué
Ver la **eficiencia** (cuánto trabajo se hace y qué tan rápido) y mantener la **trazabilidad** (quién hizo qué y
cuándo) de cada empresa, mes a mes.

## Objetivos
- Totales del mes de la empresa, comparados con el mes anterior (▲ / ▼ / =).
- Tabla por persona: dónde está la diferencia.
- Detalle de cada orden o servicio del mes, para revisar cada número trabajo por trabajo, más **Exportar CSV**.

## Fuera de alcance
- Que lo vean los jefes u operarios. Por ahora es **solo para el administrador**.
- Guardar una copia congelada de cada mes. El Historial de cambios ya registra quién cambió qué.
- Gráficos.

## Formas consideradas
- **A. Calcular en el navegador** (elegida). Pide los registros del mes y del mes anterior y hace las cuentas en JS.
  No hay que pegar nada en Supabase y sigue el estilo de Horus. Si algún día son miles de registros al mes, se pasa a la B.
- **B. Una función SQL que entregue el resumen ya calculado.** Es más rápida con mucho volumen, pero hay que pegar
  `schema.sql` y mantener las cuentas en SQL.
- **C. Guardar una copia del resumen cada mes con una tarea automática.** Más piezas, y la trazabilidad ya la cubre el
  Historial de cambios.

## Diseño
**Dónde:** Administración → **Resumen del mes** (`#/admin/resumen`, solo admin). Usa la **empresa activa** de
Administración y muestra las secciones según sus módulos: "Omega" si tiene `ordenes` o `equipos`, "Lafken" si tiene
`servicios`. Una empresa con los dos tipos de módulo ve las dos secciones.

**Mes:** selector de los últimos 12 meses; por defecto, el mes actual. Los límites del mes se calculan en hora de
Chile, la del navegador.

**Omega:**

| Total | Cómo se cuenta |
|---|---|
| Órdenes creadas | `creado_en` en el mes |
| Órdenes terminadas | `terminado_en` en el mes |
| Días promedio hasta terminar | `terminado_en − creado_en` de las terminadas en el mes |
| Días promedio hasta verificar | `verificado_en − terminado_en` de las verificadas en el mes |
| Devueltas por el jefe | eventos `Devuelta` de `ot_historial` en el mes |
| Equipos ingresados | `equipos.creado_en` en el mes |
| Mantención externa | salieron: `fecha_salida` en el mes; volvieron: `fecha_retorno` en el mes |
| Bobinados | `bobinados.fecha` en el mes |
| Productos con stock bajo (hoy) | `stock_minimo > 0 y stock <= stock_minimo`, la misma regla que Inventario; es una foto de hoy, sin comparación |

- **Por persona:** terminadas, días promedio hasta terminar y devueltas, de las órdenes donde la persona está asignada
  (`orden_personal`).
- **Detalle:** cada orden terminada, creada o devuelta en el mes, con número, título, personal, asignada → terminada
  (días) y verificada.

**Lafken:**

| Total | Cómo se cuenta |
|---|---|
| Visitas realizadas | servicios con `fecha` en el mes |
| Clientes atendidos | clientes distintos entre esas visitas |
| Visitas a tiempo | de las visitas del mes que tenían una fecha programada (visita N > 1, con `proxima_fecha` en la visita N−1, aunque esa visita sea de otro mes), cuántas se hicieron en esa fecha o antes; se muestra como % y "x de y" |
| Visitas atrasadas (hoy) | `visitas_siguientes` y `proximas_visitas` con fecha anterior a hoy; es una foto de hoy, sin comparación |
| Pegajosas | suma de `+agregadas / −quitadas` del mes |
| Sanitizaciones finalizadas | cambios a `Finalizado` en el mes, según el Historial de cambios (`auditoria`, tabla `sanitizaciones`), y la suma de sus estanques |

- **Por persona:** visitas, clientes distintos y % a tiempo (`servicio_personal`).
- **Detalle:** cada visita del mes, con fecha, cliente, tipos, visita N de M, IV, personal y a tiempo / atrasada /
  sin fecha programada.

**Reglas comunes:**
- Un trabajo con varias personas cuenta completo para cada una.
- Los promedios se muestran con un decimal. Sin datos se muestra "—".
- La comparación con el mes anterior usa las mismas cuentas.
- Exportar CSV descarga el detalle del mes con `descargarCSV`.
- Sin señal se muestra "Sin señal: el resumen necesita internet."

## A cargo de quien lo construya
- Archivo propio, `js/resumen.js`, con la ruta y la tarjeta en el menú de Administración. Las cuentas van en funciones
  puras, separadas de las consultas, para probarlas con datos fijos.
- Prueba en el navegador contra el Supabase falso: totales, comparación, tabla por persona, "a tiempo" con la visita
  anterior en otro mes, y el CSV.
