import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeftIcon } from "lucide-react";

import {
  getFormatoHora,
  getUserTimezone,
  requireUser,
} from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";
import { Precio } from "@/components/precio/precio";
import { bookingFormatLabel, formatSessionTime, tienePropuestaViva, tutorCards } from "@/lib/booking";
import { ResumePayment } from "@/components/checkout/resume-payment";
import { AvisoLegalAcademia } from "../../../aviso-academia";
import { metodosDeCheckout } from "@/lib/payments";
import { PaymentPolicy } from "@/components/checkout/payment-policy";
import { SessionRef } from "@/components/room/session-ref";
import { TutorSummary } from "@/components/tutor-summary";
import { PanelCard, PanelCardTitle } from "@/components/layout/panel-shell";

export const metadata = { title: "Confirmar pago · Enséñame Ya" };

/**
 * "Pagar ahora" de una reserva que se quedó a medias, como PANTALLA propia.
 *
 * N-37 · el cliente pidió aislar el checkout, y este es el segundo sitio donde
 * se cobra: hasta hoy el formulario de Stripe se montaba dentro del detalle de
 * la reserva (`/reservas/<id>`), o sea con cabecera, menú lateral, pie, chat y
 * el resto de la ficha alrededor. Aislar solo uno de los dos dejaba dos
 * experiencias de pago distintas para el mismo dinero, que es peor que no
 * aislar ninguno. Comparte layout con el checkout de una reserva nueva.
 *
 * NO crea nada ni cobra nada por sí sola: reutiliza la reserva que ya existe
 * (ver `components/checkout/resume-payment.tsx`), que desde D-2 (§20.14) abre
 * su formulario al llegar en vez de esperar a un botón.
 *
 * ⚠️ EY-163 · ERA LA TERCERA PANTALLA DE PAGO Y LA ÚNICA DE UNA COLUMNA. El
 * `a4b0f3d` unificó las otras dos —quitó la tarjeta ilustrada del checkout de
 * una mentoría— y dejó esta fuera por ser «otra decisión»: seguía en
 * `max-w-[560px]` con las dos tarjetas apiladas, mientras las hermanas ya
 * compartían la rejilla `[400px_1fr]` del diseño aprobado. Que la tercera se
 * viera distinta es exactamente el bug que reportó el cliente, solo que por el
 * camino menos transitado: aquí se llega desde una reserva a medias, no desde
 * una compra nueva.
 *
 * La rejilla se copia de `pedidos/[id]/pagar` y de `checkout-form.tsx` tal
 * cual, medidas incluidas: es UNA forma en tres sitios, y el día que cambie
 * tiene que cambiar en los tres. En móvil no cambia nada — `lg:` no aplica y
 * las tarjetas siguen apiladas en el mismo orden.
 */
export default async function PagarReservaPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  await requireUser();
  // Zona y formato juntos: las dos mitades de «qué hora es para quien mira»,
  // y las dos lecturas baratas — en paralelo, nunca encadenadas.
  const [tz, formato] = await Promise.all([
    getUserTimezone(),
    getFormatoHora(),
  ]);
  const supabase = await createClient();

  // RLS hace de guardia: `bookings_select_own` filtra por `student_id`, así que
  // la reserva de otro devuelve 404 y no 403.
  const { data: booking } = await supabase
    .from("bookings")
    .select(
      // L3 · `mandatory` + academia (RA-25): la FK se nombra (regla de oro 10).
      "id, status, student_id, tutor_id, product_id, total_amount, currency, num_sessions, session_duration_min, payer_country, mandatory, academy_id, academies!bookings_academy_id_fkey(name, slug, policies_url), products(title, auto_accept_bookings), sessions(id, start_at, session_ref)",
    )
    .eq("id", id)
    .maybeSingle();

  if (!booking) notFound();

  // Esta pantalla SOLO tiene sentido con el cobro pendiente. Si ya se pagó (o se
  // canceló, o expiró y el cron la liberó) el Route Handler devolvería un 409 y
  // el alumno se quedaría mirando un botón que no puede funcionar: mejor
  // mandarlo al detalle, que sí sabe contarle en qué estado está.
  if (booking.status !== "pending_payment") redirect(`/reservas/${id}`);

  /**
   * 🔑 ¿Se le puede ofrecer PayPal? Se pregunta con el país CONGELADO en la
   * reserva, que es la clave con la que se resolvió `charge_providers` y la
   * misma contra la que valida `set_charge_provider`. **No se deduce otra vez de
   * la zona horaria**: si el alumno cambió de zona entre reservar y pagar, esa
   * deducción daría otro país, la pantalla ofrecería un riel que la RPC
   * rechazaría, y el cobro se abriría dejando `payments.provider` sin mover —
   * o sea un payout atado a un saldo que no tiene el dinero.
   *
   * La columna viaja en el `select` que ya existía: ni una consulta más.
   */
  const { paypal } = await metodosDeCheckout(booking.payer_country);

  // L2 · el tutor de la RESERVA, no el del producto: una academia puede
  // reasignarla (RA-15) y `products.tutor_id` seguiría nombrando al anterior.
  const fichas = await tutorCards(supabase, [booking.tutor_id]);
  const ficha = fichas.get(booking.tutor_id ?? "");
  const tutor = ficha?.displayName ?? undefined;
  const sessions = [...(booking.sessions ?? [])].sort((a, b) =>
    a.start_at.localeCompare(b.start_at),
  );
  // Clasificados fase 1 · ver `tienePropuestaViva`: pagar una propuesta del
  // tutor confirma al instante aunque la oferta sea de aceptación manual.
  // L3 · una asignada de la academia pasa a `confirmed` al pagar aunque la
  // oferta no auto-acepte (`confirm_payment`, 20261209180000): no hay tutor que
  // acepte. Lo mismo que se cuenta aquí.
  const obligatoria = booking.mandatory;
  const academiaNombre = booking.academies?.name ?? null;
  const aceptaSola =
    obligatoria ||
    Boolean(booking.products?.auto_accept_bookings) ||
    (sessions.length === 1 && booking.product_id
      ? await tienePropuestaViva(supabase, {
          studentId: booking.student_id,
          productId: booking.product_id,
          startAt: sessions[0]!.start_at,
        })
      : false);

  return (
    <div className="flex flex-col gap-6">
      <div>
        {/* Única salida, y hacia la propia reserva: sin ella, alguien que llega
            aquí por error no tiene a dónde ir salvo el botón de atrás. */}
        <Link
          href={`/reservas/${id}`}
          className="mb-4 flex w-fit items-center gap-1.5 text-sm text-[#6b6b6b] transition-colors hover:text-foreground"
        >
          <ArrowLeftIcon className="size-4" />
          Volver a la reserva
        </Link>
        <h1 className="text-[28px] font-bold tracking-tight text-[#19191f]">
          Confirmar pago
        </h1>
        <p className="mt-1 text-[13px] text-[#6b6b6b]">
          {/* L3 · una asignada no caduca (`expire_stale_bookings` la excluye):
              «se libera sola» sería mentira, y el checkout no pinta contador
              (`retencionHasta` llega en null para ella). */}
          {obligatoria
            ? `Clase obligatoria · ${academiaNombre ?? "tu academia"}. ${academiaNombre ?? "Tu academia"} te asignó estos horarios; solo falta el pago.`
            : "Tu horario sigue reservado, pero el pago quedó a medias. La reserva se libera sola si no se completa."}
        </p>
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-[400px_minmax(0,1fr)]">
        <PanelCard className="sm:p-6">
          <PanelCardTitle className="text-[17px]">
            Resumen del pedido
          </PanelCardTitle>
          <div className="mt-3.5">
            <p className="text-sm font-medium text-[#19191f]">
              {booking.products?.title ?? "Mentoría"}
            </p>
            <p className="text-xs text-[#6b6b6b]">
              {tutor ? `con ${tutor} · ` : ""}
              {bookingFormatLabel(booking.num_sessions)}
              {booking.session_duration_min
                ? ` · ${booking.session_duration_min} min`
                : ""}
            </p>
          </div>

          {/* V-6 · Quién da la clase, con salida a su ficha. En variante `inline`
              y no la tarjeta entera: esta pantalla se recortó a propósito (MN-01)
              para que no haya nada entre el alumno y el formulario de pago, y una
              ficha de tutor de 200px aquí sería deshacer eso. Lo que faltaba no
              era presencia, era el enlace. */}
          <div className="mt-3.5 border-t border-[#e0e0e0] pt-3.5">
            <TutorSummary tutor={ficha} variant="inline" />
          </div>

          <ul className="mt-3.5 flex flex-col gap-2 border-t border-[#e0e0e0] pt-3.5">
            {sessions.map((s) => (
              <li key={s.id} className="flex flex-wrap items-baseline gap-x-2.5">
                <span className="text-xs text-[#6b6b6b] first-letter:uppercase">
                  {formatSessionTime(s.start_at, tz, formato)}
                </span>
                {/* N-27 · el número que el cliente pidió para «hacerle seguimiento
                    a las transacciones». Aquí es donde más sentido tiene: es el
                    cobro que está a medias y por el que va a llamar. */}
                <SessionRef nro={s.session_ref} />
              </li>
            ))}
          </ul>

          <div className="mt-3.5 flex items-baseline justify-between border-t border-[#e0e0e0] pt-3.5">
            <span className="font-semibold text-[#19191f]">Total</span>
            {/* La moneda de quien mira arriba y el USD debajo (11-sep-2026):
                lo que se COBRA sigue siendo el dólar, y en la pantalla del pago
                es donde menos se puede perder ese dato de vista. */}
            <span className="text-right">
              <Precio
                amountMinor={booking.total_amount}
                currency={booking.currency}
                className="text-lg font-bold text-brand"
              />
            </span>
          </div>

          {/* M-02 · lo que pasa DESPUÉS de pagar depende de la mentoría, no del
              tutor: si acepta sola, el cobro confirma la reserva y la ventana de
              24 h de RN-38 —con su reembolso íntegro automático— no llega a
              existir. Se cuenta lo que va a pasar de verdad.

              ⚠️ D-4 (§20.14) SE HABÍA APLICADO A UNA SOLA DE LAS DOS PANTALLAS DE
              PAGO. Aquí ponía un párrafo propio que contaba la mitad buena de la
              política —«cancela con 24 h y recibe el 100 %»— y callaba el 50 % de
              quien cancela tarde, mientras el checkout de una reserva nueva ya la
              contaba entera. Misma reserva, mismo dinero, dos promesas distintas,
              y el sesgo iba en la dirección que vende. El texto es ahora el mismo
              componente en las dos, con los números saliendo de `lib/policy.ts`
              —o sea de lo que aplica `cancel_booking`— y no escritos a mano. */}
          {/* L3 · RA-24: los plazos de RN-37 no son del alumno en una clase
              obligatoria (no la cancela; la excepción D-2 se la cuenta su
              detalle). Prometerlos aquí sería vender una baja que no existe. */}
          {obligatoria ? (
            <p className="mt-3.5 border-t border-[#e0e0e0] pt-3.5 text-[11px] leading-relaxed text-[#6b6b6b]">
              Al pagar, tus sesiones quedan confirmadas. Esta clase la asigna{" "}
              {academiaNombre ?? "tu academia"}: para cambiar o cancelar un
              horario, habla con tu academia.
            </p>
          ) : (
            <PaymentPolicy
              aceptaSola={aceptaSola}
              className="mt-3.5 border-t border-[#e0e0e0] pt-3.5"
            />
          )}
        </PanelCard>

        <PanelCard>
          <PanelCardTitle className="text-[15px]">Método de pago</PanelCardTitle>
          {/* D-2 (§20.14) · el formulario ya no espera a que nadie pulse: se
              monta al llegar. Así que esto deja de anunciarlo en futuro y se
              queda con lo único que hay que decir aquí. */}
          <p className="mt-3.5 text-[13px] text-[#6b6b6b]">
            Los datos de tu tarjeta viajan directamente a nuestro proveedor de
            pagos: nunca pasan por Enséñame Ya.
          </p>
          {/* L4 · RA-13 · reserva de academia: sin créditos ni regalos. Por
              `academy_id` y no por el embed, que llega `null` si la academia
              está suspendida (RLS) y no por eso deja de ser suya. */}
          <ResumePayment
            bookingId={booking.id}
            paypalDisponible={paypal}
            sinCreditos={Boolean(booking.academy_id)}
          />
          {/* L4 · RA-13 · reserva de academia: sus políticas junto a los
              términos de Enséñame Ya. `academies` llega `null` en las
              independientes (y en la de una academia suspendida, por RLS). */}
          {booking.academies ? (
            <AvisoLegalAcademia
              academia={{
                name: booking.academies.name,
                slug: booking.academies.slug,
                policiesUrl: booking.academies.policies_url,
              }}
              className="mt-4"
            />
          ) : null}
        </PanelCard>
      </div>
    </div>
  );
}
