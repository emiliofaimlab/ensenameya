-- ============================================================================
-- Enséñame Ya — L1 · las escrituras de gente y perfil del portal /academia
--
-- ── POR QUÉ ────────────────────────────────────────────────────────────────
-- `docs/REQUERIMIENTOS.md` §5 (Perfil, Tutores, Alumnos) y las reglas RA-03,
-- RA-06 y RA-17. Plan: `docs/PLAN-CIERRE-ACADEMIAS.md` §3 Lote 1, migración 2.
-- Hasta hoy NADIE escribía `academies.pending_changes`: la aprobación de A2
-- (`admin_resolver_cambios_academia`, `20261109150000:270-318`) no tenía qué
-- aprobar. Y la lista de alumnos y las invitaciones de tutores solo se podían
-- sembrar a mano.
--
-- Todas pasan por `academia_puerta(p_academy)` (`20261209160000`): owner de una
-- academia no suspendida, o has_role('admin') para «Ver como». El portal no abre
-- RLS (§5): `academy_members`, `academies` y `tutor_profiles` siguen sin
-- políticas de escritura para el cliente.
--
-- ── LO QUE HAY QUE SABER ───────────────────────────────────────────────────
-- · `academia_proponer_perfil` escribe SOLO `pending_changes`, con la lista
--   blanca de RA-06 y las MISMAS claves que aplica la aprobación: name,
--   tagline, description, logo_path, cover_path, brand_color, website,
--   policies_url. Una clave fuera de la lista se ignora. Vacía el motivo del
--   rechazo anterior. Logo y portada tienen que vivir en `academies/<id>/`
--   del bucket `avatars`, que es donde la política de storage del L1 deja
--   subir al owner.
-- · Invitaciones: NTF-41 (tutor) y NTF-42 (alumno sin cuenta) NO se encolan
--   aquí: `enqueue_notification` no hace nada sin destinatario
--   (`20260716170000:62`). Van directas por Resend desde el Route Handler, que
--   decide a quién mandar con lo que devuelven estas funciones. NTF-43 (alumno
--   CON cuenta, vinculado al momento) y NTF-48 (reservas «Sin tutor») sí van por
--   la cola, con plantillas `academy_student_added` y `academy_tutor_left`.
--   ⚠️ Si esas plantillas no existen en `src/lib/email-templates.ts` cuando el
--   job las recoja, el correo falla: tienen que llegar en el mismo lote.
-- · Vincular a un alumno exige correo CONFIRMADO, igual que
--   `admin_asignar_administrador` (`20261109150000:153-158`): vincular a una
--   dirección sin probar es darle la lista a quien la escriba primero.
-- · RA-03: el rechazo de un correo que ya es de un tutor independiente o de otra
--   academia mira `tutor_profiles` de CUALQUIER cuenta con ese correo
--   (confirmada o no) y las invitaciones vivas de otras academias.
-- · `academia_invitar_tutor` NO crea `tutor_profiles`: eso lo hace el
--   aterrizaje de invitaciones (`aterrizar_invitaciones_academia`, L1 mig. 3).
-- · RA-17 (`academia_baja_tutor`): el tutor queda `suspended` y SIN el rol
--   `tutor`, como la suspensión de EY-189 (`20260828130000:35-39`), pero
--   conserva `tutor_profiles.academy_id`: si se anulara, pasaría a ser
--   independiente sin que nadie lo decida (RA-03) y el guard
--   `products_guarda_academia` le dejaría vender. No hay bucle de redirección:
--   `pickHome` (`src/lib/auth/roles.ts:46`) le sigue mandando a `/tutor` por
--   tener fila en `tutor_profiles`, y `/tutor` pinta «Suspendido»
--   (`src/app/(app)/tutor/page.tsx:63`). El rol `alumno` se repone si faltara.
--   ⚠️ Pasar a `suspended` dispara NTF-03 (`notify_tutor_profile`,
--   `20260716170000:141-160`) con status 'suspended' al tutor.
-- · «Reservas futuras» de RA-17 es POR SESIÓN: una reserva viva con alguna
--   sesión `scheduled` por delante se marca entera.
-- · Funciones NUEVAS (`grep "function public.academia_"` vacío antes del L1):
--   `create or replace` no crea sobrecargas. Si cambian de firma o de tipo
--   devuelto, drop + create y reponer el grant (regla 12).
-- ============================================================================


-- ── 1 · Proponer cambios del perfil público (RA-06) ─────────────────────────
create or replace function public.academia_proponer_perfil(p_academy uuid, p_datos jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_permitidas constant text[] := array['name', 'tagline', 'description', 'logo_path',
                                        'cover_path', 'brand_color', 'website', 'policies_url'];
  v_prefijo text := 'academies/' || p_academy::text || '/';
  v_c       jsonb;
  v_k       text;
  v_v       text;
begin
  perform public.academia_puerta(p_academy);

  if p_datos is null or jsonb_typeof(p_datos) <> 'object' then
    raise exception 'datos no válidos' using errcode = '22023';
  end if;

  -- Solo la lista blanca; todo a texto recortado (o null).
  select coalesce(jsonb_object_agg(
           e.key,
           case when jsonb_typeof(e.value) = 'null' then 'null'::jsonb
                else to_jsonb(btrim(e.value #>> '{}')) end), '{}'::jsonb)
    into v_c
    from jsonb_each(p_datos) e
   where e.key = any (v_permitidas);

  if v_c = '{}'::jsonb then
    raise exception 'no hay cambios que proponer' using errcode = '22023';
  end if;

  if v_c ? 'name' and coalesce(v_c->>'name', '') = '' then
    raise exception 'el nombre no puede quedar vacío' using errcode = 'check_violation';
  end if;
  if length(v_c->>'name') > 120 then
    raise exception 'el nombre admite hasta 120 caracteres' using errcode = 'check_violation';
  end if;
  if length(v_c->>'tagline') > 160 then
    raise exception 'el lema admite hasta 160 caracteres' using errcode = 'check_violation';
  end if;
  if coalesce(v_c->>'brand_color', '') <> '' and v_c->>'brand_color' !~ '^#[0-9a-fA-F]{6}$' then
    raise exception 'el color tiene que ser un código como #0080ff' using errcode = 'check_violation';
  end if;

  foreach v_k in array array['website', 'policies_url'] loop
    v_v := v_c->>v_k;
    if coalesce(v_v, '') <> '' and v_v !~* '^https?://[^\s]+$' then
      raise exception 'la dirección web tiene que empezar por https://' using errcode = 'check_violation';
    end if;
  end loop;

  -- Logo y portada: dentro de la carpeta de ESTA academia, sin trucos de ruta.
  foreach v_k in array array['logo_path', 'cover_path'] loop
    v_v := v_c->>v_k;
    if coalesce(v_v, '') <> ''
       and (left(v_v, length(v_prefijo)) <> v_prefijo
            or length(v_v) = length(v_prefijo)
            or position('..' in v_v) > 0) then
      raise exception 'la imagen tiene que estar en la carpeta de la academia' using errcode = 'check_violation';
    end if;
  end loop;

  update public.academies a
     set pending_changes = v_c,
         pending_changes_rejection = null
   where a.id = p_academy;
end;
$$;

comment on function public.academia_proponer_perfil(uuid, jsonb) is
  'A3 · RA-06 · la academia propone cambios de su perfil público: solo escribe pending_changes (lista blanca name, tagline, description, logo_path, cover_path, brand_color, website, policies_url; el resto se ignora) y vacía el motivo del rechazo anterior. Logo y portada en avatars/academies/<id>/. Lo aplica admin_resolver_cambios_academia.';


-- ── 2 · Alumnos: invitar en lote ────────────────────────────────────────────
create or replace function public.academia_invitar_alumnos(p_academy uuid, p_emails text[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_correo  text;
  v_uid     uuid;
  v_existe  boolean;
  v_estado  text;
  v_id      uuid;
  v_acc     timestamptz;
  v_n       integer;
  v_vinc    text[] := '{}';
  v_inv     text[] := '{}';
  v_mal     text[] := '{}';
  v_ya      text[] := '{}';
begin
  perform public.academia_puerta(p_academy);

  select count(distinct lower(btrim(e))) into v_n
    from unnest(coalesce(p_emails, '{}'::text[])) e
   where nullif(btrim(e), '') is not null;

  if v_n = 0 then
    raise exception 'escribe al menos un correo' using errcode = '22023';
  end if;
  if v_n > 200 then
    raise exception 'como máximo 200 correos por vez' using errcode = '22023';
  end if;

  for v_correo in
    select distinct lower(btrim(e))
      from unnest(p_emails) e
     where nullif(btrim(e), '') is not null
     order by 1
  loop
    if v_correo !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
      v_mal := v_mal || v_correo;
      continue;
    end if;

    -- Solo una cuenta con el correo PROBADO se vincula al momento.
    select u.id into v_uid
      from auth.users u
     where lower(u.email) = v_correo
       and u.email_confirmed_at is not null
       and exists (select 1 from public.profiles p where p.id = u.id)
     limit 1;

    select m.status into v_estado
      from public.academy_members m
     where m.academy_id = p_academy and m.email = v_correo and m.role = 'student'
     for update;
    v_existe := found;

    -- Ya en la lista, o ya invitado y todavía sin cuenta: nada que hacer (no
    -- se reenvía la invitación desde aquí).
    if v_existe and (v_estado = 'active' or (v_estado = 'invited' and v_uid is null)) then
      v_ya := v_ya || v_correo;
      continue;
    end if;

    insert into public.academy_members as m
           (academy_id, email, profile_id, role, status, accepted_at)
    values (p_academy, v_correo, v_uid, 'student',
            case when v_uid is null then 'invited' else 'active' end,
            case when v_uid is null then null else now() end)
    on conflict (academy_id, email, role) do update
       set profile_id  = excluded.profile_id,
           status      = excluded.status,
           accepted_at = excluded.accepted_at,
           invited_at  = case when m.status = 'removed' then now() else m.invited_at end
    returning m.id, m.accepted_at into v_id, v_acc;

    if v_uid is not null then
      v_vinc := v_vinc || v_correo;
      -- NTF-43 · alumno con cuenta, ya en la lista.
      perform public.enqueue_notification(
        v_uid, 'NTF-43', 'email', 'academy_student_added',
        jsonb_build_object('academy_id', p_academy, 'member_id', v_id),
        'NTF-43:member:' || v_id || ':' || extract(epoch from v_acc)::bigint);
    else
      v_inv := v_inv || v_correo;
    end if;
  end loop;

  return jsonb_build_object(
    'vinculados', to_jsonb(v_vinc),
    'invitados',  to_jsonb(v_inv),
    'invalidos',  to_jsonb(v_mal),
    'ya_estaban', to_jsonb(v_ya));
end;
$$;

comment on function public.academia_invitar_alumnos(uuid, text[]) is
  'A3 · §5 Alumnos · RA-25 · agrega correos a la lista (máx. 200, en minúsculas). Con cuenta confirmada → active al momento y NTF-43 por la cola. Sin cuenta → invited (NTF-42 lo manda el Route Handler con la lista «invitados»). Una fila removed se reactiva. Devuelve {vinculados, invitados, invalidos, ya_estaban}, cada uno un arreglo de correos.';


-- ── 3 · Alumnos: baja ───────────────────────────────────────────────────────
create or replace function public.academia_baja_alumno(p_academy uuid, p_member uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.academia_puerta(p_academy);

  update public.academy_members m
     set status = 'removed'
   where m.id = p_member and m.academy_id = p_academy and m.role = 'student';

  if not found then
    raise exception 'ese alumno no está en la lista de esta academia' using errcode = 'no_data_found';
  end if;
end;
$$;

comment on function public.academia_baja_alumno(uuid, uuid) is
  'A3 · §5 Alumnos · baja = removed: deja de ver las ofertas privadas (RA-07). Sus reservas ya hechas siguen su curso. Se conserva la fila como rastro.';


-- ── 4 · Tutores: invitar (RA-03) ────────────────────────────────────────────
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
  'A3 · §5 Tutores · RA-03 · invita a un tutor por correo (academy_members role tutor, invited). Rechaza con el mensaje de RA-03 si el correo ya es de un tutor independiente o de otra academia, y si es un tutor suyo suspendido por EY (sin baja de la academia). Devuelve invitado | reinvitado | ya_activo. NTF-41 lo manda el Route Handler con invitado/reinvitado. No crea tutor_profiles: lo hace el aterrizaje de invitaciones.';


-- ── 5 · Tutores: editar la ficha pública ────────────────────────────────────
-- La ficha pública es la de `tutors_public` (`20261016200000`): display_name,
-- avatar_path, headline y bio de `tutor_profiles`, más las materias de
-- `tutor_categories` (`20260722160000:86`). Claves de p_datos, todas
-- opcionales (ausente = no se toca): display_name, headline, bio, avatar_path,
-- categorias (arreglo de uuid de categories; reemplaza el conjunto entero).
create or replace function public.academia_editar_tutor(p_academy uuid, p_tutor uuid, p_datos jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_prefijo text := 'academies/' || p_academy::text || '/';
  v_actual  text;
  v_avatar  text;
  v_cats    uuid[];
begin
  perform public.academia_puerta(p_academy);

  select tp.avatar_path into v_actual
    from public.tutor_profiles tp
   where tp.profile_id = p_tutor and tp.academy_id = p_academy
   for update;
  if not found then
    raise exception 'ese tutor no es de esta academia' using errcode = '42501';
  end if;

  if p_datos is null or jsonb_typeof(p_datos) <> 'object' then
    raise exception 'datos no válidos' using errcode = '22023';
  end if;

  if p_datos ? 'display_name' and nullif(btrim(p_datos->>'display_name'), '') is null then
    raise exception 'el nombre visible no puede quedar vacío' using errcode = 'check_violation';
  end if;

  -- La foto: la que ya tenía, ninguna, o una subida a la carpeta de la academia.
  v_avatar := nullif(btrim(p_datos->>'avatar_path'), '');
  if p_datos ? 'avatar_path' and v_avatar is not null
     and v_avatar is distinct from v_actual
     and (left(v_avatar, length(v_prefijo)) <> v_prefijo
          or length(v_avatar) = length(v_prefijo)
          or position('..' in v_avatar) > 0) then
    raise exception 'la foto tiene que estar en la carpeta de la academia' using errcode = 'check_violation';
  end if;

  update public.tutor_profiles tp set
    display_name = case when p_datos ? 'display_name' then btrim(p_datos->>'display_name') else tp.display_name end,
    headline     = case when p_datos ? 'headline' then nullif(btrim(p_datos->>'headline'), '') else tp.headline end,
    bio          = case when p_datos ? 'bio'      then nullif(btrim(p_datos->>'bio'), '')      else tp.bio end,
    avatar_path  = case when p_datos ? 'avatar_path' then v_avatar else tp.avatar_path end
   where tp.profile_id = p_tutor;

  if p_datos ? 'categorias' then
    if jsonb_typeof(p_datos->'categorias') <> 'array' then
      raise exception 'las materias tienen que ser una lista' using errcode = '22023';
    end if;

    select coalesce(array_agg(distinct x.v::uuid), '{}'::uuid[]) into v_cats
      from jsonb_array_elements_text(p_datos->'categorias') as x(v);

    if exists (select 1 from unnest(v_cats) c
                where not exists (select 1 from public.categories k
                                   where k.id = c and k.is_active)) then
      raise exception 'alguna materia no existe' using errcode = 'check_violation';
    end if;

    delete from public.tutor_categories tc
     where tc.tutor_id = p_tutor and not (tc.category_id = any (v_cats));

    insert into public.tutor_categories (tutor_id, category_id)
    select p_tutor, c from unnest(v_cats) c
    on conflict do nothing;
  end if;
end;
$$;

comment on function public.academia_editar_tutor(uuid, uuid, jsonb) is
  'A3 · §5 Tutores · la academia edita la ficha pública de un tutor SUYO (tutor_profiles.academy_id): display_name, headline, bio, avatar_path (en avatars/academies/<id>/ o la que ya tenía) y categorias (reemplaza tutor_categories). Clave ausente = no se toca.';


-- ── 6 · Tutores: baja (RA-17) ───────────────────────────────────────────────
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

  return v_n;
end;
$$;

comment on function public.academia_baja_tutor(uuid, uuid) is
  'A3 · RA-17 · el tutor sale de la academia: tutor_profiles suspended (sin borrar la cuenta ni anular academy_id), fuera el rol tutor, academy_members removed (se crea la fila si era de la vitrina), sus ofertas activas de la academia en pausa y sus reservas vivas con sesión futura needs_reassignment. Devuelve cuántas reservas quedaron «Sin tutor» y, si hubo alguna, encola NTF-48 al owner_id.';


-- ── Grants ──────────────────────────────────────────────────────────────────
revoke execute on function public.academia_proponer_perfil(uuid, jsonb)        from public, anon;
revoke execute on function public.academia_invitar_alumnos(uuid, text[])       from public, anon;
revoke execute on function public.academia_baja_alumno(uuid, uuid)             from public, anon;
revoke execute on function public.academia_invitar_tutor(uuid, text)           from public, anon;
revoke execute on function public.academia_editar_tutor(uuid, uuid, jsonb)     from public, anon;
revoke execute on function public.academia_baja_tutor(uuid, uuid)              from public, anon;

grant execute on function public.academia_proponer_perfil(uuid, jsonb)        to authenticated;
grant execute on function public.academia_invitar_alumnos(uuid, text[])       to authenticated;
grant execute on function public.academia_baja_alumno(uuid, uuid)             to authenticated;
grant execute on function public.academia_invitar_tutor(uuid, text)           to authenticated;
grant execute on function public.academia_editar_tutor(uuid, uuid, jsonb)     to authenticated;
grant execute on function public.academia_baja_tutor(uuid, uuid)              to authenticated;
