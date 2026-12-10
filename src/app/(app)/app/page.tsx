import { Suspense } from "react";
import Link from "next/link";
import { Building2Icon, CompassIcon } from "lucide-react";

import {
  getFormatoHora,
  getUserTimezone,
  requireUser,
} from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";
import {
  BOOKING_STATUS_LABEL,
  porProximidad,
  sesionVigente,
  tutorCards,
} from "@/lib/booking";
import { salaDeLaReserva } from "@/lib/room-window";
import { BookingRow } from "@/components/booking-row";
import { ReferralCard } from "@/components/referral/referral-card";
import { SupportCard } from "@/components/support/support-card";
import { InvitacionesAcademia } from "@/components/tutor/invitaciones-academia";
import {
  PanelCard,
  PanelCardTitle,
  PanelShell,
} from "@/components/layout/panel-shell";
import { Button } from "@/components/ui/button";
import { historialDelAlumno } from "./historial";
import { HistorialCard } from "./historial-card";
import { suggestedForStudent } from "./sugerencias";
import { SugerenciasCard } from "./sugerencias-card";
import { tutoresParaElAlumno } from "./tutores";
import { TutoresCard } from "./tutores-card";
import { misAcademias } from "../mis-academias/datos";
import type { Database } from "@/lib/database.types";

export const metadata = { title: "Mi panel · Enséñame Ya" };

type BookingStatus = Database["public"]["Enums"]["booking_status"];

/** Reservas vivas que el alumno ve arriba (el Figma las mezcla en una lista). */
const OPEN: BookingStatus[] = ["pending_acceptance", "confirmed", "in_progress"];

/**
 * L3 · RA-25 · …más las clases OBLIGATORIAS que la academia asignó y aún no se
 * pagaron. Un `pending_payment` normal es un checkout abandonado y no se pinta;
 * el obligatorio no caduca y, si no sale aquí, el alumno no tiene por dónde
 * enterarse de que debe pagarlo. Mismo criterio que `/reservas`.
 */
const FILTRO_VIVAS = `status.in.(${OPEN.join(",")}),and(status.eq.pending_payment,mandatory.is.true)`;

/** Solo con la reserva aceptada hay sala. `pending_acceptance` NO la tiene. */
const ROOM_READY = new Set<BookingStatus>(["confirmed", "in_progress"]);

/** Resumen del saludo. Se arma con lo que hay, para no prometer plurales falsos. */
function summary(upcoming: number, awaiting: number, porPagar = 0): string {
  const parts: string[] = [];
  if (upcoming > 0) {
    parts.push(
      `${upcoming} ${upcoming === 1 ? "mentoría próxima" : "mentorías próximas"}`,
    );
  }
  if (awaiting > 0) {
    parts.push(
      `${awaiting} ${awaiting === 1 ? "esperando aceptación del tutor" : "esperando aceptación de los tutores"}`,
    );
  }
  if (porPagar > 0) {
    parts.push(
      `${porPagar} ${porPagar === 1 ? "clase obligatoria por pagar" : "clases obligatorias por pagar"}`,
    );
  }
  if (parts.length === 0) return "Aquí verás tus próximas mentorías y tus reservas.";
  const ultima = parts.pop();
  return `Tienes ${parts.length ? `${parts.join(", ")} y ${ultima}` : ultima}.`;
}

/**
 * SCR-AL02 — Dashboard del alumno. Destino de `pickHome` tras entrar (Doc 3).
 *
 * La lista se arma desde `bookings`, no desde `sessions`: mirando solo sesiones
 * una reserva sin aceptar salía como "clase próxima" **con botón de sala**, y
 * encima repetida en la sección de pendientes. Ahora cada fila es una reserva.
 */
export default async function AppHome() {
  const { user } = await requireUser();
  // Zona y formato juntos: son las dos mitades de «qué hora es para quien
  // mira», y las dos son lecturas baratas que no deben encadenarse.
  const [tz, formato] = await Promise.all([
    getUserTimezone(),
    getFormatoHora(),
  ]);
  const supabase = await createClient();

  // ⚠️ LAS RESERVAS Y SUS FICHAS DE TUTOR VAN JUNTAS, EN LA MISMA RAMA. Las
  // fichas solo dependen de las reservas, pero se resolvían DESPUÉS de este
  // `Promise.all` entero, o sea después de la más lenta de las sugerencias:
  // medido, arrancaban en el ms 709 de un render de 952 ms para tardar 86.
  // Metidas en su propia rama, corren en paralelo con todo lo demás.
  const [
    { data: profile },
    { open, fichas, errorReservas },
    sugerencias,
    misTutores,
    historial,
    academiasDelAlumno,
  ] =
    await Promise.all([
    // El nombre sale del PERFIL, no de `user_metadata`: el metadata es un
    // espejo que se queda viejo si el perfil cambia después.
    supabase.from("profiles").select("full_name").eq("id", user.id).maybeSingle(),
    (async () => {
      const { data: openRows, error: errorReservas } = await supabase
      .from("bookings")
      .select(
        // B-2 · las columnas de ventana viajan con la sesión: sin ellas
        // este panel no puede saber si la sala está abierta, y ofrecía
        // "Entrar a sala" para clases de dentro de semanas.
        // L3 · RA-25: `mandatory`, `needs_reassignment` y el nombre de la
        // academia, con la FK NOMBRADA (regla de oro 10) — el mismo embed que
        // `/reservas`. Una academia suspendida llega `null` («tu academia»).
        "id, status, tutor_id, needs_reassignment, mandatory, academies!bookings_academy_id_fkey(name), products(title, tutor_id, pricing_model), sessions(id, start_at, end_at, status, access_opens_at, access_closes_at)",
      )
      .eq("student_id", user.id)
      .or(FILTRO_VIVAS)
      .order("created_at", { ascending: false })
      // ⚠️ el LÍMITE se aplica en Postgres, o sea sobre `created_at desc`: con
      // `.limit(6)` una clase de ahora mismo comprada hace un mes ni siquiera
      // llegaba, y ningún orden posterior la puede subir. Se traen 30 y se
      // recorta a 6 abajo, ya ordenadas por proximidad.
      .limit(30);
      // En curso primero, luego las próximas por fecha y hora
      // (`porProximidad`). El `.slice(0, 6)` va DESPUÉS de ordenar y antes de
      // todo lo demás: las seis que se pintan son también las que cuentan para
      // el saludo y para las fichas de tutor, como hasta ahora.
      const open = (openRows ?? []).sort(porProximidad).slice(0, 6);
      // `tutorCards` y no `tutorNames`: es la MISMA consulta con cuatro
      // columnas más (avatar, titular, valoración). B1.10 las trajo para el
      // bloque de tutores recientes; ese bloque ahora sale de `TutoresCard`,
      // pero las fichas se siguen necesitando aquí para el «con Fulanito» de
      // cada fila y su enlace (V-6), así que la consulta se queda tal cual.
      //
      // Ya solo se piden para las reservas VIVAS: las terminadas las resuelve
      // `historialDelAlumno`, que trae las suyas.
      const fichas = await tutorCards(
        supabase,
        open.map((b) => (b.needs_reassignment ? null : b.tutor_id)),
      );
      // Regla de oro 10 · el `error` SE MIRA: sin esto un fallo se pintaba como
      // «Aún no tienes mentorías reservadas», que es una mentira creíble.
      if (errorReservas) {
        console.error("[app] reservas vivas:", errorReservas.message);
      }
      return { open, fichas, errorReservas };
    })(),
    // N-30 · va DENTRO del mismo `Promise.all` a propósito: resuelve sus
    // propias consultas (intereses, oferta y catálogo) y encadenarla después
    // de las reservas sumaría su latencia a la de la pantalla para nada.
    suggestedForStudent(user.id),
    // EY-186 · lo mismo: es una RPC independiente de las reservas de arriba y
    // encadenarla le sumaría su viaje a la pantalla para nada.
    tutoresParaElAlumno(),
    // El historial (tercera tarjeta). Sustituye a la consulta de reservas
    // `completed` que había aquí y al bloque «Sesiones pasadas» que pintaba
    // —ver la nota de más abajo, donde estaba—, así que no es una consulta de
    // más: es la misma movida a su módulo y ampliada a los tres estados
    // terminales.
    historialDelAlumno(user.id),
    // L4 · A4 · las academias en las que está en la lista, para el bloque de
    // «Mis academias». Rama propia del mismo `Promise.all`: ni depende de las
    // reservas ni debe sumarles su viaje. Memoizada: el menú la reutiliza.
    misAcademias(),
  ]);

  const nombreDelTutor = (id: string | null | undefined) =>
    (id ? fichas.get(id)?.displayName : null) ?? undefined;

  /**
   * V-6 · El «con Fulanito» de cada fila lleva ahora a su ficha pública — hasta
   * hoy era texto muerto y, comprada la mentoría, no había forma de volver al
   * tutor.
   *
   * ⚠️ Solo si es legible, y `fichas` YA es esa comprobación: `tutorCards` sale
   * de `tutor_profiles`, que solo se lee con `approval_status = 'approved'`. A
   * un tutor desaprobado no se le enlaza — su ficha daría un 404 desde el panel
   * del propio alumno. Ver `tutorCards`.
   */
  const perfilDelTutor = (id: string | null | undefined) =>
    id && fichas.get(id)?.displayName ? `/tutores/${id}` : undefined;

  const upcomingCount = open.filter((b) => ROOM_READY.has(b.status)).length;
  const awaitingCount = open.filter(
    (b) => b.status === "pending_acceptance",
  ).length;
  const porPagarCount = open.filter(
    (b) => b.status === "pending_payment",
  ).length;
  /**
   * ¿Ha pasado algo alguna vez en esta cuenta? Decide entre el estado vacío de
   * bienvenida y el panel de verdad.
   *
   * Antes se miraba `open + completed`, o sea que un alumno que reservó y
   * canceló veía «Aún no tienes mentorías reservadas» — que en su caso era
   * falso. `historial` cubre los tres estados terminales, así que ahora la
   * frase solo sale cuando de verdad no hay nada.
   */
  const hasActivity =
    Boolean(errorReservas) || open.length > 0 || historial !== null;

  return (
    <PanelShell>
      <div>
        <h1 className="text-[28px] font-bold tracking-tight text-[#19191f]">
          {profile?.full_name?.split(" ")[0]
            ? `Hola, ${profile.full_name.split(" ")[0]}`
            : "Tu panel"}
        </h1>
        <p className="mt-1 text-[13px] text-[#6b6b6b]">
          {errorReservas
            ? "Aquí verás tus próximas mentorías y tus reservas."
            : summary(upcomingCount, awaitingCount, porPagarCount)}
        </p>
      </div>

      {/* L3 · invitaciones de academia para la cuenta que ya existía (alumno,
          tutor o administrador). En su `Suspense`: consulta al renderizarse y
          no retiene el panel. No pinta nada si no hay ninguna. */}
      <Suspense fallback={null}>
        <InvitacionesAcademia />
      </Suspense>

      {!hasActivity ? (
        <PanelCard>
          <PanelCardTitle className="text-[22px]">
            Aún no tienes mentorías reservadas
          </PanelCardTitle>
          <p className="mt-2 text-[13px] text-[#6b6b6b]">
            Descubre tutores y reserva tu primera mentoría 1 a 1 en vivo.
          </p>
          <div className="mt-5 flex flex-wrap gap-3">
            <Button asChild className="h-10">
              <Link href="/tutores">Explorar tutores</Link>
            </Button>
            <Button asChild variant="outline" className="h-10">
              <Link href="/mentorias">Ver mentorías</Link>
            </Button>
          </div>
        </PanelCard>
      ) : (
        <>
          <PanelCard>
            <PanelCardTitle className="text-[22px]">
              Próximas sesiones
            </PanelCardTitle>
            {errorReservas ? (
              <p className="mt-4 text-[13px] text-[#bf3333]">
                No pudimos cargar tus reservas. Recarga la página; si vuelve a
                fallar, escríbenos a soporte.
              </p>
            ) : open.length === 0 ? (
              // RV-11 · aquí solo se llega con reservas ya terminadas: sin una
              // salida, el alumno que acabó su mentoría se queda mirando una
              // frase gris en la pantalla que debería reengancharlo.
              <p className="mt-4 text-[13px] text-[#6b6b6b]">
                No tienes mentorías agendadas.{" "}
                <Link
                  href="/mentorias"
                  className="font-medium text-brand hover:underline"
                >
                  Reserva la siguiente
                </Link>
                .
              </p>
            ) : (
              <ul className="mt-4 divide-y divide-[#e0e0e0]">
                {open.map((b) => {
                  // La misma sesión que ordena la lista, para que el orden y
                  // la fecha que se pinta no se contradigan. Vive en `lib` (era
                  // `nextSession`, aquí mismo) porque las tres listas la usan.
                  const s = sesionVigente(b.sessions);
                  const ready = ROOM_READY.has(b.status);
                  // El criterio de «hay sala ahora» salió de aquí a
                  // `salaDeLaReserva`: el cliente pidió este mismo botón en
                  // `/reservas` y en `/tutor/reservas`, y tres copias de la
                  // regla acabarían discrepando. Es la de siempre —estado de la
                  // reserva + ventana de la sesión—, con una diferencia: busca
                  // la sesión cuya sala esté abierta en vez de mirar solo la
                  // «próxima», que es la que esta lista usa para la fecha.
                  const sala = salaDeLaReserva(b.status, b.sessions);
                  // L3 · RA-25: la clase que asignó la academia se paga desde
                  // aquí, como en `/reservas` (no caduca).
                  const pagarObligatoria =
                    b.mandatory && b.status === "pending_payment";
                  // El renglón de siempre, debajo de la línea de academia.
                  const notaBase = ready
                    ? "La sala abre 10 min antes"
                    : b.status === "pending_acceptance"
                      ? "Reembolso 100 % si no acepta en 24 h"
                      : null;
                  return (
                    <BookingRow
                      key={b.id}
                      href={`/reservas/${b.id}`}
                      // RA-17 · tras la baja del tutor, `tutor_id` sigue
                      // apuntando a quien se fue hasta que la academia
                      // reasigne: no se le nombra (lo explica la nota).
                      tutor={
                        b.needs_reassignment
                          ? undefined
                          : nombreDelTutor(b.tutor_id)
                      }
                      tutorHref={
                        b.needs_reassignment
                          ? undefined
                          : perfilDelTutor(b.tutor_id)
                      }
                      // M28 · la misma etiqueta que en `/reservas`.
                      title={
                        b.products?.pricing_model === "group"
                          ? `${b.products.title} · Grupal`
                          : (b.products?.title ?? "Mentoría")
                      }
                      when={s?.start_at ?? null}
                      timeZone={tz}
                      formato={formato}
                      status={BOOKING_STATUS_LABEL[b.status]}
                      note={
                        // El botón de sala y este texto tienen que decir lo
                        // mismo. B-2 devolvió la ventana a 10 min (V-1).
                        b.needs_reassignment ? (
                          <>
                            <span className="block font-medium text-[#0063c4]">
                              Tu academia está asignando un nuevo tutor
                            </span>
                            {notaBase}
                          </>
                        ) : b.mandatory ? (
                          <>
                            <span className="block font-medium text-[#0063c4]">
                              Clase obligatoria ·{" "}
                              {b.academies?.name ?? "tu academia"}
                            </span>
                            {notaBase}
                          </>
                        ) : (
                          notaBase ?? undefined
                        )
                      }
                      action={
                        // ⚠️ B-2 · `roomOpen(s)` ADEMÁS del estado. Antes solo
                        // se miraba `ROOM_READY.has(b.status)`, o sea el estado
                        // de la RESERVA — que dice «esta reserva puede tener
                        // sala algún día», no «ahora». Resultado: el botón
                        // aparecía para una clase de dentro de tres semanas y
                        // el servidor la rechazaba. Es, con diferencia, la
                        // explicación más probable del «la sala está abierta
                        // desde que compro» que reportó el cliente.
                        //
                        // Con la ventana en 7 días casi no se notaba; con 10
                        // minutos sería un botón muerto casi siempre.
                        pagarObligatoria ? (
                          <Button
                            asChild
                            className="h-[38px] rounded-[8px] px-4 text-[13px] font-semibold"
                          >
                            <Link href={`/reservas/${b.id}/pagar`}>Pagar</Link>
                          </Button>
                        ) : sala ? (
                          <Button
                            asChild
                            className="h-[38px] rounded-[8px] px-4 text-[13px] font-semibold"
                          >
                            <Link href={`/room/${sala.id}`}>Entrar a sala</Link>
                          </Button>
                        ) : (
                          <Button
                            asChild
                            variant="outline"
                            className="h-[38px] rounded-[8px] px-4 text-[13px] text-[#4d4d4d]"
                          >
                            <Link href={`/reservas/${b.id}`}>Ver detalle</Link>
                          </Button>
                        )
                      }
                    />
                  );
                })}
              </ul>
            )}
          </PanelCard>

          {/* Aquí estaba «Sesiones pasadas»: las tres últimas reservas
              `completed` como filas, con su «Dejar reseña».

              Lo sustituye `HistorialCard`, más abajo, por petición del cliente
              —quiere el historial con el mismo diseño que las otras dos
              tarjetas— y porque las dos cosas juntas serían el mismo contenido
              dos veces en la misma pantalla. Es exactamente lo que ya pasó con
              «Tus últimos tutores» cuando llegó `TutoresCard` (EY-186).

              No se pierde nada por el camino: la tarjeta nueva lleva el mismo
              «Dejar reseña», el mismo aviso de «Ya dejaste tu reseña», y además
              enseña las canceladas y reembolsadas —que este bloque no miraba— y
              ocho en vez de tres. */}
        </>
      )}

      {/* L4 · A4 · «Mis academias», compacto: solo si está en la lista de
          alguna (o si la lectura falló, que se dice). El detalle y sus
          mentorías solo para alumnos viven en `/mis-academias`. */}
      {academiasDelAlumno.error ? (
        <PanelCard>
          <p className="text-[12.5px] text-[#bf3333]">
            No pudimos cargar tus academias. Recarga la página.
          </p>
        </PanelCard>
      ) : academiasDelAlumno.academias.length > 0 ? (
        <PanelCard>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <PanelCardTitle className="inline-flex items-center gap-2 text-xl">
              <Building2Icon className="size-5 text-brand" />
              Mis academias
            </PanelCardTitle>
            <Button asChild variant="outline" className="h-9 text-[13px]">
              <Link href="/mis-academias">Ver sus mentorías</Link>
            </Button>
          </div>
          <p className="mt-2 text-[12.5px] text-[#6b6b6b]">
            {academiasDelAlumno.academias.length === 1
              ? `Estás en la lista de ${academiasDelAlumno.academias[0]!.name}: ves también sus mentorías solo para alumnos.`
              : `Estás en la lista de ${academiasDelAlumno.academias.length} academias: ves también sus mentorías solo para alumnos.`}
          </p>
          {academiasDelAlumno.academias.length > 1 ? (
            <ul className="mt-3 flex flex-wrap gap-2">
              {academiasDelAlumno.academias.map((a) => (
                <li key={a.id}>
                  {/* `/academias/<slug>` es pública y sin guarda. */}
                  <Link
                    href={`/academias/${a.slug}`}
                    className="inline-flex h-8 items-center rounded-full border border-[#e0e0e0] px-3 text-[12.5px] font-medium text-[#19191f] hover:border-brand hover:text-brand"
                  >
                    {a.name}
                  </Link>
                </li>
              ))}
            </ul>
          ) : null}
        </PanelCard>
      ) : null}

      {/* EY-186 · B5.3 · El carrusel de tutores, encima de las sugerencias.

          Sustituye al bloque «Tus últimos tutores» de B1.10 (`4f56bb2`), que
          salía gratis de las reservas ya cargadas pero NO era historial:
          `.limit(3)` sobre las completadas y `.slice(0, 4)` encima. Aquí el
          orden lo calcula Postgres sobre el historial entero más la navegación.

          Sigue yendo ANTES de las sugerencias, y por el mismo motivo que
          entonces: volver con un tutor conocido es un camino más corto que
          descubrir uno nuevo, y esta pantalla ordena por lo que el alumno hará
          antes. `null` = ni historial ni catálogo, y entonces no se monta. */}
      {misTutores ? <TutoresCard data={misTutores} /> : null}

      {/* N-30 · mentorías sugeridas por sus categorías de interés. Va justo
          debajo de las reservas —lo que el alumno vino a mirar— y encima de las
          tarjetas fijas del Figma. `null` = no hay nada honesto que sugerir
          (catálogo vacío), y entonces no se monta: un carrusel vacío es peor
          que no ponerlo. */}
      {sugerencias ? <SugerenciasCard data={sugerencias} /> : null}

      {/* La tercera tarjeta que pidió el cliente: el historial de reservas con
          el mismo diseño que las dos de arriba. Va la ÚLTIMA de las tres a
          propósito — las otras dos llevan a reservar algo nuevo y esta a
          repetir, que es el camino que menos gente toma— y es la que sustituye
          al bloque «Sesiones pasadas» de más arriba.

          Las tres son las mismas que monta `/agendar`, con los mismos módulos.
          `null` = todavía no tiene ninguna reserva terminada, y entonces no se
          monta: el estado vacío de esta pantalla ya está arriba. */}
      {historial ? (
        <HistorialCard data={historial} timeZone={tz} formato={formato} />
      ) : null}

      {/* Las dos tarjetas del Figma. «Invita y gana» (US-1301) ya no depende de
          que haya una variable de campaña puesta: desde `20260911120000` las
          campañas son filas y la pantalla existe siempre, así que esta tarjeta
          se pinta siempre y no puede llevar a un `notFound()`. */}
      <ReferralCard />

      <PanelCard>
        <span className="grid size-10 place-items-center rounded-full bg-brand-muted text-brand">
          <CompassIcon className="size-5" />
        </span>
        <PanelCardTitle className="mt-4 text-xl">
          ¿Buscas algo nuevo?
        </PanelCardTitle>
        <p className="mt-1 text-[12.5px] text-[#6b6b6b]">
          Explora tutores y resultados por lo que quieres lograr.
        </p>
        <Button asChild className="mt-4 h-10">
          <Link href="/tutores">Explorar tutores</Link>
        </Button>
      </PanelCard>

      {/* SUP-01 · la salida a soporte, al final y no arriba: quien entra al
          panel viene a mirar sus mentorías, no a reportar un problema. Lleva a
          `/contacto`, que es el único buzón que existe — ver `SupportCard`. */}
      <SupportCard />
    </PanelShell>
  );
}
