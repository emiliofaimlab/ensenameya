"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

/**
 * A3 · RA-17 · «Dar de baja», con el diálogo de la app y no `window.confirm()`
 * (N-34). Mismo diálogo que «Rechazar» en `tutor/reservas/booking-actions.tsx`.
 *
 * Escribe por `/api/academia/tutores/baja` → `academia_baja_tutor`, que
 * devuelve cuántas reservas quedaron «Sin tutor»; ese número se enseña en el
 * aviso de éxito porque es trabajo que la academia tiene pendiente.
 */
export function BajaTutor({
  academyId,
  tutorId,
  nombre,
}: {
  academyId: string;
  tutorId: string;
  nombre: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  async function confirmar() {
    setBusy(true);
    const res = await fetch("/api/academia/tutores/baja", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ academyId, tutorId }),
    });
    const body = (await res.json().catch(() => ({}))) as { error?: string; sinTutor?: number };
    setBusy(false);
    if (!res.ok) {
      toast.error(body.error ?? "No pudimos dar de baja al tutor.");
      return;
    }
    setOpen(false);
    const n = body.sinTutor ?? 0;
    if (n > 0) {
      toast.warning(
        `${nombre} ya no es tutor de tu academia. ${n} ${
          n === 1 ? "reserva quedó" : "reservas quedaron"
        } «Sin tutor»: hay que reasignarlas.`,
        { duration: 10000 },
      );
    } else {
      toast.success(`${nombre} ya no es tutor de tu academia. No tenía reservas por delante.`);
    }
    router.refresh();
  }

  return (
    <>
      <Button
        variant="outline"
        onClick={() => setOpen(true)}
        className="h-10 rounded-[8px] px-3.5 text-[12.5px] text-[#4d4d4d]"
      >
        Dar de baja
      </Button>

      <Dialog open={open} onOpenChange={busy ? undefined : setOpen}>
        <DialogContent className="sm:max-w-[440px]">
          <DialogHeader>
            <DialogTitle>¿Dar de baja a {nombre}?</DialogTitle>
            <DialogDescription>
              Su perfil de tutor queda inactivo y sus mentorías de la academia se
              pausan. Sus reservas futuras quedan «Sin tutor» para que las
              reasignes a otro tutor. Su cuenta no se borra: puede seguir
              entrando como alumno, y puedes volver a invitarlo más adelante.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setOpen(false)}>
              No, volver
            </Button>
            <Button
              disabled={busy}
              onClick={confirmar}
              className="bg-[#bf3333] font-semibold text-white hover:bg-[#a82c2c]"
            >
              {busy ? "Dando de baja…" : "Sí, dar de baja"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
