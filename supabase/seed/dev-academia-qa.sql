-- ============================================================================
-- Enséñame Ya — cuentas persistentes de QA de ACADEMIAS (Lote 7).  ⚠️ SOLO DEV.
--
-- docs/PLAN-CIERRE-ACADEMIAS.md §3 «Lote 7»: una academia con administrador,
-- dos tutores y cinco alumnos en la lista, más un alumno fuera de la lista y un
-- tutor independiente para comparar. Estilo Doc 34
-- (docs/PROPUESTAS/34-escenarios-de-prueba/dev-escenarios-emilio.sql).
--
--   npx supabase db query --linked -f supabase/seed/dev-academia-qa.sql
--
-- Contraseña de todas: Ensename2026!
--
-- | Cuenta                               | Qué es                                          |
-- | :----------------------------------- | :---------------------------------------------- |
-- | qa+academia-owner@faimlab.com        | Administrador (owner_id) de «Academia QA»       |
-- | qa+academia-tutor1@faimlab.com       | Tutor de la academia, aprobado. L-V 09-13.      |
-- |                                      | Oferta PÚBLICA de pago (US$ 25, 60 min)         |
-- | qa+academia-tutor2@faimlab.com       | Tutor de la academia, aprobado. Ma/Ju 14-18 y   |
-- |                                      | sáb 09-12. Oferta PRIVADA (solo la lista)       |
-- | qa+academia-alumno1..5@faimlab.com   | Alumnos ACTIVOS en la lista de la academia      |
-- | qa+academia-fuera@faimlab.com        | Alumno sin academia: no ve la oferta privada    |
-- | qa+academia-indep@faimlab.com        | Tutor independiente aprobado. L-V 16-20.        |
-- |                                      | Oferta pública (US$ 30, 60 min)                 |
--
-- «Academia QA» · slug academia-qa · active · comisión 80 % (la que se queda la
-- academia, RA-21/22) · payout CO · ofertas públicas permitidas.
-- Zona horaria de todas: America/Bogota (CO decide pasarela y payout).
--
-- ── CÓMO ENTRA CADA COSA (los mismos caminos que la app) ────────────────────
-- 1. La academia nace en `draft` y las INVITACIONES (academy_members) van antes
--    que las cuentas.
-- 2. Las cuentas entran en auth.users con el correo ya confirmado: el trigger
--    `handle_new_user` crea perfil + rol alumno y llama a
--    `aterrizar_invitaciones_academia`, que pone owner_id (draft → active),
--    activa a los alumnos y crea el tutor_profiles PENDIENTE de los tutores.
--    En una segunda corrida las cuentas ya existen: se llama al mismo
--    aterrizaje a mano (es idempotente).
-- 3. La aprobación de los tutores imita `review_tutor` (perfil + rol tutor):
--    son dos escrituras, no una.
--
-- ⚠️ Correos REALES: Resend manda de verdad desde dev. Este fichero encola
-- NTF-24 (bienvenida), NTF-25 (bienvenida de tutor) y el aviso de aprobación
-- de los tutores, todos a qa+academia-*@faimlab.com (dominio propio, a
-- propósito). Las claves de idempotencia son de por vida: reejecutar no
-- reenvía.
--
-- Sin reservas ni pagos: eso lo siembran (y lo revierten) los scripts/qa/*.
-- Idempotente: academia por slug, cuentas por correo, mentorías con UUID fijo
-- (espacio ac7a0001-…), agenda con `where not exists`. Una sola transacción
-- (así corre `db query`): si algo falla, no queda nada a medias.
-- ============================================================================

create extension if not exists pgcrypto with schema extensions;


-- ════════════════════════════════════════════════════════════════════════════
-- 1 · LA ACADEMIA (con acuerdo: comisión, país de cobro, inicio)
-- ════════════════════════════════════════════════════════════════════════════
-- Nace en draft; el aterrizaje del administrador la pasa a active (L1). En una
-- segunda corrida no se toca el estado.
insert into public.academies (
  slug, name, tagline, description, brand_color, status,
  commission_pct, payout_country, agreement_starts_on, agreement_notes, allow_public_offers
)
values (
  'academia-qa', 'Academia QA',
  'Academia de pruebas del Lote 7',
  'Academia sembrada para el QA integral de academias (Lote 7). Sus cuentas ' ||
  'son qa+academia-*@faimlab.com. No es un cliente real.',
  '#0080ff', 'draft',
  80, 'CO', current_date, 'QA L7 · acuerdo de pruebas (80 % para la academia).', true
)
on conflict (slug) do update set
  name                = excluded.name,
  tagline             = excluded.tagline,
  description         = excluded.description,
  commission_pct      = excluded.commission_pct,
  payout_country      = excluded.payout_country,
  agreement_starts_on = coalesce(public.academies.agreement_starts_on, excluded.agreement_starts_on),
  agreement_notes     = excluded.agreement_notes,
  allow_public_offers = true;


-- ════════════════════════════════════════════════════════════════════════════
-- 2 · LAS INVITACIONES, antes que las cuentas
-- ════════════════════════════════════════════════════════════════════════════
insert into public.academy_members (academy_id, email, role)
select a.id, v.email, v.role
  from public.academies a,
       (values
         ('qa+academia-owner@faimlab.com',   'admin'),
         ('qa+academia-tutor1@faimlab.com',  'tutor'),
         ('qa+academia-tutor2@faimlab.com',  'tutor'),
         ('qa+academia-alumno1@faimlab.com', 'student'),
         ('qa+academia-alumno2@faimlab.com', 'student'),
         ('qa+academia-alumno3@faimlab.com', 'student'),
         ('qa+academia-alumno4@faimlab.com', 'student'),
         ('qa+academia-alumno5@faimlab.com', 'student')
       ) as v(email, role)
 where a.slug = 'academia-qa'
on conflict (academy_id, email, role) do nothing;


-- ════════════════════════════════════════════════════════════════════════════
-- 3 · LAS CUENTAS (handle_new_user → perfil, rol alumno y aterrizaje)
-- ════════════════════════════════════════════════════════════════════════════
-- Sin `auth.identities` el usuario existe, la contraseña es correcta y el
-- login falla igual, en silencio (lección de dev-poblar.sql).
with nuevos(id, email, full_name) as (values
  ('ac7a0000-0000-4000-8000-000000000001'::uuid, 'qa+academia-owner@faimlab.com',   'Olga Ortega (QA owner)'),
  ('ac7a0000-0000-4000-8000-000000000002'::uuid, 'qa+academia-tutor1@faimlab.com',  'Tomás Uno (QA tutor)'),
  ('ac7a0000-0000-4000-8000-000000000003'::uuid, 'qa+academia-tutor2@faimlab.com',  'Tatiana Dos (QA tutora)'),
  ('ac7a0000-0000-4000-8000-000000000011'::uuid, 'qa+academia-alumno1@faimlab.com', 'Ana Lista Uno (QA)'),
  ('ac7a0000-0000-4000-8000-000000000012'::uuid, 'qa+academia-alumno2@faimlab.com', 'Bruno Lista Dos (QA)'),
  ('ac7a0000-0000-4000-8000-000000000013'::uuid, 'qa+academia-alumno3@faimlab.com', 'Carla Lista Tres (QA)'),
  ('ac7a0000-0000-4000-8000-000000000014'::uuid, 'qa+academia-alumno4@faimlab.com', 'Diego Lista Cuatro (QA)'),
  ('ac7a0000-0000-4000-8000-000000000015'::uuid, 'qa+academia-alumno5@faimlab.com', 'Elisa Lista Cinco (QA)'),
  ('ac7a0000-0000-4000-8000-000000000021'::uuid, 'qa+academia-fuera@faimlab.com',   'Fausto Fuera (QA)'),
  ('ac7a0000-0000-4000-8000-000000000031'::uuid, 'qa+academia-indep@faimlab.com',   'Inés Independiente (QA)')
)
insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, recovery_token, email_change,
  email_change_token_new, email_change_token_current, reauthentication_token
)
select n.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
       n.email, extensions.crypt('Ensename2026!', extensions.gen_salt('bf')), now(),
       '{"provider":"email","providers":["email"]}'::jsonb,
       jsonb_build_object('full_name', n.full_name, 'timezone', 'America/Bogota'),
       now(), now(), '', '', '', '', '', ''
  from nuevos n
 where not exists (select 1 from auth.users u where lower(u.email) = lower(n.email));

insert into auth.identities (id, user_id, provider_id, identity_data, provider,
                             last_sign_in_at, created_at, updated_at)
select gen_random_uuid(), u.id, u.id::text,
       jsonb_build_object('sub', u.id::text, 'email', u.email,
                          'email_verified', true, 'phone_verified', false),
       'email', now(), now(), now()
  from auth.users u
 where lower(u.email) like 'qa+academia-%@faimlab.com'
on conflict (provider_id, provider) do nothing;

-- Red de la segunda corrida (y de una invitación añadida después): el mismo
-- aterrizaje que llama handle_new_user. Idempotente; devuelve 0 si no hay nada.
do $$
declare r record;
begin
  for r in select u.id, u.email from auth.users u
            where lower(u.email) like 'qa+academia-%@faimlab.com'
  loop
    perform public.aterrizar_invitaciones_academia(r.id, r.email);
  end loop;
end $$;

drop table if exists _qa;
create temporary table _qa as
select split_part(split_part(lower(u.email), '+academia-', 2), '@', 1) as rol, u.id
  from auth.users u
 where lower(u.email) like 'qa+academia-%@faimlab.com';

-- Perfil: zona (decide el país de cobro y de payout) y onboarding hecho.
update public.profiles p
   set timezone = 'America/Bogota', onboarding_complete = true
  from _qa q
 where p.id = q.id;


-- ════════════════════════════════════════════════════════════════════════════
-- 4 · COMPROBACIÓN del aterrizaje: si falla, se para aquí (y no queda nada)
-- ════════════════════════════════════════════════════════════════════════════
do $$
declare
  v_ac    uuid := (select id from public.academies where slug = 'academia-qa');
  v_owner uuid := (select id from _qa where rol = 'owner');
begin
  if (select count(*) from _qa) <> 10 then
    raise exception 'Faltan cuentas: hay % de 10', (select count(*) from _qa);
  end if;
  if (select owner_id from public.academies where id = v_ac) is distinct from v_owner then
    raise exception 'El aterrizaje no puso al owner (owner_id = %)',
      (select owner_id from public.academies where id = v_ac);
  end if;
  if (select count(*) from public.academy_members m join _qa q on q.id = m.profile_id
       where m.academy_id = v_ac and m.status = 'active') <> 8 then
    raise exception 'La lista no aterrizó entera: % de 8 filas activas',
      (select count(*) from public.academy_members m join _qa q on q.id = m.profile_id
        where m.academy_id = v_ac and m.status = 'active');
  end if;
  if (select count(*) from public.tutor_profiles tp join _qa q on q.id = tp.profile_id
       where q.rol in ('tutor1', 'tutor2') and tp.academy_id = v_ac) <> 2 then
    raise exception 'Los tutores no aterrizaron en la academia (RA-03: ¿ya eran tutores de otra?)';
  end if;
end $$;

-- Por si la academia ya existía en draft con el owner puesto a mano.
update public.academies set status = 'active'
 where slug = 'academia-qa' and status = 'draft' and owner_id is not null;


-- ════════════════════════════════════════════════════════════════════════════
-- 5 · APROBAR A LOS TRES TUTORES (lo que hace review_tutor: perfil + rol)
-- ════════════════════════════════════════════════════════════════════════════
-- Los de la academia YA tienen fila (aterrizaje, con academy_id): el insert va
-- por el `on conflict` y no toca academy_id. El independiente nace aquí, sin
-- academia (y su insert dispara NTF-25, como cualquier alta de tutor).
insert into public.tutor_profiles (
  profile_id, display_name, headline, bio, teaching_level,
  approval_status, identity_verification_status, approved_at, tier_id
)
select q.id, v.nombre, v.titular, v.bio, 'intermedio'::public.teaching_level,
       'approved'::public.tutor_approval_status,
       'approved'::public.identity_verification_status,
       now(), (select id from public.tutor_tiers where is_default limit 1)
  from _qa q
  join (values
    ('tutor1', 'Tomás Uno',          'Álgebra y cálculo · Academia QA',
     'Tutor de pruebas de la Academia QA (Lote 7). Da la oferta pública de pago.'),
    ('tutor2', 'Tatiana Dos',        'Inglés conversacional · Academia QA',
     'Tutora de pruebas de la Academia QA (Lote 7). Da la oferta solo para alumnos.'),
    ('indep',  'Inés Independiente', 'Programación en Python',
     'Tutora independiente de pruebas (Lote 7), para comparar con la academia.')
  ) as v(rol, nombre, titular, bio) on v.rol = q.rol
on conflict (profile_id) do update set
  display_name                 = excluded.display_name,
  headline                     = excluded.headline,
  bio                          = excluded.bio,
  teaching_level               = coalesce(public.tutor_profiles.teaching_level, excluded.teaching_level),
  approval_status              = 'approved',
  identity_verification_status = 'approved',
  approved_at                  = coalesce(public.tutor_profiles.approved_at, excluded.approved_at),
  approval_notes               = null,
  tier_id                      = coalesce(public.tutor_profiles.tier_id, excluded.tier_id);

insert into public.user_roles (user_id, role)
select id, 'tutor'::public.app_role from _qa where rol in ('tutor1', 'tutor2', 'indep')
on conflict do nothing;

-- KYC: el de academia solo necesita la identidad (L3); el independiente, los
-- seis de C-14.
insert into public.verification_documents (tutor_id, doc_type, storage_path, status, reviewed_at, review_notes)
select q.id, d.tipo, q.id::text || '/' || d.tipo, 'approved'::public.document_status, now(), 'Seed QA L7'
  from _qa q
  join (values
    ('tutor1', 'id_document'), ('tutor2', 'id_document'),
    ('indep', 'cv'), ('indep', 'degree'), ('indep', 'id_document'),
    ('indep', 'certificate'), ('indep', 'diploma'), ('indep', 'transcript')
  ) as d(rol, tipo) on d.rol = q.rol
on conflict (tutor_id, doc_type) do nothing;


-- ════════════════════════════════════════════════════════════════════════════
-- 6 · AGENDA SEMANAL (hora de pared en la zona del tutor; 0 = domingo)
-- ════════════════════════════════════════════════════════════════════════════
insert into public.availability_rules (tutor_id, weekday, start_time, end_time, is_active)
select q.id, v.dia, v.desde, v.hasta, true
  from _qa q
  join (values
    ('tutor1', 1, time '09:00', time '13:00'), ('tutor1', 2, time '09:00', time '13:00'),
    ('tutor1', 3, time '09:00', time '13:00'), ('tutor1', 4, time '09:00', time '13:00'),
    ('tutor1', 5, time '09:00', time '13:00'),
    ('tutor2', 2, time '14:00', time '18:00'), ('tutor2', 4, time '14:00', time '18:00'),
    ('tutor2', 6, time '09:00', time '12:00'),
    ('indep',  1, time '16:00', time '20:00'), ('indep',  2, time '16:00', time '20:00'),
    ('indep',  3, time '16:00', time '20:00'), ('indep',  4, time '16:00', time '20:00'),
    ('indep',  5, time '16:00', time '20:00')
  ) as v(rol, dia, desde, hasta) on v.rol = q.rol
 where not exists (select 1 from public.availability_rules r
                    where r.tutor_id = q.id and r.weekday = v.dia
                      and r.start_time = v.desde and r.end_time = v.hasta);


-- ════════════════════════════════════════════════════════════════════════════
-- 7 · UNA OFERTA POR TUTOR (después de aprobar: RN-23 / products_publish_guard)
-- ════════════════════════════════════════════════════════════════════════════
-- products_guarda_academia exige que academy_id sea la del tutor: la sacamos
-- de su tutor_profiles, no a mano.
insert into public.products (
  id, tutor_id, academy_id, title, outcome, description, pricing_model, price_amount,
  currency, session_duration_min, status, visibility, assignment_mode, level, language,
  auto_accept_bookings
)
select v.id, q.id, tp.academy_id, v.titulo, v.outcome,
       'Oferta de pruebas del Lote 7 (QA de academias).',
       'per_session'::public.pricing_model, v.precio, 'USD', 60,
       'active'::public.product_status, v.visibilidad, 'booking',
       'intermedio'::public.teaching_level, 'es', true
  from _qa q
  join public.tutor_profiles tp on tp.profile_id = q.id
  join (values
    ('ac7a0001-0000-4000-8000-000000000001'::uuid, 'tutor1',
     'Álgebra QA · pública de la academia', 'resolver ecuaciones sin miedo', 2500, 'public'),
    ('ac7a0001-0000-4000-8000-000000000002'::uuid, 'tutor2',
     'Inglés QA · solo alumnos de la academia', 'conversar 30 minutos sin trabarte', 2000, 'private'),
    ('ac7a0001-0000-4000-8000-000000000003'::uuid, 'indep',
     'Python QA · tutora independiente', 'tu primer script que sirve para algo', 3000, 'public')
  ) as v(id, rol, titulo, outcome, precio, visibilidad) on v.rol = q.rol
on conflict (id) do update set
  title        = excluded.title,
  outcome      = excluded.outcome,
  price_amount = excluded.price_amount,
  visibility   = excluded.visibility,
  status       = 'active';

insert into public.product_categories (product_id, category_id)
select v.id, c.id
  from (values
    ('ac7a0001-0000-4000-8000-000000000001'::uuid, 'matematicas'),
    ('ac7a0001-0000-4000-8000-000000000002'::uuid, 'idiomas'),
    ('ac7a0001-0000-4000-8000-000000000003'::uuid, 'programacion')
  ) as v(id, slug)
  join public.categories c on c.slug = v.slug
on conflict do nothing;


-- ════════════════════════════════════════════════════════════════════════════
-- 8 · RESUMEN (lo último que devuelve `db query`)
-- ════════════════════════════════════════════════════════════════════════════
select q.rol,
       (select email from auth.users u where u.id = q.id) as correo,
       string_agg(distinct ur.role::text, ',') as roles,
       tp.approval_status::text as tutor,
       tp.academy_id is not null as de_academia,
       (select string_agg(m.role || ':' || m.status, ',') from public.academy_members m
         where m.profile_id = q.id) as academia,
       (select count(*) from public.products p where p.tutor_id = q.id and p.status = 'active') as ofertas,
       (select count(*) from public.availability_rules r where r.tutor_id = q.id and r.is_active) as franjas
  from _qa q
  left join public.user_roles ur on ur.user_id = q.id
  left join public.tutor_profiles tp on tp.profile_id = q.id
 group by q.rol, q.id, tp.approval_status, tp.academy_id
 order by q.rol;
