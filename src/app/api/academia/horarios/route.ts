import { NextResponse } from "next/server";

import { getSessionContext } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";
import type { Json } from "@/lib/database.types";

export const runtime = "nodejs";

/** Los `raise` de la RPC van en minúscula y sin punto: se enseñan como frase. */
const frase = (m: string) => (m ? `${m.charAt(0).toUpperCase()}${m.slice(1)}${/[.!?]$/.test(m) ? "" : "."}` : m);

/** Tope de elementos por lista: la pantalla manda uno, o los de una copia. */
const MAX_POR_LISTA = 60;
const LISTAS = ["reglas", "reglas_borrar", "excepciones", "excepciones_borrar"] as const;

/**
 * L2 · A3 · §5 Horarios · RA-14 · la academia escribe la agenda de un tutor
 * suyo: `academia_guardar_horario` (20261209170000), con la sesión del usuario.
 *
 * La puerta (`academia_puerta`: dueño o admin de EY en «Ver como»), que el
 * tutor sea ACTIVO de la academia, que cada id sea de ese tutor y el solape de
 * franjas viven en la RPC. Aquí solo se comprueba la forma del cuerpo.
 *
 * Cuerpo: `{ academyId, tutorId, cambios }`, con `cambios` en el formato de
 * `p_cambios` (`tutor/availability/guardar-horario.ts`).
 */
export async function POST(req: Request) {
  const origen = req.headers.get("origin");
  if (origen && new URL(origen).host !== req.headers.get("host")) {
    return NextResponse.json({ error: "Petición inválida." }, { status: 403 });
  }

  const { user } = await getSessionContext();
  if (!user) return NextResponse.json({ error: "Tu sesión expiró. Vuelve a entrar." }, { status: 401 });

  const body = (await req.json().catch(() => null)) as
    | { academyId?: unknown; tutorId?: unknown; cambios?: unknown }
    | null;
  const academyId = typeof body?.academyId === "string" ? body.academyId : "";
  const tutorId = typeof body?.tutorId === "string" ? body.tutorId : "";
  const cambios = body?.cambios;
  if (!academyId || !tutorId || !cambios || typeof cambios !== "object" || Array.isArray(cambios)) {
    return NextResponse.json({ error: "Faltan datos del horario." }, { status: 400 });
  }

  // Solo las cuatro listas que entiende la RPC, y con tope.
  const limpio: Record<string, unknown[]> = {};
  for (const k of LISTAS) {
    const v = (cambios as Record<string, unknown>)[k];
    if (v === undefined) continue;
    if (!Array.isArray(v) || v.length > MAX_POR_LISTA) {
      return NextResponse.json({ error: "Datos del horario no válidos." }, { status: 400 });
    }
    limpio[k] = v;
  }
  if (Object.keys(limpio).length === 0) {
    return NextResponse.json({ error: "No hay cambios que guardar." }, { status: 400 });
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("academia_guardar_horario", {
    p_academy: academyId,
    p_tutor: tutorId,
    p_cambios: limpio as Json,
  });
  if (error) {
    // 23514 / 22023 = validación de la RPC (horas, solape, forma), ya en
    // español. 42501 = puerta o propiedad: «no tienes acceso a esta academia»,
    // «ese tutor no es un tutor activo…», «alguna franja no es de este tutor».
    // Los tres se enseñan TAL CUAL: los escribió la RPC para esta pantalla.
    if (error.code === "23514" || error.code === "22023" || error.code === "P0001") {
      return NextResponse.json({ error: frase(error.message) }, { status: 400 });
    }
    if (error.code === "42501") {
      return NextResponse.json({ error: frase(error.message) || "No tienes acceso a esta academia." }, { status: 403 });
    }
    if (error.code === "22P02" || error.code === "22007" || error.code === "22008") {
      return NextResponse.json({ error: "Alguna fecha u hora no es válida." }, { status: 400 });
    }
    console.error("[api/academia/horarios] academia_guardar_horario:", error.code, error.message);
    return NextResponse.json({ error: "No pudimos guardar el horario. Inténtalo de nuevo." }, { status: 500 });
  }

  return NextResponse.json({ ok: true, ids: data });
}
