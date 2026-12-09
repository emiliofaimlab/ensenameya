"use client";

import { createContext, useContext } from "react";

/**
 * ¿El usuario con sesión es dueño de una academia no suspendida?
 *
 * Lo decide `(app)/layout.tsx` en SERVIDOR (`mi_academia()`, en el mismo
 * `Promise.all` que el carrito y la zona) y lo baja por contexto, porque el
 * menú lateral (`AppSidebar`) no lo monta el layout sino cada pantalla. Así el
 * enlace «Mi academia» sale ya resuelto en el primer render, sin consulta desde
 * el navegador y sin parpadeo al hidratar (regla 13 del CLAUDE.md raíz).
 *
 * Solo un booleano: el id de la academia no hace falta para pintar el enlace,
 * y la puerta de `/academia` lo vuelve a resolver por su cuenta.
 */
const MiAcademiaContext = createContext(false);

export function MiAcademiaProvider({
  value,
  children,
}: {
  value: boolean;
  children: React.ReactNode;
}) {
  return (
    <MiAcademiaContext.Provider value={value}>
      {children}
    </MiAcademiaContext.Provider>
  );
}

export function useMiAcademia(): boolean {
  return useContext(MiAcademiaContext);
}
