import Link from "next/link";

import { BOOKING_STATUS_LABEL } from "@/lib/booking";
import { formatMoney } from "@/lib/catalog/format";
import { cn } from "@/lib/utils";
import { PanelCard, PanelRow } from "@/components/layout/panel-shell";

/*
 * ═══════════════════════════════════════════════════════════════════════════
 *  Estadísticas compartidas (L5 · A5 · PLAN-CIERRE-ACADEMIAS §3 «Lote 5»)
 *
 *  Lo reutilizable de `admin/stats/page.tsx` —la tarjeta de cifra, los chips de
 *  período y la validación de `YYYY-MM-DD`— más el bloque que pinta el jsonb de
 *  `academia_estadisticas()` (`20261209200000`). Lo usan el portal
 *  (`/academia/estadisticas` y el Resumen), la comparativa del admin y la ficha
 *  de la academia en el admin. Server components: sin `"use client"`.
 * ═══════════════════════════════════════════════════════════════════════════
 */

// ── Período ─────────────────────────────────────────────────────────────────

/** Un mismo `YYYY-MM-DD` inválido no debe llegar a la RPC como fecha rota. */
export function asDay(v?: string): string | undefined {
  if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return undefined;
  return Number.isNaN(new Date(`${v}T00:00:00Z`).getTime()) ? undefined : v;
}

/** Presets del Figma (228:51): días hacia atrás desde hoy. */
export const PRESETS = [
  { id: "7", label: "7 días", days: 7 },
  { id: "30", label: "30 días", days: 30 },
  { id: "90", label: "90 días", days: 90 },
  { id: "365", label: "Año", days: 365 },
] as const;

export function fromFor(days: number): string {
  const from = new Date();
  from.setUTCDate(from.getUTCDate() - days);
  return from.toISOString().slice(0, 10);
}

/**
 * El período de `academia_estadisticas` a partir de la query (`?p=` o
 * `?from=&to=`). Sin nada, `undefined`: la RPC toma los últimos 30 días UTC.
 * Un preset de N días son N días CONTANDO hoy (`fromFor(N - 1)`), igual que el
 * defecto de la RPC (`hasta - 29`). Un `from` posterior a `to` se descarta: la
 * RPC lo rechaza con 22023 y la pantalla acabaría en error por un enlace mal
 * escrito.
 */
export function periodoDe(sp: { p?: string; from?: string; to?: string }) {
  const preset = PRESETS.find((x) => x.id === sp.p);
  if (preset) return { activo: preset.id, desde: fromFor(preset.days - 1), hasta: undefined };
  const desde = asDay(sp.from);
  const hasta = asDay(sp.to);
  // Sin `to`, la RPC toma hoy (UTC): un `from` futuro también acaba en 22023.
  const hastaEfectivo = hasta ?? new Date().toISOString().slice(0, 10);
  if (desde && desde > hastaEfectivo) return { activo: "30", desde: undefined, hasta: undefined };
  return { activo: desde || hasta ? undefined : "30", desde, hasta };
}

/** `YYYY-MM-DD` → «9 dic 2026», en UTC (las fechas del período son días UTC). */
export function diaUTC(d: string): string {
  return new Date(`${d}T00:00:00Z`).toLocaleDateString("es", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

const CHIP =
  "inline-flex h-9 items-center rounded-full border px-4 text-[13px] transition-colors";
const CHIP_ON = "border-brand bg-brand font-semibold text-white";
const CHIP_OFF =
  "border-[#e0e0e0] bg-card text-[#6b6b6b] hover:border-brand hover:text-brand";

/** Chips de período (228:51). `hrefDe(id)` construye el enlace de cada preset. */
export function ChipsDePeriodo({
  activo,
  hrefDe,
  todo,
}: {
  activo: string | undefined;
  hrefDe: (id: string) => string;
  /** El chip «Todo» de `admin/stats`; las estadísticas de academia no lo tienen. */
  todo?: { href: string; on: boolean };
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {PRESETS.map((x) => (
        <Link
          key={x.id}
          href={hrefDe(x.id)}
          className={cn(CHIP, activo === x.id ? CHIP_ON : CHIP_OFF)}
        >
          {x.label}
        </Link>
      ))}
      {todo ? (
        <Link href={todo.href} className={cn(CHIP, todo.on ? CHIP_ON : CHIP_OFF)}>
          Todo
        </Link>
      ) : null}
    </div>
  );
}

// ── Tarjeta de cifra ────────────────────────────────────────────────────────

/** La cifra truncada de `admin/stats`. En el portal se usa `Tile`. */
export function Stat({
  label,
  value,
  nota,
}: {
  label: string;
  value: string;
  nota?: string;
}) {
  return (
    <PanelCard className="p-5">
      <p className="text-xs text-[#6b6b6b]">{label}</p>
      <p className="mt-1.5 truncate text-[22px] font-bold text-[#19191f] tabular-nums">
        {value}
      </p>
      {nota ? <p className="mt-1 text-xs text-[#6b6b6b]">{nota}</p> : null}
    </PanelCard>
  );
}

/** Tile del portal: copia del de `academia/ingresos/page.tsx` (sin truncar). */
export function Tile({
  rotulo,
  valor,
  nota,
}: {
  rotulo: string;
  valor: React.ReactNode;
  nota?: string;
}) {
  return (
    <PanelCard className="p-5">
      <dl>
        <dt className="text-xs text-[#6b6b6b]">{rotulo}</dt>
        <dd className="mt-1.5 text-2xl leading-tight font-bold tabular-nums text-[#19191f]">
          {valor}
        </dd>
        {nota ? (
          <dd className="mt-1 text-[12px] leading-[1.4] text-[#6b6b6b]">{nota}</dd>
        ) : null}
      </dl>
    </PanelCard>
  );
}

// ── El jsonb de `academia_estadisticas` ─────────────────────────────────────

export type IngresoMoneda = {
  moneda: string;
  pagos: number;
  /** Sin el 5 % del alumno, en unidades mínimas. */
  bruto: number;
  comision_ey: number;
  neto: number;
  reembolsado: number;
};

export type TutorStats = {
  tutor_id: string;
  nombre: string | null;
  horas_reservadas: number;
  horas_disponibles: number;
  ocupacion: number | null;
  calificacion: number | null;
  resenas: number;
};

export type EstadisticasAcademia = {
  desde: string;
  hasta: string;
  tutor: string | null;
  ingresos: IngresoMoneda[];
  reservas: Record<string, number>;
  cancelaciones: Record<string, number>;
  sesiones: { completadas: number; ausencias: number; canceladas: number; pendientes: number };
  alumnos: { total: number; de_la_lista: number; marketplace: number };
  tutores: TutorStats[];
  calificacion: { media: number | null; resenas: number };
  asistencia: { student_id: string; nombre: string | null; completadas: number; ausencias: number }[];
};

/** Fila de `admin_comparativa_academias()`. */
export type ComparativaAcademia = {
  id: string;
  name: string;
  slug: string;
  status: string;
  commission_pct: number | null;
  stats: EstadisticasAcademia;
};

const CANCELA: Record<string, string> = {
  alumno: "El alumno",
  tutor: "El tutor",
  academia: "La academia",
  admin: "Enséñame Ya",
  sistema: "Automática (sistema)",
  sin_dato: "Sin dato (anteriores al 9-dic)",
};

const num = (n: number, dec = 1) =>
  n.toLocaleString("es", { maximumFractionDigits: dec });

/** Una línea por moneda: nunca se suman monedas distintas (RN-13). */
export function porMoneda(
  ingresos: IngresoMoneda[],
  campo: "bruto" | "comision_ey" | "neto" | "reembolsado",
): string {
  if (ingresos.length === 0) return "—";
  return ingresos.map((m) => formatMoney(m[campo], m.moneda)).join(" · ");
}

/** Horas reservadas / disponibles de todos los tutores, o `null` sin disponibles. */
export function ocupacionMedia(tutores: TutorStats[]): number | null {
  const disp = tutores.reduce((s, t) => s + Number(t.horas_disponibles), 0);
  if (disp <= 0) return null;
  const res = tutores.reduce((s, t) => s + Number(t.horas_reservadas), 0);
  return Math.round((100 * res) / disp);
}

export function calificacionTexto(media: number | null, resenas: number): string {
  return media === null || resenas === 0 ? "—" : `${num(Number(media))} / 5`;
}

/** Los cuatro KPI que repiten el Resumen del portal y el bloque completo. */
export function KpisDeAcademia({ stats }: { stats: EstadisticasAcademia }) {
  const ocupacion = ocupacionMedia(stats.tutores);
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <Tile
        rotulo="Ingresos netos"
        valor={
          stats.ingresos.length === 0
            ? "—"
            : stats.ingresos.map((m) => (
                <span key={m.moneda} className="block">
                  {formatMoney(m.neto, m.moneda)}
                </span>
              ))
        }
      />
      <Tile rotulo="Sesiones completadas" valor={String(stats.sesiones.completadas)} />
      <Tile rotulo="Alumnos con clases" valor={String(stats.alumnos.total)} />
      <Tile rotulo="Ocupación media" valor={ocupacion === null ? "—" : `${ocupacion}%`} />
    </div>
  );
}

function Titulo({ children }: { children: React.ReactNode }) {
  return <h2 className="text-base font-semibold text-[#19191f]">{children}</h2>;
}

function Vacio({ children }: { children: React.ReactNode }) {
  return <p className="mt-4 text-[13px] text-[#6b6b6b]">{children}</p>;
}

// Clases de la tabla de `academia/ingresos/page.tsx` («Órdenes de pago»).
const TH =
  "border-b border-[#e0e0e0] pb-2.5 pr-3 text-[11px] font-semibold uppercase tracking-[0.05em] text-[#6b6b6b]";
const TD = "border-b border-[#efefef] py-3.5 pr-3 align-top text-[13px] text-[#4d4d4d]";
const TD_PRIMERA = "border-b border-[#efefef] py-3.5 pr-3 align-top text-[13px] text-[#19191f]";

/** Cabecera: `derecha` marca las columnas de cifra (alineadas a la derecha). */
function Cabecera({ columnas }: { columnas: { h: string; derecha?: boolean }[] }) {
  return (
    <thead>
      <tr>
        {columnas.map((c, i) => (
          <th
            key={c.h}
            scope="col"
            className={cn(
              TH,
              c.derecha ? "text-right" : "text-left",
              i === columnas.length - 1 && "pr-0",
            )}
          >
            {c.h}
          </th>
        ))}
      </tr>
    </thead>
  );
}

/** El bloque completo del §8: lo pinta `/academia/estadisticas`. */
export function BloqueEstadisticas({ stats }: { stats: EstadisticasAcademia }) {
  const reservas = Object.entries(stats.reservas).filter(([, n]) => n > 0);
  const cancelaciones = Object.entries(stats.cancelaciones).filter(([, n]) => n > 0);
  const totalReservas = reservas.reduce((s, [, n]) => s + n, 0);

  return (
    <>
      <KpisDeAcademia stats={stats} />

      <PanelCard>
        <Titulo>Ingresos</Titulo>
        <p className="mt-1 text-xs text-[#6b6b6b]">
          Por moneda, sin convertir. El bruto no incluye el cargo por servicio
          que paga el alumno.
        </p>
        {stats.ingresos.length === 0 ? (
          <Vacio>Sin cobros en este período.</Vacio>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[720px] border-collapse">
              <Cabecera
                columnas={[
                  { h: "Moneda" },
                  { h: "Pagos", derecha: true },
                  { h: "Bruto", derecha: true },
                  { h: "Comisión de Enséñame Ya", derecha: true },
                  { h: "Neto", derecha: true },
                  { h: "Reembolsado", derecha: true },
                ]}
              />
              <tbody className="tabular-nums">
                {stats.ingresos.map((m) => (
                  <tr key={m.moneda}>
                    <td className={cn(TD_PRIMERA, "font-medium")}>{m.moneda}</td>
                    <td className={cn(TD, "text-right")}>{m.pagos}</td>
                    <td className={cn(TD, "text-right")}>{formatMoney(m.bruto, m.moneda)}</td>
                    <td className={cn(TD, "text-right")}>{formatMoney(m.comision_ey, m.moneda)}</td>
                    <td className={cn(TD, "text-right font-semibold text-[#19191f]")}>
                      {formatMoney(m.neto, m.moneda)}
                    </td>
                    <td className={cn(TD, "pr-0 text-right")}>
                      {formatMoney(m.reembolsado, m.moneda)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </PanelCard>

      <div className="grid items-start gap-5 lg:grid-cols-2">
        <PanelCard>
          <Titulo>Reservas por estado</Titulo>
          {reservas.length === 0 ? (
            <Vacio>Sin reservas creadas en este período.</Vacio>
          ) : (
            <dl className="mt-3.5 flex flex-col gap-2">
              {reservas.map(([estado, n]) => (
                <PanelRow
                  key={estado}
                  label={
                    BOOKING_STATUS_LABEL[estado as keyof typeof BOOKING_STATUS_LABEL] ?? estado
                  }
                  value={<span className="tabular-nums">{n}</span>}
                />
              ))}
              <PanelRow
                label={<span className="font-semibold text-[#19191f]">Total</span>}
                value={<span className="font-semibold tabular-nums">{totalReservas}</span>}
              />
            </dl>
          )}
        </PanelCard>

        <PanelCard>
          <Titulo>Cancelaciones por quién</Titulo>
          {cancelaciones.length === 0 ? (
            <Vacio>Sin cancelaciones en este período.</Vacio>
          ) : (
            <dl className="mt-3.5 flex flex-col gap-2">
              {cancelaciones.map(([quien, n]) => (
                <PanelRow
                  key={quien}
                  label={CANCELA[quien] ?? quien}
                  value={<span className="tabular-nums">{n}</span>}
                />
              ))}
            </dl>
          )}
        </PanelCard>

        <PanelCard>
          <Titulo>Sesiones</Titulo>
          <dl className="mt-3.5 flex flex-col gap-2">
            <PanelRow label="Completadas" value={<span className="tabular-nums">{stats.sesiones.completadas}</span>} />
            <PanelRow label="Ausencias" value={<span className="tabular-nums">{stats.sesiones.ausencias}</span>} />
            <PanelRow label="Canceladas" value={<span className="tabular-nums">{stats.sesiones.canceladas}</span>} />
            <PanelRow label="Por dar" value={<span className="tabular-nums">{stats.sesiones.pendientes}</span>} />
          </dl>
        </PanelCard>

        <PanelCard>
          <Titulo>Alumnos</Titulo>
          <dl className="mt-3.5 flex flex-col gap-2">
            <PanelRow label="Con alguna sesión" value={<span className="tabular-nums">{stats.alumnos.total}</span>} />
            <PanelRow label="De tu lista" value={<span className="tabular-nums">{stats.alumnos.de_la_lista}</span>} />
            <PanelRow label="Llegaron por el marketplace" value={<span className="tabular-nums">{stats.alumnos.marketplace}</span>} />
            <PanelRow
              label="Calificación media"
              value={
                <span className="tabular-nums">
                  {calificacionTexto(stats.calificacion.media, stats.calificacion.resenas)}
                  {stats.calificacion.resenas > 0
                    ? ` (${stats.calificacion.resenas} ${stats.calificacion.resenas === 1 ? "reseña" : "reseñas"})`
                    : ""}
                </span>
              }
            />
          </dl>
        </PanelCard>
      </div>

      <PanelCard>
        <Titulo>Tutores</Titulo>
        <p className="mt-1 text-xs text-[#6b6b6b]">
          Ocupación = horas reservadas / horas disponibles en su horario semanal.
        </p>
        {stats.tutores.length === 0 ? (
          <Vacio>Sin tutores aprobados en la academia.</Vacio>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[640px] border-collapse">
              <Cabecera
                columnas={[
                  { h: "Tutor" },
                  { h: "Horas reservadas", derecha: true },
                  { h: "Horas disponibles", derecha: true },
                  { h: "Ocupación" },
                  { h: "Calificación" },
                ]}
              />
              <tbody className="tabular-nums">
                {stats.tutores.map((t) => (
                  <tr key={t.tutor_id}>
                    <td className={cn(TD_PRIMERA, "font-medium")}>{t.nombre ?? "—"}</td>
                    <td className={cn(TD, "text-right")}>{num(Number(t.horas_reservadas))} h</td>
                    <td className={cn(TD, "text-right")}>{num(Number(t.horas_disponibles))} h</td>
                    <td className={TD}>
                      {t.ocupacion === null ? (
                        "—"
                      ) : (
                        <div className="flex items-center gap-2">
                          <div className="h-2.5 w-20 rounded-full bg-muted">
                            <div
                              className="h-2.5 rounded-full bg-brand"
                              style={{ width: `${Math.min(Number(t.ocupacion), 100)}%` }}
                            />
                          </div>
                          <span>{t.ocupacion}%</span>
                        </div>
                      )}
                    </td>
                    <td className={cn(TD, "pr-0")}>
                      {calificacionTexto(t.calificacion, t.resenas)}
                      {t.resenas > 0 ? (
                        <span className="text-xs text-[#6b6b6b]"> ({t.resenas})</span>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </PanelCard>

      <PanelCard>
        <Titulo>Asistencia en clases asignadas</Titulo>
        {stats.asistencia.length === 0 ? (
          <Vacio>Sin clases asignadas dadas en este período.</Vacio>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[420px] border-collapse">
              <Cabecera
                columnas={[
                  { h: "Alumno" },
                  { h: "Completadas", derecha: true },
                  { h: "Ausencias", derecha: true },
                ]}
              />
              <tbody className="tabular-nums">
                {stats.asistencia.map((x) => (
                  <tr key={x.student_id}>
                    <td className={cn(TD_PRIMERA, "font-medium")}>{x.nombre ?? "—"}</td>
                    <td className={cn(TD, "text-right")}>{x.completadas}</td>
                    <td className={cn(TD, "pr-0 text-right")}>{x.ausencias}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </PanelCard>
    </>
  );
}
