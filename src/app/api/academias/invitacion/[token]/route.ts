import { NextResponse } from "next/server";

import { hrefLogin } from "@/components/auth/auth-links";
import { getSessionContext } from "@/lib/auth/server";
import {
  COOKIE_INVITACION,
  VIDA_COOKIE_INVITACION,
  resolverInvitacion,
  type RolInvitado,
} from "./resolver";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * L4 · A4 · el enlace de una invitación de academia
 * (docs/PLAN-CIERRE-ACADEMIAS.md §3 Lote 4): `GET /api/academias/invitacion/<token>`.
 *
 * SOLO REDIRIGE. No vincula nada, y a propósito:
 *   · la plaza se vincula por CORREO CONFIRMADO, nunca por el token (ver
 *     `./resolver.ts`): reenviar el enlace no sirve para colarse;
 *   · un GET que aceptara la invitación sería aceptable desde cualquier
 *     `<img src>` de otra web con la sesión del usuario puesta (CSRF), y
 *     aceptar la de TUTOR ata la cuenta a la academia para siempre (RA-03).
 *     Con sesión se le lleva a la pantalla donde está la tarjeta
 *     «Te invitaron a una academia» (`InvitacionesAcademia`, L3), que acepta
 *     con un POST y su comprobación de origen.
 *
 * A dónde:
 *   · SIN sesión y la invitación pendiente → deja el token en la cookie httpOnly
 *     `ey-invitacion` (30 min) y va a `/signup?next=<destino>` (de tutor:
 *     `intent=tutor` y sin `next`), SIN el token en la URL: GA4 y PostHog
 *     capturan la URL de la página. `/signup` lee la cookie en servidor para
 *     dejar el correo escrito. Es el destino de los correos NTF-41/42
 *     (`enlaceRegistro`) y de los `/signup?invitacion=<token>` de correos ya
 *     enviados (la página los reenvía aquí). Al confirmarse el correo, la
 *     invitación aterriza sola (`aterrizar_invitaciones_academia`).
 *   · SIN sesión y la invitación ya aceptada o retirada → a entrar, con el
 *     destino conservado (no se le ofrece crear otra cuenta).
 *   · CON sesión y el MISMO correo → su destino: alumno `/mis-academias`,
 *     tutor `/tutor` (o `/app` si aún no es tutor: ahí está la tarjeta),
 *     administrador `/academia` (su guarda aterriza la invitación sola).
 *   · CON sesión y OTRO correo → `/mis-academias?invitacion=otra-cuenta`, que
 *     lo avisa. No se dice a qué correo iba.
 *   · Token con formato inválido o que no existe → `/signup` pelado, sin decir
 *     por qué (no es un oráculo de tokens).
 *
 * Es una redirección HTTP de un Route Handler, no un `redirect()` de un Server
 * Component alcanzado por navegación de cliente: la regla de oro 13 no aplica.
 */
const DESTINO: Record<RolInvitado, string> = {
  student: "/mis-academias",
  tutor: "/tutor",
  admin: "/academia",
};

function ir(req: Request, ruta: string, token: string | null = null) {
  const res = NextResponse.redirect(new URL(ruta, req.url), 303);
  // El token viaja en la URL: ni caché ni `Referer` hacia la siguiente página.
  res.headers.set("Cache-Control", "no-store");
  res.headers.set("Referrer-Policy", "no-referrer");
  // Con token → para `/signup`; sin él → se borra la que hubiera, para que una
  // invitación vieja no deje un correo ajeno escrito en el registro.
  res.cookies.set(COOKIE_INVITACION, token ?? "", {
    httpOnly: true,
    secure: new URL(req.url).protocol === "https:",
    sameSite: "lax",
    path: "/",
    maxAge: token ? VIDA_COOKIE_INVITACION : 0,
  });
  return res;
}

export async function GET(
  req: Request,
  { params }: { params: Promise<{ token: string }> },
) {
  const { token } = await params;
  const [inv, { user, roles }] = await Promise.all([
    resolverInvitacion(token),
    getSessionContext(),
  ]);

  if (!inv) return ir(req, user ? "/app" : "/signup");

  let destino = DESTINO[inv.rol];
  // Una cuenta que aún no es tutor no entra a `/tutor` (la guarda la manda al
  // asistente): la tarjeta de la invitación también está en `/app`.
  if (inv.rol === "tutor" && !roles.includes("tutor")) destino = "/app";

  if (user) {
    const mismoCorreo =
      (user.email ?? "").trim().toLowerCase() === inv.email.trim().toLowerCase();
    return ir(req, mismoCorreo ? destino : "/mis-academias?invitacion=otra-cuenta");
  }

  if (inv.estado !== "invited") return ir(req, hrefLogin(DESTINO[inv.rol]));

  // Igual que los correos: el tutor va con `intent=tutor` y SIN `next` (su
  // camino es el asistente, que pide la identidad, RA-04).
  const q = new URLSearchParams();
  if (inv.rol === "tutor") q.set("intent", "tutor");
  else q.set("next", DESTINO[inv.rol]);
  return ir(req, `/signup?${q.toString()}`, token);
}
