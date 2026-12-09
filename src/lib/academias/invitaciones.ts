import "server-only";

import { isEmailConfigured, sendEmail } from "@/lib/email";
import { renderEmail } from "@/lib/email-templates";
import { siteUrl } from "@/lib/site-url";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * L1 · NTF-41 (tutor invitado) y NTF-42 (alumno sin cuenta).
 *
 * ⚠️ NO VAN POR LA COLA, igual que NTF-40 (`api/admin/academias/administrador`):
 * `enqueue_notification` sale sin hacer nada si `recipient_id` es null, y aquí
 * el destinatario todavía no tiene cuenta. Las llama el Route Handler DESPUÉS
 * de que la RPC decida (`academia_invitar_tutor` → «invitado»/«reinvitado»;
 * `academia_invitar_alumnos` → la lista `invitados`). Aquí no se decide nada:
 * solo se manda el correo de una fila que ya está `invited`.
 *
 * `service_role` porque `academy_members.token` no tiene grant de columna para
 * `authenticated` (20261009170100): ni el dueño de la academia lo lee. Solo
 * server: Route Handlers y Server Components (regla de oro 3).
 *
 * IDEMPOTENCIA. No hay columna «invitación enviada» en `academy_members`, y
 * `invited_at` no sirve: `academia_invitar_tutor` la pone a `now()` en cada
 * reinvitación. Se usa el `Idempotency-Key` de Resend, que guarda la clave
 * 24 h: `NTF-41:member:<id>:<día UTC>`. Dos clics, un reintento o una
 * reinvitación el mismo día NO mandan un segundo correo; al día siguiente sí.
 *
 * LA CREDENCIAL ES EL INTERRUPTOR: sin `RESEND_API_KEY` devuelve
 * `{ enviado: false }` y la invitación vale igual (aterriza al registrarse).
 */

export type ResultadoInvitacion =
  | { enviado: true }
  | {
      enviado: false;
      motivo: "sin-credencial" | "sin-invitacion" | "duplicado" | "fallo";
      error?: string;
    };

type Rol = "tutor" | "student";

const PLANTILLA: Record<Rol, { template: string; ntf: string }> = {
  tutor: { template: "academy_tutor_invited", ntf: "NTF-41" },
  student: { template: "academy_student_invited", ntf: "NTF-42" },
};

async function enviarInvitacion(
  rol: Rol,
  { academyId, email }: { academyId: string; email: string },
): Promise<ResultadoInvitacion> {
  if (!isEmailConfigured()) return { enviado: false, motivo: "sin-credencial" };

  // Misma normalización que la RPC y que el `check` de la columna.
  const correo = email.trim().toLowerCase();
  if (!academyId || !correo) return { enviado: false, motivo: "sin-invitacion" };

  const admin = createAdminClient();
  // FK nombrada: si mañana aparece otra relación entre las dos tablas, el embed
  // sin nombre se cae con PGRST201 (regla de oro 10).
  const { data: fila, error } = await admin
    .from("academy_members")
    .select("id, token, academies!academy_members_academy_id_fkey(name)")
    .eq("academy_id", academyId)
    .eq("email", correo)
    .eq("role", rol)
    .eq("status", "invited")
    .maybeSingle();

  if (error) {
    console.error(`[academias/invitaciones] ${PLANTILLA[rol].ntf}: no se pudo leer la invitación:`, error.message);
    return { enviado: false, motivo: "fallo", error: error.message };
  }
  if (!fila) return { enviado: false, motivo: "sin-invitacion" };

  const { template, ntf } = PLANTILLA[rol];
  const render = renderEmail({
    template,
    payload: { academia: fila.academies?.name ?? "", token: fila.token },
    nombre: "",
    baseUrl: siteUrl(),
  });
  if (!render) return { enviado: false, motivo: "fallo", error: "sin plantilla" };

  const dia = new Date().toISOString().slice(0, 10);
  const r = await sendEmail({
    to: correo,
    ...render,
    idempotencyKey: `${ntf}:member:${fila.id}:${dia}`,
  });
  if (r.ok) return { enviado: true };

  // 409 = misma clave con otro cuerpo (p. ej. la academia cambió de nombre) o
  // la primera petición aún en vuelo: ya se mandó hoy.
  if (r.error.startsWith("409")) return { enviado: false, motivo: "duplicado" };

  console.error(`[academias/invitaciones] ${ntf} no salió:`, r.error);
  return { enviado: false, motivo: "fallo", error: r.error };
}

/** NTF-41 · tras `academia_invitar_tutor` = «invitado» | «reinvitado». */
export function enviarInvitacionTutor(opts: {
  academyId: string;
  email: string;
}): Promise<ResultadoInvitacion> {
  return enviarInvitacion("tutor", opts);
}

/** NTF-42 · por cada correo de `invitados` de `academia_invitar_alumnos`. */
export function enviarInvitacionAlumno(opts: {
  academyId: string;
  email: string;
}): Promise<ResultadoInvitacion> {
  return enviarInvitacion("student", opts);
}
