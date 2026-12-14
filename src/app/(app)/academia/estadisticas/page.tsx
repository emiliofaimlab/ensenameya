import { requireAcademiaPropia } from "@/lib/auth/academia";
import { createClient } from "@/lib/supabase/server";
import { enlaceAcademia } from "@/components/academia/enlaces";
import { AcademiaShell } from "@/components/layout/academia-shell";
import { SelectQueNavega } from "@/components/academia/select-que-navega";
import {
  BloqueEstadisticas,
  ChipsDePeriodo,
  diaUTC,
  periodoDe,
  type EstadisticasAcademia,
} from "@/components/estadisticas/estadisticas";

export const metadata = { title: "Estadísticas · Enséñame Ya" };

/*
 * ═══════════════════════════════════════════════════════════════════════════
 *  /academia/estadisticas (L5 · A5 · REQUERIMIENTOS §8)
 *
 *  Envoltura del portal (`AcademiaShell`, como el resto de `/academia`) y las
 *  piezas de `admin/stats` sacadas a `components/estadisticas`: chips de
 *  período y tarjetas de cifra. Debajo, el bloque completo del jsonb de
 *  `academia_estadisticas()` (`20261209200000`).
 *
 *  · Período: `?p=7|30|90|365` o `?from=&to=` (YYYY-MM-DD validado). Sin nada,
 *    los últimos 30 días UTC, que es el defecto de la RPC.
 *  · Tutor: `?tutor=<uuid>` → `p_tutor`. La lista sale de `academia_tutores`
 *    (en paralelo), no de la respuesta: con un tutor elegido, la respuesta solo
 *    trae a ese.
 *  · «Ver como»: todos los enlaces y el formulario conservan el `?a=`.
 * ═══════════════════════════════════════════════════════════════════════════
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function AcademiaEstadisticasPage({
  searchParams,
}: {
  searchParams: Promise<{ a?: string; p?: string; from?: string; to?: string; tutor?: string }>;
}) {
  const sp = await searchParams;
  const { academyId, verComoId } = await requireAcademiaPropia(sp.a);
  const periodo = periodoDe(sp);
  const tutor = sp.tutor && UUID.test(sp.tutor) ? sp.tutor : undefined;

  const supabase = await createClient();
  const [stats, tutores] = await Promise.all([
    supabase.rpc("academia_estadisticas", {
      p_academy: academyId,
      p_desde: periodo.desde,
      p_hasta: periodo.hasta,
      p_tutor: tutor,
    }),
    supabase.rpc("academia_tutores", { p_academy: academyId }),
  ]);
  // Regla de oro 10: un fallo no se pinta como «cero reservas».
  if (stats.error) throw stats.error;
  if (tutores.error) throw tutores.error;
  const s = stats.data as unknown as EstadisticasAcademia;
  // Quien tiene cuenta (no una invitación sin aceptar): también las bajas, que
  // pueden tener historia en el período.
  const opciones = (tutores.data ?? []).filter((t) => t.profile_id && t.estado !== "invitado");

  /** Enlace a esta pantalla conservando tutor y «Ver como». */
  const href = (p: string) => {
    const q = new URLSearchParams({ p });
    if (tutor) q.set("tutor", tutor);
    return enlaceAcademia(`/academia/estadisticas?${q}`, verComoId);
  };
  /** Enlace a esta pantalla con otro tutor, conservando período y «Ver como». */
  const hrefTutor = (id: string | undefined) => {
    const q = new URLSearchParams();
    if (periodo.activo) q.set("p", periodo.activo);
    else {
      if (periodo.desde) q.set("from", periodo.desde);
      if (periodo.hasta) q.set("to", periodo.hasta);
    }
    if (id) q.set("tutor", id);
    const qs = q.toString();
    return enlaceAcademia(`/academia/estadisticas${qs ? `?${qs}` : ""}`, verComoId);
  };
  return (
    <AcademiaShell
      verComoId={verComoId}
      title="Estadísticas"
      description={`Del ${diaUTC(s.desde)} al ${diaUTC(s.hasta)} (UTC).`}
    >
      {/* Lote 1 · tutor en la MISMA barra que el período (antes iba en una
          tarjeta aparte con botón «Ver»). Elegir navega y conserva período. */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <ChipsDePeriodo activo={periodo.activo} hrefDe={href} />
        <SelectQueNavega
          id="f-tutor"
          ariaLabel="Tutor"
          className="w-full sm:w-64"
          value={hrefTutor(tutor)}
          options={[
            { value: hrefTutor(undefined), label: "Todos los tutores" },
            ...opciones.map((t) => ({
              value: hrefTutor(t.profile_id!),
              label: t.full_name?.trim() || t.email || "Tutor",
              search: t.email ?? undefined,
            })),
          ]}
        />
      </div>

      <BloqueEstadisticas stats={s} />
    </AcademiaShell>
  );
}
