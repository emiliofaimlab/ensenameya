-- ============================================================================
-- Enséñame Ya — datos de DEMO para «Academia QA» (dev, 10-dic-2026)
--
-- Va DESPUÉS de `dev-academia-qa.sql` (las cuentas). Es el escenario de
-- `docs/Guion-Presentacion-Academias.pdf`: sin esto el portal sale todo a cero.
--
--   npx supabase db query --linked -f supabase/seed/dev-academia-qa-demo.sql
--
-- Crea, por las MISMAS RPC que la app (con la sesión de cada persona):
--   · la oferta «Refuerzo de álgebra · horario asignado» (la asigna la academia)
--     y el horario de Bruno: lunes y miércoles a las 10:00, 4 semanas;
--   · 3 reservas pagadas FUTURAS: Ana (Álgebra), Carla (Inglés, solo alumnos)
--     y Fausto (Álgebra, llega por el marketplace);
--   · 1 reserva de Diego cancelada por él ANTES de pagar.
--
-- ⚠️ A propósito, NADA en el pasado: una sesión completada y pagada entraría en
-- el ciclo de payouts. Y nada pagado se cancela: no se encola ningún reembolso.
-- Los correos que encola (a buzones qa+… que no existen) se marcan `failed`.
-- Idempotente: si la oferta asignada ya existe, no hace nada.
-- ============================================================================

do $$
declare
  OW  constant uuid := 'ac7a0000-0000-4000-8000-000000000001';
  T1  constant uuid := 'ac7a0000-0000-4000-8000-000000000002';
  ANA constant uuid := 'ac7a0000-0000-4000-8000-000000000011';
  BRU constant uuid := 'ac7a0000-0000-4000-8000-000000000012';
  CAR constant uuid := 'ac7a0000-0000-4000-8000-000000000013';
  DIE constant uuid := 'ac7a0000-0000-4000-8000-000000000014';
  FAU constant uuid := 'ac7a0000-0000-4000-8000-000000000021';
  ALG constant uuid := 'ac7a0001-0000-4000-8000-000000000001';
  ING constant uuid := 'ac7a0001-0000-4000-8000-000000000002';
  A uuid; P uuid; b uuid; j jsonb; lunes date;
  s timestamptz[];
begin
  select id into A from public.academies where slug = 'academia-qa';
  if A is null then raise exception 'Primero: supabase/seed/dev-academia-qa.sql'; end if;
  if exists (select 1 from public.products where academy_id = A and assignment_mode = 'assigned') then
    raise notice 'La demo ya estaba sembrada: nada que hacer.';
    return;
  end if;

  -- ── la oferta asignada, como el owner ───────────────────────────────────
  perform set_config('request.jwt.claims', json_build_object('sub', OW, 'role', 'authenticated')::text, true);
  P := public.academia_guardar_oferta(A, jsonb_build_object(
    'tutor_id', T1,
    'title', 'Refuerzo de álgebra · horario asignado',
    'description', 'Clases de refuerzo que la academia asigna a sus alumnos con día y hora fijos.',
    'outcome', 'llegar al examen con los temas al día',
    'categorias', (select jsonb_agg(id) from public.categories where slug = 'matematicas'),
    'pricing_model', 'per_session', 'price_amount', 1500, 'currency', 'USD',
    'session_duration_min', 60, 'level', 'intermedio',
    'visibility', 'private', 'assignment_mode', 'assigned', 'auto_accept_bookings', true));
  perform public.academia_estado_oferta(A, P, 'active');

  -- lunes y miércoles a las 10:00 (hora del tutor), desde el lunes que viene
  lunes := current_date + ((8 - extract(isodow from current_date)::int) % 7 + 7) % 7;
  if lunes <= current_date + 2 then lunes := lunes + 7; end if;
  j := public.academia_asignar_horario(A, jsonb_build_object(
    'alumno', BRU, 'producto', P, 'dias', jsonb_build_array(1, 3),
    'hora', '10:00', 'desde', lunes, 'hasta', lunes + 25));
  if not coalesce((j->>'creada')::boolean, false) then
    raise exception 'La asignación no se creó: %', j;
  end if;

  -- ── reservas pagadas, cada una con la sesión de su alumno ───────────────
  perform set_config('request.jwt.claims', json_build_object('sub', ANA, 'role', 'authenticated')::text, true);
  select array_agg(g.slot_start order by g.slot_start) into s
    from public.get_available_slots(ALG, current_date + 3, current_date + 20) g;
  b := public.create_booking_line(ANA, ALG, array[s[3]]);
  perform public.confirm_payment(b, true);

  perform set_config('request.jwt.claims', json_build_object('sub', FAU, 'role', 'authenticated')::text, true);
  b := public.create_booking_line(FAU, ALG, array[s[9]]);
  perform public.confirm_payment(b, true);

  perform set_config('request.jwt.claims', json_build_object('sub', CAR, 'role', 'authenticated')::text, true);
  select array_agg(g.slot_start order by g.slot_start) into s
    from public.get_available_slots(ING, current_date + 3, current_date + 20) g;
  b := public.create_booking_line(CAR, ING, array[s[2]]);
  perform public.confirm_payment(b, true);

  -- ── Diego reserva y cancela antes de pagar (sin reembolso) ──────────────
  perform set_config('request.jwt.claims', json_build_object('sub', DIE, 'role', 'authenticated')::text, true);
  b := public.create_booking_line(DIE, ING, array[s[5]]);
  perform public.cancel_booking(b, 'Me cambiaron el horario del colegio');

  perform set_config('request.jwt.claims', '', true);
end $$;

update public.notifications n set status = 'failed'
 where n.status = 'pending'
   and n.recipient_id in (select id from auth.users where email like 'qa+academia-%@faimlab.com');

select b.status::text as estado, p.title, pr.full_name as alumno, s.start_at, pay.status::text as pago, b.cancelled_by
  from public.bookings b
  join public.products p on p.id = b.product_id
  join public.profiles pr on pr.id = b.student_id
  left join lateral (select min(start_at) start_at from public.sessions where booking_id = b.id) s on true
  left join public.payments pay on pay.booking_id = b.id
 where p.academy_id = (select id from public.academies where slug = 'academia-qa')
 order by s.start_at;
