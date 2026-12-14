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
import { Button } from "@/components/ui/button";
import { AgregarAlumnos } from "./agregar-alumnos";
import { moverAGrupo } from "./actions";
import { Grupos, type Grupo } from "./grupos";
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
  searchParams: Promise<{ a?: string; g?: string }>;
}) {
  const { a, g } = await searchParams;
  const { academyId, verComoId } = await requireAcademiaPropia(a);
  const [tz, supabase] = await Promise.all([getUserTimezone(), createClient()]);

  // Reunión 11-dic · grupos y el nombre que pone la academia viven en
  // `academy_members`/`academy_groups`, no en la RPC: misma ola, en paralelo.
  const [{ data, error }, gruposRes, extrasRes] = await Promise.all([
    supabase.rpc("academia_alumnos", { p_academy: academyId }),
    supabase.from("academy_groups").select("id, name").eq("academy_id", academyId).order("name"),
    supabase
      .from("academy_members")
      .select("id, group_id, display_name")
      .eq("academy_id", academyId)
      .eq("role", "student"),
  ]);
  // Regla de oro 10 · si falla, la lista vacía diría «todavía no agregaste
  // alumnos» teniendo cincuenta: se pinta el error, no el vacío.
  if (error) {
    console.error("[academia/alumnos] academia_alumnos:", error.code, error.message);
  }
  if (gruposRes.error) throw gruposRes.error;
  if (extrasRes.error) throw extrasRes.error;

  const extras = new Map((extrasRes.data ?? []).map((m) => [m.id, m]));
  const todos = ((data ?? []) as Alumno[]).map((x) => ({
    ...x,
    display_name: extras.get(x.member_id)?.display_name ?? null,
    group_id: extras.get(x.member_id)?.group_id ?? null,
  }));
  const vivos = todos.filter((x) => x.status !== "removed");
  const grupos: Grupo[] = (gruposRes.data ?? []).map((gr) => ({
    ...gr,
    alumnos: vivos.filter((x) => x.group_id === gr.id).length,
  }));
  const nombreGrupo = new Map(grupos.map((gr) => [gr.id, gr.name]));
  const actual = g === "sin-grupo" || nombreGrupo.has(g ?? "") ? (g as string) : null;
  const alumnos =
    actual === null ? todos
    : actual === "sin-grupo" ? todos.filter((x) => !x.group_id)
    : todos.filter((x) => x.group_id === actual);
  const enlace = (ruta: string) => enlaceAcademia(ruta, verComoId);
  const enlacesGrupo: Record<string, string> = {
    todos: enlace("/academia/alumnos"),
    "sin-grupo": enlace("/academia/alumnos?g=sin-grupo"),
    ...Object.fromEntries(grupos.map((gr) => [gr.id, enlace(`/academia/alumnos?g=${gr.id}`)])),
  };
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

      <PanelCard>
        <h2 className="text-base font-semibold text-[#19191f]">Grupos</h2>
        <p className="mt-0.5 mb-3 text-[12.5px] text-[#6b6b6b]">
          Agrupa a tus alumnos por grado o sección para encontrarlos rápido.
        </p>
        <Grupos
          academyId={academyId}
          grupos={grupos}
          actual={actual}
          enlace={enlacesGrupo}
          total={vivos.length}
          sinGrupo={vivos.filter((x) => !x.group_id).length}
        />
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
        <form action={moverAGrupo}>
        <input type="hidden" name="academyId" value={academyId} />
        {grupos.length > 0 ? (
          <PanelCard className="mb-3 flex flex-wrap items-center gap-2">
            <label htmlFor="mover-grupo" className="text-[13px] text-[#404040]">
              Mover los marcados a
            </label>
            <select
              id="mover-grupo"
              name="grupo"
              className="h-9 rounded-[8px] border border-input bg-card px-2.5 text-[13px]"
            >
              {grupos.map((gr) => (
                <option key={gr.id} value={gr.id}>{gr.name}</option>
              ))}
              <option value="">Sin grupo</option>
            </select>
            <Button type="submit" variant="outline" className="h-9">Mover</Button>
          </PanelCard>
        ) : null}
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
                      grupo={x.group_id ? nombreGrupo.get(x.group_id) ?? null : null}
                      marcable={grupos.length > 0}
                    />
                  ))}
                </ul>
              </div>
            );
          })}
        </PanelCard>
        </form>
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
  grupo,
  marcable,
}: {
  alumno: Alumno;
  academyId: string;
  tz: string;
  href: string;
  grupo: string | null;
  /** Con casilla para «Mover a grupo» (solo si hay grupos y no es baja). */
  marcable: boolean;
}) {
  const estado = ESTADO_ALUMNO[alumno.status] ?? ESTADO_ALUMNO.removed;
  const nombre = nombreDeAlumno(alumno);
  const conNombre = nombre !== alumno.email;
  const n = Number(alumno.reservas ?? 0);

  return (
    <li className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 py-3">
      {marcable && alumno.status !== "removed" ? (
        <input
          type="checkbox"
          name="member"
          value={alumno.member_id}
          aria-label={`Marcar a ${nombre}`}
          className="size-4 accent-brand"
        />
      ) : null}
      <div className="min-w-[180px] flex-1">
        <p className="truncate text-[13px] font-semibold text-[#19191f]">
          {nombre}
          {grupo ? (
            <span className="ml-2 rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-[#404040]">
              {grupo}
            </span>
          ) : null}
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
