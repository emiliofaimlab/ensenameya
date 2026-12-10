-- QA · 20261210130000 · el tutor ve el nombre del alumno de una clase asignada
-- aún sin pagar, y NO el de un `pending_payment` normal (retención de carrito).
-- Necesita los seeds dev-academia-qa.sql + dev-academia-qa-demo.sql. Todo se
-- deshace: termina en ROLLBACK_OK.
--   npx supabase db query --linked -f scripts/qa/academias-tutor-ve-asignado.sql
create temp table if not exists qa_res (caso text, detalle text, res text);
truncate qa_res;

do $$
declare
  T1  constant uuid := 'ac7a0000-0000-4000-8000-000000000002';
  BRU constant uuid := 'ac7a0000-0000-4000-8000-000000000012';
  ELI constant uuid := 'ac7a0000-0000-4000-8000-000000000015';
  ALG constant uuid := 'ac7a0001-0000-4000-8000-000000000001';
  n int; s timestamptz; r text[] := '{}';
begin
 begin
  -- T1 · la asignada de Bruno existe y está sin pagar
  select count(*) into n from public.bookings
   where student_id = BRU and tutor_id = T1 and mandatory and status = 'pending_payment';
  r := r || array['T1', 'Bruno tiene una asignada pending_payment con Tomás', case when n > 0 then 'PASS' else 'N/A (corre el seed de la demo)' end];

  -- T2 · Tomás ve su nombre
  perform set_config('request.jwt.claims', json_build_object('sub', T1, 'role', 'authenticated')::text, true);
  select count(*) into n from public.tutor_students(BRU) x where x.full_name is not null;
  r := r || array['T2', 'tutor_students(Bruno) como Tomás → 1 fila con nombre', case when n = 1 then 'PASS' else 'FAIL ' || n end];

  -- T3 · un pending_payment normal (carrito) sigue anónimo
  perform set_config('request.jwt.claims', json_build_object('sub', ELI, 'role', 'authenticated')::text, true);
  select g.slot_start into s from public.get_available_slots(ALG, current_date + 3, current_date + 20) g order by 1 desc limit 1;
  perform public.create_booking_line(ELI, ALG, array[s]);
  perform set_config('request.jwt.claims', json_build_object('sub', T1, 'role', 'authenticated')::text, true);
  select count(*) into n from public.tutor_students(ELI);
  r := r || array['T3', 'pending_payment NO asignado de Elisa → 0 filas', case when n = 0 then 'PASS' else 'FAIL ' || n end];

  -- T4 · otro tutor no ve a Bruno por esta vía
  perform set_config('request.jwt.claims', json_build_object('sub', 'ac7a0000-0000-4000-8000-000000000003', 'role', 'authenticated')::text, true);
  select count(*) into n from public.tutor_students(BRU);
  r := r || array['T4', 'tutor_students(Bruno) como Tatiana → 0 filas', case when n = 0 then 'PASS' else 'FAIL ' || n end];

  perform set_config('request.jwt.claims', '', true);
  raise exception 'ROLLBACK_OK';
 exception when others then
  -- el bloque deshace todo, también qa_res; la variable r sobrevive
  if sqlerrm <> 'ROLLBACK_OK' then
    r := r || array['ERROR', sqlerrm, 'FAIL'];
  end if;
 end;
  for i in 1 .. coalesce(array_length(r, 1), 0) / 3 loop
    insert into qa_res values (r[3*i-2], r[3*i-1], r[3*i]);
  end loop;
end $$;

select * from qa_res order by caso;
