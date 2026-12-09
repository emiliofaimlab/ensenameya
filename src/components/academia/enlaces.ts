/**
 * Enlaces internos del portal `/academia` que CONSERVAN el modo «Ver como».
 *
 * El admin de EY entra al portal de una academia con `?a=<id>`
 * (`/admin/academias/<id>` → «Ver como la academia»). Si un enlace interno no
 * lleva ese `?a=`, la guarda (`requireAcademiaPropia`) ya no sabe qué academia
 * está mirando y lo devuelve a su panel. Para el dueño, `verComoId` es `null` y
 * el enlace sale tal cual.
 *
 * Puro y sin `server-only`: lo usan tanto las páginas (servidor) como los
 * formularios de cliente que necesiten construir un enlace o un `router.push`.
 *
 *   enlaceAcademia("/academia/tutores", verComoId)
 *   → "/academia/tutores"            (dueño)
 *   → "/academia/tutores?a=<id>"     (admin de EY en «Ver como»)
 */
export function enlaceAcademia(ruta: string, verComoId: string | null): string {
  if (!verComoId) return ruta;
  const [sinAncla, ancla] = ruta.split("#");
  const sep = sinAncla.includes("?") ? "&" : "?";
  const query = `a=${encodeURIComponent(verComoId)}`;
  return `${sinAncla}${sep}${query}${ancla !== undefined ? `#${ancla}` : ""}`;
}

/** La query del modo «Ver como» SIN el `?`, para `AppSidebar` (`hrefQuery`). */
export function queryVerComo(verComoId: string | null): string | undefined {
  return verComoId ? `a=${encodeURIComponent(verComoId)}` : undefined;
}
