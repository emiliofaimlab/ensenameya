import Link from "next/link";

import { getUserTimezone, requireRole } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { PanelCard } from "@/components/layout/panel-shell";
import { AdminShell } from "@/components/layout/admin-shell";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { EstadoReferido } from "@/components/referral/estado-referido";
import { resolverReferido } from "./actions";

export const metadata = { title: "Referidos · Enséñame Ya" };

const FILTROS = ["pendiente", "entregado", "descartado", "todos"] as const;

/**
 * Referidos MANUALES (2-dic-2026, sustituye a Referral Factory). Lo que los
 * usuarios reportan desde `/referidos`; el admin entrega el beneficio por fuera
 * y lo marca aquí con una nota. Tabla: `referral_reports` (`20261202120000`).
 *
 * ⚠️ No hace falta `loading.tsx` propio: `(app)/admin/loading.tsx` cubre todo
 * lo que cuelga de `/admin/*`.
 */
export default async function AdminReferidosPage({
  searchParams,
}: {
  searchParams: Promise<{ estado?: string }>;
}) {
  await requireRole("admin");
  const { estado: crudo } = await searchParams;
  const estado = FILTROS.find((f) => f === crudo) ?? "pendiente";

  const supabase = await createClient();
  let consulta = supabase
    .from("referral_reports")
    .select(
      // Dos FK a `profiles` (referrer y resolved_by): sin nombrarla, PGRST201 (regla 10).
      "id, referrer_id, referrer_role, referred_name, referred_email, note, status, benefit_note, resolved_at, created_at, referente:profiles!referral_reports_referrer_id_fkey(full_name)",
    )
    .order("created_at", { ascending: false })
    .limit(500);
  if (estado !== "todos") consulta = consulta.eq("status", estado);

  const [{ data, error }, tz] = await Promise.all([consulta, getUserTimezone()]);
  // Una cola vacía por un error es una mentira creíble: se revienta.
  if (error) throw error;
  const filas = data ?? [];

  // El correo de quien refiere vive en `auth.users`: hace falta para entregarle
  // el beneficio. ponytail: una llamada por referente distinto; si la cola pasa
  // de unas decenas, una RPC admin que devuelva los correos de una vez.
  const admin = createAdminClient();
  const correos = new Map(
    await Promise.all(
      [...new Set(filas.map((f) => f.referrer_id))].map(async (id) => {
        const { data: u } = await admin.auth.admin.getUserById(id).catch(() => ({ data: { user: null } }));
        return [id, u.user?.email ?? null] as const;
      }),
    ),
  );

  const fmt = new Intl.DateTimeFormat("es", { timeZone: tz, dateStyle: "medium", timeStyle: "short" });

  return (
    <AdminShell
      title="Referidos"
      description="Lo que alumnos y tutores reportan desde «Invita y gana». El beneficio se entrega por fuera; aquí se deja constancia."
    >
      <nav className="mb-4 flex flex-wrap gap-2">
        {FILTROS.map((f) => (
          <Button key={f} asChild size="sm" variant={f === estado ? "default" : "outline"}>
            <Link href={`/admin/referidos?estado=${f}`} className="capitalize">
              {f}
            </Link>
          </Button>
        ))}
      </nav>

      {filas.length === 0 ? (
        <PanelCard>
          <p className="text-sm text-muted-foreground">No hay referidos en este estado.</p>
        </PanelCard>
      ) : (
        <ul className="flex flex-col gap-3">
          {filas.map((r) => (
            <li key={r.id}>
              <PanelCard className="flex flex-col gap-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="text-sm">
                    <p>
                      <span className="font-semibold">{r.referente?.full_name || "Sin nombre"}</span>{" "}
                      <span className="text-muted-foreground">
                        ({r.referrer_role}
                        {correos.get(r.referrer_id) ? ` · ${correos.get(r.referrer_id)}` : ""})
                      </span>
                    </p>
                    <p>
                      invitó a <span className="font-semibold">{r.referred_name}</span>{" "}
                      <span className="text-muted-foreground">· {r.referred_email}</span>
                    </p>
                    {r.note ? <p className="mt-1 text-muted-foreground">«{r.note}»</p> : null}
                    <p className="mt-1 text-[12px] text-muted-foreground">
                      Reportado el {fmt.format(new Date(r.created_at))}
                      {r.resolved_at ? ` · resuelto el ${fmt.format(new Date(r.resolved_at))}` : ""}
                    </p>
                  </div>
                  <EstadoReferido status={r.status} />
                </div>

                {r.status === "pendiente" ? (
                  <form action={resolverReferido} className="flex flex-col gap-2">
                    <input type="hidden" name="id" value={r.id} />
                    <Textarea
                      name="benefit_note"
                      rows={2}
                      maxLength={2000}
                      placeholder="Qué beneficio se dio y cómo (ej.: 1 clase gratis, enviado por Zelle el 3-dic)"
                    />
                    <div className="flex gap-2">
                      <Button type="submit" name="status" value="entregado" size="sm">
                        Marcar entregado
                      </Button>
                      <Button type="submit" name="status" value="descartado" size="sm" variant="outline">
                        Descartar
                      </Button>
                    </div>
                  </form>
                ) : r.benefit_note ? (
                  <p className="text-sm">
                    <span className="font-semibold">Nota:</span> {r.benefit_note}
                  </p>
                ) : null}
              </PanelCard>
            </li>
          ))}
        </ul>
      )}
    </AdminShell>
  );
}
