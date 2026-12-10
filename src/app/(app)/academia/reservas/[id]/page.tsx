import { notFound } from "next/navigation";

import { requireAcademiaPropia } from "@/lib/auth/academia";
import { getFormatoHora, getUserTimezone } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";
import { formatMoney } from "@/lib/catalog/format";
import {
  BOOKING_STATUS_LABEL,
  SESSION_STATUS_LABEL,
  bookingFormatLabel,
  formatSessionTime,
  puedeReagendar,
} from "@/lib/booking";
import { enlaceAcademia } from "@/components/academia/enlaces";
import { AcademiaShell } from "@/components/layout/academia-shell";
import { PanelCard, PanelCardTitle, StatusPill } from "@/components/layout/panel-shell";
import { Reagendar } from "@/components/reagendar";
import { SessionRef } from "@/components/room/session-ref";
import type { Database } from "@/lib/database.types";
import { BOOKING_PILL, REASIGNABLE, REASIGNADA, SIN_TUTOR } from "../estados";
import { CancelarReserva, ReasignarReserva } from "./acciones-reserva";

export const metadata = { title: "Detalle de la reserva · Enséñame Ya" };

type Reserva = Database["public"]["Functions"]["academia_reservas"]["Returns"][number];
type Tutor = Database["public"]["Functions"]["academia_tutores"]["Returns"][number];
type Sesion = Database["public"]["Functions"]["academia_reserva_sesiones"]["Returns"][number];

/** Lo que hace falta de `politica_de_baja` (20261209170200); en los tipos es `Json`. */
type PoliticaDeBaja =
  | { permitida: false; motivo: string }
  | { permitida: true; es_academia?: boolean; a_devolver: number; moneda: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A3 · §5 Reservas · detalle de una reserva de la academia, con las acciones
 * de RA-15/16 (reasignar) y RA-18 (cancelar). Copia la tarjeta de
 * `tutor/reservas/[id]/page.tsx`: título + píldora, raya, cifras en fila.
 *
 * La reserva sale de `academia_reservas(p_academy, { id })` y no de
 * `bookings`: la RLS de `bookings` no deja leer al dueño de la academia. Su
 * resultado decide el 404 (y su error es un error, no un 404: regla de oro 10).
 *
 * Las sesiones, con su reagenda pendiente, salen de `academia_reserva_sesiones`
 * (20261209170500) por lo mismo: `sessions` y `session_reschedules` son de
 * participante. La tarjeta «Sesiones» copia la lista de sesiones de
 * `tutor/reservas/[id]` y monta `<Reagendar soy="tutor">`: el owner reagenda
 * como la parte tutor (`proponer_reagenda`/`responder_reagenda`, 170200).
 */
export default async function AcademiaReservaPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ a?: string }>;
}) {
  const [{ id }, { a }] = await Promise.all([params, searchParams]);
  const { academyId, verComoId } = await requireAcademiaPropia(a);
  if (!UUID.test(id)) notFound();
  const supabase = await createClient();

  const [lista, sesionesRes, tutoresRes, tz, formato] = await Promise.all([
    supabase.rpc("academia_reservas", { p_academy: academyId, p_filtros: { id } }),
    supabase.rpc("academia_reserva_sesiones", { p_academy: academyId, p_booking: id }),
    supabase.rpc("academia_tutores", { p_academy: academyId }),
    getUserTimezone(),
    getFormatoHora(),
  ]);
  if (lista.error) throw lista.error;
  // Los tutores solo alimentan el selector de «Reasignar»: si fallan, se
  // deshabilita esa acción con un aviso, como la lista, sin tumbar el detalle.
  if (tutoresRes.error)
    console.error("[academia/reservas/id] academia_tutores:", tutoresRes.error.code, tutoresRes.error.message);

  const b = ((lista.data ?? []) as Reserva[])[0];
  if (!b) notFound();

  // Regla de oro 10: la reserva existe y es de la academia (se acaba de
  // leer), así que un error aquí es un fallo, no «no hay sesiones».
  if (sesionesRes.error)
    console.error(
      "[academia/reservas/id] academia_reserva_sesiones:",
      sesionesRes.error.code,
      sesionesRes.error.message,
    );
  const sesiones = (sesionesRes.data ?? []) as Sesion[];

  const enlace = (ruta: string) => enlaceAcademia(ruta, verComoId);
  const grupal = b.pricing_model === "group";
  const viva = REASIGNABLE.has(b.status);

  // Cancelar es del DUEÑO: el admin de EY en «Ver como» cancela desde /admin
  // (`academia_cancelar_reserva` lo rechaza con 42501). La regla y el monto
  // los da `politica_de_baja`, la misma con la que decide `cancel_booking`.
  const politicaRes =
    !verComoId && viva && !grupal
      ? await supabase.rpc("politica_de_baja", { p_booking: b.id })
      : null;
  if (politicaRes?.error)
    console.error("[academia/reservas/id] politica_de_baja:", politicaRes.error.code, politicaRes.error.message);
  const politicaFallo = Boolean(politicaRes?.error);
  const politica = (politicaRes?.data ?? null) as unknown as PoliticaDeBaja | null;
  const puedeCancelar = politica?.permitida === true;
  const aDevolver =
    politica?.permitida === true && politica.a_devolver > 0
      ? formatMoney(politica.a_devolver, politica.moneda)
      : null;

  // RA-15 · reasignar: 1:1, viva y con algo por delante (la RPC lo vuelve a mirar).
  const puedeReasignar = viva && !grupal && Boolean(b.proxima_sesion);
  const tutoresFallo = Boolean(tutoresRes.error);
  const candidatos = ((tutoresRes.data ?? []) as Tutor[])
    .filter((t) => t.estado === "activo" && t.profile_id && t.profile_id !== b.tutor_id)
    .map((t) => ({ id: t.profile_id!, nombre: t.full_name?.trim() || t.email || "Tutor" }));

  const dato = (label: string, value: string) => (
    <div>
      <p className="text-xs text-[#6b6b6b]">{label}</p>
      <p className="mt-0.5 text-[13px] font-medium text-[#404040] first-letter:uppercase">{value}</p>
    </div>
  );

  return (
    <AcademiaShell
      verComoId={verComoId}
      back={{ href: enlace("/academia/reservas"), label: "Volver a reservas" }}
      eyebrow="Reservas / Detalle"
      title="Detalle de la reserva"
    >
      {b.needs_reassignment ? (
        <PanelCard className="border-[#f5c97a] bg-[#fff8eb]">
          <p className="text-[13.5px] text-[#5c4100]">
            El tutor de esta reserva ya no está en tu academia. Reasígnala a
            otro tutor o cancélala; si la cancelas, el alumno recibe el 100 %.
          </p>
        </PanelCard>
      ) : null}

      <PanelCard>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <p className="min-w-0 flex-1 text-base font-bold break-words text-[#19191f]">
            {b.product_title ?? "Mentoría"}
          </p>
          <div className="flex flex-wrap gap-2">
            {b.needs_reassignment ? <StatusPill tone="amber">{SIN_TUTOR}</StatusPill> : null}
            {b.reassigned_from ? <StatusPill tone="gray">{REASIGNADA}</StatusPill> : null}
            <StatusPill tone={BOOKING_PILL[b.status] ?? "neutral"}>
              {BOOKING_STATUS_LABEL[b.status]}
            </StatusPill>
          </div>
        </div>

        <hr className="my-4 border-[#e0e0e0]" />

        <div className="flex flex-wrap gap-x-10 gap-y-4">
          {dato("Alumno", b.student_name?.trim() || "Alumno")}
          {dato("Tutor", b.needs_reassignment ? "Sin tutor" : b.tutor_name?.trim() || "Tutor")}
          {dato(
            "Formato",
            grupal
              ? b.num_sessions > 1
                ? `Clase grupal · ${b.num_sessions} fechas`
                : "Clase grupal"
              : bookingFormatLabel(b.num_sessions),
          )}
          {dato(
            "Total",
            Number(b.total_amount) > 0 ? formatMoney(Number(b.total_amount), b.currency) : "Gratis",
          )}
          {b.proxima_sesion
            ? dato("Próxima sesión", formatSessionTime(b.proxima_sesion, tz, formato))
            : b.ultima_sesion
              ? dato("Última sesión", formatSessionTime(b.ultima_sesion, tz, formato))
              : null}
          {b.booking_ref ? dato("N.º de reserva", b.booking_ref) : null}
        </div>

        {puedeReasignar || puedeCancelar || politicaFallo ? (
          <>
            <hr className="my-4 border-[#e0e0e0]" />
            <div className="flex flex-wrap gap-2.5">
              {puedeReasignar ? (
                <ReasignarReserva
                  academyId={academyId}
                  bookingId={b.id}
                  tutores={candidatos}
                  sinTutor={b.needs_reassignment}
                />
              ) : null}
              {puedeCancelar ? (
                <CancelarReserva academyId={academyId} bookingId={b.id} aDevolver={aDevolver} />
              ) : null}
            </div>
            {puedeReasignar && tutoresFallo ? (
              <p className="mt-2.5 text-[12.5px] text-[#6b6b6b]">
                No pudimos cargar tus tutores para reasignar; recarga la página.
              </p>
            ) : puedeReasignar && candidatos.length === 0 ? (
              <p className="mt-2.5 text-[12.5px] text-[#6b6b6b]">
                No tienes otro tutor activo al que pasarle esta reserva.
              </p>
            ) : null}
            {politicaFallo ? (
              <p className="mt-2.5 text-[12.5px] text-[#6b6b6b]">
                No pudimos calcular la cancelación; recarga la página.
              </p>
            ) : null}
          </>
        ) : null}

        {grupal && viva ? (
          <p className="mt-4 text-[12.5px] text-[#6b6b6b]">
            Las clases grupales no se reasignan ni se cancelan por reserva.
          </p>
        ) : null}
      </PanelCard>

      <PanelCard>
        <PanelCardTitle>Sesiones</PanelCardTitle>
        {sesionesRes.error ? (
          <p className="mt-3 text-[13px] text-[#bf3333]">
            No pudimos cargar las sesiones. Recarga la página; si vuelve a
            fallar, escríbenos a soporte.
          </p>
        ) : sesiones.length === 0 ? (
          <p className="mt-3 text-[13px] text-[#6b6b6b]">Esta reserva todavía no tiene sesiones.</p>
        ) : (
          <>
            <hr className="my-4 border-[#e0e0e0]" />
            <ul className="flex flex-col gap-3">
              {sesiones.map((s, i) => (
                <li key={s.id} className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[13px] font-medium text-[#404040]">
                      {grupal ? "Fecha" : "Sesión"} {i + 1} ·{" "}
                      <span className="first-letter:uppercase">
                        {formatSessionTime(s.start_at, tz, formato)}
                      </span>
                    </p>
                    <SessionRef nro={s.session_ref} className="mt-0.5" />
                  </div>
                  <div className="flex items-center gap-2.5">
                    <StatusPill>{SESSION_STATUS_LABEL[s.status] ?? s.status}</StatusPill>
                  </div>
                  {/* Como en el detalle del tutor: una grupal no se reagenda por
                      sesión. Y solo el DUEÑO reagenda: en «Ver como» el admin de
                      EY no es la parte tutor y las RPC lo rechazarían. */}
                  {grupal || verComoId ? null : (
                    <Reagendar
                      sessionId={s.id}
                      soy="tutor"
                      puedeProponer={puedeReagendar(b.status, s)}
                      pendiente={
                        s.reagenda_id
                          ? {
                              id: s.reagenda_id,
                              new_start_at: s.reagenda_new_start_at,
                              proposed_by: s.reagenda_proposed_by,
                            }
                          : null
                      }
                      tz={tz}
                      formato={formato}
                    />
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
      </PanelCard>
    </AcademiaShell>
  );
}
