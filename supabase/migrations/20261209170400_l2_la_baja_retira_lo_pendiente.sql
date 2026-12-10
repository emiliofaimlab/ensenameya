-- ============================================================================
-- L2 · La baja del tutor retira lo que dejó pendiente
-- (docs/PLAN-CIERRE-ACADEMIAS.md §3 «Lote 2»; RA-14, RA-17)
--
-- `academia_baja_tutor` (versión viva: 20261209160100) copiada entera; solo se
-- añaden dos `update` antes del `return`:
--   1. retira (`withdrawn`) las propuestas de reagenda PENDIENTES que hizo el
--      tutor sobre reservas de la academia. Caso residual que dejó 170200: el
--      alumno podía aceptar después de la baja una hora propuesta por alguien
--      que ya no da la clase, y eso limpiaba «Sin tutor: reasignar».
--   2. rechaza sus peticiones de día libre pendientes (170000), con el motivo.
-- Misma firma y mismo retorno → `create or replace` basta (regla 12 no aplica).
-- No la corre ningún cron.
-- ============================================================================

create or replace function public.academia_baja_tutor(p_academy uuid, p_tutor uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner  uuid;
  v_n      integer;
  v_correo text;
begin
  perform public.academia_puerta(p_academy);

  perform 1 from public.tutor_profiles tp
   where tp.profile_id = p_tutor and tp.academy_id = p_academy
   for update;
  if not found then
    raise exception 'ese tutor no es de esta academia' using errcode = '42501';
  end if;

  -- Perfil inactivo; la cuenta sigue, como alumno. academy_id se conserva a
  -- propósito (cabecera): anularlo lo volvería independiente.
  update public.tutor_profiles tp
     set approval_status = 'suspended'
   where tp.profile_id = p_tutor and tp.approval_status <> 'suspended';

  delete from public.user_roles ur where ur.user_id = p_tutor and ur.role = 'tutor';
  insert into public.user_roles (user_id, role) values (p_tutor, 'alumno')
  on conflict do nothing;

  select lower(btrim(u.email::text)) into v_correo from auth.users u where u.id = p_tutor;

  update public.academy_members m
     set status = 'removed'
   where m.academy_id = p_academy and m.role = 'tutor' and m.status <> 'removed'
     and (m.profile_id = p_tutor or m.email = v_correo);

  -- Los tutores de la vitrina (`20260915180000`) no tienen fila: se le crea una
  -- `removed` para que la baja quede como rastro y academia_invitar_tutor
  -- distinga «la academia lo dio de baja» de «lo suspendió EY».
  if v_correo is not null and v_correo like '%_@_%' then
    insert into public.academy_members as m (academy_id, email, profile_id, role, status)
    values (p_academy, v_correo, p_tutor, 'tutor', 'removed')
    on conflict (academy_id, email, role) do update
       set status     = 'removed',
           profile_id = coalesce(m.profile_id, excluded.profile_id);
  end if;

  -- Sus ofertas de la academia, en pausa (las borrador y archivadas, igual).
  update public.products pr
     set status = 'paused'
   where pr.academy_id = p_academy and pr.tutor_id = p_tutor and pr.status = 'active';

  -- «Sin tutor: reasignar»: reservas vivas con alguna sesión por delante.
  update public.bookings b
     set needs_reassignment = true
   where b.academy_id = p_academy
     and b.tutor_id = p_tutor
     and not b.needs_reassignment
     and b.status in ('pending_payment', 'pending_acceptance', 'confirmed', 'in_progress')
     and exists (select 1 from public.sessions s
                  where s.booking_id = b.id and s.status = 'scheduled'
                    and s.start_at > now());
  get diagnostics v_n = row_count;

  if v_n > 0 then
    select a.owner_id into v_owner from public.academies a where a.id = p_academy;
    -- NTF-48 · al administrador. Sin owner (draft) no se encola: no hay a quién.
    perform public.enqueue_notification(
      v_owner, 'NTF-48', 'email', 'academy_tutor_left',
      jsonb_build_object('academy_id', p_academy, 'tutor_id', p_tutor, 'reservas', v_n),
      'NTF-48:academy:' || p_academy || ':tutor:' || p_tutor || ':'
        || to_char((now() at time zone 'utc')::date, 'YYYY-MM-DD'));
  end if;

  -- L2 · lo pendiente del tutor que se va no puede seguir vivo:
  -- · sus propuestas de reagenda (proposed_by = 'tutor') se retiran; si no, el
  --   alumno podría aceptar una hora que ya no va a dar nadie y, de paso,
  --   limpiar needs_reassignment (170200 solo lo limpia al reagendar el owner);
  -- · sus peticiones de día libre se rechazan, para no dejar la bandeja de la
  --   academia con peticiones de alguien que ya no está. Sin NTF-46: ya no es
  --   tutor de la academia y la baja ya se lo dice.
  update public.session_reschedules r
     set status = 'withdrawn', responded_at = now()
    from public.sessions s
    join public.bookings b on b.id = s.booking_id
   where r.session_id = s.id
     and r.status = 'pending'
     and r.proposed_by = 'tutor'
     and b.academy_id = p_academy
     and b.tutor_id = p_tutor;

  update public.availability_requests q
     set status = 'rejected', decided_at = now(), decided_by = (select auth.uid()),
         decision_reason = 'El tutor salió de la academia.'
   where q.academy_id = p_academy and q.tutor_id = p_tutor and q.status = 'pending';

  return v_n;
end;
$$;

comment on function public.academia_baja_tutor(uuid, uuid) is
  'RA-17. Da de baja a un tutor de la academia: perfil suspended (academy_id se conserva), rol tutor fuera, miembro removed, ofertas en pausa, reservas futuras con needs_reassignment y NTF-48 al owner. Desde el L2 también retira sus propuestas de reagenda pendientes y rechaza sus peticiones de día libre. Devuelve cuántas reservas quedaron «Sin tutor».';

revoke all on function public.academia_baja_tutor(uuid, uuid) from public, anon;
grant execute on function public.academia_baja_tutor(uuid, uuid) to authenticated;
