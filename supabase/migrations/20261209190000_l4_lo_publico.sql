-- ============================================================================
-- Enséñame Ya — L4 · A4: lo público y el alumno (docs/PLAN-CIERRE-ACADEMIAS.md
-- §3 «Lote 4», REQUERIMIENTOS.md RA-07, RA-13, RA-20 y §6).
--
-- ── QUÉ HACE ────────────────────────────────────────────────────────────────
-- 1 · `products_select_academia` (RLS de lectura de products). La versión de
--     `20261009170100:309` dejaba a la lista activa leer CUALQUIER oferta de su
--     academia: también las pausadas o en borrador, las de un tutor sin aprobar
--     y las de una academia SUSPENDIDA (RA-20 dice que desaparece del público, y
--     el alumno de la lista es público a estos efectos). Ahora:
--       · el owner (es_admin_de_academia) sigue leyéndolas todas, también con la
--         academia suspendida: es su portal;
--       · la lista activa (es_alumno_de_academia) solo las ACTIVAS, de tutor
--         APROBADO y de academia ACTIVA — las mismas condiciones que
--         `products_select_public` (L1, `20261209160300:222`) menos la de
--         `visibility`, que es lo único que la lista tiene de más.
--     Las otras cuatro políticas de select no se tocan y cubren el resto:
--       · products_select_public (L1) — anon y todos: activa, pública, tutor
--         aprobado y academia nula o ACTIVA. Ya excluía privadas y suspendidas;
--       · products_select_own     — el tutor dueño (también el de academia);
--       · products_select_admin   — el admin de EY;
--       · products_select_booked  — quien tiene una reserva de ella, aunque
--         haya salido de la lista o la academia esté suspendida (RA-20: «las
--         reservas existentes siguen su curso»).
--     Nada de esto toca las ofertas independientes (academy_id is null): la
--     política que cambia empieza por `academy_id is not null`.
--     ⚠️ La RLS NO BASTA (§6 del plan): al alumno de la lista le siguen saliendo
--     las privadas en cualquier consulta a products. El catálogo general
--     (/classes, /search, home, sitemap, la ficha de un tutor de academia) tiene
--     que filtrar `visibility = 'public'` en src/. Las nacidas de una grupal
--     (`group_template_id`) se siguen filtrando donde ya se filtraban: esta
--     migración no cambia nada de eso.
--
-- 2 · `tutors_public` sin los tutores de academia (`tutor_profiles.academy_id`
--     no nulo). Esta vista SOLO la usa el directorio /tutores y los extremos del
--     filtro de precio (`src/lib/catalog/queries.ts`: listApprovedTutors,
--     tutorPriceBounds); la ficha /tutores/<slug> lee `tutor_profiles` directo
--     y sigue existiendo para el tutor de academia. Mismas columnas y en el
--     mismo orden → `create or replace view` vale (no hace falta drop + create)
--     y conserva los grants, que igualmente se reponen aquí con service_role.
--     Ninguna otra vista ni función de las migraciones lee `tutors_public`.
--
--     LA MARCA DE ACADEMIA («{Academia} · con {tutor}») NO necesita vista
--     nueva: `academies` ya da a anon y authenticated, por grant de columna
--     (`20261009170100:89`), `id, slug, name, logo_path, brand_color,
--     policies_url, status…`, y su RLS (`academies_select_active`) solo deja ver
--     las ACTIVAS. La tarjeta embebe con la FK NOMBRADA (regla 10: `bookings`
--     también une products con academies):
--       academia:academies!products_academy_id_fkey(name, slug)
--     y la ficha del tutor:
--       academia:academies!tutor_profiles_academy_id_fkey(name, slug)
--     D-8 (ficha de tutor de academia suspendida → 404) se decide en la página
--     con esos dos datos: `tutor_profiles.academy_id` no nulo y el embed nulo =
--     academia no activa (suspendida o en borrador) → notFound(). No se cambia
--     la RLS de `tutor_profiles`: de ella cuelgan reservas, chat y payouts.
--
-- 3 · `acceso_a_la_oferta(p_ref)` — RA-07. Recibe el SLUG o el uuid (lo mismo
--     que acepta /mentorias/[id]: `productIdFrom` resuelve el slug por RLS y,
--     para una privada que no puedes ver, devuelve null; por eso la función no
--     puede pedir el uuid). Dice si quien mira la puede ver y reservar y, si no,
--     por qué. Qué devuelve a quien NO puede ver la oferta:
--       · privada, activa, de tutor aprobado y academia ACTIVA → UNA fila con
--         oferta_id NULL, puede_ver false, motivo 'solo_alumnos' y el id, nombre
--         y slug de la academia. Es lo mínimo para «Esta clase es solo para
--         alumnos de {academia}» con enlace a /academias/<slug>; nombre y slug
--         de una academia activa ya son públicos por `academies`. Ni título, ni
--         tutor, ni precio, ni el uuid de la oferta.
--       · cualquier otro caso (no existe, pausada, borrador, tutor sin aprobar,
--         academia suspendida o en borrador) → CERO filas, igual que un slug
--         que no existe: la página da 404 y no confirma que la oferta exista.
--         Una academia suspendida no enseña ni su nombre (RA-20, D-8).
--     A quien SÍ la ve (la misma unión de políticas de arriba, replicada aquí
--     porque la función es security definer) le devuelve oferta_id y, si no
--     puede reservar, el motivo, con las mismas reglas que create_booking_line
--     (versión viva `20261209180000:139-185`), que sigue siendo la barrera:
--     esta función solo pinta.
--
-- 4 · RA-13 ya está cerrado en BD, no se toca: `aplicar_credito`
--     (`20261009190000:1274`, «los créditos no sirven para clases de
--     academia»), `comprar_regalo` (`20261017110000:1226`, versión viva, «las
--     clases de academia no se pueden regalar») y
--     `referral_conversions_pending` (`20261009190000:1602-1609`). El canje de
--     un regalo pasa por `aplicar_credito`. Queda en src/ esconder «Regalar» y
--     el selector de créditos en las ofertas de academia.
--
-- 5 · `home_testimonials` (versión viva `20260826230000:467-494`). Es security
--     definer con grant a anon y la pinta la home (`queries.ts:1450`): sacaba
--     `pr.title` de CUALQUIER oferta activa de tutor aprobado, así que anon
--     leía en portada el título de una PRIVADA de academia, o el de una oferta
--     de academia suspendida o en borrador. Mismo hueco que cierra el punto 1,
--     por la puerta de atrás. Se le añaden las dos condiciones de
--     `products_select_public` que le faltaban: `visibility = 'public'` y
--     academia nula o ACTIVA. La firma no cambia → `create or replace` vale
--     (regla 12 no aplica).
-- ============================================================================


-- ── 1 · products_select_academia ────────────────────────────────────────────
drop policy if exists "products_select_academia" on public.products;
create policy "products_select_academia"
  on public.products for select
  to authenticated
  using (
    academy_id is not null
    and (
      public.es_admin_de_academia(academy_id)
      or (
        public.es_alumno_de_academia(academy_id)
        and status = 'active'
        and exists (select 1 from public.tutor_profiles tp
                     where tp.profile_id = products.tutor_id
                       and tp.approval_status = 'approved')
        and exists (select 1 from public.academies a
                     where a.id = products.academy_id
                       and a.status = 'active')
      )
    )
  );

comment on policy "products_select_academia" on public.products is
  'RA-07/20 (L4) · ofertas de academia: el owner las lee TODAS (también con la academia suspendida: es su portal); la lista activa solo las activas, de tutor aprobado y de academia activa — privadas incluidas, que es lo único que tiene de más que products_select_public. El tutor por products_select_own, el admin de EY por products_select_admin y quien ya la reservó por products_select_booked. ⚠️ La RLS no basta: el catálogo general filtra visibility = public en src/.';


-- ── 2 · tutors_public sin los tutores de academia ───────────────────────────
-- Copia de `20261016200000:36-58` + el `where`. Mismas columnas, mismo orden.
create or replace view public.tutors_public
with (security_invoker = true) as
select
  tp.profile_id,
  tp.display_name,
  tp.avatar_path,
  tp.headline,
  tp.bio,
  tp.rating_avg,
  tp.rating_count,
  tp.approval_status,
  barata.price_amount as price_from,
  barata.currency     as price_currency,
  tp.badges
from public.tutor_profiles tp
left join lateral (
  select pr.price_amount, pr.currency
  from public.products pr
  where pr.tutor_id = tp.profile_id
    and pr.status = 'active'
  order by pr.price_amount asc
  limit 1
) barata on true
where tp.academy_id is null;

comment on view public.tutors_public is
  'Directorio /tutores y extremos del filtro de precio (DD-04). security_invoker: hereda la RLS de tutor_profiles y products. Columnas explícitas. Desde L4 (20261209190000) SIN los tutores de academia (tutor_profiles.academy_id no nulo, REQUERIMIENTOS §6): su ficha /tutores/<slug> existe, pero no salen en el directorio general.';

grant select on public.tutors_public to anon, authenticated, service_role;


-- ── 3 · acceso_a_la_oferta · RA-07 ──────────────────────────────────────────
-- Función nueva: `drop if exists` por si una versión previa en dev tuviera
-- otra firma (regla 12: nunca dos sobrecargas).
drop function if exists public.acceso_a_la_oferta(text);

create function public.acceso_a_la_oferta(p_ref text)
returns table (
  oferta_id       uuid,
  puede_ver       boolean,
  puede_reservar  boolean,
  motivo          text,
  academia_id     uuid,
  academia_nombre text,
  academia_slug   text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid      uuid := (select auth.uid());
  v_p        record;
  v_ac_id    uuid;
  v_ac_nom   text;
  v_ac_slug  text;
  v_ac_est   text;
  v_ac_com   numeric;
  v_aprobado boolean;
  v_alumno   boolean := false;
  v_ve       boolean;
begin
  if p_ref is null or btrim(p_ref) = '' then
    return;
  end if;

  if p_ref ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    select p.id, p.tutor_id, p.status::text as estado, p.visibility, p.assignment_mode,
           p.pricing_model::text as modelo, p.price_amount, p.academy_id
      into v_p
      from public.products p where p.id = p_ref::uuid;
  else
    select p.id, p.tutor_id, p.status::text as estado, p.visibility, p.assignment_mode,
           p.pricing_model::text as modelo, p.price_amount, p.academy_id
      into v_p
      from public.products p where p.slug = p_ref;
  end if;
  if v_p.id is null then
    return;
  end if;

  v_aprobado := exists (select 1 from public.tutor_profiles tp
                         where tp.profile_id = v_p.tutor_id
                           and tp.approval_status = 'approved');

  if v_p.academy_id is not null then
    select a.id, a.name, a.slug, a.status::text, a.commission_pct
      into v_ac_id, v_ac_nom, v_ac_slug, v_ac_est, v_ac_com
      from public.academies a where a.id = v_p.academy_id;
    v_alumno := v_uid is not null and public.es_alumno_de_academia(v_p.academy_id);
  end if;

  -- La misma unión que las cinco políticas de select de products. El coalesce
  -- importa: con anon, `tutor_id = null` es NULL y `if not v_ve` lo dejaría pasar.
  v_ve := coalesce(public.has_role('admin')
       or v_p.tutor_id = v_uid
       or exists (select 1 from public.bookings b
                   where b.product_id = v_p.id and b.student_id = v_uid)
       or (v_p.academy_id is not null and v_uid is not null
           and public.es_admin_de_academia(v_p.academy_id))
       or (v_p.estado = 'active' and v_aprobado
           and (v_p.academy_id is null or v_ac_est = 'active')
           and (v_p.visibility = 'public' or v_alumno)), false);

  -- ── Oferta independiente ──
  if v_p.academy_id is null then
    if not v_ve then
      return;
    end if;
    oferta_id := v_p.id;
    puede_ver := true;
    if v_p.estado <> 'active' or not v_aprobado then
      puede_reservar := false;
      motivo         := 'no_disponible';
    elsif v_p.modelo = 'group' then
      -- Grupal (plantilla o clase nacida): cupos, cierre de inscripción (RG-17)
      -- y «no en tu propia clase» los decide su flujo, no esta función. NULL =
      -- «no lo sé»: la ficha sigue con su lógica de grupales de siempre.
      puede_reservar := null;
      motivo         := null;
    else
      puede_reservar := true;
      motivo         := null;
    end if;
    return next;
    return;
  end if;

  -- ── Oferta de academia ──
  -- Lo que no sea «privada viva de academia activa» no se le enseña a quien no
  -- la ve: cero filas, como un slug inexistente.
  if not v_ve and not (v_p.visibility = 'private' and v_p.estado = 'active'
                       and v_aprobado and v_ac_est = 'active') then
    return;
  end if;

  academia_id     := v_ac_id;
  academia_nombre := v_ac_nom;
  academia_slug   := v_ac_slug;

  if not v_ve then
    -- RA-07: lo mínimo para el aviso.
    oferta_id      := null;
    puede_ver      := false;
    puede_reservar := false;
    motivo         := 'solo_alumnos';
    return next;
    return;
  end if;

  oferta_id := v_p.id;
  puede_ver := true;
  motivo := case
    when v_ac_est is distinct from 'active'             then 'academia_no_disponible'  -- RA-20
    when v_p.estado <> 'active' or not v_aprobado        then 'no_disponible'
    when v_p.visibility = 'private' and not v_alumno     then 'solo_alumnos'            -- RA-07
    when v_p.assignment_mode = 'assigned'                then 'la_asigna_la_academia'   -- RA-24
    when v_p.price_amount > 0 and v_ac_com is null      then 'sin_acuerdo'        -- RA-22
    when v_p.modelo = 'group'                            then 'grupal_no_disponible'    -- RG-21
  end;
  puede_reservar := motivo is null;
  return next;
  return;
end;
$$;

comment on function public.acceso_a_la_oferta(text) is
  'RA-07 (L4) · por slug o uuid: si quien mira puede ver y reservar la oferta y, si no, el motivo (solo_alumnos, academia_no_disponible, no_disponible, la_asigna_la_academia, sin_acuerdo, grupal_no_disponible). A quien NO la ve solo le contesta para una PRIVADA viva de academia activa: una fila sin oferta_id, con el nombre y el slug de la academia, para «Esta clase es solo para alumnos de {academia}». Cualquier otro caso que no ve → cero filas (404, sin confirmar que existe). En una GRUPAL independiente viva puede_reservar = NULL: cupos, RG-17 y «no en tu propia clase» no se miran aquí. security definer porque la privada no se lee por RLS; replica la unión de las políticas de select de products. Solo pinta: la barrera es create_booking_line.';

revoke execute on function public.acceso_a_la_oferta(text) from public;
grant  execute on function public.acceso_a_la_oferta(text) to anon, authenticated, service_role;


-- ── 5 · home_testimonials sin privadas ni academias no activas ──────────────
-- Copia de `20260826230000:467-494` + las dos últimas condiciones del `where`.
create or replace function public.home_testimonials(p_limit integer default 7)
returns table (
  id      uuid,
  comment text,
  rating  smallint,
  author  text,
  context text
)
language sql
stable
security definer
set search_path = ''
as $$
  select r.id,
         r.comment,
         r.rating,
         coalesce(r.author_display, 'Alumno') as author,
         pr.title as context
    from public.reviews r
    join public.products      pr on pr.id         = r.product_id
    join public.tutor_profiles tp on tp.profile_id = pr.tutor_id
   where r.comment is not null
     and length(btrim(r.comment)) > 0
     and r.rating >= 4                    -- testimonios, no reseñas a secas
     and pr.status = 'active'             -- ni borradores, ni pausadas, ni archivadas
     and tp.approval_status = 'approved'  -- ni sin aprobar, ni suspendidas, ni anonimizadas
     and pr.visibility = 'public'         -- RA-07 (L4): una privada no sale en portada
     and (pr.academy_id is null           -- RA-20 (L4): ni de academia suspendida o en borrador
          or exists (select 1 from public.academies a
                      where a.id = pr.academy_id
                        and a.status = 'active'))
   order by r.created_at desc
   limit greatest(1, least(p_limit, 20));
$$;

comment on function public.home_testimonials(integer) is
  'Testimonios de la home (≥4★ con comentario). security definer: replica a mano el catálogo público de products_select_public — oferta activa, PÚBLICA, de tutor aprobado y de academia nula o ACTIVA (L4, 20261209190000). Si esa política cambia, esta función también.';

revoke execute on function public.home_testimonials(integer) from public;
grant  execute on function public.home_testimonials(integer) to anon, authenticated, service_role;


-- ── L4 · academies_public: cifras y «desde $X» solo de lo público ───────────
-- La vista es security_invoker, así que a un alumno de la lista la RLS
-- (`products_select_academia`) le dejaba contar y poner precio con las ofertas
-- PRIVADAS. Mismas columnas: create or replace conserva grants y comments.
create or replace view public.academies_public
with (security_invoker = true) as
select
  a.id,
  a.slug,
  a.name,
  a.tagline,
  a.description,
  a.logo_path,
  a.brand_color,
  a.website,
  a.created_at,

  coalesce(t.tutor_count, 0)   as tutor_count,
  -- Nota media PONDERADA por el número de reseñas de cada tutor: la media de
  -- las medias le daría el mismo peso al tutor con 40 reseñas que al que
  -- tiene 1. `null` = la academia aún no tiene ninguna reseña, que no es lo
  -- mismo que un 0 (cinco estrellas vacías donde no hay dato).
  t.rating_avg,
  coalesce(t.rating_count, 0)  as rating_count,

  coalesce(p.product_count, 0) as product_count,
  -- Precio de entrada: la mentoría activa más barata de sus tutores. Mismo
  -- criterio que `tutors_public` (`20260804120000`) — en un paquete compite su
  -- precio TOTAL, no el equivalente por sesión.
  barata.price_amount          as price_from,
  barata.currency              as price_currency
from public.academies a
left join lateral (
  select
    count(*)::int                         as tutor_count,
    sum(tp.rating_count)::int             as rating_count,
    case when sum(tp.rating_count) > 0
         then round(
                sum(coalesce(tp.rating_avg, 0) * tp.rating_count)
                / sum(tp.rating_count),
                2)
    end                                   as rating_avg
  from public.tutor_profiles tp
  where tp.academy_id = a.id
    and tp.approval_status = 'approved'
) t on true
left join lateral (
  select count(*)::int as product_count
  from public.products pr
  join public.tutor_profiles tp on tp.profile_id = pr.tutor_id
  where tp.academy_id = a.id
    and tp.approval_status = 'approved'
    and pr.status = 'active'
    and pr.visibility = 'public'        -- L4 · §6: la lista ve las privadas por RLS; aquí no cuentan
    and pr.group_template_id is null    -- RG-01: las clases nacidas no son oferta
) p on true
left join lateral (
  select pr.price_amount, pr.currency
  from public.products pr
  join public.tutor_profiles tp on tp.profile_id = pr.tutor_id
  where tp.academy_id = a.id
    and tp.approval_status = 'approved'
    and pr.status = 'active'
    and pr.visibility = 'public'        -- L4 · §6: la lista ve las privadas por RLS; aquí no cuentan
    and pr.group_template_id is null    -- RG-01: las clases nacidas no son oferta
  order by pr.price_amount asc
  limit 1
) barata on true;
