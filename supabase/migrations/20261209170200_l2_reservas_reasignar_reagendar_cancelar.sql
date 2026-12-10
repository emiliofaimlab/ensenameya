-- ============================================================================
-- Enséñame Ya — L2 · Reservas del portal /academia: reasignar, reagendar y
-- cancelar (RA-15, RA-16, RA-17, RA-18)
--
-- ── POR QUÉ ────────────────────────────────────────────────────────────────
-- `docs/REQUERIMIENTOS.md` §5 «Reservas»: la academia reasigna, reagenda
-- (actuando como la parte tutor, con el flujo de `20260925120000`) y cancela.
-- Plan: `docs/PLAN-CIERRE-ACADEMIAS.md` §3 Lote 2, migración 3. Decisiones por
-- defecto del §2: D-2 (manda RA-16: la reasignada de pago se cancela al 100 %
-- aunque sea obligatoria) y D-3 («hasta que empiece» = la primera sesión
-- pendiente).
--
-- ── QUÉ VERSIÓN REEMPLAZA CADA FUNCIÓN (copiadas enteras, solo se añade) ───
-- · politica_de_baja ........ 20261017120000 (M26)
-- · proponer_reagenda ....... 20261009190000 (RA-24 ya dentro)
-- · responder_reagenda ...... 20260925120000
-- · google_calendar_eventos . 20261009150000
-- · avisar_google_calendar .. 20261009150000
-- · cancel_booking NO se toca: decide con politica_de_baja, así que la rama
--   del owner le llega sola. Lo de limpiar `needs_reassignment` al cancelar lo
--   hace un trigger (§2), que cubre también expire_stale_bookings y el admin.
-- Ninguna cambia de argumentos ni de tipo devuelto: `create or replace` no
-- crea sobrecargas y conserva los grant (regla 12). Las dos nuevas
-- (`academia_reasignar_reserva`, `academia_cancelar_reserva`) no existían.
--
-- ── EL DINERO DE LAS RESERVAS DE SIEMPRE NO CAMBIA ─────────────────────────
-- Las dos ramas nuevas de politica_de_baja exigen `bookings.academy_id` (la del
-- owner) o `bookings.reassigned_from` (la de RA-16), y las dos son NULL en
-- toda reserva independiente: para el alumno y el tutor de siempre el cuerpo
-- recorre exactamente el mismo camino que en 20261017120000. Lo prueba
-- `scripts/qa/academias-l2-dinero-invariante.sql`, que se corre ANTES y
-- DESPUÉS de aplicar esto y tiene que dar idéntico. La respuesta gana dos
-- claves (`reasignada`, `es_academia`); ninguna pantalla lee el objeto entero.
--
-- ── LO QUE HAY QUE SABER ───────────────────────────────────────────────────
-- · `reassigned_from` SIN FK (regla 10): sería la tercera FK de `bookings` a
--   `profiles` y volvería ambiguos los embeds `bookings → profiles` (PGRST201).
-- · Reasignar cambia `bookings.tutor_id` y el `tutor_id` de las sesiones
--   FUTURAS (las pasadas siguen siendo de quien las dio). De
--   `sessions.tutor_id` cuelgan la sala (`join_session`, `is_tutor` → dueño de
--   la sala de Daily), la RLS de sesiones, el candado de solape
--   (`sessions_sin_solape_por_tutor` + `candado_agenda_entre_tablas`, que ya
--   miran `tutor_id` en el UPDATE) y los recordatorios. De `bookings.tutor_id`,
--   la RLS de reservas, `conversation_of_booking`, las reseñas
--   (`20261013130000`) y el contexto de los correos. El dinero NO se mueve: es
--   de la academia (`academy_id`, RA-09/10), no del tutor.
-- · Las clases grupales NO se reasignan aquí (sus sesiones comparten el tutor
--   de la FECHA, `group_classes.tutor_id`): es del Lote 6.
-- · Recordatorios: NTF-11/NTF-08 del tutor ya encolados para la sesión se
--   apartan de su clave (los pendientes a `failed`, como en
--   responder_reagenda) y se encola la misma fila para el tutor nuevo.
-- · Google Calendar: el trigger de `sessions` ahora también salta con
--   `tutor_id`, `avisar_google_calendar` llama si está conectado el tutor
--   ANTERIOR, y `google_calendar_eventos` le devuelve a ese anterior la sesión
--   como `cancelada` (el PUT con status cancelled borra su evento). El nuevo
--   sale por la rama de siempre y se crea.
-- · Reagendar: el owner de la academia (no suspendida) actúa como la parte
--   `tutor` en proponer_reagenda y responder_reagenda. En una reserva
--   reasignada `get_available_slots` mira la agenda del tutor del PRODUCTO, que
--   ya no es quien da la clase: ahí la hora se valida con 24 h de antelación y
--   el candado de solape al aceptar, y la otra parte decide.
-- · Aceptar una reagenda o cancelar limpia `needs_reassignment` (RA-17).
--   En una reserva «Sin tutor», el tutor dado de baja que sigue en
--   sessions.tutor_id ya NO es la parte tutor en proponer/responder_reagenda:
--   solo el owner reagenda por ella.
-- · academia_reasignar_reserva escribe la reserva ANTES que las sesiones, para
--   que el trigger de Google Calendar ya vea reassigned_from.
-- · NTF-47 (`booking_reassigned`) se encola al alumno y a los dos tutores con
--   `de_pago`. ⚠️ La plantilla tiene que existir en `src/lib/email-templates.ts`
--   y `src/lib/notifications.ts` antes de que el job la recoja (si no, espera
--   24 h y falla, `notifications-send` B12).
-- · Ninguna función de cron se toca.
-- ============================================================================


-- ── 1 · La columna ─────────────────────────────────────────────────────────
alter table public.bookings
  add column if not exists reassigned_from uuid;

comment on column public.bookings.reassigned_from is
  'RA-15/16 · el tutor (profiles.id) que tenía la reserva antes de la ÚLTIMA reasignación de la academia (academia_reasignar_reserva). NULL = nunca reasignada. Con valor y total_amount > 0, el alumno cancela con el 100 % hasta que empiece la primera sesión pendiente (politica_de_baja, D-2/D-3). SIN FK a propósito: una tercera FK bookings→profiles volvería ambiguos los embeds (PGRST201, regla 10). También la lee google_calendar_eventos para borrar el evento del tutor anterior.';


-- ── 2 · Cancelar limpia «Sin tutor» (RA-17) ────────────────────────────────
-- Un trigger y no una línea en cancel_booking: la reserva sale de las vivas por
-- cancel_booking, expire_stale_bookings, el admin o un reembolso, y en todos
-- los casos la marca deja de tener sentido.
create or replace function public.bookings_limpia_sin_tutor()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.needs_reassignment
     and new.status not in ('pending_payment', 'pending_acceptance', 'confirmed', 'in_progress') then
    new.needs_reassignment := false;
  end if;
  return new;
end;
$$;

comment on function public.bookings_limpia_sin_tutor() is
  'RA-17 · una reserva que sale de las vivas (cancelada, reembolsada, completada) deja de estar «Sin tutor: reasignar».';

revoke execute on function public.bookings_limpia_sin_tutor() from public, anon, authenticated;

drop trigger if exists bookings_limpia_sin_tutor on public.bookings;
create trigger bookings_limpia_sin_tutor
  before update of status on public.bookings
  for each row execute function public.bookings_limpia_sin_tutor();


-- ── 3 · Reasignar (RA-15/16) ───────────────────────────────────────────────
create or replace function public.academia_reasignar_reserva(
  p_academy uuid, p_booking uuid, p_tutor_nuevo uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_bk       record;
  v_anterior uuid;
  v_de_pago  boolean;
  v_n        integer;
  v_epoch    bigint := extract(epoch from clock_timestamp())::bigint;
  v_not      record;
  v_para     text;
  v_dest     uuid;
begin
  perform public.academia_puerta(p_academy);

  select b.id, b.tutor_id, b.student_id, b.status, b.pricing_model, b.product_id,
         b.total_amount, b.currency
    into v_bk
    from public.bookings b
   where b.id = p_booking and b.academy_id = p_academy
     for update;
  if not found then
    raise exception 'esa reserva no es de esta academia' using errcode = '42501';
  end if;

  if v_bk.pricing_model = 'group' then
    raise exception 'Las clases grupales no se reasignan por reserva.'
      using errcode = 'check_violation';
  end if;

  if v_bk.status not in ('pending_payment', 'pending_acceptance', 'confirmed', 'in_progress') then
    raise exception 'Esta reserva ya no se puede reasignar.' using errcode = 'check_violation';
  end if;

  -- RA-15 · «reserva futura»: algo por delante, y nada en marcha ahora mismo.
  if not exists (select 1 from public.sessions s
                  where s.booking_id = p_booking and s.status = 'scheduled'
                    and s.start_at > now()) then
    raise exception 'Esta reserva no tiene sesiones por delante.' using errcode = 'check_violation';
  end if;
  if exists (select 1 from public.sessions s
              where s.booking_id = p_booking
                and (s.status = 'in_progress'
                     or (s.status = 'scheduled' and s.start_at <= now() and s.end_at > now()))) then
    raise exception 'Hay una sesión en curso: reasigna cuando termine.' using errcode = 'check_violation';
  end if;

  if p_tutor_nuevo is null or p_tutor_nuevo = v_bk.tutor_id then
    raise exception 'Ese tutor ya da esta reserva.' using errcode = 'check_violation';
  end if;
  if p_tutor_nuevo = v_bk.student_id then
    raise exception 'El alumno no puede ser su propio tutor.' using errcode = 'check_violation';
  end if;

  -- RA-15 · otro tutor SUYO y ACTIVO: aprobado, de esta academia y con el rol.
  if not exists (
    select 1 from public.tutor_profiles tp
     where tp.profile_id = p_tutor_nuevo
       and tp.academy_id = p_academy
       and tp.approval_status = 'approved'
  ) or not exists (
    select 1 from public.user_roles ur where ur.user_id = p_tutor_nuevo and ur.role = 'tutor'
  ) then
    raise exception 'ese tutor no es un tutor activo de esta academia' using errcode = '42501';
  end if;

  v_anterior := v_bk.tutor_id;
  v_de_pago  := coalesce(v_bk.total_amount, 0) > 0;

  -- ⚠️ La reserva ANTES que las sesiones: el trigger sessions_google_calendar
  -- salta con el UPDATE de sessions y avisar_google_calendar mira
  -- b.reassigned_from para decidir si hay alguien conectado. Al revés, si solo
  -- el tutor anterior tiene Google Calendar, su evento no se borraría nunca.
  -- Si las sesiones chocan (23P01), la función aborta y esto se deshace.
  update public.bookings b
     set tutor_id           = p_tutor_nuevo,
         reassigned_from    = v_anterior,
         needs_reassignment = false
   where b.id = p_booking;

  -- Las sesiones futuras pasan al nuevo. El candado de solape
  -- (20260831180000 + candado_agenda_entre_tablas) salta aquí con 23P01.
  begin
    update public.sessions s
       set tutor_id = p_tutor_nuevo
     where s.booking_id = p_booking and s.status = 'scheduled' and s.start_at > now();
    get diagnostics v_n = row_count;
  exception when exclusion_violation then
    raise exception 'El tutor nuevo ya tiene otra clase a esa hora.' using errcode = 'exclusion_violation';
  end;

  -- El hilo del par nuevo (mismo insert que ensure_conversation_for_booking,
  -- que solo corre al CREAR la reserva).
  insert into public.conversations (student_id, tutor_id)
  values (v_bk.student_id, p_tutor_nuevo)
  on conflict (student_id, tutor_id) do nothing;

  -- Recordatorios del tutor ya encolados para estas sesiones: fuera de su
  -- clave (los pendientes, a `failed`) y la misma fila para el nuevo.
  for v_not in
    select n.id, n.type, n.channel, n.template, n.payload, n.idempotency_key as clave
      from public.notifications n
      join public.sessions s
        on n.idempotency_key in ('NTF-11:session:' || s.id || ':tutor',
                                 'NTF-08:session:' || s.id || ':tutor')
     where s.booking_id = p_booking and s.status = 'scheduled' and s.start_at > now()
       and n.recipient_id = v_anterior
  loop
    update public.notifications n
       set idempotency_key = v_not.clave || ':reasignada:' || v_epoch,
           status = case when n.status = 'pending' then 'failed'::public.notification_status
                         else n.status end
     where n.id = v_not.id;
    perform public.enqueue_notification(p_tutor_nuevo, v_not.type::text, v_not.channel::text,
                                        v_not.template::text, v_not.payload, v_not.clave);
  end loop;

  -- NTF-47 · al alumno y a los dos tutores. `de_pago` decide si el correo del
  -- alumno ofrece cancelar con el 100 % (RA-16).
  foreach v_para in array array['alumno', 'tutor_anterior', 'tutor_nuevo'] loop
    v_dest := case v_para when 'alumno' then v_bk.student_id
                          when 'tutor_anterior' then v_anterior
                          else p_tutor_nuevo end;
    perform public.enqueue_notification(
      v_dest, 'NTF-47', 'email', 'booking_reassigned',
      jsonb_build_object('booking_id', p_booking, 'academy_id', p_academy,
                         'tutor_anterior', v_anterior, 'tutor_nuevo', p_tutor_nuevo,
                         'de_pago', v_de_pago, 'para', v_para),
      'NTF-47:booking:' || p_booking || ':' || v_epoch || ':' || v_para);
  end loop;

  return jsonb_build_object('booking_id', p_booking, 'tutor_anterior', v_anterior,
                            'tutor_nuevo', p_tutor_nuevo, 'sesiones', v_n,
                            'de_pago', v_de_pago);
end;
$$;

comment on function public.academia_reasignar_reserva(uuid, uuid, uuid) is
  'A3 · §5 Reservas · RA-15/16 · cambia el tutor de una reserva 1:1 viva de la academia con sesiones por delante (ninguna en curso) a otro tutor activo de la misma academia: bookings.tutor_id, reassigned_from, needs_reassignment=false y el tutor_id de las sesiones FUTURAS (candado de solape → 23P01). Crea el hilo del par nuevo, pasa al nuevo los recordatorios ya encolados y encola NTF-47 (booking_reassigned) al alumno y a los dos tutores con de_pago. El dinero no se toca (es de la academia).';


-- ── 4 · La regla de la baja, con la academia (RA-16/18) ────────────────────
-- Cuerpo íntegro de 20261017120000; lo nuevo va marcado «L2».
create or replace function public.politica_de_baja(p_booking uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid        uuid := (select auth.uid());
  v_bk         record;
  v_is_tutor   boolean;
  v_is_owner   boolean := false;   -- L2 · RA-18
  v_reasignada boolean := false;   -- L2 · RA-16
  v_empezada   boolean;
  v_earliest   timestamptz;
  v_pct        int;
  v_reagendada boolean := false;
  v_pay        record;
  v_prev       bigint := 0;
  v_total      bigint := 0;
  v_tramos     boolean := false;
  v_k          int;
begin
  select b.id, b.student_id, b.tutor_id, b.status, b.mandatory, b.academy_id,
         b.pricing_model, b.num_sessions, b.created_at, b.currency,
         b.reassigned_from, b.total_amount
    into v_bk
    from public.bookings b
   where b.id = p_booking
     and (b.student_id = v_uid or b.tutor_id = v_uid
          -- L2 · RA-18: el owner de la academia de la reserva (no suspendida).
          or (b.academy_id is not null and exists (
                select 1 from public.academies a
                 where a.id = b.academy_id and a.owner_id = v_uid
                   and a.status <> 'suspended')));
  if v_bk.id is null then
    return jsonb_build_object('permitida', false, 'motivo', 'reserva no cancelable o inexistente');
  end if;

  -- L2 · el owner actúa como la parte tutor (salvo que la reserva sea suya
  -- como alumno: entonces es alumno).
  v_is_owner := v_uid is distinct from v_bk.student_id
                and v_uid is distinct from v_bk.tutor_id;
  v_is_tutor := (v_uid = v_bk.tutor_id) or v_is_owner;
  -- Alguna fecha grupal no cancelada ya empezó (las que canceló el tutor no cuentan).
  v_empezada := exists (
    select 1 from public.sessions s
     where s.booking_id = p_booking and s.group_class_id is not null
       and s.status <> 'cancelled' and s.start_at <= now());

  -- M1 · el tutor puede sacar a alguien de un ciclo ya empezado (`in_progress`).
  if not (v_bk.status in ('pending_payment', 'pending_acceptance', 'confirmed')
          or (v_is_tutor and v_bk.pricing_model = 'group' and v_bk.status = 'in_progress')) then
    return jsonb_build_object('permitida', false, 'motivo', 'reserva no cancelable o inexistente');
  end if;

  -- RN-37 sobre la sesión más próxima aún agendada.
  select min(s.start_at) into v_earliest
    from public.sessions s
   where s.booking_id = p_booking and s.status = 'scheduled';

  -- L2 · RA-16 (D-2/D-3): reasignada y de pago → el alumno se va con el 100 %
  -- mientras no haya empezado la primera sesión pendiente. Gratis: nada cambia.
  v_reasignada := not v_is_tutor
                  and v_bk.reassigned_from is not null
                  and coalesce(v_bk.total_amount, 0) > 0
                  and v_earliest is not null and v_earliest > now();

  -- A · RA-24: una clase asignada por la academia no la cancela el alumno.
  -- L2 · D-2: salvo que se la hayan reasignado siendo de pago (manda RA-16).
  if not v_is_tutor and v_bk.mandatory and not v_reasignada then
    return jsonb_build_object('permitida', false, 'motivo',
      'Esta clase es obligatoria; habla con ' ||
      coalesce((select a.name from public.academies a where a.id = v_bk.academy_id), 'tu academia'));
  end if;

  -- G · RG-16: de un ciclo grupal el alumno solo se da de baja antes de la
  -- primera fecha (quien faltó a la primera sigue 'confirmed', no 'in_progress').
  if not v_is_tutor and v_empezada then
    return jsonb_build_object('permitida', false, 'motivo',
      'la clase ya empezó: ya no puedes darte de baja');
  end if;

  -- M1 · con el ciclo empezado y sin ninguna fecha suya por delante, sacarlo
  -- no devuelve ni cambia nada (dejaba el pago en «reembolso parcial» de 0).
  if v_is_tutor and v_bk.pricing_model = 'group' and v_empezada and not exists (
    select 1 from public.sessions s
     where s.booking_id = p_booking and s.status = 'scheduled' and s.start_at > now()
  ) then
    return jsonb_build_object('permitida', false, 'motivo',
      'A este alumno ya no le quedan fechas por delante.');
  end if;

  if v_is_tutor then
    v_pct := 100;
  elsif v_reasignada then
    v_pct := 100;                    -- L2 · RA-16
  elsif v_earliest is null or v_earliest - now() >= interval '24 hours' then
    v_pct := 100;
  else
    v_pct := 50;
  end if;

  -- G · RG-11: si el tutor movió una fecha DESPUÉS de que este alumno se
  -- inscribiera (M15), y la hora nueva no le sirve, se va con el 100 %.
  if not v_is_tutor and v_pct < 100 and exists (
    select 1 from public.sessions s
      join public.group_classes g on g.id = s.group_class_id
     where s.booking_id = p_booking and s.status = 'scheduled'
       and g.rescheduled_at is not null
       and g.rescheduled_at > v_bk.created_at
  ) then
    v_pct := 100;
    v_reagendada := true;
  end if;

  select p.status, p.gross_amount, coalesce(p.refunded_amount, 0) as refunded_amount
    into v_pay
    from public.payments p where p.booking_id = p_booking;

  if v_pay.status in ('paid', 'partially_refunded') then
    v_prev := v_pay.refunded_amount;
    if v_is_tutor and v_bk.pricing_model = 'group' and v_empezada then
      -- M1 · tramo de las fechas que faltan: las ya canceladas más las futuras.
      v_tramos := true;
      select count(*) filter (where s.status = 'cancelled'
                                 or (s.status = 'scheduled' and s.start_at > now()))
        into v_k
        from public.sessions s
       where s.booking_id = p_booking and s.group_class_id is not null;
      v_total := greatest(round(v_pay.gross_amount * v_k::numeric / greatest(v_bk.num_sessions, 1)),
                          v_prev);
      v_pct := round(100.0 * v_k / greatest(v_bk.num_sessions, 1));
    else
      -- A8 · el porcentaje sobre lo que aún no se ha devuelto.
      v_total := v_prev + round((v_pay.gross_amount - v_prev) * v_pct / 100.0);
    end if;
  elsif v_pay.status is not null and v_pay.status <> 'pending' then
    v_prev  := v_pay.refunded_amount;
    v_total := v_prev;
  end if;

  return jsonb_build_object(
    'permitida',       true,
    'motivo',          null,
    'es_tutor',        v_is_tutor,
    'pct',             v_pct,
    'reembolso_total', v_total,           -- acumulado EN PRECIO tras la baja
    'ya_devuelto',     v_prev,
    'a_devolver',      v_total - v_prev,  -- lo que se mueve ahora
    'tramos',          v_tramos,          -- M1: solo caen las fechas que faltan
    'reagendada',      v_reagendada,      -- RG-11 aplicó el 100 %
    'reasignada',      v_reasignada,      -- L2 · RA-16 aplicó el 100 %
    'es_academia',     v_is_owner,        -- L2 · RA-18: decide el owner
    'proxima',         v_earliest,
    'moneda',          v_bk.currency
  );
end;
$$;

comment on function public.politica_de_baja(uuid) is
  'M26 · la regla única de la baja de una reserva para quien la mira (alumno, tutor o —L2— owner de la academia de la reserva, que cuenta como tutor: RA-18, 100 %): si se permite, el porcentaje y cuánto se devuelve (A8: sobre lo que aún no se devolvió; M1: tramo de las fechas que faltan si el tutor saca a alguien de un ciclo empezado). L2 · RA-16: reasignada (reassigned_from) y de pago → el alumno 100 % hasta que empiece la primera sesión pendiente, aunque sea obligatoria (D-2/D-3). La usan cancel_booking y las pantallas de baja.';

revoke execute on function public.politica_de_baja(uuid) from public, anon;
grant  execute on function public.politica_de_baja(uuid) to authenticated;


-- ── 5 · Cancelar desde el portal (RA-18) ───────────────────────────────────
-- cancel_booking ya reconoce al owner por politica_de_baja; esta es la puerta
-- del portal: academia_puerta + que la reserva sea de ESA academia.
create or replace function public.academia_cancelar_reserva(
  p_academy uuid, p_booking uuid, p_motivo text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.academia_puerta(p_academy);

  if not exists (select 1 from public.bookings b
                  where b.id = p_booking and b.academy_id = p_academy) then
    raise exception 'esa reserva no es de esta academia' using errcode = '42501';
  end if;

  -- El admin de EY pasa la puerta («Ver como») pero no es la parte tutor:
  -- cancela desde /admin, con su propio flujo.
  if not exists (select 1 from public.academies a
                  where a.id = p_academy and a.owner_id = (select auth.uid())) then
    raise exception 'solo el administrador de la academia cancela desde el portal'
      using errcode = '42501';
  end if;

  return public.cancel_booking(p_booking, p_motivo);
end;
$$;

comment on function public.academia_cancelar_reserva(uuid, uuid, text) is
  'A3 · §5 Reservas · RA-18 · el owner cancela una reserva de su academia: cancel_booking con la regla de la cancelación por parte del tutor (politica_de_baja, 100 %). Mismo objeto devuelto que cancel_booking. needs_reassignment se limpia por el trigger bookings_limpia_sin_tutor.';


-- ── 6 · Reagendar: proponer, con el owner como parte tutor ─────────────────
-- Cuerpo íntegro de 20261009190000; lo nuevo va marcado «L2».
create or replace function public.proponer_reagenda(p_session_id uuid, p_new_start timestamp with time zone)
 returns uuid
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_uid  uuid := auth.uid();
  v_s    record;
  v_rol  text;
  v_dia  date := (p_new_start at time zone 'UTC')::date;
  v_id   uuid;
begin
  select se.id, se.booking_id, se.student_id, se.tutor_id, se.start_at, se.status,
         se.group_class_id, b.product_id, b.status as booking_status,
         b.mandatory, b.academy_id, b.needs_reassignment,
         -- L2 · la agenda del producto no sirve: reasignada (otro tutor que el
         -- del producto) o «Sin tutor» (el del producto salió, RA-17, y
         -- get_available_slots ya no le da huecos).
         (b.tutor_id is distinct from pr.tutor_id or b.needs_reassignment) as sin_agenda
    into v_s
    from public.sessions se
    join public.bookings b on b.id = se.booking_id
    join public.products pr on pr.id = b.product_id
   where se.id = p_session_id
     for update of se;

  if not found then
    raise exception 'No encontramos esa sesión.' using errcode = 'no_data_found';
  end if;

  v_rol := case v_uid when v_s.student_id then 'student' when v_s.tutor_id then 'tutor' end;
  -- L2 · RA-17: en una reserva «Sin tutor» el tutor de la sesión es el que la
  -- academia dio de baja: ya no es la parte tutor (si no, reagendaría y
  -- sacaría la reserva de la cola sin que la academia hiciera nada).
  if v_rol = 'tutor' and v_s.needs_reassignment then
    v_rol := null;
  end if;
  -- L2 · el owner de la academia de la reserva propone como la parte tutor.
  if v_rol is null and v_s.academy_id is not null and exists (
    select 1 from public.academies a
     where a.id = v_s.academy_id and a.owner_id = v_uid and a.status <> 'suspended'
  ) then
    v_rol := 'tutor';
  end if;
  if v_rol is null then
    raise exception 'No participas en esta sesión.' using errcode = 'insufficient_privilege';
  end if;

  -- G · RG-11: en una clase grupal nadie propone. El tutor mueve la fecha
  -- para todos con reagendar_clase_grupal.
  if v_s.group_class_id is not null then
    raise exception 'En una clase grupal la hora la cambia el tutor.';
  end if;

  -- A · RA-24: la obligatoria no la reagenda el alumno.
  if v_rol = 'student' and v_s.mandatory then
    raise exception 'Esta clase es obligatoria; habla con %',
      coalesce((select a.name from public.academies a where a.id = v_s.academy_id), 'tu academia');
  end if;

  if v_s.status <> 'scheduled' or v_s.booking_status not in ('confirmed', 'in_progress') then
    raise exception 'Esta sesión ya no se puede reagendar.';
  end if;

  -- §14: con al menos 24 h de antelación respecto de la hora PROGRAMADA.
  if v_s.start_at < now() + interval '24 hours' then
    raise exception 'Solo se puede reagendar con al menos 24 horas de anticipación.';
  end if;

  if p_new_start = v_s.start_at then
    raise exception 'Esa ya es la hora de la sesión.';
  end if;

  if not v_s.sin_agenda then
    -- La disponibilidad la decide la misma función que alimenta la reserva: un
    -- día a cada lado porque sus fechas son de pared del tutor, no UTC.
    if not exists (
      select 1
        from public.get_available_slots(v_s.product_id, v_dia - 1, v_dia + 1) g
       where g.slot_start = p_new_start
    ) then
      raise exception 'Ese horario ya no está disponible. Elige otro.';
    end if;
  else
    -- L2 · reasignada o «Sin tutor»: get_available_slots miraría la agenda del
    -- tutor del PRODUCTO, que ya no da esta clase. La hora nueva, con 24 h; el
    -- solape lo frena el candado al aceptar, y la otra parte decide.
    if p_new_start < now() + interval '24 hours' then
      raise exception 'La hora nueva tiene que estar al menos a 24 horas.';
    end if;
  end if;

  if exists (
    select 1 from public.session_reschedules r
     where r.session_id = p_session_id and r.status = 'pending' and r.proposed_by <> v_rol
  ) then
    raise exception 'Hay una propuesta de la otra parte esperando tu respuesta.';
  end if;

  update public.session_reschedules
     set status = 'withdrawn', responded_at = now()
   where session_id = p_session_id and status = 'pending';

  insert into public.session_reschedules (session_id, proposed_by, old_start_at, new_start_at)
  values (p_session_id, v_rol, v_s.start_at, p_new_start)
  returning id into v_id;

  perform public.enqueue_notification(
    case v_rol when 'student' then v_s.tutor_id else v_s.student_id end,
    'NTF-RSC', 'email', 'reschedule_requested',
    jsonb_build_object(
      'booking_id', v_s.booking_id,
      'session_id', v_s.id,
      'antes',      public.iso_utc(v_s.start_at),
      'propuesta',  public.iso_utc(p_new_start),
      'para',       case v_rol when 'student' then 'tutor' else 'student' end
    ),
    'RSC:' || v_id || ':requested'
  );

  return v_id;
end;
$function$;

comment on function public.proponer_reagenda(uuid, timestamptz) is
  '§14 · El alumno o el tutor de la sesión (L2: o el owner de la academia de la reserva, como parte tutor; en una reserva «Sin tutor» el tutor dado de baja ya no cuenta) propone moverla a p_new_start, que tiene que ser un hueco de get_available_slots (L2: en una reserva reasignada o «Sin tutor», solo 24 h de antelación; el solape lo frena el candado al aceptar). Exige 24 h de antelación sobre la hora actual. RA-24: el alumno no reagenda una obligatoria. Sustituye la propuesta pendiente propia; falla si hay una del otro. Avisa a la otra parte (reschedule_requested).';


-- ── 7 · Reagendar: responder, con el owner como parte tutor ────────────────
-- Cuerpo íntegro de 20260925120000; lo nuevo va marcado «L2».
create or replace function public.responder_reagenda(p_id uuid, p_acepta boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_r   record;
  v_s   record;
  v_rol text;
  v_estado text := case when p_acepta then 'accepted' else 'rejected' end;
begin
  select * into v_r from public.session_reschedules where id = p_id for update;
  if not found or v_r.status <> 'pending' then
    raise exception 'Esa propuesta ya no está pendiente.';
  end if;

  select se.id, se.booking_id, se.student_id, se.tutor_id, se.start_at, se.end_at, se.status,
         b.academy_id, b.needs_reassignment
    into v_s
    from public.sessions se
    join public.bookings b on b.id = se.booking_id
   where se.id = v_r.session_id
     for update of se;

  v_rol := case v_uid when v_s.student_id then 'student' when v_s.tutor_id then 'tutor' end;
  -- L2 · RA-17: en una reserva «Sin tutor» el tutor de la sesión es el que la
  -- academia dio de baja: ya no es la parte tutor (si no, reagendaría y
  -- sacaría la reserva de la cola sin que la academia hiciera nada).
  if v_rol = 'tutor' and v_s.needs_reassignment then
    v_rol := null;
  end if;
  -- L2 · el owner de la academia de la reserva responde como la parte tutor.
  if v_rol is null and v_s.academy_id is not null and exists (
    select 1 from public.academies a
     where a.id = v_s.academy_id and a.owner_id = v_uid and a.status <> 'suspended'
  ) then
    v_rol := 'tutor';
  end if;
  -- Responde la OTRA parte: quien propuso no se acepta a sí mismo.
  if v_rol is null or v_rol = v_r.proposed_by then
    raise exception 'Esta propuesta no te toca responderla.' using errcode = 'insufficient_privilege';
  end if;

  if p_acepta then
    if v_s.status <> 'scheduled' or v_s.start_at <> v_r.old_start_at
       or v_s.start_at <= now() or v_r.new_start_at <= now() then
      raise exception 'La sesión cambió o la hora propuesta ya pasó. Pide una propuesta nueva.';
    end if;

    -- La duración se conserva; el solape con otras clases lo frena la
    -- exclusión `sessions_sin_solape_por_tutor`.
    update public.sessions
       set start_at = v_r.new_start_at,
           end_at   = v_r.new_start_at + (v_s.end_at - v_s.start_at)
     where id = v_s.id;

    -- Recordatorios de la hora vieja: fuera de su clave, y los que no salieron,
    -- a `failed`. Ver la cabecera de 20260925120000.
    update public.notifications
       set idempotency_key = idempotency_key || ':movida:' || p_id,
           status = case when status = 'pending' then 'failed'::public.notification_status
                         else status end
     where idempotency_key in (
       'NTF-11:session:' || v_s.id || ':student', 'NTF-11:session:' || v_s.id || ':tutor',
       'NTF-08:session:' || v_s.id || ':student', 'NTF-08:session:' || v_s.id || ':tutor'
     );

    -- L2 · RA-17: reagendada, deja de estar «Sin tutor: reasignar».
    update public.bookings b
       set needs_reassignment = false
     where b.id = v_s.booking_id and b.needs_reassignment;
  end if;

  update public.session_reschedules
     set status = v_estado, responded_at = now()
   where id = p_id;

  perform public.enqueue_notification(
    case v_r.proposed_by when 'student' then v_s.student_id else v_s.tutor_id end,
    'NTF-RSC', 'email',
    case when p_acepta then 'reschedule_accepted' else 'reschedule_rejected' end,
    jsonb_build_object(
      'booking_id', v_s.booking_id,
      'session_id', v_s.id,
      'antes',      public.iso_utc(v_r.old_start_at),
      'propuesta',  public.iso_utc(v_r.new_start_at),
      'para',       v_r.proposed_by
    ),
    'RSC:' || p_id || ':' || v_estado
  );
end;
$$;

comment on function public.responder_reagenda(uuid, boolean) is
  '§14 · La parte que NO propuso (L2: el owner de la academia de la reserva cuenta como parte tutor; en una reserva «Sin tutor» el tutor dado de baja ya no lo es) acepta (mueve sessions.start_at/end_at conservando la duración, reencola los recordatorios y —L2, RA-17— limpia needs_reassignment) o rechaza (la sesión no se toca). Avisa a quien propuso.';


-- ── 8 · Google Calendar: el tutor anterior pierde el evento ────────────────
-- Cuerpo íntegro de 20261009150000 + una tercera rama.
create or replace function public.google_calendar_eventos(p_sesiones uuid[], p_user uuid default null::uuid)
 returns table(session_id uuid, booking_id uuid, user_id uuid, soy_tutor boolean, refresh_token text, start_at timestamp with time zone, end_at timestamp with time zone, estado text, titulo text, con text)
 language sql
 stable security definer
 set search_path to ''
as $function$
  -- 1:1, y el ALUMNO de una grupal: una fila por sesión, como siempre.
  (select s.id,
         s.booking_id,
         g.user_id,
         g.user_id = s.tutor_id,
         g.refresh_token,
         s.start_at,
         s.end_at,
         case
           when s.status = 'cancelled'
             or b.status in ('cancelled', 'refunded', 'pending_payment') then 'cancelada'
           when b.status = 'pending_acceptance'                           then 'tentativa'
           else 'confirmada'
         end,
         pr.title,
         public.mask_person_name(
           case when g.user_id = s.tutor_id then stu.full_name else tut.full_name end
         )
    from public.sessions s
    join public.bookings b  on b.id  = s.booking_id
    join public.products pr on pr.id = b.product_id
    join public.google_calendar_connections g
      on g.user_id in (s.student_id, s.tutor_id)
    left join public.profiles tut on tut.id = s.tutor_id
    left join public.profiles stu on stu.id = s.student_id
   where (p_user is null or g.user_id = p_user)
     -- G · el tutor de una grupal va abajo, una vez por fecha
     and (s.group_class_id is null or g.user_id = s.student_id)
     and (
       s.id = any(p_sesiones)
       or (p_sesiones is null and p_user is not null and s.start_at > now())
     )
   limit 500)

  union all

  -- G · el TUTOR de una grupal: UN evento por fecha, con el id de la fecha.
  -- Su estado es el de la FECHA: la baja de un alumno no le cancela la clase.
  -- Existe aunque no haya inscritos: publicarla ya le ocupa la hora (RG-05).
  -- Llega por el id de la fecha (trigger de group_classes) o por el de la
  -- sesión de cualquier inscrito (triggers de sessions/bookings).
  (select gc.id,
         null::uuid,
         g.user_id,
         true,
         g.refresh_token,
         gc.start_at,
         gc.end_at,
         case when gc.status = 'cancelled' then 'cancelada' else 'confirmada' end,
         pr.title,
         null::text
    from public.group_classes gc
    join public.products pr on pr.id = gc.product_id
    join public.google_calendar_connections g on g.user_id = gc.tutor_id
   where (p_user is null or g.user_id = p_user)
     and (
       gc.id = any(p_sesiones)
       or exists (select 1 from public.sessions s
                   where s.group_class_id = gc.id and s.id = any(p_sesiones))
       or (p_sesiones is null and p_user is not null and gc.start_at > now())
     )
   limit 500)

  union all

  -- L2 · RA-15: el tutor ANTERIOR de una reserva reasignada. Su evento lleva
  -- el mismo id (el de la sesión) en SU calendario: se le manda `cancelada`
  -- para que el PUT lo borre. Solo cuando llega la sesión por id (el trigger),
  -- nunca en el volcado inicial: ahí no hay nada suyo que crear.
  (select s.id,
         s.booking_id,
         g.user_id,
         true,
         g.refresh_token,
         s.start_at,
         s.end_at,
         'cancelada'::text,
         pr.title,
         null::text
    from public.sessions s
    join public.bookings b  on b.id  = s.booking_id
    join public.products pr on pr.id = b.product_id
    join public.google_calendar_connections g on g.user_id = b.reassigned_from
   where b.reassigned_from is not null
     and s.group_class_id is null
     and g.user_id is distinct from s.tutor_id
     and g.user_id is distinct from s.student_id
     and (p_user is null or g.user_id = p_user)
     and s.id = any(p_sesiones)
   limit 500)
$function$;

comment on function public.google_calendar_eventos(uuid[], uuid) is
  'Estado que debe tener cada evento de Google Calendar para unas sesiones, por participante conectado (G: el tutor de una grupal, una vez por fecha; L2: el tutor anterior de una reserva reasignada recibe la sesión como cancelada). Solo service_role: devuelve el refresh token (cifrado).';

create or replace function public.avisar_google_calendar()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_ids    uuid[];
  v_url    text;
  v_secret text;
  v_bypass text;
  v_cab    jsonb;
begin
  if tg_table_name = 'group_classes' then
    -- G · la fecha grupal viaja con su propio id (ver google_calendar_eventos).
    if not exists (select 1 from public.google_calendar_connections g
                    where g.user_id = new.tutor_id) then
      return null;
    end if;
    v_ids := array[new.id];
  elsif tg_table_name = 'sessions' then
    v_ids := array[new.id];
  else
    select array_agg(s.id) into v_ids
      from public.sessions s where s.booking_id = new.id;
  end if;

  -- Sin nadie conectado no se llama a nadie: es el caso de casi todas las filas.
  -- L2 · cuenta también el tutor ANTERIOR de una reserva reasignada, que tiene
  -- un evento que borrar.
  if tg_table_name <> 'group_classes' then
  select array_agg(s.id) into v_ids
    from public.sessions s
    join public.bookings b on b.id = s.booking_id
   where s.id = any(v_ids)
     and exists (select 1 from public.google_calendar_connections g
                  where g.user_id in (s.student_id, s.tutor_id)
                     or g.user_id = b.reassigned_from);
  end if;
  if v_ids is null then
    return null;
  end if;

  select decrypted_secret into v_url    from vault.decrypted_secrets where name = 'ey_site_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'ey_cron_secret';
  select decrypted_secret into v_bypass from vault.decrypted_secrets where name = 'ey_vercel_bypass';
  if v_url is null or v_secret is null then
    raise warning 'avisar_google_calendar: falta ey_site_url o ey_cron_secret en el vault';
    return null;
  end if;

  v_cab := jsonb_build_object('Authorization', 'Bearer ' || v_secret,
                              'Content-Type',  'application/json');
  if v_bypass is not null then
    v_cab := v_cab || jsonb_build_object('x-vercel-protection-bypass', v_bypass);
  end if;

  perform net.http_post(
    url     := v_url || '/api/calendario/google/sync',
    body    := jsonb_build_object('sesiones', v_ids),
    headers := v_cab,
    timeout_milliseconds := 30000
  );
  return null;
exception when others then
  -- ⚠️ Un calendario de terceros JAMÁS tumba una reserva, un pago o un
  -- reagendado: el fallo se queda en el log de Postgres y la sesión sigue.
  raise warning 'avisar_google_calendar: %', sqlerrm;
  return null;
end;
$function$;

-- El trigger de sessions ahora también salta al cambiar el tutor (reasignar).
drop trigger if exists sessions_google_calendar on public.sessions;
create trigger sessions_google_calendar
  after insert or update of start_at, end_at, status, tutor_id on public.sessions
  for each row execute function public.avisar_google_calendar();


-- ── 9 · Grants ─────────────────────────────────────────────────────────────
revoke execute on function public.academia_reasignar_reserva(uuid, uuid, uuid) from public, anon;
revoke execute on function public.academia_cancelar_reserva(uuid, uuid, text)  from public, anon;
grant  execute on function public.academia_reasignar_reserva(uuid, uuid, uuid) to authenticated;
grant  execute on function public.academia_cancelar_reserva(uuid, uuid, text)  to authenticated;
