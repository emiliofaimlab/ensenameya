-- ============================================================================
-- Enséñame Ya — L3 · el tutor de academia, lado SQL
-- (docs/PLAN-CIERRE-ACADEMIAS.md §3 «Lote 3», «Panel del tutor de academia»;
--  §8 pendientes del L1 que caen en el L3; docs/REQUERIMIENTOS.md §5)
--
-- ── QUÉ HACE ─────────────────────────────────────────────────────────────────
-- 1. RA-04 · «el onboarding solo pide la identidad». NO HAY NADA QUE CAMBIAR EN
--    SQL, y se deja escrito para que nadie lo busque otra vez:
--      · `submit_documents_for_review()` (20260724130100:107) no exige ningún
--        tipo: pasa a 'pending' los borradores que haya.
--      · `refresh_identity_status()` (20260724130100:17) agrega SOLO lo enviado
--        (aprobado si todo lo enviado está aprobado).
--      · `review_tutor()` (20260715170000:267) solo exige
--        identity_verification_status = 'approved' (RN-29).
--    Con un único `id_document` aprobado, un tutor —de academia o no— ya se
--    puede aprobar. Lo que pide cv, título o mentoría es TS (pantallas):
--    `verification-form.tsx` (KYC_DOCS) y los checklists del asistente.
--    El QA (scripts/qa/academias-l3-tutor.sql, T1/T2) lo prueba para los dos.
-- 2. RA-03 · el tutor de academia no crea mentorías propias por la API. YA
--    ESTÁ CERRADO, sin tocar nada: `products_insert_own` (20261209160300:186)
--    deja pasar `academy_id is null`, pero `products_guarda_academia`
--    (20261009170100:260-282, BEFORE INSERT) lo rechaza con check_violation
--    «un tutor de academia no puede publicar mentorías propias». Y una oferta
--    CON academy_id la para la política. QA T3.
-- 3. Pendiente del L1 · la baja de academia ya no manda el NTF-03 genérico de
--    «suspendido». `academia_baja_tutor` marca la transacción con
--    `ey.baja_de_academia = <tutor>` y `notify_tutor_profile` se salta NTF-03
--    para ese tutor en esa transacción. Cualquier otra suspensión (EY por
--    moderación, baja de cuenta) sigue mandándolo igual.
--    DECISIÓN: sin aviso propio al tutor. REQUERIMIENTOS §7 cierra la lista
--    en NTF-40…NTF-50 (y §8 cuenta 11 correos); inventar un NTF-51 es una
--    decisión del cliente (regla 8). Queda como pregunta para Emilio en el
--    informe del lote. Al owner ya le llega NTF-48.
-- 4. Pendiente del L1 · NTF-25 `welcome_tutor` ahora lleva en el payload
--    `academia: true`, `academy_id`, `academy_name` y `academy_slug` cuando
--    el tutor nace de una academia, para que la plantilla no le diga «te
--    faltan dos pasos». El independiente sigue con '{}', como antes.
-- 5. Aceptar una invitación con una cuenta YA existente, desde el panel:
--      · `mis_invitaciones_academia()` — lectura: las invitaciones pendientes
--        al correo CONFIRMADO del usuario, con `puede_aceptar` y `motivo`.
--      · `aceptar_mi_invitacion_de_academia(p_member)` — acepta UNA y, si no
--        se puede, lo dice con el mensaje de RA-03. Nombre propio y NO una
--        sobrecarga de `aceptar_invitacion_de_academia()` (regla 12: dos
--        funciones con el mismo nombre son las que PostgREST no sabe elegir).
--        La que no lleva argumentos se queda como está (la llama la guarda de
--        /academia).
-- 6. `mi_academia_de_tutor()` — la academia del tutor actual (nombre, slug,
--    estado, logo, color, su approval_status y si fue dado de baja) para el
--    aviso «Das clases con {Academia}» y para ocultar menús. Vacía para el
--    independiente. security definer porque `academies_select_active` no
--    deja leer una academia en draft o suspendida, y el tutor tiene que saber
--    de quién es igualmente.
--
-- ── DE QUÉ VERSIÓN PARTE CADA FUNCIÓN (copiada entera) ──────────────────────
-- · notify_tutor_profile ......... 20260716170000:141-164
-- · notify_tutor_profile_created . 20260911200000:195-211
-- · academia_baja_tutor .......... 20261209170400:16-127
-- Las tres conservan firma y tipo devuelto → `create or replace` (los grants
-- se conservan). Las tres nuevas no existían (grep vacío).
--
-- ── LO QUE HAY QUE SABER ───────────────────────────────────────────────────
-- · Ninguna de estas funciones la corre un cron (regla 11). Los triggers
--   tocados cuelgan de tutor_profiles; los dispara también
--   `set_account_suspended`, `anonymize_account` y la baja programada: su
--   comportamiento no cambia (el flag solo existe dentro de academia_baja_tutor).
-- · `set_config(..., true)` es LOCAL a la transacción: al acabar la RPC
--   desaparece. Se vuelve a poner a '' en cuanto pasa el update, para que
--   nada posterior de la misma transacción herede el silencio.
-- · ⚠️ NTF-03 tiene clave `NTF-03:tutor:<id>:<estado>`, UNA por estado en la
--   vida de la cuenta. Ya pasaba antes y no se cambia aquí: un tutor de
--   academia dado de baja, reinvitado y reaprobado NO recibe un segundo
--   «aprobado». Anotado como pendiente.
-- · `aceptar_mi_invitacion_de_academia` aterriza SOLO la invitación elegida.
--   NO delega en `aterrizar_invitaciones_academia` (dueño: L1), que aterriza
--   TODAS las pendientes del correo: aceptar la de alumno de X ataría la
--   cuenta como tutor de Y (tutor_profiles no se borra, RA-03) o la haría
--   owner de Z. Repite sus ramas filtradas por id; si el L1 cambia una rama,
--   hay que cambiarla también aquí. El alta y `aceptar_invitacion_de_academia()`
--   siguen aterrizando en bloque (ahí no hay elección: el correo se acaba de
--   probar).
-- · `mis_invitaciones_academia`: con dos invitaciones de TUTOR de academias
--   distintas, las dos salen aceptables (la persona elige) y `motivo` avisa
--   de que solo se puede una; tras aceptar una, la otra sale con
--   puede_aceptar=false por RA-03.
-- · Tras aplicar: `npm run db:types` (tres funciones nuevas).
-- ============================================================================


-- ════════════════════════════════════════════════════════════════════════════
-- 1 · NTF-03 no sale en la baja de academia
--     (copia de 20260716170000:141-164 + el salto)
-- ════════════════════════════════════════════════════════════════════════════
create or replace function public.notify_tutor_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.approval_status is distinct from old.approval_status
     and new.approval_status in ('approved', 'rejected', 'suspended')
     -- L3 · la baja que da una ACADEMIA (academia_baja_tutor) no es la
     -- suspensión de EY: el correo genérico «tu perfil fue suspendido» le
     -- contaría al tutor otra historia. La RPC marca la transacción con el id
     -- del tutor; cualquier otra suspensión no lleva la marca y avisa igual.
     and not (new.approval_status = 'suspended'
              and new.academy_id is not null
              and coalesce(current_setting('ey.baja_de_academia', true), '')
                  = new.profile_id::text) then
    perform public.enqueue_notification(new.profile_id, 'NTF-03', 'email', 'tutor_review_result',
      jsonb_build_object('status', new.approval_status, 'notes', new.approval_notes),
      'NTF-03:tutor:' || new.profile_id || ':' || new.approval_status);
  end if;

  if new.identity_verification_status is distinct from old.identity_verification_status
     and new.identity_verification_status = 'pending' then
    perform public.enqueue_notification(new.profile_id, 'NTF-06', 'email', 'identity_in_review',
      jsonb_build_object('tutor_id', new.profile_id),
      'NTF-06:tutor:' || new.profile_id);
  end if;
  return new;
end;
$$;

comment on function public.notify_tutor_profile() is
  'EP-12 · AFTER UPDATE de tutor_profiles: NTF-03 (resultado de la revisión: approved/rejected/suspended) y NTF-06 (identidad recibida). Desde L3 (20261209180100) NO manda NTF-03 «suspended» cuando la suspensión la produce academia_baja_tutor, que marca la transacción con set_config(''ey.baja_de_academia'', <tutor>, true); al owner le llega NTF-48. Cualquier otra suspensión (moderación de EY, baja de cuenta) avisa como siempre.';


-- ════════════════════════════════════════════════════════════════════════════
-- 2 · academia_baja_tutor: copia entera de 20261209170400:16-127 + la marca
-- ════════════════════════════════════════════════════════════════════════════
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

  -- L3 · la marca que le dice a notify_tutor_profile que esta suspensión es la
  -- baja de una academia y no la de EY: sin NTF-03 genérico. Local a la
  -- transacción, y se quita en cuanto pasa el update.
  perform set_config('ey.baja_de_academia', p_tutor::text, true);

  -- Perfil inactivo; la cuenta sigue, como alumno. academy_id se conserva a
  -- propósito (cabecera): anularlo lo volvería independiente.
  update public.tutor_profiles tp
     set approval_status = 'suspended'
   where tp.profile_id = p_tutor and tp.approval_status <> 'suspended';

  perform set_config('ey.baja_de_academia', '', true);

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

  -- L2 · lo pendiente del tutor que se va no puede seguir vivo:
  -- · sus propuestas de reagenda (proposed_by = 'tutor') se retiran; si no, el
  --   alumno podría aceptar una hora que ya no va a dar nadie y, de paso,
  --   limpiar needs_reassignment (170200 solo lo limpia al reagendar el owner);
  -- · sus peticiones de día libre se rechazan, para no dejar la bandeja de la
  --   academia con peticiones de alguien que ya no está. Sin NTF-46: ya no es
  --   tutor de la academia y la baja ya se lo dice.
  update public.session_reschedules r
     set status = 'withdrawn', responded_at = now()
    from public.sessions s
    join public.bookings b on b.id = s.booking_id
   where r.session_id = s.id
     and r.status = 'pending'
     and r.proposed_by = 'tutor'
     and b.academy_id = p_academy
     and b.tutor_id = p_tutor;

  update public.availability_requests q
     set status = 'rejected', decided_at = now(), decided_by = (select auth.uid()),
         decision_reason = 'El tutor salió de la academia.'
   where q.academy_id = p_academy and q.tutor_id = p_tutor and q.status = 'pending';

  return v_n;
end;
$$;

comment on function public.academia_baja_tutor(uuid, uuid) is
  'RA-17. Da de baja a un tutor de la academia: perfil suspended (academy_id se conserva), rol tutor fuera, miembro removed, ofertas en pausa, reservas futuras con needs_reassignment y NTF-48 al owner. Desde el L2 también retira sus propuestas de reagenda pendientes y rechaza sus peticiones de día libre. Desde el L3 (20261209180100) la suspensión NO dispara el NTF-03 genérico (marca ey.baja_de_academia, local a la transacción). Devuelve cuántas reservas quedaron «Sin tutor».';

revoke all on function public.academia_baja_tutor(uuid, uuid) from public, anon;
grant execute on function public.academia_baja_tutor(uuid, uuid) to authenticated;


-- ════════════════════════════════════════════════════════════════════════════
-- 3 · NTF-25 sabe si el tutor es de una academia
--     (copia de 20260911200000:195-211 + el payload)
-- ════════════════════════════════════════════════════════════════════════════
create or replace function public.notify_tutor_profile_created()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payload jsonb := '{}'::jsonb;
begin
  -- L3 · el tutor que nace de una academia (aterrizar_invitaciones_academia)
  -- no tiene «dos pasos»: solo la identidad (RA-04), y no cobra (la academia
  -- cobra por él). La plantilla cambia el texto con `academia`. El
  -- independiente sigue con '{}', exactamente como antes.
  if new.academy_id is not null then
    select jsonb_build_object(
             'academia',      true,
             'academy_id',    a.id,
             'academy_name',  a.name,
             'academy_slug',  a.slug)
      into v_payload
      from public.academies a
     where a.id = new.academy_id;
    v_payload := coalesce(v_payload,
                          jsonb_build_object('academia', true, 'academy_id', new.academy_id));
  end if;

  -- Clave por tutor y no por fila: `tutor_profiles.profile_id` es la PK, así
  -- que la ficha se crea UNA vez en la vida de esa cuenta. Si algún día se
  -- borrara y se recreara, el `on conflict` evita el segundo «bienvenida».
  perform public.enqueue_notification(
    new.profile_id, 'NTF-25', 'email', 'welcome_tutor', v_payload,
    'NTF-25:welcome:' || new.profile_id
  );
  return new;
end;
$$;

comment on function public.notify_tutor_profile_created() is
  'Doc 33 · NTF-25: la bienvenida al tutor cuelga del INSERT en tutor_profiles —el hecho «terminó el alta», que escribe el formulario del navegador— y no de la aprobación, porque el correo precisamente pide los dos pasos que faltan. Va en un trigger propio y no dentro de notify_tutor_profile porque aquel es AFTER UPDATE y ampliarlo sería drop+create del trigger que avisa del resultado del KYC, además de meter un OLD nulo en unas comparaciones escritas para updates. Desde L3 (20261209180100), si el tutor nace con academy_id el payload lleva academia=true, academy_id, academy_name y academy_slug (la plantilla le habla de la academia y solo de la identidad, RA-04); el independiente sigue con {}.';


-- ════════════════════════════════════════════════════════════════════════════
-- 4 · Mis invitaciones pendientes (lectura para el panel y /mis-academias)
-- ════════════════════════════════════════════════════════════════════════════
create or replace function public.mis_invitaciones_academia()
returns table (
  member_id     uuid,
  academy_id    uuid,
  academy_name  text,
  academy_slug  text,
  logo_path     text,
  rol           text,
  invitada_el   timestamptz,
  puede_aceptar boolean,
  motivo        text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_uid    uuid := (select auth.uid());
  v_correo text;
  v_tiene  boolean := false;
  v_tp_ac  uuid;
begin
  if v_uid is null then
    raise exception 'requiere sesión' using errcode = '42501';
  end if;

  -- Solo con el correo PROBADO: es lo mismo que exige el aterrizaje. Con el
  -- correo sin confirmar no se enseña nada (ni de quién es la invitación).
  select lower(u.email::text) into v_correo
    from auth.users u where u.id = v_uid and u.email_confirmed_at is not null;
  if v_correo is null then
    return;
  end if;

  select true, tp.academy_id into v_tiene, v_tp_ac
    from public.tutor_profiles tp where tp.profile_id = v_uid;
  v_tiene := coalesce(v_tiene, false);

  return query
  select m.id, a.id, a.name, a.slug, a.logo_path, m.role, m.invited_at,
         case when m.role = 'tutor' and v_tiene
                   and (v_tp_ac is null or v_tp_ac <> m.academy_id) then false
              else true end,
         case when m.role = 'tutor' and v_tiene and v_tp_ac is null then
                'Tu cuenta ya es de un tutor independiente. Un tutor de academia no puede vender por su cuenta: para dar clases con la academia hace falta otra cuenta con otro correo.'
              when m.role = 'tutor' and v_tiene and v_tp_ac <> m.academy_id then
                'Tu cuenta ya es de un tutor de otra academia. Una cuenta de tutor pertenece a una sola academia: hace falta otra cuenta con otro correo.'
              -- Aceptable, pero no compatible con otra pendiente: la persona
              -- elige; al aceptar una, la otra pasa a la rama de arriba.
              when m.role = 'tutor' and not v_tiene and exists (
                     select 1 from public.academy_members o
                       join public.academies oa on oa.id = o.academy_id
                      where o.email = v_correo and o.role = 'tutor'
                        and o.status = 'invited' and oa.status <> 'suspended'
                        and o.academy_id <> m.academy_id) then
                'Tienes invitaciones de tutor de varias academias. Una cuenta de tutor pertenece a una sola: al aceptar esta, las demás ya no se podrán aceptar con esta cuenta.'
              else null end
    from public.academy_members m
    join public.academies a on a.id = m.academy_id
   where m.email = v_correo
     and m.status = 'invited'
     and a.status <> 'suspended'
   order by m.invited_at desc;
end;
$$;

comment on function public.mis_invitaciones_academia() is
  'L3 · las invitaciones de academia PENDIENTES al correo confirmado del usuario actual (vacío si no está confirmado), de cualquier rol (admin, student, tutor), sin las de academias suspendidas. puede_aceptar=false y motivo (texto de RA-03) cuando es de tutor y la cuenta ya es tutor independiente o de otra academia. Con puede_aceptar=true, motivo puede traer un AVISO (no un bloqueo): hay invitaciones de tutor pendientes de otras academias y solo se puede aceptar una. No devuelve el token. Para el panel del tutor y /mis-academias; se acepta con aceptar_mi_invitacion_de_academia(member_id).';

revoke execute on function public.mis_invitaciones_academia() from public, anon;
grant  execute on function public.mis_invitaciones_academia() to authenticated;


-- ════════════════════════════════════════════════════════════════════════════
-- 5 · Aceptar UNA invitación con la cuenta que ya existe
-- ════════════════════════════════════════════════════════════════════════════
create or replace function public.aceptar_mi_invitacion_de_academia(p_member uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid     uuid := (select auth.uid());
  v_correo  text;
  v_role    text;
  v_status  text;
  v_prof    uuid;
  v_ac      uuid;
  v_ac_est  text;
  v_tiene   boolean := false;
  v_tp_ac   uuid;
begin
  if v_uid is null then
    raise exception 'requiere sesión' using errcode = '42501';
  end if;

  select lower(u.email::text) into v_correo
    from auth.users u where u.id = v_uid and u.email_confirmed_at is not null;
  if v_correo is null then
    raise exception 'Confirma tu correo antes de aceptar la invitación.'
      using errcode = '42501';
  end if;

  -- La invitación tiene que ser a SU correo. Si no, el mismo error que si no
  -- existiera: no se confirma a nadie qué ids de invitación hay.
  select m.role, m.status, m.profile_id, m.academy_id, a.status::text
    into v_role, v_status, v_prof, v_ac, v_ac_est
    from public.academy_members m
    join public.academies a on a.id = m.academy_id
   where m.id = p_member and m.email = v_correo
     for update of m;
  if not found then
    raise exception 'Esa invitación no existe o no es para tu correo.'
      using errcode = '42501';
  end if;

  if v_status = 'active' and v_prof = v_uid then
    return v_role;                       -- idempotente: ya estaba aceptada
  end if;
  if v_status <> 'invited' then
    raise exception 'Esa invitación ya no está vigente. Pide a la academia que te invite otra vez.'
      using errcode = 'check_violation';
  end if;
  if v_ac_est = 'suspended' then
    raise exception 'Esa academia no está disponible ahora mismo.'
      using errcode = 'check_violation';
  end if;

  -- RA-03, con el mismo texto que academia_invitar_tutor (20261209160100:293).
  if v_role = 'tutor' then
    select true, tp.academy_id into v_tiene, v_tp_ac
      from public.tutor_profiles tp where tp.profile_id = v_uid
       for update;
    v_tiene := coalesce(v_tiene, false);
    if v_tiene and v_tp_ac is null then
      raise exception 'Tu cuenta ya es de un tutor independiente. Un tutor de academia no puede vender por su cuenta: para dar clases con la academia hace falta otra cuenta con otro correo.'
        using errcode = 'check_violation';
    end if;
    if v_tiene and v_tp_ac <> v_ac then
      raise exception 'Tu cuenta ya es de un tutor de otra academia. Una cuenta de tutor pertenece a una sola academia: hace falta otra cuenta con otro correo.'
        using errcode = 'check_violation';
    end if;
  end if;

  -- Aterriza SOLO p_member. NO se llama a aterrizar_invitaciones_academia:
  -- esa aterriza TODAS las pendientes del correo (admin, alumno y tutor de
  -- cualquier academia), y aquí la persona eligió UNA. Pulsar «Aceptar» en la
  -- de alumno de X no puede atarla como tutor a Y (tutor_profiles no se borra
  -- nunca, RA-03) ni hacerla owner de Z. Cada rama es la de
  -- 20261209160200 (aterrizar_invitaciones_academia) filtrada por m.id.
  if v_role = 'admin' then
    -- RA-02: un solo administrador; el anterior sale ahora.
    update public.academy_members m
       set status = 'removed'
     where m.academy_id = v_ac and m.role = 'admin'
       and m.status <> 'removed' and m.id <> p_member;

    update public.academy_members m
       set profile_id = v_uid, status = 'active', accepted_at = now()
     where m.id = p_member;

    update public.academies a
       set owner_id = v_uid,
           status   = case when a.status = 'draft'
                           then 'active'::public.academy_status else a.status end
     where a.id = v_ac;

  elsif v_role = 'student' then
    update public.academy_members m
       set profile_id = v_uid, status = 'active', accepted_at = now()
     where m.id = p_member;

  elsif v_role = 'tutor' then
    -- Lo de arriba ya descartó independiente y otra academia: si hay ficha,
    -- es de ESTA academia (vuelve tras una baja o un rechazo).
    if v_tiene then
      update public.tutor_profiles tp
         set approval_status = case when tp.approval_status = 'approved'
                                    then tp.approval_status
                                    else 'pending'::public.tutor_approval_status end
       where tp.profile_id = v_uid;
    else
      -- NTF-25 (con academia) sale del trigger de este INSERT.
      insert into public.tutor_profiles (profile_id, academy_id, approval_status, display_name)
      select v_uid, v_ac, 'pending'::public.tutor_approval_status,
             nullif(btrim(p.full_name), '')
        from public.profiles p
       where p.id = v_uid;
      if not found then
        raise exception 'No se pudo aceptar la invitación. Escríbenos y lo revisamos.'
          using errcode = 'P0001';
      end if;
    end if;

    update public.academy_members m
       set profile_id = v_uid, status = 'active', accepted_at = now()
     where m.id = p_member;

  else
    raise exception 'No se pudo aceptar la invitación. Escríbenos y lo revisamos.'
      using errcode = 'P0001';
  end if;

  return v_role;
end;
$$;

comment on function public.aceptar_mi_invitacion_de_academia(uuid) is
  'L3 · acepta la invitación p_member (de academy_members) para quien YA tiene cuenta, con el correo confirmado y la invitación a ESE correo. Rechaza con el texto de RA-03 si es de tutor y la cuenta ya es tutor independiente o de otra academia, y si la academia está suspendida o la invitación ya no está vigente. Aterriza SOLO esa invitación (las ramas admin/student/tutor de aterrizar_invitaciones_academia filtradas por id): las demás pendientes del mismo correo se quedan invited, para que aceptar la de alumno de X no ate a la cuenta como tutor de Y ni la haga owner de Z. Devuelve el rol aceptado (admin | student | tutor) para que la pantalla sepa adónde llevar. Idempotente. Nombre propio a propósito: no es una sobrecarga de aceptar_invitacion_de_academia() (regla 12).';

revoke execute on function public.aceptar_mi_invitacion_de_academia(uuid) from public, anon;
grant  execute on function public.aceptar_mi_invitacion_de_academia(uuid) to authenticated;


-- ════════════════════════════════════════════════════════════════════════════
-- 6 · ¿Con qué academia doy clases? (aviso y menús del panel del tutor)
-- ════════════════════════════════════════════════════════════════════════════
create or replace function public.mi_academia_de_tutor()
returns table (
  academy_id      uuid,
  academy_name    text,
  academy_slug    text,
  academy_status  public.academy_status,
  logo_path       text,
  brand_color     text,
  approval_status public.tutor_approval_status,
  dado_de_baja    boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select a.id, a.name, a.slug, a.status, a.logo_path, a.brand_color,
         tp.approval_status,
         -- Baja de la academia (RA-17): fila removed y ninguna viva. Los
         -- tutores de la vitrina (20260915180000) no tienen fila: no es baja.
         ( exists (select 1 from public.academy_members m
                    where m.academy_id = a.id and m.role = 'tutor'
                      and m.profile_id = tp.profile_id and m.status = 'removed')
           and not exists (select 1 from public.academy_members m
                            where m.academy_id = a.id and m.role = 'tutor'
                              and m.profile_id = tp.profile_id and m.status <> 'removed') )
    from public.tutor_profiles tp
    join public.academies a on a.id = tp.academy_id
   where tp.profile_id = (select auth.uid())
$$;

comment on function public.mi_academia_de_tutor() is
  'L3 · la academia del tutor ACTUAL (tutor_profiles.academy_id): nombre, slug, estado, logo, color, su approval_status y si la academia lo dio de baja. Cero filas para el independiente o quien no es tutor. Para el aviso «Das clases con {Academia}» y para ocultar Mis pagos, mentorías, nivel, referidos y «Clase grupal» en /tutor. security definer porque academies_select_active no deja ver una academia en draft o suspendida; solo devuelve la propia.';

revoke execute on function public.mi_academia_de_tutor() from public, anon;
grant  execute on function public.mi_academia_de_tutor() to authenticated;
