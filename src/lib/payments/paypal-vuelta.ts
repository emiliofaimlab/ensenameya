/**
 * ¿A DÓNDE VUELVE QUIEN CONECTA SU PAYPAL? — L2 · RA-11.
 *
 * Hasta el L2 la vuelta del OAuth era siempre `/tutor/payouts`. El
 * administrador de una academia conecta su PayPal desde `/academia/ingresos`, y
 * mandarlo a `/tutor/payouts` —una pantalla con guarda de tutor que él no
 * pasa— era dejarle en otro sitio justo después de darnos su cuenta.
 *
 * ⚠️ LISTA CERRADA, NO «CUALQUIER RUTA INTERNA». El valor viaja del navegador a
 * una cookie y de ahí a un `redirect`: cualquier cosa que no sea exactamente una
 * de estas rutas es un redirector abierto en potencia (`//evil.com`,
 * `/\evil.com`, `https://…`). Añadir una pantalla nueva es añadirla aquí.
 *
 * Puro y sin `server-only` para poder comprobarlo sin red.
 */

export const VUELTA_DE_PAYPAL_POR_DEFECTO = "/tutor/payouts";

export const VUELTAS_DE_PAYPAL: readonly string[] = [
  VUELTA_DE_PAYPAL_POR_DEFECTO,
  "/academia/ingresos",
];

/** El nombre de la cookie que lleva la vuelta durante el viaje a PayPal. */
export const COOKIE_VUELTA_PAYPAL = "ey-paypal-vuelta";

/**
 * Devuelve SIEMPRE una ruta interna de la lista: la pedida si está en ella, y
 * si no —o si no parece una ruta interna— la de siempre.
 */
export function vueltaDePaypal(valor: string | null | undefined): string {
  if (!valor) return VUELTA_DE_PAYPAL_POR_DEFECTO;
  const v = valor.trim();
  // Ruta interna: empieza por UNA barra. `//host` y `/\host` los resuelve el
  // navegador como otro origen.
  if (!v.startsWith("/") || v.startsWith("//") || v.startsWith("/\\")) {
    return VUELTA_DE_PAYPAL_POR_DEFECTO;
  }
  // Sin query ni fragmento: la vuelta pone los suyos (`?paypal=conectado`).
  const ruta = v.split(/[?#]/)[0];
  return VUELTAS_DE_PAYPAL.includes(ruta) ? ruta : VUELTA_DE_PAYPAL_POR_DEFECTO;
}
