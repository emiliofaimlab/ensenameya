import { notFound, redirect } from "next/navigation";

import { requireTutorProfile } from "@/lib/auth/tutor";
import { miAcademiaDeTutor } from "@/lib/tutor/mi-academia";
import { createClient } from "@/lib/supabase/server";
import { parseRequirements } from "@/lib/product-requirements";
import { TutorShell } from "@/components/layout/tutor-shell";
import { PanelCard, StatusPill } from "@/components/layout/panel-shell";
import { ProductForm } from "../../product-form";

export const metadata = { title: "Editar mentoría · Enséñame Ya" };

/** US-401 — edición de mentoría. RLS limita a los productos del propio tutor. */
export default async function EditProductPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  // L3 · el tutor de academia no edita mentorías: las de su academia las edita
  // ella desde el portal (REQUERIMIENTOS §5). En paralelo con la guarda y
  // LANZA si falla (regla 10). `redirect` dentro de `(app)`: regla 13 a salvo.
  const [{ userId, approvalStatus }, academia] = await Promise.all([
    requireTutorProfile(),
    miAcademiaDeTutor(),
  ]);
  if (academia) redirect("/tutor");

  const supabase = await createClient();
  const [
    { data: product },
    { data: categories },
    { data: materials },
    { data: rules },
    { data: ruleLinks },
    { data: perfil },
  ] = await Promise.all([
      supabase
        .from("products")
        .select(
          "id, title, description, outcome, pricing_model, price_amount, session_duration_min, start_time_increment_min, package_num_sessions, image_path, faqs, requirements, level, language, auto_accept_bookings, capacity, min_seats, academy_id, academia:academies!products_academy_id_fkey(name), product_categories(category_id)",
        )
        .eq("id", id)
        .eq("tutor_id", userId)
        // RG-01 (24-oct) · una clase grupal NACIDA no se edita aquí: copió la
        // plantilla al nacer y lo vendido no cambia por debajo (B6). Se
        // gestiona en `/tutor/clases-grupales/<id>`.
        .is("group_template_id", null)
        .maybeSingle(),
      supabase
        .from("categories")
        .select("id, name")
        .eq("is_active", true)
        .order("sort_order"),
      // Materiales de ESTA oferta (R24-16). `storage_path` va en el select
      // porque quitar un material tiene que borrar TAMBIÉN el objeto del
      // bucket: sin la ruta, la fila desaparecía y el archivo se quedaba
      // ocupando cuota en un bucket privado para siempre.
      supabase
        .from("tutor_materials")
        .select("id, file_name, size_bytes, storage_path")
        .eq("product_id", id)
        .order("created_at"),
      // N-04 · franjas del tutor + las que YA usa esta mentoría. Son dos
      // consultas y no un embed sobre `products` a propósito: `products` es el
      // select del que cuelga toda la pantalla y no conviene arrastrarlo a una
      // relación nueva. Si la segunda falla, el formulario abre en «toda mi
      // disponibilidad» — que es exactamente lo que significa no tener filas.
      supabase
        .from("availability_rules")
        .select("id, weekday, start_time, end_time, is_active")
        .eq("tutor_id", userId)
        .order("weekday")
        .order("start_time"),
      supabase
        .from("product_availability_rules")
        .select("rule_id")
        .eq("product_id", id),
      // G1 · RG-18: con el interruptor, el asistente enseña el paso «Tipo»
      // (bloqueado al editar: el tipo no cambia, pero se ve qué es).
      supabase
        .from("tutor_profiles")
        .select("group_classes_enabled")
        .eq("profile_id", userId)
        .maybeSingle(),
    ]);

  if (!product) notFound();

  // L1 · RA-05 · una oferta de academia la escribe la academia, no el tutor:
  // la RLS niega el UPDATE con 0 filas, así que el formulario «guardaría» en
  // falso. Se dice quién la gestiona en vez de abrirlo.
  if (product.academy_id) {
    return (
      <TutorShell
        userId={userId}
        title="Editar mentoría"
        description={product.title}
        back={{ href: "/tutor/products", label: "Volver a mis mentorías" }}
      >
        <PanelCard className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm font-semibold text-[#19191f]">
              Gestionada por {product.academia?.name ?? "tu academia"}
            </p>
            <p className="mt-0.5 text-[12.5px] text-[#6b6b6b]">
              El precio, el contenido y el estado de esta mentoría los decide tu
              academia. Si hay que cambiar algo, pídeselo a ella.
            </p>
          </div>
          <StatusPill tone="blue">De tu academia</StatusPill>
        </PanelCard>
      </TutorShell>
    );
  }

  return (
    <TutorShell
      userId={userId}
      title="Editar mentoría"
      description="Ajusta el resultado, el precio o el formato."
      back={{ href: "/tutor/products", label: "Volver a mis mentorías" }}
    >
      <ProductForm
        userId={userId}
        categories={categories ?? []}
        availabilityRules={rules ?? []}
        materials={materials ?? []}
        isApproved={approvalStatus === "approved"}
        groupClassesEnabled={perfil?.group_classes_enabled ?? false}
        product={{
          id: product.id,
          title: product.title,
          description: product.description ?? "",
          outcome: product.outcome ?? "",
          pricingModel: product.pricing_model,
          priceAmount: product.price_amount,
          sessionDurationMin: product.session_duration_min,
          startTimeIncrementMin: product.start_time_increment_min,
          packageNumSessions: product.package_num_sessions,
          capacity: product.capacity,
          minSeats: product.min_seats,
          level: product.level,
          language: product.language,
          categoryIds: (product.product_categories ?? []).map(
            (pc) => pc.category_id,
          ),
          imagePath: product.image_path,
          availabilityRuleIds: (ruleLinks ?? []).map((l) => l.rule_id),
          // M-02 · la columna es `not null`, así que esto no puede ser nulo; el
          // `??` es para el día que alguien quite el campo del `select` de
          // arriba y no para un dato ausente de verdad.
          autoAccept: product.auto_accept_bookings ?? true,
          // jsonb → lista de textos, con el MISMO parseo que usan la ficha
          // pública y la reserva: lo que el tutor ve al reabrir el formulario
          // es exactamente lo que se publica.
          requirements: parseRequirements(product.requirements),
          // jsonb → lista tipada; se ignora lo que no tenga forma {q,a}.
          faqs: Array.isArray(product.faqs)
            ? (product.faqs as { q?: unknown; a?: unknown }[])
                .filter((f) => typeof f?.q === "string" && typeof f?.a === "string")
                .map((f) => ({ q: f.q as string, a: f.a as string }))
            : [],
        }}
      />
    </TutorShell>
  );
}
