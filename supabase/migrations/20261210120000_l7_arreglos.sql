-- ============================================================================
-- Enséñame Ya — L7 · arreglos de BD del cierre de academias
-- (docs/PLAN-CIERRE-ACADEMIAS.md §3 «Lote 7»).
--
-- 1 · get_available_slots ya no da huecos de una oferta de academia que quien
--     llama no puede ver. Hasta hoy bastaba el uuid de una PRIVADA para que
--     anon o alguien fuera de la lista leyera la agenda de esa oferta (la
--     función es security definer y solo miraba status = active + tutor
--     aprobado). La regla de visibilidad es la de `acceso_a_la_oferta` (L4,
--     20261209190000), que ya replica la unión de las políticas de select de
--     products: se reutiliza, no se copia. Las ofertas independientes no
--     cambian. service_role y las conexiones sin claims (postgres, pg_cron)
--     tampoco pasan por la comprobación.
--     Copia íntegra de la versión viva (20261024120000:262) + el bloque «L7».
--     Misma firma → `create or replace` (regla 12 no aplica); los grants se
--     reponen igual que en 20260831190000.
--     ⚠️ `huecos_del_tutor` (L3, 20261209180000) es su gemela y NO se toca: es
--     INTERNA (la llaman reagendas que ya exigen ser parte de la reserva).
--
-- 2 · academia_estadisticas: las horas disponibles restan los bloqueos del
--     tutor (`availability_exceptions` type 'block') del periodo. Quita el
--     «ponytail» del L5 (20261209200000). Misma firma → `create or replace`;
--     el grant se repone tal cual (authenticated; no anon).
--
-- Regla 11: ninguna de las dos corre por pg_cron. Regla 9: no hay tablas nuevas.
-- QA: scripts/qa/academias-l4-publico.sql (S1–S5) y
--     scripts/qa/academias-l5-estadisticas.sql (E6, E10).
-- ============================================================================


-- ── 1 · get_available_slots ─────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.get_available_slots(p_product_id uuid, p_from date DEFAULT CURRENT_DATE, p_to date DEFAULT (CURRENT_DATE + 21))
 RETURNS TABLE(slot_start timestamp with time zone, slot_end timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tutor_id   uuid;
  v_tz         text;
  v_duration   int;
  -- Cambio A · cada cuánto EMPIEZA un hueco. `null` en la mentoría = la
  -- duración, que es el comportamiento de siempre.
  v_step       int;
  -- Cambio B · el suelo de la ventana, ya resuelto en el calendario correcto.
  v_desde      date;
  -- N-04 · ¿esta mentoría declaró bloques? Se resuelve UNA vez y fuera de la
  -- consulta grande: es la diferencia entre «filtra por mis bloques» y «no
  -- filtres», no un dato que cambie de fila a fila.
  v_has_blocks boolean;
  -- 20261024 · el suelo de la ventana: ahora, salvo en una plantilla grupal
  -- con cupo mínimo, donde es ahora + 48 h (B7).
  v_suelo      timestamptz := now();
  v_min_seats  smallint;
  -- L7 · el rol de quien llama por la API (claims de PostgREST). NULL = sin
  -- claims: una conexión directa (postgres, pg_cron), que no es un visitante.
  v_rol        text := nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role';
begin
  -- Solo producto 'active' de tutor 'approved' es reservable (RN-24).
  select p.tutor_id, p.session_duration_min, pr.timezone, p.start_time_increment_min,
         case when p.pricing_model = 'group' then p.min_seats end
    into v_tutor_id, v_duration, v_tz, v_step, v_min_seats
  from public.products p
  join public.tutor_profiles tp
    on tp.profile_id = p.tutor_id and tp.approval_status = 'approved'
  join public.profiles pr on pr.id = p.tutor_id
  where p.id = p_product_id and p.status = 'active'
    -- 20261024 · una grupal se reserva como una 1:1: la PLANTILLA (sin
    -- group_template_id) ofrece la agenda del tutor y el primer alumno fija la
    -- hora (abrir_clase_grupal). Una clase YA NACIDA no tiene horarios que
    -- elegir: sus fechas son las de `group_classes`. Y sin el interruptor del
    -- admin (RG-18) no se abren clases nuevas.
    and (
      p.pricing_model <> 'group'
      or (p.group_template_id is null and tp.group_classes_enabled)
    );

  if v_tutor_id is null or v_duration is null or v_tz is null then
    return; -- sin producto reservable → sin slots
  end if;

  -- L7 · RA-07/RA-20: una oferta de ACADEMIA que quien llama no puede ver no
  -- tiene huecos para él (la privada para anon o para quien no está en la
  -- lista; cualquiera de una academia suspendida para el público). La regla es
  -- la de `acceso_a_la_oferta` (L4, 20261209190000), que replica la unión de
  -- las políticas de select de products: no se duplica aquí. Las independientes
  -- no pasan por esto (su filtro sigue siendo el de arriba) ni service_role ni
  -- una conexión sin claims. Las RPC security definer que llaman a esta
  -- función (create_booking_line, reagendas, propuestas, clasificados) siguen
  -- viendo el auth.uid() de quien las llamó, que ya tiene derecho a la oferta.
  if v_rol is not null and v_rol <> 'service_role'
     and exists (select 1 from public.products p
                  where p.id = p_product_id and p.academy_id is not null)
     and not exists (select 1 from public.acceso_a_la_oferta(p_product_id::text) a
                      where a.puede_ver)
  then
    return;
  end if;

  -- Sin paso declarado, el paso es la duración: exactamente la rejilla anterior
  -- a esta migración. El `greatest(…, 1)` es una red por si algún día el `check`
  -- de la columna se relaja: un paso de 0 haría que `generate_series` intentara
  -- devolver infinitas filas.
  v_step := greatest(coalesce(v_step, v_duration), 1);

  -- B7 · con cupo mínimo, la primera fecha a más de 48 h: el mínimo se revisa
  -- una vez a las 24 h (cancelar_grupales_sin_minimo), y una clase abierta para
  -- mañana se cancelaría sola en el primer pase del cron, sin tiempo de llenarse.
  if v_min_seats is not null then
    v_suelo := now() + interval '48 hours';
  end if;

  -- Cambio B. Ver la nota larga de la cabecera.
  v_desde := case
               when p_from <= current_date then (now() at time zone v_tz)::date
               else p_from
             end;

  select exists (
    select 1 from public.product_availability_rules par
    where par.product_id = p_product_id
  ) into v_has_blocks;

  return query
  with days as (
    select gd::date as day, extract(dow from gd::date)::int as weekday
    from generate_series(v_desde::timestamp, p_to::timestamp, interval '1 day') gd
  ),
  -- Slots base desde las reglas recurrentes.
  --
  -- ⚠️ EL TOPE DEL `generate_series` ES LA REGLA DE CALENDLY, y es donde el paso
  -- y la duración dejan de ser lo mismo. Se quieren todos los `n` tales que
  --
  --     start + step·n + duración  ≤  end        (el hueco cabe ENTERO)
  --   ⇔ n ≤ ((end − start) − duración) / step
  --
  -- así que el tope es `floor(((end−start) − dur) / step)`. Con una franja
  -- 9:00–12:00, duración 60 y paso 30 sale `floor((180−60)/30) = 4` → n = 0..4 →
  -- 9:00, 9:30, 10:00, 10:30 y 11:00. El 11:30 no aparece porque acabaría a las
  -- 12:30, fuera de la franja.
  --
  -- ⚠️ Y CON PASO = DURACIÓN ESTO ES EL TOPE VIEJO, no «parecido»: sustituyendo
  -- step por dur queda `floor((L−dur)/dur) = floor(L/dur − 1) = floor(L/dur) − 1`
  -- —restar un entero conmuta con `floor`— que es literalmente la expresión de
  -- `20260817200000:280`. Ahí es donde se apoya el «la columna nace nula y no
  -- cambia nada» de la cabecera.
  --
  -- Franja más corta que la clase → el numerador es negativo → el tope es < 0 →
  -- `generate_series(0, negativo)` no devuelve filas. Que es lo correcto.
  rule_slots as (
    select d.day, (r.start_time + make_interval(mins => v_step * i.n)) as wall_start
    from days d
    join public.availability_rules r
      on r.tutor_id = v_tutor_id and r.is_active and r.weekday = d.weekday
      -- N-04 · con bloques declarados, solo cuentan los suyos. Sin bloques,
      -- `not v_has_blocks` es cierto para TODAS las filas y el `or` deja pasar
      -- la regla entera: el comportamiento anterior a N-04, que es lo que
      -- sostiene el catálogo público y `create_booking`.
      and (
        not v_has_blocks
        or exists (
          select 1 from public.product_availability_rules par
          where par.product_id = p_product_id
            and par.rule_id = r.id
        )
      )
    cross join lateral generate_series(
      0,
      floor(
        (extract(epoch from (r.end_time - r.start_time)) - (v_duration * 60))
        / (v_step * 60)
      )::int
    ) as i(n)
  ),
  -- Slots extra desde excepciones 'open' con rango horario (siguen siendo del
  -- tutor, no del bloque — ver la nota de 20260817200000 §4). Mismo paso y mismo
  -- tope que arriba: una excepción es una franja como cualquier otra.
  open_slots as (
    select x.date as day, (x.start_time + make_interval(mins => v_step * i.n)) as wall_start
    from public.availability_exceptions x
    cross join lateral generate_series(
      0,
      floor(
        (extract(epoch from (x.end_time - x.start_time)) - (v_duration * 60))
        / (v_step * 60)
      )::int
    ) as i(n)
    where x.tutor_id = v_tutor_id
      and x.type = 'open'
      and x.start_time is not null and x.end_time is not null
      and x.date between v_desde and p_to
  ),
  resolved as (
    select
      s.day,
      s.wall_start,
      -- RN-01/RN-02: hora de pared del TUTOR → instante UTC, con DST correcto.
      -- La zona sigue siendo la suya, nunca la del visitante.
      (s.day + s.wall_start) at time zone v_tz as s_start,
      (s.day + s.wall_start + make_interval(mins => v_duration)) at time zone v_tz as s_end
    from (select day, wall_start from rule_slots
          union
          select day, wall_start from open_slots) s
  )
  select r.s_start, r.s_end
  from resolved r
  where r.s_start > v_suelo  -- solo futuro (y +48 h en grupal con mínimo)
    -- excepción 'block' ese día: día completo (sin horas) o rango que solapa.
    and not exists (
      select 1 from public.availability_exceptions b
      where b.tutor_id = v_tutor_id and b.type = 'block' and b.date = r.day
        and (
          b.start_time is null
          or (r.wall_start < b.end_time
              and (r.wall_start + make_interval(mins => v_duration)) > b.start_time)
        )
    )
    -- S-41: no solapa una sesión ya agendada del tutor. OJO, esto es de TUTOR y
    -- no de bloque, y así se queda: el tutor es una persona y no puede dar dos
    -- clases a la vez aunque sean de mentorías distintas.
    --
    -- ⚠️ Desde `20260831180000` esto ya NO es la única defensa: la constraint de
    -- exclusión `sessions_sin_solape_por_tutor` lo comprueba en el INSERT. Aquí
    -- se queda porque su trabajo es otro — no ofrecer un hueco que va a fallar—,
    -- y porque con paso fino los huecos ofrecidos se pisan entre sí y hay que
    -- descontar la clase entera, no solo su inicio.
    and not exists (
      select 1 from public.sessions se
      -- EY-228 · …ni una que el tutor esté TOMANDO como alumno: es la misma
      -- persona y tampoco puede dar clase mientras recibe otra.
      -- ponytail: solo oculta el hueco; la constraint de exclusión sigue siendo
      -- por tutor_id, así que una carrera exacta (reservar a la vez como alumno
      -- y como tutor) podría colarse. Si pasa, un trigger en `sessions`.
      where (se.tutor_id = v_tutor_id or se.student_id = v_tutor_id)
        and se.status not in ('cancelled', 'no_show')
        and tstzrange(se.start_at, se.end_at) && tstzrange(r.s_start, r.s_end)
    )
    -- G · RG-05: una fecha grupal publicada quita la hora aunque no tenga un
    -- solo inscrito (sin inscritos no hay `sessions` que la tapen arriba). La
    -- defensa de verdad es `candado_agenda_entre_tablas()`; esto es no ofrecer
    -- lo que va a fallar.
    and not exists (
      select 1 from public.group_classes g
      where g.tutor_id = v_tutor_id
        and g.status = 'scheduled'
        and tstzrange(g.start_at, g.end_at) && tstzrange(r.s_start, r.s_end)
    )
  order by r.s_start;
end;
$function$;

comment on function public.get_available_slots(uuid, date, date) is
  'US-601 + N-04 + paso de agenda: huecos libres de un producto. La rejilla avanza cada products.start_time_increment_min (o cada session_duration_min si es NULL) y solo ofrece el hueco si la clase cabe entera en la franja. Resuelve availability_rules − exceptions(block) + exceptions(open) − sesiones ocupadas (las que da Y las que toma como alumno, EY-228) − fechas grupales programadas (RG-05), en la zona horaria del tutor, y arranca en el día de HOY PARA EL TUTOR (no en la fecha UTC). Si el producto tiene filas en product_availability_rules, solo cuentan ESAS reglas. L7 (20261210120000): una oferta de academia que quien llama no puede ver (acceso_a_la_oferta.puede_ver) devuelve vacío; service_role y las conexiones sin claims no se filtran.';

revoke execute on function public.get_available_slots(uuid, date, date) from public;
grant  execute on function public.get_available_slots(uuid, date, date) to anon;
grant  execute on function public.get_available_slots(uuid, date, date) to authenticated;
grant  execute on function public.get_available_slots(uuid, date, date) to service_role;


-- ── 2 · academia_estadisticas: las disponibles restan los bloqueos ─────────
-- Copia de 20261209200000 con el cálculo de `disponibles` cambiado.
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
    -- Disponibles (L7) = reglas semanales × días del periodo MENOS los bloqueos
    -- del tutor (`availability_exceptions` type 'block') de ese día: sin horas
    -- = el día entero; con horas, solo lo que pisa la franja. Los bloqueos que
    -- se solapan entre sí se unen (range_agg) antes de restar, así que no se
    -- descuentan dos veces. Las aperturas ('open') no suman: el tope sigue
    -- siendo la agenda semanal.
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
                 coalesce((select sum(extract(epoch from h.libre) / 3600)
                             from public.availability_rules r
                             join generate_series(v_desde_d, v_hasta_d, interval '1 day') d
                               on extract(dow from d)::int = r.weekday
                             cross join lateral (
                               select coalesce(sum(upper(u.tramo) - lower(u.tramo)), interval '0') as libre
                                 from unnest(
                                        tsmultirange(tsrange(d::date + r.start_time, d::date + r.end_time))
                                        - coalesce((
                                            select range_agg(tsrange(
                                                     d::date + coalesce(x.start_time, time '00:00'),
                                                     case when x.start_time is null then d::date + 1
                                                          else d::date + x.end_time end))
                                              from public.availability_exceptions x
                                             where x.tutor_id = r.tutor_id
                                               and x.type = 'block'
                                               and x.date = d::date), '{}'::tsmultirange)
                                      ) as u(tramo)
                             ) h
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
  'L5 · A5 (L7: las horas disponibles restan los bloqueos del tutor) · estadísticas del §8 (ingresos sin el 5 % del alumno, reservas, cancelaciones por quién, sesiones, alumnos lista/marketplace, ocupación y calificación por tutor, asistencia de las asignadas). Periodo en días UTC, por defecto los últimos 30. Pasa por academia_puerta.';
