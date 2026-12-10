-- L3 · NTF-49/50 llevan el NOMBRE de la academia en el payload.
--
-- 20261209180000 encolaba `academy_schedule_assigned` (NTF-49) y
-- `academy_schedule_changed` (NTF-50) con solo `academy_id`, así que el correo
-- y la campana decían «Tu academia». Las plantillas ya leen `p.academia`
-- (`academiaDe` en src/lib/email-templates.ts y la campana en
-- src/lib/notifications.ts), igual que NTF-45/46/48 (20261209170000).
--
-- Se reescriben las dos funciones con `create or replace`: la FIRMA no cambia
-- (regla 12 de CLAUDE.md: solo añadir argumentos obliga a drop + create), así
-- que los `grant execute` y el `comment on function` se conservan. El cuerpo
-- es la copia ENTERA de 20261209180000; lo único nuevo es la clave
-- `'academia', (select a.name from public.academies a where a.id = p_academy)`
-- en los tres `jsonb_build_object` de NTF-49/50.

-- ── 9 · Asignar horario (RA-24/25) ─────────────────────────────────────────
create or replace function public.academia_asignar_horario(p_academy uuid, p_datos jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_alumno   uuid;
  v_prod_id  uuid;
  v_dias     int[];
  v_hora     time;
  v_desde    date;
  v_hasta    date;
  v_zona     text;
  v_simular  boolean;
  v_p        record;
  v_inicios  timestamptz[];
  v_n        integer;
  v_det      jsonb;
  v_conf     jsonb;
  v_fechas   jsonb;
  v_booking  uuid;
  v_total    bigint;
  v_estado   text;
begin
  perform public.academia_puerta(p_academy);

  if p_datos is null or jsonb_typeof(p_datos) <> 'object' then
    raise exception 'Faltan los datos de la asignación.' using errcode = 'check_violation';
  end if;

  begin
    v_alumno  := (p_datos->>'alumno')::uuid;
    v_prod_id := (p_datos->>'producto')::uuid;
    v_hora    := (p_datos->>'hora')::time;
    v_desde   := (p_datos->>'desde')::date;
    v_hasta   := (p_datos->>'hasta')::date;
    v_zona    := nullif(btrim(coalesce(p_datos->>'zona', '')), '');
    v_simular := coalesce((p_datos->>'simular')::boolean, false);
    select array_agg(q.d order by q.d) into v_dias
      from (select distinct x::int as d
              from jsonb_array_elements_text(
                     case when jsonb_typeof(p_datos->'dias') = 'array'
                          then p_datos->'dias' else '[]'::jsonb end) x) q;
  exception when others then
    raise exception 'Revisa los datos: alumno, oferta, días (0 = domingo … 6 = sábado), hora (HH:MM) y fechas (AAAA-MM-DD).'
      using errcode = 'check_violation';
  end;

  if v_alumno is null or v_prod_id is null or v_hora is null or v_desde is null or v_hasta is null then
    raise exception 'Faltan el alumno, la oferta, la hora o el rango de fechas.' using errcode = 'check_violation';
  end if;
  if v_dias is null or exists (select 1 from unnest(v_dias) d where d not between 0 and 6) then
    raise exception 'Elige al menos un día de la semana (0 = domingo … 6 = sábado).' using errcode = 'check_violation';
  end if;
  if v_hasta < v_desde then
    raise exception 'La fecha final es anterior a la inicial.' using errcode = 'check_violation';
  end if;
  if v_hasta - v_desde > 731 then
    raise exception 'El rango de fechas no puede pasar de dos años.' using errcode = 'check_violation';
  end if;

  -- RA-24 · el alumno, de la lista ACTIVA de esta academia.
  if not exists (
    select 1 from public.academy_members m
     where m.academy_id = p_academy and m.role = 'student'
       and m.status = 'active' and m.profile_id = v_alumno
  ) then
    raise exception 'ese alumno no está activo en la lista de esta academia' using errcode = '42501';
  end if;

  select p.id, p.tutor_id, p.academy_id, p.assignment_mode, p.status, p.pricing_model,
         p.package_num_sessions
    into v_p
    from public.products p
   where p.id = v_prod_id;
  if v_p.id is null or v_p.academy_id is distinct from p_academy then
    raise exception 'esa oferta no es de esta academia' using errcode = '42501';
  end if;
  if v_p.assignment_mode is distinct from 'assigned' then
    raise exception 'Esa oferta la reserva el alumno: elige una con agenda «La asigna la academia».'
      using errcode = 'check_violation';
  end if;
  if v_p.status <> 'active' then
    raise exception 'La oferta no está activa.' using errcode = 'check_violation';
  end if;
  if v_p.pricing_model = 'group' then
    raise exception 'Las clases grupales no se asignan.' using errcode = 'check_violation';
  end if;
  if v_p.tutor_id = v_alumno then
    raise exception 'El tutor de la oferta no puede ser el alumno.' using errcode = 'check_violation';
  end if;

  -- La hora es de pared en la zona del TUTOR (la de su agenda), salvo que
  -- venga explícita.
  v_zona := coalesce(v_zona, (select pr.timezone from public.profiles pr where pr.id = v_p.tutor_id));
  if v_zona is null or not exists (select 1 from pg_catalog.pg_timezone_names z where z.name = v_zona) then
    raise exception 'Zona horaria desconocida: %', coalesce(v_zona, '(vacía)') using errcode = 'check_violation';
  end if;

  select array_agg(((d::date + v_hora) at time zone v_zona) order by d)
    into v_inicios
    from generate_series(v_desde::timestamp, v_hasta::timestamp, interval '1 day') d
   where extract(dow from d)::int = any(v_dias);
  v_n := coalesce(array_length(v_inicios, 1), 0);

  if v_n = 0 then
    raise exception 'Ningún día del rango cae en los días elegidos.' using errcode = 'check_violation';
  end if;
  if v_n > 52 then
    raise exception 'Una asignación tiene como mucho 52 sesiones (salen %).', v_n using errcode = 'check_violation';
  end if;
  if v_p.pricing_model = 'per_package' and v_n <> coalesce(v_p.package_num_sessions, 1) then
    raise exception 'Este paquete es de % sesiones y la asignación da %.', coalesce(v_p.package_num_sessions, 1), v_n
      using errcode = 'check_violation';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('inicio', public.iso_utc(c.inicio), 'motivo', c.motivo)
                            order by c.inicio), '[]'::jsonb),
         coalesce(jsonb_agg(public.iso_utc(c.inicio) order by c.inicio), '[]'::jsonb)
    into v_det, v_conf
    from public.asignacion_conflictos(v_prod_id, null, v_alumno, v_inicios) c;

  select jsonb_agg(public.iso_utc(i) order by i) into v_fechas from unnest(v_inicios) i;

  if jsonb_array_length(v_conf) > 0 or v_simular then
    return jsonb_build_object('creada', false, 'sesiones', v_n, 'fechas', v_fechas, 'zona', v_zona,
                              'conflictos', v_conf, 'detalle', v_det);
  end if;

  v_booking := public.create_booking_line(v_alumno, v_prod_id, v_inicios, true);

  select b.total_amount into v_total from public.bookings b where b.id = v_booking;
  if coalesce(v_total, 0) = 0 then
    -- El camino gratuito de siempre (20260921120000): confirm_payment con 0.
    v_estado := public.confirm_credit_booking(v_booking, v_alumno);
  else
    v_estado := 'pending_payment';   -- RA-25: no caduca (expire_stale_bookings)
  end if;

  -- NTF-49 · al alumno. `de_pago` decide si el correo lleva el enlace de pago
  -- (/reservas/<booking_id>/pagar); las fechas las resuelve el job por booking_id.
  perform public.enqueue_notification(
    v_alumno, 'NTF-49', 'email', 'academy_schedule_assigned',
    -- El nombre, para que el aviso no diga «Tu academia» (20261209180200).
    jsonb_build_object('booking_id', v_booking, 'academy_id', p_academy,
                       'academia', (select a.name from public.academies a where a.id = p_academy), 'product_id', v_prod_id,
                       'de_pago', coalesce(v_total, 0) > 0, 'sesiones', v_n, 'para', 'alumno'),
    'NTF-49:booking:' || v_booking);

  return jsonb_build_object('creada', true, 'booking_id', v_booking, 'sesiones', v_n,
                            'fechas', v_fechas, 'zona', v_zona, 'de_pago', coalesce(v_total, 0) > 0,
                            'estado', v_estado, 'conflictos', '[]'::jsonb, 'detalle', '[]'::jsonb);
end;
$$;


-- ── 10 · Editar o quitar una asignación ─────────────────────────────────────
create or replace function public.academia_editar_asignacion(
  p_academy uuid, p_booking uuid, p_datos jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_bk       record;
  v_accion   text := p_datos->>'accion';
  -- Microsegundos, no segundos: dos ediciones en el mismo segundo (mover y
  -- luego cancelar) compartían clave y la segunda NTF-50 se descartaba.
  v_epoch    bigint := (extract(epoch from clock_timestamp()) * 1000000)::bigint;
  v_ids      uuid[];
  v_inicios  timestamptz[];
  v_futuras  uuid[];
  v_det      jsonb;
  v_conf     jsonb;
  v_cambios  jsonb := '[]'::jsonb;
  v_ses      record;
  v_i        integer;
  v_todas    boolean;
  v_res      jsonb;
  v_motivo   text := nullif(left(btrim(coalesce(p_datos->>'motivo', '')), 500), '');
  v_canc     jsonb;
begin
  perform public.academia_puerta(p_academy);

  -- Candados en el orden de la plataforma: payments → bookings, el mismo que
  -- confirm_payment (webhook) y cancel_booking. Al revés, un webhook a la vez
  -- que «cancelar» podía acabar en deadlock.
  perform 1 from public.payments pa
   where pa.booking_id = p_booking
     and exists (select 1 from public.bookings b where b.id = p_booking and b.academy_id = p_academy)
     for update of pa;

  select b.id, b.student_id, b.tutor_id, b.product_id, b.status, b.mandatory,
         b.total_amount, b.session_duration_min
    into v_bk
    from public.bookings b
   where b.id = p_booking and b.academy_id = p_academy
     for update;
  if not found then
    raise exception 'esa reserva no es de esta academia' using errcode = '42501';
  end if;
  if not v_bk.mandatory then
    raise exception 'Esa reserva no es una asignación de la academia: cámbiala desde Reservas.'
      using errcode = 'check_violation';
  end if;
  if v_bk.status not in ('pending_payment', 'pending_acceptance', 'confirmed', 'in_progress') then
    raise exception 'Esta asignación ya no se puede cambiar.' using errcode = 'check_violation';
  end if;

  if v_accion = 'mover' then
    begin
      select array_agg((c->>'sesion')::uuid order by o), array_agg((c->>'inicio')::timestamptz order by o)
        into v_ids, v_inicios
        from jsonb_array_elements(
               case when jsonb_typeof(p_datos->'cambios') = 'array' then p_datos->'cambios' else '[]'::jsonb end
             ) with ordinality as t(c, o);
    exception when others then
      raise exception 'Revisa los cambios: cada uno lleva sesion e inicio.' using errcode = 'check_violation';
    end;
    if v_ids is null or array_position(v_ids, null) is not null or array_position(v_inicios, null) is not null then
      raise exception 'No hay nada que mover.' using errcode = 'check_violation';
    end if;
    if (select count(distinct x) from unnest(v_ids) x) <> cardinality(v_ids) then
      raise exception 'Cada sesión se mueve una sola vez.' using errcode = 'check_violation';
    end if;
    -- Solo FUTURAS: las pasadas no se tocan.
    if (select count(*) from public.sessions s
         where s.id = any(v_ids) and s.booking_id = p_booking
           and s.status = 'scheduled' and s.start_at > now()) <> cardinality(v_ids) then
      raise exception 'Solo se mueven sesiones futuras de esta asignación.' using errcode = 'check_violation';
    end if;

    select coalesce(jsonb_agg(jsonb_build_object('inicio', public.iso_utc(c.inicio), 'motivo', c.motivo)
                              order by c.inicio), '[]'::jsonb),
           coalesce(jsonb_agg(public.iso_utc(c.inicio) order by c.inicio), '[]'::jsonb)
      into v_det, v_conf
      from public.asignacion_conflictos(v_bk.product_id, v_bk.tutor_id, v_bk.student_id, v_inicios,
                                        v_bk.session_duration_min, v_ids) c;
    if jsonb_array_length(v_conf) > 0 then
      return jsonb_build_object('cambiada', false, 'accion', 'mover', 'conflictos', v_conf, 'detalle', v_det);
    end if;

    begin
      for v_i in 1 .. cardinality(v_ids) loop
        select s.id, s.start_at, s.end_at into v_ses from public.sessions s where s.id = v_ids[v_i];
        update public.sessions
           set start_at = v_inicios[v_i],
               end_at   = v_inicios[v_i] + (v_ses.end_at - v_ses.start_at)
         where id = v_ses.id;
        -- Una propuesta de reagenda pendiente sobre la hora vieja ya no vale.
        update public.session_reschedules
           set status = 'withdrawn', responded_at = now()
         where session_id = v_ses.id and status = 'pending';
        -- Recordatorios de la hora vieja: fuera de su clave (como responder_reagenda).
        update public.notifications
           set idempotency_key = idempotency_key || ':asignacion:' || v_epoch,
               status = case when status = 'pending' then 'failed'::public.notification_status
                             else status end
         where idempotency_key in (
           'NTF-11:session:' || v_ses.id || ':student', 'NTF-11:session:' || v_ses.id || ':tutor',
           'NTF-08:session:' || v_ses.id || ':student', 'NTF-08:session:' || v_ses.id || ':tutor');
        v_cambios := v_cambios || jsonb_build_array(jsonb_build_object(
          'sesion', v_ses.id, 'antes', public.iso_utc(v_ses.start_at),
          'ahora', public.iso_utc(v_inicios[v_i])));
      end loop;
    exception when exclusion_violation then
      raise exception 'Otra clase del tutor ocupa esa hora.' using errcode = 'exclusion_violation';
    end;

    perform public.enqueue_notification(
      v_bk.student_id, 'NTF-50', 'email', 'academy_schedule_changed',
      -- El nombre, para que el aviso no diga «Tu academia» (20261209180200).
      jsonb_build_object('booking_id', p_booking, 'academy_id', p_academy,
                         'academia', (select a.name from public.academies a where a.id = p_academy), 'cambio', 'movida',
                         'sesiones', v_cambios, 'para', 'alumno'),
      'NTF-50:booking:' || p_booking || ':' || v_epoch);

    return jsonb_build_object('cambiada', true, 'accion', 'mover', 'sesiones', cardinality(v_ids),
                              'cambios', v_cambios, 'conflictos', '[]'::jsonb);

  elsif v_accion = 'cancelar' then
    select array_agg(s.id order by s.start_at) into v_futuras
      from public.sessions s
     where s.booking_id = p_booking and s.status = 'scheduled' and s.start_at > now();
    if v_futuras is null then
      raise exception 'Esta asignación no tiene sesiones por delante.' using errcode = 'check_violation';
    end if;

    if jsonb_typeof(p_datos->'sesiones') = 'array' and jsonb_array_length(p_datos->'sesiones') > 0 then
      begin
        select array_agg(distinct x::uuid) into v_ids from jsonb_array_elements_text(p_datos->'sesiones') x;
      exception when others then
        raise exception 'Revisa las sesiones a cancelar.' using errcode = 'check_violation';
      end;
      if not (v_ids <@ v_futuras) then
        raise exception 'Solo se cancelan sesiones futuras de esta asignación.' using errcode = 'check_violation';
      end if;
    else
      v_ids := v_futuras;
    end if;

    select coalesce(jsonb_agg(public.iso_utc(s.start_at) order by s.start_at), '[]'::jsonb) into v_canc
      from public.sessions s where s.id = any(v_ids);

    -- ¿Es la asignación ENTERA? Todas las futuras, y ninguna dada ni en curso.
    v_todas := v_futuras <@ v_ids and not exists (
      select 1 from public.sessions s
       where s.booking_id = p_booking and s.status <> 'cancelled' and not (s.id = any(v_futuras)));

    if v_todas then
      -- La ruta de siempre: cancel_booking con el owner como parte tutor (L2,
      -- 100 %, reembolso por reembolsar_con_credito). El admin de EY pasa la
      -- puerta («Ver como») pero no es parte: cancela desde /admin.
      if not exists (select 1 from public.academies a
                      where a.id = p_academy and a.owner_id = (select auth.uid())) then
        raise exception 'solo el administrador de la academia cancela desde el portal' using errcode = '42501';
      end if;
      perform set_config('ey.asignacion_cancelada', p_booking::text, true);   -- D-8: NTF-50, no NTF-09/15
      v_res := public.cancel_booking(p_booking, coalesce(v_motivo, 'La academia canceló la asignación'));
    else
      if coalesce(v_bk.total_amount, 0) > 0 then
        raise exception 'En una asignación de pago no se cancelan sesiones sueltas: muévelas, o cancela la asignación entera antes de que empiece.'
          using errcode = 'check_violation';
      end if;
      update public.sessions
         set status = 'cancelled', cancelled_at = now()
       where id = any(v_ids);
      update public.session_reschedules
         set status = 'withdrawn', responded_at = now()
       where session_id = any(v_ids) and status = 'pending';
      update public.notifications n
         set status = 'failed'::public.notification_status
        from unnest(v_ids) as x(id)
       where n.status = 'pending'
         and n.idempotency_key in ('NTF-11:session:' || x.id || ':student', 'NTF-11:session:' || x.id || ':tutor',
                                   'NTF-08:session:' || x.id || ':student', 'NTF-08:session:' || x.id || ':tutor');
      -- Sin nada por delante, la asignación terminó (misma regla que cancel_booking
      -- en M1 y que close_expired_sessions).
      if not exists (select 1 from public.sessions s
                      where s.booking_id = p_booking and s.status in ('scheduled', 'in_progress')) then
        update public.bookings
           set status = 'completed', completed_at = now()
         where id = p_booking and status in ('confirmed', 'in_progress');
      end if;
      v_res := jsonb_build_object('refund_amount', 0);
    end if;

    perform public.enqueue_notification(
      v_bk.student_id, 'NTF-50', 'email', 'academy_schedule_changed',
      -- El nombre, para que el aviso no diga «Tu academia» (20261209180200).
      jsonb_build_object('booking_id', p_booking, 'academy_id', p_academy,
                         'academia', (select a.name from public.academies a where a.id = p_academy), 'cambio', 'cancelada',
                         'todas', v_todas, 'sesiones', v_canc,
                         'de_pago', coalesce(v_bk.total_amount, 0) > 0,
                         'reembolso', coalesce((v_res->>'refund_amount')::bigint, 0),
                         'motivo', v_motivo, 'para', 'alumno'),
      'NTF-50:booking:' || p_booking || ':' || v_epoch);

    return jsonb_build_object('cambiada', true, 'accion', 'cancelar', 'todas', v_todas,
                              'sesiones', cardinality(v_ids), 'cancelacion', v_res);
  else
    raise exception 'accion tiene que ser «mover» o «cancelar».' using errcode = 'check_violation';
  end if;
end;
$$;
