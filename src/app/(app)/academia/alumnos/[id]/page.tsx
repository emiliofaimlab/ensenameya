import { notFound } from "next/navigation";

import { requireAcademiaPropia } from "@/lib/auth/academia";
import { getFormatoHora, getUserTimezone } from "@/lib/auth/server";
import { formatSessionTime, formatShortDate } from "@/lib/booking";
import { formatMoney } from "@/lib/catalog/format";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";
import { enlaceAcademia } from "@/components/academia/enlaces";
import { AcademiaShell } from "@/components/layout/academia-shell";
import {
  PanelCard,
  PanelCardTitle,
  StatusPill,
} from "@/components/layout/panel-shell";
import type { Database } from "@/lib/database.types";
import { StudentAvatar } from "../../../tutor/student-avatar";
import { BajaAlumno } from "../baja-alumno";
import { ESTADO_ALUMNO, nombreDeAlumno, type Alumno } from "../estados";
import { ASIGNADA, estadoDeReserva } from "../../reservas/estados";
import { Button } from "@/components/ui/button";
import { editarAlumno } from "../actions";
import { AsignarHorario } from "./asignar-horario";
import { Asignaciones } from "./asignaciones";
import { EDITABLE, ofertasAsignables, type Asignacion, type OfertaAsignable } from "./asignacion";

type Asistencia = Database["public"]["Functions"]["academia_asistencia"]["Returns"][number];
type Oferta = Database["public"]["Functions"]["academia_ofertas"]["Returns"][number];
type Sesion = Database["public"]["Functions"]["academia_reserva_sesiones"]["Returns"][number];

/** Título fijo, sin el nombre: acaba en el historial (igual que la ficha del tutor). */
export const metadata = { title: "Alumno · Mi academia · Enséñame Ya" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
 *  L3 · «Horario asignado» (REQUERIMIENTOS §5, RA-24/25): el formulario
 *  (`asignar-horario.tsx` → `/api/academia/asignaciones`) y las asignaciones
 *  del alumno de `academia_asistencia` con sus acciones (`asignaciones.tsx` →
 *  `/api/academia/asignaciones/editar`). Las sesiones de cada asignación viva
 *  salen de `academia_reserva_sesiones`: un peldaño más, solo si hay vivas.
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

  const [{ data: lista, error }, gruposRes, extraRes] = await Promise.all([
    supabase.rpc("academia_alumnos", { p_academy: academyId }),
    supabase.from("academy_groups").select("id, name").eq("academy_id", academyId).order("name"),
    supabase.from("academy_members").select("display_name, group_id").eq("id", id).maybeSingle(),
  ]);
  // Regla de oro 10: un fallo no es «este alumno no existe».
  if (error) throw error;
  if (gruposRes.error) throw gruposRes.error;
  if (extraRes.error) throw extraRes.error;
  const base = ((lista ?? []) as Alumno[]).find((x) => x.member_id === id);
  if (!base) notFound();
  const alumno: Alumno = { ...base, ...extraRes.data };
  const grupos = gruposRes.data ?? [];

  // Sin perfil (invitado sin cuenta) no puede tener reservas: ni se pregunta.
  // Las asignaciones (L3 · `academia_asistencia`) y las ofertas asignables
  // salen en la MISMA rama que las reservas: un peldaño, no tres.
  const profileId = alumno.profile_id;
  const [reservasRes, asistenciaRes, ofertasRes] = profileId
    ? await Promise.all([
        supabase.rpc("academia_reservas", {
          p_academy: academyId,
          p_filtros: { alumno: profileId },
        }),
        supabase.rpc("academia_asistencia", { p_academy: academyId, p_alumno: profileId }),
        alumno.status === "active"
          ? supabase.rpc("academia_ofertas", { p_academy: academyId })
          : Promise.resolve({ data: [] as Oferta[], error: null }),
      ])
    : [
        { data: [], error: null },
        { data: [] as Asistencia[], error: null },
        { data: [] as Oferta[], error: null },
      ];
  const { data: reservasData, error: errorReservas } = reservasRes;
  if (errorReservas) {
    console.error(
      "[academia/alumnos/[id]] academia_reservas:",
      errorReservas.code,
      errorReservas.message,
    );
  }
  const reservas = reservasData ?? [];

  // Regla de oro 10: con error, «no tiene horarios asignados» sería mentira.
  const errorAsistencia = asistenciaRes.error;
  if (errorAsistencia)
    console.error("[academia/alumnos/[id]] academia_asistencia:", errorAsistencia.code, errorAsistencia.message);
  if (ofertasRes.error)
    console.error("[academia/alumnos/[id]] academia_ofertas:", ofertasRes.error.code, ofertasRes.error.message);

  // RA-24 · solo las ofertas «La asigna la academia», activas y 1:1.
  const ofertas: OfertaAsignable[] = ofertasAsignables((ofertasRes.data ?? []) as Oferta[]);

  // Las sesiones de las asignaciones vivas: hacen falta para mover o cancelar
  // (`academia_reserva_sesiones`, porque `sessions` es de participante).
  const asistencia = (asistenciaRes.data ?? []) as Asistencia[];
  const vivas = asistencia.filter((x) => EDITABLE.has(x.booking_status) && x.pendientes > 0);
  const sesionesDe = await Promise.all(
    vivas.map((x) =>
      supabase.rpc("academia_reserva_sesiones", { p_academy: academyId, p_booking: x.booking_id }),
    ),
  );
  const ahora = new Date().getTime();
  const futurasPor = new Map<string, { futuras: { id: string; startAt: string }[]; fallo: boolean }>();
  vivas.forEach((x, i) => {
    const r = sesionesDe[i];
    if (r.error)
      console.error("[academia/alumnos/[id]] academia_reserva_sesiones:", r.error.code, r.error.message);
    futurasPor.set(x.booking_id, {
      fallo: Boolean(r.error),
      futuras: ((r.data ?? []) as Sesion[])
        .filter((s) => s.status === "scheduled" && Date.parse(s.start_at) > ahora)
        .sort((p, q) => p.start_at.localeCompare(q.start_at))
        .map((s) => ({ id: s.id, startAt: s.start_at })),
    });
  });
  const asignaciones: Asignacion[] = asistencia.map((x) => ({
    bookingId: x.booking_id,
    title: x.title ?? "Mentoría",
    status: x.booking_status,
    totalAmount: Number(x.total_amount ?? 0),
    currency: x.currency,
    sesiones: x.sesiones,
    completadas: x.completadas,
    ausencias: x.ausencias,
    canceladas: x.canceladas,
    pendientes: x.pendientes,
    primera: x.primera,
    ultima: x.ultima,
    futuras: futurasPor.get(x.booking_id)?.futuras ?? [],
    sinSesiones: futurasPor.get(x.booking_id)?.fallo ?? false,
  }));
  const enlacesReserva = Object.fromEntries(
    asignaciones.map((x) => [x.bookingId, enlaceAcademia(`/academia/reservas/${x.bookingId}`, verComoId)]),
  );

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
      {alumno.status !== "removed" ? (
        <PanelCard>
          <form action={editarAlumno} className="flex flex-wrap items-end gap-3">
            <input type="hidden" name="academyId" value={academyId} />
            <input type="hidden" name="memberId" value={alumno.member_id} />
            <label className="grid gap-1.5 text-[13px] text-[#404040]">
              Nombre para tu academia
              <input
                name="nombre"
                defaultValue={alumno.display_name ?? ""}
                placeholder={alumno.full_name || "Ej.: Juan Pérez"}
                maxLength={120}
                className="h-9 w-[240px] rounded-[8px] border border-input bg-card px-2.5"
              />
            </label>
            <label className="grid gap-1.5 text-[13px] text-[#404040]">
              Grupo
              <select
                name="grupo"
                defaultValue={alumno.group_id ?? ""}
                className="h-9 rounded-[8px] border border-input bg-card px-2.5"
              >
                <option value="">Sin grupo</option>
                {grupos.map((g) => (
                  <option key={g.id} value={g.id}>{g.name}</option>
                ))}
              </select>
            </label>
            <Button type="submit" variant="outline" className="h-9">Guardar</Button>
          </form>
        </PanelCard>
      ) : null}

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

      {/* L3 · A3b · RA-24/25 · «Horario asignado». */}
      <PanelCard className="flex flex-col gap-4">
        <PanelCardTitle>Horario asignado</PanelCardTitle>
        {alumno.status === "active" && profileId ? (
          ofertasRes.error ? (
            <p className="text-[13px] text-[#bf3333]">
              No pudimos cargar tus ofertas. Recarga la página para asignar un horario.
            </p>
          ) : (
            <AsignarHorario
              academyId={academyId}
              alumnoId={profileId}
              ofertas={ofertas}
              tz={tz}
              formato={formato}
            />
          )
        ) : (
          <p className="text-[13px] text-[#6b6b6b]">
            {alumno.status === "removed"
              ? "Está dado de baja: no se le pueden asignar horarios."
              : "Podrás asignarle un horario cuando se registre y entre a tu lista."}
          </p>
        )}
        <hr className="border-[#e0e0e0]" />
        {errorAsistencia ? (
          <p className="text-[13px] text-[#bf3333]">
            No pudimos cargar sus horarios asignados. Recarga la página; si
            vuelve a fallar, escríbenos a soporte.
          </p>
        ) : (
          <Asignaciones
            academyId={academyId}
            asignaciones={asignaciones}
            tz={tz}
            formato={formato}
            esDueno={!verComoId}
            enlaces={enlacesReserva}
          />
        )}
      </PanelCard>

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
                    {r.mandatory ? <StatusPill tone="gray">{ASIGNADA}</StatusPill> : null}
                    {r.needs_reassignment ? (
                      <StatusPill tone="amber">Sin tutor</StatusPill>
                    ) : null}
                    <StatusPill tone={estadoDeReserva(r).tone}>
                      {estadoDeReserva(r).label}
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
