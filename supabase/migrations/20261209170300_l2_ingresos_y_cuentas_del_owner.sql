-- ============================================================================
-- Enséñame Ya — L2 · ingresos y «Mis cuentas» del administrador de la academia
--
-- ── POR QUÉ ────────────────────────────────────────────────────────────────
-- RA-11 (`docs/REQUERIMIENTOS.md` §2): el dinero de la academia va al
-- ADMINISTRADOR (`academies.owner_id`), a la cuenta PayPal o Banco que conecte
-- en su portal, por los rieles del dictado. Plan: `docs/PLAN-CIERRE-ACADEMIAS.md`
-- §3 Lote 2, punto 5.
--
-- `build_payout_for_academy` (`20261009190100`) ya genera la orden con
-- `tutor_id = owner_id` y `payee_country = payments.payee_country`, que
-- `create_booking_line` toma de `academies.payout_country`. Lo que NO podía
-- pasar es lo de antes de la orden: el administrador **no tiene fila en
-- `tutor_profiles`**, y las dos puertas de escritura de sus datos de cobro
-- sacaban de ahí el país y, de paso, el guard de rol:
--
--   · `upsert_payout_account`     → «solo un tutor puede registrar datos de cobro»
--   · `upsert_manual_destination` → «solo un tutor puede registrar un destino…»
--
-- O sea: la orden se creaba y ningún riel podía pagarla, porque el beneficiario
-- no había podido dejar ni una cuenta. Ni paga ni falla — el fallo mudo de
-- `riel-viable.ts`.
--
-- ── LO QUE HAY QUE SABER ───────────────────────────────────────────────────
-- · `pais_de_cobro_de(uid)` es la ÚNICA definición del país de cobro de un
--   beneficiario: `tutor_profiles.payout_country` si la persona tiene esa fila
--   y país; si no, el `payout_country` de la academia que administra. El tutor
--   independiente no administra ninguna academia, así que para él devuelve
--   EXACTAMENTE lo de antes (null incluido: sigue recibiendo «declara primero
--   en qué país cobras»).
-- · Las dos puertas reescritas parten de su versión VIVA (`20260910190000` y
--   `20260910130000`) copiada entera; lo único que cambia es de dónde sale el
--   país y que el guard de rol admite también al administrador. MISMA firma y
--   mismo tipo de retorno → `create or replace` no crea sobrecarga (regla 12),
--   y la autocomprobación del final lo afirma igual. Los grants se reponen
--   aunque no se pierdan: es idempotente.
-- · Los mensajes de error del tutor y del alumno NO cambian, letra por letra:
--   la pantalla de `/tutor/payouts` los pinta tal cual.
-- · El administrador sin país (la academia sin `payout_country`) recibe un
--   mensaje propio: él no puede fijarlo, lo fija EY en `/admin/academias`.
-- · ⚠️ EL TUTOR QUE ADEMÁS ADMINISTRA UNA ACADEMIA tiene UNA sola fila en
--   `tutor_payout_accounts` (PK `tutor_id`) y por tanto UN solo país de banco.
--   Si su país de tutor no coincide con el de su academia (o no lo declaró),
--   esa fila no puede pagar las dos órdenes: `payout_beneficiary` /
--   `payout_beneficiary_wise` rechazan la de la academia con «los datos de
--   cobro del tutor son de CO y el payout es a MX» y el dinero se queda en el
--   log. Por eso `upsert_payout_account` VETA ese caso con un error legible
--   (`pais_de_cobro_en_conflicto`) en vez de guardar en silencio, y
--   `academia_ordenes_de_pago` devuelve `pais_cuenta` y `pais_en_conflicto`
--   para que la pantalla lo diga. Resolverlo (una cuenta por rol) es esquema
--   nuevo y queda fuera de este lote.
-- · El guard de rol admite al administrador de una academia SUSPENDIDA, a
--   propósito y al revés que `academia_puerta`: suspender no cancela lo ya
--   ganado (`build_payout_for_academy` no mira el estado), así que tiene que
--   poder mantener la cuenta a la que se le paga. Solo toca sus propias filas.
-- · PayPal no necesita nada: `conectar_cuenta_paypal` (`20260904230000`) solo
--   pide un uid, y `tutor_payout_preferences` tiene RLS por `tutor_id = uid`,
--   sin rol. La vuelta del OAuth a `/academia/ingresos` es TS (callback).
-- · D-5 (sin Stripe para la academia) se aplica en el RUTEO, por orden y no por
--   persona (`riel-viable.ts`, `VETOS_DE_ACADEMIA`): la cuenta de Stripe que
--   creamos se guarda en `tutor_profiles` y el administrador no tiene esa fila.
--   Aquí no se toca `datos_de_cobro_del_tutor`.
-- · `academia_ordenes_de_pago(p_academy)` es nueva y de lectura. `academia_
--   ingresos` (L1) ya da las órdenes, pero FILTRADAS por el periodo y sin las
--   que siguen abiertas de antes: una orden `scheduled` de hace dos meses
--   desaparecía de la pantalla justo cuando más importa. Esta da las abiertas
--   siempre, las cerradas recientes, y el estado de «Mis cuentas» del
--   administrador (sin un solo dato de cobro, solo booleanos), para que el
--   admin de EY en «Ver como» vea lo mismo que él.
-- · No se toca ninguna función que corra por cron: ni `run_payout_batch` ni
--   `build_payout_for_academy`. `payouts-process` (HTTP) no llama a nada nuevo.
-- · Regla 9: `pais_de_cobro_de` lleva grant a `service_role` por si un Route
--   Handler lo necesita; hoy solo la llaman las funciones de aquí, que corren
--   como su dueño.
-- ============================================================================


-- ════════════════════════════════════════════════════════════════════════════
-- 1 · EL PAÍS DE COBRO DE UN BENEFICIARIO
-- ════════════════════════════════════════════════════════════════════════════

create or replace function public.pais_de_cobro_de(p_uid uuid)
returns char(2)
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    -- El tutor, como siempre. Primero, para que nada cambie para él.
    (select tp.payout_country
       from public.tutor_profiles tp
      where tp.profile_id = p_uid),
    -- El administrador de una academia (RA-11). Si administra varias —fuera de
    -- alcance (§9), pero nada lo impide en el esquema— manda la no suspendida
    -- más antigua: es determinista y la que sigue generando dinero.
    (select a.payout_country
       from public.academies a
      where a.owner_id = p_uid
        and a.payout_country is not null
      order by (a.status = 'suspended'), a.created_at, a.id
      limit 1)
  );
$$;

comment on function public.pais_de_cobro_de(uuid) is
  'L2 · RA-11 · el país de cobro de un beneficiario de payouts: tutor_profiles.payout_country si la persona es tutor y lo tiene; si no, academies.payout_country de la academia que administra (owner_id). Para un tutor independiente devuelve lo mismo que antes. La usan upsert_payout_account y upsert_manual_destination; el administrador de una academia no tiene fila en tutor_profiles.';

revoke execute on function public.pais_de_cobro_de(uuid) from public, anon, authenticated;
grant  execute on function public.pais_de_cobro_de(uuid) to service_role;


-- ¿Es tutor Y administrador con países que una sola cuenta no puede servir?
-- Solo cuentan las academias CON país: una academia sin `payout_country` no
-- genera órdenes pagables, y vetar ahí dejaría al tutor sin poder guardar la
-- suya por una academia en borrador. Las suspendidas SÍ cuentan: se les sigue
-- pagando lo ganado.
create or replace function public.pais_de_cobro_en_conflicto(p_uid uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.tutor_profiles tp
      join public.academies a on a.owner_id = tp.profile_id
     where tp.profile_id = p_uid
       and a.payout_country is not null
       and a.payout_country is distinct from tp.payout_country
  );
$$;

comment on function public.pais_de_cobro_en_conflicto(uuid) is
  'L2 · RA-11 · true si la persona es tutor (tutor_profiles) Y administra una academia con payout_country distinto del suyo (o el suyo es null). tutor_payout_accounts tiene una fila por persona y un país: no puede pagar a la vez la orden del tutor y la de la academia, y payout_beneficiary rechazaría la segunda en silencio. upsert_payout_account lo veta; academia_ordenes_de_pago lo expone.';

revoke execute on function public.pais_de_cobro_en_conflicto(uuid) from public, anon, authenticated;
grant  execute on function public.pais_de_cobro_en_conflicto(uuid) to service_role;


-- ════════════════════════════════════════════════════════════════════════════
-- 2 · upsert_payout_account — copia de `20260910190000` + el administrador
-- ════════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.upsert_payout_account(p_first_name text, p_last_name text, p_document_type text, p_bank_code text, p_document text DEFAULT NULL::text, p_account text DEFAULT NULL::text, p_account_type text DEFAULT NULL::text, p_branch text DEFAULT NULL::text, p_address_line text DEFAULT NULL::text, p_city text DEFAULT NULL::text, p_postcode text DEFAULT NULL::text, p_phone text DEFAULT NULL::text, p_state text DEFAULT NULL::text, p_dob date DEFAULT NULL::date, p_tos_ip text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid        uuid := (select auth.uid());
  v_country    char(2);
  v_es_tutor   boolean;
  v_es_owner   boolean;
  v_prev       public.tutor_payout_accounts%rowtype;
  v_doc        text;
  v_account    text;
  v_doc_type   text;
  v_acc_type   text;
  v_branch     text;
  v_bank       text;
  v_addr       text;
  v_city       text;
  v_post       text;
  v_phone      text;
  v_state      text;
  v_error      text;
begin
  if v_uid is null then
    raise exception 'requiere sesión' using errcode = 'insufficient_privilege';
  end if;

  -- 🔑 L2 · RA-11: el guard de rol admite al TUTOR (como siempre) y al
  -- ADMINISTRADOR de una academia, que no tiene fila en `tutor_profiles`. El
  -- país sale del servidor en los dos casos (`pais_de_cobro_de`), nunca del
  -- cliente: es lo que impide declarar un país y mandar datos de otro.
  v_es_tutor := exists (select 1 from public.tutor_profiles tp where tp.profile_id = v_uid);
  v_es_owner := exists (select 1 from public.academies a where a.owner_id = v_uid);

  -- ⚠️ El administrador de una academia SUSPENDIDA también pasa, a propósito
  -- (al revés que `academia_puerta`): se le sigue pagando lo ya ganado.
  if not (v_es_tutor or v_es_owner) then
    raise exception 'solo un tutor puede registrar datos de cobro'
      using errcode = 'insufficient_privilege';
  end if;

  -- 🔑 Tutor y administrador a la vez con países distintos: una sola fila de
  -- `tutor_payout_accounts` no puede pagar las dos órdenes, y guardar en
  -- silencio dejaría la de la academia rechazada por `payout_beneficiary` sin
  -- que nadie lo vea. Se dice ahora, con un error que la pantalla pinta.
  if v_es_tutor and v_es_owner and public.pais_de_cobro_en_conflicto(v_uid) then
    raise exception 'cobras como tutor en % y tu academia cobra en %: una sola cuenta bancaria no puede servir a los dos; escríbele a Enséñame Ya',
      coalesce((select tp.payout_country::text from public.tutor_profiles tp where tp.profile_id = v_uid), 'un país sin declarar'),
      (select a.payout_country::text from public.academies a
        where a.owner_id = v_uid and a.payout_country is not null
        order by (a.status = 'suspended'), a.created_at, a.id limit 1)
      using errcode = 'check_violation';
  end if;

  v_country := public.pais_de_cobro_de(v_uid);

  if v_country is null then
    if v_es_tutor then
      raise exception 'declara primero en qué país cobras'
        using errcode = 'check_violation';
    end if;
    -- El administrador no puede fijarlo: lo fija EY al dar de alta la academia.
    raise exception 'tu academia todavía no tiene país de cobro: pídeselo a Enséñame Ya'
      using errcode = 'check_violation';
  end if;

  select * into v_prev
    from public.tutor_payout_accounts a
   where a.tutor_id = v_uid;

  -- ── Normalización ───────────────────────────────────────────────────────
  v_doc_type := upper(btrim(coalesce(p_document_type, '')));
  v_bank     := upper(btrim(coalesce(p_bank_code, '')));
  v_acc_type := nullif(upper(btrim(coalesce(p_account_type, ''))), '');
  v_branch   := nullif(btrim(coalesce(p_branch, '')), '');

  v_doc     := nullif(upper(regexp_replace(coalesce(p_document, ''), '[^0-9A-Za-z]', '', 'g')), '');
  v_account := nullif(regexp_replace(coalesce(p_account, ''), '\s', '', 'g'), '');

  v_addr  := nullif(btrim(coalesce(p_address_line, '')), '');
  v_city  := nullif(btrim(coalesce(p_city, '')), '');
  v_post  := nullif(btrim(coalesce(p_postcode, '')), '');
  v_phone := nullif(btrim(regexp_replace(coalesce(p_phone, ''), '[.]', '', 'g')), '');
  -- El estado SÍ va a mayúsculas: Wise lo sirve como lista cerrada de códigos
  -- («FL», «NSW») y «fl» no está en ella. Es el mismo criterio que el documento.
  v_state := nullif(upper(btrim(coalesce(p_state, ''))), '');

  -- ── «Deja el que ya está» ───────────────────────────────────────────────
  if v_prev.tutor_id is not null and v_prev.country = v_country then
    v_doc     := coalesce(v_doc, v_prev.beneficiary_document);
    v_account := coalesce(v_account, v_prev.bank_account);
    v_addr    := coalesce(v_addr,  v_prev.beneficiary_address_line);
    v_city    := coalesce(v_city,  v_prev.beneficiary_city);
    v_post    := coalesce(v_post,  v_prev.beneficiary_postcode);
    v_phone   := coalesce(v_phone, v_prev.beneficiary_phone);
    -- Y el estado igual, y aquí importa el doble: la pantalla no lo puede
    -- releer de la fila en la primera carga (la consulta de `page.tsx` no trae
    -- la columna), así que llega vacío casi siempre. Sin este coalesce, cada
    -- guardado borraría el estado y dejaría al tutor de EE. UU. fuera del riel.
    v_state   := coalesce(v_state, v_prev.beneficiary_state);
  end if;

  if v_doc is null then
    raise exception 'falta el número de documento' using errcode = 'check_violation';
  end if;
  if v_account is null then
    raise exception 'falta el número de cuenta' using errcode = 'check_violation';
  end if;
  if btrim(coalesce(p_first_name, '')) = '' or btrim(coalesce(p_last_name, '')) = '' then
    raise exception 'el nombre y los apellidos son obligatorios: tienen que ser los del titular de la cuenta'
      using errcode = 'check_violation';
  end if;

  -- ⚠️ NI LA DIRECCIÓN NI EL ESTADO SON OBLIGATORIOS AQUÍ, y es deliberado, por
  -- lo mismo que escribió `20260907130000`: exigirlos rompería el guardado a los
  -- nueve países que ya cobran sin ellos. Quien no los ponga no entra en el riel
  -- de Wise, y eso lo dice `wise_puede_pagar_a` — un filtro de ruteo, no un
  -- error de formulario.

  v_error := public.payout_account_check(
    v_country, v_doc_type, v_doc, v_bank, v_acc_type, v_account, v_branch
  );
  if v_error is not null then
    raise exception '%', v_error using errcode = 'check_violation';
  end if;

  begin
    insert into public.tutor_payout_accounts as a (
      tutor_id, country,
      beneficiary_first_name, beneficiary_last_name,
      beneficiary_document_type, beneficiary_document,
      bank_code, bank_account, bank_account_type, bank_branch,
      beneficiary_address_line, beneficiary_city, beneficiary_postcode,
      beneficiary_phone, beneficiary_state,
      beneficiary_dob, stripe_tos_accepted_at, stripe_tos_ip
    )
    values (
      v_uid, v_country,
      btrim(p_first_name), btrim(p_last_name),
      v_doc_type, v_doc,
      v_bank, v_account, v_acc_type, v_branch,
      v_addr, v_city, v_post, v_phone, v_state,
      -- 🔑 La aceptación se sella AQUÍ, en el servidor, y solo si llega la IP:
      -- es un dato legal y `now()` del servidor es la única marca que no puede
      -- falsear el navegador. Sin IP no hay aceptación y las dos quedan a null,
      -- que es lo que hace que el riel de Stripe se caiga con `sin-datos` en vez
      -- de crear una cuenta sin consentimiento probado.
      p_dob,
      case when p_tos_ip is not null then now() end,
      nullif(btrim(coalesce(p_tos_ip, '')), '')::inet
    )
    on conflict (tutor_id) do update
       set country                   = excluded.country,
           beneficiary_first_name    = excluded.beneficiary_first_name,
           beneficiary_last_name     = excluded.beneficiary_last_name,
           beneficiary_document_type = excluded.beneficiary_document_type,
           beneficiary_document      = excluded.beneficiary_document,
           bank_code                 = excluded.bank_code,
           bank_account              = excluded.bank_account,
           bank_account_type         = excluded.bank_account_type,
           bank_branch               = excluded.bank_branch,
           beneficiary_address_line  = excluded.beneficiary_address_line,
           beneficiary_city          = excluded.beneficiary_city,
           beneficiary_postcode      = excluded.beneficiary_postcode,
           beneficiary_phone         = excluded.beneficiary_phone,
           beneficiary_state         = excluded.beneficiary_state,
           -- ⚠️ `coalesce(excluded, a)`: el navegador puede mandar estos dos a
           -- null porque el tutor edite su cuenta sin volver a marcar la casilla
           -- ni reteclear la fecha. Pisarlos con null le borraría una aceptación
           -- legal que ya dio y le dejaría el riel de Stripe muerto sin que él
           -- toque nada. Es el mismo criterio con el que el documento y el
           -- número de cuenta a null significan «conserva lo guardado».
           beneficiary_dob           = coalesce(excluded.beneficiary_dob, a.beneficiary_dob),
           stripe_tos_accepted_at    = coalesce(excluded.stripe_tos_accepted_at, a.stripe_tos_accepted_at),
           stripe_tos_ip             = coalesce(excluded.stripe_tos_ip, a.stripe_tos_ip)
     where a.tutor_id = v_uid;

    return (
      select jsonb_build_object(
        'country',            a.country,
        'bank_code',          a.bank_code,
        'bank_name',          b.name,
        'bank_account_type',  a.bank_account_type,
        'bank_branch',        a.bank_branch,
        'last4',              a.bank_account_last4,
        'document_type',      a.beneficiary_document_type,
        'holder',             a.beneficiary_first_name || ' ' || a.beneficiary_last_name,
        'address_line',       a.beneficiary_address_line,
        'city',               a.beneficiary_city,
        'postcode',           a.beneficiary_postcode,
        'phone',              a.beneficiary_phone,
        'state',              a.beneficiary_state,
        'wise_listo',         public.wise_puede_pagar_a(v_uid),
        'updated_at',         a.updated_at
      )
        from public.tutor_payout_accounts a
        join public.payout_banks b
          on b.country = a.country and b.bank_code = a.bank_code
       where a.tutor_id = v_uid
    );
  exception
    -- ⚠️ NO SE TOCA. Ver `20260901170000`: los `check` de esta tabla, al saltar,
    -- publicarían la fila entera —documento y cuenta en claro— por PostgREST y
    -- en el log. El estado también tiene check y también pasa por aquí.
    when check_violation or not_null_violation or string_data_right_truncation then
      raise exception 'los datos de cobro no tienen el formato que pide %', v_country
        using errcode = 'check_violation';
  end;

end;
$function$;

comment on function public.upsert_payout_account(text,text,text,text,text,text,text,text,text,text,text,text,text,date,text) is
  'Única puerta de escritura de tutor_payout_accounts (la tabla no tiene grant de insert/update para nadie). Desde el L2 (9-dic-2026) la usan el tutor y el ADMINISTRADOR de una academia (RA-11), que no tiene fila en tutor_profiles: el país sale de pais_de_cobro_de(), nunca del cliente. Valida contra payout_country_rules y envuelve el insert para que un check del esquema no devuelva la fila —documento y número de cuenta en claro— al navegador ni al log. Los argumentos de documento y cuenta a null significan «conserva lo guardado», y también p_dob y p_tos_ip. La hora de la aceptación la pone el SERVIDOR con now().';

revoke execute on function public.upsert_payout_account(
  text, text, text, text, text, text, text, text, text, text, text, text, text, date, text
) from public, anon;
grant  execute on function public.upsert_payout_account(
  text, text, text, text, text, text, text, text, text, text, text, text, text, date, text
) to authenticated;


-- ════════════════════════════════════════════════════════════════════════════
-- 3 · upsert_manual_destination — copia de `20260910130000` + el administrador
-- ════════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.upsert_manual_destination(p_channel text, p_holder_name text, p_handle text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid    uuid := (select auth.uid());
  v_ch     public.payout_manual_channels%rowtype;
  v_canal  text;
  v_holder text;
  v_handle text;
  v_pais   char(2);
begin
  if v_uid is null then
    raise exception 'requiere sesión' using errcode = 'insufficient_privilege';
  end if;

  -- Guard de rol: el tutor, o (L2 · RA-11) el administrador de una academia,
  -- que no tiene fila en `tutor_profiles`. Un alumno no es ninguna de las dos.
  -- El de una academia suspendida también pasa: se le sigue pagando lo ganado.
  -- Aquí NO se veta el conflicto de países de `upsert_payout_account`: el
  -- destino manual no lleva país y solo lo usa una orden cuyo país rutea
  -- 'manual' (Venezuela); no puede dejar mal pagada la orden de la academia.
  if not exists (select 1 from public.tutor_profiles tp where tp.profile_id = v_uid)
     and not exists (select 1 from public.academies a where a.owner_id = v_uid) then
    raise exception 'solo un tutor puede registrar un destino de cobro'
      using errcode = 'insufficient_privilege';
  end if;

  v_pais := public.pais_de_cobro_de(v_uid);

  -- 🔑 EL GUARD DEL DICTADO (9-sep-2026): «los manuales, solo Venezuela».
  --
  -- Sin este guard, un tutor de México podía guardarse un Zelle por la puerta de
  -- atrás: la pantalla no se lo ofrecía, pero la RPC lo aceptaba — y ese destino
  -- no lo iba a pagar nadie, porque su país no rutea el riel 'manual'.
  --
  -- Se pregunta a la TABLA DE RUTEO y no a un literal 'VE': el día que otro país
  -- se quede sin riel automático se le añade 'manual' a su fila y esto lo admite
  -- sin tocar código (regla de oro 5). Para el administrador, el país es el de
  -- su academia.
  if not ('manual' = any((public.ruta_de_pago(v_pais)).payout_providers)) then
    raise exception 'en tu país te pagamos por transferencia o por PayPal, no a mano'
      using errcode = 'check_violation';
  end if;

  v_canal := lower(btrim(coalesce(p_channel, '')));

  select * into v_ch
    from public.payout_manual_channels c
   where c.channel = v_canal
     and c.is_active;
  if not found then
    raise exception 'ese canal de cobro no existe o ya no está disponible'
      using errcode = 'check_violation';
  end if;

  -- ── Normalización ─────────────────────────────────────────────────────────
  v_holder := btrim(regexp_replace(coalesce(p_holder_name, ''), '\s+', ' ', 'g'));

  v_handle := btrim(coalesce(p_handle, ''));
  if strpos(v_handle, '@') > 0 then
    v_handle := lower(v_handle);
  else
    v_handle := regexp_replace(v_handle, '[\s().-]', '', 'g');
  end if;

  if v_holder = '' then
    raise exception 'falta el nombre del titular: tiene que ser el tuyo, el de la cuenta a la que cobras'
      using errcode = 'check_violation';
  end if;
  if v_handle = '' then
    raise exception 'falta el dato de %', v_ch.handle_label
      using errcode = 'check_violation';
  end if;

  -- La validación de formato. ⚠️ El mensaje NO lleva el handle dentro.
  if v_handle !~ v_ch.handle_pattern then
    raise exception '«%» no tiene el formato que espera %', v_ch.handle_label, v_ch.label
      using errcode = 'check_violation';
  end if;

  begin
    insert into public.tutor_manual_payout_destinations as d
      (tutor_id, channel, holder_name, handle)
    values
      (v_uid, v_canal, v_holder, v_handle)
    on conflict (tutor_id, channel) do update
       set holder_name = excluded.holder_name,
           handle      = excluded.handle
     where d.tutor_id = v_uid;

    return (
      select jsonb_build_object(
        'channel',       d.channel,
        'label',         v_ch.label,
        'holder_name',   d.holder_name,
        'handle_masked', d.handle_masked,
        'updated_at',    d.updated_at
      )
        from public.tutor_manual_payout_destinations d
       where d.tutor_id = v_uid
         and d.channel  = v_canal
    );
  exception
    -- Los tres de `20260901170000`, más `unique_violation`: el mensaje de un
    -- `unique_violation` lleva el valor de la clave dentro.
    when check_violation
      or not_null_violation
      or string_data_right_truncation
      or unique_violation then
      raise exception 'ese dato no tiene el formato que espera %', v_ch.label
        using errcode = 'check_violation';
  end;
end;
$function$;

comment on function public.upsert_manual_destination(text, text, text) is
  'Única puerta de escritura de tutor_manual_payout_destinations. EXIGE que el país de cobro del beneficiario (pais_de_cobro_de: el del tutor o, desde el L2, el de la academia que administra) tenga el riel ''manual'' en su fila de payment_routing_rules — hoy solo Venezuela. Normaliza el handle (minúsculas si lleva @; sin espacios, puntos, guiones ni paréntesis si no) y devuelve SIEMPRE la forma enmascarada.';

revoke execute on function public.upsert_manual_destination(text, text, text) from public, anon;
grant  execute on function public.upsert_manual_destination(text, text, text) to authenticated;


-- ════════════════════════════════════════════════════════════════════════════
-- 4 · academia_ordenes_de_pago — las órdenes del administrador y sus cuentas
-- ════════════════════════════════════════════════════════════════════════════

create or replace function public.academia_ordenes_de_pago(p_academy uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_owner      uuid;
  v_pais       char(2);
  v_datos      jsonb;
  v_pais_cta   char(2);
begin
  perform public.academia_puerta(p_academy);

  select a.owner_id, a.payout_country into v_owner, v_pais
    from public.academies a
   where a.id = p_academy;

  -- Sin administrador no hay cuentas que enseñar: el dinero espera
  -- (`build_payout_for_academy` devuelve null y no crea la orden).
  v_datos := case when v_owner is not null then public.datos_de_cobro_del_tutor(v_owner) end;

  -- Solo el PAÍS de la cuenta bancaria, ningún dato: `datos_de_cobro_del_tutor`
  -- dice `banco = true` sin mirarlo, y una cuenta de otro país es la que
  -- `payout_beneficiary` rechaza al pagar.
  select c.country into v_pais_cta
    from public.tutor_payout_accounts c
   where c.tutor_id = v_owner;

  return jsonb_build_object(
    'pais_de_cobro', v_pais,
    -- «Mis cuentas» sin un solo dato de cobro: los mismos booleanos que usa el
    -- ruteo. `banco_stripe` NO se devuelve a propósito (D-5: Stripe no paga a
    -- academias), para que ninguna pantalla prometa ese riel.
    'cuentas', case when v_datos is null then null else jsonb_build_object(
      'banco',            coalesce((v_datos ->> 'banco')::boolean, false),
      'banco_wise',       coalesce((v_datos ->> 'banco_wise')::boolean, false),
      'paypal',           coalesce((v_datos -> 'canales') ? 'paypal', false),
      'canales',          coalesce(v_datos -> 'canales', '[]'::jsonb),
      'metodo_preferido', v_datos -> 'metodo_preferido',
      'pais_cuenta',      v_pais_cta,
      'pais_en_conflicto', public.pais_de_cobro_en_conflicto(v_owner)
                           or (v_pais_cta is not null and v_pais_cta is distinct from v_pais)
    ) end,
    'ordenes', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id',               po.id,
               'amount',           po.amount,
               'currency',         po.currency,
               'status',           po.status,
               'provider',         po.provider,
               'payee_country',    po.payee_country,
               'retention_until',  po.retention_until,
               'scheduled_for',    po.scheduled_for,
               'paid_at',          po.paid_at,
               'failed_at',        po.failed_at,
               'failure_reason',   po.failure_reason,
               'created_at',       po.created_at,
               'abierta',          po.status in ('pending', 'scheduled', 'processing', 'on_hold'),
               'reservas',         (select count(*) from public.payout_items pi where pi.payout_id = po.id))
             order by (po.status in ('pending', 'scheduled', 'processing', 'on_hold')) desc,
                      po.created_at desc)
        from (
          -- TODAS las abiertas, sean de cuando sean…
          select po1.* from public.payouts po1
           where po1.academy_id = p_academy
             and po1.status in ('pending', 'scheduled', 'processing', 'on_hold')
          union all
          -- …y las 50 cerradas más recientes.
          select * from (
            select po2.* from public.payouts po2
             where po2.academy_id = p_academy
               and po2.status not in ('pending', 'scheduled', 'processing', 'on_hold')
             order by po2.created_at desc
             limit 50) cerradas
        ) po
    ), '[]'::jsonb)
  );
end;
$$;

comment on function public.academia_ordenes_de_pago(uuid) is
  'L2 · §5 Ingresos · las órdenes de pago de la academia (payouts.academy_id): todas las abiertas, sean de cuando sean, más las 50 cerradas más recientes, con nº de reservas y motivo del fallo; y el estado de «Mis cuentas» del administrador (owner_id) en booleanos, sin ningún dato de cobro y sin banco_stripe (D-5), más pais_cuenta (solo el país de su cuenta bancaria) y pais_en_conflicto (true si esa cuenta no puede pagar las órdenes de la academia). Complementa a academia_ingresos, cuyas órdenes van filtradas por periodo. Sin provider_metadata.';

revoke execute on function public.academia_ordenes_de_pago(uuid) from public, anon;
grant  execute on function public.academia_ordenes_de_pago(uuid) to authenticated;


-- ════════════════════════════════════════════════════════════════════════════
-- 5 · AUTOCOMPROBACIÓN
-- ════════════════════════════════════════════════════════════════════════════

do $$
declare
  v_n int;
begin
  -- Regla 12: ni una sobrecarga.
  select count(*) into v_n
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'upsert_payout_account';
  if v_n <> 1 then
    raise exception 'hay % versiones de upsert_payout_account (PGRST203)', v_n;
  end if;

  select count(*) into v_n
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'upsert_manual_destination';
  if v_n <> 1 then
    raise exception 'hay % versiones de upsert_manual_destination (PGRST203)', v_n;
  end if;

  -- Las dos puertas siguen abiertas a authenticated y cerradas a anon.
  if not has_function_privilege('authenticated',
       'public.upsert_payout_account(text,text,text,text,text,text,text,text,text,text,text,text,text,date,text)', 'execute')
     or not has_function_privilege('authenticated', 'public.upsert_manual_destination(text,text,text)', 'execute')
     or not has_function_privilege('authenticated', 'public.academia_ordenes_de_pago(uuid)', 'execute') then
    raise exception 'una RPC de cobro perdió el grant a authenticated';
  end if;
  if has_function_privilege('anon', 'public.upsert_payout_account(text,text,text,text,text,text,text,text,text,text,text,text,text,date,text)', 'execute')
     or has_function_privilege('anon', 'public.academia_ordenes_de_pago(uuid)', 'execute')
     or has_function_privilege('authenticated', 'public.pais_de_cobro_de(uuid)', 'execute')
     or has_function_privilege('authenticated', 'public.pais_de_cobro_en_conflicto(uuid)', 'execute') then
    raise exception 'una RPC de cobro quedó abierta de más';
  end if;
end $$;
