-- Opción A (18-dic, Jose): una academia NO puede invitar como tutor un correo
-- que ya tiene cuenta en Enséñame Ya sin ficha de tutor (o sea, una cuenta
-- solo de alumno). Antes pasaba sin aviso y, al aceptar —o solo con abrir
-- /academia—, la cuenta quedaba atada a la academia para siempre: no podía
-- volver a ser tutor independiente ni de otra academia (L3, la ficha no se
-- borra). Igual que RA-03 con el tutor independiente: hace falta otro correo.
--
-- Solo cambia el cuerpo; misma firma, así que `create or replace` no crea
-- sobrecarga (regla 12) y conserva los grants.

create or replace function public.academia_invitar_tutor(p_academy uuid, p_email text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_correo  text := lower(btrim(p_email));
  v_uid     uuid;
  v_tiene   boolean := false;
  v_ac      uuid;
  v_ap      text;
  v_estado  text;
begin
  perform public.academia_puerta(p_academy);

  if v_correo is null or v_correo !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'ese correo no es válido' using errcode = 'check_violation';
  end if;

  -- Cualquier cuenta con ese correo, confirmada o no: un perfil de tutor solo
  -- lo tiene una cuenta real.
  select u.id into v_uid from auth.users u where lower(u.email) = v_correo limit 1;

  if v_uid is not null then
    select tp.academy_id, tp.approval_status::text into v_ac, v_ap
      from public.tutor_profiles tp where tp.profile_id = v_uid;
    v_tiene := found;
  end if;

  -- Opción A: cuenta solo de alumno → otro correo. Va antes de mirar las
  -- invitaciones: una pendiente de antes de esta regla tampoco se reenvía.
  if v_uid is not null and not v_tiene then
    raise exception 'Ese correo ya tiene una cuenta de alumno en Enséñame Ya. Para dar clases con la academia hace falta otra cuenta con otro correo.'
      using errcode = 'check_violation';
  end if;

  -- RA-03, literal: el tutor independiente necesita otra cuenta.
  if v_tiene and v_ac is null then
    raise exception 'Ese correo ya es de un tutor independiente. Un tutor de academia no puede vender por su cuenta: para dar clases con la academia hace falta otra cuenta con otro correo.'
      using errcode = 'check_violation';
  end if;
  if (v_tiene and v_ac <> p_academy)
     or exists (select 1 from public.academy_members m
                 where m.email = v_correo and m.role = 'tutor'
                   and m.academy_id <> p_academy
                   and m.status in ('invited', 'active')) then
    raise exception 'Ese correo ya es de un tutor de otra academia. Una cuenta de tutor pertenece a una sola academia: hace falta otra cuenta con otro correo.'
      using errcode = 'check_violation';
  end if;

  select m.status into v_estado
    from public.academy_members m
   where m.academy_id = p_academy and m.email = v_correo and m.role = 'tutor'
   for update;

  -- Ya es tutor de ESTA academia y la academia no lo dio de baja.
  if v_tiene and coalesce(v_estado, 'active') <> 'removed' then
    -- Suspendido sin baja de la academia = lo suspendió EY. Reinvitarlo lo
    -- devolvería a la cola de identidad por el aterrizaje (L1 mig. 3): eso lo
    -- decide EY, no la academia.
    if v_ap = 'suspended' then
      raise exception 'Ese tutor está suspendido por Enséñame Ya. Escríbenos para revisar su caso.'
        using errcode = 'check_violation';
    end if;
    return 'ya_activo';
  end if;

  -- profile_id: si ya es de esta academia (vuelve tras una baja), la fila queda
  -- unida a su perfil y academia_tutores no lo pinta dos veces.
  insert into public.academy_members as m (academy_id, email, profile_id, role, status)
  values (p_academy, v_correo, case when v_tiene then v_uid end, 'tutor', 'invited')
  on conflict (academy_id, email, role) do update
     set status      = 'invited',
         profile_id  = coalesce(m.profile_id, excluded.profile_id),
         accepted_at = null,
         invited_at  = now();

  return case when v_estado is null then 'invitado' else 'reinvitado' end;
end;
$$;

comment on function public.academia_invitar_tutor(uuid, text) is
  'A3 · §5 Tutores · RA-03 · invita a un tutor por correo (academy_members role tutor, invited). Rechaza si el correo ya tiene cuenta sin ficha de tutor (solo alumno: opción A, 20261218120000), si es de un tutor independiente o de otra academia, y si es un tutor suyo suspendido por EY (sin baja de la academia). Devuelve invitado | reinvitado | ya_activo. NTF-41 lo manda el Route Handler con invitado/reinvitado. No crea tutor_profiles: lo hace el aterrizaje de invitaciones.';
