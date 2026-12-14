import { LockIcon } from "lucide-react";

import { cn } from "@/lib/utils";
import { ProductCard } from "@/components/catalog/product-card";
import type { ProductCardData } from "@/lib/catalog/queries";

/**
 * Reunión 11-dic · las mentorías PRIVADAS de las academias de quien mira, en
 * el buscador, el listado y la ficha del tutor. Aparte de las públicas y con
 * candado, como en la ficha de la academia: no se mezclan en la paginación ni
 * en el panel de reserva (la tarjeta lleva a la mentoría, que sí reserva).
 */
export function PrivadasDeTuAcademia({
  ofertas,
  className,
  gridClassName = "grid gap-5 sm:grid-cols-2 xl:grid-cols-3",
  compact,
}: {
  ofertas: ProductCardData[];
  className?: string;
  gridClassName?: string;
  compact?: boolean;
}) {
  if (ofertas.length === 0) return null;
  return (
    <section className={cn("rounded-[14px] border border-[#e6e6e6] bg-[#fafafa] p-4 sm:p-5", className)}>
      <h2 className="inline-flex items-center gap-2 text-[18px] font-bold text-[#212121]">
        <LockIcon className="size-4 text-brand" aria-hidden />
        Solo para alumnos de tu academia
      </h2>
      <p className="mt-0.5 text-[13px] text-[#666666]">Las ves porque estás en la lista de su academia.</p>
      <div className={cn("mt-4", gridClassName)}>
        {ofertas.map((p) => (
          <ProductCard key={p.id} product={p} compact={compact} action="ver" />
        ))}
      </div>
    </section>
  );
}
