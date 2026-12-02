import { StatusPill, type PillTone } from "@/components/layout/panel-shell";

const ESTADOS: Record<string, { label: string; tone: PillTone }> = {
  pendiente: { label: "Pendiente", tone: "amber" },
  entregado: { label: "Entregado", tone: "green" },
  descartado: { label: "Descartado", tone: "neutral" },
};

/** Estado de un `referral_reports`, igual en `/referidos` y en `/admin/referidos`. */
export function EstadoReferido({ status }: { status: string }) {
  const e = ESTADOS[status] ?? { label: status, tone: "gray" as const };
  return <StatusPill tone={e.tone}>{e.label}</StatusPill>;
}
