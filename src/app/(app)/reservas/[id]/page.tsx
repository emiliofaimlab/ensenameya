import Link from "next/link";
import { notFound } from "next/navigation";

import {
  getFormatoHora,
  getUserTimezone,
  requireUser,
} from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";
import { PrecioEnLinea } from "@/components/precio/precio";
import {
  BOOKING_STATUS_LABEL,
  SESSION_STATUS_LABEL,
  formatSessionTime,
  tutorCards,
  bookingFormatLabel,
  puedeReagendar,
  RESERVA_COMPARTIBLE,
  reagendaPendiente,
} from "@/lib/booking";
import { CANCELLATION_POLICY as P } from "@/lib/policy";
import { parseRequirements } from "@/lib/product-requirements";
import {
  PanelCard,
  PanelCardTitle,
  PanelRow,
  PanelShell,
  StatusPill,
} from "@/components/layout/panel-shell";
import {
  AddToCalendar,
  AvisoCopiaCalendario,
} from "@/components/calendar/add-to-calendar";
import { ChatThread, type ChatMessage } from "@/components/chat/chat-thread";
import { grupalDe } from "@/components/chat/grupo";
import { MESSAGE_COLUMNS, toChatMessage } from "@/lib/chat/messages";
import { TutorSummary } from "@/components/tutor-summary";
import { RecordingLink } from "@/components/room/recording-link";
import { SessionRef } from "@/components/room/session-ref";
import { Button } from "@/components/ui/button";
import { Reagendar } from "@/components/reagendar";
import { CompartirReserva } from "@/components/compartir-reserva";
import { codigoParaCompartir } from "@/lib/referral";
import type { Database } from "@/lib/database.types";
import { roomOpen } from "@/lib/room-window";
import { reservaResenable } from "@/lib/resena";
import { ResenaAlColgar } from "./resena-al-colgar";
import { ChatPrivadoButton } from "./chat-privado-button";
import { RenunciarFechaButton } from "./renunciar-fecha-button";

type BookingStatus = Database["public"]["Enums"]["booking_status"];

/** Cuánto vale el enlace firmado de un material. Ver la carga, más abajo. */
const MATERIAL_URL_TTL = 60 * 60;

/**
 * MN-05 · Reservas cuya sala puede abrirse. `completed` entra porque el cron
 * cierra la reserva a los 10 min de acabar la clase y la sala sigue viva 7 días:
 * sin ella, el botón desaparecería justo cuando MN-05 dice que tiene que estar.
 * Misma lista, palabra por palabra, que la guarda de `join_session`.
 */
const ROOM_BOOKING = new Set<BookingStatus>([
  "confirmed",
  "in_progress",
  "completed",
]);
const CHAT_BOOKING = new Set<BookingStatus>([
  "confirmed",
  "in_progress",
  "completed",
]);

const CANCELLABLE = new Set<BookingStatus>([
  "pending_payment",
  "pending_acceptance",
  "confirmed",
]);

/**
 * M26 · lo que devuelve `politica_de_baja` (`20261017120000`); en los tipos
 * generados es `Json`. Aquí solo hace falta saber si se permite, y el motivo
 * cuando no. Los montos los pinta la pantalla de baja.
 */
type PoliticaDeBaja =
  | { permitida: false; motivo: string }
  | {
      permitida: true;
      motivo: null;
      es_tutor: boolean;
      /** El % que devuelve ESTA baja, ya decidido por la RPC (RN-37, RG-11 o RA-16). */
      pct?: number;
      /** M13 · RG-11: el tutor movió una fecha después de la inscripción y la baja devuelve el 100 %. */
      reagendada?: boolean;
      /**
       * L2 · RA-16: la academia le cambió el tutor a una reserva DE PAGO y la
       * próxima sesión no ha empezado → la baja devuelve el 100 %. Una
       * reasignada gratuita llega `false` y no ofrece nada distinto.
       */
      reasignada?: boolean;
    };

/** El motivo genérico de la RPC: con él no hay nada útil que explicar. */
const MOTIVO_GENERICO = "reserva no cancelable o inexistente";

export const metadata = { title: "Detalle de reserva · Enséñame Ya" };

/**
 * SCR-AL03 — detalle de una reserva del alumno: sus sesiones, el pago, la
 * política y el chat con el tutor (columna derecha, como el Figma). RLS hace de
 * guardia: `bookings_select_own` filtra por `student_id`, así que la reserva de
 * otro devuelve 404, no 403.
 */
export default async function BookingDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ resena?: string | string[] }>;
}) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const { user } = await requireUser();
  // Zona y formato juntos: las dos mitades de «qué hora es para quien mira»,
  // y las dos lecturas baratas — en paralelo, nunca encadenadas.
  const [tz, formato] = await Promise.all([
    getUserTimezone(),
    getFormatoHora(),
  ]);
  const supabase = await createClient();

  const { data: booking, error: bookingError } = await supabase
    .from("bookings")
    .select(
      // N-27 · `session_ref` es el "N.º de sesión" visible (`7K3M9Q-2`). Se pide
      // aquí y no se deriva: se calcula en la BD al insertar la sesión
      // (`20260817140000`) y componerlo otra vez en el cliente es la forma de
      // que un día deje de coincidir con el que el alumno tiene apuntado.
      // MN-05 · `access_opens_at`/`access_closes_at` vienen de la fila, no de
      // una fórmula repetida aquí: son la ventana de acceso a la sala (7 días
      // a cada lado desde `20260820190000`) y quien decide si el botón sirve.
      // M13 · `group_classes(…)` nombra la TABLA: la FK de `sessions` apunta
      // también a la vista `group_classes_public`, y es la tabla la que guarda
      // cuándo se reagendó la fecha y si se canceló. ⚠️ `cancel_reason` NO:
      // el lote 1 (P33) le quitó el SELECT a anon/authenticated, y pedirla
      // tumba la consulta ENTERA con 42501 (también en las 1:1).
      // L3 · `mandatory` + la academia (RA-25): la FK se NOMBRA (regla de oro
      // 10) para que una tabla puente futura no tumbe la consulta con PGRST201.
      // `academies` solo deja leer las activas: una suspendida llega `null`.
      "id, status, tutor_id, needs_reassignment, cancel_reason, student_id, product_id, total_amount, currency, num_sessions, session_duration_min, created_at, mandatory, academies!bookings_academy_id_fkey(name), products(title, tutor_id, requirements, pricing_model, status, capacity), sessions(id, start_at, end_at, status, session_ref, group_class_id, renunciada_at, access_opens_at, access_closes_at, session_reschedules(id, new_start_at, proposed_by, status), group_classes(rescheduled_at, status)), payments(status, gross_amount, currency, paid_at, refunded_amount), reviews(id)",
    )
    .eq("id", id)
    .maybeSingle();

  // Regla de oro 10: un fallo de la consulta no es «no existe».
  if (bookingError) throw bookingError;
  if (!booking) notFound();

  const sessions = [...(booking.sessions ?? [])].sort((a, b) =>
    a.start_at.localeCompare(b.start_at),
  );
  const done = sessions.filter((s) => s.status === "completed").length;
  const payment = booking.payments;
  const chatOpen = CHAT_BOOKING.has(booking.status);
  // Lo que el alumno tiene que traer. Se lee de la mentoría y no de una copia
  // congelada en la reserva a propósito: si el tutor añade «un ventilador» la
  // semana antes de la clase, quien ya reservó tiene que enterarse — es un
  // aviso operativo, no una condición económica de las que se congelan
  // (regla de oro 2, que habla del importe, no de esto).
  const requisitos = parseRequirements(booking.products?.requirements);

  // ── Material de clase (Doc 33) ────────────────────────────────────────────
  //
  // Existe porque el correo `materials_ready` lleva AQUÍ. Hasta el Doc 33 el
  // tutor podía subir material y el alumno no tenía dónde verlo: las políticas
  // de `tutor_materials` eran solo del dueño y de admin, y el bucket es
  // privado. Un correo que dice «ver el material» y lleva a una pantalla que no
  // lo enseña es exactamente lo que el pliego prohíbe, así que la política del
  // alumno y esta tarjeta entran en el mismo lote que el correo.
  //
  // Quien filtra es la RLS (`tutor_materials_select_student`): esta consulta
  // pide por producto y devuelve vacío si la política no deja ver nada. Se pide
  // sin ventana de estado a propósito — la política ya decide qué reservas
  // cuentan, y repetir aquí la lista de estados es la forma de que un día
  // dejen de coincidir.
  const { data: materiales } = booking.product_id
    ? await supabase
        .from("tutor_materials")
        .select("id, file_name, size_bytes, storage_path, created_at")
        .eq("product_id", booking.product_id)
        .order("created_at", { ascending: false })
    : { data: null };

  // El bucket es privado: el enlace se firma aquí, en el servidor, y caduca.
  // Una hora es lo que dura una sesión de mirar la pantalla; si el alumno
  // vuelve mañana, recarga y se firma otra vez.
  const conEnlace = materiales?.length
    ? await Promise.all(
        materiales.map(async (m) => {
          const { data } = await supabase.storage
            .from("tutor-materials")
            .createSignedUrl(m.storage_path, MATERIAL_URL_TTL);
          return { ...m, url: data?.signedUrl ?? null };
        }),
      )
    : [];
  // Un fichero cuya firma falló no se pinta: un enlace roto en una lista de
  // descargas se lee como «el tutor subió algo y se perdió».
  const material = conEnlace.filter((m) => m.url);

  // V-6 · aquí se pinta la ficha del tutor, no solo su nombre: esta es LA
  // pantalla de la queja («tras reservar no hay forma de llegar al tutor»).
  // `fichas` puede venir vacío si le retiraron la aprobación — `TutorSummary`
  // sabe qué hacer con eso y no enlaza a un 404.
  //
  // M26 · y en la misma tanda, la regla de la baja (ver el botón, al final):
  // no depende de nada de lo anterior, así que no alarga la cascada. Si el
  // estado ya descarta la baja, ni se pregunta.
  const [fichas, codigoRef, { data: politicaRaw }] = await Promise.all([
    tutorCards(supabase, [booking.tutor_id]),
    codigoParaCompartir(supabase, user.id),
    CANCELLABLE.has(booking.status)
      ? supabase.rpc("politica_de_baja", { p_booking: booking.id })
      : Promise.resolve({ data: null }),
  ]);
  // RA-17 · tras la baja del tutor, `tutor_id` sigue siendo el que se fue
  // hasta que la academia reasigne: no se pinta su ficha.
  const ficha = booking.needs_reassignment
    ? undefined
    : fichas.get(booking.tutor_id ?? "");
  const tutor = ficha?.displayName ?? undefined;

  // ── EY-220 · el pop-up de reseña al colgar ────────────────────────────────
  //
  // La sala (`live-room.tsx`) manda aquí con `?resena=1` al alumno que cuelga
  // en los últimos 10 min o después del fin. El parámetro solo PIDE el pop-up:
  // quien decide es esto, en servidor —es el alumno de ESTA reserva (la RLS
  // también deja leerla al tutor), no la ha reseñado ya, y la reserva es
  // reseñable (en un paquete, solo tras la última sesión). `reservaResenable`
  // es el espejo de la guarda de `submit_review`.
  const resenable = reservaResenable(booking.status, sessions);
  const yaResenada = Boolean(booking.reviews);
  const pedirResena =
    sp.resena === "1" &&
    booking.student_id === user.id &&
    !yaResenada &&
    resenable;
  // La firma sugerida, como en `/resena`: la enmascara la misma función que la
  // RPC. Solo se pide si el pop-up va a salir.
  const { data: firmaSugerida } = pedirResena
    ? await supabase.rpc("mask_person_name", {
        p_name: (user.user_metadata?.full_name as string | undefined) ?? "",
      })
    : { data: null };

  // El hilo solo se carga si el chat aplica: para una reserva cancelada sería
  // una consulta a cambio de nada.
  // G3 · el hilo del grupo (RG-13). Solo lo lee quien pagó (`puede_ver_conversacion`).
  const esGrupal = booking.products?.pricing_model === "group";
  const { data: chatGrupo, error: chatGrupoError } = esGrupal && chatOpen
    ? await supabase
        .from("conversations")
        .select("id")
        .eq("kind", "group")
        .eq("group_product_id", booking.product_id)
        .maybeSingle()
    : { data: null, error: null };

  // B4 · en una grupal el chat PRINCIPAL es el del grupo: sus mensajes y quién
  // es quién (nombre, foto, tutor) se cargan aquí, en paralelo. El 1:1 con el
  // tutor queda detrás de «Escribirle en privado», en la burbuja.
  const [grupoMsgs, inscritos] = chatGrupo
    ? await Promise.all([
        supabase
          .from("messages")
          .select(MESSAGE_COLUMNS)
          .eq("conversation_id", chatGrupo.id)
          .order("created_at"),
        supabase.rpc("inscritos_de_clase", { p_product: booking.product_id }),
      ])
    : ([null, null] as const);
  const mensajesGrupo: ChatMessage[] = (grupoMsgs?.data ?? []).map(toChatMessage);
  // P45 · si algo de esto falla, se DICE (regla de oro 10): antes la tarjeta
  // desaparecía y el alumno no sabía que existía un chat del grupo. Sin hilo
  // y sin error también es un fallo mientras la clase sigue: la reserva pagada
  // lo tiene. Con la reserva `completed` no: el hilo se purga a los 30 días
  // de la última fecha (`hilo_grupal_caducado`).
  //
  // Lote 11 (M7′) · al alumno que el tutor sacó a mitad de ciclo (M1) el hilo
  // ya no se le enseña (`puede_ver_conversacion`), y eso no es ni un fallo ni
  // el hilo purgado: tiene su propio texto. Se deduce de SUS sesiones con la
  // misma condición que `sacado_del_grupo` en SQL: una fecha suya cancelada sin
  // haber renunciado a ella y cuya clase sigue en pie. Con `chatOpen`: una
  // reserva cancelada también tiene sus fechas canceladas, y ahí manda «Esta
  // reserva está cancelada».
  const sacadoDelGrupo =
    esGrupal &&
    chatOpen &&
    sessions.some(
      (s) =>
        s.group_class_id &&
        s.status === "cancelled" &&
        !s.renunciada_at &&
        s.group_classes?.status !== "cancelled",
    );
  const chatGrupoBorrado =
    esGrupal && chatOpen && !chatGrupo && booking.status === "completed" && !sacadoDelGrupo;
  const chatGrupoNoDisponible =
    esGrupal &&
    chatOpen &&
    !sacadoDelGrupo &&
    (Boolean(chatGrupoError) ||
      (!chatGrupo && !chatGrupoBorrado) ||
      Boolean(grupoMsgs?.error) ||
      Boolean(inscritos?.error));

  // El hilo 1:1 por reserva solo se pinta en una reserva 1:1.
  const { data: msgs } = chatOpen && !esGrupal
    ? await supabase
        .from("messages")
        .select(
          "id, sender_id, body, created_at, attachment_path, attachment_name, attachment_size",
        )
        .eq("booking_id", id)
        .order("created_at")
    : { data: null };

  // M26 · el botón de baja solo sale si `politica_de_baja` la permite: es la
  // misma regla con la que `cancel_booking` decide, así que la pantalla ya no
  // ofrece una baja que después se rechaza (RG-16, clase obligatoria).
  const politica = politicaRaw as unknown as PoliticaDeBaja | null;
  // Solo el alumno: esta es su pantalla (la RLS también deja leerla al tutor,
  // y para él la RPC responde con sus propias reglas).
  const puedeDarseDeBaja = politica?.permitida === true && !politica.es_tutor;
  // M13 · RG-11: si el tutor movió una fecha después de la inscripción, la baja
  // devuelve el 100 %, y eso hay que decirlo donde se ven las fechas.
  const bajaPorReagenda =
    politica?.permitida === true && !politica.es_tutor && politica.reagendada === true;
  // L2 · RA-16: reasignada y de pago. La RPC ya devuelve el 100 %; aquí solo
  // se dice, en el mismo sitio y con la misma forma que el aviso de RG-11.
  const bajaPorReasignacion =
    politica?.permitida === true && !politica.es_tutor && politica.reasignada === true;
  // RA-16 · el % lo decide la RPC; `tutorCancels` (también 100) solo de respaldo.
  const pctReasignacion =
    (politica?.permitida === true ? politica.pct : undefined) ?? P.refundPct.tutorCancels;
  const reservaCancelada =
    booking.status === "cancelled" || booking.status === "refunded";
  // Lote 11 (M14) · con el ciclo ya empezado no hay baja (RG-16): si el tutor
  // reagendó una fecha después de la inscripción, la salida es renunciar a ESA
  // fecha. La estimación de su parte es round(gross/N), la misma cuenta que
  // `renunciar_fecha_grupal`; lo devuelto de verdad lo dice «Pago».
  const ahora = new Date();
  const cicloEmpezado = sessions.some(
    (x) => x.group_class_id && x.status !== "cancelled" && new Date(x.start_at) <= ahora,
  );
  const puedeRenunciarFechas =
    esGrupal &&
    cicloEmpezado &&
    booking.student_id === user.id &&
    (booking.status === "confirmed" || booking.status === "in_progress");
  const parteDeFecha =
    payment && booking.num_sessions > 0
      ? Math.round(payment.gross_amount / booking.num_sessions)
      : null;
  /** ¿Se le ofrece «Renunciar a esta fecha» en esta fila? `renunciar_fecha_grupal` vuelve a comprobarlo todo. */
  const renunciable = (s: (typeof sessions)[number]) =>
    puedeRenunciarFechas &&
    Boolean(s.group_class_id) &&
    s.status === "scheduled" &&
    new Date(s.start_at) > ahora &&
    Boolean(s.group_classes?.rescheduled_at) &&
    new Date(s.group_classes!.rescheduled_at!).getTime() >
      new Date(booking.created_at).getTime();
  // M28 · con quién se comparte la clase: la misma lista que alimenta el chat
  // del grupo (nombres ya enmascarados por la RPC). Si falló, no se pinta: el
  // chat ya dice que no está disponible.
  const companeros =
    esGrupal && inscritos?.data && !inscritos.error
      ? inscritos.data.filter((x) => !x.es_tutor)
      : null;
  // L3 · RA-24/25 · una clase que asigna la academia. El alumno no la reagenda
  // (`proponer_reagenda` lo rechaza igual) ni la cancela salvo la excepción
  // D-2, que ya decide `politica_de_baja`: el botón de baja sigue colgando de
  // ella y no de esta marca.
  const obligatoria = booking.mandatory;
  const academiaNombre = booking.academies?.name ?? "tu academia";
  const motivoSinBaja =
    politica && !politica.permitida && politica.motivo !== MOTIVO_GENERICO
      ? politica.motivo.charAt(0).toUpperCase() + politica.motivo.slice(1)
      : null;

  const initial: ChatMessage[] = (msgs ?? []).map((m) => ({
    id: m.id,
    senderId: m.sender_id,
    body: m.body,
    createdAt: m.created_at,
    attachment: m.attachment_path
      ? {
          path: m.attachment_path,
          name: m.attachment_name ?? "documento",
          size: m.attachment_size ?? 0,
        }
      : null,
  }));

  return (
    <PanelShell back={{ href: "/app", label: "Volver al panel" }}>
      {pedirResena ? (
        <ResenaAlColgar
          bookingId={booking.id}
          tutor={tutor ?? "tu tutor"}
          suggestedName={firmaSugerida ?? null}
        />
      ) : null}
      <div className="flex flex-col gap-1.5">
        {tutor ? <p className="text-[13px] text-[#6b6b6b]">con {tutor}</p> : null}
        {/* B1.4 · El título, a dos líneas como mucho.
            A 26 px y 375 px de ancho, uno de 38 caracteres ya ocupa dos líneas
            y el más largo del catálogo —«Química Orgánica e Intermedia:
            Descifra la Ciencia Detrás del Mundo Real»— ocupa cuatro. Cuatro
            líneas de titular empujan las sesiones y el pago fuera de la
            pantalla en la única vista donde el alumno viene a mirarlos.

            `line-clamp-2` y no un tope de caracteres, aunque la ficha lo pida
            así: un número fijo recorta igual a 375 px que a 2560, o sea que o
            deja texto colgando o corta cuando sobraba sitio. El clamp corta
            solo cuando de verdad no cabe.

            ⚠️ Y ESTO ROZA UNA DECISIÓN ANTERIOR, así que va dicho: N-12 dejó
            escrito en el detalle del TUTOR que «truncar el nombre de la
            mentoría sería esconder justo el dato que se vino a mirar». Sigue
            siendo verdad, y por eso el texto completo no desaparece: está en el
            `title`, en el `<title>` de la pestaña y en la miga. Lo que se
            recorta es cuánto ESPACIO ocupa, no el dato.

            El del tutor NO se toca: allí es `text-base` (16 px) dentro de una
            tarjeta y con `break-words`, así que no llega a hacer de muro. */}
        <h1
          className="line-clamp-2 text-[26px] font-bold tracking-tight text-[#19191f]"
          title={booking.products?.title ?? undefined}
        >
          {booking.products?.title ?? "Mentoría"}
        </h1>
        <div className="flex flex-wrap items-center gap-2.5">
          <StatusPill>{BOOKING_STATUS_LABEL[booking.status]}</StatusPill>
          {obligatoria ? (
            <StatusPill tone="blue">Clase obligatoria · {academiaNombre}</StatusPill>
          ) : null}
          <p className="text-[13px] text-[#6b6b6b]">
            {booking.products?.pricing_model === "group"
              ? booking.num_sessions > 1
                ? `Clase grupal · ${booking.num_sessions} fechas`
                : "Clase grupal"
              : bookingFormatLabel(booking.num_sessions)}
            {booking.session_duration_min
              ? ` · ${booking.session_duration_min} min`
              : ""}
            {done > 0 ? ` · ${done} completada${done === 1 ? "" : "s"}` : ""}
          </p>
        </div>
        {/* P39 · una grupal cancelada dice POR QUÉ. «Cancelada» a secas no
            distingue entre la clase que no llegó al mínimo, la que canceló el
            tutor o el equipo, y la baja propia. El texto del mínimo es el que
            escribe `cancelar_clase_grupal`; cualquier otro motivo se enseña tal
            cual (React lo escapa). */}
        {booking.status === "cancelled" && esGrupal && booking.cancel_reason ? (
          <PanelCard>
            <PanelCardTitle>
              {booking.cancel_reason === "No se alcanzó el cupo mínimo de la clase"
                ? "Se canceló la clase"
                : "Motivo de la cancelación"}
            </PanelCardTitle>
            <p className="mt-2 break-words text-[13.5px] text-[#404040]">
              {booking.cancel_reason === "No se alcanzó el cupo mínimo de la clase"
                ? "La clase no llegó al cupo mínimo 24 horas antes de la primera fecha. Te devolvemos el 100 %."
                : booking.cancel_reason}
            </p>
          </PanelCard>
        ) : null}
        {/* La confirmación se ve UNA vez; quien vuelve después a presumir la
            reserva la encuentra aquí. Solo con la reserva viva. */}
        {/* R1 · y con la mentoría publicada: una grupal que terminó se archiva
            (lote 1, M9), y la imagen y el enlace de compartir darían 404. */}
        {RESERVA_COMPARTIBLE.has(booking.status) && booking.products?.status === "active" ? (
          <CompartirReserva
            productId={booking.product_id}
            titulo={booking.products?.title ?? "Mentoría"}
            tutor={tutor ?? "mi tutor"}
            codigoRef={codigoRef}
            className="mt-1 h-10 self-start px-4 text-[13.5px]"
          />
        ) : null}
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="flex flex-col gap-5">
          {bajaPorReasignacion && !bajaPorReagenda ? (
            <PanelCard className="border-[#f5c97a] bg-[#fff8eb]">
              <p className="text-[13.5px] text-[#5c4100]">
                Tu academia cambió el tutor de esta reserva. Si prefieres no
                seguir, puedes cancelarla y te devolvemos el{" "}
                {pctReasignacion} %.
              </p>
              <Button
                asChild
                variant="outline"
                className="mt-3 h-10 rounded-[8px] px-4 text-[13.5px] text-[#262626]"
              >
                <Link href={`/reservas/${booking.id}/cancelar`}>Cancelar reserva</Link>
              </Button>
            </PanelCard>
          ) : null}
          {bajaPorReagenda ? (
            <PanelCard className="border-[#f5c97a] bg-[#fff8eb]">
              <p className="text-[13.5px] text-[#5c4100]">
                El tutor cambió la hora de una fecha. Si la nueva hora no te
                sirve, puedes darte de baja y te devolvemos el 100 %.
              </p>
              <Button
                asChild
                variant="outline"
                className="mt-3 h-10 rounded-[8px] px-4 text-[13.5px] text-[#262626]"
              >
                <Link href={`/reservas/${booking.id}/cancelar`}>Darme de baja</Link>
              </Button>
            </PanelCard>
          ) : null}
          <PanelCard>
            <PanelCardTitle>Sesiones</PanelCardTitle>
            {sessions.length === 0 ? (
              <p className="mt-4 text-[13px] text-[#6b6b6b]">
                Las sesiones se agendan cuando el tutor acepta la reserva.
              </p>
            ) : (
              <>
                {/* El aviso de EY-188 vive AQUÍ, una sola vez, y no dentro de
                    cada `AddToCalendar`: en un paquete de 8 clases el alumno
                    leía ocho copias del mismo párrafo, y vale para todas. */}
                <AvisoCopiaCalendario className="mt-1.5" />
                <ul className="mt-3.5 divide-y divide-[#e0e0e0]">
                  {sessions.map((s, i) => (
                    <li
                      key={s.id}
                      className="flex flex-wrap items-center justify-between gap-3 py-3.5 first:pt-0 last:pb-0"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-[#19191f]">
                          {s.group_class_id
                            ? `Fecha ${i + 1} de ${sessions.length}`
                            : `Sesión ${i + 1}`}
                        </p>
                        <p className="text-[13px] text-[#6b6b6b] first-letter:uppercase">
                          {formatSessionTime(s.start_at, tz, formato)} · tu hora local
                        </p>
                        {/* N-27 · el número que se dicta por teléfono. NO es un
                            código interno de los que barre M-06: los `RN-xx` y
                            `US-xx` no significan nada para un alumno, este lo pidió
                            el cliente para poder seguir una clase y su cobro. El
                            "Sesión 1 · 2 · 3" de arriba se queda porque es el
                            ordinal dentro del paquete y sigue valiendo para las
                            reservas anteriores a la migración, que no tienen
                            número (`SessionRef` devuelve null y no pinta nada). */}
                        <SessionRef nro={s.session_ref} className="mt-1" />
                        {/* M13 · una fecha grupal que cambió o se canceló dice
                            por qué. El dinero no se calcula aquí: lo devuelto
                            lo dice la fila «Reembolsado» de «Pago». */}
                        {s.group_class_id &&
                        s.status !== "cancelled" &&
                        s.group_classes?.rescheduled_at &&
                        new Date(s.group_classes.rescheduled_at).getTime() >
                          new Date(booking.created_at).getTime() ? (
                          <p className="mt-1 text-[12.5px] text-[#6b6b6b]">
                            El tutor cambió la hora de esta fecha después de tu
                            inscripción.
                            {renunciable(s)
                              ? " Si la nueva hora no te sirve, puedes renunciar a esta fecha y te devolvemos su parte."
                              : null}
                          </p>
                        ) : null}
                        {s.group_class_id &&
                        s.status === "cancelled" &&
                        !reservaCancelada ? (
                          <p className="mt-1 break-words text-[12.5px] text-[#6b6b6b]">
                            {/* La fecha de la CLASE cancelada (la canceló el
                                tutor) o solo la tuya (M1: te sacó del resto
                                del ciclo y la clase sigue). */}
                            {s.renunciada_at
                              ? "Renunciaste a esta fecha porque el tutor cambió la hora; lo devuelto está en \"Pago\"."
                              : s.group_classes?.status === "cancelled"
                              ? "El tutor canceló esta fecha. Te devolvimos la parte de esta fecha; el total devuelto está en \"Pago\"."
                              : "El tutor te dio de baja del resto del ciclo: te devolvimos las fechas que faltaban; el total devuelto está en \"Pago\"."}
                          </p>
                        ) : null}
                      </div>
                      <div className="flex flex-col items-end gap-1.5">
                        <StatusPill>
                          {SESSION_STATUS_LABEL[s.status] ?? s.status}
                        </StatusPill>
                        {/* El gate real de la ventana (RN-18) lo pone el server;
                            la sala muestra la cuenta regresiva. Aquí solo se
                            decide si enseñar el botón. */}
                        {ROOM_BOOKING.has(booking.status) && roomOpen(s) ? (
                          <Button
                            asChild
                            className="h-10 rounded-[8px] px-4 text-[13.5px] font-semibold"
                          >
                            <Link href={`/room/${s.id}`}>Entrar a sala</Link>
                          </Button>
                        ) : null}
                        {/* US-1802 · la grabación vive 30 días desde la clase. El
                            nº de sesión viaja con el botón: una grabación se
                            reclama por correo ("la de la 7K3M9Q-2") y el uuid de
                            la URL no sirve para eso.
                            A6 · RG-12: la grabación de la fecha la ven todos los
                            inscritos, también quien faltó (`no_show`). La guarda
                            B1 del endpoint solo rechaza `cancelled`. */}
                        {renunciable(s) && parteDeFecha !== null && payment ? (
                          <RenunciarFechaButton
                            sessionId={s.id}
                            parte={parteDeFecha}
                            currency={payment.currency}
                          />
                        ) : null}
                        {s.status === "completed" ||
                        (s.group_class_id && s.status === "no_show") ? (
                          <RecordingLink sessionId={s.id} nroSesion={s.session_ref} />
                        ) : null}
                        {/* Un evento de calendario es una CLASE, no una reserva:
                            por eso va aquí, en la fila de cada sesión, y no una
                            vez arriba. Fuera de las canceladas, que no van a
                            existir. */}
                        {s.status !== "cancelled" ? (
                          <AddToCalendar
                            sessionId={s.id}
                            titulo={booking.products?.title ?? "Mentoría"}
                            inicio={s.start_at}
                            fin={s.end_at}
                            conAviso={false}
                          />
                        ) : null}
                      </div>
                      <Reagendar
                        sessionId={s.id}
                        soy="student"
                        // RG-11 · en una grupal la hora solo la mueve el tutor
                        // (y `proponer_reagenda` lo rechaza igual).
                        // L3 · RA-24: tampoco en una obligatoria. Lo que le
                        // proponga el tutor o la academia sí lo responde.
                        puedeProponer={
                          !s.group_class_id &&
                          !obligatoria &&
                          puedeReagendar(booking.status, s)
                        }
                        pendiente={reagendaPendiente(s.session_reschedules)}
                        tz={tz}
                        formato={formato}
                        // M28 · en una grupal la baja va abajo («Darme de
                        // baja»): aquí saldría un segundo botón al lado.
                        cancelarHref={
                          !s.group_class_id &&
                          sessions.length === 1 &&
                          s.status === "scheduled" &&
                          puedeDarseDeBaja
                            ? `/reservas/${booking.id}/cancelar`
                            : null
                        }
                      />
                    </li>
                  ))}
                </ul>
              </>
            )}
          </PanelCard>

          {/* Requerimientos de sesión — lo que el alumno tiene que traer.

              Va DEBAJO de las sesiones y por encima del pago: quien abre esta
              pantalla el día antes de la clase viene a mirar la hora y el botón
              de la sala, y lo siguiente que necesita saber es si le falta algo.
              El pago ya está hecho y puede esperar un scroll más.

              Sin requisitos no se pinta la tarjeta: una sección "no necesitas
              nada" no es información, es ruido en una pantalla que ya tiene
              sesiones, pago, política y chat. */}
          {requisitos.length > 0 ? (
            <PanelCard>
              <PanelCardTitle>Qué necesitas para la sesión</PanelCardTitle>
              <p className="mt-1.5 text-[13px] text-[#6b6b6b]">
                Lo pide tu tutor para esta mentoría. Tenlo listo antes de entrar
                a la sala.
              </p>
              <ul className="mt-3.5 flex flex-col gap-2.5">
                {requisitos.map((r, i) => (
                  <li key={`${i}-${r}`} className="flex items-start gap-2.5">
                    <span className="mt-[7px] size-1.5 shrink-0 rounded-full bg-brand" />
                    <span className="text-[13.5px] text-[#404040]">{r}</span>
                  </li>
                ))}
              </ul>
            </PanelCard>
          ) : null}

          {/* Material de clase. Va DESPUÉS de los requisitos y antes del pago,
              por el mismo motivo que ellos: quien abre esto el día antes viene
              a preparar la clase, no a revisar la factura.

              Sin material no se pinta la tarjeta — una sección vacía que diga
              «tu tutor no ha subido nada» es ruido, y encima suena a reproche. */}
          {material.length > 0 ? (
            <PanelCard>
              <PanelCardTitle>Material de clase</PanelCardTitle>
              <p className="mt-1.5 text-[13px] text-[#6b6b6b]">
                Lo subió tu tutor para esta mentoría.
              </p>
              <ul className="mt-3.5 flex flex-col gap-2.5">
                {material.map((m) => (
                  <li key={m.id} className="flex items-baseline justify-between gap-3">
                    <a
                      href={m.url ?? "#"}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[13.5px] text-brand-foreground underline underline-offset-2"
                    >
                      {m.file_name}
                    </a>
                    <span className="shrink-0 text-[12px] text-[#8b93a3]">
                      {Math.max(1, Math.round(m.size_bytes / 1024))} KB
                    </span>
                  </li>
                ))}
              </ul>
            </PanelCard>
          ) : null}

          <PanelCard>
            <PanelCardTitle>Pago</PanelCardTitle>
            <dl className="mt-3.5 flex flex-col gap-3">
              {/* Una fila de `dl` es UNA línea, así que aquí va la versión de
                  una línea: «≈ 4.380 CLP (12,00 US$)». El dólar entre paréntesis
                  y no en una segunda línea, pero va — es lo que se cobró. */}
              <PanelRow
                label="Total"
                value={
                  <PrecioEnLinea
                    amountMinor={booking.total_amount}
                    currency={booking.currency}
                  />
                }
              />
              {payment?.paid_at ? (
                <PanelRow
                  label="Pagado el"
                  value={new Date(payment.paid_at).toLocaleDateString("es", {
                    day: "numeric",
                    month: "short",
                    year: "numeric",
                    timeZone: tz,
                  })}
                />
              ) : null}
              {payment && payment.refunded_amount > 0 ? (
                <PanelRow
                  label="Reembolsado"
                  value={
                    <PrecioEnLinea
                      amountMinor={payment.refunded_amount}
                      currency={payment.currency}
                    />
                  }
                />
              ) : null}
            </dl>
            {/* El Figma muestra "Visa ···· 4242" y "Ver recibo": la tarjeta
                usada no se guarda en `payments` (card-on-file es opcional,
                US-607) y no hay recibo que enlazar hasta que EP-20 conecte un
                PSP real. */}
          </PanelCard>

          {/* La reserva existe pero nunca se cobró: sin esto el horario se
              quedaba retenido y lo único ofrecido era cancelarla (12-ago).

              N-37 · el formulario de Stripe ya NO se monta aquí dentro. Cobrar
              en mitad de la ficha —con cabecera, menú lateral, pie y chat
              alrededor— era la segunda experiencia de pago del producto, y el
              cliente pidió justo lo contrario: «el checkout tiene que estar lo
              más aislado posible». El botón lleva a `/reservas/<id>/pagar`, que
              comparte layout con el checkout de una reserva nueva. */}
          {booking.status === "pending_payment" ? (
            <PanelCard>
              <PanelCardTitle>Termina tu pago</PanelCardTitle>
              <p className="mt-3.5 text-sm text-[#6b6b6b]">
                {/* L3 · una obligatoria sin pagar NO caduca
                    (`expire_stale_bookings` la excluye): decir que «se libera
                    sola» sería mentira. */}
                {obligatoria
                  ? `${academiaNombre === "tu academia" ? "Tu academia" : academiaNombre} te asignó este horario. Tus sesiones ya están apartadas; solo falta el pago.`
                  : "Tu horario está reservado, pero el pago quedó a medias. La reserva se libera sola si no se completa."}
              </p>
              <Button
                asChild
                className="mt-3.5 h-10 rounded-[8px] px-4 text-[13.5px] font-semibold"
              >
                <Link href={`/reservas/${booking.id}/pagar`}>Pagar ahora</Link>
              </Button>
            </PanelCard>
          ) : null}

          {/* EY-220 · `resenable` y no `completed` a secas: quien pulsa «Más
              tarde» al colgar tiene que poder volver aquí sin esperar al cron
              que cierra la reserva (fin + 10 min, cada 5). */}
          {resenable ? (
            <PanelCard>
              <PanelCardTitle>Tu reseña</PanelCardTitle>
              <p className="mt-3.5 text-sm text-[#6b6b6b]">
                Cuenta cómo te fue: ayuda a otros alumnos a elegir.
              </p>
              <Button
                asChild
                className="mt-3.5 h-10 rounded-[8px] px-4 text-[13.5px] font-semibold"
              >
                <Link href={`/reservas/${booking.id}/resena`}>Dejar reseña</Link>
              </Button>
            </PanelCard>
          ) : null}
        </div>

        {/* La rejilla tiene DOS columnas: tutor y chat van juntos en un mismo
            hijo o el chat cae en la fila 2 de la columna izquierda. */}
        <div className="flex flex-col gap-5">
          {/* V-6 · Encima del chat y no debajo: quien abre esta pantalla para
              escribirle primero quiere saber a quién. Sin `chatHref` — el hilo
              está justo aquí abajo, y un botón «Escribirle» que baja tres
              centímetros es ruido. */}
          <TutorSummary tutor={ficha} />

          {/* M28 · con quién se comparte la clase, encima del chat del grupo. */}
          {companeros ? (
            <PanelCard>
              <PanelCardTitle className="text-base">
                Con quién compartes la clase · {companeros.length}
                {booking.products?.capacity ? ` de ${booking.products.capacity}` : ""}
              </PanelCardTitle>
              <ul className="mt-2.5 flex flex-col gap-1 text-[13px] text-[#404040]">
                {companeros.map((c) => (
                  <li key={c.user_id}>{c.nombre}</li>
                ))}
              </ul>
            </PanelCard>
          ) : null}

          {/* B4 · en una grupal manda el chat del GRUPO: es donde están el
              tutor y los demás inscritos, y antes salía como un enlace pequeño
              mientras el privado ocupaba la tarjeta grande. El privado sigue
              existiendo, debajo y en la burbuja. */}
          {esGrupal ? (
            <>
              <PanelCard className="flex flex-col gap-3">
                <PanelCardTitle className="text-base">Chat del grupo</PanelCardTitle>
                {chatGrupoNoDisponible ? (
                  // P45 · nunca desaparecer en silencio.
                  <p className="rounded-lg border border-dashed p-6 text-center text-[13px] text-[#6b6b6b]">
                    El chat no está disponible. Vuelve a intentarlo en unos minutos.
                  </p>
                ) : sacadoDelGrupo ? (
                  // Lote 11 (M7′) · el sacado ya no lee el hilo del grupo.
                  <p className="rounded-lg border border-dashed p-6 text-center text-[13px] text-[#6b6b6b]">
                    Ya no formas parte de este grupo: el tutor te dio de baja del
                    resto del ciclo, así que ya no puedes leer su chat.
                  </p>
                ) : chatGrupoBorrado ? (
                  <p className="rounded-lg border border-dashed p-6 text-center text-[13px] text-[#6b6b6b]">
                    El chat del grupo se borra 30 días después de la última fecha de la clase.
                  </p>
                ) : chatOpen && chatGrupo ? (
                  <ChatThread
                    formato={formato}
                    timeZone={tz}
                    conversationId={chatGrupo.id}
                    currentUserId={user.id}
                    initialMessages={mensajesGrupo}
                    grupal={grupalDe(inscritos?.data)}
                  />
                ) : (
                  <p className="rounded-lg border border-dashed p-6 text-center text-[13px] text-[#6b6b6b]">
                    {/* P11 · una reserva cancelada no va a confirmarse. */}
                    {reservaCancelada
                      ? "Esta reserva está cancelada: el chat ya no está disponible."
                      : "El chat se habilita cuando la reserva esté confirmada."}
                  </p>
                )}
              </PanelCard>
              {chatOpen ? (
                <PanelCard className="flex items-center justify-between gap-3">
                  <p className="text-[13px] text-[#474747]">
                    ¿Algo solo para el tutor?
                  </p>
                  <ChatPrivadoButton bookingId={booking.id} />
                </PanelCard>
              ) : null}
            </>
          ) : (
          <PanelCard className="flex flex-col gap-3">
            <PanelCardTitle className="text-base">
              {tutor ? `Chat con ${tutor}` : "Chat con el tutor"}
            </PanelCardTitle>
            {chatOpen ? (
              <ChatThread
                formato={formato}
                timeZone={tz}
                bookingId={booking.id}
                currentUserId={user.id}
                firstSessionAt={sessions[0]?.start_at ?? null}
                initialMessages={initial}
              />
            ) : (
              <p className="rounded-lg border border-dashed p-6 text-center text-[13px] text-[#6b6b6b]">
                {reservaCancelada
                  ? "Esta reserva está cancelada: el chat ya no está disponible."
                  : "El chat se habilita cuando la reserva esté confirmada."}
              </p>
            )}
            {/* "Descargar conversación" del Figma depende de US-1703 (`EY-76`),
                reabierta el 17-jul: la retención del chat sigue sin decidirse. */}
          </PanelCard>
          )}
        </div>
      </div>

      {/* ⚠️ LA POLÍTICA DE CANCELACIÓN, AL FINAL Y FUERA DE LA REJILLA.

          Estaba en la columna izquierda, entre el pago y la reseña. Ahí es un
          bloque de texto fijo —los plazos de RN-37, que no cambian por reserva—
          empujando hacia abajo la única parte viva de la pantalla: el chat con
          el tutor. Al sacarla de la rejilla, la fila que comparten las dos
          columnas la marcan las sesiones y el pago, y el hilo gana todo el alto
          que ocupaba este párrafo.

          Los plazos siguen leyéndose de `lib/policy.ts` (RN-37) y no escritos
          aquí, que es lo que mantiene esta tarjeta y las páginas legales
          diciendo lo mismo. El botón, desde M26, lo decide `politica_de_baja`. */}
      <PanelCard>
        <PanelCardTitle>Política de cancelación</PanelCardTitle>
        {/* L3 · RA-24: en una obligatoria los plazos de RN-37 no aplican al
            alumno; contárselos sería ofrecerle una baja que no existe. Si la
            excepción D-2 la deja cancelar, vuelve el texto de siempre + el
            aviso de arriba. */}
        {obligatoria && !puedeDarseDeBaja ? (
          <p className="mt-3.5 text-sm text-[#6b6b6b]">
            Esta clase la asigna {academiaNombre}: no puedes cancelarla ni
            cambiarle la hora desde aquí. Si necesitas un cambio, habla con tu
            academia.
          </p>
        ) : bajaPorReasignacion && !bajaPorReagenda ? (
          // RA-16 / D-2 · la academia cambió el tutor: la baja devuelve lo
          // que diga `politica_de_baja`, no los plazos de RN-37 (que con
          // menos de 24 h prometerían un reembolso parcial que no aplica).
          <p className="mt-3.5 text-sm text-[#6b6b6b]">
            Tu academia cambió el tutor de esta reserva: si cancelas antes de
            que empiece la próxima sesión, te devolvemos el{" "}
            {pctReasignacion} %.
          </p>
        ) : esGrupal ? (
          // RG-16 y RG-11 · en una grupal los plazos se cuentan desde la
          // primera fecha, y hay dos reglas que en 1:1 no existen.
          <p className="mt-3.5 text-sm text-[#6b6b6b]">
            Cancela con {P.cutoffHours} h o más antes de la primera fecha y
            recibe {P.refundPct.studentEarly} % de reembolso. Con menos de{" "}
            {P.cutoffHours} h, el reembolso es del {P.refundPct.studentLate} %.
            Una vez empezada la clase ya no puedes darte de baja. Si el tutor
            cambia una fecha después de tu inscripción, te devolvemos el{" "}
            {P.refundPct.studentEarly} %. Si cancela el tutor,{" "}
            {P.refundPct.tutorCancels} %.
          </p>
        ) : (
          <p className="mt-3.5 text-sm text-[#6b6b6b]">
            Cancela con {P.cutoffHours} h o más de anticipación y recibe{" "}
            {P.refundPct.studentEarly} % de reembolso. Con menos de{" "}
            {P.cutoffHours} h, el reembolso es del {P.refundPct.studentLate} %. Si
            cancela el tutor, {P.refundPct.tutorCancels} %.
          </p>
        )}
        {motivoSinBaja && !obligatoria ? (
          <p className="mt-3.5 text-[13px] text-[#6b6b6b]">{motivoSinBaja}.</p>
        ) : null}
        {puedeDarseDeBaja ? (
          <Button
            asChild
            variant="outline"
            className="mt-3.5 h-10 rounded-[8px] px-4 text-[13.5px] text-[#262626]"
          >
            <Link href={`/reservas/${booking.id}/cancelar`}>
              {booking.products?.pricing_model === "group"
                ? "Darme de baja"
                : "Cancelar reserva"}
            </Link>
          </Button>
        ) : null}
      </PanelCard>
    </PanelShell>
  );
}
