-- ============================================================================
-- QA del Lote 2 de academias · RESERVAS: reasignar, reagendar y cancelar
-- (docs/PLAN-CIERRE-ACADEMIAS.md §3 «Lote 2», migración
-- 20261209170200_l2_reservas_reasignar_reagendar_cancelar.sql). Contra la BD de
-- DEV, SIN dejar datos, y DESPUÉS de aplicar esa migración.
--
--   set -a; . ./.env.local; set +a
--   npx supabase db query --remote --yes -f scripts/qa/academias-l2-reservas.sql
--
-- El invariante del dinero de alumno y tutor independientes va APARTE, en
-- scripts/qa/academias-l2-dinero-invariante.sql, porque se corre antes y
-- después de la migración.
--
-- Cubre:
--   R1  owner: politica_de_baja como parte tutor → 100 % (RA-18)
--   R2  owner cancela por academia_cancelar_reserva → 2100, refunded, limpia
--       needs_reassignment
--   R3  owner de B no toca reservas de A (politica, cancelar, reasignar, reagendar)
--   R3b un tutor de A que no es owner, y el alumno, no pasan academia_puerta ni
--       cancelan/reasignan una reserva de otro tutor
--   R4  reasignar a un tutor de OTRA academia → 42501; al mismo tutor → error;
--       grupal → error
--   R5  reasignar de pago: tutor de reserva y sesiones, reassigned_from, hilo
--       nuevo, NTF-47 ×3 con de_pago, recordatorio del tutor traspasado; el
--       alumno cancela con 100 % a < 24 h (RA-16), también si es obligatoria (D-2)
--   R6  reasignada GRATIS: nada cambia (50 % a < 24 h; obligatoria sigue sin
--       poder cancelarse); NTF-47 con de_pago=false
--   R7  reasignar sobre una hora ocupada del tutor nuevo → 23P01
--   R8  Google Calendar: el tutor anterior recibe `cancelada`, el nuevo `confirmada`
--   R8b Google Calendar por el TRIGGER con solo el tutor anterior conectado:
--       se encola la llamada a /sync (N/A si el vault de dev no tiene la URL)
--   R9  reagendar: el owner propone como tutor; el tutor no puede responderle;
--       el alumno acepta → sesión movida y needs_reassignment limpio
--   R9b el owner propone en una reserva NO reasignada: pasa por
--       get_available_slots (hora fuera de rejilla → error; hueco real → ok)
--   R9c «Sin tutor»: el tutor dado de baja no propone ni responde; solo el
--       owner reagenda y entonces se limpia needs_reassignment
--   R10 el admin de EY: «Ver como» reasigna, pero no cancela desde el portal
--   R11 el alumno cancela una «Sin tutor» → needs_reassignment limpio (trigger)
--   R12 una reserva independiente: reasignada=false y es_academia=false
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

-- Reserva 1:1 con su sesión movida a p_inicio; p_pagar: cobro simulado (de
-- pago) o confirm_credit_booking (gratis). Queda `confirmed`.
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
  else
    perform public.confirm_credit_booking(v, p_alumno);
  end if;
  update public.bookings set status = 'confirmed' where id = v and status <> 'confirmed';
  return v;
end $$;

create or replace function pg_temp.qa() returns jsonb language plpgsql as $$
declare
  out   jsonb := '[]'::jsonb;
  r     text := substr(replace(gen_random_uuid()::text, '-', ''), 1, 8);
  dom   text := '@qa-l2-reservas.test';
  OA uuid; OB uuid; ADM uuid; TA1 uuid; TA2 uuid; TB uuid; TI uuid; S1 uuid; S2 uuid;
  A uuid; B uuid;
  PA uuid; PA2 uuid; PFREE uuid; PB uuid; PI uuid;
  slot  timestamptz;
  slot2 timestamptz;
  -- En punto (rejilla de 60 min): desde el L3 reagendar una REASIGNADA exige un
  -- hueco de huecos_del_tutor, y a «ahora + 72 h» al minuto solo cae en :00.
  lejos timestamptz := date_trunc('day', now()) + interval '3 days 12 hours';
  cerca timestamptz := date_trunc('minute', now()) + interval '10 hours';
  bk uuid; bk2 uuid; ses uuid; rsc uuid;
  j jsonb; j2 jsonb;
  pay record; bkr record;
  t text; t2 text; t3 text; t4 text;
  n int; n2 int; n3 int;
  ok boolean;
begin
  begin
    -- ═══ PREPARACIÓN (como postgres) ══════════════════════════════════════
    OA  := pg_temp.mk_user('oa-'  || r || dom);
    OB  := pg_temp.mk_user('ob-'  || r || dom);
    ADM := pg_temp.mk_user('adm-' || r || dom);
    TA1 := pg_temp.mk_user('ta1-' || r || dom);
    TA2 := pg_temp.mk_user('ta2-' || r || dom);
    TB  := pg_temp.mk_user('tb-'  || r || dom);
    TI  := pg_temp.mk_user('ti-'  || r || dom);
    S1  := pg_temp.mk_user('s1-'  || r || dom);
    S2  := pg_temp.mk_user('s2-'  || r || dom);
    insert into public.user_roles (user_id, role) values (ADM, 'admin');

    insert into public.academies (name, slug, status, owner_id, commission_pct, payout_country)
    values ('QA L2 Academia A ' || r, 'qa-l2-a-' || r, 'active', OA, 80, 'US') returning id into A;
    insert into public.academies (name, slug, status, owner_id, commission_pct, payout_country)
    values ('QA L2 Academia B ' || r, 'qa-l2-b-' || r, 'active', OB, 80, 'US') returning id into B;
    insert into public.academy_members (academy_id, email, profile_id, role, status, accepted_at)
    values (A, 'oa-' || r || dom, OA, 'admin', 'active', now()),
           (B, 'ob-' || r || dom, OB, 'admin', 'active', now()),
           (A, 's1-' || r || dom, S1, 'student', 'active', now()),
           (A, 's2-' || r || dom, S2, 'student', 'active', now()),
           (B, 's1-' || r || dom, S1, 'student', 'active', now());

    insert into public.tutor_profiles (profile_id, academy_id, approval_status, display_name)
    values (TA1, A, 'approved', 'QA Tutor A1'), (TA2, A, 'approved', 'QA Tutor A2'),
           (TB, B, 'approved', 'QA Tutor B'), (TI, null, 'approved', 'QA Tutor Indep');
    insert into public.user_roles (user_id, role)
    values (TA1, 'tutor'), (TA2, 'tutor'), (TB, 'tutor'), (TI, 'tutor')
    on conflict do nothing;
    insert into public.availability_rules (tutor_id, weekday, start_time, end_time)
    select tt, d, '00:00', '23:59' from unnest(array[TA1, TA2, TB, TI]) tt, generate_series(0, 6) d;

    insert into public.products (tutor_id, academy_id, title, pricing_model, price_amount, currency,
                                 session_duration_min, status, visibility, auto_accept_bookings)
    values (TA1, A, 'QA L2 A1 ' || r, 'per_session', 2000, 'USD', 60, 'active', 'public', true)
    returning id into PA;
    insert into public.products (tutor_id, academy_id, title, pricing_model, price_amount, currency,
                                 session_duration_min, status, visibility, auto_accept_bookings)
    values (TA2, A, 'QA L2 A2 ' || r, 'per_session', 2000, 'USD', 60, 'active', 'public', true)
    returning id into PA2;
    insert into public.products (tutor_id, academy_id, title, pricing_model, price_amount, currency,
                                 session_duration_min, status, visibility, auto_accept_bookings)
    values (TA1, A, 'QA L2 gratis ' || r, 'per_session', 0, 'USD', 60, 'active', 'public', true)
    returning id into PFREE;
    insert into public.products (tutor_id, academy_id, title, pricing_model, price_amount, currency,
                                 session_duration_min, status, visibility, auto_accept_bookings)
    values (TB, B, 'QA L2 B ' || r, 'per_session', 2000, 'USD', 60, 'active', 'public', true)
    returning id into PB;
    insert into public.products (tutor_id, title, pricing_model, price_amount, currency,
                                 session_duration_min, status, visibility, auto_accept_bookings)
    values (TI, 'QA L2 indep ' || r, 'per_session', 2000, 'USD', 60, 'active', 'public', true)
    returning id into PI;

    select g.slot_start into slot
      from public.get_available_slots(PA, current_date, current_date + 30) g limit 1;
    if slot is null then
      raise exception 'PREPARACION: get_available_slots no da huecos al tutor A1';
    end if;

    -- ═══ R1 · el owner como parte tutor ════════════════════════════════════
    begin
      bk := pg_temp.reserva(S1, PA, slot, cerca, true);
      perform pg_temp.claims(OA); execute 'set local role authenticated';
      j := public.politica_de_baja(bk);
      execute 'reset role';
      out := out || pg_temp.fila('R1 · owner < 24 h: permitida, es_tutor, es_academia, 100 % = 2100',
        (j->>'permitida')::boolean and (j->>'es_tutor')::boolean and (j->>'es_academia')::boolean
          and (j->>'pct')::int = 100 and (j->>'reembolso_total')::bigint = 2100
          and not (j->>'reasignada')::boolean,
        j::text);
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        execute 'reset role';
        out := out || pg_temp.fila('R1 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- ═══ R2 · el owner cancela desde el portal (RA-18) ═══════════════════
    begin
      bk := pg_temp.reserva(S1, PA, slot, cerca, true);
      update public.bookings set needs_reassignment = true where id = bk;
      perform pg_temp.claims(OA); execute 'set local role authenticated';
      j := public.academia_cancelar_reserva(A, bk, 'QA la academia cancela');
      execute 'reset role';
      select p.status::text as st, p.refunded_amount into pay from public.payments p where p.booking_id = bk;
      select b.status::text as st, b.needs_reassignment, b.cancel_reason into bkr
        from public.bookings b where b.id = bk;
      out := out || pg_temp.fila('R2 · academia_cancelar_reserva: 100 % = 2100, refunded, sin «Sin tutor»',
        (j->>'refund_pct')::int = 100 and (j->>'refund_amount')::bigint = 2100
          and pay.st = 'refunded' and pay.refunded_amount = 2100
          and bkr.st = 'cancelled' and not bkr.needs_reassignment
          and bkr.cancel_reason = 'QA la academia cancela',
        format('ret=%s pago=%s devuelto=%s reserva=%s needs=%s', j, pay.st, pay.refunded_amount,
               bkr.st, bkr.needs_reassignment));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        execute 'reset role';
        out := out || pg_temp.fila('R2 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- ═══ R3 · el owner de B no toca reservas de A ═══════════════════════
    begin
      bk := pg_temp.reserva(S1, PA, slot, lejos, true);
      select s.id into ses from public.sessions s where s.booking_id = bk;
      perform pg_temp.claims(OB); execute 'set local role authenticated';
      j := public.politica_de_baja(bk);
      begin perform public.academia_cancelar_reserva(B, bk, null); t := 'PASÓ';
      exception when others then t := sqlstate; end;
      begin perform public.academia_cancelar_reserva(A, bk, null); t2 := 'PASÓ';
      exception when others then t2 := sqlstate; end;
      begin perform public.academia_reasignar_reserva(A, bk, TA2); t3 := 'PASÓ';
      exception when others then t3 := sqlstate; end;
      begin perform public.proponer_reagenda(ses, lejos + interval '1 day'); t4 := 'PASÓ';
      exception when others then t4 := sqlstate; end;
      begin perform public.cancel_booking(bk, null); n := 1;
      exception when others then n := 0; end;
      execute 'reset role';
      select p.status::text as st, p.refunded_amount into pay from public.payments p where p.booking_id = bk;
      select b.tutor_id into bkr from public.bookings b where b.id = bk;
      out := out || pg_temp.fila('R3 · owner de B: politica no permitida; cancelar/reasignar 42501; reagendar 42501; cancel_booking no pasa',
        not (j->>'permitida')::boolean and t = '42501' and t2 = '42501' and t3 = '42501'
          and t4 = '42501' and n = 0 and pay.st = 'paid' and pay.refunded_amount = 0 and bkr.tutor_id = TA1,
        format('pol=%s cancelar(B)=%s cancelar(A)=%s reasignar=%s reagendar=%s cancel_booking=%s pago=%s',
               j->>'permitida', t, t2, t3, t4, n, pay.st));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        execute 'reset role';
        out := out || pg_temp.fila('R3 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- ═══ R3b · un tutor de A (no owner) y el alumno ════════════════════
    begin
      bk := pg_temp.reserva(S2, PA, slot, lejos, true);
      perform pg_temp.claims(TA2); execute 'set local role authenticated';
      j := public.politica_de_baja(bk);
      begin perform public.academia_cancelar_reserva(A, bk, null); t := 'PASÓ';
      exception when others then t := sqlstate; end;
      begin perform public.academia_reasignar_reserva(A, bk, TA2); t2 := 'PASÓ';
      exception when others then t2 := sqlstate; end;
      begin perform public.cancel_booking(bk, null); n := 1;
      exception when others then n := 0; end;
      execute 'reset role';
      perform pg_temp.claims(S1); execute 'set local role authenticated';
      begin perform public.academia_cancelar_reserva(A, bk, null); t3 := 'PASÓ';
      exception when others then t3 := sqlstate; end;
      begin perform public.academia_reasignar_reserva(A, bk, TA2); t4 := 'PASÓ';
      exception when others then t4 := sqlstate; end;
      execute 'reset role';
      select p.status::text as st, p.refunded_amount into pay from public.payments p where p.booking_id = bk;
      select b.tutor_id, b.status::text as st into bkr from public.bookings b where b.id = bk;
      out := out || pg_temp.fila('R3b · tutor A2 (no owner): politica no permitida, academia_* 42501, cancel_booking no pasa; alumno: academia_* 42501',
        not coalesce((j->>'permitida')::boolean, false) and t = '42501' and t2 = '42501' and n = 0
          and t3 = '42501' and t4 = '42501'
          and pay.st = 'paid' and pay.refunded_amount = 0 and bkr.tutor_id = TA1 and bkr.st = 'confirmed',
        format('pol=%s TA2 cancelar=%s reasignar=%s cancel_booking=%s · S1 cancelar=%s reasignar=%s · pago=%s',
               j->>'permitida', t, t2, n, t3, t4, pay.st));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        execute 'reset role';
        out := out || pg_temp.fila('R3b · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- ═══ R4 · reasignar fuera de lo permitido ═══════════════════════════
    begin
      bk := pg_temp.reserva(S1, PA, slot, lejos, true);
      perform pg_temp.claims(OA); execute 'set local role authenticated';
      begin perform public.academia_reasignar_reserva(A, bk, TB); t := 'PASÓ';
      exception when others then t := sqlstate || ' ' || sqlerrm; end;
      begin perform public.academia_reasignar_reserva(A, bk, TI); t2 := 'PASÓ';
      exception when others then t2 := sqlstate || ' ' || sqlerrm; end;
      begin perform public.academia_reasignar_reserva(A, bk, TA1); t3 := 'PASÓ';
      exception when others then t3 := sqlstate || ' ' || sqlerrm; end;
      execute 'reset role';
      -- un tutor de A dado de baja (suspended) tampoco vale
      update public.tutor_profiles set approval_status = 'suspended' where profile_id = TA2;
      perform pg_temp.claims(OA); execute 'set local role authenticated';
      begin perform public.academia_reasignar_reserva(A, bk, TA2); t4 := 'PASÓ';
      exception when others then t4 := sqlstate || ' ' || sqlerrm; end;
      execute 'reset role';
      select b.tutor_id, b.reassigned_from into bkr from public.bookings b where b.id = bk;
      out := out || pg_temp.fila('R4 · a tutor de otra academia / independiente / suspendido → 42501; al mismo → 23514; nada cambia',
        t like '42501%' and t2 like '42501%' and t3 like '23514%' and t4 like '42501%'
          and bkr.tutor_id = TA1 and bkr.reassigned_from is null,
        format('B=[%s] indep=[%s] mismo=[%s] suspendido=[%s]', t, t2, t3, t4));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        execute 'reset role';
        out := out || pg_temp.fila('R4 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- ═══ R5 · reasignar una de pago, y el alumno cancela al 100 % ═══════
    begin
      bk := pg_temp.reserva(S1, PA, slot, cerca, true);
      select s.id into ses from public.sessions s where s.booking_id = bk;
      update public.bookings set needs_reassignment = true where id = bk;
      -- un recordatorio del tutor ya encolado para esa sesión
      perform public.enqueue_notification(TA1, 'NTF-11', 'email', 'booking_reminder_24h',
        jsonb_build_object('booking_id', bk, 'session_id', ses, 'para', 'tutor'),
        'NTF-11:session:' || ses || ':tutor');

      perform pg_temp.claims(S1); execute 'set local role authenticated';
      j2 := public.politica_de_baja(bk);           -- ANTES: < 24 h → 50 %
      execute 'reset role';

      perform pg_temp.claims(OA); execute 'set local role authenticated';
      j := public.academia_reasignar_reserva(A, bk, TA2);
      execute 'reset role';

      select b.tutor_id, b.reassigned_from, b.needs_reassignment into bkr from public.bookings b where b.id = bk;
      select count(*) into n from public.sessions s where s.booking_id = bk and s.tutor_id = TA2;
      select count(*) into n2 from public.conversations c where c.student_id = S1 and c.tutor_id = TA2;
      select count(*) into n3 from public.notifications x
       where x.type = 'NTF-47' and x.template = 'booking_reassigned'
         and (x.payload->>'booking_id')::uuid = bk and (x.payload->>'de_pago')::boolean
         and x.recipient_id in (S1, TA1, TA2);
      out := out || pg_temp.fila('R5 · reasignada: reserva y sesión de A2, reassigned_from A1, needs limpio, hilo nuevo, NTF-47 ×3 de pago',
        (j->>'tutor_nuevo')::uuid = TA2 and (j->>'de_pago')::boolean and (j->>'sesiones')::int = 1
          and bkr.tutor_id = TA2 and bkr.reassigned_from = TA1 and not bkr.needs_reassignment
          and n = 1 and n2 = 1 and n3 = 3,
        format('ret=%s needs=%s ses_A2=%s hilo=%s ntf47=%s', j, bkr.needs_reassignment, n, n2, n3));

      select count(*) into n from public.notifications x
       where x.idempotency_key = 'NTF-11:session:' || ses || ':tutor' and x.recipient_id = TA2
         and x.status = 'pending';
      select count(*) into n2 from public.notifications x
       where x.idempotency_key like 'NTF-11:session:' || ses || ':tutor:reasignada:%'
         and x.recipient_id = TA1 and x.status = 'failed';
      out := out || pg_temp.fila('R5 · el recordatorio del tutor pasa al nuevo (el viejo a failed, fuera de su clave)',
        n = 1 and n2 = 1, format('nuevo_pendiente=%s viejo_failed=%s', n, n2));

      perform pg_temp.claims(S1); execute 'set local role authenticated';
      j := public.politica_de_baja(bk);
      execute 'reset role';
      out := out || pg_temp.fila('R5 · RA-16: alumno < 24 h, reasignada de pago → 100 % = 2100 (antes 50 %)',
        (j2->>'pct')::int = 50 and (j->>'permitida')::boolean and not (j->>'es_tutor')::boolean
          and (j->>'pct')::int = 100 and (j->>'reasignada')::boolean
          and (j->>'reembolso_total')::bigint = 2100,
        format('antes=%s después=%s', j2->>'pct', j));

      -- D-2: obligatoria y reasignada de pago → manda RA-16
      update public.bookings set mandatory = true where id = bk;
      perform pg_temp.claims(S1); execute 'set local role authenticated';
      j := public.cancel_booking(bk, 'QA me reasignaron');
      execute 'reset role';
      select p.status::text as st, p.refunded_amount into pay from public.payments p where p.booking_id = bk;
      out := out || pg_temp.fila('R5 · D-2: obligatoria + reasignada de pago, el alumno cancela con 2100',
        (j->>'refund_pct')::int = 100 and (j->>'refund_amount')::bigint = 2100
          and pay.st = 'refunded' and pay.refunded_amount = 2100,
        format('ret=%s pago=%s devuelto=%s', j, pay.st, pay.refunded_amount));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        execute 'reset role';
        out := out || pg_temp.fila('R5 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- R5b · si la primera sesión pendiente ya empezó, el 100 % de RA-16 se acaba
    begin
      bk := pg_temp.reserva(S1, PA, slot, cerca, true);
      perform pg_temp.claims(OA); execute 'set local role authenticated';
      perform public.academia_reasignar_reserva(A, bk, TA2);
      execute 'reset role';
      update public.sessions set start_at = now() - interval '5 minutes', end_at = now() + interval '55 minutes'
       where booking_id = bk;
      perform pg_temp.claims(S1); execute 'set local role authenticated';
      j := public.politica_de_baja(bk);
      execute 'reset role';
      out := out || pg_temp.fila('R5b · D-3: empezada la primera sesión pendiente, vuelve RN-37 (50 %)',
        (j->>'permitida')::boolean and (j->>'pct')::int = 50 and not (j->>'reasignada')::boolean,
        j::text);
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        execute 'reset role';
        out := out || pg_temp.fila('R5b · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- ═══ R6 · reasignada GRATIS: nada cambia ═════════════════════════════
    begin
      bk := pg_temp.reserva(S1, PFREE, slot, cerca, false);
      perform pg_temp.claims(OA); execute 'set local role authenticated';
      j := public.academia_reasignar_reserva(A, bk, TA2);
      execute 'reset role';
      select count(*) into n from public.notifications x
       where x.type = 'NTF-47' and (x.payload->>'booking_id')::uuid = bk
         and not (x.payload->>'de_pago')::boolean;
      perform pg_temp.claims(S1); execute 'set local role authenticated';
      j2 := public.politica_de_baja(bk);
      execute 'reset role';
      update public.bookings set mandatory = true where id = bk;
      perform pg_temp.claims(S1); execute 'set local role authenticated';
      begin perform public.cancel_booking(bk, null); t := 'PASÓ';
      exception when others then t := sqlstate || ' ' || sqlerrm; end;
      execute 'reset role';
      out := out || pg_temp.fila('R6 · gratis: de_pago=false, NTF-47 ×3, alumno < 24 h → 50 % (sin RA-16); obligatoria → no cancela',
        not (j->>'de_pago')::boolean and n = 3 and (j2->>'permitida')::boolean
          and (j2->>'pct')::int = 50 and not (j2->>'reasignada')::boolean
          and (j2->>'reembolso_total')::bigint = 0 and t like '23514%obligatoria%',
        format('ret=%s ntf47=%s pol=%s obligatoria=[%s]', j, n, j2, t));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        execute 'reset role';
        out := out || pg_temp.fila('R6 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- ═══ R7 · solape con el tutor nuevo ═════════════════════════════════
    begin
      bk  := pg_temp.reserva(S1, PA,  slot, lejos, true);
      bk2 := pg_temp.reserva(S2, PA2, slot, lejos + interval '30 minutes', true);   -- A2 ocupado
      perform pg_temp.claims(OA); execute 'set local role authenticated';
      begin perform public.academia_reasignar_reserva(A, bk, TA2); t := 'PASÓ';
      exception when others then t := sqlstate || ' ' || sqlerrm; end;
      execute 'reset role';
      select b.tutor_id, b.reassigned_from into bkr from public.bookings b where b.id = bk;
      select count(*) into n from public.sessions s where s.booking_id = bk and s.tutor_id = TA1;
      out := out || pg_temp.fila('R7 · solape con otra clase del tutor nuevo → 23P01 y nada cambia',
        t like '23P01%' and bkr.tutor_id = TA1 and bkr.reassigned_from is null and n = 1,
        format('err=[%s] tutor=%s ses_A1=%s', t, bkr.tutor_id = TA1, n));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        execute 'reset role';
        out := out || pg_temp.fila('R7 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- ═══ R8 · Google Calendar tras reasignar ═══════════════════════════
    begin
      bk := pg_temp.reserva(S1, PA, slot, lejos, true);
      select s.id into ses from public.sessions s where s.booking_id = bk;
      insert into public.google_calendar_connections (user_id, refresh_token)
      values (TA1, 'qa'), (TA2, 'qa');
      perform pg_temp.claims(OA); execute 'set local role authenticated';
      perform public.academia_reasignar_reserva(A, bk, TA2);
      execute 'reset role';
      select count(*) filter (where e.user_id = TA1 and e.estado = 'cancelada' and e.soy_tutor),
             count(*) filter (where e.user_id = TA2 and e.estado = 'confirmada' and e.soy_tutor),
             count(*)
        into n, n2, n3
        from public.google_calendar_eventos(array[ses], null) e;
      out := out || pg_temp.fila('R8 · google_calendar_eventos: A1 cancelada, A2 confirmada',
        n = 1 and n2 = 1 and n3 = 2, format('A1_cancelada=%s A2_confirmada=%s filas=%s', n, n2, n3));
      -- el volcado inicial del anterior no le devuelve nada que crear
      select count(*) into n from public.google_calendar_eventos(null, TA1) e where e.session_id = ses;
      out := out || pg_temp.fila('R8 · el volcado inicial de A1 ya no trae esa sesión', n = 0, format('filas=%s', n));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        execute 'reset role';
        out := out || pg_temp.fila('R8 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- R8b · el TRIGGER, con solo el tutor ANTERIOR conectado: tiene que
    -- encolar la llamada a /sync (net.http_request_queue) con esa sesión.
    begin
      bk := pg_temp.reserva(S1, PA, slot, lejos, true);
      select s.id into ses from public.sessions s where s.booking_id = bk;
      insert into public.google_calendar_connections (user_id, refresh_token) values (TA1, 'qa');
      select count(*) into n from net.http_request_queue q
       where convert_from(q.body, 'UTF8') like '%' || ses || '%';
      perform pg_temp.claims(OA); execute 'set local role authenticated';
      perform public.academia_reasignar_reserva(A, bk, TA2);
      execute 'reset role';
      select count(*) into n2 from net.http_request_queue q
       where q.url like '%/api/calendario/google/sync'
         and convert_from(q.body, 'UTF8') like '%' || ses || '%';
      ok := exists (select 1 from vault.decrypted_secrets where name = 'ey_site_url')
        and exists (select 1 from vault.decrypted_secrets where name = 'ey_cron_secret');
      out := out || pg_temp.fila('R8b · solo A1 conectado: reasignar encola /sync con la sesión (trigger)',
        case when ok then n2 > n else null end,
        format('vault=%s antes=%s después=%s', ok, n, n2));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        execute 'reset role';
        out := out || pg_temp.fila('R8b · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- ═══ R9 · reagendar con el owner como parte tutor ═══════════════════
    begin
      bk := pg_temp.reserva(S1, PA, slot, lejos, true);
      select s.id into ses from public.sessions s where s.booking_id = bk;
      perform pg_temp.claims(OA); execute 'set local role authenticated';
      perform public.academia_reasignar_reserva(A, bk, TA2);   -- sin_agenda: no mira get_available_slots
      rsc := public.proponer_reagenda(ses, lejos + interval '1 day');
      execute 'reset role';
      update public.bookings set needs_reassignment = true where id = bk;
      perform pg_temp.claims(TA2); execute 'set local role authenticated';
      begin perform public.responder_reagenda(rsc, true); t := 'PASÓ';
      exception when others then t := sqlstate; end;
      execute 'reset role';
      perform pg_temp.claims(S1); execute 'set local role authenticated';
      perform public.responder_reagenda(rsc, true);
      execute 'reset role';
      select r2.proposed_by, r2.status into bkr from public.session_reschedules r2 where r2.id = rsc;
      select count(*) into n from public.sessions s
       where s.id = ses and s.start_at = lejos + interval '1 day' and s.tutor_id = TA2;
      select b.needs_reassignment into ok from public.bookings b where b.id = bk;
      out := out || pg_temp.fila('R9 · owner propone (tutor); A2 no se responde a sí mismo (42501); el alumno acepta; needs limpio',
        bkr.proposed_by = 'tutor' and bkr.status = 'accepted' and t = '42501' and n = 1 and not ok,
        format('propuso=%s estado=%s tutor_responde=%s movida=%s needs=%s', bkr.proposed_by, bkr.status, t, n, ok));

      -- el alumno propone y responde el owner
      perform pg_temp.claims(S1); execute 'set local role authenticated';
      rsc := public.proponer_reagenda(ses, lejos + interval '2 days');
      execute 'reset role';
      perform pg_temp.claims(OA); execute 'set local role authenticated';
      perform public.responder_reagenda(rsc, false);
      execute 'reset role';
      select r2.status into t2 from public.session_reschedules r2 where r2.id = rsc;
      out := out || pg_temp.fila('R9 · el alumno propone y el owner responde (rechaza)', t2 = 'rejected', t2);
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        execute 'reset role';
        out := out || pg_temp.fila('R9 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- R9b · el owner propone en una reserva NO reasignada: get_available_slots
    begin
      bk := pg_temp.reserva(S1, PA, slot, lejos, true);
      select s.id into ses from public.sessions s where s.booking_id = bk;
      perform pg_temp.claims(OA); execute 'set local role authenticated';
      begin
        perform public.proponer_reagenda(ses, date_trunc('hour', lejos) + interval '1 day 7 minutes');
        t := 'PASÓ';
      exception when others then t := sqlerrm; end;
      execute 'reset role';
      select g.slot_start into slot2
        from public.get_available_slots(PA, current_date + 4, current_date + 8) g
       where g.slot_start > now() + interval '48 hours' and g.slot_start <> lejos
       limit 1;
      perform pg_temp.claims(OA); execute 'set local role authenticated';
      begin rsc := public.proponer_reagenda(ses, slot2); t2 := 'PASÓ';
      exception when others then t2 := sqlstate || ' ' || sqlerrm; end;
      execute 'reset role';
      out := out || pg_temp.fila('R9b · owner en reserva no reasignada: fuera de rejilla → «ya no está disponible»; hueco real → ok',
        t like 'Ese horario ya no está disponible%' and t2 = 'PASÓ',
        format('fuera=[%s] hueco=%s [%s]', t, slot2, t2));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        execute 'reset role';
        out := out || pg_temp.fila('R9b · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- R9c · «Sin tutor»: el tutor dado de baja ya no es la parte tutor
    begin
      bk := pg_temp.reserva(S1, PA, slot, lejos, true);
      select s.id into ses from public.sessions s where s.booking_id = bk;
      update public.bookings set needs_reassignment = true where id = bk;
      perform pg_temp.claims(TA1); execute 'set local role authenticated';
      begin perform public.proponer_reagenda(ses, lejos + interval '1 day'); t := 'PASÓ';
      exception when others then t := sqlstate; end;
      execute 'reset role';
      perform pg_temp.claims(S1); execute 'set local role authenticated';
      rsc := public.proponer_reagenda(ses, lejos + interval '1 day');
      execute 'reset role';
      perform pg_temp.claims(TA1); execute 'set local role authenticated';
      begin perform public.responder_reagenda(rsc, true); t2 := 'PASÓ';
      exception when others then t2 := sqlstate; end;
      execute 'reset role';
      select b.needs_reassignment into ok from public.bookings b where b.id = bk;
      perform pg_temp.claims(OA); execute 'set local role authenticated';
      perform public.responder_reagenda(rsc, true);
      execute 'reset role';
      select b.needs_reassignment into bkr from public.bookings b where b.id = bk;
      out := out || pg_temp.fila('R9c · Sin tutor: A1 no propone ni responde (42501), la cola sigue; el owner acepta → needs limpio',
        t = '42501' and t2 = '42501' and ok and not bkr.needs_reassignment,
        format('A1_propone=%s A1_responde=%s needs_tras_A1=%s needs_tras_owner=%s',
               t, t2, ok, bkr.needs_reassignment));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        execute 'reset role';
        out := out || pg_temp.fila('R9c · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- R9d · la baja (170400) retira lo pendiente del tutor que se va
    begin
      bk := pg_temp.reserva(S1, PA, slot, lejos, true);
      select s.id into ses from public.sessions s where s.booking_id = bk;
      select g.slot_start into slot2
        from public.get_available_slots(PA, current_date + 4, current_date + 8) g
       where g.slot_start > now() + interval '48 hours' and g.slot_start <> lejos
       limit 1;
      perform pg_temp.claims(TA1); execute 'set local role authenticated';
      rsc := public.proponer_reagenda(ses, slot2);
      perform public.tutor_pedir_dia_libre(current_date + 20, null, null, 'QA R9d');
      execute 'reset role';
      perform pg_temp.claims(OA); execute 'set local role authenticated';
      perform public.academia_baja_tutor(A, TA1);
      execute 'reset role';
      select r2.status into t from public.session_reschedules r2 where r2.id = rsc;
      select count(*) into n from public.availability_requests q
       where q.tutor_id = TA1 and q.academy_id = A and q.status = 'pending';
      select count(*) into n2 from public.availability_requests q
       where q.tutor_id = TA1 and q.academy_id = A and q.status = 'rejected'
         and q.decision_reason = 'El tutor salió de la academia.';
      out := out || pg_temp.fila('R9d · baja: su propuesta de reagenda → withdrawn y su día libre → rejected',
        t = 'withdrawn' and n = 0 and n2 = 1,
        format('propuesta=%s pendientes=%s rechazadas=%s', t, n, n2));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        execute 'reset role';
        out := out || pg_temp.fila('R9d · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- R11 · las lecturas del detalle (170500)
    begin
      bk := pg_temp.reserva(S1, PA, slot, lejos, true);
      perform pg_temp.claims(OA); execute 'set local role authenticated';
      select count(*) into n from public.academia_reserva_sesiones(A, bk);
      select count(*) into n2 from public.academia_reservas(A, jsonb_build_object('id', bk));
      execute 'reset role';
      perform pg_temp.claims(OB); execute 'set local role authenticated';
      begin perform public.academia_reserva_sesiones(B, bk); t := 'PASÓ';
      exception when others then t := sqlstate; end;
      begin perform public.academia_reserva_sesiones(A, bk); t2 := 'PASÓ';
      exception when others then t2 := sqlstate; end;
      execute 'reset role';
      out := out || pg_temp.fila('R11 · reserva_sesiones del owner: 1 sesión; reservas por id: 1 fila; owner de B → 42501 con su id y con el de A',
        n = 1 and n2 = 1 and t = '42501' and t2 = '42501',
        format('sesiones=%s por_id=%s B_con_B=%s B_con_A=%s', n, n2, t, t2));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        execute 'reset role';
        out := out || pg_temp.fila('R11 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- ═══ R10 · el admin de EY ═══════════════════════════════════════════
    begin
      bk := pg_temp.reserva(S1, PA, slot, lejos, true);
      perform pg_temp.claims(ADM); execute 'set local role authenticated';
      begin perform public.academia_reasignar_reserva(A, bk, TA2); t := 'PASÓ';
      exception when others then t := sqlstate || ' ' || sqlerrm; end;
      begin perform public.academia_cancelar_reserva(A, bk, null); t2 := 'PASÓ';
      exception when others then t2 := sqlstate || ' ' || sqlerrm; end;
      execute 'reset role';
      select p.status::text as st into pay from public.payments p where p.booking_id = bk;
      out := out || pg_temp.fila('R10 · admin EY: reasigna por «Ver como»; cancelar desde el portal 42501',
        t = 'PASÓ' and t2 like '42501%' and pay.st = 'paid', format('reasignar=[%s] cancelar=[%s]', t, t2));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        execute 'reset role';
        out := out || pg_temp.fila('R10 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- ═══ R11 · el alumno cancela una «Sin tutor» ═══════════════════════
    begin
      bk := pg_temp.reserva(S1, PA, slot, lejos, true);
      update public.bookings set needs_reassignment = true where id = bk;
      perform pg_temp.claims(S1); execute 'set local role authenticated';
      j := public.cancel_booking(bk, null);
      execute 'reset role';
      select b.status::text as st, b.needs_reassignment into bkr from public.bookings b where b.id = bk;
      out := out || pg_temp.fila('R11 · cancelar limpia needs_reassignment (trigger) y RN-37 normal (≥ 24 h: 100 %)',
        bkr.st = 'cancelled' and not bkr.needs_reassignment and (j->>'refund_pct')::int = 100,
        format('reserva=%s needs=%s ret=%s', bkr.st, bkr.needs_reassignment, j));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        execute 'reset role';
        out := out || pg_temp.fila('R11 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- ═══ R12 · independiente: las claves nuevas en false ═════════════════
    begin
      bk := pg_temp.reserva(S1, PI, slot, cerca, true);
      perform pg_temp.claims(S1); execute 'set local role authenticated';
      j := public.politica_de_baja(bk);
      execute 'reset role';
      perform pg_temp.claims(TI); execute 'set local role authenticated';
      j2 := public.politica_de_baja(bk);
      execute 'reset role';
      perform pg_temp.claims(OA); execute 'set local role authenticated';
      begin perform public.cancel_booking(bk, null); t := 'PASÓ';
      exception when others then t := sqlstate; end;
      execute 'reset role';
      out := out || pg_temp.fila('R12 · independiente: alumno 50 %, tutor 100 %, reasignada/es_academia false; un owner ajeno no cancela',
        (j->>'pct')::int = 50 and not (j->>'reasignada')::boolean and not (j->>'es_academia')::boolean
          and (j2->>'pct')::int = 100 and not (j2->>'es_academia')::boolean and t = '23514',
        format('alumno=%s tutor=%s owner_ajeno=%s', j, j2, t));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        execute 'reset role';
        out := out || pg_temp.fila('R12 · bloque', false, sqlstate || ' ' || sqlerrm);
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
