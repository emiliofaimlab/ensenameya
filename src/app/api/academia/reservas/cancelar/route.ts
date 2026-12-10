import { NextResponse } from "next/server";

import { getSessionContext } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

/**
 * A3 · §5 Reservas · RA-18 · el administrador de la academia cancela una
 * reserva (`academia_cancelar_reserva`, 20261209170200).
 *
 * La RPC comprueba la puerta, que la reserva sea de la academia y que quien
 * llama sea el DUEÑO (el admin de EY en «Ver como» cancela desde /admin), y
 * delega en `cancel_booking`: el owner cuenta como la parte tutor, así que el
 * alumno recibe el 100 % (`politica_de_baja`). «Sin tutor» se limpia sola por
 * el trigger `bookings_limpia_sin_tutor`.
 *
 * Errores:
 *  · 23514 (check_violation): `cancel_booking` con el motivo de la política
 *    («reserva no cancelable o inexistente»…) → legible.
 *  · 42501: no es de esta academia o no es el dueño.
 */
export async function POST(req: Request) {
  const origen = req.headers.get("origin");
  if (origen && new URL(origen).host !== req.headers.get("host")) {
    return NextResponse.json({ error: "Petición inválida." }, { status: 403 });
  }

  const { user } = await getSessionContext();
  if (!user) return NextResponse.json({ error: "Tu sesión expiró. Vuelve a entrar." }, { status: 401 });

  const body = (await req.json().catch(() => null)) as {
    academyId?: unknown;
    bookingId?: unknown;
    motivo?: unknown;
  } | null;
  const academyId = typeof body?.academyId === "string" ? body.academyId : "";
  const bookingId = typeof body?.bookingId === "string" ? body.bookingId : "";
  const motivo = typeof body?.motivo === "string" ? body.motivo.trim().slice(0, 500) : "";
  if (!academyId || !bookingId) {
    return NextResponse.json({ error: "Falta la reserva." }, { status: 400 });
  }
  if (!motivo) {
    return NextResponse.json({ error: "Elige el motivo de la cancelación." }, { status: 400 });
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("academia_cancelar_reserva", {
    p_academy: academyId,
    p_booking: bookingId,
    p_motivo: motivo,
  });
  if (error) {
    if (error.code === "23514") {
      // El motivo de `politica_de_baja` llega en minúscula y sin punto.
      const m = error.message === "reserva no cancelable o inexistente"
        ? "Esta reserva ya no se puede cancelar."
        : error.message.charAt(0).toUpperCase() + error.message.slice(1);
      return NextResponse.json({ error: m }, { status: 409 });
    }
    if (error.code === "42501" && error.message === "no tienes acceso a esta academia") {
      // `academia_puerta`: academia suspendida o sesión sin acceso; no es culpa
      // de la reserva ni del tutor elegido.
      return NextResponse.json({ error: "No tienes acceso a esta academia." }, { status: 403 });
    }
    if (error.code === "42501") {
      return NextResponse.json(
        { error: "Solo el administrador de la academia puede cancelar sus reservas desde el portal." },
        { status: 403 },
      );
    }
    console.error("[api/academia/reservas/cancelar] academia_cancelar_reserva:", error.code, error.message);
    return NextResponse.json({ error: "No pudimos cancelar la reserva. Inténtalo de nuevo." }, { status: 500 });
  }

  const res = (data ?? {}) as { refund_pct?: number };
  return NextResponse.json({ pct: res.refund_pct ?? null });
}
