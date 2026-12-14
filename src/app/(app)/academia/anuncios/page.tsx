import { requireAcademiaPropia } from "@/lib/auth/academia";
import { getUserTimezone } from "@/lib/auth/server";
import { formatShortDate } from "@/lib/booking";
import { createClient } from "@/lib/supabase/server";
import { AcademiaShell } from "@/components/layout/academia-shell";
import { PanelCard, PanelCardTitle, StatusPill } from "@/components/layout/panel-shell";
import { Button } from "@/components/ui/button";
import { borrarAnuncio, guardarAnuncio } from "../acciones-portal";

export const metadata = { title: "Anuncios · Mi academia · Enséñame Ya" };

/*
 * Reunión 11-dic · anuncios de la academia a sus alumnos, sus tutores o ambos
 * (`academy_announcements`, 20261214150000). Los ven en «Mis academias» (alumno)
 * y en su panel (tutor) hasta el día de `expires_on`.
 */

const AUDIENCIA: Record<string, string> = {
  all: "Alumnos y tutores",
  students: "Solo alumnos",
  tutors: "Solo tutores",
};

const CAMPO = "h-9 rounded-[8px] border border-input bg-card px-2.5 text-[13px]";

export default async function AcademiaAnunciosPage({
  searchParams,
}: {
  searchParams: Promise<{ a?: string }>;
}) {
  const { a } = await searchParams;
  const { academyId, verComoId } = await requireAcademiaPropia(a);
  const [tz, supabase] = await Promise.all([getUserTimezone(), createClient()]);

  const { data, error } = await supabase
    .from("academy_announcements")
    .select("id, audience, title, body, expires_on, created_at")
    .eq("academy_id", academyId)
    .order("created_at", { ascending: false });
  // Regla de oro 10: un fallo no es «no tienes anuncios».
  if (error) throw error;
  const hoy = new Date().toISOString().slice(0, 10);

  return (
    <AcademiaShell
      verComoId={verComoId}
      title="Anuncios"
      description="Avisos para tus alumnos, tus tutores o ambos. Los ven en su panel."
    >
      <PanelCard>
        <PanelCardTitle>Nuevo anuncio</PanelCardTitle>
        <form action={guardarAnuncio} className="mt-3 grid gap-3 sm:grid-cols-2">
          <input type="hidden" name="academyId" value={academyId} />
          <label className="grid gap-1.5 text-[13px] text-[#404040] sm:col-span-2">
            Título
            <input name="title" required maxLength={120} className={CAMPO} placeholder="Ej.: Semana de exámenes" />
          </label>
          <label className="grid gap-1.5 text-[13px] text-[#404040] sm:col-span-2">
            Mensaje
            <textarea
              name="body"
              required
              maxLength={2000}
              rows={4}
              className="rounded-[8px] border border-input bg-card px-2.5 py-2 text-[13px]"
            />
          </label>
          <label className="grid gap-1.5 text-[13px] text-[#404040]">
            Para
            <select name="audience" defaultValue="all" className={CAMPO}>
              {Object.entries(AUDIENCIA).map(([v, l]) => (
                <option key={v} value={v}>{l}</option>
              ))}
            </select>
          </label>
          <label className="grid gap-1.5 text-[13px] text-[#404040]">
            Se ve hasta (opcional)
            <input type="date" name="expires_on" min={hoy} className={CAMPO} />
          </label>
          <Button type="submit" className="h-9 w-fit">Publicar anuncio</Button>
        </form>
      </PanelCard>

      <PanelCard>
        <PanelCardTitle>Publicados</PanelCardTitle>
        {(data ?? []).length === 0 ? (
          <p className="mt-2 text-[13px] text-[#6b6b6b]">Todavía no publicaste anuncios.</p>
        ) : (
          <ul className="mt-2 divide-y divide-[#e0e0e0]">
            {(data ?? []).map((x) => {
              const vencido = x.expires_on !== null && x.expires_on < hoy;
              return (
                <li key={x.id} className="flex flex-wrap items-start gap-3 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-[13.5px] font-semibold text-[#19191f]">{x.title}</p>
                    <p className="mt-0.5 whitespace-pre-line text-[13px] text-[#404040]">{x.body}</p>
                    <p className="mt-1 text-[12px] text-[#6b6b6b]">
                      {AUDIENCIA[x.audience] ?? x.audience} · publicado el {formatShortDate(x.created_at, tz)}
                      {x.expires_on ? ` · hasta el ${x.expires_on.split("-").reverse().join("/")}` : ""}
                    </p>
                  </div>
                  {vencido ? <StatusPill tone="neutral">Vencido</StatusPill> : <StatusPill tone="green">Visible</StatusPill>}
                  <form action={borrarAnuncio}>
                    <input type="hidden" name="academyId" value={academyId} />
                    <input type="hidden" name="id" value={x.id} />
                    <Button type="submit" variant="outline" className="h-8 text-[#bf3333]">Borrar</Button>
                  </form>
                </li>
              );
            })}
          </ul>
        )}
      </PanelCard>
    </AcademiaShell>
  );
}
