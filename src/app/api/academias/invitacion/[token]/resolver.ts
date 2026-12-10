import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";

/**
 * L4 · A4 · el TOKEN de una invitación de academia → a quién va y de qué.
 *
 * ⚠️ El token SOLO sirve para ESTO: saber a qué pantalla llevar y qué correo
 * dejar escrito en el registro. NUNCA vincula la plaza. La vinculan
 * `aterrizar_invitaciones_academia` (al confirmarse el correo en el alta,
 * 20261209160200) y `aceptar_mi_invitacion_de_academia` (cuenta existente, con
 * su botón; exige el correo CONFIRMADO de la sesión, 20261209180100). Así
 * reenviar el enlace a otra persona no le da la plaza: como mucho le deja el
 * correo ajeno escrito en un formulario que no podrá confirmar.
 *
 * `service_role` porque `academy_members.token` no tiene grant de columna para
 * `authenticated` (20261009170100:117): ni el dueño de la academia lo lee.
 * Solo server (regla de oro 3). Lo usan el Route Handler de al lado y —es lo
 * que se espera del área de auth— `/signup` (por la cookie de abajo) para dejar el
 * correo escrito sin ponerlo en la URL (acabaría en Vercel, GA4 y PostHog).
 */

/**
 * Cookie en la que el Route Handler deja el token para `/signup` (httpOnly,
 * 30 min). Así el token no viaja en la URL de ninguna PÁGINA: GA4 y PostHog
 * capturan esa URL, y el `Referer` la reparte.
 */
export const COOKIE_INVITACION = "ey-invitacion";
export const VIDA_COOKIE_INVITACION = 30 * 60;

/** Mismo formato que `tokenDe` en `lib/email-templates.ts`: hex y acotado. */
export const TOKEN_INVITACION = /^[0-9a-f]{16,128}$/;

export type RolInvitado = "student" | "tutor" | "admin";

export type InvitacionResuelta = {
  email: string;
  rol: RolInvitado;
  /** `invited` = pendiente; `active` = ya aceptada; `removed` = sin efecto. */
  estado: "invited" | "active" | "removed";
};

export async function resolverInvitacion(
  token: string,
): Promise<InvitacionResuelta | null> {
  if (!TOKEN_INVITACION.test(token)) return null;

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("academy_members")
    .select("email, role, status")
    .eq("token", token)
    .maybeSingle();

  if (error) {
    // Sin el token en el log: es un secreto.
    console.error("[academias/invitacion] no se pudo leer la invitación:", error.code, error.message);
    return null;
  }
  if (!data) return null;

  const rol = data.role as RolInvitado;
  const estado = data.status as InvitacionResuelta["estado"];
  if (!["student", "tutor", "admin"].includes(rol)) return null;
  return { email: data.email, rol, estado };
}
