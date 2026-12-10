import { requireAcademiaPropia } from "@/lib/auth/academia";
import { createClient } from "@/lib/supabase/server";
import { enlaceAcademia } from "@/components/academia/enlaces";
import { AcademiaShell } from "@/components/layout/academia-shell";
import type { Database } from "@/lib/database.types";
import { OfertaForm } from "../oferta-form";

export const metadata = { title: "Nueva oferta · Enséñame Ya" };

type Tutor = Database["public"]["Functions"]["academia_tutores"]["Returns"][number];

/*
 * /academia/ofertas/nueva (L2 · §5 «Ofertas», RA-05/22/23)
 *
 * Calca `tutor/products/new/page.tsx`: shell con «Volver» y el formulario.
 * Tutores: `academia_tutores()` filtrado a `estado = 'activo'` (approved +
 * academy_id), que es lo mismo que exige `academia_guardar_oferta`.
 * Regla de oro 10: si una de las dos listas falla, se lanza; un desplegable
 * vacío diría «no tienes tutores», que sería mentira.
 */
export default async function AcademiaNuevaOfertaPage({
  searchParams,
}: {
  searchParams: Promise<{ a?: string }>;
}) {
  const { a } = await searchParams;
  const { user, academia, academyId, verComoId } = await requireAcademiaPropia(a);
  const supabase = await createClient();

  const [lista, cats] = await Promise.all([
    supabase.rpc("academia_tutores", { p_academy: academyId }),
    supabase.from("categories").select("id, name").eq("is_active", true).order("sort_order"),
  ]);
  if (lista.error) throw lista.error;
  if (cats.error) throw cats.error;

  const tutores = ((lista.data ?? []) as Tutor[])
    .filter((t) => t.estado === "activo" && t.profile_id)
    .map((t) => ({ id: t.profile_id, nombre: t.full_name?.trim() || t.email || "Tutor" }));

  return (
    <AcademiaShell
      verComoId={verComoId}
      title="Nueva oferta"
      description="Elige el tutor, describe la mentoría y define cómo se reserva."
      back={{ href: enlaceAcademia("/academia/ofertas", verComoId), label: "Volver a ofertas" }}
    >
      <OfertaForm
        academyId={academyId}
        verComoId={verComoId}
        userId={user.id}
        tutores={tutores}
        categories={cats.data ?? []}
        permitePublicas={Boolean(academia.allow_public_offers)}
        conComision={academia.commission_pct !== null}
      />
    </AcademiaShell>
  );
}
