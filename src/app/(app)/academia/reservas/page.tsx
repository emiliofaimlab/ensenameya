import Link from "next/link";
import { EyeIcon } from "lucide-react";

import { requireAcademiaPropia } from "@/lib/auth/academia";
import { getFormatoHora, getUserTimezone } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";
import { formatMoney } from "@/lib/catalog/format";
import { formatSessionTime } from "@/lib/booking";
import { enlaceAcademia } from "@/components/academia/enlaces";
import { AcademiaShell } from "@/components/layout/academia-shell";
import {
  PanelCard,
  PanelIconButton,
  StatusPill,
} from "@/components/layout/panel-shell";
import { PanelFiltro } from "@/components/layout/panel-filtro";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import type { Database } from "@/lib/database.types";
import { ASIGNADA, REASIGNADA, SIN_TUTOR, estadoDeReserva } from "./estados";

export const metadata = { title: "Reservas · Enséñame Ya" };

/*
 * ═══════════════════════════════════════════════════════════════════════════
 *  /academia/reservas (A3 · REQUERIMIENTOS §5 «Reservas», RA-15…RA-18)
 *
 *  Copia `tutor/reservas/page.tsx`: chips de `PanelFiltro` por estado (en el
 *  cliente, con contador), una tarjeta con filas de una línea y la rejilla fija
 *  `estado · ojo` a la derecha.
 *
 *  Tutor, oferta y fechas NO son chips: van a `academia_reservas(p_academy,
 *  p_filtros)` (versión viva: 20261209170500) por un `<form method="get">`, como los filtros
 *  de `/admin/academias`. El `?a=` de «Ver como» viaja en un campo oculto.
 *
 *  Las «Sin tutor» (RA-17) salen primero —las ordena la RPC— y con su píldora
 *  ámbar en el sitio del estado: es lo único que espera a la academia.
 * ═══════════════════════════════════════════════════════════════════════════
 */

type Reserva = Database["public"]["Functions"]["academia_reservas"]["Returns"][number];
type Oferta = Database["public"]["Functions"]["academia_ofertas"]["Returns"][number];
type Tutor = Database["public"]["Functions"]["academia_tutores"]["Returns"][number];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FECHA = /^\d{4}-\d{2}-\d{2}$/;

const esProxima = (b: Reserva) =>
  (b.status === "confirmed" || b.status === "in_progress") && Boolean(b.proxima_sesion);

const FILTROS: { id: string; label: string; match: (b: Reserva) => boolean; siHay?: boolean }[] = [
  { id: "todas", label: "Todas", match: () => true },
  { id: "sin-tutor", label: "Sin tutor", match: (b) => b.needs_reassignment, siHay: true },
  { id: "por-aceptar", label: "Por aceptar", match: (b) => b.status === "pending_acceptance" },
  { id: "proximas", label: "Próximas", match: esProxima },
  { id: "completadas", label: "Completadas", match: (b) => b.status === "completed" },
  {
    id: "canceladas",
    label: "Canceladas",
    match: (b) => b.status === "cancelled" || b.status === "refunded",
  },
];

const filtrosDe = (rows: Reserva[]) =>
  FILTROS.filter((x) => rows.some(x.match))
    .map((x) => x.id)
    .join(" ");

/** Mismo control que `admin/payments/filters.tsx`. */
const SELECT = "h-9 rounded-md border bg-transparent px-3 text-sm";

export default async function AcademiaReservasPage({
  searchParams,
}: {
  searchParams: Promise<{
    a?: string;
    f?: string;
    tutor?: string;
    oferta?: string;
    desde?: string;
    hasta?: string;
  }>;
}) {
  const sp = await searchParams;
  const { academyId, verComoId } = await requireAcademiaPropia(sp.a);
  const supabase = await createClient();

  // Solo lo que tiene forma válida llega a la RPC: un `?tutor=x` a mano
  // tumbaría el cast a uuid y la pantalla entera con él.
  const filtro = {
    tutor: sp.tutor && UUID.test(sp.tutor) ? sp.tutor : "",
    oferta: sp.oferta && UUID.test(sp.oferta) ? sp.oferta : "",
    desde: sp.desde && FECHA.test(sp.desde) ? sp.desde : "",
    hasta: sp.hasta && FECHA.test(sp.hasta) ? sp.hasta : "",
  };
  const p_filtros = Object.fromEntries(Object.entries(filtro).filter(([, v]) => v));

  const [res, ofertasRes, tutoresRes, tz, formato] = await Promise.all([
    supabase.rpc("academia_reservas", { p_academy: academyId, p_filtros }),
    supabase.rpc("academia_ofertas", { p_academy: academyId }),
    supabase.rpc("academia_tutores", { p_academy: academyId }),
    getUserTimezone(),
    getFormatoHora(),
  ]);
  // Regla de oro 10: con error, «todavía no hay reservas» sería mentira.
  const error = res.error;
  if (error) console.error("[academia/reservas] academia_reservas:", error.code, error.message);
  // Los desplegables no tumban la pantalla, pero tampoco se callan.
  if (ofertasRes.error)
    console.error("[academia/reservas] academia_ofertas:", ofertasRes.error.code, ofertasRes.error.message);
  if (tutoresRes.error)
    console.error("[academia/reservas] academia_tutores:", tutoresRes.error.code, tutoresRes.error.message);

  const reservas = (res.data ?? []) as Reserva[];
  const ofertas = (ofertasRes.data ?? []) as Oferta[];
  const tutores = ((tutoresRes.data ?? []) as Tutor[]).filter((t) => t.profile_id);
  const conFiltro = Object.keys(p_filtros).length > 0;

  const enlace = (ruta: string) => enlaceAcademia(ruta, verComoId);

  return (
    <AcademiaShell
      verComoId={verComoId}
      title="Reservas"
      description="Todas las reservas de las mentorías de tu academia, en tu zona horaria."
    >
      <PanelCard>
        {/* Clases de `admin/payments/filters.tsx` (Label + select h-9). Aquí es
            un `<form method="get">` y no `AdminFilters`: su «Limpiar» va a
            `basePath` a secas y perdería el `?a=` de «Ver como». */}
        <form method="get" className="flex flex-wrap items-end gap-3">
          {verComoId ? <input type="hidden" name="a" value={verComoId} /> : null}
          {sp.f ? <input type="hidden" name="f" value={sp.f} /> : null}
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="f-tutor">Tutor</Label>
            <select id="f-tutor" name="tutor" defaultValue={filtro.tutor} className={SELECT}>
              <option value="">Todos</option>
              {tutores.map((t) => (
                <option key={t.profile_id} value={t.profile_id}>
                  {t.full_name?.trim() || t.email || "Tutor"}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="f-oferta">Oferta</Label>
            <select id="f-oferta" name="oferta" defaultValue={filtro.oferta} className={SELECT}>
              <option value="">Todas</option>
              {ofertas.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.title}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="f-desde">Desde</Label>
            <input id="f-desde" type="date" name="desde" defaultValue={filtro.desde} className={SELECT} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="f-hasta">Hasta</Label>
            <input id="f-hasta" type="date" name="hasta" defaultValue={filtro.hasta} className={SELECT} />
          </div>
          <Button type="submit" size="sm">
            Filtrar
          </Button>
          {conFiltro ? (
            <Button asChild variant="outline" size="sm">
              <Link href={enlace("/academia/reservas")}>Limpiar</Link>
            </Button>
          ) : null}
        </form>
      </PanelCard>

      {/* ⚠️ `base` sin query: `PanelFiltro` reconstruye la URL conservando el
          resto (`?a=`, `?tutor=`…), así que pulsar un chip no pierde filtros. */}
      <PanelFiltro
        base="/academia/reservas"
        sufijo={{ uno: "reserva", varios: "reservas" }}
        chips={FILTROS.map((x) => {
          const total = reservas.filter(x.match).length;
          return {
            id: x.id,
            label: x.label,
            total,
            naranja: x.id === "sin-tutor",
            oculto: x.siHay ? total === 0 : false,
          };
        })}
      >
        {error ? (
          <PanelCard className="border-[#f0bfbf] bg-[#fdf5f5]">
            <p className="text-[13px] text-[#bf3333]">
              No pudimos cargar las reservas. Recarga la página; si vuelve a
              fallar, escríbenos a soporte.
            </p>
          </PanelCard>
        ) : null}

        {!error && reservas.length === 0 ? (
          <PanelCard>
            <p className="text-[13px] text-[#6b6b6b]">
              {conFiltro
                ? "No hay reservas con estos filtros."
                : "Todavía no hay reservas. Cuando un alumno reserve una mentoría de tu academia, aparecerá aquí."}
            </p>
          </PanelCard>
        ) : null}

        {!error && reservas.length > 0 ? (
          <>
            <PanelCard
              data-f={FILTROS.filter((x) => !reservas.some(x.match))
                .map((x) => x.id)
                .join(" ")}
            >
              <p className="text-[13px] text-[#6b6b6b]">No hay reservas en este filtro.</p>
            </PanelCard>

            <PanelCard data-f={filtrosDe(reservas)}>
              <ul className="divide-y divide-[#e0e0e0]">
                {reservas.map((b) => {
                  const cuando = b.proxima_sesion ?? b.ultima_sesion;
                  return (
                    <li
                      key={b.id}
                      data-f={filtrosDe([b])}
                      className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 py-3"
                    >
                      <div className="min-w-[180px] flex-1">
                        <div className="flex min-w-0 items-center gap-2">
                          <p className="truncate text-[13px] font-semibold text-[#19191f]">
                            {b.product_title ?? "Mentoría"}
                          </p>
                          {/* RA-15 · la academia le cambió el tutor (`reassigned_from`). */}
                          {b.reassigned_from ? (
                            <StatusPill tone="gray" className="whitespace-nowrap">
                              {REASIGNADA}
                            </StatusPill>
                          ) : null}
                          {/* L3 · RA-24 · la puso la academia (`mandatory`). */}
                          {b.mandatory ? (
                            <StatusPill tone="gray" className="whitespace-nowrap">
                              {ASIGNADA}
                            </StatusPill>
                          ) : null}
                        </div>
                        <p className="truncate text-[12px] text-[#404040]">
                          <span className="font-medium text-brand-foreground">
                            {b.student_name?.trim() || "Alumno"}
                          </span>
                          {" · con "}
                          {b.needs_reassignment ? "sin tutor" : b.tutor_name?.trim() || "Tutor"}
                          {" · "}
                          <span className="first-letter:uppercase">
                            {cuando ? formatSessionTime(cuando, tz, formato) : "Por agendar"}
                          </span>
                          {" · "}
                          {Number(b.total_amount) > 0
                            ? formatMoney(Number(b.total_amount), b.currency)
                            : "Gratis"}
                        </p>
                      </div>

                      {/* Rejilla fija `estado · ojo`, como Tutores. */}
                      <div className="ml-auto grid shrink-0 grid-cols-[160px_36px] items-center justify-items-end gap-2">
                        {b.needs_reassignment ? (
                          <StatusPill tone="amber" className="whitespace-nowrap">
                            {SIN_TUTOR}
                          </StatusPill>
                        ) : (
                          <StatusPill
                            tone={estadoDeReserva(b).tone}
                            className="whitespace-nowrap"
                          >
                            {estadoDeReserva(b).label}
                          </StatusPill>
                        )}
                        <PanelIconButton asChild label="Ver reserva">
                          <Link href={enlace(`/academia/reservas/${b.id}`)}>
                            <EyeIcon aria-hidden className="size-4" />
                          </Link>
                        </PanelIconButton>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </PanelCard>
          </>
        ) : null}
      </PanelFiltro>
    </AcademiaShell>
  );
}
