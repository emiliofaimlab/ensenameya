-- ============================================================================
-- QA del Lote 2 de academias · HORARIOS (docs/PLAN-CIERRE-ACADEMIAS.md §3
-- «Lote 2», migración 20261209170000) contra la BD de DEV, SIN dejar datos.
--
--   set -a; . ./.env.local; set +a
--   npx supabase db query --remote --yes -f scripts/qa/academias-l2-horarios.sql
--
-- ⚠️ Necesita la migración 20261209170000 aplicada en dev.
--
-- Cubre:
--   (a) el tutor de academia NO escribe por la API en availability_rules ni
--       availability_exceptions (insert 42501, update/delete 0 filas) ni en
--       product_availability_rules de una oferta de su academia;
--   (b) el tutor independiente SÍ, igual que antes;
--   (c) academia_guardar_horario conserva product_availability_rules al editar,
--       inserta, borra solo lo pedido y rechaza solapes; owner de B → 42501;
--   (d) tutor_pedir_dia_libre: encola NTF-45 al owner, es idempotente, el
--       independiente no puede;
--   (e) academia_resolver_peticion: el owner de B no resuelve peticiones de A;
--       aceptar crea el bloqueo y encola NTF-46; no se resuelve dos veces;
--       rechazar no crea bloqueo;
--   (f) alumno y anon → 42501 en las tres RPC; el admin de EY pasa la puerta;
--       tutor dado de baja: no se le guarda horario, no pide, su petición no se
--       acepta pero sí se rechaza (sin NTF-46); fecha pasada no se acepta;
--       academia suspendida → el tutor no pide.
--   ⚠️ (a6)/(b5) dependen de las políticas de product_availability_rules, que
--   reescribe 20261209170100: aplica también esa migración.
--
-- ── CÓMO NO DEJA NADA ───────────────────────────────────────────────────────
-- Mismo patrón que scripts/qa/academias.sql: todo en UN bloque `begin …
-- exception` que SIEMPRE sale por `raise exception 'ROLLBACK_OK'`; el informe
-- vive en una variable plpgsql y la función lo devuelve después.
-- Identidades: `set local role authenticated` + `request.jwt.claims`, como
-- PostgREST. Las comprobaciones se hacen tras `reset role`.
-- ============================================================================

create or replace function pg_temp.mk_user(p_email text, p_conf boolean default true)
returns uuid language plpgsql as $$
declare v uuid := gen_random_uuid();
begin
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password,
                          email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
                          created_at, updated_at)
  values ('00000000-0000-0000-0000-000000000000', v, 'authenticated', 'authenticated',
          p_email, '', case when p_conf then now() end,
          '{"provider":"email","providers":["email"]}'::jsonb,
          jsonb_build_object('full_name', 'QA ' || split_part(p_email, '@', 1)),
          now(), now());
  return v;
end $$;

create or replace function pg_temp.fila(p_caso text, p_ok boolean, p_det text default null)
returns jsonb language sql as $$
  select jsonb_build_array(jsonb_build_object(
    'caso', p_caso,
    'res',  case when p_ok then 'PASS' when p_ok is null then 'N/A' else 'FAIL' end,
    'det',  coalesce(p_det, '')))
$$;

create or replace function pg_temp.qa() returns jsonb language plpgsql as $$
declare
  out   jsonb := '[]'::jsonb;
  r     text := substr(replace(gen_random_uuid()::text, '-', ''), 1, 8);
  dom   text := '@qa-academias.test';
  OA uuid; OB uuid; TA uuid; TB uuid; TI uuid; AL uuid; ADM uuid;
  A uuid; B uuid;
  PA uuid; PI uuid;
  RA1 uuid; RA2 uuid; RI uuid; XA uuid; XI uuid;
  REQ uuid; REQ2 uuid; REQ3 uuid; EXC uuid;
  dia   date := current_date + 7;
  j     jsonb;
  t     text; t2 text; t3 text;
  n     int; n2 int; n3 int; nl int; nu int; nx int;
  t4 text; t5 text; t6 text;
  ok    boolean;
  u     uuid;
begin
  begin
    -- ═══ PREPARACIÓN (como postgres) ══════════════════════════════════════
    OA := pg_temp.mk_user('l2oa-' || r || dom);
    OB := pg_temp.mk_user('l2ob-' || r || dom);
    TA := pg_temp.mk_user('l2ta-' || r || dom);
    TB := pg_temp.mk_user('l2tb-' || r || dom);
    TI := pg_temp.mk_user('l2ti-' || r || dom);
    AL := pg_temp.mk_user('l2al-' || r || dom);   -- alumno a secas (rol de handle_new_user)
    ADM := pg_temp.mk_user('l2adm-' || r || dom);
    insert into public.user_roles (user_id, role) values (ADM, 'admin') on conflict do nothing;

    insert into public.academies (name, slug, status, owner_id, commission_pct, payout_country)
    values ('QA L2 Academia A ' || r, 'qa-l2-a-' || r, 'active', OA, 80, 'US') returning id into A;
    insert into public.academies (name, slug, status, owner_id, commission_pct, payout_country)
    values ('QA L2 Academia B ' || r, 'qa-l2-b-' || r, 'active', OB, 80, 'US') returning id into B;

    insert into public.tutor_profiles (profile_id, academy_id, approval_status, display_name)
    values (TA, A, 'approved', 'QA L2 Tutor A'), (TB, B, 'approved', 'QA L2 Tutor B'),
           (TI, null, 'approved', 'QA L2 Tutor Indep');
    insert into public.user_roles (user_id, role) values (TA, 'tutor'), (TB, 'tutor'), (TI, 'tutor')
    on conflict do nothing;

    insert into public.availability_rules (tutor_id, weekday, start_time, end_time)
    values (TA, 1, '09:00', '10:00') returning id into RA1;
    insert into public.availability_rules (tutor_id, weekday, start_time, end_time)
    values (TA, 2, '09:00', '10:00') returning id into RA2;
    insert into public.availability_rules (tutor_id, weekday, start_time, end_time)
    values (TI, 1, '09:00', '10:00') returning id into RI;
    insert into public.availability_exceptions (tutor_id, date, type)
    values (TA, dia, 'block') returning id into XA;
    insert into public.availability_exceptions (tutor_id, date, type)
    values (TI, dia, 'block') returning id into XI;

    insert into public.products (tutor_id, academy_id, title, pricing_model, price_amount, currency,
                                 session_duration_min, status, visibility)
    values (TA, A, 'QA L2 oferta A ' || r, 'per_session', 2000, 'USD', 60, 'active', 'public')
    returning id into PA;
    insert into public.products (tutor_id, academy_id, title, pricing_model, price_amount, currency,
                                 session_duration_min, status, visibility)
    values (TI, null, 'QA L2 oferta indep ' || r, 'per_session', 2000, 'USD', 60, 'active', 'public')
    returning id into PI;
    insert into public.product_availability_rules (product_id, rule_id) values (PA, RA1);

    -- ═══ (a) el tutor de academia no escribe por la API ═════════════════
    begin
      execute 'set local role authenticated';
      perform set_config('request.jwt.claims', json_build_object('sub', TA, 'role', 'authenticated')::text, true);
      perform set_config('request.jwt.claim.sub', TA::text, true);
      begin
        insert into public.availability_rules (tutor_id, weekday, start_time, end_time)
        values (TA, 3, '09:00', '10:00');
        t := 'PASÓ';
      exception when others then t := sqlstate; end;
      update public.availability_rules set end_time = '11:00' where id = RA1;
      get diagnostics nu = row_count;
      update public.availability_exceptions set reason = 'QA hack' where id = XA;
      get diagnostics nx = row_count;
      delete from public.availability_rules where id = RA2;
      get diagnostics n2 = row_count;
      begin
        insert into public.availability_exceptions (tutor_id, date, type) values (TA, dia + 1, 'block');
        t2 := 'PASÓ';
      exception when others then t2 := sqlstate; end;
      delete from public.availability_exceptions where id = XA;
      get diagnostics n3 = row_count;
      begin
        insert into public.product_availability_rules (product_id, rule_id) values (PA, RA2);
        t3 := 'PASÓ';
      exception when others then t3 := sqlstate; end;
      -- sigue LEYENDO lo suyo
      select count(*) into nl from public.availability_rules where tutor_id = TA;
      execute 'reset role';
      out := out || pg_temp.fila('a1 · tutor de academia: insert en availability_rules → 42501 (y sigue leyendo sus 2 franjas)', t = '42501' and nl = 2, t || ' · lee ' || nl);
      select count(*) into n from public.availability_rules where id = RA1 and end_time = '10:00';
      out := out || pg_temp.fila('a2 · tutor de academia: update de su franja → 0 filas, sin cambios',
        nu = 0 and n = 1, format('filas=%s intacta=%s', nu, n));
      out := out || pg_temp.fila('a3 · tutor de academia: delete de su franja → 0 filas', n2 = 0, format('borradas=%s', n2));
      out := out || pg_temp.fila('a4 · tutor de academia: insert en availability_exceptions → 42501', t2 = '42501', t2);
      out := out || pg_temp.fila('a5 · tutor de academia: delete de su excepción → 0 filas', n3 = 0, format('borradas=%s', n3));
      out := out || pg_temp.fila('a6 · tutor de academia: insert en product_availability_rules de oferta de academia → 42501',
        t3 = '42501', t3);
      select count(*) into n from public.availability_exceptions where id = XA and reason is null;
      out := out || pg_temp.fila('a7 · tutor de academia: update de su excepción → 0 filas, sin cambios',
        nx = 0 and n = 1, format('filas=%s intacta=%s', nx, n));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        execute 'reset role';
        out := out || pg_temp.fila('a · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- ═══ (b) el tutor independiente sí, como antes ═══════════════════════
    begin
      execute 'set local role authenticated';
      perform set_config('request.jwt.claims', json_build_object('sub', TI, 'role', 'authenticated')::text, true);
      perform set_config('request.jwt.claim.sub', TI::text, true);
      begin
        insert into public.availability_rules (tutor_id, weekday, start_time, end_time)
        values (TI, 3, '09:00', '10:00');
        t := 'OK';
      exception when others then t := sqlstate || ' ' || sqlerrm; end;
      update public.availability_rules set end_time = '11:00' where id = RI;
      get diagnostics n = row_count;
      begin
        insert into public.availability_exceptions (tutor_id, date, type) values (TI, dia + 1, 'open');
        t2 := 'OK';
      exception when others then t2 := sqlstate || ' ' || sqlerrm; end;
      delete from public.availability_exceptions where id = XI;
      get diagnostics n2 = row_count;
      begin
        insert into public.product_availability_rules (product_id, rule_id) values (PI, RI);
        t3 := 'OK';
      exception when others then t3 := sqlstate || ' ' || sqlerrm; end;
      delete from public.availability_rules where id = RI;
      get diagnostics n3 = row_count;
      execute 'reset role';
      out := out || pg_temp.fila('b1 · independiente: insert en availability_rules', t = 'OK', t);
      out := out || pg_temp.fila('b2 · independiente: update de su franja → 1 fila', n = 1, format('filas=%s', n));
      out := out || pg_temp.fila('b3 · independiente: insert en availability_exceptions', t2 = 'OK', t2);
      out := out || pg_temp.fila('b4 · independiente: delete de su excepción → 1 fila', n2 = 1, format('filas=%s', n2));
      out := out || pg_temp.fila('b5 · independiente: insert en product_availability_rules de su oferta', t3 = 'OK', t3);
      out := out || pg_temp.fila('b6 · independiente: delete de su franja → 1 fila', n3 = 1, format('filas=%s', n3));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        execute 'reset role';
        out := out || pg_temp.fila('b · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- ═══ (c) academia_guardar_horario ════════════════════════════════════
    begin
      execute 'set local role authenticated';
      perform set_config('request.jwt.claims', json_build_object('sub', OA, 'role', 'authenticated')::text, true);
      perform set_config('request.jwt.claim.sub', OA::text, true);
      -- editar RA1 (mover de lunes a miércoles y alargar) + crear una nueva
      j := public.academia_guardar_horario(A, TA, jsonb_build_object(
             'reglas', jsonb_build_array(
               jsonb_build_object('id', RA1, 'weekday', 3, 'start_time', '08:00', 'end_time', '12:00'),
               jsonb_build_object('weekday', 4, 'start_time', '15:00', 'end_time', '17:00')),
             'excepciones', jsonb_build_array(
               jsonb_build_object('date', dia + 2, 'type', 'block', 'reason', 'QA'))));
      -- solape con la que acaba de quedar en miércoles
      begin
        perform public.academia_guardar_horario(A, TA, jsonb_build_object(
          'reglas', jsonb_build_array(
            jsonb_build_object('weekday', 3, 'start_time', '11:00', 'end_time', '13:00'))));
        t := 'PASÓ';
      exception when others then t := sqlstate; end;
      -- borrar una franja ajena (de TI) por la puerta de A
      begin
        perform public.academia_guardar_horario(A, TA, jsonb_build_object(
          'reglas_borrar', jsonb_build_array(RI)));
        t2 := 'PASÓ';
      exception when others then t2 := sqlstate; end;
      execute 'reset role';

      select count(*) into n from public.product_availability_rules par where par.product_id = PA and par.rule_id = RA1;
      select count(*) into n2 from public.availability_rules ar
       where ar.id = RA1 and ar.weekday = 3 and ar.start_time = '08:00' and ar.end_time = '12:00';
      select count(*) into n3 from public.availability_rules ar where ar.tutor_id = TA;
      out := out || pg_temp.fila('c1 · editar por id: la franja cambia y su enlace a la oferta SIGUE',
        n = 1 and n2 = 1, format('enlace=%s editada=%s', n, n2));
      out := out || pg_temp.fila('c2 · alta sin id: una franja más, sin borrar las otras',
        n3 = 3 and jsonb_array_length(j->'reglas') = 2 and jsonb_array_length(j->'excepciones') = 1,
        format('franjas=%s ret=%s', n3, j));
      out := out || pg_temp.fila('c3 · solape con otra franja activa del mismo día → 23514', t = '23514', t);
      select count(*) into n from public.availability_rules where id = RI;
      out := out || pg_temp.fila('c4 · reglas_borrar con una franja de otro tutor → 42501 y no borra',
        t2 = '42501' and n = 1, format('%s sigue=%s', t2, n));

      -- borrar explícito: RA2 se va, RA1 (con enlace) no
      execute 'set local role authenticated';
      perform set_config('request.jwt.claims', json_build_object('sub', OA, 'role', 'authenticated')::text, true);
      perform set_config('request.jwt.claim.sub', OA::text, true);
      perform public.academia_guardar_horario(A, TA, jsonb_build_object('reglas_borrar', jsonb_build_array(RA2)));
      -- owner de B: con la academia de A, y con la suya y el tutor de A
      begin
        perform set_config('request.jwt.claims', json_build_object('sub', OB, 'role', 'authenticated')::text, true);
        perform set_config('request.jwt.claim.sub', OB::text, true);
        begin
          perform public.academia_guardar_horario(A, TA, '{}'::jsonb);
          t := 'PASÓ';
        exception when others then t := sqlstate; end;
        begin
          perform public.academia_guardar_horario(B, TA, '{}'::jsonb);
          t2 := 'PASÓ';
        exception when others then t2 := sqlstate; end;
      end;
      execute 'reset role';
      select count(*) into n from public.availability_rules where id = RA2;
      select count(*) into n2 from public.product_availability_rules par where par.rule_id = RA1;
      out := out || pg_temp.fila('c5 · reglas_borrar borra SOLO lo pedido', n = 0 and n2 = 1,
        format('ra2=%s enlace_ra1=%s', n, n2));
      out := out || pg_temp.fila('c6 · owner de B con la academia A → 42501', t = '42501', t);
      out := out || pg_temp.fila('c7 · owner de B con su academia y el tutor de A → 42501', t2 = '42501', t2);
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        execute 'reset role';
        out := out || pg_temp.fila('c · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- ═══ (d)+(e) día libre: pedir y resolver ═════════════════════════════
    begin
      execute 'set local role authenticated';
      perform set_config('request.jwt.claims', json_build_object('sub', TA, 'role', 'authenticated')::text, true);
      perform set_config('request.jwt.claim.sub', TA::text, true);
      REQ  := public.tutor_pedir_dia_libre(dia + 3, null, null, 'QA médico');
      REQ2 := public.tutor_pedir_dia_libre(dia + 3, null, null, 'QA médico');
      REQ3 := public.tutor_pedir_dia_libre(dia + 4, '10:00', '12:00', null);
      begin
        perform public.tutor_pedir_dia_libre(current_date - 2);
        t := 'PASÓ';
      exception when others then t := sqlstate; end;
      perform set_config('request.jwt.claims', json_build_object('sub', TI, 'role', 'authenticated')::text, true);
      perform set_config('request.jwt.claim.sub', TI::text, true);
      begin
        perform public.tutor_pedir_dia_libre(dia + 3);
        t2 := 'PASÓ';
      exception when others then t2 := sqlstate; end;
      execute 'reset role';

      select count(*) into n from public.notifications nt
       where nt.recipient_id = OA and nt.type = 'NTF-45' and nt.template = 'academy_day_off_requested'
         and nt.payload->>'request_id' in (REQ::text, REQ3::text);
      select count(*) into n2 from public.availability_requests ar
       where ar.tutor_id = TA and ar.academy_id = A and ar.status = 'pending';
      out := out || pg_temp.fila('d1 · tutor de academia pide: fila pending y NTF-45 al owner (una por petición)',
        REQ is not null and n = 2 and n2 = 2, format('ntf45=%s pendientes=%s', n, n2));
      out := out || pg_temp.fila('d2 · la misma petición dos veces devuelve la misma fila', REQ = REQ2,
        format('%s = %s', REQ, REQ2));
      out := out || pg_temp.fila('d3 · fecha pasada → 23514', t = '23514', t);
      out := out || pg_temp.fila('d4 · el tutor independiente no pide días libres → 42501', t2 = '42501', t2);

      -- (e) resolver
      execute 'set local role authenticated';
      perform set_config('request.jwt.claims', json_build_object('sub', OB, 'role', 'authenticated')::text, true);
      perform set_config('request.jwt.claim.sub', OB::text, true);
      begin
        perform public.academia_resolver_peticion(A, REQ, true, null);
        t := 'PASÓ';
      exception when others then t := sqlstate; end;
      begin
        perform public.academia_resolver_peticion(B, REQ, true, null);
        t2 := 'PASÓ';
      exception when others then t2 := sqlstate; end;
      -- el tutor tampoco se resuelve lo suyo
      perform set_config('request.jwt.claims', json_build_object('sub', TA, 'role', 'authenticated')::text, true);
      perform set_config('request.jwt.claim.sub', TA::text, true);
      begin
        perform public.academia_resolver_peticion(A, REQ, true, null);
        t3 := 'PASÓ';
      exception when others then t3 := sqlstate; end;
      execute 'reset role';
      select count(*) into n from public.availability_requests ar where ar.id = REQ and ar.status = 'pending';
      out := out || pg_temp.fila('e1 · owner de B con la academia A → 42501', t = '42501', t);
      out := out || pg_temp.fila('e2 · owner de B con su academia y la petición de A → 42501', t2 = '42501', t2);
      out := out || pg_temp.fila('e3 · el propio tutor no resuelve → 42501, sigue pending', t3 = '42501' and n = 1,
        format('%s pending=%s', t3, n));

      execute 'set local role authenticated';
      perform set_config('request.jwt.claims', json_build_object('sub', OA, 'role', 'authenticated')::text, true);
      perform set_config('request.jwt.claim.sub', OA::text, true);
      EXC := public.academia_resolver_peticion(A, REQ, true, 'QA ok');
      begin
        perform public.academia_resolver_peticion(A, REQ, false, null);
        t := 'PASÓ';
      exception when others then t := sqlstate; end;
      u := public.academia_resolver_peticion(A, REQ3, false, 'QA no');
      execute 'reset role';

      select count(*) into n from public.availability_exceptions x
       where x.id = EXC and x.tutor_id = TA and x.date = dia + 3 and x.type = 'block'
         and x.start_time is null and x.end_time is null;
      select count(*) into n2 from public.availability_requests ar
       where ar.id = REQ and ar.status = 'accepted' and ar.exception_id = EXC
         and ar.decided_by = OA and ar.decision_reason = 'QA ok';
      select count(*) into n3 from public.notifications nt
       where nt.recipient_id = TA and nt.type = 'NTF-46'
         and ((nt.template = 'academy_day_off_accepted' and nt.payload->>'request_id' = REQ::text)
           or (nt.template = 'academy_day_off_rejected' and nt.payload->>'request_id' = REQ3::text));
      out := out || pg_temp.fila('e4 · aceptar crea el bloqueo (día completo) y lo enlaza en la petición',
        n = 1 and n2 = 1, format('bloqueo=%s peticion=%s', n, n2));
      out := out || pg_temp.fila('e5 · resolver dos veces → 23514', t = '23514', t);
      select count(*) into n from public.availability_requests ar
       where ar.id = REQ3 and ar.status = 'rejected' and ar.exception_id is null;
      select count(*) into n2 from public.availability_exceptions x
       where x.tutor_id = TA and x.date = dia + 4;
      out := out || pg_temp.fila('e6 · rechazar no crea bloqueo y devuelve null', u is null and n = 1 and n2 = 0,
        format('ret=%s rechazada=%s bloqueos=%s', u, n, n2));
      out := out || pg_temp.fila('e7 · NTF-46 al tutor por cada resolución', n3 = 2, format('ntf46=%s', n3));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        execute 'reset role';
        out := out || pg_temp.fila('d/e · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- ═══ (f) quién NO entra, y las bajas ═════════════════════════════════
    begin
      -- una petición pendiente de TA para después darle de baja
      execute 'set local role authenticated';
      perform set_config('request.jwt.claims', json_build_object('sub', TA, 'role', 'authenticated')::text, true);
      perform set_config('request.jwt.claim.sub', TA::text, true);
      REQ := public.tutor_pedir_dia_libre(dia + 5, null, null, 'QA baja');
      REQ2 := public.tutor_pedir_dia_libre(dia + 6, null, null, 'QA baja 2');

      -- alumno: ni pide ni resuelve ni guarda horario
      perform set_config('request.jwt.claims', json_build_object('sub', AL, 'role', 'authenticated')::text, true);
      perform set_config('request.jwt.claim.sub', AL::text, true);
      begin perform public.tutor_pedir_dia_libre(dia + 3); t := 'PASÓ';
      exception when others then t := sqlstate; end;
      begin perform public.academia_resolver_peticion(A, REQ, true, null); t2 := 'PASÓ';
      exception when others then t2 := sqlstate; end;
      begin perform public.academia_guardar_horario(A, TA, '{}'::jsonb); t3 := 'PASÓ';
      exception when others then t3 := sqlstate; end;
      execute 'reset role';

      -- anon: sin grant de execute
      execute 'set local role anon';
      perform set_config('request.jwt.claims', '{"role":"anon"}', true);
      perform set_config('request.jwt.claim.sub', '', true);
      begin perform public.tutor_pedir_dia_libre(dia + 3); t4 := 'PASÓ';
      exception when others then t4 := sqlstate; end;
      begin perform public.academia_resolver_peticion(A, REQ, true, null); t5 := 'PASÓ';
      exception when others then t5 := sqlstate; end;
      begin perform public.academia_guardar_horario(A, TA, '{}'::jsonb); t6 := 'PASÓ';
      exception when others then t6 := sqlstate; end;
      execute 'reset role';
      out := out || pg_temp.fila('f1 · alumno: pedir / resolver / guardar_horario → 42501',
        t = '42501' and t2 = '42501' and t3 = '42501', format('%s/%s/%s', t, t2, t3));
      out := out || pg_temp.fila('f2 · anon: pedir / resolver / guardar_horario → 42501',
        t4 = '42501' and t5 = '42501' and t6 = '42501', format('%s/%s/%s', t4, t5, t6));

      -- admin de EY pasa la puerta de A
      execute 'set local role authenticated';
      perform set_config('request.jwt.claims', json_build_object('sub', ADM, 'role', 'authenticated')::text, true);
      perform set_config('request.jwt.claim.sub', ADM::text, true);
      begin
        j := public.academia_guardar_horario(A, TA, jsonb_build_object('reglas', jsonb_build_array(
               jsonb_build_object('weekday', 5, 'start_time', '09:00', 'end_time', '10:00'))));
        t := 'OK';
      exception when others then t := sqlstate || ' ' || sqlerrm; end;
      execute 'reset role';
      out := out || pg_temp.fila('f3 · admin de EY: academia_guardar_horario sobre A pasa', t = 'OK', t);

      -- baja de TA (RA-17: suspended, conserva academy_id)
      update public.tutor_profiles set approval_status = 'suspended' where profile_id = TA;
      execute 'set local role authenticated';
      perform set_config('request.jwt.claims', json_build_object('sub', OA, 'role', 'authenticated')::text, true);
      perform set_config('request.jwt.claim.sub', OA::text, true);
      begin perform public.academia_guardar_horario(A, TA, '{}'::jsonb); t := 'PASÓ';
      exception when others then t := sqlstate; end;
      begin perform public.academia_resolver_peticion(A, REQ, true, null); t2 := 'PASÓ';
      exception when others then t2 := sqlstate; end;
      begin u := public.academia_resolver_peticion(A, REQ2, false, 'QA ya no está'); t3 := 'OK';
      exception when others then t3 := sqlstate || ' ' || sqlerrm; end;
      -- el dado de baja tampoco pide
      perform set_config('request.jwt.claims', json_build_object('sub', TA, 'role', 'authenticated')::text, true);
      perform set_config('request.jwt.claim.sub', TA::text, true);
      begin perform public.tutor_pedir_dia_libre(dia + 3); t4 := 'PASÓ';
      exception when others then t4 := sqlstate; end;
      execute 'reset role';
      select count(*) into n from public.availability_requests ar where ar.id = REQ and ar.status = 'pending';
      select count(*) into n2 from public.availability_requests ar where ar.id = REQ2 and ar.status = 'rejected';
      select count(*) into n3 from public.notifications nt
       where nt.recipient_id = TA and nt.type = 'NTF-46' and nt.payload->>'request_id' in (REQ::text, REQ2::text);
      out := out || pg_temp.fila('f4 · tutor dado de baja: guardar_horario → 42501', t = '42501', t);
      out := out || pg_temp.fila('f5 · tutor dado de baja: aceptar su petición → 42501, sigue pending',
        t2 = '42501' and n = 1, format('%s pending=%s', t2, n));
      out := out || pg_temp.fila('f6 · tutor dado de baja: rechazar SÍ (vacía la bandeja) y sin NTF-46',
        t3 = 'OK' and n2 = 1 and n3 = 0, format('%s rechazada=%s ntf46=%s', t3, n2, n3));
      out := out || pg_temp.fila('f7 · tutor dado de baja: pedir día libre → 42501', t4 = '42501', t4);

      -- petición con fecha ya pasada: aceptar no, rechazar sí
      update public.tutor_profiles set approval_status = 'approved' where profile_id = TA;
      insert into public.availability_requests (tutor_id, academy_id, date, reason)
      values (TA, A, current_date - 3, 'QA pasada') returning id into REQ3;
      execute 'set local role authenticated';
      perform set_config('request.jwt.claims', json_build_object('sub', OA, 'role', 'authenticated')::text, true);
      perform set_config('request.jwt.claim.sub', OA::text, true);
      begin perform public.academia_resolver_peticion(A, REQ3, true, null); t := 'PASÓ';
      exception when others then t := sqlstate; end;
      execute 'reset role';
      select count(*) into n from public.availability_exceptions x where x.tutor_id = TA and x.date = current_date - 3;
      out := out || pg_temp.fila('f8 · aceptar una petición con fecha pasada → 23514, sin bloqueo',
        t = '23514' and n = 0, format('%s bloqueos=%s', t, n));

      -- academia suspendida: el tutor no pide
      update public.academies set status = 'suspended' where id = A;
      execute 'set local role authenticated';
      perform set_config('request.jwt.claims', json_build_object('sub', TA, 'role', 'authenticated')::text, true);
      perform set_config('request.jwt.claim.sub', TA::text, true);
      begin perform public.tutor_pedir_dia_libre(dia + 8); t := 'PASÓ';
      exception when others then t := sqlstate; end;
      execute 'reset role';
      out := out || pg_temp.fila('f9 · academia suspendida: pedir día libre → 42501', t = '42501', t);
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        execute 'reset role';
        out := out || pg_temp.fila('f · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    raise exception 'ROLLBACK_OK';
  exception when others then
    if sqlerrm <> 'ROLLBACK_OK' then
      out := out || pg_temp.fila('PREPARACION', false, sqlstate || ' ' || sqlerrm);
    end if;
  end;
  return out;
end $$;

select e->>'res' as res, e->>'caso' as caso, e->>'det' as detalle
  from jsonb_array_elements(pg_temp.qa()) e;
