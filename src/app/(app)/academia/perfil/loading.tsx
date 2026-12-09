import { PanelShell } from "@/components/layout/panel-shell";
import { ACADEMIA_ITEMS } from "@/components/layout/app-sidebar";
import { PageLoading } from "@/components/layout/page-loading";

/**
 * Carga de `/academia/perfil`, con el menú del portal: la misma razón que
 * `academia/loading.tsx` (sin él, la espera borraba menú y cabecera).
 */
export default function AcademiaPerfilLoading() {
  return (
    <PanelShell items={ACADEMIA_ITEMS}>
      <PageLoading />
    </PanelShell>
  );
}
