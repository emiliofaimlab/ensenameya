import Link from "next/link";
import { InfoIcon } from "lucide-react";

import { requireTutorProfile } from "@/lib/auth/tutor";
import { getFormatoHora, getUserTimezone } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";
import { buildUsedBy, horasSemana } from "@/lib/availability";
import { opcionesDeHora, type FormatoHora } from "@/lib/hora";
import { PanelCard } from "@/components/layout/panel-shell";
import { TutorShell } from "@/components/layout/tutor-shell";
import { AvailabilityManager } from "./availability-manager";
import { ExceptionsManager } from "./exceptions-manager";
import { CalendarioDelMes } from "./calendario-del-mes";
import { PedirDiaLibre } from "./pedir-dia-libre";
import { academiaDelTutor } from "./academia-del-tutor";

export const metadata = { title: "Mi disponibilidad · Enséñame Ya" };

/**
 * §3.1 (paquete v2) · «America/Bogotá (GMT−5) · ahora son las 14:32».
 *
 * ⚠️ Se traga los errores a propósito: `profiles.timezone` es texto libre —el
 * select del onboarding manda, pero no hay CHECK—, así que una zona inválida
 * haría reventar el render entero con un `RangeError`. Mismo criterio que
 * `horaLocalDelAlumno` en la ficha del alumno. Sin zona válida, la cabecera
 * dice lo que sabe y calla lo que no.
 *
 * El signo del offset se cambia por el menos tipográfico (−, U+2212): `Intl`
 * devuelve el guion de teclado y a 13 px se lee como un separador.
 */
function relojDeLaZona(
  timeZone: string,
  formato: FormatoHora,
): { hora: string; gmt: string } | null {
  try {
    const ahora = new Date();
    const hora = ahora.toLocaleTimeString("es", {
      hour: "2-digit",
      minute: "2-digit",
      ...opcionesDeHora(formato),
      timeZone,
    });
    const gmt =
      new Intl.DateTimeFormat("es", { timeZone, timeZoneName: "shortOffset" })
        .formatToParts(ahora)
        .find((p) => p.type === "timeZoneName")?.value ?? "";
    return { hora, gmt: gmt.replace("-", "−") };
  } catch {
    return null;
  }
}

/**
 * US-501/502 (SCR-TU05) — disponibilidad del tutor con el layout del Figma:
 * reglas semanales agrupadas por día (izquierda) y, a la derecha, un
 * calendario del mes que pinta en azul los días con regla activa y en ámbar
 * los que tienen excepción (194:107), más las excepciones puntuales.
 *
 * §3 (paquete v2, 8-sep-2026) — es la pantalla que menos cambia. El calendario
 * se conserva TAL CUAL (solo disponibilidad y excepciones: ni agenda del día ni
 * clases reservadas). Lo que se mueve son las dos tarjetas de gestión: el
 * resumen de la semana sube a la cabecera y los formularios dejan de estar
 * siempre desplegados.
 */
export default async function TutorAvailabilityPage() {
  const { userId, approvalStatus } = await requireTutorProfile();

  const supabase = await createClient();
  const [
    { data: rules },
    { data: exceptions },
    { data: products },
    { data: links },
    tz,
    formato,
    deAcademia,
  ] = await Promise.all([
    supabase
      .from("availability_rules")
      .select("id, weekday, start_time, end_time, is_active")
      .eq("tutor_id", userId)
      .order("weekday")
      .order("start_time"),
    supabase
      .from("availability_exceptions")
      .select("id, date, type, start_time, end_time, reason")
      .eq("tutor_id", userId)
      .gte("date", new Date().toISOString().slice(0, 10))
      .order("date"),
    // N-04 · qué mentorías cuelgan de cada franja. Hace falta para avisar
    // ANTES de borrar: al desaparecer la franja desaparece su enlace (FK on
    // delete cascade), y si era el único de esa mentoría, la mentoría vuelve
    // a ofrecerse en TODA la disponibilidad del tutor. Borrar un horario
    // puede abrir una oferta en vez de cerrarla, y eso no se adivina.
    supabase
      .from("products")
      .select("id, title, session_duration_min, start_time_increment_min")
      .eq("tutor_id", userId),
    // Sin `.eq()`: la RLS de `product_availability_rules` ya lo acota a los
    // productos del propio tutor (política `..._write_own`, que al ser `for
    // all` cubre también el select).
    supabase.from("product_availability_rules").select("rule_id, product_id"),
    // §3.1 · la cabecera dice en QUÉ zona abre el tutor y qué hora es ahí
    // ahora. `getUserTimezone` prefiere `profiles.timezone` sobre la cookie
    // del navegador, que es lo correcto aquí: los horarios se guardan e
    // interpretan en la zona del PERFIL (`get_available_slots`), no en la del
    // sitio desde el que el tutor se haya conectado hoy.
    getUserTimezone(),
    // Cómo se ESCRIBE esa hora, que es la otra mitad de la pregunta. Va en
    // la misma rama: es una lectura de cookie, encadenarla sería gratis y
    // aun así sumaría un peldaño a la cascada.
    getFormatoHora(),
    // L2 · RA-14 · si su agenda la pone una academia, todo en solo lectura y
    // «Pedir día libre». Va en la misma rama: no es un peldaño más.
    academiaDelTutor(userId),
  ]);

  // rule_id → títulos de las mentorías que la usan. El paso 4 del asistente
  // monta el mismo gestor y necesita el mismo mapa, así que vive en `lib`.
  const usedBy = buildUsedBy(products ?? [], links ?? []);

  // §3.1 · el resumen de la semana sale del MISMO cálculo que las horas de cada
  // fila (`horasSemana`), y por eso no puede descuadrar con ellas. Sin ninguna
  // franja se dice «0 h», que es la verdad: no es un hueco, es que no abres.
  const abre = horasSemana(rules ?? []) || "0 h";
  const reloj = relojDeLaZona(tz, formato);

  // L2 · RA-14 · la agenda del tutor de academia la escribe la academia.
  const soloLectura = deAcademia !== null;

  return (
    <TutorShell
      userId={userId}
      title={deAcademia ? "Horario" : "Disponibilidad"}
      /* §3.1 · la cabecera sustituye a «Tus horarios se muestran en tu zona
         horaria»: dice lo mismo pero CON el dato —cuánto abres, en qué zona y
         qué hora es ahí ahora—, y ofrece el único sitio donde se cambia. */
      description={
        <>
          Abres{" "}
          <strong className="font-semibold text-[#333333]">{abre}</strong> a la
          semana en{" "}
          <strong className="font-semibold text-[#333333]">
            {tz}
            {reloj?.gmt ? ` (${reloj.gmt})` : ""}
          </strong>
          {reloj ? ` · ahora son las ${reloj.hora}` : ""} ·{" "}
          {/* ⚠️ Dos arreglos en una línea, y hacen falta los dos:
              · `brand-foreground` (#036fda) en vez de `brand` (#0080ff), que a
                13 px sobre el fondo del panel se queda en 3,64:1 contra el
                4,5:1 de 1.4.3;
              · subrayado FIJO, no solo al pasar el ratón: dentro de un párrafo
                gris el color era lo único que decía que esto es un enlace, y
                entre los dos hay 1,40:1 (1.4.1 pide 3:1 si el color va solo). */}
          <Link
            href="/account#informacion-personal"
            className="text-brand-foreground underline underline-offset-2"
          >
            cambiar zona
          </Link>
        </>
      }
    >
      {deAcademia ? (
        // El aviso azul de la casa (`AcademiaShell`, `admin/tiers`): sin
        // estilos propios.
        <div className="flex gap-3 rounded-[16px] border border-[#b2d9ff] bg-[#e5f2ff] p-5">
          <InfoIcon className="mt-0.5 size-5 shrink-0 text-brand" aria-hidden />
          {deAcademia.activo ? (
            <p className="text-[12.5px] text-[#405980]">
              <strong className="font-semibold">
                Tus horarios los pone {deAcademia.academia}.
              </strong>{" "}
              Aquí los ves tal como los ven tus alumnos. Si necesitas un día
              libre o un bloqueo, pídeselo desde «Días libres»: cuando lo
              acepte, aparece en tu agenda.
            </p>
          ) : (
            // Baja (RA-17) o rechazo: conserva `academy_id`, así que sigue en
            // solo lectura, pero `tutor_pedir_dia_libre` ya no le admite nada.
            <p className="text-[12.5px] text-[#405980]">
              <strong className="font-semibold">
                Ya no perteneces a {deAcademia.academia}.
              </strong>{" "}
              Aquí ves los horarios que tenías, solo para consulta. Si crees
              que es un error, escríbenos a soporte.
            </p>
          )}
        </div>
      ) : null}

      {approvalStatus !== "approved" ? (
        <PanelCard>
          <p className="text-[13px] text-[#6b6b6b]">
            Tus horarios serán visibles para los alumnos cuando tu perfil de
            tutor esté aprobado.
          </p>
        </PanelCard>
      ) : null}

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_364px]">
        {/* G-01 · los tres `id` son las anclas a las que apuntan los subniveles
            del menú. `scroll-mt-24` deja el aire de la cabecera sticky: sin él
            el salto deja el título justo debajo de la barra. */}
        <PanelCard id="horario-semanal" className="scroll-mt-24">
          {/* §3.2 · el título y «+ Añadir franja» los pinta el gestor: comparten
              fila y el botón abre un formulario cuyo estado vive allí. */}
          <AvailabilityManager
            titulo="Horario semanal"
            userId={userId}
            rules={rules ?? []}
            usedBy={usedBy}
            soloLectura={soloLectura}
            vacio={
              soloLectura
                ? `Todavía no tienes horarios: los pone ${deAcademia?.academia}.`
                : undefined
            }
          />
        </PanelCard>

        <div className="flex flex-col gap-5">
          <CalendarioDelMes
            id="calendario"
            className="scroll-mt-24"
            rules={rules ?? []}
            exceptions={exceptions ?? []}
          />

          <PanelCard id="excepciones" className="scroll-mt-24">
            {/* §3.4 · «Excepciones» (el nombre del subnivel del menú), lista
                primero y «+ Añadir» en la cabecera. Título y botón los pinta el
                gestor, por lo mismo que en el horario semanal. */}
            <ExceptionsManager
              titulo="Excepciones"
              userId={userId}
              exceptions={exceptions ?? []}
              soloLectura={soloLectura}
              vacio={soloLectura ? "Sin bloqueos ni horas extra." : undefined}
            />
          </PanelCard>

          {deAcademia?.activo ? (
            <PanelCard id="dias-libres" className="scroll-mt-24">
              {deAcademia.errorPeticiones ? (
                <p className="mb-3 text-[13px] text-[#bf3333]">
                  No pudimos cargar tus peticiones. Recarga la página.
                </p>
              ) : null}
              <PedirDiaLibre
                academia={deAcademia.academia}
                peticiones={deAcademia.peticiones}
              />
            </PanelCard>
          ) : null}
        </div>
      </div>
    </TutorShell>
  );
}
