-- ============================================================================
-- Enséñame Ya — L2 · horarios del tutor de academia y días libres (RA-14)
--
-- ── POR QUÉ ────────────────────────────────────────────────────────────────
-- `docs/REQUERIMIENTOS.md` RA-14 y §5 «Horarios»: el horario de un tutor de
-- academia lo pone la ACADEMIA; el tutor solo PIDE días libres y la academia
-- los acepta (se crea el bloqueo) o los rechaza. Plan:
-- `docs/PLAN-CIERRE-ACADEMIAS.md` §3 Lote 2, migración 1. Este lote es el
-- dueño único de las políticas de `availability_*` (§3 Lote 2, cabecera).
--
-- ── LO QUE HAY QUE SABER ───────────────────────────────────────────────────
-- · `academia_guardar_horario` NO borra y reinserta: cada regla con `id` es un
--   UPDATE, sin `id` es un INSERT, y solo se borra lo que viene en
--   `reglas_borrar`. Borrar una regla arrastra sus enlaces de
--   `product_availability_rules` (FK `on delete cascade`,
--   `20260817200000:75-78`) y, si era la única de una oferta, la oferta pasa a
--   ofrecerse en TODA la agenda del tutor. Es la misma semántica de operaciones
--   sueltas que usa hoy `tutor/availability/availability-manager.tsx` (update
--   al editar, insert al crear y al copiar, delete con aviso), para que la
--   pantalla de la academia reuse esos componentes con una prop `guardar`.
--   NO es «estado completo + diff»: con dos pestañas abiertas un diff borraría
--   lo que la otra acaba de crear.
-- · El SOLAPE entre franjas activas del mismo día se rechaza en servidor para
--   las franjas que esta llamada toca. Las viejas que ya se pisan se quedan
--   como están (la tabla no tiene `exclude`, ver la nota de
--   `availability-manager.tsx` en `guardarFranja`).
-- · «Tutor ACTIVO de la academia» = `tutor_profiles.academy_id = p_academy` y
--   `approval_status in ('pending','approved')`. Suspendido (baja RA-17,
--   `20261209160100` §6) o rechazado no: su agenda ya no se administra.
-- · El cierre de escritura directa mira `tutor_profiles.academy_id is not null`
--   y NADA MÁS: el tutor independiente (academy_id nulo) sigue exactamente
--   igual. Un tutor dado de baja por su academia conserva `academy_id`
--   (`20261209160100`, cabecera de la baja) y tampoco escribe: su agenda ya no
--   vende nada. `soy_tutor_de_academia()` es security definer para no depender
--   de la RLS de `tutor_profiles` dentro de una política.
-- · `product_availability_rules` NO es de esta migración: sus políticas las
--   reescribe `20261209170100` (ofertas) con el resto de tablas hijas de
--   `products`. Ver la sección 3.
-- · `availability_requests` gana `decision_reason` (el motivo de la academia,
--   que viaja en NTF-46) y `exception_id` (el bloqueo que nació al aceptar).
--   La FK nueva va a `availability_exceptions`, no a `profiles`: no añade
--   ambigüedad de embeds (regla 10). Las dos FK a profiles siguen siendo dos.
-- · Notificaciones: NTF-45 `academy_day_off_requested` al owner_id;
--   NTF-46 `academy_day_off_accepted` / `academy_day_off_rejected` al tutor.
--   ⚠️ Sus textos y destinos en `src/lib/notifications.ts` (y el correo) NO
--   están en esta migración: sin ellos la campana cae al respaldo genérico.
-- · Ninguna función de cron se toca (regla 11). Funciones NUEVAS: ninguna
--   existía (`grep` vacío antes de esta migración), `create or replace` no crea
--   sobrecargas. Si alguna cambia de argumentos: drop + create (regla 12).
-- · Tras aplicar: `npm run db:types` (columnas nuevas y cuatro funciones).
-- ============================================================================


-- ── 0 · availability_requests: el motivo y el bloqueo ───────────────────────
alter table public.availability_requests
  add column if not exists decision_reason text
    check (decision_reason is null or char_length(decision_reason) <= 500),
  add column if not exists exception_id uuid
    constraint availability_requests_exception_id_fkey
      references public.availability_exceptions (id) on delete set null;

comment on column public.availability_requests.decision_reason is
  'RA-14 · lo que la academia le dice al tutor al aceptar o rechazar. Viaja en el payload de NTF-46.';
comment on column public.availability_requests.exception_id is
  'RA-14 · el availability_exceptions (block) que creó academia_resolver_peticion al aceptar. NULL si se rechazó o si alguien borró el bloqueo después.';


-- ── 1 · Helper: ¿el usuario actual es tutor de alguna academia? ─────────────
create or replace function public.soy_tutor_de_academia()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.tutor_profiles tp
                  where tp.profile_id = (select auth.uid())
                    and tp.academy_id is not null)
$$;

comment on function public.soy_tutor_de_academia() is
  'RA-14 · true si el usuario actual tiene tutor_profiles.academy_id no nulo (activo, pendiente o dado de baja). Lo usan las políticas de escritura de availability_rules/availability_exceptions: el horario de un tutor de academia lo escribe la academia por academia_guardar_horario.';

revoke execute on function public.soy_tutor_de_academia() from public, anon;
grant  execute on function public.soy_tutor_de_academia() to authenticated;


-- ── 2 · Cierre de la escritura directa (copia de 20260709130000:76-112) ─────
drop policy if exists "availability_rules_insert_own" on public.availability_rules;
create policy "availability_rules_insert_own"
  on public.availability_rules for insert to authenticated
  with check ( (select auth.uid()) = tutor_id and not (select public.soy_tutor_de_academia()) );

drop policy if exists "availability_rules_update_own" on public.availability_rules;
create policy "availability_rules_update_own"
  on public.availability_rules for update to authenticated
  using      ( (select auth.uid()) = tutor_id and not (select public.soy_tutor_de_academia()) )
  with check ( (select auth.uid()) = tutor_id and not (select public.soy_tutor_de_academia()) );

drop policy if exists "availability_rules_delete_own" on public.availability_rules;
create policy "availability_rules_delete_own"
  on public.availability_rules for delete to authenticated
  using ( (select auth.uid()) = tutor_id and not (select public.soy_tutor_de_academia()) );

drop policy if exists "availability_exceptions_insert_own" on public.availability_exceptions;
create policy "availability_exceptions_insert_own"
  on public.availability_exceptions for insert to authenticated
  with check ( (select auth.uid()) = tutor_id and not (select public.soy_tutor_de_academia()) );

drop policy if exists "availability_exceptions_update_own" on public.availability_exceptions;
create policy "availability_exceptions_update_own"
  on public.availability_exceptions for update to authenticated
  using      ( (select auth.uid()) = tutor_id and not (select public.soy_tutor_de_academia()) )
  with check ( (select auth.uid()) = tutor_id and not (select public.soy_tutor_de_academia()) );

drop policy if exists "availability_exceptions_delete_own" on public.availability_exceptions;
create policy "availability_exceptions_delete_own"
  on public.availability_exceptions for delete to authenticated
  using ( (select auth.uid()) = tutor_id and not (select public.soy_tutor_de_academia()) );

comment on policy "availability_rules_insert_own" on public.availability_rules is
  'RA-14 (L2) · el tutor INDEPENDIENTE escribe su horario. El de academia no (tutor_profiles.academy_id no nulo): lo hace la academia por academia_guardar_horario.';
comment on policy "availability_rules_update_own" on public.availability_rules is
  'RA-14 (L2) · ídem: solo el tutor independiente.';
comment on policy "availability_rules_delete_own" on public.availability_rules is
  'RA-14 (L2) · ídem: solo el tutor independiente.';
comment on policy "availability_exceptions_insert_own" on public.availability_exceptions is
  'RA-14 (L2) · el tutor independiente se bloquea o abre días. El de academia los PIDE (tutor_pedir_dia_libre) y la academia decide.';
comment on policy "availability_exceptions_update_own" on public.availability_exceptions is
  'RA-14 (L2) · ídem: solo el tutor independiente.';
comment on policy "availability_exceptions_delete_own" on public.availability_exceptions is
  'RA-14 (L2) · ídem: solo el tutor independiente.';


-- ── 3 · product_availability_rules: NO se toca aquí ──────────────────────
-- Sus políticas las reescribe UNA sola migración: `20261209170100` (ofertas),
-- junto a las demás tablas hijas de `products`. Antes esta sección también las
-- creaba y dejaba dos INSERT permisivos iguales (`_insert_own` de aquí y
-- `_write_own` de allí) que se combinan con OR: tocar uno solo dejaría el otro
-- abierto. Un dueño por política.


-- ── 4 · academia_guardar_horario ────────────────────────────────────────────
-- p_cambios (jsonb, todas las claves opcionales):
--   reglas             [{id?, weekday 0-6, start_time 'HH:MM', end_time 'HH:MM', is_active?}]
--                      con id → UPDATE de esa franja; sin id → INSERT.
--   reglas_borrar      [uuid]  → DELETE (arrastra sus enlaces a ofertas).
--   excepciones        [{id?, date 'YYYY-MM-DD', type 'block'|'open', start_time?, end_time?, reason?}]
--   excepciones_borrar [uuid]
-- Primero los borrados, luego las escrituras: mover una franja encima de otra
-- que se borra en la misma llamada no da solape.
-- Devuelve {reglas: [id…], excepciones: [id…]} en el orden recibido.
create or replace function public.academia_guardar_horario(p_academy uuid, p_tutor uuid, p_cambios jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_el      jsonb;
  v_id      uuid;
  v_ids     uuid[];
  v_n       integer;
  v_reglas  uuid[] := '{}';
  v_excs    uuid[] := '{}';
  v_wd      smallint;
  v_desde   time;
  v_hasta   time;
  v_tipo    public.availability_exception_type;
begin
  perform public.academia_puerta(p_academy);

  perform 1 from public.tutor_profiles tp
   where tp.profile_id = p_tutor
     and tp.academy_id = p_academy
     and tp.approval_status in ('pending', 'approved')
   for update;
  if not found then
    raise exception 'ese tutor no es un tutor activo de esta academia' using errcode = '42501';
  end if;

  if p_cambios is null or jsonb_typeof(p_cambios) <> 'object' then
    raise exception 'datos no válidos' using errcode = '22023';
  end if;
  if (p_cambios ? 'reglas'             and jsonb_typeof(p_cambios->'reglas') <> 'array')
  or (p_cambios ? 'reglas_borrar'      and jsonb_typeof(p_cambios->'reglas_borrar') <> 'array')
  or (p_cambios ? 'excepciones'        and jsonb_typeof(p_cambios->'excepciones') <> 'array')
  or (p_cambios ? 'excepciones_borrar' and jsonb_typeof(p_cambios->'excepciones_borrar') <> 'array') then
    raise exception 'reglas, reglas_borrar, excepciones y excepciones_borrar tienen que ser listas'
      using errcode = '22023';
  end if;

  -- ── Borrados ──
  if jsonb_array_length(coalesce(p_cambios->'reglas_borrar', '[]'::jsonb)) > 0 then
    select array_agg(distinct x.v::uuid) into v_ids
      from jsonb_array_elements_text(p_cambios->'reglas_borrar') as x(v);
    delete from public.availability_rules r
     where r.id = any (v_ids) and r.tutor_id = p_tutor;
    get diagnostics v_n = row_count;
    if v_n <> cardinality(v_ids) then
      raise exception 'alguna franja no es de este tutor' using errcode = '42501';
    end if;
  end if;

  if jsonb_array_length(coalesce(p_cambios->'excepciones_borrar', '[]'::jsonb)) > 0 then
    select array_agg(distinct x.v::uuid) into v_ids
      from jsonb_array_elements_text(p_cambios->'excepciones_borrar') as x(v);
    delete from public.availability_exceptions e
     where e.id = any (v_ids) and e.tutor_id = p_tutor;
    get diagnostics v_n = row_count;
    if v_n <> cardinality(v_ids) then
      raise exception 'alguna excepción no es de este tutor' using errcode = '42501';
    end if;
  end if;

  -- ── Reglas: update por id, insert sin id. Nunca borrar + crear. ──
  for v_el in select * from jsonb_array_elements(coalesce(p_cambios->'reglas', '[]'::jsonb))
  loop
    v_wd    := (v_el->>'weekday')::smallint;
    v_desde := nullif(v_el->>'start_time', '')::time;
    v_hasta := nullif(v_el->>'end_time', '')::time;
    if v_wd is null or v_wd not between 0 and 6 then
      raise exception 'el día de la semana va de 0 (domingo) a 6' using errcode = '22023';
    end if;
    if v_desde is null or v_hasta is null or v_hasta <= v_desde then
      raise exception 'la hora de fin debe ser mayor a la de inicio' using errcode = 'check_violation';
    end if;

    if nullif(v_el->>'id', '') is not null then
      update public.availability_rules r
         set weekday    = v_wd,
             start_time = v_desde,
             end_time   = v_hasta,
             is_active  = coalesce((v_el->>'is_active')::boolean, r.is_active)
       where r.id = (v_el->>'id')::uuid and r.tutor_id = p_tutor
      returning r.id into v_id;
      if v_id is null then
        raise exception 'esa franja no es de este tutor' using errcode = '42501';
      end if;
    else
      insert into public.availability_rules (tutor_id, weekday, start_time, end_time, is_active)
      values (p_tutor, v_wd, v_desde, v_hasta, coalesce((v_el->>'is_active')::boolean, true))
      returning id into v_id;
    end if;
    v_reglas := v_reglas || v_id;
    v_id := null;
  end loop;

  -- Solape: ninguna franja ACTIVA tocada aquí puede pisar otra activa del
  -- mismo día (las viejas que ya se pisan entre sí no se miran).
  if exists (
    select 1
      from public.availability_rules a
      join public.availability_rules b
        on b.tutor_id = a.tutor_id and b.weekday = a.weekday and b.id <> a.id
       and b.is_active and b.start_time < a.end_time and a.start_time < b.end_time
     where a.id = any (v_reglas) and a.is_active) then
    raise exception 'ya hay horas abiertas ese día dentro de ese bloque' using errcode = 'check_violation';
  end if;

  -- ── Excepciones ──
  for v_el in select * from jsonb_array_elements(coalesce(p_cambios->'excepciones', '[]'::jsonb))
  loop
    if nullif(v_el->>'date', '') is null then
      raise exception 'falta la fecha de la excepción' using errcode = '22023';
    end if;
    if coalesce(v_el->>'type', '') not in ('block', 'open') then
      raise exception 'el tipo de excepción es block u open' using errcode = '22023';
    end if;
    v_tipo  := (v_el->>'type')::public.availability_exception_type;
    v_desde := nullif(v_el->>'start_time', '')::time;
    v_hasta := nullif(v_el->>'end_time', '')::time;
    if (v_desde is null) <> (v_hasta is null) or (v_desde is not null and v_hasta <= v_desde) then
      raise exception 'indica hora de inicio y fin (fin mayor), o deja ambas vacías'
        using errcode = 'check_violation';
    end if;

    if nullif(v_el->>'id', '') is not null then
      update public.availability_exceptions e
         set date       = (v_el->>'date')::date,
             type       = v_tipo,
             start_time = v_desde,
             end_time   = v_hasta,
             reason     = nullif(btrim(v_el->>'reason'), '')
       where e.id = (v_el->>'id')::uuid and e.tutor_id = p_tutor
      returning e.id into v_id;
      if v_id is null then
        raise exception 'esa excepción no es de este tutor' using errcode = '42501';
      end if;
    else
      insert into public.availability_exceptions (tutor_id, date, type, start_time, end_time, reason)
      values (p_tutor, (v_el->>'date')::date, v_tipo, v_desde, v_hasta,
              nullif(btrim(v_el->>'reason'), ''))
      returning id into v_id;
    end if;
    v_excs := v_excs || v_id;
    v_id := null;
  end loop;

  return jsonb_build_object('reglas', to_jsonb(v_reglas), 'excepciones', to_jsonb(v_excs));
end;
$$;

comment on function public.academia_guardar_horario(uuid, uuid, jsonb) is
  'A3 · §5 Horarios · RA-14 · la academia escribe la agenda de un tutor ACTIVO suyo (academy_id = p_academy, pending/approved). p_cambios: reglas [{id?,weekday,start_time,end_time,is_active?}] (con id UPDATE, sin id INSERT), reglas_borrar [uuid], excepciones [{id?,date,type,start_time?,end_time?,reason?}], excepciones_borrar [uuid]. NUNCA borra y reinserta: el on delete cascade vaciaría product_availability_rules. Rechaza solapes de las franjas activas que toca. Devuelve {reglas:[id], excepciones:[id]}.';


-- ── 5 · tutor_pedir_dia_libre (el propio tutor de academia) ─────────────────
create or replace function public.tutor_pedir_dia_libre(
  p_fecha  date,
  p_desde  time default null,
  p_hasta  time default null,
  p_motivo text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid     uuid := (select auth.uid());
  v_academy uuid;
  v_owner   uuid;
  v_nombre  text;
  v_tutor   text;
  v_tz      text;
  v_id      uuid;
begin
  if v_uid is null then
    raise exception 'inicia sesión' using errcode = '42501';
  end if;

  select tp.academy_id, coalesce(tp.display_name, p.full_name), p.timezone
    into v_academy, v_tutor, v_tz
    from public.tutor_profiles tp
    join public.profiles p on p.id = tp.profile_id
   where tp.profile_id = v_uid
     and tp.academy_id is not null
     and tp.approval_status in ('pending', 'approved');
  if v_academy is null then
    raise exception 'solo un tutor activo de una academia pide días libres' using errcode = '42501';
  end if;
  -- Academia suspendida: academia_puerta no deja al owner resolver, así que la
  -- petición quedaría colgada y el aviso NTF-45 iría a quien no puede actuar.
  if exists (select 1 from public.academies a
              where a.id = v_academy and a.status = 'suspended') then
    raise exception 'tu academia está suspendida: no admite peticiones ahora' using errcode = '42501';
  end if;

  if p_fecha is null then
    raise exception 'elige una fecha' using errcode = '22023';
  end if;
  if p_fecha < (now() at time zone coalesce(v_tz, 'UTC'))::date then
    raise exception 'esa fecha ya pasó' using errcode = 'check_violation';
  end if;
  if (p_desde is null) <> (p_hasta is null) or (p_desde is not null and p_hasta <= p_desde) then
    raise exception 'indica hora de inicio y fin (fin mayor), o deja ambas vacías' using errcode = 'check_violation';
  end if;
  if p_motivo is not null and char_length(p_motivo) > 500 then
    raise exception 'el motivo admite hasta 500 caracteres' using errcode = 'check_violation';
  end if;

  -- Idempotente: la misma petición pendiente no se duplica ni vuelve a avisar.
  select r.id into v_id
    from public.availability_requests r
   where r.tutor_id = v_uid and r.academy_id = v_academy and r.status = 'pending'
     and r.date = p_fecha
     and r.start_time is not distinct from p_desde
     and r.end_time   is not distinct from p_hasta
   limit 1;
  if v_id is not null then
    return v_id;
  end if;

  insert into public.availability_requests (tutor_id, academy_id, date, start_time, end_time, reason)
  values (v_uid, v_academy, p_fecha, p_desde, p_hasta, nullif(btrim(p_motivo), ''))
  returning id into v_id;

  select a.owner_id, a.name into v_owner, v_nombre
    from public.academies a where a.id = v_academy;

  -- NTF-45 · al administrador. Sin owner (draft) no se encola: no hay a quién.
  perform public.enqueue_notification(
    v_owner, 'NTF-45', 'email', 'academy_day_off_requested',
    jsonb_build_object('academy_id', v_academy, 'academia', v_nombre,
                       'request_id', v_id, 'tutor_id', v_uid, 'tutor', v_tutor,
                       'fecha', p_fecha, 'desde', p_desde, 'hasta', p_hasta),
    'NTF-45:request:' || v_id);

  return v_id;
end;
$$;

comment on function public.tutor_pedir_dia_libre(date, time, time, text) is
  'RA-14 · el tutor de academia (activo, academy_id no nulo) pide un día libre o un rango en availability_requests. La academia sale de su tutor_profiles, no de un argumento. Academia no suspendida (el owner no podría resolver). Fecha no pasada en su zona horaria; misma petición pendiente → devuelve la existente sin re-avisar. Encola NTF-45 al owner_id.';


-- ── 6 · academia_resolver_peticion ──────────────────────────────────────────
create or replace function public.academia_resolver_peticion(
  p_academy uuid,
  p_request uuid,
  p_aceptar boolean,
  p_motivo  text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_req    public.availability_requests%rowtype;
  v_exc    uuid;
  v_nombre text;
  v_motivo text := nullif(btrim(p_motivo), '');
  v_activo boolean;
  v_tz     text;
begin
  perform public.academia_puerta(p_academy);

  if p_aceptar is null then
    raise exception 'di si se acepta o se rechaza' using errcode = '22023';
  end if;
  if v_motivo is not null and char_length(v_motivo) > 500 then
    raise exception 'el motivo admite hasta 500 caracteres' using errcode = 'check_violation';
  end if;

  select * into v_req
    from public.availability_requests r
   where r.id = p_request and r.academy_id = p_academy
   for update;
  if not found then
    -- Misma respuesta para «no existe» y «es de otra academia» (aislamiento).
    raise exception 'esa petición no es de esta academia' using errcode = '42501';
  end if;
  if v_req.status <> 'pending' then
    raise exception 'esa petición ya se resolvió' using errcode = 'check_violation';
  end if;

  -- ¿Sigue siendo tutor ACTIVO de esta academia? (baja RA-17 = suspended, que
  -- conserva academy_id). Rechazar se deja siempre, para vaciar la bandeja;
  -- aceptar no: crearía un bloqueo en la agenda de quien ya no es de la casa.
  select (tp.academy_id = p_academy and tp.approval_status in ('pending', 'approved')),
         p.timezone
    into v_activo, v_tz
    from public.tutor_profiles tp
    join public.profiles p on p.id = tp.profile_id
   where tp.profile_id = v_req.tutor_id;
  v_activo := coalesce(v_activo, false);

  if p_aceptar then
    if not v_activo then
      raise exception 'ese tutor ya no es un tutor activo de esta academia: solo se puede rechazar'
        using errcode = '42501';
    end if;
    if v_req.date < (now() at time zone coalesce(v_tz, 'UTC'))::date then
      raise exception 'esa fecha ya pasó: solo se puede rechazar' using errcode = 'check_violation';
    end if;

    insert into public.availability_exceptions (tutor_id, date, type, start_time, end_time, reason)
    values (v_req.tutor_id, v_req.date, 'block', v_req.start_time, v_req.end_time,
            coalesce(v_req.reason, 'Día libre aprobado por la academia'))
    returning id into v_exc;
  end if;

  update public.availability_requests r
     set status          = case when p_aceptar then 'accepted' else 'rejected' end,
         decided_by      = (select auth.uid()),
         decided_at      = now(),
         decision_reason = v_motivo,
         exception_id    = v_exc
   where r.id = v_req.id;

  select a.name into v_nombre from public.academies a where a.id = p_academy;

  -- NTF-46 · al tutor, solo si sigue en la academia: a un ex-tutor no se le
  -- avisa de la agenda que ya no tiene.
  if v_activo then
    perform public.enqueue_notification(
      v_req.tutor_id, 'NTF-46', 'email',
      case when p_aceptar then 'academy_day_off_accepted' else 'academy_day_off_rejected' end,
      jsonb_build_object('academy_id', p_academy, 'academia', v_nombre,
                         'request_id', v_req.id, 'aceptada', p_aceptar, 'motivo', v_motivo,
                         'fecha', v_req.date, 'desde', v_req.start_time, 'hasta', v_req.end_time),
      'NTF-46:request:' || v_req.id);
  end if;

  return v_exc;
end;
$$;

comment on function public.academia_resolver_peticion(uuid, uuid, boolean, text) is
  'A3 · §5 Horarios · RA-14 · la academia acepta o rechaza una petición pending SUYA. Aceptar crea el availability_exceptions block (fecha y rango de la petición) y lo enlaza en exception_id. p_motivo queda en decision_reason. Aceptar exige que el tutor siga activo en la academia (academy_id = p_academy, pending/approved) y que la fecha no haya pasado en su zona horaria; rechazar se permite siempre para vaciar la bandeja. Encola NTF-46 al tutor solo si sigue activo. Devuelve el id del bloqueo (NULL si se rechaza). No toca reservas ya hechas ese día.';


-- ── Grants ──────────────────────────────────────────────────────────────────
revoke execute on function public.academia_guardar_horario(uuid, uuid, jsonb)            from public, anon;
revoke execute on function public.tutor_pedir_dia_libre(date, time, time, text)          from public, anon;
revoke execute on function public.academia_resolver_peticion(uuid, uuid, boolean, text)  from public, anon;

grant execute on function public.academia_guardar_horario(uuid, uuid, jsonb)            to authenticated;
grant execute on function public.tutor_pedir_dia_libre(date, time, time, text)          to authenticated;
grant execute on function public.academia_resolver_peticion(uuid, uuid, boolean, text)  to authenticated;
