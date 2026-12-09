import { NextResponse } from "next/server";

import { getSessionContext } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

/** Las claves que acepta `p_datos` de `academia_editar_tutor` (20261209160100). */
const CLAVES = ["display_name", "headline", "bio", "avatar_path", "categorias"] as const;

/**
 * A3 · §5 Tutores · la academia edita la ficha pública de un tutor SUYO.
 *
 * `academia_editar_tutor` con la sesión del usuario: la puerta y el «ese tutor
 * no es de esta academia» están en la RPC. Clave ausente = no se toca, así que
 * aquí solo se reenvían las claves conocidas que vengan en el cuerpo; el
 * formulario manda únicamente lo que cambió.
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
    tutorId?: unknown;
    datos?: unknown;
  } | null;
  const academyId = typeof body?.academyId === "string" ? body.academyId : "";
  const tutorId = typeof body?.tutorId === "string" ? body.tutorId : "";
  const entrada =
    body?.datos && typeof body.datos === "object" && !Array.isArray(body.datos)
      ? (body.datos as Record<string, unknown>)
      : null;
  if (!academyId || !tutorId || !entrada) {
    return NextResponse.json({ error: "Faltan datos de la ficha." }, { status: 400 });
  }

  const datos: Record<string, string | null | string[]> = {};
  for (const k of CLAVES) {
    if (!(k in entrada)) continue;
    const v = entrada[k];
    if (k === "categorias") {
      if (!Array.isArray(v) || v.some((x) => typeof x !== "string")) {
        return NextResponse.json({ error: "Las categorías no son válidas." }, { status: 400 });
      }
      datos[k] = v as string[];
    } else if (v === null || typeof v === "string") {
      datos[k] = v;
    } else {
      return NextResponse.json({ error: "Faltan datos de la ficha." }, { status: 400 });
    }
  }
  if (Object.keys(datos).length === 0) {
    return NextResponse.json({ error: "No hay cambios que guardar." }, { status: 400 });
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc("academia_editar_tutor", {
    p_academy: academyId,
    p_tutor: tutorId,
    p_datos: datos,
  });
  if (error) {
    // 23514 / 22023 = los `raise` de validación de la RPC, ya en español.
    if (error.code === "23514" || error.code === "22023") {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    // 22P02 = una materia que no es un uuid.
    if (error.code === "22P02") {
      return NextResponse.json({ error: "Alguna categoría no existe." }, { status: 400 });
    }
    if (error.code === "42501") {
      return NextResponse.json({ error: "Ese tutor no es de esta academia." }, { status: 403 });
    }
    console.error("[api/academia/tutores/editar] academia_editar_tutor:", error.code, error.message);
    return NextResponse.json({ error: "No pudimos guardar la ficha. Inténtalo de nuevo." }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
