import { NextResponse } from "next/server";

import { enviarInvitacionAlumno } from "@/lib/academias/invitaciones";
import { getSessionContext } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
// Hasta 200 correos por lote y NTF-42 sale de uno en uno (abajo): margen.
export const maxDuration = 60;

/** Lo que devuelve `academia_invitar_alumnos` (20261209160100). */
type Resultado = {
  vinculados: string[];
  invitados: string[];
  invalidos: string[];
  ya_estaban: string[];
};

/**
 * A3 · §5 Alumnos · RA-25 · agrega correos a la lista de la academia.
 *
 * Decide `academia_invitar_alumnos`, llamada con la sesión del usuario: la
 * puerta (`academia_puerta`: dueño o admin de EY) está dentro de la RPC, no
 * aquí. Este handler existe por NTF-42, que va DIRECTO por Resend
 * (`lib/academias/invitaciones.ts`): el invitado aún no tiene cuenta y la cola
 * cuelga de un `recipient_id`. NTF-43 (con cuenta) ya lo encoló la RPC.
 */
export async function POST(req: Request) {
  // Misma puerta que `api/admin/academias/administrador`: un formulario de
  // otro sitio no puede invitar con la cookie del dueño.
  const origen = req.headers.get("origin");
  if (origen && new URL(origen).host !== req.headers.get("host")) {
    return NextResponse.json({ error: "Petición inválida." }, { status: 403 });
  }

  const { user } = await getSessionContext();
  if (!user) return NextResponse.json({ error: "Tu sesión expiró. Vuelve a entrar." }, { status: 401 });

  const body = (await req.json().catch(() => null)) as { academyId?: unknown; emails?: unknown } | null;
  const academyId = typeof body?.academyId === "string" ? body.academyId : "";
  const emails = Array.isArray(body?.emails)
    ? body.emails.filter((e): e is string => typeof e === "string")
    : [];
  if (!academyId || emails.length === 0) {
    return NextResponse.json({ error: "Escribe al menos un correo." }, { status: 400 });
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("academia_invitar_alumnos", {
    p_academy: academyId,
    p_emails: emails,
  });
  if (error) {
    // 22023 = los `raise` de validación (vacío, más de 200), ya en español.
    // 42501 = la puerta dijo que no.
    if (error.code === "22023") return NextResponse.json({ error: error.message }, { status: 400 });
    if (error.code === "42501") {
      return NextResponse.json({ error: "No tienes acceso a esta academia." }, { status: 403 });
    }
    console.error("[api/academia/alumnos] academia_invitar_alumnos:", error.code, error.message);
    return NextResponse.json({ error: "No pudimos agregar a los alumnos. Inténtalo de nuevo." }, { status: 500 });
  }

  const r = data as unknown as Resultado;

  // NTF-42, uno por invitado. En serie y no en `Promise.all`: con 200 correos
  // de golpe Resend responde 429 y la mitad no saldría. La invitación vale
  // igual sin correo (aterriza al registrarse), así que un fallo se informa,
  // no se revierte.
  let enviados = 0;
  const sinCorreo: string[] = [];
  let sinCredencial = false;
  for (const email of r.invitados ?? []) {
    let res = await enviarInvitacionAlumno({ academyId, email });
    // `sendEmail` no reintenta un 429 (la cola lo hace en la siguiente pasada,
    // pero NTF-42 no va por la cola): en serie aún se puede pasar del límite
    // por segundo de Resend. Un respiro y un segundo intento, con la misma
    // `Idempotency-Key`, así que no hay riesgo de duplicar.
    if (!res.enviado && res.motivo === "fallo" && res.error?.startsWith("429")) {
      await new Promise((ok) => setTimeout(ok, 1100));
      res = await enviarInvitacionAlumno({ academyId, email });
    }
    if (res.enviado || res.motivo === "duplicado") enviados += 1;
    else if (res.motivo === "sin-credencial") sinCredencial = true;
    else sinCorreo.push(email);
  }

  return NextResponse.json({
    resultado: {
      vinculados: r.vinculados ?? [],
      invitados: r.invitados ?? [],
      invalidos: r.invalidos ?? [],
      ya_estaban: r.ya_estaban ?? [],
    },
    correos: { enviados, sinCorreo, sinCredencial },
  });
}
