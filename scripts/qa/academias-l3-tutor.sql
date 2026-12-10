-- ============================================================================
-- QA del Lote 3 de academias · EL TUTOR DE ACADEMIA (lado SQL)
-- (docs/PLAN-CIERRE-ACADEMIAS.md §3 «Lote 3», migración
-- 20261209180100_l3_el_tutor_de_academia.sql). Contra la BD de DEV, SIN dejar
-- datos (todo sale por ROLLBACK_OK), y DESPUÉS de aplicar esa migración.
--
--   set -a; . ./.env.local; set +a
--   npx supabase db query --remote --yes -f scripts/qa/academias-l3-tutor.sql
--
-- Cubre:
--   T1  RA-04 · tutor de academia (invitado → acepta) con SOLO id_document:
--       identidad pending → aprobada → review_tutor lo aprueba y le da el rol
--   T2  el independiente sigue igual: con id_document aprobado se aprueba; sin
--       nada enviado, review_tutor lo rechaza (RN-29)
--   T3  RA-03 · insert de mentoría propia (academy_id nulo) por un tutor de
--       academia → 23514; con academy_id → RLS (42501); independiente → pasa
--   T4  baja de academia: sin NTF-03 «suspended», NTF-48 sí, la marca no se
--       queda puesta; control: otra suspensión SÍ encola NTF-03
--   T5  NTF-25: payload con academia/nombre/slug para el tutor de academia;
--       '{}' para el independiente
--   T6  invitación a una cuenta YA existente (alumno): mis_invitaciones la
--       lista aceptable, aceptar → tutor de la academia (pending), idempotente
--   T7  invitación a un tutor INDEPENDIENTE: listada con puede_aceptar=false y
--       motivo RA-03; aceptar → 23514 y la invitación sigue 'invited'
--   T8  aceptar una invitación que no es de tu correo → 42501; una de alumno
--       a cuenta existente → student activo
--   T9  mi_academia_de_tutor: la academia para el tutor de academia
--       (dado_de_baja=false), cero filas para el independiente y para un alumno
--   T10 la marca de la baja es SOLO del tutor dado de baja: en la misma
--       transacción se suspende a otro tutor de A y a ése SÍ le llega NTF-03
--   T11 correo sin confirmar: mis_invitaciones → 0 filas; aceptar → 42501
--   T12 aceptar UNA: alumno de A + tutor de B para la misma cuenta; aceptar la
--       de A deja la de B 'invited' y SIN tutor_profiles (antes aterrizaba
--       todas)
--   T13 dos invitaciones de tutor (A y B): las dos aceptables con aviso en
--       motivo; aceptar la de B (la más nueva) → tutor de B y la de A sigue
--       invited, ahora con puede_aceptar=false (RA-03)
--
-- T1 y T2 prueban algo que ya se cumplía antes de la migración (RA-04 no
-- necesitó SQL): son de regresión, no discriminan. T4-T13 sí.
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

-- El owner invita y el tutor (cuenta ya existente) acepta por la RPC nueva.
-- Devuelve el id de la invitación.
create or replace function pg_temp.invitar_y_aceptar(p_owner uuid, p_academy uuid,
                                                     p_tutor uuid, p_email text)
returns uuid language plpgsql as $$
declare v_m uuid;
begin
  perform pg_temp.claims(p_owner); execute 'set local role authenticated';
  perform public.academia_invitar_tutor(p_academy, p_email);
  execute 'reset role';
  select m.id into v_m from public.academy_members m
   where m.academy_id = p_academy and m.email = lower(p_email) and m.role = 'tutor';
  perform pg_temp.claims(p_tutor); execute 'set local role authenticated';
  perform public.aceptar_mi_invitacion_de_academia(v_m);
  execute 'reset role';
  return v_m;
end $$;

create or replace function pg_temp.qa() returns jsonb language plpgsql as $$
declare
  out  jsonb := '[]'::jsonb;
  r    text := substr(replace(gen_random_uuid()::text, '-', ''), 1, 8);
  dom  text := '@qa-l3-tutor.test';
  OA uuid; ADM uuid; TA uuid; TA2 uuid; TA3 uuid; TI uuid; TI2 uuid; S uuid; X uuid;
  OB uuid; U uuid; M2 uuid;
  A uuid; B uuid;
  mem2 uuid;
  mem uuid; doc uuid; pr uuid;
  j jsonb; rec record; tp record;
  t text; t2 text; t3 text; t4 text;
  n int; n2 int;
  ok boolean;
begin
  begin
    -- ═══ PREPARACIÓN (como postgres) ══════════════════════════════════════
    OA  := pg_temp.mk_user('oa-'  || r || dom);
    ADM := pg_temp.mk_user('adm-' || r || dom);
    TA  := pg_temp.mk_user('ta-'  || r || dom);   -- alumno hoy; será tutor de A
    TA2 := pg_temp.mk_user('ta2-' || r || dom);   -- tutor de A ya aprobado
    TI  := pg_temp.mk_user('ti-'  || r || dom);   -- tutor independiente aprobado
    TI2 := pg_temp.mk_user('ti2-' || r || dom);   -- independiente sin documentos
    S   := pg_temp.mk_user('s-'   || r || dom);   -- alumno con cuenta
    X   := pg_temp.mk_user('x-'   || r || dom);   -- un tercero
    TA3 := pg_temp.mk_user('ta3-' || r || dom);   -- otro tutor de A aprobado
    OB  := pg_temp.mk_user('ob-'  || r || dom);   -- owner de la academia B
    U   := pg_temp.mk_user('u-'   || r || dom);   -- correo SIN confirmar
    M2  := pg_temp.mk_user('m2-'  || r || dom);   -- alumno con cuenta, invitado a A y a B
    update auth.users set email_confirmed_at = null where id = U;
    insert into public.user_roles (user_id, role) values (ADM, 'admin');

    insert into public.academies (name, slug, status, owner_id, commission_pct, payout_country)
    values ('QA L3 Academia A ' || r, 'qa-l3-a-' || r, 'active', OA, 80, 'US') returning id into A;
    insert into public.academies (name, slug, status, owner_id, commission_pct, payout_country)
    values ('QA L3 Academia B ' || r, 'qa-l3-b-' || r, 'active', OB, 80, 'US') returning id into B;
    insert into public.academy_members (academy_id, email, profile_id, role, status, accepted_at)
    values (A, 'oa-'  || r || dom, OA,  'admin', 'active', now()),
           (A, 'ta2-' || r || dom, TA2, 'tutor', 'active', now()),
           (A, 'ta3-' || r || dom, TA3, 'tutor', 'active', now()),
           (B, 'ob-'  || r || dom, OB,  'admin', 'active', now());

    insert into public.tutor_profiles (profile_id, academy_id, approval_status, display_name)
    values (TA2, A, 'approved', 'QA Tutor A2'),
           (TA3, A, 'approved', 'QA Tutor A3'),
           (TI, null, 'approved', 'QA Tutor Indep'),
           (TI2, null, 'pending', 'QA Tutor Indep 2');
    insert into public.user_roles (user_id, role)
    values (TA2, 'tutor'), (TA3, 'tutor'), (TI, 'tutor') on conflict do nothing;

    -- ═══ T1 · RA-04: tutor de academia con solo id_document ═══════════════
    begin
      perform pg_temp.invitar_y_aceptar(OA, A, TA, 'ta-' || r || dom);
      perform pg_temp.claims(TA); execute 'set local role authenticated';
      t := public.submit_document('id_document', TA::text || '/id_document');
      execute 'reset role';
      select vd.id into doc from public.verification_documents vd
       where vd.tutor_id = TA and vd.doc_type = 'id_document';
      perform pg_temp.claims(ADM); execute 'set local role authenticated';
      t2 := public.review_document(doc, true);
      t3 := public.review_tutor(TA, true);
      execute 'reset role';
      select count(*) into n from public.verification_documents vd where vd.tutor_id = TA;
      select exists (select 1 from public.user_roles ur where ur.user_id = TA and ur.role = 'tutor') into ok;
      select tp2.academy_id, tp2.approval_status::text as ap into tp
        from public.tutor_profiles tp2 where tp2.profile_id = TA;
      out := out || pg_temp.fila('T1 · RA-04: academia + solo id_document → pending → approved → review_tutor aprueba y da rol',
        t = 'pending' and t2 = 'approved' and t3 = 'approved' and n = 1 and ok
          and tp.academy_id = A and tp.ap = 'approved',
        format('submit=%s doc=%s review=%s docs=%s rol=%s academia=%s', t, t2, t3, n, ok, tp.academy_id = A));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        execute 'reset role';
        out := out || pg_temp.fila('T1 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- ═══ T2 · el independiente, como siempre ═════════════════════════════
    begin
      perform pg_temp.claims(TI2); execute 'set local role authenticated';
      t := public.submit_document('id_document', TI2::text || '/id_document');
      execute 'reset role';
      select vd.id into doc from public.verification_documents vd
       where vd.tutor_id = TI2 and vd.doc_type = 'id_document';
      perform pg_temp.claims(ADM); execute 'set local role authenticated';
      -- Antes de aprobar el documento: RN-29 lo frena.
      begin perform public.review_tutor(TI2, true); t4 := 'PASÓ';
      exception when others then t4 := sqlstate; end;
      t2 := public.review_document(doc, true);
      t3 := public.review_tutor(TI2, true);
      execute 'reset role';
      out := out || pg_temp.fila('T2 · independiente: sin identidad aprobada review_tutor → 23514; con id_document aprobado → approved',
        t = 'pending' and t4 = '23514' and t2 = 'approved' and t3 = 'approved',
        format('submit=%s antes=%s doc=%s review=%s', t, t4, t2, t3));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        execute 'reset role';
        out := out || pg_temp.fila('T2 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- ═══ T3 · RA-03: mentorías propias por la API ════════════════════════
    begin
      perform pg_temp.claims(TA2); execute 'set local role authenticated';
      begin
        insert into public.products (tutor_id, title, pricing_model, price_amount, currency,
                                     session_duration_min, status)
        values (TA2, 'QA L3 propia ' || r, 'per_session', 2000, 'USD', 60, 'draft');
        t := 'PASÓ';
      exception when others then t := sqlstate; end;
      begin
        insert into public.products (tutor_id, academy_id, title, pricing_model, price_amount,
                                     currency, session_duration_min, status)
        values (TA2, A, 'QA L3 de la academia ' || r, 'per_session', 2000, 'USD', 60, 'draft');
        t2 := 'PASÓ';
      exception when others then t2 := sqlstate; end;
      execute 'reset role';
      perform pg_temp.claims(TI); execute 'set local role authenticated';
      begin
        insert into public.products (tutor_id, title, pricing_model, price_amount, currency,
                                     session_duration_min, status)
        values (TI, 'QA L3 indep ' || r, 'per_session', 2000, 'USD', 60, 'draft')
        returning id into pr;
        t3 := 'PASÓ';
      exception when others then t3 := sqlstate || ' ' || sqlerrm; end;
      execute 'reset role';
      out := out || pg_temp.fila('T3 · tutor de academia: propia → 23514, con academy_id → 42501; independiente → pasa',
        t = '23514' and t2 = '42501' and t3 = 'PASÓ',
        format('academia_propia=%s academia_con_academy=%s indep=%s', t, t2, t3));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        execute 'reset role';
        out := out || pg_temp.fila('T3 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- ═══ T4 · la baja de academia no manda NTF-03 ════════════════════════
    begin
      perform pg_temp.claims(OA); execute 'set local role authenticated';
      perform public.academia_baja_tutor(A, TA2);
      execute 'reset role';
      t := coalesce(current_setting('ey.baja_de_academia', true), '');
      select count(*) into n from public.notifications nt
       where nt.recipient_id = TA2 and nt.type = 'NTF-03';
      select tp2.approval_status::text as ap, tp2.academy_id into tp
        from public.tutor_profiles tp2 where tp2.profile_id = TA2;
      -- Control: una suspensión que NO es la baja (p. ej. EY) sigue avisando.
      update public.tutor_profiles set approval_status = 'suspended' where profile_id = TI;
      select count(*) into n2 from public.notifications nt
       where nt.recipient_id = TI and nt.type = 'NTF-03'
         and nt.idempotency_key = 'NTF-03:tutor:' || TI || ':suspended';
      perform pg_temp.claims(TA2); execute 'set local role authenticated';
      select * into rec from public.mi_academia_de_tutor();
      execute 'reset role';
      out := out || pg_temp.fila('T4 · baja: suspended sin NTF-03, marca vacía, mi_academia dado_de_baja; otra suspensión sí NTF-03',
        n = 0 and tp.ap = 'suspended' and tp.academy_id = A and t = '' and n2 = 1
          and rec.academy_id = A and rec.dado_de_baja,
        format('ntf03_baja=%s estado=%s marca=«%s» ntf03_control=%s baja=%s', n, tp.ap, t, n2, rec.dado_de_baja));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        execute 'reset role';
        out := out || pg_temp.fila('T4 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- ═══ T5 · NTF-25 con la academia en el payload ═══════════════════════
    begin
      perform pg_temp.invitar_y_aceptar(OA, A, TA, 'ta-' || r || dom);
      select nt.payload into j from public.notifications nt
       where nt.idempotency_key = 'NTF-25:welcome:' || TA;
      select nt.payload::text into t from public.notifications nt
       where nt.idempotency_key = 'NTF-25:welcome:' || TI;
      out := out || pg_temp.fila('T5 · NTF-25: academia=true + nombre + slug; independiente con {}',
        (j->>'academia')::boolean and (j->>'academy_id')::uuid = A
          and j->>'academy_name' = 'QA L3 Academia A ' || r
          and j->>'academy_slug' = 'qa-l3-a-' || r and t = '{}',
        format('academia=%s indep=%s', j, t));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        execute 'reset role';
        out := out || pg_temp.fila('T5 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- ═══ T6 · invitación a una cuenta ya existente ═══════════════════════
    begin
      perform pg_temp.claims(OA); execute 'set local role authenticated';
      t := public.academia_invitar_tutor(A, 'ta-' || r || dom);
      execute 'reset role';
      perform pg_temp.claims(TA); execute 'set local role authenticated';
      select * into rec from public.mis_invitaciones_academia() limit 1;
      select count(*) into n from public.mis_invitaciones_academia();
      t2 := public.aceptar_mi_invitacion_de_academia(rec.member_id);
      t3 := public.aceptar_mi_invitacion_de_academia(rec.member_id);   -- idempotente
      select count(*) into n2 from public.mis_invitaciones_academia();
      execute 'reset role';
      select tp2.academy_id, tp2.approval_status::text as ap into tp
        from public.tutor_profiles tp2 where tp2.profile_id = TA;
      select m.status into t4 from public.academy_members m where m.id = rec.member_id;
      out := out || pg_temp.fila('T6 · cuenta existente: listada y aceptable → tutor de A en pending; idempotente',
        t = 'invitado' and n = 1 and rec.puede_aceptar and rec.rol = 'tutor' and rec.academy_id = A
          and t2 = 'tutor' and t3 = 'tutor' and n2 = 0
          and tp.academy_id = A and tp.ap = 'pending' and t4 = 'active',
        format('invitar=%s lista=%s puede=%s aceptar=%s/%s despues=%s tp=%s/%s miembro=%s',
               t, n, rec.puede_aceptar, t2, t3, n2, tp.academy_id = A, tp.ap, t4));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        execute 'reset role';
        out := out || pg_temp.fila('T6 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- ═══ T7 · invitación a un tutor independiente ════════════════════════
    begin
      -- academia_invitar_tutor ya lo rechaza (L1); la invitación se siembra a
      -- mano para probar la RED: lo que pasaría con una invitación anterior a
      -- que la cuenta se hiciera tutor independiente.
      perform pg_temp.claims(OA); execute 'set local role authenticated';
      begin perform public.academia_invitar_tutor(A, 'ti-' || r || dom); t4 := 'PASÓ';
      exception when others then t4 := sqlstate; end;
      execute 'reset role';
      insert into public.academy_members (academy_id, email, role, status)
      values (A, 'ti-' || r || dom, 'tutor', 'invited') returning id into mem;
      perform pg_temp.claims(TI); execute 'set local role authenticated';
      select * into rec from public.mis_invitaciones_academia() where member_id = mem;
      begin perform public.aceptar_mi_invitacion_de_academia(mem); t := 'PASÓ';
      exception when others then t := sqlstate; t2 := sqlerrm; end;
      execute 'reset role';
      select m.status into t3 from public.academy_members m where m.id = mem;
      select tp2.academy_id into tp from public.tutor_profiles tp2 where tp2.profile_id = TI;
      out := out || pg_temp.fila('T7 · independiente: invitar → 23514; listada no aceptable con motivo RA-03; aceptar → 23514; sigue invited',
        t4 = '23514' and not rec.puede_aceptar and rec.motivo like '%tutor independiente%'
          and t = '23514' and t2 like '%tutor independiente%' and t3 = 'invited'
          and tp.academy_id is null,
        format('invitar=%s puede=%s aceptar=%s «%s» miembro=%s', t4, rec.puede_aceptar, t, t2, t3));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        execute 'reset role';
        out := out || pg_temp.fila('T7 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- ═══ T8 · invitación ajena y de alumno ═══════════════════════════════
    begin
      insert into public.academy_members (academy_id, email, role, status)
      values (A, 's-' || r || dom, 'student', 'invited') returning id into mem;
      perform pg_temp.claims(X); execute 'set local role authenticated';
      begin perform public.aceptar_mi_invitacion_de_academia(mem); t := 'PASÓ';
      exception when others then t := sqlstate; end;
      select count(*) into n from public.mis_invitaciones_academia();
      execute 'reset role';
      perform pg_temp.claims(S); execute 'set local role authenticated';
      t2 := public.aceptar_mi_invitacion_de_academia(mem);
      execute 'reset role';
      select m.status, m.profile_id into rec from public.academy_members m where m.id = mem;
      select exists (select 1 from public.tutor_profiles tp2 where tp2.profile_id = S) into ok;
      out := out || pg_temp.fila('T8 · ajena → 42501 y X no la ve; alumno existente acepta → student activo, sin ficha de tutor',
        t = '42501' and n = 0 and t2 = 'student' and rec.status = 'active' and rec.profile_id = S and not ok,
        format('ajena=%s lista_X=%s alumno=%s estado=%s', t, n, t2, rec.status));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        execute 'reset role';
        out := out || pg_temp.fila('T8 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- ═══ T9 · mi_academia_de_tutor ═══════════════════════════════════════
    begin
      perform pg_temp.claims(TA2); execute 'set local role authenticated';
      select * into rec from public.mi_academia_de_tutor();
      select count(*) into n from public.mi_academia_de_tutor();
      execute 'reset role';
      perform pg_temp.claims(TI); execute 'set local role authenticated';
      select count(*) into n2 from public.mi_academia_de_tutor();
      execute 'reset role';
      perform pg_temp.claims(S); execute 'set local role authenticated';
      select count(*)::text into t from public.mi_academia_de_tutor();
      execute 'reset role';
      out := out || pg_temp.fila('T9 · mi_academia_de_tutor: 1 fila correcta para el de academia; 0 para independiente y alumno',
        n = 1 and rec.academy_id = A and rec.academy_name = 'QA L3 Academia A ' || r
          and rec.academy_slug = 'qa-l3-a-' || r and rec.academy_status = 'active'
          and rec.approval_status = 'approved' and not rec.dado_de_baja
          and n2 = 0 and t = '0',
        format('filas=%s nombre=%s baja=%s indep=%s alumno=%s', n, rec.academy_name, rec.dado_de_baja, n2, t));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        execute 'reset role';
        out := out || pg_temp.fila('T9 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- ═══ T10 · la marca de la baja no tapa a otro tutor ═════════════════════
    begin
      perform pg_temp.claims(OA); execute 'set local role authenticated';
      perform public.academia_baja_tutor(A, TA2);
      execute 'reset role';
      -- Misma transacción, otro tutor de la MISMA academia, suspensión que no
      -- es la baja (EY por moderación): tiene que avisar.
      update public.tutor_profiles set approval_status = 'suspended' where profile_id = TA3;
      select count(*) into n from public.notifications nt
       where nt.recipient_id = TA2 and nt.type = 'NTF-03'
         and nt.idempotency_key = 'NTF-03:tutor:' || TA2 || ':suspended';
      select count(*) into n2 from public.notifications nt
       where nt.recipient_id = TA3 and nt.type = 'NTF-03'
         and nt.idempotency_key = 'NTF-03:tutor:' || TA3 || ':suspended';
      out := out || pg_temp.fila('T10 · baja de TA2 sin NTF-03; TA3 (misma academia, misma transacción) suspendido → 1 NTF-03',
        n = 0 and n2 = 1,
        format('ntf03_baja=%s ntf03_otro=%s', n, n2));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        execute 'reset role';
        out := out || pg_temp.fila('T10 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- ═══ T11 · correo sin confirmar ═════════════════════════════════════════
    begin
      insert into public.academy_members (academy_id, email, role, status)
      values (A, 'u-' || r || dom, 'student', 'invited') returning id into mem;
      perform pg_temp.claims(U); execute 'set local role authenticated';
      select count(*) into n from public.mis_invitaciones_academia();
      begin perform public.aceptar_mi_invitacion_de_academia(mem); t := 'PASÓ';
      exception when others then t := sqlstate; end;
      execute 'reset role';
      select m.status into t2 from public.academy_members m where m.id = mem;
      out := out || pg_temp.fila('T11 · sin confirmar: lista vacía, aceptar → 42501, sigue invited',
        n = 0 and t = '42501' and t2 = 'invited',
        format('lista=%s aceptar=%s miembro=%s', n, t, t2));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        execute 'reset role';
        out := out || pg_temp.fila('T11 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- ═══ T12 · aceptar UNA no aterriza las demás ════════════════════════════
    begin
      insert into public.academy_members (academy_id, email, role, status)
      values (A, 'm2-' || r || dom, 'student', 'invited') returning id into mem;
      insert into public.academy_members (academy_id, email, role, status)
      values (B, 'm2-' || r || dom, 'tutor', 'invited') returning id into mem2;
      perform pg_temp.claims(M2); execute 'set local role authenticated';
      select count(*) into n from public.mis_invitaciones_academia();
      t := public.aceptar_mi_invitacion_de_academia(mem);
      select count(*) into n2 from public.mis_invitaciones_academia();
      execute 'reset role';
      select m.status into t2 from public.academy_members m where m.id = mem;
      select m.status into t3 from public.academy_members m where m.id = mem2;
      select exists (select 1 from public.tutor_profiles tp2 where tp2.profile_id = M2) into ok;
      out := out || pg_temp.fila('T12 · alumno de A + tutor de B: aceptar A → A active, B sigue invited y sin tutor_profiles',
        n = 2 and t = 'student' and t2 = 'active' and t3 = 'invited' and not ok and n2 = 1,
        format('lista=%s aceptar=%s A=%s B=%s ficha=%s despues=%s', n, t, t2, t3, ok, n2));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        execute 'reset role';
        out := out || pg_temp.fila('T12 · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- ═══ T13 · dos invitaciones de tutor: se elige una ══════════════════════
    begin
      insert into public.academy_members (academy_id, email, role, status, invited_at)
      values (A, 'm2-' || r || dom, 'tutor', 'invited', now() - interval '1 day')
      returning id into mem;
      insert into public.academy_members (academy_id, email, role, status, invited_at)
      values (B, 'm2-' || r || dom, 'tutor', 'invited', now())
      returning id into mem2;
      perform pg_temp.claims(M2); execute 'set local role authenticated';
      select count(*) into n from public.mis_invitaciones_academia()
       where puede_aceptar and motivo like '%varias academias%';
      t := public.aceptar_mi_invitacion_de_academia(mem2);     -- la MÁS NUEVA
      select * into rec from public.mis_invitaciones_academia() where member_id = mem;
      execute 'reset role';
      select m.status into t2 from public.academy_members m where m.id = mem2;
      select m.status into t3 from public.academy_members m where m.id = mem;
      select tp2.academy_id into tp from public.tutor_profiles tp2 where tp2.profile_id = M2;
      out := out || pg_temp.fila('T13 · tutor de A y de B: las dos aceptables con aviso; aceptar B → tutor de B, A sigue invited y ya no aceptable',
        n = 2 and t = 'tutor' and t2 = 'active' and t3 = 'invited' and tp.academy_id = B
          and not rec.puede_aceptar and rec.motivo like '%otra academia%',
        format('avisos=%s aceptar=%s B=%s A=%s ficha_B=%s A_puede=%s', n, t, t2, t3, tp.academy_id = B, rec.puede_aceptar));
      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        execute 'reset role';
        out := out || pg_temp.fila('T13 · bloque', false, sqlstate || ' ' || sqlerrm);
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
