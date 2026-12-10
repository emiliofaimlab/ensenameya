"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";

/**
 * L3 · el botón «Aceptar» de una invitación de academia, para quien YA tiene
 * cuenta → `POST /api/tutor/invitaciones-academia` →
 * `aceptar_mi_invitacion_de_academia(p_member)`.
 *
 * Los rechazos de la RPC (RA-03, invitación caducada, academia pausada, correo
 * sin confirmar) ya vienen con texto para enseñar: van al toast tal cual. Al
 * aceptar lleva a donde decide el servidor según el rol (admin → `/academia`,
 * tutor → `/tutor/verification`, alumno → `/app`); las tres están en `(app)`,
 * igual que las pantallas que montan esta tarjeta (regla 13).
 */
export function AceptarInvitacion({
  memberId,
  academia,
}: {
  memberId: string;
  academia: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function aceptar() {
    setBusy(true);
    const res = await fetch("/api/tutor/invitaciones-academia", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ memberId }),
    }).catch(() => null);
    const json = (await res?.json().catch(() => null)) as
      | { error?: string; destino?: string }
      | null;
    if (!res?.ok) {
      setBusy(false);
      return toast.error(json?.error ?? "No pudimos aceptar la invitación. Inténtalo de nuevo.");
    }
    toast.success(`Aceptaste la invitación de ${academia}.`);
    router.push(json?.destino ?? "/app");
    router.refresh();
  }

  return (
    <Button type="button" className="h-9" disabled={busy} onClick={aceptar}>
      {busy ? "Aceptando…" : "Aceptar"}
    </Button>
  );
}
