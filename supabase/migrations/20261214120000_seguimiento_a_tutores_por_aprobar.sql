-- ════════════════════════════════════════════════════════════════════════════
-- Seguimiento por correo a los tutores POR APROBAR (reunión 11-dic-2026)
-- ════════════════════════════════════════════════════════════════════════════
--
-- Néstor tenía 264 tutores esperando aprobación tras una campaña de ads y casi
-- pierde su WhatsApp escribiéndoles uno a uno. Pidió tres correos:
--   1 · bienvenida + agenda tu sesión de onboarding
--   2 · manejo de objeciones / el método
--   3 · última oportunidad para terminar el proceso
-- y mandarlos desde el panel, a varios a la vez.
--
-- ── POR QUÉ UNA TABLA DE PEDIDOS Y NO ENCOLAR DIRECTO EN `notifications` ─────
-- 264 × 3 ≈ 800 correos, y el plan gratis de Resend son 100 al DÍA compartidos
-- con el transaccional (contraseñas, reservas). Además
-- `pending_email_notifications` saca la cola por `created_at`: 800 filas de
-- golpe taparían durante días el lote de cada pasada y una reserva nueva no
-- saldría. Así que el admin solo PIDE (`tutor_seguimientos`), y
-- `gotear_seguimientos(p_tope)` —que llama el job de envío en cada pasada— pasa
-- a `notifications` como mucho `p_tope` al día. La cola de correo nunca tiene
-- más seguimientos de los que caben hoy.
--
-- Idempotente por los dos lados: PK (tutor, paso) aquí, e `idempotency_key`
-- `seguimiento:<paso>:<tutor>` en `notifications`. Pedir dos veces el mismo
-- correo al mismo tutor no lo manda dos veces.

create table if not exists public.tutor_seguimientos (
  tutor_id      uuid        not null references public.tutor_profiles (profile_id) on delete cascade,
  paso          smallint    not null check (paso between 1 and 3),
  solicitado_at timestamptz not null default now(),
  -- null = pedido y esperando cupo del día. El goteo lo rellena al encolar.
  encolado_at   timestamptz,
  primary key (tutor_id, paso)
);

comment on table public.tutor_seguimientos is
  'Correos de seguimiento (1 bienvenida, 2 objeciones, 3 última oportunidad) pedidos por el admin para tutores por aprobar. gotear_seguimientos() los pasa a notifications con tope diario (Resend gratis = 100/día). 20261214120000.';
comment on column public.tutor_seguimientos.encolado_at is
  'Cuándo pasó a notifications. null = esperando cupo del día.';

create index if not exists tutor_seguimientos_pendientes
  on public.tutor_seguimientos (solicitado_at) where encolado_at is null;

alter table public.tutor_seguimientos enable row level security;

-- Solo el admin lo lee (la columna de la cola). Nadie escribe por la API: se
-- escribe por las dos funciones de abajo.
drop policy if exists "admin lee seguimientos" on public.tutor_seguimientos;
create policy "admin lee seguimientos" on public.tutor_seguimientos
  for select to authenticated using (public.has_role('admin'));

grant select on public.tutor_seguimientos to authenticated;
-- Regla 9: el goteo corre con service_role.
grant select, insert, update on public.tutor_seguimientos to service_role;

-- ── El admin pide ────────────────────────────────────────────────────────────
create or replace function public.admin_pedir_seguimiento(p_tutores uuid[], p_paso int)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  n int;
begin
  if not public.has_role('admin') then
    raise exception 'solo admin' using errcode = '42501';
  end if;
  if p_paso not between 1 and 3 then
    raise exception 'paso inválido: %', p_paso using errcode = '22023';
  end if;

  -- Solo a quien sigue POR APROBAR: un tutor aprobado entre que se cargó la
  -- pantalla y se pulsó el botón no recibe «última oportunidad».
  insert into public.tutor_seguimientos (tutor_id, paso)
  select tp.profile_id, p_paso::smallint
    from public.tutor_profiles tp
   where tp.profile_id = any (p_tutores)
     and tp.approval_status = 'pending'
  on conflict (tutor_id, paso) do nothing;

  get diagnostics n = row_count;
  return n;  -- cuántos pedidos NUEVOS (los repetidos no cuentan)
end;
$$;

revoke execute on function public.admin_pedir_seguimiento(uuid[], int) from public, anon;
grant  execute on function public.admin_pedir_seguimiento(uuid[], int) to authenticated;

-- ── El job gotea ─────────────────────────────────────────────────────────────
-- ponytail: tope global por día UTC. Si un día hace falta tope por remitente o
-- por hora, se cambia aquí; el job solo pasa el número.
create or replace function public.gotear_seguimientos(p_tope int)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  hoy   int;
  cupo  int;
  n     int;
begin
  select count(*) into hoy
    from public.tutor_seguimientos
   where encolado_at >= date_trunc('day', now() at time zone 'utc') at time zone 'utc';

  cupo := greatest(0, coalesce(p_tope, 0) - hoy);
  if cupo = 0 then
    return 0;
  end if;

  with elegidos as (
    select s.tutor_id, s.paso
      from public.tutor_seguimientos s
      join public.tutor_profiles tp on tp.profile_id = s.tutor_id
     where s.encolado_at is null
       -- Se aprobó o rechazó mientras esperaba: ya no se le manda. El pedido
       -- queda sin encolar; no molesta a nadie y dice lo que pasó.
       and tp.approval_status = 'pending'
     order by s.solicitado_at, s.paso
     limit cupo
     for update of s skip locked
  ), marcados as (
    update public.tutor_seguimientos s
       set encolado_at = now()
      from elegidos e
     where s.tutor_id = e.tutor_id and s.paso = e.paso
    returning s.tutor_id, s.paso
  )
  insert into public.notifications (recipient_id, type, channel, template, payload, idempotency_key)
  select m.tutor_id,
         'tutor_seguimiento',
         'email',
         'tutor_seguimiento_' || m.paso,
         jsonb_build_object('paso', m.paso),
         'seguimiento:' || m.paso || ':' || m.tutor_id
    from marcados m
  on conflict (idempotency_key) do nothing;

  get diagnostics n = row_count;
  return n;
end;
$$;

revoke execute on function public.gotear_seguimientos(int) from public, anon, authenticated;
grant  execute on function public.gotear_seguimientos(int) to service_role;
