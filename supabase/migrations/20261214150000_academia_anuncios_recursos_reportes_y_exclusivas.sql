-- ════════════════════════════════════════════════════════════════════════════
-- Lote 3 de la reunión del 11-dic-2026: lo que la academia hace por su cuenta
-- ════════════════════════════════════════════════════════════════════════════
--
--   1 · Reportar desde su chat (solo lectura hasta hoy). El reporte cae en la
--       MISMA bandeja de EY (`conversation_reports`) y la academia ve los de
--       sus conversaciones, los suyos y los de sus alumnos o tutores.
--   2 · Anuncios para sus alumnos, sus tutores o ambos.
--   3 · Recursos para sus tutores, en la tabla de «Recursos para redes»
--       (`social_resources.academy_id`). Solo ENLACES: un fichero pediría
--       políticas en el bucket privado y URLs firmadas.
--       ponytail: enlaces (Canva/Drive) cubren el caso; ficheros cuando lo pidan.
--   4 · Clases exclusivas en la ficha pública: una privada con
--       `mostrar_en_ficha` se ENSEÑA a quien no es de la lista (sin reservar)
--       con un «¿Cómo me uno?». Apagado por defecto.

-- ── 1 · Reportar desde el chat de la academia ──────────────────────────────
create or replace function public.academia_reportar_conversacion(
  p_academy uuid, p_conversation uuid, p_reason text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reason text := left(btrim(coalesce(p_reason, '')), 2000);
  v_id uuid;
begin
  perform public.academia_puerta(p_academy);
  -- La misma comprobación que `academia_mensajes`: el hilo es de un tutor suyo.
  if not exists (
    select 1 from public.conversations c
      join public.tutor_profiles tp on tp.profile_id = c.tutor_id and tp.academy_id = p_academy
     where c.id = p_conversation
  ) then
    raise exception 'no tienes acceso a esta conversación' using errcode = '42501';
  end if;
  if v_reason = '' then
    raise exception 'cuéntanos qué pasó' using errcode = 'check_violation';
  end if;

  insert into public.conversation_reports (conversation_id, reporter_id, reason)
  values (p_conversation, (select auth.uid()), '[Academia] ' || v_reason)
  returning id into v_id;
  return v_id;
end;
$$;

comment on function public.academia_reportar_conversacion(uuid, uuid, text) is
  'Reunión 11-dic · la academia reporta un hilo de uno de sus tutores. Cae en conversation_reports (la bandeja de EY), con el motivo prefijado «[Academia]». 20261214150000.';

revoke execute on function public.academia_reportar_conversacion(uuid, uuid, text) from public, anon;
grant  execute on function public.academia_reportar_conversacion(uuid, uuid, text) to authenticated;

-- La academia ve los reportes de las conversaciones de sus tutores.
drop policy if exists "conversation_reports_select_academia" on public.conversation_reports;
create policy "conversation_reports_select_academia"
  on public.conversation_reports for select to authenticated
  using ( exists (
    select 1 from public.conversations c
      join public.tutor_profiles tp on tp.profile_id = c.tutor_id
     where c.id = conversation_id
       and tp.academy_id is not null
       and public.es_admin_de_academia(tp.academy_id)
  ) );


-- ── 2 · Anuncios ─────────────────────────────────────────────────────────────
create table if not exists public.academy_announcements (
  id          uuid primary key default gen_random_uuid(),
  academy_id  uuid not null references public.academies (id) on delete cascade,
  audience    text not null check (audience in ('students', 'tutors', 'all')),
  title       text not null check (length(btrim(title)) between 1 and 120),
  body        text not null check (length(btrim(body)) between 1 and 2000),
  expires_on  date,
  created_by  uuid references public.profiles (id) on delete set null default auth.uid(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

comment on table public.academy_announcements is
  'Reunión 11-dic · anuncios de una academia a sus alumnos (students), sus tutores (tutors) o ambos (all). expires_on: el último día que se ve (null = hasta borrarlo). Se escriben por academia_guardar_anuncio / academia_borrar_anuncio. 20261214150000.';

create index if not exists academy_announcements_academy on public.academy_announcements (academy_id, created_at desc);

drop trigger if exists academy_announcements_updated_at on public.academy_announcements;
create trigger academy_announcements_updated_at
  before update on public.academy_announcements
  for each row execute function public.set_updated_at();

alter table public.academy_announcements enable row level security;

-- La academia y EY ven todos los suyos; el tutor y el alumno, los de su
-- audiencia. La caducidad la filtra la pantalla (la academia sí ve los viejos).
drop policy if exists "academy_announcements_select" on public.academy_announcements;
create policy "academy_announcements_select" on public.academy_announcements
  for select to authenticated
  using (
    public.es_admin_de_academia(academy_id)
    or public.has_role('admin')
    or (audience in ('tutors', 'all') and exists (
          select 1 from public.tutor_profiles tp
           where tp.profile_id = (select auth.uid()) and tp.academy_id = academy_announcements.academy_id))
    or (audience in ('students', 'all') and public.es_alumno_de_academia(academy_id))
  );

grant select on public.academy_announcements to authenticated;
grant select, insert, update, delete on public.academy_announcements to service_role;

create or replace function public.academia_guardar_anuncio(p_academy uuid, p_id uuid, p_datos jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid := p_id;
begin
  perform public.academia_puerta(p_academy);
  if v_id is null then
    insert into public.academy_announcements (academy_id, audience, title, body, expires_on)
    values (p_academy, p_datos->>'audience', btrim(p_datos->>'title'), btrim(p_datos->>'body'),
            nullif(p_datos->>'expires_on', '')::date)
    returning id into v_id;
  else
    update public.academy_announcements a set
      audience = p_datos->>'audience', title = btrim(p_datos->>'title'),
      body = btrim(p_datos->>'body'), expires_on = nullif(p_datos->>'expires_on', '')::date
     where a.id = v_id and a.academy_id = p_academy;
    if not found then
      raise exception 'ese anuncio no es de esta academia' using errcode = '42501';
    end if;
  end if;
  return v_id;
end;
$$;

create or replace function public.academia_borrar_anuncio(p_academy uuid, p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.academia_puerta(p_academy);
  delete from public.academy_announcements a where a.id = p_id and a.academy_id = p_academy;
end;
$$;

comment on function public.academia_guardar_anuncio(uuid, uuid, jsonb) is 'Reunión 11-dic · crea (p_id null) o edita un anuncio: audience, title, body, expires_on. academia_puerta.';
comment on function public.academia_borrar_anuncio(uuid, uuid) is 'Reunión 11-dic · borra un anuncio de la academia.';

revoke execute on function public.academia_guardar_anuncio(uuid, uuid, jsonb) from public, anon;
revoke execute on function public.academia_borrar_anuncio(uuid, uuid)         from public, anon;
grant  execute on function public.academia_guardar_anuncio(uuid, uuid, jsonb) to authenticated;
grant  execute on function public.academia_borrar_anuncio(uuid, uuid)         to authenticated;


-- ── 3 · Recursos de la academia para sus tutores ───────────────────────────
alter table public.social_resources
  add column if not exists academy_id uuid references public.academies (id) on delete cascade;
comment on column public.social_resources.academy_id is
  'Reunión 11-dic · null = recurso de Enséñame Ya; con valor = de esa academia, solo para SUS tutores (audience ''all''). Solo enlaces. Se escriben por academia_guardar_recurso.';

create index if not exists social_resources_academy on public.social_resources (academy_id) where academy_id is not null;

-- La política del tutor, con la academia: los de EY a quien toque como hasta
-- hoy; los de una academia, solo a los tutores de ESA academia.
drop policy if exists "social_resources_select_tutor" on public.social_resources;
create policy "social_resources_select_tutor"
  on public.social_resources for select to authenticated
  using (
    is_published
    and deleted_at is null
    and exists (
      select 1
        from public.tutor_profiles tp
       where tp.profile_id = (select auth.uid())
         and tp.approval_status not in ('rejected', 'suspended')
         and (social_resources.academy_id is null or tp.academy_id = social_resources.academy_id)
         and (
              audience = 'all'
           or (audience = 'approved' and tp.approval_status = 'approved')
           or (audience = 'tiers'    and tp.approval_status = 'approved'
                                     and tp.tier_id = any (tier_ids))
           or (audience = 'tutors'   and tp.profile_id = any (tutor_ids))
         )
    )
  );

drop policy if exists "social_resources_select_academia" on public.social_resources;
create policy "social_resources_select_academia"
  on public.social_resources for select to authenticated
  using ( academy_id is not null and deleted_at is null and public.es_admin_de_academia(academy_id) );

create or replace function public.academia_guardar_recurso(p_academy uuid, p_datos jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  perform public.academia_puerta(p_academy);
  insert into public.social_resources
    (academy_id, title, description, category, kind, external_url, audience, is_published, created_by)
  values
    (p_academy, btrim(p_datos->>'title'), nullif(btrim(p_datos->>'description'), ''),
     nullif(btrim(p_datos->>'category'), ''), 'link', btrim(p_datos->>'external_url'),
     'all', true, (select auth.uid()))
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.academia_borrar_recurso(p_academy uuid, p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.academia_puerta(p_academy);
  update public.social_resources r set deleted_at = now()
   where r.id = p_id and r.academy_id = p_academy and r.deleted_at is null;
end;
$$;

comment on function public.academia_guardar_recurso(uuid, jsonb) is 'Reunión 11-dic · la academia publica un ENLACE (title, description, category, external_url https) para sus tutores.';
comment on function public.academia_borrar_recurso(uuid, uuid) is 'Reunión 11-dic · baja lógica de un recurso de la academia.';

revoke execute on function public.academia_guardar_recurso(uuid, jsonb) from public, anon;
revoke execute on function public.academia_borrar_recurso(uuid, uuid)   from public, anon;
grant  execute on function public.academia_guardar_recurso(uuid, jsonb) to authenticated;
grant  execute on function public.academia_borrar_recurso(uuid, uuid)   to authenticated;


-- ── 4 · Clases exclusivas en la ficha pública ──────────────────────────────
alter table public.products add column if not exists mostrar_en_ficha boolean not null default false;
comment on column public.products.mostrar_en_ficha is
  'Reunión 11-dic · solo privadas de academia: true = la ficha pública la ENSEÑA a quien no es de la lista, sin reservar, con «¿Cómo me uno?». Por defecto no. La pone academia_mostrar_en_ficha.';

create or replace function public.academia_mostrar_en_ficha(p_academy uuid, p_product uuid, p_valor boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.academia_puerta(p_academy);
  update public.products p set mostrar_en_ficha = coalesce(p_valor, false)
   where p.id = p_product and p.academy_id = p_academy and p.visibility = 'private';
  if not found then
    raise exception 'esa clase privada no es de esta academia' using errcode = '42501';
  end if;
end;
$$;

comment on function public.academia_mostrar_en_ficha(uuid, uuid, boolean) is 'Reunión 11-dic · enciende o apaga mostrar_en_ficha de una clase PRIVADA de la academia.';
revoke execute on function public.academia_mostrar_en_ficha(uuid, uuid, boolean) from public, anon;
grant  execute on function public.academia_mostrar_en_ficha(uuid, uuid, boolean) to authenticated;

-- Lo que ve un visitante: columnas explícitas, solo activas, de tutores
-- aprobados, de academias activas, nunca clases nacidas (group_template_id).
create or replace function public.exclusivas_de_academia(p_academy uuid)
returns table (id uuid, title text, tutor_name text, pricing_model text,
               price_amount bigint, currency text, session_duration_min integer)
language sql
stable
security definer
set search_path = ''
as $$
  select p.id, p.title, coalesce(nullif(btrim(tp.display_name), ''), 'Tutor'),
         p.pricing_model::text, p.price_amount::bigint, p.currency::text, p.session_duration_min::integer
    from public.products p
    join public.academies a on a.id = p.academy_id and a.status = 'active'
    join public.tutor_profiles tp on tp.profile_id = p.tutor_id and tp.approval_status = 'approved'
   where p.academy_id = p_academy
     and p.visibility = 'private'
     and p.status = 'active'
     and p.mostrar_en_ficha
     and p.group_template_id is null
   order by p.price_amount, p.title;
$$;

comment on function public.exclusivas_de_academia(uuid) is
  'Reunión 11-dic · las privadas que la academia decidió ENSEÑAR en su ficha pública (mostrar_en_ficha). Columnas explícitas; para anon. 20261214150000.';
grant execute on function public.exclusivas_de_academia(uuid) to anon, authenticated;
