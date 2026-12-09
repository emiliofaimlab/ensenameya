import { EyeIcon } from "lucide-react";
import Link from "next/link";

import { requireAcademiaPropia } from "@/lib/auth/academia";
import { getUserTimezone } from "@/lib/auth/server";
import { formatShortDate } from "@/lib/booking";
import { createClient } from "@/lib/supabase/server";
import { enlaceAcademia } from "@/components/academia/enlaces";
import { AcademiaShell } from "@/components/layout/academia-shell";
import {
  PanelCard,
  PanelIconButton,
  StatusPill,
} from "@/components/layout/panel-shell";
import { AgregarAlumnos } from "./agregar-alumnos";
import { BajaAlumno } from "./baja-alumno";
import { ESTADO_ALUMNO, nombreDeAlumno, type Alumno } from "./estados";

export const metadata = { title: "Alumnos · Mi academia · Enséñame Ya" };

/*
 * ═══════════════════════════════════════════════════════════════════════════
 *  /academia/alumnos (A3 · REQUERIMIENTOS §5 «Alumnos», PLAN-CIERRE L1)
 *
 *  Copia la estructura de `tutor/reservas/page.tsx` (§0.2 del plan: no hay
 *  Figma de academias): una tarjeta con la lista partida por rótulos de grupo
 *  y filas de una línea con la rejilla fija de acciones `estado · acción · ojo`.
 *
 *  ⚠️ Sin `PanelFiltro`, a propósito: arma la URL como `${base}?f=…` y en
 *  «Ver como» la base ya lleva `?a=<id>`, así que el chip rompería la query y
 *  el admin de EY perdería la academia. Los tres estados van como grupos
 *  (ACTIVOS · INVITADOS · DE BAJA), igual que PRÓXIMAS/PASADAS en Reservas.
 *
 *  Escrituras: agregar → `/api/academia/alumnos` (RPC + NTF-42); baja →
 *  `/api/academia/alumnos/baja`. Las dos con la sesión del usuario.
 * ═══════════════════════════════════════════════════════════════════════════
 */

const GRUPOS: { status: string; titulo: string }[] = [
  { status: "active", titulo: "Activos" },
  { status: "invited", titulo: "Invitados" },
  { status: "removed", titulo: "De baja" },
];

/** Rótulo de grupo: el mismo de `tutor/reservas` (§4.4). */
function RotuloDeGrupo({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="pt-3 pb-1 text-[11px] font-semibold tracking-[0.08em] text-[#6b6b6b] uppercase">
      {children}
    </h2>
  );
}

/** La fecha que dice algo según el estado: desde cuándo está o cuándo se invitó. */
function fechaDe(a: Alumno, tz: string): string {
  if (a.status === "active" && a.accepted_at)
    return `Activo desde el ${formatShortDate(a.accepted_at, tz)}`;
  if (a.status === "invited" && a.invited_at)
    return `Invitado el ${formatShortDate(a.invited_at, tz)}`;
  if (a.invited_at) return `Agregado el ${formatShortDate(a.invited_at, tz)}`;
  return "—";
}

export default async function AcademiaAlumnosPage({
  searchParams,
}: {
  searchParams: Promise<{ a?: string }>;
}) {
  const { a } = await searchParams;
  const { academyId, verComoId } = await requireAcademiaPropia(a);
  const [tz, supabase] = await Promise.all([getUserTimezone(), createClient()]);

  const { data, error } = await supabase.rpc("academia_alumnos", {
    p_academy: academyId,
  });
  // Regla de oro 10 · si falla, la lista vacía diría «todavía no agregaste
  // alumnos» teniendo cincuenta: se pinta el error, no el vacío.
  if (error) {
    console.error("[academia/alumnos] academia_alumnos:", error.code, error.message);
  }
  const alumnos = (data ?? []) as Alumno[];
  const enlace = (ruta: string) => enlaceAcademia(ruta, verComoId);

  const activos = alumnos.filter((x) => x.status === "active").length;
  const invitados = alumnos.filter((x) => x.status === "invited").length;

  return (
    <AcademiaShell
      verComoId={verComoId}
      title="Alumnos"
      description={
        error || alumnos.length === 0
          ? "Tu lista de alumnos: ven las mentorías privadas de tu academia."
          : `${activos} ${activos === 1 ? "activo" : "activos"} · ${invitados} ${invitados === 1 ? "invitado" : "invitados"} sin aceptar.`
      }
    >
      <PanelCard>
        <h2 className="text-base font-semibold text-[#19191f]">
          Agregar alumnos
        </h2>
        <AgregarAlumnos academyId={academyId} />
      </PanelCard>

      {error ? (
        <PanelCard className="border-[#f0bfbf] bg-[#fdf5f5]">
          <p className="text-[13px] text-[#bf3333]">
            No pudimos cargar tus alumnos. Recarga la página; si vuelve a
            fallar, escríbenos a soporte.
          </p>
        </PanelCard>
      ) : null}

      {!error && alumnos.length === 0 ? (
        <PanelCard>
          <p className="text-[13px] text-[#6b6b6b]">
            Todavía no agregaste alumnos. Pega sus correos arriba: los que ya
            tienen cuenta entran al momento y el resto recibe una invitación.
          </p>
        </PanelCard>
      ) : null}

      {!error && alumnos.length > 0 ? (
        <PanelCard className="px-5 py-2">
          {GRUPOS.map((g, i) => {
            const filas = alumnos.filter((x) => x.status === g.status);
            if (filas.length === 0) return null;
            const hayAntes = GRUPOS.slice(0, i).some((p) =>
              alumnos.some((x) => x.status === p.status),
            );
            return (
              <div
                key={g.status}
                className={hayAntes ? "mt-1.5 border-t border-[#e0e0e0]" : undefined}
              >
                <RotuloDeGrupo>
                  {g.titulo}{" "}
                  <span className="font-normal tabular-nums">({filas.length})</span>
                </RotuloDeGrupo>
                <ul className="divide-y divide-[#e0e0e0]">
                  {filas.map((x) => (
                    <FilaDeAlumno
                      key={x.member_id}
                      alumno={x}
                      academyId={academyId}
                      tz={tz}
                      href={enlace(`/academia/alumnos/${x.member_id}`)}
                    />
                  ))}
                </ul>
              </div>
            );
          })}
        </PanelCard>
      ) : null}
    </AcademiaShell>
  );
}

/**
 * Fila de una línea: nombre (o correo) · correo · fecha · reservas, y las
 * acciones en la MISMA rejilla fija de Reservas `estado(104) · baja(36) ·
 * ojo(36)`. Los de baja dejan el hueco vacío para que el ojo no baile.
 */
function FilaDeAlumno({
  alumno,
  academyId,
  tz,
  href,
}: {
  alumno: Alumno;
  academyId: string;
  tz: string;
  href: string;
}) {
  const estado = ESTADO_ALUMNO[alumno.status] ?? ESTADO_ALUMNO.removed;
  const nombre = nombreDeAlumno(alumno);
  const conNombre = nombre !== alumno.email;
  const n = Number(alumno.reservas ?? 0);

  return (
    <li className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 py-3">
      <div className="min-w-[180px] flex-1">
        <p className="truncate text-[13px] font-semibold text-[#19191f]">
          {nombre}
        </p>
        <p className="truncate text-[12px] text-[#404040]">
          {conNombre ? (
            <>
              {alumno.email}
              {" · "}
            </>
          ) : null}
          {fechaDe(alumno, tz)}
          {" · "}
          <span className="tabular-nums">
            {n} {n === 1 ? "reserva" : "reservas"}
          </span>
        </p>
      </div>

      <div className="ml-auto grid shrink-0 grid-cols-[104px_36px_36px] items-center justify-items-end gap-2">
        <StatusPill tone={estado.tone} className="whitespace-nowrap">
          {estado.label}
        </StatusPill>
        {alumno.status !== "removed" ? (
          <BajaAlumno
            academyId={academyId}
            memberId={alumno.member_id}
            nombre={nombre}
            invitado={alumno.status === "invited"}
          />
        ) : (
          <span />
        )}
        <PanelIconButton asChild label="Ver alumno">
          <Link href={href}>
            <EyeIcon aria-hidden className="size-4" />
          </Link>
        </PanelIconButton>
      </div>
    </li>
  );
}
