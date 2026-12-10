/**
 * L4 · A4 · a dónde lleva «las políticas de {Academia}» (RA-13 y la portada de
 * `/academias/<slug>`).
 *
 * `academies.policies_url` lo teclea la academia (y lo aprueba EY, RA-06):
 * solo se usa si es `http(s)://`. Cualquier otra cosa —vacío, `javascript:`,
 * una ruta suelta— cae a la página pública de la academia, que es donde el
 * alumno puede leer quién es. Esa página vive en `(public)` y no tiene guarda,
 * así que enlazarla a mano no choca con la regla de oro 13.
 */
export function hrefPoliticas(
  policiesUrl: string | null | undefined,
  slug: string,
): { href: string; externo: boolean } {
  const url = policiesUrl?.trim();
  if (url && /^https?:\/\/[^\s]+$/i.test(url)) return { href: url, externo: true };
  return { href: `/academias/${encodeURIComponent(slug)}`, externo: false };
}

/** ¿La academia publicó un enlace de políticas válido? */
export function tienePoliticas(policiesUrl: string | null | undefined): boolean {
  return hrefPoliticas(policiesUrl, "x").externo;
}
