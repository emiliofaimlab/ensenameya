import type { PillTone } from "@/components/layout/panel-shell";

/**
 * El `estado` que calcula `academia_tutores` (20261209160000) → etiqueta y
 * tono de la píldora. Mismos tonos que el panel del tutor (`panel-shell.tsx`):
 * verde activo, azul en revisión, rojo rechazado; gris lo que espera a otro.
 */
export const ESTADO_TUTOR: Record<string, { label: string; tone: PillTone }> = {
  invitado: { label: "Invitado", tone: "gray" },
  identidad_en_revision: { label: "Identidad en revisión", tone: "blue" },
  activo: { label: "Activo", tone: "green" },
  rechazado: { label: "Rechazado", tone: "red" },
  baja: { label: "Baja", tone: "neutral" },
};

export function estadoTutor(estado: string) {
  return ESTADO_TUTOR[estado] ?? { label: estado, tone: "gray" as PillTone };
}
