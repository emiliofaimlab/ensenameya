"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { formatSessionTime } from "@/lib/booking";
import type { FormatoHora } from "@/lib/hora";
import { zonaLegible } from "@/lib/zona-legible";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DateInput } from "@/components/ui/date-input";
import { FieldError } from "@/components/form/field-error";
import { SearchableSelect } from "@/components/form/searchable-select";
import { TimezoneSelect } from "@/components/form/timezone-select";
import { WEEKDAYS } from "@/app/(app)/tutor/availability/availability-manager";
import { hoyEn, motivoLegible, type Conflicto, type OfertaAsignable } from "./asignacion";

/** Orden de lectura de la disponibilidad del tutor: Lunes…Domingo. */
const DISPLAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

type Resultado = {
  creada?: boolean;
  sesiones?: number;
  fechas?: string[];
  zona?: string;
  detalle?: Conflicto[];
  de_pago?: boolean;
  error?: string;
};

type Errores = Partial<Record<"oferta" | "dias" | "hora" | "desde" | "hasta" | "zona", string>>;

/**
 * L3 · A3b · RA-24/25 · «Asignar horario». Equivalente: el alta de
 * `ExceptionsManager` (lista primero, «+ Asignar» abre el formulario) + los
 * chips de día de `availability-manager.tsx` + `SearchableSelect`/`FieldError`.
 *
 * «Previsualizar» llama con `simular: true`: fechas y conflictos sin crear
 * nada. «Asignar» crea; si algo choca, la RPC tampoco crea y se enseña lo
 * mismo que en la previsualización.
 */
export function AsignarHorario({
  academyId,
  alumnoId,
  ofertas,
  tz,
  formato,
}: {
  academyId: string;
  /** `profile_id` del alumno, no el `member_id`. */
  alumnoId: string;
  ofertas: OfertaAsignable[];
  /** Zona del que mira: las fechas de la previsualización salen en ella. */
  tz: string;
  formato: FormatoHora;
}) {
  const router = useRouter();
  const [abierto, setAbierto] = useState(false);
  // Qué acción está en curso: solo su botón cambia de texto.
  const [enCurso, setEnCurso] = useState<"simular" | "asignar" | null>(null);
  const busy = enCurso !== null;
  const [ofertaId, setOfertaId] = useState(ofertas.length === 1 ? ofertas[0].id : "");
  const [dias, setDias] = useState<Set<number>>(new Set());
  const [hora, setHora] = useState("");
  const [desde, setDesde] = useState("");
  const [hasta, setHasta] = useState("");
  const [otraZona, setOtraZona] = useState(false);
  const [zona, setZona] = useState("");
  const [errores, setErrores] = useState<Errores>({});
  const [vista, setVista] = useState<Resultado | null>(null);

  const oferta = ofertas.find((o) => o.id === ofertaId) ?? null;
  const dePago = oferta ? oferta.priceAmount > 0 : false;

  // Cualquier cambio deja vieja la previsualización.
  const tocar = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    setVista(null);
  };

  function validar(): Errores {
    const e: Errores = {};
    if (!ofertaId) e.oferta = "Elige la oferta.";
    if (dias.size === 0) e.dias = "Elige al menos un día.";
    if (!hora) e.hora = "Elige la hora.";
    if (!desde) e.desde = "Elige la fecha de inicio.";
    if (!hasta) e.hasta = "Elige la fecha de fin.";
    else if (desde && hasta < desde) e.hasta = "La fecha de fin es anterior a la de inicio.";
    if (otraZona && !zona) e.zona = "Elige la zona horaria.";
    return e;
  }

  async function enviar(simular: boolean) {
    const e = validar();
    setErrores(e);
    if (Object.keys(e).length > 0) return;
    setEnCurso(simular ? "simular" : "asignar");
    const res = await fetch("/api/academia/asignaciones", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        academyId,
        alumno: alumnoId,
        producto: ofertaId,
        dias: [...dias],
        hora,
        desde,
        hasta,
        zona: otraZona ? zona : null,
        simular,
      }),
    }).catch(() => null);
    const body = ((await res?.json().catch(() => null)) ?? {}) as Resultado;
    setEnCurso(null);
    if (!res?.ok) {
      toast.error(body.error ?? "No pudimos asignar el horario. Inténtalo de nuevo.");
      return;
    }
    if (body.creada) {
      toast.success(
        body.de_pago
          ? `Horario asignado: ${body.sesiones} sesiones. El alumno pagará desde «Mis reservas»; le avisamos por correo.`
          : `Horario asignado: ${body.sesiones} sesiones. Le avisamos al alumno por correo.`,
      );
      setVista(null);
      setDias(new Set());
      setHora("");
      setDesde("");
      setHasta("");
      setAbierto(false);
      router.refresh();
      return;
    }
    setVista(body);
    if (!simular) toast.error("No se asignó nada: algunas fechas no se pueden. Revísalas abajo.");
  }

  function onSubmit(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    void enviar(false);
  }

  const conflictos = new Map((vista?.detalle ?? []).map((c) => [c.inicio, c.motivo]));

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-[13px] text-[#6b6b6b]">
          Ponle al alumno una agenda fija con una oferta «La asigna la academia».
        </p>
        <Button
          type="button"
          variant="outline"
          size="lg"
          disabled={busy || ofertas.length === 0}
          aria-expanded={abierto}
          aria-controls="form-asignar"
          onClick={() => setAbierto(!abierto)}
          className="ml-auto rounded-[10px] px-3 text-[13px] text-[#595959]"
        >
          + Asignar horario
        </Button>
      </div>

      {ofertas.length === 0 ? (
        <p className="text-xs text-[#6b6b6b]">
          No tienes ofertas activas con agenda «La asigna la academia». Crea una
          en Ofertas para poder asignarle un horario.
        </p>
      ) : null}

      {abierto && ofertas.length > 0 ? (
        <form
          id="form-asignar"
          onSubmit={onSubmit}
          noValidate
          className="grid gap-3 rounded-[12px] border border-[#e0e0e0] p-4 sm:grid-cols-2"
        >
          <div className="grid gap-1.5 sm:col-span-2">
            <Label htmlFor="asig-oferta">Oferta</Label>
            <SearchableSelect
              id="asig-oferta"
              value={ofertaId}
              onChange={tocar(setOfertaId)}
              options={ofertas.map((o) => ({
                value: o.id,
                label: o.title,
                hint: o.tutorName ? `con ${o.tutorName}` : undefined,
                search: o.tutorName ?? undefined,
              }))}
              ariaLabel="Oferta"
              describedBy={errores.oferta ? "asig-oferta-error" : undefined}
              placeholder="Elige una oferta…"
              searchPlaceholder="Busca por oferta o tutor"
              emptyLabel="Ninguna oferta coincide"
              disabled={busy}
            />
            <FieldError id="asig-oferta-error" message={errores.oferta} />
            {oferta ? (
              <p className="text-xs text-[#6b6b6b]">
                La da {oferta.tutorName?.trim() || "el tutor de la oferta"} · sesiones de{" "}
                {oferta.sessionDurationMin} min
                {oferta.pricingModel === "per_package" && oferta.packageNumSessions
                  ? ` · paquete de ${oferta.packageNumSessions} sesiones: el rango tiene que dar justo esas`
                  : ""}
              </p>
            ) : null}
          </div>

          <div className="grid gap-1.5 sm:col-span-2">
            <p id="asig-dias-titulo" className="text-sm font-medium">
              Días de la semana
            </p>
            {/* Mismos chips que «Copiar el horario» de availability-manager.tsx. */}
            <div
              role="group"
              aria-labelledby="asig-dias-titulo"
              aria-describedby={errores.dias ? "asig-dias-error" : undefined}
              className="flex flex-wrap gap-1.5"
            >
              {DISPLAY_ORDER.map((d) => {
                const marcado = dias.has(d);
                return (
                  <label
                    key={d}
                    className={`inline-flex h-9 cursor-pointer items-center gap-2 rounded-full border px-3 text-[13px] transition-colors ${
                      marcado
                        ? "border-brand bg-brand/10 text-[#0b4f96]"
                        : "border-input bg-card text-[#4d4d4d]"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={marcado}
                      disabled={busy}
                      onChange={() => {
                        setDias((p) => {
                          const next = new Set(p);
                          if (!next.delete(d)) next.add(d);
                          return next;
                        });
                        setVista(null);
                      }}
                      className="size-4 accent-brand"
                    />
                    {WEEKDAYS[d]}
                  </label>
                );
              })}
            </div>
            <FieldError id="asig-dias-error" message={errores.dias} />
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="asig-hora">Hora</Label>
            <Input
              id="asig-hora"
              type="time"
              value={hora}
              disabled={busy}
              aria-invalid={Boolean(errores.hora)}
              aria-describedby={errores.hora ? "asig-hora-error" : undefined}
              onChange={(e) => tocar(setHora)(e.target.value)}
            />
            <FieldError id="asig-hora-error" message={errores.hora} />
          </div>

          <div className="grid gap-1.5">
            <p className="text-sm font-medium">Zona horaria</p>
            <p className="text-[13px] text-[#404040]" suppressHydrationWarning>
              {otraZona
                ? "Elige en qué zona va la hora:"
                : vista?.zona
                  ? `La del tutor: ${zonaLegible(vista.zona)}`
                  : "La del tutor (la ves al previsualizar)"}
            </p>
            {otraZona ? (
              <>
                <TimezoneSelect name="asig-zona" value={zona} onChange={tocar(setZona)} />
                <FieldError id="asig-zona-error" message={errores.zona} />
              </>
            ) : null}
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setOtraZona(!otraZona);
                setVista(null);
              }}
              className="w-fit text-xs text-brand-foreground underline underline-offset-2"
            >
              {otraZona ? "Usar la del tutor" : "Usar otra zona"}
            </button>
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="asig-desde">Desde</Label>
            <DateInput id="asig-desde" min={hoyEn(tz)} value={desde} onChange={tocar(setDesde)} required disabled={busy} />
            <FieldError id="asig-desde-error" message={errores.desde} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="asig-hasta">Hasta</Label>
            <DateInput id="asig-hasta" min={desde || hoyEn(tz)} value={hasta} onChange={tocar(setHasta)} required disabled={busy} />
            <FieldError id="asig-hasta-error" message={errores.hasta} />
          </div>

          {dePago ? (
            <p className="rounded-[10px] bg-muted p-3 text-[12.5px] text-[#4d4d4d] sm:col-span-2">
              Esta oferta es de pago: la reserva queda «Pendiente de pago» y el
              alumno la paga desde «Mis reservas». Le mandamos el enlace por
              correo. No caduca mientras tanto.
            </p>
          ) : null}

          {vista ? (
            <div className="rounded-[12px] bg-muted p-3 sm:col-span-2">
              <p className="text-[13px] font-medium text-[#404040]">
                {vista.sesiones ?? 0} {vista.sesiones === 1 ? "sesión" : "sesiones"}
                {conflictos.size > 0
                  ? ` · ${conflictos.size} no se ${conflictos.size === 1 ? "puede" : "pueden"}: no se creará nada hasta que las cambies`
                  : " · todas libres"}
              </p>
              <p className="mt-0.5 text-[11.5px] text-[#6b6b6b]">En tu zona horaria.</p>
              <ul className="mt-2 flex flex-col gap-1">
                {(vista.fechas ?? []).map((f) => {
                  const motivo = conflictos.get(f);
                  return (
                    <li key={f} className="flex flex-wrap items-center gap-x-2 text-[13px]">
                      <span className={`first-letter:uppercase ${motivo ? "text-[#bf3333]" : "text-[#404040]"}`}>
                        {formatSessionTime(f, tz, formato)}
                      </span>
                      {motivo ? <span className="text-xs text-[#bf3333]">· {motivoLegible(motivo)}</span> : null}
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
            <Button
              type="button"
              variant="outline"
              size="lg"
              disabled={busy}
              onClick={() => void enviar(true)}
              className="rounded-[8px] px-4 text-[13px]"
            >
              {enCurso === "simular" ? "Calculando…" : "Previsualizar"}
            </Button>
            <Button
              type="submit"
              size="lg"
              disabled={busy || (vista !== null && conflictos.size > 0)}
              className="ml-auto rounded-[8px] px-4 text-[13px]"
            >
              {enCurso === "asignar" ? "Asignando…" : "Asignar"}
            </Button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
