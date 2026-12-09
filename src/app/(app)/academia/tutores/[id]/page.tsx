import { notFound } from "next/navigation";

import { requireAcademiaPropia } from "@/lib/auth/academia";
import { getUserTimezone } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";
import { formatShortDate } from "@/lib/booking";
import { storageUrl } from "@/lib/catalog/format";
import { enlaceAcademia } from "@/components/academia/enlaces";
import { AcademiaShell } from "@/components/layout/academia-shell";
import { PanelCard, StatusPill } from "@/components/layout/panel-shell";
import type { Database } from "@/lib/database.types";
import { StudentAvatar } from "../../../tutor/student-avatar";
import { estadoTutor } from "../estados";
import { BajaTutor } from "./baja-tutor";
import { FichaForm, type FichaInicial } from "./ficha-form";

/** Título FIJO, sin el nombre: acaba en el historial (`tutor/alumnos/[id]`). */
export const metadata = { title: "Ficha del tutor · Enséñame Ya" };

type Tutor = Database["public"]["Functions"]["academia_tutores"]["Returns"][number];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/*
 * ═══════════════════════════════════════════════════════════════════════════
 *  /academia/tutores/[id] (A3 · §5 «Tutores», RA-17)
 *
 *  Copia `tutor/alumnos/[id]/page.tsx`: cabecera con foto y nombre, la fila de
 *  cifras y debajo las tarjetas. `[id]` es el `profile_id` del tutor.
 *
 *  Quién es de la academia lo decide `academia_tutores()` (con la puerta
 *  dentro), no la URL: un id que no está en esa lista es un 404.
 *
 *  La ficha editable se lee con `academia_tutor()` (20261209160500), que pasa
 *  por la puerta y ve también a los tutores en revisión: la RLS de
 *  `tutor_profiles` solo enseña los aprobados. `inicial = null` queda solo para
 *  el invitado que aún no tiene ficha (ver `FichaForm`).
 * ═══════════════════════════════════════════════════════════════════════════
 */
export default async function AcademiaTutorPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ a?: string }>;
}) {
  const [{ id }, { a }] = await Promise.all([params, searchParams]);
  const { academyId, verComoId } = await requireAcademiaPropia(a);
  if (!UUID.test(id)) notFound();
  const supabase = await createClient();

  const [lista, perfil, cats, tz] = await Promise.all([
    supabase.rpc("academia_tutores", { p_academy: academyId }),
    // RPC y no `tutor_profiles` directo: su RLS solo enseña tutores aprobados,
    // y la ficha de uno en revisión es justo la que la academia prepara
    // (20261209160500).
    supabase
      .rpc("academia_tutor", { p_academy: academyId, p_tutor: id })
      .maybeSingle(),
    supabase.from("categories").select("id, name, is_active").order("sort_order"),
    getUserTimezone(),
  ]);
  // Regla de oro 10: la lista decide el 404; si falla, es un error, no un 404.
  if (lista.error) throw lista.error;
  if (cats.error) throw cats.error;

  const tutor = ((lista.data ?? []) as Tutor[]).find((t) => t.profile_id === id);
  if (!tutor) notFound();

  const estado = estadoTutor(tutor.estado);
  const nombre = tutor.full_name?.trim() || tutor.email || "Tutor";
  const enlace = (ruta: string) => enlaceAcademia(ruta, verComoId);

  // Sin fila (RLS: tutor no aprobado) = no sabemos qué tiene: `null`, y el
  // formulario manda solo lo que se escriba. Un error de lectura cuenta igual.
  if (perfil.error) throw perfil.error;
  const inicial: FichaInicial | null = perfil.data
    ? {
        display_name: perfil.data.display_name ?? "",
        headline: perfil.data.headline ?? "",
        bio: perfil.data.bio ?? "",
        avatar_path: perfil.data.avatar_path ?? null,
        categorias: perfil.data.categorias ?? [],
      }
    : null;

  // Las activas, más las que ya tiene aunque se hayan desactivado: esconderlas
  // las borraría al guardar sin que nadie lo decida.
  const tiene = new Set(inicial?.categorias ?? []);
  const opciones = (cats.data ?? [])
    .filter((c) => c.is_active || tiene.has(c.id))
    .map((c) => ({ id: c.id, label: c.name }));

  const avatarUrl = storageUrl("avatars", inicial?.avatar_path ?? tutor.avatar_path);
  const deBaja = tutor.estado === "baja";

  return (
    <AcademiaShell
      verComoId={verComoId}
      back={{ href: enlace("/academia/tutores"), label: "Volver a tutores" }}
      eyebrow="Tutores / Ficha"
      title={nombre}
      description="Lo que ven los alumnos de este tutor, y su estado en tu academia."
    >
      <PanelCard className="flex flex-wrap items-center gap-5">
        {/* El mismo avatar con iniciales de `tutor/alumnos/[id]`, no una copia. */}
        <StudentAvatar
          student={{
            id,
            fullName: nombre,
            avatarPath: inicial?.avatar_path ?? tutor.avatar_path,
            timezone: null,
          }}
          size={72}
        />
        <div className="min-w-0 flex-1">
          <p className="text-lg font-bold text-[#19191f]">{nombre}</p>
          {tutor.email ? (
            <p className="mt-0.5 truncate text-[13px] text-[#6b6b6b]">{tutor.email}</p>
          ) : null}
        </div>
        <StatusPill tone={estado.tone}>{estado.label}</StatusPill>
      </PanelCard>

      <div className="grid gap-4 sm:grid-cols-3">
        <Cifra label="Mentorías" value={String(tutor.ofertas)} />
        <Cifra
          label="Invitado el"
          value={tutor.invited_at ? formatShortDate(tutor.invited_at, tz) : "—"}
        />
        <Cifra
          label="Se unió el"
          value={tutor.accepted_at ? formatShortDate(tutor.accepted_at, tz) : "—"}
        />
      </div>

      {deBaja ? (
        <PanelCard>
          <p className="text-[13px] text-[#6b6b6b]">
            Este tutor está dado de baja: su perfil está inactivo y sus
            mentorías de la academia, en pausa. Si quieres que vuelva, invítalo
            otra vez desde la lista de tutores.
          </p>
        </PanelCard>
      ) : (
        <PanelCard>
          <h2 className="text-base font-semibold text-[#19191f]">Ficha pública</h2>
          <p className="mt-0.5 text-[12.5px] text-[#6b6b6b]">
            Nombre visible, foto, titular, presentación y categorías. Los cambios se ven en
            su ficha al momento.
          </p>
          <FichaForm
            academyId={academyId}
            tutorId={id}
            inicial={inicial}
            avatarUrl={avatarUrl}
            nombreRespaldo={nombre}
            categorias={opciones}
          />
        </PanelCard>
      )}

      {!deBaja ? (
        <PanelCard className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-[#19191f]">Dar de baja</p>
            <p className="mt-0.5 text-[12.5px] text-[#6b6b6b]">
              Su perfil queda inactivo, sus mentorías se pausan y sus reservas
              futuras quedan «Sin tutor» para que las reasignes.
            </p>
          </div>
          <BajaTutor academyId={academyId} tutorId={id} nombre={nombre} />
        </PanelCard>
      ) : null}
    </AcademiaShell>
  );
}

/** Misma tarjeta de cifra que `tutor/alumnos/[id]/page.tsx`. */
function Cifra({ label, value }: { label: string; value: string }) {
  return (
    <PanelCard className="p-5">
      <p className="text-xs text-[#6b6b6b]">{label}</p>
      <p
        className={cn(
          "mt-1.5 truncate text-2xl font-bold text-[#19191f] tabular-nums first-letter:uppercase",
        )}
      >
        {value}
      </p>
    </PanelCard>
  );
}
