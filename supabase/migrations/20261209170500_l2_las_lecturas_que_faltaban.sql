-- ============================================================================
-- L2 · Las lecturas que pidieron las pantallas del portal
-- (docs/PLAN-CIERRE-ACADEMIAS.md §3 «Lote 2»)
--
-- 1. academia_ofertas    + image_path, auto_accept_bookings (miniatura y la
--                          píldora «Automática / Aceptación manual», como /tutor/products).
-- 2. academia_peticiones + decision_reason (la academia ve el motivo que escribió).
-- 3. academia_reservas   + reassigned_from (píldora «Reasignada») y el filtro
--                          'id' (el detalle ya no lee 500 filas ni da 404 más allá del tope).
-- 4. academia_reserva_sesiones (nueva): las sesiones de UNA reserva con su
--    reagenda pendiente, para montar <Reagendar soy="tutor"> en el detalle.
-- 5. academia_que_lee (nueva): el aviso RA-19 para los DOS participantes de un
--    hilo, con el mismo alcance que academia_conversaciones (170100). La vía
--    del navegador por tutor_profiles no ve al tutor suspended o en revisión,
--    y entonces el alumno no veía el aviso mientras la academia sí leía.
--
-- 1-3 cambian el tipo de retorno → drop + create y se reponen comment, revoke
-- y grant (regla 12). Versiones vivas: 20261209160000 (ninguna se redefinió
-- después). Ningún cron las llama.
-- ============================================================================

drop function if exists public.academia_ofertas(uuid);
create or replace function public.academia_ofertas(p_academy uuid)
returns table (
  id uuid, title text, tutor_id uuid, tutor_name text, price_amount bigint,
  currency text, pricing_model public.pricing_model, session_duration_min integer,
  package_num_sessions integer, status public.product_status, visibility text,
  assignment_mode text, reservas bigint, created_at timestamptz, updated_at timestamptz,
  image_path text, auto_accept_bookings boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform public.academia_puerta(p_academy);

  return query
  select pr.id, pr.title, pr.tutor_id,
         coalesce(nullif(btrim(tp.display_name), ''), p.full_name),
         pr.price_amount::bigint, pr.currency::text, pr.pricing_model,
         pr.session_duration_min::integer, pr.package_num_sessions::integer,
         pr.status, pr.visibility, pr.assignment_mode,
         (select count(*) from public.bookings b where b.product_id = pr.id),
         pr.created_at, pr.updated_at, pr.image_path, pr.auto_accept_bookings
    from public.products pr
    left join public.tutor_profiles tp on tp.profile_id = pr.tutor_id
    left join public.profiles p on p.id = pr.tutor_id
   where pr.academy_id = p_academy
     and pr.group_template_id is null
   order by case pr.status when 'active' then 0 when 'draft' then 1
                           when 'paused' then 2 else 3 end,
            pr.created_at desc;
end;
$$;

drop function if exists public.academia_peticiones(uuid);
create or replace function public.academia_peticiones(p_academy uuid)
returns table (
  id uuid, tutor_id uuid, tutor_name text, date date, start_time time,
  end_time time, reason text, status text, decided_by uuid,
  decided_at timestamptz, created_at timestamptz, decision_reason text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform public.academia_puerta(p_academy);

  return query
  select r.id, r.tutor_id,
         coalesce(nullif(btrim(tp.display_name), ''), p.full_name),
         r.date, r.start_time, r.end_time, r.reason, r.status,
         r.decided_by, r.decided_at, r.created_at, r.decision_reason
    from public.availability_requests r
    left join public.tutor_profiles tp on tp.profile_id = r.tutor_id
    left join public.profiles p on p.id = r.tutor_id
   where r.academy_id = p_academy
   order by case r.status when 'pending' then 0 else 1 end,
            r.date, r.created_at;
end;
$$;

drop function if exists public.academia_reservas(uuid, jsonb);
create or replace function public.academia_reservas(p_academy uuid, p_filtros jsonb default '{}'::jsonb)
returns table (
  id uuid, booking_ref text, product_id uuid, product_title text,
  tutor_id uuid, tutor_name text, student_id uuid, student_name text,
  status public.booking_status, pricing_model public.pricing_model,
  num_sessions integer, total_amount bigint, currency text,
  needs_reassignment boolean, mandatory boolean,
  proxima_sesion timestamptz, ultima_sesion timestamptz,
  created_at timestamptz, cancelled_at timestamptz, reassigned_from uuid
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  f         jsonb := coalesce(p_filtros, '{}'::jsonb);
  v_tutor   uuid  := nullif(f->>'tutor', '')::uuid;
  v_oferta  uuid  := nullif(f->>'oferta', '')::uuid;
  v_alumno  uuid  := nullif(f->>'alumno', '')::uuid;
  v_estado  text  := nullif(f->>'estado', '');
  v_desde   date  := nullif(f->>'desde', '')::date;
  v_hasta   date  := nullif(f->>'hasta', '')::date;
  v_sin     boolean := coalesce((f->>'sin_tutor')::boolean, false);
  v_id      uuid  := nullif(f->>'id', '')::uuid;
begin
  perform public.academia_puerta(p_academy);

  return query
  select b.id, b.booking_ref, b.product_id, pr.title,
         b.tutor_id, coalesce(nullif(btrim(tp.display_name), ''), pt.full_name),
         b.student_id, ps.full_name,
         b.status, b.pricing_model,
         b.num_sessions::integer, b.total_amount::bigint, b.currency::text,
         b.needs_reassignment, b.mandatory,
         (select min(s.start_at) from public.sessions s
           where s.booking_id = b.id and s.status = 'scheduled' and s.start_at > now()),
         (select max(s.start_at) from public.sessions s where s.booking_id = b.id),
         b.created_at, b.cancelled_at, b.reassigned_from
    from public.bookings b
    join public.products pr on pr.id = b.product_id
    left join public.tutor_profiles tp on tp.profile_id = b.tutor_id
    left join public.profiles pt on pt.id = b.tutor_id
    left join public.profiles ps on ps.id = b.student_id
   where b.academy_id = p_academy
     and (v_id     is null or b.id         = v_id)
     and (v_tutor  is null or b.tutor_id   = v_tutor)
     and (v_oferta is null or b.product_id = v_oferta)
     and (v_alumno is null or b.student_id = v_alumno)
     and (v_estado is null or b.status::text = v_estado)
     and (not v_sin or b.needs_reassignment)
     and (v_desde is null and v_hasta is null
          or exists (select 1 from public.sessions s
                      where s.booking_id = b.id
                        and (v_desde is null or s.start_at >= v_desde::timestamp at time zone 'utc')
                        and (v_hasta is null or s.start_at <  (v_hasta + 1)::timestamp at time zone 'utc')))
   order by b.needs_reassignment desc, b.created_at desc
   limit 500;
end;
$$;

comment on function public.academia_ofertas(uuid) is
  'A3 · §5 Ofertas · las ofertas de la academia con sus tres ajustes (RA-23). Sin las clases grupales nacidas (group_template_id is null).';

comment on function public.academia_peticiones(uuid) is
  'A3 · RA-14 · bandeja de availability_requests de la academia, las pendientes primero, con el nombre del tutor. Se resuelven con academia_resolver_peticion (Lote 2).';

comment on function public.academia_reservas(uuid, jsonb) is
  'A3 · §5 Reservas · reservas de las ofertas de la academia (bookings.academy_id). p_filtros jsonb: tutor, estado, oferta, alumno, desde/hasta (date UTC, por sesión) y sin_tutor. Las «Sin tutor» (RA-17) primero. Tope de 500 filas.';


-- ── 4 · academia_reserva_sesiones ───────────────────────────────────────────
create or replace function public.academia_reserva_sesiones(p_academy uuid, p_booking uuid)
returns table (
  id uuid, start_at timestamptz, end_at timestamptz, status public.session_status,
  session_ref text, reagenda_id uuid, reagenda_new_start_at timestamptz,
  reagenda_proposed_by text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform public.academia_puerta(p_academy);

  if not exists (select 1 from public.bookings b
                  where b.id = p_booking and b.academy_id = p_academy) then
    raise exception 'esa reserva no es de esta academia' using errcode = '42501';
  end if;

  return query
  select s.id, s.start_at, s.end_at, s.status, s.session_ref,
         r.id, r.new_start_at, r.proposed_by
    from public.sessions s
    left join public.session_reschedules r
           on r.session_id = s.id and r.status = 'pending'
   where s.booking_id = p_booking
   order by s.start_at;
end;
$$;

comment on function public.academia_reserva_sesiones(uuid, uuid) is
  'Portal de la academia (L2) · las sesiones de una reserva de la academia, con su reagenda pendiente (una como mucho por sesión), para que el owner reagende como parte tutor (proponer_reagenda/responder_reagenda, 170200). 42501 si la reserva no es de esa academia.';

-- ── 5 · academia_que_lee ────────────────────────────────────────────────────
create or replace function public.academia_que_lee(p_conversation uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select a.name
    from public.conversations c
    join public.tutor_profiles tp on tp.profile_id = c.tutor_id
    join public.academies a on a.id = tp.academy_id
   where c.id = p_conversation
     and (select auth.uid()) in (c.student_id, c.tutor_id)
     and a.status <> 'suspended'
     and a.owner_id is not null;
$$;

comment on function public.academia_que_lee(uuid) is
  'RA-19 · el nombre de la academia que puede leer este hilo, o null. Solo responde a un PARTICIPANTE (alumno o tutor del hilo). Mismo alcance que academia_conversaciones (el TUTOR del hilo es de la academia, sin mirar approval_status) y solo si la academia tiene owner y no está suspendida, que es cuando academia_puerta deja leer.';

revoke execute on function public.academia_ofertas(uuid)                   from public, anon;
revoke execute on function public.academia_peticiones(uuid)                from public, anon;
revoke execute on function public.academia_reservas(uuid, jsonb)           from public, anon;
revoke execute on function public.academia_reserva_sesiones(uuid, uuid)    from public, anon;
revoke execute on function public.academia_que_lee(uuid)                   from public, anon;
grant execute on function public.academia_ofertas(uuid)                    to authenticated;
grant execute on function public.academia_peticiones(uuid)                 to authenticated;
grant execute on function public.academia_reservas(uuid, jsonb)            to authenticated;
grant execute on function public.academia_reserva_sesiones(uuid, uuid)     to authenticated;
grant execute on function public.academia_que_lee(uuid)                    to authenticated;
