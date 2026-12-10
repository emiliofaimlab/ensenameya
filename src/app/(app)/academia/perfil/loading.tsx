import { CargaConMenu } from "../carga-con-menu";

/**
 * Carga de `/academia/perfil`, con el menú del portal: la misma razón que
 * `academia/loading.tsx` (sin él, la espera borraba menú y cabecera).
 */
export default function AcademiaPerfilLoading() {
  return <CargaConMenu />;
}
