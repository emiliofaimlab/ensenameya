import { NextResponse } from "next/server";

import { getSessionContext } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Los `raise` de la RPC ya son frases en español; por si acaso, con punto. */
const frase = (m: string) => (m ? `${m.charAt(0).toUpperCase()}${m.slice(1)}${/[.!?]$/.test(m) ? "" : "."}` : m);

/**
 * L3 · aceptar UNA invitación de academia con la cuenta que ya existe:
 * `aceptar_mi_invitacion_de_academia(p_member)` (20261209180100), con la
 * sesión del usuario (ANON + RLS; la RPC es security definer y comprueba que
 * la invitación sea a SU correo confirmado).
 *
 * Cuerpo: `{ memberId }` (el `member_id` de `mis_invitaciones_academia()`).
 * Devuelve `{ rol }` (admin | student | tutor) y `{ destino }`, la pantalla a
 * la que llevar, resuelta aquí y no en el navegador: las tres están dentro de
 * `(app)`, que es donde vive la tarjeta (regla 13 a salvo).
 *
 * 23514 (RA-03: ya es tutor independiente o de otra academia; invitación ya no
 * vigente; academia suspendida) y 42501 (correo sin confirmar; la invitación
 * no es para él) traen texto mostrable: se devuelve tal cual.
 */
const DESTINO: Record<string, string> = {
  admin: "/academia",
  // RA-04 · el tutor de academia solo tiene que verificar su identidad.
  tutor: "/tutor/verification",
  // L4 · sus academias y las ofertas privadas que le abre la lista.
  student: "/mis-academias",
};

export async function POST(req: Request) {
  // `Origin: null` (iframe sandbox, redirecciones con privacidad) o cualquier
  // valor que no sea una URL es un 403, no un 500 por `new URL` lanzando.
  const origen = req.headers.get("origin");
  if (origen && (!URL.canParse(origen) || new URL(origen).host !== req.headers.get("host"))) {
    return NextResponse.json({ error: "Petición inválida." }, { status: 403 });
  }

  const { user } = await getSessionContext();
  if (!user) return NextResponse.json({ error: "Tu sesión expiró. Vuelve a entrar." }, { status: 401 });

  const body = (await req.json().catch(() => null)) as { memberId?: unknown } | null;
  const memberId = typeof body?.memberId === "string" ? body.memberId : "";
  if (!UUID.test(memberId)) {
    return NextResponse.json({ error: "Falta la invitación." }, { status: 400 });
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("aceptar_mi_invitacion_de_academia", {
    p_member: memberId,
  });
  if (error) {
    if (error.code === "23514") {
      return NextResponse.json({ error: frase(error.message) }, { status: 409 });
    }
    // P0001 = la rama que no debería pasar («Escríbenos y lo revisamos»): el
    // texto sirve, pero se registra.
    if (error.code === "P0001") {
      console.error("[api/tutor/invitaciones-academia] P0001:", error.message);
      return NextResponse.json({ error: frase(error.message) }, { status: 500 });
    }
    if (error.code === "42501") {
      return NextResponse.json(
        { error: frase(error.message) || "Esa invitación no es para tu cuenta." },
        { status: 403 },
      );
    }
    console.error(
      "[api/tutor/invitaciones-academia] aceptar_mi_invitacion_de_academia:",
      error.code,
      error.message,
    );
    return NextResponse.json(
      { error: "No pudimos aceptar la invitación. Inténtalo de nuevo." },
      { status: 500 },
    );
  }

  const rol = typeof data === "string" ? data : "";
  return NextResponse.json({ rol, destino: DESTINO[rol] ?? "/app" });
}
