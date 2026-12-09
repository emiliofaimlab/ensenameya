import { NextResponse } from "next/server";

import { getSessionContext } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A3 · RA-06 · la academia propone cambios de su perfil público.
 *
 * Llama a `academia_proponer_perfil` (`20261209160100`) con la sesión del
 * usuario, NUNCA con `service_role`: la puerta (`academia_puerta`: dueño de una
 * academia no suspendida, o admin de EY en «Ver como») la comprueba la RPC.
 * Esa RPC filtra la lista blanca, valida y solo escribe `pending_changes`.
 */
export async function POST(req: Request) {
  // Misma puerta que `api/admin/academias/administrador`: un formulario de otro
  // sitio no puede proponer cambios con la cookie del dueño.
  // Un `Origin: null` (iframe con sandbox) hace lanzar a `new URL`: sin el
  // `try` saldría un 500 en vez de un 403.
  const origen = req.headers.get("origin");
  let hostOrigen: string | null = null;
  try {
    hostOrigen = origen ? new URL(origen).host : null;
  } catch {
    hostOrigen = "";
  }
  if (origen && hostOrigen !== req.headers.get("host")) {
    return NextResponse.json({ error: "Petición inválida." }, { status: 403 });
  }

  const { user } = await getSessionContext();
  if (!user) return NextResponse.json({ error: "Tu sesión expiró. Vuelve a entrar." }, { status: 401 });

  const body = (await req.json().catch(() => null)) as { academyId?: unknown; datos?: unknown } | null;
  const academyId = typeof body?.academyId === "string" ? body.academyId : "";
  const datos = body?.datos;
  // Un id que no es uuid haría fallar el cast de la RPC (22P02) y saldría 500.
  if (!UUID.test(academyId) || !datos || typeof datos !== "object" || Array.isArray(datos)) {
    return NextResponse.json({ error: "Faltan los datos del perfil." }, { status: 400 });
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc("academia_proponer_perfil", {
    p_academy: academyId,
    p_datos: datos as Record<string, string | null>,
  });

  if (error) {
    if (error.code === "42501") {
      return NextResponse.json({ error: "No tienes acceso a esta academia." }, { status: 403 });
    }
    // 23514 / 22023: los `raise` de la RPC ya vienen en español y para el
    // usuario («el lema admite hasta 160 caracteres»…). Se capitaliza.
    if (error.code === "23514" || error.code === "22023") {
      const m = error.message;
      return NextResponse.json(
        { error: m.charAt(0).toUpperCase() + m.slice(1) + "." },
        { status: 400 },
      );
    }
    console.error("[api/academia/perfil]", error.code, error.message);
    return NextResponse.json({ error: "No se pudo enviar el perfil a revisión." }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
