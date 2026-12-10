"use server";

import { cookies } from "next/headers";

import { COOKIE_INVITACION } from "./resolver";

/**
 * L7 · borra la cookie `ey-invitacion` cuando el alta ya terminó (signUp por
 * correo aceptado, o vuelta de Google/enlace canjeada en `/auth/callback`).
 * Sin esto vivía sus 30 min: en un equipo compartido, el siguiente que abriera
 * `/signup` veía escrito el correo del invitado anterior. Es httpOnly, así que
 * el navegador no la puede borrar: va por Server Action.
 */
export async function olvidarInvitacion() {
  (await cookies()).delete(COOKIE_INVITACION);
}
