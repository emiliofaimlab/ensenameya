-- ============================================================================
-- Enséñame Ya — L1 · la academia sube su logo y su portada, y se cierran dos
-- huecos de seguridad de las academias (y uno del cron de caducidad)
--
-- Plan: `docs/PLAN-CIERRE-ACADEMIAS.md` §3 «Lote 1», puntos 5, 6 y 7.
-- Requisitos: `docs/REQUERIMIENTOS.md` RA-05, RA-06, RA-20, RA-24/25 y §5
-- «Perfil».
--
-- ── POR QUÉ ────────────────────────────────────────────────────────────────
-- 1 · STORAGE. §5 «Perfil» manda subir el logo y la portada al bucket
--     `avatars` en `academies/<id>/`. Las políticas que hay
--     (`20260722160000:38-60`, `avatars_*_own`) solo dejan escribir en la
--     carpeta cuyo primer segmento es el uid del usuario, así que el owner de
--     una academia no podía subir nada. Se añaden tres políticas NUEVAS, con
--     otro nombre: las `avatars_*_own` no se tocan y siguen sirviendo a
--     alumnos y tutores (un uid nunca es la palabra 'academies', no se pisan).
--
-- 2 · AGUJERO 1 (RA-05). `products_insert/update/delete_own`
--     (`20260709120000:48-57`, nunca reescritas: `products_write_own`, que
--     citan `20260724180000`, `20260828143000` y `20260921120000`, es el
--     nombre coloquial de esas tres, no una política) solo miran `tutor_id`.
--     Con el grant de escritura de tabla (`20260709120000:78`), un tutor de
--     academia cambiaba por la API el precio, la visibilidad o el estado de las
--     ofertas de SU ACADEMIA. `products_guarda_academia`
--     (`20261009170100:260`) solo vigila la coherencia tutor ↔ academia, no
--     quién edita: lo dice su propia cabecera. Desde aquí el tutor solo
--     escribe filas con `academy_id is null`; las ofertas de academia se
--     escriben por RPC `security definer` (`academia_guardar_oferta`, L2).
--
-- 3 · AGUJERO 2 (RA-20). `products_select_public` (`20261009170100:297-306`)
--     no miraba `academies.status`: las ofertas públicas de una academia
--     suspendida seguían en el catálogo, la búsqueda y el sitemap.
--
-- 4 · `expire_stale_bookings` (`20261009190000:806`). La rama 1
--     (pending_payment) ya respetaba `mandatory`; la rama 2
--     (pending_acceptance) no. La columna (`20261009170100:331`) promete
--     «expire_stale_bookings no la caduca»: ahora es verdad en las dos ramas.
--
-- ── LO QUE HAY QUE SABER ───────────────────────────────────────────────────
-- · 🔴 EL BUCKET ES PÚBLICO. Lo que hay en `academies.logo_path` o
--   `cover_path` ya se está sirviendo. Si el owner pudiera sobrescribir ese
--   fichero, su logo nuevo saldría en público ANTES de que EY lo apruebe
--   (RA-06). Por eso insert, update y delete se niegan sobre la ruta exacta
--   que está viva —y sobre la que espera aprobación en `pending_changes`,
--   para que EY apruebe la misma imagen que revisó—, y la pantalla tiene que subir con NOMBRE ÚNICO
--   (`academies/<id>/logo-<timestamp>.<ext>`) y mandar esa ruta a
--   `pending_changes`. Un `upload(..., { upsert: true })` sobre el nombre del
--   logo publicado falla a propósito.
-- · Ni la carpeta se castea a uuid (una carpeta arbitraria haría saltar
--   `invalid input syntax for type uuid` dentro de la política y rompería la
--   subida en vez de negarla) ni se lee `academies.owner_id` desde la
--   política: `owner_id` no tiene grant de columna para authenticated
--   (`20261009170100:88-90`) y una academia en `draft` no la deja ver la RLS.
--   Lo resuelven dos helpers `security definer` que comparan como TEXTO.
-- · `security definer` se salta la RLS: las RPC que ya escriben `products`
--   (`abrir_clase_grupal`, `cerrar_clases_grupales_vacias` de
--   `20261024120000`; `publicar_clase_grupal`, `cancelar_grupales_sin_minimo`
--   de `20261017120000`; `cancelar_clase_grupal` de `20261017160000`;
--   `grupal_al_cambiar_fechas` de `20261017110000`; `anonymize_account`,
--   `request_account_deletion`, `cancel_account_deletion`) son todas
--   `security definer` y no se ven afectadas. El tutor independiente
--   (`tutor/products/product-form.tsx`, `product-status-actions.tsx`) escribe
--   siempre con `academy_id` nulo: tampoco.
-- · ⚠️ Las tablas HIJAS de `products` (`product_categories_write_own`,
--   `product_images_*_own`, `product_availability_rules_write_own`, FAQs)
--   siguen mirando solo `products.tutor_id`. No son precio ni visibilidad,
--   pero el tutor de academia aún puede tocar la ficha de una oferta de su
--   academia. Fuera del alcance de este fichero: ver dudas del L1.
-- · Regla 11: `expire_stale_bookings` corre por pg_cron (`expire-stale-bookings`,
--   `20260709190000:69`). Tras aplicar, mirar su corrida con el SQL del
--   `comment on function` de abajo, agregado por jobname y status.
-- · Ninguna firma cambia → `create or replace` y los grants siguen. Se
--   reafirman igual por si una migración vieja (`20260709190000:65`, grant a
--   authenticated) se reaplicara.
-- ============================================================================


-- ── 1 · Storage: avatars/academies/<id>/ ────────────────────────────────────

-- ¿Puede el usuario actual escribir en la carpeta de esta academia?
-- `p_carpeta` llega tal cual del nombre del fichero: se compara como TEXTO.
create or replace function public.academia_puede_escribir_imagen(p_carpeta text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select auth.uid()) is not null
     and exists (
       select 1
         from public.academies a
        where a.id::text = p_carpeta
          and (
            (a.owner_id = (select auth.uid()) and a.status <> 'suspended')
            or public.has_role('admin')
          )
     )
$$;

comment on function public.academia_puede_escribir_imagen(text) is
  'L1 · §5 Perfil · la política de storage de avatars/academies/<id>/ la llama con el segundo segmento de la ruta. true = el owner_id de esa academia no suspendida, o el admin de EY. Compara a.id::text con el texto: castear a uuid una carpeta arbitraria lanzaría un error dentro de la política. security definer porque owner_id no tiene grant de columna y la RLS no deja ver las academias en draft.';

-- ¿Esta ruta es el logo o la portada que ya se está sirviendo, o la que está
-- en revisión? La propuesta también se congela: si el owner pudiera pisarla
-- después de proponerla, EY aprobaría una imagen distinta de la que revisó.
create or replace function public.academia_imagen_publicada(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.academies a
     where a.logo_path = p_name
        or a.cover_path = p_name
        or a.pending_changes ->> 'logo_path'  = p_name
        or a.pending_changes ->> 'cover_path' = p_name
  )
$$;

comment on function public.academia_imagen_publicada(text) is
  'L1 · RA-06 · true si la ruta del bucket avatars es el logo_path o el cover_path VIVO de alguna academia, o el que espera aprobación en pending_changes. El bucket es público: pisar el vivo publicaría la imagen nueva antes de que EY la apruebe, y pisar el propuesto haría que EY aprobara una imagen que no revisó. Las políticas avatars_academia_* niegan escribir sobre esas rutas; la pantalla sube con nombre único.';

revoke execute on function public.academia_puede_escribir_imagen(text) from public, anon;
revoke execute on function public.academia_imagen_publicada(text)      from public, anon;
grant  execute on function public.academia_puede_escribir_imagen(text) to authenticated;
grant  execute on function public.academia_imagen_publicada(text)      to authenticated;

-- Ruta válida: exactamente `academies/<id>/<fichero>`. La lectura la sigue
-- dando `avatars_select_public` (`20260722160000:64`).
drop policy if exists "avatars_academia_insert" on storage.objects;
create policy "avatars_academia_insert"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'avatars'
    and cardinality(storage.foldername(name)) = 2
    and (storage.foldername(name))[1] = 'academies'
    and public.academia_puede_escribir_imagen((storage.foldername(name))[2])
    and not public.academia_imagen_publicada(name)
  );

drop policy if exists "avatars_academia_update" on storage.objects;
create policy "avatars_academia_update"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'avatars'
    and cardinality(storage.foldername(name)) = 2
    and (storage.foldername(name))[1] = 'academies'
    and public.academia_puede_escribir_imagen((storage.foldername(name))[2])
    and not public.academia_imagen_publicada(name)
  )
  with check (
    bucket_id = 'avatars'
    and cardinality(storage.foldername(name)) = 2
    and (storage.foldername(name))[1] = 'academies'
    and public.academia_puede_escribir_imagen((storage.foldername(name))[2])
    and not public.academia_imagen_publicada(name)
  );

drop policy if exists "avatars_academia_delete" on storage.objects;
create policy "avatars_academia_delete"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'avatars'
    and cardinality(storage.foldername(name)) = 2
    and (storage.foldername(name))[1] = 'academies'
    and public.academia_puede_escribir_imagen((storage.foldername(name))[2])
    and not public.academia_imagen_publicada(name)
  );

comment on policy "avatars_academia_insert" on storage.objects is
  'L1 · §5 Perfil · el owner de una academia no suspendida (o el admin de EY) sube a avatars/academies/<id>/. Nunca sobre el logo o la portada vivos (RA-06): nombre único.';
comment on policy "avatars_academia_update" on storage.objects is
  'L1 · como avatars_academia_insert. Niega sobrescribir (upsert) el logo o la portada publicados: el bucket es público.';
comment on policy "avatars_academia_delete" on storage.objects is
  'L1 · como avatars_academia_insert. Niega borrar el logo o la portada publicados: la ficha pública se quedaría sin imagen.';


-- ── 2 · Agujero 1 · RA-05: el tutor no escribe las ofertas de su academia ───
-- Mismos nombres que `20260709120000:48-57`; se añade `academy_id is null`.
-- En insert, además, impide crear una oferta ya colgada de una academia (el
-- guard `products_guarda_academia` lo permitía si el tutor era de ella).
drop policy if exists "products_insert_own" on public.products;
create policy "products_insert_own"
  on public.products for insert to authenticated
  with check ( (select auth.uid()) = tutor_id and academy_id is null );

drop policy if exists "products_update_own" on public.products;
create policy "products_update_own"
  on public.products for update to authenticated
  using      ( (select auth.uid()) = tutor_id and academy_id is null )
  with check ( (select auth.uid()) = tutor_id and academy_id is null );

drop policy if exists "products_delete_own" on public.products;
create policy "products_delete_own"
  on public.products for delete to authenticated
  using ( (select auth.uid()) = tutor_id and academy_id is null );

comment on policy "products_insert_own" on public.products is
  'RA-05 (L1) · el tutor crea SUS mentorías independientes. Una oferta de academia (academy_id no nulo) solo nace por RPC security definer de la academia.';
comment on policy "products_update_own" on public.products is
  'RA-05 (L1) · el tutor edita sus mentorías independientes. Las de su academia no: precio, visibilidad y estado los decide la academia (RPC security definer). Las RPC de grupales son security definer y no pasan por aquí.';
comment on policy "products_delete_own" on public.products is
  'RA-05 (L1) · el tutor borra sus mentorías independientes, nunca una oferta de su academia.';


-- ── 3 · Agujero 2 · RA-20: lo de una academia no activa no es público ───────
-- Copia de `20261009170100:297-306` + la última condición. Se exige 'active'
-- y no solo «no suspendida»: RA-20 dice que la suspendida desaparece del
-- público, y `academies.status` (`20261009170100:84`) dice que draft = no
-- visible. Una oferta de una academia en borrador tampoco debe salir.
-- La lectura de `academies` desde la política respeta su RLS
-- (`academies_select_active`: anon y authenticated solo ven las activas) y
-- solo usa `id` y `status`, que tienen grant de columna. Siguen leyendo la
-- oferta, por sus propias políticas: el tutor (products_select_own), el admin
-- de EY (products_select_admin), quien ya la reservó (products_select_booked:
-- RA-20, «las reservas existentes siguen su curso») y la lista y el owner
-- (products_select_academia, que el L4 revisa).
drop policy if exists "products_select_public" on public.products;
create policy "products_select_public"
  on public.products for select
  using (
    status = 'active'
    and visibility = 'public'
    and exists (select 1 from public.tutor_profiles tp
                 where tp.profile_id = products.tutor_id
                   and tp.approval_status = 'approved')
    and (
      academy_id is null
      or exists (select 1 from public.academies a
                  where a.id = products.academy_id
                    and a.status = 'active')
    )
  );

comment on policy "products_select_public" on public.products is
  'Catálogo público: activa, pública (RA-07), de tutor aprobado (RN-24) y, si es de una academia, de una academia ACTIVA (RA-20, L1): ni suspendida ni en borrador. Las tablas hijas (categorías, imágenes, FAQs) leen products bajo esta misma RLS, así que se apagan con ella. La vista academies_public ya excluía las suspendidas por academies_select_active.';


-- ── 4 · expire_stale_bookings: la asignada no caduca en ninguna rama ────────
-- Copia ENTERA de la versión viva, `20261009190000:806-985`. Único cambio:
-- la rama 2 (pending_acceptance) añade `and not b.mandatory`, como ya hacía la
-- rama 1 (`20261009190000:837`).
CREATE OR REPLACE FUNCTION public.expire_stale_bookings(p_payment_cutoff interval DEFAULT '00:07:00'::interval, p_acceptance_cutoff interval DEFAULT '24:00:00'::interval)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  -- Las candidatas que vio la foto…
  v_pay_ids  uuid[];
  -- …y las que de verdad se cancelaron. NO tienen por qué coincidir: esa
  -- diferencia es la carrera, y por eso se cuenta abajo en vez de esconderse.
  v_pay_done uuid[];
  v_acc_ids  uuid[];
  -- Las aceptaciones vencidas cuyo reembolso NO se pudo repartir. No se cierran:
  -- marcarlas 'refunded' sin haber encolado nada es la mentira creíble de
  -- siempre. Se quedan para la pasada siguiente (la clave de idempotencia hace
  -- que reintentar no duplique nada).
  v_acc_mal  uuid[] := '{}'::uuid[];
  v_acc_ok   uuid[];
  v_r        record;
  v_cred     record;
  v_encolados    int := 0;
  v_liberados    int := 0;
  v_fallos_cred  int := 0;
  v_fallos_ref   int := 0;
begin
  -- 1) pending_payment vencidas (nunca se cobró) → cancelled, sin reembolso.
  select array_agg(id) into v_pay_ids
  from public.bookings
  where status = 'pending_payment'
    and created_at < now() - p_payment_cutoff
    and not mandatory;   -- A · RA-25: la asignada de pago espera; la academia decide

  if v_pay_ids is not null then
    -- ⚠️ `payments` PRIMERO, y no por costumbre: fija el mismo orden de bloqueo
    -- que `confirm_payment` (evita el deadlock) y de paso valla al webhook
    -- mientras dura esta transacción.
    update public.payments set status = 'failed', failed_at = now()
      where booking_id = any(v_pay_ids) and status = 'pending';

    -- ⚠️ AQUÍ ESTÁ LA GUARDA. `and status = 'pending_payment'` es lo que impide
    -- cancelar una reserva que el webhook confirmó entre la foto y este update;
    -- el `returning` es lo que permite que las sesiones se cancelen SOLO de las
    -- reservas que de verdad se cancelaron.
    with canceladas as (
      update public.bookings
         set status = 'cancelled', cancelled_at = now()
       where id = any(v_pay_ids)
         and status = 'pending_payment'
      returning id
    )
    select array_agg(id) into v_pay_done from canceladas;

    if v_pay_done is not null then
      update public.sessions set status = 'cancelled', cancelled_at = now()
        where booking_id = any(v_pay_done) and status = 'scheduled';

      -- 🔴 NUEVO · DEVOLVER EL CRÉDITO. Esta rama corre CADA MINUTO sobre todo
      -- lo que lleve 7 minutos sin pagar, y es la puerta por la que se destruía
      -- un regalo que alguien pagó de verdad: el destinatario agenda, se aplica
      -- el crédito, el checkout devuelve `{modo:"credito"}` y hace falta una
      -- SEGUNDA llamada del navegador para confirmarlo. Si cierra la pestaña,
      -- aquí moría. Se hace sobre `v_pay_done` —las que de verdad se
      -- cancelaron— y no sobre `v_pay_ids`, o le devolveríamos el crédito a
      -- alguien cuya reserva se salvó por la carrera.
      --
      -- ⚠️ Y CADA FILA EN SU PROPIO `begin … exception`. Esto es un bucle con
      -- una RPC por fila DENTRO de un job que corre CADA MINUTO: sin el
      -- cinturón, un solo crédito con la aritmética mal aborta la transacción
      -- entera y con ella el cierre de TODOS los checkouts vencidos de la
      -- plataforma, en silencio, en `cron.job_run_details` (regla de oro 11). Un
      -- regalo que no se devuelve es un incidente; una pasada que no cierra
      -- nada, día tras día, es el agujero de los 12.446 fallos seguidos.
      -- El `raise warning` es el mismo patrón que ya usa `notify_email_confirmed`.
      for v_cred in
        select p.id from public.payments p
         where p.booking_id = any(v_pay_done)
           and p.credit_id is not null
      loop
        begin
          perform public.liberar_credito_de_pago(v_cred.id);
          v_liberados := v_liberados + 1;
        exception when others then
          v_fallos_cred := v_fallos_cred + 1;
          raise warning 'expire_stale_bookings: no se pudo devolver el crédito del pago % : %',
            v_cred.id, sqlerrm;
        end;
      end loop;
    end if;
  end if;

  -- 2) pending_acceptance vencidas (tutor no respondió) → cancelled + 100%.
  select array_agg(b.id) into v_acc_ids
  from public.bookings b
  join public.payments p on p.booking_id = b.id
  where b.status = 'pending_acceptance'
    and p.paid_at < now() - p_acceptance_cutoff
    and not b.mandatory;   -- L1 · RA-24/25: la asignada tampoco caduca por aquí; la academia decide

  if v_acc_ids is not null then
    -- ⚠️ ANTES DEL UPDATE, y no después. El tramo a devolver es
    -- `gross_amount - refunded_amount` LEÍDO AHORA; en cuanto el update ponga
    -- el acumulado al máximo, esa resta da cero y no se encolaría nada.
    for v_r in
      select p.id, p.booking_id, p.gross_amount, p.refunded_amount,
             p.gross_amount - p.refunded_amount as delta
        from public.payments p
       where p.booking_id = any(v_acc_ids)
         and p.gross_amount > p.refunded_amount
    loop
      -- 🔴 NUEVO · SE PARTE EL TRAMO. Antes esto encolaba `delta` entero contra
      -- la pasarela. En un cobro de 180 con 45 de crédito, eso son 180 contra
      -- un cargo de 135: Stripe lo rechaza en cada pasada del cron para
      -- siempre, mientras `payments.status` ya dice `refunded`. El alumno no
      -- recibe nada y el estado afirma que se le devolvió todo.
      --
      -- Mismo cinturón que la rama 1, y aquí pesa más: el tope nuevo de
      -- `enqueue_refund` ABORTA a propósito cuando el llamador pide más efectivo
      -- del que entró, y sin este `exception` ese grito —que está bien dado— se
      -- llevaría por delante la pasada entera.
      --
      -- `p_ya_devuelto` es `refunded_amount` LEÍDO AHORA: el `update` que lo
      -- pone al máximo va después del bucle, a propósito.
      begin
        perform public.reembolsar_con_credito(
          v_r.id,
          v_r.delta,
          v_r.refunded_amount,
          'RN-38 · el tutor no respondió en 24 h (100 %)',
          'X01:payment:' || v_r.id || ':' || v_r.gross_amount
        );
        v_encolados := v_encolados + 1;
      exception when others then
        v_fallos_ref := v_fallos_ref + 1;
        v_acc_mal    := v_acc_mal || v_r.booking_id;
        raise warning 'expire_stale_bookings: no se pudo repartir el reembolso del pago % : %',
          v_r.id, sqlerrm;
      end;
    end loop;

    -- 🔴 Y SOLO SE CIERRA LO QUE DE VERDAD SE REPARTIÓ. Si el reparto de una
    -- fila falló, marcarla `refunded` diría que se devolvió todo con la cola
    -- vacía —el mismo estado que miente que esta migración vino a arreglar—.
    -- Se queda `pending_acceptance` y la pasada del minuto siguiente lo vuelve a
    -- intentar; la clave de idempotencia impide que un reintento duplique nada.
    select coalesce(array_agg(x), '{}'::uuid[]) into v_acc_ok
      from (select unnest(v_acc_ids) as x
            except
            select unnest(v_acc_mal)) s;

    if array_length(v_acc_ok, 1) is not null then
      update public.payments set status = 'refunded', refunded_amount = gross_amount
        where booking_id = any(v_acc_ok);
      update public.bookings set status = 'cancelled', cancelled_at = now()
        where id = any(v_acc_ok);
      update public.sessions set status = 'cancelled', cancelled_at = now()
        where booking_id = any(v_acc_ok) and status = 'scheduled';
    end if;
  end if;

  return jsonb_build_object(
    'payment_expired',    coalesce(array_length(v_pay_done, 1), 0),
    -- 🔎 EL TERMÓMETRO DE LA CARRERA. Candidatas que la guarda salvó porque
    -- dejaron de estar pendientes entre la foto y el update.
    'payment_raced',      coalesce(array_length(v_pay_ids, 1), 0)
                          - coalesce(array_length(v_pay_done, 1), 0),
    'acceptance_expired', coalesce(array_length(v_acc_ok, 1), 0),
    'refunds_enqueued',   v_encolados,
    -- Clave NUEVA. Si esto sube, hay gente perdiendo su regalo entre el canje y
    -- la confirmación: el número que hay que mirar para decidir si el canje
    -- tiene que volverse atómico.
    'credits_released',   v_liberados,
    -- 🔎 LOS DOS TERMÓMETROS DEL CINTURÓN. Cualquiera de los dos por encima de 0
    -- es un `raise warning` en `cron.job_run_details` que alguien tiene que
    -- mirar: la pasada no aborta a propósito, así que este número es lo único
    -- que lo cuenta. `refunds_failed` además deja reservas sin cerrar.
    'credits_failed',     v_fallos_cred,
    'refunds_failed',     v_fallos_ref
  );
end;
$function$;

comment on function public.expire_stale_bookings(interval, interval) is
  'V-3 · vence checkouts a los 7 min y aceptaciones a las 24 h (RN-38). Desde los créditos hace dos cosas más: devuelve el crédito de las reservas que de verdad caducan (antes un regalo pagado moría aquí en 7 minutos) y reparte el reembolso de RN-38 entre tarjeta y crédito. Los dos bucles con RPC por fila van envueltos en su begin/exception: corre CADA MINUTO y un cálculo malo no puede abortar el cierre de todos los checkouts de la plataforma. `credits_released` es el termómetro del primero; `credits_failed` y `refunds_failed`, el del cinturón — y una aceptación cuyo reembolso falló NO se marca refunded, se reintenta. RA-24/25 (L1, 20261209160300): ninguna de las dos ramas toca una reserva mandatory = true; la asignada la decide la academia. Regla 11 · tras tocarla, revisar su corrida agregando por jobname y status (no las diez últimas filas): select j.jobname, d.status, count(*) as n, max(d.start_time) as ultima from cron.job_run_details d join cron.job j using (jobid) where j.jobname = ''expire-stale-bookings'' and d.start_time > now() - interval ''1 day'' group by j.jobname, d.status order by j.jobname, d.status;';

revoke execute on function public.expire_stale_bookings(interval, interval) from public;
revoke execute on function public.expire_stale_bookings(interval, interval) from anon;
revoke execute on function public.expire_stale_bookings(interval, interval) from authenticated;
grant  execute on function public.expire_stale_bookings(interval, interval) to service_role;
