-- =====================================================================
--  HORUS · Pruebas de permisos y de los arreglos de auditoría
--  Se ejecutan en GitHub Actions (.github/workflows/pruebas.yml) sobre un Postgres vacío:
--    pruebas_base.sql → schema.sql (dos veces) → este archivo.
--  Todo corre en una transacción que se deshace al final. Si una prueba falla, lanza un error.
--  NO se pega en Supabase.
-- =====================================================================
\set ON_ERROR_STOP on
begin;

-- ---------- Datos de prueba (sin sesión, como el SQL Editor) ----------
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'admin@prueba.cl'),
  ('00000000-0000-0000-0000-00000000000b', 'lafken@prueba.cl'),
  ('00000000-0000-0000-0000-00000000000c', 'omega@prueba.cl'),
  ('00000000-0000-0000-0000-00000000000d', 'cliente@prueba.cl');
insert into clientes (id, empresa_id, nombre) values
  ('00000000-0000-0000-0000-0000000000c1', 'omega',  'Cliente Omega'),
  ('00000000-0000-0000-0000-0000000000c2', 'omega',  'Otro cliente Omega'),
  ('00000000-0000-0000-0000-0000000000c3', 'lafken', 'Cliente Lafken');
update perfiles set rol = 'admin' where id = '00000000-0000-0000-0000-00000000000a';
update perfiles set rol = 'operario', empresa_id = 'lafken' where id = '00000000-0000-0000-0000-00000000000b';
update perfiles set rol = 'operario', empresa_id = 'omega'  where id = '00000000-0000-0000-0000-00000000000c';
update perfiles set rol = 'cliente', cliente_id = '00000000-0000-0000-0000-0000000000c1' where id = '00000000-0000-0000-0000-00000000000d';

insert into equipos (id, empresa_id, cliente_id, tipo_motor) values
  ('eqomega1', 'omega', '00000000-0000-0000-0000-0000000000c1', 'Bomba del cliente'),
  ('eqomega2', 'omega', '00000000-0000-0000-0000-0000000000c2', 'Bomba de otro cliente');
insert into productos (id, empresa_id, codigo, nombre, stock) values
  ('00000000-0000-0000-0000-0000000000f1', 'omega', 'P1', 'Rodamiento', 10);
insert into personal (id, empresa_id, nombre) values
  ('00000000-0000-0000-0000-0000000000e1', 'lafken', 'Ana'),
  ('00000000-0000-0000-0000-0000000000e2', 'lafken', 'Beto'),
  ('00000000-0000-0000-0000-0000000000e3', 'lafken', 'Carla');
insert into dispositivos (id, empresa_id, cliente_id, nombre) values
  ('disp-cliente', 'omega', '00000000-0000-0000-0000-0000000000c1', 'Sala del cliente'),
  ('disp-otro',    'omega', null,                                    'Sala sin cliente');
insert into dispositivo_claves (dispositivo_id, clave_hash) values
  ('disp-cliente', extensions.crypt('clave-de-prueba', extensions.gen_salt('bf'))),
  ('disp-otro',    extensions.crypt('clave-de-prueba', extensions.gen_salt('bf')));
insert into lecturas (dispositivo_id, temperatura) values ('disp-cliente', 20), ('disp-otro', 21);

-- ---------- Operario de Lafken: no ve nada de Omega ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000b', true);
set local role authenticated;
do $$ begin
  if exists (select 1 from equipos)   then raise exception 'FALLA: operario de Lafken ve equipos de Omega'; end if;
  if exists (select 1 from productos) then raise exception 'FALLA: operario de Lafken ve productos de Omega'; end if;
  if exists (select 1 from lecturas)  then raise exception 'FALLA: operario de Lafken ve lecturas de Omega'; end if;
  raise notice 'OK: operario de Lafken no ve datos de Omega';
end $$;
reset role;

-- ---------- Operario de Omega: no borra equipos ni cambia su rol ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', true);
set local role authenticated;
do $$ declare n int; begin
  delete from equipos where id = 'eqomega1';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FALLA: un operario pudo borrar un equipo'; end if;
  update perfiles set rol = 'admin' where id = auth.uid();
  if mi_rol() <> 'operario' then raise exception 'FALLA: un operario pudo cambiar su propio rol'; end if;
  raise notice 'OK: operario no borra equipos ni cambia su rol';
end $$;

-- Punto 4: el stock no se cambia directo, sí con movimientos
do $$ declare ok boolean := false; begin
  begin
    update productos set stock = 9999 where id = '00000000-0000-0000-0000-0000000000f1';
  exception when others then ok := sqlerrm like '%solo cambia con entradas y salidas%';
  end;
  if not ok then raise exception 'FALLA: se pudo cambiar el stock sin movimiento'; end if;
  insert into movimientos (producto_id, tipo, cantidad) values ('00000000-0000-0000-0000-0000000000f1', 'salida', 4);
  if (select stock from productos where id = '00000000-0000-0000-0000-0000000000f1') <> 6 then
    raise exception 'FALLA: una salida de 4 no dejó el stock en 6';
  end if;
  -- editar otros datos del producto sigue funcionando
  update productos set nombre = 'Rodamiento 6204' where id = '00000000-0000-0000-0000-0000000000f1';
  raise notice 'OK: stock solo con movimientos';
end $$;

-- Punto 10: el ID del equipo nuevo lo decide la base de datos
do $$ declare v text; begin
  insert into equipos (id, empresa_id, cliente_id) values ('elegido', 'omega', '00000000-0000-0000-0000-0000000000c2')
  returning id into v;
  if v = 'elegido' or length(v) <> 10 then raise exception 'FALLA: el ID del equipo se pudo elegir (%)', v; end if;
  raise notice 'OK: ID de equipo nuevo = % (10 caracteres)', v;
end $$;
reset role;

-- ---------- Cliente: solo sus equipos y su sala de bombas ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000d', true);
set local role authenticated;
do $$ begin
  if (select array_agg(x->>'id') from mis_equipos() x) is distinct from array['eqomega1'] then
    raise exception 'FALLA: mis_equipos() no devuelve solo el equipo del cliente';
  end if;
  if exists (select 1 from equipos) then raise exception 'FALLA: el cliente lee la tabla equipos completa'; end if;
  if (select array_agg(distinct dispositivo_id) from lecturas) is distinct from array['disp-cliente'] then
    raise exception 'FALLA: el cliente no ve solo las lecturas de su dispositivo';
  end if;
  raise notice 'OK: el cliente ve solo lo suyo';
end $$;
reset role;

-- Admin ve todas las lecturas
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', true);
set local role authenticated;
do $$ begin
  if (select count(distinct dispositivo_id) from lecturas) <> 2 then raise exception 'FALLA: el admin no ve todas las lecturas'; end if;
  raise notice 'OK: el admin ve todas las lecturas';
end $$;
reset role;

-- ---------- Punto 1: las lecturas del ESP32 no llenan el historial ----------
select set_config('request.jwt.claim.sub', '', true);
do $$ declare antes bigint := (select count(*) from auditoria); r jsonb; begin
  for i in 1..5 loop
    update dispositivos set ultima_lectura = now() - interval '1 minute' where id = 'disp-otro';  -- separa las llamadas
    r := registrar_lectura('disp-otro', 'clave-de-prueba', '{"temperatura": 22}');
    if not (r->>'ok')::boolean then raise exception 'FALLA: lectura % rechazada: %', i, r; end if;
  end loop;
  if (select count(*) from auditoria) <> antes then raise exception 'FALLA: las lecturas agregaron filas al historial'; end if;
  raise notice 'OK: 5 lecturas, 0 filas nuevas en el historial';
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', true);
set local role authenticated;
do $$ declare antes bigint; begin
  reset role;
  antes := (select count(*) from auditoria);
  set local role authenticated;
  update dispositivos set nombre = 'Sala renombrada' where id = 'disp-otro';
  reset role;
  if (select count(*) from auditoria) <> antes + 1 then raise exception 'FALLA: editar un dispositivo no quedó en el historial'; end if;
  raise notice 'OK: editar un dispositivo sí queda en el historial';
end $$;
reset role;

-- ---------- Punto 6: máximo una lectura cada 5 s ----------
select set_config('request.jwt.claim.sub', '', true);
set local role anon;
do $$ declare r1 jsonb; r2 jsonb; begin
  r1 := registrar_lectura('disp-cliente', 'clave-de-prueba', '{"temperatura": 23}');
  r2 := registrar_lectura('disp-cliente', 'clave-de-prueba', '{"temperatura": 23}');
  if not (r1->>'ok')::boolean then raise exception 'FALLA: la primera lectura fue rechazada: %', r1; end if;
  if r2 is distinct from '{"ok": false, "motivo": "muy_seguido"}'::jsonb then
    raise exception 'FALLA: la segunda lectura seguida no se rechazó: %', r2;
  end if;
  raise notice 'OK: la segunda lectura en menos de 5 s se rechaza';
end $$;
reset role;

-- ---------- Punto 8: srv_guardar guarda el servicio y su personal ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000b', true);
set local role authenticated;
do $$ declare v uuid; begin
  v := srv_guardar(null, '{"empresa_id":"lafken","cliente_id":"00000000-0000-0000-0000-0000000000c3","fecha":"2026-01-10",
                          "tipos":["Desratización"],"iv":"1234","visitas":2}',
                   array['00000000-0000-0000-0000-0000000000e1','00000000-0000-0000-0000-0000000000e2']::uuid[]);
  perform srv_guardar(v, '{"cliente_id":"00000000-0000-0000-0000-0000000000c3","fecha":"2026-01-11",
                          "tipos":["Desratización"],"iv":"12345","visitas":2}',
                      array['00000000-0000-0000-0000-0000000000e2','00000000-0000-0000-0000-0000000000e3']::uuid[]);
  if (select array_agg(personal_id order by personal_id) from servicio_personal where servicio_id = v)
     is distinct from array['00000000-0000-0000-0000-0000000000e2','00000000-0000-0000-0000-0000000000e3']::uuid[] then
    raise exception 'FALLA: srv_guardar no sincronizó el personal';
  end if;
  if (select iv from servicios where id = v) <> '12345' then raise exception 'FALLA: srv_guardar no actualizó el servicio'; end if;
  -- Un IV inválido no deja nada a medias
  begin
    perform srv_guardar(null, '{"empresa_id":"lafken","cliente_id":"00000000-0000-0000-0000-0000000000c3","fecha":"2026-01-12","iv":"12"}',
                        array['00000000-0000-0000-0000-0000000000e1']::uuid[]);
    raise exception 'FALLA: srv_guardar aceptó un IV inválido';
  exception when check_violation then null;
  end;
  -- Enviado desde el celular sin señal: con el mismo id, el reenvío no lo duplica
  for i in 1..2 loop
    if srv_guardar(null, '{"id":"00000000-0000-0000-0000-00000000f001","empresa_id":"lafken","cliente_id":"00000000-0000-0000-0000-0000000000c3",
                           "fecha":"2026-01-13","tipos":["Desratización"],"iv":"5555"}', array['00000000-0000-0000-0000-0000000000e1']::uuid[])
       <> '00000000-0000-0000-0000-00000000f001' then raise exception 'FALLA: srv_guardar no usó el id enviado'; end if;
  end loop;
  if (select count(*) from servicios where id = '00000000-0000-0000-0000-00000000f001') <> 1
     or (select count(*) from servicio_personal where servicio_id = '00000000-0000-0000-0000-00000000f001') <> 1 then
    raise exception 'FALLA: reenviar un servicio con el mismo id lo duplicó';
  end if;
  raise notice 'OK: srv_guardar';
end $$;

-- ---------- Punto 9: la foto de un servicio registrado no se borra (salvo admin) ----------
do $$ declare v uuid := (select id from servicios limit 1); n int; begin
  insert into storage.objects (bucket_id, name) values ('servicios', 'lafken/foto1.jpg'), ('servicios', 'lafken/foto2.jpg');
  update servicios set foto = 'lafken/foto1.jpg' where id = v;
  delete from storage.objects where bucket_id = 'servicios' and name = 'lafken/foto1.jpg';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FALLA: el operario borró la foto de un servicio registrado'; end if;
  -- Al reemplazarla, la anterior ya no está registrada y sí se puede borrar
  update servicios set foto = 'lafken/foto2.jpg' where id = v;
  delete from storage.objects where bucket_id = 'servicios' and name = 'lafken/foto1.jpg';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FALLA: no se pudo borrar la foto reemplazada'; end if;
  -- La foto de observaciones también queda protegida
  insert into storage.objects (bucket_id, name) values ('servicios', 'lafken/obs1.jpg');
  update servicios set foto_obs = 'lafken/obs1.jpg' where id = v;
  delete from storage.objects where bucket_id = 'servicios' and name = 'lafken/obs1.jpg';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FALLA: el operario borró la foto de observaciones de un servicio registrado'; end if;
  raise notice 'OK: fotos de servicios protegidas';
end $$;

-- ---------- Punto 5: clave_cambiada() solo toca la fila propia ----------
reset role;
update perfiles set debe_cambiar_clave = true
 where id in ('00000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-00000000000c');
set local role authenticated;
do $$ begin
  perform clave_cambiada();
  reset role;
  if (select debe_cambiar_clave from perfiles where id = '00000000-0000-0000-0000-00000000000b') then
    raise exception 'FALLA: clave_cambiada() no bajó la marca propia';
  end if;
  if not (select debe_cambiar_clave from perfiles where id = '00000000-0000-0000-0000-00000000000c') then
    raise exception 'FALLA: clave_cambiada() tocó la fila de otro usuario';
  end if;
  raise notice 'OK: clave_cambiada()';
end $$;
reset role;

-- ---------- Punto 7: ningún bucket acepta SVG ----------
do $$ begin
  if exists (select 1 from storage.buckets where allowed_mime_types is null
             or exists (select 1 from unnest(allowed_mime_types) t where t like '%*%' or t like '%svg%')) then
    raise exception 'FALLA: hay buckets que aceptan SVG o cualquier imagen';
  end if;
  raise notice 'OK: buckets con tipos exactos';
end $$;

-- ---------- Sanitización solo para supervisor y admin; SEAP descuenta estanques ----------
insert into sanitizaciones (id, empresa_id, cliente_id, lugar, estanques) values
  ('00000000-0000-0000-0000-0000000000a1', 'lafken', '00000000-0000-0000-0000-0000000000c3', 'Planta', 5);
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000b', true);
set local role authenticated;
do $$ declare ok boolean := false; begin
  if exists (select 1 from sanitizaciones) then raise exception 'FALLA: un operario ve las sanitizaciones'; end if;
  if exists (select 1 from sanitizaciones_coordinadas('lafken')) then raise exception 'FALLA: aparece una sanitización no coordinada'; end if;
  begin
    perform srv_guardar(null, '{"empresa_id":"lafken","cliente_id":"00000000-0000-0000-0000-0000000000c3","fecha":"2026-02-01",
                               "tipos":["SEAP"],"iv":"5555","sanitizacion_id":"00000000-0000-0000-0000-0000000000a1","estanques":1}',
                        array['00000000-0000-0000-0000-0000000000e1']::uuid[]);
  exception when others then ok := sqlerrm like 'SEAP:%';
  end;
  if not ok then raise exception 'FALLA: se registró un SEAP sin sanitización coordinada'; end if;
  raise notice 'OK: operario sin acceso a sanitización; SEAP rechazado sin coordinación';
end $$;
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', true);  -- el admin la coordina
update sanitizaciones set estado = 'Coordinado' where id = '00000000-0000-0000-0000-0000000000a1';
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000b', true);
set local role authenticated;
do $$ declare v uuid; ok boolean := false;
  pend int; datos jsonb := '{"empresa_id":"lafken","cliente_id":"00000000-0000-0000-0000-0000000000c3","fecha":"2026-02-01",
                             "tipos":["SEAP"],"iv":"5555","sanitizacion_id":"00000000-0000-0000-0000-0000000000a1"}';
begin
  if (select pendientes from sanitizaciones_coordinadas('lafken')) <> 5 then raise exception 'FALLA: no aparece la sanitización coordinada con 5 pendientes'; end if;
  if exists (select 1 from sanitizaciones_coordinadas('omega')) then raise exception 'FALLA: sanitizaciones_coordinadas() muestra otra empresa'; end if;
  v := srv_guardar(null, datos || '{"estanques":2}', array['00000000-0000-0000-0000-0000000000e1']::uuid[]);
  pend := (select pendientes from sanitizaciones_coordinadas('lafken'));
  if pend <> 3 then raise exception 'FALLA: SEAP de 2 estanques dejó % pendientes (esperado 3)', pend; end if;
  perform srv_guardar(v, datos || '{"estanques":4}', array['00000000-0000-0000-0000-0000000000e1']::uuid[]);
  pend := (select pendientes from sanitizaciones_coordinadas('lafken'));
  if pend <> 1 then raise exception 'FALLA: editar el SEAP a 4 estanques dejó % pendientes (esperado 1)', pend; end if;
  begin
    perform srv_guardar(null, datos || '{"estanques":2}', array['00000000-0000-0000-0000-0000000000e1']::uuid[]);
  exception when others then ok := sqlerrm like 'SEAP:%';
  end;
  if not ok then raise exception 'FALLA: un SEAP descontó más estanques de los pendientes'; end if;
  reset role;
  delete from servicios where id = v;  -- como admin
  pend := (select coalesce(estanques_pendientes, -1) from sanitizaciones where id = '00000000-0000-0000-0000-0000000000a1');
  if pend <> 5 then raise exception 'FALLA: borrar el SEAP dejó % pendientes (esperado 5)', pend; end if;
  raise notice 'OK: SEAP descuenta, corrige y devuelve estanques';
end $$;
reset role;

-- ---------- Subir facturas: cliente nuevo, factura nueva, factura repetida; solo admin ----------
insert into rut_clientes (rut, nombre, facturas) values ('71.551.500-8', 'UNIVERSIDAD SANTO TOMAS', array['F1.pdf (07 de Abril del 2019, $404.600)']);
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000b', true);
set local role authenticated;
do $$ declare ok boolean := false; begin
  begin perform agregar_facturas('[{"rut":"1-9","nombre":"X","factura":"Z.pdf (01 de Enero del 2024, $1)"}]');
  exception when others then ok := true; end;
  if not ok then raise exception 'FALLA: un operario pudo subir facturas'; end if;
  raise notice 'OK: solo el admin sube facturas';
end $$;
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', true);
set local role authenticated;
do $$ declare r jsonb; begin
  r := agregar_facturas('[
    {"rut":"71.551.500-8","nombre":"UNIVERSIDAD SANTO TOMAS","factura":"F2.pdf (08 de Abril del 2019, $10.000)"},
    {"rut":"71.551.500-8","nombre":"UNIVERSIDAD SANTO TOMAS","factura":"F1.pdf (07 de Abril del 2019, $404.600)"},
    {"rut":"76.000.000-0","nombre":"CLIENTE NUEVO","direccion":"CALLE 1","comuna":"PUERTO MONTT","ciudad":"PUERTO MONTT","factura":"F3.pdf (09 de Abril del 2019, $5.000)"}]');
  if r <> '{"nuevos": 1, "agregadas": 2, "repetidas": 1}'::jsonb then raise exception 'FALLA: agregar_facturas devolvió %', r; end if;
  if (select n_facturas from rut_clientes where rut = '71.551.500-8') <> 2 then raise exception 'FALLA: la factura no se sumó al cliente'; end if;
  if (select comuna from rut_clientes where rut = '76.000.000-0') <> 'PUERTO MONTT' then raise exception 'FALLA: el cliente nuevo no quedó con sus datos'; end if;
  if not exists (select 1 from recordatorios where clave = 'facturas' and hecho_en > now() - interval '1 minute') then
    raise exception 'FALLA: subir facturas no reinició el recordatorio'; end if;
  raise notice 'OK: subir facturas suma, crea y no repite';
end $$;
reset role;
-- Editar a mano en RUT Clientes (lápiz): el admin sí, el operario no
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000b', true);
set local role authenticated;
update rut_clientes set nombre = 'HACKEADO' where rut = '76.000.000-0';
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', true);
set local role authenticated;
update rut_clientes set nombre = 'CLIENTE CORREGIDO', rut = '76.000.001-9', telefono = '+56 9 1234 5678'
 where rut = '76.000.000-0';
do $$ begin
  if exists (select 1 from rut_clientes where nombre = 'HACKEADO') then raise exception 'FALLA: un operario editó RUT Clientes'; end if;
  if not exists (select 1 from rut_clientes where rut = '76.000.001-9' and nombre = 'CLIENTE CORREGIDO' and telefono = '+56 9 1234 5678') then
    raise exception 'FALLA: el admin no pudo editar nombre, RUT y teléfono en RUT Clientes'; end if;
  raise notice 'OK: solo el admin edita RUT Clientes';
end $$;
reset role;
-- Recordatorio de facturas: el operario no lo ve ni lo reinicia
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000b', true);
set local role authenticated;
do $$ declare ok boolean := false; begin
  if exists (select 1 from recordatorios) then raise exception 'FALLA: un operario ve los recordatorios'; end if;
  begin perform recordatorio_hecho('facturas'); exception when others then ok := true; end;
  if not ok then raise exception 'FALLA: un operario reinició el recordatorio de facturas'; end if;
  raise notice 'OK: recordatorio de facturas solo para el admin';
end $$;
reset role;

-- ---------- Clientes desde RUT Clientes ----------
insert into rut_clientes (rut, nombre, comuna) values ('96.870.780-9', 'ACCOR HOTELS CHILE S A', 'LAS CONDES');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000b', true);  -- operario de Lafken
set local role authenticated;
do $$ declare v uuid; w uuid; begin
  if not exists (select 1 from buscar_clientes('lafken', 'a') where nombre = 'ACCOR HOTELS CHILE S A' and id is null) then
    raise exception 'FALLA: buscar "a" no encuentra ACCOR en RUT Clientes';
  end if;
  if not exists (select 1 from buscar_clientes('lafken', '96870') where nombre = 'ACCOR HOTELS CHILE S A') then
    raise exception 'FALLA: buscar por RUT sin puntos no encuentra ACCOR';
  end if;
  if exists (select 1 from buscar_clientes('omega', 'a')) then raise exception 'FALLA: un operario de Lafken busca en Omega'; end if;
  v := cliente_desde_rut('lafken', '96.870.780-9');
  w := cliente_desde_rut('lafken', '96.870.780-9');
  if v is distinct from w then raise exception 'FALLA: elegir dos veces el mismo RUT creó dos clientes'; end if;
  if (select rut from clientes where id = v) <> '96.870.780-9' then raise exception 'FALLA: el cliente creado no tiene su RUT'; end if;
  if (select count(*) from buscar_clientes('lafken', 'accor')) <> 1 or (select id from buscar_clientes('lafken', 'accor')) <> v then
    raise exception 'FALLA: ACCOR aparece repetido después de crearlo';
  end if;
  begin perform cliente_desde_rut('omega', '96.870.780-9'); raise exception 'FALLA: creó un cliente en otra empresa';
  exception when insufficient_privilege then null; end;
  raise notice 'OK: clientes desde RUT Clientes';
end $$;
reset role;

-- ---------- CSI y calendario de visitas ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000b', true);  -- operario de Lafken
set local role authenticated;
do $$ declare ok boolean := false; begin
  begin
    perform srv_guardar(null, '{"empresa_id":"lafken","cliente_id":"00000000-0000-0000-0000-0000000000c3","fecha":"2026-03-01",
      "tipos":["Desratización"],"iv":"7777","visitas":2,"visita":1,"csi":"12345"}', array['00000000-0000-0000-0000-0000000000e1']::uuid[]);
  exception when check_violation then ok := true; end;
  if not ok then raise exception 'FALLA: se guardó un CSI en una visita que no es la última'; end if;
  perform srv_guardar(null, '{"empresa_id":"lafken","cliente_id":"00000000-0000-0000-0000-0000000000c3","fecha":"2026-03-01",
    "tipos":["Desratización"],"iv":"7777","visitas":1,"csi":"12345"}', array['00000000-0000-0000-0000-0000000000e1']::uuid[]);
  ok := false;
  begin insert into planes_visita (empresa_id, cliente_id, tipo, cada) values ('lafken', '00000000-0000-0000-0000-0000000000c3', 'Desratización', 2);
  exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'FALLA: un operario creó un plan de visitas'; end if;
  raise notice 'OK: CSI solo en la última visita; el operario no crea planes';
end $$;
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', true);  -- admin
set local role authenticated;
do $$ declare p date; begin
  insert into planes_visita (empresa_id, cliente_id, tipo, cada, inicio)
  values ('lafken', '00000000-0000-0000-0000-0000000000c3', 'Desratización', 2, '2026-01-01'),
         ('lafken', '00000000-0000-0000-0000-0000000000c3', 'Desinsectación', 3, '2026-07-01');
  p := (select proxima from proximas_visitas('lafken') where tipo = 'Desratización');
  if p <> '2026-05-01' then raise exception 'FALLA: próxima desratización % (esperado 2026-05-01: último servicio 1-mar + 2 meses)', p; end if;
  p := (select proxima from proximas_visitas('lafken') where tipo = 'Desinsectación');
  if p <> '2026-07-01' then raise exception 'FALLA: sin servicios previos la próxima debe ser el inicio, fue %', p; end if;
  insert into planes_visita (empresa_id, cliente_id, tipo, cada, unidad, inicio)
  values ('lafken', '00000000-0000-0000-0000-0000000000c3', 'Desinfección', 15, 'dias', '2026-01-01');
  insert into servicios (empresa_id, cliente_id, fecha, tipos) values ('lafken', '00000000-0000-0000-0000-0000000000c3', '2026-02-20', '{Desinfección}');
  p := (select proxima from proximas_visitas('lafken') where tipo = 'Desinfección');
  if p <> '2026-03-06' then raise exception 'FALLA: cada 15 días desde 20-feb cae sábado 7-mar: debió dar el viernes 2026-03-06, dio %', p; end if;
  raise notice 'OK: calendario calcula la próxima visita (meses y días)';
end $$;
reset role;

-- ---------- Clientes nuevos: con RUT válido o sin RUT (urgente) ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000b', true);  -- operario de Lafken
set local role authenticated;
do $$ declare a uuid; b uuid; ok boolean := false; begin
  begin perform crear_cliente('lafken', 'Casa particular don Ernesto López', '1.111.111-1');
  exception when others then ok := sqlerrm like '%no es válido%'; end;
  if not ok then raise exception 'FALLA: aceptó un RUT inválido'; end if;
  a := crear_cliente('lafken', 'Casa particular don Ernesto López', '111111111');
  if (select rut from clientes where id = a) <> '11.111.111-1' then raise exception 'FALLA: el RUT no quedó con formato'; end if;
  b := crear_cliente('lafken', 'Casa sin RUT', null);
  if not (select sin_rut from clientes where id = b) then raise exception 'FALLA: el cliente sin RUT no quedó urgente'; end if;
  if (select count(*) from clientes_sin_rut('lafken')) <> 1 then raise exception 'FALLA: clientes_sin_rut no lo lista'; end if;
  if crear_cliente('lafken', 'casa sin rut', null) <> b then raise exception 'FALLA: creó un cliente repetido por nombre'; end if;
  perform completar_rut(b, '22.222.222-2');
  if (select sin_rut from clientes where id = b) or exists (select 1 from clientes_sin_rut('lafken')) then
    raise exception 'FALLA: completar el RUT no lo sacó de urgentes';
  end if;
  -- Varios clientes con el mismo RUT (ej. Jumbo y Santa Isabel facturan con el RUT de Cencosud)
  b := crear_cliente('lafken', 'Otro local del mismo dueño', '11.111.111-1');
  if b = a then raise exception 'FALLA: un cliente con otro nombre y el mismo RUT devolvió el cliente existente'; end if;
  if (select rut from clientes where id = b) <> '11.111.111-1' then raise exception 'FALLA: el segundo cliente no quedó con el RUT'; end if;
  if crear_cliente('lafken', 'otro local del mismo dueño', '11.111.111-1') <> b then raise exception 'FALLA: creó repetido el mismo nombre'; end if;
  ok := false;
  begin perform crear_cliente('omega', 'Otro', null); exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'FALLA: creó un cliente en otra empresa'; end if;
  raise notice 'OK: clientes nuevos con RUT válido o urgentes sin RUT';
end $$;
reset role;

-- ---------- Ficha pública (QR): sin sesión solo se ven los datos limitados ----------
select set_config('request.jwt.claim.sub', '', true);
set local role anon;
do $$ declare f jsonb := ficha_publica('eqomega1'); begin
  if f is null then raise exception 'FALLA: la ficha pública no devolvió el equipo'; end if;
  if (select array_agg(k order by k) from jsonb_object_keys(f) k) is distinct from
     array['actualizado_en','cliente','creado_en','empresa','estado','id','tipo_mantenimiento','tipo_motor','tipo_voltaje'] then
    raise exception 'FALLA: la ficha pública muestra otros campos: %', f;
  end if;
  if exists (select 1 from equipos) then raise exception 'FALLA: sin sesión se lee la tabla equipos (mediciones, componentes)'; end if;
  raise notice 'OK: la ficha pública solo muestra los datos limitados';
end $$;
reset role;
-- El cliente tampoco ve mediciones ni componentes: solo los mismos datos limitados
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000d', true);
set local role authenticated;
do $$ declare f jsonb := (select x from mis_equipos() x limit 1); begin
  if (select array_agg(k order by k) from jsonb_object_keys(f) k) is distinct from
     array['actualizado_en','cliente','creado_en','empresa','estado','id','tipo_mantenimiento','tipo_motor','tipo_voltaje'] then
    raise exception 'FALLA: mis_equipos() muestra otros campos al cliente: %', f;
  end if;
  if exists (select 1 from equipos) then raise exception 'FALLA: el cliente lee la tabla equipos (mediciones, componentes)'; end if;
  raise notice 'OK: el cliente no ve mediciones ni componentes';
end $$;
reset role;
-- Fotos y videos: el cliente ve los de SUS equipos; sin sesión, ninguno
insert into fotos_equipo (equipo_id, ruta) values ('eqomega1', 'omega/eqomega1/f1.jpg'), ('eqomega2', 'omega/eqomega2/f2.jpg');
insert into storage.objects (bucket_id, name) values ('equipos', 'omega/eqomega1/f1.jpg'), ('equipos', 'omega/eqomega2/f2.jpg');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000d', true);
set local role authenticated;
do $$ begin
  if (select array_agg(ruta) from fotos_equipo) is distinct from array['omega/eqomega1/f1.jpg'] then
    raise exception 'FALLA: el cliente no ve solo las fotos de su equipo';
  end if;
  if (select array_agg(name) from storage.objects where bucket_id = 'equipos') is distinct from array['omega/eqomega1/f1.jpg'] then
    raise exception 'FALLA: el cliente no puede abrir solo los archivos de su equipo';
  end if;
  raise notice 'OK: el cliente ve las fotos de sus equipos';
end $$;
reset role;
select set_config('request.jwt.claim.sub', '', true);
set local role anon;
do $$ begin
  if exists (select 1 from fotos_equipo) or exists (select 1 from storage.objects where bucket_id = 'equipos') then
    raise exception 'FALLA: sin sesión se ven fotos de equipos';
  end if;
  raise notice 'OK: sin sesión no se ven fotos ni videos';
end $$;
reset role;

-- ---------- Órdenes de trabajo: el estado solo cambia con ot_iniciar / ot_terminar / ot_verificar ----------
-- El operario de Omega pasa a ser personal asignado; el usuario de Lafken pasa a jefe de Omega
update perfiles set rol = 'jefe', empresa_id = 'omega' where id = '00000000-0000-0000-0000-00000000000b';
insert into personal (id, empresa_id, nombre, usuario_id) values
  ('00000000-0000-0000-0000-0000000000e9', 'omega', 'Operario Omega', '00000000-0000-0000-0000-00000000000c');

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000b', true);
set local role authenticated;
do $$ declare v uuid; begin
  insert into ordenes_trabajo (id, empresa_id, titulo, estado)
  values ('00000000-0000-0000-0000-0000000000a1', 'omega', 'Cambiar tablero', 'Verificada') returning id into v;
  if (select estado from ordenes_trabajo where id = v) <> 'Asignada' then raise exception 'FALLA: la orden nueva no partió en Asignada'; end if;
  insert into orden_personal (orden_id, personal_id) values (v, '00000000-0000-0000-0000-0000000000e9');
end $$;
reset role;

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', true);
set local role authenticated;
do $$ declare v uuid := '00000000-0000-0000-0000-0000000000a1'; n int; ok boolean := false; begin
  update ordenes_trabajo set estado = 'Verificada' where id = v;   -- el operario no es jefe: la política no lo deja
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FALLA: el operario cambió el estado con un update directo'; end if;
  perform ot_iniciar(v);
  perform ot_terminar(v, 'Tablero cambiado');
  begin perform ot_verificar(v, true); exception when others then ok := sqlerrm like '%Solo el jefe%'; end;
  if not ok then raise exception 'FALLA: el operario verificó su propia orden'; end if;
  if (select estado from ordenes_trabajo where id = v) <> 'Terminada' then raise exception 'FALLA: la orden no quedó Terminada'; end if;
end $$;
reset role;

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000b', true);
set local role authenticated;
do $$ declare v uuid := '00000000-0000-0000-0000-0000000000a1'; ok boolean := false; begin
  begin update ordenes_trabajo set estado = 'Verificada' where id = v;
  exception when others then ok := sqlerrm like '%se cambia con los botones%'; end;
  if not ok then raise exception 'FALLA: el jefe cambió el estado sin ot_verificar'; end if;
  perform ot_verificar(v, false, 'Falta la foto');
  if (select (estado, devoluciones) from ordenes_trabajo where id = v) is distinct from ('En curso'::text, 1) then
    raise exception 'FALLA: devolver la orden no la dejó En curso';
  end if;
  raise notice 'OK: órdenes de trabajo solo avanzan con sus funciones y solo el jefe verifica';
end $$;
reset role;

-- ---------- Fotos de perfil del personal ----------
-- c (operario de Omega) está en Personal (e9) y tiene foto; b ahora es jefe de Omega; d es un cliente
update perfiles set foto = '00000000-0000-0000-0000-00000000000c/yo.jpg' where id = '00000000-0000-0000-0000-00000000000c';
insert into storage.objects (bucket_id, name, owner_id) values ('avatares', '00000000-0000-0000-0000-00000000000c/yo.jpg', '00000000-0000-0000-0000-00000000000c');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000b', true);
set local role authenticated;
do $$ begin
  if (select count(*) from fotos_personal('omega')) <> 1 then raise exception 'FALLA: fotos_personal no da la foto del compañero'; end if;
  if exists (select 1 from fotos_personal('lafken')) then raise exception 'FALLA: fotos_personal muestra otra empresa'; end if;
  if not exists (select 1 from storage.objects where bucket_id = 'avatares') then raise exception 'FALLA: no ve la foto de un compañero'; end if;
  raise notice 'OK: fotos del personal';
end $$;
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000d', true);  -- cliente
set local role authenticated;
do $$ begin
  if exists (select 1 from storage.objects where bucket_id = 'avatares') then raise exception 'FALLA: un cliente ve fotos del personal'; end if;
  raise notice 'OK: las fotos de perfil no las ven los clientes';
end $$;
reset role;

-- ---------- Servicios: día hábil, próxima visita, pegajosas, observaciones internas, audios y videos ----------
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000001a', 'supervisor@prueba.cl'),
  ('00000000-0000-0000-0000-00000000001b', 'operario.lafken@prueba.cl');
update perfiles set rol = 'jefe', empresa_id = 'lafken' where id = '00000000-0000-0000-0000-00000000001a';
update perfiles set rol = 'operario', empresa_id = 'lafken' where id = '00000000-0000-0000-0000-00000000001b';
do $$ begin
  if dia_habil('2026-03-07') <> '2026-03-06' or dia_habil('2026-03-08') <> '2026-03-09' or dia_habil('2026-03-04') <> '2026-03-04' then
    raise exception 'FALLA: dia_habil no pasa el sábado al viernes y el domingo al lunes';
  end if;
  raise notice 'OK: día hábil';
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000001b', true);
set local role authenticated;
do $$ declare v uuid; v2 uuid; t bigint; ok boolean := false; begin
  v := srv_guardar(null, '{"empresa_id":"lafken","cliente_id":"00000000-0000-0000-0000-0000000000c3","fecha":"2026-04-01",
                          "tipos":["Desinfección"],"iv":"7777","visitas":2,"pegajosas_agregadas":20,
                          "proxima_fecha":"2026-04-11","observaciones":"nota interna"}',
                   array['00000000-0000-0000-0000-0000000000e1']::uuid[]);
  if (select proxima_fecha from servicios where id = v) <> '2026-04-10' then
    raise exception 'FALLA: la próxima visita en sábado no pasó al viernes'; end if;
  if (select proxima from visitas_siguientes('lafken') where servicio_id = v and visita = 2) is distinct from '2026-04-10' then
    raise exception 'FALLA: la segunda visita no aparece en visitas_siguientes'; end if;
  v2 := srv_guardar(null, '{"empresa_id":"lafken","cliente_id":"00000000-0000-0000-0000-0000000000c3","fecha":"2026-04-10",
                           "tipos":["Desinfección"],"iv":"7778","visita":2,"visitas":2,"csi":"12345",
                           "pegajosas_agregadas":5,"pegajosas_quitadas":10,"proxima_fecha":"2026-05-01"}'::jsonb
                          || jsonb_build_object('serie_id', v),
                    array['00000000-0000-0000-0000-0000000000e1']::uuid[]);
  if exists (select 1 from visitas_siguientes('lafken') where servicio_id = v) then
    raise exception 'FALLA: la visita ya registrada sigue como pendiente'; end if;
  if (select proxima_fecha from servicios where id = v2) is not null then
    raise exception 'FALLA: la última visita guardó una próxima visita'; end if;
  t := (select total from pegajosas_por_cliente('lafken') where cliente_id = '00000000-0000-0000-0000-0000000000c3');
  if t <> 15 then raise exception 'FALLA: pegajosas del cliente % (esperado 20 + 5 - 10 = 15)', t; end if;
  -- Audios y videos: solo en la carpeta de su servicio
  insert into servicio_archivos (servicio_id, ruta, tipo) values (v, 'lafken/' || v || '/a.webm', 'audio');
  begin
    insert into servicio_archivos (servicio_id, ruta, tipo) values (v, 'lafken/otra-carpeta/b.webm', 'audio');
  exception when others then ok := true;
  end;
  if not ok then raise exception 'FALLA: se registró un audio fuera de la carpeta del servicio'; end if;
  if not ruta_registrada('lafken/' || v || '/a.webm') then raise exception 'FALLA: el audio no queda protegido'; end if;
  raise notice 'OK: próxima visita en día hábil, pegajosas por cliente y audios del servicio';
end $$;
reset role;
-- Otra empresa no registra archivos en servicios de Lafken
select set_config('horus.prueba_srv', (select id::text from servicios where iv = '7777' and pegajosas_agregadas = 20), true);
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', true);  -- operario de Omega
set local role authenticated;
do $$ declare ok boolean := false; v uuid := current_setting('horus.prueba_srv')::uuid; begin
  begin
    insert into servicio_archivos (servicio_id, ruta, tipo) values (v, 'lafken/' || v || '/c.mp4', 'video');
  exception when others then ok := true;
  end;
  if not ok then raise exception 'FALLA: un operario de Omega agregó un video a un servicio de Lafken'; end if;
  raise notice 'OK: los archivos de un servicio solo los agrega su empresa';
end $$;
reset role;
-- El cliente no ve las observaciones internas
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', true);
insert into servicios (empresa_id, cliente_id, fecha, tipos, observaciones)
values ('omega', '00000000-0000-0000-0000-0000000000c1', '2026-04-02', '{Mantención}', 'solo para el personal');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000d', true);  -- cliente
set local role authenticated;
do $$ begin
  if not exists (select 1 from mis_servicios()) then raise exception 'FALLA: el cliente no ve su servicio'; end if;
  if exists (select 1 from mis_servicios() where observaciones is not null) then
    raise exception 'FALLA: el cliente ve las observaciones internas'; end if;
  raise notice 'OK: el cliente no ve las observaciones internas';
end $$;
reset role;

-- ---------- Sanitización: CSI para finalizar y fotos de medidas, antes y después ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000001a', true);  -- supervisor de Lafken
set local role authenticated;
do $$ declare sid uuid := '00000000-0000-0000-0000-0000000000a2'; ok boolean := false; begin
  insert into sanitizaciones (id, empresa_id, cliente_id, lugar, estanques, medidas)
  values (sid, 'lafken', '00000000-0000-0000-0000-0000000000c3', 'Bodega', 2, '3 x 2 x 1,5 m');
  insert into sanitizacion_fotos (sanitizacion_id, ruta, etapa) values (sid, 'lafken/san/' || sid || '/m.jpg', 'medidas');
  begin
    insert into sanitizacion_fotos (sanitizacion_id, ruta, etapa) values (sid, 'lafken/san/' || sid || '/a.jpg', 'antes');
  exception when others then ok := true;
  end;
  if not ok then raise exception 'FALLA: se subió una foto de antes sin estar coordinada'; end if;
  update sanitizaciones set estado = 'Coordinado' where sanitizaciones.id = sid;
  insert into sanitizacion_fotos (sanitizacion_id, ruta, etapa) values (sid, 'lafken/san/' || sid || '/a.jpg', 'antes');
  ok := false;
  begin
    update sanitizaciones set estado = 'Finalizado' where sanitizaciones.id = sid;
  exception when others then ok := sqlerrm like 'Para finalizar escribe el CSI%';
  end;
  if not ok then raise exception 'FALLA: se finalizó una sanitización sin CSI'; end if;
  update sanitizaciones set estado = 'Finalizado', csi = '54321' where sanitizaciones.id = sid;
  insert into sanitizacion_fotos (sanitizacion_id, ruta, etapa) values (sid, 'lafken/san/' || sid || '/d.jpg', 'despues');
  if (select count(*) from sanitizacion_fotos where sanitizacion_id = sid) <> 3 then
    raise exception 'FALLA: no quedaron las 3 fotos de la sanitización'; end if;
  raise notice 'OK: sanitización finaliza con CSI y guarda fotos de medidas, antes y después';
end $$;
reset role;
insert into storage.buckets (id, name) values ('servicios', 'servicios') on conflict (id) do nothing;
insert into storage.objects (bucket_id, name) values ('servicios', 'lafken/san/00000000-0000-0000-0000-0000000000a2/m.jpg');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000001b', true);  -- operario de Lafken
set local role authenticated;
do $$ declare ok boolean := false; begin
  if exists (select 1 from sanitizacion_fotos) then raise exception 'FALLA: un operario ve las fotos de sanitización'; end if;
  if exists (select 1 from storage.objects where name like 'lafken/san/%') then
    raise exception 'FALLA: un operario ve los archivos de sanitización en el bucket'; end if;
  begin
    insert into sanitizacion_fotos (sanitizacion_id, ruta, etapa)
    values ('00000000-0000-0000-0000-0000000000a2', 'lafken/san/00000000-0000-0000-0000-0000000000a2/x.jpg', 'medidas');
  exception when others then ok := true;
  end;
  if not ok then raise exception 'FALLA: un operario subió una foto de sanitización'; end if;
  raise notice 'OK: las fotos de sanitización son solo del supervisor y el admin';
end $$;
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000001a', true);  -- supervisor
set local role authenticated;
do $$ begin
  if not exists (select 1 from storage.objects where name like 'lafken/san/%') then
    raise exception 'FALLA: el supervisor no ve los archivos de sanitización'; end if;
  raise notice 'OK: el supervisor ve los archivos de sanitización';
end $$;
reset role;

-- ---------- Contacto del personal: solo el admin ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', true);  -- admin
set local role authenticated;
insert into personal_contacto (personal_id, telefono, correo, rut, direccion)
values ('00000000-0000-0000-0000-0000000000e1', '+56 9 1234 5678', 'ana@ejemplo.cl', '12.345.678-5', 'Calle 123, Puerto Montt');
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000001a', true);  -- jefe de Lafken
set local role authenticated;
do $$ declare ok boolean := false; begin
  if exists (select 1 from personal_contacto) then raise exception 'FALLA: un jefe ve el contacto del personal'; end if;
  begin
    insert into personal_contacto (personal_id, telefono) values ('00000000-0000-0000-0000-0000000000e2', '123');
  exception when others then ok := true;
  end;
  if not ok then raise exception 'FALLA: un jefe guardó contacto del personal'; end if;
  raise notice 'OK: el contacto del personal es solo del admin';
end $$;
reset role;
do $$ declare ok boolean := false; begin
  begin
    insert into personal_contacto (personal_id, correo) values ('00000000-0000-0000-0000-0000000000e3', 'no-es-correo');
  exception when check_violation then ok := true;
  end;
  if not ok then raise exception 'FALLA: se guardó un correo inválido'; end if;
  ok := false;
  begin
    insert into personal_contacto (personal_id, rut) values ('00000000-0000-0000-0000-0000000000e3', '12.345.678-9');
  exception when check_violation then ok := true;
  end;
  if not ok then raise exception 'FALLA: se guardó un RUT inválido en el contacto del personal'; end if;
  raise notice 'OK: el correo y el RUT del personal se validan';
end $$;

-- ---------- Cola de impresión: el staff encola solo en su empresa; solo el PC del taller la retira ----------
insert into impresora_claves values (encode(extensions.digest('clave-taller', 'sha256'), 'hex'));
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000001a', true);  -- jefe de Lafken
set local role authenticated;
do $$ declare ok boolean := false; begin
  begin
    insert into cola_impresion (empresa_id, datos) values ('omega', '{"qr": "x"}');
  exception when others then ok := true;
  end;
  if not ok then raise exception 'FALLA: un jefe de Lafken encoló una etiqueta de Omega'; end if;
  raise notice 'OK: no se encola en otra empresa';
end $$;
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', true);  -- operario de Omega
set local role authenticated;
insert into cola_impresion (empresa_id, datos) values ('omega', '{"qr": "https://x/#/e/eqomega1"}');
reset role;
insert into cola_impresion (empresa_id, datos, creado_en) values ('omega', '{"qr": "viejo"}', now() - interval '5 minutes');
select set_config('request.jwt.claim.sub', '', true);
set local role anon;
do $$ declare ok boolean := false; r jsonb[]; begin
  begin
    perform tomar_impresiones('otra-clave');
  exception when others then ok := true;
  end;
  if not ok then raise exception 'FALLA: se retiró la cola con una clave inválida'; end if;
  r := array(select tomar_impresiones('clave-taller'));
  if r is distinct from array['{"qr": "https://x/#/e/eqomega1"}'::jsonb] then
    raise exception 'FALLA: tomar_impresiones devolvió %', r;
  end if;
  if cardinality(array(select tomar_impresiones('clave-taller'))) <> 0 then raise exception 'FALLA: la cola no quedó vacía'; end if;
  raise notice 'OK: el PC del taller retira solo las etiquetas recientes, una vez';
end $$;
reset role;

-- ---------- Ubicación del servicio: la registra quien lo crea, en el momento; solo la ve el admin ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000001b', true);  -- operario de Lafken
set local role authenticated;
do $$ declare v uuid; ok boolean := false; begin
  v := srv_guardar(null, '{"empresa_id":"lafken","cliente_id":"00000000-0000-0000-0000-0000000000c3","fecha":"2026-06-01",
                          "tipos":["Desinfección"],"iv":"9001","csi":"11111"}', array['00000000-0000-0000-0000-0000000000e1']::uuid[]);
  insert into servicio_ubicacion (servicio_id, lat, lng, precision_m) values (v, -41.47, -72.94, 12);
  if exists (select 1 from servicio_ubicacion) then raise exception 'FALLA: un operario ve las ubicaciones'; end if;
  begin
    insert into servicio_ubicacion (servicio_id, lat, lng, registrado_en) values (v, 0, 0, now() - interval '1 day');
  exception when others then ok := true;
  end;
  if not ok then raise exception 'FALLA: se cambió la ubicación o su hora'; end if;
  raise notice 'OK: el operario registra la ubicación y no la ve';
end $$;
reset role;
insert into servicios (id, empresa_id, cliente_id, fecha, tipos, creado_en)
values ('00000000-0000-0000-0000-0000000005e1', 'lafken', '00000000-0000-0000-0000-0000000000c3', '2026-06-02', '{Desinfección}', now() - interval '1 hour');
set local role authenticated;
do $$ declare ok boolean := false; begin
  begin
    insert into servicio_ubicacion (servicio_id, error) values ('00000000-0000-0000-0000-0000000005e1', 'tarde');
  exception when others then ok := true;
  end;
  if not ok then raise exception 'FALLA: se registró la ubicación de un servicio creado hace 1 hora'; end if;
  raise notice 'OK: la ubicación solo se registra al crear el servicio';
end $$;
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', true);  -- admin
set local role authenticated;
do $$ begin
  if (select registrado_por from servicio_ubicacion where lat = -41.47) is distinct from '00000000-0000-0000-0000-00000000001b' then
    raise exception 'FALLA: el admin no ve la ubicación con su autor';
  end if;
  raise notice 'OK: el admin ve la ubicación';
end $$;
reset role;

-- ---------- Comentarios del equipo: admin y jefe escriben; todo el personal de Omega lee ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', true);  -- operario de Omega
set local role authenticated;
do $$ declare ok boolean := false; begin
  begin
    insert into equipo_comentarios (equipo_id, texto) values ('eqomega1', 'no debería');
  exception when others then ok := true;
  end;
  if not ok then raise exception 'FALLA: un operario escribió un comentario'; end if;
end $$;
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000b', true);  -- jefe de Omega
set local role authenticated;
insert into equipo_comentarios (equipo_id, texto, autor, autor_nombre)
values ('eqomega1', 'Revisar rodamiento', '00000000-0000-0000-0000-00000000000a', 'Otro');
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', true);  -- operario de Omega
set local role authenticated;
do $$ declare n int; begin
  if (select autor from equipo_comentarios where texto = 'Revisar rodamiento') is distinct from '00000000-0000-0000-0000-00000000000b' then
    raise exception 'FALLA: el autor del comentario se pudo falsificar o el operario no lo ve';
  end if;
  delete from equipo_comentarios where texto = 'Revisar rodamiento';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FALLA: un operario borró un comentario ajeno'; end if;
  raise notice 'OK: comentarios del equipo';
end $$;
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000001b', true);  -- operario de Lafken
set local role authenticated;
do $$ begin
  if exists (select 1 from equipo_comentarios) then raise exception 'FALLA: Lafken ve comentarios de equipos de Omega'; end if;
  raise notice 'OK: otra empresa no ve los comentarios';
end $$;
reset role;


-- ---------- Solicitudes de eliminación ----------
select set_config('request.jwt.claim.sub', '', true);  -- sin sesión: se respetan los ID de prueba
insert into equipos (id, empresa_id, cliente_id, tipo_motor) values
  ('eqsol1', 'omega', '00000000-0000-0000-0000-0000000000c1', 'Bomba a borrar'),
  ('eqsol2', 'omega', '00000000-0000-0000-0000-0000000000c1', 'Otra bomba a borrar');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', true);  -- operario de Omega
set local role authenticated;
do $$ declare ok boolean; s record; begin
  -- quién pide y el estado los pone la base, aunque se manden otros
  insert into solicitudes_borrado (tabla, registro_id, descripcion, motivo, pedido_por, estado, empresa_id)
  values ('equipos', 'eqsol1', 'Equipo eqsol1', 'Quedó duplicado', '00000000-0000-0000-0000-00000000000a', 'aprobada', 'lafken');
  select * into s from solicitudes_borrado where registro_id = 'eqsol1';
  if s.estado <> 'pendiente' or s.empresa_id <> 'omega' or s.pedido_por <> '00000000-0000-0000-0000-00000000000c' then
    raise exception 'FALLA: la solicitud no quedó pendiente, de Omega y a nombre de quien pide (%)', row_to_json(s);
  end if;
  ok := false;
  begin insert into solicitudes_borrado (tabla, registro_id, descripcion, motivo) values ('equipos', 'eqsol1', 'x', 'otra vez');
  exception when unique_violation then ok := true; end;
  if not ok then raise exception 'FALLA: se pidió dos veces el mismo registro'; end if;
  ok := false;
  begin insert into solicitudes_borrado (tabla, registro_id, descripcion, motivo) values ('equipos', 'no-existe', 'x', 'm');
  exception when others then ok := true; end;
  if not ok then raise exception 'FALLA: se pidió borrar un registro que no existe'; end if;
  ok := false;
  begin insert into solicitudes_borrado (tabla, registro_id, descripcion, motivo) values ('perfiles', '00000000-0000-0000-0000-00000000000a', 'x', 'm');
  exception when others then ok := true; end;
  if not ok then raise exception 'FALLA: se pidió borrar de una tabla que no está en la lista'; end if;
  ok := false;
  begin insert into solicitudes_borrado (tabla, registro_id, descripcion, motivo) values ('equipos', 'eqsol2', 'x', '  ');
  exception when check_violation then ok := true; end;
  if not ok then raise exception 'FALLA: se pidió sin motivo'; end if;
  update solicitudes_borrado set estado = 'rechazada' where registro_id = 'eqsol1';
  if (select estado from solicitudes_borrado where registro_id = 'eqsol1') <> 'pendiente' then
    raise exception 'FALLA: un operario rechazó una solicitud';
  end if;
  raise notice 'OK: el operario pide y la base fija quién, empresa y estado';
end $$;
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000001b', true);  -- operario de Lafken
set local role authenticated;
do $$ declare ok boolean := false; begin
  if exists (select 1 from solicitudes_borrado) then raise exception 'FALLA: Lafken ve solicitudes de Omega'; end if;
  begin insert into solicitudes_borrado (tabla, registro_id, descripcion, motivo) values ('equipos', 'eqsol2', 'x', 'm');
  exception when others then ok := true; end;
  if not ok then raise exception 'FALLA: Lafken pidió borrar un equipo de Omega'; end if;
  raise notice 'OK: otra empresa no pide ni ve';
end $$;
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', true);  -- admin
set local role authenticated;
do $$ declare s record; begin
  update solicitudes_borrado set estado = 'rechazada', nota = 'Todavía se usa', resuelto_en = now() where registro_id = 'eqsol1';
  if (select estado from solicitudes_borrado where registro_id = 'eqsol1') <> 'rechazada' then raise exception 'FALLA: el admin no pudo rechazar'; end if;
  insert into solicitudes_borrado (tabla, registro_id, descripcion, motivo) values ('equipos', 'eqsol1', 'x', 'De nuevo');
  insert into solicitudes_borrado (tabla, registro_id, descripcion, motivo) values ('equipos', 'eqsol2', 'x', 'Sobra');
  delete from equipos where id = 'eqsol2';
  select * into s from solicitudes_borrado where registro_id = 'eqsol2';
  if s.estado <> 'aprobada' or s.resuelto_por <> '00000000-0000-0000-0000-00000000000a' or s.resuelto_en is null then
    raise exception 'FALLA: al borrar el registro la solicitud no quedó aprobada (%)', row_to_json(s);
  end if;
  raise notice 'OK: el admin rechaza, se vuelve a pedir y borrar aprueba';
end $$;
reset role;

-- Solicitudes de fotos y videos de un equipo
select set_config('request.jwt.claim.sub', '', true);
insert into equipos (id, empresa_id, cliente_id, tipo_motor) values ('eqsol3', 'omega', '00000000-0000-0000-0000-0000000000c1', 'Con fotos');
insert into fotos_equipo (id, equipo_id, ruta) values
  ('00000000-0000-0000-0000-0000000f0001', 'eqsol3', 'omega/eqsol3/a.jpg'),
  ('00000000-0000-0000-0000-0000000f0002', 'eqsol3', 'omega/eqsol3/b.jpg');
insert into videos_equipo (id, equipo_id, ruta) values ('00000000-0000-0000-0000-0000000f0003', 'eqsol3', 'omega/eqsol3/c.mp4');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', true);  -- operario de Omega
set local role authenticated;
do $$ declare ok boolean := false; s record; begin
  insert into solicitudes_borrado (tabla, registro_id, descripcion, motivo) values
    ('fotos_equipo', '00000000-0000-0000-0000-0000000f0001', 'Foto', 'Salió movida'),
    ('fotos_equipo', '00000000-0000-0000-0000-0000000f0002', 'Foto', 'Repetida'),
    ('videos_equipo', '00000000-0000-0000-0000-0000000f0003', 'Video', 'No es de este equipo');
  select * into s from solicitudes_borrado where registro_id = '00000000-0000-0000-0000-0000000f0001';
  if s.empresa_id is distinct from 'omega' or s.padre_id is distinct from 'eqsol3' then
    raise exception 'FALLA: la solicitud de la foto no quedó de Omega con su equipo (%)', row_to_json(s);
  end if;
  begin insert into solicitudes_borrado (tabla, registro_id, descripcion, motivo) values ('fotos_equipo', '00000000-0000-0000-0000-0000000f0009', 'x', 'm');
  exception when others then ok := sqlerrm like '%ya no existe%'; end;
  if not ok then raise exception 'FALLA: se pidió borrar una foto que no existe'; end if;
  raise notice 'OK: se pide borrar una foto o video del equipo';
end $$;
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000001b', true);  -- operario de Lafken
set local role authenticated;
do $$ declare ok boolean := false; begin
  begin insert into solicitudes_borrado (tabla, registro_id, descripcion, motivo) values ('fotos_equipo', '00000000-0000-0000-0000-0000000f0001', 'x', 'm');
  exception when others then ok := true; end;
  if not ok then raise exception 'FALLA: Lafken pidió borrar una foto de Omega'; end if;
  raise notice 'OK: otra empresa no pide fotos ajenas';
end $$;
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', true);  -- admin
set local role authenticated;
do $$ begin
  delete from fotos_equipo where id = '00000000-0000-0000-0000-0000000f0001';
  if (select estado from solicitudes_borrado where registro_id = '00000000-0000-0000-0000-0000000f0001') <> 'aprobada' then
    raise exception 'FALLA: al borrar la foto su solicitud no quedó aprobada';
  end if;
  delete from equipos where id = 'eqsol3';
  if exists (select 1 from solicitudes_borrado where padre_id = 'eqsol3' and estado = 'pendiente') then
    raise exception 'FALLA: al borrar el equipo quedaron pendientes las solicitudes de sus fotos y videos';
  end if;
  raise notice 'OK: borrar la foto, o el equipo, aprueba sus solicitudes';
end $$;
reset role;

-- ---------- Avisos push: suscripciones, visitas atrasadas y destinos ----------
select set_config('request.jwt.claim.sub', '', true);
insert into clientes (id, empresa_id, nombre) values
  ('00000000-0000-0000-0000-0000000000d1', 'lafken', 'Push Plan Atrasado'),
  ('00000000-0000-0000-0000-0000000000d2', 'lafken', 'Push Plan Inactivo'),
  ('00000000-0000-0000-0000-0000000000d3', 'lafken', 'Push Plan Futuro'),
  ('00000000-0000-0000-0000-0000000000d4', 'lafken', 'Push Siguiente Atrasada'),
  ('00000000-0000-0000-0000-0000000000d5', 'omega',  'Push Omega');
insert into planes_visita (empresa_id, cliente_id, tipo, cada, inicio, activo) values
  ('lafken', '00000000-0000-0000-0000-0000000000d1', 'Desratización', 2, '2026-01-05', true),
  ('lafken', '00000000-0000-0000-0000-0000000000d2', 'Desratización', 2, '2026-01-05', false),
  ('lafken', '00000000-0000-0000-0000-0000000000d3', 'Desratización', 2, '2099-01-05', true),
  ('omega',  '00000000-0000-0000-0000-0000000000d5', 'Desratización', 2, '2026-01-05', true);
insert into servicios (empresa_id, cliente_id, fecha, tipos, visita, visitas, proxima_fecha) values
  ('lafken', '00000000-0000-0000-0000-0000000000d4', '2026-01-02', '{Desratización}', 1, 2, '2026-01-20');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000001b', true);  -- operario de Lafken
set local role authenticated;
do $$ declare ok boolean; begin
  perform push_suscribir('https://push.ejemplo.cl/abc', 'clave-p256dh', 'clave-auth');
  ok := false;
  begin perform push_suscribir('http://push.ejemplo.cl/x', 'k', 'a'); exception when others then ok := true; end;
  if not ok then raise exception 'FALLA: se aceptó un endpoint sin https'; end if;
  ok := false;
  begin perform push_suscribir('https://' || repeat('x', 1000), 'k', 'a'); exception when others then ok := true; end;
  if not ok then raise exception 'FALLA: se aceptó un endpoint demasiado largo'; end if;
  ok := false;
  begin perform * from push_atrasadas(); exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'FALLA: el personal puede leer push_atrasadas'; end if;
  ok := false;
  begin perform * from push_destinos(); exception when insufficient_privilege then ok := true; end;
  if not ok then raise exception 'FALLA: el personal puede leer push_destinos'; end if;
  raise notice 'OK: el operario suscribe su celular y no lee los datos del envío';
end $$;
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', true);  -- operario de Omega
set local role authenticated;
do $$ begin
  perform push_desuscribir('https://push.ejemplo.cl/abc');   -- no es suyo: no lo borra
  perform push_suscribir('https://push.ejemplo.cl/omega', 'k', 'a');
  raise notice 'OK: otro usuario no borra la suscripción ajena';
end $$;
reset role;
do $$ declare n int; begin
  if (select usuario_id from push_suscripciones where endpoint = 'https://push.ejemplo.cl/abc')
     is distinct from '00000000-0000-0000-0000-00000000001b' then
    raise exception 'FALLA: la suscripción no quedó a nombre del operario de Lafken (o la borró otro)';
  end if;
  set local role service_role;
  select count(*) into n from push_atrasadas() where cliente like 'Push %';
  if n <> 2 or not exists (select 1 from push_atrasadas() where cliente = 'Push Plan Atrasado' and empresa_id = 'lafken')
            or not exists (select 1 from push_atrasadas() where cliente = 'Push Siguiente Atrasada' and proxima = '2026-01-20') then
    raise exception 'FALLA: push_atrasadas no trae solo el plan activo vencido y la siguiente visita vencida de Lafken (%)',
      (select json_agg(a) from push_atrasadas() a where cliente like 'Push %');
  end if;
  if (select array_agg(endpoint order by endpoint) from push_destinos()) is distinct from array['https://push.ejemplo.cl/abc'] then
    raise exception 'FALLA: push_destinos debe traer solo el celular del personal de Lafken (%)', (select json_agg(d) from push_destinos() d);
  end if;
  reset role;
  raise notice 'OK: atrasadas y destinos solo de empresas con servicios';
end $$;
-- El celular pasa a otra persona: al suscribir de nuevo queda a su nombre; desuscribir lo borra
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', true);
set local role authenticated;
select push_suscribir('https://push.ejemplo.cl/abc', 'k2', 'a2');
reset role;
do $$ begin
  if (select usuario_id from push_suscripciones where endpoint = 'https://push.ejemplo.cl/abc') <> '00000000-0000-0000-0000-00000000000c' then
    raise exception 'FALLA: el celular no pasó a la nueva persona';
  end if;
end $$;
set local role authenticated;
select push_desuscribir('https://push.ejemplo.cl/abc');
reset role;
do $$ begin
  if exists (select 1 from push_suscripciones where endpoint = 'https://push.ejemplo.cl/abc') then
    raise exception 'FALLA: desuscribir no borró la suscripción propia';
  end if;
  raise notice 'OK: el celular cambia de dueño y se desuscribe';
end $$;

-- ---------- Planos de los servicios (tipo "plano" en servicio_archivos; PDF en el bucket) ----------
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000001b', true);  -- operario de Lafken
set local role authenticated;
do $$ declare v uuid; ok boolean := false; begin
  select id into v from servicios where cliente_id = '00000000-0000-0000-0000-0000000000d4';
  insert into servicio_archivos (servicio_id, ruta, tipo) values (v, 'lafken/' || v || '/plano1.pdf', 'plano');
  begin insert into servicio_archivos (servicio_id, ruta, tipo) values (v, 'lafken/' || v || '/x.bin', 'otro');
  exception when check_violation then ok := true; end;
  if not ok then raise exception 'FALLA: se aceptó un tipo de archivo inventado'; end if;
  raise notice 'OK: el operario sube un plano a su servicio';
end $$;
reset role;
do $$ begin
  if not (select 'application/pdf' = any(allowed_mime_types) from storage.buckets where id = 'servicios') then
    raise exception 'FALLA: el bucket servicios no acepta PDF';
  end if;
end $$;
-- Planos del cliente, sin visita
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000001b', true);  -- operario de Lafken
set local role authenticated;
do $$ declare ok boolean; begin
  insert into cliente_planos (cliente_id, empresa_id, ruta)
  values ('00000000-0000-0000-0000-0000000000c3', 'lafken', 'lafken/clientes/00000000-0000-0000-0000-0000000000c3/p.pdf');
  if (select subido_por from cliente_planos where ruta like '%/p.pdf') <> '00000000-0000-0000-0000-00000000001b' then
    raise exception 'FALLA: el plano del cliente no quedó a nombre de quien lo subió';
  end if;
  ok := false;
  begin insert into cliente_planos (cliente_id, empresa_id, ruta)
    values ('00000000-0000-0000-0000-0000000000c3', 'lafken', 'lafken/clientes/00000000-0000-0000-0000-0000000000d1/otro.pdf');
  exception when others then ok := true; end;
  if not ok then raise exception 'FALLA: se registró un plano fuera de la carpeta de su cliente'; end if;
  ok := false;
  begin insert into cliente_planos (cliente_id, empresa_id, ruta)
    values ('00000000-0000-0000-0000-0000000000c1', 'lafken', 'lafken/clientes/00000000-0000-0000-0000-0000000000c1/x.pdf');
  exception when others then ok := true; end;
  if not ok then raise exception 'FALLA: Lafken registró un plano para un cliente de Omega'; end if;
  if not ruta_registrada('lafken/clientes/00000000-0000-0000-0000-0000000000c3/p.pdf') then
    raise exception 'FALLA: el archivo del plano del cliente no cuenta como registrado';
  end if;
  delete from cliente_planos;
  if not exists (select 1 from cliente_planos) then raise exception 'FALLA: un operario borró un plano del cliente'; end if;
  raise notice 'OK: el personal sube planos a su cliente, sin visita';
end $$;
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000c', true);  -- operario de Omega
set local role authenticated;
do $$ begin
  if exists (select 1 from cliente_planos) then raise exception 'FALLA: Omega ve planos de clientes de Lafken'; end if;
  raise notice 'OK: otra empresa no ve los planos del cliente';
end $$;
reset role;

rollback;
\echo 'Todas las pruebas pasaron.'
