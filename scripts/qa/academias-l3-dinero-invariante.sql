-- ============================================================================
-- QA del Lote 3 de academias · INVARIANTE DEL DINERO de las reservas de siempre
-- (docs/PLAN-CIERRE-ACADEMIAS.md §3 «Lote 3» y §6). Es el de L2
-- (scripts/qa/academias-l2-dinero-invariante.sql, I1–I12, sin tocar) AMPLIADO
-- con lo que reescribe 20261209180000_l3_agenda_asignada.sql para todos:
-- create_booking_line (precio, cargo por servicio y el invariante
-- gross = platform_fee + tutor_net + service_fee), confirm_payment (confirmed o
-- pending_acceptance según auto-aceptar), notify_booking / notify_payment
-- (NTF-04/05/07/09/17b) y proponer_reagenda (rejilla de get_available_slots).
-- Contra la BD de DEV, SIN dejar datos.
--
--   set -a; . ./.env.local; set +a
--   npx supabase db query --remote --yes -f scripts/qa/academias-l3-dinero-invariante.sql
--
-- ⚠️ SE CORRE DOS VECES: ANTES y DESPUÉS de aplicar
-- `20261209180000_l3_agenda_asignada.sql`. Las dos corridas tienen que dar TODO
-- en PASS y la columna `detalle` IDÉNTICA. Por eso este fichero no toca ningún
-- objeto nuevo del L3 (ni `p_asignada`, ni `mandatory`, ni las academia_*):
-- solo alumno y tutor INDEPENDIENTES, sin academia, y create_booking_line con
-- sus TRES argumentos de siempre (los que usan create_booking y create_order).
-- El `detalle` no lleva ids ni horas: solo importes, estados y recuentos.
--
-- Esperado según RN-37 (`src/lib/policy.ts`: corte 24 h; alumno ≥ 24 h → 100,
-- alumno < 24 h → 50, tutor → 100) y A8 (el % sobre lo que aún no se devolvió).
-- Oferta de 2000 USD: el alumno paga 2100 (5 % de servicio, regla de oro 2) y
-- el reembolso se calcula sobre ese bruto.
--
-- ── CÓMO NO DEJA NADA ───────────────────────────────────────────────────────
-- Igual que scripts/qa/academias.sql: un bloque `begin … exception` que SIEMPRE
-- sale por excepción ('ROLLBACK_OK'), con un sub-bloque revertido por caso. El
-- informe vive en una variable plpgsql. Las peticiones de pg_net que pudiera
-- encolar un trigger se deshacen con la transacción.
-- ============================================================================

create or replace function pg_temp.mk_user(p_email text)
returns uuid language plpgsql as $$
declare v uuid := gen_random_uuid();
begin
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password,
                          email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
                          created_at, updated_at)
  values ('00000000-0000-0000-0000-000000000000', v, 'authenticated', 'authenticated',
          p_email, '', now(),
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

-- Fija la identidad de PostgREST (se llama como postgres, ANTES del set role).
create or replace function pg_temp.claims(p_uid uuid)
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', p_uid::text, true);
end $$;

-- Una reserva 1:1 del producto con su única sesión movida a `p_inicio`.
-- p_pagar: confirma el cobro simulado (paid).
create or replace function pg_temp.reserva(p_alumno uuid, p_prod uuid, p_slot timestamptz,
                                           p_inicio timestamptz, p_pagar boolean)
returns uuid language plpgsql as $$
declare v uuid;
begin
  v := public.create_booking_line(p_alumno, p_prod, array[p_slot]);
  update public.sessions set start_at = p_inicio, end_at = p_inicio + interval '60 minutes'
   where booking_id = v;
  if p_pagar then
    perform public.confirm_payment(v, true);
  end if;
  return v;
end $$;

-- Lo que se compara de politica_de_baja: SOLO las claves que ya existían.
create or replace function pg_temp.pol_txt(j jsonb)
returns text language sql as $$
  select format('permitida=%s motivo=%s es_tutor=%s pct=%s total=%s ya=%s mover=%s tramos=%s reagendada=%s',
                j->>'permitida', coalesce(j->>'motivo', '-'), coalesce(j->>'es_tutor', '-'),
                coalesce(j->>'pct', '-'), coalesce(j->>'reembolso_total', '-'),
                coalesce(j->>'ya_devuelto', '-'), coalesce(j->>'a_devolver', '-'),
                coalesce(j->>'tramos', '-'), coalesce(j->>'reagendada', '-'))
$$;

create or replace function pg_temp.qa() returns jsonb language plpgsql as $$
declare
  out   jsonb := '[]'::jsonb;
  r     text := substr(replace(gen_random_uuid()::text, '-', ''), 1, 8);
  dom   text := '@qa-l3-dinero.test';
  TI uuid; S1 uuid; S3 uuid;
  PI uuid; PH uuid; PK uuid; PM uuid; PZ uuid;
  slots timestamptz[];
  bk2   uuid;
  ses   uuid;
  t2    text;
  bkr   record;
  slot  timestamptz;
  lejos timestamptz := date_trunc('minute', now()) + interval '48 hours';
  cerca timestamptz := date_trunc('minute', now()) + interval '10 hours';
  bk    uuid;
  j     jsonb;
  j2    jsonb;
  pay   record;
  bst   text;
  n     int;
  n2    int;
  n3    int;
  t     text;
  ts    timestamptz;
begin
  begin
    -- ═══ PREPARACIÓN (como postgres) ══════════════════════════════════════
    TI := pg_temp.mk_user('ti-' || r || dom);
    S1 := pg_temp.mk_user('s1-' || r || dom);
    S3 := pg_temp.mk_user('s3-' || r || dom);   -- un tercero, sin nada que ver

    insert into public.tutor_profiles (profile_id, academy_id, approval_status, display_name)
    values (TI, null, 'approved', 'QA Tutor Indep');
    insert into public.user_roles (user_id, role) values (TI, 'tutor') on conflict do nothing;
    insert into public.availability_rules (tutor_id, weekday, start_time, end_time)
    select TI, d, '00:00', '23:59' from generate_series(0, 6) d;

    insert into public.products (tutor_id, title, pricing_model, price_amount, currency,
                                 session_duration_min, status, visibility)
    values (TI, 'QA indep ' || r, 'per_session', 2000, 'USD', 60, 'active', 'public')
    returning id into PI;

    -- L3 · por hora (90 min), paquete de 3, otra que NO auto-acepta y una gratis.
    insert into public.products (tutor_id, title, pricing_model, price_amount, currency,
                                 session_duration_min, status, visibility)
    values (TI, 'QA indep por hora ' || r, 'per_hour', 3000, 'USD', 90, 'active', 'public')
    returning id into PH;
    insert into public.products (tutor_id, title, pricing_model, price_amount, currency,
                                 session_duration_min, package_num_sessions, status, visibility)
    values (TI, 'QA indep paquete ' || r, 'per_package', 6000, 'USD', 60, 3, 'active', 'public')
    returning id into PK;
    insert into public.products (tutor_id, title, pricing_model, price_amount, currency,
                                 session_duration_min, status, visibility, auto_accept_bookings)
    values (TI, 'QA indep manual ' || r, 'per_session', 2000, 'USD', 60, 'active', 'public', false)
    returning id into PM;
    insert into public.products (tutor_id, title, pricing_model, price_amount, currency,
                                 session_duration_min, status, visibility, auto_accept_bookings)
    values (TI, 'QA indep gratis ' || r, 'per_session', 0, 'USD', 60, 'active', 'public', true)
    returning id into PZ;
    update public.products set auto_accept_bookings = true where id = PI;

    select g.slot_start into slot
      from public.get_available_slots(PI, current_date, current_date + 30) g limit 1;
    if slot is null then
      raise exception 'PREPARACION: get_available_slots no da huecos al tutor independiente';
    end if;

    -- ═══ politica_de_baja ══════════════════════════════════════════════════
    -- I1 · alumno, pagada, sesión a 48 h → 100 % de 2100
    begin
      bk := pg_temp.reserva(S1, PI, slot, lejos, true);
      perform pg_temp.claims(S1); execute 'set local role authenticated';
      j := public.politica_de_baja(bk);
      execute 'reset role';
      out := out || pg_temp.fila('I1 · alumno ≥ 24 h, pagada: 100 % de 2100',
        (j->>'permitida')::boolean and not (j->>'es_tutor')::boolean and (j->>'pct')::int = 100
          and (j->>'reembolso_total')::bigint = 2100 and (j->>'ya_devuelto')::bigint = 0
          and (j->>'a_devolver')::bigint = 2100 and not (j->>'tramos')::boolean
          and not (j->>'reagendada')::boolean,
        pg_temp.pol_txt(j));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        out := out || pg_temp.fila('I1 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- I2 · alumno, pagada, sesión a 10 h → 50 % = 1050
    begin
      bk := pg_temp.reserva(S1, PI, slot, cerca, true);
      perform pg_temp.claims(S1); execute 'set local role authenticated';
      j := public.politica_de_baja(bk);
      execute 'reset role';
      out := out || pg_temp.fila('I2 · alumno < 24 h, pagada: 50 % = 1050',
        (j->>'permitida')::boolean and not (j->>'es_tutor')::boolean and (j->>'pct')::int = 50
          and (j->>'reembolso_total')::bigint = 1050 and (j->>'a_devolver')::bigint = 1050,
        pg_temp.pol_txt(j));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        out := out || pg_temp.fila('I2 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- I3 · tutor, pagada, sesión a 10 h → 100 % = 2100
    begin
      bk := pg_temp.reserva(S1, PI, slot, cerca, true);
      perform pg_temp.claims(TI); execute 'set local role authenticated';
      j := public.politica_de_baja(bk);
      execute 'reset role';
      out := out || pg_temp.fila('I3 · tutor < 24 h, pagada: 100 % = 2100',
        (j->>'permitida')::boolean and (j->>'es_tutor')::boolean and (j->>'pct')::int = 100
          and (j->>'reembolso_total')::bigint = 2100 and (j->>'a_devolver')::bigint = 2100
          and not (j->>'tramos')::boolean,
        pg_temp.pol_txt(j));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        out := out || pg_temp.fila('I3 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- I4 · un tercero → no permitida, con el texto de siempre
    begin
      bk := pg_temp.reserva(S1, PI, slot, lejos, true);
      perform pg_temp.claims(S3); execute 'set local role authenticated';
      j := public.politica_de_baja(bk);
      execute 'reset role';
      out := out || pg_temp.fila('I4 · tercero: no permitida, «reserva no cancelable o inexistente»',
        not (j->>'permitida')::boolean and j->>'motivo' = 'reserva no cancelable o inexistente',
        pg_temp.pol_txt(j));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        out := out || pg_temp.fila('I4 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- I5 · alumno, SIN pagar (pending_payment) → permitida, 100 %, nada que devolver
    begin
      bk := pg_temp.reserva(S1, PI, slot, lejos, false);
      perform pg_temp.claims(S1); execute 'set local role authenticated';
      j := public.politica_de_baja(bk);
      execute 'reset role';
      out := out || pg_temp.fila('I5 · alumno, pending_payment: permitida, 100 %, total 0',
        (j->>'permitida')::boolean and (j->>'pct')::int = 100
          and (j->>'reembolso_total')::bigint = 0 and (j->>'a_devolver')::bigint = 0,
        pg_temp.pol_txt(j));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        out := out || pg_temp.fila('I5 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- I6 · completada → ni alumno ni tutor
    begin
      bk := pg_temp.reserva(S1, PI, slot, lejos, true);
      update public.bookings set status = 'completed', completed_at = now() where id = bk;
      perform pg_temp.claims(S1); execute 'set local role authenticated';
      j := public.politica_de_baja(bk);
      execute 'reset role';
      perform pg_temp.claims(TI); execute 'set local role authenticated';
      j2 := public.politica_de_baja(bk);
      execute 'reset role';
      t := pg_temp.pol_txt(j2);
      out := out || pg_temp.fila('I6 · completada: no permitida para alumno ni tutor',
        not (j->>'permitida')::boolean and t like 'permitida=false%',
        pg_temp.pol_txt(j) || ' | tutor: ' || t);
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        execute 'reset role';
        out := out || pg_temp.fila('I6 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- I7 · A8: ya se devolvieron 500; alumno < 24 h → 500 + round(1600 · 0,5) = 1300
    begin
      bk := pg_temp.reserva(S1, PI, slot, cerca, true);
      update public.payments set refunded_amount = 500, status = 'partially_refunded'
       where booking_id = bk;
      perform pg_temp.claims(S1); execute 'set local role authenticated';
      j := public.politica_de_baja(bk);
      execute 'reset role';
      out := out || pg_temp.fila('I7 · A8: con 500 ya devueltos, alumno < 24 h → total 1300, mover 800',
        (j->>'permitida')::boolean and (j->>'pct')::int = 50 and (j->>'reembolso_total')::bigint = 1300
          and (j->>'ya_devuelto')::bigint = 500 and (j->>'a_devolver')::bigint = 800,
        pg_temp.pol_txt(j));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        out := out || pg_temp.fila('I7 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- ═══ cancel_booking ════════════════════════════════════════════════════
    -- I8 · alumno < 24 h: 50 %, 1050, partially_refunded, reserva y sesión canceladas
    begin
      bk := pg_temp.reserva(S1, PI, slot, cerca, true);
      perform pg_temp.claims(S1); execute 'set local role authenticated';
      j := public.cancel_booking(bk, 'QA invariante');
      execute 'reset role';
      select p.status::text as st, p.refunded_amount, p.gross_amount into pay
        from public.payments p where p.booking_id = bk;
      select b.status::text into bst from public.bookings b where b.id = bk;
      select count(*) into n from public.sessions s where s.booking_id = bk and s.status = 'cancelled';
      out := out || pg_temp.fila('I8 · cancel_booking alumno < 24 h: 50 % = 1050',
        (j->>'refund_pct')::int = 50 and (j->>'refund_amount')::bigint = 1050
          and not (j->>'tramos')::boolean and pay.st = 'partially_refunded'
          and pay.refunded_amount = 1050 and pay.gross_amount = 2100
          and bst = 'cancelled' and n = 1,
        format('pct=%s amount=%s cash=%s tramos=%s pago=%s devuelto=%s gross=%s reserva=%s ses_canc=%s',
               j->>'refund_pct', j->>'refund_amount', j->>'refund_cash', j->>'tramos',
               pay.st, pay.refunded_amount, pay.gross_amount, bst, n));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        execute 'reset role';
        out := out || pg_temp.fila('I8 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- I9 · alumno ≥ 24 h: 100 %, 2100, refunded
    begin
      bk := pg_temp.reserva(S1, PI, slot, lejos, true);
      perform pg_temp.claims(S1); execute 'set local role authenticated';
      j := public.cancel_booking(bk, null);
      execute 'reset role';
      select p.status::text as st, p.refunded_amount into pay from public.payments p where p.booking_id = bk;
      select b.status::text into bst from public.bookings b where b.id = bk;
      out := out || pg_temp.fila('I9 · cancel_booking alumno ≥ 24 h: 100 % = 2100',
        (j->>'refund_pct')::int = 100 and (j->>'refund_amount')::bigint = 2100
          and pay.st = 'refunded' and pay.refunded_amount = 2100 and bst = 'cancelled',
        format('pct=%s amount=%s pago=%s devuelto=%s reserva=%s',
               j->>'refund_pct', j->>'refund_amount', pay.st, pay.refunded_amount, bst));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        execute 'reset role';
        out := out || pg_temp.fila('I9 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- I10 · tutor < 24 h: 100 %, 2100, refunded
    begin
      bk := pg_temp.reserva(S1, PI, slot, cerca, true);
      perform pg_temp.claims(TI); execute 'set local role authenticated';
      j := public.cancel_booking(bk, 'QA tutor');
      execute 'reset role';
      select p.status::text as st, p.refunded_amount into pay from public.payments p where p.booking_id = bk;
      select b.status::text into bst from public.bookings b where b.id = bk;
      out := out || pg_temp.fila('I10 · cancel_booking tutor < 24 h: 100 % = 2100',
        (j->>'refund_pct')::int = 100 and (j->>'refund_amount')::bigint = 2100
          and pay.st = 'refunded' and pay.refunded_amount = 2100 and bst = 'cancelled',
        format('pct=%s amount=%s pago=%s devuelto=%s reserva=%s',
               j->>'refund_pct', j->>'refund_amount', pay.st, pay.refunded_amount, bst));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        execute 'reset role';
        out := out || pg_temp.fila('I10 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- I11 · un tercero no cancela (23514, texto de siempre) y nada cambia
    begin
      bk := pg_temp.reserva(S1, PI, slot, lejos, true);
      perform pg_temp.claims(S3); execute 'set local role authenticated';
      begin
        perform public.cancel_booking(bk, null);
        t := 'PASÓ';
      exception when others then t := sqlstate || ' ' || sqlerrm; end;
      execute 'reset role';
      select p.status::text as st, p.refunded_amount into pay from public.payments p where p.booking_id = bk;
      select b.status::text into bst from public.bookings b where b.id = bk;
      out := out || pg_temp.fila('I11 · cancel_booking de un tercero: 23514 y la reserva intacta',
        t = '23514 reserva no cancelable o inexistente' and pay.st = 'paid'
          and pay.refunded_amount = 0 and bst in ('confirmed', 'pending_acceptance'),
        format('err=[%s] pago=%s devuelto=%s', t, pay.st, pay.refunded_amount));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        execute 'reset role';
        out := out || pg_temp.fila('I11 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- I12 · alumno SIN pagar: el pago queda `failed`, reembolso 0
    begin
      bk := pg_temp.reserva(S1, PI, slot, lejos, false);
      perform pg_temp.claims(S1); execute 'set local role authenticated';
      j := public.cancel_booking(bk, null);
      execute 'reset role';
      select p.status::text as st, p.refunded_amount into pay from public.payments p where p.booking_id = bk;
      select b.status::text into bst from public.bookings b where b.id = bk;
      out := out || pg_temp.fila('I12 · cancel_booking sin pagar: pago failed, reembolso 0',
        (j->>'refund_amount')::bigint = 0 and pay.st = 'failed' and bst = 'cancelled',
        format('pct=%s amount=%s pago=%s reserva=%s', j->>'refund_pct', j->>'refund_amount', pay.st, bst));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        execute 'reset role';
        out := out || pg_temp.fila('I12 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- ═══ L3 · create_booking_line, confirm_payment, avisos, reagenda ══════
    -- I13 · por sesión 2000: snapshot y el invariante del cargo por servicio
    begin
      bk := public.create_booking_line(S1, PI, array[slot]);
      select b.status::text as st, b.num_sessions, b.subtotal_amount, b.total_amount,
             b.academy_id is null as sin_academia, b.tier_split_pct
        into bkr from public.bookings b where b.id = bk;
      select p.status::text as st, p.gross_amount, p.platform_fee_amount, p.tutor_net_amount,
             p.service_fee_amount, p.tier_split_pct
        into pay from public.payments p where p.booking_id = bk;
      select count(*) into n from public.sessions s where s.booking_id = bk;
      out := out || pg_temp.fila('I13 · create_booking_line por sesión 2000: 2000/2100, invariante, pending',
        bkr.st = 'pending_payment' and bkr.num_sessions = 1 and bkr.subtotal_amount = 2000
          and bkr.total_amount = 2100 and bkr.sin_academia and pay.st = 'pending'
          and pay.gross_amount = 2100 and pay.service_fee_amount = 100
          and pay.platform_fee_amount + pay.tutor_net_amount + pay.service_fee_amount = pay.gross_amount
          and pay.tutor_net_amount = round(2000 * bkr.tier_split_pct / 100.0)
          and pay.tier_split_pct = bkr.tier_split_pct and n = 1,
        format('reserva=%s/%s/%s/%s split=%s · pago=%s gross=%s fee=%s net=%s serv=%s · sesiones=%s',
               bkr.st, bkr.num_sessions, bkr.subtotal_amount, bkr.total_amount, bkr.tier_split_pct,
               pay.st, pay.gross_amount, pay.platform_fee_amount, pay.tutor_net_amount,
               pay.service_fee_amount, n));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        out := out || pg_temp.fila('I13 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- I14 · por hora: 3000/h × 90 min = 4500 (gross 4725)
    begin
      select g.slot_start into ts
        from public.get_available_slots(PH, current_date, current_date + 30) g limit 1;
      bk := public.create_booking_line(S1, PH, array[ts]);
      select b.total_amount, b.num_sessions into bkr from public.bookings b where b.id = bk;
      select p.gross_amount, p.platform_fee_amount, p.tutor_net_amount, p.service_fee_amount
        into pay from public.payments p where p.booking_id = bk;
      select (s.end_at - s.start_at)::text into t from public.sessions s where s.booking_id = bk;
      out := out || pg_temp.fila('I14 · por hora 3000 × 90 min = 4500, gross 4725, sesión de 90 min, invariante',
        bkr.total_amount = 4725 and bkr.num_sessions = 1 and pay.gross_amount = 4725
          and pay.platform_fee_amount + pay.tutor_net_amount + pay.service_fee_amount = pay.gross_amount
          and t = '01:30:00',
        format('total=%s n=%s gross=%s fee=%s net=%s serv=%s dura=%s', bkr.total_amount, bkr.num_sessions,
               pay.gross_amount, pay.platform_fee_amount, pay.tutor_net_amount, pay.service_fee_amount, t));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        out := out || pg_temp.fila('I14 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- I15 · paquete de 3 por 6000: precio del paquete (gross 6300), 3 sesiones;
    -- con 1 horario → «debes elegir 3 horario(s)»
    begin
      select array_agg(q.slot_start order by q.slot_start) into slots
        from (select g.slot_start from public.get_available_slots(PK, current_date, current_date + 30) g
               order by g.slot_start limit 3) q;
      begin perform public.create_booking_line(S1, PK, array[slots[1]]); t := 'PASÓ';
      exception when others then t := sqlstate || ' ' || sqlerrm; end;
      bk := public.create_booking_line(S1, PK, slots);
      select b.total_amount, b.num_sessions into bkr from public.bookings b where b.id = bk;
      select p.gross_amount, p.platform_fee_amount, p.tutor_net_amount, p.service_fee_amount
        into pay from public.payments p where p.booking_id = bk;
      select count(*) into n from public.sessions s where s.booking_id = bk;
      out := out || pg_temp.fila('I15 · paquete 3 × 6000: total 6000, gross 6300, 3 sesiones; 1 horario → 23514',
        bkr.total_amount = 6300 and bkr.num_sessions = 3 and pay.gross_amount = 6300 and n = 3
          and pay.platform_fee_amount + pay.tutor_net_amount + pay.service_fee_amount = pay.gross_amount
          and t = '23514 debes elegir 3 horario(s)',
        format('total=%s n=%s gross=%s fee=%s net=%s serv=%s sesiones=%s · uno=[%s]', bkr.total_amount,
               bkr.num_sessions, pay.gross_amount, pay.platform_fee_amount, pay.tutor_net_amount,
               pay.service_fee_amount, n, t));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        out := out || pg_temp.fila('I15 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- I16 · confirm_payment: auto-acepta → confirmed + NTF-04/05/07; no
    -- auto-acepta → pending_acceptance + NTF-07 (booking_new_tutor) + NTF-17b
    begin
      bk := pg_temp.reserva(S1, PI, slot, lejos, true);
      select b.status::text into t from public.bookings b where b.id = bk;
      select count(*) filter (where x.idempotency_key = 'NTF-05:booking:' || bk),
             count(*) filter (where x.idempotency_key = 'NTF-07:booking:' || bk
                                and x.template = 'booking_confirmed_tutor'),
             count(*) filter (where x.type = 'NTF-04')
        into n, n2, n3
        from public.notifications x
       where x.idempotency_key like 'NTF-0%' and (x.payload->>'booking_id') = bk::text;
      select g.slot_start into ts
        from public.get_available_slots(PM, current_date, current_date + 30) g
       where g.slot_start > slot + interval '2 hours' limit 1;
      bk2 := public.create_booking_line(S1, PM, array[ts]);
      perform public.confirm_payment(bk2, true);
      select b.status::text into t2 from public.bookings b where b.id = bk2;
      out := out || pg_temp.fila('I16 · confirm_payment: auto → confirmed (NTF-05, NTF-07 confirmada, NTF-04); manual → pending_acceptance (NTF-07 por aceptar, NTF-17b)',
        t = 'confirmed' and n = 1 and n2 = 1 and n3 = 1 and t2 = 'pending_acceptance'
          and exists (select 1 from public.notifications x where x.idempotency_key = 'NTF-07:booking:' || bk2
                        and x.template = 'booking_new_tutor')
          and exists (select 1 from public.notifications x where x.idempotency_key = 'NTF-17b:booking:' || bk2),
        format('auto=%s ntf05=%s ntf07=%s ntf04=%s · manual=%s', t, n, n2, n3, t2));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        out := out || pg_temp.fila('I16 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- I17 · el alumno cancela una pagada: NTF-09 a los dos y NTF-10
    begin
      bk := pg_temp.reserva(S1, PI, slot, lejos, true);
      perform pg_temp.claims(S1); execute 'set local role authenticated';
      perform public.cancel_booking(bk, null);
      execute 'reset role';
      select count(*) filter (where x.idempotency_key = 'NTF-09:booking:' || bk || ':student'),
             count(*) filter (where x.idempotency_key = 'NTF-09:booking:' || bk || ':tutor'),
             count(*) filter (where x.type = 'NTF-10')
        into n, n2, n3
        from public.notifications x where (x.payload->>'booking_id') = bk::text;
      out := out || pg_temp.fila('I17 · cancelación del alumno: NTF-09 alumno y tutor, NTF-10',
        n = 1 and n2 = 1 and n3 = 1,
        format('ntf09 alumno=%s tutor=%s ntf10=%s', n, n2, n3));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        execute 'reset role';
        out := out || pg_temp.fila('I17 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- I18 · proponer_reagenda (no reasignada): fuera de rejilla → «ya no está
    -- disponible»; un hueco real → propuesta creada
    begin
      bk := pg_temp.reserva(S1, PI, slot, lejos, true);
      select s.id into ses from public.sessions s where s.booking_id = bk;
      select g.slot_start into ts
        from public.get_available_slots(PI, current_date, current_date + 30) g
       where g.slot_start > lejos + interval '1 day' limit 1;
      perform pg_temp.claims(S1); execute 'set local role authenticated';
      begin perform public.proponer_reagenda(ses, ts + interval '30 minutes'); t := 'PASÓ';
      exception when others then t := sqlerrm; end;
      begin perform public.proponer_reagenda(ses, ts); t2 := 'PASÓ';
      exception when others then t2 := sqlerrm; end;
      execute 'reset role';
      select count(*) into n from public.session_reschedules x where x.session_id = ses and x.status = 'pending';
      out := out || pg_temp.fila('I18 · proponer_reagenda: fuera de rejilla rechazada, hueco real aceptado',
        t = 'Ese horario ya no está disponible. Elige otro.' and t2 = 'PASÓ' and n = 1,
        format('rejilla=[%s] hueco=[%s] pendientes=%s', t, t2, n));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        execute 'reset role';
        out := out || pg_temp.fila('I18 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- I19 · gratis (precio 0): confirm_credit_booking → confirmed, NTF-05 y el
    -- recibo NTF-04 de 0 (comportamiento de siempre de la independiente)
    begin
      bk := public.create_booking_line(S1, PZ, array[slot]);
      perform public.confirm_credit_booking(bk, S1);
      select b.status::text into t from public.bookings b where b.id = bk;
      select p.status::text as st, p.gross_amount into pay from public.payments p where p.booking_id = bk;
      select count(*) filter (where x.idempotency_key = 'NTF-05:booking:' || bk),
             count(*) filter (where x.type = 'NTF-04')
        into n, n2
        from public.notifications x where (x.payload->>'booking_id') = bk::text;
      out := out || pg_temp.fila('I19 · gratis independiente: confirmed, paid 0, NTF-05 y NTF-04',
        t = 'confirmed' and pay.st = 'paid' and pay.gross_amount = 0 and n = 1 and n2 = 1,
        format('reserva=%s pago=%s/%s ntf05=%s ntf04=%s', t, pay.st, pay.gross_amount, n, n2));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        out := out || pg_temp.fila('I19 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- I20 · alumno cancela una sin pagar: NTF-15 (pago fallido) como siempre
    begin
      bk := pg_temp.reserva(S1, PI, slot, lejos, false);
      perform pg_temp.claims(S1); execute 'set local role authenticated';
      perform public.cancel_booking(bk, null);
      execute 'reset role';
      select count(*) into n from public.notifications x
       where x.type = 'NTF-15' and (x.payload->>'booking_id') = bk::text;
      out := out || pg_temp.fila('I20 · sin pagar cancelada por el alumno: NTF-15',
        n = 1, format('ntf15=%s', n));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        execute 'reset role';
        out := out || pg_temp.fila('I20 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- I21 · los llamantes de TRES argumentos de create_booking_line, como
    -- authenticated (S1): create_booking y create_order. Tras el drop + create
    -- del L3 la cuarta va por su default; antes era la firma de siempre. Sin
    -- `mandatory` a propósito: este fichero corre también ANTES del L3.
    begin
      select g.slot_start into ts
        from public.get_available_slots(PH, current_date, current_date + 30) g
       where g.slot_start > slot + interval '4 hours' limit 1;
      perform pg_temp.claims(S1); execute 'set local role authenticated';
      bk  := public.create_booking(PI, array[slot]);
      bk2 := public.create_order(jsonb_build_array(jsonb_build_object('product_id', PH, 'slots', jsonb_build_array(ts))));
      execute 'reset role';
      select b.status::text as st, b.student_id = S1 as suyo, b.total_amount
        into bkr from public.bookings b where b.id = bk;
      select p.status::text as st, p.gross_amount, p.platform_fee_amount, p.tutor_net_amount,
             p.service_fee_amount
        into pay from public.payments p where p.booking_id = bk;
      select count(*), min(b.total_amount), min(p.gross_amount),
             count(*) filter (where p.platform_fee_amount + p.tutor_net_amount + p.service_fee_amount <> p.gross_amount
                                 or b.status <> 'pending_payment' or b.student_id <> S1)
        into n, n2, n3, t
        from public.bookings b join public.payments p on p.booking_id = b.id
       where b.order_id = bk2;
      out := out || pg_temp.fila('I21 · create_booking (2000/2100) y create_order (por hora 4500/4725) como authenticated: pending_payment, del alumno, invariante',
        bkr.st = 'pending_payment' and bkr.suyo and bkr.total_amount = 2100
          and pay.st = 'pending' and pay.gross_amount = 2100
          and pay.platform_fee_amount + pay.tutor_net_amount + pay.service_fee_amount = pay.gross_amount
          and n = 1 and n2 = 4725 and n3 = 4725 and t = '0',
        format('booking=%s/%s/%s · pago=%s/%s · pedido líneas=%s total=%s gross=%s descuadres=%s',
               bkr.st, bkr.suyo, bkr.total_amount, pay.st, pay.gross_amount, n, n2, n3, t));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        execute 'reset role';
        out := out || pg_temp.fila('I21 · bloque', false, sqlstate || ' ' || sqlerrm);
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
