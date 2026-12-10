-- ============================================================================
-- Enséñame Ya — L2 · las ofertas de la academia y su chat de solo lectura
--
-- ── POR QUÉ ────────────────────────────────────────────────────────────────
-- `docs/REQUERIMIENTOS.md` RA-05 (las ofertas las gestiona la academia sin
-- aprobación de EY), RA-22 (sin comisión, solo gratuitas), RA-23 (tres ajustes
-- independientes: visibilidad, precio, agenda) y RA-19 (la academia LEE, sin
-- escribir, el chat de sus tutores). Plan: `docs/PLAN-CIERRE-ACADEMIAS.md` §3
-- «Lote 2», puntos 2 (Ofertas) y 4 (Chat).
--
-- Desde el L1 (`20261209160300`, «Agujero 1») el tutor ya no escribe `products`
-- con `academy_id`: las ofertas de academia SOLO nacen y cambian por RPC
-- security definer. Este fichero es esa RPC, y cierra lo que el L1 dejó dicho
-- como pendiente en su cabecera: las TABLAS HIJAS de `products` seguían
-- mirando solo `products.tutor_id`.
--
-- ── LO QUE HAY QUE SABER ───────────────────────────────────────────────────
-- · Mismo patrón que el L1: security definer, `search_path = ''`, primera
--   línea `perform public.academia_puerta(p_academy)` (owner de una academia
--   no suspendida o has_role('admin') para «Ver como»), revoke a public/anon y
--   grant a authenticated. Funciones NUEVAS (`grep "function
--   public.academia_guardar_oferta\|academia_estado_oferta\|academia_oferta\b
--   \|academia_conversaciones\|academia_mensajes\|oferta_academia_imagen"` vacío antes de esta
--   migración): `create or replace` no crea sobrecargas. Si cambian de firma o
--   de tipo devuelto, drop + create y reponer el grant (regla 12).
-- · `academia_guardar_oferta(p_academy, p_datos, p_product default null)`:
--   p_product NULL u OMITIDO = crear (nace `draft`, como el formulario del
--   tutor); no nulo = editar. Va el ÚLTIMO y con default a propósito: si
--   fuera obligatorio, un alta que no mandara la clave (supabase-js no
--   serializa `undefined`) daría PGRST202, la misma trampa que la regla 12, y
--   arreglarlo después de aplicar obligaría a drop + create. En la
--   edición, las claves AUSENTES de p_datos conservan su valor; `null`
--   explícito lo borra donde la columna lo admite. Claves:
--     tutor_id, title, description, outcome, categorias (uuid[]),
--     pricing_model (per_session | per_hour | per_package), price_amount
--     (bigint, unidades mínimas), currency, session_duration_min,
--     package_num_sessions, start_time_increment_min, level, language, faqs
--     ([{q,a}]), requirements ([texto]), auto_accept_bookings, image_path,
--     visibility (public | private; al CREAR sin la clave vale 'public' solo
--     si la academia tiene allow_public_offers, si no 'private'),
--     assignment_mode (booking | assigned),
--     reglas (uuid[] de availability_rules del tutor; [] = toda su agenda).
--   El estado NO se toca aquí: va por `academia_estado_oferta`.
-- · «Agenda asignada» ES la columna `products.assignment_mode` ('assigned',
--   `20261009170100:240`): no se inventa nada. Asignar el horario a un alumno
--   (`academia_asignar_horario`) es L2/L3 aparte; aquí solo el ajuste.
-- · El tutor tiene que ser ACTIVO de la academia: `tutor_profiles.academy_id =
--   p_academy` y `approval_status = 'approved'` (el mismo criterio que
--   `academia_resumen.tutores_activos`). Se exige en CADA guardado: una oferta
--   cuyo tutor salió (RA-17) solo se edita para darle otro tutor.
-- · Cambiar el tutor de una oferta con reservas vivas se rechaza: las
--   reservas congelan su tutor y moverlas es `academia_reasignar_reserva`
--   (RA-15). Al cambiar de tutor se vacían sus franjas
--   (`product_availability_rules`), que eran del anterior, salvo que lleguen
--   `reglas` nuevas del nuevo.
-- · Moneda: solo USD (decisión del 11-sep, «sin tasa: USD y punto»; el
--   formulario del tutor la fija igual, `product-form.tsx:54`).
-- · `pricing_model = 'group'` se rechaza: RG-21, las grupales de academia son
--   la Fase I (L6). La guarda `products_guarda_grupal` ya lo impide; aquí se
--   dice antes y en claro.
-- · `image_path`: la portada vive en el bucket público `product-images`, cuya
--   política solo deja subir a la carpeta del uid de quien sube
--   (`20260723120000:55`). Así que la pantalla de la academia sube a
--   `<uid del owner>/…` y aquí se acepta: null, la ruta que ya tenía la oferta,
--   o una ruta bajo la carpeta del que llama. No se aceptan rutas ajenas (una
--   portada de otro tutor) ni `..`.
--   «La ruta que ya tenía» puede estar bajo `<uid del TUTOR>/…` (ofertas de
--   academia creadas antes del L1/L2 desde el formulario del tutor). Las
--   políticas `product_images_update_own` / `_delete_own`
--   (`20260723120000:62-76`) solo miraban la carpeta, así que ese tutor podía
--   pisar o borrar el objeto y cambiarle la portada a la oferta. Se cierra en
--   el §4b: nadie actualiza ni borra un objeto de `product-images` que sea el
--   `image_path` de una oferta de academia (mismo criterio que
--   `academia_imagen_publicada` del L1 para el bucket avatars). La pantalla de
--   la academia sube SIEMPRE con nombre único, así que no le estorba.
-- · Los materiales (`tutor_materials`) NO entran: la fila exige `tutor_id =
--   auth.uid()` y el bucket privado, la carpeta del tutor. Ver pendientes.
-- · TABLAS HIJAS (punto 3): inventario de las que tienen `product_id` y
--   alguna política de escritura para el cliente:
--     product_categories          → product_categories_write_own (`for all`)
--     product_availability_rules  → product_availability_rules_write_own (`for all`)
--     tutor_materials             → tutor_materials_write_own / _delete_own
--                                   (miran tutor_id, y el insert NI SIQUIERA
--                                   comprobaba que product_id fuera suyo)
--   Sin escritura de cliente (no se tocan): reviews, bookings, gift_* /
--   credits, group_classes, conversations.group_product_id, class_proposals.
--   FAQs, imagen y requisitos son COLUMNAS de products: ya las cerró el L1.
--   Los `for all` se parten en select (sin cambios: el tutor sigue LEYENDO
--   las de sus ofertas, también las de academia) + insert/update/delete con
--   `academy_id is null`. El tutor independiente no nota nada.
-- · Chat (RA-19): `academia_conversaciones` y `academia_mensajes`, SOLO
--   lectura y SIN marcar leído (no tocan `conversation_reads`). Alcance: los
--   hilos cuyo `conversations.tutor_id` tiene `tutor_profiles.academy_id =
--   p_academy`, también los de un tutor dado de baja (conserva academy_id,
--   L1). No devuelven `attachment_path`: el bucket `chat-attachments` es
--   privado y una ruta sin URL firmada no sirve de nada en pantalla.
--   ⚠️ A PROPÓSITO quedan fuera los hilos donde el tutor de la academia es el
--   ALUMNO (`conversations.student_id`): eso es su vida privada como cliente
--   de otro tutor, no su trabajo para la academia. RA-19 habla del chat de
--   los tutores CON sus alumnos.
-- · Ninguna función de cron se toca (regla 11). Ninguna tabla nueva.
-- ============================================================================


-- ── 1 · Guardar una oferta (RA-05, RA-22, RA-23) ────────────────────────────
create or replace function public.academia_guardar_oferta(
  p_academy uuid,
  p_datos   jsonb,
  p_product uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ac         record;
  v_p          public.products%rowtype;
  v_nuevo      boolean := p_product is null;
  v_tutor_old  uuid;
  v_txt        text;
  v_cats       uuid[];
  v_reglas     uuid[];
  v_n          integer;
  v_id         uuid;
  v_uuid_re    constant text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
begin
  perform public.academia_puerta(p_academy);

  if p_datos is null or jsonb_typeof(p_datos) <> 'object' then
    raise exception 'datos no válidos' using errcode = '22023';
  end if;

  select a.id, a.commission_pct, a.allow_public_offers
    into v_ac
    from public.academies a
   where a.id = p_academy;

  -- ── Punto de partida: la fila actual o los valores por defecto ────────────
  if v_nuevo then
    v_p.academy_id           := p_academy;
    v_p.status               := 'draft';
    v_p.currency             := 'USD';
    -- Sin la clave, la visibilidad que la academia PUEDE tener: en una
    -- academia sin allow_public_offers (el caso por defecto, RA-23) un alta
    -- que no pide nada público no puede fallar por «déjala privada».
    v_p.visibility           := case when coalesce(v_ac.allow_public_offers, false)
                                     then 'public' else 'private' end;
    v_p.assignment_mode      := 'booking';
    v_p.auto_accept_bookings := true;
    v_p.faqs                 := '[]'::jsonb;
    v_p.requirements         := '[]'::jsonb;
  else
    select * into v_p
      from public.products pr
     where pr.id = p_product
       and pr.academy_id = p_academy
       and pr.group_template_id is null
     for update;
    if not found then
      -- Mismo mensaje para «no existe» y «es de otra academia».
      raise exception 'esta oferta no es de tu academia' using errcode = '42501';
    end if;
    if v_p.status = 'archived' then
      raise exception 'una oferta archivada no se edita: duplícala' using errcode = 'check_violation';
    end if;
  end if;
  v_tutor_old := v_p.tutor_id;

  -- ── Lectura de p_datos (solo las claves presentes) ────────────────────────
  if p_datos ? 'tutor_id' then
    v_txt := btrim(coalesce(p_datos->>'tutor_id', ''));
    if v_txt !~ v_uuid_re then
      raise exception 'elige el tutor que da la oferta' using errcode = '22023';
    end if;
    v_p.tutor_id := v_txt::uuid;
  end if;

  if p_datos ? 'title' then
    v_p.title := btrim(coalesce(p_datos->>'title', ''));
  end if;
  if p_datos ? 'description' then
    v_p.description := nullif(btrim(coalesce(p_datos->>'description', '')), '');
  end if;
  if p_datos ? 'outcome' then
    v_p.outcome := nullif(btrim(coalesce(p_datos->>'outcome', '')), '');
  end if;

  if p_datos ? 'pricing_model' then
    v_txt := p_datos->>'pricing_model';
    if v_txt = 'group' then
      raise exception 'las clases grupales de academia todavía no están disponibles' using errcode = 'check_violation';
    end if;
    if v_txt is null or v_txt not in ('per_session', 'per_hour', 'per_package') then
      raise exception 'el tipo de precio no es válido' using errcode = '22023';
    end if;
    v_p.pricing_model := v_txt::public.pricing_model;
  end if;

  if p_datos ? 'price_amount' then
    v_txt := p_datos->>'price_amount';
    if v_txt is null or v_txt !~ '^[0-9]{1,12}$' then
      raise exception 'el precio tiene que ser un entero de unidades mínimas, 0 o más' using errcode = '22023';
    end if;
    v_p.price_amount := v_txt::bigint;
  end if;

  if p_datos ? 'currency' then
    v_p.currency := upper(btrim(coalesce(p_datos->>'currency', '')));
  end if;

  if p_datos ? 'session_duration_min' then
    v_txt := p_datos->>'session_duration_min';
    if v_txt is not null and v_txt !~ '^[0-9]{1,4}$' then
      raise exception 'la duración tiene que ser un número de minutos' using errcode = '22023';
    end if;
    v_p.session_duration_min := v_txt::integer;
  end if;

  if p_datos ? 'package_num_sessions' then
    v_txt := p_datos->>'package_num_sessions';
    if v_txt is not null and v_txt !~ '^[0-9]{1,3}$' then
      raise exception 'el número de sesiones del paquete no es válido' using errcode = '22023';
    end if;
    v_p.package_num_sessions := v_txt::integer;
  end if;

  if p_datos ? 'start_time_increment_min' then
    v_txt := p_datos->>'start_time_increment_min';
    if v_txt is not null and v_txt !~ '^[0-9]{1,3}$' then
      raise exception 'el intervalo debe estar entre 5 y 240 minutos' using errcode = '22023';
    end if;
    v_p.start_time_increment_min := v_txt::integer;
  end if;

  if p_datos ? 'level' then
    v_txt := nullif(p_datos->>'level', '');
    if v_txt is not null and v_txt not in ('basico', 'intermedio', 'avanzado') then
      raise exception 'el nivel no es válido' using errcode = '22023';
    end if;
    v_p.level := v_txt::public.teaching_level;
  end if;

  if p_datos ? 'language' then
    v_txt := nullif(p_datos->>'language', '');
    if v_txt is not null and v_txt not in ('es', 'en', 'pt') then
      raise exception 'el idioma no es válido' using errcode = '22023';
    end if;
    v_p.language := v_txt;
  end if;

  -- FAQs y requisitos: la misma limpieza que hace el formulario del tutor
  -- (`product-form.tsx:727-733`): se descartan las filas a medio escribir.
  if p_datos ? 'faqs' then
    if jsonb_typeof(p_datos->'faqs') = 'null' then
      v_p.faqs := '[]'::jsonb;
    elsif jsonb_typeof(p_datos->'faqs') <> 'array' then
      raise exception 'las preguntas frecuentes tienen que ser una lista' using errcode = '22023';
    else
      select coalesce(jsonb_agg(jsonb_build_object('q', x.q, 'a', x.a) order by x.ord), '[]'::jsonb)
        into v_p.faqs
        from (select btrim(coalesce(e.value->>'q', '')) as q,
                     btrim(coalesce(e.value->>'a', '')) as a,
                     e.ord
                from jsonb_array_elements(p_datos->'faqs') with ordinality as e(value, ord)
               where jsonb_typeof(e.value) = 'object') x
       where x.q <> '' and x.a <> '';
    end if;
  end if;

  if p_datos ? 'requirements' then
    if jsonb_typeof(p_datos->'requirements') = 'null' then
      v_p.requirements := '[]'::jsonb;
    elsif jsonb_typeof(p_datos->'requirements') <> 'array' then
      raise exception 'los requisitos tienen que ser una lista' using errcode = '22023';
    else
      select coalesce(jsonb_agg(to_jsonb(x.t) order by x.ord), '[]'::jsonb)
        into v_p.requirements
        from (select btrim(e.value #>> '{}') as t, e.ord
                from jsonb_array_elements(p_datos->'requirements') with ordinality as e(value, ord)
               where jsonb_typeof(e.value) = 'string') x
       where x.t <> '';
    end if;
  end if;

  if p_datos ? 'auto_accept_bookings' then
    if jsonb_typeof(p_datos->'auto_accept_bookings') <> 'boolean' then
      raise exception 'auto_accept_bookings tiene que ser true o false' using errcode = '22023';
    end if;
    v_p.auto_accept_bookings := (p_datos->>'auto_accept_bookings')::boolean;
  end if;

  if p_datos ? 'image_path' then
    v_txt := nullif(btrim(coalesce(p_datos->>'image_path', '')), '');
    if v_txt is not null
       and v_txt is distinct from v_p.image_path
       and (left(v_txt, length((select auth.uid())::text) + 1) <> (select auth.uid())::text || '/'
            or length(v_txt) <= length((select auth.uid())::text) + 1
            or position('..' in v_txt) > 0) then
      raise exception 'la portada tiene que subirse desde esta pantalla' using errcode = 'check_violation';
    end if;
    v_p.image_path := v_txt;
  end if;

  if p_datos ? 'visibility' then
    v_p.visibility := p_datos->>'visibility';
  end if;
  if p_datos ? 'assignment_mode' then
    v_p.assignment_mode := p_datos->>'assignment_mode';
  end if;

  if p_datos ? 'categorias' then
    if jsonb_typeof(p_datos->'categorias') <> 'array' then
      raise exception 'las categorías tienen que ser una lista' using errcode = '22023';
    end if;
    if exists (select 1 from jsonb_array_elements(p_datos->'categorias') e
                where jsonb_typeof(e.value) <> 'string' or (e.value #>> '{}') !~ v_uuid_re) then
      raise exception 'alguna categoría no es válida' using errcode = '22023';
    end if;
    select coalesce(array_agg(distinct (e.value #>> '{}')::uuid), '{}'::uuid[])
      into v_cats
      from jsonb_array_elements(p_datos->'categorias') e;
  end if;

  if p_datos ? 'reglas' and jsonb_typeof(p_datos->'reglas') <> 'null' then
    if jsonb_typeof(p_datos->'reglas') <> 'array' then
      raise exception 'las franjas tienen que ser una lista' using errcode = '22023';
    end if;
    if exists (select 1 from jsonb_array_elements(p_datos->'reglas') e
                where jsonb_typeof(e.value) <> 'string' or (e.value #>> '{}') !~ v_uuid_re) then
      raise exception 'alguna franja no es válida' using errcode = '22023';
    end if;
    select coalesce(array_agg(distinct (e.value #>> '{}')::uuid), '{}'::uuid[])
      into v_reglas
      from jsonb_array_elements(p_datos->'reglas') e;
  end if;

  -- ── Validación del resultado ──────────────────────────────────────────────
  if v_p.tutor_id is null then
    raise exception 'elige el tutor que da la oferta' using errcode = '22023';
  end if;
  -- Tutor ACTIVO de ESTA academia (RA-03/RA-05).
  if not exists (select 1 from public.tutor_profiles tp
                  where tp.profile_id = v_p.tutor_id
                    and tp.academy_id = p_academy
                    and tp.approval_status = 'approved') then
    raise exception 'el tutor tiene que ser un tutor activo de la academia' using errcode = 'check_violation';
  end if;

  if coalesce(v_p.title, '') = '' then
    raise exception 'escribe un título' using errcode = 'check_violation';
  end if;
  if length(v_p.title) > 200 then
    raise exception 'el título admite hasta 200 caracteres' using errcode = 'check_violation';
  end if;
  if length(v_p.description) > 10000 or length(v_p.outcome) > 10000 then
    raise exception 'el texto es demasiado largo' using errcode = 'check_violation';
  end if;

  if v_p.pricing_model is null then
    raise exception 'elige el tipo de precio' using errcode = 'check_violation';
  end if;
  if v_p.price_amount is null or v_p.price_amount < 0 then
    raise exception 'indica un precio válido' using errcode = 'check_violation';
  end if;
  -- RA-22 · sin comisión fijada por EY, solo gratuitas. RA-08: 0 vale siempre.
  if v_p.price_amount > 0 and v_ac.commission_pct is null then
    raise exception 'tu academia todavía no tiene comisión acordada con Enséñame Ya: por ahora solo puede publicar ofertas gratuitas'
      using errcode = 'check_violation';
  end if;
  if v_p.currency is distinct from 'USD' then
    raise exception 'la moneda tiene que ser USD' using errcode = 'check_violation';
  end if;
  if v_p.session_duration_min is null or v_p.session_duration_min < 30 then
    raise exception 'la duración mínima es 30 minutos' using errcode = 'check_violation';
  end if;
  if v_p.pricing_model = 'per_package' then
    if v_p.package_num_sessions is null or v_p.package_num_sessions < 1 then
      raise exception 'el paquete debe tener al menos 1 sesión' using errcode = 'check_violation';
    end if;
  else
    v_p.package_num_sessions := null;
  end if;
  if v_p.start_time_increment_min is not null
     and (v_p.start_time_increment_min < 5 or v_p.start_time_increment_min > 240) then
    raise exception 'el intervalo debe estar entre 5 y 240 minutos' using errcode = 'check_violation';
  end if;

  -- RA-23 · tres ajustes independientes.
  if v_p.visibility is null or v_p.visibility not in ('public', 'private') then
    raise exception 'la visibilidad tiene que ser pública o privada' using errcode = '22023';
  end if;
  if v_p.visibility = 'public' and not coalesce(v_ac.allow_public_offers, false) then
    raise exception 'Enséñame Ya no ha habilitado ofertas públicas para tu academia: déjala privada'
      using errcode = 'check_violation';
  end if;
  if v_p.assignment_mode is null or v_p.assignment_mode not in ('booking', 'assigned') then
    raise exception 'la agenda tiene que ser «la reserva el alumno» o «la asigna la academia»' using errcode = '22023';
  end if;

  if v_cats is not null then
    if cardinality(v_cats) = 0 then
      raise exception 'elige al menos una categoría' using errcode = 'check_violation';
    end if;
    select count(*) into v_n from public.categories c
     where c.id = any (v_cats) and c.is_active;
    if v_n <> cardinality(v_cats) then
      raise exception 'alguna categoría no existe o no está activa' using errcode = 'check_violation';
    end if;
  elsif v_nuevo then
    raise exception 'elige al menos una categoría' using errcode = 'check_violation';
  end if;

  if v_reglas is not null and cardinality(v_reglas) > 0 then
    select count(*) into v_n from public.availability_rules ar
     where ar.id = any (v_reglas) and ar.tutor_id = v_p.tutor_id;
    if v_n <> cardinality(v_reglas) then
      raise exception 'alguna franja no es del tutor de la oferta' using errcode = 'check_violation';
    end if;
  end if;

  -- Cambiar de tutor con reservas vivas: no. Eso es reasignar (RA-15).
  if not v_nuevo and v_p.tutor_id is distinct from v_tutor_old
     and exists (select 1 from public.bookings b
                  where b.product_id = v_p.id
                    and b.status in ('pending_payment', 'pending_acceptance', 'confirmed', 'in_progress')) then
    raise exception 'esta oferta tiene reservas en curso: reasígnalas antes de cambiarle el tutor'
      using errcode = 'check_violation';
  end if;

  -- ── Escritura ─────────────────────────────────────────────────────────────
  if v_nuevo then
    insert into public.products (
      tutor_id, academy_id, title, description, outcome, pricing_model,
      price_amount, currency, session_duration_min, package_num_sessions,
      start_time_increment_min, level, language, faqs, requirements,
      auto_accept_bookings, image_path, visibility, assignment_mode, status
    ) values (
      v_p.tutor_id, p_academy, v_p.title, v_p.description, v_p.outcome, v_p.pricing_model,
      v_p.price_amount, v_p.currency, v_p.session_duration_min, v_p.package_num_sessions,
      v_p.start_time_increment_min, v_p.level, v_p.language, v_p.faqs, v_p.requirements,
      v_p.auto_accept_bookings, v_p.image_path, v_p.visibility, v_p.assignment_mode, 'draft'
    )
    returning id into v_id;
  else
    update public.products pr
       set tutor_id                 = v_p.tutor_id,
           title                    = v_p.title,
           description              = v_p.description,
           outcome                  = v_p.outcome,
           pricing_model            = v_p.pricing_model,
           price_amount             = v_p.price_amount,
           currency                 = v_p.currency,
           session_duration_min     = v_p.session_duration_min,
           package_num_sessions     = v_p.package_num_sessions,
           start_time_increment_min = v_p.start_time_increment_min,
           level                    = v_p.level,
           language                 = v_p.language,
           faqs                     = v_p.faqs,
           requirements             = v_p.requirements,
           auto_accept_bookings     = v_p.auto_accept_bookings,
           image_path               = v_p.image_path,
           visibility               = v_p.visibility,
           assignment_mode          = v_p.assignment_mode
     where pr.id = v_p.id;
    v_id := v_p.id;
  end if;

  if v_cats is not null then
    delete from public.product_categories pc
     where pc.product_id = v_id and pc.category_id <> all (v_cats);
    insert into public.product_categories (product_id, category_id)
    select v_id, c from unnest(v_cats) c
    on conflict do nothing;
  end if;

  -- Franjas: lista nueva → se reemplaza; tutor nuevo sin lista → fuera las
  -- del anterior (queda en toda la agenda del nuevo, que es lo que pinta el
  -- formulario cuando no hay filas).
  if v_reglas is not null then
    delete from public.product_availability_rules par
     where par.product_id = v_id and par.rule_id <> all (v_reglas);
    insert into public.product_availability_rules (product_id, rule_id)
    select v_id, x from unnest(v_reglas) x
    on conflict do nothing;
  elsif not v_nuevo and v_p.tutor_id is distinct from v_tutor_old then
    delete from public.product_availability_rules par where par.product_id = v_id;
  end if;

  return v_id;
end;
$$;

comment on function public.academia_guardar_oferta(uuid, jsonb, uuid) is
  'L2 · RA-05/22/23 · crea (p_product NULL u omitido, nace draft; va el último y con default para no dar PGRST202 si el cliente no lo manda) o edita una oferta de la academia. Claves ausentes conservan su valor. Exige: tutor ACTIVO de la academia (approved + academy_id) en cada guardado; precio > 0 solo con commission_pct fijada (RA-22); visibility public solo con allow_public_offers (al crear sin la clave, la que la academia puede tener); USD; nada grupal (RG-21); al menos una categoría activa; franjas (reglas) del propio tutor; image_path bajo la carpeta del que llama en product-images. No cambia el tutor si hay reservas vivas (eso es reasignar). No toca el estado: academia_estado_oferta.';


-- ── 2 · Pausar, activar, archivar ───────────────────────────────────────────
-- La misma matriz que `src/app/(app)/tutor/products/product-status-actions.tsx`
-- (ACTIONS): draft → active | archived · active → paused | archived ·
-- paused → active | archived · archived es terminal.
create or replace function public.academia_estado_oferta(
  p_academy uuid,
  p_product uuid,
  p_estado  text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_p  record;
  v_ac record;
begin
  perform public.academia_puerta(p_academy);

  if p_estado is null or p_estado not in ('active', 'paused', 'archived') then
    raise exception 'estado no válido' using errcode = '22023';
  end if;

  select pr.id, pr.status, pr.tutor_id, pr.price_amount, pr.visibility
    into v_p
    from public.products pr
   where pr.id = p_product
     and pr.academy_id = p_academy
     and pr.group_template_id is null
   for update;
  if not found then
    raise exception 'esta oferta no es de tu academia' using errcode = '42501';
  end if;

  if v_p.status::text = p_estado then
    return;   -- idempotente: un doble clic no es un error
  end if;

  if not (
       (v_p.status = 'draft'  and p_estado in ('active', 'archived'))
    or (v_p.status = 'active' and p_estado in ('paused', 'archived'))
    or (v_p.status = 'paused' and p_estado in ('active', 'archived'))
  ) then
    raise exception 'una oferta % no puede pasar a %', v_p.status, p_estado
      using errcode = 'check_violation';
  end if;

  -- Publicar o reanudar: las mismas reglas que al guardar, a fecha de HOY
  -- (EY puede haber retirado la comisión o el permiso de públicas después).
  if p_estado = 'active' then
    select a.commission_pct, a.allow_public_offers into v_ac
      from public.academies a where a.id = p_academy;

    if not exists (select 1 from public.tutor_profiles tp
                    where tp.profile_id = v_p.tutor_id
                      and tp.academy_id = p_academy
                      and tp.approval_status = 'approved') then
      raise exception 'el tutor de esta oferta no está activo en la academia: asígnale otro antes de publicarla'
        using errcode = 'check_violation';
    end if;
    if v_p.price_amount > 0 and v_ac.commission_pct is null then
      raise exception 'tu academia todavía no tiene comisión acordada con Enséñame Ya: por ahora solo puede publicar ofertas gratuitas'
        using errcode = 'check_violation';
    end if;
    if v_p.visibility = 'public' and not coalesce(v_ac.allow_public_offers, false) then
      raise exception 'Enséñame Ya no ha habilitado ofertas públicas para tu academia: déjala privada'
        using errcode = 'check_violation';
    end if;
  end if;

  update public.products pr
     set status = p_estado::public.product_status
   where pr.id = p_product;
end;
$$;

comment on function public.academia_estado_oferta(uuid, uuid, text) is
  'L2 · RA-05 · publica, pausa, reanuda o archiva una oferta de la academia con la matriz de product-status-actions.tsx (archived es terminal). Publicar o reanudar vuelve a comprobar tutor activo de la academia, RA-22 y allow_public_offers. RN-23 lo sigue vigilando products_publish_guard. Pausar no toca las reservas hechas.';


-- ── 3 · Leer UNA oferta para el formulario de edición ───────────────────────
-- `academia_ofertas` (L1) es la lista; el formulario necesita además lo que
-- no cabe en una fila: categorías, franjas, FAQs, requisitos, portada.
create or replace function public.academia_oferta(p_academy uuid, p_product uuid)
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
           'id', pr.id, 'tutor_id', pr.tutor_id, 'title', pr.title,
           'description', pr.description, 'outcome', pr.outcome,
           'pricing_model', pr.pricing_model, 'price_amount', pr.price_amount,
           'currency', pr.currency, 'session_duration_min', pr.session_duration_min,
           'package_num_sessions', pr.package_num_sessions,
           'start_time_increment_min', pr.start_time_increment_min,
           'level', pr.level, 'language', pr.language, 'faqs', pr.faqs,
           'requirements', pr.requirements,
           'auto_accept_bookings', pr.auto_accept_bookings,
           'image_path', pr.image_path, 'visibility', pr.visibility,
           'assignment_mode', pr.assignment_mode, 'status', pr.status,
           'slug', pr.slug, 'created_at', pr.created_at, 'updated_at', pr.updated_at,
           'categorias', coalesce((select jsonb_agg(pc.category_id)
                                     from public.product_categories pc
                                    where pc.product_id = pr.id), '[]'::jsonb),
           'reglas', coalesce((select jsonb_agg(par.rule_id)
                                 from public.product_availability_rules par
                                where par.product_id = pr.id), '[]'::jsonb),
           'reservas_vivas', (select count(*) from public.bookings b
                               where b.product_id = pr.id
                                 and b.status in ('pending_payment', 'pending_acceptance',
                                                  'confirmed', 'in_progress'))
         )
    into v
    from public.products pr
   where pr.id = p_product
     and pr.academy_id = p_academy
     and pr.group_template_id is null;

  if v is null then
    raise exception 'esta oferta no es de tu academia' using errcode = '42501';
  end if;
  return v;
end;
$$;

comment on function public.academia_oferta(uuid, uuid) is
  'L2 · una oferta de la academia con todo lo que pinta su formulario: columnas, categorías, franjas (product_availability_rules) y reservas vivas (para avisar de que el tutor no se puede cambiar). 42501 si no es de la academia.';


-- ── 4 · Tablas hijas de products: el tutor de academia no las escribe ───────
-- product_categories · antes `for all` (`20260709120000:60`).
drop policy if exists "product_categories_write_own"  on public.product_categories;
drop policy if exists "product_categories_select_own" on public.product_categories;
drop policy if exists "product_categories_delete_own" on public.product_categories;

create policy "product_categories_select_own"
  on public.product_categories for select to authenticated
  using ( exists (select 1 from public.products p
                   where p.id = product_categories.product_id
                     and p.tutor_id = (select auth.uid())) );

create policy "product_categories_write_own"
  on public.product_categories for insert to authenticated
  with check ( exists (select 1 from public.products p
                        where p.id = product_categories.product_id
                          and p.tutor_id = (select auth.uid())
                          and p.academy_id is null) );

create policy "product_categories_delete_own"
  on public.product_categories for delete to authenticated
  using ( exists (select 1 from public.products p
                   where p.id = product_categories.product_id
                     and p.tutor_id = (select auth.uid())
                     and p.academy_id is null) );

comment on policy "product_categories_select_own" on public.product_categories is
  'L2 · el tutor LEE las categorías de sus ofertas, también las de su academia (antes lo daba el for all de write_own).';
comment on policy "product_categories_write_own" on public.product_categories is
  'RN-09 · RA-05 (L2) · el tutor añade categorías solo a sus mentorías independientes. Las de una oferta de academia las escribe academia_guardar_oferta.';
comment on policy "product_categories_delete_own" on public.product_categories is
  'RN-09 · RA-05 (L2) · el tutor quita categorías solo de sus mentorías independientes.';

-- product_availability_rules · antes `for all` (`20260817200000:149`).
-- El grant incluye update (`:175`): se cubre con su política.
drop policy if exists "product_availability_rules_write_own"  on public.product_availability_rules;
drop policy if exists "product_availability_rules_select_own" on public.product_availability_rules;
drop policy if exists "product_availability_rules_update_own" on public.product_availability_rules;
drop policy if exists "product_availability_rules_delete_own" on public.product_availability_rules;

create policy "product_availability_rules_select_own"
  on public.product_availability_rules for select to authenticated
  using ( exists (select 1 from public.products p
                   where p.id = product_availability_rules.product_id
                     and p.tutor_id = (select auth.uid())) );

create policy "product_availability_rules_write_own"
  on public.product_availability_rules for insert to authenticated
  with check ( exists (select 1 from public.products p
                        where p.id = product_availability_rules.product_id
                          and p.tutor_id = (select auth.uid())
                          and p.academy_id is null) );

create policy "product_availability_rules_update_own"
  on public.product_availability_rules for update to authenticated
  using ( exists (select 1 from public.products p
                   where p.id = product_availability_rules.product_id
                     and p.tutor_id = (select auth.uid())
                     and p.academy_id is null) )
  with check ( exists (select 1 from public.products p
                        where p.id = product_availability_rules.product_id
                          and p.tutor_id = (select auth.uid())
                          and p.academy_id is null) );

create policy "product_availability_rules_delete_own"
  on public.product_availability_rules for delete to authenticated
  using ( exists (select 1 from public.products p
                   where p.id = product_availability_rules.product_id
                     and p.tutor_id = (select auth.uid())
                     and p.academy_id is null) );

comment on policy "product_availability_rules_select_own" on public.product_availability_rules is
  'L2 · el tutor LEE las franjas de sus ofertas, también las de su academia.';
comment on policy "product_availability_rules_write_own" on public.product_availability_rules is
  'N-04 · RA-05 (L2) · el tutor limita a franjas solo sus mentorías independientes. Las de una oferta de academia: academia_guardar_oferta.';
comment on policy "product_availability_rules_update_own" on public.product_availability_rules is
  'N-04 · RA-05 (L2) · como write_own.';
comment on policy "product_availability_rules_delete_own" on public.product_availability_rules is
  'N-04 · RA-05 (L2) · como write_own.';

-- tutor_materials · `20260722160000:196-203`. El insert solo miraba tutor_id:
-- cualquiera podía colgar un fichero de una oferta AJENA. Ahora product_id
-- tiene que ser nulo o una mentoría independiente del propio tutor.
drop policy if exists "tutor_materials_write_own" on public.tutor_materials;
create policy "tutor_materials_write_own"
  on public.tutor_materials for insert to authenticated
  with check (
    (select auth.uid()) = tutor_id
    and (
      product_id is null
      or exists (select 1 from public.products p
                  where p.id = tutor_materials.product_id
                    and p.tutor_id = (select auth.uid())
                    and p.academy_id is null)
    )
  );

drop policy if exists "tutor_materials_delete_own" on public.tutor_materials;
create policy "tutor_materials_delete_own"
  on public.tutor_materials for delete to authenticated
  using (
    (select auth.uid()) = tutor_id
    and (
      product_id is null
      or not exists (select 1 from public.products p
                      where p.id = tutor_materials.product_id
                        and p.academy_id is not null)
    )
  );

comment on policy "tutor_materials_write_own" on public.tutor_materials is
  'R24-16 · RA-05 (L2) · el tutor sube material suelto o de SUS mentorías independientes. Antes no se comprobaba de quién era product_id.';
comment on policy "tutor_materials_delete_own" on public.tutor_materials is
  'R24-16 · RA-05 (L2) · el tutor borra su material, salvo el colgado de una oferta de academia.';


-- ── 4b · Portadas (bucket product-images) de las ofertas de academia ────────
-- `product_images_update_own` y `_delete_own` (`20260723120000:62-76`) solo
-- miraban la carpeta `<uid>/`. Una oferta de academia creada antes del L1/L2
-- tiene la portada en la carpeta de su TUTOR: él podía pisarla o borrarla y
-- cambiarle la portada a la oferta de su academia. Ahora nadie actualiza ni
-- borra un objeto que sea el `image_path` de una oferta de academia (el owner
-- tampoco: la pantalla sube con nombre único y la vieja se queda, como hace
-- hoy el formulario del tutor). El insert no cambia: subir a la propia carpeta
-- con un nombre nuevo no toca la portada de nadie.
create or replace function public.oferta_academia_imagen(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.products p
     where p.image_path = p_name
       and p.academy_id is not null
  )
$$;

comment on function public.oferta_academia_imagen(text) is
  'L2 · RA-05 · true si la ruta del bucket product-images es la portada (image_path) de alguna oferta de academia. La usan product_images_update_own / _delete_own para que el tutor no pise ni borre la portada de una oferta de su academia que quedó en su carpeta. security definer: la RLS de products no deja ver ofertas privadas/draft de otros, y la política no debe depender de eso.';

revoke execute on function public.oferta_academia_imagen(text) from public, anon;
grant  execute on function public.oferta_academia_imagen(text) to authenticated;

drop policy if exists "product_images_update_own" on storage.objects;
create policy "product_images_update_own"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'product-images'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and not public.oferta_academia_imagen(name)
  )
  with check (
    bucket_id = 'product-images'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and not public.oferta_academia_imagen(name)
  );

drop policy if exists "product_images_delete_own" on storage.objects;
create policy "product_images_delete_own"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'product-images'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and not public.oferta_academia_imagen(name)
  );

comment on policy "product_images_update_own" on storage.objects is
  'DD-01 · RA-05 (L2) · cada uno pisa lo de su carpeta, salvo la portada viva de una oferta de academia (oferta_academia_imagen).';
comment on policy "product_images_delete_own" on storage.objects is
  'DD-01 · RA-05 (L2) · cada uno borra lo de su carpeta, salvo la portada viva de una oferta de academia (oferta_academia_imagen).';

-- ── 5 · Chat (RA-19): solo lectura, sin marcar leído ────────────────────────
create or replace function public.academia_conversaciones(p_academy uuid)
returns table (
  id uuid, kind text, tutor_id uuid, tutor_name text, student_id uuid,
  student_name text, group_product_id uuid, group_title text,
  last_message_at timestamptz, mensajes bigint, ultimo_mensaje text,
  blocked_at timestamptz, created_at timestamptz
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
  select c.id, c.kind, c.tutor_id,
         coalesce(nullif(btrim(tp.display_name), ''), pt.full_name),
         c.student_id, ps.full_name,
         c.group_product_id, gp.title,
         c.last_message_at,
         (select count(*) from public.messages m where m.conversation_id = c.id),
         (select left(m.body, 160) from public.messages m
           where m.conversation_id = c.id
           order by m.created_at desc limit 1),
         c.blocked_at, c.created_at
    from public.conversations c
    join public.tutor_profiles tp on tp.profile_id = c.tutor_id
                                 and tp.academy_id = p_academy
    left join public.profiles pt on pt.id = c.tutor_id
    left join public.profiles ps on ps.id = c.student_id
    left join public.products gp on gp.id = c.group_product_id
   order by coalesce(c.last_message_at, c.created_at) desc
   limit 500;
end;
$$;

comment on function public.academia_conversaciones(uuid) is
  'L2 · RA-19 · los hilos de chat de los tutores de la academia (tutor_profiles.academy_id, también los dados de baja) en los que el tutor es conversations.tutor_id, del más reciente al más viejo, máx. 500. Los hilos donde ese tutor es el ALUMNO (student_id) quedan fuera a propósito, por privacidad: son su vida de cliente, no su trabajo para la academia. Solo lectura: no toca conversation_reads.';

create or replace function public.academia_mensajes(p_academy uuid, p_conversation uuid)
returns table (
  id uuid, sender_id uuid, sender_name text, del_tutor boolean, body text,
  created_at timestamptz, attachment_name text, attachment_size bigint,
  booking_id uuid, proposal_id uuid
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_tutor uuid;
begin
  perform public.academia_puerta(p_academy);

  select c.tutor_id into v_tutor
    from public.conversations c
    join public.tutor_profiles tp on tp.profile_id = c.tutor_id
                                 and tp.academy_id = p_academy
   where c.id = p_conversation;
  if v_tutor is null then
    -- Mismo mensaje para «no existe» y «no es de un tutor tuyo».
    raise exception 'no tienes acceso a esta conversación' using errcode = '42501';
  end if;

  -- Los 500 ÚLTIMOS, devueltos en orden de lectura.
  return query
  select x.id, x.sender_id, x.sender_name, x.del_tutor, x.body, x.created_at,
         x.attachment_name, x.attachment_size, x.booking_id, x.proposal_id
    from (
      select m.id, m.sender_id,
             case when m.sender_id = v_tutor
                  then coalesce(nullif(btrim(tp.display_name), ''), p.full_name)
                  else p.full_name end as sender_name,
             m.sender_id = v_tutor as del_tutor,
             m.body, m.created_at, m.attachment_name,
             m.attachment_size::bigint as attachment_size,
             m.booking_id, m.proposal_id
        from public.messages m
        left join public.profiles p on p.id = m.sender_id
        left join public.tutor_profiles tp on tp.profile_id = m.sender_id
       where m.conversation_id = p_conversation
       order by m.created_at desc
       limit 500
    ) x
   order by x.created_at;
end;
$$;

comment on function public.academia_mensajes(uuid, uuid) is
  'L2 · RA-19 · los últimos 500 mensajes de UN hilo de un tutor de la academia, en orden de lectura. 42501 si el hilo no es de un tutor suyo. Solo lectura: no marca leído (no toca conversation_reads ni llama a mark_conversation_read). Sin attachment_path: el bucket es privado.';


-- ── Grants ──────────────────────────────────────────────────────────────────
revoke execute on function public.academia_guardar_oferta(uuid, jsonb, uuid) from public, anon;
revoke execute on function public.academia_estado_oferta(uuid, uuid, text)  from public, anon;
revoke execute on function public.academia_oferta(uuid, uuid)               from public, anon;
revoke execute on function public.academia_conversaciones(uuid)             from public, anon;
revoke execute on function public.academia_mensajes(uuid, uuid)             from public, anon;

grant execute on function public.academia_guardar_oferta(uuid, jsonb, uuid) to authenticated;
grant execute on function public.academia_estado_oferta(uuid, uuid, text)  to authenticated;
grant execute on function public.academia_oferta(uuid, uuid)               to authenticated;
grant execute on function public.academia_conversaciones(uuid)             to authenticated;
grant execute on function public.academia_mensajes(uuid, uuid)            to authenticated;
