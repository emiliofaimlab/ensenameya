import type { PillTone } from "@/components/layout/panel-shell";

/**
 * Píldora por estado de la oferta: la misma tabla que `tutor/products/page.tsx`
 * (`STATUS_PILL`), con el mismo vocabulario.
 */
export const ESTADO_OFERTA: Record<string, { label: string; tone: PillTone }> = {
  active: { label: "Activa", tone: "green" },
  draft: { label: "Borrador", tone: "neutral" },
  paused: { label: "Pausada", tone: "amber" },
  archived: { label: "Archivada", tone: "neutral" },
};

/** RA-23 · las dos etiquetas de la agenda, compartidas por lista y formulario. */
export const AGENDA_OFERTA: Record<string, string> = {
  booking: "La reserva el alumno",
  assigned: "La asigna la academia",
};
