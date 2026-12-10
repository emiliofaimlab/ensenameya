-- ============================================================================
-- QA del Lote 2 de academias · INVARIANTE DEL DINERO de las reservas de siempre
-- (docs/PLAN-CIERRE-ACADEMIAS.md §3 «Lote 2» y §6: «tocar politica_de_baja
-- cambia el dinero de TODAS las reservas»). Contra la BD de DEV, SIN dejar datos.
--
--   set -a; . ./.env.local; set +a
--   npx supabase db query --remote --yes -f scripts/qa/academias-l2-dinero-invariante.sql
--
-- ⚠️ SE CORRE DOS VECES: ANTES y DESPUÉS de aplicar
-- `20261209170200_l2_reservas_reasignar_reagendar_cancelar.sql`. Las dos
-- corridas tienen que dar TODO en PASS y la columna `detalle` IDÉNTICA. Por eso
-- este fichero no toca ningún objeto nuevo del L2 (ni `reassigned_from`, ni las
-- claves `reasignada`/`es_academia`, ni las academia_*): solo alumno y tutor
-- INDEPENDIENTES, sin academia, contra `politica_de_baja` y `cancel_booking`.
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
  dom   text := '@qa-l2-dinero.test';
  TI uuid; S1 uuid; S3 uuid;
  PI uuid;
  slot  timestamptz;
  lejos timestamptz := date_trunc('minute', now()) + interval '48 hours';
  cerca timestamptz := date_trunc('minute', now()) + interval '10 hours';
  bk    uuid;
  j     jsonb;
  j2    jsonb;
  pay   record;
  bst   text;
  n     int;
  t     text;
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
