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
};

/** `academy_members.status` → lo que ve la academia. */
export const ESTADO_ALUMNO: Record<string, { label: string; tone: PillTone }> = {
  active: { label: "Activo", tone: "green" },
  invited: { label: "Invitado", tone: "blue" },
  removed: { label: "Baja", tone: "neutral" },
};

/** Nombre si tiene cuenta con nombre; si no, el correo. */
export function nombreDeAlumno(a: Pick<Alumno, "full_name" | "email">): string {
  return a.full_name?.trim() || a.email;
}
