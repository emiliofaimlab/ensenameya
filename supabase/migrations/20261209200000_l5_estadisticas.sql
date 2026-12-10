-- L5 · A5 · Estadísticas de academia (REQUERIMIENTOS §8 + asistencia de §5).
--
-- 1. `bookings.cancelled_by`: quién canceló. Hay ~70 sitios que hacen
--    `set status = 'cancelled'`; en vez de tocarlos todos, un trigger lo deduce
--    de `auth.uid()` (que dentro de una RPC security definer sigue siendo quien
--    llama). Sin sesión = un job (`sistema`). El histórico queda null = «sin dato».
-- 2. `academia_estadisticas(p_academy, p_desde, p_hasta, p_tutor)`: lo lee el
--    portal y el admin de EY; pasa por `academia_puerta` como el resto.
-- 3. `admin_comparativa_academias(p_desde, p_hasta)`: solo admin.

-- ── 1. cancelled_by ───────────────────────────────────────────────────────────
alter table public.bookings
  add column cancelled_by text
    check (cancelled_by in ('alumno', 'tutor', 'academia', 'admin', 'sistema'));

comment on column public.bookings.cancelled_by is
  'L5 · quién canceló: alumno, tutor, academia (su owner), admin o sistema (job sin sesión). Lo pone el trigger bookings_quien_cancela; null en lo anterior al 9-dic-2026 = «sin dato».';

create or replace function public.bookings_quien_cancela()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if new.status in ('cancelled', 'refunded')
     and old.status not in ('cancelled', 'refunded', 'completed')
     and new.cancelled_by is null then
    new.cancelled_by := case
      when v_uid is null then 'sistema'
      when v_uid = new.student_id then 'alumno'
      when v_uid = new.tutor_id then 'tutor'
      when new.academy_id is not null and exists (
             select 1 from public.academies a
              where a.id = new.academy_id and a.owner_id = v_uid) then 'academia'
      when public.has_role('admin') then 'admin'
      else 'sistema'
    end;
  end if;
  return new;
end;
$$;

revoke execute on function public.bookings_quien_cancela() from public, anon, authenticated;

create trigger bookings_quien_cancela
  before update of status on public.bookings
  for each row execute function public.bookings_quien_cancela();

-- ── 2. academia_estadisticas ─────────────────────────────────────────────────
create or replace function public.academia_estadisticas(
  p_academy uuid,
  p_desde date default null,
  p_hasta date default null,
  p_tutor uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_hasta_d date := coalesce(p_hasta, (now() at time zone 'utc')::date);
  v_desde_d date := coalesce(p_desde, v_hasta_d - 29);
  v_desde timestamptz := v_desde_d::timestamp at time zone 'utc';
  v_hasta timestamptz := (v_hasta_d + 1)::timestamp at time zone 'utc';
begin
  perform public.academia_puerta(p_academy);
  if v_desde_d > v_hasta_d then
    raise exception 'el periodo empieza después de terminar' using errcode = '22023';
  end if;

  return jsonb_build_object(
    'desde', v_desde_d,
    'hasta', v_hasta_d,
    'tutor', p_tutor,

    -- Ingresos por moneda y por `paid_at`, mismas cuentas que `academia_ingresos`:
    -- bruto SIN el 5 % del alumno, comisión de EY y neto (lo que entra en la orden).
    'ingresos', coalesce((
      select jsonb_agg(jsonb_build_object(
               'moneda', x.moneda, 'pagos', x.pagos, 'bruto', x.bruto,
               'comision_ey', x.comision_ey, 'neto', x.neto, 'reembolsado', x.reembolsado)
             order by x.moneda)
        from (
          select pa.currency::text as moneda,
                 count(*) as pagos,
                 sum(pa.gross_amount - pa.service_fee_amount) as bruto,
                 sum(pa.platform_fee_amount) as comision_ey,
                 coalesce(sum(public.parte_del_tutor(pa.tutor_net_amount, pa.gross_amount, pa.refunded_amount))
                          filter (where pa.status = 'paid'
                                     or (pa.status = 'partially_refunded' and b.pricing_model = 'group')), 0) as neto,
                 sum(pa.refunded_amount) as reembolsado
            from public.payments pa
            join public.bookings b on b.id = pa.booking_id
           where b.academy_id = p_academy
             and (p_tutor is null or b.tutor_id = p_tutor)
             and pa.status in ('paid', 'partially_refunded', 'refunded')
             and pa.paid_at >= v_desde and pa.paid_at < v_hasta
           group by pa.currency
        ) x), '[]'::jsonb),

    -- Reservas creadas en el periodo, por estado.
    'reservas', coalesce((
      select jsonb_object_agg(x.status, x.n)
        from (select b.status::text as status, count(*) as n
                from public.bookings b
               where b.academy_id = p_academy
                 and (p_tutor is null or b.tutor_id = p_tutor)
                 and b.created_at >= v_desde and b.created_at < v_hasta
               group by b.status) x), '{}'::jsonb),

    -- Reservas canceladas en el periodo, por quién. Null = anterior a L5.
    'cancelaciones', coalesce((
      select jsonb_object_agg(x.quien, x.n)
        from (select coalesce(b.cancelled_by, 'sin_dato') as quien, count(*) as n
                from public.bookings b
               where b.academy_id = p_academy
                 and (p_tutor is null or b.tutor_id = p_tutor)
                 and b.status in ('cancelled', 'refunded')
                 and b.cancelled_at >= v_desde and b.cancelled_at < v_hasta
               group by 1) x), '{}'::jsonb),

    -- Sesiones que tocaban en el periodo (por `start_at`).
    'sesiones', (
      select jsonb_build_object(
               'completadas', count(*) filter (where s.status = 'completed'),
               'ausencias',   count(*) filter (where s.status = 'no_show'),
               'canceladas',  count(*) filter (where s.status = 'cancelled'),
               'pendientes',  count(*) filter (where s.status in ('scheduled', 'in_progress')))
        from public.sessions s
        join public.bookings b on b.id = s.booking_id
       where b.academy_id = p_academy
         and (p_tutor is null or s.tutor_id = p_tutor)
         and s.start_at >= v_desde and s.start_at < v_hasta),

    -- Alumnos con alguna sesión en el periodo: de la lista (fila en
    -- academy_members, en cualquier estado) o llegados por el marketplace.
    'alumnos', (
      select jsonb_build_object(
               'total',       count(*),
               'de_la_lista', count(*) filter (where x.de_la_lista),
               'marketplace', count(*) filter (where not x.de_la_lista))
        from (select distinct s.student_id,
                     exists (select 1 from public.academy_members m
                              where m.academy_id = p_academy and m.role = 'student'
                                and m.profile_id = s.student_id) as de_la_lista
                from public.sessions s
                join public.bookings b on b.id = s.booking_id
               where b.academy_id = p_academy
                 and (p_tutor is null or s.tutor_id = p_tutor)
                 and s.status <> 'cancelled'
                 and s.start_at >= v_desde and s.start_at < v_hasta) x),

    -- Ocupación = horas reservadas / horas disponibles, por tutor activo.
    -- ponytail: las disponibles salen de las reglas semanales × días del periodo,
    -- sin restar bloqueos (`availability_exceptions`); si eso descuadra, restarlos aquí.
    'tutores', coalesce((
      select jsonb_agg(jsonb_build_object(
               'tutor_id', t.profile_id, 'nombre', t.display_name,
               'horas_reservadas', round(t.reservadas, 1),
               'horas_disponibles', round(t.disponibles, 1),
               'ocupacion', case when t.disponibles > 0
                                 then round(100 * t.reservadas / t.disponibles) end,
               'calificacion', t.calificacion, 'resenas', t.resenas)
             order by t.display_name)
        from (
          select tp.profile_id, tp.display_name,
                 coalesce((select sum(extract(epoch from (s.end_at - s.start_at)) / 3600)
                             from public.sessions s
                             join public.bookings b on b.id = s.booking_id
                            where s.tutor_id = tp.profile_id and b.academy_id = p_academy
                              and s.status in ('scheduled', 'in_progress', 'completed', 'no_show')
                              and s.start_at >= v_desde and s.start_at < v_hasta), 0)::numeric as reservadas,
                 coalesce((select sum(extract(epoch from (r.end_time - r.start_time)) / 3600)
                             from public.availability_rules r
                             join generate_series(v_desde_d, v_hasta_d, interval '1 day') d
                               on extract(dow from d)::int = r.weekday
                            where r.tutor_id = tp.profile_id and r.is_active), 0)::numeric as disponibles,
                 (select round(avg(rv.rating)::numeric, 2)
                    from public.reviews rv join public.bookings b on b.id = rv.booking_id
                   where b.academy_id = p_academy and rv.tutor_id = tp.profile_id
                     and rv.created_at >= v_desde and rv.created_at < v_hasta) as calificacion,
                 (select count(*)
                    from public.reviews rv join public.bookings b on b.id = rv.booking_id
                   where b.academy_id = p_academy and rv.tutor_id = tp.profile_id
                     and rv.created_at >= v_desde and rv.created_at < v_hasta) as resenas
            from public.tutor_profiles tp
           where tp.academy_id = p_academy and tp.approval_status = 'approved'
             and (p_tutor is null or tp.profile_id = p_tutor)
        ) t), '[]'::jsonb),

    -- Calificación media de la academia (reseñas del periodo).
    'calificacion', (
      select jsonb_build_object('media', round(avg(rv.rating)::numeric, 2), 'resenas', count(*))
        from public.reviews rv join public.bookings b on b.id = rv.booking_id
       where b.academy_id = p_academy
         and (p_tutor is null or rv.tutor_id = p_tutor)
         and rv.created_at >= v_desde and rv.created_at < v_hasta),

    -- Asistencia en las clases ASIGNADAS (RA-24), por alumno.
    'asistencia', coalesce((
      select jsonb_agg(jsonb_build_object(
               'student_id', x.student_id, 'nombre', x.full_name,
               'completadas', x.completadas, 'ausencias', x.ausencias)
             order by x.full_name nulls last)
        from (select b.student_id, p.full_name,
                     count(*) filter (where s.status = 'completed') as completadas,
                     count(*) filter (where s.status = 'no_show') as ausencias
                from public.sessions s
                join public.bookings b on b.id = s.booking_id
                left join public.profiles p on p.id = b.student_id
               where b.academy_id = p_academy and b.mandatory
                 and (p_tutor is null or s.tutor_id = p_tutor)
                 and s.status in ('completed', 'no_show')
                 and s.start_at >= v_desde and s.start_at < v_hasta
               group by b.student_id, p.full_name) x), '[]'::jsonb)
  );
end;
$$;

revoke execute on function public.academia_estadisticas(uuid, date, date, uuid) from public, anon;
grant execute on function public.academia_estadisticas(uuid, date, date, uuid) to authenticated;

comment on function public.academia_estadisticas(uuid, date, date, uuid) is
  'L5 · A5 · estadísticas del §8 (ingresos sin el 5 % del alumno, reservas, cancelaciones por quién, sesiones, alumnos lista/marketplace, ocupación y calificación por tutor, asistencia de las asignadas). Periodo en días UTC, por defecto los últimos 30. Pasa por academia_puerta.';

-- ── 3. admin_comparativa_academias ───────────────────────────────────────────
-- ponytail: una llamada a academia_estadisticas por academia; son decenas, no miles.
create or replace function public.admin_comparativa_academias(
  p_desde date default null,
  p_hasta date default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.has_role('admin') then
    raise exception 'solo el admin de Enséñame Ya' using errcode = '42501';
  end if;

  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', a.id, 'name', a.name, 'slug', a.slug, 'status', a.status,
             'commission_pct', a.commission_pct,
             'stats', public.academia_estadisticas(a.id, p_desde, p_hasta, null))
           order by a.name)
      from public.academies a
     where a.status <> 'draft'), '[]'::jsonb);
end;
$$;

revoke execute on function public.admin_comparativa_academias(date, date) from public, anon;
grant execute on function public.admin_comparativa_academias(date, date) to authenticated;

comment on function public.admin_comparativa_academias(date, date) is
  'L5 · comparativa del admin de EY: academia_estadisticas de cada academia no borrador. Solo has_role(admin).';
