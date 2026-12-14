import Link from "next/link";
import { notFound } from "next/navigation";

import { requireRole } from "@/lib/auth/server";
import { storageUrl } from "@/lib/catalog/format";
import { leerAcademias, paisesDeCobro } from "@/lib/admin/academias";
import { AdminShell } from "@/components/layout/admin-shell";
import { createClient } from "@/lib/supabase/server";
import { PanelCard, PanelCardTitle, PanelRow, StatusPill } from "@/components/layout/panel-shell";
import {
  calificacionTexto,
  porMoneda,
  type EstadisticasAcademia,
} from "@/components/estadisticas/estadisticas";
import { ESTADO_ACADEMIA } from "../estado";
import { CambiosPendientes } from "../cambios-pendientes";
import { FormularioAcademia } from "../formulario-academia";
import { AccionesAcademia } from "./acciones-academia";

export const metadata = { title: "Academia · Admin · Enséñame Ya" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A2 · editar, permisos, aprobación pendiente y «Ver como la academia». */
export default async function AdminAcademiaPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  /** `?administrador=fallo`: viene del alta, que creó la academia pero no pudo nombrarlo. */
  searchParams: Promise<{ administrador?: string }>;
}) {
  await requireRole("admin");
  const [{ id }, { administrador: alta }] = await Promise.all([params, searchParams]);
  // L5 · las estadísticas (30 días UTC) en paralelo con la lista: sin ola nueva.
  // Un id que no es uuid no llega a la RPC (22P02 iría a error.tsx, no a 404).
  const supabase = await createClient();
  const [todas, stats, paises, imgs] = await Promise.all([
    leerAcademias(),
    UUID.test(id)
      ? supabase.rpc("academia_estadisticas", { p_academy: id })
      : Promise.resolve(null),
    paisesDeCobro(),
    // Reunión 11-dic · logo y portada vivos (`admin_academias` no los trae; el
    // admin los lee por `academies_select_admin`).
    UUID.test(id)
      ? supabase.from("academies").select("logo_path, cover_path").eq("id", id).maybeSingle()
      : Promise.resolve(null),
  ]);
  if (imgs?.error) throw imgs.error;
  const a = todas.find((x) => x.id === id);
  if (!a || !stats) notFound();
  // Regla de oro 10: un fallo no se pinta como «cero ingresos».
  if (stats.error) throw stats.error;
  const kpis = stats.data as unknown as EstadisticasAcademia;

  const estado = ESTADO_ACADEMIA[a.status] ?? { label: a.status, tone: "neutral" as const };
  const t = (v: string | number | null) => (v === null ? "" : String(v));

  return (
    <AdminShell
      eyebrow={<Link href="/admin/academias" className="hover:underline">Academias</Link>}
      title={a.name}
      description={`${a.tutores} tutores · ${a.alumnos} alumnos · ${a.ofertas} ofertas · ${a.reservas} reservas`}
      actions={
        <div className="flex items-center gap-3">
          <StatusPill tone={estado.tone}>{estado.label}</StatusPill>
          {/* Guarda propia (`requireAcademiaPropia`): enlace interno de (app), regla 13 a salvo. */}
          <Link href={`/academia?a=${a.id}`} className="text-[13px] font-semibold text-brand-foreground hover:underline">
            Ver como la academia
          </Link>
        </div>
      }
    >
      {a.pending_changes ? (
        <PanelCard>
          <PanelCardTitle>Cambios de perfil por aprobar</PanelCardTitle>
          <div className="mt-3">
            <CambiosPendientes academia={a} />
          </div>
        </PanelCard>
      ) : a.pending_changes_rejection ? (
        <PanelCard>
          <p className="text-[13px] text-[#6b6b6b]">Último rechazo: {a.pending_changes_rejection}</p>
        </PanelCard>
      ) : null}

      {alta === "fallo" && !a.owner_id && !a.invited_email ? (
        <PanelCard className="border-[1.5px] border-[#f0bfbf] bg-[#fff8f8]">
          <p className="text-[13px] text-[#404040]">
            La academia se creó, pero no se pudo nombrar a su administrador. Escribe su correo otra vez en «Permisos».
          </p>
        </PanelCard>
      ) : null}

      <PanelCard>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <PanelCardTitle>Últimos 30 días</PanelCardTitle>
          <Link
            href="/admin/academias/estadisticas"
            className="text-[13px] font-semibold text-brand-foreground hover:underline"
          >
            Comparar con las demás academias
          </Link>
        </div>
        <dl className="mt-3 grid gap-x-6 gap-y-2 text-[13px] sm:grid-cols-2">
          <PanelRow label="Ingresos brutos" value={porMoneda(kpis.ingresos, "bruto")} />
          <PanelRow label="Comisión de Enséñame Ya" value={porMoneda(kpis.ingresos, "comision_ey")} />
          <PanelRow label="Neto de la academia" value={porMoneda(kpis.ingresos, "neto")} />
          <PanelRow label="Sesiones completadas" value={kpis.sesiones.completadas} />
          <PanelRow
            label="Alumnos con clases"
            value={`${kpis.alumnos.total} (${kpis.alumnos.de_la_lista} de la lista · ${kpis.alumnos.marketplace} marketplace)`}
          />
          <PanelRow
            label="Calificación media"
            value={calificacionTexto(kpis.calificacion.media, kpis.calificacion.resenas)}
          />
        </dl>
      </PanelCard>

      <PanelCard id="administrador">
        <PanelCardTitle>Permisos</PanelCardTitle>
        <div className="mt-3">
          <AccionesAcademia
            id={a.id}
            status={a.status}
            administrador={a.owner_name ?? a.owner_email}
            invitado={a.invited_email}
          />
        </div>
      </PanelCard>

      <PanelCard>
        <FormularioAcademia
          id={a.id}
          paises={paises}
          imagenes={{
            logoPath: imgs?.data?.logo_path ?? "",
            coverPath: imgs?.data?.cover_path ?? "",
            logoUrl: storageUrl("avatars", imgs?.data?.logo_path ?? null),
            coverUrl: storageUrl("avatars", imgs?.data?.cover_path ?? null),
          }}
          inicial={{
            name: a.name, slug: a.slug, tagline: t(a.tagline), description: t(a.description),
            website: t(a.website), brand_color: t(a.brand_color), policies_url: t(a.policies_url),
            payout_country: t(a.payout_country), allow_public_offers: a.allow_public_offers,
            commission_pct: t(a.commission_pct),
            fixed_fee: a.fixed_fee_amount === null ? "" : String(a.fixed_fee_amount / 100),
            fixed_fee_currency: t(a.fixed_fee_currency) || "USD", fixed_fee_period: t(a.fixed_fee_period),
            included_free_classes: t(a.included_free_classes), agreement_starts_on: t(a.agreement_starts_on),
            agreement_notes: t(a.agreement_notes),
          }}
        />
      </PanelCard>
    </AdminShell>
  );
}
