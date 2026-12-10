import { NextResponse } from "next/server";

import { getSessionContext } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

const ESTADOS = ["active", "paused", "archived"] as const;
type Estado = (typeof ESTADOS)[number];

const frase = (m: string) => (m ? m.charAt(0).toUpperCase() + m.slice(1) : m);

/**
 * L2 · §5 Ofertas · RA-05 · publica, pausa, reanuda o archiva una oferta.
 *
 * `academia_estado_oferta(p_academy, p_product, p_estado)` con la sesión del
 * usuario. La matriz de transiciones es la de
 * `tutor/products/product-status-actions.tsx` y vive en la RPC, que además
 * vuelve a comprobar al publicar el tutor activo, RA-22 y el permiso de
 * públicas a fecha de hoy. Idempotente: un doble clic no es un error.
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
    estado?: unknown;
  } | null;
  const academyId = typeof body?.academyId === "string" ? body.academyId : "";
  const productId = typeof body?.productId === "string" ? body.productId : "";
  const estado = ESTADOS.includes(body?.estado as Estado) ? (body!.estado as Estado) : null;
  if (!academyId || !productId || !estado) {
    return NextResponse.json({ error: "Petición incompleta." }, { status: 400 });
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc("academia_estado_oferta", {
    p_academy: academyId,
    p_product: productId,
    p_estado: estado,
  });
  if (error) {
    // 23514 = transición no válida, RA-22, permiso de públicas, tutor que
    // salió; P0001 = `products_publish_guard` (RN-23). Ya en español.
    if (error.code === "23514" || error.code === "22023" || error.code === "P0001") {
      return NextResponse.json({ error: frase(error.message) }, { status: 400 });
    }
    if (error.code === "42501") {
      return NextResponse.json({ error: "Esta oferta no es de tu academia." }, { status: 403 });
    }
    console.error("[api/academia/ofertas/estado] academia_estado_oferta:", error.code, error.message);
    return NextResponse.json({ error: "No pudimos cambiar el estado. Inténtalo de nuevo." }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
