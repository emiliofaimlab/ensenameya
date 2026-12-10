import { NextResponse } from "next/server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { adapterFor, chargeProvidersFor } from "@/lib/payments";
import type { ChargeResult, CobroRef, LineaDeCobro, PspProvider } from "@/lib/payments/port";
import type { Json } from "@/lib/database.types";
import { HOLD_POLICY } from "@/lib/policy";
import { ensureCustomer, esCustomerInexistente, siteUrl } from "@/lib/stripe";

import { cadenaDeCobro, nuncaLlego, porQueNadie, recorreLaCadena, type Salida } from "./cadena";

/**
 * EP-20 / PAC-01 · abre el checkout de Stripe para una reserva y devuelve su
 * `client_secret`, que es lo que el navegador necesita para montar el formulario
 * de pago en nuestra propia pantalla. Antes devolvía la URL de
 * checkout.stripe.com y se redirigía; el pago ya no sale del sitio.
 *
 * MN-01 · qué formulario se monta con ese secreto lo decide el `ui_mode` de la
 * Session, y eso vive en el adaptador (`lib/payments/stripe-provider.ts`), no
 * aquí. Este archivo no cambió con el paso a `ui_mode: 'form'` salvo en una
 * cosa, y es la importante: la VERSIÓN de la clave de idempotencia (abajo).
 *
 * Recibe una reserva YA creada. `create_booking` sigue llamándose desde el
 * navegador y no se mueve aquí: esa RPC resuelve al alumno con
 * `(select auth.uid())`, así que con `service_role` —que no tiene usuario—
 * fallaría. Además es la que congela el snapshot financiero, y cuanto menos se
 * toque, mejor.
 *
 * EL IMPORTE NO VIENE DEL CLIENTE, Y DESDE LOS CRÉDITOS SON DOS COLUMNAS. Se
 * lee de `payments.gross_amount` —lo que `create_booking` congeló al reservar—
 * MENOS `payments.credit_amount`, que es lo que `aplicar_credito` anotó ahí
 * (regla de oro 2). El espíritu no cambia: las dos salen de la base y ninguna
 * del navegador. Un checkout que acepta el precio que le manda el navegador es
 * un checkout regalado; uno que acepta el DESCUENTO que le manda el navegador
 * lo es exactamente igual.
 *
 * ⚠️ `gross_amount` NO BAJA al aplicar un crédito, y por eso la resta se hace
 * aquí y no allí: un crédito no descuenta el precio, cambia QUIÉN LO FINANCIA.
 * El tutor cobra su `tutor_net_amount` íntegro y la diferencia la pone la
 * plataforma o el regalo ya cobrado (`payments.funding_provider` /
 * `platform_funded_amount`, `20260912100000`).
 *
 * ── EL COBRO SE SELLA AL ABRIRLO, Y ESO ES UN CERROJO, NO UN APUNTE ─────────
 * Justo antes de abrir el cobro se llama a `marcar_cobro_abierto`, que escribe
 * en `payments` CUÁNDO se abrió y POR CUÁNTO (el importe lo saca ella de la
 * base). Sin esa marca, la secuencia «aplicar crédito → abrir el cobro por
 * `gross − credit` → quitar el crédito → pagar la Session vieja» deja la
 * reserva pagada entera **y el crédito otra vez disponible**: un acuñador de
 * crédito gratis e ilimitado desde una cuenta de alumno normal, sin carrera.
 * `aplicar_credito` y `quitar_credito` miran esa marca, y `confirm_payment`
 * concilia en profundidad lo cobrado contra `gross_amount − credit_amount`.
 * El porqué entero está en la cabecera de `20260912110000` (§3).
 *
 * ── EL COBRO TIENE RESPALDO, Y ESTE ES EL ÚNICO SITIO QUE PUEDE TENERLO ─────
 * `payment_routing_rules.charge_providers` es una LISTA ORDENADA desde
 * `20260903140000` (VE/CO `{stripe,dlocal}`, los ocho `{dlocal,stripe}`), que es
 * la regla 1 del §1 de `docs/PAGOS-Y-PAYOUTS.md`: «que un cobro no se pueda
 * abrir por una pasarela no debe dejar al alumno sin comprar». Hasta hoy esa
 * lista se leía y se usaba UN elemento — si el primero no podía, el checkout
 * devolvía 503 y ahí se acababa.
 *
 * `create_booking_line` no puede recorrerla y lo dice ella misma: congela
 * `charge_providers[1]` en `payments.provider` porque «aquí todavía no ha
 * cobrado nadie; el cobro se abre después, en el Route Handler, que es el único
 * que puede caerse al segundo de la lista». Esto es ese sitio.
 *
 * El orden de la cadena y —lo importante— CUÁNDO SE DEJA DE INTENTAR viven en
 * `./cadena.ts`, sin un solo import, para que `npm run check:cadena` los pueda
 * ejecutar. Resumen de la regla de parada: se cae al siguiente cuando el
 * candidato no pudo NI EMPEZAR (no es PSP, le falta credencial) o cuando el
 * puerto devolvió `{ok:false}` —que por contrato no creó nada—, y **se para en
 * seco cuando `charge()` LANZA**, porque entonces la petición pudo llegar y un
 * segundo cobro deja dos cobros vivos para la misma reserva.
 *
 * Devuelve `{ simulated: true }` cuando el ruteo del pago no es Stripe. Así el
 * interruptor sigue siendo el dato —`payment_routing_rules`— y no un flag
 * repartido por el código: mientras la regla diga `simulated`, el checkout de
 * hoy funciona igual que siempre.
 *
 * Los dos caminos devuelven además `retencionHasta`: el instante en que el
 * horario se libera solo si nadie paga (D-2 del §20.14). Va aquí y no en el
 * navegador porque se calcula sobre `bookings.created_at` y la ventana de
 * `expire_stale_bookings` — ver `RETENCION_MIN` más abajo.
 *
 * NO HABLA CON NINGÚN SDK. Desde el puerto de pagos (`lib/payments`), lo único
 * que este archivo sabe del proveedor es lo que el puerto expone: si abre cobro
 * remoto, qué credencial le falta y cómo se le pide un cobro. Lo que queda aquí
 * —la caducidad, la clave de idempotencia y el rescate del Customer perdido— se
 * queda a propósito: es política de ESTA reserva, no del proveedor.
 *
 * ── 🎁 Y DESDE EL REGALO, UN COBRO PUEDE NO TENER RESERVA ──────────────────
 *
 * «Regalar una mentoría» es una fila de `credits` con `source='gift'`
 * (`20260912110000` §10): quien regala paga el precio ÍNTEGRO por adelantado y
 * el destinatario agenda después, por el camino normal, financiando su reserva
 * con ese crédito. O sea que aquí hay un tercer sujeto de cobro, y es el primero
 * que **no cuelga de `payments`** — cuya `booking_id` es `not null unique` desde
 * `20260709140000:97`.
 *
 * Lo que eso cambia, punto por punto:
 *
 *   · EL IMPORTE sigue sin venir del navegador (regla de oro 2): sale de
 *     `credits.amount`, que congeló `comprar_regalo` en servidor con la misma
 *     aritmética de `create_booking_line`. Lo que cambia es la tabla, no la
 *     regla.
 *   · EL CERROJO es otro porque `marcar_cobro_abierto` solo acepta
 *     `booking_ids`. El hermano del regalo es `marcar_cobro_regalo_abierto`, y
 *     se llama con la misma incondicionalidad y el mismo abortar-si-falla.
 *   · EL RUTEO es el mismo dictado (§1): lo decide el país del PAGADOR, y quien
 *     paga un regalo es quien lo regala. `comprar_regalo` ya congeló
 *     `charge_providers[1]` en `credits.provider` leyendo
 *     `pais_de_cobro_por_zona(profiles.timezone)` del comprador, exactamente
 *     como hace `create_booking_line` con `payments.provider`.
 *   · `credits.provider` HACE LAS DOS FIGURAS —el snapshot y el «cobrador»— y
 *     eso es una simplificación real, no un atajo: `marcar_cobro_regalo_abierto`
 *     la mueve al candidato que de verdad abre el cobro, mientras que
 *     `payments.provider` necesita `set_charge_provider` porque `service_role`
 *     no tiene su `grant update`. De esa columna cuelga el `funding_provider`
 *     del payout cuando el regalo se canjee (§8.2), así que dejarla apuntando al
 *     preferido cuando cobró el segundo es dinero buscado en el balance
 *     equivocado.
 *   · NO HAY HORARIO RETENIDO: un regalo no crea reserva, ni `sessions`, ni toca
 *     la agenda del tutor. Por eso `retencionHasta` viaja en `null` y la
 *     caducidad del cobro se calcula de otra forma (ver `caducidadRegalo`).
 *
 * 🔴 Y LA COSTURA QUE HAY QUE CONOCER: **el regalo viaja por el puerto como
 * `{tipo:"booking", id:<credits.id>}`**. `CobroRef` (`lib/payments/port.ts`)
 * tiene dos variantes y ninguna es el regalo, así que el sujeto se transporta
 * por la que significa «uno suelto», con el id del CRÉDITO dentro. No es
 * gratis y conviene decir exactamente qué compra y qué cuesta:
 *
 *   · compra que los dos adaptadores sigan funcionando sin tocarlos — Stripe
 *     escribe el uuid pelado en `client_reference_id` y dLocal lo mete en su
 *     `order_id` con el prefijo `booking-`, que es lo único que
 *     `refDeOrdenExterna` sabe parsear de vuelta;
 *   · cuesta que la ETIQUETA del evento mienta al llegar al webhook. Por eso
 *     allí **el sujeto se resuelve contra la base y no contra la etiqueta**: se
 *     pregunta primero a `credits` si ese uuid es un regalo. Un uuid es de una
 *     tabla o de la otra, nunca de las dos, así que la pregunta no es ambigua —
 *     pero tiene que hacerse, y por eso está escrita en los dos webhooks.
 *
 * El día que `CobroRef` gane una tercera variante (`{tipo:"gift"}`), esto se
 * cae solo: el checkout la pone, los adaptadores le dan su formato y el webhook
 * deja de preguntar. Mientras tanto, la pregunta es el contrato.
 */

/**
 * X-02 · CUÁNDO DEBE MORIR LA CHECKOUT SESSION.
 *
 * Hasta hoy no se le ponía `expires_at`, así que vivía el default de Stripe:
 * 24 HORAS. La reserva, en cambio, la mata `expire_stale_bookings` en minutos
 * (`HOLD_POLICY.minutes`). O sea que durante casi un día entero quedaba un
 * formulario de pago abierto contra un horario que ya se le había dado a otra
 * persona.
 *
 * NO SE PUEDEN CUADRAR LOS DOS PLAZOS, y conviene decirlo claro porque parece
 * que sí. Por dos razones:
 *
 *   · Stripe EXIGE que `expires_at` esté entre 30 minutos y 24 horas desde la
 *     creación de la Session. Nuestra ventana es de 7 minutos — antes 20, y
 *     tampoco entonces. No hay valor legal que coincida.
 *   · Aunque subiéramos la ventana de reserva a 30 tampoco coincidirían: los
 *     dos relojes NO arrancan en el mismo instante. La reserva nace en
 *     `create_booking`, que dispara el navegador al elegir horario; la Session
 *     nace después, cuando la persona llega a la pantalla de pago. Siempre
 *     sobrevive a la reserva, y la diferencia depende de lo que tarde en
 *     rellenar el formulario. Alinearlos es un espejismo.
 *
 * DECISIÓN: se acepta el mínimo de Stripe y se **calcula desde la reserva**, no
 * desde ahora. El número sale de sumar el peor caso: lo que vive la reserva
 * (`HOLD_POLICY.minutes` + lo que tarde el pg_cron en pasar), más los 30 de
 * Stripe, más margen. No se sube la ventana de reserva porque cada minuto de
 * más es horario bloqueado por cada checkout abandonado, y eso lo paga el tutor.
 *
 * ⚠️ B-1 · 60 → 40, Y BAJA PORQUE BAJÓ EL HOLD. Los 60 salían de 20 min de
 * reserva + 5 de cron = 25, más los 30 de Stripe = 55, redondeado. Con V-3 el
 * hold es de 7 y el cron corre cada minuto, así que el peor caso es 8 + 30 = 38
 * → 40.
 *
 * Y no es cosmético: este número ES la ventana en la que alguien puede pagar
 * algo que ya se canceló. Dejarlo en 60 con un hold de 7 la habría estirado de
 * 35-40 minutos a 52-53 — justo lo contrario de lo que pedía la ficha. Con 40
 * queda en ~32, y no baja más porque el suelo duro de Stripe son 30: ese hueco
 * no se puede cerrar del todo, solo estrechar.
 *
 * Que sea DETERMINISTA por reserva no es un detalle estético: la clave de
 * idempotencia de la Session es la reserva, y Stripe devuelve error —no la
 * respuesta cacheada— si la misma clave llega con parámetros distintos. Un
 * `now + 30 min` cambiaría en cada recarga de la pantalla y rompería el
 * checkout con un error opaco. Aun así, el valor entra también en la clave (más
 * abajo) por si el suelo defensivo llega a actuar.
 *
 * El hueco que queda —de los ~8 minutos de la reserva a los 40 de la Session—
 * lo tapa el webhook: si el cobro llega con la reserva ya liberada, lo
 * reembolsa. Esto solo hace que ese caso sea raro; la red de seguridad es
 * `src/app/api/webhooks/stripe`.
 */
const CADUCIDAD_MIN = 40;
const MINIMO_STRIPE_MIN = 30;

/**
 * CUÁNTO TIEMPO SE LE RETIENE EL HORARIO AL ALUMNO — el número del contador.
 *
 * ⚠️ YA NO SE ESCRIBE AQUÍ: vive en `lib/policy.ts`, que es la copia que se
 * ENSEÑA del `p_payment_cutoff` de `expire_stale_bookings` (hoy en
 * `20260826120000`, pg_cron cada minuto dentro de la propia base). La fuente de
 * verdad sigue siendo la migración (regla de oro 5); si divergen, gana el SQL.
 *
 * Se movió porque hay DOS sitios que le prometen este plazo al alumno y tienen
 * que decir el mismo número: este contador y la línea de «Continuar al pago»
 * del selector de horarios. Con el número tecleado en cada sitio, el selector
 * llegó a prometer justo lo contrario de lo que hace el código.
 *
 * Se cuenta desde `bookings.created_at`, no desde ahora: la reserva ya existía
 * cuando esta pantalla se pintó —desde D-2 (§20.14) se crea AL LLEGAR al
 * checkout— y un contador que arrancara en la petición mentiría en cada
 * recarga.
 */
const RETENCION_MIN = HOLD_POLICY.minutes;

/**
 * ⚠️ VERSIÓN DE LOS PARÁMETROS DE LA SESSION — SÚBELA AL CAMBIARLOS.
 *
 * La clave de idempotencia se compone por reserva (`booking-<id>…`), y Stripe
 * NO devuelve la respuesta cacheada cuando la misma clave llega con parámetros
 * distintos: devuelve un error de idempotencia. O sea que el día que se
 * despliega un cambio en lo que se le manda a `charge()` —el `ui_mode`, el
 * `name_collection`, los métodos de pago, lo que sea— toda reserva que tuviera
 * un checkout abierto con la clave vieja empieza a fallar con un error opaco.
 *
 * Es un fallo que NO se ve en local ni en la preview, porque ahí no hay
 * Sessions viejas: solo aparece en producción y solo el día del despliegue.
 * Subir esta cadena hace que esas reservas abran una Session NUEVA en vez de
 * chocar, que es exactamente lo que queremos. Si acabaran pagándose las dos, el
 * webhook reembolsa la segunda (X-02).
 *
 * v2 · 2026-08-20 — MN-01/MN-02: `ui_mode: 'form'` y el titular opcional.
 * v3 · 2026-08-21 — D-3 (§20.14): la casilla de guardar tarjeta la pinta ahora
 *   Stripe (`saved_payment_method_options.payment_method_save`) y desaparece
 *   nuestro `setup_future_usage`. Son parámetros distintos para la MISMA
 *   reserva, así que sin esta subida toda Session abierta el día del despliegue
 *   chocaría contra su propia clave.
 * v4 · 2026-08-26 — V-4a (A-3 del Doc 22 §22.9): el titular de la tarjeta pasa
 *   de `optional: true` a `false`. Es un parámetro de la Session como los
 *   anteriores y le aplica la misma trampa.
 * v5 · 2026-08-27 — EY-176: los `line_items` pasan a construirse desde una
 *   LISTA (una por mentoría). Para una reserva suelta el objeto resultante es
 *   —hasta donde se puede leer— IDÉNTICO al de v4: una línea, mismo importe,
 *   mismo nombre, mismo `client_reference_id` pelado. Se sube igualmente, y a
 *   propósito: acertar no ahorra nada (subirla solo hace que una reserva con el
 *   checkout abierto abra una Session nueva, que es inofensivo) y equivocarse
 *   cuesta un error de idempotencia opaco en producción el día del despliegue,
 *   para todo el que estuviera pagando. La asimetría decide sola.
 */
const VERSION_PARAMS = "v5";

/** Hasta cuándo se le promete el horario al alumno, en ISO (o null si no
 *  hay `created_at` legible: mejor sin contador que con uno inventado). */
function retencionHasta(creadaEn: string | null): string | null {
  const nacimiento = Date.parse(creadaEn ?? "");
  if (!Number.isFinite(nacimiento)) return null;
  return new Date(nacimiento + RETENCION_MIN * 60_000).toISOString();
}

function caducidadSesion(creadaEn: string | null): number {
  const ahora = Math.floor(Date.now() / 1000);
  // Suelo: si el pg_cron estuviera parado, una reserva podría llevar horas en
  // `pending_payment` y `created_at + 60 min` ya sería pasado — Stripe
  // rechazaría la Session entera. Un minuto de colchón sobre su mínimo.
  const suelo = ahora + (MINIMO_STRIPE_MIN + 1) * 60;

  const nacimiento = Date.parse(creadaEn ?? "");
  if (!Number.isFinite(nacimiento)) return suelo;

  return Math.max(Math.floor(nacimiento / 1000) + CADUCIDAD_MIN * 60, suelo);
}

/**
 * 🎁 CUÁNDO DEBE MORIR EL COBRO DE UN REGALO — y no se puede copiar el de
 * arriba, aunque lo parezca.
 *
 * `caducidadSesion` es determinista porque se calcula desde `created_at` y
 * porque una reserva vive SIETE MINUTOS: `created_at + 40 min` siempre está en
 * el futuro cuando alguien está pagando, y el suelo defensivo (`now + 31 min`,
 * que NO es determinista) es un caso que en la práctica no ocurre.
 *
 * Un regalo vive **30 días** en `pending_payment` (`comprar_regalo` se lo pone,
 * y lo barre `caducar_creditos()`), así que `created_at + 40 min` está en el
 * pasado en cuanto el comprador vuelva más tarde — y entonces el suelo actúa
 * SIEMPRE. Y el suelo se mueve con cada petición, o sea que la clave de
 * idempotencia dejaría de ser determinista por sujeto. Eso no es cosmético:
 *
 *   · en Stripe, cada recarga de la pantalla abriría una Checkout Session nueva
 *     (inofensivo pero sucio: varias Sessions vivas para el mismo regalo);
 *   · en dLocal es PEOR, porque su clave de idempotencia es el `order_id` del
 *     cobro: cada recarga abriría un COBRO nuevo, y el anterior sigue vivo y
 *     pagable (ver `ChargeInput.idempotencyKey`).
 *
 * DECISIÓN: una VENTANA FIJA de 12 h anclada en `created_at`. El valor es
 * `created_at + n·12 h`, con `n` el menor entero que lo deja por delante del
 * mínimo de Stripe; o sea que no se mueve durante doce horas seguidas (lo que
 * sostiene «recargar reencuentra el mismo cobro») y siempre cae entre los 31
 * minutos y las 12 h y media desde ahora, dentro de la horquilla legal de
 * Stripe (30 min – 24 h). Anclarla en `created_at` y no en el reloj de pared es
 * lo que evita que a todos los regalos les cambie la clave a la vez.
 *
 * Que el cobro muera a las ~12 h no le quita nada a nadie: el regalo NO retiene
 * ningún horario, así que un cobro caducado solo obliga a volver a abrirlo. Lo
 * único que caduca de verdad es la fila, y de eso se encarga el cron.
 */
const VENTANA_REGALO_SEG = 12 * 60 * 60;

function caducidadRegalo(creadaEn: string | null): number {
  const ahora = Math.floor(Date.now() / 1000);
  const minimo = ahora + (MINIMO_STRIPE_MIN + 1) * 60;

  const nacimiento = Date.parse(creadaEn ?? "");
  // Sin `created_at` legible no hay ancla posible: se usa el mínimo, que es lo
  // mismo que hace `caducidadSesion` y por el mismo motivo (mejor un cobro corto
  // que un 400 de Stripe que deja al comprador sin pantalla).
  if (!Number.isFinite(nacimiento)) return minimo;

  const inicio = Math.floor(nacimiento / 1000);
  const ventanas = Math.max(1, Math.ceil((minimo - inicio) / VENTANA_REGALO_SEG));
  // Techo defensivo: si el reloj de la base fuera por delante del de este
  // proceso más de doce horas, `inicio + 12 h` podría pasarse de las 24 h que
  // Stripe acepta y la Session no se crearía. Solo actúa con los relojes rotos
  // —y ahí deja de ser determinista, que es exactamente el mal menor: una
  // Session de más contra ninguna Session.
  return Math.min(inicio + ventanas * VENTANA_REGALO_SEG, ahora + 23 * 60 * 60);
}

/** `payments.provider_metadata` ya narrado, que es `jsonb` y llega como `Json`. */
type Metadata = Record<string, Json | undefined>;

/** Un `jsonb` que sea un objeto; cualquier otra cosa (array, escalar) es `{}`. */
function objeto(v: Json | null | undefined): Metadata {
  return v && typeof v === "object" && !Array.isArray(v) ? v : {};
}

/**
 * Quién abrió el cobro, si alguien lo abrió ya. Se lee con tolerancia a propósito
 * —un `jsonb` que nadie más escribe hoy pero que mañana puede tener cualquier
 * forma— porque el fallo de leerlo mal no es cosmético: sería mandar la cadena a
 * empezar por otro proveedor y abrir un segundo cobro.
 */
function cobradorAnotado(metadata: Metadata): string | null {
  const checkout = objeto(metadata.checkout).cobrador;
  return typeof checkout === "string" && checkout ? checkout : null;
}

/**
 * EY-176 · LO QUE SE VA A COBRAR, VENGA DE UNA RESERVA O DE UN PEDIDO.
 *
 * A partir de aquí el resto del fichero no distingue: el Customer, la
 * caducidad, la clave de idempotencia y el rescate del Customer perdido son los
 * mismos para los dos. Lo único que cambia es de dónde salen estos campos.
 */
type Cobro = {
  ref: CobroRef;
  /** Una por mentoría, con su importe congelado. Nunca vacía. */
  lineas: LineaDeCobro[];
  currency: string;
  /** El snapshot de `payments.provider`, no la regla activa de hoy. */
  provider: string | null;
  /**
   * 🔴 QUIÉN ABRIÓ EL COBRO DE VERDAD, si una visita anterior ya lo abrió.
   *
   * Sale de `payments.provider_metadata.checkout.cobrador` y **no de
   * `payments.provider`**, que es el snapshot y que no se puede reescribir desde
   * aquí: `service_role` solo tiene `grant update (provider_payment_id,
   * provider_metadata)` sobre `payments` (`20260806170000:49`), y la regla de
   * oro 9 dice que eso muerde en tiempo de ejecución, no en el typecheck. Ver
   * `anotarCobrador` más abajo, y el riesgo que arrastra.
   *
   * Lo que compra: que la cadena de respaldo empiece por quien ya cobró. Sin
   * esto, el día que se arregle la credencial del preferido una recarga del
   * checkout abriría un cobro nuevo con él mientras el del respaldo sigue vivo
   * y pagable en el otro proveedor.
   */
  cobrador: string | null;
  /**
   * 🔑 `payments.payer_country`: desde dónde paga el alumno, congelado al crear
   * la reserva. Es DOS cosas a la vez desde el dictado del 9-sep-2026:
   *
   *   · la clave con la que `chargeProvidersFor` resuelve la cadena de cobro,
   *     igual que `create_booking_line` resolvió el snapshot;
   *   · el `country` que el adaptador de dLocal necesita para cobrar.
   *
   * Es UNO y no una lista, y esa es la simplificación entera de la fase: un
   * pedido tiene N tutores pero **un solo alumno**, así que ya no hay nada que
   * intersecar. `null` es un valor legítimo —zona horaria no deducible— y rutea
   * por la fila por defecto, que cobra igual.
   */
  payerCountry: string | null;
  /**
   * Las reservas cuya fila de `payments` hay que anotar: una para una reserva
   * suelta, N para un pedido. Todas comparten cobro, así que todas comparten
   * cobrador.
   *
   * 🎁 **VACÍA EN UN REGALO**, que es el primer sujeto de cobro sin reserva. Y
   * por eso no basta con dejarla vacía y seguir: `marcar_cobro_abierto([])`
   * devolvería 0, la comprobación de abajo compararía 0 contra 0 y el checkout
   * abriría un cobro **sin cerrojo**, en silencio y con la forma exacta de un
   * éxito. Quien recorra este campo tiene que preguntar antes por `regaloId`.
   */
  reservas: string[];
  /**
   * 🎁 EL REGALO QUE SE ESTÁ COBRANDO (`credits.id`), o `null` en los otros dos
   * caminos. Es el DISCRIMINANTE de este fichero, y hace falta uno explícito
   * porque `ref.tipo` no sirve: un regalo viaja como `{tipo:"booking"}` (ver la
   * cabecera), así que la etiqueta del puerto no distingue.
   *
   * De él cuelgan las cuatro cosas que un cobro sin reserva hace distinto:
   * qué RPC pone el cerrojo, qué RPC anota quién cobró, qué reloj calcula la
   * caducidad y si hay o no horario retenido que prometer.
   */
  regaloId: string | null;
  /**
   * L3 · RA-25: una reserva que ASIGNÓ la academia (`bookings.mandatory`). No
   * retiene un horario de siete minutos: sus sesiones ya están puestas y
   * `expire_stale_bookings` no la vence nunca. Así que NO hay contador que
   * prometer (`retencionHasta` en `null`) y la caducidad del cobro NO puede
   * salir de `created_at + 40 min`, que días después de asignada siempre es
   * pasado y haría actuar al suelo móvil de `caducidadSesion` en CADA petición
   * (clave de idempotencia distinta → un cobro nuevo por recarga; en dLocal,
   * un cargo vivo de más). Se usa el reloj del regalo, que existe justo para
   * un sujeto de larga vida: ver `caducidadRegalo`. El importe NO cambia.
   */
  obligatoria: boolean;
  /**
   * 💳 CUÁNTO DE ESTE COBRO LO PONE UN CRÉDITO — la suma de
   * `payments.credit_amount` de las líneas.
   *
   * NO es un descuento y no se resta de `gross_amount` en ninguna parte: lo que
   * cambia es quién financia el tramo. Aquí sirve para dos cosas y las dos son
   * de este fichero:
   *
   *   · saber si queda algo que cobrar (`sum(lineas) === 0` → no hay pasarela a
   *     la que ir: ver la rama del crédito, más abajo);
   *   · entrar en la CLAVE DE IDEMPOTENCIA. Sin eso, cambiar de crédito y
   *     volver al checkout reutiliza la Session anterior —que es inmutable— y
   *     el alumno paga el importe viejo.
   */
  creditoTotal: number;
  /** Lo que ya hubiera en `provider_metadata`, para no pisarlo al anotar. */
  metadata: Metadata;
  /** El nacimiento del hold: de aquí salen el contador y la caducidad. */
  creadoEn: string | null;
  /** A dónde devuelve la pasarela cuando el cobro sale bien. */
  returnPath: string;
  /** El prefijo de la clave de idempotencia. Ver `VERSION_PARAMS`. */
  claveBase: string;
};

/** El error ya con su código HTTP, para no repetir `NextResponse` en cada rama. */
type Fallo = { error: string; status: number };

export async function POST(req: Request) {
  // ⚠️ El cuerpo trae SOLO el sujeto del cobro: una reserva O un pedido. Aquí
  // llegaba también `guardarTarjeta`, la casilla de PAC-02, y desde D-3
  // (§20.14) la pinta Stripe dentro de su formulario: ver el bloque de
  // `saved_payment_method_options` en `lib/payments/stripe-provider.ts` antes
  // de volver a añadirla.
  //
  // 🎁 Y desde el regalo son TRES sujetos posibles, no dos. `regaloId` es un
  // `credits.id`; `creditId` se acepta como alias suyo porque esta pantalla y
  // este handler se escribieron a la vez y es el nombre que usa la RPC
  // (`p_credit_id`). Los dos son el mismo uuid y no hay nada que decidir entre
  // ellos; el día que sobre uno, se quita de aquí y no de la pantalla.
  const cuerpo = (await req.json().catch(() => ({}))) as {
    bookingId?: string;
    orderId?: string;
    regaloId?: string;
    creditId?: string;
    /**
     * 🔑 EL RADIO DEL CHECKOUT: por qué riel quiere pagar el alumno (petición
     * del cliente, 15-sep-2026). `'paypal'` o `'stripe'`/`'dlocal'`; cualquier
     * otra cosa se ignora.
     *
     * ⚠️ ES UNA PREFERENCIA, NO UNA ORDEN, y la diferencia importa: reordena la
     * cadena y no la sustituye, así que elegir PayPal y que PayPal no pueda
     * cobrar no deja al alumno sin comprar — se cae al siguiente candidato,
     * exactamente igual que antes de que existiera el radio. Es el mismo
     * criterio que la preferencia de payout del tutor (`metodo-preferido.ts`):
     * se ordena por lo que se quiere y se filtra por lo que se puede.
     */
    metodo?: string;
  };
  const { bookingId, orderId } = cuerpo;
  const regaloId = cuerpo.regaloId ?? cuerpo.creditId;

  const sujetos = [bookingId, orderId, regaloId].filter(Boolean);
  if (sujetos.length === 0) {
    return NextResponse.json(
      { error: "falta bookingId, orderId o regaloId" },
      { status: 400 },
    );
  }
  if (sujetos.length > 1) {
    // Con más de uno no se sabe a quién acreditar el dinero. Se para aquí en vez
    // de elegir uno por orden de aparición.
    return NextResponse.json(
      { error: "bookingId, orderId y regaloId son excluyentes" },
      { status: 400 },
    );
  }

  // Cliente de cookies (ANON + RLS): si la reserva o el pedido no son tuyos, no
  // los ves. La autorización es la RLS, no una comprobación nuestra.
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "no autenticado" }, { status: 401 });

  const admin = createAdminClient();

  /** Una reserva suelta: el camino de siempre, sin un cambio de fondo. */
  const cobroDeReserva = async (id: string): Promise<Cobro | Fallo> => {
    // `created_at` no es decorativo: de ahí sale la caducidad de la Session
    // (X-02). Es la marca de cuándo empezó a correr la ventana del hold.
    const { data: booking } = await supabase
      .from("bookings")
      .select("id, status, product_id, created_at, mandatory, products(title)")
      .eq("id", id)
      .maybeSingle();

    if (!booking) return { error: "reserva no encontrada", status: 404 };
    if (booking.status !== "pending_payment") {
      // Ya pagada, ya cancelada o ya aceptada: no se abre un cobro nuevo.
      return { error: `la reserva está en ${booking.status}`, status: 409 };
    }

    const { data: payment } = await admin
      .from("payments")
      .select(
        "id, provider, gross_amount, credit_amount, currency, payer_country, provider_metadata",
      )
      .eq("booking_id", id)
      .maybeSingle();
    if (!payment) return { error: "sin pago asociado", status: 500 };

    const metadata = objeto(payment.provider_metadata);
    // `credit_amount` es `not null default 0`, pero llega tipado como `number`
    // desde una fila que ya vino de la base: el `?? 0` es para el día en que una
    // consulta vieja no lo pida y no para la columna.
    const credito = payment.credit_amount ?? 0;

    return {
      ref: { tipo: "booking", id },
      // ⚠️ EL IMPORTE SALE DE `payments`, NUNCA DEL NAVEGADOR (regla de oro 2),
      // Y AHORA SON DOS COLUMNAS: `gross_amount` es el precio congelado y
      // `credit_amount` es cuánto de él lo pone un crédito. La pasarela cobra la
      // diferencia; `gross_amount` no se toca porque el tutor cobra lo mismo.
      //
      // Si la resta diera 0 no se abre cobro ninguno: eso lo corta la rama del
      // crédito, después de resolver el sujeto, antes de tocar a nadie.
      lineas: [
        {
          concepto: booking.products?.title ?? "Mentoría",
          amountMinor: payment.gross_amount - credito,
        },
      ],
      creditoTotal: credito,
      currency: payment.currency,
      provider: payment.provider,
      cobrador: cobradorAnotado(metadata),
      payerCountry: payment.payer_country,
      reservas: [id],
      regaloId: null,
      obligatoria: booking.mandatory,
      metadata,
      creadoEn: booking.created_at,
      returnPath: `/reservas/${id}/confirmacion`,
      claveBase: `booking-${id}`,
    };
  };

  /**
   * Un pedido: N líneas, UN cargo (P-3).
   *
   * ⚠️ P-1 · TODO O NADA TAMBIÉN AL ABRIR EL COBRO. Si una sola línea ha dejado
   * de esperar el pago —la venció `expire_stale_bookings` a los 7 minutos, o la
   * canceló otro camino— no se abre nada. Abrir el cobro por las que quedan
   * sería cobrar un pedido distinto del que el alumno revisó, y confirmar solo
   * parte de él es exactamente el estado que esta ficha existe para impedir.
   */
  const cobroDePedido = async (id: string): Promise<Cobro | Fallo> => {
    const conPedidos = supabase;

    const { data: order } = await conPedidos
      .from("orders")
      .select("id, status, currency, provider, created_at")
      .eq("id", id)
      .maybeSingle();
    if (!order) return { error: "pedido no encontrado", status: 404 };
    if (order.status !== "pending_payment") {
      return { error: `el pedido está en ${order.status}`, status: 409 };
    }

    const { data: lineas } = await conPedidos
      .from("bookings")
      .select("id, status, products(title)")
      .eq("order_id", id);

    const filas = lineas ?? [];
    if (filas.length === 0) return { error: "el pedido no tiene líneas", status: 409 };

    const caida = filas.find((b) => b.status !== "pending_payment");
    if (caida) {
      return {
        error: `una mentoría del pedido está en ${caida.status}`,
        status: 409,
      };
    }

    // Los importes, con `service_role` y en UNA consulta. Uno por línea, y cada
    // uno es el que congeló `create_booking_line` menos lo que ponga un crédito
    // en ESA línea: el total del cargo es su suma y no se calcula en ningún otro
    // sitio (regla de oro 2).
    //
    // ⚠️ El crédito se aplica POR RESERVA (`aplicar_credito(p_booking_id, …)`),
    // así que en un pedido puede haber líneas con crédito y líneas sin él. La
    // resta va línea a línea a propósito: un descuento repartido sobre el total
    // dejaría de cuadrar con `payments.credit_amount` de cada fila, que es
    // contra lo que `confirm_payment` concilia al confirmar el pedido entero.
    const { data: pagos } = await admin
      .from("payments")
      .select(
        "booking_id, provider, gross_amount, credit_amount, currency, payer_country, provider_metadata",
      )
      .in(
        "booking_id",
        filas.map((b) => b.id),
      );

    const porReserva = new Map((pagos ?? []).map((p) => [p.booking_id, p]));
    if (porReserva.size !== filas.length) {
      return { error: "alguna línea del pedido no tiene pago", status: 500 };
    }

    return {
      ref: { tipo: "order", id },
      lineas: filas.map((b) => ({
        concepto: b.products?.title ?? "Mentoría",
        amountMinor:
          porReserva.get(b.id)!.gross_amount - (porReserva.get(b.id)!.credit_amount ?? 0),
      })),
      creditoTotal: filas.reduce(
        (suma, b) => suma + (porReserva.get(b.id)!.credit_amount ?? 0),
        0,
      ),
      // La moneda y la pasarela del pedido, que `create_order` ya obligó a ser
      // únicas entre las líneas: aquí solo se leen.
      currency: order.currency,
      provider: order.provider,
      // De la primera línea, y basta: el cobro es UNO para todo el pedido
      // (P-3), así que si alguna línea lleva cobrador anotado lo llevan todas
      // — `anotarCobrador` las escribe juntas, igual que `sellarRef`.
      cobrador: cobradorAnotado(objeto(porReserva.get(filas[0]!.id)?.provider_metadata)),
      // De la primera línea: `create_order` obliga a que todas compartan
      // pasarela y moneda, y el país del pagador es el mismo alumno.
      payerCountry: porReserva.get(filas[0]!.id)?.payer_country ?? null,
      /**
       * ⚠️ AQUÍ SÍ PUEDE HABER VARIOS PAÍSES, y no es lo mismo que la moneda.
       * `create_order` obliga a que todas las líneas compartan `provider` y
       * `currency`, pero NO país de cobro: un carrito con dos tutores de países
       * distintos pasa su filtro mientras los dos ruteen al mismo primer
       * candidato. El primer candidato es por tanto común (es lo que congela el
       * snapshot); el RESPALDO no tiene por qué serlo, y usar el de una línea
       * cualquiera sería cobrar la mentoría de otro tutor por una pasarela que
       * su país no rutea. Se intersecan más abajo.
       */
      reservas: filas.map((b) => b.id),
      regaloId: null,
      // Una asignada nace sola (`academia_asignar_horario`), nunca en un pedido.
      obligatoria: false,
      metadata: objeto(porReserva.get(filas[0]!.id)?.provider_metadata),
      creadoEn: order.created_at,
      returnPath: `/pedidos/${id}/confirmacion`,
      claveBase: `order-${id}`,
    };
  };

  /**
   * 🎁 EL REGALO — el primer sujeto de cobro que no tiene reserva.
   *
   * La forma es la misma que las dos de arriba y eso es lo importante: a partir
   * del `return`, el resto del fichero no distingue. Lo que cambia es de dónde
   * salen los campos, y son DOS consultas por un motivo que no es estético:
   *
   *   · la VISTA con el cliente de SESIÓN, que es donde está la autorización.
   *     `mis_regalos_comprados` es `security_invoker` y filtra por
   *     `purchased_by = (select auth.uid())`, así que un regalo que no
   *     compraste tú sencillamente no existe. Igual que `cobroDeReserva` se
   *     apoya en la RLS de `bookings`: la propiedad no la comprueba este
   *     archivo, la comprueba la base.
   *   · la TABLA con `service_role`, para las tres columnas del cobro
   *     (`provider`, `payer_country`, `provider_metadata`) que la vista no
   *     expone **a propósito** — son del cobro del regalo y el destinatario no
   *     tiene por qué verlas (§1 de `20260912110000`). `credits` tiene `grant
   *     select` para `service_role` y nada más: ni insert ni update, porque
   *     todos sus escritores son `security definer` (S7).
   *
   * ⚠️ Y NO SE LEE `credits` CON EL CLIENTE DE SESIÓN «para ahorrar una
   * consulta»: al navegador no se le da `grant select` de tabla sino POR
   * COLUMNAS, y esas tres están fuera. Sería un `permission denied` en tiempo de
   * ejecución que el typecheck no ve (regla de oro 9).
   */
  const cobroDeRegalo = async (id: string): Promise<Cobro | Fallo> => {
    const { data: regalo, error: eRegalo } = await supabase
      .from("mis_regalos_comprados")
      .select("id, status, amount, currency, product_id, created_at")
      .eq("id", id)
      .maybeSingle();

    // Regla de oro 10: se mira el `error`. Un `const { data } = …` aquí
    // convertiría «no se pudo leer» en «no es tuyo» y devolvería un 404 por un
    // fallo de permisos — la mentira creíble de siempre, esta vez en la puerta
    // de un cobro.
    if (eRegalo) {
      console.error("[pagos/checkout] no se pudo leer el regalo:", {
        regalo: id,
        error: eRegalo.message,
      });
      return { error: "no pudimos leer el regalo", status: 500 };
    }
    if (!regalo) return { error: "regalo no encontrado", status: 404 };
    if (regalo.status !== "pending_payment") {
      // Ya cobrado, ya canjeado, ya revocado o ya caducado: no se abre un cobro
      // nuevo. El cerrojo de `marcar_cobro_regalo_abierto` dice lo mismo dentro
      // de la base; esto solo lo dice antes y con un mensaje.
      return { error: `el regalo está en ${regalo.status}`, status: 409 };
    }

    // La vista declara todo nullable —lo hace el generador de tipos con
    // cualquier vista, no es que estas columnas lo sean— pero en `credits` son
    // `not null` (`amount`, `currency`, `created_at`) o las obliga
    // `credits_forma_por_origen` (`product_id` en un regalo). Si alguna llegara
    // vacía, lo que hay delante no es un regalo cobrable.
    if (
      regalo.amount === null ||
      regalo.currency === null ||
      regalo.product_id === null
    ) {
      console.error("[pagos/checkout] 🔴 regalo sin importe, moneda o producto:", { regalo: id });
      return { error: "ese regalo no se puede cobrar", status: 500 };
    }

    const { data: fila, error: eFila } = await admin
      .from("credits")
      .select("provider, payer_country, provider_metadata")
      .eq("id", id)
      .maybeSingle();
    if (eFila || !fila) {
      console.error("[pagos/checkout] 🔴 no se pudo leer el cobro del regalo:", {
        regalo: id,
        error: eFila?.message ?? "sin fila",
      });
      return { error: "no pudimos abrir el pago del regalo", status: 500 };
    }

    // ⚠️ EL TÍTULO SE LEE CON EL CLIENTE DE SESIÓN, NO CON `admin`:
    // `service_role` NO tiene `grant select` sobre `products` (comprobado en
    // dev, 12-sep-2026), así que la consulta «obvia» sería un `permission
    // denied` en ejecución (regla de oro 9). El comprador sí la ve, por
    // `products_select_public`.
    //
    // Y sin embed desde `credits`: esa tabla tiene TRES FK a `profiles` y una a
    // `products`, o sea el `PGRST201` de la regla 10 servido en bandeja
    // (habría que nombrarla `products!credits_product_id_fkey(title)`). Una
    // consulta por id no tiene esa ambigüedad.
    //
    // Aquí el `error` no decide nada, y es el único sitio de esta función donde
    // eso vale: el concepto es una ETIQUETA, no un importe. Si el tutor
    // desactivó la mentoría después de que se la regalaran, la política la
    // esconde y el cobro sale como «Mentoría» — que es feo y es verdad.
    const { data: producto } = await supabase
      .from("products")
      .select("title")
      .eq("id", regalo.product_id)
      .maybeSingle();

    return {
      // 🔴 `tipo:"booking"` CON EL ID DE UN CRÉDITO. Es la costura de la
      // cabecera: `CobroRef` no tiene variante de regalo, así que el sujeto
      // viaja por la que significa «uno suelto». Quien lea esto en el webhook
      // tiene que preguntarle a `credits`, no a la etiqueta.
      ref: { tipo: "booking", id },
      // ⚠️ EL IMPORTE SALE DE `credits.amount` (regla de oro 2), que congeló
      // `comprar_regalo` en servidor con la aritmética de `create_booking_line`.
      // Aquí no hay resta que hacer: un regalo NO se financia con un crédito,
      // un regalo ES el crédito. Se cobra entero y por eso `creditoTotal` es 0.
      lineas: [
        {
          concepto: producto?.title ?? "Mentoría",
          amountMinor: regalo.amount,
        },
      ],
      // 0 de verdad, no «todavía no se sabe»: esto entra en la clave de
      // idempotencia (`-k0`) y es constante para todo regalo. Y por lo mismo la
      // salida de `aPagar <= 0` es inalcanzable aquí: `credits.amount` tiene
      // `check (amount > 0)`.
      creditoTotal: 0,
      currency: regalo.currency,
      // El snapshot del riel, que en un regalo es `credits.provider`: lo congeló
      // `comprar_regalo` con `charge_providers[1]` del país del COMPRADOR.
      provider: fila.provider,
      cobrador: cobradorAnotado(objeto(fila.provider_metadata)),
      payerCountry: fila.payer_country,
      // Sin reservas, literalmente: un regalo no crea ninguna. Ver el campo.
      reservas: [],
      regaloId: id,
      obligatoria: false,
      metadata: objeto(fila.provider_metadata),
      creadoEn: regalo.created_at,
      returnPath: `/regalar/${id}/confirmacion`,
      // ⚠️ `booking-` Y NO `regalo-`, Y NO ES UN DESCUIDO. Esta cadena es el
      // `order_id` del cobro en dLocal, y lo único que `refDeOrdenExterna` sabe
      // parsear de vuelta es `^(booking|order)-<uuid>`
      // (`lib/payments/dlocal-provider.ts`). Con cualquier otro prefijo el
      // webhook recibiría el cobro SIN SUJETO y respondería «ignorado» con 200:
      // el regalo cobrado y sin activar, para siempre y sin ruido. Va con el
      // mismo prefijo que el `ref` de arriba y por la misma razón.
      claveBase: `booking-${id}`,
    };
  };

  const resuelto = regaloId
    ? await cobroDeRegalo(regaloId)
    : orderId
      ? await cobroDePedido(orderId)
      : await cobroDeReserva(bookingId!);

  if ("error" in resuelto) {
    return NextResponse.json({ error: resuelto.error }, { status: resuelto.status });
  }
  const cobrar = resuelto;

  // Sube aquí desde debajo de la cadena porque ahora hay una salida ANTES de
  // resolverla —la del crédito— y el contador del hold viaja en todas.
  //
  // 🎁 Y en un regalo es `null` A PROPÓSITO, no «todavía no se sabe»: no hay
  // horario retenido porque no hay reserva (`comprar_regalo` no crea `bookings`
  // ni `sessions` ni toca la agenda del tutor). Un contador aquí le prometería
  // al comprador que le guardamos un hueco que nadie le está guardando; el hueco
  // lo elige el destinatario cuando agende, y para eso tiene los 90 días de
  // `gift_expiry_days()`.
  // L3 · ni el regalo ni la asignada retienen un horario de siete minutos: sin
  // contador (ver `Cobro.obligatoria`).
  const retencion =
    cobrar.regaloId || cobrar.obligatoria ? null : retencionHasta(cobrar.creadoEn);

  // Cómo se nombra este cobro en los registros. Con un regalo `reservas` está
  // vacía a propósito, y un log que dijera `sujeto: []` no serviría para
  // investigar nada — que es justo para lo que existen los dos 503 de abajo.
  const enElLog = cobrar.regaloId ? [`regalo ${cobrar.regaloId}`] : cobrar.reservas;

  /**
   * 💳 CUANDO NO QUEDA NADA QUE COBRAR — y esto es una salida, no un descuento.
   *
   * Un crédito que cubre el total (un regalo, o una mentoría gratis que llega
   * al precio) deja `gross_amount - credit_amount = 0` en todas las líneas. No
   * hay a quién mandar al alumno: **abrir un cargo de 0 en Stripe es un 400**, y
   * en dLocal es peor porque el 400 llega después de haber creado el pago.
   *
   * Se corta ANTES de resolver la cadena, de leer el perfil y de dar de alta al
   * Customer en Stripe. Lo último no es ahorro de llamadas: el bloque de
   * `ensureCustomer` de más abajo deja escrito que desde D-2 el alta en Stripe
   * ocurre POR VISITA a esta pantalla, o sea que el correo y el nombre del
   * alumno salen hacia un tercero solo por entrar. Si el cobro entero lo paga un
   * crédito, ese envío no tiene ninguna justificación: no hay pasarela en esta
   * compra.
   *
   * ⚠️ Y NO SE SELLA EL COBRO AQUÍ. `marcar_cobro_abierto` dice «hay un checkout
   * vivo por ahí», y por este camino no lo hay. Sellarlo sería además
   * contraproducente: dejaría `checkout_amount = 0` y con eso `quitar_credito`
   * —que solo consiente un marcador por el BRUTO— rechazaría al alumno que se
   * equivocó de crédito y quiere cambiarlo, sin ninguna Session que proteger.
   *
   * La confirmación NO se hace desde aquí: la hace `POST /api/pagos/credito`, y
   * el porqué está en la cabecera de ese fichero. En una línea: esta petición
   * sale sola al ABRIR la pantalla, así que confirmar aquí convertiría «entrar a
   * mirar el precio» en «compra hecha».
   */
  // 🎁 Y un REGALO no sale nunca por aquí, aunque su línea también venga de un
  // crédito: lo que se cobra es `credits.amount`, que tiene `check (amount > 0)`.
  // No es lo mismo un cobro FINANCIADO por un crédito (esta salida) que el cobro
  // DE un crédito, que es lo que se está pagando cuando alguien regala.
  const aPagar = cobrar.lineas.reduce((suma, l) => suma + l.amountMinor, 0);
  if (aPagar <= 0) {
    return NextResponse.json({
      modo: "credito",
      creditoTotal: cobrar.creditoTotal,
      retencionHasta: retencion,
    });
  }

  /**
   * 🔑 UN SOLO ALUMNO, UNA SOLA RUTA — el simplificador del dictado.
   *
   * Aquí vivía `ruteoComun()`, que resolvía la lista de CADA tutor del pedido y
   * las intersecaba conservando el orden de la primera. Existía porque el cobro
   * se ruteaba por el país del tutor y un pedido tiene N tutores: un candidato
   * que la regla de otra línea no nombraba no era un respaldo válido.
   *
   * Con el cobro ruteado por el país del ALUMNO esa función se queda sin
   * trabajo: un pedido tiene un solo pagador, así que hay una sola lista y no
   * hay nada que intersecar. Se borra entera en vez de dejarla intersecando un
   * array de un elemento consigo mismo.
   *
   * ⚠️ SE RESUELVE LA LISTA ENTERA, NO «EL PROVEEDOR». `chargeProvidersFor` no
   * filtra por disponibilidad a propósito: quien cobra necesita saber qué se
   * intentó, porque eso es lo que acaba en el 503.
   */
  const ruteo = await chargeProvidersFor(cobrar.payerCountry);

  /**
   * 🔑 LA ELECCIÓN DEL ALUMNO, VALIDADA CONTRA SU PROPIA RUTA.
   *
   * ⚠️ ESTE FILTRO NO ES DECORATIVO. `metodo` llega del navegador, o sea de
   * quien quiera mandar un POST, y sin comprobarlo sería «elige tú por dónde te
   * cobramos». Lo que lo hace inofensivo es que la lista contra la que se
   * compara es la de `ruta_de_pago(payments.payer_country)` —la misma que valida
   * `set_charge_provider` dentro de la base, que es la comprobación de verdad—;
   * esto solo evita meter en la cadena un candidato que la RPC iba a rechazar
   * después, con el cobro ya abierto.
   *
   * Un valor que no esté en la ruta se IGNORA en silencio, no da 400: es una
   * preferencia, y una preferencia imposible se comporta como no haberla dicho
   * (mismo criterio que `ordenaPorPreferencia` con un canal inventado).
   */
  const sinPreferencia = cadenaDeCobro({
    cobrador: cobrar.cobrador,
    snapshot: cobrar.provider,
    ruteo,
  });

  /**
   * 🔴 Y LA SEGUNDA CONDICIÓN ES LA QUE NO SE VE: el radio NO puede sacar a una
   * reserva del camino SIMULADO.
   *
   * Una reserva congelada en 'simulated' se termina en simulado aunque la tabla
   * ya nombre pasarelas detrás —es la regla del snapshot, la del párrafo de
   * abajo—. Sin esta comprobación, elegir «PayPal» en una reserva así saltaría
   * por delante de la cabeza y abriría un cobro REAL sobre una reserva nacida de
   * mentira, que es exactamente lo que esa regla existe para impedir. Se
   * pregunta por `opensRemoteCheckout` y no por el literal 'simulated' para que
   * siga siendo verdad el día que haya otro proveedor local.
   */
  const preferido =
    cuerpo.metodo &&
    ruteo.includes(cuerpo.metodo) &&
    adapterFor(sinPreferencia[0] ?? null).opensRemoteCheckout
      ? cuerpo.metodo
      : null;

  const cadena = preferido
    ? cadenaDeCobro({
        preferido,
        cobrador: cobrar.cobrador,
        snapshot: cobrar.provider,
        ruteo,
      })
    : sinPreferencia;

  // El ruteo manda, y manda la CABEZA de la cadena — que en el caso normal es el
  // snapshot: `payments.provider` es lo que `create_booking` congeló al
  // reservar, no la regla activa de ahora mismo. Mientras siga en 'simulated',
  // el camino de hoy — y la pregunta va ANTES de dar de alta al Customer porque
  // al revés el camino simulado empezaría a llamar a Stripe, que hoy no lo hace.
  //
  // ⚠️ SOLO DECIDE LA CABEZA, y no «¿hay algún PSP en la cadena?». Una reserva
  // congelada en 'simulated' se termina en simulado aunque la tabla ya nombre a
  // Stripe detrás: cambiar de camino a mitad es lo que la regla del snapshot
  // existe para impedir. El respaldo respalda a un cobro real, no convierte en
  // real uno que nació de mentira.
  const cabeza = adapterFor(cadena[0] ?? null);
  if (!cabeza.opensRemoteCheckout) {
    /**
     * 🎁 UN REGALO NO TIENE CAMINO SIMULADO, Y NO SE LE INVENTA UNO.
     *
     * El simulado de la reserva no es un maquillaje: lo termina
     * `confirm_simulated_payment`, una RPC de `authenticated` que exige ser
     * dueño **y** `provider = 'simulated'` (regla de oro 2). Para el regalo esa
     * función no existe —`confirm_gift_payment` es solo de `service_role` y la
     * llama el webhook— así que devolver `modo:"simulado"` aquí le pintaría al
     * comprador un botón de pagar que NADA puede confirmar: el regalo se
     * quedaría en 'pending_payment' hasta que lo barra `caducar_creditos()`, y
     * la pantalla habría dicho que se pagó.
     *
     * En la práctica no debería ocurrir: `comprar_regalo` se niega a crear el
     * regalo si `ruta_de_pago()` no nombra a nadie, así que para llegar aquí hay
     * que haber borrado la regla DESPUÉS de comprarlo. Se responde 503 —el
     * mismo que la cadena agotada— y se grita, porque es configuración rota y no
     * un estado normal.
     */
    if (cobrar.regaloId) {
      console.error("[pagos/checkout] 🔴 el regalo rutea a un proveedor que no cobra:", {
        regalo: cobrar.regaloId,
        cadena,
      });
      return NextResponse.json(
        {
          error:
            "No pudimos abrir el pago ahora mismo. Vuelve a intentarlo en unos minutos; si sigue igual, escríbenos a info@ensenameya.com.",
        },
        { status: 503 },
      );
    }

    // El contador viaja también por aquí: con el proveedor simulado no hay
    // formulario que montar, pero el horario se retiene exactamente igual y la
    // pantalla tiene que poder decir hasta cuándo.
    // `simulated` se conserva por compatibilidad con lo que ya leían las
    // pantallas; `modo` es lo que se mira desde A2. Los dos dicen lo mismo.
    return NextResponse.json({
      modo: "simulado",
      simulated: true,
      retencionHasta: retencion,
    });
  }

  /**
   * 🔴 SELLAR EL COBRO ANTES DE ABRIRLO — EL CERROJO CONTRA EL ACUÑADOR.
   *
   * `marcar_cobro_abierto` escribe en cada `payments` de este sujeto
   * `checkout_opened_at = now()` y `checkout_amount = gross_amount -
   * credit_amount`, **leyendo el importe de la base**: aquí se le pasan los
   * sujetos, nunca el dinero (regla de oro 2). De esa marca cuelgan los tres
   * cerrojos de `20260912110000`: `aplicar_credito` y `quitar_credito` se
   * niegan si hay un cobro abierto por otro importe, y `confirm_payment`
   * concilia lo cobrado contra `gross − credit` antes de escribir `paid`.
   *
   * Sin esta llamada NO HAY CERROJO. Y no porque falte «un apunte»: el diseño
   * original lo hacía depender de `provider_payment_id` o de
   * `provider_metadata.checkout`, y ninguna de las dos se escribe por el camino
   * normal —la primera la escriben los webhooks DESPUÉS de que el dinero se
   * mueva, la segunda solo cuando gana un candidato distinto del snapshot, o
   * sea casi nunca—. Con las dos vacías, esto funciona y da dinero gratis:
   * aplicar el crédito → abrir la Session por `gross − credit` (inmutable desde
   * ese instante) → `quitar_credito` → pagar la Session vieja. La reserva queda
   * pagada entera y el crédito vuelve a `active`. Ilimitado, sin carrera, desde
   * una cuenta de alumno normal.
   *
   * ── POR QUÉ INCONDICIONAL ──────────────────────────────────────────────────
   * Porque el bug de origen fue exactamente «se anota solo cuando hace falta»
   * (`anotarCobrador`, abajo, que se llama en el `if` de `:872` y por eso casi
   * nunca corre). Aquí no hay condición que valga: **si se va a abrir un cobro,
   * se sella**. Incluido cuando el crédito es 0, que es el caso normal — la
   * marca es la que dice «hay una Session viva», y eso es verdad se use crédito
   * o no; sin ella, aplicar un crédito DESPUÉS de abrir el cobro tendría el
   * mismo final, solo que al revés.
   *
   * ── POR QUÉ ANTES Y NO DESPUÉS ─────────────────────────────────────────────
   * Va delante de `recorreLaCadena`, no detrás. La asimetría decide:
   *   · marca sin Session (la cadena se cae después) = el alumno no puede
   *     cambiar su crédito durante los ≤ 7 minutos que le quedan de vida a la
   *     reserva (`HOLD_POLICY`), tras los cuales `expire_stale_bookings` la
   *     cancela y `liberar_credito_de_pago` le devuelve el crédito entero;
   *   · Session sin marca = la imprenta de arriba, abierta.
   * Uno es una molestia acotada y el otro es dinero. Y por lo mismo esto va
   * ANTES del alta del Customer en Stripe: cuanto menos haya entre sellar y
   * abrir, menos ventana.
   *
   * ── POR QUÉ SÍ SE ABORTA, SI `anotarCobrador` NO ABORTA ────────────────────
   * Son dos cosas distintas y conviene no leerlas como la misma. `anotarCobrador`
   * corre con el cobro YA ABIERTO y lo que se pierde si falla es conciliación:
   * tumbar la pantalla ahí cambiaría un problema de contabilidad por uno de
   * venta. Esto corre ANTES: si falla, todavía no hay nada abierto y seguir
   * sería abrir el cobro a sabiendas de que el cerrojo no está puesto.
   *
   * ⚠️ El camino simulado de arriba sale sin sellar, y es correcto: no abre
   * cobro ninguno, así que no hay Session inmutable que proteger. El de crédito
   * total tampoco, por lo que dice su propio bloque.
   */
  /**
   * 🎁 EL MISMO CERROJO, OTRA RPC — porque `marcar_cobro_abierto` solo acepta
   * `booking_ids` y un regalo no tiene reserva.
   *
   * `marcar_cobro_regalo_abierto` escribe en `credits` `checkout_opened_at =
   * now()`, `checkout_amount = c.amount` —**leído de la base**, aquí se le pasa
   * el sujeto y el riel, jamás el dinero (regla de oro 2)— y mueve
   * `credits.provider` al candidato por el que se va a empezar.
   *
   * Se llama con el mismo criterio que su hermana y no hay ninguno distinto que
   * inventar: INCONDICIONAL (si se va a abrir un cobro, se sella), ANTES de
   * abrirlo (una marca sin cobro es una molestia; un cobro sin marca es la
   * imprenta) y ABORTANDO si falla (todavía no hay nada abierto, así que seguir
   * sería abrir el cobro a sabiendas de que el cerrojo no está puesto).
   *
   * ⚠️ Y ADEMÁS MUEVE EL RIEL, que en el regalo es lo que en la reserva hace
   * `set_charge_provider`: de `credits.provider` cuelga el `funding_provider`
   * del payout el día que el regalo se canjee. Aquí se sella con la CABEZA de la
   * cadena, que es por quien se va a empezar; si acaba cobrando otro, se vuelve
   * a llamar con el ganador (ver `anotarCobroDelRegalo`).
   *
   * `cadena[0]` existe con seguridad en este punto: si fuera `null` o un
   * proveedor que no abre cobros, la pregunta de `cabeza.opensRemoteCheckout`
   * de arriba ya habría devuelto el camino simulado.
   */
  if (cobrar.regaloId) {
    const { data: sellado, error: errorSello } = await admin.rpc(
      "marcar_cobro_regalo_abierto",
      { p_credit_id: cobrar.regaloId, p_provider: cadena[0]! },
    );

    if (errorSello) {
      console.error("[pagos/checkout] 🔴 no se pudo sellar el cobro del regalo:", {
        regalo: cobrar.regaloId,
        riel: cadena[0],
        error: errorSello.message,
      });
      return NextResponse.json(
        {
          error:
            "No pudimos abrir el pago ahora mismo. Vuelve a intentarlo en unos minutos; si sigue igual, escríbenos a info@ensenameya.com.",
        },
        { status: 503 },
      );
    }

    // La RPC solo sella mientras `credits.status` sigue en 'pending_payment', y
    // devuelve cuántas filas tocó. Cero significa que el regalo dejó de estar
    // pendiente entre la lectura de arriba y esta línea —lo cobró otra pestaña,
    // lo revocó el barrido— y abrir el cobro igualmente sería cobrarlo dos
    // veces.
    if ((sellado ?? 0) !== 1) {
      console.error("[pagos/checkout] 🔴 el regalo ya no admitía cobro al sellarlo:", {
        regalo: cobrar.regaloId,
        selladas: sellado,
      });
      return NextResponse.json(
        { error: "Este pago ya no está pendiente. Recarga la página para ver su estado." },
        { status: 409 },
      );
    }
  } else {
    const { data: sellados, error: errorSello } = await admin.rpc("marcar_cobro_abierto", {
      p_booking_ids: cobrar.reservas,
    });

    // Regla de oro 10: se mira el `error`. Un `const { data } = …` aquí convertiría
    // «no se pudo sellar» en «se selló», que es la mentira creíble que deja la
    // imprenta abierta sin que nadie se entere (regla de oro 11).
    if (errorSello) {
      console.error("[pagos/checkout] 🔴 no se pudo sellar el cobro antes de abrirlo:", {
        sujeto: cobrar.reservas,
        error: errorSello.message,
      });
      return NextResponse.json(
        {
          error:
            "No pudimos abrir el pago ahora mismo. Vuelve a intentarlo en unos minutos; si sigue igual, escríbenos a info@ensenameya.com.",
        },
        { status: 503 },
      );
    }

    // Y la cuenta: la RPC solo sella las filas cuyo `payments.status` sigue en
    // 'pending', así que sellar MENOS de las que se van a cobrar significa que
    // alguna línea ya tiene su pago resuelto. Las comprobaciones de arriba miran
    // `bookings.status`, que es otra columna: este es el único sitio donde se ve
    // la discrepancia. Abrir el cobro igualmente sería cobrar por algo ya
    // cobrado, así que se para.
    if ((sellados ?? 0) !== cobrar.reservas.length) {
      console.error("[pagos/checkout] 🔴 el sellado no cubrió todas las líneas:", {
        sujeto: cobrar.reservas,
        selladas: sellados,
        esperadas: cobrar.reservas.length,
      });
      return NextResponse.json(
        { error: "Este pago ya no está pendiente. Recarga la página para ver su estado." },
        { status: 409 },
      );
    }
  }

  // ⚠️ AQUÍ ESTABA EL `missingChargeConfig()` DEL ÚNICO PROVEEDOR, Y ERA EL
  // FINAL DEL CAMINO: sin credencial se devolvía 503 y el alumno no compraba,
  // aunque la tabla nombrara una segunda pasarela detrás. Ahora esa pregunta se
  // hace CANDIDATO A CANDIDATO dentro de `intentar`, y solo cuando la cadena se
  // agota entera se devuelve el 503 — con lo que le faltaba a cada uno.
  //
  // Lo que NO cambia: ningún camino cae al simulado por su cuenta (mismo
  // criterio que Daily). Caer al simulado sería regalar mentorías.
  const { data: perfil } = await admin
    .from("profiles")
    .select("full_name, stripe_customer_id")
    .eq("id", user.id)
    .maybeSingle();

  const guardarCustomer = async (id: string) => {
    await admin.from("profiles").update({ stripe_customer_id: id }).eq("id", user.id);
  };

  // ⚠️ AQUÍ SE DA DE ALTA AL ALUMNO EN STRIPE, Y DESDE EL 21-AGO ESO OCURRE POR
  // VISITA, NO POR INTENCIÓN DE PAGAR.
  //
  // Qué cambió: hasta D-2 (§20.14) este endpoint solo se llamaba al pulsar
  // «Continuar al pago», así que el Customer —correo y nombre del alumno, que
  // son datos personales— salía hacia un tercero cuando alguien decidía pagar.
  // Con el formulario montándose al llegar al checkout, esta petición sale sola
  // al ABRIR la pantalla: quien entre a mirar el precio y se vaya ya tiene una
  // ficha creada en Stripe.
  //
  // NO SE CORRIGE, y por eso queda escrito. Es consecuencia directa de lo que
  // el cliente aprobó: el formulario al llegar exige un `client_secret`, que
  // exige una Session, que exige un Customer. Retrasarlo sería volver a poner
  // la puerta que D-2 quitó. Lo que no puede ser es que nadie recuerde que se
  // decidió: si algún día hay que declarar qué se envía a quién y cuándo —una
  // política de privacidad, un encargado de tratamiento, una pregunta del
  // cliente—, el momento del alta es ESTE y no el del pago.
  //
  // Lo que se manda es lo mínimo (correo, nombre y el id de perfil como
  // metadato); ampliarlo es una decisión aparte y más gorda de lo que parece.
  let customer = await ensureCustomer({
    email: user.email!,
    nombre: perfil?.full_name ?? null,
    profileId: user.id,
    guardado: perfil?.stripe_customer_id ?? null,
  });
  if (customer !== perfil?.stripe_customer_id) await guardarCustomer(customer);

  const base = siteUrl(new URL(req.url).origin);
  // 🎁 Dos relojes, y el del regalo no es el de la reserva: aquel se calcula
  // desde un hold de siete minutos y este desde una fila que vive treinta días.
  // El porqué entero está en `caducidadRegalo`; lo que hay que saber aquí es que
  // los dos son DETERMINISTAS por sujeto, que es lo que sostiene que recargar la
  // pantalla reencuentre el cobro abierto en vez de abrir otro.
  // L3 · la asignada de la academia (RA-25) va con el reloj del regalo por la
  // misma razón: vive días en `pending_payment` sin caducar. Ver
  // `Cobro.obligatoria`.
  const caduca =
    cobrar.regaloId || cobrar.obligatoria
      ? caducidadRegalo(cobrar.creadoEn)
      : caducidadSesion(cobrar.creadoEn);
  const crearSesion = (psp: PspProvider, cliente: string, claveIdem: string) =>
    psp.charge({
      ref: cobrar.ref,
      // ⚠️ LOS IMPORTES Y LA MONEDA SALEN DE `payments`, NUNCA DEL NAVEGADOR
      // (regla de oro 2). El puerto los transporta; no los calcula nadie por el
      // camino, y el total del cargo es la SUMA de estas líneas y de nada más.
      lineas: cobrar.lineas,
      currency: cobrar.currency,
      customerRef: cliente,
      expiresAt: caduca,
      // Con el formulario en nuestra pantalla NO hay `cancel_url`: Stripe
      // devuelve aquí ya pagado, y cancelar es no rellenar el formulario.
      returnUrl: `${base}${cobrar.returnPath}`,
      // A2 · a dónde avisa el PSP cuando el cobro cambie de estado. Stripe lo
      // ignora (su webhook se configura una vez en su panel); dLocal Go lo
      // exige POR COBRO y sin él no notifica NADA — el cobro se pagaría y nadie
      // se enteraría. Va aquí porque es este archivo el que sabe la URL base
      // del entorno, no el adaptador.
      // ⚠️ En los previews, Vercel Authentication contesta 401 a dLocal y el
      // cobro se queda pending hasta que caduca la reserva. El bypass va por
      // query porque dLocal no deja poner cabeceras; Vercel inyecta la variable
      // solo si «Protection Bypass for Automation» está activado en el proyecto.
      notificationUrl: `${base}/api/webhooks/dlocalgo${
        process.env.VERCEL_ENV === "preview" && process.env.VERCEL_AUTOMATION_BYPASS_SECRET
          ? `?x-vercel-protection-bypass=${process.env.VERCEL_AUTOMATION_BYPASS_SECRET}`
          : ""
      }`,
      // El país del pagador, si `create_booking` llegó a congelarlo. Stripe lo
      // deduce del medio de pago y lo ignora; dLocal lo usa para acotar los
      // métodos locales que ofrece, y si falta se lo pregunta a la persona.
      payerCountry: cobrar.payerCountry,
      idempotencyKey: claveIdem,
    });

  // ⚠️ LA CLAVE VOLVIÓ A SER DETERMINISTA POR RESERVA, Y AHORA HACE FALTA QUE
  // LO SEA. Llevaba un sufijo `-save` cuando la casilla de guardar tarjeta era
  // nuestra y viajaba en el cuerpo: dos valores posibles, dos Sessions posibles
  // para la misma reserva. Desde D-3 (§20.14) esa casilla la pinta Stripe y no
  // entra en los parámetros, así que la misma reserva pide siempre la MISMA
  // Session — que es justo lo que sostiene el montaje al llegar de D-2: recargar
  // el checkout devuelve el cobro que ya estaba abierto en vez de abrir otro.
  //
  // Y por lo mismo entra la caducidad (X-02). Normalmente es constante para una
  // reserva dada —se calcula desde su `created_at`— y la clave no se mueve, que
  // es lo que queremos: recargar la pantalla devuelve LA MISMA Session. Pero si
  // el suelo defensivo de `caducidadSesion` llegara a actuar, el valor cambiaría
  // entre peticiones; llevarlo en la clave convierte ese caso en "se abre una
  // Session nueva" en lugar de "el checkout devuelve un error de idempotencia y
  // nadie entiende por qué". Que se abra una segunda Session ya no es peligroso:
  // si acabaran pagándose las dos, el webhook reembolsa la segunda.
  //
  // Y por lo mismo va la VERSIÓN de los parámetros: ver `VERSION_PARAMS` arriba.
  //
  // ⚠️ EY-176 · LA CLAVE ES DEL SUJETO DEL COBRO, NO SIEMPRE DE UNA RESERVA.
  // `claveBase` es `booking-<id>` o `order-<id>`, y esa distinción es lo que
  // impide que un pedido y una de sus líneas se peleen por la misma Session.
  // Sigue siendo DETERMINISTA por sujeto —la caducidad se calcula desde su
  // `created_at`—, que es lo que sostiene el montaje del formulario al llegar
  // (D-2): recargar la pantalla devuelve el cobro que ya estaba abierto.
  //
  // ⚠️ Y LA MISMA CLAVE VIAJA A LOS DOS PROVEEDORES DE LA CADENA, A PROPÓSITO.
  // No se le añade quién cobra, y no es un olvido: **cada proveedor tiene su
  // propio espacio de claves** y no se pueden pisar. En Stripe es la cabecera
  // `Idempotency-Key`, que vive dentro de nuestra cuenta de Stripe; en dLocal Go
  // es el `order_id` del cobro, que vive dentro de nuestra cuenta de dLocal (y
  // que su adaptador emula, porque repetirlo da `5009 Order id is duplicated` en
  // vez de devolver el cobro anterior — ver `ChargeInput.idempotencyKey`). Dos
  // sistemas distintos: la misma cadena no colisiona en ninguno.
  //
  // Y meter la clave del proveedor dentro sería PEOR, no más seguro: la clave
  // dejaría de ser determinista por sujeto en cuanto la cadena cambiara de
  // ganador, y lo que sostiene el montaje del formulario al llegar (D-2) es
  // justo que no cambie. Recargar el checkout tiene que reencontrar el cobro que
  // ya estaba abierto, sea de quien sea.
  //
  // 💳 Y POR LO MISMO ENTRA EL CRÉDITO (`-k`), QUE ES LO ÚNICO DE ESTA CLAVE QUE
  // EL ALUMNO PUEDE MOVER A VOLUNTAD. `gross_amount` está congelado desde
  // `create_booking`, así que hasta hoy el importe de la Session era una función
  // del sujeto y la clave podía no nombrarlo. Con los créditos ya no: aplicar
  // uno, quitarlo o cambiarlo por otro cambia lo que hay que cobrar **sin
  // cambiar la reserva**. Sin el `-k`, volver al checkout después de tocar el
  // crédito devolvería la Session anterior —Stripe la sirve cacheada porque la
  // clave coincide— con el importe viejo dentro, y una Session es INMUTABLE: el
  // alumno acabaría pagando lo que debía antes. Con él, cada importe debido abre
  // su propia Session y la vieja muere sola al caducar.
  //
  // Sigue siendo determinista por sujeto mientras nadie toque el crédito, que es
  // lo que sostiene el montaje del formulario al llegar (D-2): recargar la
  // pantalla reencuentra el mismo cobro.
  //
  // El formato pasa de `<tipo>-<uuid>-c<epoch>-v<n>` a
  // `<tipo>-<uuid>-c<epoch>-k<credito>-v<n>`. `refDeOrdenExterna` de dLocal lo
  // aguanta: su `RE_ORDEN` está anclado al principio (`^(booking|order)-<uuid>`)
  // y solo lee el prefijo.
  //
  // Y por eso `VERSION_PARAMS` NO sube a v6: meter el `-k` ya cambia la clave de
  // toda reserva que tuviera un checkout abierto el día del despliegue, que es
  // exactamente lo que la subida de versión compra (abrir una Session nueva en
  // vez de chocar contra la clave vieja con parámetros distintos). Subir las dos
  // cosas haría el mismo trabajo dos veces.
  const clave = `${cobrar.claveBase}-c${caduca}-k${cobrar.creditoTotal}-${VERSION_PARAMS}`;

  /**
   * UN candidato: se le pregunta si puede y, si puede, se le pide el cobro.
   *
   * Las tres salidas y sus consecuencias están documentadas en `./cadena.ts`, y
   * la que importa es la tercera: si `charge()` LANZA se devuelve `en-duda` y la
   * cadena PARA. La petición pudo llegar, y abrir otro cobro deja dos cobros
   * vivos para la misma reserva.
   */
  const intentar = async (
    quien: string,
  ): Promise<Salida<Extract<ChargeResult, { ok: true }>>> => {
    const psp = adapterFor(quien);
    if (!psp.opensRemoteCheckout) {
      // 'simulated', 'manual', `null` o un error de tecleo en la tabla. No abre
      // cobros, así que no es un candidato — y no se cae al simulado por esto:
      // se anota el motivo y se pasa al siguiente.
      return { tipo: "descartado", motivo: `'${quien}' no es una pasarela: no abre cobros` };
    }
    // La credencial es el interruptor, candidato a candidato. Es determinista y
    // no se ha enviado nada: caerse al siguiente es gratis.
    const falta = psp.missingChargeConfig();
    if (falta) return { tipo: "descartado", motivo: falta };

    // 🎁 PAYPAL NO COBRA REGALOS, Y ES UNA DECISIÓN DE ALCANCE, NO UN FALLO.
    //
    // Su webhook (`/api/webhooks/paypal`) atiende reservas y pedidos; el camino
    // del regalo —`regaloDelCobro`, `marcar_cobro_regalo`,
    // `confirm_gift_payment`, y el hecho de que NO haya X-02 para un regalo
    // porque `late_payment_refunds` exige booking u order— son ~150 líneas más
    // que hoy están escritas dos veces y que no se van a escribir una tercera
    // para una vía que nadie ha pedido: el radio que pidió el cliente es el del
    // checkout de reservas.
    //
    // 🔴 Y SIN ESTA LÍNEA NO SERÍA TEÓRICO. `charge_providers` lleva a PayPal en
    // las 21 filas (`20260915120000`), o sea que un fallo de Stripe en la
    // pantalla de regalo bastaría para abrir un cobro que se paga y que ningún
    // webhook sabe acreditar: dinero cobrado y regalo sin activar, en silencio.
    // Cerrarlo aquí es una línea; cubrirlo, ciento cincuenta.
    if (cobrar.regaloId && quien === "paypal") {
      return { tipo: "descartado", motivo: "'paypal' no cobra regalos: su webhook solo acredita reservas y pedidos" };
    }

    try {
      let cobro: ChargeResult;
      try {
        cobro = await crearSesion(psp, customer, clave);
      } catch (e) {
        // El Customer que teníamos guardado ya no existe en Stripe (datos de
        // prueba borrados, cuenta cambiada, alguien lo eliminó). Sin esto, esa
        // persona se queda con un 500 en cada intento de pago para siempre.
        //
        // Este rescate es LO ÚNICO que queda aquí con nombre de Stripe, y se
        // queda a propósito: lo que repara es `profiles.stripe_customer_id`, una
        // columna nuestra y de Stripe. Generalizarlo sin un segundo proveedor que
        // tenga el mismo problema sería inventarse la forma del hueco.
        //
        // ⚠️ Y ES UN REINTENTO CON EL MISMO PROVEEDOR, NO UN PASO AL SIGUIENTE.
        // No contradice la regla de parada: `esCustomerInexistente` reconoce un
        // 400 `resource_missing`, o sea un rechazo determinista de la propia
        // petición —el proveedor la validó y no creó nada—, que es el mismo
        // criterio que el `{ok:false}` del puerto. Lo que no se sabe si llegó es
        // un timeout o un 5xx, y esos siguen cayendo al `catch` de fuera.
        if (!esCustomerInexistente(e)) throw e;

        customer = await ensureCustomer({
          email: user.email!,
          nombre: perfil?.full_name ?? null,
          profileId: user.id,
          guardado: null, // a propósito: el guardado es el que está roto
        });
        await guardarCustomer(customer);
        // Clave de idempotencia DISTINTA: reutilizar la misma con parámetros
        // distintos es un error de la API de Stripe, no la respuesta cacheada.
        cobro = await crearSesion(psp, customer, `${clave}-r2`);
      }

      // El proveedor contestó y dijo que no. Por contrato del puerto no ha
      // creado nada, así que se prueba el siguiente de la cadena.
      if (!cobro.ok) {
        // 🔴 AQUÍ ESTUVO EL AGUJERO. Este `if` decía «no cobró → siguiente
        // candidato», sobre la premisa de que un `{ok:false}` significaba que
        // el proveedor no había creado nada. El puerto NUNCA dijo eso, y de sus
        // cuatro sitios TRES tienen un cobro vivo detrás. Ahora lo dice el
        // adaptador, campo `creado`, y solo 'nada' autoriza a probar otro.
        return cobro.creado === "nada"
          ? { tipo: "descartado", motivo: cobro.error }
          : {
              tipo: "en-duda",
              mensaje:
                `${cobro.error} — y el adaptador no puede descartar que haya un cobro abierto, ` +
                `así que NO se prueba otra pasarela`,
            };
      }
      return { tipo: "abierto", cobro };
    } catch (e) {
      // 🔴 NO SE SABE SI LLEGÓ. Se registra entero en el log —es lo único que va
      // a poder mirar quien investigue— y hacia fuera va un mensaje sin
      // interioridades del proveedor.
      console.error(`[pagos/checkout] ${quien} lanzó al abrir el cobro:`, e);
      // …salvo que el error demuestre que NO llegó. Un proveedor caído —socket
      // rechazado, DNS muerto— no ha podido abrir nada, y ese es exactamente el
      // caso para el que existe la cadena de respaldo. `nuncaLlego` guarda la
      // línea entre «no se envió» y «no sabemos».
      return nuncaLlego(e)
        ? { tipo: "descartado", motivo: `'${quien}' no está accesible (no llegó a recibir la petición)` }
        : { tipo: "en-duda", mensaje: `'${quien}' no respondió y la petición pudo llegar` };
    }
  };

  const recorrido = await recorreLaCadena(cadena, intentar);

  if (recorrido.estado === "en-duda") {
    // 503 y NO se prueba el siguiente candidato: ver la regla de parada en
    // `./cadena.ts`. Reintentar es recargar la pantalla, y entonces el cobro
    // que quizá se abrió se reencuentra por su lado —`refGuardada` en dLocal, la
    // clave de idempotencia en Stripe— en vez de duplicarse.
    // ⚠️ Mismo criterio que abajo: `recorrido.mensaje` nombra al proveedor
    // («'stripe' no respondió y la petición pudo llegar»), y el alumno no sabe
    // ni tiene por qué saber quién es 'stripe'. Al log entero, fuera una frase
    // suya.
    console.error("[pagos/checkout] la cadena se paró en seco:", {
      sujeto: enElLog,
      porQue: recorrido.mensaje,
    });
    return NextResponse.json(
      {
        error:
          "No pudimos completar el pago ahora mismo. Espera un momento y vuelve a intentarlo; si ves un cargo, no lo repitas y escríbenos.",
      },
      { status: 503 },
    );
  }

  if (recorrido.estado === "nadie") {
    /**
     * ⚠️ EL DETALLE DE QUÉ LE FALTÓ A CADA CANDIDATO VA AL LOG, NO AL NAVEGADOR.
     *
     * `porQueNadie` compone «stripe: Stripe no configurado (falta
     * STRIPE_API_KEY) · dlocal: dLocal Go no configurado (faltan
     * DLOCALGO_API_KEY / DLOCALGO_SECRET_KEY)». Eso es exactamente lo que hace
     * DEPURABLE encender un proveedor —y por eso `chargeProvidersFor` no filtra
     * por disponibilidad— pero iba tal cual al `error` de la respuesta, que las
     * tres pantallas de cobro pintan verbatim. O sea: los nombres de nuestras
     * variables de entorno, en la pantalla de alguien que intenta pagar.
     *
     * Se conserva entero donde sirve (el log del servidor) y hacia fuera va una
     * frase que el alumno pueda usar. Sigue sin caer al simulado: una cadena
     * agotada es un error de configuración, no una invitación a fingir un cobro.
     */
    console.error("[pagos/checkout] ningún proveedor pudo abrir el cobro:", {
      sujeto: enElLog,
      porQue: porQueNadie(recorrido.intentos),
    });
    return NextResponse.json(
      {
        error:
          "No pudimos abrir el pago ahora mismo. Vuelve a intentarlo en unos minutos; si sigue igual, escríbenos a info@ensenameya.com.",
      },
      { status: 503 },
    );
  }

  const cobro = recorrido.cobro;

  /**
   * 🔴 QUE QUEDE ESCRITO QUIÉN COBRÓ DE VERDAD.
   *
   * `create_booking_line` congeló el PRIMER candidato en `payments.provider` y
   * su propio comentario dice que «quien abra el cobro ACTUALIZA esta columna si
   * acaba cobrando otro» (`20260903160000:147`). De esa columna cuelga el payout
   * entero: `build_payout_for_tutor` la copia a `payouts.funding_provider`
   * (`20260901130000`), que es el balance contra el que se paga y la atadura que
   * `payoutProviderFor` comprueba.
   *
   * ⚠️ Y NO SE PUEDE ESCRIBIR ESA COLUMNA DESDE AQUÍ. `service_role` tiene
   * exactamente `grant update (provider_payment_id, provider_metadata)` sobre
   * `payments` (`20260806170000:49`) — `provider` no está, y por la regla de oro
   * 9 eso no lo ve el typecheck: sería `permission denied` en tiempo de
   * ejecución, con el cobro ya abierto y el alumno mirando. Así que se anota en
   * `provider_metadata`, que sí está concedida, y **el resto está en `riesgos`
   * con la migración que hace falta**: sin ella, un cobro por el respaldo deja un
   * `funding_provider` que nombra al proveedor que NO tiene el dinero.
   *
   * Lo que esta anotación sí resuelve entera es la otra mitad, y es la que
   * podría cobrar dos veces: la cadena empieza por `checkout.cobrador`, así que
   * una recarga vuelve al proveedor que ya abrió el cobro en vez de abrir otro
   * con el preferido recién arreglado.
   */
  const anotarCobrador = async (quien: string) => {
    // Si antes cobró otro, su rastro no se borra: hay un cobro suyo abierto en su
    // proveedor y alguien va a tener que conciliarlo (mismo criterio que «anotar
    // no borra el rastro», `20260902180000`, con los payouts).
    const rastro = objeto(cobrar.metadata.checkout).previos;
    const previos = [
      ...(Array.isArray(rastro) ? rastro : []),
      ...(cobrar.cobrador ? [cobrar.cobrador] : []),
    ];
    const checkout: Metadata = {
      cobrador: quien,
      anotado_en: new Date().toISOString(),
      ...(previos.length > 0 ? { previos } : {}),
    };

    // ⚠️ UNA SOLA SENTENCIA PARA TODAS LAS LÍNEAS del pedido, y el `metadata`
    // que se conserva es el de la primera. Hoy es exacto porque **nadie más
    // escribe `payments.provider_metadata`** (el único que la toca es este
    // bloque). ponytail: el techo es ese; el día que otro camino escriba ahí por
    // línea, esto tiene que pasar a un merge fila a fila.
    const { error } = await admin
      .from("payments")
      .update({ provider_metadata: { ...cobrar.metadata, checkout } })
      .in("booking_id", cobrar.reservas);

    // 🔴 Y LO QUE DE VERDAD IMPORTA: mover `payments.provider` al que cobró.
    //
    // El rastro de arriba sirve para conciliar; esta columna DECIDE. De ella
    // cuelgan dos cosas y las dos son dinero: de qué saldo sale el pago al tutor
    // (la atadura de balance que comprueba `payoutProviderFor`) y por qué
    // proveedor se le devuelve el dinero a un alumno que cancela. Si la cadena
    // se cayó al segundo candidato y esta columna sigue diciendo el primero, el
    // payout se ata a un saldo que no tiene el dinero y el reembolso sale por
    // donde nunca entró.
    //
    // Va por RPC y no por un `update` directo porque `service_role` NO tiene
    // `grant update (provider)` — a propósito: una columna de dinero abierta a
    // cualquier código de servidor es una que alguien mueve por accidente.
    // `set_charge_provider` solo la deja ir a un proveedor que la ruta de ESE
    // pago nombra, y solo mientras el cobro sigue pendiente (`20260903190000`).
    if (quien !== cobrar.provider) {
      const { data: pagos } = await admin
        .from("payments")
        .select("id")
        .in("booking_id", cobrar.reservas);

      for (const { id } of pagos ?? []) {
        const { error: e } = await admin.rpc("set_charge_provider", {
          p_payment_id: id,
          p_provider: quien,
        });
        // Mismo criterio que el rastro: no se aborta con el cobro ya abierto.
        // Pero esto sí se grita distinto, porque deja un dato de dinero mal.
        if (e) {
          console.error(
            `[pagos/checkout] 🔴 el cobro lo abrió '${quien}' y payments.provider ` +
              `sigue en '${cobrar.provider}' para ${id}: ${e.message}`,
          );
        }
      }
    }

    // No se aborta: el cobro ya está abierto y dejar al alumno sin pantalla por
    // no poder anotar sería cambiar un problema de conciliación por uno de venta.
    // Se grita en el log, que es donde se mira cuando un payout no cuadra.
    if (error) {
      console.error("[pagos/checkout] no se pudo anotar quién cobró:", error.message);
    }
  };

  /**
   * 🎁 LO MISMO EN UN REGALO — y aquí NO es condicional, por dos motivos que
   * conviene separar.
   *
   * ── 1 · LA REFERENCIA DEL PSP, QUE dLOCAL EXIGE ANTES DE REDIRIGIR ─────────
   * Con Stripe el `pi_` lo sella el webhook al volver. Con dLocal no se puede
   * esperar: `GET /v1/payments` no lista los cobros PENDING, el filtro por
   * `order_id` se ignora y repetir el `POST` da `5009 Order id is duplicated`
   * en vez del cobro anterior (medido, 1-sep-2026). O sea que **la memoria es
   * nuestra o no hay memoria**, y sin ella cada recarga de la pantalla de pago
   * abre un cobro NUEVO mientras el anterior sigue vivo y pagable.
   *
   * Para una reserva esa memoria la escribe el propio adaptador
   * (`sellarRef` → `payments.provider_payment_id`). Para un regalo no puede:
   * no hay fila de `payments` que sellar, y `credits` no admite `update` de
   * `service_role` a propósito (S7 de `20260912110000`). La escribe esta
   * llamada, con `marcar_cobro_regalo`, que es `security definer` y que solo
   * acepta mientras el regalo siga en 'pending_payment'.
   *
   * ✅ Y SE LEE. Quien reabre el checkout es `refGuardada()`, en el adaptador
   * de dLocal, que durante un rato solo miró `payments` — y con eso recargar
   * `/regalar/<id>/pagar` abría un SEGUNDO cobro real, porque el uuid de un
   * regalo no existe en esa tabla y la consulta no fallaba: devolvía vacío.
   * Hoy `sujetoDelCobro()` resuelve las dos tablas en paralelo antes de crear
   * nada (`lib/payments/dlocal-provider.ts`). Con Stripe nunca pasó: allí la
   * memoria es la clave de idempotencia, determinista por sujeto.
   *
   * ── 2 · EL RIEL, QUE ES DE DÓNDE SALDRÁ EL DINERO DEL TUTOR ───────────────
   * `credits.provider` dice DÓNDE ESTÁ LA CAJA con la que se pagará al tutor
   * cuando el regalo se canjee (`aplicar_credito` la copia a
   * `payments.funding_provider`). Si la cadena se cayó al segundo candidato y
   * esa columna sigue nombrando al primero, el payout busca el saldo en el PSP
   * equivocado. Se mueve con la misma RPC del cerrojo, que es la única que
   * puede tocarla.
   *
   * Igual que `anotarCobrador`, esto NO aborta: corre con el cobro ya abierto y
   * lo que se pierde si falla es conciliación. Tumbar la pantalla aquí cambiaría
   * un problema de contabilidad por uno de venta. Se grita en el log, que es
   * donde se mira cuando un payout no cuadra.
   */
  const anotarCobroDelRegalo = async (quien: string, regalo: string) => {
    // ⚠️ SE COMPARA CONTRA LO QUE SE SELLÓ, NO CONTRA `cobrar.provider`. El
    // cerrojo de arriba ya movió `credits.provider` a la CABEZA de la cadena, así
    // que el snapshot que se leyó al resolver el sujeto está viejo desde
    // entonces. Compararlo con él deja el caso que más importa sin corregir:
    // cabeza = el cobrador anotado, que falla, y acaba cobrando el snapshot —
    // `quien === cobrar.provider`, no se movería nada, y la columna se quedaría
    // nombrando al que NO cobró.
    const rielSellado = cadena[0] ?? null;
    if (quien !== rielSellado) {
      const { data: movido, error } = await admin.rpc("marcar_cobro_regalo_abierto", {
        p_credit_id: regalo,
        p_provider: quien,
      });
      if (error || (movido ?? 0) !== 1) {
        console.error(
          `[pagos/checkout] 🔴 el cobro del regalo lo abrió '${quien}' y credits.provider ` +
            `sigue en '${rielSellado}' para ${regalo}: ${error?.message ?? "no se tocó ninguna fila"}`,
        );
      }
    }

    // Solo los cobros de dLocal traen identificador al abrirse: Stripe devuelve
    // un `client_secret` y su `pi_` no existe hasta que alguien paga. No hay
    // nada que sellar en ese caso, y no es un hueco — ver arriba.
    const providerRef = "providerRef" in cobro ? cobro.providerRef : null;
    if (!providerRef) return;

    // El rastro se MEZCLA, no se pisa: si antes abrió otro candidato, su cobro
    // sigue vivo en su proveedor y alguien va a tener que conciliarlo (mismo
    // criterio que `anotarCobrador`). Ojo: el `||` de la RPC es un merge de
    // PRIMER NIVEL, así que `checkout` se reemplaza entero y los `previos` hay
    // que recomponerlos aquí.
    const rastro = objeto(cobrar.metadata.checkout).previos;
    const previos = [
      ...(Array.isArray(rastro) ? rastro : []),
      ...(cobrar.cobrador && cobrar.cobrador !== quien ? [cobrar.cobrador] : []),
    ];

    const { data: sellada, error } = await admin.rpc("marcar_cobro_regalo", {
      p_credit_id: regalo,
      p_provider_payment_id: providerRef,
      p_metadata: {
        checkout: {
          cobrador: quien,
          anotado_en: new Date().toISOString(),
          ...(previos.length > 0 ? { previos } : {}),
        },
      },
    });

    if (error || sellada !== true) {
      console.error("[pagos/checkout] 🔴 no se pudo sellar la referencia del cobro del regalo:", {
        regalo,
        cobrador: quien,
        referencia: providerRef,
        error: error?.message ?? "el regalo ya no estaba pendiente",
      });
    }
  };

  if (cobrar.regaloId) {
    // Sin condición: aunque gane el snapshot hay que sellar la referencia del
    // PSP, que es lo que permite reencontrar el cobro. `anotarCobrador` sí puede
    // ser condicional porque con una reserva ese sello lo pone el adaptador.
    await anotarCobroDelRegalo(recorrido.clave, cobrar.regaloId);
  } else if (recorrido.clave !== cobrar.provider && recorrido.clave !== cobrar.cobrador) {
    // Se anota solo cuando hace falta: si ganó el snapshot, `payments.provider` ya
    // lo dice, y si ganó el que ya estaba anotado, no hay nada nuevo que decir.
    await anotarCobrador(recorrido.clave);
  }

  /**
   * A2 · EL COBRO QUE NO SE MONTA, SE VISITA — y desde el dictado de pagos del
   * 9-sep-2026 (§2, punto 2) esto es la EXCEPCIÓN, no el camino de dLocal.
   *
   * ⚠️ AQUÍ ESTUVO ESCRITO QUE «dLocal Go NO TIENE FORMULARIO EMBEBIBLE» Y ERA
   * FALSO: aquella prueba miraba `direct`, un campo de solo lectura, en vez de
   * `allow_transparent`. Con el parámetro correcto dLocal monta sus campos de
   * tarjeta dentro de nuestra pantalla igual que Stripe, y eso es lo que
   * devuelve el bloque `transparente` de abajo.
   *
   * Este camino se sigue usando en tres casos reales, todos medidos:
   *   · el cobro se abrió SIN país del pagador (`allow_transparent` sin
   *     `country` es un 400: «Empty country not allowed for transparent
   *     checkout»), o sea las reservas anteriores a la fase 1 del dictado;
   *   · la cuenta no tiene el transparente activo (929, o `subType != TRANSPARENT
   *     _CHECKOUT`) — el estado esperado de PRODUCCIÓN hasta que dLocal lo
   *     habilite;
   *   · un medio local (PIX, boleto, efectivo), que solo existe en su
   *     formulario alojado (D-3).
   *
   * ⚠️ `modo` VIAJA SIEMPRE, TAMBIÉN EN EL CAMINO EMBEBIDO, y esa es la mitad
   * del arreglo. Las tres pantallas de cobro decidían con
   * `if (salida.clientSecret && salida.publishableKey)` y **caían al camino
   * simulado en cualquier otro caso**: una respuesta de redirección habría
   * pintado el botón de «simular pago» de un entorno de pruebas sobre un cobro
   * real. Con un discriminante explícito, lo desconocido es un error visible en
   * vez de un checkout de mentira.
   */
  if (cobro.modo === "redireccion") {
    return NextResponse.json({
      modo: "redireccion",
      redirectUrl: cobro.redirectUrl,
      retencionHasta: retencion,
    });
  }

  /**
   * EL TRANSPARENTE DE dLOCAL — el formulario se monta aquí dentro.
   *
   * ⚠️ `checkoutToken` **NO VIAJA AL NAVEGADOR**, y no es un olvido. El único
   * sitio donde se necesita es el servidor, confirmando el cobro, y allí se
   * relee del `DP-…` de `payments.provider_payment_id` con `service_role`
   * (regla de oro 2, dictado §6). Mandarlo aquí solo serviría para que mañana
   * alguien lo aceptara DE VUELTA en `confirmar-dlocal` «porque ya lo teníamos»,
   * que es exactamente la puerta que esa ruta cierra. El navegador identifica su
   * cobro con el `bookingId` / `orderId` que ya tiene.
   *
   * `redirectUrl` sí viaja: es la salida de respaldo si el formulario no
   * arranca, y el enlace a «otros medios de pago» del día que se resuelva D-3.
   */
  if (cobro.modo === "transparente") {
    return NextResponse.json({
      modo: "transparente",
      // Pública y NO NUESTRA: es la clave de plataforma del tokenizador de
      // dLocal Go, hardcodeada en su propio SDK. Ver `ChargeTransparente`.
      publicKey: cobro.publicKey,
      redirectUrl: cobro.redirectUrl,
      retencionHasta: retencion,
    });
  }

  // La publicable viaja con la respuesta en vez de por `NEXT_PUBLIC_*`: así el
  // interruptor de Stripe sigue siendo UNA sola cosa (las claves del servidor) y
  // no hay que acordarse de una variante pública en Vercel. Es pública por
  // diseño —solo permite crear tokens—, así que no roza la regla de oro 3.
  return NextResponse.json({
    modo: "embebido",
    clientSecret: cobro.clientSecret,
    publishableKey: cobro.publishableKey,
    // D-2 (§20.14) · hasta cuándo se le retiene el horario. Sale del servidor y
    // no del navegador a propósito: es `bookings.created_at` + la ventana de
    // `expire_stale_bookings`, dos datos que el cliente no tiene y no debería
    // adivinar.
    retencionHasta: retencion,
    // P50 · para prellenar el formulario de Stripe: sin el país salía el de la
    // geolocalización de Stripe. El correo NO va: ver `stripe-embed.tsx`.
    // Los parámetros de la Session no cambian, así que `VERSION_PARAMS` no sube.
    paisPagador: cobrar.payerCountry ?? null,
  });
}
