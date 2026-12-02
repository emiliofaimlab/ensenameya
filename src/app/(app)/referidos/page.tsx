import { requireUser, getUserTimezone } from "@/lib/auth/server";
import { panelMenu } from "@/lib/auth/panel-items";
import { createClient } from "@/lib/supabase/server";
import { PanelShell, PanelCard, PanelCardTitle } from "@/components/layout/panel-shell";
import { EstadoReferido } from "@/components/referral/estado-referido";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { reportarReferido } from "./actions";

export const metadata = { title: "Invita y gana · Enséñame Ya" };

const FORMULARIOS = {
  tutor: {
    titulo: "Invita a otro tutor",
    texto: "¿Le hablaste de Enséñame Ya a otro tutor? Cuéntanos quién es.",
  },
  alumno: {
    titulo: "Invita a un amigo",
    texto: "¿Invitaste a un amigo a tomar mentorías? Cuéntanos quién es.",
  },
} as const;

/**
 * «Invita y gana», MANUAL desde el 2-dic-2026 (Referral Factory se canceló el
 * 30-nov). El usuario cuenta a quién invitó; el equipo lo revisa en
 * `/admin/referidos` y entrega el beneficio fuera de la app. Un formulario por
 * rol (los dos si tiene ambos) y debajo lo que ya reportó, con su estado.
 */
export default async function ReferidosPage() {
  const { user, roles } = await requireUser();
  const supabase = await createClient();

  const [{ items, badges }, tz, { data, error }] = await Promise.all([
    panelMenu(user.id, roles),
    getUserTimezone(),
    supabase
      .from("referral_reports")
      .select("id, referrer_role, referred_name, referred_email, status, created_at")
      .eq("referrer_id", user.id)
      .order("created_at", { ascending: false }),
  ]);
  // Regla de oro 10: una lista vacía por un error es una mentira creíble.
  if (error) throw error;

  const rolesQueRefieren = (["tutor", "alumno"] as const).filter((r) => roles.includes(r));
  const fmt = new Intl.DateTimeFormat("es", { timeZone: tz, dateStyle: "medium" });

  return (
    <PanelShell
      items={items}
      badges={badges}
      eyebrow="Cuenta"
      title="Invita y gana"
      description="Cuéntanos a quién invitaste. Revisamos cada invitación y aquí ves en qué va."
    >
      <div className="grid gap-4 md:grid-cols-2">
        {rolesQueRefieren.map((rol) => (
          <PanelCard key={rol}>
            <PanelCardTitle className="text-xl">{FORMULARIOS[rol].titulo}</PanelCardTitle>
            <p className="mt-1 text-[12.5px] text-[#6b6b6b]">{FORMULARIOS[rol].texto}</p>
            <form action={reportarReferido} className="mt-4 grid gap-3">
              <input type="hidden" name="rol" value={rol} />
              <div className="grid gap-1.5">
                <Label htmlFor={`nombre-${rol}`}>Nombre</Label>
                <Input id={`nombre-${rol}`} name="nombre" required maxLength={200} />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor={`email-${rol}`}>Correo</Label>
                <Input id={`email-${rol}`} name="email" type="email" required maxLength={320} />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor={`nota-${rol}`}>Nota (opcional)</Label>
                <Textarea id={`nota-${rol}`} name="nota" maxLength={2000} rows={3} />
              </div>
              <Button type="submit" className="h-10">Enviar</Button>
            </form>
          </PanelCard>
        ))}
      </div>

      <PanelCard className="mt-4">
        <PanelCardTitle className="text-xl">Tus invitaciones</PanelCardTitle>
        {data.length === 0 ? (
          <p className="mt-2 text-sm text-[#6b6b6b]">Todavía no nos has contado de nadie.</p>
        ) : (
          <ul className="mt-3 divide-y">
            {data.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <div className="min-w-0">
                  <p className="truncate font-medium">{r.referred_name}</p>
                  <p className="truncate text-[12.5px] text-[#6b6b6b]">
                    {r.referred_email} · {r.referrer_role === "tutor" ? "tutor" : "amigo"} ·{" "}
                    {fmt.format(new Date(r.created_at))}
                  </p>
                </div>
                <EstadoReferido status={r.status} />
              </li>
            ))}
          </ul>
        )}
      </PanelCard>
    </PanelShell>
  );
}
