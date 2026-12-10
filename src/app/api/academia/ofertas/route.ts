import { NextResponse } from "next/server";

import { getSessionContext } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";
import type { Database, Json } from "@/lib/database.types";

export const runtime = "nodejs";

/**
 * Las claves de `p_datos` que manda el formulario de `/academia/ofertas`. La
 * RPC admite alguna más (`faqs`, `requirements`, `reglas`): no se reenvían
 * porque la pantalla no las edita, y en la edición una clave AUSENTE conserva
 * su valor (`academia_guardar_oferta`, 20261209170100).
 */
const CLAVES = [
  "tutor_id",
  "title",
  "description",
  "outcome",
  "categorias",
  "pricing_model",
  "price_amount",
  "currency",
  "session_duration_min",
  "package_num_sessions",
  "start_time_increment_min",
  "level",
  "language",
  "auto_accept_bookings",
  "image_path",
  "visibility",
  "assignment_mode",
] as const;

/** «escribe un título» → «Escribe un título»: los `raise` van en minúscula. */
const frase = (m: string) => (m ? m.charAt(0).toUpperCase() + m.slice(1) : m);

/**
 * L2 · §5 Ofertas · RA-05/22/23 · crea o edita una oferta de la academia.
 *
 * Decide `academia_guardar_oferta(p_academy, p_datos, p_product)` con la sesión
 * del usuario: la puerta (`academia_puerta`), RA-22 (de pago solo con
 * comisión), `allow_public_offers`, el tutor activo y las categorías viven en
 * la RPC. Argumentos CON NOMBRE, y `p_product` solo si se edita: va el último y
 * con default, así que un alta sin la clave no cae en PGRST202 (regla 12).
 *
 * Devuelve `{ id }` de la oferta (nace `draft`; el estado va por `/estado`).
 */
export async function POST(req: Request) {
  const origen = req.headers.get("origin");
  if (origen && new URL(origen).host !== req.headers.get("host")) {
    return NextResponse.json({ error: "Petición inválida." }, { status: 403 });
  }

  const { user } = await getSessionContext();
  if (!user) return NextResponse.json({ error: "Tu sesión expiró. Vuelve a entrar." }, { status: 401 });

  const body = (await req.json().catch(() => null)) as {
    academyId?: unknown;
    productId?: unknown;
    datos?: unknown;
  } | null;
  const academyId = typeof body?.academyId === "string" ? body.academyId : "";
  const productId = typeof body?.productId === "string" && body.productId ? body.productId : null;
  const entrada =
    body?.datos && typeof body.datos === "object" && !Array.isArray(body.datos)
      ? (body.datos as Record<string, unknown>)
      : null;
  if (!academyId || !entrada) {
    return NextResponse.json({ error: "Faltan datos de la oferta." }, { status: 400 });
  }

  const datos: Record<string, Json> = {};
  for (const k of CLAVES) {
    if (k in entrada) datos[k] = entrada[k] as Json;
  }
  if (Object.keys(datos).length === 0) {
    return NextResponse.json({ error: "No hay cambios que guardar." }, { status: 400 });
  }

  const supabase = await createClient();
  const args: Database["public"]["Functions"]["academia_guardar_oferta"]["Args"] = {
    p_academy: academyId,
    p_datos: datos,
  };
  if (productId) args.p_product = productId;
  const { data, error } = await supabase.rpc("academia_guardar_oferta", args);
  if (error) {
    // 23514 / 22023 = los `raise` de validación de la RPC (RA-22, permiso de
    // públicas, tutor no activo, categorías…), ya escritos para la academia.
    if (error.code === "23514" || error.code === "22023") {
      return NextResponse.json({ error: frase(error.message) }, { status: 400 });
    }
    // 22P02 = un id que no es uuid (tutor, categoría).
    if (error.code === "22P02") {
      return NextResponse.json({ error: "Algún dato de la oferta no es válido." }, { status: 400 });
    }
    if (error.code === "42501") {
      return NextResponse.json({ error: "Esta oferta no es de tu academia." }, { status: 403 });
    }
    // P0001 = un `raise` sin código de un trigger de `products`
    // (`products_publish_guard` y compañía): también viene en español.
    if (error.code === "P0001") {
      return NextResponse.json({ error: frase(error.message) }, { status: 400 });
    }
    console.error("[api/academia/ofertas] academia_guardar_oferta:", error.code, error.message);
    return NextResponse.json({ error: "No pudimos guardar la oferta. Inténtalo de nuevo." }, { status: 500 });
  }

  return NextResponse.json({ id: data });
}
