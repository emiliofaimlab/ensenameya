import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  BuildingIcon,
  ExternalLinkIcon,
  FileTextIcon,
  GraduationCapIcon,
  LockIcon,
  StarIcon,
  UsersIcon,
} from "lucide-react";

import {
  getFormatoHora,
  getSessionContext,
  getViewerTimezone,
} from "@/lib/auth/server";
import { Container } from "@/components/layout/container";
import { Section } from "@/components/layout/section";
import { BookingPanel } from "@/components/catalog/booking-panel";
import { CancellationPolicy } from "@/components/catalog/cancellation-policy";
import { ProductCard } from "@/components/catalog/product-card";
import { ShareButton } from "@/components/catalog/share-button";
import { TutorCard } from "@/components/catalog/tutor-card";
import {
  ReviewsSummary,
  TutorReviews,
} from "@/components/catalog/tutor-reviews";
import { PrecioDesde } from "@/components/precio/precio";
import { getAcademyDetail, type ProductTutor } from "@/lib/catalog/queries";
import {
  misAcademias,
  ofertasPrivadas,
  type OfertaPrivada,
} from "@/app/(app)/mis-academias/datos";
import { hrefPoliticas, tienePoliticas } from "../politicas";
import { initialsFrom, storageUrl } from "@/lib/catalog/format";
import { TextoLargo } from "@/components/ui/texto-largo";
import { createClient } from "@/lib/supabase/server";
import type { Database } from "@/lib/database.types";

type Exclusiva = Database["public"]["Functions"]["exclusivas_de_academia"]["Returns"][number];

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const data = await getAcademyDetail(slug);
  if (!data) return { title: "Academia" };

  const { academy } = data;
  const logo = storageUrl("avatars", academy.logoPath);
  const description =
    academy.tagline ??
    `${academy.tutorCount} tutores y ${academy.productCount} mentorías en Enséñame Ya.`;

  return {
    title: `${academy.name} · Enséñame Ya`,
    description,
    openGraph: {
      title: academy.name,
      description,
      type: "website",
      images: logo ? [logo] : undefined,
    },
  };
}

/**
 * P-ACA-02 · ficha pública de una academia aliada.
 *
 * Reúne sus tutores, sus ofertas públicas y las reseñas de sus alumnos bajo
 * una marca. Desde el cierre de academias (L4 · A4, `docs/REQUERIMIENTOS.md`
 * RA-06/07/13/20) además: el enlace a sus políticas, la sección «Solo para
 * alumnos de la academia» con las PRIVADAS cuando quien mira está en su lista,
 * 404 si está suspendida y ningún «Regalar» (las de academia no se regalan).
 *
 * ⚠️ Las mentorías enlazan a `/mentorias/<id>`, la ficha PÚBLICA, y no a
 * `/reservar/<id>`: esa vive en `(app)`, detrás de una guarda, y enlazarla a
 * mano desde `(public)` es justo lo que deja la pantalla en blanco con el
 * router pidiendo el RSC en bucle (regla de oro 13, mordió dos veces el
 * 11-sep). El panel de reserva está en esa ficha, que es el camino de todo el
 * catálogo.
 */
export default async function AcademyPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  /** Los mismos cuatro de la ficha de tutor: mentoría, día, hora y mes. */
  searchParams: Promise<{ p?: string; d?: string; h?: string; m?: string }>;
}) {
  const [{ slug }, sp] = await Promise.all([params, searchParams]);
  // La zona y el formato de hora van en la misma tanda que la academia: los
  // pide el panel de reserva y no dependen de ella (RN-02).
  //
  // La sesión entra en la MISMA tanda: decide si se buscan las ofertas
  // PRIVADAS (L4 · RA-07). Va por `getSessionContext()` —`getClaims()` +
  // `cache()`—, nunca por `auth.getUser()`, y en paralelo porque no depende de
  // nada: encadenarla le añadiría un peldaño a la cascada de una ficha pública.
  // El estado y el enlace de políticas los trae `getAcademyDetail` (una sola
  // lectura de `academies`, en paralelo con la vista).
  //
  // `misAcademias()` también en la tanda (memoizada, sin sesión no viaja):
  // decide si quien mira es ALUMNO ACTIVO de esta academia, que es lo único
  // que abre la sección de privadas (ver abajo).
  // Un fallo de lectura LANZA (lo recoge `error.tsx`): pintarlo como 404 sería
  // la mentira creíble de la regla 10.
  const [data, timeZone, formato, { user }, mias] = await Promise.all([
    getAcademyDetail(slug),
    getViewerTimezone(),
    getFormatoHora(),
    getSessionContext(),
    misAcademias(),
  ]);
  // `notFound()` y no un 403: para un visitante anónimo una academia en
  // borrador no existe, y decirle «existe pero no puedes verla» filtra que
  // estamos preparando una.
  //
  // L4 · RA-20 / D-8 · y SUSPENDIDA tampoco, para nadie: ni para su lista ni
  // para su owner (que la ve por RLS en `academies`; su portal es `/academia`).
  // `getAcademyDetail` ya devuelve `null` si no está `active`; el `status` se
  // repite aquí como cinturón.
  if (!data || data.academy.status !== "active") notFound();

  const { academy, tutors, reviews } = data;

  /**
   * L4 · RA-07 · «Solo para alumnos de la academia». SOLO para el alumno
   * ACTIVO de su lista, y no para todo el que la RLS deja leer privadas: el
   * admin de EY, el owner, el tutor dueño o un exalumno con reserva también
   * las leen (`products_select_*`), pero `create_booking_line` les rechazaría
   * la reserva y el rótulo «estás en la lista» les mentiría. Los tutores salen
   * de `getAcademyDetail`, que ya los trajo: un peldaño menos.
   */
  const esAlumno =
    !!user && mias.academias.some((a) => a.id === academy.id);
  const tutoresPorId = new Map<string, ProductTutor>(
    tutors.map((t) => [
      t.id,
      {
        id: t.id,
        displayName: t.displayName,
        avatarPath: t.avatarPath,
        headline: t.headline,
        ratingAvg: t.ratingAvg,
        ratingCount: t.ratingCount,
      },
    ]),
  );
  // Reunión 11-dic · a quien NO es de la lista, las privadas que la academia
  // decidió enseñar (`mostrar_en_ficha`), sin reservar. Misma tanda.
  const [{ ofertas: privadasLeidas, error: errorPrivadas }, exclusivasRes]: [
    { ofertas: OfertaPrivada[]; error: { message: string } | null },
    { data: Exclusiva[] | null; error: { message: string } | null },
  ] = await Promise.all([
    esAlumno
      ? ofertasPrivadas([academy.id], tutoresPorId)
      : Promise.resolve({ ofertas: [], error: null }),
    esAlumno
      ? Promise.resolve({ data: [], error: null })
      : createClient().then((sb) => sb.rpc("exclusivas_de_academia", { p_academy: academy.id })),
  ]);
  // Una sección opcional que no carga no tumba la ficha pública.
  if (exclusivasRes.error) console.error("[academias/slug] exclusivas:", exclusivasRes.error.message);
  const exclusivas = exclusivasRes.data ?? [];

  // §6 · la lista pública filtra `visibility = 'public'` EXPLÍCITAMENTE:
  // `getAcademyDetail` no lo filtra a propósito y le llegan las privadas que
  // la RLS deja leer. Nada de «quitar las que devolvió la otra consulta»: si
  // esa fallara, las privadas se colarían aquí.
  const products = data.products.filter((p) => p.visibility === "public");
  // Las privadas, solo de tutores APROBADOS: `getAcademyDetail` ya los filtra
  // y `ofertasPrivadas` no (el owner ve por RLS las de uno sin aprobar).
  const idsPrivadasDeAprobados = new Set(
    data.products.filter((p) => p.visibility === "private").map((p) => p.id),
  );
  const privadas = privadasLeidas.filter((p) => idsPrivadasDeAprobados.has(p.id));
  // El panel de reserva: las públicas y, para la lista, las privadas (que ya
  // llegan sin las `assigned`, RA-24). Y fuera las que `create_booking_line`
  // rechazaría (públicas asignadas, o de pago sin acuerdo, RA-22/24): se ven
  // como tarjeta, no se ofrecen en el panel.
  const noReservables = new Set(data.noReservables);
  const reservables = [...products, ...privadas].filter(
    (p) => !noReservables.has(p.id),
  );
  const politicas = tienePoliticas(academy.policiesUrl)
    ? hrefPoliticas(academy.policiesUrl, slug)
    : null;
  const logo = storageUrl("avatars", academy.logoPath);
  const marca = academy.brandColor ?? "var(--color-brand)";

  /**
   * Cada control del panel navega a ESTA misma URL con su selección en la
   * query. `URLSearchParams` y no concatenar a mano: la hora es un ISO con `:`
   * y, según el huso, un `+` en el offset — crudo en la query ese `+`
   * significa «espacio» y la hora llegaría rota al otro lado.
   */
  const hrefFor = (next: { p?: string; d?: string; h?: string; m?: string }) => {
    const q = new URLSearchParams();
    if (next.p) q.set("p", next.p);
    if (next.d) q.set("d", next.d);
    if (next.h) q.set("h", next.h);
    if (next.m) q.set("m", next.m);
    const s = q.toString();
    return s ? `/academias/${slug}?${s}#reservar` : `/academias/${slug}#reservar`;
  };

  return (
    /*
      G-05 · HERO, CUERPO Y PANEL SON **UNA SOLA REJILLA**, copiada de la ficha
      del tutor porque el pedido del 15-sep es justo ese: que el calendario se
      quede pegado a la derecha igual que allí.

      ⚠️ Que el panel ocupe las DOS filas (`row-start-1 row-end-3`) no es
      cosmético: es lo único que le da RECORRIDO a su `lg:sticky`. Un elemento
      pegajoso solo se desplaza dentro de su bloque contenedor, así que si su
      celda midiera lo mismo que él tendría 0 px por los que deslizarse y no se
      despegaría nunca — el fallo que `booking-panel.tsx` documenta en su
      cabecera.

      ⚠️ `row-start-1 row-end-3` y NO `row-span-2 row-start-1`: lo segundo son
      dos declaraciones, una de ellas la ABREVIADA `grid-row`, y según en qué
      orden las emita Tailwind la abreviada le pisa el inicio a la otra.

      ⚠️ El azul NO es el fondo del hero: es una capa propia (`col-span-full`,
      fila 1) que se estira sola a la altura de esa fila. Como fondo del hero
      terminaría en el borde de la columna izquierda y dejaría el panel
      recortado sobre blanco. Y tiene que llegar de borde a borde de la
      VENTANA: de ahí el `calc(50% - 50vw)` a cada lado, que el
      `overflow-x-clip` de fuera remata —clip y no hidden: `hidden` haría de
      este div un contenedor de scroll y dejaría al panel sin viewport al que
      pegarse.
    */
    <div className="overflow-x-clip">
      <Container
        className="grid grid-cols-[minmax(0,1fr)] gap-y-2 pb-8 sm:pb-16 lg:grid-cols-[minmax(0,1fr)_348px] lg:gap-x-10 lg:gap-y-0"
        style={{ "--marca": marca } as React.CSSProperties}
      >
        {/* La banda azul del hero. La academia pone su color como ACENTO —aro
            del logo, iniciales— y nunca como fondo de un texto: `brand_color`
            lo teclea un humano y un tono claro dejaría el blanco ilegible. */}
        <div
          aria-hidden
          className="col-span-full row-start-1 mx-[calc(50%_-_50vw)] bg-brand bg-linear-to-r from-[#0072ff] to-[#49a9ff] to-80% max-lg:bg-none"
        />

        {/* `relative` para pintar por encima de la banda: los dos ocupan la
            misma celda. */}
        <div className="relative col-start-1 row-start-1 py-8 text-white sm:py-12">
          <nav
            aria-label="Miga de pan"
            className="truncate text-[11px] text-white/85 sm:text-[13px]"
          >
            <Link href="/" className="inline-block py-3 -my-3 hover:underline">
              Inicio
            </Link>
            {" / "}
            <Link
              href="/academias"
              className="inline-block py-3 -my-3 hover:underline"
            >
              Academias
            </Link>
            {" / "}
            <span>{academy.name}</span>
          </nav>

          <div className="mt-4 flex flex-col items-center text-center sm:flex-row sm:items-start sm:gap-6 sm:text-start">
            <span className="grid size-[88px] shrink-0 place-items-center overflow-hidden rounded-[20px] border-4 border-white/80 bg-white text-[30px] font-bold text-(--marca) lg:size-[112px]">
              {logo ? (
                <Image
                  src={logo}
                  alt=""
                  width={112}
                  height={112}
                  className="size-[88px] object-cover lg:size-[112px]"
                  unoptimized
                />
              ) : (
                initialsFrom(academy.name)
              )}
            </span>

            <div className="min-w-0 flex-1 max-sm:mt-4">
              <div className="flex flex-wrap items-center justify-center gap-3 sm:justify-start">
                <h1 className="min-w-0 text-[22px] leading-tight font-bold break-words lg:text-[28px]">
                  {academy.name}
                </h1>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/20 px-3 py-1 text-[12px] font-semibold">
                  <BuildingIcon className="size-3.5" />
                  Academia aliada
                </span>
              </div>

              {academy.tagline ? (
                <p className="mt-2 max-w-2xl text-pretty text-[15px] text-white/90">
                  {academy.tagline}
                </p>
              ) : null}

              {/* La tira de cifras. Cada una sale ya agregada de
                  `academies_public`, no de contar en el navegador. */}
              <div className="mt-4 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-[13.5px] font-medium sm:justify-start">
                <span className="inline-flex items-center gap-1.5">
                  <UsersIcon className="size-4 text-white/80" />
                  {academy.tutorCount === 1
                    ? "1 tutor"
                    : `${academy.tutorCount} tutores`}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <GraduationCapIcon className="size-4 text-white/80" />
                  {academy.productCount === 1
                    ? "1 mentoría"
                    : `${academy.productCount} mentorías`}
                </span>
                {academy.ratingAvg !== null && academy.ratingCount > 0 ? (
                  <span className="inline-flex items-center gap-1.5">
                    <StarIcon className="size-4 fill-white text-white" />
                    {academy.ratingAvg.toFixed(1)}
                    <span className="text-white/80">
                      ({academy.ratingCount})
                    </span>
                  </span>
                ) : null}
                {academy.priceFromMinor !== null && academy.priceCurrency ? (
                  <span className="inline-flex items-center gap-1.5">
                    <PrecioDesde
                      amountMinor={academy.priceFromMinor}
                      currency={academy.priceCurrency}
                    />
                  </span>
                ) : null}
              </div>

              <div className="mt-5 flex flex-wrap items-center justify-center gap-3 sm:justify-start">
                {/* Solo por debajo de lg, y no es un olvido: desde 1024 el
                    panel está pegado a la derecha y YA se ve desde el primer
                    píxel, así que este ancla no tenía a dónde llevar y el clic
                    se sentía roto. En móvil el panel está al final de la
                    página y sí hace su trabajo. Mismo criterio que la ficha
                    del tutor, donde este botón tampoco existe en escritorio. */}
                <Link
                  href="#reservar"
                  className="inline-flex h-10 items-center rounded-[10px] bg-primary px-5 text-[14px] font-semibold text-primary-foreground hover:opacity-95 lg:hidden"
                >
                  Reservar mentoría
                </Link>
                <ShareButton
                  label="Compartir academia"
                  title={academy.name}
                  text={academy.tagline ?? undefined}
                  className="border-white/40 bg-white/10 text-white hover:bg-white/20"
                />
                {politicas ? (
                  <a
                    href={politicas.href}
                    target="_blank"
                    rel="noopener noreferrer nofollow"
                    className="inline-flex items-center gap-1.5 text-[13.5px] font-medium text-white/90 hover:underline"
                  >
                    <FileTextIcon className="size-3.5" />
                    Políticas de la academia
                  </a>
                ) : null}
                {academy.website ? (
                  <a
                    href={academy.website}
                    target="_blank"
                    rel="noopener noreferrer nofollow"
                    className="inline-flex items-center gap-1.5 text-[13.5px] font-medium text-white/90 hover:underline"
                  >
                    Sitio web
                    <ExternalLinkIcon className="size-3.5" />
                  </a>
                ) : null}
              </div>
            </div>
          </div>
        </div>

        {/* El cuerpo: columna izquierda de la fila 2. `min-w-0` para que una
            rejilla de tarjetas no ensanche la columna y empuje al panel. */}
        <div className="col-start-1 row-start-2 min-w-0">
          {academy.description ? (
          <Section className="max-w-3xl">
            <h2 className="text-[20px] font-bold text-[#212121]">
              Sobre {academy.name}
            </h2>
            <TextoLargo
              texto={academy.description}
              className="mt-3 text-[15px] leading-relaxed text-[#525252]"
            />
          </Section>
        ) : null}

        <Section className="border-t border-[#ebebeb]">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-[20px] font-bold text-[#212121]">
              Tutores de la academia
            </h2>
            <span className="text-[13.5px] text-[#666666]">
              {tutors.length === 1
                ? "1 tutor verificado"
                : `${tutors.length} tutores verificados`}
            </span>
          </div>

          {tutors.length === 0 ? (
            <p className="mt-4 text-[15px] text-[#525252]">
              Esta academia todavía no tiene tutores aprobados.
            </p>
          ) : (
            <div className="mt-5 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {tutors.map((t) => (
                <TutorCard key={t.id} tutor={t} layout="list" />
              ))}
            </div>
          )}
        </Section>

        {/* `scroll-mt`: el ancla del hero no puede dejar el título debajo de la
            cabecera pegajosa. */}
        <Section id="mentorias" className="scroll-mt-20 border-t border-[#ebebeb]">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-[20px] font-bold text-[#212121]">
              Mentorías disponibles
            </h2>
            <span className="text-[13.5px] text-[#666666]">
              De más económica a más cara
            </span>
          </div>

          {products.length === 0 ? (
            <p className="mt-4 text-[15px] text-[#525252]">
              Todavía no hay mentorías publicadas en esta academia.
            </p>
          ) : (
            <div className="mt-5 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {products.map((p) => (
                <ProductCard key={p.id} product={p} action="ver" />
              ))}
            </div>
          )}
        </Section>

        {/* L4 · RA-07 · las privadas, solo para la lista activa. Misma
            rejilla y misma tarjeta que las públicas: lo único que cambia es el
            candado del título. Sin «Regalar» (RA-13): la tarjeta no lo ofrece
            y el panel de abajo tampoco. */}
        {privadas.length > 0 || errorPrivadas ? (
          <Section
            id="solo-alumnos"
            className="scroll-mt-20 border-t border-[#ebebeb]"
          >
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="inline-flex items-center gap-2 text-[20px] font-bold text-[#212121]">
                <LockIcon className="size-4 text-(--marca)" />
                Solo para alumnos de la academia
              </h2>
              <span className="text-[13.5px] text-[#666666]">
                Las ves porque estás en la lista de {academy.name}
              </span>
            </div>
            {errorPrivadas ? (
              <p className="mt-4 text-[15px] text-[#bf3333]">
                No pudimos cargar las mentorías de tu academia. Recarga la
                página.
              </p>
            ) : (
              <div className="mt-5 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
                {privadas.map((p) => (
                  <ProductCard key={p.id} product={p} action="ver" />
                ))}
              </div>
            )}
          </Section>
        ) : null}

        {exclusivas.length > 0 ? (
          <Section id="exclusivas" className="scroll-mt-20 border-t border-[#ebebeb]">
            <h2 className="inline-flex items-center gap-2 text-[20px] font-bold text-[#212121]">
              <LockIcon className="size-4 text-(--marca)" />
              Exclusivas para alumnos de {academy.name}
            </h2>
            <ul className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {exclusivas.map((x) => (
                <li key={x.id} className="rounded-[12px] border border-[#ebebeb] p-4">
                  <p className="text-[15px] font-semibold text-[#212121]">{x.title}</p>
                  <p className="mt-1 text-[13.5px] text-[#666666]">
                    Con {x.tutor_name} · sesiones de {x.session_duration_min} min
                  </p>
                </li>
              ))}
            </ul>
            <div className="mt-5 rounded-[12px] bg-[#f7f7f7] p-4 text-[14px] text-[#525252]">
              <p className="font-semibold text-[#212121]">¿Cómo me uno?</p>
              <p className="mt-1">
                Estas clases son solo para su lista de alumnos. Pídele a {academy.name} que
                te agregue con el correo de tu cuenta de Enséñame Ya: en cuanto lo haga,
                las verás aquí y podrás reservarlas.
                {academy.website ? (
                  <>
                    {" "}
                    <a
                      href={academy.website}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-semibold text-(--marca) underline underline-offset-2"
                    >
                      Contactar a la academia
                    </a>
                  </>
                ) : null}
              </p>
            </div>
          </Section>
        ) : null}

        {reviews.length > 0 ? (
          <Section className="border-t border-[#ebebeb]">
            <h2 className="text-[20px] font-bold text-[#212121]">
              Lo que dicen sus alumnos
            </h2>
            {/* `avg` y `count` salen de la vista —la media PONDERADA de sus
                tutores y el total real— y no de las reseñas cargadas, que se
                cortan en 50: calcularlos aquí haría mentir a la cifra en cuanto
                una academia pase de ese tope. */}
            <div className="mt-5">
              <ReviewsSummary
                reviews={reviews}
                avg={academy.ratingAvg ?? undefined}
                count={academy.ratingCount || undefined}
              />
            </div>
            {/* `withContext`: en una academia cada reseña puede ser de una
                mentoría distinta y de un tutor distinto, así que decir de cuál
                habla no es un extra, es lo que la hace legible. */}
            <div className="mt-6">
              <TutorReviews reviews={reviews} visible={3} withContext />
            </div>
          </Section>
        ) : null}

          {/* La política vive en el cuerpo, como en la ficha del tutor: es
              condición de la reserva, no parte del panel. */}
          <CancellationPolicy className="mb-2" />
        </div>

        {/*
          El panel: columna derecha, y ocupa LAS DOS FILAS —ahí está el
          recorrido de su `sticky` (ver la cabecera de la rejilla)—. Arranca
          69 px bajo el borde superior, o sea a la altura del nombre.

          `scroll-mt-44` por debajo de lg: la cabecera pública es sticky y mide
          173 px a 390, así que llegar por el ancla dejaba el título del panel
          escondido detrás de ella.
        */}
        <div
          id="reservar"
          className="max-lg:scroll-mt-44 lg:col-start-2 lg:row-start-1 lg:row-end-3 lg:mt-[69px]"
        >
          <BookingPanel
            products={reservables}
            selectedId={sp.p}
            selectedDay={sp.d}
            selectedTime={sp.h}
            month={sp.m}
            timeZone={timeZone}
            formato={formato}
            hrefFor={hrefFor}
            title={`Reserva con ${academy.name}`}
            vacio={`${academy.name} aún no tiene mentorías disponibles para reservar.`}
            compact
            autoAcceptLine
            /*
              L4 · RA-13 · SIN «Regalar». Las mentorías de esta página son todas
              de la academia, y las de academia no se regalan
              (`comprar_regalo` lo rechaza, 20261017110000). Sin
              `regaloHrefFor` el panel no pinta el enlace.
            */
          />
        </div>
      </Container>
    </div>
  );
}
