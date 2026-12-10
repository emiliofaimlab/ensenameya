-- ============================================================================
-- QA del Lote 4 de academias · LO PÚBLICO (RA-07, RA-20, REQUERIMIENTOS §6)
-- (docs/PLAN-CIERRE-ACADEMIAS.md §3 «Lote 4», migración
-- 20261209190000_l4_lo_publico.sql). Contra la BD de DEV, SIN dejar datos
-- (todo acaba en ROLLBACK_OK), y DESPUÉS de aplicar esa migración.
--
--   set -a; . ./.env.local; set +a
--   npx supabase db query --remote --yes -f scripts/qa/academias-l4-publico.sql
--
-- Cubre:
--   P1  anon: no ve la privada ni la pausada; sí la pública de la academia y la
--       independiente
--   P2  alumno AJENO (sesión, fuera de la lista): igual que anon
--   P3  alumno de la LISTA: ve la privada; NO la privada pausada
--   P4  owner: ve la privada y la pausada
--   P5  tutor dueño y admin de EY: ven la privada y la pausada
--   P6  quien la reservó y luego salió de la lista: la sigue viendo; la pausada no
--   P7  academia SUSPENDIDA: anon y la lista no ven ni la pública ni la privada;
--       owner, admin de EY y quien la reservó sí
--   P8  tutors_public: sin el tutor de academia, con el independiente; y como
--       postgres, cero filas de la vista con academy_id
--   P9  independientes intactas: lo que anon y un ajeno ven con academy_id null
--       = lo que da como postgres el predicado de ANTES de las academias
--       (`20260706120000:130`: activa + tutor aprobado, sin visibility ni
--       academia). Vigila que L1/L4 no cambien nada de las independientes.
--       Para el antes/después literal, correr como postgres ANTES de aplicar:
--         select count(*) from products p where academy_id is null
--          and status = 'active' and exists (select 1 from tutor_profiles tp
--          where tp.profile_id = p.tutor_id and tp.approval_status = 'approved');
--   X1  entre academias: el owner y un alumno ACTIVO de OTRA academia B no ven
--       la privada de A; acceso_a_la_oferta les da solo_alumnos sin oferta_id
--   H1  home_testimonials (anon): sale la reseña de la pública de A, no la de
--       la privada
--   H2  · con A suspendida: tampoco la de la pública
--   R1  acceso_a_la_oferta · anon en la privada (uuid y slug): una fila sin
--       oferta_id, solo_alumnos y el nombre de la academia
--   R2  · ajeno: igual
--   R3  · alumno de la lista: puede reservar, con oferta_id
--   R4  · anon en privada pausada y en un slug que no existe: cero filas
--   R5  · anon en la pública de la academia y en la independiente: puede reservar
--   R6  · quien salió de la lista con reserva: ve, no reserva (solo_alumnos)
--   R7  · suspendida: anon cero filas; owner y quien reservó academia_no_disponible
--   R8  · una «La asigna la academia» pública: ve, no reserva
--   R9  · grants: anon y authenticated ejecutan; la función es security definer;
--       anon sigue ejecutando home_testimonials
--   ── L7 (20261210120000_l7_arreglos.sql) · get_available_slots ──
--   S1  anon: la privada 0 huecos; la pública de A y la independiente, > 0
--   S2  ajeno y alumno/owner de OTRA academia: la privada 0
--   S3  alumno de la lista, owner, tutor dueño y admin de EY: la privada > 0
--   S4  quien la reservó y salió de la lista (products_select_booked): > 0
--   S5  academia SUSPENDIDA: anon 0 también en la pública; owner > 0
--   S6  get_available_slots: anon y authenticated ejecutan, una sola firma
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

-- p_uid NULL = anon.
create or replace function pg_temp.como(p_uid uuid)
returns void language plpgsql as $$
begin
  if p_uid is null then
    perform set_config('request.jwt.claims', '{"role":"anon"}', true);
    perform set_config('request.jwt.claim.sub', '', true);
    execute 'set local role anon';
  else
    perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
    perform set_config('request.jwt.claim.sub', p_uid::text, true);
    execute 'set local role authenticated';
  end if;
end $$;

-- ¿Cuántas filas de products con estos ids ve p_uid? (-1 = error)
create or replace function pg_temp.ve(p_uid uuid, p_ids uuid[])
returns int language plpgsql as $$
declare n int;
begin
  perform pg_temp.como(p_uid);
  begin
    execute 'select count(*)::int from public.products where id = any($1)' into n using p_ids;
  exception when others then n := -1;
  end;
  execute 'reset role';
  return n;
end $$;

-- ¿Cuántas de estas reseñas devuelve home_testimonials(20) a p_uid? (-1 = error)
create or replace function pg_temp.home(p_uid uuid, p_ids uuid[])
returns int language plpgsql as $$
declare n int;
begin
  perform pg_temp.como(p_uid);
  begin
    execute 'select count(*)::int from public.home_testimonials(20) h where h.id = any($1)'
      into n using p_ids;
  exception when others then n := -1;
  end;
  execute 'reset role';
  return n;
end $$;

-- acceso_a_la_oferta como p_uid → array jsonb de filas, o {error}.
create or replace function pg_temp.acceso(p_uid uuid, p_ref text)
returns jsonb language plpgsql as $$
declare j jsonb;
begin
  perform pg_temp.como(p_uid);
  begin
    execute 'select coalesce(jsonb_agg(to_jsonb(x)), ''[]''::jsonb) from public.acceso_a_la_oferta($1) x'
      into j using p_ref;
  exception when others then
    j := jsonb_build_object('error', sqlstate, 'msg', sqlerrm);
  end;
  execute 'reset role';
  return j;
end $$;

-- L7 · ¿cuántos huecos da get_available_slots(p_product) a p_uid? (-1 = error)
create or replace function pg_temp.huecos(p_uid uuid, p_product uuid)
returns int language plpgsql as $$
declare n int;
begin
  perform pg_temp.como(p_uid);
  begin
    execute 'select count(*)::int from public.get_available_slots($1, current_date + 2, current_date + 30)'
      into n using p_product;
  exception when others then n := -1;
  end;
  execute 'reset role';
  return n;
end $$;

create or replace function pg_temp.qa() returns jsonb language plpgsql as $$
declare
  out   jsonb := '[]'::jsonb;
  r     text := substr(replace(gen_random_uuid()::text, '-', ''), 1, 8);
  dom   text := '@qa-l4-publico.test';
  OA uuid; ADM uuid; TA uuid; TI uuid; S1 uuid; S2 uuid; S3 uuid;
  OB uuid; SB uuid; B uuid;
  A uuid; nombreA text;
  PPRIV uuid; PPUB uuid; PPAUSA uuid; PASIG uuid; PI uuid;
  slugPriv text; slugPausa text;
  slot timestamptz; slot2 timestamptz; bk uuid; bk2 uuid;
  rvPriv uuid; rvPub uuid;
  j jsonb; j2 jsonb; j3 jsonb;
  n int; n2 int; n3 int; n4 int; n5 int; n6 int;
  esperado int; vista uuid[];
begin
  begin
    -- ═══ PREPARACIÓN (como postgres) ══════════════════════════════════════
    OA  := pg_temp.mk_user('oa-'  || r || dom);
    ADM := pg_temp.mk_user('adm-' || r || dom);
    TA  := pg_temp.mk_user('ta-'  || r || dom);
    TI  := pg_temp.mk_user('ti-'  || r || dom);
    S1  := pg_temp.mk_user('s1-'  || r || dom);   -- en la lista
    S2  := pg_temp.mk_user('s2-'  || r || dom);   -- ajeno
    S3  := pg_temp.mk_user('s3-'  || r || dom);   -- reserva y luego sale
    OB  := pg_temp.mk_user('ob-'  || r || dom);   -- owner de OTRA academia
    SB  := pg_temp.mk_user('sb-'  || r || dom);   -- alumno activo de OTRA academia

    insert into public.user_roles (user_id, role) values (ADM, 'admin') on conflict do nothing;

    nombreA := 'QA L4 Academia ' || r;
    insert into public.academies (name, slug, status, owner_id, commission_pct, payout_country)
    values (nombreA, 'qa-l4-a-' || r, 'active', OA, 80, 'US') returning id into A;
    insert into public.academy_members (academy_id, email, profile_id, role, status, accepted_at)
    values (A, 'oa-' || r || dom, OA, 'admin', 'active', now()),
           (A, 's1-' || r || dom, S1, 'student', 'active', now()),
           (A, 's3-' || r || dom, S3, 'student', 'active', now());

    insert into public.academies (name, slug, status, owner_id, commission_pct, payout_country)
    values ('QA L4 Academia B ' || r, 'qa-l4-b-' || r, 'active', OB, 80, 'US') returning id into B;
    insert into public.academy_members (academy_id, email, profile_id, role, status, accepted_at)
    values (B, 'ob-' || r || dom, OB, 'admin', 'active', now()),
           (B, 'sb-' || r || dom, SB, 'student', 'active', now());

    insert into public.tutor_profiles (profile_id, academy_id, approval_status, display_name)
    values (TA, A, 'approved', 'QA L4 Tutor A'), (TI, null, 'approved', 'QA L4 Tutor indep');
    insert into public.user_roles (user_id, role) values (TA, 'tutor'), (TI, 'tutor')
    on conflict do nothing;
    insert into public.availability_rules (tutor_id, weekday, start_time, end_time)
    select TA, d, '00:00', '23:59' from generate_series(0, 6) d;
    -- L7 · agenda también para el independiente (S1: sus huecos siguen saliendo).
    insert into public.availability_rules (tutor_id, weekday, start_time, end_time)
    select TI, d, '00:00', '23:59' from generate_series(0, 6) d;

    insert into public.products (tutor_id, academy_id, title, pricing_model, price_amount, currency,
                                 session_duration_min, status, visibility, assignment_mode, auto_accept_bookings)
    values (TA, A, 'QA L4 privada ' || r, 'per_session', 2000, 'USD', 60, 'active', 'private', 'booking', true)
    returning id, slug into PPRIV, slugPriv;
    insert into public.products (tutor_id, academy_id, title, pricing_model, price_amount, currency,
                                 session_duration_min, status, visibility, assignment_mode, auto_accept_bookings)
    values (TA, A, 'QA L4 publica ' || r, 'per_session', 2000, 'USD', 60, 'active', 'public', 'booking', true)
    returning id into PPUB;
    insert into public.products (tutor_id, academy_id, title, pricing_model, price_amount, currency,
                                 session_duration_min, status, visibility, assignment_mode, auto_accept_bookings)
    values (TA, A, 'QA L4 privada pausada ' || r, 'per_session', 2000, 'USD', 60, 'paused', 'private', 'booking', true)
    returning id, slug into PPAUSA, slugPausa;
    insert into public.products (tutor_id, academy_id, title, pricing_model, price_amount, currency,
                                 session_duration_min, status, visibility, assignment_mode, auto_accept_bookings)
    values (TA, A, 'QA L4 asignada ' || r, 'per_session', 0, 'USD', 60, 'active', 'public', 'assigned', false)
    returning id into PASIG;
    insert into public.products (tutor_id, academy_id, title, pricing_model, price_amount, currency,
                                 session_duration_min, status, auto_accept_bookings)
    values (TI, null, 'QA L4 independiente ' || r, 'per_session', 2000, 'USD', 60, 'active', true)
    returning id into PI;

    -- S3 reserva la privada estando en la lista, y luego sale de ella.
    select g.slot_start into slot
      from public.get_available_slots(PPRIV, current_date + 2, current_date + 30) g limit 1;
    if slot is null then
      raise exception 'PREPARACION: get_available_slots no da huecos al tutor de A';
    end if;
    bk := public.create_booking_line(S3, PPRIV, array[slot]);
    update public.academy_members set status = 'removed'
     where academy_id = A and profile_id = S3 and role = 'student';

    -- S1 reserva la pública de A. Una reseña de 5★ en cada una (como postgres).
    select g.slot_start into slot2
      from public.get_available_slots(PPUB, current_date + 2, current_date + 30) g
     where g.slot_start <> slot limit 1;
    if slot2 is null then
      raise exception 'PREPARACION: sin segundo hueco para la pública de A';
    end if;
    bk2 := public.create_booking_line(S1, PPUB, array[slot2]);
    insert into public.reviews (booking_id, student_id, tutor_id, product_id, rating, comment)
    values (bk, S3, TA, PPRIV, 5, 'QA L4 reseña de la privada ' || r)
    returning id into rvPriv;
    insert into public.reviews (booking_id, student_id, tutor_id, product_id, rating, comment)
    values (bk2, S1, TA, PPUB, 5, 'QA L4 reseña de la pública ' || r)
    returning id into rvPub;

    -- ═══ P1–P6 · quién ve qué, con la academia activa ═════════════════════
    begin
      n  := pg_temp.ve(null, array[PPRIV]);
      n2 := pg_temp.ve(null, array[PPAUSA]);
      n3 := pg_temp.ve(null, array[PPUB, PI]);
      out := out || pg_temp.fila('P1 · anon: privada 0, pausada 0, pública de academia + independiente 2',
        n = 0 and n2 = 0 and n3 = 2, format('priv=%s pausa=%s pub+ind=%s', n, n2, n3));

      n  := pg_temp.ve(S2, array[PPRIV]);
      n2 := pg_temp.ve(S2, array[PPAUSA]);
      n3 := pg_temp.ve(S2, array[PPUB, PI]);
      out := out || pg_temp.fila('P2 · alumno ajeno: privada 0, pausada 0, públicas 2',
        n = 0 and n2 = 0 and n3 = 2, format('priv=%s pausa=%s pub+ind=%s', n, n2, n3));

      n  := pg_temp.ve(S1, array[PPRIV]);
      n2 := pg_temp.ve(S1, array[PPAUSA]);
      out := out || pg_temp.fila('P3 · alumno de la lista: privada 1, privada pausada 0',
        n = 1 and n2 = 0, format('priv=%s pausa=%s', n, n2));

      n  := pg_temp.ve(OA, array[PPRIV, PPAUSA]);
      out := out || pg_temp.fila('P4 · owner: privada y pausada (2)', n = 2, format('n=%s', n));

      n  := pg_temp.ve(TA, array[PPRIV, PPAUSA]);
      n2 := pg_temp.ve(ADM, array[PPRIV, PPAUSA]);
      out := out || pg_temp.fila('P5 · tutor dueño y admin de EY: privada y pausada (2 y 2)',
        n = 2 and n2 = 2, format('tutor=%s admin=%s', n, n2));

      n  := pg_temp.ve(S3, array[PPRIV]);
      n2 := pg_temp.ve(S3, array[PPAUSA]);
      out := out || pg_temp.fila('P6 · reservó y salió de la lista: privada 1 (products_select_booked), pausada 0',
        n = 1 and n2 = 0, format('priv=%s pausa=%s', n, n2));

      n  := pg_temp.ve(SB, array[PPRIV]);
      n2 := pg_temp.ve(OB, array[PPRIV, PPAUSA]);
      n3 := pg_temp.ve(SB, array[PPUB]);
      out := out || pg_temp.fila('X1 · otra academia B: su alumno activo y su owner no ven la privada de A (0 y 0); la pública sí (1)',
        n = 0 and n2 = 0 and n3 = 1, format('alumnoB=%s ownerB=%s alumnoB_pub=%s', n, n2, n3));

      n  := pg_temp.home(null, array[rvPub]);
      n2 := pg_temp.home(null, array[rvPriv]);
      out := out || pg_temp.fila('H1 · home_testimonials (anon): la reseña de la pública sale (1), la de la privada no (0)',
        n = 1 and n2 = 0, format('pub=%s priv=%s', n, n2));

      -- ── L7 · get_available_slots respeta la visibilidad ──
      n  := pg_temp.huecos(null, PPRIV);
      n2 := pg_temp.huecos(null, PPUB);
      n3 := pg_temp.huecos(null, PI);
      out := out || pg_temp.fila('S1 · anon: huecos de la privada 0; de la pública de A y de la independiente > 0',
        n = 0 and n2 > 0 and n3 > 0, format('priv=%s pub=%s indep=%s', n, n2, n3));

      n  := pg_temp.huecos(S2, PPRIV);
      n2 := pg_temp.huecos(SB, PPRIV);
      n3 := pg_temp.huecos(OB, PPRIV);
      out := out || pg_temp.fila('S2 · ajeno, alumno de B y owner de B: huecos de la privada 0, 0 y 0',
        n = 0 and n2 = 0 and n3 = 0, format('ajeno=%s alumnoB=%s ownerB=%s', n, n2, n3));

      n  := pg_temp.huecos(S1, PPRIV);
      n2 := pg_temp.huecos(OA, PPRIV);
      n3 := pg_temp.huecos(TA, PPRIV);
      n4 := pg_temp.huecos(ADM, PPRIV);
      out := out || pg_temp.fila('S3 · alumno de la lista, owner, tutor dueño y admin de EY: huecos de la privada > 0 (los cuatro)',
        n > 0 and n2 > 0 and n3 > 0 and n4 > 0 and n = n2 and n = n3 and n = n4,
        format('lista=%s owner=%s tutor=%s admin=%s', n, n2, n3, n4));

      n := pg_temp.huecos(S3, PPRIV);
      out := out || pg_temp.fila('S4 · reservó y salió de la lista: huecos de la privada > 0 (products_select_booked)',
        n > 0, format('n=%s', n));
    exception when others then
      execute 'reset role';
      out := out || pg_temp.fila('P1-P6 · bloque', false, sqlstate || ' ' || sqlerrm);
    end;

    -- ═══ R1–R6, R8 · acceso_a_la_oferta, academia activa ══════════════════
    begin
      j  := pg_temp.acceso(null, PPRIV::text);
      j2 := pg_temp.acceso(null, slugPriv);
      out := out || pg_temp.fila('R1 · anon en la privada (uuid y slug): 1 fila, sin oferta_id, solo_alumnos, nombre de la academia',
        jsonb_typeof(j) = 'array' and jsonb_array_length(j) = 1 and j = j2
          and j->0->>'oferta_id' is null and not (j->0->>'puede_ver')::boolean
          and not (j->0->>'puede_reservar')::boolean and j->0->>'motivo' = 'solo_alumnos'
          and j->0->>'academia_nombre' = nombreA and (j->0->>'academia_id')::uuid = A,
        format('uuid=%s slug=%s', j, j2));

      j := pg_temp.acceso(S2, PPRIV::text);
      out := out || pg_temp.fila('R2 · ajeno en la privada: igual que anon',
        jsonb_array_length(j) = 1 and j->0->>'oferta_id' is null
          and j->0->>'motivo' = 'solo_alumnos' and j->0->>'academia_nombre' = nombreA,
        j::text);

      j := pg_temp.acceso(S1, slugPriv);
      out := out || pg_temp.fila('R3 · alumno de la lista: puede reservar, con oferta_id',
        jsonb_array_length(j) = 1 and (j->0->>'oferta_id')::uuid = PPRIV
          and (j->0->>'puede_ver')::boolean and (j->0->>'puede_reservar')::boolean
          and j->0->>'motivo' is null,
        j::text);

      j  := pg_temp.acceso(null, PPAUSA::text);
      j2 := pg_temp.acceso(null, 'no-existe-' || r);
      j3 := pg_temp.acceso(S1, slugPausa);
      out := out || pg_temp.fila('R4 · anon en privada pausada y slug inexistente: 0 filas (y la lista tampoco ve la pausada)',
        j = '[]'::jsonb and j2 = '[]'::jsonb and j3 = '[]'::jsonb,
        format('pausa=%s inexistente=%s lista_pausa=%s', j, j2, j3));

      j  := pg_temp.acceso(null, PPUB::text);
      j2 := pg_temp.acceso(null, PI::text);
      out := out || pg_temp.fila('R5 · anon: pública de academia y la independiente se pueden reservar',
        jsonb_array_length(j) = 1 and (j->0->>'puede_reservar')::boolean and (j->0->>'oferta_id')::uuid = PPUB
          and j->0->>'academia_nombre' = nombreA
          and jsonb_array_length(j2) = 1 and (j2->0->>'puede_reservar')::boolean
          and j2->0->>'academia_id' is null,
        format('pub=%s ind=%s', j, j2));

      j  := pg_temp.acceso(SB, slugPriv);
      j2 := pg_temp.acceso(OB, PPRIV::text);
      out := out || pg_temp.fila('X1b · acceso_a_la_oferta para alumno y owner de B: solo_alumnos sin oferta_id',
        jsonb_array_length(j) = 1 and j->0->>'oferta_id' is null and j->0->>'motivo' = 'solo_alumnos'
          and jsonb_array_length(j2) = 1 and j2->0->>'oferta_id' is null and j2->0->>'motivo' = 'solo_alumnos',
        format('alumnoB=%s ownerB=%s', j, j2));

      j := pg_temp.acceso(S3, PPRIV::text);
      out := out || pg_temp.fila('R6 · salió de la lista con reserva: ve (oferta_id), no reserva, solo_alumnos',
        jsonb_array_length(j) = 1 and (j->0->>'oferta_id')::uuid = PPRIV
          and (j->0->>'puede_ver')::boolean and not (j->0->>'puede_reservar')::boolean
          and j->0->>'motivo' = 'solo_alumnos',
        j::text);

      j := pg_temp.acceso(null, PASIG::text);
      out := out || pg_temp.fila('R8 · «La asigna la academia» pública: anon la ve, no la reserva',
        jsonb_array_length(j) = 1 and (j->0->>'puede_ver')::boolean
          and not (j->0->>'puede_reservar')::boolean and j->0->>'motivo' = 'la_asigna_la_academia',
        j::text);
    exception when others then
      execute 'reset role';
      out := out || pg_temp.fila('R1-R8 · bloque', false, sqlstate || ' ' || sqlerrm);
    end;

    -- ═══ P7 + R7 · academia suspendida ════════════════════════════════════
    begin
      update public.academies set status = 'suspended' where id = A;
      n  := pg_temp.ve(null, array[PPUB, PPRIV]);
      -- S1 reservó PPUB en la siembra (bk2): por products_select_booked la sigue
      -- viendo, y es lo correcto. Lo que vigila P7 es la PRIVADA (vía la lista).
      n2 := pg_temp.ve(S1, array[PPRIV]);
      n3 := pg_temp.ve(OA, array[PPUB, PPRIV]);
      n4 := pg_temp.ve(ADM, array[PPUB, PPRIV]);
      n5 := pg_temp.ve(S3, array[PPRIV]);
      n6 := pg_temp.ve(null, array[PI]);
      out := out || pg_temp.fila('P7 · suspendida: anon 0, la lista no ve la privada (0), owner 2, admin EY 2, quien reservó 1; la independiente sigue (1)',
        n = 0 and n2 = 0 and n3 = 2 and n4 = 2 and n5 = 1 and n6 = 1,
        format('anon=%s lista=%s owner=%s admin=%s reservo=%s indep=%s', n, n2, n3, n4, n5, n6));

      j  := pg_temp.acceso(null, PPUB::text);
      j2 := pg_temp.acceso(OA, PPRIV::text);
      j3 := pg_temp.acceso(S3, PPRIV::text);
      out := out || pg_temp.fila('R7 · suspendida: anon 0 filas (ni el nombre); owner y quien reservó → academia_no_disponible',
        j = '[]'::jsonb
          and jsonb_array_length(j2) = 1 and j2->0->>'motivo' = 'academia_no_disponible'
          and not (j2->0->>'puede_reservar')::boolean
          and jsonb_array_length(j3) = 1 and j3->0->>'motivo' = 'academia_no_disponible'
          and (j3->0->>'oferta_id')::uuid = PPRIV,
        format('anon=%s owner=%s reservo=%s', j, j2, j3));

      n := pg_temp.home(null, array[rvPub, rvPriv]);
      out := out || pg_temp.fila('H2 · suspendida: home_testimonials (anon) no saca ninguna de las dos reseñas (0)',
        n = 0, format('n=%s', n));

      n  := pg_temp.huecos(null, PPUB);
      n2 := pg_temp.huecos(S1, PPRIV);
      n3 := pg_temp.huecos(OA, PPUB);
      out := out || pg_temp.fila('S5 · suspendida: anon 0 huecos en la pública, la lista 0 en la privada; owner > 0',
        n = 0 and n2 = 0 and n3 > 0, format('anon_pub=%s lista_priv=%s owner_pub=%s', n, n2, n3));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        execute 'reset role';
        out := out || pg_temp.fila('P7/R7 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- ═══ P8 · tutors_public ═══════════════════════════════════════════════
    begin
      perform pg_temp.como(null);
      execute 'select coalesce(array_agg(profile_id), ''{}'') from public.tutors_public where profile_id = any($1)'
        into vista using array[TA, TI];
      execute 'reset role';
      select count(*) into n
        from public.tutors_public v
        join public.tutor_profiles tp on tp.profile_id = v.profile_id
       where tp.academy_id is not null;
      out := out || pg_temp.fila('P8 · tutors_public (anon): sin el tutor de academia, con el independiente; 0 filas con academy_id (postgres)',
        not (TA = any(vista)) and TI = any(vista) and n = 0,
        format('vista=%s con_academia=%s', vista, n));
    exception when others then
      execute 'reset role';
      out := out || pg_temp.fila('P8 · bloque', false, sqlstate || ' ' || sqlerrm);
    end;

    -- ═══ P9 · las independientes, intactas ════════════════════════════════
    begin
      -- Predicado de ANTES de las academias (`20260706120000:130`), sin
      -- visibility ni academia: no es copia de la política viva.
      select count(*) into esperado
        from public.products p
       where p.academy_id is null
         and p.status = 'active'
         and exists (select 1 from public.tutor_profiles tp
                      where tp.profile_id = p.tutor_id and tp.approval_status = 'approved');
      perform pg_temp.como(null);
      execute 'select count(*)::int from public.products where academy_id is null' into n;
      execute 'reset role';
      perform pg_temp.como(S2);
      execute 'select count(*)::int from public.products where academy_id is null' into n2;
      execute 'reset role';
      out := out || pg_temp.fila('P9 · independientes: anon y ajeno ven lo mismo que el predicado de antes de las academias',
        n = esperado and n2 = esperado, format('esperado=%s anon=%s ajeno=%s', esperado, n, n2));
    exception when others then
      execute 'reset role';
      out := out || pg_temp.fila('P9 · bloque', false, sqlstate || ' ' || sqlerrm);
    end;

    -- ═══ R9 · grants y forma ══════════════════════════════════════════════
    out := out || pg_temp.fila('R9 · acceso_a_la_oferta: anon y authenticated ejecutan; security definer; una sola firma',
      has_function_privilege('anon', 'public.acceso_a_la_oferta(text)', 'execute')
        and has_function_privilege('authenticated', 'public.acceso_a_la_oferta(text)', 'execute')
        and (select p.prosecdef from pg_proc p where p.oid = 'public.acceso_a_la_oferta(text)'::regprocedure)
        and (select count(*) from pg_proc p join pg_namespace s on s.oid = p.pronamespace
              where s.nspname = 'public' and p.proname = 'acceso_a_la_oferta') = 1
        and (select c.reloptions::text from pg_class c where c.oid = 'public.tutors_public'::regclass)
              like '%security_invoker=true%'
        and has_function_privilege('anon', 'public.home_testimonials(integer)', 'execute'));

    out := out || pg_temp.fila('S6 · get_available_slots: anon y authenticated ejecutan; una sola firma',
      has_function_privilege('anon', 'public.get_available_slots(uuid, date, date)', 'execute')
        and has_function_privilege('authenticated', 'public.get_available_slots(uuid, date, date)', 'execute')
        and (select count(*) from pg_proc p join pg_namespace s on s.oid = p.pronamespace
              where s.nspname = 'public' and p.proname = 'get_available_slots') = 1);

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
