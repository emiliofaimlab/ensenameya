import type { Metadata } from "next";
import Link from "next/link";
import {
  BarChart3Icon,
  BuildingIcon,
  CalendarCogIcon,
  ClipboardCheckIcon,
  GlobeIcon,
  HandshakeIcon,
  LockIcon,
  MegaphoneIcon,
  SendIcon,
  UsersIcon,
  VideoIcon,
  WalletIcon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Container } from "@/components/layout/container";
import { Section } from "@/components/layout/section";
import { StepsBlock } from "@/components/home/steps-block";
import { TrustCards } from "@/components/home/trust";
import { HomeFaq } from "@/components/home/home-faq";
import {
  COMO_FUNCIONA_ID,
  LandingCierre,
  LandingGarantias,
  LandingHero,
} from "@/components/landing/landing";
import { SolicitudAcademia } from "@/components/academias/solicitud-academia";
import { cn } from "@/lib/utils";

/**
 * Landing B2B para ACADEMIAS (pedido del 17-dic, antes del pase a producción).
 * Un solo objetivo: que la academia llene la solicitud (`#aplicar`). Todos los
 * CTA llevan ahí; ninguno a registro, porque el alta la hace EY a mano
 * (`/admin/academias`, RA-21) después de hablar con ella.
 *
 * ⚠️ Copy BORRADOR de desarrollo: cada promesa es algo que el portal hace hoy
 * (REQUERIMIENTOS.md §4-§6), pero el texto final es del cliente. Sin cifras de
 * comisión a propósito: el acuerdo es por academia y no tiene valores por
 * defecto (RA-21/22).
 */
export const metadata: Metadata = {
  title: "Para academias · Lleva tu academia a Enséñame Ya",
  description:
    "Tu marca, tus profesores y tus alumnos en una plataforma con agenda, videollamada, cobros internacionales y pagos resueltos. Solicita que tu academia entre a Enséñame Ya.",
  alternates: { canonical: "/para-academias" },
};

const APLICAR_ID = "aplicar";

/** De dónde llega la visita (`?origen=`), para saber qué banner convierte. */
const ORIGENES = ["home", "academias", "ensena", "footer"] as const;

const GARANTIAS = [
  {
    icon: BuildingIcon,
    title: "Con tu marca",
    text: "Página propia con tu logo, portada y políticas. Cada clase se muestra como «Tu academia · con el profesor».",
  },
  {
    icon: WalletIcon,
    title: "Cobros resueltos",
    text: "El alumno paga en la plataforma desde su país y tú recibes lo de tu academia por PayPal o banco.",
  },
  {
    icon: VideoIcon,
    title: "Sala de clase incluida",
    text: "Videollamada privada dentro de la plataforma, grabada y avisada a las dos partes.",
  },
  {
    icon: LockIcon,
    title: "Clases solo para los tuyos",
    text: "Publica clases abiertas a todos o privadas, que solo ven y reservan los alumnos de tu lista.",
  },
];

const BENEFICIOS = [
  {
    icon: UsersIcon,
    title: "Tus profesores, organizados",
    text: "Invítalos por correo, edita su ficha pública y gestiona sus horarios y días libres. Nosotros verificamos su identidad.",
  },
  {
    icon: CalendarCogIcon,
    title: "Tú decides cómo se reserva",
    text: "Cada clase puede ser gratis o de pago, y la reserva el alumno o la asignas tú con un horario fijo para todo un grupo.",
  },
  {
    icon: MegaphoneIcon,
    title: "Comunicación con tus alumnos",
    text: "Anuncios, recursos descargables y grupos de alumnos para asignar una clase a todos de una vez.",
  },
  {
    icon: BarChart3Icon,
    title: "Todo a la vista",
    text: "Reservas, asistencia, ingresos y pagos en un panel. Reasigna, reagenda o cancela una clase sin escribirnos.",
  },
];

const PASOS = [
  {
    icon: SendIcon,
    title: "Envía tu solicitud.",
    text: "Cuéntanos de tu academia en dos minutos.",
  },
  {
    icon: HandshakeIcon,
    title: "Acordamos las condiciones.",
    text: "Una llamada para conocerte y definir un acuerdo a la medida de tu academia.",
  },
  {
    icon: ClipboardCheckIcon,
    title: "Te la entregamos lista.",
    text: "Montamos tu página con tu logo y tus colores, e invitamos a tus profesores y alumnos.",
  },
];

const PREGUNTAS = [
  {
    q: "¿Cuánto cuesta?",
    a: "Enviar la solicitud no cuesta nada. Las condiciones —comisión, cuota o clases incluidas— se acuerdan con cada academia según su tamaño y cómo trabaja.",
  },
  {
    q: "¿Puedo dar clases gratis a mis alumnos?",
    a: "Sí. Cada clase puede ser gratis o de pago, y pública o privada para los alumnos de tu lista.",
  },
  {
    q: "¿Mis profesores cobran por separado?",
    a: "No. Lo que pagan los alumnos por las clases de tu academia se le paga a la academia, y tú lo repartes con tu equipo como ya lo haces.",
  },
  {
    q: "¿Mis alumnos tienen que crear una cuenta?",
    a: "Sí, con el correo al que los invitas. Al registrarse quedan unidos a tu academia y ven tus clases privadas.",
  },
  {
    q: "¿Desde qué países funciona?",
    a: "El alumno paga con los medios de su país y la academia cobra por PayPal o transferencia bancaria. Lo revisamos contigo en la llamada.",
  },
];

/** El único destino de los CTA de la página. Mismas medidas que «Regístrate YA». */
function Aplicar({ claro = false }: { claro?: boolean }) {
  return (
    <Button
      asChild
      className={cn(
        "h-[46px] w-full px-7 text-[15px] font-semibold sm:h-12 sm:w-auto",
        claro
          ? "bg-white text-brand-foreground hover:bg-white/90"
          : "bg-brand hover:bg-brand-foreground",
      )}
    >
      <Link href={`#${APLICAR_ID}`}>Solicitar que mi academia entre</Link>
    </Button>
  );
}

export default async function ParaAcademiasPage({
  searchParams,
}: {
  searchParams: Promise<{ origen?: string }>;
}) {
  const { origen } = await searchParams;
  const origenValido = ORIGENES.find((o) => o === origen) ?? null;

  return (
    <>
      <LandingHero
        cta={<Aplicar />}
        title="Lleva tu academia a Enséñame Ya"
        text="Tú pones el método y los profesores. Nosotros, la plataforma: agenda, videollamada, cobros internacionales y pagos, con la marca de tu academia."
        image={{
          src: "/img/home-live.jpg",
          alt: "Alumna en una clase en vivo por videollamada",
        }}
        beneficio="Solicitarlo es gratis y te respondemos en 24 horas hábiles."
        sellos={["Tu marca", "Clases públicas o privadas", "Cobros por PayPal o banco"]}
      />

      <LandingGarantias
        title="Lo que tu academia tiene desde el primer día"
        items={GARANTIAS}
      />

      <TrustCards
        title="Dedícate a enseñar. La operación la llevamos nosotros."
        points={BENEFICIOS}
        tone="peach"
      />
      {/* ponytail: sin la barra fija de móvil de /ensena: aquí taparía el
          formulario, que va antes del cierre donde ella se esconde. */}
      <Container>
        {/* La caja durazno de TrustCards no tiene margen exterior: el aire va
            arriba y abajo del botón, no solo debajo. */}
        <div className="flex justify-center py-8 sm:py-12">
          <Aplicar />
        </div>
      </Container>

      <div id={COMO_FUNCIONA_ID} className="scroll-mt-20 bg-muted">
        <StepsBlock
          reverse
          eyebrow="ACADEMIAS"
          title="Así entra tu academia"
          steps={PASOS}
          image={{
            src: "/img/about-mission.jpg",
            alt: "Equipo de una academia planificando sus clases",
            focus: "max-lg:object-[50%_30%]",
          }}
          accent="primary"
        />
      </div>

      <div id={APLICAR_ID} className="scroll-mt-20 bg-[#f9fafc]">
        <Container>
          <Section className="mx-auto max-w-3xl">
            <div className="text-center">
              <GlobeIcon className="mx-auto size-8 text-brand" aria-hidden />
              <h2 className="mt-3 text-2xl font-semibold text-balance sm:text-[32px]">
                Solicita que tu academia entre
              </h2>
              <p className="mt-3 text-[15px] text-pretty text-muted-foreground sm:text-[17px]">
                Te escribimos para agendar una llamada corta y conocer tu academia.
              </p>
            </div>
            <div className="mt-8">
              <SolicitudAcademia origen={origenValido} />
            </div>
          </Section>
        </Container>
      </div>

      <HomeFaq
        items={PREGUNTAS}
        aside={{
          title: "¿Es para tu academia?",
          cta: { href: "/contacto", label: "¿Otra duda? Escríbenos" },
        }}
      />

      <LandingCierre
        cta={<Aplicar claro />}
        title="Tu academia, con alcance internacional."
        text="Lleva tus clases a alumnos de cualquier país sin montar tu propia plataforma."
        nota="Sin costo ni compromiso."
      />
    </>
  );
}
