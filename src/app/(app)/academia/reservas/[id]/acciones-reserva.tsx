"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

const SELECT =
  "mt-1.5 h-[45px] w-full rounded-[10px] border border-[#e0e0e0] bg-muted px-3.5 text-sm text-[#4d4d4d] outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

/**
 * A3 · RA-15/16 · «Reasignar»: el diálogo de la app (N-34), igual que «Dar de
 * baja» en `academia/tutores/[id]/baja-tutor.tsx`. Escribe por
 * `/api/academia/reservas/reasignar`; el error de solape («El tutor nuevo ya
 * tiene otra clase a esa hora») llega de la RPC y se enseña tal cual.
 */
export function ReasignarReserva({
  academyId,
  bookingId,
  tutores,
  sinTutor,
}: {
  academyId: string;
  bookingId: string;
  /** Tutores ACTIVOS de la academia, sin el que ya la da. */
  tutores: { id: string; nombre: string }[];
  sinTutor: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [tutorId, setTutorId] = useState("");

  async function confirmar() {
    if (!tutorId) return toast.error("Elige el tutor nuevo.");
    setBusy(true);
    const res = await fetch("/api/academia/reservas/reasignar", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ academyId, bookingId, tutorId }),
    });
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    setBusy(false);
    if (!res.ok) {
      toast.error(body.error ?? "No pudimos reasignar la reserva.");
      return;
    }
    setOpen(false);
    const nombre = tutores.find((t) => t.id === tutorId)?.nombre ?? "el tutor nuevo";
    toast.success(`Listo: la reserva pasó a ${nombre}. Le avisaremos por correo al alumno y a los tutores.`);
    router.refresh();
  }

  return (
    <>
      <Button
        className="h-[43px] rounded-[8px] px-5 text-sm font-semibold"
        disabled={tutores.length === 0}
        onClick={() => setOpen(true)}
      >
        Reasignar
      </Button>

      <Dialog open={open} onOpenChange={busy ? undefined : setOpen}>
        <DialogContent className="sm:max-w-[440px]">
          <DialogHeader>
            <DialogTitle>Reasignar la reserva</DialogTitle>
            <DialogDescription>
              {sinTutor
                ? "El tutor de esta reserva ya no está en tu academia. "
                : ""}
              Las sesiones que faltan pasan al tutor que elijas; las que ya se
              dieron no cambian. Si la reserva es de pago, el alumno podrá
              cancelarla con el 100 % de reembolso.
            </DialogDescription>
          </DialogHeader>
          <label
            htmlFor="tutor-nuevo"
            className="block text-[11px] font-semibold tracking-wide text-[#808080]"
          >
            TUTOR NUEVO
          </label>
          <select
            id="tutor-nuevo"
            value={tutorId}
            disabled={busy}
            onChange={(e) => setTutorId(e.target.value)}
            className={SELECT}
          >
            <option value="">Elige un tutor…</option>
            {tutores.map((t) => (
              <option key={t.id} value={t.id}>
                {t.nombre}
              </option>
            ))}
          </select>
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setOpen(false)}>
              No, volver
            </Button>
            <Button disabled={busy || !tutorId} onClick={confirmar} className="font-semibold">
              {busy ? "Reasignando…" : "Sí, reasignar"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Motivos del lado de la academia: no son los del tutor ni los del alumno. */
const MOTIVOS = [
  "No tenemos un tutor disponible",
  "El alumno nos pidió cancelarla",
  "Cambio en la programación de la academia",
  "Problemas técnicos",
  "Otro",
];

/**
 * A3 · RA-18 · «Cancelar reserva»: la academia cuenta como la parte tutor, así
 * que el alumno recibe el 100 %. Mismo formulario que
 * `tutor/reservas/[id]/cancelar/cancel-form.tsx` (motivo obligatorio, «No,
 * volver» primero), dentro del diálogo de la app.
 */
export function CancelarReserva({
  academyId,
  bookingId,
  aDevolver,
}: {
  academyId: string;
  bookingId: string;
  /** Lo que se devuelve ahora, ya formateado, o `null` si no hubo pago. */
  aDevolver: string | null;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [detalle, setDetalle] = useState("");

  async function confirmar() {
    if (!motivo) return toast.error("Elige el motivo de la cancelación.");
    setBusy(true);
    const d = detalle.trim();
    const res = await fetch("/api/academia/reservas/cancelar", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ academyId, bookingId, motivo: d ? `${motivo} — ${d}` : motivo }),
    });
    const body = (await res.json().catch(() => ({}))) as { error?: string; pct?: number | null };
    setBusy(false);
    if (!res.ok) {
      toast.error(body.error ?? "No pudimos cancelar la reserva.");
      return;
    }
    setOpen(false);
    // `refund_pct` vale 100 también en una gratuita: el % solo se dice si
    // de verdad se devuelve algo (`aDevolver`).
    toast.success(
      aDevolver && body.pct != null
        ? `Reserva cancelada. Se reembolsa el ${body.pct} % al alumno (${aDevolver}).`
        : "Reserva cancelada.",
    );
    router.refresh();
  }

  return (
    <>
      <Button
        variant="outline"
        className="h-[43px] rounded-[8px] px-4 text-sm text-[#4d4d4d]"
        onClick={() => setOpen(true)}
      >
        Cancelar reserva
      </Button>

      <Dialog open={open} onOpenChange={busy ? undefined : setOpen}>
        <DialogContent className="sm:max-w-[440px]">
          <DialogHeader>
            <DialogTitle>¿Cancelar esta reserva?</DialogTitle>
            <DialogDescription>
              Se cancelan todas las sesiones que faltan
              {aDevolver ? `, con reembolso del 100 % al alumno (${aDevolver})` : ""}.
              Le avisaremos por correo. No se puede deshacer.
            </DialogDescription>
          </DialogHeader>
          <div>
            <label
              htmlFor="motivo"
              className="block text-[11px] font-semibold tracking-wide text-[#808080]"
            >
              MOTIVO
            </label>
            <select
              id="motivo"
              value={motivo}
              disabled={busy}
              onChange={(e) => setMotivo(e.target.value)}
              className={SELECT}
            >
              <option value="">Elige un motivo…</option>
              {MOTIVOS.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
            <label
              htmlFor="detalle"
              className="mt-3.5 block text-[11px] font-semibold tracking-wide text-[#808080]"
            >
              CUÉNTANOS QUÉ PASÓ (OPCIONAL)
            </label>
            <Textarea
              id="detalle"
              value={detalle}
              disabled={busy}
              onChange={(e) => setDetalle(e.target.value)}
              rows={3}
              className="mt-1.5 rounded-[10px] border-[#e0e0e0] bg-muted"
            />
          </div>
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setOpen(false)}>
              No, volver
            </Button>
            <Button
              disabled={busy || !motivo}
              onClick={confirmar}
              className="bg-[#bf3333] font-semibold text-white hover:bg-[#a82c2c]"
            >
              {busy ? "Cancelando…" : "Sí, cancelar la reserva"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
