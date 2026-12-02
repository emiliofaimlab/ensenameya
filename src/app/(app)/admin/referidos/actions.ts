"use server";

import { revalidatePath } from "next/cache";

import { requireRole } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";

/**
 * Referidos manuales (2-dic-2026): el admin cierra un reporte. El beneficio se
 * entrega FUERA de la app; aquí solo queda el rastro (`benefit_note`). Va con
 * el cliente RLS: `referral_reports_update_admin` exige `has_role('admin')`.
 */
export async function resolverReferido(formData: FormData) {
  const { user } = await requireRole("admin");
  const id = String(formData.get("id") ?? "");
  const status = String(formData.get("status") ?? "");
  if (status !== "entregado" && status !== "descartado") throw new Error("Estado inválido.");
  const nota = String(formData.get("benefit_note") ?? "").trim().slice(0, 2000);

  const supabase = await createClient();
  const { error } = await supabase
    .from("referral_reports")
    .update({
      status,
      benefit_note: nota || null,
      resolved_at: new Date().toISOString(),
      resolved_by: user.id,
    })
    .eq("id", id)
    // Solo los pendientes: dos admins a la vez no se pisan la nota.
    .eq("status", "pendiente");
  if (error) throw new Error("No se pudo guardar. Intenta de nuevo.");
  revalidatePath("/admin/referidos");
}
