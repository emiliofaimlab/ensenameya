-- ============================================================================
-- Enséñame Ya — referidos MANUALES: quien refiere lo reporta y el admin lo
-- resuelve a mano.
--
-- ── POR QUÉ ────────────────────────────────────────────────────────────────
-- El cliente canceló Referral Factory (reunión del 30-nov-2026) y Jose decidió
-- el 2-dic que el flujo pasa a ser 100 % manual: el usuario con sesión cuenta
-- a quién invitó desde `/referidos` (src/app/(app)/referidos/page.tsx), y el
-- admin, desde `/admin/referidos`, marca si entregó el beneficio o descarta el
-- reporte. El beneficio se entrega FUERA de la app: aquí no hay créditos
-- automáticos, solo el rastro de quién recibió qué (`benefit_note`).
--
-- ── LO QUE HAY QUE SABER ───────────────────────────────────────────────────
-- · `referral_campaigns`, `referral_memberships` y `credits` NO se tocan:
--   tienen historia y créditos ya emitidos.
-- · El usuario solo inserta y lee lo suyo; no edita ni borra (el reporte es el
--   rastro). El admin lee todo y actualiza el estado.
-- · `with check` del insert obliga `status = 'pendiente'` y deja vacíos los
--   campos de resolución: el usuario no puede autoaprobarse.
-- ============================================================================

create table if not exists public.referral_reports (
  id             uuid primary key default gen_random_uuid(),
  referrer_id    uuid not null references public.profiles(id) on delete cascade,
  referrer_role  text not null check (referrer_role in ('alumno', 'tutor')),
  referred_name  text not null check (length(btrim(referred_name)) between 1 and 200),
  referred_email text not null check (length(referred_email) <= 320 and referred_email like '%_@_%'),
  note           text check (note is null or length(note) <= 2000),
  status         text not null default 'pendiente'
                   check (status in ('pendiente', 'entregado', 'descartado')),
  benefit_note   text check (benefit_note is null or length(benefit_note) <= 2000),
  resolved_at    timestamptz,
  resolved_by    uuid references public.profiles(id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

comment on table public.referral_reports is
  'Referidos manuales (2-dic-2026, sustituye a Referral Factory): quien refiere reporta a quién invitó; el admin marca el beneficio entregado o descarta. El beneficio se entrega fuera de la app.';
comment on column public.referral_reports.referrer_role is
  'Con qué rol refiere: alumno invita a un amigo, tutor invita a otro tutor. Un usuario con los dos roles puede reportar con cualquiera.';
comment on column public.referral_reports.benefit_note is
  'Nota del admin: qué beneficio se dio y cómo (se entrega fuera de la app). Null mientras está pendiente.';
comment on column public.referral_reports.resolved_at is
  'Cuándo el admin lo marcó entregado o descartado (UTC). Null = pendiente.';
comment on column public.referral_reports.resolved_by is
  'Admin que lo resolvió. Null = pendiente, o el admin se dio de baja.';

create index if not exists referral_reports_referrer_idx
  on public.referral_reports (referrer_id, created_at desc);
create index if not exists referral_reports_status_idx
  on public.referral_reports (status, created_at desc);

drop trigger if exists referral_reports_set_updated_at on public.referral_reports;
create trigger referral_reports_set_updated_at
  before update on public.referral_reports
  for each row execute function public.set_updated_at();

alter table public.referral_reports enable row level security;

drop policy if exists "referral_reports_insert_own" on public.referral_reports;
create policy "referral_reports_insert_own"
  on public.referral_reports for insert to authenticated
  with check (
    (select auth.uid()) = referrer_id
    and public.has_role(referrer_role::public.app_role)
    and status = 'pendiente'
    and benefit_note is null
    and resolved_at is null
    and resolved_by is null
  );

drop policy if exists "referral_reports_select_own" on public.referral_reports;
create policy "referral_reports_select_own"
  on public.referral_reports for select to authenticated
  using ( (select auth.uid()) = referrer_id );

drop policy if exists "referral_reports_select_admin" on public.referral_reports;
create policy "referral_reports_select_admin"
  on public.referral_reports for select to authenticated
  using ( public.has_role('admin') );

drop policy if exists "referral_reports_update_admin" on public.referral_reports;
create policy "referral_reports_update_admin"
  on public.referral_reports for update to authenticated
  using ( public.has_role('admin') )
  with check ( public.has_role('admin') );

grant select, insert, update on public.referral_reports to authenticated;
-- Regla de oro 9: hoy no lo toca ningún job, pero el grant no cuesta nada.
grant select, insert, update on public.referral_reports to service_role;
