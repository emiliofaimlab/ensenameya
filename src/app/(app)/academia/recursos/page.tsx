import { requireAcademiaPropia } from "@/lib/auth/academia";
import { createClient } from "@/lib/supabase/server";
import { AcademiaShell } from "@/components/layout/academia-shell";
import { PanelCard, PanelCardTitle } from "@/components/layout/panel-shell";
import { Button } from "@/components/ui/button";
import { borrarRecurso, guardarRecurso } from "../acciones-portal";

export const metadata = { title: "Recursos · Mi academia · Enséñame Ya" };

/*
 * Reunión 11-dic · materiales de la academia para SUS tutores: viven en
 * `social_resources` con `academy_id` (20261214150000) y les salen en
 * «Recursos para redes». Solo enlaces.
 * ponytail: enlaces (Canva, Drive, YouTube); subir ficheros cuando lo pidan.
 */

const CAMPO = "h-9 rounded-[8px] border border-input bg-card px-2.5 text-[13px]";

export default async function AcademiaRecursosPage({
  searchParams,
}: {
  searchParams: Promise<{ a?: string }>;
}) {
  const { a } = await searchParams;
  const { academyId, verComoId } = await requireAcademiaPropia(a);
  const supabase = await createClient();

  const { data, error } = await supabase
    .from("social_resources")
    .select("id, title, description, category, external_url")
    .eq("academy_id", academyId)
    .is("deleted_at", null)
    .order("created_at", { ascending: false });
  if (error) throw error;

  return (
    <AcademiaShell
      verComoId={verComoId}
      title="Recursos"
      description="Materiales para tus tutores: plantillas, guías, presentaciones. Los ven en «Recursos para redes»."
    >
      <PanelCard>
        <PanelCardTitle>Nuevo recurso</PanelCardTitle>
        <form action={guardarRecurso} className="mt-3 grid gap-3 sm:grid-cols-2">
          <input type="hidden" name="academyId" value={academyId} />
          <label className="grid gap-1.5 text-[13px] text-[#404040]">
            Título
            <input name="title" required maxLength={120} className={CAMPO} placeholder="Ej.: Plantilla de presentación" />
          </label>
          <label className="grid gap-1.5 text-[13px] text-[#404040]">
            Categoría (opcional)
            <input name="category" maxLength={40} className={CAMPO} placeholder="Ej.: Redes" />
          </label>
          <label className="grid gap-1.5 text-[13px] text-[#404040] sm:col-span-2">
            Enlace
            <input
              type="url"
              name="external_url"
              required
              pattern="https://.+"
              className={CAMPO}
              placeholder="https://www.canva.com/… o https://drive.google.com/…"
            />
          </label>
          <label className="grid gap-1.5 text-[13px] text-[#404040] sm:col-span-2">
            Descripción (opcional)
            <input name="description" maxLength={500} className={CAMPO} />
          </label>
          <Button type="submit" className="h-9 w-fit">Publicar recurso</Button>
        </form>
      </PanelCard>

      <PanelCard>
        <PanelCardTitle>Publicados</PanelCardTitle>
        {(data ?? []).length === 0 ? (
          <p className="mt-2 text-[13px] text-[#6b6b6b]">Todavía no publicaste recursos.</p>
        ) : (
          <ul className="mt-2 divide-y divide-[#e0e0e0]">
            {(data ?? []).map((x) => (
              <li key={x.id} className="flex flex-wrap items-center gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <a
                    href={x.external_url ?? "#"}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[13.5px] font-semibold text-brand underline-offset-2 hover:underline"
                  >
                    {x.title}
                  </a>
                  <p className="text-[12px] text-[#6b6b6b]">
                    {[x.category, x.description].filter(Boolean).join(" · ") || x.external_url}
                  </p>
                </div>
                <form action={borrarRecurso}>
                  <input type="hidden" name="academyId" value={academyId} />
                  <input type="hidden" name="id" value={x.id} />
                  <Button type="submit" variant="outline" className="h-8 text-[#bf3333]">Quitar</Button>
                </form>
              </li>
            ))}
          </ul>
        )}
      </PanelCard>
    </AcademiaShell>
  );
}
