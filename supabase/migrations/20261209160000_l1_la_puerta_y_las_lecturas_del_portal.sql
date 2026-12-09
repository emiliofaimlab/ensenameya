-- ============================================================================
-- Enséñame Ya — L1 · la puerta del portal /academia y sus lecturas
--
-- ── POR QUÉ ────────────────────────────────────────────────────────────────
-- `docs/REQUERIMIENTOS.md` §5 «Seguridad»: el portal NO abre RLS en las tablas
-- existentes. Todo pasa por funciones `academia_*(p_academy, …)` security
-- definer que empiezan comprobando `owner_id = auth.uid() or has_role('admin')`,
-- para que haya UN solo lugar que auditar. Y §4 «Ver como la academia»: el
-- admin de EY entra por las MISMAS funciones, no se construye dos veces.
-- Plan: `docs/PLAN-CIERRE-ACADEMIAS.md` §3 Lote 1, migración 1.
--
-- Hacía falta además porque las columnas privadas de `academies` (owner_id,
-- pending_changes, pending_changes_rejection, commission_pct…) no tienen grant
-- de columna para authenticated (`20261009170100:87-90`) y la RLS pública solo
-- deja ver las `active`: el dueño de una academia en `draft` no podía ni leer
-- su propia ficha por la Data API.
--
-- ── LO QUE HAY QUE SABER ───────────────────────────────────────────────────
-- · `academia_puerta(p_academy)` es INTERNA: sin grant a authenticated. La
--   llaman las demás, que son security definer y corren como su dueño. Deja
--   pasar a (owner_id = auth.uid() y status <> 'suspended') o a
--   has_role('admin'). El resto recibe 42501, TAMBIÉN si la academia no existe:
--   la respuesta no distingue «no es tuya» de «no existe» (aislamiento A/B).
-- · `draft` entra: el dueño de una academia que aún no se activó tiene que poder
--   ver su ficha. `mi_academia()` (`20261109160000:15-27`) ya lo admite y NO se
--   toca aquí.
-- · `academia_ficha` NO devuelve `agreement_notes` (RA-21: lo pactado solo lo
--   ve EY) ni la cuota fija.
-- · `academia_ofertas` filtra `group_template_id is null`: las clases grupales
--   NACIDAS no son ofertas (`src/app/(app)/academia/CLAUDE.md`).
-- · `academia_ingresos` va POR MONEDA, sin convertir (decisión del 11-sep: sin
--   tasa). El «cobrado» es el bruto SIN el 5 % de servicio del alumno (regla de
--   oro 2: gross_amount lo lleva dentro). La comisión de EY se lee de
--   `payments.platform_fee_amount`: `academies.commission_pct` es la parte DE LA
--   ACADEMIA (`20261009170100:64`), y calcularla desde ahí daría la cifra
--   invertida. Lo de la academia es `tutor_net_amount`.
-- · «Pendiente» replica el criterio de `run_payout_batch`
--   (`20261009190000`, bloque A): pagos `paid` (o grupales
--   `partially_refunded`) sin `payout_items`, más las órdenes de la academia que
--   aún no están pagadas ni fallidas. No mira la retención: es lo que falta por
--   llegar, no lo que se puede pagar hoy.
-- · Funciones NUEVAS (ninguna existía: `grep "function public.academia_"` vacío
--   antes de esta migración), así que `create or replace` no crea sobrecargas.
--   Si alguna cambia de argumentos o de tipo devuelto: drop + create y reponer
--   el grant (regla 12).
-- ============================================================================


-- ── 0 · La puerta ───────────────────────────────────────────────────────────
create or replace function public.academia_puerta(p_academy uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if public.has_role('admin') then
    return;
  end if;

  if p_academy is null or not exists (
       select 1 from public.academies a
        where a.id = p_academy
          and a.owner_id = (select auth.uid())
          and a.status <> 'suspended') then
    raise exception 'no tienes acceso a esta academia' using errcode = '42501';
  end if;
end;
$$;

comment on function public.academia_puerta(uuid) is
  'A3 · §5 · INTERNA. Lanza 42501 salvo que el usuario sea el owner_id de una academia no suspendida (draft incluida) o has_role(admin). La llaman todas las academia_*; no tiene grant a authenticated.';

revoke execute on function public.academia_puerta(uuid) from public, anon, authenticated;


-- ── 1 · Ficha (perfil + lo que el portal necesita del acuerdo) ──────────────
create or replace function public.academia_ficha(p_academy uuid)
returns table (
  id uuid, slug text, name text, tagline text, description text,
  logo_path text, cover_path text, brand_color text, website text,
  policies_url text, status public.academy_status, allow_public_offers boolean,
  commission_pct numeric, payout_country text, owner_id uuid,
  pending_changes jsonb, pending_changes_rejection text, created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform public.academia_puerta(p_academy);

  return query
  select a.id, a.slug, a.name, a.tagline, a.description,
         a.logo_path, a.cover_path, a.brand_color, a.website,
         a.policies_url, a.status, a.allow_public_offers,
         a.commission_pct, a.payout_country::text, a.owner_id,
         a.pending_changes, a.pending_changes_rejection, a.created_at
    from public.academies a
   where a.id = p_academy;
end;
$$;

comment on function public.academia_ficha(uuid) is
  'A3 · la ficha de la academia para su portal: perfil vigente, cambios pendientes (RA-06) con el motivo del último rechazo, comisión (RA-22, para el aviso «solo gratuitas») y permiso de ofertas públicas. Sin agreement_notes ni cuota fija. Funciona en draft.';


-- ── 2 · Resumen: los pendientes de §5 ───────────────────────────────────────
create or replace function public.academia_resumen(p_academy uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v jsonb;
begin
  perform public.academia_puerta(p_academy);

  select jsonb_build_object(
    'status',              a.status,
    'dias_libres_pendientes',
      (select count(*) from public.availability_requests r
        where r.academy_id = a.id and r.status = 'pending'),
    -- RA-17 · «Sin tutor: reasignar» que todavía importan: reserva viva con
    -- alguna sesión por delante.
    'reservas_sin_tutor',
      (select count(*) from public.bookings b
        where b.academy_id = a.id
          and b.needs_reassignment
          and b.status in ('pending_payment', 'pending_acceptance', 'confirmed', 'in_progress')
          and exists (select 1 from public.sessions s
                       where s.booking_id = b.id and s.status = 'scheduled'
                         and s.start_at > now())),
    'invitaciones_tutores',
      (select count(*) from public.academy_members m
        where m.academy_id = a.id and m.role = 'tutor' and m.status = 'invited'),
    'invitaciones_alumnos',
      (select count(*) from public.academy_members m
        where m.academy_id = a.id and m.role = 'student' and m.status = 'invited'),
    'perfil_en_revision',  a.pending_changes is not null,
    'motivo_rechazo',      a.pending_changes_rejection,
    'tutores_activos',
      (select count(*) from public.tutor_profiles tp
        where tp.academy_id = a.id and tp.approval_status = 'approved'),
    'alumnos_activos',
      (select count(*) from public.academy_members m
        where m.academy_id = a.id and m.role = 'student' and m.status = 'active'),
    'ofertas_activas',
      (select count(*) from public.products pr
        where pr.academy_id = a.id and pr.status = 'active'
          and pr.group_template_id is null)
  )
  into v
  from public.academies a
  where a.id = p_academy;

  return v;
end;
$$;

comment on function public.academia_resumen(uuid) is
  'A3 · §5 Resumen · pendientes de la academia: días libres por decidir (RA-14), reservas «Sin tutor» con sesión futura (RA-17), invitaciones sin aceptar por rol, perfil en revisión y motivo del rechazo (RA-06), y tres contadores. Las estadísticas del §8 llegan con A5.';


-- ── 3 · Tutores: invitado → identidad en revisión → activo ──────────────────
-- Une las dos fuentes: la invitación (`academy_members`, role tutor) y la
-- pertenencia real (`tutor_profiles.academy_id`). Hay tutores de la vitrina del
-- 15-sep (`20260915180000`) con academy_id y SIN fila en academy_members.
create or replace function public.academia_tutores(p_academy uuid)
returns table (
  member_id uuid, profile_id uuid, email text, full_name text, avatar_path text,
  estado text, approval_status public.tutor_approval_status,
  identity_verification_status public.identity_verification_status,
  invited_at timestamptz, accepted_at timestamptz, ofertas bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform public.academia_puerta(p_academy);

  return query
  with miembros as (
    select m.id, m.email, m.profile_id, m.status, m.invited_at, m.accepted_at
      from public.academy_members m
     where m.academy_id = p_academy and m.role = 'tutor'
  ),
  perfiles as (
    select tp.profile_id, tp.display_name, tp.avatar_path,
           tp.approval_status, tp.identity_verification_status
      from public.tutor_profiles tp
     where tp.academy_id = p_academy
  ),
  -- Una fila por persona: por perfil si lo hay; si no, por invitación.
  filas as (
    select coalesce(mi.profile_id, pe.profile_id) as profile_id,
           mi.id as member_id, mi.email as m_email, mi.status as m_status,
           mi.invited_at, mi.accepted_at,
           pe.display_name, pe.avatar_path, pe.approval_status,
           pe.identity_verification_status,
           pe.profile_id is not null as tiene_perfil
      from miembros mi
      full join perfiles pe on pe.profile_id = mi.profile_id
  )
  select f.member_id,
         f.profile_id,
         coalesce(f.m_email, lower(u.email::text)),
         coalesce(nullif(btrim(f.display_name), ''), p.full_name),
         coalesce(f.avatar_path, p.avatar_path),
         -- `invited` va ANTES que `suspended`: a un tutor dado de baja y vuelto a
         -- invitar la academia lo ve como invitado, no como baja.
         case
           when f.m_status = 'removed' then 'baja'
           when f.m_status = 'invited' or not f.tiene_perfil then 'invitado'
           when f.approval_status = 'suspended' then 'baja'
           when f.approval_status = 'approved' then 'activo'
           when f.approval_status = 'rejected' then 'rechazado'
           else 'identidad_en_revision'
         end,
         f.approval_status,
         f.identity_verification_status,
         f.invited_at,
         f.accepted_at,
         (select count(*) from public.products pr
           where pr.academy_id = p_academy and pr.tutor_id = f.profile_id
             and pr.group_template_id is null)
    from filas f
    left join public.profiles p on p.id = f.profile_id
    left join auth.users u on u.id = f.profile_id
   order by 6, 4;
end;
$$;

comment on function public.academia_tutores(uuid) is
  'A3 · §5 Tutores · invitaciones y tutores de la academia. estado: invitado (sin perfil de tutor aún) · identidad_en_revision (approval pending) · activo (approved) · rechazado · baja (RA-17: removed o suspended). Incluye a los tutores de la vitrina sin fila en academy_members.';


-- ── 4 · Alumnos: la lista ───────────────────────────────────────────────────
create or replace function public.academia_alumnos(p_academy uuid)
returns table (
  member_id uuid, email text, profile_id uuid, full_name text, avatar_path text,
  status text, invited_at timestamptz, accepted_at timestamptz, reservas bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform public.academia_puerta(p_academy);

  return query
  select m.id, m.email, m.profile_id, p.full_name, p.avatar_path,
         m.status, m.invited_at, m.accepted_at,
         (select count(*) from public.bookings b
           where b.academy_id = p_academy and b.student_id = m.profile_id)
    from public.academy_members m
    left join public.profiles p on p.id = m.profile_id
   where m.academy_id = p_academy and m.role = 'student'
   order by case m.status when 'active' then 0 when 'invited' then 1 else 2 end,
            m.email;
end;
$$;

comment on function public.academia_alumnos(uuid) is
  'A3 · §5 Alumnos · la lista: active (ve las privadas, RA-07), invited (sin cuenta todavía) y removed (con rastro). reservas = reservas del alumno en ofertas de esta academia.';


-- ── 5 · Ofertas ─────────────────────────────────────────────────────────────
create or replace function public.academia_ofertas(p_academy uuid)
returns table (
  id uuid, title text, tutor_id uuid, tutor_name text, price_amount bigint,
  currency text, pricing_model public.pricing_model, session_duration_min integer,
  package_num_sessions integer, status public.product_status, visibility text,
  assignment_mode text, reservas bigint, created_at timestamptz, updated_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform public.academia_puerta(p_academy);

  return query
  select pr.id, pr.title, pr.tutor_id,
         coalesce(nullif(btrim(tp.display_name), ''), p.full_name),
         pr.price_amount::bigint, pr.currency::text, pr.pricing_model,
         pr.session_duration_min::integer, pr.package_num_sessions::integer,
         pr.status, pr.visibility, pr.assignment_mode,
         (select count(*) from public.bookings b where b.product_id = pr.id),
         pr.created_at, pr.updated_at
    from public.products pr
    left join public.tutor_profiles tp on tp.profile_id = pr.tutor_id
    left join public.profiles p on p.id = pr.tutor_id
   where pr.academy_id = p_academy
     and pr.group_template_id is null
   order by case pr.status when 'active' then 0 when 'draft' then 1
                           when 'paused' then 2 else 3 end,
            pr.created_at desc;
end;
$$;

comment on function public.academia_ofertas(uuid) is
  'A3 · §5 Ofertas · las ofertas de la academia con sus tres ajustes (RA-23). Sin las clases grupales nacidas (group_template_id is null).';


-- ── 6 · Horarios de UN tutor ────────────────────────────────────────────────
create or replace function public.academia_horarios(p_academy uuid, p_tutor uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.academia_puerta(p_academy);

  if not exists (select 1 from public.tutor_profiles tp
                  where tp.profile_id = p_tutor and tp.academy_id = p_academy) then
    raise exception 'ese tutor no es de esta academia' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'reglas', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', r.id, 'weekday', r.weekday,
               'start_time', r.start_time, 'end_time', r.end_time,
               'is_active', r.is_active)
             order by r.weekday, r.start_time)
        from public.availability_rules r
       where r.tutor_id = p_tutor), '[]'::jsonb),
    -- Solo lo que aún no pasó: los bloqueos viejos no se editan.
    'bloqueos', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', e.id, 'date', e.date, 'type', e.type,
               'start_time', e.start_time, 'end_time', e.end_time,
               'reason', e.reason)
             order by e.date, e.start_time nulls first)
        from public.availability_exceptions e
       where e.tutor_id = p_tutor
         and e.date >= (now() at time zone 'utc')::date - 1), '[]'::jsonb)
  );
end;
$$;

comment on function public.academia_horarios(uuid, uuid) is
  'A3 · §5 Horarios · reglas semanales y bloqueos (desde ayer en UTC) de un tutor de la academia. El tutor tiene que tener tutor_profiles.academy_id = p_academy. Escribe academia_guardar_horario (Lote 2).';


-- ── 7 · Peticiones de días libres (RA-14) ───────────────────────────────────
create or replace function public.academia_peticiones(p_academy uuid)
returns table (
  id uuid, tutor_id uuid, tutor_name text, date date, start_time time,
  end_time time, reason text, status text, decided_by uuid,
  decided_at timestamptz, created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform public.academia_puerta(p_academy);

  return query
  select r.id, r.tutor_id,
         coalesce(nullif(btrim(tp.display_name), ''), p.full_name),
         r.date, r.start_time, r.end_time, r.reason, r.status,
         r.decided_by, r.decided_at, r.created_at
    from public.availability_requests r
    left join public.tutor_profiles tp on tp.profile_id = r.tutor_id
    left join public.profiles p on p.id = r.tutor_id
   where r.academy_id = p_academy
   order by case r.status when 'pending' then 0 else 1 end,
            r.date, r.created_at;
end;
$$;

comment on function public.academia_peticiones(uuid) is
  'A3 · RA-14 · bandeja de availability_requests de la academia, las pendientes primero, con el nombre del tutor. Se resuelven con academia_resolver_peticion (Lote 2).';


-- ── 8 · Reservas, con filtros ───────────────────────────────────────────────
-- Filtros en jsonb y no como argumentos sueltos: supabase-js omite los
-- `undefined` y con varios opcionales PostgREST no encuentra la firma (regla 12;
-- mismo motivo que admin_guardar_academia). Claves admitidas, todas opcionales:
--   tutor (uuid) · estado (booking_status) · oferta (uuid) · alumno (uuid)
--   desde, hasta (date, UTC; por la fecha de alguna sesión de la reserva)
--   sin_tutor (boolean: solo needs_reassignment)
create or replace function public.academia_reservas(p_academy uuid, p_filtros jsonb default '{}'::jsonb)
returns table (
  id uuid, booking_ref text, product_id uuid, product_title text,
  tutor_id uuid, tutor_name text, student_id uuid, student_name text,
  status public.booking_status, pricing_model public.pricing_model,
  num_sessions integer, total_amount bigint, currency text,
  needs_reassignment boolean, mandatory boolean,
  proxima_sesion timestamptz, ultima_sesion timestamptz,
  created_at timestamptz, cancelled_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  f         jsonb := coalesce(p_filtros, '{}'::jsonb);
  v_tutor   uuid  := nullif(f->>'tutor', '')::uuid;
  v_oferta  uuid  := nullif(f->>'oferta', '')::uuid;
  v_alumno  uuid  := nullif(f->>'alumno', '')::uuid;
  v_estado  text  := nullif(f->>'estado', '');
  v_desde   date  := nullif(f->>'desde', '')::date;
  v_hasta   date  := nullif(f->>'hasta', '')::date;
  v_sin     boolean := coalesce((f->>'sin_tutor')::boolean, false);
begin
  perform public.academia_puerta(p_academy);

  return query
  select b.id, b.booking_ref, b.product_id, pr.title,
         b.tutor_id, coalesce(nullif(btrim(tp.display_name), ''), pt.full_name),
         b.student_id, ps.full_name,
         b.status, b.pricing_model,
         b.num_sessions::integer, b.total_amount::bigint, b.currency::text,
         b.needs_reassignment, b.mandatory,
         (select min(s.start_at) from public.sessions s
           where s.booking_id = b.id and s.status = 'scheduled' and s.start_at > now()),
         (select max(s.start_at) from public.sessions s where s.booking_id = b.id),
         b.created_at, b.cancelled_at
    from public.bookings b
    join public.products pr on pr.id = b.product_id
    left join public.tutor_profiles tp on tp.profile_id = b.tutor_id
    left join public.profiles pt on pt.id = b.tutor_id
    left join public.profiles ps on ps.id = b.student_id
   where b.academy_id = p_academy
     and (v_tutor  is null or b.tutor_id   = v_tutor)
     and (v_oferta is null or b.product_id = v_oferta)
     and (v_alumno is null or b.student_id = v_alumno)
     and (v_estado is null or b.status::text = v_estado)
     and (not v_sin or b.needs_reassignment)
     and (v_desde is null and v_hasta is null
          or exists (select 1 from public.sessions s
                      where s.booking_id = b.id
                        and (v_desde is null or s.start_at >= v_desde::timestamp at time zone 'utc')
                        and (v_hasta is null or s.start_at <  (v_hasta + 1)::timestamp at time zone 'utc')))
   order by b.needs_reassignment desc, b.created_at desc
   limit 500;
end;
$$;

comment on function public.academia_reservas(uuid, jsonb) is
  'A3 · §5 Reservas · reservas de las ofertas de la academia (bookings.academy_id). p_filtros jsonb: tutor, estado, oferta, alumno, desde/hasta (date UTC, por sesión) y sin_tutor. Las «Sin tutor» (RA-17) primero. Tope de 500 filas.';


-- ── 9 · Ingresos, por moneda ────────────────────────────────────────────────
create or replace function public.academia_ingresos(
  p_academy uuid, p_desde date default null, p_hasta date default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_desde timestamptz := p_desde::timestamp at time zone 'utc';
  v_hasta timestamptz := (p_hasta + 1)::timestamp at time zone 'utc';
begin
  perform public.academia_puerta(p_academy);

  return jsonb_build_object(
    'desde', p_desde,
    'hasta', p_hasta,
    'por_moneda', coalesce((
      -- `cobra` = el pago entra en la orden de la academia, MISMO filtro que
      -- build_payout_for_academy (`20261009190000`): paid, o grupal
      -- partially_refunded. Lo que entra lo hace por parte_del_tutor (neto menos
      -- lo devuelto), así que «neto» y «pendiente» se cuentan igual.
      with pagos as (
        select pa.*, b.pricing_model, b.status as booking_status,
               (pa.status = 'paid'
                or (pa.status = 'partially_refunded' and b.pricing_model = 'group')) as cobra,
               public.parte_del_tutor(pa.tutor_net_amount, pa.gross_amount, pa.refunded_amount) as parte
          from public.payments pa
          join public.bookings b on b.id = pa.booking_id
         where b.academy_id = p_academy
      ),
      -- En el periodo, por paid_at.
      cobrado as (
        select pg.currency::text as moneda,
               count(*) filter (where pg.status in ('paid', 'partially_refunded')) as pagos,
               coalesce(sum(pg.gross_amount - pg.service_fee_amount)
                        filter (where pg.status in ('paid', 'partially_refunded')), 0) as cobrado,
               coalesce(sum(pg.platform_fee_amount)
                        filter (where pg.status in ('paid', 'partially_refunded')), 0) as comision_ey,
               coalesce(sum(pg.parte) filter (where pg.cobra), 0) as neto,
               coalesce(sum(pg.refunded_amount)
                        filter (where pg.status in ('partially_refunded', 'refunded')), 0) as reembolsado
          from pagos pg
         where pg.paid_at is not null
           and (v_desde is null or pg.paid_at >= v_desde)
           and (v_hasta is null or pg.paid_at <  v_hasta)
         group by pg.currency
      ),
      -- Hoy, sin periodo: lo ganado que aún no entró en ninguna orden de pago
      -- (mismo criterio que run_payout_batch, sin la retención).
      sin_orden as (
        -- Sin las reservas canceladas o reembolsadas: el builder exige
        -- `completed`, así que esas nunca entran en una orden.
        select pg.currency::text as moneda, sum(pg.parte) as importe
          from pagos pg
         where pg.cobra
           and pg.booking_status not in ('cancelled', 'refunded')
           and not exists (select 1 from public.payout_items pi where pi.payment_id = pg.id)
         group by pg.currency
      ),
      en_orden as (
        select po.currency::text as moneda, sum(po.amount) as importe
          from public.payouts po
         where po.academy_id = p_academy
           and po.status in ('pending', 'scheduled', 'processing', 'on_hold')
         group by po.currency
      ),
      monedas as (
        select moneda from cobrado
        union select moneda from sin_orden
        union select moneda from en_orden
      )
      select jsonb_agg(jsonb_build_object(
               'moneda',          m.moneda,
               'pagos',           coalesce(c.pagos, 0),
               'cobrado',         coalesce(c.cobrado, 0),
               'comision_ey',     coalesce(c.comision_ey, 0),
               'neto',            coalesce(c.neto, 0),
               'reembolsado',     coalesce(c.reembolsado, 0),
               'pendiente_sin_orden', coalesce(so.importe, 0),
               'pendiente_en_orden',  coalesce(eo.importe, 0),
               'pendiente',       coalesce(so.importe, 0) + coalesce(eo.importe, 0))
             order by m.moneda)
        from monedas m
        left join cobrado   c  on c.moneda  = m.moneda
        left join sin_orden so on so.moneda = m.moneda
        left join en_orden  eo on eo.moneda = m.moneda
    ), '[]'::jsonb),
    'payouts', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', po.id, 'amount', po.amount, 'currency', po.currency,
               'status', po.status, 'provider', po.provider,
               'scheduled_for', po.scheduled_for, 'paid_at', po.paid_at,
               'failure_reason', po.failure_reason, 'created_at', po.created_at)
             order by po.created_at desc)
        from (select * from public.payouts po2
               where po2.academy_id = p_academy
                 and (v_desde is null or po2.created_at >= v_desde)
                 and (v_hasta is null or po2.created_at <  v_hasta)
               order by po2.created_at desc
               limit 100) po), '[]'::jsonb)
  );
end;
$$;

comment on function public.academia_ingresos(uuid, date, date) is
  'A3 · §5 Ingresos · por moneda (sin convertir): cobrado = gross − service_fee (sin el 5 % del alumno, regla 2), comision_ey = platform_fee_amount, neto = parte_del_tutor(tutor_net_amount) de los pagos que entran en la orden de la academia (paid, o grupal partially_refunded), reembolsado; periodo por paid_at (UTC, ambos extremos incluidos, NULL = sin límite). pendiente = sin orden de pago + en órdenes abiertas, siempre a hoy. payouts: las órdenes de la academia (máx. 100).';


-- ── Grants ──────────────────────────────────────────────────────────────────
-- academia_puerta queda sin grant (arriba). El resto, solo authenticated.
revoke execute on function public.academia_ficha(uuid)             from public, anon;
revoke execute on function public.academia_resumen(uuid)           from public, anon;
revoke execute on function public.academia_tutores(uuid)           from public, anon;
revoke execute on function public.academia_alumnos(uuid)           from public, anon;
revoke execute on function public.academia_ofertas(uuid)           from public, anon;
revoke execute on function public.academia_horarios(uuid, uuid)    from public, anon;
revoke execute on function public.academia_peticiones(uuid)        from public, anon;
revoke execute on function public.academia_reservas(uuid, jsonb)   from public, anon;
revoke execute on function public.academia_ingresos(uuid, date, date) from public, anon;

grant execute on function public.academia_ficha(uuid)             to authenticated;
grant execute on function public.academia_resumen(uuid)           to authenticated;
grant execute on function public.academia_tutores(uuid)           to authenticated;
grant execute on function public.academia_alumnos(uuid)           to authenticated;
grant execute on function public.academia_ofertas(uuid)           to authenticated;
grant execute on function public.academia_horarios(uuid, uuid)    to authenticated;
grant execute on function public.academia_peticiones(uuid)        to authenticated;
grant execute on function public.academia_reservas(uuid, jsonb)   to authenticated;
grant execute on function public.academia_ingresos(uuid, date, date) to authenticated;
