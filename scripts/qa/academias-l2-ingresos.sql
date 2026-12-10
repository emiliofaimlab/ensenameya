-- ============================================================================
-- QA del Lote 2 · ingresos y «Mis cuentas» del administrador de la academia
-- (docs/PLAN-CIERRE-ACADEMIAS.md §3 «Lote 2», punto 5; migración
-- `20261209170300_l2_ingresos_y_cuentas_del_owner.sql`) contra la BD de DEV,
-- SIN dejar datos.
--
--   set -a; . ./.env.local; set +a
--   npx supabase db query --remote --yes -f scripts/qa/academias-l2-ingresos.sql
--
-- Cubre:
--   (p) pais_de_cobro_de: tutor → su país; owner sin tutor_profiles → el de SU
--       academia (A es MX y B es CO: si la función escogiera otra academia o
--       una constante, OW u OB fallarían); alumno → null.
--   (b) upsert_payout_account:
--       b1 el tutor independiente guarda su cuenta (línea base, MX);
--       b2 el owner SIN tutor_profiles guarda la suya con el país de la academia;
--       b3 el alumno sigue recibiendo «solo un tutor…» (42501), sin cambios;
--       b4 el tutor sin país sigue recibiendo «declara primero…», sin cambios;
--       b5 el owner de una academia sin payout_country recibe su mensaje propio;
--       b6 tutor CO que administra una academia MX → veto legible (23514), sin
--          fila; tutor SIN país que administra una MX → el mismo veto; tutor MX
--          que administra una MX → guarda con MX.
--       ⚠️ b1, b3, b4 y (o) son REGRESIÓN (pasaban antes de la migración): lo
--       que prueba lo nuevo es p, b2, b5, b6, y y l.
--   (m) upsert_manual_destination: el owner pasa el guard de rol y cae en el
--       del país (MX no rutea 'manual'), igual que el tutor de MX.
--   (y) PayPal: conectar_cuenta_paypal al owner + preferencia por RLS como él;
--       datos_de_cobro_del_tutor(owner) ve banco y paypal.
--   (o) build_payout_for_academy produce la orden con beneficiario = owner,
--       academy_id y payee_country = academies.payout_country, y NO la del tutor.
--   (l) academia_ordenes_de_pago: el owner ve su orden y sus cuentas (sin
--       banco_stripe, con pais_cuenta y pais_en_conflicto); el owner de otra
--       academia, el tutor de la propia, el alumno → 42501 de la PUERTA; anon →
--       42501 del GRANT («permission denied for function»), y además
--       has_function_privilege('anon') = false.
--
-- ── CÓMO NO DEJA NADA ───────────────────────────────────────────────────────
-- Igual que `scripts/qa/academias.sql`: todo en UN bloque `begin … exception`
-- que SIEMPRE sale por excepción (`raise exception 'ROLLBACK_OK'`). El informe
-- vive en una variable plpgsql, que no es transaccional.
--
-- ⚠️ Los datos bancarios son de MÉXICO (CLABE de 18 dígitos, RFC de 13) y el
-- banco se toma de `payout_banks` activo. Si b1 —el tutor, la línea base—
-- falla, el fallo es del dato de prueba y no de la migración: b2 se compara
-- contra b1 justamente para distinguirlo.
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
  dom    text := '@qa-academias-l2.test';
  -- identidades
  OW uuid;   -- administrador de A, SIN tutor_profiles
  OZ uuid;   -- administrador de Z (academia sin payout_country)
  OB uuid;   -- administrador de B (otra academia)
  TA uuid;   -- tutor de la academia A
  TI uuid;   -- tutor independiente, MX
  TN uuid;   -- tutor independiente SIN país
  AL uuid;   -- alumno
  TC uuid;   -- tutor CO que administra la academia C (MX)
  TX uuid;   -- tutor SIN país que administra la academia D (MX)
  TM uuid;   -- tutor MX que administra la academia E (MX)
  -- academias y oferta
  A uuid; Z uuid; B uuid; C uuid; D uuid; E uuid; PA uuid;
  -- trabajo
  v_bank text;
  slot   timestamptz;
  bk     uuid;
  v_po   uuid;
  po     record;
  j      jsonb; j2 jsonb;
  t      text; t2 text;
  n      int;
  ok     boolean;
  c1     text; c2 text; c3 text;
  t3     text; t4 text;
begin
  begin
    -- ═══ PREPARACIÓN (como postgres) ══════════════════════════════════════
    OW := pg_temp.mk_user('ow-' || r || dom);
    OZ := pg_temp.mk_user('oz-' || r || dom);
    OB := pg_temp.mk_user('ob-' || r || dom);
    TA := pg_temp.mk_user('ta-' || r || dom);
    TI := pg_temp.mk_user('ti-' || r || dom);
    TN := pg_temp.mk_user('tn-' || r || dom);
    AL := pg_temp.mk_user('al-' || r || dom);
    TC := pg_temp.mk_user('tc-' || r || dom);
    TX := pg_temp.mk_user('tx-' || r || dom);
    TM := pg_temp.mk_user('tm-' || r || dom);

    insert into public.academies (name, slug, status, owner_id, commission_pct, payout_country)
    values ('QA L2 A ' || r, 'qa-l2-a-' || r, 'active', OW, 80, 'MX') returning id into A;
    insert into public.academies (name, slug, status, owner_id, commission_pct, payout_country)
    values ('QA L2 Z ' || r, 'qa-l2-z-' || r, 'active', OZ, 80, null) returning id into Z;
    insert into public.academies (name, slug, status, owner_id, commission_pct, payout_country)
    values ('QA L2 B ' || r, 'qa-l2-b-' || r, 'active', OB, 80, 'CO') returning id into B;
    insert into public.academies (name, slug, status, owner_id, commission_pct, payout_country)
    values ('QA L2 C ' || r, 'qa-l2-c-' || r, 'active', TC, 80, 'MX') returning id into C;
    insert into public.academies (name, slug, status, owner_id, commission_pct, payout_country)
    values ('QA L2 D ' || r, 'qa-l2-d-' || r, 'active', TX, 80, 'MX') returning id into D;
    insert into public.academies (name, slug, status, owner_id, commission_pct, payout_country)
    values ('QA L2 E ' || r, 'qa-l2-e-' || r, 'active', TM, 80, 'MX') returning id into E;

    insert into public.tutor_profiles (profile_id, academy_id, approval_status, display_name, payout_country)
    values (TA, A,    'approved', 'QA L2 Tutor A',      'MX'),
           (TI, null, 'approved', 'QA L2 Tutor Indep',  'MX'),
           (TN, null, 'approved', 'QA L2 Tutor SinPais', null),
           (TC, null, 'approved', 'QA L2 Tutor CO dueño MX', 'CO'),
           (TX, null, 'approved', 'QA L2 Tutor sinpais dueño MX', null),
           (TM, null, 'approved', 'QA L2 Tutor MX dueño MX', 'MX');
    insert into public.user_roles (user_id, role)
    values (TA, 'tutor'), (TI, 'tutor'), (TN, 'tutor'), (TC, 'tutor'), (TX, 'tutor'), (TM, 'tutor')
    on conflict do nothing;
    -- `payout_country` lo pisa el trigger de zona horaria si la del perfil
    -- mapea a un país; se fija otra vez para que el caso no dependa de eso.
    update public.tutor_profiles set payout_country = 'MX' where profile_id in (TA, TI, TM);
    update public.tutor_profiles set payout_country = 'CO' where profile_id = TC;
    update public.tutor_profiles set payout_country = null where profile_id in (TN, TX);

    select b.bank_code into v_bank
      from public.payout_banks b
     where b.country = 'MX' and b.is_active
     order by b.bank_code limit 1;
    if v_bank is null then
      raise exception 'PREPARACION: no hay ningún banco activo de MX en payout_banks';
    end if;

    -- ═══ (p) pais_de_cobro_de ═════════════════════════════════════════════
    out := out || pg_temp.fila('p · pais_de_cobro_de: tutor MX, owner sin ficha → país de SU academia (A=MX, B=CO), alumno null',
      public.pais_de_cobro_de(TI) = 'MX' and public.pais_de_cobro_de(OW) = 'MX'
        and public.pais_de_cobro_de(OB) = 'CO'
        and public.pais_de_cobro_de(AL) is null and public.pais_de_cobro_de(TN) is null
        and not exists (select 1 from public.tutor_profiles tp where tp.profile_id in (OW, OB)),
      format('TI=%s OW=%s OB=%s AL=%s TN=%s', public.pais_de_cobro_de(TI), public.pais_de_cobro_de(OW),
             public.pais_de_cobro_de(OB), public.pais_de_cobro_de(AL), public.pais_de_cobro_de(TN)));
    out := out || pg_temp.fila('p · pais_de_cobro_en_conflicto: TC (CO/MX) y TX (null/MX) sí; TM (MX/MX), TI y OW no',
      public.pais_de_cobro_en_conflicto(TC) and public.pais_de_cobro_en_conflicto(TX)
        and not public.pais_de_cobro_en_conflicto(TM) and not public.pais_de_cobro_en_conflicto(TI)
        and not public.pais_de_cobro_en_conflicto(OW),
      format('TC=%s TX=%s TM=%s TI=%s OW=%s', public.pais_de_cobro_en_conflicto(TC),
             public.pais_de_cobro_en_conflicto(TX), public.pais_de_cobro_en_conflicto(TM),
             public.pais_de_cobro_en_conflicto(TI), public.pais_de_cobro_en_conflicto(OW)));

    -- ═══ (b) upsert_payout_account ════════════════════════════════════════
    begin
      -- b1 · línea base: el tutor independiente
      execute 'set local role authenticated';
      perform set_config('request.jwt.claims', json_build_object('sub', TI, 'role', 'authenticated')::text, true);
      perform set_config('request.jwt.claim.sub', TI::text, true);
      begin
        j := public.upsert_payout_account('Ana', 'Tutor', 'RFC', v_bank,
               'ABCD800101AB1', '012345678901234567', p_branch => '0001');
        t := 'OK';
      exception when others then t := sqlstate || ' ' || sqlerrm; end;

      -- b2 · el owner, mismos datos
      execute 'set local role authenticated';
      perform set_config('request.jwt.claims', json_build_object('sub', OW, 'role', 'authenticated')::text, true);
      perform set_config('request.jwt.claim.sub', OW::text, true);
      begin
        j2 := public.upsert_payout_account('Olga', 'Owner', 'RFC', v_bank,
                'WXYZ800101AB1', '765432109876543210', p_branch => '0001');
        t2 := 'OK';
      exception when others then t2 := sqlstate || ' ' || sqlerrm; end;
      execute 'reset role';

      select a.country into c1 from public.tutor_payout_accounts a where a.tutor_id = TI;
      select a.country into c2 from public.tutor_payout_accounts a where a.tutor_id = OW;
      out := out || pg_temp.fila('b1 · el tutor independiente guarda su cuenta (línea base)',
        t = 'OK' and j ->> 'country' = 'MX' and c1 = 'MX', format('%s ret=%s fila=%s', t, j ->> 'country', c1));
      out := out || pg_temp.fila('b2 · el owner SIN tutor_profiles guarda su cuenta con el país de la academia',
        t2 = 'OK' and j2 ->> 'country' = 'MX' and c2 = 'MX'
          and (j2 ->> 'last4') = '3210',
        format('%s ret=%s fila=%s last4=%s', t2, j2 ->> 'country', c2, j2 ->> 'last4'));

      -- b3 · el alumno: mismo error que antes
      execute 'set local role authenticated';
      perform set_config('request.jwt.claims', json_build_object('sub', AL, 'role', 'authenticated')::text, true);
      perform set_config('request.jwt.claim.sub', AL::text, true);
      begin
        perform public.upsert_payout_account('Al', 'Umno', 'RFC', v_bank, 'ABCD800101AB1', '012345678901234567', p_branch => '0001');
        t := 'PASÓ';
      exception when others then t := sqlstate || ' ' || sqlerrm; end;
      -- b4 · el tutor sin país: mismo error que antes
      execute 'set local role authenticated';
      perform set_config('request.jwt.claims', json_build_object('sub', TN, 'role', 'authenticated')::text, true);
      perform set_config('request.jwt.claim.sub', TN::text, true);
      begin
        perform public.upsert_payout_account('Te', 'Ene', 'RFC', v_bank, 'ABCD800101AB1', '012345678901234567', p_branch => '0001');
        t2 := 'PASÓ';
      exception when others then t2 := sqlstate || ' ' || sqlerrm; end;
      execute 'reset role';
      out := out || pg_temp.fila('b3 · el alumno sigue sin poder: 42501 «solo un tutor puede registrar datos de cobro»',
        t = '42501 solo un tutor puede registrar datos de cobro', t);
      out := out || pg_temp.fila('b4 · el tutor sin país sigue recibiendo «declara primero en qué país cobras»',
        t2 = '23514 declara primero en qué país cobras', t2);

      -- b5 · el owner de una academia sin payout_country
      execute 'set local role authenticated';
      perform set_config('request.jwt.claims', json_build_object('sub', OZ, 'role', 'authenticated')::text, true);
      perform set_config('request.jwt.claim.sub', OZ::text, true);
      begin
        perform public.upsert_payout_account('Oz', 'Zeta', 'RFC', v_bank, 'ABCD800101AB1', '012345678901234567', p_branch => '0001');
        t := 'PASÓ';
      exception when others then t := sqlstate || ' ' || sqlerrm; end;
      execute 'reset role';
      out := out || pg_temp.fila('b5 · owner de academia sin país: 23514 con su mensaje (no «declara primero»)',
        t like '23514 tu academia todavía no tiene país de cobro%', t);

      -- b6 · tutor y administrador a la vez
      execute 'set local role authenticated';
      perform set_config('request.jwt.claims', json_build_object('sub', TC, 'role', 'authenticated')::text, true);
      perform set_config('request.jwt.claim.sub', TC::text, true);
      begin
        perform public.upsert_payout_account('Te', 'Ce', 'RFC', v_bank, 'ABCD800101AB1', '012345678901234567', p_branch => '0001');
        t := 'PASÓ';
      exception when others then t := sqlstate || ' ' || sqlerrm; end;
      execute 'set local role authenticated';
      perform set_config('request.jwt.claims', json_build_object('sub', TX, 'role', 'authenticated')::text, true);
      perform set_config('request.jwt.claim.sub', TX::text, true);
      begin
        perform public.upsert_payout_account('Te', 'Equis', 'RFC', v_bank, 'ABCD800101AB1', '012345678901234567', p_branch => '0001');
        t2 := 'PASÓ';
      exception when others then t2 := sqlstate || ' ' || sqlerrm; end;
      execute 'set local role authenticated';
      perform set_config('request.jwt.claims', json_build_object('sub', TM, 'role', 'authenticated')::text, true);
      perform set_config('request.jwt.claim.sub', TM::text, true);
      begin
        j := public.upsert_payout_account('Te', 'Eme', 'RFC', v_bank, 'MNOP800101AB1', '112233445566778899', p_branch => '0001');
        t3 := 'OK';
      exception when others then t3 := sqlstate || ' ' || sqlerrm; end;
      execute 'reset role';
      select count(*) into n from public.tutor_payout_accounts a where a.tutor_id in (TC, TX);
      select a.country into c3 from public.tutor_payout_accounts a where a.tutor_id = TM;
      out := out || pg_temp.fila('b6 · tutor CO dueño de academia MX: 23514 «cobras como tutor en CO y tu academia cobra en MX…», sin fila',
        t like '23514 cobras como tutor en CO y tu academia cobra en MX%' and n = 0, format('%s filas=%s', t, n));
      out := out || pg_temp.fila('b6 · tutor SIN país dueño de academia MX: el mismo veto, no «declara primero»',
        t2 like '23514 cobras como tutor en un país sin declarar y tu academia cobra en MX%', t2);
      out := out || pg_temp.fila('b6 · tutor MX dueño de academia MX: guarda con MX',
        t3 = 'OK' and j ->> 'country' = 'MX' and c3 = 'MX', format('%s ret=%s fila=%s', t3, j ->> 'country', c3));

      -- ═══ (m) upsert_manual_destination ════════════════════════════════
      execute 'set local role authenticated';
      perform set_config('request.jwt.claims', json_build_object('sub', OW, 'role', 'authenticated')::text, true);
      perform set_config('request.jwt.claim.sub', OW::text, true);
      begin
        perform public.upsert_manual_destination('zelle', 'Olga Owner', 'olga@example.com');
        t := 'PASÓ';
      exception when others then t := sqlstate || ' ' || sqlerrm; end;
      execute 'set local role authenticated';
      perform set_config('request.jwt.claims', json_build_object('sub', TI, 'role', 'authenticated')::text, true);
      perform set_config('request.jwt.claim.sub', TI::text, true);
      begin
        perform public.upsert_manual_destination('zelle', 'Ana Tutor', 'ana@example.com');
        t2 := 'PASÓ';
      exception when others then t2 := sqlstate || ' ' || sqlerrm; end;
      execute 'reset role';
      out := out || pg_temp.fila('m · destino manual: owner y tutor de MX caen en el guard del PAÍS, no en el de rol',
        t = t2 and t like '23514 en tu país te pagamos%', format('owner=%s | tutor=%s', t, t2));

      -- ═══ (y) PayPal + preferencia ═════════════════════════════════════
      perform public.conectar_cuenta_paypal(OW, 'QAPAYER' || upper(r), 'ow-' || r || dom, 'Olga Owner');
      execute 'set local role authenticated';
      perform set_config('request.jwt.claims', json_build_object('sub', OW, 'role', 'authenticated')::text, true);
      perform set_config('request.jwt.claim.sub', OW::text, true);
      begin
        insert into public.tutor_payout_preferences (tutor_id, method) values (OW, 'paypal');
        t := 'OK';
      exception when others then t := sqlstate || ' ' || sqlerrm; end;
      execute 'reset role';
      j := public.datos_de_cobro_del_tutor(OW);
      out := out || pg_temp.fila('y · owner: PayPal conectado + preferencia por RLS; el ruteo ve banco y paypal',
        t = 'OK' and (j ->> 'banco')::boolean and (j -> 'canales') ? 'paypal'
          and j ->> 'metodo_preferido' = 'paypal',
        format('pref=%s datos=%s', t, j));

      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        execute 'reset role';
        out := out || pg_temp.fila('b/m/y · bloque', false, sqlstate || ' ' || sqlerrm);
      end if;
    end;

    -- ═══ (o) build_payout_for_academy + (l) academia_ordenes_de_pago ══════
    begin
      insert into public.availability_rules (tutor_id, weekday, start_time, end_time)
      select TA, gs.dia, '00:00', '23:59' from generate_series(0, 6) gs(dia);
      insert into public.products (tutor_id, academy_id, title, pricing_model, price_amount, currency,
                                   session_duration_min, status, visibility)
      values (TA, A, 'QA L2 oferta ' || r, 'per_session', 2000, 'USD', 60, 'active', 'public')
      returning id into PA;
      select g.slot_start into slot
        from public.get_available_slots(PA, current_date, current_date + 30) g limit 1;
      if slot is null then
        raise exception 'PREPARACION: get_available_slots no da huecos para el tutor de A';
      end if;

      bk := public.create_booking_line(AL, PA, array[slot]);
      perform public.confirm_payment(bk, true);
      update public.bookings set status = 'completed', completed_at = now() - interval '30 days' where id = bk;

      v_po := public.build_payout_for_tutor(TA, 7);
      out := out || pg_temp.fila('o · build_payout_for_tutor del tutor de la academia NO genera orden',
        v_po is null, coalesce(v_po::text, 'null'));

      v_po := public.build_payout_for_academy(A, 7);
      select po2.tutor_id, po2.academy_id, po2.amount, po2.currency, po2.payee_country, po2.status
        into po from public.payouts po2 where po2.id = v_po;
      select count(*) into n from public.payout_items pi where pi.payout_id = v_po;
      out := out || pg_temp.fila('o · build_payout_for_academy: beneficiario = owner sin ficha, país de la academia',
        v_po is not null and po.tutor_id = OW and po.academy_id = A and po.payee_country = 'MX'
          and po.amount = 1600 and n = 1,
        format('payout=%s owner=%s academy=%s pais=%s amount=%s %s items=%s estado=%s',
               v_po, po.tutor_id = OW, po.academy_id = A, po.payee_country, po.amount,
               po.currency, n, po.status));

      -- (l) lo lee el owner…
      perform public.conectar_cuenta_paypal(OW, 'QAPAYER' || upper(r), 'ow-' || r || dom, 'Olga Owner');
      execute 'set local role authenticated';
      perform set_config('request.jwt.claims', json_build_object('sub', OW, 'role', 'authenticated')::text, true);
      perform set_config('request.jwt.claim.sub', OW::text, true);
      begin
        j := public.academia_ordenes_de_pago(A);
        t := 'OK';
      exception when others then t := sqlstate || ' ' || sqlerrm; end;
      -- …no el de otra academia…
      execute 'set local role authenticated';
      perform set_config('request.jwt.claims', json_build_object('sub', OB, 'role', 'authenticated')::text, true);
      perform set_config('request.jwt.claim.sub', OB::text, true);
      begin
        perform public.academia_ordenes_de_pago(A);
        t2 := 'PASÓ';
      exception when others then t2 := sqlstate; end;
      -- …ni el tutor de la propia academia…
      execute 'set local role authenticated';
      perform set_config('request.jwt.claims', json_build_object('sub', TA, 'role', 'authenticated')::text, true);
      perform set_config('request.jwt.claim.sub', TA::text, true);
      begin
        perform public.academia_ordenes_de_pago(A);
        t3 := 'PASÓ';
      exception when others then t3 := sqlstate || ' ' || sqlerrm; end;
      -- …ni el alumno…
      execute 'set local role authenticated';
      perform set_config('request.jwt.claims', json_build_object('sub', AL, 'role', 'authenticated')::text, true);
      perform set_config('request.jwt.claim.sub', AL::text, true);
      begin
        perform public.academia_ordenes_de_pago(A);
        t4 := 'PASÓ';
      exception when others then t4 := sqlstate || ' ' || sqlerrm; end;
      -- …ni anon: este lo para el GRANT, antes de llegar a la puerta.
      execute 'set local role anon';
      perform set_config('request.jwt.claims', '{"role":"anon"}', true);
      perform set_config('request.jwt.claim.sub', '', true);
      begin
        perform public.academia_ordenes_de_pago(A);
        c1 := 'PASÓ';
      exception when others then c1 := sqlstate || ' ' || sqlerrm; end;
      execute 'reset role';

      ok := t = 'OK'
        and j ->> 'pais_de_cobro' = 'MX'
        and jsonb_array_length(j -> 'ordenes') = 1
        and j -> 'ordenes' -> 0 ->> 'id' = v_po::text
        and (j -> 'ordenes' -> 0 ->> 'abierta')::boolean
        and (j -> 'ordenes' -> 0 ->> 'reservas')::int = 1
        and (j -> 'cuentas' ->> 'paypal')::boolean
        and not (j -> 'cuentas') ? 'banco_stripe'
        and (j -> 'cuentas') ? 'pais_cuenta'
        and not (j -> 'cuentas' ->> 'pais_en_conflicto')::boolean
        and not (j -> 'ordenes' -> 0) ? 'provider_metadata';
      out := out || pg_temp.fila('l · academia_ordenes_de_pago: el owner ve su orden abierta y sus cuentas, sin banco_stripe',
        ok, format('%s %s', t, left(coalesce(j::text, ''), 400)));
      out := out || pg_temp.fila('l · academia_ordenes_de_pago: owner de B, tutor de A y alumno → 42501 de la puerta',
        t2 = '42501'
          and t3 = '42501 no tienes acceso a esta academia'
          and t4 = '42501 no tienes acceso a esta academia',
        format('B=%s TA=%s AL=%s', t2, t3, t4));
      out := out || pg_temp.fila('l · academia_ordenes_de_pago: anon → 42501 del GRANT, no de la puerta',
        c1 like '42501 permission denied for function%'
          and not has_function_privilege('anon', 'public.academia_ordenes_de_pago(uuid)', 'execute'),
        c1);

      raise exception 'ROLLBACK_OK';
    exception when others then
      if sqlerrm <> 'ROLLBACK_OK' then
        execute 'reset role';
        out := out || pg_temp.fila('o/l · bloque', false, sqlstate || ' ' || sqlerrm);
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
