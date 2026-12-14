import { MegaphoneIcon } from "lucide-react";

import { createClient } from "@/lib/supabase/server";
import { PanelCard } from "@/components/layout/panel-shell";

/**
 * Reunión 11-dic · los anuncios vigentes de las academias de quien mira, para
 * su papel (`academy_announcements`, 20261214150000). La RLS ya limita a sus
 * academias; el filtro de `academy_id` es para que un admin de EY que además
 * es alumno no vea los de todas. No pinta nada si no hay ninguno.
 */
export async function AnunciosDeAcademia({
  academyIds,
  para,
}: {
  academyIds: string[];
  para: "students" | "tutors";
}) {
  if (academyIds.length === 0) return null;
  const supabase = await createClient();
  const hoy = new Date().toISOString().slice(0, 10);
  const { data, error } = await supabase
    .from("academy_announcements")
    .select("id, title, body, academies(name)")
    .in("academy_id", academyIds)
    .in("audience", [para, "all"])
    .or(`expires_on.is.null,expires_on.gte.${hoy}`)
    .order("created_at", { ascending: false })
    .limit(5);
  // Un aviso que no carga no tumba el panel: se calla y se registra.
  if (error) console.error("[AnunciosDeAcademia]", error.code, error.message);
  if (!data?.length) return null;

  return (
    <PanelCard className="border-[1.5px] border-[#cfe3ff]">
      <h2 className="inline-flex items-center gap-2 text-base font-semibold text-[#19191f]">
        <MegaphoneIcon className="size-4 text-brand" aria-hidden />
        Anuncios de tu academia
      </h2>
      <ul className="mt-2 divide-y divide-[#e0e0e0]">
        {data.map((x) => (
          <li key={x.id} className="py-2.5">
            <p className="text-[13.5px] font-semibold text-[#19191f]">{x.title}</p>
            <p className="mt-0.5 whitespace-pre-line text-[13px] text-[#404040]">{x.body}</p>
            {academyIds.length > 1 && x.academies?.name ? (
              <p className="mt-0.5 text-[12px] text-[#6b6b6b]">{x.academies.name}</p>
            ) : null}
          </li>
        ))}
      </ul>
    </PanelCard>
  );
}
