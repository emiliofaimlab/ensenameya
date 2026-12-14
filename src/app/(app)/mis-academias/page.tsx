import { Suspense } from "react";
import Image from "next/image";
import Link from "next/link";
import { BuildingIcon, ExternalLinkIcon, LockIcon } from "lucide-react";

import { requireUser } from "@/lib/auth/server";
import { initialsFrom, storageUrl } from "@/lib/catalog/format";
import { ProductCard } from "@/components/catalog/product-card";
import { InvitacionesAcademia } from "@/components/tutor/invitaciones-academia";
import {
  PanelCard,
  PanelCardTitle,
  PanelShell,
} from "@/components/layout/panel-shell";
import { Button } from "@/components/ui/button";
import { hrefPoliticas, tienePoliticas } from "@/app/(public)/academias/politicas";
import { AnunciosDeAcademia } from "@/components/academia/anuncios-de-academia";
import { misAcademias, ofertasPrivadas, type OfertaPrivada } from "./datos";

export const metadata = { title: "Mis academias · Enséñame Ya" };

/**
 * L4 · A4 · «Mis academias» (docs/PLAN-CIERRE-ACADEMIAS.md §3 Lote 4,
 * REQUERIMIENTOS RA-07/RA-25). Las academias en las que el alumno está ACTIVO
 * en la lista y sus ofertas PRIVADAS. Equivalente: «Mis reservas» —mismo
 * armazón, misma cabecera, una `PanelCard` por bloque—.
 *
 * Todo por RLS con el cliente de servidor (`./datos.ts`): una academia
 * suspendida desaparece sola (RA-20), y una privada solo la lee la lista.
 *
 * Arriba, las invitaciones PENDIENTES al correo confirmado de la cuenta
 * (`InvitacionesAcademia`, L3): es donde aterriza quien pulsa el enlace de una
 * invitación con la sesión ya abierta (`/api/academias/invitacion/<token>`).
 * La plaza se acepta con su botón, por correo confirmado, nunca por el token.
 *
 * `?invitacion=otra-cuenta` · el enlace era para OTRO correo que el de la
 * sesión: se avisa en vez de fingir que no pasó nada.
 */
export default async function MisAcademiasPage({
  searchParams,
}: {
  searchParams: Promise<{ invitacion?: string }>;
}) {
  // La guarda primero: sin sesión → /login?next=… (las lecturas de abajo son
  // por RLS y sin sesión volverían vacías, que no es lo mismo).
  const [, { invitacion }] = await Promise.all([requireUser(), searchParams]);

  const { academias, error } = await misAcademias();
  const { ofertas, error: errorOfertas } = await ofertasPrivadas(
    academias.map((a) => a.id),
  );

  const porAcademia = new Map<string, OfertaPrivada[]>();
  for (const o of ofertas) {
    porAcademia.set(o.academyId, [...(porAcademia.get(o.academyId) ?? []), o]);
  }

  return (
    <PanelShell>
      <div>
        <h1 className="text-[28px] font-bold tracking-tight text-[#19191f]">
          Mis academias
        </h1>
        <p className="mt-1 text-[13px] text-[#6b6b6b]">
          Las academias en las que estás inscrito y sus mentorías para alumnos.
        </p>
      </div>

      {invitacion === "otra-cuenta" ? (
        <PanelCard className="border-[1.5px] border-[#f5c26b]">
          <p className="text-[13px] text-[#7a5200]">
            Esa invitación es para otro correo. Para unirte, entra con la
            dirección a la que te llegó la invitación.
          </p>
        </PanelCard>
      ) : null}

      {/* L3 · invitaciones sin aceptar de la cuenta que ya existía. En su
          `Suspense`: consulta al renderizarse y no retiene la pantalla. No
          pinta nada si no hay ninguna. */}
      <Suspense fallback={null}>
        <InvitacionesAcademia />
      </Suspense>

      <Suspense fallback={null}>
        <AnunciosDeAcademia academyIds={academias.map((x) => x.id)} para="students" />
      </Suspense>

      {error ? (
        <PanelCard>
          {/* Regla de oro 10: un fallo no se pinta como «no tienes academias». */}
          <p className="text-[13px] text-[#bf3333]">
            No pudimos cargar tus academias. Recarga la página; si vuelve a
            fallar, escríbenos a soporte.
          </p>
        </PanelCard>
      ) : academias.length === 0 ? (
        <PanelCard>
          <PanelCardTitle className="text-[22px]">
            Aún no estás en ninguna academia
          </PanelCardTitle>
          <p className="mt-2 text-[13px] text-[#6b6b6b]">
            Cuando una academia te agregue a su lista de alumnos, la verás aquí
            junto con sus mentorías para alumnos.
          </p>
          <div className="mt-5 flex flex-wrap gap-3">
            <Button asChild className="h-10">
              <Link href="/academias">Ver academias</Link>
            </Button>
          </div>
        </PanelCard>
      ) : (
        academias.map((a) => {
          const logo = storageUrl("avatars", a.logoPath);
          const propias = porAcademia.get(a.id) ?? [];
          const politicas = tienePoliticas(a.policiesUrl)
            ? hrefPoliticas(a.policiesUrl, a.slug)
            : null;
          return (
            <PanelCard
              key={a.id}
              style={
                { "--marca": a.brandColor ?? "var(--color-brand)" } as React.CSSProperties
              }
            >
              <div className="flex flex-wrap items-start gap-4">
                <span className="grid size-14 shrink-0 place-items-center overflow-hidden rounded-[14px] border-2 border-(--marca) bg-white text-[18px] font-bold text-(--marca)">
                  {logo ? (
                    <Image
                      src={logo}
                      alt=""
                      width={56}
                      height={56}
                      className="size-14 object-cover"
                      unoptimized
                    />
                  ) : (
                    initialsFrom(a.name)
                  )}
                </span>
                <div className="min-w-0 flex-1">
                  <PanelCardTitle className="text-[20px] break-words">
                    {a.name}
                  </PanelCardTitle>
                  {a.tagline ? (
                    <p className="mt-0.5 text-[13px] text-[#6b6b6b]">{a.tagline}</p>
                  ) : null}
                  <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px]">
                    {/* `/academias/<slug>` es pública y sin guarda. */}
                    <Link
                      href={`/academias/${a.slug}`}
                      className="inline-flex items-center gap-1.5 font-medium text-brand hover:underline"
                    >
                      <BuildingIcon className="size-3.5" />
                      Ver la academia
                    </Link>
                    {politicas ? (
                      <a
                        href={politicas.href}
                        target="_blank"
                        rel="noopener noreferrer nofollow"
                        className="inline-flex items-center gap-1.5 font-medium text-brand hover:underline"
                      >
                        Políticas
                        <ExternalLinkIcon className="size-3.5" />
                      </a>
                    ) : null}
                  </div>
                </div>
              </div>

              <h3 className="mt-5 inline-flex items-center gap-2 border-t border-[#e0e0e0] pt-4 text-[15px] font-semibold text-[#19191f]">
                <LockIcon className="size-3.5 text-(--marca)" />
                Solo para alumnos de {a.name}
              </h3>
              {errorOfertas ? (
                <p className="mt-3 text-[13px] text-[#bf3333]">
                  No pudimos cargar sus mentorías. Recarga la página.
                </p>
              ) : propias.length === 0 ? (
                <p className="mt-3 text-[13px] text-[#6b6b6b]">
                  Por ahora no tiene mentorías solo para alumnos. Sus mentorías
                  abiertas están en{" "}
                  <Link
                    href={`/academias/${a.slug}`}
                    className="font-medium text-brand hover:underline"
                  >
                    su página
                  </Link>
                  .
                </p>
              ) : (
                <div className="mt-4 grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
                  {propias.map((p) => (
                    <ProductCard key={p.id} product={p} action="ver" />
                  ))}
                </div>
              )}
            </PanelCard>
          );
        })
      )}
    </PanelShell>
  );
}
