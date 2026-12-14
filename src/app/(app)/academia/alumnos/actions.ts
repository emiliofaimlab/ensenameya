"use server";

import { revalidatePath } from "next/cache";

import { createClient } from "@/lib/supabase/server";

/**
 * Reunión 11-dic · mueve los alumnos marcados a un grupo (o los saca: valor
 * vacío). La puerta la pone la RPC (`academia_puerta`): aquí no hace falta
 * `requireAcademiaPropia`, que además obligaría a reenviar el `?a=`.
 */
export async function moverAGrupo(formData: FormData) {
  const academyId = String(formData.get("academyId") ?? "");
  const grupo = String(formData.get("grupo") ?? "");
  const miembros = formData.getAll("member").map(String).filter(Boolean);
  if (!academyId || miembros.length === 0) return;

  const supabase = await createClient();
  const { error } = await supabase.rpc("academia_editar_alumnos", {
    p_academy: academyId,
    p_members: miembros,
    p_datos: { group_id: grupo },
  });
  if (error) throw new Error(`No se pudo mover a los alumnos: ${error.message}`);
  revalidatePath("/academia/alumnos");
}

/** Reunión 11-dic · nombre con el que la academia identifica al alumno y su grupo. */
export async function editarAlumno(formData: FormData) {
  const academyId = String(formData.get("academyId") ?? "");
  const memberId = String(formData.get("memberId") ?? "");
  if (!academyId || !memberId) return;

  const supabase = await createClient();
  const { error } = await supabase.rpc("academia_editar_alumnos", {
    p_academy: academyId,
    p_members: [memberId],
    p_datos: {
      display_name: String(formData.get("nombre") ?? ""),
      group_id: String(formData.get("grupo") ?? ""),
    },
  });
  if (error) throw new Error(`No se pudo guardar el alumno: ${error.message}`);
  revalidatePath("/academia/alumnos", "layout");
}
