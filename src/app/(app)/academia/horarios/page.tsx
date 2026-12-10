import Link from "next/link";

import { requireAcademiaPropia } from "@/lib/auth/academia";
import { createClient } from "@/lib/supabase/server";
import { horasSemana, type Rule } from "@/lib/availability";
import { cn } from "@/lib/utils";
import { enlaceAcademia } from "@/components/academia/enlaces";
import { AcademiaShell } from "@/components/layout/academia-shell";
import {
  PanelCard,
  PanelCardTitle,
  StatusPill,
  type PillTone,
} from "@/components/layout/panel-shell";
import { PanelCounter } from "@/components/layout/panel-controls";
import type { Database } from "@/lib/database.types";
import type { Exception } from "@/app/(app)/tutor/availability/exceptions-manager";
import { CalendarioDelMes } from "@/app/(app)/tutor/availability/calendario-del-mes";
import {
  ExcepcionesDeAcademia,
  HorarioSemanalDeAcademia,
} from "./horario-del-tutor";
import { ResolverPeticion } from "./resolver-peticion";

export const metadata = { title: "Horarios · Enséñame Ya" };

/*
 * ═══════════════════════════════════════════════════════════════════════════
 *  /academia/horarios (A3 · REQUERIMIENTOS §5 «Horarios», RA-14)
 *
 *  Copia `tutor/availability/page.tsx` (no hay Figma de academias): la misma
 *  rejilla —horario semanal a la izquierda; calendario del mes y excepciones a
 *  la derecha— con LOS MISMOS gestores (`AvailabilityManager`,
 *  `ExceptionsManager`), que con la prop `guardar` escriben por
 *  `academia_guardar_horario` en vez de tocar la tabla.
 *
 *  Encima, el tutor cuya agenda se edita (`?t=<profile_id>`), en chips con la
 *  forma de `PanelFiltro`; aquí SÍ navegan, porque cada tutor es otra lectura.
 *  Debajo, la bandeja de peticiones de día libre (`academia_peticiones`) con
 *  Aceptar / Rechazar, copiando `tutor/reservas/booking-actions.tsx`.
 *
 *  «Tutor activo» = el mismo criterio que la RPC de escritura:
 *  `approval_status in ('pending','approved')`. Una baja (suspended) o un
 *  rechazado ya no tienen agenda que administrar.
 * ═══════════════════════════════════════════════════════════════════════════
 */

type Tutor = Database["public"]["Functions"]["academia_tutores"]["Returns"][number];
type Peticion = Database["public"]["Functions"]["academia_peticiones"]["Returns"][number];
type Horario = { reglas: Rule[]; bloqueos: Exception[] };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const ESTADO_PETICION: Record<string, { label: string; tone: PillTone }> = {
  pending: { label: "Pendiente", tone: "amber" },
  accepted: { label: "Aceptada", tone: "green" },
  rejected: { label: "Rechazada", tone: "red" },
};

/** Cuántas resueltas se enseñan bajo las pendientes: la bandeja es para actuar. */
const RESUELTAS_VISIBLES = 20;

const hhmm = (t: string) => t.slice(0, 5);

// 'YYYY-MM-DD' sin pasar por UTC (mismo criterio que `ExceptionsManager`).
function formatDate(d: string) {
  const [y, m, day] = d.split("-").map(Number);
  return new Date(y, m - 1, day).toLocaleDateString("es", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

const esActivo = (t: Tutor) =>
  Boolean(t.profile_id) &&
  (t.approval_status === "pending" || t.approval_status === "approved");

export default async function AcademiaHorariosPage({
  searchParams,
}: {
  searchParams: Promise<{ a?: string; t?: string }>;
}) {
  const { a, t } = await searchParams;
  const { academyId, verComoId } = await requireAcademiaPropia(a);
  const supabase = await createClient();

  // Mismo criterio de «hoy» que `tutor/availability/page.tsx`.
  const hoyUtc = new Date().toISOString().slice(0, 10);
  // «Aceptar» se esconde solo cuando la fecha ya pasó en CUALQUIER zona: la
  // RPC compara contra el hoy del tutor (desfase máx. −12 h), así que antes de
  // ayer en UTC es pasado seguro. Un día menos de margen no oculta nunca una
  // aceptación válida; el caso límite lo sigue contando el toast.
  const ayerUtc = new Date(Date.parse(`${hoyUtc}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

  const leerHorario = (tutorId: string) =>
    supabase.rpc("academia_horarios", { p_academy: academyId, p_tutor: tutorId });

  // Con `?t=` válido, el horario sale en la MISMA rama que la lista: sin él
  // sería un peldaño más. Si `t` no resulta ser un tutor activo, se relee el
  // del primero (caso raro: un enlace viejo).
  const tPedido = t && UUID.test(t) ? t : null;
  const [tut, pet, horarioPedido] = await Promise.all([
    supabase.rpc("academia_tutores", { p_academy: academyId }),
    supabase.rpc("academia_peticiones", { p_academy: academyId }),
    tPedido ? leerHorario(tPedido) : Promise.resolve(null),
  ]);

  // Regla 10: con error, `data` es null. Se avisa del fallo, no se pinta una
  // lista vacía creíble («no tienes tutores», «no hay peticiones»).
  if (tut.error) console.error("[academia/horarios] academia_tutores:", tut.error.code, tut.error.message);
  if (pet.error) console.error("[academia/horarios] academia_peticiones:", pet.error.code, pet.error.message);

  const activos = ((tut.data ?? []) as Tutor[]).filter(esActivo);
  const peticiones = (pet.data ?? []) as Peticion[];
  const elegido = activos.find((x) => x.profile_id === tPedido) ?? activos[0] ?? null;

  let horario: Horario | null = null;
  let errorHorario = false;
  if (elegido) {
    const res =
      horarioPedido && elegido.profile_id === tPedido
        ? horarioPedido
        : await leerHorario(elegido.profile_id);
    if (res.error) {
      console.error("[academia/horarios] academia_horarios:", res.error.code, res.error.message);
      errorHorario = true;
    } else {
      const json = (res.data ?? {}) as Partial<Horario>;
      // `academia_horarios` devuelve los bloqueos desde AYER (UTC); la misma
      // tarjeta en `/tutor/availability` filtra desde HOY (UTC). Se recorta
      // aquí para que academia y tutor vean exactamente lo mismo.
      horario = {
        reglas: json.reglas ?? [],
        bloqueos: (json.bloqueos ?? []).filter((b) => b.date >= hoyUtc),
      };
    }
  }

  const enlace = (ruta: string) => enlaceAcademia(ruta, verComoId);
  const pendientesDe = (tutorId: string) =>
    peticiones.filter((p) => p.status === "pending" && p.tutor_id === tutorId).length;

  const pendientes = peticiones.filter((p) => p.status === "pending");
  // Las más recientes primero: la RPC ordena por fecha de la petición.
  const resueltas = peticiones
    .filter((p) => p.status !== "pending")
    .sort((x, y) => (y.decided_at ?? "").localeCompare(x.decided_at ?? ""))
    .slice(0, RESUELTAS_VISIBLES);

  const nombreDe = (x: Tutor) => x.full_name?.trim() || x.email || "Tutor";
  const abre = horario ? horasSemana(horario.reglas) || "0 h" : null;

  return (
    <AcademiaShell
      verComoId={verComoId}
      title="Horarios"
      description={
        elegido && abre ? (
          <>
            <strong className="font-semibold text-[#333333]">{nombreDe(elegido)}</strong>{" "}
            abre <strong className="font-semibold text-[#333333]">{abre}</strong> a la
            semana. Las horas están en la zona horaria del tutor.
          </>
        ) : (
          "Pon la agenda semanal de tus tutores y resuelve sus peticiones de día libre."
        )
      }
    >
      {tut.error ? (
        <PanelCard className="border-[#f0bfbf] bg-[#fdf5f5]">
          <p className="text-[13px] text-[#bf3333]">
            No pudimos cargar tus tutores. Recarga la página; si vuelve a
            fallar, escríbenos a soporte.
          </p>
        </PanelCard>
      ) : null}

      {!tut.error && activos.length === 0 ? (
        <PanelCard>
          <p className="text-[13px] text-[#6b6b6b]">
            Todavía no tienes tutores activos. Cuando un tutor acepte tu
            invitación, aquí podrás ponerle su horario.{" "}
            <Link
              href={enlace("/academia/tutores")}
              className="text-brand-foreground underline underline-offset-2"
            >
              Ir a Tutores
            </Link>
          </p>
        </PanelCard>
      ) : null}

      {activos.length > 0 ? (
        // Misma forma que los chips de `PanelFiltro`. Son enlaces y no
        // interruptores: cada tutor es otra lectura en servidor.
        <nav aria-label="Tutor" className="flex flex-wrap gap-2">
          {activos.map((x) => {
            const on = x.profile_id === elegido?.profile_id;
            const n = pendientesDe(x.profile_id);
            return (
              <Link
                key={x.profile_id}
                href={enlace(`/academia/horarios?t=${x.profile_id}`)}
                aria-current={on ? "page" : undefined}
                className={cn(
                  "inline-flex h-9 items-center gap-1.5 rounded-full border px-4 text-[13px] transition-colors",
                  on
                    ? "border-brand-foreground bg-brand-foreground font-semibold text-white"
                    : "border-[#e0e0e0] bg-card text-[#6b6b6b] hover:border-brand hover:text-brand",
                )}
              >
                {nombreDe(x)}
                <PanelCounter value={n} tone={on ? "activo" : "naranja"} />
                {n > 0 ? (
                  <span className="sr-only">
                    , {n} {n === 1 ? "petición pendiente" : "peticiones pendientes"}
                  </span>
                ) : null}
              </Link>
            );
          })}
        </nav>
      ) : null}

      {elegido && errorHorario ? (
        <PanelCard className="border-[#f0bfbf] bg-[#fdf5f5]">
          <p className="text-[13px] text-[#bf3333]">
            No pudimos cargar el horario de {nombreDe(elegido)}. Recarga la
            página; si vuelve a fallar, escríbenos a soporte.
          </p>
        </PanelCard>
      ) : null}

      {elegido && horario ? (
        // `key` por tutor: al cambiar de chip, los gestores se montan de cero y
        // no arrastran un formulario abierto del tutor anterior.
        <div
          key={elegido.profile_id}
          className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_364px]"
        >
          <PanelCard id="horario-semanal" className="scroll-mt-24">
            <HorarioSemanalDeAcademia
              academyId={academyId}
              tutorId={elegido.profile_id}
              rules={horario.reglas}
            />
          </PanelCard>

          <div className="flex flex-col gap-5">
            <CalendarioDelMes
              id="calendario"
              className="scroll-mt-24"
              rules={horario.reglas}
              exceptions={horario.bloqueos}
            />
            <PanelCard id="excepciones" className="scroll-mt-24">
              <ExcepcionesDeAcademia
                academyId={academyId}
                tutorId={elegido.profile_id}
                exceptions={horario.bloqueos}
              />
            </PanelCard>
          </div>
        </div>
      ) : null}

      <PanelCard id="peticiones" className="scroll-mt-24">
        <PanelCardTitle className="flex items-center gap-2">
          Peticiones de día libre
          <PanelCounter value={pendientes.length} tone="naranja" />
        </PanelCardTitle>

        {pet.error ? (
          <p className="mt-3 text-[13px] text-[#bf3333]">
            No pudimos cargar las peticiones. Recarga la página; si vuelve a
            fallar, escríbenos a soporte.
          </p>
        ) : peticiones.length === 0 ? (
          <p className="mt-3 text-[13px] text-[#6b6b6b]">
            Ningún tutor ha pedido días libres. Cuando alguno lo haga, te
            avisamos por correo y aparece aquí.
          </p>
        ) : (
          <ul className="mt-4 divide-y divide-[#e0e0e0]">
            {[...pendientes, ...resueltas].map((p) => {
              const estado = ESTADO_PETICION[p.status] ?? {
                label: p.status,
                tone: "gray" as PillTone,
              };
              const tutor = p.tutor_name?.trim() || "Tutor";
              return (
                <li
                  key={p.id}
                  className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 py-3 first:pt-0 last:pb-0"
                >
                  <div className="min-w-[180px] flex-1">
                    <p className="truncate text-[13px] font-semibold text-[#19191f]">
                      {tutor}
                    </p>
                    <p className="text-[12px] text-[#404040]">
                      {formatDate(p.date)} ·{" "}
                      {p.start_time && p.end_time
                        ? `${hhmm(p.start_time)}–${hhmm(p.end_time)}`
                        : "todo el día"}
                      {p.reason ? ` · ${p.reason}` : ""}
                    </p>
                    {p.status !== "pending" && p.decision_reason?.trim() ? (
                      <p className="text-[12px] text-[#404040]">
                        Motivo: {p.decision_reason.trim()}
                      </p>
                    ) : null}
                  </div>

                  {p.status === "pending" ? (
                    <ResolverPeticion
                      academyId={academyId}
                      requestId={p.id}
                      tutor={tutor}
                      soloRechazar={p.date < ayerUtc}
                    />
                  ) : (
                    <StatusPill tone={estado.tone} className="whitespace-nowrap">
                      {estado.label}
                    </StatusPill>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </PanelCard>
    </AcademiaShell>
  );
}
