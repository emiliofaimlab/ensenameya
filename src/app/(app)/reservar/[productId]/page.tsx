import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { getFormatoHora, getUserTimezone, requireUser } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";
import {
  accesoALaOferta,
  getProductDetail,
  listClasesAbiertas,
  rangoPublicado,
  type ClaseAbierta,
} from "@/lib/catalog/queries";
import { bookingTotal, formatSessionTime, tutorNames } from "@/lib/booking";
import { cartCount } from "@/lib/cart/resolve";
import type { FormatoHora } from "@/lib/hora";
import { PanelShell } from "@/components/layout/panel-shell";
import {
  AvisoNoReservable,
  AvisoSoloAlumnos,
  motivoNoReservable,
} from "@/components/catalog/aviso-academia";
import { SlotPicker } from "./slot-picker";

export const metadata = { title: "Elegir horario · Enséñame Ya" };

/**
 * US-601 (SCR-AL04) — elegir horario. Requiere sesión (alumno). Los slots los
 * calcula la función controlada get_available_slots (reglas − excepciones −
 * ocupados, S-41). El checkout (US-602) recibe los slots elegidos.
 *
 * M-10 · `?slot=…` llega desde el panel de reserva de la ficha pública
 * (`BookingPanel`), donde el alumno YA pulsó una hora. Sin sesión, esa hora
 * sobrevive al desvío por el login gracias a que el `?next=` ahora viaja con su
 * query (`lib/supabase/middleware.ts`).
 *
 * ⚠️ N-33 + N-32 · ESTA PANTALLA YA NO ESTÁ EN EL CAMINO NORMAL DE UNA SESIÓN
 * SUELTA. Si el alumno llega con una hora que existe y la mentoría solo pide
 * una, se le manda derecho al pago: pintarle un segundo calendario para que
 * repita la elección era la queja («estás seleccionando dos veces algo»).
 *
 * Lo que le queda —y no es poco, por eso la pantalla sigue viva—:
 *   · los PAQUETES, que exigen elegir N horarios (RN-12) y no tienen otro sitio
 *     donde hacerlo;
 *   · quien llega SIN hora: un enlace guardado, un marcador. Ya NO el botón
 *     grande de la ficha — desde MN-16 ese botón lleva la hora elegida encima y
 *     solo pasa por aquí si la mentoría es un paquete;
 *   · quien llega con una hora que ya no existe: se la ocuparon mientras
 *     miraba, o se registró por el camino y pasaron minutos. Ahí el calendario
 *     es la respuesta correcta, no un estorbo.
 */
export default async function ReservarPage({
  params,
  searchParams,
}: {
  params: Promise<{ productId: string }>;
  searchParams: Promise<{ slot?: string }>;
}) {
  const [{ productId }, { slot }] = await Promise.all([params, searchParams]);
  const { user } = await requireUser();

  // getProductDetail solo devuelve productos reservables (active + tutor aprobado).
  // L4 · RA-07 · y `acceso_a_la_oferta` va EN PARALELO, no detrás: decide el
  // aviso cuando la oferta es de una academia (privada que no ve, o que ve y
  // no puede reservar). En una independiente contesta y no se usa; una
  // llamada más en la misma tanda no añade profundidad. Solo pinta: la
  // barrera sigue siendo `create_booking_line`.
  const [product, acceso] = await Promise.all([
    getProductDetail(productId),
    accesoALaOferta(productId),
  ]);
  if (!product) {
    // Privada viva de una academia activa que quien mira no puede ver: el
    // aviso, como en `/mentorias/<id>`. Cualquier otra cosa, 404 sin confirmar
    // que exista. Sin `redirect()` (regla de oro 13).
    if (
      acceso?.academia &&
      !acceso.puedeVer &&
      acceso.motivo === "solo_alumnos"
    ) {
      return <AvisoSoloAlumnos academia={acceso.academia} conSesion />;
    }
    notFound();
  }

  // L4 · la ve pero no la puede reservar (academia sin reservas, la asigna la
  // academia, sin acuerdo…): el motivo en vez del calendario, que solo
  // acabaría en error al pagar. Mismo criterio que la ficha.
  if (product.academyId && acceso?.puedeReservar === false) {
    const academia = product.academia ?? acceso.academia ?? null;
    return (
      <PanelShell
        sidebar={false}
        back={{ href: `/mentorias/${productId}`, label: "Volver a la mentoría" }}
      >
        <h1 className="text-2xl font-bold tracking-tight text-balance text-[#19191f] sm:text-[24px]">
          {product.title}
        </h1>
        <AvisoNoReservable
          texto={motivoNoReservable(
            acceso.motivo,
            acceso.academia?.name ?? product.academia?.name ?? "La academia",
          )}
          academia={
            acceso.motivo === "academia_no_disponible" ? null : academia
          }
        />
      </PanelShell>
    );
  }

  // RG-01 (24-oct) · una clase grupal YA NACIDA no tiene horarios que elegir:
  // llega aquí un enlace viejo o guardado. Se manda a elegir en su plantilla.
  // Enlace y no `redirect()`: cruzar de grupo con un redirect deja la pantalla
  // en blanco (regla de oro 13).
  if (product.pricingModel === "group" && product.groupTemplateId) {
    return (
      <div className="mx-auto flex max-w-xl flex-col gap-3 px-4 py-10">
        <h1 className="text-2xl font-bold text-[#19191f]">{product.title}</h1>
        <p className="text-sm text-[#474747]">
          Esta clase ya tiene sus fechas. Elige entre las clases abiertas o abre
          un horario nuevo.
        </p>
        <Link
          href={`/reservar/${product.groupTemplateId}`}
          className="text-sm font-semibold text-brand underline"
        >
          Ver los horarios
        </Link>
      </div>
    );
  }
  // RG-01 (24-oct) · la PLANTILLA grupal se reserva como una 1:1: mismo
  // selector, y además arriba las clases que ya nacieron y admiten gente.
  const grupal = product.pricingModel === "group";

  const supabase = await createClient();
  const [{ data: slots }, names, tz, formato, enCarrito, clases] = await Promise.all([
    // ⚠️ El rango va EXPLÍCITO. Sin él la RPC caía a su default de 21 días
    // mientras la ficha pública pedía 60 y `create_booking` revalidaba contra
    // 30: tres ventanas para los mismos huecos. Aquí el síntoma era el
    // silencioso —un hueco del día +25 se anunciaba en la ficha, se reservaba
    // bien, y aun así no aparecía en este calendario, así que quien llegaba sin
    // hora no podía elegirlo—. `rangoPublicado()` es el único sitio donde vive
    // ese número; ver su nota en `lib/catalog/queries`.
    supabase.rpc("get_available_slots", {
      p_product_id: productId,
      ...rangoPublicado(),
    }),
    tutorNames(supabase, [product.tutor.id]),
    // Sin zona explícita el SSR agruparía los huecos por el día del SERVIDOR
    // (UTC en Vercel) y el calendario del cliente por el del navegador: dos
    // rejillas distintas para los mismos datos (R24-12 / R24-22).
    getUserTimezone(),
    // 12 h o 24 h, igual que la zona: se resuelve AQUÍ y baja como prop. Leer la
    // cookie desde el cliente pintaría el primer render en 24 h y lo cambiaría
    // al hidratar — un parpadeo en cada hora de la lista. No cuesta viaje: es
    // la cookie, memoizada con `cache()`.
    getFormatoHora(),
    // Cuántas mentorías hay ya apuntadas, para decidir si se pinta «Ir al
    // carrito». Se resuelve en SERVIDOR por lo mismo que la insignia de la
    // cabecera (`cart-badge.tsx`): así el botón sale en el primer render en
    // lugar de aparecer de golpe tras la hidratación. No cuesta un viaje a la
    // base — `cartCount()` solo lee la cookie.
    cartCount(),
    grupal ? listClasesAbiertas(productId) : Promise.resolve<ClaseAbierta[]>([]),
  ]);

  // RG-01 · ¿ya está dentro de alguna? Se le enseña la suya en vez de «Unirme».
  const misReservas = new Map<string, { id: string; status: string }>();
  if (grupal && clases.length > 0) {
    const { data: mias, error } = await supabase
      .from("bookings")
      .select("id, status, product_id")
      .eq("student_id", user.id)
      .in("product_id", clases.map((c) => c.productId))
      .in("status", ["pending_payment", "pending_acceptance", "confirmed", "in_progress"]);
    // Sin esto la tarjeta ofrecería «Unirme» y el checkout contestaría «ya
    // estás inscrito»: molesto, no peligroso. Se sigue, pero se anota.
    if (error) console.error("[reservar] reservas en clases grupales", error);
    for (const b of mias ?? []) misReservas.set(b.product_id, b);
  }

  const tutorName = names.get(product.tutor.id) ?? product.tutor.headline ?? undefined;
  const required =
    product.pricingModel === "per_package" || grupal
      ? (product.packageNumSessions ?? 1)
      : 1;

  // Se compara por INSTANTE, no por cadena: el hueco que enlaza la ficha sale
  // de otra llamada a `get_available_slots` (con rango de fechas propio) y basta
  // con que Postgres devuelva el mismo momento con otro formato —o que el
  // navegador reescriba el `+` del ISO— para que un `===` no case nunca. Se
  // guarda el `slot_start` canónico, que es la clave que maneja el selector.
  const elegido = slot
    ? (slots ?? []).find(
        (s) => Date.parse(s.slot_start) === Date.parse(slot),
      )?.slot_start
    : undefined;

  // N-33 · una hora válida + una sola sesión que elegir = no hay nada que
  // preguntar. Se va al pago con el horario ya en la URL.
  //
  // No hay riesgo de bucle con el checkout —que rebota aquí cuando la selección
  // no cuadra— porque ese rebote es a `/reservar/<id>` PELADO, sin `?slot=`, y
  // sin `?slot=` esta condición no se cumple nunca.
  if (required === 1 && elegido && !grupal) {
    redirect(`/reservar/${productId}/checkout?slots=${encodeURIComponent(elegido)}`);
  }

  return (
    /*
     * ⚠️ SIN MENÚ LATERAL, Y ES UNA DECISIÓN, NO UN OLVIDO.
     *
     * Esta pantalla tiene UN trabajo: elegir N horarios. El menú del panel
     * —Inicio, Mis reservas, Agendar, Métodos de pago, Cuenta— no ayuda a
     * hacerlo y sí cuesta: 232 px + 24 de separación, o sea **el 21 % del ancho**
     * en la única pantalla que necesita ancho para poner el día, la hora y la
     * selección uno al lado del otro.
     *
     * Y no marcaba nada: ningún ítem casa con `/reservar/<id>`, así que
     * `matchLength` devuelve -1 en los cinco y el menú se pinta entero apagado
     * (ver la nota de `app-sidebar.tsx`, donde ese caso ya está documentado —
     * antes se encendían los cinco a la vez). Un menú que no dice dónde estás
     * solo ofrece cinco formas de abandonar la compra a medias.
     *
     * El precedente es N-37 (`src/app/(checkout)/layout.tsx`), pero NO se llega
     * tan lejos a propósito: allí se quita todo —cabecera, pie, chat— porque se
     * está cobrando. Aquí todavía se está eligiendo, así que la cabecera (con su
     * insignia de carrito, que ahora importa) y el chat se quedan. La salida
     * buena sigue siendo el «Volver a la mentoría» de arriba, que es la que
     * lleva al sitio del que se vino.
     *
     * De paso, esto iguala las dos caras de la misma tarea: `/mentorias/[id]`
     * resuelve la sesión suelta en una pantalla pública SIN menú, y el paquete
     * la resolvía con uno. Misma tarea, dos marcos.
     */
    <PanelShell
      sidebar={false}
      back={{ href: `/mentorias/${productId}`, label: "Volver a la mentoría" }}
    >
      <div className="flex flex-col gap-1.5">
        {tutorName ? (
          <p className="text-[13px] text-[#6b6b6b]">con {tutorName}</p>
        ) : null}
        <h1 className="text-2xl font-bold tracking-tight text-balance text-[#19191f] sm:text-[24px]">
          {grupal
            ? `Clase grupal: ${product.title}`
            : required > 1
              ? `Agenda tu paquete: ${product.title}`
              : `Agenda tu sesión: ${product.title}`}
        </h1>
        <p className="text-sm text-[#6b6b6b]">
          {grupal
            ? required > 1
              ? `Ciclo de ${required} fechas`
              : "Una fecha"
            : required > 1
              ? `Elige ${required} sesiones`
              : "Elige tu horario"}
          {product.sessionDurationMin ? ` de ${product.sessionDurationMin} min` : ""}
          {grupal && product.capacity ? `, hasta ${product.capacity} alumnos` : ""}
          . Todos los horarios están en tu hora local.
        </p>
        {/* Traía una hora concreta y ya no está entre las libres: se la
            ocuparon mientras miraba, o se registró por el camino. Sin este
            aviso el calendario aparece "en blanco" y parece que se perdió la
            elección — que es justo la sensación que arregla N-33.
            ⚠️ Este cartel MENTÍA hasta que se unificaron los horizontes: la
            ficha ofrecía hasta el día +60 y aquí solo se pedían 21, así que un
            hueco perfectamente libre del día +30 caía en esta rama y se
            anunciaba como ocupado. Hoy los dos lados piden el mismo rango, así
            que si sale este texto es porque el hueco de verdad se fue. */}
        {slot && !elegido ? (
          <p className="text-[13px] text-warning">
            El horario que habías elegido ya no está libre. Elige otro.
          </p>
        ) : null}
      </div>

      {grupal && clases.length > 0 ? (
        <ClasesAbiertas
          clases={clases}
          misReservas={misReservas}
          timeZone={tz}
          formato={formato}
        />
      ) : null}
      {grupal ? (
        <h2 className="mt-2 text-[17px] font-bold text-[#19191f]">
          {clases.length > 0 ? "O abre un horario nuevo" : "Elige el horario de tu clase"}
          <span className="mt-0.5 block text-[13px] font-normal text-[#6b6b6b]">
            {required > 1
              ? `Elige las ${required} fechas del ciclo. Quien venga después se suma a ellas.`
              : "La hora la eliges tú; quien venga después se suma a tu clase."}
          </span>
        </h2>
      ) : null}

      <SlotPicker
        abrirGrupal={grupal}
        productId={productId}
        productTitle={product.title}
        tutorName={tutorName}
        // ⚠️ Ya NO se pasa `tutorId`. Servía para el «Seguir comprando» de
        // `AddToCart`, que navegaba a la ficha del tutor con la selección en
        // blanco. Con el modelo de botones nuevo eso desaparece: al agregar, la
        // selección se limpia SIN navegar y la pantalla queda lista para el
        // paquete siguiente. Seguir comprando es quedarse.
        slots={slots ?? []}
        preselected={elegido ?? null}
        required={required}
        total={bookingTotal(product)}
        currency={product.currency}
        durationMin={product.sessionDurationMin}
        timeZone={tz}
        formato={formato}
        enCarrito={enCarrito}
      />
    </PanelShell>
  );
}

/**
 * RG-01 (24-oct) · las clases ya abiertas de esta plantilla, DESTACADAS y
 * PRIMERO: «Jue 18:00 · 3 inscritos · quedan 5 cupos». Elegir una es sumarse,
 * sin escoger nada más. Una llena no llega aquí (`listClasesAbiertas`), salvo
 * la que lo está solo por pagos en curso, que sale sin botón.
 *
 * `<a>` y no `<Link>`: el checkout cuelga de `(checkout)`, otro grupo de rutas
 * (regla de oro 13).
 */
function ClasesAbiertas({
  clases,
  misReservas,
  timeZone,
  formato,
}: {
  clases: ClaseAbierta[];
  misReservas: Map<string, { id: string; status: string }>;
  timeZone: string;
  formato: FormatoHora;
}) {
  return (
    <section aria-labelledby="clases-abiertas" className="flex flex-col gap-3">
      <h2 id="clases-abiertas" className="text-[17px] font-bold text-[#19191f]">
        Clases ya programadas
        <span className="mt-0.5 block text-[13px] font-normal text-[#6b6b6b]">
          Súmate a una: ya tienen hora y compañeros.
        </span>
      </h2>
      <ul className="grid gap-3 sm:grid-cols-2">
        {clases.map((c) => {
          const mia = misReservas.get(c.productId);
          const soloEnPago = c.cuposLibres <= 0;
          return (
            <li
              key={c.productId}
              className="flex flex-col gap-2 rounded-[14px] border-2 border-brand bg-brand/5 p-4"
            >
              <ul className="flex flex-col gap-0.5 text-sm font-semibold text-[#19191f]">
                {c.fechas.map((f) => (
                  <li key={f.startAt} className="first-letter:uppercase">
                    {formatSessionTime(f.startAt, timeZone, formato)}
                  </li>
                ))}
              </ul>
              <p className="text-[13px] text-[#474747]">
                {c.inscritos === 1 ? "1 inscrito" : `${c.inscritos} inscritos`}
                {" · "}
                {soloEnPago
                  ? "sin cupos por ahora"
                  : c.cuposLibres === 1
                    ? "¡último cupo!"
                    : `quedan ${c.cuposLibres} cupos`}
                {c.minSeats && c.inscritos < c.minSeats
                  ? ` · se confirma con ${c.minSeats}`
                  : ""}
              </p>
              {mia ? (
                <a
                  href={
                    mia.status === "pending_payment"
                      ? `/reservar/${c.productId}/checkout`
                      : `/reservas/${mia.id}`
                  }
                  className="text-sm font-semibold text-brand underline underline-offset-2"
                >
                  {mia.status === "pending_payment" ? "Terminar mi pago" : "Ya estás inscrito · ver"}
                </a>
              ) : soloEnPago ? (
                <p className="text-xs text-[#6b6b6b]">
                  Alguien está terminando de pagar: si no lo completa, el cupo
                  se libera en minutos.
                </p>
              ) : (
                <a
                  href={`/reservar/${c.productId}/checkout`}
                  className="inline-flex h-10 items-center justify-center rounded-[10px] bg-brand px-4 text-sm font-semibold text-white"
                >
                  Unirme a esta clase
                </a>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
