import { NextResponse } from "next/server";

import { getSessionContext } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";
import type { Json } from "@/lib/database.types";

export const runtime = "nodejs";

const frase = (m: string) => (m ? `${m.charAt(0).toUpperCase()}${m.slice(1)}${/[.!?]$/.test(m) ? "" : "."}` : m);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Tope de sesiones por petición: una asignación tiene como mucho 52. */
const MAX = 52;

/**
 * L3 · A3b · §5 «Editar o quitar una asignación»: `academia_editar_asignacion`
 * (20261209180000), con la sesión del usuario.
 *
 * Cuerpo:
 *  · `{ academyId, bookingId, accion: "mover", cambios: [{ sesion, inicio }] }`
 *    → con conflictos la RPC no toca nada y responde `{ cambiada: false,
 *    detalle }` (200), que la pantalla enseña.
 *  · `{ academyId, bookingId, accion: "cancelar", sesiones?: [ids], motivo? }`
 *    → sin `sesiones` (o con todas las futuras) es la asignación ENTERA, que
 *    solo puede el dueño (42501 para el admin de EY en «Ver como»). Sueltas,
 *    solo en una gratuita: la RPC lo rechaza con 23514 si es de pago.
 */
export async function POST(req: Request) {
  const origen = req.headers.get("origin");
  if (origen && new URL(origen).host !== req.headers.get("host")) {
    return NextResponse.json({ error: "Petición inválida." }, { status: 403 });
  }

  const { user } = await getSessionContext();
  if (!user) return NextResponse.json({ error: "Tu sesión expiró. Vuelve a entrar." }, { status: 401 });

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const academyId = typeof body?.academyId === "string" ? body.academyId : "";
  const bookingId = typeof body?.bookingId === "string" ? body.bookingId : "";
  const accion = body?.accion;
  if (!UUID.test(academyId) || !UUID.test(bookingId)) {
    return NextResponse.json({ error: "Falta la asignación." }, { status: 400 });
  }

  let p_datos: Json;
  if (accion === "mover") {
    const cambios = Array.isArray(body?.cambios) ? (body.cambios as unknown[]) : [];
    const limpios = cambios.flatMap((c) => {
      const x = c as { sesion?: unknown; inicio?: unknown } | null;
      if (typeof x?.sesion !== "string" || !UUID.test(x.sesion)) return [];
      if (typeof x.inicio !== "string" || Number.isNaN(Date.parse(x.inicio))) return [];
      return [{ sesion: x.sesion, inicio: new Date(x.inicio).toISOString() }];
    });
    if (limpios.length === 0 || limpios.length !== cambios.length || limpios.length > MAX) {
      return NextResponse.json({ error: "Elige la sesión y la hora nueva." }, { status: 400 });
    }
    p_datos = { accion: "mover", cambios: limpios };
  } else if (accion === "cancelar") {
    const sesiones = Array.isArray(body?.sesiones) ? (body.sesiones as unknown[]) : [];
    if (sesiones.length > MAX || sesiones.some((s) => typeof s !== "string" || !UUID.test(s))) {
      return NextResponse.json({ error: "Revisa las sesiones a cancelar." }, { status: 400 });
    }
    const motivo = typeof body?.motivo === "string" ? body.motivo.trim().slice(0, 500) : "";
    p_datos = {
      accion: "cancelar",
      ...(sesiones.length > 0 ? { sesiones: sesiones as string[] } : {}),
      ...(motivo ? { motivo } : {}),
    };
  } else {
    return NextResponse.json({ error: "Acción no válida." }, { status: 400 });
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("academia_editar_asignacion", {
    p_academy: academyId,
    p_booking: bookingId,
    p_datos,
  });
  if (error) {
    if (error.code === "23514" || error.code === "23P01" || error.code === "P0001") {
      return NextResponse.json({ error: frase(error.message) }, { status: 409 });
    }
    if (error.code === "42501" && error.message === "no tienes acceso a esta academia") {
      return NextResponse.json({ error: "No tienes acceso a esta academia." }, { status: 403 });
    }
    if (error.code === "42501") {
      // «esa reserva no es de esta academia», «solo el administrador de la
      // academia cancela desde el portal».
      return NextResponse.json({ error: frase(error.message) }, { status: 403 });
    }
    if (error.code === "22P02" || error.code === "22007" || error.code === "22008") {
      return NextResponse.json({ error: "Alguna fecha u hora no es válida." }, { status: 400 });
    }
    console.error("[api/academia/asignaciones/editar] academia_editar_asignacion:", error.code, error.message);
    return NextResponse.json({ error: "No pudimos cambiar la asignación. Inténtalo de nuevo." }, { status: 500 });
  }

  return NextResponse.json(data ?? {});
}
