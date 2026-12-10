import type { PillTone } from "@/components/layout/panel-shell";
import { BOOKING_STATUS_LABEL } from "@/lib/booking";

/**
 * Tonos de la píldora de estado de una reserva: los MISMOS que
 * `tutor/reservas/page.tsx` (`BOOKING_PILL`), para que la academia y el tutor
 * lean la misma reserva con el mismo color.
 */
export const BOOKING_PILL: Record<string, PillTone> = {
  confirmed: "green",
  in_progress: "green",
  pending_acceptance: "blue",
  completed: "neutral",
  cancelled: "red",
  refunded: "red",
  pending_payment: "neutral",
};

/** RA-17 · la etiqueta de una reserva cuyo tutor se dio de baja. */
export const SIN_TUTOR = "Sin tutor: reasignar";

/** RA-15 · la etiqueta de una reserva a la que la academia cambió el tutor (`reassigned_from`). */
export const REASIGNADA = "Reasignada";

/** Estados en los que una reserva 1:1 se puede reasignar (`academia_reasignar_reserva`). */
export const REASIGNABLE = new Set([
  "pending_payment",
  "pending_acceptance",
  "confirmed",
  "in_progress",
]);

/** L3 · A3b · RA-24/25 · la marca de una reserva que puso la academia (`bookings.mandatory`). */
export const ASIGNADA = "Asignada";

/**
 * Etiqueta y tono del estado de una reserva en el portal. La única diferencia
 * con `BOOKING_STATUS_LABEL` es la asignada de pago sin pagar: no caduca
 * (`expire_stale_bookings` la excluye) y espera al alumno, así que se lee
 * «Pendiente de pago» en ámbar, no el «Pago pendiente» gris que pronto expira.
 */
export function estadoDeReserva(b: {
  status: keyof typeof BOOKING_STATUS_LABEL;
  mandatory?: boolean | null;
}): { label: string; tone: PillTone } {
  if (b.mandatory && b.status === "pending_payment") {
    return { label: "Pendiente de pago", tone: "amber" };
  }
  return { label: BOOKING_STATUS_LABEL[b.status] ?? b.status, tone: BOOKING_PILL[b.status] ?? "neutral" };
}
