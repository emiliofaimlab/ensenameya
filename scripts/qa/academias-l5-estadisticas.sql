-- ============================================================================
-- QA del Lote 5 de academias · ESTADÍSTICAS (REQUERIMIENTOS §8, migración
-- 20261209200000_l5_estadisticas.sql). Contra DEV, sin dejar datos (ROLLBACK_OK).
--
--   set -a; . ./.env.local; set +a
--   npx supabase db query --linked --yes -f scripts/qa/academias-l5-estadisticas.sql
--
-- Siembra a mano (como postgres) un periodo de 15 días con cifras conocidas y
-- compara academia_estadisticas contra el cálculo hecho aquí:
--   E1 ingresos: bruto SIN el 5 %, comisión y neto
--   E2 reservas por estado · E3 cancelaciones por quién (y «sin dato»)
--   E4 sesiones · E5 alumnos lista / marketplace · E6 ocupación del tutor
--   E7 calificación · E8 asistencia de las asignadas · E9 filtro por tutor
--   E10 (L7, 20261210120000) los bloqueos restan horas disponibles: día entero
--       −4 h, dos parciales solapados 10:00–11:30 + 11:00–12:00 −2 h (se unen,
--       no −2,5), y nada lo que cae fuera de la franja, en fin de semana o
--       fuera del periodo → disponibles = 4 h × laborables − 6
--   C1 completed → refunded no se cuenta como cancelación
--   G1 la puerta: un alumno no entra; owner y admin sí
--   G2 comparativa: el owner no; el admin sí, con las mismas cifras
-- ============================================================================

create or replace function pg_temp.mk_user(p_email text)
returns uuid language plpgsql as $$
declare v uuid := gen_random_uuid();
begin
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password,
                          email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
                          created_at, updated_at)
  values ('00000000-0000-0000-0000-000000000000', v, 'authenticated', 'authenticated',
          p_email, '', now(), '{"provider":"email","providers":["email"]}'::jsonb,
          jsonb_build_object('full_name', 'QA ' || split_part(p_email, '@', 1)), now(), now());
  return v;
end $$;

create or replace function pg_temp.fila(p_caso text, p_ok boolean, p_det text default null)
returns jsonb language sql as $$
  select jsonb_build_array(jsonb_build_object('caso', p_caso,
    'res', case when p_ok then 'PASS' else 'FAIL' end, 'det', coalesce(p_det, '')))
$$;

-- Solo los claims (sigue siendo postgres): lo que lee auth.uid() en el trigger.
create or replace function pg_temp.claims(p_uid uuid)
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    case when p_uid is null then '' else json_build_object('sub', p_uid, 'role', 'authenticated')::text end, true);
end $$;

-- academia_estadisticas / admin_comparativa_academias COMO p_uid → jsonb o {error}.
create or replace function pg_temp.rpc(p_uid uuid, p_sql text)
returns jsonb language plpgsql as $$
declare j jsonb;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  begin
    execute p_sql into j;
  exception when others then j := jsonb_build_object('error', sqlstate);
  end;
  execute 'reset role';
  return j;
end $$;

create or replace function pg_temp.qa() returns jsonb language plpgsql as $$
declare
  out jsonb := '[]'::jsonb;
  r   text := substr(replace(gen_random_uuid()::text, '-', ''), 1, 8);
  dom text := '@qa-l5.test';
  D0 date := current_date - 14;
  D1 date := current_date;
  OA uuid; ADM uuid; TA uuid; TB uuid; S1 uuid; S2 uuid;
  A uuid; P uuid;
  b1 uuid; b2 uuid; b3 uuid; b4 uuid; b5 uuid; b6 uuid; b7 uuid; b8 uuid;
  j jsonb; t jsonb; disp numeric; disp_bruto numeric; dA date; dB date; dF date;
begin
  begin
    OA  := pg_temp.mk_user('oa-'  || r || dom);
    ADM := pg_temp.mk_user('adm-' || r || dom);
    TA  := pg_temp.mk_user('ta-'  || r || dom);
    TB  := pg_temp.mk_user('tb-'  || r || dom);
    S1  := pg_temp.mk_user('s1-'  || r || dom);   -- de la lista
    S2  := pg_temp.mk_user('s2-'  || r || dom);   -- llega por el marketplace
    insert into public.user_roles (user_id, role) values (ADM, 'admin'), (TA, 'tutor'), (TB, 'tutor')
    on conflict do nothing;

    insert into public.academies (name, slug, status, owner_id, commission_pct, payout_country)
    values ('QA L5 ' || r, 'qa-l5-' || r, 'active', OA, 80, 'US') returning id into A;
    insert into public.academy_members (academy_id, email, profile_id, role, status, accepted_at)
    values (A, 'oa-' || r || dom, OA, 'admin', 'active', now()),
           (A, 's1-' || r || dom, S1, 'student', 'active', now());
    insert into public.tutor_profiles (profile_id, academy_id, approval_status, display_name)
    values (TA, A, 'approved', 'QA L5 Tutor A'), (TB, A, 'approved', 'QA L5 Tutor B');
    -- Lunes a viernes, 09:00–13:00 = 4 h por día laborable.
    insert into public.availability_rules (tutor_id, weekday, start_time, end_time, is_active)
    select TA, d, '09:00', '13:00', true from generate_series(1, 5) d;
    select 4 * count(*) into disp_bruto from generate_series(D0, D1, interval '1 day') d
     where extract(dow from d) between 1 and 5;

    -- L7 · bloqueos de TA. dA y dB: los dos primeros laborables del periodo;
    -- dF: el primer día de fin de semana.
    select min(d::date) into dA from generate_series(D0, D1, interval '1 day') d
     where extract(dow from d) between 1 and 5;
    select min(d::date) into dB from generate_series(dA + 1, D1, interval '1 day') d
     where extract(dow from d) between 1 and 5;
    select min(d::date) into dF from generate_series(D0, D1, interval '1 day') d
     where extract(dow from d) in (0, 6);
    insert into public.availability_exceptions (tutor_id, date, type, start_time, end_time, reason) values
      (TA, dA,     'block', null,    null,    'QA L5 día entero'),          -- −4 h
      (TA, dB,     'block', '10:00', '11:30', 'QA L5 parcial'),             -- ┐ unión 10–12
      (TA, dB,     'block', '11:00', '12:00', 'QA L5 parcial solapado'),    -- ┘ = −2 h
      (TA, dB,     'block', '14:00', '15:00', 'QA L5 fuera de la franja'),  -- 0
      (TA, dF,     'block', null,    null,    'QA L5 fin de semana'),       -- 0
      (TA, D0 - 1, 'block', null,    null,    'QA L5 fuera del periodo'),   -- 0
      (TB, dB,     'block', null,    null,    'QA L5 de otro tutor');       -- 0 para TA
    disp := disp_bruto - 6;

    insert into public.products (tutor_id, academy_id, title, pricing_model, price_amount, currency,
                                 session_duration_min, status, visibility, assignment_mode, auto_accept_bookings)
    values (TA, A, 'QA L5 oferta ' || r, 'per_session', 2000, 'USD', 60, 'active', 'public', 'booking', true)
    returning id into P;

    -- b1: S1, asignada (mandatory), completada: 1 sesión completed + 1 no_show. Pago 2000.
    insert into public.bookings (product_id, student_id, tutor_id, academy_id, pricing_model, num_sessions,
                                 session_duration_min, currency, subtotal_amount, total_amount, tier_split_pct,
                                 status, mandatory, created_at)
    values (P, S1, TA, A, 'per_session', 2, 60, 'USD', 2000, 2000, 80, 'completed', true, D0 + 1)
    returning id into b1;
    insert into public.sessions (booking_id, tutor_id, student_id, sequence_no, start_at, end_at, status)
    values (b1, TA, S1, 1, (D0 + 2) + time '10:00', (D0 + 2) + time '11:00', 'completed'),
           (b1, TA, S1, 2, (D0 + 3) + time '10:00', (D0 + 3) + time '11:00', 'no_show');
    insert into public.payments (booking_id, provider, status, currency, gross_amount, platform_fee_amount,
                                 tutor_net_amount, tier_split_pct, paid_at)
    values (b1, 'simulated', 'paid', 'USD', 2000, 400, 1600, 80, D0 + 1);

    -- b2: S2 (marketplace), confirmada, 1 sesión completed. Pago 3000.
    insert into public.bookings (product_id, student_id, tutor_id, academy_id, pricing_model, num_sessions,
                                 session_duration_min, currency, subtotal_amount, total_amount, tier_split_pct,
                                 status, created_at)
    values (P, S2, TA, A, 'per_session', 1, 60, 'USD', 3000, 3000, 80, 'confirmed', D0 + 1)
    returning id into b2;
    insert into public.sessions (booking_id, tutor_id, student_id, sequence_no, start_at, end_at, status)
    values (b2, TA, S2, 1, (D0 + 4) + time '10:00', (D0 + 4) + time '11:00', 'completed');
    insert into public.payments (booking_id, provider, status, currency, gross_amount, platform_fee_amount,
                                 tutor_net_amount, tier_split_pct, paid_at)
    values (b2, 'simulated', 'paid', 'USD', 3000, 600, 2400, 80, D0 + 4);

    -- b3..b6: pendientes de pago que se cancelan con distinta sesión; b7, cancelada «de antes».
    insert into public.bookings (product_id, student_id, tutor_id, academy_id, pricing_model, num_sessions,
                                 session_duration_min, currency, subtotal_amount, total_amount, tier_split_pct,
                                 status, created_at)
    select P, S2, TA, A, 'per_session', 1, 60, 'USD', 2000, 2000, 80, 'pending_payment', D0 + 1
      from generate_series(1, 4);
    select id into b3 from public.bookings where academy_id = A and status = 'pending_payment' order by id limit 1 offset 0;
    select id into b4 from public.bookings where academy_id = A and status = 'pending_payment' order by id limit 1 offset 1;
    select id into b5 from public.bookings where academy_id = A and status = 'pending_payment' order by id limit 1 offset 2;
    select id into b6 from public.bookings where academy_id = A and status = 'pending_payment' order by id limit 1 offset 3;

    perform pg_temp.claims(S2);
    update public.bookings set status = 'cancelled', cancelled_at = now() where id = b3;
    perform pg_temp.claims(OA);
    update public.bookings set status = 'cancelled', cancelled_at = now() where id = b4;
    perform pg_temp.claims(null);
    update public.bookings set status = 'cancelled', cancelled_at = now() where id = b5;
    perform pg_temp.claims(TA);
    update public.bookings set status = 'cancelled', cancelled_at = now() where id = b6;
    perform pg_temp.claims(null);

    insert into public.bookings (product_id, student_id, tutor_id, academy_id, pricing_model, num_sessions,
                                 session_duration_min, currency, subtotal_amount, total_amount, tier_split_pct,
                                 status, cancelled_at, created_at)
    values (P, S2, TA, A, 'per_session', 1, 60, 'USD', 2000, 2000, 80, 'cancelled', now(), D0 + 1)
    returning id into b7;

    -- b8: completada fuera del periodo, luego reembolsada por el admin → no es cancelación.
    insert into public.bookings (product_id, student_id, tutor_id, academy_id, pricing_model, num_sessions,
                                 session_duration_min, currency, subtotal_amount, total_amount, tier_split_pct,
                                 status, created_at)
    values (P, S2, TA, A, 'per_session', 1, 60, 'USD', 2000, 2000, 80, 'completed', D0 - 30)
    returning id into b8;
    perform pg_temp.claims(ADM);
    update public.bookings set status = 'refunded' where id = b8;
    perform pg_temp.claims(null);

    insert into public.reviews (booking_id, student_id, tutor_id, product_id, rating, comment)
    values (b1, S1, TA, P, 4, 'QA L5'), (b2, S2, TA, P, 5, 'QA L5');

    -- ═══ las cifras, como el owner ═════════════════════════════════════════
    j := pg_temp.rpc(OA, format('select public.academia_estadisticas(%L, %L, %L)', A, D0, D1));

    out := out || pg_temp.fila('E1 · ingresos USD: 2 pagos, bruto 5000 (sin el 5 %), comisión 1000, neto 4000',
      j->'ingresos'->0->>'moneda' = 'USD' and (j->'ingresos'->0->>'pagos')::int = 2
      and (j->'ingresos'->0->>'bruto')::int = 5000 and (j->'ingresos'->0->>'comision_ey')::int = 1000
      and (j->'ingresos'->0->>'neto')::int = 4000, (j->'ingresos')::text);

    out := out || pg_temp.fila('E2 · reservas: completed 1, confirmed 1, cancelled 5',
      j->'reservas' = '{"completed":1,"confirmed":1,"cancelled":5}'::jsonb, (j->'reservas')::text);

    out := out || pg_temp.fila('E3 · cancelaciones: alumno, academia, sistema, tutor y sin_dato, 1 cada una',
      j->'cancelaciones' = '{"alumno":1,"academia":1,"sistema":1,"tutor":1,"sin_dato":1}'::jsonb,
      (j->'cancelaciones')::text);

    out := out || pg_temp.fila('E4 · sesiones: completadas 2, ausencias 1, canceladas 0, pendientes 0',
      j->'sesiones' = '{"completadas":2,"ausencias":1,"canceladas":0,"pendientes":0}'::jsonb,
      (j->'sesiones')::text);

    out := out || pg_temp.fila('E5 · alumnos: 2, de la lista 1, marketplace 1',
      j->'alumnos' = '{"total":2,"de_la_lista":1,"marketplace":1}'::jsonb, (j->'alumnos')::text);

    select x into t from jsonb_array_elements(j->'tutores') x where x->>'tutor_id' = TA::text;
    out := out || pg_temp.fila('E6 · ocupación de TA: 3 h reservadas / (4 h × días laborables − 6 h de bloqueos)',
      (t->>'horas_reservadas')::numeric = 3 and (t->>'horas_disponibles')::numeric = disp
      and (t->>'ocupacion')::int = round(100 * 3 / disp)::int, format('%s · esperado disp=%s', t, disp));

    out := out || pg_temp.fila('E10 · los bloqueos restan exactamente 6 h (día entero 4 + parciales solapados 2; fuera de franja, finde, fuera del periodo y de otro tutor 0)',
      disp_bruto - (t->>'horas_disponibles')::numeric = 6,
      format('sin bloqueos=%s con bloqueos=%s dA=%s dB=%s dF=%s', disp_bruto, t->>'horas_disponibles', dA, dB, dF));

    out := out || pg_temp.fila('E7 · calificación: media 4.50 con 2 reseñas (y la de TA igual)',
      (j->'calificacion'->>'media')::numeric = 4.5 and (j->'calificacion'->>'resenas')::int = 2
      and (t->>'calificacion')::numeric = 4.5, (j->'calificacion')::text);

    out := out || pg_temp.fila('E8 · asistencia de las asignadas: solo S1, 1 completada y 1 ausencia',
      jsonb_array_length(j->'asistencia') = 1 and j->'asistencia'->0->>'student_id' = S1::text
      and (j->'asistencia'->0->>'completadas')::int = 1 and (j->'asistencia'->0->>'ausencias')::int = 1,
      (j->'asistencia')::text);

    j := pg_temp.rpc(OA, format('select public.academia_estadisticas(%L, %L, %L, %L)', A, D0, D1, TB));
    out := out || pg_temp.fila('E9 · filtro por TB (sin actividad): sin ingresos, 0 sesiones, solo TB en tutores',
      j->'ingresos' = '[]'::jsonb and (j->'sesiones'->>'completadas')::int = 0
      and jsonb_array_length(j->'tutores') = 1 and j->'tutores'->0->>'tutor_id' = TB::text,
      format('ing=%s ses=%s tut=%s', j->'ingresos', j->'sesiones', jsonb_array_length(j->'tutores')));

    out := out || pg_temp.fila('C1 · completed → refunded (admin) no deja cancelled_by',
      (select cancelled_by from public.bookings where id = b8) is null,
      coalesce((select cancelled_by from public.bookings where id = b8), 'null'));

    -- ═══ la puerta ═════════════════════════════════════════════════════════
    j := pg_temp.rpc(S1, format('select public.academia_estadisticas(%L)', A));
    out := out || pg_temp.fila('G1 · alumno: 42501; admin de EY: entra (periodo por defecto 30 días)',
      j->>'error' = '42501'
      and (pg_temp.rpc(ADM, format('select public.academia_estadisticas(%L)', A))->>'hasta')::date = current_date,
      j::text);

    j := pg_temp.rpc(OA, format('select public.admin_comparativa_academias(%L, %L)', D0, D1));
    t := pg_temp.rpc(ADM, format('select public.admin_comparativa_academias(%L, %L)', D0, D1));
    select x into t from jsonb_array_elements(t) x where x->>'id' = A::text;
    out := out || pg_temp.fila('G2 · comparativa: owner 42501; admin ve A con bruto 5000',
      j->>'error' = '42501' and (t->'stats'->'ingresos'->0->>'bruto')::int = 5000,
      format('owner=%s admin=%s', j, t->'stats'->'ingresos'));
    raise exception 'ROLLBACK_OK';
  exception when others then
    if sqlerrm <> 'ROLLBACK_OK' then
      execute 'reset role';
      out := out || pg_temp.fila('PREPARACION', false, sqlstate || ' ' || sqlerrm);
    end if;
  end;
  return out;
end $$;

select e->>'res' as res, e->>'caso' as caso, e->>'det' as detalle
  from jsonb_array_elements(pg_temp.qa()) e;
