"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { DateInput } from "@/components/ui/date-input";
import {
  PanelCardTitle,
  StatusPill,
  type PillTone,
} from "@/components/layout/panel-shell";

export type PeticionDiaLibre = {
  id: string;
  date: string;
  start_time: string | null;
  end_time: string | null;
  reason: string | null;
  status: string;
  decision_reason: string | null;
};

const ESTADO: Record<string, { label: string; tone: PillTone }> = {
  pending: { label: "Pendiente", tone: "amber" },
  accepted: { label: "Aceptado", tone: "green" },
  rejected: { label: "Rechazado", tone: "red" },
};

const hhmm = (t: string) => t.slice(0, 5);
const today = () => new Date().toISOString().slice(0, 10);

// Mismo formato que `ExceptionsManager`: 'YYYY-MM-DD' sin pasar por UTC.
function formatDate(d: string) {
  const [y, m, day] = d.split("-").map(Number);
  return new Date(y, m - 1, day).toLocaleDateString("es", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

/**
 * L2 · RA-14 · el tutor de una academia no toca su agenda: PIDE un día libre
 * (o un rango de horas) y la academia lo acepta —se crea el bloqueo— o lo
 * rechaza. → `POST /api/tutor/dia-libre` → `tutor_pedir_dia_libre`.
 *
 * Copia la tarjeta de `ExceptionsManager` (lista primero, «+ Pedir» en la
 * cabecera y el formulario plegado debajo): es la tarjeta que tiene al lado y
 * hace lo mismo con un paso más.
 */
export function PedirDiaLibre({
  academia,
  peticiones,
  titulo = "Días libres",
}: {
  academia: string;
  peticiones: PeticionDiaLibre[];
  titulo?: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [abierto, setAbierto] = useState(false);
  const [date, setDate] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [reason, setReason] = useState("");

  async function pedir(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!date) return toast.error("Elige una fecha.");
    // Mismas reglas que la RPC, dichas antes de ir al servidor.
    if (!!start !== !!end)
      return toast.error("Indica hora de inicio y fin, o deja ambas vacías.");
    if (start && end && end <= start)
      return toast.error("La hora de fin debe ser mayor a la de inicio.");

    setBusy(true);
    const res = await fetch("/api/tutor/dia-libre", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        fecha: date,
        desde: start || null,
        hasta: end || null,
        motivo: reason.trim() || null,
      }),
    }).catch(() => null);
    const json = (await res?.json().catch(() => null)) as { error?: string } | null;
    setBusy(false);
    if (!res?.ok) {
      return toast.error(json?.error ?? "No pudimos enviar la petición. Inténtalo de nuevo.");
    }
    toast.success(`Petición enviada a ${academia}.`);
    setDate("");
    setStart("");
    setEnd("");
    setReason("");
    setAbierto(false);
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <PanelCardTitle className="min-w-0 truncate">{titulo}</PanelCardTitle>
        <Button
          type="button"
          variant="outline"
          size="lg"
          disabled={busy}
          aria-expanded={abierto}
          aria-controls="form-dia-libre"
          onClick={() => setAbierto(!abierto)}
          className="ml-auto rounded-[10px] px-3 text-[13px] text-[#595959]"
        >
          + Pedir día libre
        </Button>
      </div>

      {peticiones.length === 0 ? (
        <p className="text-xs text-[#6b6b6b]">
          No has pedido días libres. Si necesitas uno, pídeselo a {academia}:
          cuando lo acepte, se bloquea en tu agenda.
        </p>
      ) : (
        <ul className="divide-y divide-[#e0e0e0]">
          {peticiones.map((p) => {
            const estado = ESTADO[p.status] ?? { label: p.status, tone: "gray" as PillTone };
            return (
              <li
                key={p.id}
                className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0"
              >
                <span className="min-w-0">
                  <span className="block text-[13px] font-medium text-[#404040]">
                    {formatDate(p.date)}
                  </span>
                  <span className="block text-xs text-[#6b6b6b]">
                    {p.start_time && p.end_time
                      ? `${hhmm(p.start_time)}–${hhmm(p.end_time)}`
                      : "todo el día"}
                    {p.reason ? ` · ${p.reason}` : ""}
                  </span>
                  {p.decision_reason ? (
                    <span className="block text-xs text-[#6b6b6b]">
                      {academia}: {p.decision_reason}
                    </span>
                  ) : null}
                </span>
                <StatusPill tone={estado.tone}>{estado.label}</StatusPill>
              </li>
            );
          })}
        </ul>
      )}

      {abierto ? (
        <form
          id="form-dia-libre"
          onSubmit={pedir}
          className="grid gap-3 rounded-[12px] border border-[#e0e0e0] p-4 sm:grid-cols-2"
        >
          <div className="grid gap-1.5 sm:col-span-2">
            <Label htmlFor="libre-date">Fecha</Label>
            <DateInput id="libre-date" min={today()} value={date} onChange={setDate} required />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="libre-start">Desde (opcional)</Label>
            <Input id="libre-start" type="time" value={start} onChange={(e) => setStart(e.target.value)} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="libre-end">Hasta (opcional)</Label>
            <Input id="libre-end" type="time" value={end} onChange={(e) => setEnd(e.target.value)} />
          </div>
          <div className="grid gap-1.5 sm:col-span-2">
            <Label htmlFor="libre-reason">Motivo (opcional)</Label>
            <Input
              id="libre-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={500}
              placeholder="Ej. Cita médica"
            />
          </div>
          <Button type="submit" disabled={busy} className="sm:col-span-2">
            {busy ? "Enviando…" : "Enviar petición"}
          </Button>
        </form>
      ) : null}
    </div>
  );
}
