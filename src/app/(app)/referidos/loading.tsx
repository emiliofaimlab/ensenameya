import { PanelShell } from "@/components/layout/panel-shell";
import { PageLoading } from "@/components/layout/page-loading";

/**
 * La espera de `/referidos` con su cabecera de verdad. ⚠️ SIN MENÚ: la pantalla
 * es compartida y su menú depende de la cookie `ey-panel` (`panelItems`);
 * adivinarlo aquí le enseñaría a un tutor el menú de alumno.
 */
export default function ReferidosLoading() {
  return (
    <PanelShell
      sidebar={false}
      eyebrow="Cuenta"
      title="Invita y gana"
      description="Cuéntanos a quién invitaste. Revisamos cada invitación y aquí ves en qué va."
    >
      <PageLoading />
    </PanelShell>
  );
}
