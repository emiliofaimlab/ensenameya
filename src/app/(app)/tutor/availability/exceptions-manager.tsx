"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { createClient } from "@/lib/supabase/client";
import type { Database } from "@/lib/database.types";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { DateInput } from "@/components/ui/date-input";
import { PanelCardTitle } from "@/components/layout/panel-shell";
import type { GuardarHorario } from "./guardar-horario";

type ExcType = Database["public"]["Enums"]["availability_exception_type"];

export type Exception = {
  id: string;
  date: string;
  type: ExcType;
  start_time: string | null;
  end_time: string | null;
  reason: string | null;
};

const selectClasses =
  "h-8 w-full rounded-lg border border-input bg-transparent px-2.5 py-1 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:text-sm dark:bg-input/30";

const hhmm = (t: string) => t.slice(0, 5);
const today = () => new Date().toISOString().slice(0, 10);

// Fecha 'YYYY-MM-DD' → texto legible sin desfase de timezone (no usar new Date()).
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
 * Excepciones puntuales del tutor (194:218).
 *
 * §3.4 (paquete v2, 8-sep-2026) · LA LISTA PRIMERO y el formulario detrás, que
 * abre «+ Añadir» desde la cabecera de la tarjeta. Antes el alta iba en un
 * `<details>` al pie: el orden da igual mientras haya una excepción, pero con
 * cinco el tutor tenía que recorrer el formulario entero para llegar a lo que
 * venía a mirar. Lo que se consulta va delante; lo que se rellena de vez en
 * cuando, detrás y plegado.
 */
export function ExceptionsManager({
  userId,
  exceptions,
  titulo,
  guardar,
  soloLectura = false,
  vacio,
}: {
  userId: string;
  exceptions: Exception[];
  /**
   * §3.4 · título de la tarjeta. Lo pinta este componente por lo mismo que en
   * `AvailabilityManager`: el botón «+ Añadir» comparte fila con el título y
   * abre un formulario cuyo estado vive aquí.
   */
  titulo?: string;
  /**
   * L2 · RA-14 · igual que en `AvailabilityManager`: si llega (portal de la
   * academia), el alta y el borrado van por esta función, en el formato de
   * `academia_guardar_horario`. Sin ella, lo de siempre.
   */
  guardar?: GuardarHorario;
  /** L2 · RA-14 · el tutor de academia ve sus bloqueos, sin «+ Agregar» ni «Quitar». */
  soloLectura?: boolean;
  /** Texto de la lista vacía, si el de siempre no vale. */
  vacio?: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [abierto, setAbierto] = useState(false);
  const [date, setDate] = useState("");
  const [type, setType] = useState<ExcType>("block");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [reason, setReason] = useState("");

  async function addException(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!date) return toast.error("Elige una fecha.");
    // Rango: ambos o ninguno; si hay rango, fin > inicio (espeja el check de BD).
    if (!!start !== !!end)
      return toast.error("Indica hora de inicio y fin, o deja ambas vacías.");
    if (start && end && end <= start)
      return toast.error("La hora de fin debe ser mayor a la de inicio.");

    setBusy(true);
    let fallo: string | null = null;
    if (guardar) {
      fallo = await guardar({
        excepciones: [
          {
            date,
            type,
            start_time: start || null,
            end_time: end || null,
            reason: reason.trim() || null,
          },
        ],
      });
    } else {
      const supabase = createClient();
      const { error } = await supabase.from("availability_exceptions").insert({
        tutor_id: userId,
        date,
        type,
        start_time: start || null,
        end_time: end || null,
        reason: reason.trim() || null,
      });
      if (error) fallo = error.message || "No se pudo guardar la excepción.";
    }
    setBusy(false);
    if (fallo) return toast.error(fallo);
    // «Añadida» y no «agregada»: el botón que abre dice «+ Añadir» y el que
    // envía, «Añadir excepción». Dos palabras para la misma idea en la misma
    // tarjeta es exactamente lo que se arregló en el horario semanal en agosto.
    toast.success("Excepción agregada.");
    setDate("");
    setStart("");
    setEnd("");
    setReason("");
    // Se cierra al guardar: la excepción recién creada aparece arriba, en la
    // lista, y dejar el formulario abierto la tapaba.
    setAbierto(false);
    router.refresh();
  }

  async function removeException(id: string) {
    setBusy(true);
    if (guardar) {
      const fallo = await guardar({ excepciones_borrar: [id] });
      setBusy(false);
      if (fallo) return toast.error(fallo);
      router.refresh();
      return;
    }
    const supabase = createClient();
    // ⚠️ `.select()`: un `delete` que la RLS filtra no falla, borra cero filas.
    // Sin contarlas, «Quitar» no decía nada y la excepción seguía ahí.
    const { data, error } = await supabase
      .from("availability_exceptions")
      .delete()
      .eq("id", id)
      .select("id");
    setBusy(false);
    if (error) return toast.error("No se pudo eliminar.");
    if (!data?.length) {
      return toast.error("No se pudo eliminar: no tienes permiso sobre esta excepción.");
    }
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        {titulo ? (
          <PanelCardTitle className="min-w-0 truncate">{titulo}</PanelCardTitle>
        ) : null}
        {/* `aria-controls` con el `id` del formulario: `aria-expanded` a secas
            anuncia «expandido» sin decir qué, y aquí además la lista se mete
            entre el botón y el formulario. */}
        {soloLectura ? null : (
          <Button
            type="button"
            variant="outline"
            size="lg"
            disabled={busy}
            aria-expanded={abierto}
            aria-controls="form-excepcion"
            onClick={() => setAbierto(!abierto)}
            className="ml-auto rounded-[10px] px-3 text-[13px] text-[#595959]"
          >
            + Agregar
          </Button>
        )}
      </div>

      {exceptions.length === 0 ? (
        <p className="text-xs text-[#6b6b6b]">
          {vacio ??
            "Sin excepciones. Bloquea un día libre o abre un horario extra puntual."}
        </p>
      ) : (
        <ul className="divide-y divide-[#e0e0e0]">
          {exceptions.map((x) => (
            <li
              key={x.id}
              className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0"
            >
              <span className="min-w-0">
                <span className="block text-[13px] font-medium text-[#404040]">
                  {formatDate(x.date)}
                </span>
                <span className="block text-xs text-[#6b6b6b]">
                  {x.type === "block" ? "Bloqueado" : "Abierto extra"} ·{" "}
                  {x.start_time && x.end_time
                    ? `${hhmm(x.start_time)}–${hhmm(x.end_time)}`
                    : "todo el día"}
                  {x.reason ? ` · ${x.reason}` : ""}
                </span>
              </span>
              {soloLectura ? null : (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() => removeException(x.id)}
                  className="h-[34px] rounded-[8px] px-3 text-[13px] text-[#595959]"
                >
                  Quitar
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}

      {abierto && !soloLectura ? (
        <form
          id="form-excepcion"
          onSubmit={addException}
          className="grid gap-3 rounded-[12px] border border-[#e0e0e0] p-4 sm:grid-cols-2"
        >
          <div className="grid gap-1.5">
            <Label htmlFor="exc-date">Fecha</Label>
            <DateInput id="exc-date" min={today()} value={date} onChange={setDate} required />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="exc-type">Tipo</Label>
            <select id="exc-type" className={selectClasses} value={type} onChange={(e) => setType(e.target.value as ExcType)}>
              <option value="block">Bloquear</option>
              <option value="open">Abrir extra</option>
            </select>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="exc-start">Desde (opcional)</Label>
            <Input id="exc-start" type="time" value={start} onChange={(e) => setStart(e.target.value)} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="exc-end">Hasta (opcional)</Label>
            <Input id="exc-end" type="time" value={end} onChange={(e) => setEnd(e.target.value)} />
          </div>
          <div className="grid gap-1.5 sm:col-span-2">
            <Label htmlFor="exc-reason">Motivo (opcional)</Label>
            <Input id="exc-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={120} placeholder="Ej. Vacaciones" />
          </div>
          <Button type="submit" disabled={busy} className="sm:col-span-2">Agregar excepción</Button>
        </form>
      ) : null}
    </div>
  );
}
