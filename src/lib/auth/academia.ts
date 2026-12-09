import "server-only";

import { cache } from "react";
import { redirect } from "next/navigation";

import { createClient } from "@/lib/supabase/server";
import { pickHome } from "./roles";
import { requireUser } from "./server";

/**
 * Id de la academia (no suspendida) que administra el usuario con sesión, o
 * `null`. `mi_academia()` (`20261109160000`) y no un filtro por `owner_id`: esa
 * columna no tiene grant para `authenticated`.
 *
 * Memoizada por petición: la piden el layout de `(app)` (enlace «Mi academia»)
 * y la puerta del portal, y en una carga entera las dos encuentran la misma
 * promesa. Lanza si la RPC falla (regla de oro 10: un error no es «no tienes
 * academia»); quien no pueda permitirse lanzar usa `tengoAcademia()`.
 */
export const miAcademiaId = cache(async (): Promise<string | null> => {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("mi_academia");
  if (error) throw error;
  return data ?? null;
});

/**
 * Para el MENÚ, no para la puerta: ¿pintar «Mi academia»?
 *
 * No lanza porque la llama el layout de `(app)`, y un fallo aquí tumbaría el
 * área con sesión entera por un enlace del menú. El error no se traga: se
 * registra, y la puerta (`requireAcademiaPropia`) sí lanza con el mismo fallo.
 */
export async function tengoAcademia(): Promise<boolean> {
  try {
    return Boolean(await miAcademiaId());
  } catch (e) {
    const err = e as { code?: string; message?: string };
    console.error("[tengoAcademia] mi_academia", err?.code, err?.message);
    return false;
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Puerta del portal `/academia`. TODA `page.tsx` del portal empieza por aquí;
 * el `layout.tsx` de la carpeta no guarda nada (`academia/CLAUDE.md`).
 *
 * Deja pasar a:
 *   · el DUEÑO de una academia no suspendida —**también en `draft`**: la ficha
 *     sale de `academia_ficha()` (`20261209160000`), security definer, y no de
 *     la RLS pública, que solo ve las `active`—;
 *   · un admin de EY con `?a=<id>` («Ver como la academia», REQUERIMIENTOS §4).
 *     Pasa por las MISMAS funciones `academia_*`: su puerta admite
 *     `has_role('admin')`.
 * El resto vuelve a su inicio por rol (dentro de `(app)`, regla 13 a salvo).
 *
 * Devuelve el contexto de sesión más:
 *   · `academia` — la fila de `academia_ficha` (perfil, `pending_changes`,
 *     motivo del rechazo, comisión, `allow_public_offers`, estado…);
 *   · `academyId` — el `p_academy` de todas las RPC `academia_*`;
 *   · `verComoId` — el id si es «Ver como», o `null`. Para los enlaces:
 *     `enlaceAcademia(ruta, verComoId)` (`components/academia/enlaces.ts`);
 *   · `verComo` — lo mismo en booleano.
 *
 * Uso, en cada `page.tsx` del portal:
 *
 *   export default async function Page({ searchParams }: {
 *     searchParams: Promise<{ a?: string }>;
 *   }) {
 *     const { a } = await searchParams;
 *     const { academia, academyId, verComoId } = await requireAcademiaPropia(a);
 *     …
 *     return <AcademiaShell verComoId={verComoId} title="…">…</AcademiaShell>;
 *   }
 */
export async function requireAcademiaPropia(verComo?: string) {
  const ctx = await requireUser();
  const supabase = await createClient();
  const esAdminEY = ctx.roles.includes("admin");
  const verComoId = esAdminEY && verComo && UUID.test(verComo) ? verComo : null;

  let id = verComoId ?? (await miAcademiaId());

  // Red para quien YA tenía cuenta cuando lo invitaron como administrador: el
  // aterrizaje normal lo hacen los triggers de `auth.users` (20261209160200),
  // que no se disparan para una cuenta que ya existía. Solo se paga cuando no
  // hay academia, que es justo el caso en que puede haber algo que aterrizar.
  if (!id && !verComoId) {
    const { data: aterrizadas, error } = await supabase.rpc(
      "aceptar_invitacion_de_academia",
    );
    if (error) throw error;
    if (aterrizadas && aterrizadas > 0) {
      const { data: mia, error: errMia } = await supabase.rpc("mi_academia");
      if (errMia) throw errMia;
      id = mia ?? null;
    }
  }
  if (!id) redirect(pickHome(ctx.roles));

  const { data: academia, error } = await supabase
    .rpc("academia_ficha", { p_academy: id })
    .maybeSingle();
  // 42501 = la puerta dijo que no (suspendida entre medias, dueño cambiado):
  // vuelve a su inicio igual que quien no tiene academia. Cualquier otro error
  // se lanza: regla de oro 10, el fallo no se disfraza de «no tienes academia».
  if (error) {
    if (error.code === "42501") redirect(pickHome(ctx.roles));
    throw error;
  }
  if (!academia) redirect(pickHome(ctx.roles));

  return {
    ...ctx,
    academia,
    academyId: academia.id,
    verComoId,
    verComo: Boolean(verComoId),
  };
}
