import Link from "next/link";
import { BuildingIcon, LockIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Container } from "@/components/layout/container";

/**
 * L4 · RA-07 · «Esta clase es solo para alumnos de {academia}».
 *
 * Lo que ve en `/mentorias/<slug>` quien NO puede ver una oferta PRIVADA viva
 * de una academia activa. `acceso_a_la_oferta` solo devuelve el nombre y el
 * slug de la academia —ni título, ni tutor, ni precio—, así que esto no puede
 * enseñar nada más aunque quisiera. Cualquier otro caso que no se ve es 404.
 *
 * La maqueta es la del 404 (`src/app/not-found.tsx`): banda gris, bloque
 * centrado y dos salidas. Mismo callejón, misma salida.
 *
 * Sin enlace a «Iniciar sesión»: es una ruta con guarda fuera de `(app)` y
 * escribirla a mano es la regla de oro 13. La frase dice qué hacer; el botón
 * de la cabecera ya lleva a entrar.
 */
export function AvisoSoloAlumnos({
  academia,
  conSesion,
}: {
  academia: { name: string; slug: string };
  conSesion: boolean;
}) {
  return (
    <section className="flex min-h-[60vh] flex-1 flex-col items-center justify-center bg-muted py-12 text-center md:py-20 lg:py-24">
      <Container className="flex max-w-[648px] flex-col items-center">
        <span
          aria-hidden
          className="grid size-14 place-items-center rounded-full bg-card text-brand shadow-[0_8px_22px_rgb(0_0_0/0.06)]"
        >
          <LockIcon className="size-6" />
        </span>

        <h1 className="mt-5 text-[22px] leading-[33px] font-bold text-balance md:text-[26px] md:leading-[39px]">
          Esta clase es solo para alumnos de {academia.name}
        </h1>

        <p className="mt-4 text-[14px] leading-[21px] text-muted-foreground md:mt-5">
          {conSesion
            ? `Tu cuenta no está en la lista de alumnos de ${academia.name}. Si te invitaron, entra con el mismo correo al que te llegó la invitación.`
            : `Si eres alumno de ${academia.name}, inicia sesión con el correo al que te llegó la invitación para verla y reservarla.`}
        </p>

        <div className="mt-7 flex w-full flex-col gap-4 md:mt-8 md:w-auto md:flex-row md:gap-3">
          <Button asChild className="h-[45px] w-full px-6 md:w-auto">
            <Link href={`/academias/${academia.slug}`}>
              <BuildingIcon aria-hidden />
              Ver {academia.name}
            </Link>
          </Button>
          <Button
            variant="outline"
            asChild
            className="h-[45px] w-full px-6 md:w-auto"
          >
            <Link href="/mentorias">Explorar mentorías</Link>
          </Button>
        </div>
      </Container>
    </section>
  );
}

/**
 * L4 · por qué una oferta de academia que SÍ se ve no se puede reservar. Los
 * motivos son los de `acceso_a_la_oferta` (`20261209190000`), que replica las
 * reglas de `create_booking_line`: esa sigue siendo la barrera, esto solo
 * evita enseñar un calendario que acabaría en error al pagar.
 */
export function motivoNoReservable(
  motivo: string | null,
  academia: string,
): string {
  switch (motivo) {
    case "academia_no_disponible":
      return `${academia} no está recibiendo reservas por ahora.`;
    case "solo_alumnos":
      return `Esta clase es solo para alumnos de ${academia}.`;
    case "la_asigna_la_academia":
      return `Esta clase la agenda ${academia}: no se reserva desde aquí.`;
    case "sin_acuerdo":
      return "Esta clase todavía no admite reservas.";
    case "grupal_no_disponible":
      return "Esta clase grupal no está disponible para reservar.";
    default:
      return "Esta clase no está disponible para reservar.";
  }
}

/** La caja que ocupa el sitio del panel de reserva; misma piel que el panel vacío. */
export function AvisoNoReservable({
  texto,
  academia,
}: {
  texto: string;
  /** `null` = sin enlace: una academia suspendida da 404 en su página (D-8). */
  academia: { name: string; slug: string } | null;
}) {
  return (
    <aside className="rounded-[18px] border border-[#e0e0e0] bg-card p-6 shadow-[0_12px_32px_rgb(0_0_0/0.08)]">
      <p className="text-sm text-muted-foreground">{texto}</p>
      {academia ? (
        <Link
          href={`/academias/${academia.slug}`}
          className="mt-3 inline-flex items-center gap-1.5 text-sm font-semibold text-brand hover:underline"
        >
          <BuildingIcon className="size-4" aria-hidden />
          Ver {academia.name}
        </Link>
      ) : null}
    </aside>
  );
}
