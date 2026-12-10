"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

/**
 * L2 · RA-14 · Aceptar naranja / Rechazar outline de una petición de día libre.
 * Copia `AcceptRejectButtons` (`tutor/reservas/booking-actions.tsx`): mismos
 * tamaños, mismo diálogo de la app (no `window.confirm()`, por la trampa que
 * se cuenta allí).
 *
 * Aceptar no pregunta: es la acción esperada y crea un bloqueo que se puede
 * quitar desde «Excepciones». Rechazar sí, porque es donde cabe el motivo
 * (opcional), que le llega al tutor en el aviso NTF-46.
 *
 * `soloRechazar`: la fecha ya pasó y la RPC rechazaría «Aceptar» con 23514
 * («esa fecha ya pasó: solo se puede rechazar»); no se ofrece una acción que
 * siempre falla.
 *
 * → `POST /api/academia/horarios/peticiones` → `academia_resolver_peticion`.
 */
export function ResolverPeticion({
  academyId,
  requestId,
  tutor,
  soloRechazar = false,
}: {
  academyId: string;
  requestId: string;
  tutor: string;
  soloRechazar?: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [motivo, setMotivo] = useState("");

  async function resolver(aceptar: boolean) {
    setBusy(true);
    const res = await fetch("/api/academia/horarios/peticiones", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        academyId,
        requestId,
        aceptar,
        motivo: aceptar ? null : motivo.trim() || null,
      }),
    }).catch(() => null);
    const json = (await res?.json().catch(() => null)) as { error?: string } | null;
    setBusy(false);
    if (!res?.ok) {
      return toast.error(json?.error ?? "No pudimos resolver la petición. Inténtalo de nuevo.");
    }
    setConfirming(false);
    setMotivo("");
    toast.success(
      aceptar
        ? "Día libre aceptado: ya está bloqueado en su agenda."
        : "Petición rechazada.",
    );
    router.refresh();
  }

  return (
    <div className="flex gap-2">
      {soloRechazar ? null : (
        <Button
          disabled={busy}
          onClick={() => resolver(true)}
          className="h-10 rounded-[8px] px-3.5 text-[12.5px] font-semibold"
        >
          Aceptar
        </Button>
      )}
      <Button
        variant="outline"
        disabled={busy}
        onClick={() => setConfirming(true)}
        className="h-10 rounded-[8px] px-3.5 text-[12.5px] text-[#4d4d4d]"
      >
        Rechazar
      </Button>

      <Dialog open={confirming} onOpenChange={busy ? undefined : setConfirming}>
        <DialogContent className="sm:max-w-[440px]">
          <DialogHeader>
            <DialogTitle>¿Rechazar esta petición?</DialogTitle>
            <DialogDescription>
              La agenda de {tutor} no cambia y le avisamos de que la
              rechazaste. Si quieres, dile por qué.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-1.5">
            <Label htmlFor={`motivo-${requestId}`}>Motivo (opcional)</Label>
            <Textarea
              id={`motivo-${requestId}`}
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
              maxLength={500}
              rows={3}
              placeholder="Ej. Ese día tenemos el grupo completo"
            />
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => setConfirming(false)}
            >
              No, volver
            </Button>
            <Button
              disabled={busy}
              onClick={() => resolver(false)}
              className="bg-[#bf3333] font-semibold text-white hover:bg-[#a82c2c]"
            >
              {busy ? "Rechazando…" : "Sí, rechazar"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
