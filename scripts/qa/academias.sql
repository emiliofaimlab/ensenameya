-- ============================================================================
-- QA del Lote 1 de academias (docs/PLAN-CIERRE-ACADEMIAS.md §3 «Lote 1»)
-- contra la BD de DEV, SIN dejar datos.
--
--   set -a; . ./.env.local; set +a
--   npx supabase db query --remote --yes -f scripts/qa/academias.sql
--
-- Cubre:
--   (a) los criterios 1-7 de docs/REQUERIMIENTOS.md §3.3 (el 8 es npm, no SQL);
--   (b) aislamiento: cada academia_* llamada por el owner de A con el id de B
--       → 42501; como anon → 42501; como admin de EY → pasa;
--   (c) agujero 1 (RA-05): el tutor de academia no escribe products de su
--       academia; el independiente sí las suyas;
--   (d) agujero 2 (RA-20): la oferta pública de una academia suspendida (o en
--       borrador) no sale para anon;
--   (e) aterrizaje de invitaciones al crear el usuario en auth.users (admin,
--       alumno, tutor; INSERT confirmado y UPDATE de confirmación) y que una
--       excepción dentro del aterrizaje NO bloquea el alta;
--   (f) admin_asignar_administrador a un correo sin cuenta no deja la academia
--       sin owner.
--
-- ── CÓMO NO DEJA NADA ───────────────────────────────────────────────────────
-- Todo corre en UN bloque `begin … exception` que SIEMPRE sale por excepción
-- (`raise exception 'ROLLBACK_OK'` al final, o el error de la preparación):
-- PostgreSQL deshace la subtransacción entera —usuarios de auth.users,
-- academias, miembros, reservas, notificaciones encoladas y el `create or
-- replace` temporal del caso (e)—. El informe vive en una variable plpgsql, que
-- no es transaccional, y la función lo devuelve después. Las funciones
-- pg_temp.* mueren con la sesión.
--
-- ⚠️ El caso e5 reemplaza `aterrizar_invitaciones_academia` por una que lanza,
-- DENTRO de la subtransacción: otras sesiones siguen viendo la versión buena
-- (MVCC del catálogo) y el rollback la deja como estaba.
--
-- Identidades: `set local role authenticated|anon` + `request.jwt.claims`, como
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
  out    jsonb := '[]'::jsonb;
  r      text := substr(replace(gen_random_uuid()::text, '-', ''), 1, 8);
  dom    text := '@qa-academias.test';
  -- identidades
  OA uuid; OB uuid; ADM uuid; TA uuid; TB uuid; TI uuid; S1 uuid; S2 uuid;
  -- academias y ofertas
  A uuid; B uuid; C uuid;
  PA uuid; PPRIV uuid; PFREE uuid; PB uuid;
  MA uuid;   -- alumno de la lista de A (member)
  MB uuid;   -- alumno de la lista de B (member)
  -- trabajo
  slot  timestamptz;
  bk    uuid; bk2 uuid;
  pay   record;
  bkr   record;
  po    record;
  v_po  uuid;
  j     jsonb;
  t     text; t2 text;
  n     int; n2 int; n3 int;
  ok    boolean;
  u     uuid; u2 uuid;
  calls jsonb;
  cl    jsonb;
  st    text;
  det   text;
  todos_ok boolean;
begin
  begin
    -- ═══ PREPARACIÓN (como postgres) ══════════════════════════════════════
    OA  := pg_temp.mk_user('oa-'  || r || dom);
    OB  := pg_temp.mk_user('ob-'  || r || dom);
    ADM := pg_temp.mk_user('adm-' || r || dom);
    TA  := pg_temp.mk_user('ta-'  || r || dom);
    TB  := pg_temp.mk_user('tb-'  || r || dom);
    TI  := pg_temp.mk_user('ti-'  || r || dom);
    S1  := pg_temp.mk_user('s1-'  || r || dom);
    S2  := pg_temp.mk_user('s2-'  || r || dom);
    insert into public.user_roles (user_id, role) values (ADM, 'admin');

    insert into public.academies (name, slug, status, owner_id, commission_pct, payout_country)
    values ('QA Academia A ' || r, 'qa-a-' || r, 'active', OA, 80, 'US') returning id into A;
    insert into public.academies (name, slug, status, owner_id, commission_pct, payout_country)
    values ('QA Academia B ' || r, 'qa-b-' || r, 'active', OB, 80, 'US') returning id into B;
    insert into public.academy_members (academy_id, email, profile_id, role, status, accepted_at)
    values (A, 'oa-' || r || dom, OA, 'admin', 'active', now()),
           (B, 'ob-' || r || dom, OB, 'admin', 'active', now());

    insert into public.tutor_profiles (profile_id, academy_id, approval_status, display_name)
    values (TA, A, 'approved', 'QA Tutor A'), (TB, B, 'approved', 'QA Tutor B'),
           (TI, null, 'approved', 'QA Tutor Indep');
    insert into public.user_roles (user_id, role) values (TA, 'tutor'), (TB, 'tutor'), (TI, 'tutor')
    on conflict do nothing;
    -- Agenda abierta todos los días para que get_available_slots dé huecos.
    insert into public.availability_rules (tutor_id, weekday, start_time, end_time)
    select tt, d, '00:00', '23:59' from unnest(array[TA, TB, TI]) tt, generate_series(0, 6) d;

    insert into public.academy_members (academy_id, email, profile_id, role, status, accepted_at)
    values (A, 's1-' || r || dom, S1, 'student', 'active', now()) returning id into MA;
    insert into public.academy_members (academy_id, email, profile_id, role, status, accepted_at)
    values (B, 's1-' || r || dom, S1, 'student', 'active', now()) returning id into MB;

    insert into public.products (tutor_id, academy_id, title, pricing_model, price_amount, currency,
                                 session_duration_min, status, visibility)
    values (TA, A, 'QA oferta pública ' || r, 'per_session', 2000, 'USD', 60, 'active', 'public')
    returning id into PA;
    insert into public.products (tutor_id, academy_id, title, pricing_model, price_amount, currency,
                                 session_duration_min, status, visibility)
    values (TA, A, 'QA oferta privada ' || r, 'per_session', 2000, 'USD', 60, 'active', 'private')
    returning id into PPRIV;
    insert into public.products (tutor_id, academy_id, title, pricing_model, price_amount, currency,
                                 session_duration_min, status, visibility)
    values (TA, A, 'QA oferta gratis ' || r, 'per_session', 0, 'USD', 60, 'active', 'public')
    returning id into PFREE;
    insert into public.products (tutor_id, academy_id, title, pricing_model, price_amount, currency,
                                 session_duration_min, status, visibility)
    values (TB, B, 'QA oferta B ' || r, 'per_session', 2000, 'USD', 60, 'active', 'public')
    returning id into PB;

    select g.slot_start into slot
      from public.get_available_slots(PA, current_date, current_date + 30) g limit 1;
    if slot is null then
      raise exception 'PREPARACION: get_available_slots no da huecos para el tutor de A';
    end if;

    -- ═══ (a) REQUERIMIENTOS §3.3 ═════════════════════════════════════════
    -- a1 · 2000 al 80 % → 2100 al alumno, tier 80, academy_id, net 1600
    begin
      bk := public.create_booking_line(S1, PA, array[slot]);
      select b.tier_split_pct, b.academy_id, b.total_amount into bkr from public.bookings b where b.id = bk;
      select p.* into pay from public.payments p where p.booking_id = bk;
      ok := pay.gross_amount = 2100 and pay.service_fee_amount = 100 and bkr.tier_split_pct = 80
            and bkr.academy_id = A and pay.tutor_net_amount = 1600 and pay.platform_fee_amount = 400
            and pay.tier_split_pct = 80 and bkr.total_amount = 2100;
      out := out || pg_temp.fila('a1 · 2000 al 80 %: cobra 2100, congela 80 y academy_id, net 1600', ok,
        format('gross=%s service=%s fee=%s net=%s tier_b=%s tier_p=%s academy_ok=%s total=%s',
               pay.gross_amount, pay.service_fee_amount, pay.platform_fee_amount, pay.tutor_net_amount,
               bkr.tier_split_pct, pay.tier_split_pct, bkr.academy_id = A, bkr.total_amount));

      -- a3 · cambiar commission_pct después no toca la reserva
      update public.academies set commission_pct = 50 where id = A;
      select b.tier_split_pct into bkr from public.bookings b where b.id = bk;
      select p.* into pay from public.payments p where p.booking_id = bk;
      out := out || pg_temp.fila('a3 · commission_pct 80→50 después: la reserva anterior no cambia',
        bkr.tier_split_pct = 80 and pay.tutor_net_amount = 1600 and pay.tier_split_pct = 80
          and pay.platform_fee_amount = 400 and pay.gross_amount = 2100,
        format('tier=%s net=%s fee=%s gross=%s', bkr.tier_split_pct, pay.tutor_net_amount,
               pay.platform_fee_amount, pay.gross_amount));
      update public.academies set commission_pct = 80 where id = A;

      -- a6 · aplicar_credito rechaza la oferta de academia (antes de cobrar)
      execute 'set local role authenticated';
      perform set_config('request.jwt.claims', json_build_object('sub', S1, 'role', 'authenticated')::text, true);
      perform set_config('request.jwt.claim.sub', S1::text, true);
      begin
        perform public.aplicar_credito(bk, gen_random_uuid());
        t := 'PASÓ';
      exception when others then t := sqlstate || ' ' || sqlerrm; end;
      begin
        perform public.comprar_regalo(PA, 'regalo-' || r || dom, null);
        t2 := 'PASÓ';
      exception when others then t2 := sqlstate || ' ' || sqlerrm; end;
      execute 'reset role';
      out := out || pg_temp.fila('a6 · aplicar_credito rechaza la reserva de academia',
        t like '23514%créditos no sirven%', t);
      out := out || pg_temp.fila('a6 · comprar_regalo rechaza la oferta de academia',
        t2 like '23514%no se pueden regalar%', t2);

      -- a2 · completada y con retención vencida: payout de la ACADEMIA, no del tutor
      perform public.confirm_payment(bk, true);
      update public.bookings set status = 'completed', completed_at = now() - interval '30 days' where id = bk;
      select p.* into pay from public.payments p where p.booking_id = bk;

      perform set_config('request.jwt.claims', json_build_object('sub', TA, 'role', 'authenticated')::text, true);
      perform set_config('request.jwt.claim.sub', TA::text, true);
      j := public.tutor_balance(7);
      v_po := public.build_payout_for_tutor(TA, 7);
      select count(*) into n from public.payout_items pi where pi.payment_id = pay.id;
      out := out || pg_temp.fila('a2 · NO sale en tutor_balance ni en build_payout_for_tutor del tutor',
        pay.status = 'paid' and j->'available' = '[]'::jsonb and j->'in_retention' = '[]'::jsonb
          and v_po is null and n = 0,
        format('pago=%s balance=%s payout_tutor=%s items=%s', pay.status, j, v_po, n));

      v_po := public.build_payout_for_academy(A, 7);
      select po2.tutor_id, po2.academy_id, po2.amount, po2.currency into po from public.payouts po2 where po2.id = v_po;
      select count(*) into n from public.payout_items pi where pi.payment_id = pay.id and pi.payout_id = v_po;
      out := out || pg_temp.fila('a2 · SÍ sale en build_payout_for_academy con beneficiario owner_id',
        v_po is not null and po.tutor_id = OA and po.academy_id = A and po.amount = 1600 and n = 1,
        format('payout=%s beneficiario_es_owner=%s academy_ok=%s amount=%s %s items=%s',
               v_po, po.tutor_id = OA, po.academy_id = A, po.amount, po.currency, n));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        out := out || pg_temp.fila('a1/a2/a3/a6 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- a4 · oferta privada: anon no, alumno fuera de la lista no, de la lista sí;
    --      create_booking_line rechaza al de fuera
    begin
      execute 'set local role anon';
      perform set_config('request.jwt.claims', '{"role":"anon"}', true);
      perform set_config('request.jwt.claim.sub', '', true);
      execute 'select count(*) from public.products where id = $1' into n using PPRIV;
      execute 'select count(*) from public.tutors_public' into n3;  -- que la vista no reviente como anon
      execute 'set local role authenticated';
      perform set_config('request.jwt.claims', json_build_object('sub', S2, 'role', 'authenticated')::text, true);
      perform set_config('request.jwt.claim.sub', S2::text, true);
      execute 'select count(*) from public.products where id = $1' into n2 using PPRIV;
      perform set_config('request.jwt.claims', json_build_object('sub', S1, 'role', 'authenticated')::text, true);
      perform set_config('request.jwt.claim.sub', S1::text, true);
      execute 'select count(*) from public.products where id = $1' into n3 using PPRIV;
      execute 'reset role';
      begin
        perform public.create_booking_line(S2, PPRIV, array[slot]);
        t := 'PASÓ';
      exception when others then t := sqlstate || ' ' || sqlerrm; end;
      begin
        bk := public.create_booking_line(S1, PPRIV, array[slot]);
        t2 := 'reservó';
      exception when others then t2 := sqlstate || ' ' || sqlerrm; end;
      out := out || pg_temp.fila('a4 · privada: anon 0, fuera de lista 0, de la lista 1',
        n = 0 and n2 = 0 and n3 = 1, format('anon=%s fuera=%s lista=%s', n, n2, n3));
      out := out || pg_temp.fila('a4 · create_booking_line rechaza al de fuera y deja al de la lista',
        t like '23514%solo para alumnos%' and t2 = 'reservó', format('fuera=[%s] lista=[%s]', t, t2));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        out := out || pg_temp.fila('a4 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- a5 · oferta a 0: sin tarjeta (confirm_credit_booking) y sin orden de pago
    begin
      bk := public.create_booking_line(S1, PFREE, array[slot]);
      t := public.confirm_credit_booking(bk, S1);
      select p.* into pay from public.payments p where p.booking_id = bk;
      update public.bookings set status = 'completed', completed_at = now() - interval '30 days' where id = bk;
      v_po := public.build_payout_for_academy(A, 7);
      select count(*) into n from public.payout_items pi where pi.payment_id = pay.id;
      select count(*) into n2 from public.payouts p2 where p2.academy_id = A;
      out := out || pg_temp.fila('a5 · gratis: confirma sin cobro y no genera orden de pago',
        t in ('confirmed', 'pending_acceptance') and pay.status = 'paid' and pay.gross_amount = 0
          and pay.service_fee_amount = 0 and v_po is null and n = 0 and n2 = 0,
        format('reserva=%s pago=%s gross=%s service=%s payout=%s items=%s payouts_A=%s',
               t, pay.status, pay.gross_amount, pay.service_fee_amount, v_po, n, n2));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        out := out || pg_temp.fila('a5 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- a7 · invariante gross = fee + net + service en las filas de este QA
    begin
      bk  := public.create_booking_line(S1, PA, array[slot]);
      bk2 := public.create_booking_line(S1, PFREE,
               array[(select g.slot_start from public.get_available_slots(PFREE, current_date, current_date + 30) g limit 1)]);
      select count(*), count(*) filter (where p.gross_amount <> p.platform_fee_amount + p.tutor_net_amount + p.service_fee_amount)
        into n, n2
        from public.payments p join public.bookings b on b.id = p.booking_id
       where b.student_id in (S1, S2);
      out := out || pg_temp.fila('a7 · invariante gross = fee + net + service (filas del QA)',
        n = 2 and n2 = 0, format('filas=%s rotas=%s', n, n2));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        out := out || pg_temp.fila('a7 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;
    select count(*), count(*) filter (where p.gross_amount <> p.platform_fee_amount + p.tutor_net_amount + p.service_fee_amount)
      into n, n2
      from public.payments p join public.bookings b on b.id = p.booking_id
     where b.academy_id is not null;
    out := out || pg_temp.fila('a7 · invariante en TODOS los pagos de academia ya en dev',
      n2 = 0, format('filas=%s rotas=%s', n, n2));
    out := out || pg_temp.fila('a8 · db:types, typecheck, lint, check:* (npm; no es SQL)', null,
      'lo corre el orquestador');

    -- ═══ (b) AISLAMIENTO ═════════════════════════════════════════════════
    -- f: nombre · b: llamada con la academia B · a: la misma sobre A (control)
    calls := jsonb_build_array(
      jsonb_build_object('f', 'academia_ficha',
        'b', format('select public.academia_ficha(%L)', B),
        'a', format('select public.academia_ficha(%L)', A)),
      jsonb_build_object('f', 'academia_resumen',
        'b', format('select public.academia_resumen(%L)', B),
        'a', format('select public.academia_resumen(%L)', A)),
      jsonb_build_object('f', 'academia_tutores',
        'b', format('select public.academia_tutores(%L)', B),
        'a', format('select public.academia_tutores(%L)', A)),
      jsonb_build_object('f', 'academia_alumnos',
        'b', format('select public.academia_alumnos(%L)', B),
        'a', format('select public.academia_alumnos(%L)', A)),
      jsonb_build_object('f', 'academia_ofertas',
        'b', format('select public.academia_ofertas(%L)', B),
        'a', format('select public.academia_ofertas(%L)', A)),
      jsonb_build_object('f', 'academia_horarios',
        'b', format('select public.academia_horarios(%L, %L)', B, TB),
        'a', format('select public.academia_horarios(%L, %L)', A, TA)),
      jsonb_build_object('f', 'academia_peticiones',
        'b', format('select public.academia_peticiones(%L)', B),
        'a', format('select public.academia_peticiones(%L)', A)),
      jsonb_build_object('f', 'academia_reservas',
        'b', format('select public.academia_reservas(%L, ''{}''::jsonb)', B),
        'a', format('select public.academia_reservas(%L, ''{}''::jsonb)', A)),
      jsonb_build_object('f', 'academia_ingresos',
        'b', format('select public.academia_ingresos(%L, null, null)', B),
        'a', format('select public.academia_ingresos(%L, null, null)', A)),
      jsonb_build_object('f', 'academia_proponer_perfil',
        'b', format('select public.academia_proponer_perfil(%L, ''{"tagline":"QA"}''::jsonb)', B),
        'a', format('select public.academia_proponer_perfil(%L, ''{"tagline":"QA"}''::jsonb)', A)),
      jsonb_build_object('f', 'academia_invitar_alumnos',
        'b', format('select public.academia_invitar_alumnos(%L, array[%L])', B, 'inv-' || r || dom),
        'a', format('select public.academia_invitar_alumnos(%L, array[%L])', A, 'inv-' || r || dom)),
      jsonb_build_object('f', 'academia_baja_alumno',
        'b', format('select public.academia_baja_alumno(%L, %L)', B, MB),
        'a', format('select public.academia_baja_alumno(%L, %L)', A, MA)),
      jsonb_build_object('f', 'academia_invitar_tutor',
        'b', format('select public.academia_invitar_tutor(%L, %L)', B, 'tinv-' || r || dom),
        'a', format('select public.academia_invitar_tutor(%L, %L)', A, 'tinv-' || r || dom)),
      jsonb_build_object('f', 'academia_editar_tutor',
        'b', format('select public.academia_editar_tutor(%L, %L, ''{"headline":"QA"}''::jsonb)', B, TB),
        'a', format('select public.academia_editar_tutor(%L, %L, ''{"headline":"QA"}''::jsonb)', A, TA)),
      jsonb_build_object('f', 'academia_baja_tutor',
        'b', format('select public.academia_baja_tutor(%L, %L)', B, TB),
        'a', format('select public.academia_baja_tutor(%L, %L)', A, TA))
    );

    for cl in select * from jsonb_array_elements(calls) loop
      det := '';
      todos_ok := true;

      -- owner de A con el id de B → 42501
      execute 'set local role authenticated';
      perform set_config('request.jwt.claims', json_build_object('sub', OA, 'role', 'authenticated')::text, true);
      perform set_config('request.jwt.claim.sub', OA::text, true);
      begin
        execute cl->>'b';
        st := 'OK';
        raise exception 'ROLLBACK_OK';
      exception when others then
        if sqlerrm <> 'ROLLBACK_OK' then st := sqlstate; end if;
      end;
      todos_ok := todos_ok and st = '42501';
      det := det || 'ownerA→B=' || st;

      -- owner de A sobre A (control: tiene que pasar)
      begin
        execute cl->>'a';
        st := 'OK';
        raise exception 'ROLLBACK_OK';
      exception when others then
        if sqlerrm <> 'ROLLBACK_OK' then st := sqlstate || ' ' || sqlerrm; end if;
      end;
      todos_ok := todos_ok and st = 'OK';
      det := det || ' · ownerA→A=' || st;

      -- admin de EY sobre B → pasa
      perform set_config('request.jwt.claims', json_build_object('sub', ADM, 'role', 'authenticated')::text, true);
      perform set_config('request.jwt.claim.sub', ADM::text, true);
      begin
        execute cl->>'b';
        st := 'OK';
        raise exception 'ROLLBACK_OK';
      exception when others then
        if sqlerrm <> 'ROLLBACK_OK' then st := sqlstate || ' ' || sqlerrm; end if;
      end;
      todos_ok := todos_ok and st = 'OK';
      det := det || ' · adminEY→B=' || st;

      -- anon → 42501
      execute 'set local role anon';
      perform set_config('request.jwt.claims', '{"role":"anon"}', true);
      perform set_config('request.jwt.claim.sub', '', true);
      begin
        execute cl->>'b';
        st := 'OK';
        raise exception 'ROLLBACK_OK';
      exception when others then
        if sqlerrm <> 'ROLLBACK_OK' then st := sqlstate; end if;
      end;
      todos_ok := todos_ok and st = '42501';
      det := det || ' · anon=' || st;

      execute 'reset role';
      out := out || pg_temp.fila('b · ' || (cl->>'f'), todos_ok, det);
    end loop;

    -- b · la puerta de storage (devuelve boolean, no lanza)
    begin
      execute 'set local role authenticated';
      perform set_config('request.jwt.claims', json_build_object('sub', OA, 'role', 'authenticated')::text, true);
      perform set_config('request.jwt.claim.sub', OA::text, true);
      t := public.academia_puede_escribir_imagen(B::text)::text || '/' || public.academia_puede_escribir_imagen(A::text)::text;
      perform set_config('request.jwt.claims', json_build_object('sub', ADM, 'role', 'authenticated')::text, true);
      perform set_config('request.jwt.claim.sub', ADM::text, true);
      t := t || '/' || public.academia_puede_escribir_imagen(B::text)::text;
      execute 'set local role anon';
      perform set_config('request.jwt.claims', '{"role":"anon"}', true);
      perform set_config('request.jwt.claim.sub', '', true);
      begin
        perform public.academia_puede_escribir_imagen(B::text);
        t2 := 'OK';
      exception when others then t2 := sqlstate; end;
      execute 'reset role';
      out := out || pg_temp.fila('b · academia_puede_escribir_imagen (ownerA→B / ownerA→A / adminEY→B ; anon)',
        t = 'false/true/true' and t2 = '42501', t || ' ; anon=' || t2);
    exception when others then
      execute 'reset role';
      out := out || pg_temp.fila('b · academia_puede_escribir_imagen', false, sqlstate || ' ' || sqlerrm);
    end;

    -- b · la puerta cierra al owner de una academia SUSPENDIDA y abre la draft
    begin
      update public.academies set status = 'suspended' where id = A;
      execute 'set local role authenticated';
      perform set_config('request.jwt.claims', json_build_object('sub', OA, 'role', 'authenticated')::text, true);
      perform set_config('request.jwt.claim.sub', OA::text, true);
      begin perform public.academia_ficha(A); t := 'OK'; exception when others then t := sqlstate; end;
      execute 'reset role';
      update public.academies set status = 'draft' where id = A;
      execute 'set local role authenticated';
      begin perform public.academia_ficha(A); t2 := 'OK'; exception when others then t2 := sqlstate || ' ' || sqlerrm; end;
      execute 'reset role';
      out := out || pg_temp.fila('b · owner de academia suspendida → 42501; en draft → entra',
        t = '42501' and t2 = 'OK', format('suspendida=%s draft=%s', t, t2));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        out := out || pg_temp.fila('b · suspendida/draft', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- ═══ (c) AGUJERO 1 · RA-05 ═══════════════════════════════════════════
    begin
      execute 'set local role authenticated';
      perform set_config('request.jwt.claims', json_build_object('sub', TA, 'role', 'authenticated')::text, true);
      perform set_config('request.jwt.claim.sub', TA::text, true);
      execute 'update public.products set price_amount = 1, visibility = ''private'' where id = $1' using PA;
      get diagnostics n = row_count;
      begin
        execute 'insert into public.products (tutor_id, academy_id, title, pricing_model, price_amount, currency, session_duration_min)
                 values ($1, $2, ''QA hack'', ''per_session'', 1, ''USD'', 60)' using TA, A;
        t := 'INSERTÓ';
      exception when others then t := sqlstate || ' ' || sqlerrm; end;
      execute 'delete from public.products where id = $1' using PA;
      get diagnostics n2 = row_count;
      execute 'reset role';
      select count(*) into n3 from public.products p
       where p.id = PA and p.price_amount = 2000 and p.visibility = 'public' and p.status = 'active';
      out := out || pg_temp.fila('c · tutor de academia: update/insert/delete sobre products de su academia bloqueados',
        n = 0 and n2 = 0 and n3 = 1 and t like '42501%',
        format('update_filas=%s insert=[%s] delete_filas=%s oferta_intacta=%s', n, t, n2, n3 = 1));
    exception when others then
      execute 'reset role';
      out := out || pg_temp.fila('c · tutor de academia', false, sqlstate || ' ' || sqlerrm);
    end;

    begin
      execute 'set local role authenticated';
      perform set_config('request.jwt.claims', json_build_object('sub', TI, 'role', 'authenticated')::text, true);
      perform set_config('request.jwt.claim.sub', TI::text, true);
      execute 'insert into public.products (tutor_id, title, pricing_model, price_amount, currency, session_duration_min)
               values ($1, ''QA indep'', ''per_session'', 1500, ''USD'', 60) returning id' into u using TI;
      execute 'update public.products set price_amount = 1700 where id = $1' using u;
      get diagnostics n = row_count;
      execute 'delete from public.products where id = $1' using u;
      get diagnostics n2 = row_count;
      execute 'reset role';
      out := out || pg_temp.fila('c · tutor independiente: insert/update/delete de las suyas permitidos',
        u is not null and n = 1 and n2 = 1, format('insert=%s update_filas=%s delete_filas=%s', u is not null, n, n2));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        execute 'reset role';
        out := out || pg_temp.fila('c · tutor independiente', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- ═══ (d) AGUJERO 2 · RA-20 ═══════════════════════════════════════════
    begin
      execute 'set local role anon';
      perform set_config('request.jwt.claims', '{"role":"anon"}', true);
      perform set_config('request.jwt.claim.sub', '', true);
      execute 'select count(*) from public.products where id = $1' into n using PA;
      execute 'reset role';
      update public.academies set status = 'suspended' where id = A;
      execute 'set local role anon';
      execute 'select count(*) from public.products where id = $1' into n2 using PA;
      execute 'set local role authenticated';
      perform set_config('request.jwt.claims', json_build_object('sub', S2, 'role', 'authenticated')::text, true);
      perform set_config('request.jwt.claim.sub', S2::text, true);
      execute 'select count(*) from public.products where id = $1' into n3 using PA;
      execute 'reset role';
      begin
        perform public.create_booking_line(S1, PA, array[slot]);
        t := 'PASÓ';
      exception when others then t := sqlstate || ' ' || sqlerrm; end;
      out := out || pg_temp.fila('d · oferta pública de academia: activa la ve anon; suspendida no (anon ni authenticated) y no se reserva',
        n = 1 and n2 = 0 and n3 = 0 and t like '23514%no admite reservas%',
        format('activa_anon=%s suspendida_anon=%s suspendida_auth=%s reserva=[%s]', n, n2, n3, t));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        execute 'reset role';
        out := out || pg_temp.fila('d · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;
    -- d · y en borrador tampoco
    begin
      update public.academies set status = 'draft' where id = A;
      execute 'set local role anon';
      perform set_config('request.jwt.claims', '{"role":"anon"}', true);
      perform set_config('request.jwt.claim.sub', '', true);
      execute 'select count(*) from public.products where id = $1' into n using PA;
      execute 'reset role';
      begin
        perform public.create_booking_line(S1, PA, array[slot]);
        t := 'PASÓ';
      exception when others then t := sqlstate || ' ' || sqlerrm; end;
      out := out || pg_temp.fila('d · academia en draft: anon no ve la oferta y no se reserva',
        n = 0 and t like '23514%no admite reservas%', format('anon=%s reserva=[%s]', n, t));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        execute 'reset role';
        out := out || pg_temp.fila('d · draft', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- ═══ (e) ATERRIZAJE ══════════════════════════════════════════════════
    insert into public.academies (name, slug, status, owner_id, commission_pct)
    values ('QA Academia C ' || r, 'qa-c-' || r, 'draft', null, 80) returning id into C;
    insert into public.academy_members (academy_id, email, role, status)
    values (C, 'eadm-' || r || dom, 'admin', 'invited'),
           (C, 'ealu-' || r || dom, 'student', 'invited'),
           (C, 'etut-' || r || dom, 'tutor', 'invited'),
           (C, 'ealu2-' || r || dom, 'student', 'invited');

    -- e1 · administrador (alta ya confirmada → handle_new_user)
    begin
      u := pg_temp.mk_user('eadm-' || r || dom, true);
      select a.owner_id = u and a.status = 'active' into ok from public.academies a where a.id = C;
      select count(*) into n from public.academy_members m
       where m.academy_id = C and m.role = 'admin' and m.profile_id = u and m.status = 'active';
      select a.status::text into t from public.academies a where a.id = C;
      out := out || pg_temp.fila('e1 · invitado admin se registra → owner_id y draft→active',
        ok and n = 1, format('owner_ok=%s status=%s miembro_activo=%s', ok, t, n));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        out := out || pg_temp.fila('e1 · admin', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- e2 · alumno
    begin
      u := pg_temp.mk_user('ealu-' || r || dom, true);
      select count(*) into n from public.academy_members m
       where m.academy_id = C and m.role = 'student' and m.profile_id = u and m.status = 'active'
         and m.accepted_at is not null;
      out := out || pg_temp.fila('e2 · invitado alumno se registra → active con profile_id', n = 1, 'filas=' || n);
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        out := out || pg_temp.fila('e2 · alumno', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- e3 · tutor
    begin
      u := pg_temp.mk_user('etut-' || r || dom, true);
      select count(*) into n from public.tutor_profiles tp
       where tp.profile_id = u and tp.academy_id = C and tp.approval_status = 'pending';
      select count(*) into n2 from public.academy_members m
       where m.academy_id = C and m.role = 'tutor' and m.profile_id = u and m.status = 'active';
      select count(*) into n3 from public.user_roles ur where ur.user_id = u and ur.role = 'tutor';
      out := out || pg_temp.fila('e3 · invitado tutor se registra → tutor_profiles.academy_id (pending), sin rol tutor',
        n = 1 and n2 = 1 and n3 = 0, format('tutor_profile=%s miembro_activo=%s rol_tutor=%s', n, n2, n3));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        out := out || pg_temp.fila('e3 · tutor', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- e4 · alta SIN confirmar no aterriza; la confirmación (UPDATE) sí
    begin
      u := pg_temp.mk_user('ealu2-' || r || dom, false);
      select count(*) into n from public.academy_members m
       where m.academy_id = C and m.email = 'ealu2-' || r || dom and m.status = 'invited' and m.profile_id is null;
      update auth.users set email_confirmed_at = now() where id = u;
      select count(*) into n2 from public.academy_members m
       where m.academy_id = C and m.email = 'ealu2-' || r || dom and m.status = 'active' and m.profile_id = u;
      out := out || pg_temp.fila('e4 · sin confirmar no aterriza; al confirmar (notify_email_confirmed) sí',
        n = 1 and n2 = 1, format('antes_invited=%s despues_active=%s', n, n2));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        out := out || pg_temp.fila('e4 · confirmación', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- e5 · una excepción DENTRO del aterrizaje no bloquea ni el alta ni la confirmación
    begin
      execute $f$
        create or replace function public.aterrizar_invitaciones_academia(p_uid uuid, p_email text)
        returns integer language plpgsql security definer set search_path = '' as $b$
        begin raise exception 'QA: aterrizaje roto a propósito'; end $b$
      $f$;
      begin
        u := pg_temp.mk_user('eadm-' || r || dom, true);
        t := 'alta OK';
      exception when others then t := 'ALTA BLOQUEADA: ' || sqlstate || ' ' || sqlerrm; end;
      begin
        u2 := pg_temp.mk_user('ealu-' || r || dom, false);
        update auth.users set email_confirmed_at = now() where id = u2;
        t2 := 'confirmación OK';
      exception when others then t2 := 'CONFIRMACIÓN BLOQUEADA: ' || sqlstate || ' ' || sqlerrm; end;
      select count(*) into n from public.profiles p where p.id in (u, u2);
      select count(*) into n2 from public.academy_members m
       where m.academy_id = C and m.status = 'invited' and m.email in ('eadm-' || r || dom, 'ealu-' || r || dom);
      select count(*) into n3 from auth.users au where au.id = u2 and au.email_confirmed_at is not null;
      out := out || pg_temp.fila('e5 · excepción en el aterrizaje: el alta y la confirmación pasan, la invitación queda invited',
        t = 'alta OK' and t2 = 'confirmación OK' and n = 2 and n2 = 2 and n3 = 1,
        format('%s · %s · perfiles=%s invitaciones_siguen=%s confirmado=%s', t, t2, n, n2, n3));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        out := out || pg_temp.fila('e5 · excepción', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- ═══ (f) admin_asignar_administrador a un correo SIN cuenta ══════════
    begin
      execute 'set local role authenticated';
      perform set_config('request.jwt.claims', json_build_object('sub', OA, 'role', 'authenticated')::text, true);
      perform set_config('request.jwt.claim.sub', OA::text, true);
      begin
        perform public.admin_asignar_administrador(A, 'nuevo-' || r || dom);
        t2 := 'PASÓ';
      exception when others then t2 := sqlstate; end;
      perform set_config('request.jwt.claims', json_build_object('sub', ADM, 'role', 'authenticated')::text, true);
      perform set_config('request.jwt.claim.sub', ADM::text, true);
      t := public.admin_asignar_administrador(A, 'nuevo-' || r || dom);
      execute 'reset role';
      select ac.owner_id = OA into ok from public.academies ac where ac.id = A;
      select count(*) into n from public.academy_members m
       where m.academy_id = A and m.role = 'admin' and m.profile_id = OA and m.status = 'active';
      select count(*) into n2 from public.academy_members m
       where m.academy_id = A and m.role = 'admin' and m.email = 'nuevo-' || r || dom and m.status = 'invited';
      out := out || pg_temp.fila('f · correo sin cuenta: devuelve invitado, owner_id y admin activo intactos',
        t = 'invitado' and ok and n = 1 and n2 = 1,
        format('ret=%s owner_sigue=%s admin_activo=%s invitacion=%s', t, ok, n, n2));
      out := out || pg_temp.fila('f · el owner de la academia no puede llamar admin_asignar_administrador',
        t2 = '42501', t2);

      -- y cuando el nuevo se registra, el relevo se hace entonces
      u := pg_temp.mk_user('nuevo-' || r || dom, true);
      select ac.owner_id = u into ok from public.academies ac where ac.id = A;
      select count(*) into n from public.academy_members m
       where m.academy_id = A and m.role = 'admin' and m.profile_id = OA and m.status = 'removed';
      select count(*) into n2 from public.academy_members m
       where m.academy_id = A and m.role = 'admin' and m.status = 'active';
      out := out || pg_temp.fila('f · al registrarse el nuevo: pasa a owner, el anterior removed, un solo admin activo',
        ok and n = 1 and n2 = 1, format('owner_nuevo=%s anterior_removed=%s activos=%s', ok, n, n2));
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
