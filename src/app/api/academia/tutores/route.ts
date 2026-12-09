import { NextResponse } from "next/server";

import { enviarInvitacionTutor } from "@/lib/academias/invitaciones";
import { getSessionContext } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

/**
 * A3 · §5 Tutores · RA-03 · invita a un tutor por correo.
 *
 * Decide `academia_invitar_tutor` (20261209160100), llamada con la sesión del
 * usuario: la puerta (`academia_puerta`: dueño o admin de EY en «Ver como») y
 * el rechazo de RA-03 viven en la RPC, no aquí. Este handler existe por NTF-41,
 * que va DIRECTO por Resend (`lib/academias/invitaciones.ts`): el invitado aún
 * no tiene cuenta y la cola cuelga de un `recipient_id`.
 *
 * Devuelve `resultado` = invitado | reinvitado | ya_activo, y `correo` con lo
 * que pasó con NTF-41. Sin correo la invitación vale igual: aterriza sola al
 * registrarse con ese correo (20261209160200).
 */
export async function POST(req: Request) {
  // Misma puerta que `api/admin/academias/administrador`: un formulario de
  // otro sitio no puede invitar con la cookie del dueño.
  const origen = req.headers.get("origin");
  if (origen && new URL(origen).host !== req.headers.get("host")) {
    return NextResponse.json({ error: "Petición inválida." }, { status: 403 });
  }

  const { user } = await getSessionContext();
  if (!user) return NextResponse.json({ error: "Tu sesión expiró. Vuelve a entrar." }, { status: 401 });

  const body = (await req.json().catch(() => null)) as { academyId?: unknown; email?: unknown } | null;
  const academyId = typeof body?.academyId === "string" ? body.academyId : "";
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!academyId || !email) {
    return NextResponse.json({ error: "Escribe el correo del tutor." }, { status: 400 });
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("academia_invitar_tutor", {
    p_academy: academyId,
    p_email: email,
  });
  if (error) {
    // 23514 (check_violation) = correo inválido y los rechazos de RA-03, ya en
    // español y pensados para la academia: se muestran TAL CUAL.
    if (error.code === "23514") return NextResponse.json({ error: error.message }, { status: 400 });
    if (error.code === "42501") {
      return NextResponse.json({ error: "No tienes acceso a esta academia." }, { status: 403 });
    }
    console.error("[api/academia/tutores] academia_invitar_tutor:", error.code, error.message);
    return NextResponse.json({ error: "No pudimos invitar al tutor. Inténtalo de nuevo." }, { status: 500 });
  }

  const resultado = data as "invitado" | "reinvitado" | "ya_activo";

  // NTF-41 solo cuando la RPC dejó una fila `invited`.
  let correo: "enviado" | "duplicado" | "sin-credencial" | "fallo" | "no-aplica" = "no-aplica";
  if (resultado === "invitado" || resultado === "reinvitado") {
    const res = await enviarInvitacionTutor({ academyId, email });
    correo = res.enviado ? "enviado" : res.motivo === "sin-invitacion" ? "fallo" : res.motivo;
  }

  return NextResponse.json({ resultado, correo });
}
