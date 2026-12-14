-- ════════════════════════════════════════════════════════════════════════════
-- Lote 2 de la reunión del 11-dic-2026: «que todo llegue cargado»
-- ════════════════════════════════════════════════════════════════════════════
--
-- Emilio: al principio Néstor va a montar él las academias con el paquete que
-- le manden (logo, colores, tutores, alumnos). Tres cosas:
--
--   1 · El admin de EY carga logo y portada desde su ficha, sin pasar por la
--       aprobación de cambios (es EY quien aprueba: proponérselo a sí mismo es
--       un paso de más). `admin_guardar_academia` acepta `logo_path` y
--       `cover_path`; clave ausente = no se toca.
--   2 · Paquete inicial del tutor: la academia rellena la ficha AL INVITAR
--       (`academy_members.paquete`). Hoy no podía: `tutor_profiles` no existe
--       hasta que el tutor acepta. Un trigger aplica el paquete en cuanto la
--       invitación pasa a `active`, venga por donde venga (alta nueva,
--       «Aceptar» con cuenta, o el admin). La lógica de aplicar es la de
--       `academia_editar_tutor`, sacada a `aplicar_ficha_tutor` para no tener
--       dos copias.
--   3 · Alumnos: nombre para identificarlos («Juan Pérez de 5.º C») y GRUPOS
--       (`academy_groups`). Un grupo no da permisos: sirve para encontrar y
--       para asignar una clase a todos sus alumnos de una vez.
--
-- ⚠️ `academy_members` tiene grants POR COLUMNA (`20261009170100:176`): las
-- columnas nuevas que lee la pantalla se conceden aquí una a una. `paquete` NO
-- se concede: solo lo leen las funciones.

-- ── 1 · El admin carga logo y portada ───────────────────────────────────────
-- Misma firma: basta el replace (regla 12 solo muerde al cambiar argumentos).
create or replace function public.admin_guardar_academia(p_id uuid, p_datos jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid := p_id;
  v_prefijo text;
  v_logo text;
  v_cover text;
begin
  if not public.has_role('admin') then
    raise exception 'solo el equipo de Enséñame Ya' using errcode = '42501';
  end if;

  if v_id is null then
    insert into public.academies (slug, name)
    values (lower(btrim(p_datos->>'slug')), btrim(p_datos->>'name'))
    returning id into v_id;
  elsif not exists (select 1 from public.academies a where a.id = v_id) then
    raise exception 'esa academia no existe' using errcode = 'no_data_found';
  end if;

  -- Las imágenes, solo de la carpeta de ESTA academia (la que deja escribir
  -- `avatars_academia_insert`).
  v_prefijo := 'academies/' || v_id::text || '/';
  v_logo  := nullif(btrim(p_datos->>'logo_path'), '');
  v_cover := nullif(btrim(p_datos->>'cover_path'), '');
  if (v_logo is not null and (left(v_logo, length(v_prefijo)) <> v_prefijo or position('..' in v_logo) > 0))
     or (v_cover is not null and (left(v_cover, length(v_prefijo)) <> v_prefijo or position('..' in v_cover) > 0)) then
    raise exception 'la imagen tiene que estar en la carpeta de la academia' using errcode = 'check_violation';
  end if;

  update public.academies a set
    slug                  = coalesce(nullif(lower(btrim(p_datos->>'slug')), ''), a.slug),
    name                  = coalesce(nullif(btrim(p_datos->>'name'), ''), a.name),
    tagline               = nullif(btrim(p_datos->>'tagline'), ''),
    description           = nullif(btrim(p_datos->>'description'), ''),
    website               = nullif(btrim(p_datos->>'website'), ''),
    brand_color           = nullif(btrim(p_datos->>'brand_color'), ''),
    policies_url          = nullif(btrim(p_datos->>'policies_url'), ''),
    payout_country        = nullif(upper(btrim(p_datos->>'payout_country')), ''),
    commission_pct        = nullif(btrim(p_datos->>'commission_pct'), '')::numeric,
    fixed_fee_amount      = nullif(btrim(p_datos->>'fixed_fee_amount'), '')::bigint,
    fixed_fee_currency    = nullif(upper(btrim(p_datos->>'fixed_fee_currency')), ''),
    fixed_fee_period      = nullif(btrim(p_datos->>'fixed_fee_period'), ''),
    included_free_classes = nullif(btrim(p_datos->>'included_free_classes'), ''),
    agreement_starts_on   = nullif(btrim(p_datos->>'agreement_starts_on'), '')::date,
    agreement_notes       = nullif(btrim(p_datos->>'agreement_notes'), ''),
    allow_public_offers   = coalesce((p_datos->>'allow_public_offers')::boolean, a.allow_public_offers),
    logo_path             = case when p_datos ? 'logo_path'  then v_logo  else a.logo_path end,
    cover_path            = case when p_datos ? 'cover_path' then v_cover else a.cover_path end
  where a.id = v_id;

  return v_id;
end;
$$;

comment on function public.admin_guardar_academia(uuid, jsonb) is
  'A2 · crea (p_id NULL) o edita una academia: perfil, logo_path y cover_path (en avatars/academies/<id>/; clave ausente = no se tocan), payout_country, allow_public_offers y el acuerdo de RA-21. Vacío = NULL. Nace en draft. Solo has_role(admin). 20261214130000.';

grant execute on function public.admin_guardar_academia(uuid, jsonb) to authenticated;


-- ── 2 · Paquete inicial del tutor ───────────────────────────────────────────
-- 2a · La lógica de `academia_editar_tutor`, sin la puerta: la usan esa RPC y
-- el trigger del paquete (que corre con la sesión del TUTOR, no la de la
-- academia, y por eso no puede pasar por `academia_puerta`).
create or replace function public.aplicar_ficha_tutor(p_academy uuid, p_tutor uuid, p_datos jsonb)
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

comment on function public.aplicar_ficha_tutor(uuid, uuid, jsonb) is
  'INTERNA · aplica una ficha (display_name, headline, bio, avatar_path, categorias; clave ausente = no se toca) a un tutor de p_academy. Sin puerta: la llaman academia_editar_tutor (tras academia_puerta) y el trigger del paquete inicial. 20261214130000.';

revoke execute on function public.aplicar_ficha_tutor(uuid, uuid, jsonb) from public, anon, authenticated;

create or replace function public.academia_editar_tutor(p_academy uuid, p_tutor uuid, p_datos jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.academia_puerta(p_academy);
  perform public.aplicar_ficha_tutor(p_academy, p_tutor, p_datos);
end;
$$;

comment on function public.academia_editar_tutor(uuid, uuid, jsonb) is
  'A3 · §5 Tutores · la academia edita la ficha pública de un tutor SUYO: academia_puerta + aplicar_ficha_tutor. Clave ausente = no se toca.';

grant execute on function public.academia_editar_tutor(uuid, uuid, jsonb) to authenticated;

-- 2b · Dónde espera el paquete.
alter table public.academy_members add column if not exists paquete jsonb;
comment on column public.academy_members.paquete is
  'Reunión 11-dic · ficha inicial del tutor que la academia rellena al invitar (mismas claves que academia_editar_tutor). La aplica el trigger academy_members_aplica_paquete al pasar a active. Solo role=tutor. Sin grant de columna: no se lee por la API.';

-- 2c · La academia guarda el paquete de una invitación PENDIENTE de su correo.
create or replace function public.academia_guardar_paquete_tutor(p_academy uuid, p_email text, p_datos jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_prefijo text := 'academies/' || p_academy::text || '/';
  v_avatar  text;
begin
  perform public.academia_puerta(p_academy);

  if p_datos is null or jsonb_typeof(p_datos) <> 'object' then
    raise exception 'datos no válidos' using errcode = '22023';
  end if;
  -- Lo mismo que validaría aplicar_ficha_tutor, ahora y no al aceptar: un
  -- paquete malo descubierto el día que el tutor acepta tumbaría su alta.
  v_avatar := nullif(btrim(p_datos->>'avatar_path'), '');
  if v_avatar is not null and (left(v_avatar, length(v_prefijo)) <> v_prefijo or position('..' in v_avatar) > 0) then
    raise exception 'la foto tiene que estar en la carpeta de la academia' using errcode = 'check_violation';
  end if;
  if p_datos ? 'categorias' and (
       jsonb_typeof(p_datos->'categorias') <> 'array'
       or exists (select 1 from jsonb_array_elements_text(p_datos->'categorias') x(v)
                   where not exists (select 1 from public.categories k
                                      where k.id::text = x.v and k.is_active))) then
    raise exception 'alguna materia no existe' using errcode = 'check_violation';
  end if;

  update public.academy_members m
     set paquete = jsonb_strip_nulls(p_datos)
   where m.academy_id = p_academy
     and m.role = 'tutor'
     and m.status = 'invited'
     and m.email = lower(btrim(p_email));
  if not found then
    raise exception 'no hay una invitación pendiente de tutor para ese correo' using errcode = 'no_data_found';
  end if;
end;
$$;

comment on function public.academia_guardar_paquete_tutor(uuid, text, jsonb) is
  'Reunión 11-dic · guarda la ficha inicial de un tutor INVITADO (academy_members.paquete). Se aplica sola al aceptar. Valida foto y materias ahora. 20261214130000.';

revoke execute on function public.academia_guardar_paquete_tutor(uuid, text, jsonb) from public, anon;
grant  execute on function public.academia_guardar_paquete_tutor(uuid, text, jsonb) to authenticated;

-- 2d · El trigger. Corre al aterrizar por CUALQUIER vía (las tres hacen
-- `update … set status = 'active'` después de crear `tutor_profiles`). Si el
-- paquete falla, NO tumba el alta: se avisa en el log y el tutor entra con su
-- ficha vacía, que la academia puede editar luego.
create or replace function public.academy_members_aplica_paquete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    perform public.aplicar_ficha_tutor(new.academy_id, new.profile_id, new.paquete);
  exception when others then
    raise warning 'paquete de tutor sin aplicar (member %): %', new.id, sqlerrm;
  end;
  return new;
end;
$$;

revoke execute on function public.academy_members_aplica_paquete() from public, anon, authenticated;

drop trigger if exists academy_members_aplica_paquete on public.academy_members;
create trigger academy_members_aplica_paquete
  after update of status on public.academy_members
  for each row
  when (new.role = 'tutor' and new.status = 'active' and old.status is distinct from 'active'
        and new.paquete is not null and new.profile_id is not null)
  execute function public.academy_members_aplica_paquete();


-- ── 3 · Alumnos: nombre y grupos ────────────────────────────────────────────
create table if not exists public.academy_groups (
  id          uuid primary key default gen_random_uuid(),
  academy_id  uuid not null references public.academies (id) on delete cascade,
  name        text not null check (length(btrim(name)) between 1 and 60),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (academy_id, name)
);

comment on table public.academy_groups is
  'Reunión 11-dic · grupos de alumnos de una academia («5.º B»). No dan permisos: sirven para encontrar y asignar una clase a todos sus alumnos de una vez. Se escriben por academia_guardar_grupo / academia_borrar_grupo. 20261214130000.';

drop trigger if exists academy_groups_updated_at on public.academy_groups;
create trigger academy_groups_updated_at
  before update on public.academy_groups
  for each row execute function public.set_updated_at();

alter table public.academy_groups enable row level security;

drop policy if exists "academy_groups_select_academia" on public.academy_groups;
create policy "academy_groups_select_academia" on public.academy_groups
  for select to authenticated
  using ( public.es_admin_de_academia(academy_id) or public.has_role('admin') );

grant select on public.academy_groups to authenticated;
grant select, insert, update, delete on public.academy_groups to service_role;

alter table public.academy_members
  add column if not exists group_id uuid references public.academy_groups (id) on delete set null,
  add column if not exists display_name text check (display_name is null or length(display_name) <= 120);

comment on column public.academy_members.group_id is
  'Reunión 11-dic · grupo del alumno (academy_groups). Solo role=student. Al borrar el grupo queda null.';
comment on column public.academy_members.display_name is
  'Reunión 11-dic · cómo identifica la academia a este alumno («Juan Pérez»). Lo escribe la academia; no toca profiles.full_name.';

-- Grants por columna, como las demás de esta tabla.
grant select (group_id, display_name) on public.academy_members to authenticated;

create index if not exists academy_members_group on public.academy_members (group_id) where group_id is not null;

create or replace function public.academia_guardar_grupo(p_academy uuid, p_id uuid, p_nombre text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid := p_id;
begin
  perform public.academia_puerta(p_academy);
  if nullif(btrim(p_nombre), '') is null then
    raise exception 'el grupo necesita un nombre' using errcode = 'check_violation';
  end if;
  if v_id is null then
    insert into public.academy_groups (academy_id, name)
    values (p_academy, btrim(p_nombre))
    returning id into v_id;
  else
    update public.academy_groups g set name = btrim(p_nombre)
     where g.id = v_id and g.academy_id = p_academy;
    if not found then
      raise exception 'ese grupo no es de esta academia' using errcode = '42501';
    end if;
  end if;
  return v_id;
end;
$$;

create or replace function public.academia_borrar_grupo(p_academy uuid, p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.academia_puerta(p_academy);
  delete from public.academy_groups g where g.id = p_id and g.academy_id = p_academy;
end;
$$;

-- Nombre y grupo de uno o varios alumnos de la academia. Clave ausente = no
-- se toca; `group_id` null = sin grupo.
create or replace function public.academia_editar_alumnos(p_academy uuid, p_members uuid[], p_datos jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_grupo uuid := nullif(p_datos->>'group_id', '')::uuid;
  v_n integer;
begin
  perform public.academia_puerta(p_academy);
  if p_datos ? 'group_id' and v_grupo is not null
     and not exists (select 1 from public.academy_groups g where g.id = v_grupo and g.academy_id = p_academy) then
    raise exception 'ese grupo no es de esta academia' using errcode = '42501';
  end if;

  update public.academy_members m set
    group_id     = case when p_datos ? 'group_id' then v_grupo else m.group_id end,
    display_name = case when p_datos ? 'display_name'
                        then nullif(btrim(p_datos->>'display_name'), '') else m.display_name end
   where m.academy_id = p_academy
     and m.role = 'student'
     and m.id = any (p_members);
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

comment on function public.academia_guardar_grupo(uuid, uuid, text) is 'Reunión 11-dic · crea (p_id null) o renombra un grupo de alumnos. academia_puerta.';
comment on function public.academia_borrar_grupo(uuid, uuid) is 'Reunión 11-dic · borra un grupo; sus alumnos quedan sin grupo (on delete set null).';
comment on function public.academia_editar_alumnos(uuid, uuid[], jsonb) is 'Reunión 11-dic · display_name y/o group_id de alumnos (role=student) de la academia. Clave ausente = no se toca. Devuelve cuántos cambió.';

revoke execute on function public.academia_guardar_grupo(uuid, uuid, text)    from public, anon;
revoke execute on function public.academia_borrar_grupo(uuid, uuid)           from public, anon;
revoke execute on function public.academia_editar_alumnos(uuid, uuid[], jsonb) from public, anon;
grant  execute on function public.academia_guardar_grupo(uuid, uuid, text)    to authenticated;
grant  execute on function public.academia_borrar_grupo(uuid, uuid)           to authenticated;
grant  execute on function public.academia_editar_alumnos(uuid, uuid[], jsonb) to authenticated;
