import { NextResponse } from "next/server";

import { getSessionContext } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

/** Los `raise` de la RPC van en minúscula y sin punto: se enseñan como frase. */
const frase = (m: string) => (m ? `${m.charAt(0).toUpperCase()}${m.slice(1)}${/[.!?]$/.test(m) ? "" : "."}` : m);

const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const HORA = /^\d{2}:\d{2}(:\d{2})?$/;

/**
 * L2 · RA-14 · el tutor de una academia pide un día libre (o un rango de horas):
 * `tutor_pedir_dia_libre` (20261209170000), con SU sesión.
 *
 * La academia sale de su `tutor_profiles`, no del cuerpo: aquí no se manda
 * ningún id. La RPC rechaza al tutor independiente, la academia suspendida y
 * las fechas pasadas; la misma petición pendiente no se duplica ni re-avisa.
 * Encola NTF-45 al dueño de la academia.
 *
 * Cuerpo: `{ fecha: 'YYYY-MM-DD', desde?: 'HH:MM', hasta?: 'HH:MM', motivo? }`.
 */
export async function POST(req: Request) {
  const origen = req.headers.get("origin");
  if (origen && new URL(origen).host !== req.headers.get("host")) {
    return NextResponse.json({ error: "Petición inválida." }, { status: 403 });
  }

  const { user } = await getSessionContext();
  if (!user) return NextResponse.json({ error: "Tu sesión expiró. Vuelve a entrar." }, { status: 401 });

  const body = (await req.json().catch(() => null)) as
    | { fecha?: unknown; desde?: unknown; hasta?: unknown; motivo?: unknown }
    | null;
  const fecha = typeof body?.fecha === "string" ? body.fecha : "";
  const desde = typeof body?.desde === "string" && body.desde ? body.desde : null;
  const hasta = typeof body?.hasta === "string" && body.hasta ? body.hasta : null;
  const motivo = typeof body?.motivo === "string" ? body.motivo.trim() : "";

  if (!FECHA.test(fecha)) {
    return NextResponse.json({ error: "Elige una fecha." }, { status: 400 });
  }
  if ((desde && !HORA.test(desde)) || (hasta && !HORA.test(hasta))) {
    return NextResponse.json({ error: "Alguna hora no es válida." }, { status: 400 });
  }
  if (!!desde !== !!hasta) {
    return NextResponse.json({ error: "Indica hora de inicio y fin, o deja ambas vacías." }, { status: 400 });
  }
  if (motivo.length > 500) {
    return NextResponse.json({ error: "El motivo admite hasta 500 caracteres." }, { status: 400 });
  }

  const supabase = await createClient();
  // Los opcionales solo se mandan si llevan algo: la firma es única y con
  // `default null`, pero así no dependemos de cómo serializa supabase-js.
  const { data, error } = await supabase.rpc("tutor_pedir_dia_libre", {
    p_fecha: fecha,
    ...(desde && hasta ? { p_desde: desde, p_hasta: hasta } : {}),
    ...(motivo ? { p_motivo: motivo } : {}),
  });
  if (error) {
    // 23514 = fecha pasada, horas al revés, motivo largo. 42501 = no es tutor
    // de academia, o su academia está suspendida. Mensajes ya en español.
    if (error.code === "23514" || error.code === "22023" || error.code === "P0001") {
      return NextResponse.json({ error: frase(error.message) }, { status: 400 });
    }
    if (error.code === "42501") {
      return NextResponse.json({ error: frase(error.message) || "No puedes pedir días libres." }, { status: 403 });
    }
    if (error.code === "22P02" || error.code === "22007" || error.code === "22008") {
      return NextResponse.json({ error: "Alguna fecha u hora no es válida." }, { status: 400 });
    }
    console.error("[api/tutor/dia-libre] tutor_pedir_dia_libre:", error.code, error.message);
    return NextResponse.json({ error: "No pudimos enviar la petición. Inténtalo de nuevo." }, { status: 500 });
  }

  return NextResponse.json({ ok: true, id: data });
}
