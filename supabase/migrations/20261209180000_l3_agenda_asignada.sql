-- ============================================================================
-- Enséñame Ya — L3 · A3b · Agenda asignada (RA-24, RA-25, NTF-49, NTF-50)
--
-- ── POR QUÉ ────────────────────────────────────────────────────────────────
-- `docs/REQUERIMIENTOS.md` §5 «Ajustes de cada oferta y agenda asignada»: la
-- academia elige un alumno de su lista, una oferta «La asigna la academia», los
-- días, la hora y un rango de fechas, y nace UNA reserva tipo paquete con todas
-- las sesiones, obligatoria (`bookings.mandatory`). Plan:
-- `docs/PLAN-CIERRE-ACADEMIAS.md` §3 «Lote 3» y las decisiones por defecto del
-- §2: D-2 (reasignada de pago → el alumno cancela al 100 %, manda RA-16),
-- D-4 (precio × N; paquete solo si N = sus sesiones; tope 52) y D-8 (la
-- asignada gratuita no manda la confirmación estándar).
--
-- ── QUÉ VERSIÓN REEMPLAZA CADA FUNCIÓN (copiadas enteras, solo se añade «L3») ─
-- · create_booking_line ... 20261017110000:240 — DROP + CREATE (regla 12): gana
--   `p_asignada boolean default false`. Sus dos llamantes
--   (`create_booking` 20260827150000:484 y `create_order` :679, ambos vivos ahí)
--   la llaman con TRES argumentos posicionales y siguen resolviendo a esta por el
--   default. Nadie la llama desde src/ (no tiene grant a authenticated). El drop
--   se lleva los privilegios: se reponen abajo igual que estaban.
-- · confirm_payment ....... 20260912110000:1276 — misma firma. Una reserva
--   mandatory pasa a `confirmed` aunque la oferta no auto-acepte: la academia ya
--   decidió, no hay tutor que acepte.
-- · notify_booking ........ 20261124120000 — misma firma (trigger). D-8.
-- · notify_payment ........ 20261017160000:777 — misma firma (trigger). D-8.
-- · proponer_reagenda ..... 20261209170200 (L2) — misma firma. Pendiente del L2.
-- · get_available_slots NO se toca: `huecos_del_tutor` es su copia íntegra con
--   el tutor como argumento. ⚠️ Si se cambia una, se cambia la otra.
-- · responder_reagenda, politica_de_baja, cancel_booking y expire_stale_bookings
--   NO se tocan: RA-24 y la excepción D-2 ya están en politica_de_baja y
--   proponer_reagenda (L2), y expire_stale_bookings ya excluye mandatory desde
--   20261209160300.
--
-- ── EL DINERO DE LAS RESERVAS DE SIEMPRE NO CAMBIA ─────────────────────────
-- Todo lo nuevo de create_booking_line cuelga de `p_asignada` (false para todo
-- llamante existente) o de `assignment_mode = 'assigned'` (exige academy_id, no
-- existe en ninguna oferta independiente). confirm_payment, notify_booking y
-- notify_payment solo cambian con `bookings.mandatory`, que solo pone esta
-- migración. proponer_reagenda solo cambia en reservas REASIGNADAS (las
-- independientes nunca lo son). Lo prueba
-- `scripts/qa/academias-l3-dinero-invariante.sql`, que se corre ANTES y DESPUÉS
-- y tiene que dar idéntico.
--
-- ── CÓMO CONVIVEN RA-24 Y D-2 (punto 4 del encargo) ────────────────────────
-- · politica_de_baja (L2): el alumno de una mandatory recibe «Esta clase es
--   obligatoria; habla con {academia}»… SALVO que la reserva esté reasignada,
--   sea de pago y no haya empezado su primera sesión pendiente: entonces 100 %
--   (RA-16 manda, D-2/D-3). cancel_booking decide con ella, así que hereda las
--   dos cosas. Una asignada GRATIS reasignada sigue sin poder cancelarse.
-- · proponer_reagenda: el alumno de una mandatory no propone NUNCA (D-2 habla de
--   cancelar, no de reagendar).
-- · responder_reagenda: el alumno SÍ puede aceptar o rechazar lo que le proponga
--   el tutor o la academia: la iniciativa no es suya. No se toca.
-- · Una mandatory SIN PAGAR no caduca (expire_stale_bookings) y el alumno no la
--   cancela: solo sale si paga o si la academia la cancela.
--
-- ── LO QUE HAY QUE SABER ───────────────────────────────────────────────────
-- · La HORA de la asignación es de pared en la zona del TUTOR de la oferta
--   (`profiles.timezone`, la misma en que academia_guardar_horario escribe su
--   agenda y get_available_slots la lee), salvo `zona` explícita en p_datos.
--   Cada fecha se resuelve por separado con `at time zone`: la clase de las 16:00
--   sigue a las 16:00 de pared aunque cambie el horario de verano.
-- · «Fuera de la agenda» es CONTENCIÓN, no rejilla: la sesión entera cabe en una
--   franja activa del tutor (o en una excepción `open`) del mismo día de pared,
--   respetando los bloques de la oferta si los tiene. La rejilla de huecos
--   (start_time_increment_min) es para que el ALUMNO elija; la academia pone la
--   hora que quiere dentro de la agenda que ella misma escribió.
-- · Conflictos que se informan, con su motivo: `pasada`, `dia_libre` (excepción
--   block), `fuera_de_agenda`, `choque_tutor` (sesión viva del tutor, como tutor
--   o como alumno, o una fecha grupal suya — el mismo criterio que
--   get_available_slots) y `choque_alumno` (el alumno ya tiene otra clase).
--   Con alguno, NO se crea nada. La carrera entre la comprobación y el INSERT la
--   corta la exclusión `sessions_sin_solape_por_tutor` (20260831180000).
-- · `simular: true` en p_datos devuelve las fechas y los conflictos sin crear.
-- · Gratis → el camino gratuito de siempre: `confirm_credit_booking` (rama
--   gross_amount = 0 → confirm_payment). De pago → `pending_payment` que no
--   caduca; paga desde «Mis reservas» con el checkout normal (el webhook llama a
--   confirm_payment, que ahora la confirma sin pasar por el tutor).
--   Y si ese cobro FALLA o caduca, confirm_payment ya no la cancela: el pago
--   sigue 'pending' y la reserva en pending_payment (RA-25).
-- · D-8: el plan dice «NTF-09», pero en este repo NTF-09 es la CANCELACIÓN; la
--   confirmación estándar es NTF-05 (+ el recibo NTF-04, que en una gratuita es
--   de 0). En una asignada gratuita se suprimen NTF-05 y NTF-04 del alumno; el
--   tutor sí recibe NTF-07 («clase nueva confirmada»). Y cuando la academia
--   cancela la asignación entera, el alumno recibe NTF-50 en lugar de NTF-09
--   (y en lugar de NTF-15 si no estaba pagada): GUC `ey.asignacion_cancelada`.
-- · Editar: `mover` cambia la hora de sesiones FUTURAS (mismos conflictos que al
--   asignar, sin contar las que se mueven); `cancelar` quita sesiones futuras.
--   Si se cancelan TODAS y no hay ninguna dada, es la cancelación entera:
--   `cancel_booking` con el owner como parte tutor (L2, 100 %, reembolso por
--   reembolsar_con_credito). Cancelar SUELTAS solo en una asignación gratuita:
--   en una de pago eso pide un reembolso parcial que hoy no existe y no se
--   inventa aquí (pendiente para Emilio).
-- · Asistencia: `sessions.status` — completed = se dio (alguien entró a la
--   sala y close_expired_sessions la cerró), no_show = ausencia. ⚠️ El sistema
--   no distingue QUIÉN entró: una sesión a la que solo entró el tutor cuenta
--   como completada.
-- · NTF-49 (`academy_schedule_assigned`) y NTF-50 (`academy_schedule_changed`)
--   se encolan al ALUMNO. ⚠️ Las plantillas tienen que existir en
--   `src/lib/email-templates.ts` y `src/lib/notifications.ts` antes de que el
--   job las recoja (si no, esperan 24 h y fallan, `notifications-send` B12).
-- · Regla 11: ninguna función de cron se reescribe, pero notify_booking y
--   notify_payment son TRIGGERS que disparan dentro de close_expired_sessions y
--   expire_stale_bookings. Tras aplicar, mirar sus corridas agregando por
--   jobname y status.
-- · Regla 10: no hay FK ni tabla nueva. Regla 9: ninguna función nueva la llama
--   un job; confirm_payment (webhook, service_role) conserva sus grants.
-- ============================================================================


-- ── 1 · create_booking_line con la marca de asignada (drop + create) ───────
drop function if exists public.create_booking_line(uuid, uuid, timestamptz[]);

CREATE FUNCTION public.create_booking_line(p_student uuid, p_product_id uuid, p_slots timestamp with time zone[], p_asignada boolean DEFAULT false)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_prod     record;
  v_required int;
  v_total    bigint;
  v_split    numeric(5,2);          -- US-1103: lo resuelve el tier del tutor (RN-06)
  v_net      bigint;
  v_fee      bigint;
  v_payee    char(2);               -- dónde COBRA el tutor → decide el payout
  v_payer    char(2);               -- D-1 · desde dónde PAGA el alumno → decide el cobro
  v_provider text;
  v_avail    int;
  v_booking  uuid;
  v_slot     timestamptz;
  v_seq      int := 0;
  v_clases   record;                -- G · fechas de la clase grupal
  v_inicio   timestamptz;
  v_ac       record;                -- A · la academia de la oferta
  v_ocupados int;
begin
  select p.id, p.tutor_id, p.pricing_model, p.price_amount, p.currency,
         p.session_duration_min, p.package_num_sessions, p.capacity,
         p.academy_id, p.visibility, p.assignment_mode   -- L3 · RA-24
    into v_prod
  from public.products p
  join public.tutor_profiles tp on tp.profile_id = p.tutor_id and tp.approval_status = 'approved'
  where p.id = p_product_id and p.status = 'active';
  if v_prod.id is null then
    raise exception 'producto no reservable' using errcode = 'check_violation';
  end if;

  -- M11 · el tutor no se inscribe en su propia clase grupal: ocupaba un cupo y
  -- se pagaba a sí mismo con la comisión de por medio (`comprar_regalo` ya lo
  -- frenaba). Solo grupal: en 1:1 la ficha no tiene aún su aviso de «es tuya».
  if v_prod.pricing_model = 'group' and v_prod.tutor_id = p_student then
    raise exception 'no puedes inscribirte en tu propia clase' using errcode = 'check_violation';
  end if;

  -- ── A · OFERTA DE ACADEMIA (REQUERIMIENTOS §3.2) ──────────────────────────
  if v_prod.academy_id is not null then
    select a.id, a.name, a.status, a.commission_pct, a.payout_country
      into v_ac
      from public.academies a where a.id = v_prod.academy_id;
    -- RA-20: suspendida (o aún en borrador) no admite reservas nuevas.
    if v_ac.status is distinct from 'active' then
      raise exception 'esta academia no admite reservas ahora mismo' using errcode = 'check_violation';
    end if;
    -- RA-07: la privada solo para su lista activa. Con p_student y no con
    -- auth.uid(): la asignación de la academia (A3b) reserva por el alumno.
    if v_prod.visibility = 'private' and not exists (
      select 1 from public.academy_members m
       where m.academy_id = v_ac.id and m.role = 'student'
         and m.status = 'active' and m.profile_id = p_student
    ) then
      raise exception 'Esta clase es solo para alumnos de %', v_ac.name using errcode = 'check_violation';
    end if;
    -- RA-22: sin comisión pactada, solo gratis.
    if v_prod.price_amount > 0 and v_ac.commission_pct is null then
      raise exception 'esta oferta todavía no se puede pagar: % no tiene acuerdo de comisión', v_ac.name
        using errcode = 'check_violation';
    end if;
    -- RG-21: grupales de academia, no hasta la Fase I.
    if v_prod.pricing_model = 'group' then
      raise exception 'las clases grupales de academia todavía no están disponibles' using errcode = 'check_violation';
    end if;
  end if;

  -- ── L3 · AGENDA ASIGNADA (RA-24/25) ───────────────────────────────────────
  -- La marca solo la pone academia_asignar_horario (esta función no tiene
  -- grant a authenticated: nadie la llama desde el navegador). Exige la lista
  -- ACTIVA aunque la oferta sea pública. Y al revés: una oferta «La asigna la
  -- academia» no se reserva por el camino del alumno (create_booking /
  -- create_order llaman sin la marca).
  if p_asignada then
    if v_prod.academy_id is null or v_prod.assignment_mode is distinct from 'assigned' then
      raise exception 'esta oferta no es de agenda asignada' using errcode = 'check_violation';
    end if;
    if not exists (
      select 1 from public.academy_members m
       where m.academy_id = v_ac.id and m.role = 'student'
         and m.status = 'active' and m.profile_id = p_student
    ) then
      raise exception 'ese alumno no está activo en la lista de %', v_ac.name using errcode = 'check_violation';
    end if;
  elsif v_prod.assignment_mode = 'assigned' then
    raise exception 'Esta clase la asigna %: no se reserva', coalesce(v_ac.name, 'la academia')
      using errcode = 'check_violation';
  end if;

  -- US-1103 (RN-06): el split lo define el tier del tutor. Sin tier asignado
  -- cae al default; si tampoco hay default se PARA en vez de inventar un número
  -- — es dinero, no un valor cosmético.
  select tt.split_pct into v_split
    from public.tutor_profiles tp
    join public.tutor_tiers tt on tt.id = tp.tier_id
   where tp.profile_id = v_prod.tutor_id;

  if v_split is null then
    select split_pct into v_split from public.tutor_tiers where is_default;
  end if;

  if v_split is null then
    raise exception 'el tutor no tiene tier asignado y no hay tier por defecto'
      using errcode = 'check_violation';
  end if;

  -- A · RA-09/13: en una academia el reparto es SU comisión, no el nivel del
  -- tutor. Sin comisión solo llegan aquí ofertas gratuitas (RA-22, arriba):
  -- 100 es un marcador inocuo, con importe 0 no se reparte nada.
  if v_prod.academy_id is not null then
    v_split := coalesce(v_ac.commission_pct, 100);
  end if;

  if v_prod.pricing_model = 'group' then
    -- ── G · CLASE GRUPAL (RG-06/RG-08) ────────────────────────────────────
    -- 🔒 Bloquea la fila del PRODUCTO: es lo que serializa la carrera por el
    -- último cupo. La transacción que llegue segunda espera aquí, y el conteo
    -- de abajo —sentencia nueva, snapshot nuevo en READ COMMITTED— ya ve la
    -- reserva de la primera. Solo en grupales: una 1:1 no compite por cupo.
    perform 1 from public.products where id = v_prod.id for update;

    -- B2 · el corte es la primera fecha NO CANCELADA, se haya dado o no. Con
    -- `status = 'scheduled'` un ciclo volvía a abrirse en cuanto el cron cerraba
    -- su fecha 1, y cobraba entero por las que quedaban. Es la misma regla que
    -- `comprar_regalo` y que `products.inscripcion_cierra_at` (el catálogo).
    select count(*) into v_required
      from public.group_classes g
     where g.product_id = v_prod.id and g.status = 'scheduled';
    v_inicio := public.cierre_de_inscripcion(v_prod.id);
    if v_required = 0 then
      raise exception 'producto no reservable' using errcode = 'check_violation';
    end if;
    if v_inicio <= now() then
      raise exception 'la inscripción a esta clase ya cerró' using errcode = 'check_violation';
    end if;

    -- Las fechas NO se eligen: son las de la clase. El cliente las manda
    -- igual —`create_order` exige horarios en cada línea y con ellos suelta
    -- los holds del mismo alumno que se pisen— y aquí se exige que coincidan
    -- con las publicadas. Si el tutor reagendó mientras el alumno pagaba, se
    -- para en vez de inscribirlo a una hora que no vio.
    if array(select s from unnest(p_slots) s order by s)
       is distinct from
       array(select g.start_at from public.group_classes g
              where g.product_id = v_prod.id and g.status = 'scheduled'
              order by g.start_at) then
      raise exception 'las fechas de esta clase cambiaron, vuelve a cargarla' using errcode = 'check_violation';
    end if;

    -- Un cupo por alumno: sin esto dos pestañas le venden dos.
    if exists (
      select 1 from public.bookings b
       where b.product_id = v_prod.id and b.student_id = p_student
         and b.status in ('pending_payment', 'pending_acceptance', 'confirmed', 'in_progress')
    ) then
      raise exception 'ya estás inscrito en esta clase' using errcode = 'check_violation';
    end if;

    -- El cupo lo ocupan las reservas VIVAS, holds de pago incluidos (RG-08):
    -- al caducar un hold su reserva sale de esta lista y el cupo vuelve solo.
    -- ⚠️ El texto no puede contener «acaba de ser tomado» ni «ya no está
    -- disponible»: `esCarreraDeHorario` (lib/checkout/hold.ts:260) lo leería
    -- como carrera de horario y el checkout ofrecería elegir otro.
    select count(*) into v_ocupados
      from public.bookings b
     where b.product_id = v_prod.id
       and b.status in ('pending_payment', 'pending_acceptance', 'confirmed', 'in_progress');
    if v_ocupados >= v_prod.capacity then
      raise exception 'esta clase ya no tiene cupos' using errcode = 'check_violation';
    end if;
  else

  if p_asignada then
    -- L3 · D-4: N son las fechas que calculó academia_asignar_horario. Tope de
    -- 52; un paquete solo si N es justo su número de sesiones.
    v_required := coalesce(array_length(p_slots, 1), 0);
    if v_required = 0 then
      raise exception 'una asignación necesita al menos una fecha' using errcode = 'check_violation';
    end if;
    if v_required > 52 then
      raise exception 'una asignación tiene como mucho 52 sesiones (salen %)', v_required
        using errcode = 'check_violation';
    end if;
    if v_prod.pricing_model = 'per_package'
       and v_required <> coalesce(v_prod.package_num_sessions, 1) then
      raise exception 'este paquete es de % sesiones y la asignación da %',
        coalesce(v_prod.package_num_sessions, 1), v_required using errcode = 'check_violation';
    end if;
  else
  v_required := case when v_prod.pricing_model = 'per_package'
                     then coalesce(v_prod.package_num_sessions, 1) else 1 end;
  if coalesce(array_length(p_slots, 1), 0) <> v_required then
    raise exception 'debes elegir % horario(s)', v_required using errcode = 'check_violation';
  end if;
  end if;  -- L3 · fin del «if p_asignada»

  -- Cada slot pedido debe seguir disponible (reglas − excepciones − ocupados, S-41).
  --
  -- ⚠️ DENTRO DE UN PEDIDO, ESTA COMPROBACIÓN VE LAS LÍNEAS ANTERIORES. Las N
  -- reservas se crean en la misma transacción, así que al llegar a la línea 2
  -- las `sessions` de la línea 1 ya existen y `get_available_slots` las
  -- descuenta. Es lo correcto —un tutor no da dos clases a la vez— y es lo que
  -- hace que un carrito con dos mentorías del mismo tutor a la misma hora se
  -- caiga aquí en vez de venderse.
  --
  -- ⚠️ LO QUE NO VE, y por eso existe la constraint de exclusión: los slots de
  -- ESTA MISMA llamada. Se validan todos en esta sentencia y se insertan
  -- después, así que un paquete con dos horarios que se pisan entre sí pasa por
  -- aquí sin enterarse. El motor lo corta abajo, en el INSERT.
  -- L3 · la asignada NO pasa por aquí: get_available_slots mira 30 días y la
  -- rejilla de huecos, y una asignación dura hasta 52 semanas a una hora que
  -- elige la academia. Su agenda la valida asignacion_conflictos ANTES de
  -- llamar (dentro de una franja, sin día libre, sin choque) y la carrera la
  -- corta la exclusión de sessions en el INSERT.
  if not p_asignada then
  select count(*) into v_avail
  from unnest(p_slots) as s(slot)
  where exists (
    select 1 from public.get_available_slots(p_product_id, current_date, current_date + 30) g
    where g.slot_start = s.slot
  );
  if v_avail <> v_required then
    raise exception 'algún horario ya no está disponible' using errcode = 'check_violation';
  end if;
  end if;  -- L3 · fin del «if not p_asignada»
  end if;  -- G · fin de la rama 1:1

  -- Montos (unidades menores) según modelo (RN-10).
  v_total := case
    when v_prod.pricing_model = 'per_hour'
      then round(v_prod.price_amount * v_prod.session_duration_min / 60.0)
    -- B2 · un ciclo al que el tutor le canceló fechas ANTES de que llegara este
    -- alumno cobra solo las que quedan (`precio_vigente_grupal`: el mismo tramo
    -- que `cancelar_fecha_grupal` devuelve a los ya inscritos, que divide por
    -- `bookings.num_sessions`, o sea por `v_required`).
    when v_prod.pricing_model = 'group'
      then public.precio_vigente_grupal(v_prod.id)
    else v_prod.price_amount   -- per_session (1), per_package (precio del paquete = total) o group (RG-02: el cupo, también en un ciclo)
  end;
  -- L3 · D-4: una asignación por sesión o por hora cobra la sesión × N; un
  -- paquete, su precio (N ya es el suyo, arriba).
  if p_asignada and v_prod.pricing_model in ('per_session', 'per_hour') then
    v_total := v_total * v_required;
  end if;
  v_net := round(v_total * v_split / 100.0);
  v_fee := v_total - v_net;

  -- El país de cobro sale de quien cobra, no de un literal. Puede venir null
  -- (tutor que aún no lo ha declarado) y eso NO es un error: es el caso que
  -- atiende la fila con `payee_country` null.
  --
  -- ⚠️ DESDE EL DICTADO, ESTE VALOR YA NO DECIDE POR DÓNDE SE COBRA. Sigue
  -- congelándose porque es la clave del PAYOUT, que no ha cambiado.
  select tp.payout_country into v_payee
    from public.tutor_profiles tp
   where tp.profile_id = v_prod.tutor_id;

  -- A · RA-09: el dinero de la academia lo cobra la academia, en su país.
  if v_prod.academy_id is not null then
    v_payee := v_ac.payout_country;
  end if;

  -- 🔑 D-1 · DE DÓNDE PAGA EL ALUMNO. La misma deducción que ya usa el trigger
  -- de `profiles` para el país del tutor: la zona horaria de su perfil contra
  -- el mapa de la tzdb. Null cuando su zona es 'UTC' (el default, o sea
  -- ausencia de dato) o cuando no está en el mapa — y null NO lo deja sin
  -- comprar: `ruta_de_pago(null)` da {stripe}, que es la fila por defecto de
  -- los que no declaran nada.
  select public.pais_de_cobro_por_zona(pr.timezone) into v_payer
    from public.profiles pr
   where pr.id = p_student;

  -- 🔑 D-1 · EL COBRO SE RUTEA POR EL PAGADOR. Este es el cambio del dictado, y
  -- es UNA línea: `ruta_de_pago(v_payer)` donde antes decía `(v_payee)`.
  --
  -- ⚠️ `charge_providers[1]`, o sea el PRIMER candidato, y no la lista entera.
  -- Lo que se congela en `payments.provider` significa QUIÉN COBRÓ, y aquí
  -- todavía no ha cobrado nadie: el cobro se abre después, en el Route Handler,
  -- que es el único que puede caerse al segundo de la lista.
  --
  -- Se congela el primero porque es el que va a cobrar en el caso normal, y
  -- quien abra el cobro ACTUALIZA esta columna (`set_charge_provider`) si acaba
  -- cobrando otro. La alternativa —dejarla null hasta el cobro— rompería todo
  -- lo que hoy da por hecho que una reserva nace con proveedor, incluido el
  -- propio checkout.
  select (public.ruta_de_pago(v_payer)).charge_providers[1] into v_provider;
  if v_provider is null then
    raise exception 'sin ruta de pago disponible para el destino' using errcode = 'check_violation';
  end if;

  insert into public.bookings (
    student_id, product_id, tutor_id, status, pricing_model, num_sessions,
    session_duration_min, currency, subtotal_amount, total_amount, tier_split_pct,
    payee_country, payer_country, academy_id, mandatory
  ) values (
    p_student, v_prod.id, v_prod.tutor_id, 'pending_payment', v_prod.pricing_model, v_required,
    v_prod.session_duration_min, v_prod.currency, v_total, v_total, v_split,
    v_payee, v_payer, v_prod.academy_id,  -- A · RA-09, congelado
    p_asignada                            -- L3 · RA-24/25
  ) returning id into v_booking;

  -- US-702: split congelado en el pago (server-side).
  insert into public.payments (
    booking_id, status, currency, gross_amount, platform_fee_amount, tutor_net_amount,
    tier_split_pct, payee_country, payer_country, provider
  ) values (
    v_booking, 'pending', v_prod.currency, v_total, v_fee, v_net, v_split,
    v_payee, v_payer, v_provider
  );

  -- Sessions = hold del slot (S-41). La constraint de exclusión cierra la
  -- carrera Y el solape dentro del propio paquete.
  if v_prod.pricing_model = 'group' then
    -- G · una sesión por fecha, atada a su group_class. El candado de solape
    -- no las mira (group_class_id no nulo): comparten hora a propósito.
    for v_clases in
      select g.id, g.sequence_no, g.start_at, g.end_at
        from public.group_classes g
       where g.product_id = v_prod.id and g.status = 'scheduled'
       order by g.start_at
    loop
      insert into public.sessions (booking_id, tutor_id, student_id, sequence_no, start_at, end_at, status, group_class_id)
      values (v_booking, v_prod.tutor_id, p_student, v_clases.sequence_no, v_clases.start_at,
              v_clases.end_at, 'scheduled', v_clases.id);
    end loop;
  else
  foreach v_slot in array p_slots loop
    v_seq := v_seq + 1;
    insert into public.sessions (booking_id, tutor_id, student_id, sequence_no, start_at, end_at, status)
    values (v_booking, v_prod.tutor_id, p_student, v_seq, v_slot,
            v_slot + make_interval(mins => v_prod.session_duration_min), 'scheduled');
  end loop;
  end if;

  return v_booking;
exception
  -- Los dos disfraces del mismo suceso. `exclusion_violation` (23P01) es el
  -- choque de agenda desde que existe `sessions_sin_solape_por_tutor`;
  -- `unique_violation` (23505) sigue vivo por el `booking_id` único de
  -- `payments`. Mismo mensaje en los dos: desde fuera son lo mismo, y el texto
  -- es el que reconoce `esCarreraDeHorario`.
  when exclusion_violation or unique_violation then
    raise exception 'ese horario acaba de ser tomado' using errcode = 'check_violation';
end;
$function$;

comment on function public.create_booking_line(uuid, uuid, timestamptz[], boolean) is
  'Crea UNA reserva (bookings + payments + sessions) con el snapshot financiero congelado (regla de oro 2). La llaman create_booking y create_order (sin la marca) y —L3— academia_asignar_horario con p_asignada = true: alumno de la lista ACTIVA, oferta assignment_mode = assigned, N fechas (tope 52; paquete solo si N = package_num_sessions), precio D-4 (sesión u hora × N; paquete, su precio), sin get_available_slots (la agenda la valida asignacion_conflictos) y bookings.mandatory = true. Una oferta assigned no se reserva sin la marca. Sin grant a authenticated.';

revoke execute on function public.create_booking_line(uuid, uuid, timestamptz[], boolean) from public;
revoke execute on function public.create_booking_line(uuid, uuid, timestamptz[], boolean) from anon;
revoke execute on function public.create_booking_line(uuid, uuid, timestamptz[], boolean) from authenticated;
grant  execute on function public.create_booking_line(uuid, uuid, timestamptz[], boolean) to service_role;


-- ── 2 · confirm_payment: la mandatory no espera al tutor ───────────────────
-- Cuerpo íntegro de 20260912110000:1276; lo nuevo va marcado «L3».
create or replace function public.confirm_payment(
  p_booking_id     uuid,
  p_success        boolean default true,
  p_event_id       text    default null,
  p_amount_charged bigint  default null
)
returns text
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_pay        record;
  v_new        public.booking_status;
  v_auto       boolean;
  v_esperado   bigint;
begin
  if not exists (select 1 from public.bookings b where b.id = p_booking_id) then
    raise exception 'reserva no encontrada' using errcode = 'no_data_found';
  end if;

  -- US-703: dedup por event-id (procesar cada evento una sola vez).
  if p_event_id is not null then
    insert into public.payment_webhook_events (event_id, booking_id)
    values (p_event_id, p_booking_id)
    on conflict (event_id, booking_id) do nothing;
    if not found then
      select status into v_new from public.bookings where id = p_booking_id;
      return v_new::text;  -- evento ya procesado → no-op
    end if;
  end if;

  select p.id, p.status, p.gross_amount, coalesce(p.credit_amount, 0) as credit_amount,
         p.checkout_amount
    into v_pay
  from public.payments p
  where p.booking_id = p_booking_id;

  -- Idempotencia por estado: un pago ya RESUELTO no se reprocesa. 'failed' es
  -- tan definitivo como 'paid' (X-02) — significa que el horario ya se liberó,
  -- y acreditarlo ahora cobraría por una clase que no existe.
  if v_pay.status in ('paid', 'refunded', 'partially_refunded', 'failed') then
    select status into v_new from public.bookings where id = p_booking_id;
    return v_new::text;
  end if;

  if p_success then
    -- 🔴 LA CONCILIACIÓN. Ver la cabecera de este bloque.
    v_esperado := v_pay.gross_amount - v_pay.credit_amount;

    if p_amount_charged is not null and p_amount_charged <> v_esperado then
      raise exception
        'el cobro de la reserva % dice % y lo debido es % (bruto % menos % de crédito)',
        p_booking_id, p_amount_charged, v_esperado, v_pay.gross_amount, v_pay.credit_amount
        using errcode = 'check_violation',
              hint = 'El crédito cambió después de abrir el cobro: no se marca paid.';
    end if;

    if v_pay.checkout_amount is not null and v_pay.checkout_amount <> v_esperado then
      raise exception
        'el cobro de la reserva % se abrió por % y ahora lo debido es %',
        p_booking_id, v_pay.checkout_amount, v_esperado
        using errcode = 'check_violation',
              hint = 'Marcador de marcar_cobro_abierto contra payments.credit_amount: alguien movió el crédito con el cobro ya abierto.';
    end if;

    update public.payments set status = 'paid', paid_at = now() where booking_id = p_booking_id;

    -- M-02 · ¿esta MENTORÍA acepta sola? (antes: ¿este tutor?)
    --
    -- Subconsulta envuelta en `coalesce` y no `select … into` a secas: si el
    -- join no devolviera fila, `into` dejaría la variable en null y el `case`
    -- de abajo se iría por la rama del else igualmente, pero por accidente.
    -- Así el respaldo es EXPLÍCITO y es el conservador: sin producto legible,
    -- la reserva espera a que un humano la acepte.
    select coalesce(
             -- L3 · RA-24/25: la asignada por la academia no espera al tutor.
             (select p.auto_accept_bookings or b.mandatory
                from public.bookings b
                join public.products p on p.id = b.product_id
               where b.id = p_booking_id),
             false)
      into v_auto;

    update public.bookings
      set status = case when v_auto then 'confirmed' else 'pending_acceptance' end::public.booking_status
      where id = p_booking_id and status = 'pending_payment'
      returning status into v_new;
  elsif coalesce((select b.mandatory from public.bookings b where b.id = p_booking_id), false) then
    -- L3 · RA-25: una ASIGNADA de pago no caduca, y un cobro que falla (tarjeta
    -- rechazada, checkout.session.expired, EXPIRED de dLocal) tampoco la tumba:
    -- sin esto, abrir el pago y no completarlo cancelaba hasta 52 sesiones sin
    -- avisar a la academia. El pago se queda 'pending' (no 'failed', que es
    -- terminal) y la reserva en pending_payment, con su crédito DENTRO: liberarlo
    -- dejaría el marcador de marcar_cobro_abierto desfasado y un reintento sobre
    -- el mismo checkout abortaría la conciliación con el dinero ya cobrado. El
    -- crédito vuelve si la academia cancela la asignación (cancel_booking →
    -- liberar_credito_de_pago). El próximo checkout vuelve a sellar el marcador.
    select status into v_new from public.bookings where id = p_booking_id;
  else
    update public.payments set status = 'failed', failed_at = now() where booking_id = p_booking_id;

    -- 🔴 LA TERCERA PUERTA POR LA QUE SE PERDÍA UN CRÉDITO. La tarjeta se
    -- rechaza en un cobro mixto de 180 con 45 de crédito y, hasta hoy, esos 45
    -- se quedaban `consumed` sin que nada los devolviera. El orden es el de
    -- siempre: `payments` (ya bloqueado por el update de arriba) y luego
    -- `credits`.
    perform public.liberar_credito_de_pago(v_pay.id);

    update public.bookings set status = 'cancelled', cancelled_at = now()
      where id = p_booking_id
      returning status into v_new;
    update public.sessions set status = 'cancelled', cancelled_at = now()
      where booking_id = p_booking_id and status = 'scheduled';
  end if;

  return v_new::text;
end;
$fn$;

comment on function public.confirm_payment(uuid, boolean, text, bigint) is
  'Confirma (o tumba) el cobro de UNA reserva. Desde los créditos hace dos cosas más: concilia lo cobrado contra gross_amount - credit_amount antes de marcar paid —con el importe que le pase el webhook y con el marcador de marcar_cobro_abierto— y, cuando el pago falla, devuelve el crédito que lo financiaba. El cuarto argumento es nuevo y tiene default: los dos webhooks y confirm_order_payment siguen llamándola con tres. L3 (20261209180000): una reserva mandatory (asignada por la academia, RA-24/25) pasa a confirmed aunque la oferta no auto-acepte, y un cobro FALLIDO no la cancela: pago pending, reserva en pending_payment, crédito dentro (RA-25: no caduca).';


-- ── 3 · notify_booking: D-8 ─────────────────────────────────────────────────
-- Cuerpo íntegro de 20261124120000; lo nuevo va marcado «L3».
create or replace function public.notify_booking()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  -- Lote 6 · lo que los avisos grupales nombran (A3): solo se lee en grupales.
  v_clase  text;
  v_cupo   int;
  v_alumno text;
  v_monto  bigint;
  v_moneda text;
begin
  if new.status is distinct from old.status then
    if new.pricing_model = 'group' then
      select pr.title, pr.capacity into v_clase, v_cupo
        from public.products pr where pr.id = new.product_id;
      select public.mask_person_name(al.full_name) into v_alumno
        from public.profiles al where al.id = new.student_id;
    end if;

    -- La reserva está pagada y esperando al tutor: es AHORA cuando hay que
    -- avisarle, con las 24 h por delante y no ya gastadas.
    if new.status = 'pending_acceptance' then
      perform public.enqueue_notification(new.tutor_id, 'NTF-07', 'email', 'booking_new_tutor',
        jsonb_build_object('booking_id', new.id), 'NTF-07:booking:' || new.id);
      -- NTF-17b: y al alumno, que hasta hoy pagaba y no recibía nada hasta que
      -- el tutor contestara. El plazo de 24 h y el reembolso del 100 % de
      -- RN-38 solo son justos si se le cuentan al empezar, no al vencer.
      perform public.enqueue_notification(new.student_id, 'NTF-17b', 'email', 'booking_pending_student',
        jsonb_build_object('booking_id', new.id), 'NTF-17b:booking:' || new.id);

    elsif new.status = 'confirmed' and new.pricing_model = 'group' then
      -- G · RG-06/07: en una grupal nadie acepta. NTF-56 al alumno en lugar de
      -- NTF-05 («el tutor aceptó tu reserva») y NTF-51 al tutor en lugar de
      -- NTF-07 («tienes 24 h para aceptar»).
      -- Lote 6 · P14: NTF-56 ES el recibo de una grupal (notify_payment ya no
      -- manda NTF-04 para ellas), así que lleva lo cobrado: gross − crédito.
      select pm.gross_amount - coalesce(pm.credit_amount, 0), pm.currency
        into v_monto, v_moneda
        from public.payments pm where pm.booking_id = new.id;
      perform public.enqueue_notification(new.student_id, 'NTF-56', 'email', 'group_enrolled_student',
        jsonb_build_object('booking_id', new.id, 'product_id', new.product_id, 'para', 'alumno',
                           'clase', v_clase, 'amount', v_monto, 'currency', v_moneda),
        'NTF-56:booking:' || new.id);
      -- Lote 6 · A3: quién y en qué clase, con el nombre enmascarado («Elena G.»).
      perform public.enqueue_notification(new.tutor_id, 'NTF-51', 'email', 'group_enrolled_tutor',
        jsonb_build_object('booking_id', new.id, 'product_id', new.product_id, 'para', 'tutor',
                           'clase', v_clase, 'alumno', v_alumno),
        'NTF-51:booking:' || new.id);
      -- G4 · NTF-52: el cupo que acaba de confirmarse era el último.
      -- Lote 6 · M17: cuenta solo los PAGADOS. Con cupos_libres un hold abierto
      -- contaba como lleno y «tu clase se llenó» llegaba sin estarlo.
      -- Dos últimos cupos confirmados a la vez: en READ COMMITTED ninguno ve
      -- el otro y nadie avisaba. Se serializa por producto con un candado
      -- propio (un `for update` del producto invertiría el orden de
      -- cancelar_clase_grupal y daría deadlock); la sentencia siguiente toma
      -- un snapshot nuevo y ya ve la confirmación de la otra.
      perform pg_advisory_xact_lock(hashtext('ntf52:' || new.product_id::text));
      if public.inscritos_pagados(new.product_id) >= v_cupo then
        perform public.enqueue_notification(new.tutor_id, 'NTF-52', 'email', 'group_full_tutor',
          jsonb_build_object('booking_id', new.id, 'product_id', new.product_id, 'para', 'tutor',
                             'clase', v_clase),
          'NTF-52:product:' || new.product_id);
      end if;

    elsif new.status = 'confirmed' then
      -- L3 · D-8: en una asignada GRATUITA el alumno ya recibió NTF-49 («la
      -- academia te asignó un horario»): la confirmación estándar sería el
      -- segundo correo por lo mismo. La de pago sí la lleva: confirma el pago.
      if not (new.mandatory and new.total_amount = 0) then
      perform public.enqueue_notification(new.student_id, 'NTF-05', 'email', 'booking_confirmed_student',
        jsonb_build_object('booking_id', new.id), 'NTF-05:booking:' || new.id);
      end if;
      -- Para el tutor con auto-aceptar, que nunca pasa por `pending_acceptance`:
      -- «clase nueva confirmada», sin plazo ni «aceptar o rechazar»
      -- (20261124120000). Si ya pasó por ahí, la clave repetida lo descarta.
      perform public.enqueue_notification(new.tutor_id, 'NTF-07', 'email', 'booking_confirmed_tutor',
        jsonb_build_object('booking_id', new.id), 'NTF-07:booking:' || new.id);

    elsif new.status = 'cancelled' and new.pricing_model = 'group'
          and old.status <> 'pending_payment'
          and (select auth.uid()) = new.student_id then
      -- Lote 6 · A2: el alumno se dio de baja él mismo. La clase SIGUE: el
      -- genérico de 1:1 («el horario volvió a quedar libre») era falso. Al tutor,
      -- quién se fue y cuántos quedan; al alumno, su propia plantilla. Mismas
      -- claves que la rama genérica: nunca sale doble.
      perform public.enqueue_notification(new.tutor_id, 'NTF-09', 'email', 'group_left_tutor',
        jsonb_build_object('booking_id', new.id, 'product_id', new.product_id, 'para', 'tutor',
                           'clase', v_clase, 'alumno', v_alumno,
                           'inscritos', public.inscritos_pagados(new.product_id), 'cupo', v_cupo),
        'NTF-09:booking:' || new.id || ':tutor');
      perform public.enqueue_notification(new.student_id, 'NTF-09', 'email', 'group_left_student',
        jsonb_build_object('booking_id', new.id, 'product_id', new.product_id, 'para', 'alumno',
                           'clase', v_clase),
        'NTF-09:booking:' || new.id || ':student');

    elsif new.status = 'cancelled' and new.pricing_model = 'group'
          and old.status <> 'pending_payment'
          and (select auth.uid()) is distinct from new.student_id then
      -- G4 · el cupo lo canceló otro: el tutor (o el admin) al cancelar la
      -- clase o al sacarlo, o el cron del mínimo. Un aviso propio en vez de
      -- NTF-09, y al tutor nada por cupo: él lo hizo, o recibe NTF-53 una vez.
      if new.cancel_reason = 'No se alcanzó el cupo mínimo de la clase' then
        perform public.enqueue_notification(new.student_id, 'NTF-53', 'email', 'group_min_cancelled',
          jsonb_build_object('booking_id', new.id, 'product_id', new.product_id, 'para', 'alumno',
                             'clase', v_clase),
          'NTF-53:product:' || new.product_id || ':' || new.student_id);
        -- Misma clave que encola cancelar_clase_grupal (M20): uno solo.
        perform public.enqueue_notification(new.tutor_id, 'NTF-53', 'email', 'group_min_cancelled',
          jsonb_build_object('booking_id', new.id, 'product_id', new.product_id, 'para', 'tutor',
                             'clase', v_clase),
          'NTF-53:product:' || new.product_id || ':' || new.tutor_id);
      else
        -- Lote 6 · P39: `alcance` dice si cayó la CLASE entera (lo marca
        -- cancelar_clase_grupal con `ey.cancelando_clase`) o solo este cupo.
        perform public.enqueue_notification(new.student_id, 'NTF-55', 'email', 'group_cancelled',
          jsonb_build_object('booking_id', new.id, 'product_id', new.product_id, 'para', 'alumno',
                             'motivo', new.cancel_reason, 'clase', v_clase,
                             'alcance', case when current_setting('ey.cancelando_clase', true)
                                                  = new.product_id::text
                                             then 'clase' else 'cupo' end),
          'NTF-55:product:' || new.product_id || ':' || new.student_id);
      end if;

    elsif new.status = 'cancelled' and new.pricing_model = 'group'
          and old.status = 'pending_payment' then
      -- Lote 10 · un checkout ABANDONADO de una grupal (el apartado caduca o
      -- se suelta): no hubo inscripción, así que no hay baja que avisar. Al
      -- alumno ya le llega NTF-15 (pago caducado); al tutor, el genérico de
      -- 1:1 le decía «el horario volvió a quedar libre» por alguien que nunca
      -- estuvo en su clase.
      null;

    elsif new.status = 'cancelled' then
      -- EY-218: misma plantilla para los dos; `para` dice a quién se le habla
      -- (al tutor no se le promete un reembolso ni se le manda a SCR-AL03).
      -- L3 · la academia canceló la asignación entera: al alumno ya le llega
      -- NTF-50 (academia_editar_asignacion marca la reserva con el GUC).
      if not (new.mandatory
              and current_setting('ey.asignacion_cancelada', true) = new.id::text) then
      perform public.enqueue_notification(new.student_id, 'NTF-09', 'email', 'cancellation',
        jsonb_build_object('booking_id', new.id, 'para', 'alumno'),
        'NTF-09:booking:' || new.id || ':student');
      end if;
      perform public.enqueue_notification(new.tutor_id, 'NTF-09', 'email', 'cancellation',
        jsonb_build_object('booking_id', new.id, 'para', 'tutor'),
        'NTF-09:booking:' || new.id || ':tutor');

    elsif new.status = 'completed' then
      -- NTF-14: al completar, invita a reseñar (RN-28).
      -- EY-220: si ya reseñó en el pop-up al colgar (antes del cierre), no se
      -- le vuelve a pedir. `reviews.booking_id` es unique (RN-17).
      if not exists (select 1 from public.reviews r where r.booking_id = new.id) then
        perform public.enqueue_notification(new.student_id, 'NTF-14', 'email', 'review_request',
          jsonb_build_object('booking_id', new.id), 'NTF-14:booking:' || new.id);
      end if;
    end if;
  end if;
  return new;
end;
$function$;

comment on function public.notify_booking() is
  'Avisos por cambio de estado de una reserva. 1:1: NTF-05/07/09/14/17b; NTF-07 va con booking_new_tutor en pending_acceptance y con booking_confirmed_tutor cuando la reserva nace confirmed por auto-aceptar (misma clave NTF-07:booking:<id>, nunca sale doble). Grupales (G3/G4): NTF-51/56 al inscribirse, NTF-52 al tutor cuando los PAGADOS llegan a la capacidad (inscritos_pagados, M17), NTF-09 con group_left_tutor/group_left_student cuando el propio alumno se da de baja (A2), y NTF-53 (mínimo) o NTF-55 cuando el cupo lo cancela otro que no es el alumno. Lote 6: todos los grupales llevan `clase`; NTF-51 el alumno enmascarado; NTF-56 lo cobrado (amount, currency) porque es el recibo de la grupal (P14); NTF-55 `alcance` = clase | cupo según ey.cancelando_clase (P39). Lote 10: un apartado sin pagar que caduca no avisa a nadie (el alumno ya recibe NTF-15). L3 (20261209180000) · D-8: una mandatory gratuita no manda NTF-05 al alumno (ya recibió NTF-49), y cuando academia_editar_asignacion cancela la asignación entera (GUC ey.asignacion_cancelada) el alumno no recibe NTF-09 (recibe NTF-50).';


-- ── 4 · notify_payment: D-8 ─────────────────────────────────────────────────
-- Cuerpo íntegro de 20261017160000:777; lo nuevo va marcado «L3».
CREATE OR REPLACE FUNCTION public.notify_payment()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_student  uuid;
  v_pedido   uuid;
  v_modelo   text;            -- Lote 6 · P14: una grupal no lleva NTF-04 aparte
  v_credito  bigint := coalesce(new.credit_amount, 0);
  v_efectivo bigint;          -- lo que de verdad pasó por la pasarela
  v_dev_cash bigint;          -- del acumulado devuelto, lo que vuelve a la tarjeta
  v_mandatory boolean;        -- L3 · asignada por la academia
begin
  if new.status is distinct from old.status
     or new.refunded_amount is distinct from old.refunded_amount then
    -- Alias explícito: la tabla trae ahora dos columnas del mismo `select` y
    -- sin él `student_id` a secas es ambiguo de leer, no de compilar.
    select b.student_id, b.order_id, b.pricing_model, b.mandatory
      into v_student, v_pedido, v_modelo, v_mandatory
      from public.bookings b where b.id = new.booking_id;

    v_efectivo := new.gross_amount - v_credito;

    -- Lote 6 · P14: en una grupal el recibo va DENTRO de NTF-56
    -- (group_enrolled_student, que lleva amount y currency): dos avisos por una
    -- inscripción («tu pago se registró» + «tu inscripción quedó confirmada»)
    -- era uno de más. Reembolsos y fallos no cambian.
    if new.status = 'paid' and old.status <> 'paid' and v_pedido is null
       and v_modelo is distinct from 'group'
       -- L3 · D-8: un recibo de 0 de una asignada gratuita no dice nada que no
       -- diga ya NTF-49.
       and not (coalesce(v_mandatory, false) and new.gross_amount = 0) then
      -- Compra suelta: este ES el recibo. Si la reserva va en un pedido, el
      -- recibo lo manda confirm_order_payment con el total (NTF-04b).
      --
      -- `amount` = LO QUE SE COBRÓ. `gross_amount` y `credit_amount` van al lado
      -- para que el recibo pueda decir «1200, de los que 1200 los puso tu
      -- regalo» en vez de callárselo.
      perform public.enqueue_notification(v_student, 'NTF-04', 'email', 'payment_receipt',
        jsonb_build_object('payment_id', new.id, 'booking_id', new.booking_id,
                           'amount', v_efectivo, 'currency', new.currency,
                           'gross_amount', new.gross_amount,
                           'credit_amount', v_credito),
        'NTF-04:payment:' || new.id);
    elsif new.status in ('refunded', 'partially_refunded') then
      -- El tramo en efectivo del acumulado, con LA MISMA fórmula acumulada que
      -- usa `reembolsar_con_credito` (y por eso cuadra con lo que se encoló):
      -- `round(devuelto * efectivo / gross)`. Sin crédito da `refunded_amount`
      -- exacto, que es lo que este aviso decía hasta hoy.
      if v_credito = 0 or new.gross_amount = 0 then
        v_dev_cash := new.refunded_amount;
      else
        v_dev_cash := round(new.refunded_amount::numeric * v_efectivo / new.gross_amount);
      end if;

      -- Clave incluye el acumulado reembolsado → parcial y total avisan una vez
      -- cada uno. `refunded` es lo que vuelve A LA TARJETA; `refunded_credit` lo
      -- que vuelve al saldo y `refunded_total` el precio acordado.
      perform public.enqueue_notification(v_student, 'NTF-10', 'email', 'refund_processed',
        jsonb_build_object('payment_id', new.id, 'booking_id', new.booking_id,
                           'refunded', v_dev_cash, 'currency', new.currency,
                           'refunded_credit', new.refunded_amount - v_dev_cash,
                           'refunded_total', new.refunded_amount),
        'NTF-10:payment:' || new.id || ':' || new.refunded_amount);
    elsif new.status = 'failed'
          -- L3 · la academia canceló una asignación sin pagar: NTF-50 lo cuenta;
          -- «tu pago falló» sería falso.
          and current_setting('ey.asignacion_cancelada', true) is distinct from new.booking_id::text then
      perform public.enqueue_notification(v_student, 'NTF-15', 'email', 'payment_failed',
        jsonb_build_object('payment_id', new.id, 'booking_id', new.booking_id),
        'NTF-15:payment:' || new.id);
    end if;
  end if;
  return new;
end;
$function$;

comment on function public.notify_payment() is
  'Trigger de avisos de payments (NTF-04 recibo, NTF-10 reembolso, NTF-15 fallo). Desde los créditos los dos primeros dicen la verdad sobre el dinero: `amount` es lo que cobró la pasarela (gross - credit_amount), no el precio, y `refunded` es lo que vuelve a la tarjeta, no el acumulado. Un canje 100 % crédito mandaba un recibo por dinero que el alumno no pagó. Las claves viejas conservan su nombre con el valor corregido; gross_amount, credit_amount, refunded_credit y refunded_total son aditivas. Lote 6 · P14: una reserva GRUPAL suelta no lleva NTF-04: su recibo va dentro de NTF-56 (group_enrolled_student, con amount y currency), que encola notify_booking. L3 (20261209180000) · D-8: sin NTF-04 de 0 en una mandatory gratuita, y sin NTF-15 cuando academia_editar_asignacion cancela una asignación sin pagar (GUC ey.asignacion_cancelada).';


-- ── 5 · huecos_del_tutor: get_available_slots con el tutor aparte ──────────
-- Copia ÍNTEGRA de get_available_slots (20261024120000:262) salvo el tutor
-- (p_tutor; null = el del producto) y los bloques de la mentoría, que solo valen
-- para el tutor del producto. Interna: la usan proponer_reagenda y
-- huecos_de_la_sesion.
CREATE OR REPLACE FUNCTION public.huecos_del_tutor(p_product_id uuid, p_tutor uuid, p_from date DEFAULT CURRENT_DATE, p_to date DEFAULT (CURRENT_DATE + 21))
 RETURNS TABLE(slot_start timestamp with time zone, slot_end timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tutor_id   uuid;
  v_tz         text;
  v_duration   int;
  -- Cambio A · cada cuánto EMPIEZA un hueco. `null` en la mentoría = la
  -- duración, que es el comportamiento de siempre.
  v_step       int;
  -- Cambio B · el suelo de la ventana, ya resuelto en el calendario correcto.
  v_desde      date;
  -- N-04 · ¿esta mentoría declaró bloques? Se resuelve UNA vez y fuera de la
  -- consulta grande: es la diferencia entre «filtra por mis bloques» y «no
  -- filtres», no un dato que cambie de fila a fila.
  v_has_blocks boolean;
  -- 20261024 · el suelo de la ventana: ahora, salvo en una plantilla grupal
  -- con cupo mínimo, donde es ahora + 48 h (B7).
  v_suelo      timestamptz := now();
  v_min_seats  smallint;
begin
  -- Solo producto 'active' de tutor 'approved' es reservable (RN-24).
  -- L3 · el tutor es p_tutor (el que DA la clase); null = el del producto.
  select coalesce(p_tutor, p.tutor_id), p.session_duration_min, pr.timezone, p.start_time_increment_min,
         case when p.pricing_model = 'group' then p.min_seats end
    into v_tutor_id, v_duration, v_tz, v_step, v_min_seats
  from public.products p
  join public.tutor_profiles tp
    on tp.profile_id = coalesce(p_tutor, p.tutor_id) and tp.approval_status = 'approved'
  join public.profiles pr on pr.id = coalesce(p_tutor, p.tutor_id)
  where p.id = p_product_id and p.status = 'active'
    -- 20261024 · una grupal se reserva como una 1:1: la PLANTILLA (sin
    -- group_template_id) ofrece la agenda del tutor y el primer alumno fija la
    -- hora (abrir_clase_grupal). Una clase YA NACIDA no tiene horarios que
    -- elegir: sus fechas son las de `group_classes`. Y sin el interruptor del
    -- admin (RG-18) no se abren clases nuevas.
    and (
      p.pricing_model <> 'group'
      or (p.group_template_id is null and tp.group_classes_enabled)
    );

  if v_tutor_id is null or v_duration is null or v_tz is null then
    return; -- sin producto reservable → sin slots
  end if;

  -- Sin paso declarado, el paso es la duración: exactamente la rejilla anterior
  -- a esta migración. El `greatest(…, 1)` es una red por si algún día el `check`
  -- de la columna se relaja: un paso de 0 haría que `generate_series` intentara
  -- devolver infinitas filas.
  v_step := greatest(coalesce(v_step, v_duration), 1);

  -- B7 · con cupo mínimo, la primera fecha a más de 48 h: el mínimo se revisa
  -- una vez a las 24 h (cancelar_grupales_sin_minimo), y una clase abierta para
  -- mañana se cancelaría sola en el primer pase del cron, sin tiempo de llenarse.
  if v_min_seats is not null then
    v_suelo := now() + interval '48 hours';
  end if;

  -- Cambio B. Ver la nota larga de la cabecera.
  v_desde := case
               when p_from <= current_date then (now() at time zone v_tz)::date
               else p_from
             end;

  select exists (
    select 1 from public.product_availability_rules par
    where par.product_id = p_product_id
  ) into v_has_blocks;

  -- L3 · los bloques de la mentoría (product_availability_rules) son reglas
  -- del tutor del PRODUCTO: para otro tutor no significan nada, y filtrar por
  -- ellas lo dejaría sin un solo hueco. Con otro tutor cuenta su agenda entera.
  if p_tutor is not null and p_tutor is distinct from
       (select p.tutor_id from public.products p where p.id = p_product_id) then
    v_has_blocks := false;
  end if;

  return query
  with days as (
    select gd::date as day, extract(dow from gd::date)::int as weekday
    from generate_series(v_desde::timestamp, p_to::timestamp, interval '1 day') gd
  ),
  -- Slots base desde las reglas recurrentes.
  --
  -- ⚠️ EL TOPE DEL `generate_series` ES LA REGLA DE CALENDLY, y es donde el paso
  -- y la duración dejan de ser lo mismo. Se quieren todos los `n` tales que
  --
  --     start + step·n + duración  ≤  end        (el hueco cabe ENTERO)
  --   ⇔ n ≤ ((end − start) − duración) / step
  --
  -- así que el tope es `floor(((end−start) − dur) / step)`. Con una franja
  -- 9:00–12:00, duración 60 y paso 30 sale `floor((180−60)/30) = 4` → n = 0..4 →
  -- 9:00, 9:30, 10:00, 10:30 y 11:00. El 11:30 no aparece porque acabaría a las
  -- 12:30, fuera de la franja.
  --
  -- ⚠️ Y CON PASO = DURACIÓN ESTO ES EL TOPE VIEJO, no «parecido»: sustituyendo
  -- step por dur queda `floor((L−dur)/dur) = floor(L/dur − 1) = floor(L/dur) − 1`
  -- —restar un entero conmuta con `floor`— que es literalmente la expresión de
  -- `20260817200000:280`. Ahí es donde se apoya el «la columna nace nula y no
  -- cambia nada» de la cabecera.
  --
  -- Franja más corta que la clase → el numerador es negativo → el tope es < 0 →
  -- `generate_series(0, negativo)` no devuelve filas. Que es lo correcto.
  rule_slots as (
    select d.day, (r.start_time + make_interval(mins => v_step * i.n)) as wall_start
    from days d
    join public.availability_rules r
      on r.tutor_id = v_tutor_id and r.is_active and r.weekday = d.weekday
      -- N-04 · con bloques declarados, solo cuentan los suyos. Sin bloques,
      -- `not v_has_blocks` es cierto para TODAS las filas y el `or` deja pasar
      -- la regla entera: el comportamiento anterior a N-04, que es lo que
      -- sostiene el catálogo público y `create_booking`.
      and (
        not v_has_blocks
        or exists (
          select 1 from public.product_availability_rules par
          where par.product_id = p_product_id
            and par.rule_id = r.id
        )
      )
    cross join lateral generate_series(
      0,
      floor(
        (extract(epoch from (r.end_time - r.start_time)) - (v_duration * 60))
        / (v_step * 60)
      )::int
    ) as i(n)
  ),
  -- Slots extra desde excepciones 'open' con rango horario (siguen siendo del
  -- tutor, no del bloque — ver la nota de 20260817200000 §4). Mismo paso y mismo
  -- tope que arriba: una excepción es una franja como cualquier otra.
  open_slots as (
    select x.date as day, (x.start_time + make_interval(mins => v_step * i.n)) as wall_start
    from public.availability_exceptions x
    cross join lateral generate_series(
      0,
      floor(
        (extract(epoch from (x.end_time - x.start_time)) - (v_duration * 60))
        / (v_step * 60)
      )::int
    ) as i(n)
    where x.tutor_id = v_tutor_id
      and x.type = 'open'
      and x.start_time is not null and x.end_time is not null
      and x.date between v_desde and p_to
  ),
  resolved as (
    select
      s.day,
      s.wall_start,
      -- RN-01/RN-02: hora de pared del TUTOR → instante UTC, con DST correcto.
      -- La zona sigue siendo la suya, nunca la del visitante.
      (s.day + s.wall_start) at time zone v_tz as s_start,
      (s.day + s.wall_start + make_interval(mins => v_duration)) at time zone v_tz as s_end
    from (select day, wall_start from rule_slots
          union
          select day, wall_start from open_slots) s
  )
  select r.s_start, r.s_end
  from resolved r
  where r.s_start > v_suelo  -- solo futuro (y +48 h en grupal con mínimo)
    -- excepción 'block' ese día: día completo (sin horas) o rango que solapa.
    and not exists (
      select 1 from public.availability_exceptions b
      where b.tutor_id = v_tutor_id and b.type = 'block' and b.date = r.day
        and (
          b.start_time is null
          or (r.wall_start < b.end_time
              and (r.wall_start + make_interval(mins => v_duration)) > b.start_time)
        )
    )
    -- S-41: no solapa una sesión ya agendada del tutor. OJO, esto es de TUTOR y
    -- no de bloque, y así se queda: el tutor es una persona y no puede dar dos
    -- clases a la vez aunque sean de mentorías distintas.
    --
    -- ⚠️ Desde `20260831180000` esto ya NO es la única defensa: la constraint de
    -- exclusión `sessions_sin_solape_por_tutor` lo comprueba en el INSERT. Aquí
    -- se queda porque su trabajo es otro — no ofrecer un hueco que va a fallar—,
    -- y porque con paso fino los huecos ofrecidos se pisan entre sí y hay que
    -- descontar la clase entera, no solo su inicio.
    and not exists (
      select 1 from public.sessions se
      -- EY-228 · …ni una que el tutor esté TOMANDO como alumno: es la misma
      -- persona y tampoco puede dar clase mientras recibe otra.
      -- ponytail: solo oculta el hueco; la constraint de exclusión sigue siendo
      -- por tutor_id, así que una carrera exacta (reservar a la vez como alumno
      -- y como tutor) podría colarse. Si pasa, un trigger en `sessions`.
      where (se.tutor_id = v_tutor_id or se.student_id = v_tutor_id)
        and se.status not in ('cancelled', 'no_show')
        and tstzrange(se.start_at, se.end_at) && tstzrange(r.s_start, r.s_end)
    )
    -- G · RG-05: una fecha grupal publicada quita la hora aunque no tenga un
    -- solo inscrito (sin inscritos no hay `sessions` que la tapen arriba). La
    -- defensa de verdad es `candado_agenda_entre_tablas()`; esto es no ofrecer
    -- lo que va a fallar.
    and not exists (
      select 1 from public.group_classes g
      where g.tutor_id = v_tutor_id
        and g.status = 'scheduled'
        and tstzrange(g.start_at, g.end_at) && tstzrange(r.s_start, r.s_end)
    )
  order by r.s_start;
end;
$function$;

comment on function public.huecos_del_tutor(uuid, uuid, date, date) is
  'L3 · INTERNA. Los huecos de una mentoría (duración, paso, rejilla) en la agenda de p_tutor en vez de la del tutor del producto: lo que necesita una reserva REASIGNADA (RA-15). Copia íntegra de get_available_slots (20261024120000) con el tutor como argumento; con p_tutor null o igual al del producto da exactamente lo mismo. Con otro tutor ignora product_availability_rules (son reglas del tutor original). ⚠️ Si cambia get_available_slots, cambia esta.';

revoke execute on function public.huecos_del_tutor(uuid, uuid, date, date) from public, anon, authenticated;


-- ── 6 · proponer_reagenda: la reasignada mira la agenda de quien la da ─────
-- Cuerpo íntegro de 20261209170200 (L2); lo nuevo va marcado «L3». Una reserva
-- no reasignada recorre exactamente el mismo camino que antes.
create or replace function public.proponer_reagenda(p_session_id uuid, p_new_start timestamp with time zone)
 returns uuid
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_uid  uuid := auth.uid();
  v_s    record;
  v_rol  text;
  v_dia  date := (p_new_start at time zone 'UTC')::date;
  v_id   uuid;
begin
  select se.id, se.booking_id, se.student_id, se.tutor_id, se.start_at, se.status,
         se.group_class_id, b.product_id, b.status as booking_status,
         b.mandatory, b.academy_id, b.needs_reassignment,
         -- L3 · quién DA la clase y si ya no es el del producto (reasignada).
         b.tutor_id as tutor_reserva,
         (b.tutor_id is distinct from pr.tutor_id) as reasignada,
         -- L2 · la agenda del producto no sirve: reasignada (otro tutor que el
         -- del producto) o «Sin tutor» (el del producto salió, RA-17, y
         -- get_available_slots ya no le da huecos).
         (b.tutor_id is distinct from pr.tutor_id or b.needs_reassignment) as sin_agenda
    into v_s
    from public.sessions se
    join public.bookings b on b.id = se.booking_id
    join public.products pr on pr.id = b.product_id
   where se.id = p_session_id
     for update of se;

  if not found then
    raise exception 'No encontramos esa sesión.' using errcode = 'no_data_found';
  end if;

  v_rol := case v_uid when v_s.student_id then 'student' when v_s.tutor_id then 'tutor' end;
  -- L2 · RA-17: en una reserva «Sin tutor» el tutor de la sesión es el que la
  -- academia dio de baja: ya no es la parte tutor (si no, reagendaría y
  -- sacaría la reserva de la cola sin que la academia hiciera nada).
  if v_rol = 'tutor' and v_s.needs_reassignment then
    v_rol := null;
  end if;
  -- L2 · el owner de la academia de la reserva propone como la parte tutor.
  if v_rol is null and v_s.academy_id is not null and exists (
    select 1 from public.academies a
     where a.id = v_s.academy_id and a.owner_id = v_uid and a.status <> 'suspended'
  ) then
    v_rol := 'tutor';
  end if;
  if v_rol is null then
    raise exception 'No participas en esta sesión.' using errcode = 'insufficient_privilege';
  end if;

  -- G · RG-11: en una clase grupal nadie propone. El tutor mueve la fecha
  -- para todos con reagendar_clase_grupal.
  if v_s.group_class_id is not null then
    raise exception 'En una clase grupal la hora la cambia el tutor.';
  end if;

  -- A · RA-24: la obligatoria no la reagenda el alumno.
  if v_rol = 'student' and v_s.mandatory then
    raise exception 'Esta clase es obligatoria; habla con %',
      coalesce((select a.name from public.academies a where a.id = v_s.academy_id), 'tu academia');
  end if;

  if v_s.status <> 'scheduled' or v_s.booking_status not in ('confirmed', 'in_progress') then
    raise exception 'Esta sesión ya no se puede reagendar.';
  end if;

  -- §14: con al menos 24 h de antelación respecto de la hora PROGRAMADA.
  if v_s.start_at < now() + interval '24 hours' then
    raise exception 'Solo se puede reagendar con al menos 24 horas de anticipación.';
  end if;

  if p_new_start = v_s.start_at then
    raise exception 'Esa ya es la hora de la sesión.';
  end if;

  if not v_s.sin_agenda then
    -- La disponibilidad la decide la misma función que alimenta la reserva: un
    -- día a cada lado porque sus fechas son de pared del tutor, no UTC.
    if not exists (
      select 1
        from public.get_available_slots(v_s.product_id, v_dia - 1, v_dia + 1) g
       where g.slot_start = p_new_start
    ) then
      raise exception 'Ese horario ya no está disponible. Elige otro.';
    end if;
  elsif v_s.reasignada and not v_s.needs_reassignment then
    -- L3 · reasignada: la agenda que vale es la del tutor que DA la clase
    -- (bookings.tutor_id), con la misma rejilla y los mismos descuentos que
    -- get_available_slots (huecos_del_tutor es su gemela con el tutor aparte).
    if not exists (
      select 1
        from public.huecos_del_tutor(v_s.product_id, v_s.tutor_reserva, v_dia - 1, v_dia + 1) g
       where g.slot_start = p_new_start
    ) then
      raise exception 'Ese horario ya no está disponible. Elige otro.';
    end if;
  else
    -- L2 · «Sin tutor» (y, hasta el L3, también la reasignada): get_available_slots miraría la agenda del
    -- tutor del PRODUCTO, que ya no da esta clase. La hora nueva, con 24 h; el
    -- solape lo frena el candado al aceptar, y la otra parte decide.
    if p_new_start < now() + interval '24 hours' then
      raise exception 'La hora nueva tiene que estar al menos a 24 horas.';
    end if;
  end if;

  if exists (
    select 1 from public.session_reschedules r
     where r.session_id = p_session_id and r.status = 'pending' and r.proposed_by <> v_rol
  ) then
    raise exception 'Hay una propuesta de la otra parte esperando tu respuesta.';
  end if;

  update public.session_reschedules
     set status = 'withdrawn', responded_at = now()
   where session_id = p_session_id and status = 'pending';

  insert into public.session_reschedules (session_id, proposed_by, old_start_at, new_start_at)
  values (p_session_id, v_rol, v_s.start_at, p_new_start)
  returning id into v_id;

  perform public.enqueue_notification(
    case v_rol when 'student' then v_s.tutor_id else v_s.student_id end,
    'NTF-RSC', 'email', 'reschedule_requested',
    jsonb_build_object(
      'booking_id', v_s.booking_id,
      'session_id', v_s.id,
      'antes',      public.iso_utc(v_s.start_at),
      'propuesta',  public.iso_utc(p_new_start),
      'para',       case v_rol when 'student' then 'tutor' else 'student' end
    ),
    'RSC:' || v_id || ':requested'
  );

  return v_id;
end;
$function$;

comment on function public.proponer_reagenda(uuid, timestamptz) is
  '§14 · El alumno o el tutor de la sesión (L2: o el owner de la academia de la reserva, como parte tutor; en una reserva «Sin tutor» el tutor dado de baja ya no cuenta) propone moverla a p_new_start, que tiene que ser un hueco de get_available_slots; L3: en una reserva REASIGNADA, un hueco de huecos_del_tutor con el tutor de bookings.tutor_id; en «Sin tutor», solo 24 h de antelación (el solape lo frena el candado al aceptar). Exige 24 h de antelación sobre la hora actual. RA-24: el alumno no reagenda una obligatoria. Sustituye la propuesta pendiente propia; falla si hay una del otro. Avisa a la otra parte (reschedule_requested).';


-- ── 7 · huecos_de_la_sesion: lo que ofrece la pantalla de reagendar ────────
-- `src/components/reagendar.tsx` pide get_available_slots(producto): en una
-- reserva reasignada ofrecería la agenda del tutor ORIGINAL, y proponer_reagenda
-- se la rechazaría. Esta le da la agenda correcta para la sesión.
create or replace function public.huecos_de_la_sesion(
  p_session_id uuid,
  p_from date default current_date,
  p_to   date default (current_date + 21)
)
returns table (slot_start timestamptz, slot_end timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_uid uuid := (select auth.uid());
  v_s   record;
begin
  select se.student_id, se.tutor_id, b.product_id, b.academy_id, b.needs_reassignment,
         b.tutor_id as tutor_reserva, pr.tutor_id as tutor_producto
    into v_s
    from public.sessions se
    join public.bookings b  on b.id  = se.booking_id
    join public.products pr on pr.id = b.product_id
   where se.id = p_session_id;
  if not found then
    return;
  end if;

  if v_uid is distinct from v_s.student_id
     and v_uid is distinct from v_s.tutor_id
     and not public.has_role('admin')
     and not (v_s.academy_id is not null and exists (
           select 1 from public.academies a
            where a.id = v_s.academy_id and a.owner_id = v_uid and a.status <> 'suspended')) then
    raise exception 'No participas en esta sesión.' using errcode = '42501';
  end if;

  -- «Sin tutor» (RA-17): nadie da la clase todavía; no hay agenda que ofrecer.
  if v_s.needs_reassignment then
    return;
  end if;

  if v_s.tutor_reserva is distinct from v_s.tutor_producto then
    return query
      select g.slot_start, g.slot_end
        from public.huecos_del_tutor(v_s.product_id, v_s.tutor_reserva, p_from, p_to) g;
  else
    return query
      select g.slot_start, g.slot_end
        from public.get_available_slots(v_s.product_id, p_from, p_to) g;
  end if;
end;
$$;

comment on function public.huecos_de_la_sesion(uuid, date, date) is
  'L3 · los huecos a los que se puede mover una sesión (pantalla de reagendar): get_available_slots del producto, o —si la reserva está reasignada— huecos_del_tutor con el tutor de bookings.tutor_id. Vacío en una reserva «Sin tutor». Solo para el alumno, el tutor de la sesión, el owner de la academia de la reserva o el admin (42501).';

revoke execute on function public.huecos_de_la_sesion(uuid, date, date) from public, anon;
grant  execute on function public.huecos_de_la_sesion(uuid, date, date) to authenticated;


-- ── 8 · asignacion_conflictos: la agenda de una asignación ──────────────────
create or replace function public.asignacion_conflictos(
  p_product  uuid,
  p_tutor    uuid,
  p_student  uuid,
  p_inicios  timestamptz[],
  p_duracion integer default null,
  p_excluir  uuid[]  default '{}'::uuid[]
)
returns table (inicio timestamptz, motivo text)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_tutor   uuid;
  v_dur     integer;
  v_tz      text;
  v_blocks  boolean;
  v_excluir uuid[] := coalesce(p_excluir, '{}'::uuid[]);
begin
  select coalesce(p_tutor, p.tutor_id), coalesce(p_duracion, p.session_duration_min)
    into v_tutor, v_dur
    from public.products p where p.id = p_product;
  select pr.timezone into v_tz from public.profiles pr where pr.id = v_tutor;
  if v_tutor is null or v_dur is null or v_tz is null then
    raise exception 'la oferta no tiene tutor, duración o zona horaria' using errcode = 'check_violation';
  end if;

  -- Los bloques de la oferta solo cuentan para su propio tutor (ver huecos_del_tutor).
  v_blocks := exists (select 1 from public.product_availability_rules par
                       where par.product_id = p_product)
              and v_tutor = (select p.tutor_id from public.products p where p.id = p_product);

  return query
  with f as (
    select s.i                                                    as ini,
           s.i + make_interval(mins => v_dur)                     as fin,
           (s.i at time zone v_tz)                                as l_ini,
           ((s.i + make_interval(mins => v_dur)) at time zone v_tz) as l_fin
      from unnest(p_inicios) as s(i)
  ),
  m as (
    select f.ini,
           case
             when f.ini <= now() then 'pasada'
             when exists (
               select 1 from public.availability_exceptions b
                where b.tutor_id = v_tutor and b.type = 'block' and b.date = f.l_ini::date
                  and (b.start_time is null
                       or (f.l_ini::time < b.end_time and f.l_fin::time > b.start_time))
             ) then 'dia_libre'
             when not (
               f.l_fin::date = f.l_ini::date
               and (
                 exists (
                   select 1 from public.availability_rules r
                    where r.tutor_id = v_tutor and r.is_active
                      and r.weekday = extract(dow from f.l_ini)::int
                      and r.start_time <= f.l_ini::time and r.end_time >= f.l_fin::time
                      and (not v_blocks or exists (
                             select 1 from public.product_availability_rules par
                              where par.product_id = p_product and par.rule_id = r.id))
                 )
                 or exists (
                   select 1 from public.availability_exceptions x
                    where x.tutor_id = v_tutor and x.type = 'open' and x.date = f.l_ini::date
                      and x.start_time is not null and x.end_time is not null
                      and x.start_time <= f.l_ini::time and x.end_time >= f.l_fin::time
                 )
               )
             ) then 'fuera_de_agenda'
             when exists (
               select 1 from public.sessions se
                where (se.tutor_id = v_tutor or se.student_id = v_tutor)
                  and se.status not in ('cancelled', 'no_show')
                  and not (se.id = any(v_excluir))
                  and tstzrange(se.start_at, se.end_at) && tstzrange(f.ini, f.fin)
             ) or exists (
               select 1 from public.group_classes g
                where g.tutor_id = v_tutor and g.status = 'scheduled'
                  and tstzrange(g.start_at, g.end_at) && tstzrange(f.ini, f.fin)
             ) then 'choque_tutor'
             when exists (
               select 1 from public.sessions se
                where (se.student_id = p_student or se.tutor_id = p_student)
                  and se.status not in ('cancelled', 'no_show')
                  and not (se.id = any(v_excluir))
                  and tstzrange(se.start_at, se.end_at) && tstzrange(f.ini, f.fin)
             ) then 'choque_alumno'
           end as mot
      from f
  )
  select m.ini, m.mot from m where m.mot is not null order by m.ini;
end;
$$;

comment on function public.asignacion_conflictos(uuid, uuid, uuid, timestamptz[], integer, uuid[]) is
  'L3 · INTERNA. Para cada inicio de una asignación, por qué no se puede: pasada, dia_libre (excepción block), fuera_de_agenda (la sesión entera no cabe en una franja activa ni en una excepción open del tutor, el mismo día de pared en SU zona; con bloques de la oferta, solo esos), choque_tutor (sesión viva del tutor como tutor o alumno, o fecha grupal suya) o choque_alumno. Sin fila = se puede. p_tutor null = el de la oferta; p_excluir = sesiones que se están moviendo.';

revoke execute on function public.asignacion_conflictos(uuid, uuid, uuid, timestamptz[], integer, uuid[]) from public, anon, authenticated;


-- ── 9 · Asignar horario (RA-24/25) ─────────────────────────────────────────
create or replace function public.academia_asignar_horario(p_academy uuid, p_datos jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_alumno   uuid;
  v_prod_id  uuid;
  v_dias     int[];
  v_hora     time;
  v_desde    date;
  v_hasta    date;
  v_zona     text;
  v_simular  boolean;
  v_p        record;
  v_inicios  timestamptz[];
  v_n        integer;
  v_det      jsonb;
  v_conf     jsonb;
  v_fechas   jsonb;
  v_booking  uuid;
  v_total    bigint;
  v_estado   text;
begin
  perform public.academia_puerta(p_academy);

  if p_datos is null or jsonb_typeof(p_datos) <> 'object' then
    raise exception 'Faltan los datos de la asignación.' using errcode = 'check_violation';
  end if;

  begin
    v_alumno  := (p_datos->>'alumno')::uuid;
    v_prod_id := (p_datos->>'producto')::uuid;
    v_hora    := (p_datos->>'hora')::time;
    v_desde   := (p_datos->>'desde')::date;
    v_hasta   := (p_datos->>'hasta')::date;
    v_zona    := nullif(btrim(coalesce(p_datos->>'zona', '')), '');
    v_simular := coalesce((p_datos->>'simular')::boolean, false);
    select array_agg(q.d order by q.d) into v_dias
      from (select distinct x::int as d
              from jsonb_array_elements_text(
                     case when jsonb_typeof(p_datos->'dias') = 'array'
                          then p_datos->'dias' else '[]'::jsonb end) x) q;
  exception when others then
    raise exception 'Revisa los datos: alumno, oferta, días (0 = domingo … 6 = sábado), hora (HH:MM) y fechas (AAAA-MM-DD).'
      using errcode = 'check_violation';
  end;

  if v_alumno is null or v_prod_id is null or v_hora is null or v_desde is null or v_hasta is null then
    raise exception 'Faltan el alumno, la oferta, la hora o el rango de fechas.' using errcode = 'check_violation';
  end if;
  if v_dias is null or exists (select 1 from unnest(v_dias) d where d not between 0 and 6) then
    raise exception 'Elige al menos un día de la semana (0 = domingo … 6 = sábado).' using errcode = 'check_violation';
  end if;
  if v_hasta < v_desde then
    raise exception 'La fecha final es anterior a la inicial.' using errcode = 'check_violation';
  end if;
  if v_hasta - v_desde > 731 then
    raise exception 'El rango de fechas no puede pasar de dos años.' using errcode = 'check_violation';
  end if;

  -- RA-24 · el alumno, de la lista ACTIVA de esta academia.
  if not exists (
    select 1 from public.academy_members m
     where m.academy_id = p_academy and m.role = 'student'
       and m.status = 'active' and m.profile_id = v_alumno
  ) then
    raise exception 'ese alumno no está activo en la lista de esta academia' using errcode = '42501';
  end if;

  select p.id, p.tutor_id, p.academy_id, p.assignment_mode, p.status, p.pricing_model,
         p.package_num_sessions
    into v_p
    from public.products p
   where p.id = v_prod_id;
  if v_p.id is null or v_p.academy_id is distinct from p_academy then
    raise exception 'esa oferta no es de esta academia' using errcode = '42501';
  end if;
  if v_p.assignment_mode is distinct from 'assigned' then
    raise exception 'Esa oferta la reserva el alumno: elige una con agenda «La asigna la academia».'
      using errcode = 'check_violation';
  end if;
  if v_p.status <> 'active' then
    raise exception 'La oferta no está activa.' using errcode = 'check_violation';
  end if;
  if v_p.pricing_model = 'group' then
    raise exception 'Las clases grupales no se asignan.' using errcode = 'check_violation';
  end if;
  if v_p.tutor_id = v_alumno then
    raise exception 'El tutor de la oferta no puede ser el alumno.' using errcode = 'check_violation';
  end if;

  -- La hora es de pared en la zona del TUTOR (la de su agenda), salvo que
  -- venga explícita.
  v_zona := coalesce(v_zona, (select pr.timezone from public.profiles pr where pr.id = v_p.tutor_id));
  if v_zona is null or not exists (select 1 from pg_catalog.pg_timezone_names z where z.name = v_zona) then
    raise exception 'Zona horaria desconocida: %', coalesce(v_zona, '(vacía)') using errcode = 'check_violation';
  end if;

  select array_agg(((d::date + v_hora) at time zone v_zona) order by d)
    into v_inicios
    from generate_series(v_desde::timestamp, v_hasta::timestamp, interval '1 day') d
   where extract(dow from d)::int = any(v_dias);
  v_n := coalesce(array_length(v_inicios, 1), 0);

  if v_n = 0 then
    raise exception 'Ningún día del rango cae en los días elegidos.' using errcode = 'check_violation';
  end if;
  if v_n > 52 then
    raise exception 'Una asignación tiene como mucho 52 sesiones (salen %).', v_n using errcode = 'check_violation';
  end if;
  if v_p.pricing_model = 'per_package' and v_n <> coalesce(v_p.package_num_sessions, 1) then
    raise exception 'Este paquete es de % sesiones y la asignación da %.', coalesce(v_p.package_num_sessions, 1), v_n
      using errcode = 'check_violation';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('inicio', public.iso_utc(c.inicio), 'motivo', c.motivo)
                            order by c.inicio), '[]'::jsonb),
         coalesce(jsonb_agg(public.iso_utc(c.inicio) order by c.inicio), '[]'::jsonb)
    into v_det, v_conf
    from public.asignacion_conflictos(v_prod_id, null, v_alumno, v_inicios) c;

  select jsonb_agg(public.iso_utc(i) order by i) into v_fechas from unnest(v_inicios) i;

  if jsonb_array_length(v_conf) > 0 or v_simular then
    return jsonb_build_object('creada', false, 'sesiones', v_n, 'fechas', v_fechas, 'zona', v_zona,
                              'conflictos', v_conf, 'detalle', v_det);
  end if;

  v_booking := public.create_booking_line(v_alumno, v_prod_id, v_inicios, true);

  select b.total_amount into v_total from public.bookings b where b.id = v_booking;
  if coalesce(v_total, 0) = 0 then
    -- El camino gratuito de siempre (20260921120000): confirm_payment con 0.
    v_estado := public.confirm_credit_booking(v_booking, v_alumno);
  else
    v_estado := 'pending_payment';   -- RA-25: no caduca (expire_stale_bookings)
  end if;

  -- NTF-49 · al alumno. `de_pago` decide si el correo lleva el enlace de pago
  -- (/reservas/<booking_id>/pagar); las fechas las resuelve el job por booking_id.
  perform public.enqueue_notification(
    v_alumno, 'NTF-49', 'email', 'academy_schedule_assigned',
    jsonb_build_object('booking_id', v_booking, 'academy_id', p_academy, 'product_id', v_prod_id,
                       'de_pago', coalesce(v_total, 0) > 0, 'sesiones', v_n, 'para', 'alumno'),
    'NTF-49:booking:' || v_booking);

  return jsonb_build_object('creada', true, 'booking_id', v_booking, 'sesiones', v_n,
                            'fechas', v_fechas, 'zona', v_zona, 'de_pago', coalesce(v_total, 0) > 0,
                            'estado', v_estado, 'conflictos', '[]'::jsonb, 'detalle', '[]'::jsonb);
end;
$$;

comment on function public.academia_asignar_horario(uuid, jsonb) is
  'A3b · RA-24/25 · p_datos = {alumno (profile_id de la lista ACTIVA), producto (oferta de la academia con assignment_mode = assigned), dias [0=domingo…6], hora "HH:MM" (de pared en la zona del tutor, o en zona si viene), desde, hasta (fechas), zona?, simular?}. Calcula las fechas (tope 52; paquete solo si N = sus sesiones, D-4) y, si alguna es pasada, cae en día libre, fuera de la agenda o choca con el tutor o el alumno, devuelve {creada:false, conflictos:[iso], detalle:[{inicio, motivo}]} sin crear nada. Si no, UNA reserva con todas las sesiones por create_booking_line(…, true), mandatory: gratis → confirmada por confirm_credit_booking; de pago → pending_payment que no caduca. Encola NTF-49 (academy_schedule_assigned) al alumno. 42501 si el alumno o la oferta no son de la academia.';


-- ── 10 · Editar o quitar una asignación ─────────────────────────────────────
create or replace function public.academia_editar_asignacion(
  p_academy uuid, p_booking uuid, p_datos jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_bk       record;
  v_accion   text := p_datos->>'accion';
  -- Microsegundos, no segundos: dos ediciones en el mismo segundo (mover y
  -- luego cancelar) compartían clave y la segunda NTF-50 se descartaba.
  v_epoch    bigint := (extract(epoch from clock_timestamp()) * 1000000)::bigint;
  v_ids      uuid[];
  v_inicios  timestamptz[];
  v_futuras  uuid[];
  v_det      jsonb;
  v_conf     jsonb;
  v_cambios  jsonb := '[]'::jsonb;
  v_ses      record;
  v_i        integer;
  v_todas    boolean;
  v_res      jsonb;
  v_motivo   text := nullif(left(btrim(coalesce(p_datos->>'motivo', '')), 500), '');
  v_canc     jsonb;
begin
  perform public.academia_puerta(p_academy);

  -- Candados en el orden de la plataforma: payments → bookings, el mismo que
  -- confirm_payment (webhook) y cancel_booking. Al revés, un webhook a la vez
  -- que «cancelar» podía acabar en deadlock.
  perform 1 from public.payments pa
   where pa.booking_id = p_booking
     and exists (select 1 from public.bookings b where b.id = p_booking and b.academy_id = p_academy)
     for update of pa;

  select b.id, b.student_id, b.tutor_id, b.product_id, b.status, b.mandatory,
         b.total_amount, b.session_duration_min
    into v_bk
    from public.bookings b
   where b.id = p_booking and b.academy_id = p_academy
     for update;
  if not found then
    raise exception 'esa reserva no es de esta academia' using errcode = '42501';
  end if;
  if not v_bk.mandatory then
    raise exception 'Esa reserva no es una asignación de la academia: cámbiala desde Reservas.'
      using errcode = 'check_violation';
  end if;
  if v_bk.status not in ('pending_payment', 'pending_acceptance', 'confirmed', 'in_progress') then
    raise exception 'Esta asignación ya no se puede cambiar.' using errcode = 'check_violation';
  end if;

  if v_accion = 'mover' then
    begin
      select array_agg((c->>'sesion')::uuid order by o), array_agg((c->>'inicio')::timestamptz order by o)
        into v_ids, v_inicios
        from jsonb_array_elements(
               case when jsonb_typeof(p_datos->'cambios') = 'array' then p_datos->'cambios' else '[]'::jsonb end
             ) with ordinality as t(c, o);
    exception when others then
      raise exception 'Revisa los cambios: cada uno lleva sesion e inicio.' using errcode = 'check_violation';
    end;
    if v_ids is null or array_position(v_ids, null) is not null or array_position(v_inicios, null) is not null then
      raise exception 'No hay nada que mover.' using errcode = 'check_violation';
    end if;
    if (select count(distinct x) from unnest(v_ids) x) <> cardinality(v_ids) then
      raise exception 'Cada sesión se mueve una sola vez.' using errcode = 'check_violation';
    end if;
    -- Solo FUTURAS: las pasadas no se tocan.
    if (select count(*) from public.sessions s
         where s.id = any(v_ids) and s.booking_id = p_booking
           and s.status = 'scheduled' and s.start_at > now()) <> cardinality(v_ids) then
      raise exception 'Solo se mueven sesiones futuras de esta asignación.' using errcode = 'check_violation';
    end if;

    select coalesce(jsonb_agg(jsonb_build_object('inicio', public.iso_utc(c.inicio), 'motivo', c.motivo)
                              order by c.inicio), '[]'::jsonb),
           coalesce(jsonb_agg(public.iso_utc(c.inicio) order by c.inicio), '[]'::jsonb)
      into v_det, v_conf
      from public.asignacion_conflictos(v_bk.product_id, v_bk.tutor_id, v_bk.student_id, v_inicios,
                                        v_bk.session_duration_min, v_ids) c;
    if jsonb_array_length(v_conf) > 0 then
      return jsonb_build_object('cambiada', false, 'accion', 'mover', 'conflictos', v_conf, 'detalle', v_det);
    end if;

    begin
      for v_i in 1 .. cardinality(v_ids) loop
        select s.id, s.start_at, s.end_at into v_ses from public.sessions s where s.id = v_ids[v_i];
        update public.sessions
           set start_at = v_inicios[v_i],
               end_at   = v_inicios[v_i] + (v_ses.end_at - v_ses.start_at)
         where id = v_ses.id;
        -- Una propuesta de reagenda pendiente sobre la hora vieja ya no vale.
        update public.session_reschedules
           set status = 'withdrawn', responded_at = now()
         where session_id = v_ses.id and status = 'pending';
        -- Recordatorios de la hora vieja: fuera de su clave (como responder_reagenda).
        update public.notifications
           set idempotency_key = idempotency_key || ':asignacion:' || v_epoch,
               status = case when status = 'pending' then 'failed'::public.notification_status
                             else status end
         where idempotency_key in (
           'NTF-11:session:' || v_ses.id || ':student', 'NTF-11:session:' || v_ses.id || ':tutor',
           'NTF-08:session:' || v_ses.id || ':student', 'NTF-08:session:' || v_ses.id || ':tutor');
        v_cambios := v_cambios || jsonb_build_array(jsonb_build_object(
          'sesion', v_ses.id, 'antes', public.iso_utc(v_ses.start_at),
          'ahora', public.iso_utc(v_inicios[v_i])));
      end loop;
    exception when exclusion_violation then
      raise exception 'Otra clase del tutor ocupa esa hora.' using errcode = 'exclusion_violation';
    end;

    perform public.enqueue_notification(
      v_bk.student_id, 'NTF-50', 'email', 'academy_schedule_changed',
      jsonb_build_object('booking_id', p_booking, 'academy_id', p_academy, 'cambio', 'movida',
                         'sesiones', v_cambios, 'para', 'alumno'),
      'NTF-50:booking:' || p_booking || ':' || v_epoch);

    return jsonb_build_object('cambiada', true, 'accion', 'mover', 'sesiones', cardinality(v_ids),
                              'cambios', v_cambios, 'conflictos', '[]'::jsonb);

  elsif v_accion = 'cancelar' then
    select array_agg(s.id order by s.start_at) into v_futuras
      from public.sessions s
     where s.booking_id = p_booking and s.status = 'scheduled' and s.start_at > now();
    if v_futuras is null then
      raise exception 'Esta asignación no tiene sesiones por delante.' using errcode = 'check_violation';
    end if;

    if jsonb_typeof(p_datos->'sesiones') = 'array' and jsonb_array_length(p_datos->'sesiones') > 0 then
      begin
        select array_agg(distinct x::uuid) into v_ids from jsonb_array_elements_text(p_datos->'sesiones') x;
      exception when others then
        raise exception 'Revisa las sesiones a cancelar.' using errcode = 'check_violation';
      end;
      if not (v_ids <@ v_futuras) then
        raise exception 'Solo se cancelan sesiones futuras de esta asignación.' using errcode = 'check_violation';
      end if;
    else
      v_ids := v_futuras;
    end if;

    select coalesce(jsonb_agg(public.iso_utc(s.start_at) order by s.start_at), '[]'::jsonb) into v_canc
      from public.sessions s where s.id = any(v_ids);

    -- ¿Es la asignación ENTERA? Todas las futuras, y ninguna dada ni en curso.
    v_todas := v_futuras <@ v_ids and not exists (
      select 1 from public.sessions s
       where s.booking_id = p_booking and s.status <> 'cancelled' and not (s.id = any(v_futuras)));

    if v_todas then
      -- La ruta de siempre: cancel_booking con el owner como parte tutor (L2,
      -- 100 %, reembolso por reembolsar_con_credito). El admin de EY pasa la
      -- puerta («Ver como») pero no es parte: cancela desde /admin.
      if not exists (select 1 from public.academies a
                      where a.id = p_academy and a.owner_id = (select auth.uid())) then
        raise exception 'solo el administrador de la academia cancela desde el portal' using errcode = '42501';
      end if;
      perform set_config('ey.asignacion_cancelada', p_booking::text, true);   -- D-8: NTF-50, no NTF-09/15
      v_res := public.cancel_booking(p_booking, coalesce(v_motivo, 'La academia canceló la asignación'));
    else
      if coalesce(v_bk.total_amount, 0) > 0 then
        raise exception 'En una asignación de pago no se cancelan sesiones sueltas: muévelas, o cancela la asignación entera antes de que empiece.'
          using errcode = 'check_violation';
      end if;
      update public.sessions
         set status = 'cancelled', cancelled_at = now()
       where id = any(v_ids);
      update public.session_reschedules
         set status = 'withdrawn', responded_at = now()
       where session_id = any(v_ids) and status = 'pending';
      update public.notifications n
         set status = 'failed'::public.notification_status
        from unnest(v_ids) as x(id)
       where n.status = 'pending'
         and n.idempotency_key in ('NTF-11:session:' || x.id || ':student', 'NTF-11:session:' || x.id || ':tutor',
                                   'NTF-08:session:' || x.id || ':student', 'NTF-08:session:' || x.id || ':tutor');
      -- Sin nada por delante, la asignación terminó (misma regla que cancel_booking
      -- en M1 y que close_expired_sessions).
      if not exists (select 1 from public.sessions s
                      where s.booking_id = p_booking and s.status in ('scheduled', 'in_progress')) then
        update public.bookings
           set status = 'completed', completed_at = now()
         where id = p_booking and status in ('confirmed', 'in_progress');
      end if;
      v_res := jsonb_build_object('refund_amount', 0);
    end if;

    perform public.enqueue_notification(
      v_bk.student_id, 'NTF-50', 'email', 'academy_schedule_changed',
      jsonb_build_object('booking_id', p_booking, 'academy_id', p_academy, 'cambio', 'cancelada',
                         'todas', v_todas, 'sesiones', v_canc,
                         'de_pago', coalesce(v_bk.total_amount, 0) > 0,
                         'reembolso', coalesce((v_res->>'refund_amount')::bigint, 0),
                         'motivo', v_motivo, 'para', 'alumno'),
      'NTF-50:booking:' || p_booking || ':' || v_epoch);

    return jsonb_build_object('cambiada', true, 'accion', 'cancelar', 'todas', v_todas,
                              'sesiones', cardinality(v_ids), 'cancelacion', v_res);
  else
    raise exception 'accion tiene que ser «mover» o «cancelar».' using errcode = 'check_violation';
  end if;
end;
$$;

comment on function public.academia_editar_asignacion(uuid, uuid, jsonb) is
  'A3b · §5 «Editar o quitar una asignación» · solo reservas mandatory de la academia, vivas, y solo sesiones FUTURAS. p_datos = {accion: mover, cambios: [{sesion, inicio}]} → mismos conflictos que al asignar (sin contar las que se mueven; si hay, {cambiada:false, conflictos, detalle} sin tocar nada), conserva la duración, retira propuestas de reagenda y aparta recordatorios. {accion: cancelar, sesiones?: [ids], motivo?} → sin sesiones o con todas las futuras y ninguna dada = la asignación ENTERA: cancel_booking con el owner como parte tutor (100 %, RA-18; solo el owner, no el admin). Sueltas solo si es gratuita (de pago pediría un reembolso parcial que no existe). Encola NTF-50 (academy_schedule_changed) al alumno; con la entera, el alumno no recibe además NTF-09/NTF-15.';


-- ── 11 · Asistencia (RA-25, §5 «Estadísticas») ──────────────────────────────
create or replace function public.academia_asistencia(p_academy uuid, p_alumno uuid default null)
returns table (
  student_id uuid, full_name text, booking_id uuid, product_id uuid, title text,
  tutor_id uuid, booking_status text, total_amount bigint, currency text,
  sesiones integer, completadas integer, ausencias integer, canceladas integer, pendientes integer,
  primera timestamptz, ultima timestamptz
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
  select b.student_id, p.full_name, b.id, b.product_id, pr.title,
         b.tutor_id, b.status::text, b.total_amount, b.currency::text,   -- char(3): RETURN QUERY exige el tipo exacto (42804)
         count(s.id)::int,
         (count(s.id) filter (where s.status = 'completed'))::int,
         (count(s.id) filter (where s.status = 'no_show'))::int,
         (count(s.id) filter (where s.status = 'cancelled'))::int,
         (count(s.id) filter (where s.status in ('scheduled', 'in_progress')))::int,
         min(s.start_at), max(s.start_at)
    from public.bookings b
    join public.products pr on pr.id = b.product_id
    left join public.profiles p on p.id = b.student_id
    left join public.sessions s on s.booking_id = b.id
   where b.academy_id = p_academy and b.mandatory
     and (p_alumno is null or b.student_id = p_alumno)
   group by b.id, p.full_name, pr.title
   order by p.full_name nulls last, min(s.start_at);
end;
$$;

comment on function public.academia_asistencia(uuid, uuid) is
  'A3b · RA-25 · por cada reserva ASIGNADA (mandatory) de la academia —todas o las de p_alumno (profile_id)—: sesiones completadas (completed) frente a ausencias (no_show), canceladas y pendientes, con estado e importe de la reserva. Sirve también de «asignaciones del alumno» en /academia/alumnos/[id] y la reutiliza A5. ⚠️ completed significa que la sala se abrió, no QUIÉN entró.';


-- ── 12 · Grants ─────────────────────────────────────────────────────────────
revoke execute on function public.academia_asignar_horario(uuid, jsonb)          from public, anon;
revoke execute on function public.academia_editar_asignacion(uuid, uuid, jsonb)  from public, anon;
revoke execute on function public.academia_asistencia(uuid, uuid)                from public, anon;
grant  execute on function public.academia_asignar_horario(uuid, jsonb)          to authenticated;
grant  execute on function public.academia_editar_asignacion(uuid, uuid, jsonb)  to authenticated;
grant  execute on function public.academia_asistencia(uuid, uuid)                to authenticated;
