-- =====================================================================
--  HORUS · Sistema unificado Omega Eléctrica + Lafken Austral
--  Pegar completo en Supabase → SQL Editor → Run (se puede ejecutar más de una vez)
--
--  Roles:
--    admin     → acceso total a ambas empresas (crear, editar, borrar, usuarios)
--    jefe      → jefe eléctrico: lo mismo que un operario de SU empresa, y además crea
--                órdenes de trabajo, asigna personal y verifica los trabajos terminados.
--                En Lafken es el supervisor: cambia el estado de las sanitizaciones. No borra nada.
--    operario  → todo dentro de SU empresa, pero sin borrar y sin editar
--                clientes, personal, usuarios ni dispositivos
--    cliente   → solo lectura de SUS equipos, servicios y sala de bombas
--                (según los módulos que el admin le habilite)
--    visitante → sin sesión: solo la ficha pública de un equipo (QR)
--    pendiente → usuario recién creado, sin acceso hasta que el admin lo asigne
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;

-- ============ AYUDANTES DEL SCRIPT (solo se usan al ejecutar este archivo) ============
-- Activa RLS y borra las políticas anteriores, para poder volver a crearlas
create or replace procedure horus_preparar_rls(p_tablas text[]) language plpgsql as $$
declare t text;
begin
  foreach t in array p_tablas loop
    execute format('alter table %I enable row level security', t);
    execute (select coalesce(string_agg(format('drop policy if exists %I on %I;', policyname, t), ' '), 'select 1')
               from pg_policies where schemaname = 'public' and tablename = t);
  end loop;
end $$;
-- Registra en el historial de cambios (tabla auditoria) lo que pase en estas tablas
create or replace procedure horus_auditar(p_tablas text[], p_eventos text default 'insert or update or delete')
language plpgsql as $$
declare t text;
begin
  foreach t in array p_tablas loop
    execute format('drop trigger if exists auditar on %I', t);
    execute format('create trigger auditar after %s on %I for each row execute function registrar_cambio()', p_eventos, t);
  end loop;
end $$;
-- Avisa los cambios en vivo a la app
create or replace procedure horus_tiempo_real(p_tablas text[]) language plpgsql as $$
declare t text;
begin
  foreach t in array p_tablas loop
    begin
      execute format('alter publication supabase_realtime add table %I', t);
    exception when duplicate_object then null;
    end;
  end loop;
end $$;
revoke all on procedure horus_preparar_rls(text[]), horus_auditar(text[], text), horus_tiempo_real(text[]) from public;

-- ============ EMPRESAS ============
create table if not exists empresas (
  id       text primary key,                       -- 'omega', 'lafken'
  nombre   text not null,
  modulos  text[] not null default '{}',           -- equipos, inventario, servicios, sala_bombas
  color    text not null default '#1f5fbf'
);
insert into empresas (id, nombre, modulos, color) values
  ('omega',  'Omega Eléctrica', '{equipos,inventario,sala_bombas}', '#1f5fbf'),
  ('lafken', 'Lafken Austral',  '{servicios}',                     '#1f7a5a')
on conflict (id) do nothing;

-- ============ CLIENTES ============
create table if not exists clientes (
  id          uuid primary key default gen_random_uuid(),
  empresa_id  text not null references empresas(id),
  nombre      text not null,
  rut         text,
  contacto    text,
  -- Módulos que el cliente puede ver al iniciar sesión
  modulos     text[] not null default '{equipos,servicios,sala_bombas}',
  creado_en   timestamptz not null default now(),
  unique (empresa_id, nombre)
);
alter table clientes add column if not exists telefono text;

-- RUT chileno con dígito verificador (módulo 11). Acepta "12.345.678-9", "12345678-9" o "123456789".
create or replace function rut_valido(p text) returns boolean language plpgsql immutable as $$
declare
  limpio text := upper(regexp_replace(coalesce(p, ''), '[^0-9kK]', '', 'g'));
  cuerpo text; dv text; suma int := 0; factor int := 2; resto int; esperado text;
begin
  if length(limpio) < 2 or length(limpio) > 9 or limpio !~ '^[0-9]+[0-9K]$' then return false; end if;
  cuerpo := left(limpio, -1);
  dv := right(limpio, 1);
  for i in reverse length(cuerpo)..1 loop
    suma := suma + substr(cuerpo, i, 1)::int * factor;
    factor := case when factor = 7 then 2 else factor + 1 end;
  end loop;
  resto := 11 - (suma % 11);
  esperado := case resto when 11 then '0' when 10 then 'K' else resto::text end;
  return dv = esperado;
end $$;

-- Se valida en la base de datos (además del formulario): nadie puede guardar un RUT o teléfono mal escrito.
-- "not valid" = se exige en todo cliente nuevo o editado, sin bloquear los que ya estaban guardados.
-- Para ver los clientes antiguos con RUT inválido:  select nombre, rut from clientes where not rut_valido(rut);
alter table clientes drop constraint if exists clientes_rut_valido;
alter table clientes add constraint clientes_rut_valido check (rut is null or rut_valido(rut)) not valid;
-- Teléfono chileno normalizado: +56 9 1234 5678 (celular) o +56 2 1234 5678 (fijo)
alter table clientes drop constraint if exists clientes_telefono_valido;
alter table clientes add constraint clientes_telefono_valido check (telefono is null or telefono ~ '^\+56 [2-9] [0-9]{4} [0-9]{4}$') not valid;

-- ============ PERFILES (usuarios) ============
create table if not exists perfiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  email       text,
  nombre      text,
  rol         text not null default 'pendiente'
              check (rol in ('admin','jefe','operario','cliente','pendiente')),
  empresa_id  text references empresas(id),
  cliente_id  uuid references clientes(id) on delete set null,
  activo      boolean not null default true,
  creado_en   timestamptz not null default now()
);

-- Rol "jefe" (jefe eléctrico) en bases creadas antes de que existiera
alter table perfiles drop constraint if exists perfiles_rol_check;
alter table perfiles add constraint perfiles_rol_check
  check (rol in ('admin','jefe','operario','cliente','pendiente'));

-- Coherencia: el operario necesita empresa; el cliente necesita cliente (y hereda su empresa)
create or replace function perfiles_coherencia() returns trigger language plpgsql as $$
begin
  if new.rol = 'cliente' then
    if new.cliente_id is null then raise exception 'Un usuario cliente debe tener un cliente asignado'; end if;
    select empresa_id into new.empresa_id from clientes where id = new.cliente_id;
  elsif new.rol in ('operario','jefe') then
    if new.empresa_id is null then raise exception 'Un operario o jefe debe tener una empresa asignada'; end if;
    new.cliente_id := null;
  elsif new.rol = 'admin' then
    new.cliente_id := null;
  end if;
  return new;
end $$;
drop trigger if exists perfiles_coherencia on perfiles;
create trigger perfiles_coherencia before insert or update on perfiles
  for each row execute function perfiles_coherencia();

-- Cada usuario nuevo de Supabase Auth queda como "pendiente" (sin acceso)
create or replace function crear_perfil() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into perfiles (id, email) values (new.id, new.email) on conflict (id) do nothing;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function crear_perfil();

insert into perfiles (id, email) select id, email from auth.users on conflict (id) do nothing;
-- Si todavía no hay administrador, el usuario más antiguo pasa a serlo
update perfiles set rol = 'admin'
 where id = (select id from auth.users order by created_at limit 1)
   and not exists (select 1 from perfiles where rol = 'admin');

-- ============ FUNCIONES DE PERMISOS ============
create or replace function mi_rol() returns text
language sql stable security definer set search_path = public as $$
  select rol from perfiles where id = auth.uid() and activo;
$$;
create or replace function mi_empresa() returns text
language sql stable security definer set search_path = public as $$
  select empresa_id from perfiles where id = auth.uid() and activo;
$$;
create or replace function mi_cliente() returns uuid
language sql stable security definer set search_path = public as $$
  select cliente_id from perfiles where id = auth.uid() and activo and rol = 'cliente';
$$;
create or replace function es_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(mi_rol() = 'admin', false);
$$;
-- Admin, u operario/jefe de esa empresa
create or replace function es_staff(p_empresa text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(mi_rol() = 'admin' or (mi_rol() in ('operario','jefe') and mi_empresa() = p_empresa), false);
$$;
-- Admin, o jefe de esa empresa (crea órdenes de trabajo y verifica trabajos)
create or replace function es_jefe(p_empresa text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(mi_rol() = 'admin' or (mi_rol() = 'jefe' and mi_empresa() = p_empresa), false);
$$;
-- Cliente con sesión, dueño del registro y con el módulo habilitado
create or replace function cliente_ve(p_cliente uuid, p_modulo text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(p_cliente is not null and mi_cliente() = p_cliente and exists (
    select 1 from clientes c where c.id = p_cliente and p_modulo = any(c.modulos)), false);
$$;

-- ============ PERSONAL (trabajadores que se asignan a servicios) ============
create table if not exists personal (
  id          uuid primary key default gen_random_uuid(),
  empresa_id  text not null references empresas(id),
  nombre      text not null,
  activo      boolean not null default true,
  creado_en   timestamptz not null default now(),
  unique (empresa_id, nombre)
);
-- Vínculo opcional con la cuenta de usuario (una persona = una cuenta). Si se borra la cuenta, la persona queda.
alter table personal add column if not exists usuario_id uuid references perfiles(id) on delete set null;
create unique index if not exists personal_usuario_idx on personal (usuario_id) where usuario_id is not null;

-- ============ EQUIPOS (motores / bombas) ============
create table if not exists equipos (
  id                 text primary key default substr(md5(gen_random_uuid()::text), 1, 8),
  empresa_id         text not null default 'omega' references empresas(id),
  cliente_id         uuid references clientes(id),
  tipo_motor         text,
  tipo_voltaje       text,
  tipo_mantenimiento text,
  encargados         text,
  t_u numeric, t_v numeric, t_w numeric,
  u_v numeric, u_w numeric, v_w numeric,
  u_x numeric, v_y numeric, w_z numeric,
  rodamientos        text,
  sello              text,
  reten              text,
  placa_bornera      text,
  proceso            text,
  notas              text,
  estado             text default 'Pendiente',
  creado_en          timestamptz not null default now(),
  creado_por         uuid default auth.uid() references auth.users(id) on delete set null,
  actualizado_en     timestamptz not null default now()
);
create index if not exists equipos_empresa_idx on equipos (empresa_id, creado_en desc);
create index if not exists equipos_cliente_idx on equipos (cliente_id);

-- Fecha de última modificación automática (si no se indica una a mano, como en la migración)
create or replace function marcar_actualizado() returns trigger language plpgsql as $$
begin
  if new.actualizado_en is not distinct from old.actualizado_en
     and (to_jsonb(new) - 'actualizado_en') is distinct from (to_jsonb(old) - 'actualizado_en') then
    new.actualizado_en := now();
  end if;
  return new;
end $$;
drop trigger if exists equipos_actualizado on equipos;
create trigger equipos_actualizado before update on equipos
  for each row execute function marcar_actualizado();

create table if not exists fotos_equipo (
  id         uuid primary key default gen_random_uuid(),
  equipo_id  text not null references equipos(id) on delete cascade,
  ruta       text not null unique,                 -- <empresa>/<equipo>/<archivo>
  creado_en  timestamptz not null default now(),
  creado_por uuid default auth.uid() references auth.users(id) on delete set null
);
create index if not exists fotos_equipo_idx on fotos_equipo (equipo_id);

create table if not exists videos_equipo (
  id         uuid primary key default gen_random_uuid(),
  equipo_id  text not null references equipos(id) on delete cascade,
  ruta       text not null unique,
  creado_en  timestamptz not null default now(),
  creado_por uuid default auth.uid() references auth.users(id) on delete set null
);
create index if not exists videos_equipo_idx on videos_equipo (equipo_id);

-- ============ INVENTARIO ============
create table if not exists productos (
  id            uuid primary key default gen_random_uuid(),
  empresa_id    text not null default 'omega' references empresas(id),
  codigo        text not null,
  nombre        text not null,
  categoria     text,
  ubicacion     text,
  unidad        text not null default 'un',
  stock         numeric not null default 0 constraint productos_stock_check check (stock >= 0),
  stock_minimo  numeric not null default 0,
  activo        boolean not null default true,
  creado_en     timestamptz not null default now(),
  unique (empresa_id, codigo)
);

create table if not exists movimientos (
  id           bigint generated always as identity primary key,
  producto_id  uuid not null references productos(id) on delete cascade,
  tipo         text not null check (tipo in ('entrada','salida')),
  cantidad     numeric not null check (cantidad > 0),
  motivo       text,
  usuario      text default (auth.jwt() ->> 'email'),
  migrado      boolean not null default false,      -- true solo en la migración: no mueve el stock
  creado_en    timestamptz not null default now()
);
create index if not exists movimientos_producto_idx on movimientos (producto_id, creado_en desc);
create index if not exists movimientos_fecha_idx on movimientos (creado_en desc);

-- El stock cambia solo con movimientos, en la misma transacción
create or replace function aplicar_movimiento() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.migrado then return new; end if;
  if new.tipo = 'entrada' then
    update productos set stock = stock + new.cantidad where id = new.producto_id;
  else
    update productos set stock = stock - new.cantidad where id = new.producto_id;
  end if;
  return new;
end $$;
drop trigger if exists trg_aplicar_movimiento on movimientos;
create trigger trg_aplicar_movimiento after insert on movimientos
  for each row execute function aplicar_movimiento();

-- ============ SERVICIOS ============
create table if not exists servicios (
  id             uuid primary key default gen_random_uuid(),
  empresa_id     text not null references empresas(id),
  cliente_id     uuid not null references clientes(id),
  fecha          date not null default current_date,
  tipos          text[] not null default '{}',
  otros_detalle  text,
  observaciones  text,
  creado_en      timestamptz not null default now()
);
create index if not exists servicios_fecha_idx on servicios (empresa_id, fecha desc);
create index if not exists servicios_cliente_idx on servicios (cliente_id);

create table if not exists servicio_personal (
  servicio_id  uuid not null references servicios(id) on delete cascade,
  personal_id  uuid not null references personal(id),
  primary key (servicio_id, personal_id)
);

-- ============ SALA DE BOMBAS ============
create table if not exists dispositivos (
  id              text primary key,                -- DEVICE_ID del ESP32, ej. 'sala-bombas-01'
  empresa_id      text not null default 'omega' references empresas(id),
  cliente_id      uuid references clientes(id) on delete set null,
  nombre          text not null,
  ubicacion       text,
  activo          boolean not null default true,
  umbrales        jsonb not null default
    '{"temp_min":5,"temp_max":40,"hum_min":20,"hum_max":80,"pres_min":950,"pres_max":1050,"margen_rocio":2,"offline_seg":60}',
  ultima_lectura  timestamptz,
  creado_en       timestamptz not null default now()
);

-- Clave del ESP32 (separada: nadie la puede leer desde la app)
create table if not exists dispositivo_claves (
  dispositivo_id  text primary key references dispositivos(id) on delete cascade,
  clave_hash      text not null
);

create table if not exists lecturas (
  id               bigint generated always as identity primary key,
  dispositivo_id   text not null references dispositivos(id) on delete cascade,
  ts               timestamptz not null default now(),
  motivo           text,
  temperatura      real, humedad real, punto_rocio real,
  presion          real, temperatura_bmp real,
  movimiento       boolean not null default false,
  pir_calentando   boolean not null default false,
  rssi             integer, uptime_s integer,
  errores          text[] not null default '{}'
);
create index if not exists lecturas_disp_ts_idx on lecturas (dispositivo_id, ts desc);

create table if not exists eventos_sala (
  id              bigint generated always as identity primary key,
  dispositivo_id  text not null references dispositivos(id) on delete cascade,
  ts              timestamptz not null default now(),
  tipo            text not null,
  detalle         text
);
create index if not exists eventos_sala_idx on eventos_sala (dispositivo_id, ts desc);

-- puede_ver_dispositivo() ya no se usa (lecturas_ver y eventos_ver miran la tabla dispositivos). Solo borra la función:
-- sin "cascade", si algo dependiera de ella el script se detiene sin tocar nada.
drop function if exists puede_ver_dispositivo(text);

-- ============ HISTORIAL DE CAMBIOS ============
create table if not exists auditoria (
  id             bigint generated always as identity primary key,
  fecha          timestamptz not null default now(),
  usuario_id     uuid,
  usuario_email  text,
  tabla          text not null,
  accion         text not null check (accion in ('INSERT','UPDATE','DELETE')),
  registro_id    text,
  antes          jsonb,
  despues        jsonb
);
create index if not exists auditoria_fecha_idx on auditoria (fecha desc);

create or replace function registrar_cambio() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_antes jsonb; v_despues jsonb;
begin
  if tg_op = 'INSERT' then v_despues := to_jsonb(new);
  elsif tg_op = 'UPDATE' then v_antes := to_jsonb(old); v_despues := to_jsonb(new);
  else v_antes := to_jsonb(old);
  end if;
  -- Sin cambios reales (o solo la hora de la última lectura del ESP32, que cambia cada 10 s): no se registra
  if tg_op = 'UPDATE' and (v_antes - 'actualizado_en' - 'ultima_lectura')
                        = (v_despues - 'actualizado_en' - 'ultima_lectura') then return null; end if;
  insert into auditoria (usuario_id, usuario_email, tabla, accion, registro_id, antes, despues)
  values (auth.uid(), (select email from perfiles where id = auth.uid()), tg_table_name, tg_op,
          coalesce(v_despues->>'servicio_id', v_antes->>'servicio_id',
                   v_despues->>'equipo_id', v_antes->>'equipo_id',
                   v_despues->>'id', v_antes->>'id'),
          v_antes, v_despues);
  return null;
end $$;

call horus_auditar(array['clientes','perfiles','personal','equipos','fotos_equipo','videos_equipo',
                          'productos','movimientos','servicios','servicio_personal','dispositivos','empresas']);

-- ============ SEGURIDAD (Row Level Security) ============
call horus_preparar_rls(array['empresas','clientes','perfiles','personal','equipos','fotos_equipo','videos_equipo',
                              'productos','movimientos','servicios','servicio_personal','dispositivos',
                              'dispositivo_claves','lecturas','eventos_sala','auditoria']);

-- Empresas: todos los usuarios con sesión las ven; solo admin las cambia
create policy "empresas_ver"    on empresas for select to authenticated using (true);
create policy "empresas_admin"  on empresas for update to authenticated using (es_admin()) with check (es_admin());

-- Clientes: staff de la empresa (o el propio cliente) ve; solo admin crea/edita/borra
create policy "clientes_ver"    on clientes for select to authenticated using (es_staff(empresa_id) or id = mi_cliente());
create policy "clientes_crear"  on clientes for insert to authenticated with check (es_admin());
create policy "clientes_editar" on clientes for update to authenticated using (es_admin()) with check (es_admin());
create policy "clientes_borrar" on clientes for delete to authenticated using (es_admin());

-- Perfiles: cada uno ve el suyo; admin ve y edita todos (menos su propio rol)
create policy "perfiles_ver"    on perfiles for select to authenticated using (id = auth.uid() or es_admin());
create policy "perfiles_editar" on perfiles for update to authenticated
  using (es_admin() and id <> auth.uid()) with check (es_admin() and id <> auth.uid());

-- Personal: staff ve; solo admin gestiona
create policy "personal_ver"    on personal for select to authenticated using (es_staff(empresa_id));
create policy "personal_crear"  on personal for insert to authenticated with check (es_admin());
create policy "personal_editar" on personal for update to authenticated using (es_admin()) with check (es_admin());
create policy "personal_borrar" on personal for delete to authenticated using (es_admin());

-- Equipos: staff ve/crea/edita; solo admin borra. Los clientes y visitantes usan
-- las funciones mis_equipos() / ficha_publica() que devuelven solo los datos limitados.
create policy "equipos_ver"     on equipos for select to authenticated using (es_staff(empresa_id));
create policy "equipos_crear"   on equipos for insert to authenticated with check (es_staff(empresa_id));
create policy "equipos_editar"  on equipos for update to authenticated using (es_staff(empresa_id)) with check (es_staff(empresa_id));
create policy "equipos_borrar"  on equipos for delete to authenticated using (es_admin());

-- El cliente con sesión (con el módulo Equipos) ve las fotos y videos de SUS equipos; sin sesión, nadie
create or replace function cliente_ve_equipo(p_equipo text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select cliente_ve(e.cliente_id, 'equipos') from equipos e where e.id = p_equipo), false);
$$;
create policy "fotos_ver"     on fotos_equipo for select to authenticated
  using (exists (select 1 from equipos e where e.id = equipo_id) or cliente_ve_equipo(equipo_id));
create policy "fotos_crear"   on fotos_equipo for insert to authenticated
  with check (exists (select 1 from equipos e where e.id = equipo_id));
create policy "fotos_borrar"  on fotos_equipo for delete to authenticated using (es_admin());
create policy "videos_ver"    on videos_equipo for select to authenticated
  using (exists (select 1 from equipos e where e.id = equipo_id) or cliente_ve_equipo(equipo_id));
create policy "videos_crear"  on videos_equipo for insert to authenticated
  with check (exists (select 1 from equipos e where e.id = equipo_id));
create policy "videos_borrar" on videos_equipo for delete to authenticated using (es_admin());

-- Inventario: solo staff; el historial de movimientos nunca se borra ni se edita
create policy "productos_ver"    on productos for select to authenticated using (es_staff(empresa_id));
create policy "productos_crear"  on productos for insert to authenticated with check (es_staff(empresa_id));
create policy "productos_editar" on productos for update to authenticated using (es_staff(empresa_id)) with check (es_staff(empresa_id));
create policy "productos_borrar" on productos for delete to authenticated using (es_admin());
create policy "movimientos_ver"   on movimientos for select to authenticated
  using (exists (select 1 from productos p where p.id = producto_id));
create policy "movimientos_crear" on movimientos for insert to authenticated
  with check (not migrado and exists (select 1 from productos p where p.id = producto_id));

-- Servicios: staff ve/crea/edita; admin borra. Clientes usan mis_servicios().
create policy "servicios_ver"    on servicios for select to authenticated using (es_staff(empresa_id));
create policy "servicios_crear"  on servicios for insert to authenticated with check (es_staff(empresa_id));
create policy "servicios_editar" on servicios for update to authenticated using (es_staff(empresa_id)) with check (es_staff(empresa_id));
create policy "servicios_borrar" on servicios for delete to authenticated using (es_admin());
create policy "sp_ver"    on servicio_personal for select to authenticated
  using (exists (select 1 from servicios s where s.id = servicio_id));
create policy "sp_crear"  on servicio_personal for insert to authenticated
  with check (exists (select 1 from servicios s where s.id = servicio_id));
-- quitar a alguien de un servicio es parte de editarlo (como en la app anterior)
create policy "sp_quitar" on servicio_personal for delete to authenticated
  using (exists (select 1 from servicios s where s.id = servicio_id));

-- Sala de bombas: staff y el cliente dueño (con el módulo) ven; solo admin gestiona dispositivos
create policy "disp_ver"    on dispositivos for select to authenticated
  using (es_staff(empresa_id) or cliente_ve(cliente_id, 'sala_bombas'));
create policy "disp_crear"  on dispositivos for insert to authenticated with check (es_admin());
create policy "disp_editar" on dispositivos for update to authenticated using (es_admin()) with check (es_admin());
create policy "disp_borrar" on dispositivos for delete to authenticated using (es_admin());
-- dispositivo_claves: sin políticas → nadie la lee ni escribe desde la app
-- Lecturas y eventos: se ven si se ve el dispositivo (usa la política de dispositivos, que tiene pocas filas;
-- revisar el permiso fila por fila hacía que el gráfico de 31 días pasara de 8 s y Supabase lo cortara)
create policy "lecturas_ver" on lecturas     for select to authenticated using (dispositivo_id in (select id from dispositivos));
create policy "eventos_ver"  on eventos_sala for select to authenticated using (dispositivo_id in (select id from dispositivos));

-- Historial de cambios: solo admin lo ve; nadie lo puede escribir ni borrar
create policy "auditoria_ver" on auditoria for select to authenticated using (es_admin());

-- ============ VISTA LIMITADA DE EQUIPOS (clientes y visitantes) ============
create or replace function equipo_limitado(e equipos) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', e.id,
    'empresa', (select nombre from empresas where id = e.empresa_id),
    'cliente', (select nombre from clientes where id = e.cliente_id),
    'tipo_motor', e.tipo_motor,
    'tipo_voltaje', e.tipo_voltaje,
    'tipo_mantenimiento', e.tipo_mantenimiento,
    'estado', e.estado,
    'creado_en', e.creado_en,
    'actualizado_en', e.actualizado_en);
$$;
revoke all on function equipo_limitado(equipos) from public, anon;

-- Ficha pública del QR: cualquiera con el enlace (con o sin sesión)
create or replace function ficha_publica(p_id text) returns jsonb
language sql stable security definer set search_path = public as $$
  select equipo_limitado(e) from equipos e where e.id = p_id;
$$;
grant execute on function ficha_publica(text) to anon, authenticated;

-- Equipos del cliente con sesión
create or replace function mis_equipos() returns setof jsonb
language sql stable security definer set search_path = public as $$
  select equipo_limitado(e) from equipos e
   where cliente_ve(e.cliente_id, 'equipos') order by e.creado_en desc;
$$;

-- Servicios del cliente con sesión (las observaciones son internas: al cliente le llegan vacías)
create or replace function mis_servicios()
returns table (id uuid, fecha date, tipos text[], otros_detalle text, observaciones text, personal text[])
language sql stable security definer set search_path = public as $$
  select s.id, s.fecha, s.tipos, s.otros_detalle, null::text,
         array(select p.nombre from servicio_personal sp join personal p on p.id = sp.personal_id
                where sp.servicio_id = s.id order by p.nombre)
    from servicios s
   where cliente_ve(s.cliente_id, 'servicios')
   order by s.fecha desc, s.creado_en desc;
$$;

-- ============ SALA DE BOMBAS: recepción desde el ESP32 ============
create or replace function num_o_null(v jsonb) returns real
language sql immutable as $$
  select case when jsonb_typeof(v) = 'number' then (v #>> '{}')::real end;
$$;

create or replace function registrar_evento_sala(p_disp text, p_tipo text, p_detalle text, p_cooldown_seg int)
returns void language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from eventos_sala where dispositivo_id = p_disp and tipo = p_tipo
              and ts > now() - make_interval(secs => p_cooldown_seg)) then return; end if;
  insert into eventos_sala (dispositivo_id, tipo, detalle) values (p_disp, p_tipo, p_detalle);
end $$;

-- El ESP32 (o el simulador) llama: POST /rest/v1/rpc/registrar_lectura
--   { "p_dispositivo": "sala-bombas-01", "p_clave": "...", "p_datos": { temperatura, humedad, ... } }
create or replace function registrar_lectura(p_dispositivo text, p_clave text, p_datos jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  d dispositivos; h text; l lecturas; u jsonb;
begin
  -- for update: los pedidos en paralelo esperan en fila y ven la ultima_lectura nueva (si no, se salta el límite de 5 s)
  select * into d from dispositivos where id = p_dispositivo and activo for update;
  select clave_hash into h from dispositivo_claves where dispositivo_id = p_dispositivo;
  if d.id is null or h is null or crypt(coalesce(p_clave, ''), h) <> h then
    raise exception 'Dispositivo o clave inválidos' using errcode = '28000';
  end if;
  -- Máximo una lectura cada 5 s: una clave robada no puede llenar la base
  if d.ultima_lectura > now() - interval '5 seconds' then
    return jsonb_build_object('ok', false, 'motivo', 'muy_seguido');
  end if;

  insert into lecturas (dispositivo_id, motivo, temperatura, humedad, punto_rocio, presion, temperatura_bmp,
                        movimiento, pir_calentando, rssi, uptime_s, errores)
  values (d.id, left(coalesce(p_datos->>'motivo', 'periodico'), 20),
          num_o_null(p_datos->'temperatura'), num_o_null(p_datos->'humedad'), num_o_null(p_datos->'punto_rocio'),
          num_o_null(p_datos->'presion'), num_o_null(p_datos->'temperatura_bmp'),
          coalesce((p_datos->>'movimiento')::boolean, false), coalesce((p_datos->>'pir_calentando')::boolean, false),
          num_o_null(p_datos->'rssi')::int, num_o_null(p_datos->'uptime_s')::int,
          coalesce(array(select left(x, 40) from jsonb_array_elements_text(
                    case when jsonb_typeof(p_datos->'errores') = 'array' then p_datos->'errores' else '[]' end) x limit 5), '{}'))
  returning * into l;

  update dispositivos set ultima_lectura = l.ts where id = d.id;

  u := d.umbrales;
  if l.movimiento then perform registrar_evento_sala(d.id, 'movimiento', 'Movimiento detectado en la sala', 60); end if;
  if l.temperatura > (u->>'temp_max')::real then perform registrar_evento_sala(d.id, 'temp_alta', format('Temperatura alta: %s °C', l.temperatura), 300); end if;
  if l.temperatura < (u->>'temp_min')::real then perform registrar_evento_sala(d.id, 'temp_baja', format('Temperatura baja: %s °C', l.temperatura), 300); end if;
  if l.humedad > (u->>'hum_max')::real then perform registrar_evento_sala(d.id, 'hum_alta', format('Humedad alta: %s %%', l.humedad), 300); end if;
  if l.humedad < (u->>'hum_min')::real then perform registrar_evento_sala(d.id, 'hum_baja', format('Humedad baja: %s %%', l.humedad), 300); end if;
  if l.presion > (u->>'pres_max')::real or l.presion < (u->>'pres_min')::real then
    perform registrar_evento_sala(d.id, 'presion_fuera', format('Presión fuera de rango: %s hPa', l.presion), 300); end if;
  if l.temperatura - l.punto_rocio < (u->>'margen_rocio')::real then
    perform registrar_evento_sala(d.id, 'condensacion', format('Riesgo de condensación (T %s °C, rocío %s °C)', l.temperatura, l.punto_rocio), 300); end if;
  if cardinality(l.errores) > 0 then
    perform registrar_evento_sala(d.id, 'falla_sensor', 'Sensor sin respuesta: ' || array_to_string(l.errores, ', '), 300); end if;

  -- Limpieza ocasional: conserva 90 días de lecturas
  if random() < 0.002 then delete from lecturas where ts < now() - interval '90 days'; end if;

  return jsonb_build_object('ok', true);
end $$;
revoke all on function registrar_lectura(text, text, jsonb) from public;
grant execute on function registrar_lectura(text, text, jsonb) to anon, authenticated;
revoke all on function registrar_evento_sala(text, text, text, int) from public, anon, authenticated;

-- Admin fija la clave del ESP32 (se guarda cifrada)
create or replace function fijar_clave_dispositivo(p_dispositivo text, p_clave text)
returns void language plpgsql security definer set search_path = public, extensions as $$
begin
  if not es_admin() then raise exception 'Solo el administrador puede cambiar la clave'; end if;
  if length(coalesce(p_clave, '')) < 8 then raise exception 'La clave debe tener al menos 8 caracteres'; end if;
  insert into dispositivo_claves (dispositivo_id, clave_hash) values (p_dispositivo, crypt(p_clave, gen_salt('bf')))
  on conflict (dispositivo_id) do update set clave_hash = excluded.clave_hash;
end $$;
revoke all on function fijar_clave_dispositivo(text, text) from public, anon;
grant execute on function fijar_clave_dispositivo(text, text) to authenticated;

-- Historial promediado para los gráficos (~300 puntos). Respeta los permisos de lecturas.
create or replace function historial_sala(p_dispositivo text, p_horas int)
returns table (ts timestamptz, temperatura real, humedad real, presion real, punto_rocio real, movimiento boolean)
language sql stable as $$
  with p as (select greatest(least(coalesce(p_horas, 24), 24 * 31), 1) as horas),
       b as (select greatest(floor(horas * 3600 / 300.0), 10)::int as seg, horas from p)
  select to_timestamp(floor(extract(epoch from l.ts) / b.seg) * b.seg) as ts,
         round(avg(l.temperatura)::numeric, 1)::real, round(avg(l.humedad)::numeric, 1)::real,
         round(avg(l.presion)::numeric, 1)::real, round(avg(l.punto_rocio)::numeric, 1)::real,
         bool_or(l.movimiento)
    from lecturas l, b
   where l.dispositivo_id = p_dispositivo and l.ts >= now() - make_interval(hours => b.horas)
   group by 1 order by 1;
$$;

-- ============ NIVEL DE ESTANQUE (sensor Tuya ME201W) ============
-- El sensor manda sus datos a la nube de Tuya; la Edge Function "tuya-nivel" los trae cada minuto
-- (pg_cron, ver README) y los guarda con registrar_nivel().
alter table dispositivos add column if not exists tipo text not null default 'ambiente';
alter table dispositivos drop constraint if exists dispositivos_tipo_check;
alter table dispositivos add constraint dispositivos_tipo_check check (tipo in ('ambiente', 'estanque'));
alter table lecturas add column if not exists nivel_m real;        -- altura del agua desde el fondo
alter table lecturas add column if not exists nivel_pct real;      -- % de la profundidad máxima configurada en la app
alter table lecturas add column if not exists nivel_estado text;   -- normal | upper_alarm | lower_alarm
alter table lecturas add column if not exists bateria integer;

insert into dispositivos (id, nombre, ubicacion, tipo, umbrales) values
  ('estanque-01', 'Estanque sala de bombas', 'Sala de bombas', 'estanque', '{"offline_seg":900,"bateria_min":20}')
on conflict (id) do nothing;

create or replace function registrar_nivel(p_dispositivo text, p_datos jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d dispositivos; l lecturas;
begin
  select * into d from dispositivos where id = p_dispositivo and activo and tipo = 'estanque';
  if d.id is null then raise exception 'Estanque % no existe o está inactivo', p_dispositivo; end if;

  insert into lecturas (dispositivo_id, motivo, nivel_m, nivel_pct, nivel_estado, bateria)
  values (d.id, 'tuya', num_o_null(p_datos->'nivel_m'), num_o_null(p_datos->'nivel_pct'),
          left(p_datos->>'nivel_estado', 20), num_o_null(p_datos->'bateria')::int)
  returning * into l;
  update dispositivos set ultima_lectura = l.ts where id = d.id;

  if l.nivel_estado = 'upper_alarm' then
    perform registrar_evento_sala(d.id, 'nivel_alto', format('Nivel ALTO: %s m (%s %%)', l.nivel_m, l.nivel_pct), 600); end if;
  if l.nivel_estado = 'lower_alarm' then
    perform registrar_evento_sala(d.id, 'nivel_bajo', format('Nivel BAJO: %s m (%s %%)', l.nivel_m, l.nivel_pct), 600); end if;
  if l.bateria < coalesce((d.umbrales->>'bateria_min')::int, 20) then
    perform registrar_evento_sala(d.id, 'bateria_baja', format('Batería del sensor baja: %s %%', l.bateria), 86400); end if;
  return jsonb_build_object('ok', true);
end $$;
revoke all on function registrar_nivel(text, jsonb) from public, anon, authenticated;
grant execute on function registrar_nivel(text, jsonb) to service_role;

create or replace function historial_nivel(p_dispositivo text, p_horas int)
returns table (ts timestamptz, nivel_m real, nivel_pct real)
language sql stable as $$
  with p as (select greatest(least(coalesce(p_horas, 24), 24 * 31), 1) as horas),
       b as (select greatest(floor(horas * 3600 / 300.0), 10)::int as seg, horas from p)
  select to_timestamp(floor(extract(epoch from l.ts) / b.seg) * b.seg) as ts,
         round(avg(l.nivel_m)::numeric, 2)::real, round(avg(l.nivel_pct)::numeric, 0)::real
    from lecturas l, b
   where l.dispositivo_id = p_dispositivo and l.ts >= now() - make_interval(hours => b.horas)
   group by 1 order by 1;
$$;

-- ============ ARCHIVOS (fotos y videos de equipos) ============
-- ¿El archivo ya tiene su registro? Si no lo tiene (falló el paso de guardarlo), quien lo subió lo puede borrar.
-- (plpgsql: las tablas ot_archivos y la columna servicios.foto se crean más abajo y aquí solo se consulta al usarla)
create or replace function ruta_registrada(p_ruta text) returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  return exists (select 1 from fotos_equipo where ruta = p_ruta)
      or exists (select 1 from videos_equipo where ruta = p_ruta)
      or exists (select 1 from ot_archivos where ruta = p_ruta)
      or exists (select 1 from servicios where foto = p_ruta or foto_obs = p_ruta)
      or exists (select 1 from servicio_archivos where ruta = p_ruta)
      or exists (select 1 from sanitizacion_fotos where ruta = p_ruta)
      or exists (select 1 from cliente_planos where ruta = p_ruta);
end $$;
-- Bucket privado; 50 MB por archivo. Ruta: <empresa>/<equipo>/<archivo>
insert into storage.buckets (id, name, public, file_size_limit)
values ('equipos', 'equipos', false, 52428800)
on conflict (id) do nothing;

drop policy if exists "horus_archivos_leer"   on storage.objects;
drop policy if exists "horus_archivos_subir"  on storage.objects;
drop policy if exists "horus_archivos_borrar" on storage.objects;
-- ¿El archivo es una foto o video de un equipo del cliente con sesión?
create or replace function cliente_ve_archivo(p_ruta text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from fotos_equipo where ruta = p_ruta and cliente_ve_equipo(equipo_id))
      or exists (select 1 from videos_equipo where ruta = p_ruta and cliente_ve_equipo(equipo_id));
$$;
revoke all on function cliente_ve_equipo(text), cliente_ve_archivo(text) from public, anon;
grant execute on function cliente_ve_equipo(text), cliente_ve_archivo(text) to authenticated;
create policy "horus_archivos_leer"   on storage.objects for select to authenticated
  using (bucket_id = 'equipos' and (es_staff((storage.foldername(name))[1]) or cliente_ve_archivo(name)));
create policy "horus_archivos_subir"  on storage.objects for insert to authenticated
  with check (bucket_id = 'equipos' and es_staff((storage.foldername(name))[1]));
create policy "horus_archivos_borrar" on storage.objects for delete to authenticated
  using (bucket_id = 'equipos' and (es_admin() or (owner_id = auth.uid()::text and not ruta_registrada(name))));

-- ============ TIEMPO REAL ============
-- Solo las tablas que la app escucha (sb.channel): Sala de bombas consulta cada 5 s y no las necesita
call horus_tiempo_real(array['equipos','productos','movimientos']);

-- =====================================================================
-- ============ PERMISOS ESPECIALES, BOBINADO Y LISTA DE PRECIOS ============
-- =====================================================================

-- Permisos extra por usuario (los asigna el admin). Hoy: 'bobinado'.
alter table perfiles add column if not exists permisos text[] not null default '{}';

-- Admin siempre; operario o jefe solo si el admin le dio el permiso
create or replace function tiene_permiso(p text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select rol = 'admin' or (rol in ('operario','jefe') and p = any(permisos))
                     from perfiles where id = auth.uid() and activo), false);
$$;

-- Módulos nuevos para Omega (solo se agregan si la empresa todavía no tiene ninguno de los dos)
update empresas set modulos = modulos || '{bobinado,precios}'::text[]
 where id = 'omega' and not (modulos && '{bobinado,precios}'::text[]);

-- ---------- BOBINADO: registro de motores rebobinados ----------
create table if not exists bobinados (
  id                uuid primary key default gen_random_uuid(),
  empresa_id        text not null references empresas(id),
  fecha             date not null default current_date,
  estado            text not null default 'Recibido',
  cliente_id        uuid references clientes(id) on delete set null,
  -- Datos de placa
  marca             text,
  modelo            text,
  serie             text,
  potencia          numeric,
  potencia_unidad   text not null default 'kW' check (potencia_unidad in ('kW','HP')),
  rpm               integer,
  voltaje           text,
  corriente         text,
  frecuencia        integer default 50,
  fases             integer default 3 check (fases in (1, 3)),
  -- Datos del bobinado
  ranuras           integer,
  polos             integer,
  tipo_bobinado     text,
  paso              text,
  vueltas           text,
  calibre           text,
  alambres_paralelo integer,
  conexion          text,
  peso_cobre        numeric,
  observaciones     text,
  creado_por        uuid default auth.uid() references perfiles(id) on delete set null,
  creado_en         timestamptz not null default now(),
  actualizado_en    timestamptz not null default now()
);
create index if not exists bobinados_empresa_fecha_idx on bobinados (empresa_id, fecha desc);

drop trigger if exists marcar_actualizado on bobinados;
create trigger marcar_actualizado before update on bobinados
  for each row execute function marcar_actualizado();
call horus_auditar(array['bobinados']);

-- ---------- LISTA DE PRECIOS: una por mes; nadie puede modificar sus productos ----------
create table if not exists listas_precios (
  id           uuid primary key default gen_random_uuid(),
  empresa_id   text not null references empresas(id),
  periodo      date not null,                 -- primer día del mes
  nombre       text not null,
  archivo      text,
  total        integer not null default 0,
  tipos        text[] not null default '{}',
  cargado_por  uuid default auth.uid() references perfiles(id) on delete set null,
  cargado_en   timestamptz not null default now(),
  unique (empresa_id, periodo)
);
create table if not exists precios (
  id           bigint generated always as identity primary key,
  lista_id     uuid not null references listas_precios(id) on delete cascade,
  codigo       text,
  tipo         text,
  descripcion  text not null,
  unidad       text,
  precio       numeric
);
create index if not exists precios_lista_idx  on precios (lista_id, descripcion);
create index if not exists precios_codigo_idx on precios (lista_id, codigo);

call horus_auditar(array['listas_precios'], 'insert or delete');

-- Texto sin tildes y en minúsculas, para que "valvula" encuentre "VÁLVULA"
create or replace function horus_normal(t text) returns text language sql immutable as $$
  select translate(lower(coalesce(t, '')), 'áéíóúüñ', 'aeiouun');
$$;

-- Carga una lista completa de una vez (solo admin). Si algo falla, no queda nada a medias.
create or replace function cargar_lista_precios(p_empresa text, p_periodo date, p_nombre text,
                                                p_archivo text, p_items jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_periodo date := date_trunc('month', p_periodo)::date;
begin
  if not es_admin() then
    raise exception 'Solo un administrador puede cargar listas de precios' using errcode = '42501';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'La lista no tiene productos';
  end if;
  if exists (select 1 from listas_precios where empresa_id = p_empresa and periodo = v_periodo) then
    raise exception 'Ya existe una lista de precios de ese mes. Elimínala primero si quieres reemplazarla.'
      using errcode = 'P0001';
  end if;
  insert into listas_precios (empresa_id, periodo, nombre, archivo)
  values (p_empresa, v_periodo, coalesce(nullif(trim(p_nombre), ''), to_char(v_periodo, 'MM/YYYY')), p_archivo)
  returning id into v_id;
  insert into precios (lista_id, codigo, tipo, descripcion, unidad, precio)
  select v_id, nullif(trim(i->>'codigo'), ''), nullif(trim(i->>'tipo'), ''), trim(i->>'descripcion'),
         nullif(trim(i->>'unidad'), ''), (nullif(trim(i->>'precio'), ''))::numeric
    from jsonb_array_elements(p_items) i
   where nullif(trim(i->>'descripcion'), '') is not null;
  update listas_precios l set
    total = (select count(*) from precios where lista_id = v_id),
    tipos = coalesce((select array_agg(distinct tipo order by tipo) from precios
                       where lista_id = v_id and tipo is not null), '{}')
   where l.id = v_id;
  return v_id;
end $$;

-- Búsqueda: cada palabra debe aparecer en el código o la descripción.
-- Devuelve también el precio del mismo código en la lista del mes anterior (para ver si subió).
create or replace function buscar_precios(p_lista uuid, p_texto text default '', p_tipo text default null,
                                          p_orden text default 'descripcion', p_limite int default 100,
                                          p_desde int default 0)
returns table (codigo text, tipo text, descripcion text, unidad text, precio numeric,
               precio_anterior numeric, total bigint)
language sql stable set search_path = public as $$
  with l as (select * from listas_precios where id = p_lista),
       ant as (select a.id from listas_precios a, l
                where a.empresa_id = l.empresa_id and a.periodo < l.periodo
                order by a.periodo desc limit 1),
       palabras as (select w from unnest(string_to_array(horus_normal(trim(coalesce(p_texto, ''))), ' ')) w
                     where w <> ''),
       r as (
         select p.* from precios p
          where p.lista_id = p_lista
            and (coalesce(p_tipo, '') = '' or p.tipo = p_tipo)
            and not exists (select 1 from palabras
                             where horus_normal(coalesce(p.codigo, '') || ' ' || p.descripcion) not like '%' || w || '%'))
  select r.codigo, r.tipo, r.descripcion, r.unidad, r.precio,
         (select x.precio from precios x, ant where x.lista_id = ant.id and x.codigo = r.codigo limit 1),
         count(*) over ()
    from r
   order by case when p_orden = 'precio_asc'  then r.precio end asc nulls last,
            case when p_orden = 'precio_desc' then r.precio end desc nulls last,
            r.descripcion
   limit least(greatest(coalesce(p_limite, 100), 1), 500) offset greatest(coalesce(p_desde, 0), 0);
$$;

-- ---------- Seguridad ----------
call horus_preparar_rls(array['bobinados','listas_precios','precios']);

-- Bobinado: admin, u operario de la empresa con el permiso 'bobinado'. Solo admin borra.
create policy "bobinados_ver"    on bobinados for select to authenticated
  using (es_staff(empresa_id) and tiene_permiso('bobinado'));
create policy "bobinados_crear"  on bobinados for insert to authenticated
  with check (es_staff(empresa_id) and tiene_permiso('bobinado'));
create policy "bobinados_editar" on bobinados for update to authenticated
  using (es_staff(empresa_id) and tiene_permiso('bobinado'))
  with check (es_staff(empresa_id) and tiene_permiso('bobinado'));
create policy "bobinados_borrar" on bobinados for delete to authenticated using (es_admin());

-- Lista de precios: el personal de la empresa la ve. Nadie edita productos: solo se cargan
-- con cargar_lista_precios() (admin), y el admin puede eliminar una lista mensual completa.
create policy "listas_ver"    on listas_precios for select to authenticated using (es_staff(empresa_id));
create policy "listas_borrar" on listas_precios for delete to authenticated using (es_admin());
create policy "precios_ver"   on precios for select to authenticated
  using (exists (select 1 from listas_precios l where l.id = lista_id));

revoke execute on function cargar_lista_precios(text, date, text, text, jsonb) from anon, public;
grant  execute on function cargar_lista_precios(text, date, text, text, jsonb) to authenticated;

-- =====================================================================
-- ============ ÓRDENES DE TRABAJO Y MANTENCIÓN EXTERNA ============
-- =====================================================================
--  Órdenes de trabajo: el jefe (o un admin) crea la orden y asigna personal.
--  Flujo: Asignada → En curso → Terminada (la cierra quien la hizo, con un informe)
--         → Verificada (la aprueba el jefe o un admin). Si el jefe la devuelve, vuelve a "En curso".
--  El estado solo cambia con las funciones ot_iniciar / ot_terminar / ot_verificar.

update empresas set modulos = modulos || '{ordenes}'::text[]
 where id = 'omega' and not ('ordenes' = any(modulos));

create table if not exists ordenes_trabajo (
  id                uuid primary key default gen_random_uuid(),
  numero            bigint generated always as identity unique,
  empresa_id        text not null references empresas(id),
  cliente_id        uuid references clientes(id) on delete set null,
  titulo            text not null check (length(trim(titulo)) > 0),
  tipo              text not null default 'Otros',
  prioridad         text not null default 'Normal' check (prioridad in ('Baja','Normal','Alta','Urgente')),
  ubicacion         text,
  descripcion       text,
  fecha_programada  date,
  estado            text not null default 'Asignada'
                    check (estado in ('Asignada','En curso','Terminada','Verificada')),
  informe           text,               -- qué se hizo (lo escribe quien termina el trabajo)
  materiales        text,
  terminado_por     uuid references perfiles(id) on delete set null,
  terminado_en      timestamptz,
  verificado_por    uuid references perfiles(id) on delete set null,
  verificado_en     timestamptz,
  obs_verificacion  text,               -- comentario del jefe al aprobar o al devolver
  devoluciones      integer not null default 0,
  creado_por        uuid default auth.uid() references perfiles(id) on delete set null,
  creado_en         timestamptz not null default now(),
  actualizado_en    timestamptz not null default now()
);
create index if not exists ot_empresa_idx on ordenes_trabajo (empresa_id, estado, creado_en desc);

create table if not exists orden_personal (
  orden_id     uuid not null references ordenes_trabajo(id) on delete cascade,
  personal_id  uuid not null references personal(id),
  primary key (orden_id, personal_id)
);

-- Línea de tiempo visible para el personal (quién creó, inició, terminó, verificó o devolvió)
create table if not exists ot_historial (
  id        bigint generated always as identity primary key,
  orden_id  uuid not null references ordenes_trabajo(id) on delete cascade,
  fecha     timestamptz not null default now(),
  usuario   text,
  accion    text not null,
  detalle   text
);
create index if not exists ot_historial_idx on ot_historial (orden_id, fecha);

create or replace function ot_nombre_usuario() returns text
language sql stable security definer set search_path = public as $$
  select coalesce(nullif(trim(nombre), ''), email) from perfiles where id = auth.uid();
$$;

-- ¿El usuario con sesión está asignado a la orden? (por su ficha de Personal)
create or replace function ot_asignado(p_orden uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from orden_personal op join personal p on p.id = op.personal_id
                  where op.orden_id = p_orden and p.usuario_id = auth.uid());
$$;

-- Protege el flujo: estado, informe y verificación solo cambian con las funciones de abajo
create or replace function ot_proteger() returns trigger language plpgsql as $$
begin
  if coalesce(current_setting('horus.ot_flujo', true), '') = '1' then return new; end if;
  if tg_op = 'INSERT' then
    new.estado := 'Asignada';
    new.informe := null; new.materiales := null; new.terminado_por := null; new.terminado_en := null;
    new.verificado_por := null; new.verificado_en := null; new.obs_verificacion := null; new.devoluciones := 0;
    return new;
  end if;
  if (new.estado, new.informe, new.materiales, new.terminado_por, new.terminado_en, new.verificado_por,
      new.verificado_en, new.obs_verificacion, new.devoluciones, new.empresa_id)
     is distinct from
     (old.estado, old.informe, old.materiales, old.terminado_por, old.terminado_en, old.verificado_por,
      old.verificado_en, old.obs_verificacion, old.devoluciones, old.empresa_id) then
    raise exception 'El estado de la orden se cambia con los botones Iniciar, Terminar y Verificar';
  end if;
  if old.estado = 'Verificada' and not es_admin() then
    raise exception 'La orden ya está verificada: solo un administrador puede modificarla';
  end if;
  return new;
end $$;
drop trigger if exists ot_proteger on ordenes_trabajo;
create trigger ot_proteger before insert or update on ordenes_trabajo
  for each row execute function ot_proteger();

drop trigger if exists marcar_actualizado on ordenes_trabajo;
create trigger marcar_actualizado before update on ordenes_trabajo
  for each row execute function marcar_actualizado();

create or replace function ot_al_crear() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into ot_historial (orden_id, usuario, accion) values (new.id, ot_nombre_usuario(), 'Creada');
  return null;
end $$;
drop trigger if exists ot_al_crear on ordenes_trabajo;
create trigger ot_al_crear after insert on ordenes_trabajo
  for each row execute function ot_al_crear();

-- Bloquea la orden mientras se cambia su estado. Error si no existe o es de otra empresa.
create or replace function ot_bloquear(p_orden uuid) returns ordenes_trabajo
language plpgsql security definer set search_path = public as $$
declare o ordenes_trabajo;
begin
  select * into o from ordenes_trabajo where id = p_orden for update;
  if o.id is null or not es_staff(o.empresa_id) then raise exception 'No se encontró la orden'; end if;
  return o;
end $$;
revoke all on function ot_bloquear(uuid) from public, anon, authenticated;

-- Asignado (o jefe/admin): Asignada → En curso
create or replace function ot_iniciar(p_orden uuid) returns void
language plpgsql security definer set search_path = public as $$
declare o ordenes_trabajo := ot_bloquear(p_orden);
begin
  if not (ot_asignado(p_orden) or es_jefe(o.empresa_id)) then raise exception 'Solo el personal asignado puede iniciar esta orden'; end if;
  if o.estado <> 'Asignada' then raise exception 'La orden no está en estado Asignada'; end if;
  perform set_config('horus.ot_flujo', '1', true);
  update ordenes_trabajo set estado = 'En curso' where id = p_orden;
  perform set_config('horus.ot_flujo', '', true);
  insert into ot_historial (orden_id, usuario, accion) values (p_orden, ot_nombre_usuario(), 'Iniciada');
end $$;

-- Asignado (o jefe/admin): marca el trabajo como terminado, con informe. Queda esperando verificación.
create or replace function ot_terminar(p_orden uuid, p_informe text, p_materiales text default null) returns void
language plpgsql security definer set search_path = public as $$
declare o ordenes_trabajo := ot_bloquear(p_orden);
begin
  if not (ot_asignado(p_orden) or es_jefe(o.empresa_id)) then raise exception 'Solo el personal asignado puede terminar esta orden'; end if;
  if o.estado not in ('Asignada','En curso') then raise exception 'La orden ya fue terminada'; end if;
  if length(trim(coalesce(p_informe, ''))) = 0 then raise exception 'Escribe qué trabajo se realizó'; end if;
  perform set_config('horus.ot_flujo', '1', true);
  update ordenes_trabajo set estado = 'Terminada', informe = trim(p_informe),
         materiales = nullif(trim(coalesce(p_materiales, '')), ''),
         terminado_por = auth.uid(), terminado_en = now()
   where id = p_orden;
  perform set_config('horus.ot_flujo', '', true);
  insert into ot_historial (orden_id, usuario, accion, detalle) values (p_orden, ot_nombre_usuario(), 'Terminada', trim(p_informe));
end $$;

-- Jefe o admin: aprueba (Verificada) o devuelve (En curso, con el motivo)
create or replace function ot_verificar(p_orden uuid, p_aprobar boolean, p_obs text default null) returns void
language plpgsql security definer set search_path = public as $$
declare o ordenes_trabajo := ot_bloquear(p_orden); obs text := nullif(trim(coalesce(p_obs, '')), '');
begin
  if not es_jefe(o.empresa_id) then raise exception 'Solo el jefe o un administrador puede verificar trabajos'; end if;
  if o.estado <> 'Terminada' then raise exception 'Solo se verifican órdenes terminadas'; end if;
  if not p_aprobar and obs is null then raise exception 'Indica por qué se devuelve el trabajo'; end if;
  perform set_config('horus.ot_flujo', '1', true);
  if p_aprobar then
    update ordenes_trabajo set estado = 'Verificada', verificado_por = auth.uid(), verificado_en = now(),
           obs_verificacion = obs where id = p_orden;
  else
    update ordenes_trabajo set estado = 'En curso', obs_verificacion = obs, devoluciones = devoluciones + 1,
           terminado_por = null, terminado_en = null where id = p_orden;
  end if;
  perform set_config('horus.ot_flujo', '', true);
  insert into ot_historial (orden_id, usuario, accion, detalle)
  values (p_orden, ot_nombre_usuario(), case when p_aprobar then 'Verificada' else 'Devuelta' end, obs);
end $$;

-- ---------- MANTENCIÓN EXTERNA: equipos que salen del taller y vuelven ----------
create table if not exists mantenciones_externas (
  id              uuid primary key default gen_random_uuid(),
  equipo_id       text not null references equipos(id) on delete cascade,
  empresa_id      text not null references empresas(id),
  destino         text not null check (length(trim(destino)) > 0),  -- taller o empresa externa
  contacto        text,
  motivo          text,
  guia_salida     text,
  fecha_salida    date not null default current_date,
  fecha_estimada  date,
  fecha_retorno   date,
  guia_retorno    text,
  notas_retorno   text,
  estado_previo   text,
  estado_retorno  text,
  enviado_por     uuid default auth.uid() references perfiles(id) on delete set null,
  recibido_por    uuid references perfiles(id) on delete set null,
  creado_en       timestamptz not null default now()
);
create index if not exists mext_equipo_idx on mantenciones_externas (equipo_id, fecha_salida desc);
-- Un equipo solo puede estar fuera una vez a la vez
create unique index if not exists mext_abierta_idx on mantenciones_externas (equipo_id) where fecha_retorno is null;

-- Al salir: el equipo pasa a "En mantención externa". Al volver: al estado que se indique.
create or replace function mext_antes() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    select e.empresa_id, e.estado into new.empresa_id, new.estado_previo from equipos e where e.id = new.equipo_id;
    new.fecha_retorno := null; new.recibido_por := null; new.estado_retorno := null;
  else
    new.equipo_id := old.equipo_id; new.empresa_id := old.empresa_id;
    if old.fecha_retorno is not null and new.fecha_retorno is null then
      raise exception 'El retorno ya fue registrado';
    end if;
    if new.fecha_retorno is not null and old.fecha_retorno is null then
      new.recibido_por := auth.uid();
      new.estado_retorno := coalesce(nullif(trim(coalesce(new.estado_retorno, '')), ''), 'En mantención');
    end if;
  end if;
  if new.fecha_retorno is not null and new.fecha_retorno < new.fecha_salida then
    raise exception 'La fecha de retorno es anterior a la de salida';
  end if;
  return new;
end $$;
drop trigger if exists mext_antes on mantenciones_externas;
create trigger mext_antes before insert or update on mantenciones_externas
  for each row execute function mext_antes();

create or replace function mext_despues() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    update equipos set estado = 'En mantención externa' where id = new.equipo_id;
  elsif new.fecha_retorno is not null and old.fecha_retorno is null then
    update equipos set estado = new.estado_retorno where id = new.equipo_id;
  end if;
  return null;
end $$;
drop trigger if exists mext_despues on mantenciones_externas;
create trigger mext_despues after insert or update on mantenciones_externas
  for each row execute function mext_despues();

call horus_auditar(array['ordenes_trabajo','orden_personal','mantenciones_externas']);
call horus_preparar_rls(array['ordenes_trabajo','orden_personal','ot_historial','mantenciones_externas']);

-- Órdenes: todo el personal de la empresa las ve; el jefe (o admin) crea, edita y asigna; solo admin borra
create policy "ot_ver"     on ordenes_trabajo for select to authenticated using (es_staff(empresa_id));
create policy "ot_crear"   on ordenes_trabajo for insert to authenticated with check (es_jefe(empresa_id));
create policy "ot_editar"  on ordenes_trabajo for update to authenticated using (es_jefe(empresa_id)) with check (es_jefe(empresa_id));
create policy "ot_borrar"  on ordenes_trabajo for delete to authenticated using (es_admin());
create policy "otp_ver"    on orden_personal for select to authenticated
  using (exists (select 1 from ordenes_trabajo o where o.id = orden_id));
create policy "otp_crear"  on orden_personal for insert to authenticated
  with check (exists (select 1 from ordenes_trabajo o where o.id = orden_id and es_jefe(o.empresa_id) and o.estado <> 'Verificada'));
create policy "otp_quitar" on orden_personal for delete to authenticated
  using (exists (select 1 from ordenes_trabajo o where o.id = orden_id and es_jefe(o.empresa_id) and o.estado <> 'Verificada'));
create policy "oth_ver"    on ot_historial for select to authenticated
  using (exists (select 1 from ordenes_trabajo o where o.id = orden_id));

-- Mantención externa: el personal de la empresa registra salidas y retornos; solo admin borra
create policy "mext_ver"    on mantenciones_externas for select to authenticated using (es_staff(empresa_id));
create policy "mext_crear"  on mantenciones_externas for insert to authenticated
  with check (exists (select 1 from equipos e where e.id = equipo_id and es_staff(e.empresa_id)));
create policy "mext_editar" on mantenciones_externas for update to authenticated using (es_staff(empresa_id)) with check (es_staff(empresa_id));
create policy "mext_borrar" on mantenciones_externas for delete to authenticated using (es_admin());

revoke execute on function ot_iniciar(uuid), ot_terminar(uuid, text, text), ot_verificar(uuid, boolean, text) from anon, public;
grant  execute on function ot_iniciar(uuid), ot_terminar(uuid, text, text), ot_verificar(uuid, boolean, text) to authenticated;

call horus_tiempo_real(array['ordenes_trabajo']);


-- =====================================================================
-- ============ PROYECTOS PENDIENTES Y FOTOS/VIDEOS DE ÓRDENES ============
-- =====================================================================
--  Proyectos pendientes: solo el jefe eléctrico (de su empresa) y el admin los ven y editan.
--  Cada proyecto tiene lugar, fecha estimada y una lista de materiales con precio; el total se calcula.
--  Fotos y videos de órdenes: los sube el personal asignado o el jefe mientras la orden no esté verificada.

update empresas set modulos = modulos || '{pendientes}'::text[]
 where id = 'omega' and not ('pendientes' = any(modulos));

create table if not exists proyectos_pendientes (
  id              uuid primary key default gen_random_uuid(),
  empresa_id      text not null references empresas(id),
  cliente_id      uuid references clientes(id) on delete set null,
  nombre          text not null check (length(trim(nombre)) > 0),
  lugar           text,                 -- dónde se hará
  fecha_estimada  date,
  descripcion     text,
  estado          text not null default 'Pendiente'
                  check (estado in ('Pendiente','En curso','Terminado','Cancelado')),
  agregar_iva     boolean not null default false,  -- los precios son netos: se suma 19% al total
  creado_por      uuid default auth.uid() references perfiles(id) on delete set null,
  creado_en       timestamptz not null default now(),
  actualizado_en  timestamptz not null default now()
);
create index if not exists pp_empresa_idx on proyectos_pendientes (empresa_id, estado, fecha_estimada);

create table if not exists proyecto_materiales (
  id           bigint generated always as identity primary key,
  proyecto_id  uuid not null references proyectos_pendientes(id) on delete cascade,
  posicion     integer not null default 0,
  descripcion  text not null check (length(trim(descripcion)) > 0),
  unidad       text,
  cantidad     numeric(14,3) not null default 1 check (cantidad >= 0),
  precio       numeric(14,2) not null default 0 check (precio >= 0),   -- precio unitario
  subtotal     numeric(18,2) generated always as (round(cantidad * precio, 2)) stored
);
create index if not exists pm_proyecto_idx on proyecto_materiales (proyecto_id, posicion);

drop trigger if exists marcar_actualizado on proyectos_pendientes;
create trigger marcar_actualizado before update on proyectos_pendientes
  for each row execute function marcar_actualizado();

-- Guarda el proyecto y reemplaza su lista de materiales en una sola operación.
-- Se ejecuta con los permisos del usuario (las políticas de abajo deciden).
create or replace function pp_guardar(p_id uuid, p_datos jsonb, p_materiales jsonb) returns uuid
language plpgsql set search_path = public as $$
declare v_id uuid := p_id;
begin
  if v_id is null then
    insert into proyectos_pendientes (empresa_id, cliente_id, nombre, lugar, fecha_estimada, descripcion, estado, agregar_iva)
    values (p_datos->>'empresa_id', nullif(p_datos->>'cliente_id', '')::uuid, trim(p_datos->>'nombre'),
            nullif(trim(coalesce(p_datos->>'lugar', '')), ''), nullif(p_datos->>'fecha_estimada', '')::date,
            nullif(trim(coalesce(p_datos->>'descripcion', '')), ''), coalesce(p_datos->>'estado', 'Pendiente'),
            coalesce((p_datos->>'agregar_iva')::boolean, false))
    returning id into v_id;
  else
    update proyectos_pendientes set
      cliente_id = nullif(p_datos->>'cliente_id', '')::uuid, nombre = trim(p_datos->>'nombre'),
      lugar = nullif(trim(coalesce(p_datos->>'lugar', '')), ''), fecha_estimada = nullif(p_datos->>'fecha_estimada', '')::date,
      descripcion = nullif(trim(coalesce(p_datos->>'descripcion', '')), ''), estado = coalesce(p_datos->>'estado', estado),
      agregar_iva = coalesce((p_datos->>'agregar_iva')::boolean, agregar_iva)
    where id = v_id;
    if not found then raise exception 'No se encontró el proyecto'; end if;
    delete from proyecto_materiales where proyecto_id = v_id;
  end if;
  insert into proyecto_materiales (proyecto_id, posicion, descripcion, unidad, cantidad, precio)
  select v_id, (x.n - 1)::int, trim(x.m->>'descripcion'), nullif(trim(coalesce(x.m->>'unidad', '')), ''),
         coalesce(nullif(x.m->>'cantidad', '')::numeric, 0), coalesce(nullif(x.m->>'precio', '')::numeric, 0)
    from jsonb_array_elements(coalesce(p_materiales, '[]'::jsonb)) with ordinality as x(m, n)
   where length(trim(coalesce(x.m->>'descripcion', ''))) > 0;
  return v_id;
end $$;

-- ---------- Fotos y videos de las órdenes de trabajo ----------
create table if not exists ot_archivos (
  id          uuid primary key default gen_random_uuid(),
  orden_id    uuid not null references ordenes_trabajo(id) on delete cascade,
  ruta        text not null unique,      -- <empresa>/<orden>/<archivo> en el bucket "ordenes"
  tipo        text not null check (tipo in ('foto','video')),
  subido_por  uuid default auth.uid() references perfiles(id) on delete set null,
  creado_en   timestamptz not null default now()
);
create index if not exists ot_archivos_idx on ot_archivos (orden_id, creado_en);

-- Puede subir: personal asignado o jefe, mientras la orden no esté verificada (admin siempre)
create or replace function ot_puede_subir(p_orden uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select es_admin() or (o.estado <> 'Verificada' and es_staff(o.empresa_id)
                          and (es_jefe(o.empresa_id) or ot_asignado(o.id)))
                     from ordenes_trabajo o where o.id = p_orden), false);
$$;
-- Igual, a partir de la ruta del archivo en storage (<empresa>/<orden>/<archivo>)
create or replace function ot_puede_subir_ruta(p_ruta text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare v text := split_part(p_ruta, '/', 2);
begin
  if v !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then return false; end if;
  return ot_puede_subir(v::uuid);
end $$;
-- Puede borrar: admin, o quien subió el archivo mientras la orden no esté verificada
create or replace function ot_puede_borrar_archivo(p_ruta text) returns boolean
language sql stable security definer set search_path = public as $$
  select es_admin() or exists (select 1 from ot_archivos a join ordenes_trabajo o on o.id = a.orden_id
                                 where a.ruta = p_ruta and a.subido_por = auth.uid() and o.estado <> 'Verificada');
$$;

call horus_auditar(array['proyectos_pendientes','ot_archivos']);
call horus_preparar_rls(array['proyectos_pendientes','proyecto_materiales','ot_archivos']);

-- Proyectos: jefe de la empresa o admin; solo admin borra
create policy "pp_ver"     on proyectos_pendientes for select to authenticated using (es_jefe(empresa_id));
create policy "pp_crear"   on proyectos_pendientes for insert to authenticated with check (es_jefe(empresa_id));
create policy "pp_editar"  on proyectos_pendientes for update to authenticated using (es_jefe(empresa_id)) with check (es_jefe(empresa_id));
create policy "pp_borrar"  on proyectos_pendientes for delete to authenticated using (es_admin());
-- Materiales: quien puede editar el proyecto edita su lista completa
create policy "pm_todo"    on proyecto_materiales for all to authenticated
  using (exists (select 1 from proyectos_pendientes p where p.id = proyecto_id and es_jefe(p.empresa_id)))
  with check (exists (select 1 from proyectos_pendientes p where p.id = proyecto_id and es_jefe(p.empresa_id)));

-- Archivos de órdenes
create policy "ota_ver"    on ot_archivos for select to authenticated
  using (exists (select 1 from ordenes_trabajo o where o.id = orden_id));
create policy "ota_crear"  on ot_archivos for insert to authenticated
  with check (subido_por = auth.uid() and ot_puede_subir(orden_id));
create policy "ota_borrar" on ot_archivos for delete to authenticated using (ot_puede_borrar_archivo(ruta));

insert into storage.buckets (id, name, public, file_size_limit)
values ('ordenes', 'ordenes', false, 52428800)
on conflict (id) do nothing;

drop policy if exists "horus_ot_leer"   on storage.objects;
drop policy if exists "horus_ot_subir"  on storage.objects;
drop policy if exists "horus_ot_borrar" on storage.objects;
create policy "horus_ot_leer"   on storage.objects for select to authenticated
  using (bucket_id = 'ordenes' and es_staff((storage.foldername(name))[1]));
create policy "horus_ot_subir"  on storage.objects for insert to authenticated
  with check (bucket_id = 'ordenes' and es_staff((storage.foldername(name))[1])
              and ot_puede_subir_ruta(name));
create policy "horus_ot_borrar" on storage.objects for delete to authenticated
  using (bucket_id = 'ordenes' and (ot_puede_borrar_archivo(name) or (owner_id = auth.uid()::text and not ruta_registrada(name))));

revoke execute on function pp_guardar(uuid, jsonb, jsonb), ot_puede_subir(uuid), ot_puede_subir_ruta(text),
  ot_puede_borrar_archivo(text) from anon, public;
grant  execute on function pp_guardar(uuid, jsonb, jsonb), ot_puede_subir(uuid), ot_puede_subir_ruta(text),
  ot_puede_borrar_archivo(text) to authenticated;

-- =====================================================================
--  Sanitización de estanques (Lafken): Cotizado → Coordinado → Finalizado.
--  Solo el supervisor (rol "jefe" de Lafken) y el admin la ven, crean, actualizan y cambian el estado.
--  Solo admin borra. Los operarios solo ven qué clientes tienen algo coordinado (servicio SEAP, más abajo).
-- =====================================================================
update empresas set modulos = modulos || '{sanitizacion}'::text[]
 where id = 'lafken' and not ('sanitizacion' = any(modulos));

create table if not exists sanitizaciones (
  id                    uuid primary key default gen_random_uuid(),
  empresa_id            text not null references empresas(id),
  cliente_id            uuid not null references clientes(id),
  lugar                 text not null check (length(trim(lugar)) > 0),   -- dónde es
  estanques             integer not null check (estanques > 0),          -- cuántos se harán
  detalle               text,
  estado                text not null default 'Cotizado' check (estado in ('Cotizado','Coordinado','Finalizado')),
  -- Coordinación
  personal              text,            -- quién irá
  fecha_programada      date,            -- cuándo se hará
  estanques_pendientes  integer,         -- cuántos quedan por hacer
  creado_por            uuid default auth.uid() references perfiles(id) on delete set null,
  creado_en             timestamptz not null default now(),
  actualizado_en        timestamptz not null default now(),
  check (estanques_pendientes between 0 and estanques)
);
create index if not exists san_empresa_idx on sanitizaciones (empresa_id, estado, fecha_programada);
alter table sanitizaciones add column if not exists csi text;            -- 5 números; obligatorio para finalizar
alter table sanitizaciones add column if not exists observaciones text;
alter table sanitizaciones add column if not exists medidas text;        -- medidas del estanque, por escrito (o fotos)
alter table sanitizaciones drop constraint if exists sanitizaciones_csi_valido;
alter table sanitizaciones add constraint sanitizaciones_csi_valido check (csi is null or csi ~ '^[0-9]{5}$');

drop trigger if exists marcar_actualizado on sanitizaciones;
create trigger marcar_actualizado before update on sanitizaciones
  for each row execute function marcar_actualizado();

-- Estados: se crea en Cotizado y avanza un paso a la vez, solo por el supervisor o admin.
-- Una sanitización finalizada solo la edita el supervisor o admin. Sin sesión (SQL Editor) no se revisa.
create or replace function san_proteger() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;
  if tg_op = 'INSERT' then
    new.estado := 'Cotizado';
    return new;
  end if;
  new.empresa_id := old.empresa_id;
  if old.estado = 'Finalizado' and not es_jefe(old.empresa_id) then
    raise exception 'Esta sanitización ya está finalizada';
  end if;
  if new.estado is distinct from old.estado then
    if not es_jefe(old.empresa_id) then
      raise exception 'Solo el supervisor o un administrador puede cambiar el estado';
    end if;
    if (old.estado, new.estado) not in (('Cotizado','Coordinado'), ('Coordinado','Finalizado')) then
      raise exception 'Cambio de estado no permitido: % → %', old.estado, new.estado;
    end if;
    if new.estado = 'Coordinado' then new.estanques_pendientes := coalesce(new.estanques_pendientes, new.estanques); end if;
    if new.estado = 'Finalizado' and coalesce(new.csi, '') !~ '^[0-9]{5}$' then
      raise exception 'Para finalizar escribe el CSI (5 números)';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists san_proteger on sanitizaciones;
create trigger san_proteger before insert or update on sanitizaciones
  for each row execute function san_proteger();

call horus_auditar(array['sanitizaciones']);
call horus_preparar_rls(array['sanitizaciones']);
create policy "san_ver"    on sanitizaciones for select to authenticated using (es_jefe(empresa_id));
create policy "san_crear"  on sanitizaciones for insert to authenticated with check (es_jefe(empresa_id));
create policy "san_editar" on sanitizaciones for update to authenticated using (es_jefe(empresa_id)) with check (es_jefe(empresa_id));
create policy "san_borrar" on sanitizaciones for delete to authenticated using (es_admin());

-- =====================================================================
--  RUT Clientes (Administración): nombre, RUT, dirección y comuna de los receptores de facturas.
--  Solo admin. Se carga desde un CSV y cada carga reemplaza la lista completa.
-- =====================================================================
create table if not exists rut_clientes (
  rut         text primary key,
  nombre      text not null,
  direccion   text,
  comuna      text,
  ciudad      text,
  facturas    text[] not null default '{}',   -- facturas asociadas (archivos de donde salió el dato)
  cargado_en  timestamptz not null default now()
);
-- Bases anteriores: la columna "archivo" (una factura) pasa a la lista "facturas"
alter table rut_clientes add column if not exists facturas text[] not null default '{}';
do $$
begin
  if exists (select 1 from information_schema.columns where table_name = 'rut_clientes' and column_name = 'archivo') then
    update rut_clientes set facturas = array[archivo] where archivo is not null and facturas = '{}';
    alter table rut_clientes drop column archivo;
  end if;
end $$;
-- Cantidad de facturas: la lista la muestra sin descargar las facturas (se piden al hacer clic en el RUT)
alter table rut_clientes add column if not exists n_facturas integer generated always as (cardinality(facturas)) stored;
-- Teléfono: no viene en las facturas, el admin lo escribe a mano (lápiz junto al nombre)
alter table rut_clientes add column if not exists telefono text;

create or replace function cargar_rut_clientes(p_items jsonb) returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if not es_admin() then
    raise exception 'Solo un administrador puede cargar RUT de clientes' using errcode = '42501';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'El archivo no tiene filas';
  end if;
  delete from rut_clientes where true;
  -- RUT repetido: quedan los datos de la primera fila y se juntan todas sus facturas
  with x as (
    select trim(i->>'rut') as rut, trim(i->>'nombre') as nombre, nullif(trim(i->>'telefono'), '') as telefono,
           nullif(trim(i->>'direccion'), '') as direccion,
           nullif(trim(i->>'comuna'), '') as comuna, nullif(trim(i->>'ciudad'), '') as ciudad,
           coalesce(i->'facturas', '[]'::jsonb) as facturas, o
      from jsonb_array_elements(p_items) with ordinality as t(i, o)
     where nullif(trim(i->>'rut'), '') is not null and nullif(trim(i->>'nombre'), '') is not null)
  insert into rut_clientes (rut, nombre, telefono, direccion, comuna, ciudad, facturas)
  select distinct on (rut) rut, nombre, telefono, direccion, comuna, ciudad,
         array(select distinct trim(f) from x y, jsonb_array_elements_text(y.facturas) f
                where y.rut = x.rut and trim(f) <> '' order by 1)
    from x order by rut, o;
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function cargar_rut_clientes(jsonb) from anon, public;
grant  execute on function cargar_rut_clientes(jsonb) to authenticated;

call horus_preparar_rls(array['rut_clientes']);
create policy "rutc_ver" on rut_clientes for select to authenticated using (es_admin());
create policy "rutc_editar" on rut_clientes for update to authenticated using (es_admin()) with check (es_admin());

-- =====================================================================
--  Servicios: número de visitas, informe de visita (IV) y una foto por visita.
--  Cada visita es un servicio; las siguientes apuntan a la primera (serie_id).
-- =====================================================================
alter table servicios add column if not exists iv text;                 -- informe de visita
alter table servicios add column if not exists visita integer not null default 1;   -- esta es la visita N…
alter table servicios add column if not exists visitas integer not null default 1;  -- …de M
alter table servicios add column if not exists serie_id uuid references servicios(id) on delete set null;
alter table servicios add column if not exists foto text;               -- ruta en el bucket "servicios"
alter table servicios add column if not exists foto_obs text;           -- foto de las observaciones del IV (reemplaza al texto)
alter table servicios drop constraint if exists servicios_iv_valido;
alter table servicios add constraint servicios_iv_valido check (iv is null or iv ~ '^[0-9]{4,}$');
alter table servicios drop constraint if exists servicios_visitas_validas;
alter table servicios add constraint servicios_visitas_validas check (visita >= 1 and visitas >= visita);
-- Una sola "visita 2" por serie
create unique index if not exists servicios_visita_idx on servicios ((coalesce(serie_id, id)), visita);

-- Bucket privado para la foto de cada visita. Ruta: <empresa>/<archivo>
insert into storage.buckets (id, name, public, file_size_limit)
values ('servicios', 'servicios', false, 10485760)
on conflict (id) do nothing;
drop policy if exists "horus_srv_leer"   on storage.objects;
drop policy if exists "horus_srv_subir"  on storage.objects;
drop policy if exists "horus_srv_borrar" on storage.objects;
-- Las fotos de sanitización van en <empresa>/san/<sanitización>/: solo el supervisor (jefe) o admin
create policy "horus_srv_leer"   on storage.objects for select to authenticated
  using (bucket_id = 'servicios' and es_staff((storage.foldername(name))[1])
         and ((storage.foldername(name))[2] is distinct from 'san' or es_jefe((storage.foldername(name))[1])));
create policy "horus_srv_subir"  on storage.objects for insert to authenticated
  with check (bucket_id = 'servicios' and es_staff((storage.foldername(name))[1])
              and ((storage.foldername(name))[2] is distinct from 'san' or es_jefe((storage.foldername(name))[1])));
create policy "horus_srv_borrar" on storage.objects for delete to authenticated
  using (bucket_id = 'servicios' and (es_admin() or (owner_id = auth.uid()::text and not ruta_registrada(name))));

-- =====================================================================
--  Mi nombre: cada usuario cambia SOLO su propio nombre (no su rol, empresa ni permisos)
-- =====================================================================
create or replace function cambiar_mi_nombre(p_nombre text) returns void
language plpgsql security definer set search_path = public as $$
declare v text := trim(coalesce(p_nombre, ''));
begin
  if auth.uid() is null then raise exception 'Inicia sesión' using errcode = '42501'; end if;
  if length(v) = 0 or length(v) > 80 then raise exception 'Escribe tu nombre (máximo 80 caracteres)'; end if;
  update perfiles set nombre = v where id = auth.uid();
end $$;
revoke execute on function cambiar_mi_nombre(text) from anon, public;
grant  execute on function cambiar_mi_nombre(text) to authenticated;

-- Mi foto de perfil: bucket privado "avatares", cada usuario en su carpeta <usuario>/<archivo>
alter table perfiles add column if not exists foto text;
create or replace function cambiar_mi_foto(p_ruta text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Inicia sesión' using errcode = '42501'; end if;
  if p_ruta is not null and split_part(p_ruta, '/', 1) <> auth.uid()::text then
    raise exception 'Esa foto no es tuya' using errcode = '42501';
  end if;
  update perfiles set foto = p_ruta where id = auth.uid();
end $$;
revoke execute on function cambiar_mi_foto(text) from anon, public;
grant  execute on function cambiar_mi_foto(text) to authenticated;

insert into storage.buckets (id, name, public, file_size_limit)
values ('avatares', 'avatares', false, 5242880)
on conflict (id) do nothing;
drop policy if exists "horus_avatar_leer"   on storage.objects;
drop policy if exists "horus_avatar_subir"  on storage.objects;
drop policy if exists "horus_avatar_borrar" on storage.objects;
-- ¿La foto es de alguien del personal de mi empresa? (se ve al lado de su nombre al elegir encargados)
create or replace function avatar_companero(p_carpeta text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from personal p where p.usuario_id::text = p_carpeta and es_staff(p.empresa_id));
$$;
create policy "horus_avatar_leer"   on storage.objects for select to authenticated
  using (bucket_id = 'avatares' and ((storage.foldername(name))[1] = auth.uid()::text or es_admin()
         or avatar_companero((storage.foldername(name))[1])));
create policy "horus_avatar_subir"  on storage.objects for insert to authenticated
  with check (bucket_id = 'avatares' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "horus_avatar_borrar" on storage.objects for delete to authenticated
  using (bucket_id = 'avatares' and ((storage.foldername(name))[1] = auth.uid()::text or es_admin()));

-- =====================================================================
-- ============ INTEGRIDAD: EMPRESAS, AUTORES Y TIPOS DE ARCHIVO ============
-- =====================================================================

-- El cliente de un registro debe ser de la misma empresa (evita que una empresa le cargue
-- datos a un cliente de la otra). Solo se revisa al crear o al cambiar el cliente o la empresa.
create or replace function cliente_de_la_empresa() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.cliente_id is null then return new; end if;
  if tg_op = 'UPDATE' and new.cliente_id is not distinct from old.cliente_id
     and new.empresa_id is not distinct from old.empresa_id then return new; end if;
  if not exists (select 1 from clientes c where c.id = new.cliente_id and c.empresa_id = new.empresa_id) then
    raise exception 'El cliente no pertenece a esta empresa';
  end if;
  return new;
end $$;

-- El personal asignado a una orden o servicio debe ser de la misma empresa
create or replace function personal_de_la_empresa() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_empresa text;
begin
  if tg_table_name = 'orden_personal' then
    select empresa_id into v_empresa from ordenes_trabajo where id = new.orden_id;
  else
    select empresa_id into v_empresa from servicios where id = new.servicio_id;
  end if;
  if not exists (select 1 from personal p where p.id = new.personal_id and p.empresa_id = v_empresa) then
    raise exception 'Esa persona no pertenece a esta empresa';
  end if;
  return new;
end $$;

-- Quién creó o subió un registro lo decide la base de datos (no se puede falsificar desde la app).
-- Al editar, el autor original se conserva. Sin sesión (migración con la clave secreta) se respeta el valor.
create or replace function fijar_autor() returns trigger
language plpgsql security definer set search_path = public as $$
declare c text := tg_argv[0]; v jsonb;
begin
  if tg_op = 'UPDATE' then
    v := to_jsonb(old) -> c;
  elsif auth.uid() is null then
    return new;
  elsif coalesce(tg_argv[1], '') = 'email' then
    v := to_jsonb(auth.jwt() ->> 'email');
  else
    v := to_jsonb(auth.uid());
  end if;
  return jsonb_populate_record(new, jsonb_build_object(c, v));
end $$;

do $$
declare t text; r record;
begin
  foreach t in array array['equipos','servicios','ordenes_trabajo','proyectos_pendientes','bobinados','dispositivos','sanitizaciones'] loop
    execute format('drop trigger if exists cliente_empresa on %I', t);
    execute format('create trigger cliente_empresa before insert or update on %I for each row execute function cliente_de_la_empresa()', t);
  end loop;
  foreach t in array array['orden_personal','servicio_personal'] loop
    execute format('drop trigger if exists personal_empresa on %I', t);
    execute format('create trigger personal_empresa before insert or update on %I for each row execute function personal_de_la_empresa()', t);
  end loop;
  for r in select * from (values ('equipos','creado_por',''), ('fotos_equipo','creado_por',''), ('videos_equipo','creado_por',''),
                                 ('bobinados','creado_por',''), ('listas_precios','cargado_por',''),
                                 ('ordenes_trabajo','creado_por',''), ('mantenciones_externas','enviado_por',''),
                                 ('proyectos_pendientes','creado_por',''), ('ot_archivos','subido_por',''),
                                 ('sanitizaciones','creado_por',''),
                                 ('movimientos','usuario','email')) as x(tabla, columna, tipo) loop
    execute format('drop trigger if exists fijar_autor on %I', r.tabla);
    execute format('create trigger fijar_autor before insert or update on %I for each row execute function fijar_autor(%L, %L)',
                   r.tabla, r.columna, r.tipo);
  end loop;
end $$;

-- Los buckets solo aceptan fotos y videos (nada de páginas web, SVG u otros archivos que puedan traer código)
update storage.buckets set allowed_mime_types = array['image/jpeg','image/png','image/webp','image/gif',
  'image/heic','image/heif','video/mp4','video/quicktime','video/webm','video/3gpp','video/x-matroska','video/x-msvideo']
 where id in ('equipos','ordenes','servicios');
update storage.buckets set allowed_mime_types = array['image/jpeg','image/png','image/webp','image/heic','image/heif']
 where id = 'avatares';

revoke all on function ruta_registrada(text) from public, anon;
grant execute on function ruta_registrada(text) to authenticated;

-- =====================================================================
-- ============ ARREGLOS DE AUDITORÍA ============
-- =====================================================================

-- ---------- Stock: solo cambia con entradas y salidas (movimientos) ----------
create or replace function productos_stock_protegido() returns trigger language plpgsql as $$
begin
  -- pg_trigger_depth() = 1: cambio directo. Desde aplicar_movimiento() la profundidad es 2.
  -- Sin sesión (SQL Editor, migración) se permite.
  if new.stock is distinct from old.stock and pg_trigger_depth() = 1 and auth.uid() is not null then
    raise exception 'El stock solo cambia con entradas y salidas';
  end if;
  return new;
end $$;
drop trigger if exists productos_stock_protegido on productos;
create trigger productos_stock_protegido before update on productos
  for each row execute function productos_stock_protegido();

-- ---------- Contraseñas: cambio obligatorio al primer ingreso ----------
-- La función "usuarios" la deja en true al crear la cuenta o cuando el admin cambia la clave.
alter table perfiles add column if not exists debe_cambiar_clave boolean not null default false;
-- Cada usuario avisa que ya cambió SU contraseña (solo toca su propia fila)
create or replace function clave_cambiada() returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Inicia sesión' using errcode = '42501'; end if;
  update perfiles set debe_cambiar_clave = false where id = auth.uid();
end $$;
revoke execute on function clave_cambiada() from anon, public;
grant  execute on function clave_cambiada() to authenticated;

-- ---------- Servicios: guardar el servicio y su personal en una sola operación ----------
-- Sin security definer: deciden las políticas de servicios y servicio_personal.
-- Del personal solo se borra a quien se quitó y se inserta a quien se agregó (historial limpio).
create or replace function srv_guardar(p_id uuid, p_datos jsonb, p_personal uuid[]) returns uuid
language plpgsql set search_path = public as $$
declare v_id uuid := p_id;
  v_tipos text[] := array(select jsonb_array_elements_text(coalesce(p_datos->'tipos', '[]'::jsonb)));
begin
  if coalesce(cardinality(p_personal), 0) = 0 then raise exception 'Selecciona al menos una persona'; end if;
  if v_id is null then
    -- El celular puede mandar el id (servicio guardado sin señal). Si ya llegó antes (se cortó la señal
    -- justo después de guardarlo), no se repite: todo se guardó junto en esa vez.
    v_id := coalesce(nullif(p_datos->>'id', '')::uuid, gen_random_uuid());
    if exists (select 1 from servicios where id = v_id) then return v_id; end if;
    insert into servicios (id, empresa_id, cliente_id, fecha, tipos, otros_detalle, observaciones, iv, visitas, visita, serie_id,
                           sanitizacion_id, estanques, csi, pegajosas_agregadas, pegajosas_quitadas, proxima_fecha)
    values (v_id, p_datos->>'empresa_id', (p_datos->>'cliente_id')::uuid, (p_datos->>'fecha')::date, v_tipos,
            nullif(trim(coalesce(p_datos->>'otros_detalle', '')), ''), nullif(trim(coalesce(p_datos->>'observaciones', '')), ''),
            nullif(trim(coalesce(p_datos->>'iv', '')), ''), coalesce((p_datos->>'visitas')::int, 1),
            coalesce((p_datos->>'visita')::int, 1), nullif(p_datos->>'serie_id', '')::uuid,
            nullif(p_datos->>'sanitizacion_id', '')::uuid, nullif(p_datos->>'estanques', '')::int,
            nullif(trim(coalesce(p_datos->>'csi', '')), ''),
            coalesce(nullif(p_datos->>'pegajosas_agregadas', '')::int, 0), coalesce(nullif(p_datos->>'pegajosas_quitadas', '')::int, 0),
            case when coalesce((p_datos->>'visita')::int, 1) < coalesce((p_datos->>'visitas')::int, 1)
                 then dia_habil(nullif(p_datos->>'proxima_fecha', '')::date) end);
  else
    update servicios set
      cliente_id = (p_datos->>'cliente_id')::uuid, fecha = (p_datos->>'fecha')::date, tipos = v_tipos,
      otros_detalle = nullif(trim(coalesce(p_datos->>'otros_detalle', '')), ''),
      observaciones = nullif(trim(coalesce(p_datos->>'observaciones', '')), ''),
      iv = nullif(trim(coalesce(p_datos->>'iv', '')), ''), visitas = coalesce((p_datos->>'visitas')::int, visitas),
      sanitizacion_id = nullif(p_datos->>'sanitizacion_id', '')::uuid, estanques = nullif(p_datos->>'estanques', '')::int,
      csi = nullif(trim(coalesce(p_datos->>'csi', '')), ''),
      pegajosas_agregadas = coalesce(nullif(p_datos->>'pegajosas_agregadas', '')::int, pegajosas_agregadas),
      pegajosas_quitadas = coalesce(nullif(p_datos->>'pegajosas_quitadas', '')::int, pegajosas_quitadas),
      proxima_fecha = case when visita < coalesce((p_datos->>'visitas')::int, visitas)
                           then dia_habil(nullif(p_datos->>'proxima_fecha', '')::date) end
    where id = v_id;
    if not found then raise exception 'No se encontró el servicio'; end if;
    delete from servicio_personal where servicio_id = v_id and personal_id <> all(p_personal);
  end if;
  insert into servicio_personal (servicio_id, personal_id)
  select v_id, x from unnest(p_personal) x
   where not exists (select 1 from servicio_personal sp where sp.servicio_id = v_id and sp.personal_id = x)
   group by x;
  return v_id;
end $$;
revoke execute on function srv_guardar(uuid, jsonb, uuid[]) from anon, public;
grant  execute on function srv_guardar(uuid, jsonb, uuid[]) to authenticated;

-- ---------- Ficha pública (QR): el ID del equipo lo decide la base de datos ----------
-- 10 caracteres para equipos nuevos (más difícil de adivinar). Los IDs existentes no cambian: los QR impresos siguen sirviendo.
alter table equipos alter column id set default substr(md5(gen_random_uuid()::text), 1, 10);
create or replace function equipos_id_seguro() returns trigger language plpgsql as $$
begin
  -- Con sesión se ignora el ID enviado; sin sesión (migración con la clave secreta) se respeta
  if auth.uid() is not null then new.id := substr(md5(gen_random_uuid()::text), 1, 10); end if;
  return new;
end $$;
drop trigger if exists equipos_id_seguro on equipos;
create trigger equipos_id_seguro before insert on equipos
  for each row execute function equipos_id_seguro();

-- ---------- Tiempo real: fuera las tablas que la app no escucha ----------
do $$
declare t text;
begin
  foreach t in array array['lecturas','eventos_sala','servicios'] loop
    begin
      execute format('alter publication supabase_realtime drop table %I', t);
    exception when undefined_object or object_not_in_prerequisite_state then null;  -- ya no estaba
    end;
  end loop;
end $$;

-- =====================================================================
--  Servicio SEAP (Lafken): se hace a una sanitización en estado Coordinado y descuenta sus estanques pendientes
-- =====================================================================
alter table servicios add column if not exists sanitizacion_id uuid references sanitizaciones(id) on delete set null;
alter table servicios add column if not exists estanques integer check (estanques > 0);   -- estanques sanitizados en esta visita

-- Sanitizaciones coordinadas de la empresa (los operarios no ven las sanitizaciones: solo esto)
drop function if exists clientes_coordinados(text);
create or replace function sanitizaciones_coordinadas(p_empresa text)
returns table (id uuid, cliente_id uuid, lugar text, pendientes integer)
language sql stable security definer set search_path = public as $$
  select s.id, s.cliente_id, s.lugar, coalesce(s.estanques_pendientes, s.estanques) from sanitizaciones s
   where s.empresa_id = p_empresa and s.estado = 'Coordinado' and es_staff(p_empresa)
   order by s.fecha_programada nulls last, s.creado_en;
$$;
revoke execute on function sanitizaciones_coordinadas(text) from anon, public;
grant  execute on function sanitizaciones_coordinadas(text) to authenticated;

-- Al crear, editar o borrar un SEAP: devuelve los estanques que había descontado y descuenta los nuevos.
-- Una sanitización ya finalizada no se toca. Sin sesión (migración, SQL Editor) no se revisa.
create or replace function servicio_seap() returns trigger
language plpgsql security definer set search_path = public as $$
declare s sanitizaciones; ant servicios;
begin
  if auth.uid() is null then return coalesce(new, old); end if;
  if tg_op <> 'DELETE' and not ('SEAP' = any(new.tipos)) then new.sanitizacion_id := null; new.estanques := null; end if;
  if tg_op <> 'INSERT' then ant := old; end if;
  if tg_op = 'UPDATE' and (ant.sanitizacion_id, ant.estanques, ant.cliente_id)
                          is not distinct from (new.sanitizacion_id, new.estanques, new.cliente_id) then return new; end if;
  -- Devolver lo que se había descontado
  if ant.sanitizacion_id is not null and ant.estanques is not null then
    select * into s from sanitizaciones where id = ant.sanitizacion_id for update;
    if s.estado = 'Coordinado' then
      update sanitizaciones set estanques_pendientes = coalesce(estanques_pendientes, estanques) + ant.estanques where id = s.id;
    elsif tg_op = 'UPDATE' then
      raise exception 'SEAP: la sanitización ya está finalizada; no se pueden cambiar sus estanques';
    end if;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  if not ('SEAP' = any(new.tipos)) then return new; end if;
  -- Descontar lo nuevo
  select * into s from sanitizaciones where id = new.sanitizacion_id for update;
  if s.id is null or s.cliente_id <> new.cliente_id or s.estado <> 'Coordinado' then
    raise exception 'SEAP: el cliente no tiene una sanitización coordinada';
  end if;
  if new.estanques is null or new.estanques > coalesce(s.estanques_pendientes, s.estanques) then
    raise exception 'SEAP: indica entre 1 y % estanques', coalesce(s.estanques_pendientes, s.estanques);
  end if;
  update sanitizaciones set estanques_pendientes = coalesce(estanques_pendientes, estanques) - new.estanques where id = s.id;
  return new;
end $$;
drop trigger if exists servicio_seap on servicios;
create trigger servicio_seap before insert or update or delete on servicios
  for each row execute function servicio_seap();

-- =====================================================================
--  RUT Clientes: subir facturas (PDF). La app lee cada factura y agrega solo sus datos aquí, al instante
--  (el PDF no se guarda).
--  Cliente nuevo → se crea; cliente existente → se le suma la factura (si no la tenía ya).
-- =====================================================================
-- p_items: [{ rut, nombre, direccion, comuna, ciudad, factura: "archivo.pdf (fecha, $total)" }]
create or replace function agregar_facturas(p_items jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare i jsonb; v_rut text; v_fac text; v_arch text; nuevos int := 0; agregadas int := 0; repetidas int := 0;
begin
  if not es_admin() then
    raise exception 'Solo un administrador puede subir facturas' using errcode = '42501';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' then raise exception 'No hay facturas'; end if;
  for i in select * from jsonb_array_elements(p_items) loop
    v_rut := upper(nullif(trim(i->>'rut'), ''));
    v_fac := nullif(trim(i->>'factura'), '');
    if v_rut is null or v_fac is null or nullif(trim(i->>'nombre'), '') is null then
      raise exception 'Falta el RUT, el nombre o la factura';
    end if;
    v_arch := split_part(v_fac, ' (', 1);   -- nombre del archivo, para no repetir la misma factura
    if not exists (select 1 from rut_clientes where rut = v_rut) then
      insert into rut_clientes (rut, nombre, direccion, comuna, ciudad, facturas)
      values (v_rut, trim(i->>'nombre'), nullif(trim(i->>'direccion'), ''), nullif(trim(i->>'comuna'), ''),
              nullif(trim(i->>'ciudad'), ''), array[v_fac]);
      nuevos := nuevos + 1; agregadas := agregadas + 1;
    elsif exists (select 1 from rut_clientes, unnest(facturas) f
                   where rut = v_rut and (f = v_arch or split_part(f, ' (', 1) = v_arch)) then
      repetidas := repetidas + 1;
    else
      update rut_clientes set facturas = facturas || v_fac,
        direccion = coalesce(direccion, nullif(trim(i->>'direccion'), '')),
        comuna = coalesce(comuna, nullif(trim(i->>'comuna'), '')), ciudad = coalesce(ciudad, nullif(trim(i->>'ciudad'), ''))
       where rut = v_rut;
      agregadas := agregadas + 1;
    end if;
  end loop;
  insert into recordatorios (clave, hecho_por) values ('facturas', auth.uid())
  on conflict (clave) do update set hecho_en = now(), hecho_por = excluded.hecho_por;
  return jsonb_build_object('nuevos', nuevos, 'agregadas', agregadas, 'repetidas', repetidas);
end $$;
revoke execute on function agregar_facturas(jsonb) from anon, public;
grant  execute on function agregar_facturas(jsonb) to authenticated;

-- =====================================================================
--  Clientes desde RUT Clientes (Omega y Lafken): el campo Cliente de los formularios busca en los clientes de la
--  empresa y en RUT Clientes. Al guardar con uno de RUT Clientes, se crea como cliente de la empresa (con su RUT).
-- =====================================================================
create or replace function rut_digitos(p text) returns text language sql immutable as $$
  select regexp_replace(upper(coalesce(p, '')), '[^0-9K]', '', 'g');
$$;

-- Hasta 15 resultados: primero los que empiezan con lo escrito. id = null → viene de RUT Clientes (aún no es cliente)
create or replace function buscar_clientes(p_empresa text, p_texto text)
returns table (id uuid, rut text, nombre text, comuna text)
language sql stable security definer set search_path = public as $$
  with q as (select horus_normal(trim(coalesce(p_texto, ''))) as t, rut_digitos(p_texto) as d),
  x as (
    select c.id, c.rut, c.nombre, null::text as comuna from clientes c, q
     where c.empresa_id = p_empresa
       and (horus_normal(c.nombre) like '%' || q.t || '%' or (q.d ~ '[0-9]{3}' and rut_digitos(c.rut) like '%' || q.d || '%'))
    union all
    select null, r.rut, r.nombre, r.comuna from rut_clientes r, q
     where (horus_normal(r.nombre) like '%' || q.t || '%' or (q.d ~ '[0-9]{3}' and rut_digitos(r.rut) like '%' || q.d || '%'))
       and not exists (select 1 from clientes c where c.empresa_id = p_empresa
                        and (rut_digitos(c.rut) = rut_digitos(r.rut) or lower(c.nombre) = lower(r.nombre))))
  select x.* from x, q
   where es_staff(p_empresa) and q.t <> ''
   order by horus_normal(x.nombre) like q.t || '%' desc, x.nombre
   limit 15;
$$;
revoke execute on function buscar_clientes(text, text) from anon, public;
grant  execute on function buscar_clientes(text, text) to authenticated;

-- Cliente de la empresa para un RUT de RUT Clientes: el que ya exista (mismo RUT o mismo nombre) o uno nuevo
create or replace function cliente_desde_rut(p_empresa text, p_rut text) returns uuid
language plpgsql security definer set search_path = public as $$
declare r rut_clientes; v uuid;
begin
  if not es_staff(p_empresa) then raise exception 'No tienes acceso a esta empresa' using errcode = '42501'; end if;
  select * into r from rut_clientes where rut = p_rut;
  if r.rut is null then raise exception 'Ese RUT no está en RUT Clientes'; end if;
  select id into v from clientes where empresa_id = p_empresa and rut_digitos(rut) = rut_digitos(r.rut) limit 1;
  if v is null then
    select id into v from clientes where empresa_id = p_empresa and lower(nombre) = lower(r.nombre) limit 1;
    if v is not null then update clientes set rut = r.rut where id = v and rut is null and rut_valido(r.rut); end if;
  end if;
  if v is null then
    insert into clientes (empresa_id, nombre, rut)
    values (p_empresa, r.nombre, case when rut_valido(r.rut) then r.rut end) returning id into v;
  end if;
  return v;
end $$;
revoke execute on function cliente_desde_rut(text, text) from anon, public;
grant  execute on function cliente_desde_rut(text, text) to authenticated;

-- =====================================================================
--  Servicios: CSI (5 números). Se entrega con la última visita del servicio (visita N de N), junto con su IV.
-- =====================================================================
alter table servicios add column if not exists csi text;
alter table servicios drop constraint if exists servicios_csi_valido;
alter table servicios add constraint servicios_csi_valido check (csi is null or (csi ~ '^[0-9]{5}$' and visita = visitas));

-- =====================================================================
--  Calendario de visitas (clientes frecuentes). Ej.: Santo Tomás, desratización cada 2 meses.
--  La próxima visita se calcula desde el último servicio de ese tipo al cliente (nunca antes de "inicio").
--  El supervisor (jefe) o admin crea y edita los planes; todo el personal los ve. Solo admin borra.
-- =====================================================================
create table if not exists planes_visita (
  id          uuid primary key default gen_random_uuid(),
  empresa_id  text not null references empresas(id),
  cliente_id  uuid not null references clientes(id),
  tipo        text not null check (length(trim(tipo)) > 0),      -- tipo de servicio (ej. Desratización)
  cada        integer not null check (cada between 1 and 104),
  unidad      text not null default 'meses' check (unidad in ('semanas','meses')),
  inicio      date not null default current_date,                -- primera visita del plan
  notas       text,
  activo      boolean not null default true,
  creado_por  uuid default auth.uid() references perfiles(id) on delete set null,
  creado_en   timestamptz not null default now()
);
create index if not exists planes_visita_idx on planes_visita (empresa_id, cliente_id);
-- También cada N días (hasta 365)
alter table planes_visita drop constraint if exists planes_visita_unidad_check;
alter table planes_visita add constraint planes_visita_unidad_check check (unidad in ('dias','semanas','meses'));
alter table planes_visita drop constraint if exists planes_visita_cada_check;
alter table planes_visita add constraint planes_visita_cada_check check (cada between 1 and 365);

drop trigger if exists cliente_empresa on planes_visita;
create trigger cliente_empresa before insert or update on planes_visita for each row execute function cliente_de_la_empresa();
drop trigger if exists fijar_autor on planes_visita;
create trigger fijar_autor before insert or update on planes_visita for each row execute function fijar_autor('creado_por', '');
call horus_auditar(array['planes_visita']);
call horus_preparar_rls(array['planes_visita']);
create policy "planes_ver"    on planes_visita for select to authenticated using (es_staff(empresa_id));
create policy "planes_crear"  on planes_visita for insert to authenticated with check (es_jefe(empresa_id));
create policy "planes_editar" on planes_visita for update to authenticated using (es_jefe(empresa_id)) with check (es_jefe(empresa_id));
create policy "planes_borrar" on planes_visita for delete to authenticated using (es_admin());

-- Las visitas programadas son de lunes a viernes: si cae sábado pasa al viernes, si cae domingo al lunes
create or replace function dia_habil(d date) returns date language sql immutable as $$
  select case extract(isodow from d) when 6 then d - 1 when 7 then d + 1 else d end;
$$;

-- Planes con su última visita y la próxima (respeta los permisos de quien consulta)
create or replace function proximas_visitas(p_empresa text)
returns table (id uuid, cliente_id uuid, cliente text, tipo text, cada integer, unidad text, inicio date, notas text,
               activo boolean, ultima date, proxima date)
language sql stable set search_path = public as $$
  select p.id, p.cliente_id, c.nombre, p.tipo, p.cada, p.unidad, p.inicio, p.notas, p.activo, u.ultima,
         dia_habil(greatest((u.ultima + case p.unidad when 'dias' then make_interval(days => p.cada)
                                                      when 'semanas' then make_interval(weeks => p.cada)
                                                      else make_interval(months => p.cada) end)::date, p.inicio))
    from planes_visita p
    join clientes c on c.id = p.cliente_id
    left join lateral (select max(s.fecha) as ultima from servicios s
                        where s.cliente_id = p.cliente_id and p.tipo = any(s.tipos)) u on true
   where p.empresa_id = p_empresa
   order by 11, 3;
$$;
revoke execute on function proximas_visitas(text) from anon, public;
grant  execute on function proximas_visitas(text) to authenticated;

-- =====================================================================
--  Clientes nuevos desde los formularios (ej. Instalación para "Casa particular don Ernesto López").
--  Cualquier persona del personal puede crearlos, con RUT válido o, si no lo consigue, sin RUT:
--  ese cliente queda URGENTE (sin_rut) y aparece en la campanita hasta que alguien complete su RUT.
-- =====================================================================
alter table clientes add column if not exists sin_rut boolean not null default false;
create or replace function clientes_sin_rut_al_dia() returns trigger language plpgsql as $$
begin
  if new.rut is not null then new.sin_rut := false; end if;   -- con RUT deja de ser urgente
  return new;
end $$;
drop trigger if exists clientes_sin_rut on clientes;
create trigger clientes_sin_rut before insert or update on clientes for each row execute function clientes_sin_rut_al_dia();

-- RUT con puntos y guion: 123456789 → 12.345.678-9
create or replace function rut_formato(p text) returns text language sql immutable as $$
  select regexp_replace(left(rut_digitos(p), -1), '(\d)(?=(\d{3})+$)', '\1.', 'g') || '-' || right(rut_digitos(p), 1);
$$;

-- Crea el cliente (o devuelve el que ya existe con ese RUT o ese nombre). p_rut vacío = sin RUT (urgente).
create or replace function crear_cliente(p_empresa text, p_nombre text, p_rut text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v uuid; n text := trim(coalesce(p_nombre, '')); r text := nullif(trim(coalesce(p_rut, '')), '');
begin
  if not es_staff(p_empresa) then raise exception 'No tienes acceso a esta empresa' using errcode = '42501'; end if;
  if length(n) = 0 or length(n) > 120 then raise exception 'Escribe el nombre del cliente (máximo 120 caracteres)'; end if;
  if r is not null then
    if not rut_valido(r) then raise exception 'El RUT % no es válido', r; end if;
    r := rut_formato(r);
    select id into v from clientes where empresa_id = p_empresa and rut_digitos(rut) = rut_digitos(r) limit 1;
    if v is not null then return v; end if;
  end if;
  select id into v from clientes where empresa_id = p_empresa and lower(nombre) = lower(n) limit 1;
  if v is not null then
    if r is not null then update clientes set rut = r where id = v and rut is null; end if;
    return v;
  end if;
  insert into clientes (empresa_id, nombre, rut, sin_rut) values (p_empresa, n, r, r is null) returning id into v;
  return v;
end $$;
revoke execute on function crear_cliente(text, text, text) from anon, public;
grant  execute on function crear_cliente(text, text, text) to authenticated;

-- Clientes sin RUT de la empresa (para la campanita)
create or replace function clientes_sin_rut(p_empresa text) returns table (id uuid, nombre text, creado_en timestamptz)
language sql stable security definer set search_path = public as $$
  select c.id, c.nombre, c.creado_en from clientes c
   where c.empresa_id = p_empresa and c.sin_rut and es_staff(p_empresa) order by c.creado_en;
$$;
revoke execute on function clientes_sin_rut(text) from anon, public;
grant  execute on function clientes_sin_rut(text) to authenticated;

-- Completar el RUT de un cliente urgente (cualquier persona del personal de su empresa)
create or replace function completar_rut(p_cliente uuid, p_rut text) returns void
language plpgsql security definer set search_path = public as $$
declare c clientes;
begin
  select * into c from clientes where id = p_cliente;
  if c.id is null or not es_staff(c.empresa_id) then raise exception 'No se encontró el cliente' using errcode = '42501'; end if;
  if not c.sin_rut then raise exception 'Ese cliente ya tiene RUT'; end if;
  if not rut_valido(p_rut) then raise exception 'El RUT % no es válido', p_rut; end if;
  update clientes set rut = rut_formato(p_rut) where id = p_cliente;
end $$;
revoke execute on function completar_rut(uuid, text) from anon, public;
grant  execute on function completar_rut(uuid, text) to authenticated;

-- =====================================================================
--  Encargados con un clic (equipos y bobinado) y foto de perfil del personal al lado de su nombre
-- =====================================================================
alter table bobinados add column if not exists encargados text;   -- nombres del personal, separados por coma

-- Fotos de perfil del personal de la empresa (solo la ruta; la imagen se pide con URL firmada)
create or replace function fotos_personal(p_empresa text) returns table (usuario_id uuid, foto text)
language sql stable security definer set search_path = public as $$
  select p.usuario_id, f.foto from personal p join perfiles f on f.id = p.usuario_id
   where p.empresa_id = p_empresa and f.foto is not null and es_staff(p_empresa);
$$;
revoke execute on function fotos_personal(text) from anon, public;
grant  execute on function fotos_personal(text) to authenticated;
revoke all on function avatar_companero(text) from public, anon;
grant execute on function avatar_companero(text) to authenticated;

-- =====================================================================
--  Recordatorio semanal (solo admin): subir las facturas nuevas en RUT Clientes.
--  Se reinicia al subir facturas o con el botón "No hay nuevas facturas". La campanita avisa a los 7 días.
-- =====================================================================
create table if not exists recordatorios (
  clave      text primary key check (clave in ('facturas')),
  hecho_en   timestamptz not null default now(),
  hecho_por  uuid references perfiles(id) on delete set null
);
call horus_preparar_rls(array['recordatorios']);
create policy "recordatorios_ver" on recordatorios for select to authenticated using (es_admin());
create or replace function recordatorio_hecho(p_clave text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not es_admin() then raise exception 'Solo un administrador puede hacer esto' using errcode = '42501'; end if;
  insert into recordatorios (clave, hecho_por) values (p_clave, auth.uid())
  on conflict (clave) do update set hecho_en = now(), hecho_por = excluded.hecho_por;
end $$;
revoke execute on function recordatorio_hecho(text) from anon, public;
grant  execute on function recordatorio_hecho(text) to authenticated;

-- =====================================================================
--  Servicios (Lafken): pegajosas, fecha de la próxima visita, observaciones internas con audio y videos.
--  SEAP ya no se ofrece en la app; sus columnas y funciones quedan para los servicios SEAP ya registrados.
-- =====================================================================
-- Pegajosas de cada visita. El total del cliente = todas las agregadas menos todas las quitadas.
alter table servicios add column if not exists pegajosas_agregadas integer not null default 0 check (pegajosas_agregadas >= 0);
alter table servicios add column if not exists pegajosas_quitadas  integer not null default 0 check (pegajosas_quitadas >= 0);
-- Fecha de la siguiente visita del mismo servicio (cuando faltan visitas). srv_guardar la deja en día hábil.
alter table servicios add column if not exists proxima_fecha date;

-- Total de pegajosas por cliente (respeta los permisos de quien consulta)
create or replace function pegajosas_por_cliente(p_empresa text) returns table (cliente_id uuid, total bigint)
language sql stable set search_path = public as $$
  select s.cliente_id, sum(s.pegajosas_agregadas - s.pegajosas_quitadas) from servicios s
   where s.empresa_id = p_empresa
   group by s.cliente_id having sum(s.pegajosas_agregadas + s.pegajosas_quitadas) > 0;
$$;
revoke execute on function pegajosas_por_cliente(text) from anon, public;
grant  execute on function pegajosas_por_cliente(text) to authenticated;

-- Siguientes visitas ya programadas (para el calendario y la campanita): faltan visitas y la siguiente no se registra aún
create or replace function visitas_siguientes(p_empresa text)
returns table (servicio_id uuid, cliente_id uuid, cliente text, tipos text[], otros_detalle text,
               visita integer, visitas integer, proxima date)
language sql stable set search_path = public as $$
  select s.id, s.cliente_id, c.nombre, s.tipos, s.otros_detalle, s.visita + 1, s.visitas, s.proxima_fecha
    from servicios s join clientes c on c.id = s.cliente_id
   where s.empresa_id = p_empresa and s.proxima_fecha is not null and s.visita < s.visitas
     and not exists (select 1 from servicios n
                      where coalesce(n.serie_id, n.id) = coalesce(s.serie_id, s.id) and n.visita = s.visita + 1)
   order by s.proxima_fecha;
$$;
revoke execute on function visitas_siguientes(text) from anon, public;
grant  execute on function visitas_siguientes(text) to authenticated;

-- Videos y audios (observaciones internas) de cada servicio. Ruta: <empresa>/<servicio>/<archivo> en el bucket "servicios"
create table if not exists servicio_archivos (
  id           uuid primary key default gen_random_uuid(),
  servicio_id  uuid not null references servicios(id) on delete cascade,
  ruta         text not null unique,
  tipo         text not null check (tipo in ('video','audio')),
  subido_por   uuid default auth.uid() references perfiles(id) on delete set null,
  creado_en    timestamptz not null default now()
);
create index if not exists servicio_archivos_idx on servicio_archivos (servicio_id, creado_en);
drop trigger if exists fijar_autor on servicio_archivos;
create trigger fijar_autor before insert or update on servicio_archivos for each row execute function fijar_autor('subido_por', '');
call horus_auditar(array['servicio_archivos']);
call horus_preparar_rls(array['servicio_archivos']);
create policy "sa_ver"    on servicio_archivos for select to authenticated
  using (exists (select 1 from servicios s where s.id = servicio_id));
-- Solo archivos guardados en la carpeta de ese servicio
create policy "sa_crear"  on servicio_archivos for insert to authenticated
  with check (exists (select 1 from servicios s where s.id = servicio_id and es_staff(s.empresa_id)
                       and split_part(ruta, '/', 1) = s.empresa_id and split_part(ruta, '/', 2) = s.id::text));
create policy "sa_borrar" on servicio_archivos for delete to authenticated using (es_admin());

-- El bucket "servicios" ahora también guarda videos (50 MB como los equipos) y audios
update storage.buckets set file_size_limit = 52428800,
  allowed_mime_types = array['image/jpeg','image/png','image/webp','image/gif','image/heic','image/heif',
    'video/mp4','video/quicktime','video/webm','video/3gpp','video/x-matroska','video/x-msvideo',
    'audio/webm','audio/ogg','audio/mp4','audio/x-m4a','audio/mpeg','audio/aac','audio/wav','audio/x-wav','audio/3gpp','audio/amr']
 where id = 'servicios';

-- Planos de cada visita (Lafken): fotos o PDF, como un tipo más de archivo del servicio
alter table servicio_archivos drop constraint if exists servicio_archivos_tipo_check;
alter table servicio_archivos add constraint servicio_archivos_tipo_check check (tipo in ('video','audio','plano'));
update storage.buckets set allowed_mime_types = array_append(allowed_mime_types, 'application/pdf')
 where id = 'servicios' and not ('application/pdf' = any(allowed_mime_types));

-- Planos del cliente sin visita (Lafken). Ruta: <empresa>/clientes/<cliente>/<archivo> en el bucket "servicios"
create table if not exists cliente_planos (
  id          uuid primary key default gen_random_uuid(),
  cliente_id  uuid not null references clientes(id) on delete cascade,
  empresa_id  text not null references empresas(id),
  ruta        text not null unique,
  subido_por  uuid default auth.uid() references perfiles(id) on delete set null,
  creado_en   timestamptz not null default now()
);
create index if not exists cliente_planos_idx on cliente_planos (cliente_id, creado_en);
drop trigger if exists fijar_autor on cliente_planos;
create trigger fijar_autor before insert or update on cliente_planos for each row execute function fijar_autor('subido_por', '');
call horus_auditar(array['cliente_planos']);
call horus_preparar_rls(array['cliente_planos']);
create policy "cp_ver"    on cliente_planos for select to authenticated using (es_staff(empresa_id));
-- Solo en la carpeta de ese cliente, y si el cliente es de esa empresa
create policy "cp_crear"  on cliente_planos for insert to authenticated
  with check (es_staff(empresa_id) and exists (select 1 from clientes c where c.id = cliente_id and c.empresa_id = cliente_planos.empresa_id)
              and split_part(ruta, '/', 1) = empresa_id and split_part(ruta, '/', 2) = 'clientes'
              and split_part(ruta, '/', 3) = cliente_id::text);
create policy "cp_borrar" on cliente_planos for delete to authenticated using (es_admin());

-- =====================================================================
--  Sanitización: fotos de las medidas del estanque, de antes (en coordinación) y de después (finalizada).
--  Ruta: <empresa>/san/<sanitización>/<archivo> en el bucket "servicios". Solo supervisor (jefe) y admin.
-- =====================================================================
create table if not exists sanitizacion_fotos (
  id               uuid primary key default gen_random_uuid(),
  sanitizacion_id  uuid not null references sanitizaciones(id) on delete cascade,
  ruta             text not null unique,
  etapa            text not null check (etapa in ('medidas','antes','despues')),
  subido_por       uuid default auth.uid() references perfiles(id) on delete set null,
  creado_en        timestamptz not null default now()
);
create index if not exists sanitizacion_fotos_idx on sanitizacion_fotos (sanitizacion_id, creado_en);
drop trigger if exists fijar_autor on sanitizacion_fotos;
create trigger fijar_autor before insert or update on sanitizacion_fotos for each row execute function fijar_autor('subido_por', '');
call horus_auditar(array['sanitizacion_fotos']);
call horus_preparar_rls(array['sanitizacion_fotos']);
create policy "sf_ver"    on sanitizacion_fotos for select to authenticated
  using (exists (select 1 from sanitizaciones s where s.id = sanitizacion_id));
-- Antes: mientras está coordinada. Después: ya finalizada. Medidas: siempre. (El admin, siempre.)
create policy "sf_crear"  on sanitizacion_fotos for insert to authenticated
  with check (exists (select 1 from sanitizaciones s where s.id = sanitizacion_id and es_jefe(s.empresa_id)
                       and split_part(ruta, '/', 1) = s.empresa_id and split_part(ruta, '/', 2) = 'san'
                       and split_part(ruta, '/', 3) = s.id::text
                       and (etapa = 'medidas' or es_admin() or (etapa = 'antes' and s.estado = 'Coordinado')
                            or (etapa = 'despues' and s.estado = 'Finalizado'))));
create policy "sf_borrar" on sanitizacion_fotos for delete to authenticated using (es_admin());

-- =====================================================================
--  Contacto del personal (teléfono, correo, RUT y dirección). Tabla aparte porque "personal" la lee todo el staff:
--  esta solo la ve y la edita el administrador.
-- =====================================================================
create table if not exists personal_contacto (
  personal_id  uuid primary key references personal(id) on delete cascade,
  telefono     text check (telefono is null or length(telefono) <= 30),
  correo       text check (correo is null or correo ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  actualizado_en timestamptz not null default now()
);
alter table personal_contacto add column if not exists rut text;
alter table personal_contacto add column if not exists direccion text;
alter table personal_contacto drop constraint if exists personal_contacto_rut_valido;
alter table personal_contacto add constraint personal_contacto_rut_valido check (rut is null or rut_valido(rut));
call horus_auditar(array['personal_contacto']);
call horus_preparar_rls(array['personal_contacto']);
create policy "pc_ver"    on personal_contacto for select to authenticated using (es_admin());
create policy "pc_crear"  on personal_contacto for insert to authenticated with check (es_admin());
create policy "pc_editar" on personal_contacto for update to authenticated using (es_admin()) with check (es_admin());
create policy "pc_borrar" on personal_contacto for delete to authenticated using (es_admin());

-- =====================================================================
--  Cola de impresión: desde el celular, la etiqueta QR se deja aquí y el servicio del PC del taller
--  (impresora-taller/servidor.py) la retira con tomar_impresiones() y la imprime.
-- =====================================================================
create table if not exists cola_impresion (
  id          bigint generated always as identity primary key,
  empresa_id  text not null references empresas(id),
  datos       jsonb not null check (jsonb_typeof(datos) = 'object' and octet_length(datos::text) <= 2000),
  creado_en   timestamptz not null default now()
);
-- Hash sha256 de la clave del PC del taller (la clave nunca sale de ese PC; la tabla no se lee desde la app)
create table if not exists impresora_claves (clave_hash text primary key);
call horus_preparar_rls(array['cola_impresion','impresora_claves']);
create policy "cola_ver"    on cola_impresion for select to authenticated using (es_staff(empresa_id));
create policy "cola_crear"  on cola_impresion for insert to authenticated with check (es_staff(empresa_id));
create policy "cola_borrar" on cola_impresion for delete to authenticated using (es_staff(empresa_id));

create or replace function tomar_impresiones(p_clave text) returns setof jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not exists (select 1 from impresora_claves
                  where clave_hash = encode(digest(coalesce(p_clave, ''), 'sha256'), 'hex')) then
    raise exception 'Clave de impresora inválida' using errcode = '28000';
  end if;
  -- Lo que quedó de cuando el PC estaba apagado no se imprime de sorpresa después
  delete from cola_impresion where creado_en < now() - interval '1 minute';
  return query delete from cola_impresion where true returning datos;   -- "where true": Supabase rechaza DELETE sin WHERE
end $$;
revoke all on function tomar_impresiones(text) from public;
grant execute on function tomar_impresiones(text) to anon;

-- =====================================================================
--  Ubicación del personal al registrar un servicio (GPS del celular). Solo la ve el administrador.
--  Se guarda una vez, al crear el servicio; si el GPS falló, queda el motivo en "error".
-- =====================================================================
create table if not exists servicio_ubicacion (
  servicio_id    uuid primary key references servicios(id) on delete cascade,
  lat            double precision check (lat between -90 and 90),
  lng            double precision check (lng between -180 and 180),
  precision_m    real check (precision_m >= 0),
  error          text check (length(error) <= 120),
  registrado_por uuid default auth.uid() references perfiles(id) on delete set null,
  registrado_en  timestamptz not null default now(),
  check ((lat is null) = (lng is null) and (lat is not null or error is not null))
);
drop trigger if exists fijar_autor on servicio_ubicacion;
create trigger fijar_autor before insert or update on servicio_ubicacion for each row execute function fijar_autor('registrado_por', '');
call horus_preparar_rls(array['servicio_ubicacion']);
create policy "su_ver"   on servicio_ubicacion for select to authenticated using (es_admin());
-- Solo en el momento: hasta 10 min después de crear el servicio, con la hora del servidor. Nadie la edita después.
create policy "su_crear" on servicio_ubicacion for insert to authenticated
  with check (registrado_en = now() and exists (select 1 from servicios s where s.id = servicio_id
              and es_staff(s.empresa_id) and s.creado_en > now() - interval '10 minutes'));

-- =====================================================================
--  Comentarios de un equipo (Omega): los escriben el admin y el jefe eléctrico; los lee todo el personal.
--  El autor lo pone la base de datos. Cada uno borra los suyos; el admin, cualquiera.
-- =====================================================================
create table if not exists equipo_comentarios (
  id            uuid primary key default gen_random_uuid(),
  equipo_id     text not null references equipos(id) on delete cascade,
  texto         text not null check (length(trim(texto)) between 1 and 2000),
  autor         uuid references perfiles(id) on delete set null,
  autor_nombre  text,               -- el personal no puede leer la tabla perfiles
  creado_en     timestamptz not null default now()
);
create index if not exists equipo_comentarios_idx on equipo_comentarios (equipo_id, creado_en desc);
create or replace function equipo_comentario_autor() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;   -- SQL Editor / migración: se respeta lo enviado
  new.autor := auth.uid();
  new.autor_nombre := ot_nombre_usuario();
  new.creado_en := now();
  return new;
end $$;
drop trigger if exists equipo_comentario_autor on equipo_comentarios;
create trigger equipo_comentario_autor before insert on equipo_comentarios
  for each row execute function equipo_comentario_autor();
call horus_auditar(array['equipo_comentarios']);
call horus_preparar_rls(array['equipo_comentarios']);
create policy "ec_ver"    on equipo_comentarios for select to authenticated
  using (exists (select 1 from equipos e where e.id = equipo_id));
create policy "ec_crear"  on equipo_comentarios for insert to authenticated
  with check (autor = auth.uid() and exists (select 1 from equipos e where e.id = equipo_id and es_jefe(e.empresa_id)));
create policy "ec_borrar" on equipo_comentarios for delete to authenticated using (es_admin() or autor = auth.uid());

-- ---------- SOLICITUDES DE ELIMINACIÓN: el personal pide borrar y el admin decide ----------
-- Aprobar = el admin borra el registro con el Eliminar de siempre; al borrarse, su solicitud queda aprobada.
create table if not exists solicitudes_borrado (
  id             uuid primary key default gen_random_uuid(),
  tabla          text not null check (tabla in ('servicios','sanitizaciones','planes_visita','ordenes_trabajo','equipos',
                                                'bobinados','proyectos_pendientes','listas_precios','productos')),
  registro_id    text not null,
  empresa_id     text references empresas(id),
  descripcion    text not null default '' check (length(descripcion) <= 300),
  motivo         text not null check (length(trim(motivo)) between 1 and 500),
  estado         text not null default 'pendiente' check (estado in ('pendiente','aprobada','rechazada')),
  nota           text check (length(nota) <= 500),
  pedido_por     uuid references perfiles(id) on delete set null,
  pedido_nombre  text,               -- el personal no puede leer la tabla perfiles
  creado_en      timestamptz not null default now(),
  resuelto_por   uuid references perfiles(id) on delete set null,
  resuelto_en    timestamptz
);
-- Fotos y videos de un equipo también se pueden pedir; padre_id = el equipo (para abrir su ficha)
alter table solicitudes_borrado add column if not exists padre_id text;
alter table solicitudes_borrado drop constraint if exists solicitudes_borrado_tabla_check;
alter table solicitudes_borrado add constraint solicitudes_borrado_tabla_check check (tabla in ('servicios','sanitizaciones',
  'planes_visita','ordenes_trabajo','equipos','bobinados','proyectos_pendientes','listas_precios','productos','fotos_equipo','videos_equipo'));
create unique index if not exists sol_pendiente_idx on solicitudes_borrado (tabla, registro_id) where estado = 'pendiente';
create index if not exists sol_estado_idx on solicitudes_borrado (estado, creado_en desc);

-- Al pedir: la empresa sale del propio registro (si no existe, error) y quién/cuándo/estado los pone la base
create or replace function sol_al_pedir() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_empresa text;
begin
  if new.tabla not in ('servicios','sanitizaciones','planes_visita','ordenes_trabajo','equipos',
                       'bobinados','proyectos_pendientes','listas_precios','productos','fotos_equipo','videos_equipo') then
    raise exception 'No se puede pedir borrar de %', new.tabla;
  end if;
  new.padre_id := null;
  if new.tabla in ('fotos_equipo','videos_equipo') then   -- no tienen empresa: sale de su equipo
    execute format('select e.empresa_id, e.id from %I m join equipos e on e.id = m.equipo_id where m.id::text = $1', new.tabla)
      into v_empresa, new.padre_id using new.registro_id;
  else
    execute format('select empresa_id from %I where id::text = $1', new.tabla) into v_empresa using new.registro_id;
  end if;
  if v_empresa is null then raise exception 'El registro ya no existe.'; end if;
  new.empresa_id := v_empresa;
  new.estado := 'pendiente';
  new.nota := null; new.resuelto_por := null; new.resuelto_en := null;
  new.creado_en := now();
  if auth.uid() is not null then
    new.pedido_por := auth.uid();
    new.pedido_nombre := ot_nombre_usuario();
  end if;
  return new;
end $$;
drop trigger if exists sol_al_pedir on solicitudes_borrado;
create trigger sol_al_pedir before insert on solicitudes_borrado for each row execute function sol_al_pedir();

-- Al borrar un registro de esas tablas, su solicitud pendiente queda aprobada
create or replace function sol_al_borrar() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update solicitudes_borrado set estado = 'aprobada', resuelto_por = auth.uid(), resuelto_en = now()
   where tabla = tg_table_name and registro_id = old.id::text and estado = 'pendiente';
  return old;
end $$;
do $$ declare t text; begin
  foreach t in array array['servicios','sanitizaciones','planes_visita','ordenes_trabajo','equipos',
                           'bobinados','proyectos_pendientes','listas_precios','productos','fotos_equipo','videos_equipo'] loop
    execute format('drop trigger if exists sol_al_borrar on %I', t);
    execute format('create trigger sol_al_borrar after delete on %I for each row execute function sol_al_borrar()', t);
  end loop;
end $$;

call horus_auditar(array['solicitudes_borrado']);
call horus_preparar_rls(array['solicitudes_borrado']);
create policy "sol_ver"    on solicitudes_borrado for select to authenticated using (es_staff(empresa_id));
create policy "sol_pedir"  on solicitudes_borrado for insert to authenticated
  with check (es_staff(empresa_id) and pedido_por = auth.uid());
create policy "sol_decidir" on solicitudes_borrado for update to authenticated using (es_admin()) with check (es_admin());

-- ---------- AVISOS PUSH: visitas atrasadas al celular del personal (Edge Function avisos-push + pg_cron) ----------
-- Cada celular que activa los avisos queda aquí. Sin políticas: solo se toca con las funciones de abajo.
create table if not exists push_suscripciones (
  endpoint    text primary key,
  p256dh      text not null,
  auth        text not null,
  usuario_id  uuid not null references perfiles(id) on delete cascade,
  creado_en   timestamptz not null default now()
);
call horus_preparar_rls(array['push_suscripciones']);

-- Activa los avisos en este celular (si el celular era de otra persona, pasa a quien llama)
create or replace function push_suscribir(p_endpoint text, p_p256dh text, p_auth text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Inicia sesión' using errcode = '42501'; end if;
  if p_endpoint !~ '^https://' or length(p_endpoint) > 1000 or length(coalesce(p_p256dh, '')) not between 1 and 200
     or length(coalesce(p_auth, '')) not between 1 and 200 then
    raise exception 'Suscripción no válida';
  end if;
  insert into push_suscripciones (endpoint, p256dh, auth, usuario_id) values (p_endpoint, p_p256dh, p_auth, auth.uid())
  on conflict (endpoint) do update set p256dh = excluded.p256dh, auth = excluded.auth, usuario_id = excluded.usuario_id, creado_en = now();
end $$;
create or replace function push_desuscribir(p_endpoint text) returns void
language sql security definer set search_path = public as $$
  delete from push_suscripciones where endpoint = p_endpoint and usuario_id = auth.uid();
$$;
revoke execute on function push_suscribir(text, text, text) from anon, public;
revoke execute on function push_desuscribir(text) from anon, public;
grant  execute on function push_suscribir(text, text, text) to authenticated;
grant  execute on function push_desuscribir(text) to authenticated;

-- Para la Edge Function (solo service_role): visitas atrasadas (fecha de Chile) de cada empresa con servicios,
-- igual que la campanita: planes activos vencidos y siguientes visitas vencidas.
create or replace function push_atrasadas() returns table (empresa_id text, cliente text, proxima date)
language sql stable security definer set search_path = public as $$
  with hoy as (select (now() at time zone 'America/Santiago')::date as d),
       emp as (select id from empresas where 'servicios' = any(modulos))
  select x.empresa_id, x.cliente, x.proxima from (
    select e.id as empresa_id, p.cliente, p.proxima from emp e cross join lateral proximas_visitas(e.id) p
     where p.activo and p.proxima < (select d from hoy)
    union all
    select e.id, s.cliente, s.proxima from emp e cross join lateral visitas_siguientes(e.id) s
     where s.proxima < (select d from hoy)
  ) x order by 1, 3, 2;
$$;
-- Celulares de jefes y operarios activos de las empresas con servicios
create or replace function push_destinos() returns table (empresa_id text, endpoint text, p256dh text, auth text)
language sql stable security definer set search_path = public as $$
  select p.empresa_id, s.endpoint, s.p256dh, s.auth
    from push_suscripciones s join perfiles p on p.id = s.usuario_id join empresas e on e.id = p.empresa_id
   where p.activo and p.rol in ('jefe','operario') and 'servicios' = any(e.modulos);
$$;
revoke execute on function push_atrasadas() from anon, authenticated, public;
revoke execute on function push_destinos() from anon, authenticated, public;
grant  execute on function push_atrasadas() to service_role;
grant  execute on function push_destinos() to service_role;

notify pgrst, 'reload schema';
