-- ============================================================================
-- QA del Lote 2 de academias · ofertas y chat
-- (`supabase/migrations/20261209170100_l2_ofertas_y_chat.sql`), contra la BD de
-- DEV, SIN dejar datos.
--
--   set -a; . ./.env.local; set +a
--   npx supabase db query --remote --yes -f scripts/qa/academias-l2-ofertas-chat.sql
--
-- Cubre:
--   (o) academia_guardar_oferta / academia_estado_oferta / academia_oferta:
--       crear y editar; precio > 0 sin comisión → error (RA-22); public sin
--       allow_public_offers → error; tutor de otra academia → error; owner de
--       otra academia, tutor y anon → 42501; admin de EY pasa; franjas de otro
--       tutor → error; cambiar de tutor con reserva viva → error, y sin
--       reservas → pasa y vacía las franjas; tutor INVITADO (pending) de la
--       misma academia → error al guardar y al publicar; alta sin visibility en
--       academia sin públicas → nace private; matriz de estados (draft→paused
--       prohibida, archived es terminal).
--   (h) tablas hijas: el tutor de academia no escribe product_categories,
--       product_availability_rules ni tutor_materials de la oferta de su
--       academia (pero sí las LEE; el UPDATE de franjas toca 0 filas); el
--       independiente sí escribe las suyas.
--   (c) chat RA-19: el owner de A lee los hilos de sus tutores y no los de B;
--       el owner de B no lee los de A (ni la lista ni un hilo); leer no marca
--       leído.
--
-- ── CÓMO NO DEJA NADA ───────────────────────────────────────────────────────
-- Igual que `scripts/qa/academias.sql`: un único bloque `begin … exception`
-- que SIEMPRE sale por `raise exception 'ROLLBACK_OK'`; el informe vive en una
-- variable plpgsql (no transaccional) y se devuelve después.
--
-- Identidades: `pg_temp.como(uid, sql)` hace `set local role authenticated`
-- (o anon si uid es NULL) + `request.jwt.claims`, como PostgREST, ejecuta el
-- SQL y devuelve 'OK <valor>' o '<sqlstate> <mensaje>'. El cambio de rol vive
-- en la subtransacción de la función: al volver, ya somos postgres otra vez.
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

-- Ejecuta p_sql (que devuelve UN valor) como p_uid (NULL = anon).
create or replace function pg_temp.como(p_uid uuid, p_sql text)
returns text language plpgsql as $$
declare v text;
begin
  begin
    if p_uid is null then
      execute 'set local role anon';
      perform set_config('request.jwt.claims', '{"role":"anon"}', true);
      perform set_config('request.jwt.claim.sub', '', true);
    else
      execute 'set local role authenticated';
      perform set_config('request.jwt.claims',
        json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
      perform set_config('request.jwt.claim.sub', p_uid::text, true);
    end if;
    execute p_sql into v;
    execute 'reset role';
    return 'OK ' || coalesce(v, '');
  exception when others then
    return sqlstate || ' ' || sqlerrm;
  end;
end $$;

create or replace function pg_temp.qa() returns jsonb language plpgsql as $$
declare
  out  jsonb := '[]'::jsonb;
  r    text := substr(replace(gen_random_uuid()::text, '-', ''), 1, 8);
  dom  text := '@qa-academias-l2.test';
  OA uuid; OB uuid; OC uuid; ADM uuid; TA uuid; TA2 uuid; TB uuid; TC uuid; TI uuid; TP3 uuid; S1 uuid;
  A uuid; B uuid; C uuid;
  CAT uuid; CAT2 uuid;
  RB uuid;          -- una franja del tutor de B
  RTA uuid; RTA2 uuid; RTI uuid;  -- dos franjas del tutor de A y una del independiente
  P1 uuid; P2 uuid; P3 uuid; P4 uuid; PP uuid; PI uuid;
  CVA uuid; CVB uuid;
  slot timestamptz;
  bk   uuid;
  d    jsonb;
  t    text; t2 text; t3 text; t4 text;
  n    int; n2 int; n3 int;
  ok   boolean;
begin
  begin
    -- ═══ PREPARACIÓN (como postgres) ══════════════════════════════════════
    OA  := pg_temp.mk_user('oa-'  || r || dom);
    OB  := pg_temp.mk_user('ob-'  || r || dom);
    OC  := pg_temp.mk_user('oc-'  || r || dom);
    ADM := pg_temp.mk_user('adm-' || r || dom);
    TA  := pg_temp.mk_user('ta-'  || r || dom);
    TA2 := pg_temp.mk_user('ta2-' || r || dom);
    TB  := pg_temp.mk_user('tb-'  || r || dom);
    TC  := pg_temp.mk_user('tc-'  || r || dom);
    TI  := pg_temp.mk_user('ti-'  || r || dom);
    TP3 := pg_temp.mk_user('tp3-' || r || dom);
    S1  := pg_temp.mk_user('s1-'  || r || dom);
    insert into public.user_roles (user_id, role) values (ADM, 'admin');

    -- A: comisión fijada y públicas permitidas. B: igual. C: SIN comisión y
    -- SIN permiso de ofertas públicas.
    insert into public.academies (name, slug, status, owner_id, commission_pct, payout_country, allow_public_offers)
    values ('QA L2 A ' || r, 'qa-l2-a-' || r, 'active', OA, 80, 'US', true) returning id into A;
    insert into public.academies (name, slug, status, owner_id, commission_pct, payout_country, allow_public_offers)
    values ('QA L2 B ' || r, 'qa-l2-b-' || r, 'active', OB, 80, 'US', true) returning id into B;
    insert into public.academies (name, slug, status, owner_id, commission_pct, payout_country, allow_public_offers)
    values ('QA L2 C ' || r, 'qa-l2-c-' || r, 'active', OC, null, 'US', false) returning id into C;
    insert into public.academy_members (academy_id, email, profile_id, role, status, accepted_at)
    values (A, 'oa-' || r || dom, OA, 'admin', 'active', now()),
           (B, 'ob-' || r || dom, OB, 'admin', 'active', now()),
           (C, 'oc-' || r || dom, OC, 'admin', 'active', now());

    insert into public.tutor_profiles (profile_id, academy_id, approval_status, display_name)
    values (TA, A, 'approved', 'QA Tutor A'), (TA2, A, 'approved', 'QA Tutor A2'),
           (TB, B, 'approved', 'QA Tutor B'), (TC, C, 'approved', 'QA Tutor C'),
           (TI, null, 'approved', 'QA Tutor Indep'),
           (TP3, A, 'pending', 'QA Tutor A invitado');
    insert into public.user_roles (user_id, role)
    values (TA, 'tutor'), (TA2, 'tutor'), (TB, 'tutor'), (TC, 'tutor'), (TI, 'tutor'), (TP3, 'tutor')
    on conflict do nothing;
    insert into public.availability_rules (tutor_id, weekday, start_time, end_time)
    select tt, dd, '00:00', '23:59' from unnest(array[TA, TA2, TB, TI]) tt, generate_series(0, 6) dd;
    select ar.id into RB  from public.availability_rules ar where ar.tutor_id = TB limit 1;
    select ar.id into RTA from public.availability_rules ar where ar.tutor_id = TA order by ar.weekday limit 1;
    select ar.id into RTA2 from public.availability_rules ar where ar.tutor_id = TA and ar.id <> RTA limit 1;
    select ar.id into RTI from public.availability_rules ar where ar.tutor_id = TI limit 1;

    select c.id into CAT from public.categories c where c.is_active order by c.sort_order limit 1;
    select c.id into CAT2 from public.categories c where c.is_active and c.id <> CAT order by c.sort_order limit 1;
    if CAT is null or CAT2 is null then
      insert into public.categories (name, slug) values ('QA cat ' || r, 'qa-cat-' || r) returning id into CAT;
      insert into public.categories (name, slug) values ('QA cat2 ' || r, 'qa-cat2-' || r) returning id into CAT2;
    end if;

    d := jsonb_build_object(
      'tutor_id', TA, 'title', 'QA oferta L2 ' || r, 'description', 'desc',
      'categorias', jsonb_build_array(CAT), 'pricing_model', 'per_session',
      'price_amount', 2000, 'currency', 'USD', 'session_duration_min', 60,
      'visibility', 'public', 'assignment_mode', 'booking',
      'faqs', jsonb_build_array(jsonb_build_object('q', '¿Q?', 'a', 'A.'),
                                jsonb_build_object('q', '', 'a', 'a medias')),
      'requirements', jsonb_build_array('Laptop', '  '));

    -- ═══ (o) OFERTAS ═════════════════════════════════════════════════════
    begin
      -- o1 · el owner de A crea una oferta
      t := pg_temp.como(OA, format('select public.academia_guardar_oferta(%L, %L)', A, d));
      if t like 'OK %' then P1 := substr(t, 4)::uuid; end if;
      select count(*) into n from public.products p
       where p.id = P1 and p.academy_id = A and p.tutor_id = TA and p.status = 'draft'
         and p.price_amount = 2000 and jsonb_array_length(p.faqs) = 1
         and p.requirements = '["Laptop"]'::jsonb and p.group_template_id is null;
      select count(*) into n2 from public.product_categories pc where pc.product_id = P1;
      out := out || pg_temp.fila('o1 · owner crea oferta: draft, academia, tutor, FAQs y requisitos limpios, 1 categoría',
        n = 1 and n2 = 1, format('ret=[%s] fila=%s cats=%s', t, n, n2));

      -- o2 · tutor de OTRA academia → error
      t := pg_temp.como(OA, format('select public.academia_guardar_oferta(%L, %L)', A,
             d || jsonb_build_object('tutor_id', TB)));
      out := out || pg_temp.fila('o2 · tutor de otra academia → 23514', t like '23514%tutor activo%', t);

      -- o3 · precio > 0 sin comisión (C) → error; 0 y privada → pasa
      t := pg_temp.como(OC, format('select public.academia_guardar_oferta(%L, %L)', C,
             d || jsonb_build_object('tutor_id', TC, 'visibility', 'private')));
      t2 := pg_temp.como(OC, format('select public.academia_guardar_oferta(%L, %L)', C,
             d || jsonb_build_object('tutor_id', TC, 'visibility', 'private', 'price_amount', 0)));
      out := out || pg_temp.fila('o3 · RA-22: precio > 0 sin comisión → 23514', t like '23514%comisión%', t);
      out := out || pg_temp.fila('o3 · RA-22: precio 0 y privada sin comisión → pasa', t2 like 'OK %', t2);

      -- o4 · public sin allow_public_offers → error
      t := pg_temp.como(OC, format('select public.academia_guardar_oferta(%L, %L)', C,
             d || jsonb_build_object('tutor_id', TC, 'visibility', 'public', 'price_amount', 0)));
      out := out || pg_temp.fila('o4 · public sin allow_public_offers → 23514', t like '23514%públicas%', t);

      -- o5 · owner de B con el id de A, con su propio id sobre P1, tutor y anon → 42501
      t  := pg_temp.como(OB, format('select public.academia_guardar_oferta(%L, %L)', A, d));
      t2 := pg_temp.como(OB, format('select public.academia_guardar_oferta(%L, %L, %L)', B,
              jsonb_build_object('title', 'hack'), P1));
      t3 := pg_temp.como(TA, format('select public.academia_guardar_oferta(%L, %L, %L)', A,
              jsonb_build_object('price_amount', 1), P1));
      t4 := pg_temp.como(null, format('select public.academia_guardar_oferta(%L, %L)', A, d));
      select count(*) into n from public.products p where p.id = P1 and p.title = 'QA oferta L2 ' || r and p.price_amount = 2000;
      out := out || pg_temp.fila('o5 · owner de B → 42501 (id de A, y P1 con el id de B), tutor → 42501, anon → 42501; P1 intacta',
        t like '42501%' and t2 like '42501%' and t3 like '42501%' and t4 like '42501%' and n = 1,
        format('B→A=[%s] B→P1=[%s] tutor=[%s] anon=[%s] intacta=%s', t, t2, t3, t4, n));

      -- o6 · edición parcial: las claves ausentes se conservan; admin de EY pasa
      t := pg_temp.como(ADM, format('select public.academia_guardar_oferta(%L, %L, %L)', A,
             jsonb_build_object('price_amount', 2500, 'categorias', jsonb_build_array(CAT2),
                                'assignment_mode', 'assigned', 'visibility', 'private'), P1));
      select count(*) into n from public.products p
       where p.id = P1 and p.price_amount = 2500 and p.title = 'QA oferta L2 ' || r
         and p.assignment_mode = 'assigned' and p.visibility = 'private' and p.tutor_id = TA;
      select count(*) into n2 from public.product_categories pc where pc.product_id = P1 and pc.category_id = CAT2;
      select count(*) into n3 from public.product_categories pc where pc.product_id = P1;
      out := out || pg_temp.fila('o6 · admin de EY edita (parcial): precio, agenda asignada, privada; título intacto; categorías reemplazadas',
        t like 'OK %' and n = 1 and n2 = 1 and n3 = 1, format('ret=[%s] fila=%s cat2=%s cats=%s', t, n, n2, n3));

      -- o7 · franjas de OTRO tutor → error
      t := pg_temp.como(OA, format('select public.academia_guardar_oferta(%L, %L, %L)', A,
             jsonb_build_object('reglas', jsonb_build_array(RB)), P1));
      out := out || pg_temp.fila('o7 · franja de otro tutor → 23514', t like '23514%franja%', t);

      -- o8 · grupal → error
      t := pg_temp.como(OA, format('select public.academia_guardar_oferta(%L, %L, %L)', A,
             jsonb_build_object('pricing_model', 'group'), P1));
      out := out || pg_temp.fila('o8 · grupal de academia → 23514', t like '23514%grupales%', t);

      -- o9 · matriz de estados
      t  := pg_temp.como(OA, format('select public.academia_estado_oferta(%L, %L, %L)', A, P1, 'active'));
      t2 := pg_temp.como(OA, format('select public.academia_estado_oferta(%L, %L, %L)', A, P1, 'draft'));
      t3 := pg_temp.como(OB, format('select public.academia_estado_oferta(%L, %L, %L)', A, P1, 'paused'));
      select p.status::text into t4 from public.products p where p.id = P1;
      out := out || pg_temp.fila('o9 · draft→active pasa; a draft no (entrada, 22023); owner de B → 42501',
        t like 'OK%' and t2 like '22023%' and t3 like '42501%' and t4 = 'active',
        format('activar=[%s] draft=[%s] B=[%s] estado=%s', t, t2, t3, t4));

      -- o9b · una transición prohibida POR LA MATRIZ (no por la entrada): draft→paused
      t := pg_temp.como(OA, format('select public.academia_guardar_oferta(%L, %L)', A, d));
      if t like 'OK %' then P3 := substr(t, 4)::uuid; end if;
      t2 := pg_temp.como(OA, format('select public.academia_estado_oferta(%L, %L, %L)', A, P3, 'paused'));
      select p.status::text into t3 from public.products p where p.id = P3;
      out := out || pg_temp.fila('o9b · matriz: draft→paused → 23514 y sigue draft',
        t like 'OK %' and t2 like '23514%no puede pasar%' and t3 = 'draft',
        format('crear=[%s] pausar=[%s] estado=%s', t, t2, t3));

      -- o10 · cambiar de tutor con una reserva viva → error. La reserva va en su
      -- propio bloque: si falla por algo ajeno al caso (tier, ruta de pago…), el
      -- caso queda N/A y o11-o15 siguen corriendo.
      begin
        select g.slot_start into slot
          from public.get_available_slots(P1, current_date, current_date + 30) g limit 1;
        -- la lista: S1 en A (la oferta es privada ahora)
        insert into public.academy_members (academy_id, email, profile_id, role, status, accepted_at)
        values (A, 's1-' || r || dom, S1, 'student', 'active', now());
        if slot is null then
          out := out || pg_temp.fila('o10 · cambio de tutor con reserva viva', null, 'sin huecos para reservar');
        else
          -- o5 la dejó «assigned» y desde el L4 esas no se reservan por aquí
          -- (las crea la academia): de vuelta a «booking» solo para este caso.
          update public.products set assignment_mode = 'booking' where id = P1;
          bk := public.create_booking_line(S1, P1, array[slot]);
          t := pg_temp.como(OA, format('select public.academia_guardar_oferta(%L, %L, %L)', A,
                 jsonb_build_object('tutor_id', TA2), P1));
          out := out || pg_temp.fila('o10 · cambio de tutor con reserva viva → 23514', t like '23514%reasígnalas%', t);
        end if;
      exception when others then
        out := out || pg_temp.fila('o10 · cambio de tutor con reserva viva', null,
                                   'no se pudo preparar la reserva: ' || sqlstate || ' ' || sqlerrm);
      end;

      -- o13 · cambiar de tutor SIN reservas: pasa, y se vacían las franjas del anterior
      t := pg_temp.como(OA, format('select public.academia_guardar_oferta(%L, %L)', A,
             d || jsonb_build_object('reglas', jsonb_build_array(RTA))));
      if t like 'OK %' then P4 := substr(t, 4)::uuid; end if;
      select count(*) into n from public.product_availability_rules par where par.product_id = P4;
      t2 := pg_temp.como(OA, format('select public.academia_guardar_oferta(%L, %L, %L)', A,
              jsonb_build_object('tutor_id', TA2), P4));
      select count(*) into n2 from public.product_availability_rules par where par.product_id = P4;
      select count(*) into n3 from public.products p where p.id = P4 and p.tutor_id = TA2;
      out := out || pg_temp.fila('o13 · cambio de tutor sin reservas → pasa y product_availability_rules queda en 0',
        t like 'OK %' and n = 1 and t2 like 'OK %' and n2 = 0 and n3 = 1,
        format('crear=[%s] franjas_antes=%s cambio=[%s] franjas_despues=%s tutor_nuevo=%s', t, n, t2, n2, n3));

      -- o14 · tutor INVITADO de la MISMA academia (approval pending) → error al
      -- guardar y al publicar una oferta suya
      t := pg_temp.como(OA, format('select public.academia_guardar_oferta(%L, %L)', A,
             d || jsonb_build_object('tutor_id', TP3)));
      insert into public.products (tutor_id, academy_id, title, pricing_model, price_amount, currency,
                                   session_duration_min, status, visibility)
      values (TP3, A, 'QA pendiente ' || r, 'per_session', 0, 'USD', 60, 'draft', 'private')
      returning id into PP;
      insert into public.product_categories (product_id, category_id) values (PP, CAT);
      t2 := pg_temp.como(OA, format('select public.academia_estado_oferta(%L, %L, %L)', A, PP, 'active'));
      select p.status::text into t3 from public.products p where p.id = PP;
      out := out || pg_temp.fila('o14 · tutor pendiente de A: guardar → 23514 «tutor activo»; publicar su oferta → 23514; sigue draft',
        t like '23514%tutor activo%' and t2 like '23514%no está activo%' and t3 = 'draft',
        format('guardar=[%s] publicar=[%s] estado=%s', t, t2, t3));

      -- o15 · alta SIN la clave visibility en una academia sin públicas → privada, no error
      t := pg_temp.como(OC, format('select public.academia_guardar_oferta(%L, %L)', C,
             (d - 'visibility') || jsonb_build_object('tutor_id', TC, 'price_amount', 0)));
      select count(*) into n from public.products p
       where t like 'OK %' and p.id = substr(t, 4)::uuid and p.visibility = 'private';
      out := out || pg_temp.fila('o15 · alta sin visibility en academia sin allow_public_offers → nace private',
        t like 'OK %' and n = 1, format('ret=[%s] privada=%s', t, n));

      -- o11 · academia_oferta: el owner la lee; el de B no
      t  := pg_temp.como(OA, format('select public.academia_oferta(%L, %L)::text', A, P1));
      t2 := pg_temp.como(OB, format('select public.academia_oferta(%L, %L)::text', B, P1));
      out := out || pg_temp.fila('o11 · academia_oferta: owner lee (categorías y reservas vivas); owner de B → 42501',
        case when t like 'OK %'
             then (substr(t, 4)::jsonb->'categorias') = jsonb_build_array(CAT2)
             else false end
          and t2 like '42501%', format('A=[%s] B=[%s]', left(t, 80), t2));

      -- o12 · archivar y archived es terminal
      t  := pg_temp.como(OA, format('select public.academia_estado_oferta(%L, %L, %L)', A, P1, 'archived'));
      t2 := pg_temp.como(OA, format('select public.academia_estado_oferta(%L, %L, %L)', A, P1, 'active'));
      t3 := pg_temp.como(OA, format('select public.academia_guardar_oferta(%L, %L, %L)', A,
              jsonb_build_object('title', 'otra'), P1));
      out := out || pg_temp.fila('o12 · archivar pasa; archived→active y editar archivada → 23514',
        t like 'OK%' and t2 like '23514%' and t3 like '23514%archivada%', format('arch=[%s] react=[%s] edit=[%s]', t, t2, t3));

      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        out := out || pg_temp.fila('o · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- ═══ (h) TABLAS HIJAS ═══════════════════════════════════════════════════
    begin
      insert into public.products (tutor_id, academy_id, title, pricing_model, price_amount, currency,
                                   session_duration_min, status, visibility)
      values (TA, A, 'QA hija ' || r, 'per_session', 2000, 'USD', 60, 'active', 'public')
      returning id into P2;
      insert into public.product_categories (product_id, category_id) values (P2, CAT);

      t := pg_temp.como(TA, format('insert into public.product_categories (product_id, category_id) values (%L, %L) returning 1', P2, CAT2));
      t2 := pg_temp.como(TA, format('with x as (delete from public.product_categories where product_id = %L returning 1) select count(*) from x', P2));
      t3 := pg_temp.como(TA, format(
              'insert into public.product_availability_rules (product_id, rule_id) values (%L, %L) returning 1', P2, RTA));
      t4 := pg_temp.como(TA, format(
              'insert into public.tutor_materials (tutor_id, product_id, storage_path, file_name, size_bytes) values (%L, %L, %L, ''x.pdf'', 10) returning 1',
              TA, P2, TA::text || '/qa-' || r || '.pdf'));
      select count(*) into n from public.product_categories pc where pc.product_id = P2;
      out := out || pg_temp.fila('h1 · tutor de academia: insert categoría → 42501, delete → 0 filas, franja → 42501, material → 42501',
        t like '42501%' and t2 = 'OK 0' and t3 like '42501%' and t4 like '42501%' and n = 1,
        format('cat_ins=[%s] cat_del=[%s] franja=[%s] material=[%s] cats=%s', t, t2, t3, t4, n));

      t := pg_temp.como(TA, format('select count(*) from public.product_categories where product_id = %L', P2));
      out := out || pg_temp.fila('h2 · tutor de academia sigue LEYENDO las categorías de su oferta', t = 'OK 1', t);

      -- h2b · UPDATE de una franja de la oferta de academia (política _update_own nueva) → 0 filas
      insert into public.product_availability_rules (product_id, rule_id) values (P2, RTA);
      t  := pg_temp.como(TA, format('select count(*) from public.product_availability_rules where product_id = %L', P2));
      t2 := pg_temp.como(TA, format(
              'with x as (update public.product_availability_rules set rule_id = %L where product_id = %L returning 1) select count(*) from x',
              RTA2, P2));
      select count(*) into n from public.product_availability_rules par where par.product_id = P2 and par.rule_id = RTA;
      out := out || pg_temp.fila('h2b · tutor de academia LEE la franja de su oferta pero el UPDATE toca 0 filas',
        t = 'OK 1' and t2 = 'OK 0' and n = 1, format('lee=[%s] update=[%s] intacta=%s', t, t2, n));

      -- h3 · independiente: sus tablas hijas, todo permitido
      insert into public.products (tutor_id, title, pricing_model, price_amount, currency, session_duration_min)
      values (TI, 'QA indep ' || r, 'per_session', 1500, 'USD', 60) returning id into PI;
      t := pg_temp.como(TI, format('insert into public.product_categories (product_id, category_id) values (%L, %L) returning 1', PI, CAT));
      t2 := pg_temp.como(TI, format(
              'insert into public.product_availability_rules (product_id, rule_id) values (%L, %L) returning 1', PI, RTI));
      t3 := pg_temp.como(TI, format(
              'insert into public.tutor_materials (tutor_id, product_id, storage_path, file_name, size_bytes) values (%L, %L, %L, ''x.pdf'', 10) returning 1',
              TI, PI, TI::text || '/qa-' || r || '.pdf'));
      t4 := pg_temp.como(TI, format(
              'with a as (delete from public.product_categories where product_id = %1$L returning 1),
                    b as (delete from public.product_availability_rules where product_id = %1$L returning 1),
                    c as (delete from public.tutor_materials where product_id = %1$L returning 1)
               select (select count(*) from a) || ''/'' || (select count(*) from b) || ''/'' || (select count(*) from c)', PI));
      out := out || pg_temp.fila('h3 · independiente: insert y delete de categorías, franjas y materiales de lo suyo',
        t = 'OK 1' and t2 = 'OK 1' and t3 = 'OK 1' and t4 = 'OK 1/1/1',
        format('cat=[%s] franja=[%s] material=[%s] deletes=[%s]', t, t2, t3, t4));

      -- h4 · independiente no cuelga material de una oferta AJENA (hueco previo)
      t := pg_temp.como(TI, format(
             'insert into public.tutor_materials (tutor_id, product_id, storage_path, file_name, size_bytes) values (%L, %L, %L, ''y.pdf'', 10) returning 1',
             TI, P2, TI::text || '/qa2-' || r || '.pdf'));
      out := out || pg_temp.fila('h4 · material colgado de una oferta ajena → 42501', t like '42501%', t);

      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        out := out || pg_temp.fila('h · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- ═══ (c) CHAT · RA-19 ═══════════════════════════════════════════════════
    begin
      insert into public.conversations (student_id, tutor_id) values (S1, TA) returning id into CVA;
      insert into public.conversations (student_id, tutor_id) values (S1, TB) returning id into CVB;
      insert into public.messages (conversation_id, booking_id, sender_id, body, expires_at)
      values (CVA, null, S1, 'hola A', null), (CVA, null, TA, 'respuesta A', null), (CVB, null, S1, 'hola B', null);
      select count(*) into n2 from public.conversation_reads cr where cr.conversation_id in (CVA, CVB);

      t  := pg_temp.como(OA, format(
              'select string_agg(id::text, '','') from public.academia_conversaciones(%L)', A));
      out := out || pg_temp.fila('c1 · owner de A ve el hilo de su tutor y no el de B',
        t like '%' || CVA::text || '%' and t not like '%' || CVB::text || '%', t);

      t  := pg_temp.como(OA, format(
              'select count(*) || ''/'' || count(*) filter (where del_tutor) from public.academia_mensajes(%L, %L)', A, CVA));
      out := out || pg_temp.fila('c2 · owner de A lee los 2 mensajes del hilo (1 del tutor)', t = 'OK 2/1', t);

      t  := pg_temp.como(OB, format('select count(*) from public.academia_conversaciones(%L)', A));
      t2 := pg_temp.como(OB, format('select count(*) from public.academia_mensajes(%L, %L)', B, CVA));
      t3 := pg_temp.como(OB, format('select count(*) from public.academia_mensajes(%L, %L)', A, CVA));
      t4 := pg_temp.como(OB, format('select string_agg(id::text, '','') from public.academia_conversaciones(%L)', B));
      out := out || pg_temp.fila('c3 · owner de B no lee chats de A: lista de A → 42501, hilo de A con su id → 42501, con el de A → 42501; su lista no trae el de A',
        t like '42501%' and t2 like '42501%' and t3 like '42501%' and t4 not like '%' || CVA::text || '%'
          and t4 like '%' || CVB::text || '%',
        format('lista_A=[%s] hilo_con_B=[%s] hilo_con_A=[%s] lista_B=[%s]', t, t2, t3, t4));

      t  := pg_temp.como(TA, format('select count(*) from public.academia_conversaciones(%L)', A));
      t2 := pg_temp.como(null, format('select count(*) from public.academia_mensajes(%L, %L)', A, CVA));
      t3 := pg_temp.como(ADM, format('select count(*) from public.academia_mensajes(%L, %L)', A, CVA));
      out := out || pg_temp.fila('c4 · tutor → 42501, anon → 42501, admin de EY lee',
        t like '42501%' and t2 like '42501%' and t3 = 'OK 2', format('tutor=[%s] anon=[%s] admin=[%s]', t, t2, t3));

      t  := pg_temp.como(S1, format('select public.academia_que_lee(%L)', CVA));
      t2 := pg_temp.como(TA, format('select public.academia_que_lee(%L)', CVA));
      t3 := pg_temp.como(OA, format('select public.academia_que_lee(%L)', CVA));
      t4 := pg_temp.como(null, format('select public.academia_que_lee(%L)', CVA));
      out := out || pg_temp.fila('c6 · academia_que_lee (170500): alumno y tutor del hilo ven el nombre; un tercero no; anon → 42501',
        t like 'OK QA L2 A%' and t2 like 'OK QA L2 A%' and t3 not like 'OK QA%' and t4 like '42501%',
        format('alumno=[%s] tutor=[%s] tercero=[%s] anon=[%s]', t, t2, t3, t4));

      select count(*) into n from public.conversation_reads cr where cr.conversation_id in (CVA, CVB);
      out := out || pg_temp.fila('c5 · leer no marca leído (conversation_reads sin cambios)', n = n2, format('antes=%s después=%s', n2, n));

      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        out := out || pg_temp.fila('c · bloque', false, sqlstate || ' ' || sqlerrm);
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
