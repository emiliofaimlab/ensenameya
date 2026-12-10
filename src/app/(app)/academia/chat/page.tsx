import Link from "next/link";
import { EyeIcon } from "lucide-react";

import { requireAcademiaPropia } from "@/lib/auth/academia";
import { getUserTimezone } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";
import { formatShortDate } from "@/lib/booking";
import { enlaceAcademia } from "@/components/academia/enlaces";
import { AcademiaShell } from "@/components/layout/academia-shell";
import {
  PanelCard,
  PanelIconButton,
  StatusPill,
} from "@/components/layout/panel-shell";
import { PanelFiltro } from "@/components/layout/panel-filtro";
import type { Database } from "@/lib/database.types";

export const metadata = { title: "Chat · Enséñame Ya" };

/*
 * ═══════════════════════════════════════════════════════════════════════════
 *  /academia/chat (L2 · REQUERIMIENTOS §5 «Chat», RA-19)
 *
 *  SOLO LECTURA: la academia ve los hilos de sus tutores con sus alumnos y no
 *  escribe ni marca nada como leído. Equivalente: el visor de chat del admin
 *  (`admin/reportes`), con la lista en el formato de `academia/tutores` —chips
 *  de `PanelFiltro`, una tarjeta con filas de una línea y el ojo a la derecha—.
 *
 *  Los datos salen de `academia_conversaciones()` (`20261209170100`): los hilos
 *  donde el TUTOR es de la academia, también los de un tutor dado de baja. Los
 *  hilos donde el tutor de la academia es el ALUMNO quedan fuera a propósito.
 *  Los dos lados del hilo ven el aviso «{Academia} puede ver esta
 *  conversación» (`components/chat/academia-que-lee.ts`).
 * ═══════════════════════════════════════════════════════════════════════════
 */

type Hilo =
  Database["public"]["Functions"]["academia_conversaciones"]["Returns"][number];

const FILTROS: {
  id: string;
  label: string;
  match: (h: Hilo) => boolean;
  /** Solo se pinta si tiene alguno. */
  siHay?: boolean;
}[] = [
  { id: "todas", label: "Todas", match: () => true },
  { id: "individuales", label: "Individuales", match: (h) => h.kind !== "group" },
  { id: "grupales", label: "Grupales", match: (h) => h.kind === "group", siHay: true },
  {
    id: "bloqueadas",
    label: "Bloqueadas",
    match: (h) => Boolean(h.blocked_at),
    siHay: true,
  },
];

/** Bajo qué chips se ve un trozo de pantalla (ver `PanelFiltro`). */
const filtrosDe = (rows: Hilo[]) =>
  FILTROS.filter((x) => rows.some(x.match))
    .map((x) => x.id)
    .join(" ");

export default async function AcademiaChatPage({
  searchParams,
}: {
  searchParams: Promise<{ a?: string }>;
}) {
  const { a } = await searchParams;
  const { academia, academyId, verComoId } = await requireAcademiaPropia(a);
  const supabase = await createClient();

  const [{ data, error }, tz] = await Promise.all([
    supabase.rpc("academia_conversaciones", { p_academy: academyId }),
    getUserTimezone(),
  ]);
  // Regla de oro 10: con error, «tus tutores todavía no hablaron con nadie»
  // sería la mentira más creíble. Se avisa del fallo.
  if (error) {
    console.error("[academia/chat] academia_conversaciones:", error.code, error.message);
  }
  const hilos = (data ?? []) as Hilo[];

  const enlace = (ruta: string) => enlaceAcademia(ruta, verComoId);

  return (
    <AcademiaShell
      verComoId={verComoId}
      title="Chat"
      description="Las conversaciones de tus tutores con sus alumnos. Puedes leerlas; no puedes escribir en ellas."
    >
      {/* Lo que la academia puede y no puede hacer aquí, dicho antes de la
          lista: igual que el aviso de `admin/reportes`. */}
      <PanelCard>
        <p className="text-[13px] text-[#6b6b6b]">
          Tus tutores y sus alumnos ven en cada conversación el aviso «
          {academia.name} puede ver esta conversación». Leer un hilo desde aquí
          no lo marca como leído para nadie.
        </p>
      </PanelCard>

      {/* ⚠️ `base` sin el `?a=` de «Ver como», igual que en Tutores. */}
      <PanelFiltro
        base="/academia/chat"
        sufijo={{ uno: "conversación", varios: "conversaciones" }}
        chips={FILTROS.map((x) => {
          const total = hilos.filter(x.match).length;
          return {
            id: x.id,
            label: x.label,
            total,
            oculto: x.siHay ? total === 0 : false,
          };
        })}
      >
        {error ? (
          <PanelCard className="border-[#f0bfbf] bg-[#fdf5f5]">
            <p className="text-[13px] text-[#bf3333]">
              No pudimos cargar las conversaciones. Recarga la página; si vuelve
              a fallar, escríbenos a soporte. No quiere decir que no las haya.
            </p>
          </PanelCard>
        ) : null}

        {!error && hilos.length === 0 ? (
          <PanelCard>
            <p className="text-[13px] text-[#6b6b6b]">
              Tus tutores todavía no tienen conversaciones con alumnos. Cuando
              alguien les escriba, aparecerá aquí.
            </p>
          </PanelCard>
        ) : null}

        {!error && hilos.length > 0 ? (
          <>
            <PanelCard
              data-f={FILTROS.filter((x) => !hilos.some(x.match))
                .map((x) => x.id)
                .join(" ")}
            >
              <p className="text-[13px] text-[#6b6b6b]">
                No hay conversaciones en este filtro.
              </p>
            </PanelCard>

            <PanelCard data-f={filtrosDe(hilos)}>
              <ul className="divide-y divide-[#e0e0e0]">
                {hilos.map((h) => {
                  const grupal = h.kind === "group";
                  const tutor = h.tutor_name?.trim() || "Tutor";
                  const otro = grupal
                    ? `Clase grupal · ${h.group_title?.trim() || "Mentoría"}`
                    : h.student_name?.trim() || "Alumno";
                  const cuando = h.last_message_at ?? h.created_at;
                  const n = Number(h.mensajes);
                  return (
                    <li
                      key={h.id}
                      data-f={filtrosDe([h])}
                      className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 py-3 first:pt-0 last:pb-0"
                    >
                      <div className="min-w-[180px] flex-1">
                        <p className="truncate text-[13px] font-semibold text-[#19191f]">
                          {tutor} <span className="font-normal text-[#6b6b6b]">con</span>{" "}
                          {otro}
                        </p>
                        <p className="truncate text-[12px] text-[#404040]">
                          {h.ultimo_mensaje?.trim() || "Sin mensajes todavía"}
                        </p>
                        <p className="text-[11.5px] text-[#6b6b6b]">
                          {cuando ? formatShortDate(cuando, tz) : "—"} · {n}{" "}
                          {n === 1 ? "mensaje" : "mensajes"}
                        </p>
                      </div>

                      {/* Rejilla fija `estado · ojo`, como Tutores: el hueco
                          vacío se pinta para que el icono no baile. */}
                      <div className="ml-auto grid shrink-0 grid-cols-[110px_36px] items-center justify-items-end gap-2">
                        {h.blocked_at ? (
                          <StatusPill tone="red" className="whitespace-nowrap">
                            Bloqueada
                          </StatusPill>
                        ) : grupal ? (
                          <StatusPill tone="blue" className="whitespace-nowrap">
                            Grupal
                          </StatusPill>
                        ) : (
                          <span />
                        )}
                        <PanelIconButton asChild label="Leer la conversación">
                          <Link href={enlace(`/academia/chat/${h.id}`)}>
                            <EyeIcon aria-hidden className="size-4" />
                          </Link>
                        </PanelIconButton>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </PanelCard>
          </>
        ) : null}
      </PanelFiltro>

      {hilos.length >= 500 ? (
        <p className="text-[12.5px] text-[#6b6b6b]">
          Se muestran las 500 conversaciones más recientes.
        </p>
      ) : null}
    </AcademiaShell>
  );
}
