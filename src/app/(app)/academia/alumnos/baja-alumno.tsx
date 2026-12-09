"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { UserMinusIcon } from "lucide-react";
import { toast } from "sonner";

import { PanelIconButton } from "@/components/layout/panel-controls";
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
 * A3 · §5 Alumnos · «Dar de baja», con el diálogo de la app y no con
 * `window.confirm()` (N-34: el nativo deja de preguntar y devuelve false en
 * silencio). Mismo diálogo que «Rechazar» en `tutor/reservas/booking-actions`.
 *
 * Escribe por `/api/academia/alumnos/baja`, que llama a `academia_baja_alumno`
 * con la sesión del usuario: la puerta de la academia está en la RPC.
 *
 * `variante="icono"` es el botón de la rejilla de la lista; `"boton"`, el de
 * la ficha del alumno.
 */
export function BajaAlumno({
  academyId,
  memberId,
  nombre,
  invitado,
  variante = "icono",
}: {
  academyId: string;
  memberId: string;
  /** Nombre o correo, para el título del diálogo. */
  nombre: string;
  /** Sin cuenta todavía: la baja anula la invitación. */
  invitado: boolean;
  variante?: "icono" | "boton";
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  async function confirmar() {
    setBusy(true);
    const res = await fetch("/api/academia/alumnos/baja", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ academyId, memberId }),
    }).catch(() => null);
    const body = (res ? await res.json().catch(() => ({})) : {}) as { error?: string };
    setBusy(false);
    if (!res?.ok) {
      toast.error(body.error ?? "No pudimos dar de baja al alumno.");
      return;
    }
    setOpen(false);
    toast.success("Alumno dado de baja.");
    router.refresh();
  }

  return (
    <>
      {variante === "icono" ? (
        <PanelIconButton asChild label="Dar de baja">
          <button type="button" onClick={() => setOpen(true)}>
            <UserMinusIcon aria-hidden className="size-4" />
          </button>
        </PanelIconButton>
      ) : (
        <Button
          variant="outline"
          onClick={() => setOpen(true)}
          className="h-10 rounded-[8px] px-3.5 text-[12.5px] text-[#4d4d4d]"
        >
          Dar de baja
        </Button>
      )}

      <Dialog open={open} onOpenChange={busy ? undefined : setOpen}>
        <DialogContent className="sm:max-w-[440px]">
          <DialogHeader>
            <DialogTitle>¿Dar de baja a {nombre}?</DialogTitle>
            <DialogDescription>
              {invitado
                ? "Su invitación deja de valer: si se registra con ese correo, no entra a tu lista. Puedes volver a agregarlo cuando quieras."
                : "Deja de ver las mentorías privadas de tu academia; sus reservas ya hechas siguen. Puedes volver a agregarlo cuando quieras."}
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
