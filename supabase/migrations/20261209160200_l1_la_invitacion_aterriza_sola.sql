-- ============================================================================
-- Enséñame Ya — L1 · la invitación de una academia aterriza sola, y cambiar de
-- administrador ya no deja la academia huérfana
--
-- ── POR QUÉ ────────────────────────────────────────────────────────────────
-- `docs/PLAN-CIERRE-ACADEMIAS.md` §3 Lote 1, puntos 3 y 4; criterio de
-- aceptación de `docs/REQUERIMIENTOS.md` §4: «el admin crea una academia con un
-- correo sin cuenta → llega la invitación → al registrarse, el administrador
-- queda como owner_id y la academia pasa a active».
--
-- 1. HOY LA INVITACIÓN SOLO ATERRIZA SI LA PERSONA ENTRA A /academia.
--    `aceptar_invitacion_de_academia()` (20261109150000:204) la llama la
--    guarda `src/lib/auth/academia.ts:29`, y solo sabe de administradores.
--    Los alumnos (RA-25: «si ya tienen cuenta quedan vinculados al momento»;
--    si no, al registrarse) y los tutores (RA-03/04) no tenían ningún camino.
--    Ahora hay UNA función, `aterrizar_invitaciones_academia(uid, email)`, y
--    la llaman los dos sitios donde el correo queda PROBADO:
--      · `handle_new_user()` — el correo llega confirmado en el INSERT (dev,
--        Google OAuth, checkout de invitado);
--      · `notify_email_confirmed()` — llega después, en el UPDATE de GoTrue
--        (producción con confirmación por correo).
--    `aceptar_invitacion_de_academia()` sigue existiendo, con la misma firma,
--    y delega en ella: es la red para quien ya tenía cuenta.
--
-- 2. CAMBIAR DE ADMINISTRADOR DEJABA LA ACADEMIA HUÉRFANA.
--    `admin_asignar_administrador` (20261109150000:145) ponía `owner_id = NULL`
--    y daba de baja al administrador anterior en cuanto EY escribía un correo
--    sin cuenta: desde ese momento hasta que el nuevo se registraba (o nunca,
--    si el correo estaba mal escrito) nadie cobraba ni gestionaba la academia.
--    Ahora el anterior sigue activo y dueño hasta que el nuevo ACEPTA; las
--    invitaciones de administrador anteriores que nadie aceptó pasan a
--    `removed` (un solo administrador, RA-02, también entre los invitados).
--
-- 3. LOS INGRESOS DEL PANEL MEZCLABAN MONEDAS Y EL 5 % DEL ALUMNO.
--    `admin_academias().ingresos_mes` (20261109150000:72-76) sumaba
--    `gross_amount` de cualquier moneda y la pantalla lo pintaba como USD.
--    `gross_amount` lleva dentro el `service_fee` que paga el ALUMNO
--    (regla de oro 2, `20260916120000`), que no es ingreso de la academia.
--    Ahora `ingresos_mes_por_moneda jsonb` = {"USD": 12000, …}, bruto SIN el
--    cargo por servicio, por moneda. Cambia el tipo devuelto → drop + create
--    (regla 12) y se reponen los grants.
--
-- ── DE QUÉ VERSIÓN PARTE CADA FUNCIÓN (versión viva, copiada entera) ───────
-- · handle_new_user ............... 20260911200000:87-132
-- · notify_email_confirmed ........ 20260912110000:2621-2653
-- · aceptar_invitacion_de_academia  20261109150000:204-237 (el cuerpo pasa a
--                                   aterrizar_invitaciones_academia)
-- · admin_asignar_administrador ... 20261109150000:145-197
-- · admin_academias ............... 20261109150000:34-86
--
-- ── LO QUE HAY QUE SABER ───────────────────────────────────────────────────
-- · 🔴 Las dos llamadas desde los triggers de `auth.users` van dentro de
--   `begin … exception when others then raise warning`. Corren DENTRO del
--   INSERT/UPDATE de GoTrue: un fallo sin atrapar bloquearía el alta o la
--   confirmación de CUALQUIER usuario, no solo de los invitados. Mismo patrón
--   que `reclamar_regalos_por_correo` (20260912110000:2641-2646). Un warning
--   no lo ve nadie: tras aplicar, probar un alta normal (PLAN §6).
-- · `aterrizar_invitaciones_academia` es INTERNA: sin grant a `authenticated`
--   ni `anon`. No se fía del correo que recibe: exige que `p_uid` tenga ESE
--   correo y confirmado en `auth.users`. Vincular a un correo sin probar sería
--   darle la academia a quien lo escriba primero.
-- · Tutor: crea (o reabre) `tutor_profiles` con `academy_id` y
--   `approval_status = 'pending'`. NO da el rol `tutor`: en este modelo lo da
--   `review_tutor` al aprobar (20260715170000), y RA-04 dice que el tutor de
--   academia queda activo con esa misma aprobación. RA-03: si la cuenta ya es
--   tutor independiente, o de OTRA academia, la invitación no aterriza y se
--   queda `invited` (la rechaza antes `academia_invitar_tutor`; esto es la red).
--   El INSERT en `tutor_profiles` dispara NTF-25 (`welcome_tutor`,
--   20260911200000:195-219), como en cualquier alta de tutor.
-- · Administrador: el aterrizaje REEMPLAZA a `owner_id` (antes solo lo
--   rellenaba si estaba vacío) y da de baja la fila del administrador anterior.
--   Es la otra mitad del punto 2. Una academia suspendida sigue suspendida.
-- · `admin_asignar_administrador` devuelve lo mismo que antes ('vinculado' o
--   'invitado'): `src/app/api/admin/academias/administrador/route.ts` manda
--   NTF-40 igual que hoy.
-- · ⚠️ `admin_academias` cambia de columnas: `ingresos_mes` desaparece. La
--   leen `src/app/(app)/admin/academias/page.tsx:133` y el tipo
--   `src/lib/admin/academias.ts:6`. Tras aplicar: `npm run db:types`.
-- ============================================================================


-- ════════════════════════════════════════════════════════════════════════════
-- 1 · Un solo aterrizaje de invitaciones
-- ════════════════════════════════════════════════════════════════════════════
create or replace function public.aterrizar_invitaciones_academia(p_uid uuid, p_email text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_correo     text := lower(btrim(p_email));
  v_n          integer := 0;
  r            record;
  v_tiene_tp   boolean;
  v_tp_academy uuid;
begin
  if p_uid is null or v_correo is null or v_correo = '' then
    return 0;
  end if;

  -- El correo tiene que ser de ESA cuenta y estar probado, y tiene que haber
  -- perfil (FK de academy_members.profile_id, academies.owner_id y
  -- tutor_profiles.profile_id). En los dos triggers ya se cumple; esto es para
  -- que ningún llamador futuro pueda colgarle una academia a otro.
  if not exists (
       select 1 from auth.users u
        where u.id = p_uid
          and lower(u.email) = v_correo
          and u.email_confirmed_at is not null)
     or not exists (select 1 from public.profiles p where p.id = p_uid) then
    return 0;
  end if;

  -- ── Administrador (RA-02) ────────────────────────────────────────────────
  for r in
    select m.id, m.academy_id
      from public.academy_members m
     where m.email = v_correo and m.role = 'admin' and m.status = 'invited'
     order by m.invited_at
       for update
  loop
    -- Un solo administrador: el anterior (activo, o invitado con otro correo)
    -- sale ahora, no cuando EY escribió el correo nuevo.
    update public.academy_members m
       set status = 'removed'
     where m.academy_id = r.academy_id and m.role = 'admin'
       and m.status <> 'removed' and m.id <> r.id;

    update public.academy_members m
       set profile_id = p_uid, status = 'active', accepted_at = now()
     where m.id = r.id;

    update public.academies a
       set owner_id = p_uid,
           status   = case when a.status = 'draft'
                           then 'active'::public.academy_status else a.status end
     where a.id = r.academy_id;

    v_n := v_n + 1;
  end loop;

  -- ── Alumno (RA-25) ───────────────────────────────────────────────────────
  with vinculados as (
    update public.academy_members m
       set profile_id = p_uid, status = 'active', accepted_at = now()
     where m.email = v_correo and m.role = 'student' and m.status = 'invited'
    returning m.id
  )
  select v_n + count(*)::integer into v_n from vinculados;

  -- ── Tutor (RA-03 / RA-04) ────────────────────────────────────────────────
  for r in
    select m.id, m.academy_id
      from public.academy_members m
     where m.email = v_correo and m.role = 'tutor' and m.status = 'invited'
     order by m.invited_at
       for update
  loop
    select true, tp.academy_id into v_tiene_tp, v_tp_academy
      from public.tutor_profiles tp
     where tp.profile_id = p_uid
       for update;

    if coalesce(v_tiene_tp, false) then
      -- RA-03: un tutor independiente o de otra academia no se cuelga de esta.
      -- La invitación se queda 'invited' y la academia lo ve así.
      if v_tp_academy is null or v_tp_academy <> r.academy_id then
        v_tiene_tp := null;
        v_tp_academy := null;
        continue;
      end if;
      -- Vuelve a la academia tras una baja (RA-17 lo dejó 'suspended') o tras
      -- un rechazo: a la cola de identidad otra vez. Un aprobado no se toca.
      update public.tutor_profiles tp
         set approval_status = case when tp.approval_status = 'approved'
                                    then tp.approval_status
                                    else 'pending'::public.tutor_approval_status end
       where tp.profile_id = p_uid;
    else
      -- display_name para que el trigger del slug tenga de dónde sacarlo; la
      -- ficha pública la edita después la academia (§5 Tutores).
      insert into public.tutor_profiles (profile_id, academy_id, approval_status, display_name)
      select p_uid, r.academy_id, 'pending'::public.tutor_approval_status,
             nullif(btrim(p.full_name), '')
        from public.profiles p
       where p.id = p_uid;
    end if;

    update public.academy_members m
       set profile_id = p_uid, status = 'active', accepted_at = now()
     where m.id = r.id;

    v_n := v_n + 1;
    v_tiene_tp := null;
    v_tp_academy := null;
  end loop;

  return v_n;
end;
$$;

comment on function public.aterrizar_invitaciones_academia(uuid, text) is
  'L1 · ÚNICO aterrizaje de las invitaciones de academy_members al correo PROBADO de p_uid (si no coincide con auth.users confirmado, devuelve 0). admin → owner_id (reemplaza al anterior, cuya fila pasa a removed) y draft → active; student → active; tutor → tutor_profiles con academy_id y approval_status pending (sin rol tutor: lo da review_tutor al aprobar, RA-04); si ya es tutor independiente o de otra academia no aterriza (RA-03). Devuelve cuántas filas aterrizó. Idempotente. Interna: la llaman handle_new_user, notify_email_confirmed y aceptar_invitacion_de_academia.';

revoke execute on function public.aterrizar_invitaciones_academia(uuid, text) from public, anon, authenticated;
grant  execute on function public.aterrizar_invitaciones_academia(uuid, text) to service_role;


-- ════════════════════════════════════════════════════════════════════════════
-- 2 · El alta: copia literal de 20260911200000:87-132 + el aterrizaje
-- ════════════════════════════════════════════════════════════════════════════
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, full_name, timezone, referral_code)
  values (
    new.id,
    new.raw_user_meta_data ->> 'full_name',
    coalesce(new.raw_user_meta_data ->> 'timezone', 'UTC'),
    nullif(trim(new.raw_user_meta_data ->> 'referral_code'), '')
  );

  -- Todo registro nace como 'alumno'. El rol 'tutor' se otorga tras la
  -- aprobación manual del admin (Doc 2: M1/M2).
  insert into public.user_roles (user_id, role)
  values (new.id, 'alumno');

  -- La aceptación solo si viene: el alta por Google no la trae por aquí, y no
  -- se inventa una constancia que nadie dio.
  if nullif(trim(new.raw_user_meta_data ->> 'terms_version'), '') is not null then
    insert into public.terms_acceptances (user_id, version, locale)
    values (
      new.id,
      trim(new.raw_user_meta_data ->> 'terms_version'),
      coalesce(nullif(trim(new.raw_user_meta_data ->> 'terms_locale'), ''), 'en')
    )
    on conflict (user_id, version) do nothing;
  end if;

  -- NTF-24 · la vía (a): el correo ya viene probado en el INSERT. Si viene
  -- null no se encola nada y lo recogerá el trigger de update de abajo cuando
  -- la persona pulse el enlace. El perfil se acaba de insertar dos líneas
  -- arriba, así que la FK de `notifications.recipient_id` está satisfecha.
  if new.email_confirmed_at is not null then
    perform public.enqueue_notification(
      new.id, 'NTF-24', 'email', 'welcome_student', '{}'::jsonb,
      'NTF-24:welcome:' || new.id
    );

    -- L1 · las invitaciones de academia a este correo aterrizan ya. 🔴 Dentro
    -- de su propio bloque: esto corre en el INSERT de GoTrue y un fallo aquí
    -- tumbaría el alta de CUALQUIER persona, invitada o no. Se traga y se
    -- grita en el log; la invitación tiene otro camino
    -- (aceptar_invitacion_de_academia) y un alta bloqueada no tiene ninguno.
    begin
      perform public.aterrizar_invitaciones_academia(new.id, new.email);
    exception when others then
      raise warning 'no se pudieron aterrizar las invitaciones de academia de % : %', new.id, sqlerrm;
    end;
  end if;

  return new;
end;
$$;

comment on function public.handle_new_user() is
  'Alta: perfil + rol alumno + constancia de términos; la bienvenida NTF-24 cuando el correo ya viene confirmado en el INSERT (dev entero, Google OAuth y el checkout de invitado con email_confirm:true), y desde L1 (20261209160200) el aterrizaje de las invitaciones de academia en ese mismo caso, envuelto en begin/exception para que nunca bloquee un alta. La otra mitad de los dos la pone notify_email_confirmed() sobre el UPDATE, que es como llega la confirmación en producción. NTF-24 usa la clave NTF-24:welcome:<uuid> en los dos, y el aterrizaje es idempotente.';


-- ════════════════════════════════════════════════════════════════════════════
-- 3 · La confirmación posterior: copia literal de 20260912110000:2621-2653
--     + el aterrizaje. El trigger (`on_auth_user_email_confirmed`,
--     20260911200000:171-175) ya acota a la transición null → valor: no se toca.
-- ════════════════════════════════════════════════════════════════════════════
create or replace function public.notify_email_confirmed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $fn$
begin
  -- ⚠️ EL `exists` NO ES DEFENSA DE ADORNO. Esto corre DENTRO del UPDATE con
  -- el que GoTrue confirma el correo: si `enqueue_notification` levantara una
  -- excepción —y la levantaría, por la FK a `profiles`, si por lo que sea no
  -- hubiera perfil— la confirmación entera se caería y la persona no podría
  -- entrar nunca. Un correo de bienvenida no puede tener el poder de bloquear
  -- un alta, así que primero se comprueba que hay a quién escribirle.
  if exists (select 1 from public.profiles p where p.id = new.id) then
    perform public.enqueue_notification(
      new.id, 'NTF-24', 'email', 'welcome_student', '{}'::jsonb,
      'NTF-24:welcome:' || new.id   -- la MISMA clave que en el alta
    );

    -- Y aquí aterriza el regalo comprado a este correo. Mismo razonamiento que
    -- arriba llevado al extremo: si esto fallara, la persona no podría
    -- confirmar su cuenta. Se traga el error y se grita en el log, porque el
    -- regalo tiene un segundo camino (`reclamar_mis_regalos()` desde /reservas)
    -- y una cuenta bloqueada no tiene ninguno.
    begin
      perform public.reclamar_regalos_por_correo(new.id);
    exception when others then
      raise warning 'no se pudo reclamar el regalo del correo de % : %', new.id, sqlerrm;
    end;

    -- L1 · y las invitaciones de academia a este correo. Mismo bloque y mismo
    -- motivo: la confirmación de cualquier cuenta no puede depender de esto.
    -- Segundo camino: aceptar_invitacion_de_academia().
    begin
      perform public.aterrizar_invitaciones_academia(new.id, new.email);
    exception when others then
      raise warning 'no se pudieron aterrizar las invitaciones de academia de % : %', new.id, sqlerrm;
    end;
  end if;
  return new;
end;
$fn$;

comment on function public.notify_email_confirmed() is
  'Doc 33 · la mitad de NTF-24 que vive en producción, y el sitio donde se ata a su dueño lo que se mandó a un correo: los regalos (créditos) y, desde L1 (20261209160200), las invitaciones de academia. Es el único momento en que el correo está PROBADO. Cada aterrizaje va en su propio begin/exception: nunca bloquea una confirmación. No revoca execute a public a propósito: quien ejecuta el trigger es supabase_auth_admin, el rol con el que GoTrue escribe en auth.users.';


-- ════════════════════════════════════════════════════════════════════════════
-- 4 · aceptar_invitacion_de_academia: misma firma, delega
--     (parte de 20261109150000:204-237)
-- ════════════════════════════════════════════════════════════════════════════
-- Misma firma y mismo tipo devuelto: `create or replace` conserva los grants
-- (regla 12 no aplica). La siguen llamando la guarda de /academia
-- (`src/lib/auth/academia.ts:29`) y, con L3/L4, el onboarding del tutor y el
-- enlace de invitación: es el camino de quien YA tenía cuenta.
create or replace function public.aceptar_invitacion_de_academia()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid    uuid := (select auth.uid());
  v_correo text;
begin
  select lower(u.email) into v_correo
    from auth.users u where u.id = v_uid and u.email_confirmed_at is not null;
  if v_correo is null then
    return 0;
  end if;

  return public.aterrizar_invitaciones_academia(v_uid, v_correo);
end;
$$;

comment on function public.aceptar_invitacion_de_academia() is
  'A2/L1 · aterriza en el usuario actual (correo confirmado) todas sus invitaciones de academia —administrador, alumno y tutor— delegando en aterrizar_invitaciones_academia. La llama la guarda de /academia; con L3/L4, el onboarding del tutor y el enlace de invitación. Idempotente.';


-- ════════════════════════════════════════════════════════════════════════════
-- 5 · El administrador no deja huérfana a la academia
--     (parte de 20261109150000:145-197; misma firma, mismo tipo devuelto)
-- ════════════════════════════════════════════════════════════════════════════
create or replace function public.admin_asignar_administrador(p_academy uuid, p_email text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_correo text := lower(btrim(p_email));
  v_uid    uuid;
begin
  if not public.has_role('admin') then
    raise exception 'solo el equipo de Enséñame Ya' using errcode = '42501';
  end if;
  if v_correo is null or v_correo !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'ese correo no es válido' using errcode = 'check_violation';
  end if;
  if not exists (select 1 from public.academies a where a.id = p_academy) then
    raise exception 'esa academia no existe' using errcode = 'no_data_found';
  end if;

  -- Solo una cuenta con el correo PROBADO: vincular a una dirección sin
  -- confirmar es darle la academia a quien la escriba primero.
  select u.id into v_uid
    from auth.users u
   where lower(u.email) = v_correo
     and u.email_confirmed_at is not null
     and exists (select 1 from public.profiles p where p.id = u.id)
   limit 1;

  if v_uid is not null then
    -- ── Con cuenta: se vincula al momento ─────────────────────────────────
    -- Un solo administrador: el anterior (y cualquier invitación con otro
    -- correo) queda fuera, con rastro.
    update public.academy_members m set status = 'removed'
     where m.academy_id = p_academy and m.role = 'admin'
       and m.status <> 'removed' and m.email <> v_correo;

    insert into public.academy_members (academy_id, email, profile_id, role, status, accepted_at)
    values (p_academy, v_correo, v_uid, 'admin', 'active', now())
    on conflict (academy_id, email, role) do update
      set profile_id  = excluded.profile_id,
          status      = excluded.status,
          accepted_at = excluded.accepted_at,
          invited_at  = now();

    update public.academies a
       set owner_id = v_uid,
           status   = case when a.status = 'draft'
                           then 'active'::public.academy_status else a.status end
     where a.id = p_academy;

    return 'vinculado';
  end if;

  -- ── Sin cuenta: se invita y el actual SIGUE ───────────────────────────────
  -- Antes aquí se ponía owner_id = NULL y se daba de baja al administrador
  -- activo: la academia se quedaba sin nadie que la gestionara ni cobrara
  -- hasta que el nuevo se registrara, o para siempre si el correo estaba mal.
  -- Ahora owner_id y la fila activa no se tocan; el relevo lo hace
  -- aterrizar_invitaciones_academia cuando el nuevo acepta. Solo caen las
  -- invitaciones de administrador que nadie aceptó (una sola pendiente).
  update public.academy_members m set status = 'removed'
   where m.academy_id = p_academy and m.role = 'admin'
     and m.status = 'invited' and m.email <> v_correo;

  insert into public.academy_members (academy_id, email, profile_id, role, status, accepted_at)
  values (p_academy, v_correo, null, 'admin', 'invited', null)
  on conflict (academy_id, email, role) do update
    set profile_id  = null,
        status      = 'invited',
        accepted_at = null,
        invited_at  = now();

  return 'invitado';
end;
$$;

comment on function public.admin_asignar_administrador(uuid, text) is
  'A2/L1 · RA-02 · nombra o cambia al administrador por correo. Cuenta confirmada → owner_id al momento, el anterior pasa a removed y draft → active ("vinculado"). Sin cuenta → invitación en academy_members ("invitado"): owner_id y el administrador activo NO se tocan hasta que el nuevo acepta (aterrizar_invitaciones_academia); las invitaciones de administrador previas sin aceptar pasan a removed. El correo NTF-40 lo manda /api/admin/academias/administrador.';


-- ════════════════════════════════════════════════════════════════════════════
-- 6 · admin_academias: ingresos por moneda y sin el 5 % del alumno
--     (parte de 20261109150000:34-86). Cambia el tipo devuelto → drop + create
--     (regla 12) y se reponen los grants que el drop se lleva.
-- ════════════════════════════════════════════════════════════════════════════
drop function if exists public.admin_academias();

create function public.admin_academias()
returns table (
  id uuid, slug text, name text, tagline text, description text, website text,
  brand_color text, policies_url text, status public.academy_status,
  allow_public_offers boolean, owner_id uuid, owner_name text, owner_email text,
  invited_email text, commission_pct numeric, fixed_fee_amount bigint,
  fixed_fee_currency text, fixed_fee_period text, included_free_classes text,
  agreement_starts_on date, agreement_notes text, payout_country text,
  pending_changes jsonb, pending_changes_rejection text, created_at timestamptz,
  tutores bigint, alumnos bigint, ofertas bigint, reservas bigint,
  reservas_mes bigint, ingresos_mes_por_moneda jsonb, ultima_reserva timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not public.has_role('admin') then
    raise exception 'solo el equipo de Enséñame Ya' using errcode = '42501';
  end if;

  return query
  select a.id, a.slug, a.name, a.tagline, a.description, a.website,
         a.brand_color, a.policies_url, a.status,
         a.allow_public_offers, a.owner_id, p.full_name, u.email::text,
         (select m.email from public.academy_members m
           where m.academy_id = a.id and m.role = 'admin' and m.status = 'invited'
           order by m.invited_at desc limit 1),
         a.commission_pct, a.fixed_fee_amount,
         a.fixed_fee_currency::text, a.fixed_fee_period, a.included_free_classes,
         a.agreement_starts_on, a.agreement_notes, a.payout_country::text,
         a.pending_changes, a.pending_changes_rejection, a.created_at,
         (select count(*) from public.tutor_profiles tp where tp.academy_id = a.id),
         (select count(*) from public.academy_members m
           where m.academy_id = a.id and m.role = 'student' and m.status = 'active'),
         (select count(*) from public.products pr where pr.academy_id = a.id),
         (select count(*) from public.bookings b where b.academy_id = a.id),
         (select count(*) from public.bookings b
           where b.academy_id = a.id and b.created_at >= date_trunc('month', now())),
         -- Por moneda y SIN el cargo por servicio del 5 %, que paga el alumno y
         -- no es de la academia (regla de oro 2). Mismo filtro que antes:
         -- cobrados este mes (UTC); un reembolso posterior no se descuenta.
         -- {} si no hay cobros.
         (select coalesce(jsonb_object_agg(x.moneda, x.bruto), '{}'::jsonb)
            from (select pa.currency::text as moneda,
                         sum(pa.gross_amount - pa.service_fee_amount)::bigint as bruto
                    from public.payments pa
                    join public.bookings b on b.id = pa.booking_id
                   where b.academy_id = a.id and pa.status = 'paid'
                     and pa.paid_at >= date_trunc('month', now())
                   group by pa.currency) x),
         (select max(b.created_at) from public.bookings b where b.academy_id = a.id)
    from public.academies a
    left join public.profiles p on p.id = a.owner_id
    left join auth.users u on u.id = a.owner_id
   order by a.created_at desc;
end;
$$;

comment on function public.admin_academias() is
  'A2 · todas las academias con su acuerdo y sus contadores (tutores, alumnos activos, reservas del mes en UTC). ingresos_mes_por_moneda (desde 20261209160200, sustituye a ingresos_mes): {"USD": n, …} en unidades mínimas, bruto cobrado este mes SIN service_fee_amount, una clave por moneda; {} sin cobros. invited_email: el administrador invitado pendiente, que puede convivir con owner_id (el actual sigue hasta que acepta). Solo has_role(admin).';

revoke execute on function public.admin_academias() from public, anon;
grant  execute on function public.admin_academias() to authenticated;
