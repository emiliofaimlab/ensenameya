import Link from "next/link";
import { ChevronDownIcon, FileTextIcon } from "lucide-react";

import { requireRole } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";
import {
  PanelCard,
  StatusPill,
  type PillTone,
} from "@/components/layout/panel-shell";
import { AdminShell } from "@/components/layout/admin-shell";
import { Button } from "@/components/ui/button";
import type { Database } from "@/lib/database.types";

import { pedirSeguimiento } from "./actions";
import { SeleccionarTodos } from "./seleccionar-todos";

export const metadata = { title: "Tutores · Enséñame Ya" };

type Approval = Database["public"]["Enums"]["tutor_approval_status"];

/** Chips del Figma (213:51): Por aprobar / Aprobados / Suspendidos. */
const FILTERS: { id: string; label: string; statuses: Approval[] }[] = [
  { id: "por-aprobar", label: "Por aprobar", statuses: ["pending"] },
  { id: "aprobados", label: "Aprobados", statuses: ["approved"] },
  { id: "suspendidos", label: "Suspendidos", statuses: ["suspended", "rejected"] },
];

const APPROVAL_PILL: Record<Approval, { label: string; tone: PillTone }> = {
  pending: { label: "Por aprobar", tone: "amber" },
  approved: { label: "Aprobado", tone: "green" },
  rejected: { label: "Rechazado", tone: "red" },
  suspended: { label: "Suspendido", tone: "red" },
};

const fmtDate = (iso: string) =>
  new Date(iso).toLocaleDateString("es", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

/**
 * US-1101 (SCR-AD03/AD04) — tutores por aprobar y aprobados, misma vista con
 * chips. Lee por RLS con la sesión del admin; el `service_role` no aparece.
 */
export default async function AdminTutoresPage({
  searchParams,
}: {
  searchParams: Promise<{ f?: string; seguimiento?: string; docs?: string }>;
}) {
  await requireRole("admin");
  const { f, seguimiento, docs } = await searchParams;
  const filter = FILTERS.find((x) => x.id === f) ?? FILTERS[0];

  const supabase = await createClient();
  // ⚠️ `profiles!tutor_profiles_profile_id_fkey` — el nombre de la FK, no basta
  // con "profiles". Desde `tutor_views` (EY-186, `20260827140000`) hay DOS
  // caminos entre `tutor_profiles` y `profiles`: la FK directa y el
  // muchos-a-muchos que PostgREST deduce de esa tabla puente (su PK son dos
  // FKs, una a cada lado). Con dos caminos el embed corto es ambiguo y la
  // consulta entera se cae con PGRST201.
  const { data, error } = await supabase
    .from("tutor_profiles")
    .select(
      "profile_id, headline, approval_status, identity_verification_status, created_at, profiles!tutor_profiles_profile_id_fkey(full_name), academy:academies!tutor_profiles_academy_id_fkey(name)",
    )
    .order("created_at", { ascending: true }); // los que más llevan esperando, primero

  // Se revienta a propósito en vez de pintar la lista vacía. Esto es una COLA
  // DE MODERACIÓN: "No hay tutores en este filtro" y "la consulta falló" se ven
  // igual en pantalla, y el primero hace cerrar la pestaña tan tranquilo. Fue
  // exactamente lo que pasó el 28-ago — la pantalla decía (0) en los tres chips
  // mientras el badge del menú, que no lleva embed, contaba 10.
  if (error) throw new Error(`No se pudo leer la cola de tutores: ${error.message}`);

  const tutors = data ?? [];

  // Categorías en consulta aparte: `tutor_categories.tutor_id` apunta a
  // `profiles`, no a `tutor_profiles`, así que el embed directo no existe.
  const { data: catRows } = await supabase
    .from("tutor_categories")
    .select("tutor_id, categories(name)")
    .in("tutor_id", tutors.map((t) => t.profile_id));
  const catsByTutor = new Map<string, string[]>();
  for (const r of catRows ?? []) {
    if (!r.categories?.name) continue;
    const list = catsByTutor.get(r.tutor_id) ?? [];
    list.push(r.categories.name);
    catsByTutor.set(r.tutor_id, list);
  }
  // Reunión 11-dic · qué correos de seguimiento lleva cada tutor por aprobar.
  // Regla 10: el fallo se ve, no se convierte en «ninguno enviado».
  const porAprobar = filter.id === "por-aprobar";
  const seguimientos = new Map<string, { paso: number; encolado_at: string | null }[]>();
  if (porAprobar) {
    const { data: segs, error: errSegs } = await supabase
      .from("tutor_seguimientos")
      .select("tutor_id, paso, encolado_at")
      .order("paso");
    if (errSegs) throw new Error(`No se pudieron leer los seguimientos: ${errSegs.message}`);
    for (const s of segs ?? []) {
      const list = seguimientos.get(s.tutor_id) ?? [];
      list.push(s);
      seguimientos.set(s.tutor_id, list);
    }
  }
  const aviso = avisoSeguimiento(seguimiento);

  // Reunión 16-dic (Néstor): de un vistazo, quién subió documentos. Una lectura
  // de toda la tabla (el admin la ve por RLS): con ~250 tutores el `.in()` de
  // ids ya roza el largo de URL. Regla 10: un fallo revienta, no pinta «gris».
  const docsPorTutor = new Map<string, EstadoDocs>();
  if (porAprobar) {
    const { data: docRows, error: errDocs } = await supabase
      .from("verification_documents")
      .select("tutor_id, status");
    if (errDocs) throw new Error(`No se pudieron leer los documentos: ${errDocs.message}`);
    for (const d of docRows ?? []) {
      const antes = docsPorTutor.get(d.tutor_id);
      if (d.status === "pending") docsPorTutor.set(d.tutor_id, "pendientes");
      else if (d.status === "approved" && antes !== "pendientes")
        docsPorTutor.set(d.tutor_id, "aprobados");
    }
  }
  const estadoDocs = (id: string): EstadoDocs => docsPorTutor.get(id) ?? "sin";
  const filtroDocs = DOCS.find((d) => d.id === docs)?.id ?? null;

  const counts = Object.fromEntries(
    FILTERS.map((x) => [
      x.id,
      tutors.filter((t) => x.statuses.includes(t.approval_status)).length,
    ]),
  );
  const enFiltro = tutors.filter((t) =>
    filter.statuses.includes(t.approval_status),
  );
  const visible =
    porAprobar && filtroDocs
      ? enFiltro.filter((t) => estadoDocs(t.profile_id) === filtroDocs)
      : enFiltro;
  const docsCount = (id: EstadoDocs) =>
    enFiltro.filter((t) => estadoDocs(t.profile_id) === id).length;

  return (
    <AdminShell
      title="Tutores"
      description="Por aprobar y aprobados (misma vista, AD03/AD04)."
      // MN-14a. La actividad no cabe en esta lista —son chips de APROBACIÓN, y
      // mezclar «puede dar clase» con «da clase» confunde las dos preguntas—,
      // pero se entra desde aquí porque es de quien habla. No hay entrada en el
      // menú lateral: `ADMIN_ITEMS` vive en `app-sidebar.tsx`, que no es de esta
      // ficha. Si esta pantalla se usa, merece su propio ítem.
      // El CSV se sirve también desde aquí, y no solo desde «Mentorías
      // impartidas», porque «la lista de tutores» se busca en ESTA pantalla —
      // es el mismo error de nombre que llevó al cliente a buscar el reporte de
      // alumnos en «Reportes». El fichero sale de `tutor_teaching_record`, que
      // trae a TODOS los tutores con su contacto, no solo a los del chip activo.
      actions={
        <div className="flex flex-wrap gap-2">
          <Button
            asChild
            variant="outline"
            className="h-9 rounded-[8px] px-3.5 text-[13px] text-[#595959]"
          >
            <Link href="/admin/tutores/actividad">Mentorías impartidas</Link>
          </Button>
          <Button
            asChild
            variant="outline"
            className="h-9 rounded-[8px] px-3.5 text-[13px] text-[#595959]"
          >
            <a href="/api/admin/export?tipo=tutores">Descargar CSV</a>
          </Button>
        </div>
      }
    >
      <div className="flex flex-wrap gap-2">
        {FILTERS.map((x) => {
          const on = x.id === filter.id;
          return (
            <Link
              key={x.id}
              href={
                x.id === "por-aprobar"
                  ? "/admin/tutores"
                  : `/admin/tutores?f=${x.id}`
              }
              className={cn(
                "inline-flex h-9 items-center rounded-full border px-4 text-[13px] transition-colors",
                on
                  ? "border-brand bg-brand font-semibold text-white"
                  : "border-[#e0e0e0] bg-card text-[#6b6b6b] hover:border-brand hover:text-brand",
              )}
            >
              {x.label} ({counts[x.id]})
            </Link>
          );
        })}
      </div>

      {porAprobar ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="text-[13px] text-[#6b6b6b]">Documentos:</span>
          {[{ id: null, label: "Todos" } as const, ...DOCS].map((d) => {
            const on = d.id === filtroDocs;
            return (
              <Link
                key={d.id ?? "todos"}
                href={d.id ? `/admin/tutores?docs=${d.id}` : "/admin/tutores"}
                className={cn(
                  "inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-[12.5px] transition-colors",
                  on
                    ? "border-[#19191f] bg-[#19191f] font-semibold text-white"
                    : "border-[#e0e0e0] bg-card text-[#6b6b6b] hover:border-[#19191f]",
                )}
              >
                {d.id ? <FileTextIcon className={cn("size-3.5", on ? "" : DOCS_COLOR[d.id])} aria-hidden /> : null}
                {d.label} ({d.id ? docsCount(d.id) : enFiltro.length})
              </Link>
            );
          })}
        </div>
      ) : null}

      {visible.length === 0 ? (
        <PanelCard>
          <p className="text-[13px] text-[#6b6b6b]">
            No hay tutores en este filtro.
          </p>
        </PanelCard>
      ) : (
        <form action={pedirSeguimiento}>
        {porAprobar ? (
          <PanelCard className="mb-3 flex flex-wrap items-center gap-3">
            <SeleccionarTodos />
            {/* Reunión 16-dic · los 3 correos en un desplegable nativo: los
                botones siguen dentro del <form>, así que no hace falta JS. */}
            <details className="relative">
              <summary className="inline-flex h-9 cursor-pointer list-none items-center gap-1.5 rounded-[8px] border border-[#e0e0e0] bg-card px-3.5 text-[13px] text-[#595959] [&::-webkit-details-marker]:hidden">
                Enviar correo a los marcados
                <ChevronDownIcon className="size-4" aria-hidden />
              </summary>
              <div className="absolute left-0 z-10 mt-1 flex w-56 flex-col rounded-[10px] border border-[#e0e0e0] bg-card p-1 shadow-md">
                {SEGUIMIENTOS.map((s) => (
                  <button
                    key={s.paso}
                    type="submit"
                    name="paso"
                    value={s.paso}
                    className="rounded-lg px-3 py-2 text-left text-[13px] text-[#19191f] hover:bg-accent"
                  >
                    {s.paso} · {s.nombre}
                  </button>
                ))}
              </div>
            </details>
            <p className="text-xs text-[#6b6b6b]">
              Hasta {TOPE_DIARIO} al día; a quien ya lo tiene no se le repite.
            </p>
            {aviso ? (
              <p className="w-full text-[13px] font-medium text-[#19191f]">{aviso}</p>
            ) : null}
          </PanelCard>
        ) : null}
        <PanelCard className="py-2">
          <ul className="divide-y divide-[#e0e0e0]">
            {visible.map((t) => {
              const pill = APPROVAL_PILL[t.approval_status];
              const cats = (catsByTutor.get(t.profile_id) ?? []).join(" · ");
              return (
                <li
                  key={t.profile_id}
                  className="flex flex-wrap items-center justify-between gap-3 py-4"
                >
                  <div className="flex min-w-0 items-start gap-3 sm:w-72">
                  {porAprobar ? (
                    <input
                      type="checkbox"
                      name="tutor"
                      value={t.profile_id}
                      aria-label={`Marcar a ${t.profiles?.full_name ?? "este tutor"}`}
                      className="mt-1 size-4 accent-brand"
                    />
                  ) : null}
                  <div className="min-w-0">
                    <p className="truncate text-[13.5px] font-semibold text-[#19191f]">
                      {t.profiles?.full_name ?? "Tutor sin nombre"}
                    </p>
                    <p className="truncate text-xs text-[#6b6b6b]">
                      {cats || t.headline || "Sin categorías"}
                    </p>
                    {/* RA-04 · el tutor de academia solo acredita identidad; la competencia la responde la academia. */}
                    {t.academy ? (
                      <p className="mt-1 text-xs font-semibold text-[#805710]">
                        {t.academy.name} · solo identidad
                      </p>
                    ) : null}
                    {porAprobar && seguimientos.has(t.profile_id) ? (
                      <p className="mt-1 text-xs text-[#6b6b6b]">
                        Correos:{" "}
                        {seguimientos
                          .get(t.profile_id)!
                          .map((s) =>
                            s.encolado_at
                              ? `${s.paso} enviado ${fmtDate(s.encolado_at)}`
                              : `${s.paso} en cola`,
                          )
                          .join(" · ")}
                      </p>
                    ) : null}
                  </div>
                  </div>
                  <div>
                    <p className="text-[11.5px] text-[#6b6b6b]">Solicitud</p>
                    <p className="text-[13px] font-medium text-[#404040]">
                      {fmtDate(t.created_at)}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    {porAprobar ? (
                      <span
                        role="img"
                        title={DOCS_LABEL[estadoDocs(t.profile_id)]}
                        aria-label={DOCS_LABEL[estadoDocs(t.profile_id)]}
                      >
                        <FileTextIcon
                          className={cn("size-5", DOCS_COLOR[estadoDocs(t.profile_id)])}
                          aria-hidden
                        />
                      </span>
                    ) : null}
                    <StatusPill tone={pill.tone}>
                      {pill.label}
                    </StatusPill>
                    <Button
                      asChild
                      variant="outline"
                      className="h-9 rounded-[8px] px-3.5 text-[13px] text-[#595959]"
                    >
                      <Link href={`/admin/tutores/${t.profile_id}`}>Ver</Link>
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        </PanelCard>
        </form>
      )}
    </AdminShell>
  );
}

/** Mismo valor que usa el job (`notifications-send`), para que el texto no mienta. */
const TOPE_DIARIO = Number(process.env.SEGUIMIENTO_TOPE_DIARIO ?? 60);

/** Reunión 16-dic: gris = nada (o solo borradores/rechazados), naranja = algo
 *  por revisar, verde = todo lo subido está aprobado. */
type EstadoDocs = "sin" | "pendientes" | "aprobados";
const DOCS: { id: EstadoDocs; label: string }[] = [
  { id: "pendientes", label: "Por revisar" },
  { id: "aprobados", label: "Aprobados" },
  { id: "sin", label: "Sin documentos" },
];
const DOCS_COLOR: Record<EstadoDocs, string> = {
  sin: "text-[#b3b3b3]",
  pendientes: "text-[#fe6a00]",
  aprobados: "text-[#16a34a]",
};
const DOCS_LABEL: Record<EstadoDocs, string> = {
  sin: "Sin documentos",
  pendientes: "Documentos por revisar",
  aprobados: "Documentos aprobados",
};

const SEGUIMIENTOS = [
  { paso: 1, nombre: "Bienvenida" },
  { paso: 2, nombre: "Dudas frecuentes" },
  { paso: 3, nombre: "Último aviso" },
] as const;

/** `?seguimiento=<paso>-<nuevos>-<marcados>` lo pone `pedirSeguimiento`. */
function avisoSeguimiento(q: string | undefined): string | null {
  if (q === "vacio") return "Marca al menos un tutor.";
  const [paso, nuevos, marcados] = (q ?? "").split("-").map(Number);
  if (!paso || Number.isNaN(nuevos) || Number.isNaN(marcados)) return null;
  const nombre = SEGUIMIENTOS.find((s) => s.paso === paso)?.nombre ?? `Correo ${paso}`;
  const repetidos = marcados - nuevos;
  return `«${nombre}» pedido para ${nuevos} tutor(es).${repetidos > 0 ? ` ${repetidos} ya lo tenían o ya no están por aprobar.` : ""}`;
}
