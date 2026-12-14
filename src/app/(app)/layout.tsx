import {
  getFormatoHora,
  getViewerTimezone,
  requireUser,
} from "@/lib/auth/server";
import { toHeaderUser } from "@/lib/auth/header-user";
import { tengoAcademia } from "@/lib/auth/academia";
import { cartCount } from "@/lib/cart/resolve";
import { listConversations } from "@/components/chat/conversations";
import { SiteHeader } from "@/components/layout/site-header";
import { AppChrome } from "@/components/layout/app-chrome";
import { ChatLauncher } from "@/components/chat/chat-launcher";
import { PostHogIdentidad } from "@/components/analitica/posthog-identidad";
import { MiAcademiaProvider } from "@/components/academia/mi-academia";
import { Suspense } from "react";

import {
  SoloEnRutasDeTutor,
  TutorDeAcademiaProvider,
} from "@/components/layout/tutor-de-academia";
import { academiaDelTutorParaMenu } from "@/lib/tutor/mi-academia";
import { MisAcademiasProvider } from "@/components/layout/app-sidebar";
import { tengoAcademiasDeAlumno } from "./mis-academias/datos";
import { AvisoAcademia, AvisoAcademiaConPortada } from "./tutor/aviso-academia";

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Área autenticada: sin sesión → /login?next=… (SCR-AU01).
  const {
    user,
    roles,
    fullName,
    avatarPath,
    notices,
    noticesUnread,
    onboardingComplete,
  } = await requireUser();
  // US-1203: la campana se pinta ya en el servidor, sin ida y vuelta extra.
  // EY-177 · el mismo contador que en lo público: el carrito es del navegador
  // (cookie), no de la sesión, así que cruzar de `(public)` a `(app)` no lo
  // pierde ni lo cambia.
  // Los dos JUNTOS: encadenados eran dos peldaños de latencia, y el segundo ni
  // siquiera va a la base — pero esperaba igual a que volviera el primero.
  // La burbuja de chat pide `listConversations()` desde dentro de `AppChrome`,
  // o sea al final del árbol: sin este empujón no arrancaba hasta que la
  // pantalla había terminado, y era un peldaño de ~200 ms en cada navegación.
  // Memoizada con `cache()`, así que la burbuja encuentra esta misma promesa.
  void listConversations().catch(() => {});

  // Los avisos ya vienen en `requireUser()` (`session_bootstrap`): eran una
  // consulta más, y encadenada, porque necesitaban el id de la sesión.
  // Las lecturas de la cabecera, juntas: el contador del carrito, el formato
  // de hora y la zona que bajan a la campana (P13). La zona no cuesta viaje:
  // está memoizada y sale del perfil que ya trajo `session_bootstrap`.
  // «Mi academia» (A3 · REQUERIMIENTOS §5): ¿es dueño de una academia no
  // suspendida? Va en el MISMO `Promise.all` —no encadenada— y se resuelve en
  // servidor (regla 13): el menú lateral y el «Panel» del header salen ya
  // decididos. `tengoAcademia` no lanza: un fallo aquí no tumba el área entera
  // por un enlace; lo registra, y la puerta de `/academia` sí lanza.
  // L3 · ¿da clases con una academia? (REQUERIMIENTOS §5). Aquí y no en
  // `(app)/tutor/layout.tsx`: el menú de tutor también se pinta FUERA de
  // `/tutor` (`/account`, `/referidos`, `/pagos`… vía `panelMenu`) y ahí
  // seguían saliendo «Mis mentorías», «Mis pagos» e «Invita y gana». Solo con
  // rol `tutor`: el resto no paga el viaje (`mi_academia_de_tutor`, memoizada
  // con `cache()`). No lanza: un fallo deja el menú completo y lo registra.
  // L4 · «Mis academias» en el menú de alumno: solo con rol `alumno` paga el
  // viaje (`misAcademias`, memoizada con `cache()`, así que la pantalla y el
  // bloque de `/app` reutilizan esta lectura). Un fallo no tumba el área: el
  // enlace no sale y `/mis-academias` sí enseña el error.
  const [carrito, formato, zona, academia, academiaDelTutor, misAcademias] =
    await Promise.all([
      cartCount(),
      getFormatoHora(),
      getViewerTimezone(),
      tengoAcademia(),
      roles.includes("tutor") ? academiaDelTutorParaMenu() : null,
      roles.includes("alumno")
        ? tengoAcademiasDeAlumno().catch(() => false)
        : false,
    ]);

  // El modo de la ruta (asistente AL01/TU01 con "Guardar y salir", admin con su
  // píldora y su pie) NO se decide aquí: este layout se renderiza una vez y se
  // reutiliza al navegar, así que el modo se quedaba congelado en el primero
  // que tocara. Lo miran el header y `AppChrome`, que son de cliente y sí ven
  // la ruta actual.
  return (
    <div className="flex min-h-svh flex-col">
      <SiteHeader
        user={toHeaderUser(user, roles, {
          fullName,
          avatarPath,
          onboardingComplete,
          academia,
        })}
        notices={notices}
        noticesUnread={noticesUnread}
        cartCount={carrito}
        formato={formato}
        zona={zona}
      />
      {/* Columna flexible: el fondo de cada pantalla lo pone ELLA, así que para
          que llegue hasta abajo tiene que poder estirarse. Sin esto, `main`
          crecía con `flex-1` pero el envoltorio de la pantalla se quedaba a la
          altura de su contenido y dejaba una franja blanca (visible en /app
          cuando el alumno aún no tiene reservas). */}
      <main className="flex flex-1 flex-col">
        <MiAcademiaProvider value={academia}>
          <TutorDeAcademiaProvider value={Boolean(academiaDelTutor)}>
            {/* Lote 1 · banner de la academia arriba de TODAS las de `/tutor`. */}
            {academiaDelTutor ? (
              <SoloEnRutasDeTutor>
                <Suspense fallback={<AvisoAcademia academia={academiaDelTutor} portada={null} />}>
                  <AvisoAcademiaConPortada academia={academiaDelTutor} />
                </Suspense>
              </SoloEnRutasDeTutor>
            ) : null}
            <MisAcademiasProvider value={misAcademias}>
              {children}
            </MisAcademiasProvider>
          </TutorDeAcademiaProvider>
        </MiAcademiaProvider>
      </main>
      {/* Bandeja de chat flotante (R24-21). */}
      <AppChrome chat={<ChatLauncher />} />
      {/* Le pone nombre en PostHog a la sesión que ya se estaba grabando.
          Aquí y no en el layout raíz porque este es el único con sesión
          garantizada: `requireUser()` ya ha redirigido a quien no la tenga. */}
      <PostHogIdentidad uid={user.id} roles={roles} />
    </div>
  );
}
