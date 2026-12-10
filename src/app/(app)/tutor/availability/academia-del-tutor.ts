import "server-only";

import { createClient } from "@/lib/supabase/server";
import type { PeticionDiaLibre } from "./pedir-dia-libre";

/**
 * L2 · RA-14 · ¿la agenda de este tutor la pone una academia?
 *
 * Mira `tutor_profiles.academy_id` y NADA MÁS: es exactamente la condición con
 * la que `soy_tutor_de_academia()` (`20261209170000`) le cierra la escritura de
 * `availability_*`. Si aquí se mirara otra cosa (el estado, la pertenencia en
 * `academy_members`…) la pantalla podría ofrecer botones que la RLS rechaza.
 *
 * El nombre sale embebido por su FK. La RLS de `academies` solo deja ver las
 * ACTIVAS (`academies_select_active`), así que con la academia en borrador o
 * suspendida llega `null` y se dice «tu academia».
 *
 * Con academia, trae también sus peticiones de día libre (política
 * `availability_requests_select_tutor`). Regla 10: un fallo no se convierte en
 * «no has pedido nada»; se registra y la lista sale vacía con `errorPeticiones`.
 *
 * `activo` usa el MISMO criterio que `tutor_pedir_dia_libre` y
 * `academia_resolver_peticion` (`approval_status in ('pending','approved')`).
 * Una baja (RA-17, `suspended`) o un rechazo CONSERVAN `academy_id`: la RLS le
 * sigue cerrando la escritura —solo lectura, igual—, pero la RPC le responde
 * 42501 a cualquier petición, así que la pantalla no le ofrece «Pedir día
 * libre» y le dice que ya no pertenece a la academia.
 *
 * Lanza si la lectura de `tutor_profiles` falla: decidir «independiente» por un
 * error pintaría botones de edición a un tutor de academia.
 */
export async function academiaDelTutor(userId: string): Promise<{
  academia: string;
  activo: boolean;
  peticiones: PeticionDiaLibre[];
  errorPeticiones: boolean;
} | null> {
  const supabase = await createClient();
  const [tp, reqs] = await Promise.all([
    supabase
      .from("tutor_profiles")
      .select("academy_id, approval_status, academies!tutor_profiles_academy_id_fkey(name)")
      .eq("profile_id", userId)
      .maybeSingle(),
    // En paralelo aunque luego no haga falta: para un independiente devuelve
    // cero filas y ahorra un peldaño a la cascada del tutor de academia.
    supabase
      .from("availability_requests")
      .select("id, date, start_time, end_time, reason, status, decision_reason")
      .eq("tutor_id", userId)
      .order("date", { ascending: false })
      .limit(20),
  ]);

  if (tp.error) {
    console.error("[academiaDelTutor] tutor_profiles:", tp.error.code, tp.error.message);
    throw tp.error;
  }
  if (!tp.data?.academy_id) return null;

  if (reqs.error) {
    console.error("[academiaDelTutor] availability_requests:", reqs.error.code, reqs.error.message);
  }

  const embebida = tp.data.academies as { name: string | null } | null;
  return {
    academia: embebida?.name?.trim() || "tu academia",
    activo:
      tp.data.approval_status === "pending" ||
      tp.data.approval_status === "approved",
    peticiones: (reqs.data ?? []) as PeticionDiaLibre[],
    errorPeticiones: Boolean(reqs.error),
  };
}
