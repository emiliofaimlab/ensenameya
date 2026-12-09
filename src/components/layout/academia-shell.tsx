import Link from "next/link";
import { InfoIcon } from "lucide-react";

import { ACADEMIA_ITEMS } from "@/components/layout/app-sidebar";
import {
  PanelShell,
  type PanelShellProps,
} from "@/components/layout/panel-shell";
import { queryVerComo } from "@/components/academia/enlaces";

/**
 * Shell de las pantallas del portal `/academia` (A3 · REQUERIMIENTOS §5).
 *
 * Es `TutorShell` con otro menú, a propósito: no hay Figma de academias y el
 * portal copia al panel del tutor (PLAN-CIERRE-ACADEMIAS §0.2) — mismo
 * `PanelShell`, mismo ancho, mismas tarjetas.
 *
 * Lo único propio es el modo «Ver como» (admin de EY con `?a=<id>`):
 *  · la franja de aviso encima del contenido, en TODAS las pantallas del
 *    portal y no en cada una por su cuenta;
 *  · el `?a=` pegado a los enlaces del menú (`hrefQuery`), para que navegar por
 *    el portal no le haga perder la academia que está mirando.
 *
 * Sin contadores todavía: los pendientes viven en el Resumen, y un número en el
 * menú es trabajo que espera AL DUEÑO (`lib/tutor/sidebar-badges.ts`, regla 1);
 * una invitación sin aceptar espera al invitado.
 */
export function AcademiaShell({
  verComoId,
  children,
  ...props
}: Omit<PanelShellProps, "items" | "badges"> & {
  /** El `verComoId` de `requireAcademiaPropia()`: `null` para el dueño. */
  verComoId: string | null;
}) {
  return (
    <PanelShell
      items={ACADEMIA_ITEMS}
      hrefQuery={queryVerComo(verComoId)}
      {...props}
    >
      {verComoId ? (
        // El aviso azul de la casa, tal cual (`admin/tiers/page.tsx`,
        // `tutor/products/asistente/paso-revisar.tsx`): sin estilos propios.
        <div className="flex gap-3 rounded-[16px] border border-[#b2d9ff] bg-[#e5f2ff] p-5">
          <InfoIcon className="mt-0.5 size-5 shrink-0 text-brand" aria-hidden />
          <p className="text-[12.5px] text-[#405980]">
            Estás viendo el portal como el equipo de Enséñame Ya.{" "}
            <Link
              href={`/admin/academias/${verComoId}`}
              className="font-medium text-brand-foreground hover:underline"
            >
              Volver a la academia en el panel de admin
            </Link>
          </p>
        </div>
      ) : null}
      {children}
    </PanelShell>
  );
}
