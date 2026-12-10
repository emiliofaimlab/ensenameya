# Academias al 100 % · Plan de cierre por lotes

| | |
| :-- | :-- |
| **Fecha** | 9 de diciembre de 2026 |
| **Base** | rama `dev` (última migración `20261202120000_referidos_manuales.sql`) |
| **Manda** | `docs/REQUERIMIENTOS.md` (RA-01…RA-25, §3–§8) y `docs/PLAN-ACADEMIAS-Y-GRUPALES.md` §13. Este documento **no añade requisitos**: ordena lo que falta para cumplirlos |
| **Origen** | Auditoría del 9-dic: 4 auditores y 4 escépticos, requisito por requisito, con `fichero:línea`. Plan: 6 agentes detallaron los lotes y un crítico los cruzó contra el .md. Las contradicciones entre ellos ya están resueltas aquí |
| **Estado** | ✅ Aprobado el 9-dic. **Lotes 1 a 5 y 7 terminados en `dev`**; el 6 espera la D-6 de Emilio. Ver §8 |

## 0. Las tres reglas de este cierre

1. **Seguir el .md.** Lo que el .md no decide se pregunta (regla de oro 8); no se inventa. Esas preguntas están en el §2.
2. **Línea gráfica de Enséñame Ya.** No hay Figma de academias, así que **ninguna pantalla se diseña: cada una copia a su equivalente existente**, con los mismos componentes y sin estilos nuevos:
   - **Portal `/academia`** → el panel del tutor: `tutor-shell.tsx`, `PanelShell`/`PanelCard`/`PanelCardTitle` de `panel-shell.tsx`, `panel-filtro.tsx` y `panel-controls.tsx`. Las listas copian `tutor/reservas/page.tsx` y las fichas, `tutor/alumnos/[id]/page.tsx`.
   - **Admin de EY** → `admin-shell.tsx` y la pantalla hermana de `src/app/(app)/admin/` (`tutores`, `stats`, `reportes`).
   - **Públicas** → `/tutores/[id]` y las tarjetas y la ficha del catálogo.
   - **Alumno** → «Mis reservas» (`(app)/reservas`) y `/app`.

   Cada pantalla se verifica **con una captura al lado de su equivalente**, contra `npm run build` + `npm start` (nunca `next dev`), en escritorio y en móvil.
3. **Todo queda en `dev`.** Las migraciones solo van a dev (`npm run db:push` + `npm run db:types`, con stage por fichero). **No se mergea a `main` ni se toca producción** hasta que Jose apruebe con academias completas.

Reglas de trabajo que salen de lo aprendido:
- **Una función, un dueño.** Cada función SQL compartida la reescribe **un solo lote**, partiendo de su versión viva (tabla del §4). Una segunda reescritura revertiría la primera sin avisar.
- **Como mucho 3 o 4 agentes en paralelo**, y nada de compilar con agentes en vuelo.
- **Resend envía de verdad desde local:** los correos se prueban solo con buzones propios.

## 1. Punto de partida (auditoría del 9-dic)

| Fase | Estado | Lo que falta |
| :-- | :-- | :-- |
| Fase C / Fase 1 (datos y dinero) | ✅ 93 % | `academia_asignar_horario` (va con A3b). Los 8 criterios del §3.3 no tienen registro |
| A2 · Admin de EY | 🟡 85 % | 1. Administrador en el mismo alta. 2. Invitación que se acepta al registrarse. 3. Ingresos en su moneda. 4. Cambiar de administrador deja la academia huérfana. 5. Nadie escribe `pending_changes` |
| A3 · Portal `/academia` | 🔴 10 % | Solo la puerta. 0 funciones `academia_*` y 0 pantallas |
| A3b · Agenda asignada | 🔴 0 % | Todo |
| A4 · Público y alumno | 🔴 15 % | Privadas visibles en el catálogo general para el alumno de la lista, etiqueta, directorio, «Mis academias», checkout, invitación |
| Correos NTF-40 a NTF-50 | 🔴 1 de 11 | Solo NTF-40 |
| A5 · Estadísticas | 🔴 0 % | Todo |
| Fase I · Grupales de academia | 🔴 0 % | Todo, **y necesita el visto bueno de Emilio** |
| QA integral | 🔴 0 % | Todo |

**Dos agujeros que ya existen hoy** (y como academias llegó a `main` el 24-oct, también en producción):
- **Las ofertas no protegen a la academia de su propio tutor.** `products_insert/update/delete_own` (`20260709120000:48-57`) solo miran `tutor_id`, así que un tutor de academia puede cambiar por la API el precio, la visibilidad o el estado de las ofertas de su academia.
- **Una academia suspendida sigue saliendo en público.** `products_select_public` (`20261009170100:297-305`) no mira `academies.status`, así que sus ofertas públicas siguen en el catálogo y en el sitemap. Va contra RA-20.

Los dos se cierran en el **Lote 1** y quedan en dev como todo lo demás. Si se quieren llevar antes a producción, es una decisión aparte (§2, D-9).

## 2. Decisiones para Emilio (antes del lote que bloquean)

| # | Pregunta | Por qué no está en el .md | Bloquea | Propuesta por defecto |
| :-- | :-- | :-- | :-- | :-- |
| D-1 | **Administrador sin otro rol:** ¿entra directo a `/academia` al iniciar sesión? | El .md solo dice que el enlace aparece en el menú | L1 | Sí: `/academia` es su inicio |
| D-2 | **Reserva asignada, de pago y reasignada:** ¿manda RA-16 (el alumno cancela al 100 %) o RA-24 (una obligatoria no la cancela el alumno)? | Las dos reglas chocan en ese caso | L2, L3 | Manda RA-16: la reasignación abre la cancelación al 100 % |
| D-3 | **«Hasta que empiece la sesión» en un paquete**: ¿la primera sesión pendiente o la primera del paquete? | RA-16 no lo precisa | L2 | La primera sesión pendiente |
| D-4 | **Precio de una asignación:** ¿por sesión × N? ¿Y qué pasa con un paquete si N no coincide? ¿Hay tope de sesiones? | El .md dice «reserva tipo paquete» y nada más | L3 | Por sesión y por hora: precio × N. Paquete: se rechaza si N ≠ sesiones del paquete. Tope de 52 |
| D-5 | **Payout del administrador por Stripe:** hoy Stripe guarda la cuenta en `tutor_profiles` y el administrador no tiene esa fila. ¿Basta con PayPal, Wise y dLocal, o se habilita Stripe? | El §5 pide «verificarlo», sin decidir | L2 | Sin Stripe para la academia en esta versión; se avisa en pantalla |
| D-6 | **Grupales de academia (Fase I):** visto bueno para ampliar RA-24. Además, **el código contradice al PLAN §13.2**, que dice «no hace falta tocar el motor»: `abrir_clase_grupal` no copia `academy_id` a la clase nacida, y sin tocarla el dinero iría al tutor | Lo exige el propio plan | L6 | — |
| D-7 | **¿El tutor de academia necesita el interruptor de grupales (RG-18)**, o le basta con ser de la academia? | RG-18 y RA-05 no se cruzan | L6 | Le basta con ser de la academia |
| D-8 | **Ficha `/tutores/<slug>` del tutor de una academia suspendida:** ¿404? Y en una asignada gratuita, ¿se suprime la confirmación estándar NTF-09 para no mandar dos correos? | Sin regla | L4, L3 | 404, y sí se suprime |
| D-9 | **Los dos agujeros del §1:** ¿esperan a la aprobación final o suben antes a producción como arreglo de seguridad? | Choca con «todo en dev» | L1 | **Decide Jose** |

## 3. Los lotes

Orden: **L1 → L2 → (L3 ∥ L4) → L5 → L6 → L7**. L3 y L4 pueden ir en paralelo y solo comparten `app-sidebar.tsx`, que toca primero L3. Cada lote **se cierra en dev y se verifica** antes de empezar el siguiente.

### Lote 1 · Cimientos del portal y cierre de A2 (6–7 días)

**Objetivo:** A2 al 100 %, la capa completa de funciones `academia_*`, las invitaciones de punta a punta y las cuatro pantallas de «gente y perfil» del portal.

**Migraciones (dev):**
1. **La puerta y las lecturas.** `academia_puerta(p_academy)` es interna: deja pasar a `owner_id = auth.uid()` con la academia no suspendida, o a `has_role('admin')`. Encima van `academia_ficha`, `academia_resumen`, `academia_tutores`, `academia_alumnos`, `academia_ofertas`, `academia_horarios`, `academia_peticiones`, `academia_reservas(p_academy, p_filtros jsonb)`, `academia_ingresos(p_academy, p_desde, p_hasta)` y `mi_academia()`. Todas `security definer` con `search_path = ''`, `revoke` a `anon` y `grant` a `authenticated`. **No se abre RLS en ninguna tabla** (§5).
2. **Las escrituras de gente y perfil:** `academia_proponer_perfil` (solo escribe `pending_changes`, RA-06), `academia_invitar_alumnos`, `academia_baja_alumno`, `academia_invitar_tutor` (con el rechazo de RA-03), `academia_editar_tutor` y `academia_baja_tutor` (RA-17: pausa sus ofertas y marca `needs_reassignment` en las reservas futuras).
3. **Un solo aterrizaje de invitaciones.** `aterrizar_invitaciones_academia(uid, email)`:
   - administrador → pasa a ser `owner_id` y la academia de `draft` a `active`;
   - alumno → queda `active` con su `profile_id`;
   - tutor → recibe su `tutor_profiles.academy_id` y queda pendiente de identidad.

   La llaman `handle_new_user` y `notify_email_confirmed`, **dentro de `begin … exception`**, porque un fallo bloquearía las altas de todos los usuarios. `aceptar_invitacion_de_academia` pasa a delegar en ella.
4. **El administrador no deja huérfana a la academia.** `admin_asignar_administrador` mantiene al administrador actual hasta que el nuevo acepta. `admin_academias` se recrea con drop + create (regla 12) para devolver los ingresos por moneda.
5. **Storage:** política sobre `avatars/academies/<id>/` para el owner. Lleva nombre de archivo único y niega pisar el logo o la portada publicados, porque el bucket es público.
6. **Los dos agujeros del §1:** `products_*_own` excluye las ofertas con `academy_id`, y las lecturas públicas excluyen las academias suspendidas.
7. `expire_stale_bookings`: la rama `pending_acceptance` también respeta `mandatory`. Tras aplicarlo se revisa `cron.job_run_details` por `jobname` y `status` (regla 11).

**Pantallas:**

| Pantalla | Equivalente | Qué hace |
| :-- | :-- | :-- |
| Admin · alta y edición de academia | `admin/academias` actual | Administrador por correo **en el mismo alta**. Ingresos en su moneda |
| Shell del portal + enlace «Mi academia» | `tutor-shell.tsx` + `app-sidebar.tsx` | Menú lateral del portal. El enlace se resuelve en servidor dentro del `Promise.all` de `(app)/layout.tsx` (regla 13). Franja «Estás viendo como EY» en el modo «Ver como» |
| `/academia` · Resumen | `tutor/page.tsx` | Pendientes: días libres, «Sin tutor», invitaciones, perfil en revisión |
| `/academia/perfil` | `tutor/onboarding` (campos de perfil) + `avatar-upload.tsx` | Guarda en `pending_changes` y muestra «En revisión» o el motivo del rechazo |
| `/academia/tutores` | lista: `tutor/reservas/page.tsx` · ficha: `tutor/alumnos/[id]/page.tsx` | Invitar, ver estados (invitado → identidad → activo), editar la ficha pública, dar de baja |
| `/academia/alumnos` | ídem | Pegar correos (uno por línea), ver vinculados e invitados, dar de baja |

**Correos:**
- **NTF-41** (tutor invitado) y **NTF-42** (alumno sin cuenta) van **directos por Resend**, como NTF-40, porque la cola no admite destinatarios sin cuenta. El token se lee con el cliente de servidor.
- **NTF-43** (alumno con cuenta), **NTF-44** (perfil aprobado o rechazado) y **NTF-48** (reservas «Sin tutor») van por la cola. NTF-43 lleva a `/mis-academias` y NTF-48 a `/academia/reservas`.

**Criterios de aceptación** (REQUERIMIENTOS §3.3, §4 y §5):
- Los **8 criterios de la Fase 1**, ejecutados en SQL con transacción revertida en `scripts/qa/academias.sql` y registrados en `docs/QA-LANZAMIENTO.md`.
- El admin crea una academia con un correo sin cuenta → llega NTF-40 → al registrarse, ese administrador queda como `owner_id` y la academia pasa a `active`.
- Un cambio de perfil no se ve en `/academias/<slug>` hasta que se aprueba.
- **El administrador de la academia A no puede leer nada de la B** llamando a cada función `academia_*` con el id de B: se prueba una por una.
- Un tutor de academia no puede cambiar el precio de una oferta de su academia por la API.

### Lote 2 · Portal de la academia: operación (6–8 días)

**Objetivo:** Horarios, Ofertas, Reservas, Chat e Ingresos del §5, más NTF-45 a NTF-47. **Este lote es el dueño único** de las políticas de `availability_*`, de `pedir_dia_libre` y de la reescritura de `politica_de_baja` y `proponer_reagenda`; L3 la reutiliza.

**Migraciones (dev):**
1. **Horarios:**
   - `academia_guardar_horario` sobre `availability_rules` y `availability_exceptions`, sin borrar y reinsertar las reglas, porque el `on delete cascade` vaciaría `product_availability_rules` en silencio.
   - Cierre de escritura al tutor de academia **solo** si `tutor_profiles.academy_id is not null`, para no romper al tutor independiente.
   - `tutor_pedir_dia_libre` y `academia_resolver_peticion` (RA-14: si se acepta, crea el bloqueo).
2. **Ofertas:** `academia_guardar_oferta` y `academia_estado_oferta`. Comprueban RA-22 (sin comisión solo precio 0), `allow_public_offers` y que el tutor sea activo de la academia, y filtran `group_template_id is null`.
3. **Reservas:**
   - **Reasignar** (`academia_reasignar_reserva`, RA-15/16): nueva columna `reassigned_from` **sin FK**, para no crear la tercera FK de `bookings` a `profiles` que daría `PGRST201` (regla 10).
   - **Revisar a los que sacan el tutor de `products.tutor_id`** en vez de `bookings.tutor_id`: sala de Daily, reseñas, `conversation_of_booking`, recordatorios.
   - **Google Calendar:** borrar el evento del tutor anterior y crear el del nuevo.
   - **Cancelar** (RA-18, 100 %) y **reagendar** como parte tutor: `politica_de_baja` y `proponer_reagenda`/`responder_reagenda` reconocen al owner. **En SQL revertido se prueba que alumno y tutor independientes devuelven exactamente lo mismo que antes**, porque es dinero de todas las reservas.
   - Reagendar o cancelar limpia `needs_reassignment` (RA-17).
4. **Chat:** `academia_conversaciones` y `academia_mensajes`, de solo lectura y sin `mark_conversation_read`.
5. **Ingresos y «Mis cuentas» para el owner sin fila en `tutor_profiles`:**
   - Se ajustan `upsert_payout_account`, el destino manual, la preferencia de riel, `riel-viable.ts`, `/api/cron/payouts-process` y el callback de PayPal (que hoy vuelve siempre a `/tutor/payouts`).
   - El país de cobro sale de `academies.payout_country`. Stripe queda según D-5.
   - La comisión de EY se lee de `payments.platform_fee_amount`: `commission_pct` es **la parte de la academia** y la cifra saldría invertida.

**Pantallas:**

| Pantalla | Equivalente | Qué hace |
| :-- | :-- | :-- |
| `/academia/horarios` | `tutor/availability` (`AvailabilityManager`, `ExceptionsManager` con una prop `guardar`) | Semana por tutor + bandeja de peticiones (aceptar o rechazar, copiando el patrón de `booking-actions.tsx`) |
| `/academia/ofertas` | `tutor/products` (lista + formulario) | Tres controles independientes (RA-23). «De pago» desactivado con su motivo si no hay comisión. «Pública» solo con permiso de EY |
| `/academia/reservas` | `tutor/reservas` | Filtros por tutor, estado, fecha y oferta. Acciones de reasignar, reagendar y cancelar |
| `/academia/chat` | visor de chat del admin, sin caja de respuesta | Solo lectura |
| Aviso RA-19 en el chat | `components/chat/*` | «{Academia} puede ver esta conversación», en los dos lados |
| `/academia/ingresos` | `tutor/payouts` + `metodos-de-cobro.tsx` | Cobrado, comisión de EY, neto, pendiente y órdenes de pago; debajo, «Mis cuentas» |

**Correos:** NTF-45 (día libre pedido), NTF-46 (petición resuelta) y NTF-47 (reasignada: al alumno, y si es de pago, «puedes cancelar con el 100 %»; a los dos tutores).

**Criterios de aceptación (§5):**
- Un tutor de academia no escribe en `availability_rules`, ni por la pantalla ni por la API.
- Al reasignar una reserva pagada, el alumno puede cancelarla con el 100 %; al reasignar una gratuita, no aparece esa opción.
- El Google Calendar de los dos tutores se actualiza solo tras reasignar.
- El tutor independiente sigue editando su agenda igual que antes, comprobado en build.

### Lote 3 · Panel del tutor de academia + A3b agenda asignada (6 días) · en paralelo con L4

**Objetivo:** el bloque «Panel del tutor de academia» del §5, más A3b (RA-24/25, NTF-49/50).

**Panel del tutor de academia** (el mismo `/tutor`, sin pantallas nuevas):
- Aviso «Das clases con {Academia}».
- **Ocultos:** Mis pagos, crear o editar mentorías (además se cierran `products/new` y `products/[id]/edit`), nivel, referidos y el tipo «Clase grupal» (RG-21). También el menú de carga de `tutor/loading.tsx`.
- **Disponibilidad en solo lectura** con «Pedir día libre». Usa la función del L2.
- **Onboarding y verificación que solo piden `id_document`** (RA-04), y desde ahí se llama al aterrizaje del L1. Así se cierra el camino del tutor invitado sin cuenta: correo → registro → tutor de la academia → identidad → activo.

**A3b · Agenda asignada:**
- **Migración:**
  - `academia_asignar_horario(p_academy, p_datos)` crea una reserva tipo paquete con todas las sesiones mediante `create_booking_line` con la marca de asignada, que va con drop + create (regla 12) y vuelve a fijar los `grant`.
  - La reserva nace gratuita o en `pending_payment`, siempre con `mandatory = true`.
  - Si alguna fecha choca, la función devuelve la lista de conflictos y no crea nada.
  - `academia_editar_asignacion` mueve o cancela solo las sesiones futuras; si estaba pagada, reembolsa como cancelación del tutor.
  - `academia_asistencia` devuelve las sesiones completadas frente a las ausencias; A5 la reutiliza.
  - Precio según D-4.
- **Pantallas:**
  - «Asignar horario» y las asignaciones del alumno dentro de `/academia/alumnos/[id]`. Equivalente: `ExceptionsManager` + chips de día de `availability-manager.tsx` + `SearchableSelect`/`FieldError`, **no** el asistente de `product-form.tsx`.
  - En «Mis reservas» del alumno: «Clase obligatoria · {Academia}», sin cancelar ni reagendar, y pagar desde ahí (RA-25). El checkout ya no cuenta la retención desde `created_at` para estas reservas.
- **Correos:** NTF-49 (horario asignado, con el enlace de pago si es de pago) y NTF-50 (horario cambiado o cancelado).

**Criterios de aceptación:**
- La academia asigna lunes y miércoles durante 4 semanas: se crea una reserva con 8 sesiones. Si un hueco choca, no se crea nada y se listan las fechas.
- El alumno no puede cancelar ni reagendar esas sesiones.
- Una asignada de pago no caduca y la academia la ve «Pendiente de pago».
- El tutor de academia no ve Mis pagos ni crear mentorías, y su onboarding solo pide identidad.

### Lote 4 · A4: lo público y el alumno (4–5 días) · en paralelo con L3

**Migraciones (dev):**
- RLS de `products`: las privadas las ve solo quien debe verlas, y las de una academia suspendida no las ve nadie del público (cierra lo que el L1 deja preparado).
- Vistas públicas con `security_invoker = true` y columnas explícitas: `tutors_public` sin tutores de academia, y la marca de academia disponible para la tarjeta.
- Función del aviso RA-07: «Esta clase es solo para alumnos de {academia}».

**Pantallas:**

| Pieza | Equivalente | Qué hace |
| :-- | :-- | :-- |
| Las consultas a `products` en `src/` (≈35) | — | Una por una: el catálogo general filtra `visibility = 'public'`, porque **la RLS no basta: al alumno de la lista le saldrían las privadas** (§6) |
| Tarjeta y ficha de mentoría | `product-card.tsx` y la ficha actual | «{Academia} · con {tutor}», el aviso RA-07 y sin «Regalar» (RA-13) |
| `/academias/<slug>` | la página actual + la ficha `/tutores/[id]` | Portada, enlace a políticas, privadas solo para la lista y 404 si está suspendida |
| `/tutores` y `/tutores/<slug>` | actuales | El directorio sin tutores de academia. La ficha muestra solo las ofertas públicas de su academia, con la marca. Si la academia está suspendida, según D-8 |
| Checkout | el checkout actual | «Al reservar aceptas los Términos de Enséñame Ya y las políticas de {Academia}». Sin créditos ni regalo |
| `/mis-academias` + bloque en `/app` + menú | «Mis reservas» (`(app)/reservas`) | Las academias del alumno y sus ofertas privadas |
| Enlace de invitación | Route Handler nuevo `/api/academias/invitacion/<token>` | Lleva al registro con el correo ya escrito o, si hay sesión, a «Mis academias». La plaza se vincula **por correo confirmado**, no por token, para que reenviar el enlace no sirva |
| `sitemap.ts` | — | Con cliente anónimo (si no, una sesión cachearía las privadas). `npm run check:seo` en verde |

**Criterios de aceptación (§6):**
- Un alumno de la lista ve la privada en «Mis academias» y en la página de la academia, **no** en `/classes` ni en `/search`.
- Un anónimo recibe el aviso RA-07.
- Una academia suspendida da 404 y sus ofertas desaparecen del catálogo y del sitemap.
- Los tutores de academia no salen en `/tutores`.

### Lote 5 · A5: estadísticas (2–3 días)

- **Migración:**
  - `bookings.cancelled_by`: hoy no existe y sin ella no se sabe quién cancela.
  - `academia_estadisticas(p_academy, p_desde, p_hasta, p_tutor default null)` con todo el §8:
    - ingresos: bruto **sin el 5 % del alumno**, comisión de EY desde `platform_fee_amount` y neto;
    - reservas por estado, cancelaciones por quién y ausencias;
    - alumnos de la lista frente a los que llegan por el marketplace;
    - ocupación de los tutores, calificación media y la asistencia de A3b.
  - `admin_comparativa_academias`.
- **Pantallas:**
  - Un componente compartido sacado de `admin/stats/page.tsx`.
  - `/academia/estadisticas`, con envoltura copiada de `tutor/page.tsx`, más los KPI en el Resumen.
  - `/admin/academias/estadisticas`, con la comparativa y la comisión total, y un bloque en la ficha.
- **Criterio:** las cifras cuadran con un cálculo a mano en SQL sobre las cuentas sembradas. El histórico anterior a `cancelled_by` sale como «sin dato».

### Lote 6 · Fase I: grupales dentro de academias (3–4 días) · ⛔ solo con D-6

- **Migración:** se parte de la **versión viva** de cada función: `products_guarda_grupal` y `abrir_clase_grupal` están en `20261024120000`, **no** en la que citaba la primera auditoría, y `create_booking_line` en la versión que deje el L3. Se retira RG-21 y **`abrir_clase_grupal` copia `academy_id` a la clase nacida**, porque si no, el dinero va al tutor.
- **Pantallas:**
  - Ofertas grupales en el formulario de L2.
  - Asignar varios alumnos a una grupal.
  - Reasignar el tutor de una grupal, que mueve todas sus reservas con NTF-47. Ojo: genera N llamadas a Google Calendar sin reintento, y el hilo grupal tiene que reconocer al tutor nuevo.
  - El tutor de academia ve sus grupales sin poder crearlas. Equivalente: `tutor/clases-grupales/[id]`.
- **Criterio (PLAN §13.2):** una academia publica una grupal privada de pago con 4 alumnos de su lista. El dinero llega a `build_payout_for_academy`, no al tutor. Un alumno fuera de la lista no la ve. Reasignar avisa a los 4 alumnos y a los dos tutores.

### Lote 7 · QA integral (3–4 días)

- **Cuentas sembradas en dev**, tipo Doc 34: una academia con administrador, dos tutores y cinco alumnos en lista, más un alumno fuera de la lista y un tutor independiente para comparar.
- **SQL revertido** en `scripts/qa/academias.sql`: la matriz de RLS de academias, el aislamiento A/B, el dinero y el invariante `gross = platform_fee + tutor_net + service_fee`. Se registra en `docs/QA-LANZAMIENTO.md`.
- **Recorrido en el navegador** contra build, con todos los criterios de los lotes 1 a 6, en escritorio y en móvil (Safari iOS y Chrome Android).
- **Galería de capturas lado a lado** de cada pantalla nueva con su equivalente: es la prueba del punto 2 del §0.
- `npm run typecheck`, `lint`, todos los `check:*` y la revisión de los crons de academias en `cron.job_run_details`.
- **Entregable:** un informe para Jose con la matriz en verde → **aprobación → recién ahí se planifica el paso a producción**.

## 4. Una función, un dueño

| Objeto | Dueño | Los demás… |
| :-- | :-- | :-- |
| `academia_puerta` y todas las lecturas `academia_*` | L1 | las llaman |
| `aterrizar_invitaciones_academia`, `handle_new_user`, `notify_email_confirmed` | L1 | L3 (onboarding) y L4 (enlace) la invocan |
| Políticas de `products` (`*_own`) | L1 | L4 solo toca la de **lectura** |
| Políticas de `availability_*` y `tutor_pedir_dia_libre` | L2 | L3 solo hace la pantalla |
| `politica_de_baja`, `proponer_reagenda`, `responder_reagenda` | L2 (una migración) | L3 reutiliza la rama del owner |
| `create_booking_line` | L3 | L6 parte de la versión del L3 |
| `abrir_clase_grupal`, `products_guarda_grupal` | L6 | — |
| `app-sidebar.tsx` | L1 lo crea; L3 → L4, en ese orden | — |
| Plantillas de correo | cada lote, las suyas | NTF-45 la escribe L2 antes de que nadie la encole |

## 5. Estimación y calendario

| Lote | Días |
| :-- | :-- |
| L1 · Cimientos + A2 | 6–7 |
| L2 · Operación del portal | 6–8 |
| L3 · Tutor de academia + A3b | 6 |
| L4 · A4 público y alumno (en paralelo con L3) | 4–5 |
| L5 · A5 estadísticas | 2–3 |
| L6 · Fase I (si hay D-6) | 3–4 |
| L7 · QA integral | 3–4 |
| **Total** | **30–37 días hábiles**, o **26–32** si L3 y L4 van en paralelo |

Con agentes, el código sale más rápido que esto. **El cuello de botella es la verificación** (SQL revertido, build y capturas), y esa no se recorta.

- **Hito práctico:** con L1 + L2 + L4, una academia ya puede publicar y cobrar (equivale al H6 del plan original).
- **Hito final:** con L3, L5, L6 y L7 queda el 100 %.
- **Diciembre:** del 21-dic al 4-ene no hay lanzamientos con clientes. Este calendario no cambia eso, porque todo queda en dev.

## 6. Riesgos principales

| Riesgo | Mitigación |
| :-- | :-- |
| Un fallo en el aterrizaje de invitaciones bloquea **todas** las altas | `begin … exception` + `raise warning`, y una prueba de alta normal tras cada push |
| Tocar `politica_de_baja` o `proponer_reagenda` cambia el dinero de **todas** las reservas | SQL revertido: los casos de alumno y tutor independientes antes y después tienen que dar idéntico |
| Refactorizar `AvailabilityManager` rompe al tutor independiente | Verificación en build con un tutor independiente |
| «Mis cuentas» más acoplado a `tutor_profiles` de lo previsto | Inventario ya hecho (§3, L2.5). D-5 recorta Stripe |
| Embeds ambiguos (`PGRST201`) | `reassigned_from` sin FK. Embeds desde `bookings` con la FK nombrada. **Se mira el `error`** en toda consulta que alimente una lista |
| Un cron que falla en silencio | Tras L1 y L3, agregar `cron.job_run_details` por `jobname` y `status` |
| Correos reales desde local | Solo buzones propios |
| Dos sesiones en el mismo árbol | Stage por fichero. Nada de `db push --include-all` a ciegas |

## 7. Fuera de alcance

El §9 de `REQUERIMIENTOS.md`, tal cual: cuenta de empresa, varios administradores, un tutor en varias academias, marca blanca, facturar cuotas B2B, alta por CSV, referidos de academia y registro público. **Tampoco entra** Clasificados para tutores de academia, ni que el tutor de academia edite su perfil público: la edición la hace la academia (§5 Tutores).

## 8. Ejecución

### Lote 1 · 9-dic-2026 · ✅ en `dev` (commit `dc55c9a`)

**Migraciones aplicadas a dev y registradas en `schema_migrations`:**
- `20261209160000` · la puerta y las lecturas del portal;
- `20261209160100` · las escrituras de gente y perfil;
- `20261209160200` · la invitación aterriza sola;
- `20261209160300` · storage y los dos huecos de seguridad;
- `20261209160400` · NTF-44 al aprobar o rechazar el perfil;
- `20261209160500` · `academia_tutor`, la ficha del tutor que todavía está en revisión.

**Verificado:**
- Pruebas SQL en `docs/QA-LANZAMIENTO.md` §2.6, todas en PASS.
- Typecheck, lint, los 23 `check:*` y `npm run build`.
- En el navegador contra el build (puerto 3008), con «Ver como» desde el admin: Resumen, Perfil, Tutores, la ficha del tutor, Alumnos y el alta en el admin. Capturas al lado de `/tutor/reservas`, en escritorio y en móvil. Sin errores en la consola ni en el servidor.
- El catálogo público sigue mostrando sus 33 mentorías como anónimo.

**D-1 aplicada con su propuesta por defecto:** el dueño de una academia, sin otro rol, entra a `/academia` (`pickHome`). Está conectada en el login, el callback, `destinoDeUsuario` y el estado del visitante, y cubierta por `check:rutas`.

**Pendientes que pasan a otros lotes:**

| Pendiente | Lote |
| :-- | :-- |
| Tablas hijas de `products` abiertas al tutor de academia | L2 (Ofertas) |
| Destino de NTF-48 → `/academia/reservas` cuando exista | L2 |
| «Nueva mentoría» visible al tutor de academia. La bienvenida NTF-25 le dice «te faltan dos pasos». La baja de academia le manda el correo genérico de «suspendido» (NTF-03) | L3 (panel del tutor de academia) |
| `aceptar_invitacion_de_academia` para quien ya tenía cuenta, en `/mis-academias` y en el panel del tutor | L3 / L4 |
| `/signup?invitacion=<token>`: resolver el token en servidor y escribir el correo | L4 |
| NTF-43 sin el nombre de la academia en el payload (el texto genérico funciona) | L4 |
| No se puede retirar una propuesta de perfil ni quitar el logo; el color de marca es texto libre | Menor; se decide en QA (L7) |
| En «Ver como», el esqueleto de carga pinta el menú sin `?a=` | Menor; L7 |
| Invitar 200 alumnos de una vez puede pasar el tope de 60 s del handler: hay que medirlo | L7 |
| No se probó de punta a punta con el login real de un owner: solo con «Ver como» y los checks | L7 (cuentas sembradas) |

### Lote 2 · 9-dic-2026 · ✅ en `dev`

**Migraciones aplicadas a dev y registradas:**
- `20261209170000` · horarios y días libres;
- `20261209170100` · ofertas, chat y tablas hijas de `products`;
- `20261209170200` · reasignar, reagendar y cancelar (dinero);
- `20261209170300` · ingresos y cuentas del owner;
- `20261209170400` · la baja retira lo pendiente;
- `20261209170500` · las lecturas que pidieron las pantallas.

**Pantallas:**
- Portal: `/academia/horarios`, `/academia/ofertas`, `/academia/reservas`, `/academia/chat` y `/academia/ingresos`.
- Tutor de academia: agenda y paso 4 del onboarding en solo lectura, con «Pedir día libre».
- Aviso RA-19 en el chat.
- Correos NTF-45 a NTF-47; NTF-48 ahora apunta a `/academia/reservas`.

**Verificado:** QA en `docs/QA-LANZAMIENTO.md` §2.7. Typecheck, lint, todos los `check:*` y build pasan, y las pantallas se revisaron en el navegador.

**Pendientes:**

| Pendiente | Lote |
| :-- | :-- |
| Reagendar una reserva reasignada ofrece los huecos del tutor **original** del producto (`get_available_slots` mira `products.tutor_id`) | L3 (lo decide el modelo de agenda) |
| «Reasignar» en «Ver como»: confirmar que el admin de EY pasa la puerta en la pantalla, o esconder el botón | L7 |
| Comprobar en el build que el tutor independiente edita su agenda igual que antes | L7 (o al iniciar L3) |
| Recorrido de reasignar y reagendar desde la pantalla, con una reserva real | L7 (cuentas sembradas) |
| En dev, MX exige «sucursal» (`payout_country_rules.requires_branch = true`) aunque la CLABE la lleva dentro. Viene de antes y bloquea a cualquier tutor mexicano | Revisar dev y prod aparte |
| Invitar 200 alumnos y el tope de 60 s | L7 |

### Lote 3 · 9-dic-2026 · ✅ en `dev`

**Migraciones aplicadas a dev y registradas:**
- `20261209180000` · agenda asignada. `create_booking_line` cambia de firma con drop + create, y sus tres llamantes siguen pasando el invariante. También `confirm_payment` (un cobro fallido no cancela una asignada), `notify_*` (D-8) y `proponer_reagenda` (reasignada → agenda del tutor nuevo).
- `20261209180100` · el tutor de academia: RA-04, sin NTF-03 en la baja, invitación con una cuenta existente, `mi_academia_de_tutor`.
- `20261209180200` · el nombre de la academia en NTF-49 y NTF-50.

**Pantallas:**
- «Horario asignado» en `/academia/alumnos/[id]`: asignar con previsualización, asistencia, mover y cancelar.
- Panel del tutor de academia: aviso, menú recortado **en todo `(app)`**, crear y editar mentorías cerrados, verificación con solo la identidad, aceptar invitaciones.
- Alumno: «Clase obligatoria · {Academia}» con «Pagar» en `/reservas` y `/app`, y una asignada no caduca en el checkout.
- `<Reagendar>` pide `huecos_de_la_sesion`.
- Correos NTF-49 y NTF-50, y la bienvenida NTF-25 de academia.

**Verificado:** QA en `docs/QA-LANZAMIENTO.md` §2.8. Typecheck, lint, los 23 `check:*` y el build pasan.

**Pendientes:**

| Pendiente | Lote |
| :-- | :-- |
| Ver en pantalla el lado del alumno y el del tutor de academia (hace falta iniciar sesión con esas cuentas) | L7 o ahora, con sesión |
| ¿NTF-50 también al tutor? ¿Reembolso parcial al cancelar sesiones sueltas de una asignación pagada? Hoy solo se deja cancelarla entera | Emilio |
| Un tutor reinvitado y reaprobado no recibe el segundo NTF-03 «aprobado» (la clave de idempotencia es de por vida) | Emilio |
| `src/app/(app)/tutor/layout.tsx` quedó vacío (solo devuelve `children`): borrarlo | limpieza |

### Lote 4 · 9-dic-2026 · ✅ en `dev`

**Migraciones aplicadas a dev y registradas:**

`20261209190000` · lo público:
- `products_select_academia`: la lista solo ve las activas de una academia activa.
- `tutors_public` sin tutores de academia.
- `acceso_a_la_oferta` (RA-07).
- `home_testimonials` y `academies_public` solo con lo público.

`20261209190100` · las vitrinas vuelven a independientes:
- Las academias sin administrador, sin lista y sin ofertas propias sueltan a sus tutores y pasan a `draft`.
- Las detecta por esas tres condiciones, no por nombre, así que en prod se aplica igual.

**Pantallas:**
- Las superficies públicas filtran `visibility = 'public'` explícitamente (§6): catálogo, búsqueda, home, categorías, ficha del tutor, sitemap y regalar.
- El sitemap usa un cliente anónimo.
- Tarjeta «{Academia} · con {tutor}».
- Aviso RA-07 en `/mentorias` y en `/reservar`.
- Sin «Regalar» ni créditos en ofertas de academia (RA-13).
- D-8 en `/tutores/<slug>`.
- `/academias/<slug>`: políticas, «Solo para alumnos», y un panel de reserva sin las asignadas ni las de una academia sin acuerdo.
- `/mis-academias`, su bloque en `/app` y su entrada en el menú.
- `GET /api/academias/invitacion/<token>`: el token va en una cookie httpOnly de 30 min y nunca en la URL de una página; `/signup` precarga el correo y la plaza se vincula por correo confirmado. Los correos NTF-41/42 apuntan ahí.
- Aviso legal de la academia en el checkout.

**Verificado:** QA en `docs/QA-LANZAMIENTO.md` §2.9. Typecheck, lint, los 23 `check:*` y el build pasan.

**Pendientes:**

| Pendiente | Lote |
| :-- | :-- |
| Ver con la sesión de un alumno de la lista: «Mis academias», «Solo para alumnos», el checkout sin créditos y el enlace de invitación | L7 o ahora, con sesión |
| La cookie `ey-invitacion` no se borra al terminar el alta: caduca sola a los 30 min. En un equipo compartido, `/signup` precargaría el correo del invitado anterior | L7 |
| El owner de una academia suspendida sigue viendo sus ofertas públicas en el catálogo (solo él) | aceptado |
| Entrar directo a `/reservar/<id>/checkout` de una oferta no reservable: lo para `create_booking_line`, sin el aviso con el motivo | L7 |
| `get_available_slots` podría enseñar los huecos de una privada a un anónimo | L7 |
| Texto del panel vacío en `/academias/<slug>`: dice «Este tutor…» | L7 |
| `home_stats` cuenta también a los tutores de academia | decidir |

### Lote 5 · 10-dic-2026 · ✅ en `dev`

**Migración `20261209200000`:** aplicada a dev y registrada.
- **`bookings.cancelled_by`.** Lo pone el trigger `bookings_quien_cancela` según `auth.uid()`, así que no hace falta tocar los ~70 sitios que cancelan. Sin sesión, es `sistema`. Lo anterior queda en null, que la pantalla muestra como «sin dato». Un `completed → refunded` no cuenta como cancelación.
- **`academia_estadisticas`**: devuelve todo el §8 y la asistencia de las asignadas. Admite periodo y tutor, y pasa por la puerta del portal.
- **`admin_comparativa_academias`**: solo para el admin.

**Pantallas:**
- `src/components/estadisticas/estadisticas.tsx` es el componente compartido; `admin/stats` lo usa sin cambiar lo que pinta.
- `/academia/estadisticas`, con su entrada en el menú.
- Bloque «Últimos 30 días» en el Resumen.
- `/admin/academias/estadisticas`, con la comparativa y la comisión total, y un bloque en la ficha.

**Verificado:** el QA está en `docs/QA-LANZAMIENTO.md` §2.10. Pasan typecheck, lint, los 23 `check:*` y el build.

**Pendiente (L7):** la ocupación no resta los bloqueos (`availability_exceptions`). Lo dice un comentario `ponytail` en la función.

### Lote 7 · 10-dic-2026 · ✅ en `dev` · informe para aprobación

**Veredicto:** academias, sin las grupales del L6, quedan listas para que Jose las apruebe. Nada pasa a producción sin esa aprobación (§0, regla 3).

**Migración `20261210120000`**, aplicada a dev y registrada:
- `get_available_slots` no da huecos de una oferta de academia a quien no puede verla (la regla es `acceso_a_la_oferta`).
- La ocupación de `academia_estadisticas` resta los bloqueos del tutor.

**Pantallas:**
- La cookie `ey-invitacion` se borra al terminar el alta.
- El checkout directo de una oferta no reservable explica el motivo.
- El panel vacío de `/academias/<slug>` habla de la academia.
- La carga del portal conserva `?a=` en «Ver como».
- Invitar alumnos va en tandas de 25 (el handler tiene 60 s y manda NTF-42 en serie).
- El tutor de academia ya no abre `/tutor/payouts` ni `/tutor/products` por URL, y no ve «Clasificados» (`proponer_clase` ya le exige una oferta sin `academy_id`).

**Cuentas de QA:** `supabase/seed/dev-academia-qa.sql` (owner, 2 tutores, 5 alumnos en lista, 1 fuera, 1 independiente).

**Verificado** (detalle en `docs/QA-LANZAMIENTO.md` §2.11):
- 536 casos SQL revertidos en verde, entre ellos la matriz de RLS nueva (265 celdas) y el invariante del dinero.
- Recorrido con sesiones reales de los cuatro roles, más anónimo y admin, en escritorio y a 375 px.
- Typecheck, lint, los 23 `check:*` y el build.
- `pg_cron` sin fallos.

**No cubierto:**
- Dispositivos reales (Safari iOS, Chrome Android): solo emulación.
- La galería de capturas lado a lado: la línea gráfica se comparó pantalla por pantalla en cada lote, no en una galería.
- Las tandas de 200 invitaciones con Resend de verdad: mandaría 200 correos reales.

**Para decidir (Jose):**

| Tema | Hoy |
| :-- | :-- |
| `home_stats` cuenta a los tutores de academia | los cuenta |
| El tutor de academia ve «Descargables», «Recursos para redes» y «Regalar» | visibles |
| Retirar una propuesta de perfil, quitar el logo, color de marca como texto libre | como está |
| La ocupación cuenta días anteriores al alta del tutor (sus reglas × días del periodo) | menor |

**Para Emilio:** la D-6 (desbloquea el L6), NTF-50 al tutor, el reembolso parcial de sesiones sueltas de una asignada, NTF-03 al reaprobar y `requires_branch` de MX.

**Limpieza:** borrar `src/app/(app)/tutor/layout.tsx`, que está vacío.

