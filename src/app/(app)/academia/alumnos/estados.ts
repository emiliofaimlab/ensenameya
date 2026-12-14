import type { PillTone } from "@/components/layout/panel-shell";

/** Una fila de `academia_alumnos(p_academy)` (20261209160000). */
export type Alumno = {
  member_id: string;
  email: string;
  profile_id: string | null;
  full_name: string | null;
  avatar_path: string | null;
  status: string;
  invited_at: string | null;
  accepted_at: string | null;
  reservas: number;
  /** Reunión 11-dic · de `academy_members` (no los trae la RPC). */
  display_name?: string | null;
  group_id?: string | null;
};

/** `academy_members.status` → lo que ve la academia. */
export const ESTADO_ALUMNO: Record<string, { label: string; tone: PillTone }> = {
  active: { label: "Activo", tone: "green" },
  invited: { label: "Invitado", tone: "blue" },
  removed: { label: "Baja", tone: "neutral" },
};

/**
 * El nombre que le puso la academia («Juan Pérez», reunión 11-dic); si no, el
 * de su cuenta; si no, el correo.
 */
export function nombreDeAlumno(a: Pick<Alumno, "full_name" | "email" | "display_name">): string {
  return a.display_name?.trim() || a.full_name?.trim() || a.email;
}
