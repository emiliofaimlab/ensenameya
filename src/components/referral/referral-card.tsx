import Link from "next/link";
import { GiftIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { PanelCard, PanelCardTitle } from "@/components/layout/panel-shell";

/**
 * US-1301 (FL-04) · puerta a «Invita y gana» desde AL02, TU02 y G03.
 *
 * Desde el 2-dic-2026 los referidos son MANUALES: en `/referidos` el usuario
 * cuenta a quién invitó y el admin entrega el beneficio por fuera. La tarjeta
 * no promete monto: el beneficio lo decide el equipo caso a caso.
 */
export function ReferralCard() {
  return (
    <PanelCard>
      <span className="grid size-10 place-items-center rounded-full bg-primary/10 text-primary">
        <GiftIcon className="size-5" />
      </span>
      <PanelCardTitle className="mt-4 text-xl">Invita y gana</PanelCardTitle>
      <p className="mt-1 text-[12.5px] text-[#6b6b6b]">
        Cuéntanos a quién invitaste y te damos un beneficio por cada uno.
      </p>
      <Button asChild className="mt-4 h-10">
        {/* Navegación interna: ni `target` ni `rel`, que el usuario se queda
            dentro de la app. */}
        <Link href="/referidos">Cuéntanos a quién invitaste</Link>
      </Button>
    </PanelCard>
  );
}
