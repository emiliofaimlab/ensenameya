"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { PaperclipIcon } from "lucide-react";

import { createClient } from "@/lib/supabase/client";
import {
  FORMATO_POR_DEFECTO,
  opcionesDeHora,
  type FormatoHora,
} from "@/lib/hora";
import { cn } from "@/lib/utils";
import { initialsFrom, storageUrl } from "@/lib/catalog/format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  ATTACHMENT_TYPES,
  attachmentUrl,
  humanSize,
  uploadAttachment,
  uploadGroupAttachment,
  type Attachment,
} from "@/lib/chat/attachments";
import {
  MESSAGE_COLUMNS,
  toChatMessage,
  type ChatMessage,
  type MessageRow,
} from "@/lib/chat/messages";
import {
  cupoConsulta,
  quedanLabel,
  TOPE_POR_LADO,
} from "@/lib/chat/limits";
import type { GrupalChat, MiembroGrupo } from "./grupo";
import { asRpc } from "./rpc";
import { ReportConversation } from "./report-conversation";
import { ProponerClase, TarjetaDePropuesta } from "./propuesta-de-clase";
import type { CounterpartRole } from "./types";
import { markConversationRead, useOpenThread } from "./unread";
import { useAcademiaQueLee } from "./academia-que-lee";

export type { ChatMessage } from "@/lib/chat/messages";

/**
 * Las URL del mensaje, pulsables. Solo `http(s)://` y `www.`: nada de
 * `javascript:` ni esquemas raros, que el texto lo escribe la otra parte. La
 * puntuación final («mira esto: https://x.com.») se queda fuera del enlace.
 */
function conEnlaces(texto: string) {
  return texto.split(/((?:https?:\/\/|www\.)\S+)/gi).map((trozo, i) => {
    if (i % 2 === 0) return trozo; // split con grupo: impares = coincidencias
    const url = trozo.replace(/[.,;:!?)\]]+$/, "");
    const resto = trozo.slice(url.length);
    return (
      <span key={i}>
        <a
          href={url.startsWith("www.") ? `https://${url}` : url}
          target="_blank"
          rel="noopener noreferrer nofollow"
          className="underline underline-offset-2"
        >
          {url}
        </a>
        {resto}
      </span>
    );
  });
}

/** Adjunto: el bucket es privado, así que la URL se firma al hacer clic. */
function AttachmentLink({ a, mine }: { a: Attachment; mine: boolean }) {
  const [busy, setBusy] = useState(false);

  async function open() {
    // El bucket es privado, así que hay que firmar la URL y eso es asíncrono.
    // Para cuando llega, el clic ya no cuenta como gesto del usuario y el
    // navegador bloquea la pestaña. Se abre YA, en blanco, y se le pone la URL
    // al volver. (`noopener` no vale aquí: hace que window.open devuelva null,
    // así que el aislamiento se consigue anulando `opener` a mano.)
    const w = window.open("", "_blank");
    if (w) w.opener = null;

    setBusy(true);
    const url = await attachmentUrl(a.path);
    setBusy(false);

    if (!url) {
      w?.close();
      toast.error("No se pudo abrir el archivo.");
      return;
    }
    if (w) w.location.replace(url);
    else window.location.href = url; // pestañas bloqueadas: mismo destino
  }

  return (
    <button
      type="button"
      onClick={open}
      disabled={busy}
      className={cn(
        "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-opacity hover:opacity-80",
        mine ? "bg-background/15" : "bg-background",
      )}
    >
      <PaperclipIcon className="size-4 shrink-0" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-medium">{a.name}</span>
        <span className="block text-[11px] opacity-70">
          {busy ? "Abriendo…" : humanSize(a.size)}
        </span>
      </span>
    </button>
  );
}

/**
 * El hilo 1:1 — el mismo componente para los cinco sitios donde vive (la
 * bandeja, `/chat/[id]`, la sala, la ficha de la reserva del alumno y la del
 * tutor).
 *
 * ── M-12 · QUÉ CAMBIÓ ───────────────────────────────────────────────────────
 * El hilo ya no es "el chat de una reserva" sino la conversación entre dos
 * personas, exista reserva o no. En consecuencia:
 *
 *  · **Se acabó la ventana de RN-41** (2 días antes de la 1ª sesión). No es que
 *    se haya quitado: es que dejó de poder existir. Si el alumno puede escribir
 *    desde la ficha pública del tutor, un candado que solo mira reservas no
 *    cierra nada — solo lograría que el mismo hilo acepte mensajes en un sitio
 *    y los rechace en otro. Por eso ya no se pinta el cartel de "el chat se abre
 *    2 días antes".
 *  · **`firstSessionAt` sigue en las props y ya no se usa.** Lo pasan cuatro
 *    páginas que no son de este carril (`/reservas/[id]`, `/tutor/reservas/[id]`
 *    y la sala); quitarlo de la firma las rompería sin que lo viera ningún
 *    typecheck. Se acepta y se ignora, hasta que esas páginas se limpien.
 *  · **`bookingId` pasó de identidad a contexto.** Si viene, el mensaje se
 *    etiqueta con esa reserva (retención de 30 días por mensaje, adjuntos
 *    permitidos, carpeta de Storage). Si no viene, es una consulta previa a la
 *    compra: sin adjuntos y con topes, los dos impuestos en el servidor.
 *
 * ── MN-06 · Y AHORA EL HILO PUEDE SER DE SOLO LECTURA ───────────────────────
 * El cliente cerró el chat previo a la compra (P-1, 20-ago). Los hilos que ya
 * existían NO se borran: se quedan visibles y sin cuadro de texto. Eso obliga a
 * distinguir tres estados donde antes había dos, y la diferencia entre dos de
 * ellos NO se puede deducir aquí:
 *
 *   · `hasBooking` true                  → hilo de cliente: adjuntos, sin topes.
 *   · `hasBooking` false + `canChat` true → checkout en curso (la reserva vive
 *     en `pending_payment` unos 7 min). Se escribe, sin adjuntos y con topes.
 *   · `canChat` false                    → solo lectura: hilo previo a MN-06, o
 *     par cuya única reserva se canceló.
 *
 * Los dos últimos llegan con el MISMO `hasBooking` y con `bookingId` puesto, así
 * que `canChat` lo dice el servidor (`pair_can_chat`, la misma función que
 * rechaza el envío). Un cuadro de texto que traga lo escrito para devolver un
 * error rojo es peor que uno que no está.
 *
 * ── 28-AGO · Y EL TOPE SE DICE EN NÚMEROS, Y SE CUENTA ──────────────────────
 * Hasta hoy la pantalla decía «el número de mensajes es limitado» y no decía
 * cuál. El cliente pidió lo contrario: «dejar claro cuál es el límite». Ahora la
 * línea de abajo del hilo lleva el número y, cuando se sabe de qué lado se mira
 * (`counterpartRole`), lo que queda; y al agotarse, el cuadro de texto se
 * cambia por la explicación de cómo se sigue, que es reservar.
 *
 * ⚠️ **Los topes son DOS y son solo del alumno**, no «5 de cada lado» —ver
 * `@/lib/chat/limits`, que es donde están los números y el porqué de cada uno—.
 * Al tutor no se le cuenta nada, así que a él se le dice la regla del otro lado
 * y nunca un contador.
 *
 * ⚠️ **La cuenta sale del hilo ya cargado, sin una sola consulta más.** Es una
 * comodidad, no un candado: quien impide el mensaje número 21 sigue siendo
 * `send_conversation_message`, y el `toast` con su mensaje sigue ahí para
 * cuando la cuenta de aquí se quede corta.
 */
/**
 * Cada cuánto se pregunta por mensajes nuevos aunque el socket diga estar vivo.
 * Es el peor caso de retraso con el socket muerto en silencio (antes, ~50 s).
 */
const SONDEO_MS = 4000;

/**
 * P28 · La clave del día LOCAL de un instante (`2026-10-16`). `en-CA` porque
 * es el único locale que formatea así de serie; sin `timeZone` (la burbuja)
 * vale la del navegador, que es la misma con la que se pinta la hora.
 */
function claveDia(iso: string | number, timeZone?: string): string {
  return new Date(iso).toLocaleDateString("en-CA", { timeZone });
}

/**
 * P28 · El texto del separador: «Hoy», «Ayer» o «Jueves, 16 de octubre». En
 * un ciclo de varias semanas la hora sola no dice de qué clase es un mensaje.
 */
function etiquetaDia(iso: string, timeZone?: string): string {
  const dia = claveDia(iso, timeZone);
  const ahora = Date.now();
  if (dia === claveDia(ahora, timeZone)) return "Hoy";
  if (dia === claveDia(ahora - 86_400_000, timeZone)) return "Ayer";
  const texto = new Date(iso).toLocaleDateString("es", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone,
  });
  return texto.charAt(0).toUpperCase() + texto.slice(1);
}

/**
 * M31 · Quién firma un mensaje ajeno en el chat del grupo: foto (o iniciales),
 * nombre e insignia «Tutor». Sin miembro, en un mensaje que ya estaba al abrir
 * el hilo, es que se fue del grupo; en uno que llega en vivo puede ser alguien
 * que se inscribió después de cargar la lista: ese firma «Participante».
 */
function AutorDeGrupo({ miembro, seFue }: { miembro: MiembroGrupo | undefined; seFue: boolean }) {
  if (!miembro) {
    return (
      <span className="mb-0.5 text-[11px] font-semibold text-muted-foreground italic">
        {seFue ? "Ya no está en el grupo" : "Participante"}
      </span>
    );
  }
  const foto = storageUrl("avatars", miembro.avatarPath);
  return (
    <span className="mb-0.5 inline-flex items-center gap-1.5 text-[11px] font-semibold text-muted-foreground">
      <span className="grid size-5 shrink-0 place-items-center overflow-hidden rounded-full bg-[#e0eeff] text-[9px] font-semibold text-brand">
        {foto ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={foto} alt="" className="size-5 object-cover" />
        ) : (
          initialsFrom(miembro.nombre)
        )}
      </span>
      {miembro.nombre}
      {miembro.esTutor ? (
        <span className="rounded-full bg-brand-muted px-1.5 py-px text-[10px] font-semibold text-brand-foreground">
          Tutor
        </span>
      ) : null}
    </span>
  );
}

export function ChatThread({
  conversationId: conversationIdProp,
  bookingId,
  currentUserId,
  initialMessages,
  fill,
  sinAvisoDeRetencion,
  hasBooking,
  canChat,
  counterpartRole,
  reservarHref,
  blocked,
  visible = true,
  onIncoming,
  formato = FORMATO_POR_DEFECTO,
  timeZone,
  grupal,
}: {
  /** El hilo. Lo pasan las pantallas nuevas (bandeja, `/chat/[id]`). */
  conversationId?: string;
  /**
   * La reserva desde la que se escribe, si la hay. Las pantallas viejas solo
   * pasan esto: la conversación se resuelve aquí dentro.
   */
  bookingId?: string;
  currentUserId: string;
  /**
   * ⚠️ Aceptado por compatibilidad y sin efecto: ver la nota de arriba sobre
   * RN-41. No se destructura para que no parezca que se usa.
   */
  firstSessionAt?: string | null;
  initialMessages: ChatMessage[];
  /** En la sala (LV01) el hilo ocupa el alto de su columna; suelto, no. */
  fill?: boolean;
  /** Oculta el aviso de retención: solo la sala, que ya lo tiene en la ficha. */
  sinAvisoDeRetencion?: boolean;
  /**
   * 12 h o 24 h (`ey-h12`) para la hora de cada mensaje. La resuelve en
   * SERVIDOR quien monte el hilo: leer la cookie aquí dejaría el primer
   * render con el formato de por defecto y lo cambiaría al hidratar.
   *
   * Opcional —y 24 h si falta— porque este componente lo montan cinco sitios,
   * uno de ellos dentro de una burbuja de cliente: sin valor por defecto, el
   * que se olvide no compila, y esto es una marca de tiempo, no una promesa.
   */
  formato?: FormatoHora;
  /**
   * Zona del usuario, resuelta en SERVIDOR como `formato`. Sin ella el servidor
   * (UTC en Vercel) y el navegador pintan horas distintas: React #418 al
   * hidratar, y la hora UTC en pantalla hasta el siguiente render. Falta solo
   * en la burbuja, que monta el hilo en cliente y no hidrata.
   */
  timeZone?: string;
  /** ¿El par ya compró? Decide los adjuntos y el aviso de los topes. */
  hasBooking?: boolean;
  /**
   * MN-06 · ¿se puede escribir? Lo pasan las pantallas que pueden toparse con
   * un hilo cerrado: la bandeja y `/chat/[id]`.
   *
   * ⚠️ `undefined` significa «sí», y no es pereza. Las otras tres pantallas
   * (`/reservas/[id]`, `/tutor/reservas/[id]` y la sala) solo montan el chat
   * para reservas `confirmed | in_progress | completed`, que están todas dentro
   * de `pair_has_booking` — desde ahí es IMPOSIBLE llegar a un hilo cerrado. Son
   * ficheros de otros carriles y añadirles una prop obligatoria las rompería sin
   * que lo viera ningún typecheck.
   */
  canChat?: boolean;
  /**
   * Qué es el OTRO en este hilo, y por tanto qué soy yo: `"tutor"` significa
   * que quien mira es el alumno.
   *
   * ⚠️ Hace falta porque **los topes de la consulta previa son solo del
   * alumno** (`send_conversation_message` los aplica dentro de
   * `if v_uid = v_c.student_id`). Sin saber de qué lado se mira, el contador le
   * diría al tutor que le quedan 3 mensajes cuando en realidad no tiene tope
   * ninguno — que es la versión con números del mismo texto vago que había
   * antes, y peor, porque un número se cree.
   *
   * `undefined` = «no me lo han dicho»: entonces no se cuenta nada, no se
   * bloquea nada y el aviso se queda en la regla general. Lo pasan las dos
   * pantallas que alcanzan un hilo sin compra (la bandeja y `/chat/[id]`); las
   * otras tres solo montan hilos de reservas confirmadas, donde no hay topes.
   */
  counterpartRole?: CounterpartRole;
  /**
   * A dónde mandar a quien no puede escribir todavía. Solo tiene sentido cuando
   * el otro es el TUTOR (el alumno no vende nada): las pantallas que lo saben lo
   * pasan, las demás no, y entonces el aviso se queda sin enlace.
   */
  reservarHref?: string;
  /** Bloqueada por moderación: se lee, no se escribe. */
  blocked?: boolean;
  /**
   * V-2 · ¿el hilo se está VIENDO ahora mismo? Solo lo pasa la sala, que monta
   * el chat siempre y lo esconde con `display:none` al plegar el panel — sin
   * esto, «montado» y «delante» son lo mismo y todo lo que entra con el panel
   * plegado se marca como leído sin que nadie lo lea.
   *
   * Las otras cuatro pantallas no lo pasan porque allí montar el hilo ES
   * enseñarlo, y `true` por defecto conserva su comportamiento exacto.
   */
  visible?: boolean;
  /**
   * V-2 · Aviso de mensaje ajeno que llega **con el hilo escondido**. Es lo que
   * permite a la sala encender su insignia; con `visible` en `true` no se llama
   * nunca, porque entonces el mensaje se está viendo.
   */
  onIncoming?: () => void;
  /**
   * G3 · hilo de una clase grupal (RG-13). No es una consulta —no hay topes—,
   * no admite adjuntos (cuelgan de una reserva) y cada mensaje ajeno lleva el
   * nombre de quien lo escribió: con diez personas, «el otro» no existe.
   *
   * Lote 3 (M31) · lleva también los miembros (foto, insignia «Tutor»). Se
   * construye siempre con `grupalDe(inscritos)` de `./grupo`.
   */
  grupal?: GrupalChat;
}) {
  const router = useRouter();
  const [messages, setMessages] = useState<ChatMessage[]>(initialMessages);
  // Quién había escrito al abrir el hilo (para distinguir «se fue» de «llegó después»).
  const [remitentesIniciales] = useState(() => new Set(initialMessages.map((m) => m.senderId)));
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  // La conversación resuelta a partir de `bookingId`, para las pantallas que
  // solo pasan la reserva. Se guarda APARTE de la prop y se combina abajo: un
  // estado inicializado desde la prop tendría que resincronizarse en un efecto
  // —copiar props a estado— y eso son renders en cascada (y un error de
  // `react-hooks/set-state-in-effect`, que aquí avisa con razón).
  const [resuelta, setResuelta] = useState<string | null>(null);
  // `null` mientras se resuelve. Con `null` no se puede ni suscribir ni marcar
  // leído, así que todo lo de abajo espera.
  const conversationId = conversationIdProp ?? resuelta;

  /** La caja con scroll del hilo. Ver el autoscroll, más abajo. */
  const listaRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // Con reserva se manda por `send_message` (etiqueta el mensaje, permite
  // adjunto); sin ella, por `send_conversation_message`.
  //
  // Esconder el clip NO es la barrera —esconder un botón no impide nada—: la
  // barrera está en el servidor, y por partida triple (la RPC de consulta no
  // tiene parámetro de adjunto, la RLS de Storage exige carpeta de reserva y un
  // `check` de la tabla ata adjunto y reserva). Esto solo evita ofrecer un
  // botón que únicamente puede terminar en error.
  //
  // ⚠️ `hasBooking === false` con `bookingId` puesto SÍ pasa: es un checkout a
  // medias (la reserva nace en `pending_payment`). Eso no es una compra, así
  // que ni adjuntos ni trato de cliente — el servidor lo reenvía por la vía de
  // consulta aunque se le mande el `booking_id`.
  //
  // Lote 11 (P27) · en el chat del GRUPO el clip es solo del tutor. Tampoco
  // aquí esconderlo es la barrera: la ponen `send_group_attachment` (rechaza a
  // quien no es el tutor del hilo) y la política de INSERT de Storage sobre la
  // carpeta `grupo/<producto>/`.
  const puedeAdjuntar = grupal
    ? Boolean(grupal.miembros.find((m) => m.userId === currentUserId)?.esTutor)
    : Boolean(bookingId) && hasBooking !== false;
  // «Todavía no ha pagado nadie». Desde MN-06 esto solo puede ser el checkout en
  // curso o un hilo cerrado; la diferencia la marca `soloLectura`, y de ella
  // dependen los textos de abajo.
  const esConsulta =
    !grupal && (hasBooking === false || (!bookingId && hasBooking === undefined));
  // MN-06 · el hilo está cerrado. `=== false` y no `!canChat`: `undefined` es
  // «no me lo han dicho», y ahí manda el comportamiento de siempre (ver la nota
  // de la prop).
  const soloLectura = canChat === false;
  // ¿Quien mira es el alumno del par? Ya NO decide si hay topes que contar —el
  // tope es simétrico desde el 28-ago y los cuenta `cupo` para los dos lados—,
  // solo elige la redacción del estado vacío: «pregúntale antes de reservar» no
  // se le dice igual a quien pregunta que a quien responde. Con el rol sin
  // pasar esto es `false` y cae al texto neutro.
  const soyAlumno = counterpartRole === "tutor";
  // Clasificados fase 1 · quien mira es el tutor de un hilo de par abierto.
  const puedeProponer =
    !grupal && counterpartRole === "student" && !blocked && !soloLectura && Boolean(conversationId);
  // La propuesta más reciente: las anteriores ya se retiraron al llegar esta.
  const ultimaPropuesta = [...messages].reverse().find((m) => m.proposalId)?.proposalId ?? null;

  // ── El cupo de la consulta previa, en vivo ─────────────────────────────────
  // Se calcula sobre `messages`, o sea sobre lo que ya está pintado: ni una
  // consulta más. Se recalcula solo en cada render porque `messages` cambia con
  // Realtime y con el envío propio, que es justo cuando el número tiene que
  // moverse. Sin `useMemo` a propósito: es un recorrido de una lista que la
  // purga deja en 30 días de conversación, y memorizarlo costaría más
  // vigilancia que cálculo.
  //
  // `null` cuando no aplica —hilo de cliente, de solo lectura o bloqueado— y de
  // ahí cuelga TODO lo de abajo: es la única condición que hay que leer para
  // saber si esta pantalla cuenta algo.
  //
  // ⚠️ Ya NO depende de `soyAlumno`, y ese es el cambio del 28-ago: desde que
  // el tope es simétrico, el tutor también gasta cupo y también tiene derecho a
  // ver cuánto le queda. Antes contar del lado del tutor habría sido inventarse
  // un número; ahora no enseñárselo sería esconderle el suyo.
  const cupo =
    esConsulta && !soloLectura && !blocked
      ? cupoConsulta(messages, currentUserId)
      : null;
  // Se acabó el turno: el cuadro de texto se cambia por una explicación. El
  // servidor rechazaría el envío igual, y enterarse por un error rojo después
  // de escribir el párrafo es la peor manera posible.
  //
  // ⚠️ El texto dice QUÉ HACER, no qué ha fallado, y cambia según el lado
  // porque no se sale igual de los dos: el alumno sale reservando, y el tutor
  // no puede hacer nada más que esperar a que reserven. Desde que el tope es
  // simétrico (28-ago) el tutor también puede llegar aquí, y ese es justo el
  // caso incómodo de la decisión: se queda sin poder contestar. El texto lo
  // dice sin rodeos en vez de dejarlo en un «no puedes escribir».
  //
  // `null` = hay cupo, o esta pantalla no cuenta nada. Es también lo que
  // silencia el contador de abajo: si el recuadro ya lo explica, la línea
  // pequeña repitiéndolo solo estorba.
  const textoSinCupo =
    cupo === null || !cupo.agotado
      ? null
      : counterpartRole === "student"
        ? `Has usado tus ${TOPE_POR_LADO} mensajes previos a la reserva, que es el máximo por cada lado. Podrás volver a escribir en cuanto el alumno reserve una de tus mentorías: entonces el chat se abre sin tope y con archivos.`
        : `Has usado tus ${TOPE_POR_LADO} mensajes previos a la reserva, que es el máximo por cada lado. Para seguir hablando con este tutor, reserva una de sus mentorías: entonces el chat se abre sin tope de mensajes y con archivos.`;

  // ── La línea pequeña del tope ──────────────────────────────────────────────
  // Dice la verdad de QUIEN LA LEE, que es lo que el texto anterior no hacía:
  // decía «el número de mensajes es limitado» sin decir cuál ni a quién.
  //
  // Cadena vacía y no `null`: el `<span>` tiene que seguir existiendo para que
  // el `justify-between` empuje «Reportar» a la derecha.
  const avisoTopes =
    !esConsulta || soloLectura || blocked
      ? ""
      : // El recuadro de arriba ya lo está explicando entero: repetirlo aquí
        // en 11 px solo compite con él.
        textoSinCupo
        ? ""
        : cupo
          ? `Consulta previa: ${quedanLabel(cupo.quedan, TOPE_POR_LADO)} mensajes antes de reservar. Aún no se pueden enviar archivos.`
          : // Sin saber de qué lado se mira: la regla, con su número, y sin
            // contador. Un contador que no se sabe de quién es no vale nada.
            `Hasta que la reserva esté pagada no se pueden enviar archivos, y antes de reservar cada lado puede escribir ${TOPE_POR_LADO} mensajes.`;

  // N-23 · tener el hilo delante ES leerlo: se marca al abrirlo y, mientras
  // siga DELANTE, la burbuja no cuenta como pendiente lo que entra aquí.
  //
  // V-2 · "delante" y "montado" dejaron de ser lo mismo el día que la sala pasó
  // a arrancar con el chat plegado: allí el hilo vive escondido para no cerrar
  // su Realtime. Ver la nota de `visible`.
  useOpenThread(conversationId, visible);

  // El aviso se recrea en cada render del padre; en un ref para que el canal de
  // Realtime no se caiga y se levante por eso. Mismo motivo —y misma forma— que
  // `onMessageRef` en `useChatUnreadWatcher`: la copia va en un efecto porque
  // escribir en un ref durante el render está prohibido.
  const visibleRef = useRef(visible);
  const onIncomingRef = useRef(onIncoming);
  // Lo que ya hay pintado, para que el canal sepa desde dónde preguntar sin
  // tener `messages` en sus dependencias (lo rehará en cada mensaje).
  const messagesRef = useRef(messages);
  useEffect(() => {
    visibleRef.current = visible;
    onIncomingRef.current = onIncoming;
    messagesRef.current = messages;
  }, [visible, onIncoming, messages]);

  // ── Resolver la conversación desde la reserva (pantallas viejas) ───────────
  useEffect(() => {
    if (conversationIdProp || !bookingId) return;
    let cancelado = false;

    void (async () => {
      const { data } = await asRpc(createClient()).rpc(
        "conversation_of_booking",
        { p_booking_id: bookingId },
      );
      if (!cancelado && typeof data === "string") setResuelta(data);
    })();

    return () => {
      cancelado = true;
    };
  }, [conversationIdProp, bookingId]);

  // ── Histórico completo ─────────────────────────────────────────────────────
  // Quien entra por `bookingId` trae los mensajes DE ESA RESERVA, que ya no son
  // toda la conversación: lo hablado antes de comprar no lleva `booking_id`.
  // Sin este recargado, el histórico continuo se vería en la bandeja y no en la
  // ficha de la reserva — o sea, la mitad de la promesa. Cuando la conversación
  // llega por props, quien pinta ya cargó el hilo entero y esto no se ejecuta.
  useEffect(() => {
    if (conversationIdProp || !conversationId) return;
    let cancelado = false;

    void (async () => {
      const { data } = await createClient()
        .from("messages")
        .select(MESSAGE_COLUMNS)
        .eq("conversation_id", conversationId)
        .order("created_at");
      if (cancelado || !data) return;
      // Reemplazo y no mezcla: esta consulta es un superconjunto de lo que se
      // pintó al montar. Los que hayan entrado por Realtime entretanto los
      // vuelve a poner el dedup del canal.
      setMessages(data.map((m) => toChatMessage(m as MessageRow)));
    })();

    return () => {
      cancelado = true;
    };
  }, [conversationIdProp, conversationId]);

  // ── Realtime + red de seguridad ────────────────────────────────────────────
  // Cada INSERT en messages de ESTA conversación. Para tablas con RLS hay que
  // autenticar el websocket con el JWT del usuario (`setAuth`) o los cambios no
  // llegan; la RLS de SELECT limita a sus conversaciones y el filtro la
  // estrecha a esta.
  //
  // ⚠️ Y NO BASTA CON EL SOCKET (Néstor, 2-oct: «delay HEAVY» en el chat de la
  // sala). Medido en dev: con el socket vivo un mensaje llega en ~0,34 s; con
  // el socket muerto EN SILENCIO —cambio de Wi-Fi, VPN, portátil suspendido,
  // móvil en segundo plano— tardó 49 s, lo que tarda realtime-js en notar que
  // el latido no vuelve. Mientras tanto no llega nada. Así que además se
  // pregunta cada `SONDEO_MS` por lo nuevo (una consulta por índice que casi
  // siempre vuelve vacía), y en el acto al volver la red o la pestaña.
  // Broadcast no lo arregla: va por el MISMO socket y muere con él.
  useEffect(() => {
    if (!conversationId) return;

    const supabase = createClient();
    let channel: ReturnType<typeof supabase.channel> | null = null;
    let cancelled = false;
    let enVuelo = false;

    // Lo que ya se procesó, para que un mensaje que llega por DOS vías (socket
    // y sondeo) no encienda dos veces la insignia de la sala.
    const vistos = new Set(messagesRef.current.map((m) => m.id));
    // Desde dónde preguntar. Solo avanza con filas leídas por REST: el eco
    // optimista del emisor lleva la hora del NAVEGADOR, y un reloj adelantado
    // haría que el sondeo se saltara mensajes.
    let desde = messagesRef.current.reduce(
      (max, m) => Math.max(max, Date.parse(m.createdAt) || 0),
      0,
    );

    function recibir(rows: MessageRow[]) {
      const nuevos = rows.filter((m) => !vistos.has(m.id));
      if (cancelled || nuevos.length === 0) return;
      for (const m of nuevos) vistos.add(m.id);
      // Append con dedup (y no `append`): el efecto no debe depender de una
      // función que se recrea en cada render.
      setMessages((prev) => {
        const ids = new Set(prev.map((x) => x.id));
        const faltan = nuevos.filter((m) => !ids.has(m.id));
        return faltan.length ? [...prev, ...faltan.map(toChatMessage)] : prev;
      });
      // N-23 · lo que llega con el hilo DELANTE se lee al llegar. Sin esto la
      // marca se quedaría en el momento de abrir y esos mensajes volverían a
      // contarse como pendientes en la siguiente visita.
      //
      // V-2 · y lo que llega con el hilo escondido, no. Ahí se avisa al padre
      // para que encienda su insignia: es la sala con el panel plegado, donde
      // el hilo sigue montado precisamente para no perder estos mensajes.
      if (nuevos.some((m) => m.sender_id !== currentUserId)) {
        if (visibleRef.current) void markConversationRead(conversationId!);
        else onIncomingRef.current?.();
      }
    }

    // `gte` y no `gt`: `desde` va truncado al milisegundo y Postgres guarda
    // microsegundos. Lo repetido lo absorbe `vistos`.
    async function sondear() {
      if (cancelled || enVuelo) return;
      enVuelo = true;
      let q = supabase
        .from("messages")
        .select(MESSAGE_COLUMNS)
        .eq("conversation_id", conversationId!)
        .order("created_at");
      if (desde) q = q.gte("created_at", new Date(desde).toISOString());
      const { data } = await q;
      enVuelo = false;
      if (cancelled || !data) return;
      const rows = data as MessageRow[];
      for (const m of rows) desde = Math.max(desde, Date.parse(m.created_at) || 0);
      recibir(rows);
    }

    const intervalo = setInterval(() => {
      // Con la pestaña oculta no se gasta: al volver, `visibilitychange`.
      if (!document.hidden) void sondear();
    }, SONDEO_MS);
    const alVolver = () => {
      if (!document.hidden) void sondear();
    };
    window.addEventListener("online", alVolver);
    document.addEventListener("visibilitychange", alVolver);

    void (async () => {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (cancelled) return;
      if (session?.access_token) supabase.realtime.setAuth(session.access_token);

      channel = supabase
        .channel(`messages:${conversationId}`)
        .on(
          "postgres_changes",
          {
            event: "INSERT",
            schema: "public",
            table: "messages",
            filter: `conversation_id=eq.${conversationId}`,
          },
          (payload) => recibir([payload.new as MessageRow]),
        )
        // ⚠️ Realtime NO reenvía lo que se insertó con el socket caído: al
        // reconectar el canal vuelve a `SUBSCRIBED` y lo perdido no llega
        // nunca (prod, 21-sep: dos PDF que el otro vio a la mañana). Por eso
        // en cada (re)conexión se pregunta en el acto, sin esperar al sondeo.
        .subscribe((status) => {
          if (status === "SUBSCRIBED") void sondear();
        });
    })();

    return () => {
      cancelled = true;
      clearInterval(intervalo);
      window.removeEventListener("online", alVolver);
      document.removeEventListener("visibilitychange", alVolver);
      if (channel) supabase.removeChannel(channel);
    };
    // `currentUserId` no cambia en la vida del componente (viene del servidor):
    // está en la lista por la regla de dependencias, no porque se espere que
    // rehaga el canal.
  }, [conversationId, currentUserId]);

  /**
   * V-2 · Autoscroll al último mensaje. Tres cosas, y las tres salieron de que
   * el hilo abría en el mensaje MÁS VIEJO.
   *
   * ⚠️ 1 · SE MUEVE LA CAJA, NO SE «TRAE» UN NODO. Antes era un
   * `scrollIntoView()` sobre un centinela al final, y eso desplaza TODOS los
   * ancestros con scroll — incluida la página. En la sala daba igual (no hay
   * scroll de página), pero en `/reservas/[id]` y en la bandeja el hilo vive a
   * media pantalla: la pantalla cargaba ya desplazada hasta el chat, saltándose
   * la mitad de la ficha. Tocando `scrollTop` de su propia caja, el hilo se
   * coloca solo y la página se queda donde el usuario la dejó.
   *
   * ⚠️ 2 · LA PRIMERA VEZ, INSTANTÁNEA. Con `smooth` desde el montaje el hilo
   * arranca arriba y se desliza; en un hilo largo son varios segundos leyendo lo
   * de hace un mes, y si el navegador respeta «reducir movimiento» el
   * deslizamiento no ocurre y te quedas arriba del todo. A partir de ahí sí se
   * desliza, que es donde el movimiento informa: te enseña que ha llegado algo.
   *
   * ⚠️ 3 · ESCONDIDO NO SE HACE NADA. Una caja en `display:none` no tiene
   * scroll que mover: la llamada no falla, simplemente no hace nada, y el panel
   * de la sala volvía a abrirse en el mensaje más viejo por otro motivo.
   * `visible` está en las dependencias para recolocarlo al desplegar.
   */
  const yaColocado = useRef(false);
  useEffect(() => {
    const caja = listaRef.current;
    if (!visible || !caja) return;
    caja.scrollTo({
      top: caja.scrollHeight,
      behavior: yaColocado.current ? "smooth" : "auto",
    });
    yaColocado.current = true;
  }, [messages, visible]);

  /** Append con dedup por id: Realtime hace eco del propio INSERT. */
  function append(m: ChatMessage) {
    setMessages((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, m]));
  }

  async function send() {
    const body = draft.trim();
    if (!body) return;
    setBusy(true);

    const supabase = createClient();
    // Con reserva, la vía de siempre: etiqueta el mensaje con ella, que es lo
    // que le da su retención de 30 días y su carpeta de adjuntos.
    const { data, error } = bookingId
      ? await asRpc(supabase).rpc("send_message", {
          p_booking_id: bookingId,
          p_body: body,
        })
      : await asRpc(supabase).rpc("send_conversation_message", {
          p_conversation_id: conversationId,
          p_body: body,
        });

    setBusy(false);
    if (error) {
      // Los mensajes de las RPC ya vienen redactados para el usuario (el tope
      // de mensajes, el bloqueo de moderación): se enseñan tal cual.
      toast.error(error.message || "No se pudo enviar el mensaje.");
      // ⚠️ B-1 · Y ADEMÁS SE VUELVE A PREGUNTAR AL SERVIDOR, que es la parte que
      // importa. `canChat` se calcula al pintar la pantalla, así que un hilo que
      // se cierra MIENTRAS lo tienes abierto deja un cuadro de texto que ya no
      // sirve: escribes, sale un error rojo, y a escribir otra vez.
      //
      // Con el hold en 7 minutos eso pasa de rareza a caso normal — el checkout
      // abandonado habilita el chat exactamente lo que dura el checkout
      // (`pair_can_chat`, MN-06), y ahora eso son 7 minutos. Refrescando, el
      // servidor recalcula `canChat` y el hilo se convierte solo en la versión
      // de SOLO LECTURA con su enlace a reservar, que ya existe unas líneas más
      // abajo. No hay que adivinar POR QUÉ falló ni leerle el mensaje al SQL:
      // se le pregunta a quien lo sabe.
      router.refresh();
      return;
    }
    setDraft("");
    // El emisor lo ve al instante, sin depender del eco de Realtime (que el
    // dedup por id absorbe si llega). Realtime lo entrega al OTRO participante.
    append({
      id: data as string,
      senderId: currentUserId,
      body,
      createdAt: new Date().toISOString(),
      // ⚠️ La MISMA regla que el servidor, no la que se ve desde aquí: aunque
      // se haya llamado con `p_booking_id`, `send_message` deja el mensaje sin
      // etiquetar si el par no ha comprado (delega en la vía de consulta). Si
      // aquí se pusiera la reserva a secas, el mensaje recién enviado no
      // contaría para el tope de 20 y el contador iría un número por delante
      // del real hasta la siguiente recarga.
      bookingId: hasBooking === false ? null : (bookingId ?? null),
      attachment: null,
    });
  }

  async function attach(file: File) {
    // P27 · en el grupo la carpeta es la del producto y la RPC, la del grupo.
    const enGrupo = Boolean(grupal && conversationId);
    if (!enGrupo && !bookingId) return; // sin reserva no hay dónde subirlo (ni RPC que lo acepte)
    setBusy(true);
    const res = enGrupo
      ? await uploadGroupAttachment(conversationId!, file)
      : await uploadAttachment(bookingId!, file);
    setBusy(false);
    if ("error" in res) {
      toast.error(res.error);
      return;
    }
    append({
      id: res.id,
      senderId: currentUserId,
      body: "",
      createdAt: new Date().toISOString(),
      // Un adjunto solo existe con la reserva pagada detrás (el `check` de la
      // tabla ata las dos cosas), así que aquí la etiqueta es siempre la suya.
      // En el grupo no hay reserva que etiquetar.
      bookingId: enGrupo ? null : (bookingId ?? null),
      attachment: res.attachment,
    });
    toast.success("Documento compartido.");
  }

  const listo = conversationId !== null;

  // RA-19 · si el tutor del hilo es de una academia, la academia puede leerlo.
  // Se dice a los DOS lados y fijo, no en un tooltip (ver `academia-que-lee`).
  const academiaQueLee = useAcademiaQueLee(conversationId);

  return (
    <div className={cn("flex flex-col gap-3", fill && "h-full min-h-0")}>
      {/* El aviso de retención dice la verdad de CADA hilo, que no es la misma.
          · Con reserva: el reloj corre por MENSAJE (`expires_at` = now() + 30
            días en cada insert), así que la conversación se erosiona por
            arriba. Eso es AB-01 y sigue sin decidirse; el cartel al menos ya no
            promete un plazo único.
          · Consulta previa: el reloj corre por CONVERSACIÓN y solo si no se
            llega a reservar (decisión b de M-12). No se erosiona: o está el
            hilo entero o no está.
          En la sala no se pinta: el aviso vive en la ficha de la reserva. */}
      {messages.length > 0 && listo && !sinAvisoDeRetencion ? (
        <p className="text-[11px] text-muted-foreground">
          {esConsulta
            ? "Si no llegas a reservar, esta conversación se borra a los 30 días del último mensaje."
            : grupal
              ? // P44 · quién lee el chat lo dice la línea fija de abajo,
                // junto al cuadro de texto; aquí solo la retención.
                "Chat del grupo: se borra 30 días después de la última fecha de la clase."
              : "Los mensajes se borran a los 30 días de escribirse."}{" "}
          <a
            href={`/api/chat/${conversationId}/download`}
            download
            className="font-semibold text-brand hover:underline"
          >
            Descargar la conversación
          </a>
          {esConsulta || grupal ? (
            "."
          ) : (
            <>
              . Los archivos adjuntos no van dentro: ábrelos y guárdalos desde
              aquí antes de que el hilo se borre.
            </>
          )}
        </p>
      ) : null}

      <div
        ref={listaRef}
        className={cn(
          "flex flex-col gap-2 overflow-y-auto rounded-lg border p-4",
          // EY-237 · altura FIJA, no máxima: con `max-h` la caja crecía con
          // cada mensaje y la ficha de la reserva se estiraba.
          fill ? "min-h-0 flex-1" : "h-[60vh] min-h-64",
        )}
      >
        {messages.length === 0 ? (
          <p className="m-auto max-w-[42ch] text-center text-sm text-muted-foreground">
            {soloLectura
              ? "En esta conversación no llegó a escribirse nada."
              : esConsulta
                ? soyAlumno
                  ? // EY-194 · el texto de al lado («mientras se completa la
                    // reserva») describía el checkout, que era el único hilo
                    // sin compra que quedaba vivo bajo MN-06. Desde el 26-ago
                    // el caso normal es el contrario: preguntar ANTES de
                    // reservar, sin nada empezado.
                    // Sin números aquí a propósito: los dice la línea de abajo,
                    // que además los cuenta. Repetirlos en las dos superficies
                    // es tener dos sitios que se pueden desincronizar por una
                    // frase de más.
                    "Aún no hay mensajes. Pregúntale lo que necesites antes de reservar."
                  : // Checkout en curso: quien mira ya está reservando, así que
                    // el texto de M-12 («pregúntale antes de reservar») ya no
                    // describe dónde está. Sin «le» ni «terminas»: el hilo lo
                    // puede abrir cualquiera de los dos.
                    "Aún no hay mensajes. Puedes escribir mientras se completa la reserva."
                : "Aún no hay mensajes. Escribe el primero."}
          </p>
        ) : (
          messages.map((m, i) => {
            const mine = m.senderId === currentUserId;
            // P28 · separador cuando cambia el día LOCAL entre dos mensajes
            // (y antes del primero). En todos los modos, no solo en grupo.
            const nuevoDia =
              i === 0 ||
              claveDia(m.createdAt, timeZone) !==
                claveDia(messages[i - 1]!.createdAt, timeZone);
            return (
              <div key={m.id} className="flex flex-col gap-2">
                {nuevoDia ? (
                  <div
                    role="separator"
                    className="my-1 flex items-center gap-2 text-[11px] text-muted-foreground"
                  >
                    <span className="h-px flex-1 bg-border" />
                    <span>{etiquetaDia(m.createdAt, timeZone)}</span>
                    <span className="h-px flex-1 bg-border" />
                  </div>
                ) : null}
                <div
                  className={cn("flex flex-col", mine ? "items-end" : "items-start")}
                >
                  {grupal && !mine ? (
                    <AutorDeGrupo
                      miembro={grupal.miembros.find((x) => x.userId === m.senderId)}
                      seFue={remitentesIniciales.has(m.senderId)}
                    />
                  ) : null}
                  {/* N-22 · `wrap-anywhere` + `min-w-0`: una URL larga es una
                      sola "palabra" y sin esto empujaba la burbuja más allá del
                      80 %, metía barra horizontal en el hilo y estrujaba el resto
                      de los mensajes. `wrap-anywhere` (y no `break-words`) porque
                      además de partir la palabra reduce el ancho mínimo del
                      contenido, que es lo que el flex mira para repartir sitio.
                      ⚠️ Nada de `overflow-hidden` aquí: eso no parte la URL, la
                      recorta — el mensaje llegaría cortado y sin manera de leerlo
                      entero. */}
                  {m.proposalId ? (
                    // Clasificados fase 1 · la propuesta de clase se pinta como
                    // tarjeta; el `body` es solo el respaldo de las pantallas
                    // que no piden `proposal_id`.
                    <TarjetaDePropuesta
                      proposalId={m.proposalId}
                      soyAlumno={!mine}
                      esLaUltima={m.proposalId === ultimaPropuesta}
                      timeZone={timeZone}
                      formato={formato}
                    />
                  ) : (
                  <div
                    className={cn(
                      "flex max-w-[80%] min-w-0 flex-col gap-1.5 rounded-2xl px-3 py-2 text-sm wrap-anywhere",
                      mine ? "bg-foreground text-background" : "bg-muted",
                    )}
                  >
                    {m.attachment ? <AttachmentLink a={m.attachment} mine={mine} /> : null}
                    {m.body ? <span>{conEnlaces(m.body)}</span> : null}
                  </div>
                  )}
                  <time className="mt-0.5 text-[11px] text-muted-foreground" dateTime={m.createdAt}>
                    {new Date(m.createdAt).toLocaleTimeString("es", {
                      hour: "2-digit",
                      minute: "2-digit",
                      timeZone,
                      ...opcionesDeHora(formato),
                    })}
                  </time>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* P44 · en el chat del grupo, quién lee lo que escribes se dice SIEMPRE
          y pegado al cuadro de texto: también sin mensajes y también en la sala
          (no cuelga de `sinAvisoDeRetencion`). Con once desconocidos dentro,
          enterarse después de escribir es tarde. */}
      {grupal ? (
        <p className="text-[11px] text-muted-foreground">
          Todo el grupo lee este chat: el tutor y los inscritos ven lo que escribes.
        </p>
      ) : null}

      {/* RA-19 · la academia del tutor LEE este hilo (solo lectura, sin
          responder). Mismo sitio y misma letra que la línea del grupo: quién
          lee lo que escribes se dice antes de escribirlo, no después. */}
      {academiaQueLee.hay ? (
        <p className="text-[11px] text-muted-foreground">
          {academiaQueLee.nombre ??
            (academiaQueLee.tutorId === currentUserId
              ? "Tu academia"
              : "La academia de este tutor")}{" "}
          puede ver esta
          conversación.
        </p>
      ) : null}

      {/* Clasificados fase 1 · solo el TUTOR de un hilo de par, y FUERA del
          formulario: sigue disponible con su cupo previo agotado, porque una
          propuesta no gasta cupo (`20261124140000`). */}
      {puedeProponer ? (
        <ProponerClase
          conversationId={conversationId!}
          tutorId={currentUserId}
          timeZone={timeZone}
          formato={formato}
        />
      ) : null}

      {blocked ? (
        <p className="rounded-lg border border-dashed p-4 text-center text-[13px] text-muted-foreground">
          Esta conversación está bloqueada por moderación. Puedes leerla y
          descargarla, pero no escribir.
        </p>
      ) : soloLectura ? (
        // MN-06 · el cierre se explica y, si se puede, se ofrece la salida. Un
        // cuadro de texto deshabilitado y a secas deja al usuario preguntándose
        // si es un fallo; el enlace convierte el final de camino en el paso que
        // el cliente quería que se diera (reservar).
        //
        // La redacción vale para los DOS lados: el tutor también puede acabar
        // aquí —los hilos previos a MN-06 se cerraron para ambos— y a él no le
        // dice nada un «reserva una mentoría».
        <div className="rounded-lg border border-dashed p-4 text-center text-[13px] text-muted-foreground">
          <p>
            Esta conversación es de solo lectura: no hay ninguna mentoría
            reservada entre los dos.
            {/* Solo se promete descargar cuando hay algo que descargar: el
                enlace de arriba únicamente se pinta con mensajes. */}
            {messages.length > 0 ? " Puedes leerla y descargarla." : null}
          </p>
          {reservarHref ? (
            <Link
              href={reservarHref}
              className="mt-2 inline-block font-semibold text-brand hover:underline"
            >
              Ver sus mentorías
            </Link>
          ) : null}
        </div>
      ) : textoSinCupo ? (
        // El tope, alcanzado. Mismo recuadro que el de solo lectura y a
        // propósito: para quien mira son la misma situación —«aquí ya no puedo
        // escribir»— y darles dos formas distintas solo serviría para que la
        // segunda pareciera un fallo. Lo que cambia es la salida, que aquí
        // siempre existe: reservar.
        //
        // ⚠️ Esto NO es la barrera. La barrera está en
        // `send_conversation_message` y sigue estándolo; esto solo evita que se
        // llegue a ella. Por eso se pinta con lo que el hilo ya tiene cargado y
        // no se le pregunta nada al servidor: si la cuenta de aquí se quedara
        // corta, lo peor que pasa es el `toast` de antes.
        <div className="rounded-lg border border-dashed p-4 text-center text-[13px] text-muted-foreground">
          <p>{textoSinCupo}</p>
          {reservarHref ? (
            <Link
              href={reservarHref}
              className="mt-2 inline-block font-semibold text-brand hover:underline"
            >
              Ver sus mentorías
            </Link>
          ) : null}
        </div>
      ) : (
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          {puedeAdjuntar ? (
            <>
              <input
                ref={fileRef}
                type="file"
                accept={ATTACHMENT_TYPES.join(",")}
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void attach(f);
                  e.target.value = "";
                }}
              />
              <Button
                type="button"
                variant="outline"
                size="icon"
                disabled={busy}
                aria-label="Adjuntar documento"
                onClick={() => fileRef.current?.click()}
              >
                <PaperclipIcon className="size-4" />
              </Button>
            </>
          ) : null}
          <Input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={
              listo ? "Escribe un mensaje…" : "Abriendo la conversación…"
            }
            maxLength={2000}
            disabled={!listo}
          />
          <Button type="submit" disabled={busy || !listo || !draft.trim()}>
            Enviar
          </Button>
        </form>
      )}

      {/* ⚠️ EY-189 · ESTA FRANJA YA NO CUELGA DE `esConsulta`, y ese era el bug.
          Hasta hoy la condición era `esConsulta && listo`, así que el botón de
          reportar SOLO existía en un hilo que nunca llegó a compra. En el chat
          de una reserva pagada —y en el panel de la sala, que monta este mismo
          componente con `hasBooking` en true— no aparecía.
          Es justo del revés de lo que el propio `report-conversation.tsx` dice
          defender: la desintermediación (§21 de los Términos) se propone sobre
          todo DENTRO de una mentoría ya pagada, que es donde hay algo que
          llevarse fuera. Y el acoso no espera a que se cierre el checkout.
          Ahora la franja se pinta en cuanto hay conversación resuelta; lo que
          sigue dependiendo de `esConsulta` es el aviso de los topes, que es el
          único texto que de verdad solo aplica antes de pagar. */}
      {listo ? (
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
          {/* ⚠️ AQUÍ PONÍA «el número de mensajes es limitado» Y NO DECÍA
              CUÁNTOS. Un límite que no se puede contar no se puede repartir: el
              alumno gastaba sus mensajes en «hola», «¿me lees?», «una duda» y
              se enteraba del tope al chocar con él, en un error rojo escrito
              por una excepción de Postgres.
              Ahora la línea dice el número, y cuando se sabe de qué lado se
              mira dice además cuántos quedan — la cuenta sale de los mensajes
              ya cargados (`cupoConsulta`), sin una consulta más.
              En un hilo cerrado no hay límite del que avisar —no se escribe—, y
              en uno de reserva tampoco: ahí no hay topes. `<span>` vacío y no
              `null` para que el `justify-between` siga empujando el botón a la
              derecha. */}
          <span>{avisoTopes}</span>
          {/* ⚠️ Reportar sigue disponible en un hilo cerrado, y es deliberado:
              lo que hay que denunciar ya está escrito. */}
          {/* M7 · también en el chat del grupo: `report_conversation` acepta
              miembros desde el lote 3, y con hasta once desconocidos dentro es
              donde más falta hace. */}
          <ReportConversation conversationId={conversationId} grupal={Boolean(grupal)} />
        </div>
      ) : null}
    </div>
  );
}
