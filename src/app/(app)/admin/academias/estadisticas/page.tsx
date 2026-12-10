import Link from "next/link";

import { requireRole } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";
import { formatMoney } from "@/lib/catalog/format";
import { AdminShell } from "@/components/layout/admin-shell";
import { PanelCard, StatusPill } from "@/components/layout/panel-shell";
import {
  ChipsDePeriodo,
  Stat,
  calificacionTexto,
  diaUTC,
  periodoDe,
  type ComparativaAcademia,
} from "@/components/estadisticas/estadisticas";
import { BOOKING_STATUS_LABEL } from "@/lib/booking";
import { ESTADO_ACADEMIA } from "../estado";

export const metadata = { title: "Estadísticas de academias · Admin · Enséñame Ya" };

/**
 * L5 · A5 · REQUERIMIENTOS §8 «En el admin de EY»: comparativa entre academias
 * y comisión total generada. Todo sale de `admin_comparativa_academias()`
 * (`20261209200000`), que llama a `academia_estadisticas` por academia (sin
 * borradores). Mismo período que el portal: por defecto, 30 días UTC.
 */
export default async function AdminAcademiasEstadisticasPage({
  searchParams,
}: {
  searchParams: Promise<{ p?: string; from?: string; to?: string }>;
}) {
  await requireRole("admin");
  const sp = await searchParams;
  const periodo = periodoDe(sp);

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_comparativa_academias", {
    p_desde: periodo.desde,
    p_hasta: periodo.hasta,
  });
  // Regla de oro 10: un fallo no es «todavía no hay academias».
  if (error) throw error;
  const filas = (data ?? []) as unknown as ComparativaAcademia[];

  // Comisión total de EY, por moneda (RN-13: nunca se suman monedas).
  const comision = new Map<string, number>();
  for (const f of filas)
    for (const m of f.stats.ingresos)
      comision.set(m.moneda, (comision.get(m.moneda) ?? 0) + Number(m.comision_ey));
  const desde = filas[0]?.stats.desde;
  const hasta = filas[0]?.stats.hasta;

  return (
    <AdminShell
      eyebrow={<Link href="/admin/academias" className="hover:underline">Academias</Link>}
      title="Estadísticas de academias"
      description={
        desde && hasta
          ? `Comparativa del ${diaUTC(desde)} al ${diaUTC(hasta)} (UTC). Ingresos por moneda y sin el cargo por servicio del alumno.`
          : "Comparativa entre academias. Ingresos por moneda y sin el cargo por servicio del alumno."
      }
    >
      <ChipsDePeriodo
        activo={periodo.activo}
        hrefDe={(id) => `/admin/academias/estadisticas?p=${id}`}
      />

      <div className="grid gap-4 sm:grid-cols-2">
        <Stat
          label="Comisión total de Enséñame Ya"
          value={
            comision.size === 0
              ? "—"
              : [...comision].map(([moneda, n]) => formatMoney(n, moneda)).join(" · ")
          }
        />
        <Stat label="Academias" value={String(filas.length)} />
      </div>

      <PanelCard>
        {filas.length === 0 ? (
          <p className="text-[13px] text-[#6b6b6b]">Todavía no hay academias fuera de borrador.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[960px] text-left text-[13px]">
              <thead className="text-xs text-[#6b6b6b]">
                <tr>
                  <th className="py-2 pr-3 font-medium">Academia</th>
                  <th className="py-2 pr-3 font-medium">Estado</th>
                  <th className="py-2 pr-3 font-medium">Tutores</th>
                  <th className="py-2 pr-3 font-medium">Alumnos</th>
                  <th
                    className="py-2 pr-3 font-medium"
                    title="Todas las reservas creadas en el período, en cualquier estado (también las que esperan pago)."
                  >
                    Reservas creadas
                  </th>
                  <th className="py-2 pr-3 font-medium">Sesiones completadas</th>
                  <th className="py-2 pr-3 font-medium">Bruto</th>
                  <th className="py-2 pr-3 font-medium">Comisión EY</th>
                  <th className="py-2 pr-3 font-medium">Neto</th>
                  <th className="py-2 font-medium">Calificación</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#e0e0e0] tabular-nums">
                {filas.map((f) => {
                  const estado = ESTADO_ACADEMIA[f.status] ?? { label: f.status, tone: "neutral" as const };
                  const reservas = Object.values(f.stats.reservas).reduce((s, n) => s + n, 0);
                  // El desglose por estado, en el `title` de la celda.
                  const desglose = Object.entries(f.stats.reservas)
                    .filter(([, n]) => n > 0)
                    .map(
                      ([estado, n]) =>
                        `${BOOKING_STATUS_LABEL[estado as keyof typeof BOOKING_STATUS_LABEL] ?? estado}: ${n}`,
                    )
                    .join(" · ");
                  const lineas = (campo: "bruto" | "comision_ey" | "neto") =>
                    f.stats.ingresos.length === 0
                      ? "—"
                      : f.stats.ingresos.map((m) => (
                          <span key={m.moneda} className="block">
                            {formatMoney(m[campo], m.moneda)}
                          </span>
                        ));
                  return (
                    <tr key={f.id}>
                      <td className="py-2.5 pr-3">
                        <Link href={`/admin/academias/${f.id}`} className="font-medium text-brand-foreground hover:underline">
                          {f.name}
                        </Link>
                      </td>
                      <td className="py-2.5 pr-3">
                        <StatusPill tone={estado.tone}>{estado.label}</StatusPill>
                      </td>
                      <td className="py-2.5 pr-3">{f.stats.tutores.length}</td>
                      <td className="py-2.5 pr-3">
                        {f.stats.alumnos.total}
                        <span className="block text-xs text-[#6b6b6b]">
                          {f.stats.alumnos.de_la_lista} lista · {f.stats.alumnos.marketplace} marketplace
                        </span>
                      </td>
                      <td className="py-2.5 pr-3" title={desglose || undefined}>
                        {reservas}
                      </td>
                      <td className="py-2.5 pr-3">{f.stats.sesiones.completadas}</td>
                      <td className="py-2.5 pr-3">{lineas("bruto")}</td>
                      <td className="py-2.5 pr-3">{lineas("comision_ey")}</td>
                      <td className="py-2.5 pr-3">{lineas("neto")}</td>
                      <td className="py-2.5">
                        {calificacionTexto(f.stats.calificacion.media, f.stats.calificacion.resenas)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </PanelCard>
    </AdminShell>
  );
}
