import "server-only";

import type { Database } from "@/lib/database.types";
import { createClient } from "@/lib/supabase/server";

export type AcademiaAdmin = Database["public"]["Functions"]["admin_academias"]["Returns"][number];

/** Todas, con el acuerdo y los contadores. Revienta si falla (regla de oro 10). */
export async function leerAcademias(): Promise<AcademiaAdmin[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_academias");
  if (error) throw new Error(`No se pudieron leer las academias: ${error.message}`);
  return data ?? [];
}


/**
 * L1 · `ingresos_mes_por_moneda` (20261209160200) llega como jsonb
 * `{"USD": 12000, …}` en unidades mínimas, sin el cargo del alumno. Se ordena
 * por moneda y se descarta lo que no sea un número: nunca se suman monedas.
 */
export function ingresosPorMoneda(v: AcademiaAdmin["ingresos_mes_por_moneda"]): [string, number][] {
  if (!v || typeof v !== "object" || Array.isArray(v)) return [];
  return Object.entries(v)
    .filter((e): e is [string, number] => typeof e[1] === "number")
    .sort(([a], [b]) => a.localeCompare(b));
}
