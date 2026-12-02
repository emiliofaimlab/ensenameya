"use server";

import { revalidatePath } from "next/cache";

import { requireUser } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";

/**
 * Referidos manuales (2-dic-2026): quien refiere cuenta a quién invitó. Va con
 * el cliente RLS: `referral_reports_insert_own` obliga a que sea el propio
 * usuario, con un rol que tenga, y en estado `pendiente`. Los `check` de la
 * tabla validan longitudes y el formato mínimo del correo.
 */
export async function reportarReferido(formData: FormData) {
  const { user } = await requireUser();
  const texto = (k: string) => String(formData.get(k) ?? "").trim();
  const supabase = await createClient();
  const { error } = await supabase.from("referral_reports").insert({
    referrer_id: user.id,
    referrer_role: texto("rol"),
    referred_name: texto("nombre"),
    referred_email: texto("email").toLowerCase(),
    note: texto("nota") || null,
  });
  if (error) throw new Error("No pudimos guardar tu invitación. Revisa los datos e intenta de nuevo.");
  revalidatePath("/referidos");
}
