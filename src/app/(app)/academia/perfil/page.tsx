import Link from "next/link";

import { requireAcademiaPropia } from "@/lib/auth/academia";
import { storageUrl } from "@/lib/catalog/format";
import { cn } from "@/lib/utils";
import { AcademiaShell } from "@/components/layout/academia-shell";
import {
  PanelCard,
  PanelCardTitle,
  StatusPill,
} from "@/components/layout/panel-shell";
import { Button } from "@/components/ui/button";
import { CAMPOS_PERFIL, type PerfilAcademia } from "./campos";
import { PerfilAcademiaForm } from "./perfil-form";

export const metadata = { title: "Perfil de la academia · Enséñame Ya" };

/*
 * ═══════════════════════════════════════════════════════════════════════════
 *  /academia/perfil (A3 · REQUERIMIENTOS §5 «Perfil», RA-06)
 *
 *  Copia `tutor/verification/page.tsx`: aviso de estado arriba (tarjeta con
 *  píldora), botón «Ver tu página pública ↗» en la cabecera (inactivo y con el
 *  porqué mientras la academia no está activa), y los
 *  campos de perfil con los mismos `Field`/`FIELD_CLASS` del panel del tutor.
 *
 *  Nada se publica al guardar: `academia_proponer_perfil` solo escribe
 *  `pending_changes` y lo aplica EY con `admin_resolver_cambios_academia`.
 *  Valores iniciales = lo publicado con lo pendiente ENCIMA, para que la
 *  academia vea lo que envió y no lo que hay en el sitio.
 * ═══════════════════════════════════════════════════════════════════════════
 */
export default async function AcademiaPerfilPage({
  searchParams,
}: {
  searchParams: Promise<{ a?: string }>;
}) {
  const { a } = await searchParams;
  const { academia, academyId, verComoId } = await requireAcademiaPropia(a);

  // Lo publicado: la base contra la que se calcula qué cambió al guardar.
  const publicado: PerfilAcademia = {
    name: academia.name ?? "",
    tagline: academia.tagline ?? "",
    description: academia.description ?? "",
    logo_path: academia.logo_path ?? "",
    cover_path: academia.cover_path ?? "",
    brand_color: academia.brand_color ?? "",
    website: academia.website ?? "",
    policies_url: academia.policies_url ?? "",
  };

  // `pending_changes` solo trae las claves que se propusieron: una clave
  // ausente sigue valiendo lo publicado (así lo aplica la aprobación).
  const pendiente =
    academia.pending_changes &&
    typeof academia.pending_changes === "object" &&
    !Array.isArray(academia.pending_changes)
      ? (academia.pending_changes as Record<string, unknown>)
      : null;
  const inicial: PerfilAcademia = { ...publicado };
  if (pendiente) {
    for (const k of CAMPOS_PERFIL) {
      if (k in pendiente) {
        const v = pendiente[k];
        inicial[k] = typeof v === "string" ? v : "";
      }
    }
  }

  const enRevision = pendiente !== null;
  const rechazado = !enRevision && Boolean(academia.pending_changes_rejection);
  // Sin el punto final del motivo: la frase ya pone el suyo.
  const motivo = (academia.pending_changes_rejection ?? "").replace(/[.\s]+$/, "");

  const verFicha = (
    <>
      Ver tu página pública <span aria-hidden>↗</span>
    </>
  );

  return (
    <AcademiaShell
      verComoId={verComoId}
      title="Perfil de la academia"
      description="Lo que ven los alumnos en tu página pública. Los cambios se publican cuando Enséñame Ya los apruebe."
      actions={
        // La página pública solo existe si la academia está activa (la RLS
        // pública no ve borradores): enlazarla antes daría un 404. Sin ella,
        // el mismo botón inactivo con el porqué a la vista, como
        // `tutor/verification/page.tsx` (sin `disabled`: apagaría el foco).
        academia.status === "active" ? (
          <Button
            asChild
            variant="outline"
            className="h-[45px] gap-1.5 rounded-[8px] px-4 text-[13.5px] text-[#4d4d4d]"
          >
            <Link
              href={`/academias/${academia.slug}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              {verFicha}
              <span className="sr-only"> (se abre en una pestaña nueva)</span>
            </Link>
          </Button>
        ) : (
          <div className="flex flex-col items-start gap-1 sm:items-end">
            <Button
              type="button"
              variant="outline"
              aria-disabled
              className="h-[45px] cursor-default gap-1.5 rounded-[8px] px-4 text-[13.5px] text-[#6b6b6b] hover:bg-background hover:text-[#6b6b6b]"
            >
              {verFicha}
            </Button>
            <p className="max-w-[260px] text-[12px] text-[#6b6b6b] sm:text-right">
              Se publica cuando Enséñame Ya active tu academia.
            </p>
          </div>
        )
      }
    >
      {/* RA-06 · el mismo aviso que el Resumen: en revisión o rechazado. */}
      {enRevision || rechazado ? (
        <PanelCard
          className={cn(
            "flex flex-wrap items-center justify-between gap-3",
            rechazado && "border-[#f0bfbf]",
          )}
        >
          <div>
            <PanelCardTitle className="text-sm font-semibold">
              {enRevision
                ? "Tu perfil está en revisión"
                : "Tu último cambio de perfil fue rechazado"}
            </PanelCardTitle>
            <p className="mt-0.5 text-[12.5px] text-[#6b6b6b]">
              {enRevision
                ? "Los cambios se publican cuando Enséñame Ya los apruebe. Mientras tanto tu página pública muestra lo anterior."
                : `Motivo: ${motivo}. Corrige lo necesario y vuelve a enviarlo.`}
            </p>
          </div>
          <StatusPill tone={enRevision ? "blue" : "red"}>
            {enRevision ? "En revisión" : "Rechazado"}
          </StatusPill>
        </PanelCard>
      ) : null}

      <PanelCard>
        <PanelCardTitle className="text-base font-semibold">
          Perfil público
        </PanelCardTitle>
        <p className="mt-0.5 text-[12.5px] text-[#6b6b6b]">
          {enRevision
            ? "Ves lo que enviaste a revisión. Si lo cambias y vuelves a enviarlo, reemplaza a lo anterior."
            : "Lo que se publica hoy en tu página."}
        </p>
        <div className="mt-5">
          {/* `key`: tras enviar, `router.refresh()` trae otro `pending_changes`
              y el formulario se vuelve a montar desde él (estado e imágenes
              «iniciales» incluidos), en vez de quedarse con lo de antes. */}
          <PerfilAcademiaForm
            key={JSON.stringify(academia.pending_changes ?? null)}
            academyId={academyId}
            publicado={publicado}
            inicial={inicial}
            logoUrl={storageUrl("avatars", inicial.logo_path)}
            portadaUrl={storageUrl("avatars", inicial.cover_path)}
          />
        </div>
      </PanelCard>

      {/* Reunión 16-dic: Néstor buscó «dónde pongo la cuenta del banco» aquí.
          El formulario vive en Ingresos (es el mismo del tutor); esto lleva.
          Solo para el administrador: quien mira «como» no puede registrarla. */}
      {verComoId ? null : (
        <PanelCard className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <PanelCardTitle className="text-base font-semibold">
              Cuenta de cobro
            </PanelCardTitle>
            <p className="mt-0.5 text-[12.5px] text-[#6b6b6b]">
              La cuenta de la academia (banco o PayPal) donde te pagamos las clases públicas.
            </p>
          </div>
          <Button
            asChild
            variant="outline"
            className="h-[45px] rounded-[8px] px-4 text-[13.5px] text-[#4d4d4d]"
          >
            <Link href="/academia/ingresos#mis-cuentas">Configurar cuenta de cobro</Link>
          </Button>
        </PanelCard>
      )}
    </AcademiaShell>
  );
}
