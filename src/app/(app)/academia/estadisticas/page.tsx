import { requireAcademiaPropia } from "@/lib/auth/academia";
import { createClient } from "@/lib/supabase/server";
import { enlaceAcademia } from "@/components/academia/enlaces";
import { AcademiaShell } from "@/components/layout/academia-shell";
import { PanelCard } from "@/components/layout/panel-shell";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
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

// El select de los filtros de `academia/reservas/page.tsx`.
const SELECT = "h-9 rounded-md border bg-transparent px-3 text-sm";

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
  return (
    <AcademiaShell
      verComoId={verComoId}
      title="Estadísticas"
      description={`Del ${diaUTC(s.desde)} al ${diaUTC(s.hasta)} (UTC).`}
    >
      <ChipsDePeriodo activo={periodo.activo} hrefDe={href} />

      {/* GET a la misma pantalla, sin JavaScript; clases del filtro de
          `academia/reservas/page.tsx`. Los ocultos salen de `periodoDe`, no de
          la query: un `?p=` inválido no debe tirar un `from/to` válido. */}
      <PanelCard>
        <form method="get" className="flex flex-wrap items-end gap-3">
          {verComoId ? <input type="hidden" name="a" value={verComoId} /> : null}
          {periodo.activo ? <input type="hidden" name="p" value={periodo.activo} /> : null}
          {!periodo.activo && periodo.desde ? (
            <input type="hidden" name="from" value={periodo.desde} />
          ) : null}
          {!periodo.activo && periodo.hasta ? (
            <input type="hidden" name="to" value={periodo.hasta} />
          ) : null}
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="f-tutor">Tutor</Label>
            <select id="f-tutor" name="tutor" defaultValue={tutor ?? ""} className={SELECT}>
              <option value="">Todos</option>
              {opciones.map((t) => (
                <option key={t.profile_id} value={t.profile_id}>
                  {t.full_name?.trim() || t.email || "Tutor"}
                </option>
              ))}
            </select>
          </div>
          <Button type="submit" size="sm">
            Ver
          </Button>
        </form>
      </PanelCard>

      <BloqueEstadisticas stats={s} />
    </AcademiaShell>
  );
}
