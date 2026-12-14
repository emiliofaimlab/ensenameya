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
import { estadoTutor } from "./estados";
import { InvitarTutor, ReenviarInvitacion } from "./invitar-tutor";

export const metadata = { title: "Tutores · Enséñame Ya" };

/*
 * ═══════════════════════════════════════════════════════════════════════════
 *  /academia/tutores (A3 · REQUERIMIENTOS §5 «Tutores», RA-03, RA-04, RA-17)
 *
 *  Copia `tutor/reservas/page.tsx` (PLAN-CIERRE-ACADEMIAS §0.2: no hay Figma de
 *  academias): chips de `PanelFiltro` con contador, una tarjeta con filas de una
 *  línea y la rejilla fija de acciones a la derecha.
 *
 *  Los datos salen de `academia_tutores()` (20261209160000), que une la
 *  invitación (`academy_members`) y la pertenencia real
 *  (`tutor_profiles.academy_id`). El `estado` lo calcula la RPC.
 * ═══════════════════════════════════════════════════════════════════════════
 */

type Tutor = Database["public"]["Functions"]["academia_tutores"]["Returns"][number];

const FILTROS: {
  id: string;
  label: string;
  match: (t: Tutor) => boolean;
  /** Solo se pinta si tiene alguno (o es el activo). */
  siHay?: boolean;
}[] = [
  { id: "todos", label: "Todos", match: () => true },
  { id: "invitados", label: "Invitados", match: (t) => t.estado === "invitado" },
  {
    id: "en-revision",
    label: "Identidad en revisión",
    match: (t) => t.estado === "identidad_en_revision",
  },
  { id: "activos", label: "Activos", match: (t) => t.estado === "activo" },
  {
    id: "rechazados",
    label: "Rechazados",
    match: (t) => t.estado === "rechazado",
    siHay: true,
  },
  { id: "bajas", label: "Bajas", match: (t) => t.estado === "baja" },
];

/** Bajo qué chips se ve un trozo de pantalla (ver `PanelFiltro`). */
const filtrosDe = (rows: Tutor[]) =>
  FILTROS.filter((x) => rows.some(x.match))
    .map((x) => x.id)
    .join(" ");

export default async function AcademiaTutoresPage({
  searchParams,
}: {
  searchParams: Promise<{ a?: string }>;
}) {
  const { a } = await searchParams;
  const { academyId, verComoId } = await requireAcademiaPropia(a);
  const supabase = await createClient();

  const [{ data, error }, tz, cats] = await Promise.all([
    supabase.rpc("academia_tutores", { p_academy: academyId }),
    getUserTimezone(),
    // Reunión 11-dic · las materias del paquete inicial (solo las activas).
    supabase.from("categories").select("id, name").eq("is_active", true).order("sort_order"),
  ]);
  // Regla de oro 10: con error, `data` es null y «todavía no tienes tutores»
  // sería la mentira más creíble. Se avisa del fallo, no de una lista vacía.
  if (error) console.error("[academia/tutores] academia_tutores:", error.code, error.message);
  const tutores = (data ?? []) as Tutor[];

  const enlace = (ruta: string) => enlaceAcademia(ruta, verComoId);

  return (
    <AcademiaShell
      verComoId={verComoId}
      title="Tutores"
      description="Invita a tus tutores y edita la ficha con la que los ven los alumnos."
    >
      <InvitarTutor
        academyId={academyId}
        categorias={(cats.data ?? []).map((c) => ({ id: c.id, label: c.name }))}
      />

      {/* ⚠️ `base` sin el `?a=` de «Ver como»: `PanelFiltro` pega `?f=` a pelo
          y con la query dentro saldría `?a=x?f=y`, que rompe los dos. Pulsar un
          chip no vuelve al servidor, así que los enlaces de la página
          conservan el `?a=`; solo una recarga tras filtrar lo pierde. */}
      <PanelFiltro
        base="/academia/tutores"
        sufijo={{ uno: "tutor", varios: "tutores" }}
        chips={FILTROS.map((x) => {
          const total = tutores.filter(x.match).length;
          return {
            id: x.id,
            label: x.label,
            total,
            // «Invitados» es lo único que espera algo (que acepten).
            naranja: x.id === "invitados",
            oculto: x.siHay ? total === 0 : false,
          };
        })}
      >
        {error ? (
          <PanelCard className="border-[#f0bfbf] bg-[#fdf5f5]">
            <p className="text-[13px] text-[#bf3333]">
              No pudimos cargar tus tutores. Recarga la página; si vuelve a
              fallar, escríbenos a soporte.
            </p>
          </PanelCard>
        ) : null}

        {!error && tutores.length === 0 ? (
          <PanelCard>
            <p className="text-[13px] text-[#6b6b6b]">
              Todavía no tienes tutores. Invita al primero con su correo: cuando
              cree su cuenta, aparecerá aquí.
            </p>
          </PanelCard>
        ) : null}

        {!error && tutores.length > 0 ? (
          <>
            <PanelCard
              data-f={FILTROS.filter((x) => !tutores.some(x.match))
                .map((x) => x.id)
                .join(" ")}
            >
              <p className="text-[13px] text-[#6b6b6b]">
                No hay tutores en este filtro.
              </p>
            </PanelCard>

            <PanelCard data-f={filtrosDe(tutores)}>
              <ul className="divide-y divide-[#e0e0e0]">
                {tutores.map((t) => {
                  const estado = estadoTutor(t.estado);
                  const nombre = t.full_name?.trim() || t.email || "Tutor";
                  // Ficha solo si hay perfil de tutor: un invitado sin cuenta
                  // no tiene ficha que editar todavía.
                  const conFicha = Boolean(t.profile_id) && t.estado !== "invitado";
                  const puedeReenviar = t.estado === "invitado" && Boolean(t.email);
                  return (
                    <li
                      key={t.member_id ?? t.profile_id ?? t.email}
                      data-f={filtrosDe([t])}
                      className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 py-3 first:pt-0 last:pb-0"
                    >
                      <div className="min-w-[180px] flex-1">
                        <p className="truncate text-[13px] font-semibold text-[#19191f]">
                          {nombre}
                        </p>
                        <p className="truncate text-[12px] text-[#404040]">
                          {t.email ?? "Sin correo"}
                          {t.invited_at
                            ? ` · Invitado el ${formatShortDate(t.invited_at, tz)}`
                            : ""}
                          {t.estado !== "invitado"
                            ? ` · ${t.ofertas} ${Number(t.ofertas) === 1 ? "mentoría" : "mentorías"}`
                            : ""}
                        </p>
                      </div>

                      {/* Rejilla fija `estado · acción · ojo`, como Reservas:
                          el hueco vacío se pinta para que los iconos no bailen. */}
                      <div className="ml-auto grid shrink-0 grid-cols-[160px_36px_36px] items-center justify-items-end gap-2">
                        <StatusPill tone={estado.tone} className="whitespace-nowrap">
                          {estado.label}
                        </StatusPill>
                        {puedeReenviar ? (
                          <ReenviarInvitacion academyId={academyId} email={t.email!} />
                        ) : (
                          <span />
                        )}
                        {conFicha ? (
                          <PanelIconButton asChild label="Ver ficha">
                            <Link href={enlace(`/academia/tutores/${t.profile_id}`)}>
                              <EyeIcon aria-hidden className="size-4" />
                            </Link>
                          </PanelIconButton>
                        ) : (
                          <span />
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </PanelCard>
          </>
        ) : null}
      </PanelFiltro>

      {/* RA-04 dicho en pantalla: qué revisa EY y qué no. */}
      <p className="text-[12.5px] text-[#6b6b6b]">
        Enséñame Ya solo verifica la identidad de tus tutores; su formación la
        respondes tú. Mientras su identidad está en revisión no pueden dar
        clases.
      </p>
    </AcademiaShell>
  );
}
