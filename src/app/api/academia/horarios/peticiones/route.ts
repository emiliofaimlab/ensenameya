import { NextResponse } from "next/server";

import { getSessionContext } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

/** Los `raise` de la RPC van en minúscula y sin punto: se enseñan como frase. */
const frase = (m: string) => (m ? `${m.charAt(0).toUpperCase()}${m.slice(1)}${/[.!?]$/.test(m) ? "" : "."}` : m);

/**
 * L2 · A3 · §5 Horarios · RA-14 · la academia acepta o rechaza una petición de
 * día libre: `academia_resolver_peticion` (20261209170000), con la sesión del
 * usuario.
 *
 * Aceptar crea el bloqueo (`availability_exceptions` block) y lo enlaza;
 * rechazar no toca la agenda. Las dos encolan NTF-46 al tutor si sigue en la
 * academia. El motivo es opcional y viaja en ese aviso.
 *
 * Cuerpo: `{ academyId, requestId, aceptar: boolean, motivo?: string }`.
 */
export async function POST(req: Request) {
  const origen = req.headers.get("origin");
  if (origen && new URL(origen).host !== req.headers.get("host")) {
    return NextResponse.json({ error: "Petición inválida." }, { status: 403 });
  }

  const { user } = await getSessionContext();
  if (!user) return NextResponse.json({ error: "Tu sesión expiró. Vuelve a entrar." }, { status: 401 });

  const body = (await req.json().catch(() => null)) as
    | { academyId?: unknown; requestId?: unknown; aceptar?: unknown; motivo?: unknown }
    | null;
  const academyId = typeof body?.academyId === "string" ? body.academyId : "";
  const requestId = typeof body?.requestId === "string" ? body.requestId : "";
  const aceptar = typeof body?.aceptar === "boolean" ? body.aceptar : null;
  const motivo = typeof body?.motivo === "string" ? body.motivo.trim() : "";
  if (!academyId || !requestId || aceptar === null) {
    return NextResponse.json({ error: "Faltan datos de la petición." }, { status: 400 });
  }
  if (motivo.length > 500) {
    return NextResponse.json({ error: "El motivo admite hasta 500 caracteres." }, { status: 400 });
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc("academia_resolver_peticion", {
    p_academy: academyId,
    p_request: requestId,
    p_aceptar: aceptar,
    // Sin motivo no se manda: la RPC tiene `default null` (firma única).
    ...(motivo ? { p_motivo: motivo } : {}),
  });
  if (error) {
    // 23514 = «esa petición ya se resolvió», «esa fecha ya pasó: solo se puede
    // rechazar». 42501 = «esa petición no es de esta academia», «ese tutor ya
    // no es un tutor activo…: solo se puede rechazar». Ya en español: tal cual.
    if (error.code === "23514" || error.code === "22023" || error.code === "P0001") {
      return NextResponse.json({ error: frase(error.message) }, { status: 400 });
    }
    if (error.code === "42501") {
      return NextResponse.json({ error: frase(error.message) || "No tienes acceso a esta academia." }, { status: 403 });
    }
    if (error.code === "22P02") {
      return NextResponse.json({ error: "Esa petición no existe." }, { status: 400 });
    }
    console.error("[api/academia/horarios/peticiones] academia_resolver_peticion:", error.code, error.message);
    return NextResponse.json({ error: "No pudimos resolver la petición. Inténtalo de nuevo." }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
