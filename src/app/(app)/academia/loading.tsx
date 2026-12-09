import { PanelShell } from "@/components/layout/panel-shell";
import { ACADEMIA_ITEMS } from "@/components/layout/app-sidebar";
import { PageLoading } from "@/components/layout/page-loading";

/**
 * La carga del portal de la academia, CON su menú: la misma razón que
 * `tutor/loading.tsx` —sin él, durante la espera desaparecían el menú y la
 * cabecera y la pantalla se quedaba en blanco de lado a lado—.
 *
 * `ACADEMIA_ITEMS` es la MISMA constante que usa `AcademiaShell`, así que esto
 * adelanta el menú, no lo duplica.
 *
 * ⚠️ En «Ver como» este esqueleto pinta el menú SIN el `?a=<id>`: un
 * `loading.tsx` no recibe `searchParams`. Es solo mientras carga; la pantalla
 * de verdad lo vuelve a pintar con la query.
 */
export default function AcademiaLoading() {
  return (
    <PanelShell items={ACADEMIA_ITEMS}>
      <PageLoading />
    </PanelShell>
  );
}
