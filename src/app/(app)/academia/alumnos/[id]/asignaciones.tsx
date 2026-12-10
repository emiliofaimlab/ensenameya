"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { EyeIcon } from "lucide-react";
import { toast } from "sonner";

import { formatSessionTime } from "@/lib/booking";
import { formatMoney } from "@/lib/catalog/format";
import type { FormatoHora } from "@/lib/hora";
import type { Database } from "@/lib/database.types";
import { zonaLegible } from "@/lib/zona-legible";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { DateInput } from "@/components/ui/date-input";
import { FieldError } from "@/components/form/field-error";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { PanelIconButton, StatusPill } from "@/components/layout/panel-shell";
import { ASIGNADA, estadoDeReserva } from "../../reservas/estados";
import { EDITABLE, hoyEn, motivoLegible, paredAUtc, yaTocadas, type Asignacion, type Conflicto } from "./asignacion";

type BookingStatus = Database["public"]["Enums"]["booking_status"];

/** Mismo `<select>` que los diálogos de `reservas/[id]/acciones-reserva.tsx`. */
const SELECT =
  "mt-1.5 h-[45px] w-full rounded-[10px] border border-[#e0e0e0] bg-muted px-3.5 text-sm text-[#4d4d4d] outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";
const ETIQUETA = "block text-[11px] font-semibold tracking-wide text-[#808080]";

async function editar(body: Record<string, unknown>) {
  const res = await fetch("/api/academia/asignaciones/editar", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }).catch(() => null);
  const json = ((await res?.json().catch(() => null)) ?? {}) as {
    error?: string;
    cambiada?: boolean;
    todas?: boolean;
    detalle?: Conflicto[];
    cancelacion?: { refund_amount?: number };
  };
  return { ok: Boolean(res?.ok), json };
}

/**
 * L3 · A3b · las asignaciones del alumno (`academia_asistencia`) con sus
 * acciones de `academia_editar_asignacion`: mover una sesión futura, cancelar
 * sesiones sueltas (solo si es gratuita) y cancelar la asignación entera
 * (solo el dueño, no el admin de EY en «Ver como»). Las filas copian la lista
 * de reservas de la ficha; los diálogos, los de `acciones-reserva.tsx`.
 */
export function Asignaciones({
  academyId,
  asignaciones,
  tz,
  formato,
  esDueno,
  enlaces,
}: {
  academyId: string;
  asignaciones: Asignacion[];
  tz: string;
  formato: FormatoHora;
  /** `false` en «Ver como»: la cancelación entera es del dueño. */
  esDueno: boolean;
  /** `bookingId` → enlace al detalle, ya con el `?a=` de «Ver como». */
  enlaces: Record<string, string>;
}) {
  const [mover, setMover] = useState<Asignacion | null>(null);
  const [sueltas, setSueltas] = useState<Asignacion | null>(null);
  const [entera, setEntera] = useState<Asignacion | null>(null);

  if (asignaciones.length === 0) {
    return (
      <p className="text-[13px] text-[#6b6b6b]">Todavía no tiene horarios asignados.</p>
    );
  }

  return (
    <>
      <ul className="divide-y divide-[#e0e0e0]">
        {asignaciones.map((a) => {
          const estado = estadoDeReserva({ status: a.status as BookingStatus, mandatory: true });
          const editable = EDITABLE.has(a.status) && a.futuras.length > 0 && !a.sinSesiones;
          const gratis = a.totalAmount <= 0;
          return (
            <li key={a.bookingId} className="flex flex-col gap-2.5 py-3.5 first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate text-[13.5px] font-semibold text-[#19191f]">{a.title}</p>
                  <p className="text-xs text-[#6b6b6b]">
                    {a.primera ? (
                      <span className="first-letter:uppercase">
                        {formatSessionTime(a.primera, tz, formato)}
                      </span>
                    ) : (
                      "Sin fechas"
                    )}
                    {a.ultima && a.ultima !== a.primera ? ` → ${formatSessionTime(a.ultima, tz, formato)}` : ""}
                    {" · "}
                    {gratis ? "Gratis" : formatMoney(a.totalAmount, a.currency)}
                  </p>
                  <p className="mt-0.5 text-xs text-[#404040]">
                    {a.completadas} {a.completadas === 1 ? "completada" : "completadas"} ·{" "}
                    {a.ausencias} {a.ausencias === 1 ? "ausencia" : "ausencias"} · {a.pendientes}{" "}
                    {a.pendientes === 1 ? "pendiente" : "pendientes"}
                    {a.canceladas > 0 ? ` · ${a.canceladas} canceladas` : ""}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <StatusPill tone="gray" className="whitespace-nowrap">
                    {ASIGNADA}
                  </StatusPill>
                  <StatusPill tone={estado.tone} className="whitespace-nowrap">
                    {estado.label}
                  </StatusPill>
                  {enlaces[a.bookingId] ? (
                    <PanelIconButton asChild label="Ver reserva">
                      <Link href={enlaces[a.bookingId]}>
                        <EyeIcon aria-hidden className="size-4" />
                      </Link>
                    </PanelIconButton>
                  ) : null}
                </div>
              </div>

              {a.sinSesiones && EDITABLE.has(a.status) ? (
                <p className="text-[12.5px] text-[#bf3333]">
                  No pudimos cargar sus sesiones; recarga la página para cambiarla.
                </p>
              ) : null}

              {editable ? (
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setMover(a)}
                    className="h-[34px] rounded-[8px] px-3 text-[13px] text-[#595959]"
                  >
                    Mover una sesión
                  </Button>
                  {gratis ? (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setSueltas(a)}
                      className="h-[34px] rounded-[8px] px-3 text-[13px] text-[#595959]"
                    >
                      Cancelar sesiones
                    </Button>
                  ) : null}
                  {/* De pago y ya empezada no se cancela entera desde aquí: la RPC
                      pediría un reembolso parcial que no existe. */}
                  {esDueno && (gratis || yaTocadas(a) === 0) ? (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setEntera(a)}
                      className="h-[34px] rounded-[8px] px-3 text-[13px] text-[#bf3333]"
                    >
                      Cancelar asignación
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>

      {mover ? (
        <MoverSesion
          key={mover.bookingId}
          academyId={academyId}
          asignacion={mover}
          tz={tz}
          formato={formato}
          onClose={() => setMover(null)}
        />
      ) : null}
      {sueltas ? (
        <CancelarSueltas
          key={sueltas.bookingId}
          academyId={academyId}
          asignacion={sueltas}
          tz={tz}
          formato={formato}
          esDueno={esDueno}
          onClose={() => setSueltas(null)}
        />
      ) : null}
      {entera ? (
        <CancelarEntera
          key={entera.bookingId}
          academyId={academyId}
          asignacion={entera}
          onClose={() => setEntera(null)}
        />
      ) : null}
    </>
  );
}

/** Mueve UNA sesión futura. La hora nueva se escribe en la zona del que mira. */
function MoverSesion({
  academyId,
  asignacion,
  tz,
  formato,
  onClose,
}: {
  academyId: string;
  asignacion: Asignacion;
  tz: string;
  formato: FormatoHora;
  onClose: () => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [sesion, setSesion] = useState(asignacion.futuras[0]?.id ?? "");
  const [fecha, setFecha] = useState("");
  const [hora, setHora] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [conflictos, setConflictos] = useState<Conflicto[]>([]);

  async function confirmar() {
    setConflictos([]);
    if (!sesion || !fecha || !hora) return setError("Elige la sesión, la fecha y la hora nuevas.");
    const inicio = paredAUtc(fecha, hora, tz);
    if (!inicio) return setError("La fecha o la hora no son válidas.");
    setError(null);
    setBusy(true);
    const { ok, json } = await editar({
      academyId,
      bookingId: asignacion.bookingId,
      accion: "mover",
      cambios: [{ sesion, inicio }],
    });
    setBusy(false);
    if (!ok) return toast.error(json.error ?? "No pudimos mover la sesión.");
    if (!json.cambiada) {
      setConflictos(json.detalle ?? []);
      return;
    }
    toast.success("Sesión movida. Le avisamos al alumno por correo.");
    onClose();
    router.refresh();
  }

  return (
    <Dialog open onOpenChange={busy ? undefined : (o) => !o && onClose()}>
      <DialogContent className="sm:max-w-[460px]">
        <DialogHeader>
          <DialogTitle>Mover una sesión</DialogTitle>
          <DialogDescription>
            Elige la sesión y su nueva hora. Tiene que caber en el horario del
            tutor y no chocar con otra clase suya ni del alumno.
          </DialogDescription>
        </DialogHeader>
        <div>
          <label htmlFor="mover-sesion" className={ETIQUETA}>
            SESIÓN
          </label>
          <select
            id="mover-sesion"
            value={sesion}
            disabled={busy}
            onChange={(e) => setSesion(e.target.value)}
            className={SELECT}
          >
            {asignacion.futuras.map((s) => (
              <option key={s.id} value={s.id}>
                {formatSessionTime(s.startAt, tz, formato)}
              </option>
            ))}
          </select>
          <div className="mt-3.5 grid gap-3 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor="mover-fecha">Fecha nueva</Label>
              <DateInput id="mover-fecha" min={hoyEn(tz)} value={fecha} onChange={setFecha} required disabled={busy} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="mover-hora">Hora nueva</Label>
              <Input
                id="mover-hora"
                type="time"
                value={hora}
                disabled={busy}
                onChange={(e) => setHora(e.target.value)}
              />
            </div>
          </div>
          <p className="mt-1.5 text-[11.5px] text-[#6b6b6b]" suppressHydrationWarning>
            En tu zona: {zonaLegible(tz)}.
          </p>
          <FieldError id="mover-error" message={error} className="mt-2" />
          {conflictos.length > 0 ? (
            <ul className="mt-2 flex flex-col gap-1" role="alert">
              {conflictos.map((c) => (
                <li key={c.inicio} className="text-[13px] text-[#bf3333]">
                  <span className="first-letter:uppercase">{formatSessionTime(c.inicio, tz, formato)}</span>
                  {" · "}
                  {motivoLegible(c.motivo)}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            No, volver
          </Button>
          <Button disabled={busy} onClick={confirmar} className="font-semibold">
            {busy ? "Moviendo…" : "Mover sesión"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Cancela sesiones futuras sueltas. Solo en una asignación gratuita. */
function CancelarSueltas({
  academyId,
  asignacion,
  tz,
  formato,
  esDueno,
  onClose,
}: {
  academyId: string;
  asignacion: Asignacion;
  tz: string;
  formato: FormatoHora;
  esDueno: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [marcadas, setMarcadas] = useState<Set<string>>(new Set());
  const [motivo, setMotivo] = useState("");

  // Marcar todas sin ninguna dada = la asignación entera, que es del dueño.
  const todas = marcadas.size === asignacion.futuras.length;
  const esEntera = todas && yaTocadas(asignacion) === 0;

  async function confirmar() {
    if (marcadas.size === 0) return toast.error("Marca al menos una sesión.");
    setBusy(true);
    const { ok, json } = await editar({
      academyId,
      bookingId: asignacion.bookingId,
      accion: "cancelar",
      sesiones: [...marcadas],
      motivo: motivo.trim() || undefined,
    });
    setBusy(false);
    if (!ok) return toast.error(json.error ?? "No pudimos cancelar las sesiones.");
    toast.success(
      json.todas
        ? "Asignación cancelada. Le avisamos al alumno por correo."
        : `${marcadas.size === 1 ? "Sesión cancelada" : "Sesiones canceladas"}. Le avisamos al alumno por correo.`,
    );
    onClose();
    router.refresh();
  }

  return (
    <Dialog open onOpenChange={busy ? undefined : (o) => !o && onClose()}>
      <DialogContent className="sm:max-w-[460px]">
        <DialogHeader>
          <DialogTitle>¿Qué sesiones cancelas?</DialogTitle>
          <DialogDescription>
            Solo las que todavía no se dieron. Las demás siguen igual. Le
            avisaremos al alumno por correo. No se puede deshacer.
          </DialogDescription>
        </DialogHeader>
        <div>
          <ul className="flex max-h-[260px] flex-col gap-1.5 overflow-y-auto">
            {asignacion.futuras.map((s) => {
              const marcado = marcadas.has(s.id);
              return (
                <li key={s.id}>
                  <label
                    className={`inline-flex h-9 w-full cursor-pointer items-center gap-2 rounded-full border px-3 text-[13px] transition-colors ${
                      marcado
                        ? "border-brand bg-brand/10 text-[#0b4f96]"
                        : "border-input bg-card text-[#4d4d4d]"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={marcado}
                      disabled={busy}
                      onChange={() =>
                        setMarcadas((p) => {
                          const next = new Set(p);
                          if (!next.delete(s.id)) next.add(s.id);
                          return next;
                        })
                      }
                      className="size-4 accent-brand"
                    />
                    <span className="first-letter:uppercase">{formatSessionTime(s.startAt, tz, formato)}</span>
                  </label>
                </li>
              );
            })}
          </ul>
          {esEntera ? (
            <p className="mt-2.5 text-[12.5px] text-[#6b6b6b]">
              {esDueno
                ? "Marcaste todas: se cancela la asignación entera."
                : "Marcaste todas: eso cancela la asignación entera, y solo lo puede hacer el administrador de la academia."}
            </p>
          ) : null}
          <label htmlFor="sueltas-motivo" className={`mt-3.5 ${ETIQUETA}`}>
            MOTIVO (OPCIONAL)
          </label>
          <Textarea
            id="sueltas-motivo"
            value={motivo}
            disabled={busy}
            onChange={(e) => setMotivo(e.target.value)}
            rows={2}
            maxLength={500}
            className="mt-1.5 rounded-[10px] border-[#e0e0e0] bg-muted"
          />
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            No, volver
          </Button>
          <Button
            disabled={busy || marcadas.size === 0 || (esEntera && !esDueno)}
            onClick={confirmar}
            className="bg-[#bf3333] font-semibold text-white hover:bg-[#a82c2c]"
          >
            {busy ? "Cancelando…" : "Sí, cancelar"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Cancela toda la asignación: la academia cuenta como la parte tutor (100 %). */
function CancelarEntera({
  academyId,
  asignacion,
  onClose,
}: {
  academyId: string;
  asignacion: Asignacion;
  onClose: () => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [motivo, setMotivo] = useState("");
  const pagada = asignacion.totalAmount > 0 && asignacion.status !== "pending_payment";
  const yaEmpezo = yaTocadas(asignacion) > 0;

  async function confirmar() {
    setBusy(true);
    const { ok, json } = await editar({
      academyId,
      bookingId: asignacion.bookingId,
      accion: "cancelar",
      motivo: motivo.trim() || undefined,
    });
    setBusy(false);
    if (!ok) return toast.error(json.error ?? "No pudimos cancelar la asignación.");
    const devuelto = Number(json.cancelacion?.refund_amount ?? 0);
    toast.success(
      devuelto > 0
        ? `Asignación cancelada. Se reembolsan ${formatMoney(devuelto, asignacion.currency)} al alumno.`
        : json.todas
          ? "Asignación cancelada. Le avisamos al alumno por correo."
          : "Sesiones que faltaban canceladas. Le avisamos al alumno por correo.",
    );
    onClose();
    router.refresh();
  }

  return (
    <Dialog open onOpenChange={busy ? undefined : (o) => !o && onClose()}>
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle>¿Cancelar toda la asignación?</DialogTitle>
          <DialogDescription>
            Se cancelan las {asignacion.futuras.length} sesiones que faltan de «{asignacion.title}»
            {yaEmpezo ? "; las que ya se dieron no cambian" : ""}
            {pagada && !yaEmpezo ? ", con reembolso del 100 % al alumno" : ""}. Le avisaremos por
            correo. No se puede deshacer.
          </DialogDescription>
        </DialogHeader>
        <div>
          <label htmlFor="entera-motivo" className={ETIQUETA}>
            MOTIVO (OPCIONAL)
          </label>
          <Textarea
            id="entera-motivo"
            value={motivo}
            disabled={busy}
            onChange={(e) => setMotivo(e.target.value)}
            rows={3}
            maxLength={500}
            className="mt-1.5 rounded-[10px] border-[#e0e0e0] bg-muted"
          />
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            No, volver
          </Button>
          <Button
            disabled={busy}
            onClick={confirmar}
            className="bg-[#bf3333] font-semibold text-white hover:bg-[#a82c2c]"
          >
            {busy ? "Cancelando…" : "Sí, cancelar la asignación"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

