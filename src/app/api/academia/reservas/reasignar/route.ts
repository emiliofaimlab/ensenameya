import { NextResponse } from "next/server";

import { getSessionContext } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

/**
 * A3 · §5 Reservas · RA-15/16 · reasignar una reserva 1:1 a otro tutor activo
 * de la academia (`academia_reasignar_reserva`, 20261209170200).
 *
 * Decide la RPC, llamada con la sesión del usuario: la puerta
 * (`academia_puerta`), que la reserva sea de la academia, que el tutor nuevo
 * sea activo y el candado de solape. Encola NTF-47 al alumno y a los dos
 * tutores; aquí no se manda ningún correo.
 *
 * Errores:
 *  · 23514 (check_violation): los rechazos de RA-15, ya en español → tal cual.
 *  · 23P01 (exclusion_violation): el tutor nuevo tiene otra clase a esa hora
 *    → el mensaje de la RPC, también en español.
 *  · 42501: la reserva o el tutor no son de esta academia.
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
    tutorId?: unknown;
  } | null;
  const academyId = typeof body?.academyId === "string" ? body.academyId : "";
  const bookingId = typeof body?.bookingId === "string" ? body.bookingId : "";
  const tutorId = typeof body?.tutorId === "string" ? body.tutorId : "";
  if (!academyId || !bookingId) {
    return NextResponse.json({ error: "Falta la reserva." }, { status: 400 });
  }
  if (!tutorId) {
    return NextResponse.json({ error: "Elige el tutor nuevo." }, { status: 400 });
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("academia_reasignar_reserva", {
    p_academy: academyId,
    p_booking: bookingId,
    p_tutor_nuevo: tutorId,
  });
  if (error) {
    if (error.code === "23514" || error.code === "23P01") {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    if (error.code === "42501" && error.message === "no tienes acceso a esta academia") {
      // `academia_puerta`: academia suspendida o sesión sin acceso; no es culpa
      // de la reserva ni del tutor elegido.
      return NextResponse.json({ error: "No tienes acceso a esta academia." }, { status: 403 });
    }
    if (error.code === "42501") {
      return NextResponse.json(
        { error: "Ese tutor no es un tutor activo de tu academia, o la reserva no es de tu academia." },
        { status: 403 },
      );
    }
    console.error("[api/academia/reservas/reasignar] academia_reasignar_reserva:", error.code, error.message);
    return NextResponse.json({ error: "No pudimos reasignar la reserva. Inténtalo de nuevo." }, { status: 500 });
  }

  const res = (data ?? {}) as { sesiones?: number; de_pago?: boolean };
  return NextResponse.json({ sesiones: res.sesiones ?? 0, dePago: Boolean(res.de_pago) });
}
