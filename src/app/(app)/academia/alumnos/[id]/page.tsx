import { notFound } from "next/navigation";

import { requireAcademiaPropia } from "@/lib/auth/academia";
import { getFormatoHora, getUserTimezone } from "@/lib/auth/server";
import { BOOKING_STATUS_LABEL, formatSessionTime, formatShortDate } from "@/lib/booking";
import { formatMoney } from "@/lib/catalog/format";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";
import { enlaceAcademia } from "@/components/academia/enlaces";
import { AcademiaShell } from "@/components/layout/academia-shell";
import {
  PanelCard,
  StatusPill,
  type PillTone,
} from "@/components/layout/panel-shell";
import { StudentAvatar } from "../../../tutor/student-avatar";
import { BajaAlumno } from "../baja-alumno";
import { ESTADO_ALUMNO, nombreDeAlumno, type Alumno } from "../estados";

/** Título fijo, sin el nombre: acaba en el historial (igual que la ficha del tutor). */
export const metadata = { title: "Alumno · Mi academia · Enséñame Ya" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const BOOKING_PILL: Record<string, PillTone> = {
  confirmed: "green",
  in_progress: "green",
  pending_acceptance: "blue",
  completed: "neutral",
  cancelled: "red",
  refunded: "red",
  pending_payment: "neutral",
};

/*
 * ═══════════════════════════════════════════════════════════════════════════
 *  /academia/alumnos/[id] · ficha del alumno (A3 · REQUERIMIENTOS §5)
 *
 *  Copia `tutor/alumnos/[id]/page.tsx`: tarjeta de identidad, tres cifras y
 *  la lista de reservas. `[id]` es el `member_id` de `academy_members`, no el
 *  perfil: un invitado todavía no tiene perfil y también tiene ficha.
 *
 *  Los datos salen de `academia_alumnos` (la fila del alumno) y de
 *  `academia_reservas` con `{ alumno: profile_id }`: las dos con la puerta de
 *  la academia dentro, así que un id de otra academia simplemente no aparece
 *  y es un 404.
 *
 *  ⚠️ L3 cuelga aquí «Asignar horario» (REQUERIMIENTOS §5, RA-23..25). Las
 *  filas de reserva no enlazan todavía: el detalle de la reserva del portal
 *  (`/academia/reservas/[id]`) llega con el Lote 2.
 * ═══════════════════════════════════════════════════════════════════════════
 */
export default async function AcademiaAlumnoPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ a?: string }>;
}) {
  const [{ id }, { a }] = await Promise.all([params, searchParams]);
  const { academyId, verComoId } = await requireAcademiaPropia(a);
  if (!UUID.test(id)) notFound();

  const [tz, formato, supabase] = await Promise.all([
    getUserTimezone(),
    getFormatoHora(),
    createClient(),
  ]);

  const { data: lista, error } = await supabase.rpc("academia_alumnos", {
    p_academy: academyId,
  });
  // Regla de oro 10: un fallo no es «este alumno no existe».
  if (error) throw error;
  const alumno = ((lista ?? []) as Alumno[]).find((x) => x.member_id === id);
  if (!alumno) notFound();

  // Sin perfil (invitado sin cuenta) no puede tener reservas: ni se pregunta.
  const { data: reservasData, error: errorReservas } = alumno.profile_id
    ? await supabase.rpc("academia_reservas", {
        p_academy: academyId,
        p_filtros: { alumno: alumno.profile_id },
      })
    : { data: [], error: null };
  if (errorReservas) {
    console.error(
      "[academia/alumnos/[id]] academia_reservas:",
      errorReservas.code,
      errorReservas.message,
    );
  }
  const reservas = reservasData ?? [];

  const nombre = nombreDeAlumno(alumno);
  const estado = ESTADO_ALUMNO[alumno.status] ?? ESTADO_ALUMNO.removed;
  const proxima =
    reservas
      .map((r) => r.proxima_sesion)
      .filter((x): x is string => Boolean(x))
      .sort()[0] ?? null;
  const desde =
    alumno.status === "active" && alumno.accepted_at
      ? formatShortDate(alumno.accepted_at, tz)
      : alumno.invited_at
        ? formatShortDate(alumno.invited_at, tz)
        : "—";

  return (
    <AcademiaShell
      verComoId={verComoId}
      back={{ href: enlaceAcademia("/academia/alumnos", verComoId), label: "Volver a alumnos" }}
      eyebrow="Alumnos / Alumno"
      title={nombre}
      description={
        alumno.status === "invited"
          ? "Invitado: entra a tu lista cuando se registre con este correo."
          : alumno.status === "removed"
            ? "Dado de baja: ya no ve las mentorías privadas de tu academia."
            : "Ve las mentorías privadas de tu academia."
      }
    >
      <PanelCard className="flex flex-wrap items-center gap-5">
        <StudentAvatar
          student={{
            id: alumno.profile_id ?? alumno.member_id,
            fullName: nombre,
            avatarPath: alumno.avatar_path,
            timezone: null,
          }}
          size={72}
        />
        <div className="min-w-0 flex-1">
          <p className="truncate text-lg font-bold text-[#19191f]">{nombre}</p>
          <p className="mt-0.5 truncate text-[13px] text-[#6b6b6b]">
            {alumno.email}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <StatusPill tone={estado.tone}>{estado.label}</StatusPill>
          {alumno.status !== "removed" ? (
            <BajaAlumno
              academyId={academyId}
              memberId={alumno.member_id}
              nombre={nombre}
              invitado={alumno.status === "invited"}
              variante="boton"
            />
          ) : null}
        </div>
      </PanelCard>

      <div className="grid gap-4 sm:grid-cols-3">
        <Cifra label="Reservas en tu academia" value={String(reservas.length)} />
        <Cifra
          label="Próxima sesión"
          value={proxima ? formatSessionTime(proxima, tz, formato) : "—"}
          hint={proxima ? "tu hora local" : undefined}
          valueClassName={proxima ? "text-[15px] font-semibold" : undefined}
        />
        <Cifra
          label={alumno.status === "active" ? "En tu lista desde" : "Agregado el"}
          value={desde}
          valueClassName="text-[15px] font-semibold"
        />
      </div>

      <PanelCard>
        <h2 className="text-base font-semibold text-[#19191f]">Reservas</h2>
        {errorReservas ? (
          <p className="mt-4 text-[13px] text-[#bf3333]">
            No pudimos cargar sus reservas. Recarga la página; si vuelve a
            fallar, escríbenos a soporte.
          </p>
        ) : reservas.length === 0 ? (
          <p className="mt-4 text-[13px] text-[#6b6b6b]">
            {alumno.profile_id
              ? "Todavía no tiene reservas en las mentorías de tu academia."
              : "Todavía no tiene cuenta, así que no puede reservar."}
          </p>
        ) : (
          <ul className="mt-2 divide-y divide-[#e0e0e0]">
            {reservas.map((r) => {
              const cuando = r.proxima_sesion ?? r.ultima_sesion;
              return (
                <li
                  key={r.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-3.5 last:pb-0"
                >
                  <div className="min-w-0">
                    <p className="truncate text-[13.5px] font-semibold text-[#19191f]">
                      {r.product_title ?? "Mentoría"}
                    </p>
                    <p className="text-xs text-[#6b6b6b]">
                      {r.needs_reassignment ? "Sin tutor" : (r.tutor_name ?? "Tutor")}
                      {" · "}
                      <span className="first-letter:uppercase">
                        {cuando ? formatSessionTime(cuando, tz, formato) : "Por agendar"}
                      </span>
                      {" · "}
                      {formatMoney(r.total_amount, r.currency)}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {r.needs_reassignment ? (
                      <StatusPill tone="amber">Sin tutor</StatusPill>
                    ) : null}
                    <StatusPill tone={BOOKING_PILL[r.status] ?? "neutral"}>
                      {BOOKING_STATUS_LABEL[r.status]}
                    </StatusPill>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </PanelCard>
    </AcademiaShell>
  );
}

/** La misma tarjeta de cifra de la ficha del alumno del tutor. */
function Cifra({
  label,
  value,
  hint,
  valueClassName,
}: {
  label: string;
  value: string;
  hint?: string;
  valueClassName?: string;
}) {
  return (
    <PanelCard className="p-5">
      <p className="text-xs text-[#6b6b6b]">{label}</p>
      <p
        className={cn(
          "mt-1.5 truncate text-2xl font-bold text-[#19191f] tabular-nums first-letter:uppercase",
          valueClassName,
        )}
      >
        {value}
      </p>
      {hint ? <p className="mt-0.5 text-[11.5px] text-[#6b6b6b]">{hint}</p> : null}
    </PanelCard>
  );
}
