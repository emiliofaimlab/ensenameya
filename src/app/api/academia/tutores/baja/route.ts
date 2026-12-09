import { NextResponse } from "next/server";

import { getSessionContext } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

/**
 * A3 · §5 Tutores · RA-17 · dar de baja a un tutor (`academia_baja_tutor`,
 * 20261209160100).
 *
 * La RPC deja su perfil `suspended` (la cuenta sigue, como alumno), pausa sus
 * mentorías de la academia y marca «Sin tutor» (`needs_reassignment`) sus
 * reservas vivas con sesión futura; si hubo alguna, encola NTF-48 al dueño.
 * Devuelve cuántas reservas quedaron «Sin tutor», que la pantalla enseña.
 */
export async function POST(req: Request) {
  const origen = req.headers.get("origin");
  if (origen && new URL(origen).host !== req.headers.get("host")) {
    return NextResponse.json({ error: "Petición inválida." }, { status: 403 });
  }

  const { user } = await getSessionContext();
  if (!user) return NextResponse.json({ error: "Tu sesión expiró. Vuelve a entrar." }, { status: 401 });

  const body = (await req.json().catch(() => null)) as { academyId?: unknown; tutorId?: unknown } | null;
  const academyId = typeof body?.academyId === "string" ? body.academyId : "";
  const tutorId = typeof body?.tutorId === "string" ? body.tutorId : "";
  if (!academyId || !tutorId) {
    return NextResponse.json({ error: "Falta el tutor." }, { status: 400 });
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("academia_baja_tutor", {
    p_academy: academyId,
    p_tutor: tutorId,
  });
  if (error) {
    if (error.code === "42501") {
      return NextResponse.json({ error: "Ese tutor no es de esta academia." }, { status: 403 });
    }
    console.error("[api/academia/tutores/baja] academia_baja_tutor:", error.code, error.message);
    return NextResponse.json({ error: "No pudimos dar de baja al tutor. Inténtalo de nuevo." }, { status: 500 });
  }

  return NextResponse.json({ sinTutor: data ?? 0 });
}
