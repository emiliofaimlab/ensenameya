import { notFound } from "next/navigation";

import { requireAcademiaPropia } from "@/lib/auth/academia";
import { getUserTimezone } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";
import { ReportConversation } from "@/components/chat/report-conversation";
import { enlaceAcademia } from "@/components/academia/enlaces";
import { AcademiaShell } from "@/components/layout/academia-shell";
import {
  PanelCard,
  PanelCardTitle,
  StatusPill,
} from "@/components/layout/panel-shell";
import type { Database } from "@/lib/database.types";

export const metadata = { title: "Conversación · Enséñame Ya" };

/*
 * ═══════════════════════════════════════════════════════════════════════════
 *  /academia/chat/[id] (L2 · RA-19) — un hilo, SOLO LECTURA.
 *
 *  Copia la tarjeta «La conversación» de `admin/reportes/[id]`: burbujas con
 *  nombre y hora, el tutor a un lado y el alumno al otro. Sin caja de
 *  respuesta y sin marcar leído: `academia_mensajes` no toca
 *  `conversation_reads` (`20261209170100`).
 *
 *  ⚠️ Los adjuntos se nombran y no se abren: la RPC no devuelve
 *  `attachment_path` (bucket privado), igual que el visor del admin.
 * ═══════════════════════════════════════════════════════════════════════════
 */

type Hilo =
  Database["public"]["Functions"]["academia_conversaciones"]["Returns"][number];
type Mensaje =
  Database["public"]["Functions"]["academia_mensajes"]["Returns"][number];

export default async function AcademiaChatHiloPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ a?: string }>;
}) {
  const [{ id }, { a }] = await Promise.all([params, searchParams]);
  const { academyId, verComoId } = await requireAcademiaPropia(a);
  const supabase = await createClient();

  const [mensajesRes, hilosRes, tz, reportesRes] = await Promise.all([
    supabase.rpc("academia_mensajes", { p_academy: academyId, p_conversation: id }),
    // La cabecera (tutor, alumno, estado) sale de la lista: no hay RPC de «un
    // hilo». Misma decisión que la ficha de un reporte del admin.
    supabase.rpc("academia_conversaciones", { p_academy: academyId }),
    getUserTimezone(),
    // Reunión 11-dic · los reportes de este hilo (los de la academia y los de
    // sus participantes): `conversation_reports_select_academia`.
    supabase
      .from("conversation_reports")
      .select("id, reason, created_at, handled_at")
      .eq("conversation_id", id)
      .order("created_at", { ascending: false }),
  ]);
  if (reportesRes.error) throw reportesRes.error;
  const reportes = reportesRes.data ?? [];

  // 42501 = «no existe» o «no es de un tutor tuyo» (mismo mensaje a propósito).
  // `22P02` = el id de la URL no es un uuid. Los dos son un 404, no un fallo.
  if (mensajesRes.error?.code === "42501" || mensajesRes.error?.code === "22P02") {
    notFound();
  }
  const errorMensajes = mensajesRes.error;
  if (errorMensajes) {
    console.error("[academia/chat/id] academia_mensajes:", errorMensajes.code, errorMensajes.message);
  }
  if (hilosRes.error) {
    console.error("[academia/chat/id] academia_conversaciones:", hilosRes.error.code, hilosRes.error.message);
  }

  const mensajes = (mensajesRes.data ?? []) as Mensaje[];
  const hilo = ((hilosRes.data ?? []) as Hilo[]).find((h) => h.id === id) ?? null;

  const grupal = hilo?.kind === "group";
  const tutor = hilo?.tutor_name?.trim() || "Tutor";
  const otro = grupal
    ? `Clase grupal · ${hilo?.group_title?.trim() || "Mentoría"}`
    : hilo?.student_name?.trim() || "Alumno";

  const fecha = (iso: string) =>
    new Date(iso).toLocaleString("es", {
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: tz, // regla de oro 4
    });

  return (
    <AcademiaShell
      verComoId={verComoId}
      back={{ href: enlaceAcademia("/academia/chat", verComoId), label: "Volver al chat" }}
      eyebrow="Chat / Conversación"
      title={hilo ? `${tutor} con ${otro}` : "Conversación"}
      description="Solo lectura: no puedes escribir en esta conversación y leerla no la marca como leída."
    >
      <PanelCard>
        <div className="flex flex-wrap items-center gap-2">
          {hilo?.blocked_at ? <StatusPill tone="red">Bloqueada</StatusPill> : null}
          {grupal ? <StatusPill tone="blue">Grupal</StatusPill> : null}
          <PanelCardTitle>La conversación</PanelCardTitle>
          <span className="ml-auto text-[13px] text-[#6b6b6b]">
            <ReportConversation conversationId={id} academyId={academyId} grupal={grupal} />
          </span>
        </div>
        {reportes.length > 0 ? (
          <ul className="mt-3 flex flex-col gap-1.5 rounded-[8px] border border-[#f0d9b5] bg-[#fffaf2] p-3 text-[12.5px] text-[#404040]">
            {reportes.map((r) => (
              <li key={r.id}>
                <span className="font-semibold">{r.handled_at ? "Revisado" : "Reportado"}</span>{" "}
                el {fecha(r.created_at)}: {r.reason}
              </li>
            ))}
          </ul>
        ) : null}
        <p className="mt-1 text-xs text-[#6b6b6b]">
          {mensajes.length === 500 ? "Últimos 500" : mensajes.length}{" "}
          {mensajes.length === 1 ? "mensaje" : "mensajes"}, en orden. Los
          adjuntos se nombran pero no se abren. Los mensajes se borran a los 30
          días de escribirse.
        </p>
        {hilosRes.error ? (
          <p className="mt-2 text-[13px] font-medium text-[#bf3333]">
            No pudimos leer los datos del hilo (estado y participantes): puede
            estar bloqueado aunque aquí no lo diga.
          </p>
        ) : !hilo ? (
          <p className="mt-2 text-[13px] text-[#6b6b6b]">
            Este hilo no está entre los 500 más recientes: no mostramos su estado
            ni sus participantes.
          </p>
        ) : null}

        {/* Regla de oro 10: un fallo al leer NO es un hilo vacío. */}
        {errorMensajes ? (
          <p className="mt-3 rounded-md border border-[#e8b4b4] bg-[#fdf2f2] p-3 text-[13px] text-[#bf3333]">
            No pudimos leer la conversación. Recarga la página; no la des por
            vacía.
          </p>
        ) : mensajes.length === 0 ? (
          <p className="mt-3 text-[13px] text-[#6b6b6b]">
            Esta conversación no tiene mensajes. Puede que se haya abierto sin
            escribir nada, o que los mensajes ya se borraran a los 30 días.
          </p>
        ) : (
          <ul className="mt-4 flex flex-col gap-2">
            {mensajes.map((m) => (
              <li
                key={m.id}
                className={cn(
                  "max-w-[85%] rounded-lg px-3 py-2",
                  // El tutor de la academia a un lado y el alumno al otro.
                  m.del_tutor ? "self-end bg-[#dbedff]" : "self-start bg-[#f0f0f0]",
                )}
              >
                <p className="text-[11px] text-[#6b6b6b]">
                  {m.sender_name?.trim() || "—"} {m.del_tutor ? "(tutor)" : "(alumno)"} ·{" "}
                  {fecha(m.created_at)}
                </p>
                {m.body ? (
                  <p className="mt-0.5 text-[13px] whitespace-pre-wrap text-[#19191f]">
                    {m.body}
                  </p>
                ) : null}
                {m.proposal_id ? (
                  <p className="mt-1 text-[11px] text-[#6b6b6b]">
                    Propuesta de clase enviada en el chat.
                  </p>
                ) : null}
                {m.attachment_name ? (
                  <p className="mt-1 text-[11px] text-[#6b6b6b]">
                    📎 {m.attachment_name}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </PanelCard>
    </AcademiaShell>
  );
}
