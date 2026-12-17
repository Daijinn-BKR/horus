# Horus · Omega Eléctrica + Lafken Austral

Sistema único que reemplaza a las 4 apps anteriores:

| Módulo | Antes | Empresa por defecto |
|---|---|---|
| **Equipos** (fichas, mediciones, fotos/videos, etiquetas QR) | Control Equipos | Omega |
| **Inventario** (stock, entradas/salidas, escaneo) | Sistema Inventario | Omega |
| **Servicios** (desratización, desinfección…) | Lafken Austral | Lafken |
| **Sanitización** de estanques (Cotizado → Coordinado → Finalizado) | nuevo | Lafken |
| **Sala de bombas** (ESP32: temperatura, humedad, presión, movimiento) | omega-sala-bombas | Omega |
| **Bobinado** (ficha técnica de motores rebobinados) — solo operarios con permiso | nuevo | Omega |
| **Lista de precios** (una por mes, solo lectura, búsqueda y variación vs. mes anterior) | nuevo | Omega |
| **Órdenes de trabajo** (el jefe eléctrico asigna trabajos, el personal los termina con fotos/videos y el jefe los verifica) | nuevo | Omega |
| **Pendientes** (proyectos por hacer: dónde, fecha estimada y lista de materiales con precio y total) — solo jefe eléctrico y admin | nuevo | Omega |

En **Equipos**, cada ficha tiene **Mantención externa**: registra cuando un equipo sale a otro taller (destino,
guía, retorno estimado) y cuando vuelve. La lista de equipos avisa cuántos están fuera y cuáles están atrasados.

El administrador también tiene **RUT Clientes** (Administración): busca por nombre, RUT (con o sin puntos) o comuna.
Al hacer clic en un RUT se abre un mini menú con sus **facturas asociadas**.
**RUT Clientes son los clientes de Omega y Lafken**: el campo *Cliente* de equipos, servicios, sanitización, órdenes,
pendientes y bobinado es un buscador (la lista aparece al escribir; ej.: "a" → ACCOR HOTELS) que busca en los clientes
de la empresa y en RUT Clientes, por nombre o RUT. Al guardar con uno de RUT Clientes, se crea solo como cliente de esa
empresa, con su RUT. Si el cliente es nuevo (ej. una instalación en una casa particular), la última opción de la lista
es **+ Crear cliente nuevo**: pide nombre y RUT válido; si no se consigue el RUT, se marca *No tengo el RUT* y el
cliente queda **urgente** en la campanita (Avisos) hasta que alguien escriba su RUT.
**Subir facturas** (uno o varios PDF de factura electrónica a la vez): Horus lee de cada PDF el RUT, nombre,
dirección, comuna y ciudad del receptor, la fecha y el total (las mismas reglas de `extraer.py`) y suma la factura al
cliente al instante (o crea el cliente si es nuevo; una factura ya registrada no se repite). Solo se guardan los datos,
no el PDF. **Descargar CSV** baja la lista completa en el mismo formato de
`receptores.csv`.
La lista se carga desde un CSV con columnas `rut, nombre, direccion, comuna, ciudad`, `archivo` y
`facturas_asociadas` (varias separadas por ` | `);
si un RUT aparece en varias filas, se juntan sus facturas. Cada carga reemplaza la anterior. El CSV no se sube al repositorio.

Además, el administrador tiene un **Buscador de Excel** (Administración): abre planillas de compras u otras,
las junta y permite filtrar por mes, proveedor, texto o montos, agrupar y sumar. Los archivos se leen solo
en el navegador: **no se suben ni se guardan**.

Es una página web (HTML + JavaScript, sin frameworks) con los datos en **un solo proyecto Supabase**. Se instala como app en el **celular** (Android/iPhone) y en **Windows** (Chrome o Edge → botón “Instalar app”).

Las apps originales quedaron sin cambios en `legado/` como referencia (esa carpeta no se sube a GitHub porque tiene claves).

## Tipos de usuario

| | Administrador | Jefe eléctrico (Omega) / Supervisor (Lafken) | Operario | Cliente | Visitante (sin sesión) |
|---|---|---|---|---|---|
| Empresas | Ambas (clic en el logo, arriba) | Solo la suya | Solo la suya | Solo la de su cliente | — |
| Ver | Todo | Todo lo de su empresa | Todo lo de su empresa | Sus equipos, servicios y sala de bombas (lo que el admin le habilite) | Solo la ficha del QR |
| Crear / editar | Todo | Lo mismo que un operario | Equipos, fotos, productos, movimientos, servicios, mantención externa | Nada | Nada |
| Órdenes de trabajo | Todo | Crear, editar, asignar personal y **verificar** | Iniciar y terminar **las suyas** (con informe) | No | No |
| Borrar | Sí | **No** | **No** | No | No |
| Gestionar clientes, personal, usuarios, módulos ESP32 | Sí | No | No (solo los elige en los formularios) | No | No |
| Bobinado | Sí | Solo con permiso | Solo si el admin le da el permiso (Usuarios → Permisos) | No | No |
| Lista de precios | Ver y cargar/eliminar listas | Solo ver | Solo ver | No | No |
| Sanitización de estanques | Todo | Crear, actualizar y **cambiar el estado** | No (solo registra servicios **SEAP** a clientes con algo coordinado) | No | No |
| Pendientes (proyectos y materiales) | Ver, crear, editar y borrar | Ver, crear y editar | No | No | No |
| Buscador de Excel | Sí | No | No | No | No |
| Historial de cambios | Sí | No | No | No | No |

- **Órdenes de trabajo**: Asignada → En curso → Terminada (quien la hizo escribe el informe) → **Verificada** por el
  jefe o un admin. Si el jefe la devuelve, vuelve a “En curso” con el motivo. Para que alguien pueda iniciar y
  terminar órdenes, su cuenta debe estar vinculada en **Administración → Personal**. Los tipos de orden son
  provisorios: se cambian en `tipos_orden` de `js/config.example.js`. El personal asignado y el jefe pueden
  agregar **fotos y videos** (máx. 50 MB por video) mientras la orden no esté verificada; cada uno puede borrar
  los que subió, y el admin cualquiera.
- **Encargados con un clic**: en Equipos (Omega), Bobinado, Servicios y Órdenes el personal se marca con casillas, con la
  foto de perfil de cada persona al lado (si tiene cuenta y foto). El personal de una empresa ve las fotos de sus compañeros.
- **Servicios** (Lafken): cada visita lleva su **IV** (informe de visita, 4 números o más), el **número de visitas**
  del servicio y **una foto** (botón *Tomar foto* para usar la cámara del celular). La **última visita** lleva además el
  **CSI** (5 números): con 1 visita se entregan IV y CSI; con 2, la primera lleva IV y la segunda IV y CSI. Si el servicio tiene más visitas, la tarjeta muestra “Iniciar segunda visita” (tercera…),
  que abre la visita siguiente con el mismo cliente, tipo y personal. Al marcar el tipo **SEAP**, solo se pueden
  elegir clientes que tengan una sanitización en estado **Coordinado** (lo revisa también la base de datos). Se elige
  la sanitización y cuántos estanques se hicieron: se **descuentan de los estanques pendientes**. Si se edita o se
  borra el servicio, la cuenta se corrige sola (mientras la sanitización siga coordinada).
- **Calendario de visitas** (Servicios → Calendario): planes para clientes frecuentes (ej. Santo Tomás, desratización
  cada 2 meses; también cada N semanas o días). La próxima visita se calcula desde el último servicio de ese tipo al cliente. Lo arman el supervisor y el
  admin; todos lo ven. La **campanita** de arriba muestra cuántas visitas están atrasadas o vienen en los próximos 7 días.
- **Sanitización de estanques** (Lafken): solo la ven y usan el supervisor y el admin. Tres pestañas. **Cotizado**:
  dónde, cliente y cuántos estanques. Cuando se aprueba, se pasa a **Coordinado**, donde se anota quién va, cuándo y
  cuántos estanques quedan por hacer. Después se pasa a **Finalizado**. El supervisor es un usuario con rol *Jefe* en la empresa Lafken.
- **Pendientes**: cada proyecto tiene lugar, fecha estimada, estado y una lista de materiales (cantidad × precio
  unitario = subtotal). El total se calcula solo; si los precios son netos, se marca “sumar IVA (19%)”.

- **Ficha limitada** (cliente y visitante): empresa, ID, cliente, tipo de motor, voltaje, mantenimiento, estado y fechas. **No** muestra mediciones, componentes, notas, proceso ni encargados. El **cliente con sesión** además ve las **fotos y videos** de sus equipos; el visitante sin sesión (QR), no. Se cambia en la función `equipo_limitado` de `supabase/schema.sql`.
- Un operario o jefe de Lafken que escanea un QR de Omega ve la ficha limitada.
- Un usuario nuevo queda **“Sin acceso”** hasta que el administrador le asigna un rol.
- **Contraseñas**: cada usuario cambia la suya con el botón de la llave (arriba, junto a su foto). Cuando el admin
  crea una cuenta o le cambia la contraseña desde Administración → Usuarios, la persona debe elegir una nueva al
  entrar (así el admin no queda sabiendo la contraseña de nadie).
- Los permisos los aplica la base de datos (Row Level Security), no solo la pantalla: aunque alguien modifique la página, no puede ver ni tocar lo que no le corresponde.

**Aspecto**: en el computador, barra superior con el color de la empresa y pestañas, y las listas en cuadrícula; en el
celular, menú abajo (los 3 primeros módulos y **Más**, donde están el resto, el tema, el nombre, la contraseña y Salir)
y un botón flotante **+ Nuevo…**.

## Puesta en marcha

### 1. Base de datos
1. Crea un proyecto nuevo en [supabase.com](https://supabase.com).
2. **SQL Editor** → pega todo `supabase/schema.sql` → **Run**. Se puede volver a ejecutar sin problemas.
3. **Authentication → Sign In / Providers → Email**: desactiva *Allow new users to sign up*.
4. **Authentication → Users → Add user**: crea **tu** usuario (marca *Auto Confirm User*). Ejecuta `schema.sql` otra vez: el usuario más antiguo queda como **administrador**.

### 2. Función para crear usuarios desde la app (recomendado)
Sin esto, los usuarios se crean en Supabase (Authentication → Users) y el rol se asigna en Horus → Administración → Usuarios.
```bash
npx supabase login
npx supabase functions deploy usuarios --project-ref TU-PROYECTO
```
Vuelve a desplegarla cada vez que cambie `supabase/functions/usuarios/index.ts`.

### 3. Conectar la página
Copia `js/config.example.js` como `js/config.js` y pega la **Project URL** y la clave **publishable (anon)** (Project Settings → API). En el mismo archivo están las listas de sugerencias (tipos de motor, estados, tipos de servicio por empresa).

Probar en tu PC:
```bash
python -m http.server 8000
```
y abre http://localhost:8000

### 4. Migrar los datos antiguos
```bash
cd migracion
npm install
```
Copia `.env.example` como `.env` y complétalo: la clave **secreta** del proyecto nuevo y un usuario de cada app antigua. Las URL de las apps antiguas se leen solas desde `legado/`.
```bash
node migrar.mjs --prueba
```
```bash
node migrar.mjs
```
- `--prueba` solo cuenta los registros. Sin `--prueba` copia todo; se puede repetir sin duplicar.
- Copia los equipos con sus fotos y videos (mismos ID, así **los QR ya impresos siguen sirviendo** si apuntan al nuevo dominio), los productos y movimientos (el stock queda igual) y los clientes, operarios y servicios de Lafken.
- Los clientes de Control Equipos (que eran texto libre) se convierten en clientes de Omega. Revisa en Administración → Clientes si quedaron duplicados por escribirse distinto.
- **Las cuentas de usuario no se migran** (las contraseñas no se pueden copiar). El script lista los usuarios de Lafken para recrearlos.
- Al terminar, **borra `migracion/.env`** (tiene la clave secreta).

### 5. Publicar (GitHub Pages)
En el repositorio de GitHub: **Settings → Secrets and variables → Actions**, crea `SUPABASE_URL` y `SUPABASE_KEY` (la publishable). Luego **Settings → Pages → Source: GitHub Actions**. Cada push a `main` publica la web (HTTPS, necesario para la cámara y para instalarla).

> Imprime las etiquetas QR **desde la dirección definitiva**: el QR lleva la dirección desde donde se abrió la app.
> Los QR antiguos (`…#equipo=ID`) también funcionan en Horus.

## Impresora de etiquetas del taller (3nStar RPT004)
La RPT004 no imprime bien las imágenes que manda el navegador. En el PC del taller (Linux Mint) corre un
servicio local (`impresora-taller/`) que recibe la etiqueta desde Horus y la imprime con el QR nativo de la
impresora, con el logo de Omega. Desde el celular u otro PC, el botón deja la etiqueta en Supabase
(tabla `cola_impresion`) y el servicio del taller la retira cada 3 s y la imprime. Si el PC del taller no
la retira en 15 s, la app avisa y la etiqueta se descarta (no sale de sorpresa más tarde).

Requisitos: driver POS-80 instalado y cola de CUPS llamada `POS80`. Instalación del servicio (sin sudo, una vez):
```bash
mkdir -p ~/actualizar && cd ~/actualizar
B=https://daijinn-bkr.github.io/horus/impresora-taller
curl -fsSLO $B/servidor.py
curl -fsSLO $B/logo_etiqueta.bin
curl -fsSLO $B/instalar.sh
bash instalar.sh
```
La primera vez, `instalar.sh` crea `~/impresora-taller/nube.json` con una clave nueva para este PC y muestra una
línea `insert into impresora_claves …`: pégala una vez en Supabase → SQL Editor (antes, corre `schema.sql` actualizado).
Sin ese paso, el PC sigue imprimiendo lo suyo, pero no recibe las etiquetas del celular.

## Sala de bombas
1. En Horus → Administración → Sala de bombas: **Agregar módulo** (ID = `DEVICE_ID`, ej. `sala-bombas-01`), asígnale el cliente y toca **Clave ESP32**: Horus genera una clave al azar y la muestra una vez para copiarla en `DEVICE_KEY` del `config.h`.
2. **Datos simulados** (sin hardware):
   ```bash
   cd sala-bombas
   ```
   Copia `.env.example` como `.env` y complétalo. Luego:
   ```bash
   node simulador.mjs
   ```
   Con `node simulador.mjs --alarma` la temperatura y la humedad suben en ~2 minutos por encima de los umbrales (por defecto 40 °C y 80 %) y se disparan las alarmas.
3. **ESP32 real**: en `sala-bombas/firmware/horus_sala_bombas/` copia `config.example.h` como `config.h` (no se sube al repositorio), complétalo (WiFi, URL y clave publishable de Supabase, ID y clave del módulo) y súbelo desde Arduino IDE. `config.h` trae el certificado raíz de Supabase (`CA_RAIZ`): el ESP32 comprueba que habla con Supabase de verdad. Si algún día deja de conectar por el certificado, el comentario en `config.example.h` explica cómo obtener el nuevo. Conexiones y librerías: igual que en `legado/omega-sala-bombas/README.md`. Ahora envía por HTTPS directo a Supabase, así que ya no hace falta un PC servidor encendido.

Umbrales de alarma: se editan por módulo en Administración → Sala de bombas → Editar. Las lecturas se guardan 90 días.
Cada módulo puede enviar como máximo una lectura cada 5 segundos (las más seguidas se ignoran): así, si alguien
obtiene la clave de un módulo, no puede llenar la base de datos.

### Nivel del estanque (sensor Tuya ME201W)
El sensor manda sus datos a la nube de Tuya. La Edge Function `tuya-nivel` los trae cada 5 minutos y los guarda en
`lecturas` (módulo `estanque-01`, tipo `estanque`). Horus muestra el nivel, el % de llenado, el estado y un gráfico;
los eventos `nivel_alto` / `nivel_bajo` salen de las alarmas **Set Max / Set Min** configuradas en la app Tuya.

1. Sensor agregado en la app Tuya Smart / Smart Life, con altura de instalación, profundidad máxima, Set Max y Set Min.
2. Proyecto en [platform.tuya.com](https://platform.tuya.com) (Cloud → Project Management, método *Smart Home*) con la
   cuenta de la app vinculada (Devices → Link App Account).
3. Supabase → Edge Functions → Secrets: `TUYA_ACCESS_ID`, `TUYA_ACCESS_SECRET`, `TUYA_DEVICE_ID`, `TUYA_REGION` (`us` = Western America).
4. Desplegar: `npx supabase functions deploy tuya-nivel --no-verify-jwt --project-ref TU-PROYECTO`
5. SQL Editor (una vez; activa `pg_net` y `pg_cron` en Database → Extensions):
   ```sql
   select cron.schedule('tuya-nivel', '*/5 * * * *',
     $$select net.http_post('https://TU-PROYECTO.supabase.co/functions/v1/tuya-nivel', '{}'::jsonb, timeout_milliseconds := 20000)$$);
   ```

- **Renovar la cuenta de Tuya cada ~6 meses** (Cloud → Cloud Services → IoT Core → Extend Trial Period). Si vence,
  el estanque aparece "Desconectado" en Horus.
- El ME201W mide hasta 4 m desde la tapa: en un estanque más alto, el nivel muy bajo queda fuera de rango.

## Archivos
| Archivo | Para qué |
|---|---|
| `index.html`, `css/horus.css` | Pantalla y estilos |
| `js/app.js` | Sesión, roles, navegación |
| `js/nucleo.js` | Conexión a Supabase, permisos, utilidades |
| `js/equipos.js`, `inventario.js`, `servicios.js`, `sala.js`, `bobinado.js`, `precios.js`, `ordenes.js`, `pendientes.js` | Cada módulo |
| `js/excel.js` | Buscador de Excel (y lectura de Excel para la lista de precios) |
| `js/admin.js` | Usuarios, clientes, personal, módulos ESP32, empresas, historial |
| `js/publico.js` | Ficha limitada (QR) |
| `js/medios.js` | Fotos y videos (Equipos y Órdenes de trabajo) |
| `js/tema.js` | Tema claro/oscuro antes de pintar la página |
| `supabase/schema.sql` | Tablas, permisos por rol, funciones, historial de cambios |
| `supabase/functions/usuarios/` | Crear usuarios y cambiar claves desde la app |
| `supabase/functions/avisos-push/` | Aviso diario al celular con las visitas atrasadas |
| `supabase/pruebas.sql`, `pruebas_base.sql` | Pruebas de permisos (GitHub Actions las corre en cada cambio de `supabase/`) |
| `pruebas/` | Pruebas en el navegador contra un Supabase falso, más las de permisos en Docker. Primera vez: `cd pruebas && npm install && npm run preparar`; después `./correr.sh`. Necesita Docker e internet (librerías desde CDN) |
| `migracion/` | Copia los datos de las 3 bases antiguas |
| `sala-bombas/` | Firmware ESP32 y simulador |
| `sw.js`, `manifest.webmanifest`, `icons/` | Instalación como app |

## Seguridad
- **Permisos en la base de datos**: cada tabla tiene Row Level Security. Además, el cliente y el personal de un
  registro deben ser de la misma empresa, y quién creó o subió algo (`creado_por`, `subido_por`, `usuario`…) lo
  fija la base de datos: no se puede falsificar desde la app.
- **Archivos**: los buckets son privados y solo aceptan tipos exactos de fotos (JPG, PNG, WEBP, GIF, HEIC) y videos.
  No aceptan SVG, que puede traer código.
- **Política de seguridad (CSP)** en `index.html`: solo se ejecutan scripts de este sitio y las URL exactas de cada
  librería; nada en línea. Si cambias una librería (en `index.html` o en `SCRIPTS` de `js/nucleo.js`), actualiza
  también su URL en `script-src`. Si Supabase usara un dominio propio (no `*.supabase.co`), hay que agregarlo a la CSP.
- **Doble verificación (recomendado)**: activa MFA con app de códigos (TOTP) en tu cuenta de supabase.com
  (Account → Security), que tiene acceso total a la base de datos. Horus todavía no pide un código al entrar: para
  los administradores de la app eso requiere activar TOTP en Authentication → Multi-Factor **y** agregar la pantalla
  del código en `js/app.js` (no está hecho).
- **Dominio compartido en GitHub Pages**: `daijinn-bkr.github.io/horus` comparte origen (y `localStorage`, donde
  queda guardada la sesión) con cualquier otro repositorio publicado en `daijinn-bkr.github.io` (control-equipos,
  gestor-gastos…). Una falla de seguridad (XSS) en cualquiera de ellos podría robar la sesión de un admin de Horus.
  Para aislarlo, publícalo en un dominio propio: **Settings → Pages → Custom domain** (por ejemplo
  `horus.tuempresa.cl`), crea el registro DNS que indica GitHub y agrega un archivo `CNAME` con ese dominio a lo que
  publica el workflow. Al cambiarlo: agrega el dominio nuevo en `ORIGENES_PERMITIDOS` de
  `impresora-taller/servidor.py`, la URL de instalación de la impresora en este README, y vuelve a imprimir los QR
  (llevan la dirección desde donde se abrió la app).
- **Librerías externas con huella (SRI)**: supabase-js en `index.html` y el resto en `SCRIPTS` de `js/nucleo.js`.
  Si cambias una versión, recalcula la huella:
  `curl -sL URL | openssl dgst -sha384 -binary | openssl base64 -A`
- **QR**: se generan en el navegador; los enlaces de los equipos no se envían a servicios externos.
- **CSV**: los textos que empiezan con `= + - @` se exportan con `'` delante para que Excel no los ejecute.

## Servicios sin señal (Lafken)
Un servicio nuevo se guarda primero en el celular (con foto, videos, audios y ubicación) y después se envía. Si no hay
señal, queda en **Servicios → Por enviar** y se envía solo cuando vuelve internet (al abrir Horus, al volver la señal o
cada minuto), o con **Enviar ahora**. Sin señal también se puede iniciar la siguiente visita de un servicio de la lista.
- Cada celular tiene que abrir Horus **una vez con señal** (después de cada actualización) para dejar guardados el perfil,
  los clientes y el personal.
- Sin señal no se pueden editar servicios ni crear clientes nuevos (solo elegir los que ya existen).
- No borrar los datos del navegador mientras haya servicios por enviar.

## Avisos en el celular (visitas atrasadas)
Todos los días a las **9:00 de Chile**, si hay visitas atrasadas, a los jefes y operarios de las empresas con Servicios
les llega un aviso al celular ("3 visitas atrasadas: CLIENTE A y CLIENTE B"); al tocarlo se abre **Avisos**. Cada
persona lo activa una vez en su celular: campanita → **Avisos en este celular → Activar avisos**. En iPhone solo
funciona con Horus instalado en la pantalla de inicio (iOS 16.4 o más nuevo). Cerrar sesión lo desactiva en ese celular.

Puesta en marcha (una vez). Las claves están en `~/horus-avisos.env` del PC donde se generaron (no van al repositorio):
1. Pegar `supabase/schema.sql` en el SQL Editor.
2. Secrets de la función:
   `npx supabase secrets set --env-file ~/horus-avisos.env --project-ref TU-PROYECTO` y
   `npx supabase secrets set VAPID_SUBJECT=mailto:TU-CORREO --project-ref TU-PROYECTO`.
3. Desplegar: `npx supabase functions deploy avisos-push --no-verify-jwt --project-ref TU-PROYECTO`
4. SQL Editor (con `pg_net` y `pg_cron` activos), poniendo el valor de `AVISOS_CLAVE`. Corre a las 12:00 y 13:00 UTC y la
   función solo envía en la que son las 9 en Chile (así sigue a las 9 con el cambio de horario):
   ```sql
   select cron.schedule('avisos-push', '0 12,13 * * *',
     $$select net.http_post('https://TU-PROYECTO.supabase.co/functions/v1/avisos-push', '{}'::jsonb,
       headers := '{"Content-Type": "application/json", "x-clave": "VALOR-DE-AVISOS_CLAVE"}'::jsonb, timeout_milliseconds := 20000)$$);
   ```
5. Probar sin esperar a las 9 (envía de verdad si hay atrasadas):
   `curl -X POST https://TU-PROYECTO.supabase.co/functions/v1/avisos-push -H "x-clave: VALOR-DE-AVISOS_CLAVE" -d '{"forzar":true}'`.
   Responde cuántos avisos envió por empresa.
6. Guardar `VAPID_PRIVADA` y `AVISOS_CLAVE` en un lugar seguro y borrar `~/horus-avisos.env`. Si se pierde la privada,
   hay que generar un par nuevo, cambiar `VAPID_PUBLICA` en `js/avisos-push.js` y cada persona debe activar de nuevo.

## Respaldo
Cada noche (04:00 en verano, 03:00 en invierno) GitHub guarda una copia **cifrada** de la base de datos y la conserva 30 días:
**Actions → Respaldo de la base de datos → (un día) → Artifacts**. Incluye todas las tablas de Horus, las cuentas de usuario
y **todos los archivos de Storage** (fotos, videos, audios, planos y avatares). Si un archivo falta o llega incompleto, el
respaldo falla.
El repositorio es público: cualquiera con cuenta de GitHub puede descargar el archivo, pero sin la clave no se puede abrir.
Si un respaldo falla, GitHub te avisa por correo.

**Activarlo (una vez)**
1. En Supabase, botón **Connect** (arriba) → **Session pooler** → copia la URI
   (`postgresql://postgres.xxxx:[YOUR-PASSWORD]@aws-…pooler.supabase.com:5432/postgres`) y reemplaza `[YOUR-PASSWORD]`
   por la contraseña de la base de datos. Si no la sabes: **Project Settings → Database → Reset database password**
   (la app no usa esa contraseña; cambiarla no afecta nada). No uses "Direct connection": GitHub no la alcanza.
2. En GitHub, **Settings → Secrets and variables → Actions → New repository secret**:
   - `SUPABASE_DB_URL`: la URI del paso 1.
   - `RESPALDO_CLAVE`: una frase larga inventada (mínimo 16 caracteres). **Guárdala fuera de GitHub** (papel, gestor de
     contraseñas): sin ella los respaldos no se pueden abrir y nadie la puede recuperar.
   - `SUPABASE_SECRET_KEY`: en Supabase, **Project Settings → API Keys → Secret keys** (empieza con `sb_secret_`; si no hay,
     **Add new secret key**). Permite leer todos los archivos: nunca la pongas en la app ni la compartas.
   - `SUPABASE_URL` ya existe (lo usa la publicación de la app).
3. **Actions → Respaldo de la base de datos → Run workflow** para probarlo ahora.

**Abrir un respaldo**: descarga el zip desde Artifacts, descomprímelo y (pide la clave):
```bash
gpg -d horus-AAAA-MM-DD.tar.gpg | tar x      # deja horus.dump, usuarios.dump, archivos.tsv y la carpeta archivos/
```
Las fotos y videos quedan en `archivos/<bucket>/…` y se pueden abrir directo (ej. `archivos/equipos/omega/E-12/…jpg`).
**Recuperar algo borrado** (ej. un equipo): pasa la copia a texto y busca ahí la fila; se vuelve a insertar con el SQL Editor.
```bash
docker run --rm -v "$PWD:/r" -w /r postgres:17 pg_restore --data-only -t equipos -f equipos.sql horus.dump
```
**Recuperar todo** (si se perdió el proyecto): crea un proyecto nuevo en Supabase, toma su URI (paso 1) y:
```bash
export DB_URL='postgresql://…'   # la del proyecto NUEVO
docker run --rm -e DB_URL -v "$PWD:/r" -w /r postgres:17 sh -c \
  'pg_restore --no-owner -d "$DB_URL" usuarios.dump; pg_restore --no-owner -d "$DB_URL" horus.dump'
```
El aviso `schema "public" already exists` es normal. Después pega `schema.sql` en el SQL Editor (crea los buckets) y devuelve
los archivos (reemplaza los que ya estén). Usa la URL y la clave secreta del proyecto NUEVO, desde la carpeta del respaldo:
```bash
SUPABASE_URL='https://xxxx.supabase.co' SUPABASE_SECRET_KEY='sb_secret_…' python3 <repo>/supabase/archivos.py subir .
```
Para devolver solo algunos archivos, deja en `archivos.tsv` solo sus filas antes de correrlo.
Por último actualiza en GitHub los secretos `SUPABASE_URL`, `SUPABASE_KEY` y `SUPABASE_SECRET_KEY` (y `nube.json` de la
impresora del taller) con los datos del proyecto nuevo.

## Límites del plan gratis de Supabase
500 MB de base de datos y 1 GB de archivos para **todo** el sistema (antes eran 3 proyectos con su propio límite). Las fotos se reducen a ~300 KB; los videos y las lecturas de sala de bombas son lo que más ocupa. Si el proyecto no se usa en 7 días, Supabase lo pausa.

Limpieza a mano (SQL Editor). Horus nunca borra el historial ni los eventos solo; hazlo cuando el espacio lo pida:
```sql
-- Historial de cambios de más de un año
delete from auditoria where fecha < now() - interval '1 year';
-- Filas antiguas del historial creadas por las lecturas del ESP32 (antes de que se dejaran de registrar)
delete from auditoria where tabla = 'dispositivos' and accion = 'UPDATE'
  and (antes - 'ultima_lectura') = (despues - 'ultima_lectura');
-- Eventos de sala de bombas de más de 180 días
delete from eventos_sala where ts < now() - interval '180 days';
```
