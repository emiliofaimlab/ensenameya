import { NextResponse } from "next/server";

import { getSessionContext } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

/**
 * A3 · §5 Alumnos · dar de baja (`academia_baja_alumno`, 20261209160100).
 *
 * Baja = `removed`: deja de ver las mentorías privadas (RA-07) y sus reservas
 * ya hechas siguen su curso. La fila se queda como rastro. La puerta está en la
 * RPC; aquí solo se comprueba que haya sesión y que la petición sea del sitio.
 */
export async function POST(req: Request) {
  const origen = req.headers.get("origin");
  if (origen && new URL(origen).host !== req.headers.get("host")) {
    return NextResponse.json({ error: "Petición inválida." }, { status: 403 });
  }

  const { user } = await getSessionContext();
  if (!user) return NextResponse.json({ error: "Tu sesión expiró. Vuelve a entrar." }, { status: 401 });

  const body = (await req.json().catch(() => null)) as { academyId?: unknown; memberId?: unknown } | null;
  const academyId = typeof body?.academyId === "string" ? body.academyId : "";
  const memberId = typeof body?.memberId === "string" ? body.memberId : "";
  if (!academyId || !memberId) {
    return NextResponse.json({ error: "Falta el alumno." }, { status: 400 });
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc("academia_baja_alumno", {
    p_academy: academyId,
    p_member: memberId,
  });
  if (error) {
    // P0002 = no_data_found: «ese alumno no está en la lista de esta academia».
    if (error.code === "P0002") return NextResponse.json({ error: error.message }, { status: 404 });
    if (error.code === "42501") {
      return NextResponse.json({ error: "No tienes acceso a esta academia." }, { status: 403 });
    }
    console.error("[api/academia/alumnos/baja] academia_baja_alumno:", error.code, error.message);
    return NextResponse.json({ error: "No pudimos dar de baja al alumno. Inténtalo de nuevo." }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
