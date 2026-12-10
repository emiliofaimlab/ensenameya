import Link from "next/link";

import { requireAcademiaPropia } from "@/lib/auth/academia";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";
import { enlaceAcademia } from "@/components/academia/enlaces";
import { AcademiaShell } from "@/components/layout/academia-shell";
import {
  PanelCard,
  PanelRow,
  StatusPill,
  type PillTone,
} from "@/components/layout/panel-shell";
import { SupportCard } from "@/components/support/support-card";
import {
  KpisDeAcademia,
  type EstadisticasAcademia,
} from "@/components/estadisticas/estadisticas";

export const metadata = { title: "Mi academia · Enséñame Ya" };

/*
 * ═══════════════════════════════════════════════════════════════════════════
 *  /academia · Resumen (A3 · REQUERIMIENTOS §5, PLAN-CIERRE-ACADEMIAS Lote 1)
 *
 *  Copia la estructura de `tutor/page.tsx` (§0.2 del plan: no hay Figma de
 *  academias): un aviso de cuenta arriba solo si hay algo que avisar, y debajo
 *  las dos columnas —«Por atender» a la derecha, la tarjeta fija a la
 *  izquierda— con el MISMO orden de DOM que allí (el de móvil primero).
 *
 *  Los pendientes salen de `academia_resumen()` (`20261209160000`): días libres
 *  por decidir (RA-14), reservas «Sin tutor» con sesión futura (RA-17),
 *  invitaciones sin aceptar y perfil en revisión con el motivo del rechazo
 *  (RA-06).
 *  Los KPI de los últimos 30 días salen de `academia_estadisticas()` (L5).
 * ═══════════════════════════════════════════════════════════════════════════
 */

/** Lo que devuelve `academia_resumen(p_academy)` (jsonb). */
type Resumen = {
  status: string;
  dias_libres_pendientes: number;
  reservas_sin_tutor: number;
  invitaciones_tutores: number;
  invitaciones_alumnos: number;
  perfil_en_revision: boolean;
  motivo_rechazo: string | null;
  tutores_activos: number;
  alumnos_activos: number;
  ofertas_activas: number;
};

const ESTADO: Record<string, { label: string; tone: PillTone }> = {
  active: { label: "Activa", tone: "green" },
  draft: { label: "Borrador", tone: "neutral" },
  suspended: { label: "Suspendida", tone: "red" },
};

/** «1 tutor» / «3 tutores»: plural de verdad, como el saludo del tutor. */
function plural(n: number, uno: string, varios: string): string {
  return `${n} ${n === 1 ? uno : varios}`;
}

export default async function AcademiaResumenPage({
  searchParams,
}: {
  searchParams: Promise<{ a?: string }>;
}) {
  const { a } = await searchParams;
  const { academia, academyId, verComoId } = await requireAcademiaPropia(a);
  const supabase = await createClient();

  // L5 · los KPI de los últimos 30 días van EN PARALELO con el resumen: misma
  // ola, ninguna profundidad nueva.
  const [{ data, error }, stats] = await Promise.all([
    supabase.rpc("academia_resumen", { p_academy: academyId }),
    supabase.rpc("academia_estadisticas", { p_academy: academyId }),
  ]);
  // Regla de oro 10: si falla, esta pantalla diría «nada espera tu respuesta»,
  // que es la mentira más creíble posible. Mejor la pantalla de error.
  if (error) throw error;
  if (stats.error) throw stats.error;
  const r = data as unknown as Resumen;
  const kpis = stats.data as unknown as EstadisticasAcademia;

  const enlace = (ruta: string) => enlaceAcademia(ruta, verComoId);

  /**
   * «Por atender»: solo las filas con algo dentro. Las dos primeras piden una
   * decisión de la academia; sus pantallas (Horarios y Reservas) llegan con el
   * Lote 2, así que hasta entonces la fila informa sin enlace —un enlace a una
   * ruta que no existe es peor que ninguno—.
   */
  const filas = [
    {
      n: r.dias_libres_pendientes,
      titulo: "Días libres por decidir",
      detalle: "Tus tutores pidieron un día libre y esperan tu respuesta.",
      href: null,
      accion: null,
    },
    {
      n: r.reservas_sin_tutor,
      titulo: "Reservas «Sin tutor»",
      detalle:
        "Su tutor dejó la academia y tienen sesiones por delante: hay que reasignarlas.",
      href: null,
      accion: null,
    },
    {
      n: r.invitaciones_tutores,
      titulo: "Tutores invitados sin aceptar",
      detalle: "Todavía no crearon su cuenta con el correo de la invitación.",
      href: enlace("/academia/tutores"),
      accion: "Ver tutores →",
    },
    {
      n: r.invitaciones_alumnos,
      titulo: "Alumnos invitados sin aceptar",
      detalle: "Todavía no crearon su cuenta con el correo de la invitación.",
      href: enlace("/academia/alumnos"),
      accion: "Ver alumnos →",
    },
  ].filter((f) => f.n > 0);
  const porAtender = filas.reduce((n, f) => n + f.n, 0);
  const pideDecision = r.dias_libres_pendientes + r.reservas_sin_tutor > 0;

  const estado = ESTADO[academia.status] ?? ESTADO.draft;
  const rechazado = !r.perfil_en_revision && Boolean(r.motivo_rechazo);

  return (
    <AcademiaShell
      verComoId={verComoId}
      title={academia.name}
      description={
        porAtender === 0
          ? "Nada espera tu respuesta ahora mismo."
          : `Tienes ${plural(porAtender, "pendiente", "pendientes")} en tu academia.`
      }
    >
      {/* Aviso de cuenta, como el del tutor: uno solo y solo si hay algo que
          avisar. Borrador = todavía no sale en el sitio público. */}
      {academia.status === "draft" ? (
        <PanelCard className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm font-semibold text-[#19191f]">
              Tu academia todavía no está activa
            </p>
            <p className="mt-0.5 text-[12.5px] text-[#6b6b6b]">
              Mientras tanto no aparece en el sitio público. Puedes dejar listo
              tu perfil, tus tutores y tus alumnos.
            </p>
          </div>
          <StatusPill tone={estado.tone}>{estado.label}</StatusPill>
        </PanelCard>
      ) : null}

      {/* RA-06 · los cambios de perfil no se publican hasta que EY los aprueba. */}
      {r.perfil_en_revision || rechazado ? (
        <PanelCard
          className={cn(
            "flex flex-wrap items-center justify-between gap-3",
            rechazado && "border-[#f0bfbf]",
          )}
        >
          <div>
            <p className="text-sm font-semibold text-[#19191f]">
              {r.perfil_en_revision
                ? "Tu perfil está en revisión"
                : "Tu último cambio de perfil fue rechazado"}
            </p>
            <p className="mt-0.5 text-[12.5px] text-[#6b6b6b]">
              {r.perfil_en_revision ? (
                <>
                  Los cambios que enviaste se publican cuando el equipo de
                  Enséñame Ya los apruebe.
                </>
              ) : (
                <>
                  Motivo: {r.motivo_rechazo}. Puedes{" "}
                  <Link
                    href={enlace("/academia/perfil")}
                    className="font-medium text-brand-foreground hover:underline"
                  >
                    corregir tu perfil
                  </Link>{" "}
                  y volver a enviarlo.
                </>
              )}
            </p>
          </div>
          <StatusPill tone={r.perfil_en_revision ? "blue" : "red"}>
            {r.perfil_en_revision ? "En revisión" : "Rechazado"}
          </StatusPill>
        </PanelCard>
      ) : null}

      {/* L5 · A5 · los últimos 30 días (UTC); el detalle, en Estadísticas. */}
      <PanelCard>
        <h2 className="text-base font-semibold text-[#19191f]">Últimos 30 días</h2>
        <div className="mt-3.5">
          <KpisDeAcademia stats={kpis} />
        </div>
        <Link
          href={enlace("/academia/estadisticas")}
          className="mt-3 block text-[12.5px] font-medium text-brand-foreground hover:underline"
        >
          Ver estadísticas →
        </Link>
      </PanelCard>

      {/* Dos columnas, como `tutor/page.tsx` §1.4: el ORDEN DEL DOM es el de
          móvil (primero lo que pide acción) y `lg:order-*` solo coloca las
          columnas a partir de `lg`. */}
      <div className="grid items-start gap-5 lg:grid-cols-[300px_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-5 lg:order-2">
          <PanelCard
            id="por-atender"
            className={cn(
              "scroll-mt-24",
              pideDecision && "border-[1.5px] border-brand/40",
            )}
          >
            <h2 className="text-base font-semibold text-[#19191f]">
              Por atender{" "}
              {porAtender > 0 ? (
                <>
                  <span
                    aria-hidden
                    className="font-normal text-[#6b6b6b] tabular-nums"
                  >
                    ({porAtender})
                  </span>
                  <span className="sr-only">, {porAtender} pendientes</span>
                </>
              ) : null}
            </h2>

            {filas.length === 0 ? (
              <p className="mt-4 text-[13px] text-[#6b6b6b]">
                Nada espera tu respuesta ahora mismo.
              </p>
            ) : (
              <ul className="mt-2 divide-y divide-[#e0e0e0]">
                {filas.map((f) => (
                  <li
                    key={f.titulo}
                    className="flex flex-wrap items-center justify-between gap-3 py-3 last:pb-0"
                  >
                    <div className="w-full min-w-0 sm:w-auto sm:flex-1">
                      <p className="truncate text-[13px] font-semibold text-[#19191f]">
                        {f.titulo}
                      </p>
                      <p className="text-xs text-[#404040]">{f.detalle}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusPill tone="amber" className="tabular-nums">
                        {f.n}
                      </StatusPill>
                      {f.href ? (
                        <Link
                          href={f.href}
                          className="shrink-0 text-[12.5px] font-medium text-brand-foreground hover:underline"
                        >
                          {f.accion}
                        </Link>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </PanelCard>
        </div>

        <div className="flex flex-col gap-5 lg:order-1 lg:sticky lg:top-24">
          <PanelCard>
            <h2 className="text-base font-semibold text-[#19191f]">
              Tu academia
            </h2>
            <dl className="mt-3.5 flex flex-col gap-2">
              <PanelRow
                label="Estado"
                value={<StatusPill tone={estado.tone}>{estado.label}</StatusPill>}
              />
              <PanelRow
                label="Tutores activos"
                value={<span className="tabular-nums">{r.tutores_activos}</span>}
              />
              <PanelRow
                label="Alumnos activos"
                value={<span className="tabular-nums">{r.alumnos_activos}</span>}
              />
              <PanelRow
                label="Mentorías activas"
                value={<span className="tabular-nums">{r.ofertas_activas}</span>}
              />
            </dl>
            <Link
              href={enlace("/academia/perfil")}
              className="mt-3 block text-[12.5px] font-medium text-brand-foreground hover:underline"
            >
              Editar el perfil de la academia →
            </Link>
            {/* La página pública solo existe si la academia está activa (la
                RLS pública no ve borradores): enlazarla antes daría un 404. */}
            {academia.status === "active" ? (
              <Link
                href={`/academias/${academia.slug}`}
                className="mt-2 block text-[12.5px] font-medium text-brand-foreground hover:underline"
              >
                Ver tu página pública →
              </Link>
            ) : null}
          </PanelCard>

          <SupportCard />
        </div>
      </div>
    </AcademiaShell>
  );
}
