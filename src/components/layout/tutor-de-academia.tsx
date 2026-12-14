"use client";

import { createContext, useContext } from "react";
import { usePathname } from "next/navigation";

/**
 * L3 · «Panel del tutor de academia» (REQUERIMIENTOS §5) · ¿el tutor con sesión
 * da clases con una academia?
 *
 * Lo decide `(app)/layout.tsx` en SERVIDOR (`mi_academia_de_tutor()`, solo si
 * tiene rol `tutor`) y lo baja por contexto, mismo patrón que
 * `MiAcademiaProvider`: el menú lateral lo monta cada pantalla —y los
 * esqueletos `loading.tsx`, que no reciben props de nadie—, así que el contexto
 * del layout es lo único que llega a todos ya resuelto, sin consulta desde el
 * navegador y sin que «Mis pagos» asome un instante al hidratar. En el layout
 * COMÚN y no en el de `/tutor`: el menú de tutor también sale en `/account`,
 * `/referidos`, `/pagos`… (`panelMenu`).
 *
 * Solo un booleano: qué se oculta lo decide el propio menú
 * (`OCULTOS_TUTOR_DE_ACADEMIA` en `app-sidebar.tsx`), porque `TUTOR_ITEMS` es
 * una referencia de cliente y desde el servidor no se puede filtrar.
 */
const TutorDeAcademiaContext = createContext(false);

export function TutorDeAcademiaProvider({
  value,
  children,
}: {
  value: boolean;
  children: React.ReactNode;
}) {
  return (
    <TutorDeAcademiaContext.Provider value={value}>
      {children}
    </TutorDeAcademiaContext.Provider>
  );
}

export function useTutorDeAcademia(): boolean {
  return useContext(TutorDeAcademiaContext);
}

/**
 * Lote 1 · pinta `children` (el banner de la academia, renderizado en
 * servidor) solo en las rutas de `/tutor`. El layout común no ve la ruta:
 * este envoltorio de cliente sí, y sigue la navegación.
 */
export function SoloEnRutasDeTutor({ children }: { children: React.ReactNode }) {
  const ruta = usePathname();
  return ruta === "/tutor" || ruta.startsWith("/tutor/") ? children : null;
}
