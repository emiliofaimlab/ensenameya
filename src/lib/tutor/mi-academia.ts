import "server-only";

import { cache } from "react";

import { createClient } from "@/lib/supabase/server";
import type { Database } from "@/lib/database.types";

/**
 * L3 · «Panel del tutor de academia» (REQUERIMIENTOS §5) · ¿con qué academia da
 * clases el tutor con sesión? `mi_academia_de_tutor()` (`20261209180100`).
 *
 * `null` = tutor independiente (o quien todavía no es tutor). La RPC es
 * security definer a propósito: la RLS de `academies` solo enseña las ACTIVAS,
 * y el tutor de una academia en borrador o suspendida tiene que saber igual de
 * quién es (el aviso y lo que se oculta no pueden depender del estado de ella).
 *
 * Memoizada por petición: la piden el layout de `/tutor` (menú), el resumen
 * (aviso) y las puertas de `products/new|edit`, y en una carga entera todas
 * encuentran la misma promesa.
 *
 * LANZA si la RPC falla (regla de oro 10: un error no es «eres independiente»).
 * Quien no pueda permitirse lanzar —el menú— usa `academiaDelTutorParaMenu()`.
 */
export type AcademiaDelTutor =
  Database["public"]["Functions"]["mi_academia_de_tutor"]["Returns"][number];

export const miAcademiaDeTutor = cache(async (): Promise<AcademiaDelTutor | null> => {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("mi_academia_de_tutor");
  if (error) {
    console.error("[miAcademiaDeTutor] mi_academia_de_tutor:", error.code, error.message);
    throw error;
  }
  return data?.[0] ?? null;
});

/**
 * Para el MENÚ, no para las puertas: ¿se le ocultan las entradas del
 * independiente? No lanza —un fallo aquí tumbaría todo `/tutor` por un menú—;
 * lo registra (ya lo hace `miAcademiaDeTutor`) y pinta el menú completo. Las
 * puertas de verdad están en la BD (`products_guarda_academia`, la RLS de
 * `availability_*`) y en `products/new|edit`, que sí lanzan.
 */
export async function academiaDelTutorParaMenu(): Promise<AcademiaDelTutor | null> {
  try {
    return await miAcademiaDeTutor();
  } catch {
    return null;
  }
}
