import "server-only";

import type { Database } from "@/lib/database.types";
import { nombrePais } from "@/lib/payouts";
import { createAdminClient } from "@/lib/supabase/admin";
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

/**
 * Lote 1 · países del select «País de cobro»: los que la app ya sabe pagar
 * (`payout_country_rules`, el banco) más los que rutea `payment_routing_rules`
 * (Venezuela va por canales manuales y no tiene fila en la primera). Nombre en
 * español, ordenado por nombre. Revienta si falla: un select vacío mentiría.
 *
 * `payment_routing_rules` solo la lee `service_role` (como en `admin/payouts`):
 * con el cliente de sesión vuelve vacía y Venezuela desaparecía. Solo la
 * llaman pantallas tras `requireRole("admin")`. Sin la clave, se queda con
 * la primera tabla en vez de tumbar la pantalla.
 */
export async function paisesDeCobro(): Promise<{ value: string; label: string }[]> {
  const supabase = await createClient();
  let servicio: ReturnType<typeof createAdminClient> | null = null;
  try {
    servicio = createAdminClient();
  } catch {
    console.error("[paisesDeCobro] sin service_role: la lista no trae los países solo del ruteo");
  }
  const [reglas, ruteo] = await Promise.all([
    supabase.from("payout_country_rules").select("country"),
    servicio
      ? servicio.from("payment_routing_rules").select("payee_country")
      : Promise.resolve({ data: [] as { payee_country: string | null }[], error: null }),
  ]);
  if (ruteo.error) console.error("[paisesDeCobro] payment_routing_rules:", ruteo.error.message);
  if (reglas.error) throw new Error(`No se pudieron leer los países: ${reglas.error.message}`);
  const codigos = new Set<string>((reglas.data ?? []).map((r) => r.country));
  for (const r of ruteo.data ?? []) if (r.payee_country) codigos.add(r.payee_country);
  return [...codigos]
    .map((c) => ({ value: c, label: `${nombrePais(c)} (${c})` }))
    .sort((a, b) => a.label.localeCompare(b.label, "es"));
}
