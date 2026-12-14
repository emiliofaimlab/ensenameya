"use server";

import { redirect } from "next/navigation";

import { requireRole } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";

/**
 * Reunión 11-dic · el admin PIDE uno de los tres correos de seguimiento para
 * los tutores marcados. No se envía aquí: la RPC deja el pedido y el job de
 * correo lo gotea con tope diario (`20261214120000`). La RPC exige admin y salta
 * a quien ya lo tenía pedido o dejó de estar por aprobar.
 */
export async function pedirSeguimiento(formData: FormData) {
  await requireRole("admin");
  const paso = Number(formData.get("paso"));
  const tutores = formData.getAll("tutor").map(String).filter(Boolean);
  if (![1, 2, 3].includes(paso)) throw new Error("Correo inválido.");
  if (tutores.length === 0) redirect("/admin/tutores?seguimiento=vacio");

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_pedir_seguimiento", {
    p_tutores: tutores,
    p_paso: paso,
  });
  if (error) throw new Error(`No se pudo pedir el correo: ${error.message}`);
  redirect(`/admin/tutores?seguimiento=${paso}-${data ?? 0}-${tutores.length}`);
}
