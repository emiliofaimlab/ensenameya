-- ============================================================================
-- QA del Lote 7 de academias · MATRIZ DE RLS y el invariante del dinero.
-- Contra DEV, sin dejar datos (ROLLBACK_OK). No depende de
-- supabase/seed/dev-academia-qa.sql: siembra lo suyo dentro del bloque.
--
--   set -a; . ./.env.local; set +a
--   npx supabase db query --linked --yes -f scripts/qa/academias-l7-matriz.sql
--
-- Filas: las tablas de academias (academies, academy_members,
-- availability_requests, la vista academies_public y las dos ofertas de
-- products que gobierna RA-07) y las lecturas academia_* del portal, más las
-- tres lecturas del lado del tutor y del alumno.
-- Columnas (personas):
--   anon · alumno de la lista (SL) · alumno ajeno (SX) · tutor de academia (TA)
--   · tutor independiente (TI) · owner de A (OA) · owner de B (OB) · admin (ADM)
-- Celda esperada:
--   ve    = la consulta cuenta ≥ 1 fila
--   no    = 0 filas (la RLS la tapa sin error)
--   42501 = sin permiso (grant de tabla/columna, o la puerta academia_puerta)
--   pasa  = la RPC no lanza (ve o no: lo que importa es la puerta)
-- Una línea por celda: PASS/FAIL, «fila · persona», esperado y obtenido.
-- Al final, D1: gross = platform_fee + tutor_net + service_fee sobre TODOS los
-- payments de reservas de academia que hay en dev (solo lectura).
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

-- Ejecuta p_sql (devuelve UN número) COMO p_uid; null = anon.
-- → 've' (> 0), 'no' (0) o el sqlstate del error.
create or replace function pg_temp.como(p_uid uuid, p_sql text)
returns text language plpgsql as $$
declare n bigint; res text;
begin
  if p_uid is null then
    perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
    execute 'set local role anon';
  else
    perform set_config('request.jwt.claims',
      json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
    execute 'set local role authenticated';
  end if;
  begin
    execute p_sql into n;
    res := case when coalesce(n, 0) > 0 then 've' else 'no' end;
  exception when others then
    res := sqlstate;
  end;
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  return res;
end $$;

-- Una fila de la matriz: las ocho personas contra lo esperado.
create or replace function pg_temp.matriz(p_fila text, p_sql text, p_esp text[],
                                          p_uids uuid[], p_nombres text[])
returns jsonb language plpgsql as $$
declare out jsonb := '[]'::jsonb; got text; ok boolean;
begin
  for i in 1 .. array_length(p_nombres, 1) loop
    got := pg_temp.como(p_uids[i], p_sql);
    ok  := got = p_esp[i] or (p_esp[i] = 'pasa' and got in ('ve', 'no'));
    out := out || pg_temp.fila(p_fila || ' · ' || p_nombres[i], ok,
                               format('esperado %s, obtenido %s', p_esp[i], got));
  end loop;
  return out;
end $$;

create or replace function pg_temp.qa() returns jsonb language plpgsql as $$
declare
  out jsonb := '[]'::jsonb;
  r   text := substr(replace(gen_random_uuid()::text, '-', ''), 1, 8);
  dom text := '@qa-l7.test';
  OA uuid; OB uuid; ADM uuid; TA uuid; TI uuid; SL uuid; SX uuid;
  A uuid; B uuid; D uuid;
  PPRIV uuid; PPUB uuid; mSL uuid; rsv uuid; conv uuid;
  U  uuid[];
  N  text[] := array['anon', 'alumno lista', 'alumno ajeno', 'tutor academia',
                     'tutor indep', 'owner A', 'owner B', 'admin'];
  --                 anon     SL       SX       TA       TI       OA      OB       ADM
  TODOS_VE  text[] := array['ve',   've',    've',    've',    've',    've',   've',    've'];
  TODOS_42501  text[] := array['42501','42501','42501','42501','42501','42501','42501','42501'];
  PUERTA    text[] := array['42501','42501','42501','42501','42501','pasa', '42501','pasa'];
  v_mal bigint; v_tot bigint; v_det text;
begin
  begin
    -- ═══ siembra ═══════════════════════════════════════════════════════════
    OA  := pg_temp.mk_user('oa-'  || r || dom);
    OB  := pg_temp.mk_user('ob-'  || r || dom);
    ADM := pg_temp.mk_user('adm-' || r || dom);
    TA  := pg_temp.mk_user('ta-'  || r || dom);
    TI  := pg_temp.mk_user('ti-'  || r || dom);
    SL  := pg_temp.mk_user('sl-'  || r || dom);
    SX  := pg_temp.mk_user('sx-'  || r || dom);
    U := array[null, SL, SX, TA, TI, OA, OB, ADM]::uuid[];

    insert into public.user_roles (user_id, role)
    values (ADM, 'admin'), (TA, 'tutor'), (TI, 'tutor')
    on conflict do nothing;

    insert into public.academies (name, slug, status, owner_id, commission_pct, payout_country)
    values ('QA L7 A ' || r, 'qa-l7-a-' || r, 'active', OA, 80, 'CO') returning id into A;
    insert into public.academies (name, slug, status, owner_id, commission_pct, payout_country)
    values ('QA L7 B ' || r, 'qa-l7-b-' || r, 'active', OB, 70, 'CO') returning id into B;
    -- D: borrador sin administrador (solo la ve el admin de EY).
    insert into public.academies (name, slug, status)
    values ('QA L7 D ' || r, 'qa-l7-d-' || r, 'draft') returning id into D;

    insert into public.academy_members (academy_id, email, profile_id, role, status, accepted_at)
    values (A, 'oa-' || r || dom, OA, 'admin',   'active', now()),
           (A, 'ta-' || r || dom, TA, 'tutor',   'active', now()),
           (B, 'ob-' || r || dom, OB, 'admin',   'active', now());
    insert into public.academy_members (academy_id, email, profile_id, role, status, accepted_at)
    values (A, 'sl-' || r || dom, SL, 'student', 'active', now()) returning id into mSL;
    -- SX tiene una invitación PENDIENTE de B (para mis_invitaciones_academia).
    insert into public.academy_members (academy_id, email, role, status)
    values (B, 'sx-' || r || dom, 'student', 'invited');

    insert into public.tutor_profiles (profile_id, academy_id, approval_status,
                                       identity_verification_status, display_name)
    values (TA, A,    'approved', 'approved', 'QA L7 Tutor A'),
           (TI, null, 'approved', 'approved', 'QA L7 Tutor indep');

    insert into public.products (tutor_id, academy_id, title, pricing_model, price_amount, currency,
                                 session_duration_min, status, visibility, assignment_mode, auto_accept_bookings)
    values (TA, A, 'QA L7 privada ' || r, 'per_session', 2000, 'USD', 60, 'active', 'private', 'booking', true)
    returning id into PPRIV;
    insert into public.products (tutor_id, academy_id, title, pricing_model, price_amount, currency,
                                 session_duration_min, status, visibility, assignment_mode, auto_accept_bookings)
    values (TA, A, 'QA L7 pública ' || r, 'per_session', 2500, 'USD', 60, 'active', 'public', 'booking', true)
    returning id into PPUB;

    insert into public.availability_requests (tutor_id, academy_id, date, reason)
    values (TA, A, current_date + 7, 'QA L7');

    -- Una reserva pendiente de pago de SL: alimenta academia_reservas,
    -- academia_reserva_sesiones y abre el hilo (bookings_ensure_conversation).
    insert into public.bookings (product_id, student_id, tutor_id, academy_id, pricing_model, num_sessions,
                                 session_duration_min, currency, subtotal_amount, total_amount, tier_split_pct,
                                 status)
    values (PPUB, SL, TA, A, 'per_session', 1, 60, 'USD', 2500, 2500, 80, 'pending_payment')
    returning id into rsv;
    select c.id into conv from public.conversations c
     where c.student_id = SL and c.tutor_id = TA and c.kind = 'pair' limit 1;
    if conv is null then
      insert into public.conversations (student_id, tutor_id) values (SL, TA) returning id into conv;
    end if;

    -- ═══ tablas ════════════════════════════════════════════════════════════
    out := out || pg_temp.matriz('T1 academies · A activa',
      format('select count(*) from public.academies where id = %L', A), TODOS_VE, U, N);
    out := out || pg_temp.matriz('T2 academies · D borrador sin owner',
      format('select count(*) from public.academies where id = %L', D),
      array['no','no','no','no','no','no','no','ve'], U, N);
    out := out || pg_temp.matriz('T3 academies.commission_pct (columna del acuerdo)',
      format('select count(commission_pct) from public.academies where id = %L', A), TODOS_42501, U, N);
    out := out || pg_temp.matriz('T4 academies.agreement_notes (columna del acuerdo)',
      format('select count(agreement_notes) from public.academies where id = %L', A), TODOS_42501, U, N);
    out := out || pg_temp.matriz('T5 academies_public · A',
      format('select count(*) from public.academies_public where id = %L', A), TODOS_VE, U, N);
    out := out || pg_temp.matriz('T6 academy_members · filas de A',
      format('select count(*) from public.academy_members where academy_id = %L', A),
      array['42501','ve','no','ve','no','ve','no','ve'], U, N);
    out := out || pg_temp.matriz('T7 academy_members · la fila de SL',
      format('select count(*) from public.academy_members where id = %L', mSL),
      array['42501','ve','no','no','no','ve','no','ve'], U, N);
    out := out || pg_temp.matriz('T8 academy_members · filas de B',
      format('select count(*) from public.academy_members where academy_id = %L', B),
      array['42501','no','no','no','no','no','ve','ve'], U, N);
    out := out || pg_temp.matriz('T9 academy_members.token',
      format('select count(token) from public.academy_members where academy_id = %L', A), TODOS_42501, U, N);
    out := out || pg_temp.matriz('T10 availability_requests · de A',
      format('select count(*) from public.availability_requests where academy_id = %L', A),
      array['42501','no','no','ve','no','ve','no','ve'], U, N);
    out := out || pg_temp.matriz('T11 products · privada de A (RA-07)',
      format('select count(*) from public.products where id = %L', PPRIV),
      array['no','ve','no','ve','no','ve','no','ve'], U, N);
    out := out || pg_temp.matriz('T12 products · pública de A',
      format('select count(*) from public.products where id = %L', PPUB), TODOS_VE, U, N);

    -- ═══ la puerta: lecturas del portal ════════════════════════════════════
    out := out || pg_temp.matriz('R0 academia_puerta (interna)',
      format('select count(*) from (select public.academia_puerta(%L)::text as v) x where x.v is not null or x.v is null', A), TODOS_42501, U, N);
    out := out || pg_temp.matriz('R1 academia_ficha',
      format('select count(*) from public.academia_ficha(%L)', A), PUERTA, U, N);
    out := out || pg_temp.matriz('R2 academia_resumen',
      format('select count(*) from (select public.academia_resumen(%L)::text as v) x where x.v is not null or x.v is null', A), PUERTA, U, N);
    out := out || pg_temp.matriz('R3 academia_tutores',
      format('select count(*) from public.academia_tutores(%L)', A), PUERTA, U, N);
    out := out || pg_temp.matriz('R4 academia_tutor',
      format('select count(*) from public.academia_tutor(%L, %L)', A, TA), PUERTA, U, N);
    out := out || pg_temp.matriz('R5 academia_alumnos',
      format('select count(*) from public.academia_alumnos(%L)', A), PUERTA, U, N);
    out := out || pg_temp.matriz('R6 academia_ofertas',
      format('select count(*) from public.academia_ofertas(%L)', A), PUERTA, U, N);
    out := out || pg_temp.matriz('R7 academia_oferta',
      format('select count(*) from (select public.academia_oferta(%L, %L)::text as v) x where x.v is not null or x.v is null', A, PPRIV), PUERTA, U, N);
    out := out || pg_temp.matriz('R8 academia_horarios',
      format('select count(*) from (select public.academia_horarios(%L, %L)::text as v) x where x.v is not null or x.v is null', A, TA), PUERTA, U, N);
    out := out || pg_temp.matriz('R9 academia_peticiones',
      format('select count(*) from public.academia_peticiones(%L)', A), PUERTA, U, N);
    out := out || pg_temp.matriz('R10 academia_reservas',
      format('select count(*) from public.academia_reservas(%L)', A), PUERTA, U, N);
    out := out || pg_temp.matriz('R11 academia_reserva_sesiones',
      format('select count(*) from public.academia_reserva_sesiones(%L, %L)', A, rsv), PUERTA, U, N);
    out := out || pg_temp.matriz('R12 academia_conversaciones',
      format('select count(*) from public.academia_conversaciones(%L)', A), PUERTA, U, N);
    out := out || pg_temp.matriz('R13 academia_mensajes',
      format('select count(*) from public.academia_mensajes(%L, %L)', A, conv), PUERTA, U, N);
    out := out || pg_temp.matriz('R14 academia_ingresos',
      format('select count(*) from (select public.academia_ingresos(%L)::text as v) x where x.v is not null or x.v is null', A), PUERTA, U, N);
    out := out || pg_temp.matriz('R15 academia_ordenes_de_pago',
      format('select count(*) from (select public.academia_ordenes_de_pago(%L)::text as v) x where x.v is not null or x.v is null', A), PUERTA, U, N);
    out := out || pg_temp.matriz('R16 academia_estadisticas',
      format('select count(*) from (select public.academia_estadisticas(%L)::text as v) x where x.v is not null or x.v is null', A), PUERTA, U, N);
    out := out || pg_temp.matriz('R17 academia_asistencia',
      format('select count(*) from public.academia_asistencia(%L)', A), PUERTA, U, N);

    -- ═══ el lado del tutor y del alumno ════════════════════════════════════
    out := out || pg_temp.matriz('S1 mi_academia_de_tutor',
      'select count(*) from public.mi_academia_de_tutor()',
      array['42501','no','no','ve','no','no','no','no'], U, N);
    out := out || pg_temp.matriz('S2 mis_invitaciones_academia (SX invitado a B)',
      'select count(*) from public.mis_invitaciones_academia()',
      array['42501','no','ve','no','no','no','no','no'], U, N);
    out := out || pg_temp.matriz('S3 acceso_a_la_oferta · privada de A, puede_ver',
      format('select count(*) from public.acceso_a_la_oferta(%L) where puede_ver', PPRIV),
      array['no','ve','no','ve','no','ve','no','ve'], U, N);

    -- ═══ D1 · el invariante del dinero sobre lo que YA hay en dev ═════════
    -- (como postgres; lo sembrado aquí no tiene pagos)
    select count(*),
           count(*) filter (where p.gross_amount <> p.platform_fee_amount + p.tutor_net_amount
                                                   + p.service_fee_amount),
           string_agg(p.id::text, ', ') filter (where p.gross_amount <> p.platform_fee_amount
                                                   + p.tutor_net_amount + p.service_fee_amount)
      into v_tot, v_mal, v_det
      from public.payments p
      join public.bookings bk on bk.id = p.booking_id
     where bk.academy_id is not null
       and bk.academy_id not in (A, B, D);
    out := out || pg_temp.fila('D1 · gross = platform_fee + tutor_net + service_fee (pagos de academia en dev)',
      v_mal = 0, format('%s pagos revisados, %s rotos%s', v_tot, v_mal,
                        coalesce(': ' || left(v_det, 400), '')));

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
