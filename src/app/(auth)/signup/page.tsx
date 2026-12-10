import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { REFERRAL_COOKIE } from "@/lib/referral";
import { SignupForm } from "@/components/auth/signup-form";
import { hrefLogin } from "@/components/auth/auth-links";
import {
  COOKIE_INVITACION,
  TOKEN_INVITACION,
  resolverInvitacion,
} from "@/app/api/academias/invitacion/[token]/resolver";

export const metadata = { title: "Crear cuenta · Enséñame Ya" };

/**
 * AU02 — Alta de cuenta como PANTALLA.
 *
 * ⚠️ Desde M-05 el camino principal es el modal (`SignupDialog`), pero esta
 * ruta no se va a ninguna parte: la usan los enlaces externos, el correo de
 * confirmación, `/login` cuando rebota a crear cuenta y cualquier `?next=` que
 * venga de fuera. Las dos carcasas comparten el MISMO `SignupForm`, así que la
 * casilla de términos, el bloqueo de Google y los errores por campo se
 * arreglan (o se rompen) en un solo sitio.
 */
export default async function SignupPage({
  searchParams,
}: {
  searchParams: Promise<{
    next?: string;
    ref?: string;
    intent?: string;
    invitacion?: string | string[];
  }>;
}) {
  const { next, ref, intent, invitacion } = await searchParams;

  /*
   * L4 · correos de invitación YA ENVIADOS (NTF-41/42 de antes del L4) traen
   * `?invitacion=<token>` en la URL. Se reenvían al Route Handler, que pone la
   * cookie y vuelve aquí SIN el token (y recalcula `next`/`intent` desde la
   * invitación): el `redirect` corre antes de pintar nada, así que GA4 y
   * PostHog nunca ven esta URL. Regla 13 a salvo: esta URL solo llega por
   * carga completa desde un correo; ningún enlace interno la construye.
   */
  if (invitacion !== undefined) {
    const t = Array.isArray(invitacion) ? invitacion[0] : invitacion;
    if (t && TOKEN_INVITACION.test(t)) redirect(`/api/academias/invitacion/${t}`);
    const q = new URLSearchParams();
    if (next) q.set("next", next);
    if (ref) q.set("ref", ref);
    if (intent) q.set("intent", intent);
    const resto = q.toString();
    redirect(resto ? `/signup?${resto}` : "/signup");
  }

  const jar = await cookies();

  // El `?ref=` de la URL manda; si no viene, el que dejó el proxy al entrar por
  // el enlace del referidor (que rara vez apunta directo a /signup).
  const referralCode =
    ref?.trim() || jar.get(REFERRAL_COOKIE)?.value || null;

  /*
   * L4 · invitación de academia: el token lo dejó en una cookie httpOnly
   * `/api/academias/invitacion/<token>`. Se resuelve en servidor y solo si
   * sigue pendiente se deja el correo escrito (un token que no vale no
   * expone nada). EDITABLE y no fijo: la plaza se vincula por correo
   * CONFIRMADO, no por el token, así que fijarlo no protege nada y sí
   * estorba a quien escribió mal su correo o prefiere otro (avisado abajo).
   */
  const tokenCookie = jar.get(COOKIE_INVITACION)?.value;
  const inv = tokenCookie ? await resolverInvitacion(tokenCookie) : null;
  const emailInvitado = inv?.estado === "invited" ? inv.email : null;
  const intentFinal =
    intent === "tutor" || (emailInvitado && inv?.rol === "tutor")
      ? "tutor"
      : "alumno";

  // AU02: misma card suelta que AU01 (radio 20, padding 40, sin separador).
  return (
    <div className="rounded-[20px] border bg-card p-10 shadow-sm">
      <h1 className="text-center text-[26px] font-bold tracking-tight">
        Crea tu cuenta
      </h1>
      <p className="mt-2 text-center text-sm text-muted-foreground">
        Aprende en vivo 1 a 1 con tutores verificados
      </p>

      {emailInvitado && (
        <p className="mt-4 rounded-xl bg-muted px-4 py-3 text-center text-sm text-muted-foreground">
          Te invitaron a una academia. Crea tu cuenta con{" "}
          <span className="font-semibold text-foreground">{emailInvitado}</span>{" "}
          para unirte: con otro correo la invitación no se aplica.
        </p>
      )}

      <div className="mt-6">
        <SignupForm
          next={next ?? null}
          referralCode={referralCode}
          // N-01: quien llega desde "Quiero enseñar YA" ya dijo a qué venía.
          intentInicial={intentFinal}
          emailInicial={emailInvitado}
        />
      </div>

      <p className="mt-6 text-center text-sm text-muted-foreground">
        ¿Ya tienes cuenta?{" "}
        <Link
          href={hrefLogin(next)}
          className="font-semibold text-brand hover:underline"
        >
          Inicia sesión
        </Link>
      </p>
    </div>
  );
}
