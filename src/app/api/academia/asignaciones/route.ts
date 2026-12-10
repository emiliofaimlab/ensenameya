import { NextResponse } from "next/server";

import { getSessionContext } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

/** Los `raise` de la RPC a veces van en minúscula y sin punto: se enseñan como frase. */
const frase = (m: string) => (m ? `${m.charAt(0).toUpperCase()}${m.slice(1)}${/[.!?]$/.test(m) ? "" : "."}` : m);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const HORA = /^\d{2}:\d{2}$/;

/**
 * L3 · A3b · RA-24/25 · «Asignar horario»: `academia_asignar_horario`
 * (20261209180000), con la sesión del usuario (ANON + RLS, nunca
 * `service_role`).
 *
 * La puerta (`academia_puerta`), que el alumno sea ACTIVO de la lista, que la
 * oferta sea de la academia y «La asigna la academia», el cálculo de fechas y
 * los conflictos viven en la RPC. Aquí solo se comprueba la forma del cuerpo.
 *
 * Cuerpo: `{ academyId, alumno (profile_id), producto, dias [0..6], hora
 * "HH:MM", desde, hasta, zona?, simular? }`. Devuelve el jsonb de la RPC tal
 * cual: `{ creada, sesiones, fechas, zona, conflictos, detalle, de_pago?,
 * estado?, booking_id? }`. Con conflictos la RPC NO crea nada y responde
 * `creada: false` (200): no es un error, es la lista que hay que enseñar.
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
  const alumno = typeof body?.alumno === "string" ? body.alumno : "";
  const producto = typeof body?.producto === "string" ? body.producto : "";
  const hora = typeof body?.hora === "string" ? body.hora : "";
  const desde = typeof body?.desde === "string" ? body.desde : "";
  const hasta = typeof body?.hasta === "string" ? body.hasta : "";
  const zona = typeof body?.zona === "string" && body.zona.trim() ? body.zona.trim().slice(0, 64) : null;
  const simular = body?.simular === true;
  const dias = Array.isArray(body?.dias)
    ? [...new Set((body.dias as unknown[]).filter((d): d is number => Number.isInteger(d) && (d as number) >= 0 && (d as number) <= 6))]
    : [];

  if (!UUID.test(academyId) || !UUID.test(alumno)) {
    return NextResponse.json({ error: "Faltan datos del alumno." }, { status: 400 });
  }
  if (!UUID.test(producto)) return NextResponse.json({ error: "Elige la oferta." }, { status: 400 });
  if (dias.length === 0) return NextResponse.json({ error: "Elige al menos un día de la semana." }, { status: 400 });
  if (!HORA.test(hora)) return NextResponse.json({ error: "Elige la hora." }, { status: 400 });
  if (!FECHA.test(desde) || !FECHA.test(hasta)) {
    return NextResponse.json({ error: "Elige las fechas de inicio y fin." }, { status: 400 });
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("academia_asignar_horario", {
    p_academy: academyId,
    p_datos: { alumno, producto, dias, hora, desde, hasta, ...(zona ? { zona } : {}), simular },
  });
  if (error) {
    // 23514 = validación de la RPC y de `create_booking_line`, ya en español.
    // 23P01 = la carrera con otra clase del tutor (exclusión de solape).
    if (error.code === "23514" || error.code === "23P01" || error.code === "P0001") {
      return NextResponse.json({ error: frase(error.message) }, { status: 409 });
    }
    if (error.code === "42501" && error.message === "no tienes acceso a esta academia") {
      return NextResponse.json({ error: "No tienes acceso a esta academia." }, { status: 403 });
    }
    if (error.code === "42501") {
      // «ese alumno no está activo…», «esa oferta no es de esta academia».
      return NextResponse.json({ error: frase(error.message) }, { status: 403 });
    }
    if (error.code === "22P02" || error.code === "22007" || error.code === "22008") {
      return NextResponse.json({ error: "Alguna fecha u hora no es válida." }, { status: 400 });
    }
    console.error("[api/academia/asignaciones] academia_asignar_horario:", error.code, error.message);
    return NextResponse.json({ error: "No pudimos asignar el horario. Inténtalo de nuevo." }, { status: 500 });
  }

  return NextResponse.json(data ?? {});
}
