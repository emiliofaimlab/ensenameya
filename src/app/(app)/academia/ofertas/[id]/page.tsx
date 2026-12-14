import { notFound } from "next/navigation";

import { requireAcademiaPropia } from "@/lib/auth/academia";
import { createClient } from "@/lib/supabase/server";
import { enlaceAcademia } from "@/components/academia/enlaces";
import { AcademiaShell } from "@/components/layout/academia-shell";
import { PanelCard } from "@/components/layout/panel-shell";
import type { Database } from "@/lib/database.types";
import { Button } from "@/components/ui/button";
import { mostrarEnFicha } from "../../acciones-portal";
import { OfertaForm, type OfertaInicial } from "../oferta-form";

/** Título FIJO, sin el nombre de la oferta (como `tutor/products/[id]/edit`). */
export const metadata = { title: "Editar clase · Enséñame Ya" };

type Tutor = Database["public"]["Functions"]["academia_tutores"]["Returns"][number];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/*
 * /academia/ofertas/[id] (L2 · §5 «Ofertas», RA-05/22/23)
 *
 * Calca `tutor/products/[id]/edit/page.tsx`. De quién es la oferta lo decide
 * `academia_oferta()` (20261209170100), con la puerta dentro: 42501 = no es de
 * esta academia → 404. Cualquier otro error se lanza (regla de oro 10).
 * Una oferta archivada no se edita (la RPC lo rechaza): se dice, sin formulario.
 */
export default async function AcademiaEditarOfertaPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ a?: string }>;
}) {
  const [{ id }, { a }] = await Promise.all([params, searchParams]);
  const { user, academia, academyId, verComoId } = await requireAcademiaPropia(a);
  if (!UUID.test(id)) notFound();
  const supabase = await createClient();

  const [oferta, lista, cats, ficha] = await Promise.all([
    supabase.rpc("academia_oferta", { p_academy: academyId, p_product: id }),
    supabase.rpc("academia_tutores", { p_academy: academyId }),
    supabase.from("categories").select("id, name").eq("is_active", true).order("sort_order"),
    // Reunión 11-dic · `academia_oferta` no la trae (jsonb con claves fijas).
    supabase.from("products").select("mostrar_en_ficha").eq("id", id).maybeSingle(),
  ]);
  if (ficha.error) throw ficha.error;
  if (oferta.error) {
    if (oferta.error.code === "42501") notFound();
    throw oferta.error;
  }
  if (lista.error) throw lista.error;
  if (cats.error) throw cats.error;

  const o = oferta.data as Record<string, unknown> | null;
  if (!o) notFound();

  const inicial: OfertaInicial = {
    id: String(o.id),
    tutor_id: (o.tutor_id as string | null) ?? null,
    title: (o.title as string) ?? "",
    description: (o.description as string | null) ?? null,
    outcome: (o.outcome as string | null) ?? null,
    pricing_model: (o.pricing_model as string) ?? "per_session",
    price_amount: Number(o.price_amount ?? 0),
    session_duration_min: (o.session_duration_min as number | null) ?? null,
    package_num_sessions: (o.package_num_sessions as number | null) ?? null,
    start_time_increment_min: (o.start_time_increment_min as number | null) ?? null,
    level: (o.level as string | null) ?? null,
    language: (o.language as string | null) ?? null,
    auto_accept_bookings: o.auto_accept_bookings !== false,
    image_path: (o.image_path as string | null) ?? null,
    visibility: (o.visibility as string) ?? "private",
    assignment_mode: (o.assignment_mode as string) ?? "booking",
    categorias: Array.isArray(o.categorias) ? (o.categorias as string[]) : [],
    reservas_vivas: Number(o.reservas_vivas ?? 0),
  };

  const tutores = ((lista.data ?? []) as Tutor[])
    .filter((t) => t.estado === "activo" && t.profile_id)
    .map((t) => ({ id: t.profile_id, nombre: t.full_name?.trim() || t.email || "Tutor" }));

  const back = { href: enlaceAcademia("/academia/ofertas", verComoId), label: "Volver a clases" };

  if (o.status === "archived") {
    return (
      <AcademiaShell verComoId={verComoId} title="Editar clase" back={back}>
        <PanelCard>
          <p className="text-[13px] text-[#6b6b6b]">
            «{inicial.title}» está archivada y ya no se puede editar. Si quieres
            volver a ofrecerla, crea una clase nueva.
          </p>
        </PanelCard>
      </AcademiaShell>
    );
  }

  return (
    <AcademiaShell
      verComoId={verComoId}
      title="Editar clase"
      description={inicial.title}
      back={back}
    >
      <OfertaForm
        academyId={academyId}
        verComoId={verComoId}
        userId={user.id}
        tutores={tutores}
        categories={cats.data ?? []}
        permitePublicas={Boolean(academia.allow_public_offers)}
        conComision={academia.commission_pct !== null}
        inicial={inicial}
      />

      {/* Reunión 11-dic · una privada puede ENSEÑARSE en la ficha pública
          (sin reservar, con «¿Cómo me uno?»). Apagado por defecto. */}
      {inicial.visibility === "private" ? (
        <PanelCard>
          <form action={mostrarEnFicha} className="flex flex-wrap items-center gap-3">
            <input type="hidden" name="academyId" value={academyId} />
            <input type="hidden" name="productId" value={inicial.id} />
            <label className="flex flex-1 items-start gap-2.5 text-[13px] text-[#404040]">
              <input
                type="checkbox"
                name="mostrar"
                defaultChecked={Boolean(ficha.data?.mostrar_en_ficha)}
                className="mt-0.5 size-4 accent-brand"
              />
              <span>
                <span className="font-semibold text-[#19191f]">Mostrarla en la ficha pública de la academia</span>
                <br />
                Quien no es de tu lista la ve como «exclusiva para alumnos», sin
                poder reservarla, con cómo unirse a tu academia.
              </span>
            </label>
            <Button type="submit" variant="outline" className="h-9">Guardar</Button>
          </form>
        </PanelCard>
      ) : null}
    </AcademiaShell>
  );
}
