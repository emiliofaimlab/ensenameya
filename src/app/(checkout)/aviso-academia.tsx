import { hrefPoliticas } from "@/app/(public)/academias/politicas";
import { cn } from "@/lib/utils";

/**
 * L4 · A4 · RA-13 · el texto legal del pago de una oferta de ACADEMIA:
 * «Al reservar aceptas los Términos de Enséñame Ya y las políticas de
 * {Academia}». La academia pone sus propias condiciones (`policies_url`,
 * aprobado por EY en RA-06) y el alumno tiene que poder leerlas ANTES de pagar.
 *
 * Los dos enlaces abren en otra pestaña: salir del checkout dejaría el horario
 * retenido y la pantalla a medias. `/terms` y `/academias/<slug>` son
 * públicas y sin guarda (regla de oro 13 a salvo); si la academia no publicó
 * un enlace válido, «sus políticas» lleva a su página.
 *
 * Lo comparten las dos pantallas donde se cobra una reserva: el checkout de
 * una nueva y el «Pagar» de una que quedó a medias (o que asignó la academia).
 */
export function AvisoLegalAcademia({
  academia,
  className,
}: {
  academia: { name: string; slug: string | null; policiesUrl: string | null };
  className?: string;
}) {
  const politicas = academia.slug
    ? hrefPoliticas(academia.policiesUrl, academia.slug)
    : null;
  return (
    <p className={cn("text-[11px] leading-relaxed text-[#6b6b6b]", className)}>
      Al reservar aceptas los{" "}
      <a
        href="/terms"
        target="_blank"
        rel="noopener noreferrer"
        className="font-medium text-brand hover:underline"
      >
        Términos de Enséñame Ya
      </a>{" "}
      y las{" "}
      {politicas ? (
        <a
          href={politicas.href}
          target="_blank"
          rel={politicas.externo ? "noopener noreferrer nofollow" : "noopener noreferrer"}
          className="font-medium text-brand hover:underline"
        >
          políticas de {academia.name}
        </a>
      ) : (
        <>políticas de {academia.name}</>
      )}
      .
    </p>
  );
}
