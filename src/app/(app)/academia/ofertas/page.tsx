import Image from "next/image";
import Link from "next/link";
import { PencilIcon } from "lucide-react";

import { requireAcademiaPropia } from "@/lib/auth/academia";
import { createClient } from "@/lib/supabase/server";
import { initialsFrom, priceLabel, storageUrl } from "@/lib/catalog/format";
import { enlaceAcademia } from "@/components/academia/enlaces";
import { AcademiaShell } from "@/components/layout/academia-shell";
import {
  PanelCard,
  PanelIconButton,
  StatusPill,
} from "@/components/layout/panel-shell";
import { PanelFiltro } from "@/components/layout/panel-filtro";
import { Button } from "@/components/ui/button";
import type { Database } from "@/lib/database.types";
import { AGENDA_OFERTA, ESTADO_OFERTA } from "./estados";
import { OfertaEstado } from "./oferta-estado";

export const metadata = { title: "Ofertas · Enséñame Ya" };

/*
 * ═══════════════════════════════════════════════════════════════════════════
 *  /academia/ofertas (L2 · REQUERIMIENTOS §5 «Ofertas», RA-05, RA-22, RA-23)
 *
 *  Copia `tutor/products/page.tsx` (PLAN-CIERRE-ACADEMIAS §0.2: no hay Figma
 *  de academias): cabecera con el recuento, chips de `PanelFiltro`, una tarjeta
 *  por oferta con miniatura, línea de precio y línea de chips, y a la derecha
 *  editar + «···».
 *
 *  Datos: `academia_ofertas()` (20261209170500, con `image_path` y
 *  `auto_accept_bookings`), que ya filtra las clases
 *  grupales nacidas (`group_template_id is null`). A diferencia del tutor, las
 *  archivadas SÍ salen, con su chip: la academia responde de su catálogo y una
 *  oferta archivada con reservas sigue siendo historia suya.
 * ═══════════════════════════════════════════════════════════════════════════
 */

type Oferta = Database["public"]["Functions"]["academia_ofertas"]["Returns"][number];

const FILTROS: {
  id: string;
  label: string;
  vacio: string;
  match: (o: Oferta) => boolean;
  siHay?: boolean;
}[] = [
  { id: "todas", label: "Todas", vacio: "todavía", match: () => true },
  { id: "activas", label: "Activas", vacio: "activas", match: (o) => o.status === "active" },
  { id: "pausadas", label: "Pausadas", vacio: "pausadas", match: (o) => o.status === "paused" },
  { id: "borradores", label: "Borradores", vacio: "en borrador", match: (o) => o.status === "draft" },
  {
    id: "archivadas",
    label: "Archivadas",
    vacio: "archivadas",
    match: (o) => o.status === "archived",
    siHay: true,
  },
];

const filtrosDe = (o: Oferta) =>
  FILTROS.filter((x) => x.match(o))
    .map((x) => x.id)
    .join(" ");

function subtitulo(total: number, activas: number): string {
  const cuenta = `${total} ${total === 1 ? "oferta" : "ofertas"}`;
  if (activas === 0) return `${cuenta} · ninguna se ofrece ahora mismo`;
  return `${cuenta} · ${activas} se ${activas === 1 ? "ofrece" : "ofrecen"} ahora mismo`;
}

export default async function AcademiaOfertasPage({
  searchParams,
}: {
  searchParams: Promise<{ a?: string }>;
}) {
  const { a } = await searchParams;
  const { academia, academyId, verComoId } = await requireAcademiaPropia(a);
  const supabase = await createClient();

  const { data, error } = await supabase.rpc("academia_ofertas", { p_academy: academyId });
  // Regla de oro 10: con error, «todavía no tienes ofertas» sería mentira.
  if (error) console.error("[academia/ofertas] academia_ofertas:", error.code, error.message);
  const ofertas = (data ?? []) as Oferta[];
  const activas = ofertas.filter((o) => o.status === "active").length;

  const enlace = (ruta: string) => enlaceAcademia(ruta, verComoId);

  return (
    <AcademiaShell
      verComoId={verComoId}
      title="Ofertas"
      description={
        ofertas.length
          ? subtitulo(ofertas.length, activas)
          : "Crea las mentorías que dan tus tutores."
      }
      actions={
        <Button asChild className="h-[45px] rounded-[8px] px-5 font-semibold">
          <Link href={enlace("/academia/ofertas/nueva")}>Crear oferta</Link>
        </Button>
      }
    >
      {/* RA-22 dicho una vez arriba y no en cada fila: es de la academia. */}
      {academia.commission_pct === null ? (
        <PanelCard className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm font-semibold text-[#19191f]">
              Por ahora solo ofertas gratuitas
            </p>
            <p className="mt-0.5 text-[12.5px] text-[#6b6b6b]">
              Tu academia todavía no tiene comisión acordada con Enséñame Ya.
              Cuando la tenga, podrás poner precio a tus ofertas.
            </p>
          </div>
          <StatusPill tone="blue">Sin comisión</StatusPill>
        </PanelCard>
      ) : null}

      {/* ⚠️ `base` sin el `?a=` de «Ver como»: ver `academia/tutores/page.tsx`. */}
      <PanelFiltro
        base="/academia/ofertas"
        etiqueta="Filtrar ofertas"
        sufijo={{ uno: "oferta", varios: "ofertas" }}
        chips={FILTROS.map((x) => {
          const total = ofertas.filter(x.match).length;
          return {
            id: x.id,
            label: x.label,
            total,
            oculto: x.siHay ? total === 0 : false,
          };
        })}
      >
        {error ? (
          <PanelCard className="border-[#f0bfbf] bg-[#fdf5f5]">
            <p className="text-[13px] text-[#bf3333]">
              No pudimos cargar tus ofertas. Recarga la página; si vuelve a
              fallar, escríbenos a soporte.
            </p>
          </PanelCard>
        ) : null}

        {!error && ofertas.length === 0 ? (
          <PanelCard>
            <p className="text-[13px] text-[#6b6b6b]">
              Aún no tienes ofertas. Crea la primera y asígnasela a uno de tus
              tutores activos.
            </p>
            <Button asChild className="mt-4 h-10 rounded-[8px] font-semibold">
              <Link href={enlace("/academia/ofertas/nueva")}>Crear mi primera oferta</Link>
            </Button>
          </PanelCard>
        ) : null}

        {!error && ofertas.length > 0
          ? FILTROS.filter((x) => !ofertas.some(x.match)).map((x) => (
              <PanelCard key={x.id} data-f={x.id}>
                <p className="text-[13px] text-[#6b6b6b]">No tienes ofertas {x.vacio}.</p>
              </PanelCard>
            ))
          : null}

        {ofertas.length > 0 ? (
          <ul className="flex flex-col gap-4">
            {ofertas.map((o) => {
              const pill = ESTADO_OFERTA[o.status] ?? { label: o.status, tone: "neutral" as const };
              const editable = o.status !== "archived";
              const thumb = storageUrl("product-images", o.image_path);
              const grupal = o.pricing_model === "group";
              return (
                <li key={o.id} data-f={filtrosDe(o)}>
                  <PanelCard>
                    <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
                      <div className="flex min-w-[200px] flex-1 items-start gap-3.5">
                        {/* Miniatura 56×56 r12, como /tutor/products; iniciales si no hay. */}
                        <span className="grid size-14 shrink-0 place-items-center overflow-hidden rounded-[12px] bg-brand-muted font-semibold text-brand">
                          {thumb ? (
                            <Image
                              src={thumb}
                              alt=""
                              width={56}
                              height={56}
                              className="size-14 object-cover"
                              unoptimized
                            />
                          ) : (
                            initialsFrom(o.title)
                          )}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[14.5px] font-semibold text-[#19191f]">
                            {o.title}
                          </p>
                          <p className="mt-0.5 truncate text-[12.5px] text-[#595959]">
                            Con {o.tutor_name?.trim() || "un tutor que ya no está"}
                            {` · ${o.reservas} ${Number(o.reservas) === 1 ? "reserva" : "reservas"}`}
                          </p>
                          <p className="mt-0.5 text-xs text-[#6b6b6b]">
                            {Number(o.price_amount) === 0
                              ? "Gratis"
                              : priceLabel({
                                  pricingModel: o.pricing_model,
                                  priceAmount: o.price_amount,
                                  currency: o.currency,
                                  packageNumSessions: o.package_num_sessions,
                                })}
                            {o.session_duration_min ? ` · ${o.session_duration_min} min` : ""}
                          </p>

                          {/* Aceptación y estado en el orden de /tutor/products; detrás, los
                            ajustes RA-23 de la academia. */}
                          <div className="mt-2 flex flex-wrap items-center gap-2">
                            <StatusPill tone="gray">
                              {grupal
                                ? "Clase grupal"
                                : o.auto_accept_bookings
                                  ? "Automática"
                                  : "Aceptación manual"}
                            </StatusPill>
                            <StatusPill tone={pill.tone}>{pill.label}</StatusPill>
                            <StatusPill tone="gray">
                              {o.visibility === "public" ? "Pública" : "Solo tus alumnos"}
                            </StatusPill>
                            <StatusPill tone="gray">
                              {AGENDA_OFERTA[o.assignment_mode] ?? o.assignment_mode}
                            </StatusPill>
                          </div>
                        </div>
                      </div>

                      <div className="ml-auto flex shrink-0 items-center gap-2">
                        {editable ? (
                          <PanelIconButton asChild label={`Editar oferta: ${o.title}`}>
                            <Link href={enlace(`/academia/ofertas/${o.id}`)}>
                              <PencilIcon aria-hidden className="size-4" />
                            </Link>
                          </PanelIconButton>
                        ) : null}
                        <OfertaEstado
                          academyId={academyId}
                          productId={o.id}
                          title={o.title}
                          status={o.status}
                        />
                      </div>
                    </div>
                  </PanelCard>
                </li>
              );
            })}
          </ul>
        ) : null}
      </PanelFiltro>
    </AcademiaShell>
  );
}
