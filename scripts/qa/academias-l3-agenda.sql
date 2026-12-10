-- ============================================================================
-- QA del Lote 3 de academias · AGENDA ASIGNADA (A3b · RA-24, RA-25, NTF-49/50)
-- (docs/PLAN-CIERRE-ACADEMIAS.md §3 «Lote 3», migración
-- 20261209180000_l3_agenda_asignada.sql). Contra la BD de DEV, SIN dejar datos,
-- y DESPUÉS de aplicar esa migración.
--
--   set -a; . ./.env.local; set +a
--   npx supabase db query --remote --yes -f scripts/qa/academias-l3-agenda.sql
--
-- El invariante del dinero de alumno y tutor independientes va APARTE, en
-- scripts/qa/academias-l3-dinero-invariante.sql (se corre antes y después).
--
-- Cubre:
--   G1  lunes + miércoles 4 semanas → 1 reserva, 8 sesiones, mandatory, precio
--       2000 × 8 = 16000 (gross 16800, invariante), pending_payment, NTF-49
--       de pago; la hora es de pared en la zona del tutor (America/Caracas)
--   G1b por hora: 3000/h × 90 min × 2 = 9000 (D-4)
--   G1c simular: fechas y cero filas
--   G2  un choque con otra clase del tutor → conflictos (choque_tutor), 0 filas
--   G2b día libre (excepción block) y fuera de la agenda → conflictos con motivo
--   G2c el alumno ya tiene clase a esa hora (con otra academia) → choque_alumno
--   G3  alumno fuera de la lista / dado de baja → 42501
--   G4  paquete con N distinto → error; con N justo → precio del paquete
--   G5  más de 52 sesiones → error
--   G6  de pago: pending_payment y expire_stale_bookings no la toca
--   G6b de pago: confirm_payment(bk, false) (tarjeta rechazada / checkout
--       caducado) no la cancela: pago pending, 8 sesiones vivas; luego paga
--       y queda confirmed
--   G7  gratis: confirmada aunque la oferta no auto-acepte; NTF-49 sin pago; sin
--       NTF-05 ni NTF-04 al alumno (D-8); NTF-07 al tutor
--   G8  el alumno no cancela ni reagenda la mandatory (gratis y de pago)
--   G9  editar · mover: solo futuras; con choque no toca nada; NTF-50
--   G10 editar · cancelar entera pagada: 100 % (16800), cancelada, NTF-50, sin
--       NTF-09 al alumno (sí al tutor); el pago confirmó sin pasar por el tutor
--   G10b cancelar sueltas: gratis sí (la reserva sigue); de pago no
--   G10c cancelar entera sin pagar: pago failed y sin NTF-15
--   G10d dos ediciones seguidas (mover y cancelar sueltas): DOS NTF-50
--   G11 owner de B no asigna, no edita ni lee la asistencia de A; ni el tutor ni
--       el alumno de A pasan la puerta
--   G12 asistencia: 2 completadas, 1 ausencia, 5 pendientes
--   G13 una oferta «La asigna la academia» no se reserva por el camino del alumno
--   G14 (pendiente del L2) reagendar una reasignada valida con la agenda del
--       tutor NUEVO; huecos_de_la_sesion ofrece la suya
--   G15 D-2: asignada de pago y reasignada → el alumno cancela al 100 %, pero
--       sigue sin poder reagendar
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

create or replace function pg_temp.claims(p_uid uuid)
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', p_uid::text, true);
end $$;

create or replace function pg_temp.datos(p_alumno uuid, p_prod uuid, p_dias int[], p_hora text,
                                         p_desde date, p_hasta date)
returns jsonb language sql as $$
  select jsonb_build_object('alumno', p_alumno, 'producto', p_prod, 'dias', to_jsonb(p_dias),
                            'hora', p_hora, 'desde', p_desde, 'hasta', p_hasta)
$$;

-- academia_asignar_horario como p_quien (authenticated). Devuelve el jsonb o
-- {error: sqlstate, msg}.
create or replace function pg_temp.asignar(p_quien uuid, p_academy uuid, p_datos jsonb)
returns jsonb language plpgsql as $$
declare j jsonb;
begin
  perform pg_temp.claims(p_quien); execute 'set local role authenticated';
  begin
    j := public.academia_asignar_horario(p_academy, p_datos);
  exception when others then
    j := jsonb_build_object('error', sqlstate, 'msg', sqlerrm);
  end;
  execute 'reset role';
  return j;
end $$;

create or replace function pg_temp.editar(p_quien uuid, p_academy uuid, p_booking uuid, p_datos jsonb)
returns jsonb language plpgsql as $$
declare j jsonb;
begin
  perform pg_temp.claims(p_quien); execute 'set local role authenticated';
  begin
    j := public.academia_editar_asignacion(p_academy, p_booking, p_datos);
  exception when others then
    j := jsonb_build_object('error', sqlstate, 'msg', sqlerrm);
  end;
  execute 'reset role';
  return j;
end $$;

create or replace function pg_temp.ntf(p_clave text)
returns int language sql as $$
  select count(*)::int from public.notifications n where n.idempotency_key = p_clave
$$;

create or replace function pg_temp.qa() returns jsonb language plpgsql as $$
declare
  out   jsonb := '[]'::jsonb;
  r     text := substr(replace(gen_random_uuid()::text, '-', ''), 1, 8);
  dom   text := '@qa-l3-agenda.test';
  OA uuid; OB uuid; TA1 uuid; TA2 uuid; TB uuid; S1 uuid; S2 uuid; S3 uuid; S4 uuid;
  A uuid; B uuid;
  PASG uuid; PFREE uuid; PPKG uuid; PHORA uuid; PA uuid; PB uuid;
  lunes date := (date_trunc('week', current_date + 14))::date;
  slot  timestamptz;
  d5    date := current_date + 6;
  bk uuid; bk2 uuid; ses uuid; ses2 uuid; ses3 uuid;
  j jsonb; j2 jsonb;
  pay record; bkr record;
  t text; t2 text; t3 text; t4 text; t5 text;
  n int; n2 int; n3 int;
  ts timestamptz; ts2 timestamptz;
begin
  begin
    -- ═══ PREPARACIÓN (como postgres) ══════════════════════════════════════
    OA  := pg_temp.mk_user('oa-'  || r || dom);
    OB  := pg_temp.mk_user('ob-'  || r || dom);
    TA1 := pg_temp.mk_user('ta1-' || r || dom);
    TA2 := pg_temp.mk_user('ta2-' || r || dom);
    TB  := pg_temp.mk_user('tb-'  || r || dom);
    S1  := pg_temp.mk_user('s1-'  || r || dom);
    S2  := pg_temp.mk_user('s2-'  || r || dom);
    S3  := pg_temp.mk_user('s3-'  || r || dom);   -- no está en ninguna lista
    S4  := pg_temp.mk_user('s4-'  || r || dom);   -- dado de baja de A

    update public.profiles set timezone = 'America/Caracas' where id = TA1;
    update public.profiles set timezone = 'UTC' where id in (TA2, TB);

    insert into public.academies (name, slug, status, owner_id, commission_pct, payout_country)
    values ('QA L3 Academia A ' || r, 'qa-l3-a-' || r, 'active', OA, 80, 'US') returning id into A;
    insert into public.academies (name, slug, status, owner_id, commission_pct, payout_country)
    values ('QA L3 Academia B ' || r, 'qa-l3-b-' || r, 'active', OB, 80, 'US') returning id into B;
    insert into public.academy_members (academy_id, email, profile_id, role, status, accepted_at)
    values (A, 'oa-' || r || dom, OA, 'admin', 'active', now()),
           (B, 'ob-' || r || dom, OB, 'admin', 'active', now()),
           (A, 's1-' || r || dom, S1, 'student', 'active', now()),
           (A, 's2-' || r || dom, S2, 'student', 'active', now()),
           (A, 's4-' || r || dom, S4, 'student', 'removed', now()),
           (B, 's1-' || r || dom, S1, 'student', 'active', now());

    insert into public.tutor_profiles (profile_id, academy_id, approval_status, display_name)
    values (TA1, A, 'approved', 'QA Tutor A1'), (TA2, A, 'approved', 'QA Tutor A2'),
           (TB, B, 'approved', 'QA Tutor B');
    insert into public.user_roles (user_id, role)
    values (TA1, 'tutor'), (TA2, 'tutor'), (TB, 'tutor')
    on conflict do nothing;
    insert into public.availability_rules (tutor_id, weekday, start_time, end_time)
    select tt, d, '00:00', '23:59' from unnest(array[TA1, TB]) tt, generate_series(0, 6) d;
    -- TA2 solo de 10:00 a 12:00 (UTC): es lo que mira G14.
    insert into public.availability_rules (tutor_id, weekday, start_time, end_time)
    select TA2, d, '10:00', '12:00' from generate_series(0, 6) d;

    insert into public.products (tutor_id, academy_id, title, pricing_model, price_amount, currency,
                                 session_duration_min, status, visibility, assignment_mode, auto_accept_bookings)
    values (TA1, A, 'QA L3 asignada ' || r, 'per_session', 2000, 'USD', 60, 'active', 'private', 'assigned', false)
    returning id into PASG;
    insert into public.products (tutor_id, academy_id, title, pricing_model, price_amount, currency,
                                 session_duration_min, status, visibility, assignment_mode, auto_accept_bookings)
    values (TA1, A, 'QA L3 asignada gratis ' || r, 'per_session', 0, 'USD', 60, 'active', 'public', 'assigned', false)
    returning id into PFREE;
    insert into public.products (tutor_id, academy_id, title, pricing_model, price_amount, currency,
                                 session_duration_min, package_num_sessions, status, visibility,
                                 assignment_mode, auto_accept_bookings)
    values (TA1, A, 'QA L3 paquete ' || r, 'per_package', 6000, 'USD', 60, 4, 'active', 'private', 'assigned', false)
    returning id into PPKG;
    insert into public.products (tutor_id, academy_id, title, pricing_model, price_amount, currency,
                                 session_duration_min, status, visibility, assignment_mode, auto_accept_bookings)
    values (TA1, A, 'QA L3 por hora ' || r, 'per_hour', 3000, 'USD', 90, 'active', 'private', 'assigned', false)
    returning id into PHORA;
    insert into public.products (tutor_id, academy_id, title, pricing_model, price_amount, currency,
                                 session_duration_min, status, visibility, assignment_mode, auto_accept_bookings)
    values (TA1, A, 'QA L3 reservable ' || r, 'per_session', 2000, 'USD', 60, 'active', 'public', 'booking', true)
    returning id into PA;
    insert into public.products (tutor_id, academy_id, title, pricing_model, price_amount, currency,
                                 session_duration_min, status, visibility, assignment_mode, auto_accept_bookings)
    values (TB, B, 'QA L3 B asignada ' || r, 'per_session', 2000, 'USD', 60, 'active', 'private', 'assigned', false)
    returning id into PB;

    select g.slot_start into slot
      from public.get_available_slots(PA, current_date, current_date + 30) g limit 1;
    if slot is null then
      raise exception 'PREPARACION: get_available_slots no da huecos al tutor A1';
    end if;

    -- ═══ G1 · lunes y miércoles, 4 semanas ════════════════════════════════
    begin
      j := pg_temp.asignar(OA, A, pg_temp.datos(S1, PASG, array[1, 3], '10:00', lunes, lunes + 27));
      bk := (j->>'booking_id')::uuid;
      select b.status::text as st, b.mandatory, b.num_sessions, b.total_amount, b.academy_id, b.tier_split_pct
        into bkr from public.bookings b where b.id = bk;
      select p.status::text as st, p.gross_amount, p.platform_fee_amount, p.tutor_net_amount,
             p.service_fee_amount into pay
        from public.payments p where p.booking_id = bk;
      select count(*), min(s.start_at) into n, ts from public.sessions s where s.booking_id = bk;
      select count(*) into n2 from public.bookings b where b.student_id = S1 and b.product_id = PASG;
      select count(*) into n3 from public.notifications x
       where x.idempotency_key = 'NTF-49:booking:' || bk and x.recipient_id = S1
         and (x.payload->>'de_pago')::boolean and x.template = 'academy_schedule_assigned';
      out := out || pg_temp.fila('G1 · L+X 4 semanas: 1 reserva, 8 sesiones, mandatory, 16000/16800, pending_payment, NTF-49 de pago, 10:00 Caracas',
        (j->>'creada')::boolean and (j->>'sesiones')::int = 8 and n2 = 1 and n = 8
          and bkr.st = 'pending_payment' and bkr.mandatory and bkr.num_sessions = 8
          and bkr.total_amount = 16800 and bkr.academy_id = A and bkr.tier_split_pct = 80
          and pay.st = 'pending' and pay.gross_amount = 16800
          and pay.platform_fee_amount + pay.tutor_net_amount + pay.service_fee_amount = pay.gross_amount
          and pay.tutor_net_amount = 12800
          and ts = ((lunes + time '10:00') at time zone 'America/Caracas')
          and n3 = 1 and j->>'estado' = 'pending_payment',
        format('ret=%s reserva=%s pago=%s sesiones=%s primera=%s ntf49=%s', j, row_to_json(bkr), row_to_json(pay), n, ts, n3));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        out := out || pg_temp.fila('G1 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- ═══ G1b · por hora (D-4) ═════════════════════════════════════════════
    begin
      j := pg_temp.asignar(OA, A, pg_temp.datos(S1, PHORA, array[1], '10:00', lunes, lunes + 13));
      bk := (j->>'booking_id')::uuid;
      select b.total_amount, b.num_sessions into bkr from public.bookings b where b.id = bk;
      select p.gross_amount into pay from public.payments p where p.booking_id = bk;
      out := out || pg_temp.fila('G1b · 3000/h × 90 min × 2 lunes = 9000 (gross 9450)',
        (j->>'creada')::boolean and bkr.total_amount = 9450 and bkr.num_sessions = 2 and pay.gross_amount = 9450,
        format('ret=%s reserva=%s pago=%s', j, row_to_json(bkr), row_to_json(pay)));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        out := out || pg_temp.fila('G1b · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- ═══ G1c · simular ════════════════════════════════════════════════════
    begin
      j := pg_temp.asignar(OA, A, pg_temp.datos(S1, PASG, array[1, 3], '10:00', lunes, lunes + 27)
                                  || jsonb_build_object('simular', true));
      select count(*) into n from public.bookings b where b.student_id = S1;
      out := out || pg_temp.fila('G1c · simular: 8 fechas, creada=false, sin conflictos, 0 reservas',
        not (j->>'creada')::boolean and jsonb_array_length(j->'fechas') = 8
          and jsonb_array_length(j->'conflictos') = 0 and n = 0,
        format('ret=%s reservas=%s', j, n));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        out := out || pg_temp.fila('G1c · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- ═══ G2 · choque con otra clase del tutor ═════════════════════════════
    begin
      j2 := pg_temp.asignar(OA, A, pg_temp.datos(S2, PFREE, array[1, 3], '10:00', lunes, lunes + 27));
      select count(*) into n2 from public.sessions s where s.tutor_id = TA1;
      j := pg_temp.asignar(OA, A, pg_temp.datos(S1, PASG, array[1, 3], '10:30', lunes, lunes + 27));
      select count(*) into n from public.bookings b where b.student_id = S1;
      select count(*) into n3 from public.sessions s where s.tutor_id = TA1;
      out := out || pg_temp.fila('G2 · choque: creada=false, 8 conflictos choque_tutor, 0 reservas nuevas',
        (j2->>'creada')::boolean and not (j->>'creada')::boolean
          and jsonb_array_length(j->'conflictos') = 8
          and not exists (select 1 from jsonb_array_elements(j->'detalle') e where e->>'motivo' <> 'choque_tutor')
          and n = 0 and n2 = n3 and n2 = 8,
        format('primera=%s ret=%s reservas_S1=%s sesiones_TA1 antes=%s después=%s', j2->>'creada', j, n, n2, n3));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        out := out || pg_temp.fila('G2 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- ═══ G2b · día libre y fuera de la agenda ═════════════════════════════
    begin
      insert into public.availability_exceptions (tutor_id, date, type) values (TA1, lunes, 'block');
      j := pg_temp.asignar(OA, A, pg_temp.datos(S1, PASG, array[1, 3], '10:00', lunes, lunes + 27));
      delete from public.availability_exceptions where tutor_id = TA1;
      update public.availability_rules set start_time = '08:00', end_time = '09:00' where tutor_id = TA1;
      j2 := pg_temp.asignar(OA, A, pg_temp.datos(S1, PASG, array[1, 3], '10:00', lunes, lunes + 27));
      select count(*) into n from public.bookings b where b.student_id = S1;
      out := out || pg_temp.fila('G2b · block → 1 conflicto dia_libre; franja 08-09 → 8 fuera_de_agenda; 0 reservas',
        not (j->>'creada')::boolean and jsonb_array_length(j->'conflictos') = 1
          and j->'detalle'->0->>'motivo' = 'dia_libre'
          and not (j2->>'creada')::boolean and jsonb_array_length(j2->'conflictos') = 8
          and not exists (select 1 from jsonb_array_elements(j2->'detalle') e where e->>'motivo' <> 'fuera_de_agenda')
          and n = 0,
        format('block=%s · franja=%s · reservas=%s', j->'detalle', j2->'detalle'->0, n));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        out := out || pg_temp.fila('G2b · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- ═══ G2c · el alumno ya tiene clase a esa hora ════════════════════════
    begin
      -- 10:00 Caracas = 14:00 UTC, que es la hora de pared de TB (UTC).
      j2 := pg_temp.asignar(OB, B, pg_temp.datos(S1, PB, array[1, 3], '14:00', lunes, lunes + 27));
      j := pg_temp.asignar(OA, A, pg_temp.datos(S1, PASG, array[1, 3], '10:00', lunes, lunes + 27));
      out := out || pg_temp.fila('G2c · S1 con clase en B a la misma hora → 8 choque_alumno',
        (j2->>'creada')::boolean and not (j->>'creada')::boolean
          and jsonb_array_length(j->'conflictos') = 8
          and not exists (select 1 from jsonb_array_elements(j->'detalle') e where e->>'motivo' <> 'choque_alumno'),
        format('B=%s · A=%s', j2->>'creada', j->'detalle'->0));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        out := out || pg_temp.fila('G2c · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- ═══ G3 · alumno fuera de la lista ════════════════════════════════════
    begin
      j := pg_temp.asignar(OA, A, pg_temp.datos(S3, PASG, array[1, 3], '10:00', lunes, lunes + 27));
      j2 := pg_temp.asignar(OA, A, pg_temp.datos(S4, PASG, array[1, 3], '10:00', lunes, lunes + 27));
      select count(*) into n from public.bookings b where b.student_id in (S3, S4);
      out := out || pg_temp.fila('G3 · fuera de la lista y dado de baja → 42501, 0 reservas',
        j->>'error' = '42501' and j2->>'error' = '42501' and n = 0,
        format('S3=%s S4=%s', j, j2));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        out := out || pg_temp.fila('G3 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- ═══ G4 · paquete ═════════════════════════════════════════════════════
    begin
      j := pg_temp.asignar(OA, A, pg_temp.datos(S1, PPKG, array[1, 3], '10:00', lunes, lunes + 27));
      j2 := pg_temp.asignar(OA, A, pg_temp.datos(S1, PPKG, array[1, 3], '10:00', lunes, lunes + 13));
      bk := (j2->>'booking_id')::uuid;
      select b.total_amount, b.num_sessions into bkr from public.bookings b where b.id = bk;
      out := out || pg_temp.fila('G4 · paquete de 4: 8 fechas → 23514; 4 fechas → 6000 y 4 sesiones',
        j->>'error' = '23514' and j->>'msg' like '%paquete es de 4%'
          and (j2->>'creada')::boolean and bkr.total_amount = 6300 and bkr.num_sessions = 4,
        format('8=%s · 4=%s · reserva=%s', j, j2->>'creada', row_to_json(bkr)));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        out := out || pg_temp.fila('G4 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- ═══ G5 · tope de 52 ══════════════════════════════════════════════════
    begin
      j := pg_temp.asignar(OA, A, pg_temp.datos(S1, PASG, array[0, 1, 2, 3, 4, 5, 6], '10:00', lunes, lunes + 59));
      select count(*) into n from public.bookings b where b.student_id = S1;
      out := out || pg_temp.fila('G5 · 60 sesiones → 23514 «como mucho 52», 0 reservas',
        j->>'error' = '23514' and j->>'msg' like '%52%' and n = 0,
        j::text);
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        out := out || pg_temp.fila('G5 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- ═══ G6 · de pago no caduca ═══════════════════════════════════════════
    begin
      j := pg_temp.asignar(OA, A, pg_temp.datos(S1, PASG, array[1, 3], '10:00', lunes, lunes + 27));
      bk := (j->>'booking_id')::uuid;
      update public.bookings set created_at = now() - interval '2 hours' where id = bk;
      perform public.expire_stale_bookings();
      select b.status::text into t from public.bookings b where b.id = bk;
      select p.status::text into t2 from public.payments p where p.booking_id = bk;
      select count(*) into n from public.sessions s where s.booking_id = bk and s.status = 'scheduled';
      out := out || pg_temp.fila('G6 · pending_payment de 2 h: expire_stale_bookings no la toca',
        t = 'pending_payment' and t2 = 'pending' and n = 8,
        format('reserva=%s pago=%s sesiones vivas=%s', t, t2, n));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        out := out || pg_temp.fila('G6 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- ═══ G6b · un cobro fallido no tumba la asignada ══════════════════════
    begin
      j := pg_temp.asignar(OA, A, pg_temp.datos(S1, PASG, array[1, 3], '10:00', lunes, lunes + 27));
      bk := (j->>'booking_id')::uuid;
      t3 := public.confirm_payment(bk, false, 'qa-l3-fallo-' || r);
      select b.status::text into t from public.bookings b where b.id = bk;
      select p.status::text into t2 from public.payments p where p.booking_id = bk;
      select count(*) into n from public.sessions s where s.booking_id = bk and s.status = 'scheduled';
      t4 := public.confirm_payment(bk, true, 'qa-l3-pago-' || r);
      select p.status::text into t5 from public.payments p where p.booking_id = bk;
      out := out || pg_temp.fila('G6b · confirm_payment(false) sobre mandatory: sigue pending_payment, pago pending, 8 vivas; después paga → confirmed',
        t3 = 'pending_payment' and t = 'pending_payment' and t2 = 'pending' and n = 8
          and t4 = 'confirmed' and t5 = 'paid',
        format('fallo=%s reserva=%s pago=%s vivas=%s · pago luego=%s/%s', t3, t, t2, n, t4, t5));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        out := out || pg_temp.fila('G6b · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- ═══ G7 · gratis ══════════════════════════════════════════════════════
    begin
      j := pg_temp.asignar(OA, A, pg_temp.datos(S1, PFREE, array[1, 3], '10:00', lunes, lunes + 27));
      bk := (j->>'booking_id')::uuid;
      select b.status::text into t from public.bookings b where b.id = bk;
      select p.status::text into t2 from public.payments p where p.booking_id = bk;
      select count(*) into n from public.notifications x
       where x.idempotency_key = 'NTF-49:booking:' || bk and not (x.payload->>'de_pago')::boolean;
      out := out || pg_temp.fila('G7 · gratis: confirmed (sin auto-aceptar), paid, NTF-49 sin pago, sin NTF-05/NTF-04 al alumno, NTF-07 al tutor',
        j->>'estado' = 'confirmed' and t = 'confirmed' and t2 = 'paid' and n = 1
          and pg_temp.ntf('NTF-05:booking:' || bk) = 0
          and not exists (select 1 from public.notifications x join public.payments p on x.idempotency_key = 'NTF-04:payment:' || p.id
                           where p.booking_id = bk)
          and pg_temp.ntf('NTF-07:booking:' || bk) = 1,
        format('ret=%s reserva=%s pago=%s ntf49=%s ntf05=%s ntf07=%s', j->>'estado', t, t2, n,
               pg_temp.ntf('NTF-05:booking:' || bk), pg_temp.ntf('NTF-07:booking:' || bk)));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        out := out || pg_temp.fila('G7 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- ═══ G8 · el alumno no cancela ni reagenda ════════════════════════════
    begin
      j := pg_temp.asignar(OA, A, pg_temp.datos(S1, PFREE, array[1, 3], '10:00', lunes, lunes + 27));
      bk := (j->>'booking_id')::uuid;
      j := pg_temp.asignar(OA, A, pg_temp.datos(S1, PASG, array[2], '10:00', lunes, lunes + 13));
      bk2 := (j->>'booking_id')::uuid;
      perform public.confirm_payment(bk2, true);
      select s.id into ses from public.sessions s where s.booking_id = bk order by s.start_at limit 1;
      select s.id into ses2 from public.sessions s where s.booking_id = bk2 order by s.start_at limit 1;
      perform pg_temp.claims(S1); execute 'set local role authenticated';
      j := public.politica_de_baja(bk);
      j2 := public.politica_de_baja(bk2);
      begin perform public.cancel_booking(bk, null); t := 'PASÓ';
      exception when others then t := sqlstate; end;
      begin perform public.cancel_booking(bk2, null); t2 := 'PASÓ';
      exception when others then t2 := sqlstate; end;
      begin perform public.proponer_reagenda(ses, (select s.start_at + interval '1 day' from public.sessions s where s.id = ses)); t3 := 'PASÓ';
      exception when others then t3 := sqlerrm; end;
      begin perform public.proponer_reagenda(ses2, (select s.start_at + interval '1 day' from public.sessions s where s.id = ses2)); t4 := 'PASÓ';
      exception when others then t4 := sqlerrm; end;
      execute 'reset role';
      select string_agg(b.status::text, ',' order by b.id) into t5 from public.bookings b where b.id in (bk, bk2);
      out := out || pg_temp.fila('G8 · alumno: politica «obligatoria», cancel_booking 23514, proponer_reagenda «obligatoria» (gratis y de pago)',
        not (j->>'permitida')::boolean and j->>'motivo' like 'Esta clase es obligatoria%'
          and not (j2->>'permitida')::boolean and t = '23514' and t2 = '23514'
          and t3 like 'Esta clase es obligatoria%' and t4 like 'Esta clase es obligatoria%'
          and t5 = 'confirmed,confirmed',
        format('pol=%s/%s cancel=%s/%s reagenda=[%s]/[%s] estados=%s', j->>'motivo', j2->>'motivo', t, t2, t3, t4, t5));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        execute 'reset role';
        out := out || pg_temp.fila('G8 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- ═══ G9 · editar · mover ══════════════════════════════════════════════
    begin
      j := pg_temp.asignar(OA, A, pg_temp.datos(S1, PFREE, array[1, 3], '10:00', lunes, lunes + 27));
      bk := (j->>'booking_id')::uuid;
      select s.id, s.start_at into ses, ts from public.sessions s where s.booking_id = bk order by s.start_at offset 1 limit 1;
      select s.id, s.start_at into ses2, ts2 from public.sessions s where s.booking_id = bk order by s.start_at offset 2 limit 1;
      select s.id into ses3 from public.sessions s where s.booking_id = bk order by s.start_at limit 1;
      -- la primera, ya dada
      update public.sessions set start_at = now() - interval '3 days', end_at = now() - interval '3 days' + interval '1 hour',
                                 status = 'completed', completed_at = now() - interval '3 days'
       where id = ses3;
      -- (a) mover una futura una hora
      j := pg_temp.editar(OA, A, bk, jsonb_build_object('accion', 'mover',
             'cambios', jsonb_build_array(jsonb_build_object('sesion', ses, 'inicio', ts + interval '1 hour'))));
      select s.start_at, s.end_at into pay from public.sessions s where s.id = ses;
      -- (b) mover la ya dada → error
      j2 := pg_temp.editar(OA, A, bk, jsonb_build_object('accion', 'mover',
             'cambios', jsonb_build_array(jsonb_build_object('sesion', ses3, 'inicio', ts + interval '2 days'))));
      -- (c) mover encima de otra sesión suya → conflicto, nada cambia
      t := pg_temp.editar(OA, A, bk, jsonb_build_object('accion', 'mover',
             'cambios', jsonb_build_array(jsonb_build_object('sesion', ses, 'inicio', ts2)))) ::text;
      select s.start_at into ts2 from public.sessions s where s.id = ses;
      select count(*) into n from public.notifications x where x.idempotency_key like 'NTF-50:booking:' || bk || ':%'
         and x.payload->>'cambio' = 'movida';
      out := out || pg_temp.fila('G9 · mover: futura +1 h (dura 1 h), la dada → 23514, encima de otra → choque sin cambios, NTF-50',
        (j->>'cambiada')::boolean and pay.start_at = ts + interval '1 hour' and pay.end_at = ts + interval '2 hours'
          and j2->>'error' = '23514'
          and t::jsonb->>'cambiada' = 'false' and t::jsonb->'detalle'->0->>'motivo' = 'choque_tutor'
          and ts2 = ts + interval '1 hour' and n = 1,
        format('a=%s · b=%s · c=%s · ntf50=%s', j, j2, t, n));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        out := out || pg_temp.fila('G9 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- ═══ G10 · cancelar entera, pagada ════════════════════════════════════
    begin
      j := pg_temp.asignar(OA, A, pg_temp.datos(S1, PASG, array[1, 3], '10:00', lunes, lunes + 27));
      bk := (j->>'booking_id')::uuid;
      perform public.confirm_payment(bk, true);
      select b.status::text into t from public.bookings b where b.id = bk;
      j := pg_temp.editar(OA, A, bk, jsonb_build_object('accion', 'cancelar', 'motivo', 'QA fin de curso'));
      select p.status::text as st, p.refunded_amount, p.gross_amount into pay from public.payments p where p.booking_id = bk;
      select b.status::text into t2 from public.bookings b where b.id = bk;
      select count(*) into n from public.sessions s where s.booking_id = bk and s.status = 'cancelled';
      out := out || pg_temp.fila('G10 · pagada (confirmed sin el tutor) → cancelar entera: 100 % = 16800, cancelada, NTF-50, sin NTF-09 al alumno',
        t = 'confirmed' and (j->>'todas')::boolean and (j->'cancelacion'->>'refund_pct')::int = 100
          and pay.st = 'refunded' and pay.refunded_amount = 16800 and pay.gross_amount = 16800
          and t2 = 'cancelled' and n = 8
          and pg_temp.ntf('NTF-09:booking:' || bk || ':student') = 0
          and pg_temp.ntf('NTF-09:booking:' || bk || ':tutor') = 1
          and exists (select 1 from public.notifications x where x.idempotency_key like 'NTF-50:booking:' || bk || ':%'
                        and (x.payload->>'todas')::boolean and (x.payload->>'reembolso')::bigint = 16800),
        format('tras pagar=%s ret=%s pago=%s reserva=%s canceladas=%s', t, j, row_to_json(pay), t2, n));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        out := out || pg_temp.fila('G10 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- ═══ G10b · cancelar sueltas ══════════════════════════════════════════
    begin
      j := pg_temp.asignar(OA, A, pg_temp.datos(S1, PFREE, array[1, 3], '10:00', lunes, lunes + 27));
      bk := (j->>'booking_id')::uuid;
      select jsonb_agg(q.id) into j2 from (select s.id from public.sessions s where s.booking_id = bk
                                             order by s.start_at limit 2) q;
      j := pg_temp.editar(OA, A, bk, jsonb_build_object('accion', 'cancelar', 'sesiones', j2));
      select count(*) into n from public.sessions s where s.booking_id = bk and s.status = 'cancelled';
      select b.status::text into t from public.bookings b where b.id = bk;
      j2 := pg_temp.asignar(OA, A, pg_temp.datos(S2, PASG, array[2], '10:00', lunes, lunes + 13));
      bk2 := (j2->>'booking_id')::uuid;
      select jsonb_agg(q.id) into j2 from (select s.id from public.sessions s where s.booking_id = bk2
                                             order by s.start_at limit 1) q;
      t2 := pg_temp.editar(OA, A, bk2, jsonb_build_object('accion', 'cancelar', 'sesiones', j2))::text;
      select count(*) into n2 from public.sessions s where s.booking_id = bk2 and s.status = 'cancelled';
      out := out || pg_temp.fila('G10b · gratis: 2 sueltas canceladas y la reserva sigue; de pago: 23514 y nada cambia',
        (j->>'cambiada')::boolean and not (j->>'todas')::boolean and n = 2 and t = 'confirmed'
          and t2::jsonb->>'error' = '23514' and n2 = 0,
        format('gratis=%s canceladas=%s reserva=%s · de pago=%s', j, n, t, t2));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        out := out || pg_temp.fila('G10b · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- ═══ G10d · dos ediciones seguidas → dos NTF-50 ═══════════════════════
    begin
      j := pg_temp.asignar(OA, A, pg_temp.datos(S1, PFREE, array[1, 3], '10:00', lunes, lunes + 27));
      bk := (j->>'booking_id')::uuid;
      select s.id, s.start_at into ses, ts from public.sessions s where s.booking_id = bk order by s.start_at limit 1;
      select s.id into ses2 from public.sessions s where s.booking_id = bk order by s.start_at desc limit 1;
      j := pg_temp.editar(OA, A, bk, jsonb_build_object('accion', 'mover', 'cambios',
             jsonb_build_array(jsonb_build_object('sesion', ses, 'inicio', ts + interval '1 hour'))));
      j2 := pg_temp.editar(OA, A, bk, jsonb_build_object('accion', 'cancelar', 'sesiones', jsonb_build_array(ses2)));
      select count(*) into n from public.notifications x
       where x.idempotency_key like 'NTF-50:booking:' || bk || ':%' and x.recipient_id = S1;
      out := out || pg_temp.fila('G10d · mover y cancelar en la misma transacción: 2 NTF-50 (la clave ya no colisiona por segundo)',
        (j->>'cambiada')::boolean and (j2->>'cambiada')::boolean and n = 2,
        format('mover=%s cancelar=%s ntf50=%s', j, j2, n));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        out := out || pg_temp.fila('G10d · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- ═══ G10c · cancelar entera sin pagar ═════════════════════════════════
    begin
      j := pg_temp.asignar(OA, A, pg_temp.datos(S1, PASG, array[1, 3], '10:00', lunes, lunes + 27));
      bk := (j->>'booking_id')::uuid;
      j := pg_temp.editar(OA, A, bk, jsonb_build_object('accion', 'cancelar'));
      select p.status::text, p.id::text into t, t3 from public.payments p where p.booking_id = bk;
      select b.status::text into t2 from public.bookings b where b.id = bk;
      out := out || pg_temp.fila('G10c · sin pagar → cancelada, pago failed, sin NTF-15 ni NTF-09 al alumno',
        (j->>'todas')::boolean and t = 'failed' and t2 = 'cancelled'
          and pg_temp.ntf('NTF-15:payment:' || t3) = 0
          and pg_temp.ntf('NTF-09:booking:' || bk || ':student') = 0,
        format('ret=%s pago=%s reserva=%s ntf15=%s', j, t, t2, pg_temp.ntf('NTF-15:payment:' || t3)));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        out := out || pg_temp.fila('G10c · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- ═══ G11 · el owner de B no toca A ════════════════════════════════════
    begin
      j := pg_temp.asignar(OA, A, pg_temp.datos(S1, PFREE, array[1, 3], '10:00', lunes, lunes + 27));
      bk := (j->>'booking_id')::uuid;
      t  := pg_temp.asignar(OB, A, pg_temp.datos(S1, PASG, array[1, 3], '10:00', lunes, lunes + 27))->>'error';
      t2 := pg_temp.asignar(OB, B, pg_temp.datos(S1, PASG, array[1, 3], '10:00', lunes, lunes + 27))->>'error';
      t3 := pg_temp.editar(OB, A, bk, jsonb_build_object('accion', 'cancelar'))->>'error';
      t4 := pg_temp.editar(OB, B, bk, jsonb_build_object('accion', 'cancelar'))->>'error';
      perform pg_temp.claims(OB); execute 'set local role authenticated';
      begin perform * from public.academia_asistencia(A, null); t5 := 'PASÓ';
      exception when others then t5 := sqlstate; end;
      execute 'reset role';
      j2 := jsonb_build_object(
        'TA1', pg_temp.asignar(TA1, A, pg_temp.datos(S2, PASG, array[1], '10:00', lunes, lunes + 6))->>'error',
        'S1',  pg_temp.asignar(S1,  A, pg_temp.datos(S2, PASG, array[1], '10:00', lunes, lunes + 6))->>'error',
        'TA1_editar', pg_temp.editar(TA1, A, bk, jsonb_build_object('accion', 'cancelar'))->>'error');
      select b.status::text as st into bkr from public.bookings b where b.id = bk;
      select count(*) into n from public.bookings x where x.product_id = PASG;
      out := out || pg_temp.fila('G11 · OB: asignar(A) / asignar(B, oferta de A) / editar(A) / editar(B, reserva de A) / asistencia(A) → 42501; tutor y alumno de A → 42501; nada cambia',
        t = '42501' and t2 = '42501' and t3 = '42501' and t4 = '42501' and t5 = '42501'
          and j2->>'TA1' = '42501' and j2->>'S1' = '42501' and j2->>'TA1_editar' = '42501'
          and bkr.st = 'confirmed' and n = 0,
        format('asignar(A)=%s asignar(B)=%s editar(A)=%s editar(B)=%s asistencia=%s otros=%s reserva=%s PASG=%s',
               t, t2, t3, t4, t5, j2, bkr.st, n));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        execute 'reset role';
        out := out || pg_temp.fila('G11 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- ═══ G12 · asistencia ═════════════════════════════════════════════════
    begin
      j := pg_temp.asignar(OA, A, pg_temp.datos(S1, PFREE, array[1, 3], '10:00', lunes, lunes + 27));
      bk := (j->>'booking_id')::uuid;
      update public.sessions set status = 'completed', completed_at = now()
       where id in (select s.id from public.sessions s where s.booking_id = bk order by s.start_at limit 2);
      update public.sessions set status = 'no_show'
       where id in (select s.id from public.sessions s where s.booking_id = bk order by s.start_at offset 2 limit 1);
      perform pg_temp.claims(OA); execute 'set local role authenticated';
      select to_jsonb(x) into j from public.academia_asistencia(A, S1) x where x.booking_id = bk;
      select count(*) into n from public.academia_asistencia(A, null) x;
      execute 'reset role';
      out := out || pg_temp.fila('G12 · asistencia: 8 sesiones, 2 completadas, 1 ausencia, 5 pendientes',
        (j->>'sesiones')::int = 8 and (j->>'completadas')::int = 2 and (j->>'ausencias')::int = 1
          and (j->>'pendientes')::int = 5 and (j->>'canceladas')::int = 0 and n = 1,
        format('fila=%s filas(A)=%s', j, n));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        execute 'reset role';
        out := out || pg_temp.fila('G12 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- ═══ G13 · la asignada no se reserva por el camino del alumno ═════════
    begin
      begin
        perform public.create_booking_line(S1, PASG, array[slot]);
        t := 'PASÓ';
      exception when others then t := sqlstate || ' ' || sqlerrm; end;
      out := out || pg_temp.fila('G13 · create_booking_line sin la marca sobre una oferta asignada → 23514 «la asigna»',
        t like '23514 Esta clase la asigna%', t);
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        out := out || pg_temp.fila('G13 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- ═══ G14 · reagendar una reasignada mira al tutor nuevo ═══════════════
    begin
      bk := public.create_booking_line(S1, PA, array[slot]);
      update public.sessions
         set start_at = ((d5 - 1) + time '11:00') at time zone 'UTC',
             end_at   = ((d5 - 1) + time '12:00') at time zone 'UTC'
       where booking_id = bk;
      perform public.confirm_payment(bk, true);
      select s.id into ses from public.sessions s where s.booking_id = bk;
      perform pg_temp.claims(OA); execute 'set local role authenticated';
      perform public.academia_reasignar_reserva(A, bk, TA2);
      -- 15:00 UTC: libre en la agenda de TA1 (todo el día), fuera de la de TA2.
      begin perform public.proponer_reagenda(ses, (d5 + time '15:00') at time zone 'UTC'); t := 'PASÓ';
      exception when others then t := sqlerrm; end;
      begin perform public.proponer_reagenda(ses, (d5 + time '10:00') at time zone 'UTC'); t2 := 'PASÓ';
      exception when others then t2 := sqlerrm; end;
      select count(*) filter (where h.slot_start = (d5 + time '10:00') at time zone 'UTC'),
             count(*) filter (where h.slot_start = (d5 + time '15:00') at time zone 'UTC')
        into n, n2
        from public.huecos_de_la_sesion(ses, current_date, current_date + 10) h;
      execute 'reset role';
      perform pg_temp.claims(S3); execute 'set local role authenticated';
      begin perform * from public.huecos_de_la_sesion(ses, current_date, current_date + 10); t3 := 'PASÓ';
      exception when others then t3 := sqlstate; end;
      execute 'reset role';
      out := out || pg_temp.fila('G14 · reasignada a TA2 (10-12 UTC): 15:00 rechazada, 10:00 aceptada; huecos_de_la_sesion da la agenda de TA2; un tercero 42501',
        t = 'Ese horario ya no está disponible. Elige otro.' and t2 = 'PASÓ'
          and n = 1 and n2 = 0 and t3 = '42501',
        format('15:00=[%s] 10:00=[%s] huecos 10:00=%s 15:00=%s tercero=%s', t, t2, n, n2, t3));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        execute 'reset role';
        out := out || pg_temp.fila('G14 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- ═══ G15 · D-2: asignada de pago y reasignada ═════════════════════════
    begin
      j := pg_temp.asignar(OA, A, pg_temp.datos(S1, PASG, array[1, 3], '10:00', lunes, lunes + 27));
      bk := (j->>'booking_id')::uuid;
      perform public.confirm_payment(bk, true);
      select s.id into ses from public.sessions s where s.booking_id = bk order by s.start_at limit 1;
      perform pg_temp.claims(OA); execute 'set local role authenticated';
      perform public.academia_reasignar_reserva(A, bk, TA2);
      execute 'reset role';
      perform pg_temp.claims(S1); execute 'set local role authenticated';
      j := public.politica_de_baja(bk);
      begin perform public.proponer_reagenda(ses, (select s.start_at + interval '1 day' from public.sessions s where s.id = ses)); t := 'PASÓ';
      exception when others then t := sqlerrm; end;
      execute 'reset role';
      out := out || pg_temp.fila('G15 · D-2: mandatory de pago reasignada → alumno 100 % (16800); reagendar sigue «obligatoria»',
        (j->>'permitida')::boolean and (j->>'pct')::int = 100 and (j->>'reasignada')::boolean
          and (j->>'reembolso_total')::bigint = 16800 and t like 'Esta clase es obligatoria%',
        format('pol=%s reagenda=[%s]', j, t));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        execute 'reset role';
        out := out || pg_temp.fila('G15 · bloque', false, sqlstate || ' ' || sqlerrm);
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
