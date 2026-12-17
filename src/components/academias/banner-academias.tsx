import Link from "next/link";
import { ArrowRightIcon, BuildingIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Container } from "@/components/layout/container";

/**
 * Banner B2B hacia `/para-academias`. `origen` viaja en la URL y acaba escrito
 * en la solicitud («Llegó desde: …»), que es como se sabe qué colocación
 * convierte sin montar analítica nueva. Una banda fina, no un hero: en estas
 * páginas el público principal es otro (alumnos, tutores) y no se le quita el
 * protagonismo a su CTA.
 */
export function BannerAcademias({
  origen,
  className,
}: {
  origen: "home" | "academias" | "ensena";
  className?: string;
}) {
  return (
    <Container className={className}>
      <div className="flex flex-col items-start gap-4 rounded-[16px] border border-brand/20 bg-brand-muted p-6 sm:flex-row sm:items-center sm:gap-6 sm:p-7">
        <span className="grid size-12 shrink-0 place-items-center rounded-full bg-card text-brand-foreground">
          <BuildingIcon aria-hidden className="size-6" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-[18px] font-semibold text-balance sm:text-xl">
            ¿Diriges una academia?
          </h2>
          <p className="mt-1 text-[14.5px] text-pretty text-[#525252]">
            Lleva tus clases a Enséñame Ya con tu marca: agenda, videollamada,
            cobros internacionales y pagos resueltos.
          </p>
        </div>
        <Button
          asChild
          className="h-11 w-full shrink-0 bg-brand px-5 font-semibold hover:bg-brand-foreground sm:w-auto"
        >
          <Link href={`/para-academias?origen=${origen}`}>
            Conoce el programa
            <ArrowRightIcon aria-hidden className="size-4" />
          </Link>
        </Button>
      </div>
    </Container>
  );
}
