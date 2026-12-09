-- ════════════════════════════════════════════════════════════════════════════
-- L1 · NTF-44 · el perfil aprobado (o rechazado) avisa al administrador.
--
-- `admin_resolver_cambios_academia` (20261109150000:301-348, su ÚNICA versión
-- hasta hoy) aplicaba o rechazaba `pending_changes` sin encolar nada: la
-- academia solo se enteraba entrando a `/academia/perfil`. REQUERIMIENTOS §7
-- pide NTF-44 «Perfil aprobado o rechazado (con el motivo)».
--
-- Copia ENTERA de la versión viva; lo único nuevo es el `enqueue_notification`
-- de cada rama, al `owner_id`. Misma firma → `create or replace` vale (regla
-- 12 solo muerde al cambiar argumentos) y los `grant` de 20261109150000 se
-- conservan; se repiten abajo igual, por si esta corre sola.
--
-- · Plantillas: `academy_profile_approved` y `academy_profile_rejected`
--   (`src/lib/email-templates.ts`), destino `/academia/perfil`.
-- · Payload: `{ academy_id, academia }` y, al rechazar, `motivo`. El nombre va
--   en el payload porque `pending_email_notifications` no resuelve academias.
-- · Clave: `NTF-44:academy:<id>:<epoch de la decisión>`. Cada decisión es un
--   hecho distinto: aprobar hoy y rechazar mañana son dos correos.
-- · Sin `owner_id` (academia en `draft`) `enqueue_notification` no hace nada:
--   no hay a quién avisar.
-- ════════════════════════════════════════════════════════════════════════════

create or replace function public.admin_resolver_cambios_academia(
  p_academy uuid, p_aprobar boolean, p_motivo text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c     jsonb;
  v_owner uuid;
  v_name  text;
  v_epoch bigint := extract(epoch from now())::bigint;
begin
  if not public.has_role('admin') then
    raise exception 'solo el equipo de Enséñame Ya' using errcode = '42501';
  end if;

  select a.pending_changes into v_c from public.academies a where a.id = p_academy for update;
  if v_c is null then
    raise exception 'no hay cambios pendientes' using errcode = 'no_data_found';
  end if;

  if p_aprobar then
    -- Solo los campos de RA-06. Una clave ausente deja el valor como estaba.
    update public.academies a set
      name         = case when v_c ? 'name' then coalesce(nullif(btrim(v_c->>'name'), ''), a.name) else a.name end,
      tagline      = case when v_c ? 'tagline'      then nullif(btrim(v_c->>'tagline'), '')      else a.tagline end,
      description  = case when v_c ? 'description'  then nullif(btrim(v_c->>'description'), '')  else a.description end,
      logo_path    = case when v_c ? 'logo_path'    then nullif(btrim(v_c->>'logo_path'), '')    else a.logo_path end,
      cover_path   = case when v_c ? 'cover_path'   then nullif(btrim(v_c->>'cover_path'), '')   else a.cover_path end,
      brand_color  = case when v_c ? 'brand_color'  then nullif(btrim(v_c->>'brand_color'), '')  else a.brand_color end,
      website      = case when v_c ? 'website'      then nullif(btrim(v_c->>'website'), '')      else a.website end,
      policies_url = case when v_c ? 'policies_url' then nullif(btrim(v_c->>'policies_url'), '') else a.policies_url end,
      pending_changes = null,
      pending_changes_rejection = null
    where a.id = p_academy
    returning a.owner_id, a.name into v_owner, v_name;

    -- NTF-44 · aprobado. El nombre ya es el nuevo si cambió.
    perform public.enqueue_notification(
      v_owner, 'NTF-44', 'email', 'academy_profile_approved',
      jsonb_build_object('academy_id', p_academy, 'academia', v_name),
      'NTF-44:academy:' || p_academy || ':' || v_epoch);
  else
    if nullif(btrim(p_motivo), '') is null then
      raise exception 'el rechazo necesita un motivo' using errcode = 'check_violation';
    end if;
    update public.academies a
       set pending_changes = null, pending_changes_rejection = btrim(p_motivo)
     where a.id = p_academy
    returning a.owner_id, a.name into v_owner, v_name;

    -- NTF-44 · rechazado, con el motivo (lo escribe el admin; la plantilla lo escapa).
    perform public.enqueue_notification(
      v_owner, 'NTF-44', 'email', 'academy_profile_rejected',
      jsonb_build_object('academy_id', p_academy, 'academia', v_name, 'motivo', btrim(p_motivo)),
      'NTF-44:academy:' || p_academy || ':' || v_epoch);
  end if;
end;
$$;

comment on function public.admin_resolver_cambios_academia(uuid, boolean, text) is
  'A2 · RA-06 · aprueba (aplica los campos del perfil y vacía pending_changes) o rechaza con motivo obligatorio. Desde L1 (20261209160400) encola NTF-44 al owner_id: academy_profile_approved o academy_profile_rejected (con motivo), clave NTF-44:academy:<id>:<epoch de la decisión>.';

revoke execute on function public.admin_resolver_cambios_academia(uuid, boolean, text) from public, anon;
grant  execute on function public.admin_resolver_cambios_academia(uuid, boolean, text) to authenticated;
