import { CargaConMenu } from "./carga-con-menu";

/**
 * La carga del portal de la academia, CON su menú: la misma razón que
 * `tutor/loading.tsx` —sin él, durante la espera desaparecían el menú y la
 * cabecera y la pantalla se quedaba en blanco de lado a lado—.
 *
 * `ACADEMIA_ITEMS` es la MISMA constante que usa `AcademiaShell`, así que esto
 * adelanta el menú, no lo duplica. En «Ver como» el `?a=<id>` lo lee
 * `CargaConMenu` en cliente (un `loading.tsx` no recibe `searchParams`).
 */
export default function AcademiaLoading() {
  return <CargaConMenu />;
}
