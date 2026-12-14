"use server";

import { revalidatePath } from "next/cache";

import { createClient } from "@/lib/supabase/server";

/*
 * Reunión 11-dic · anuncios y recursos de la academia. La puerta la ponen las
 * RPC (`academia_puerta`); aquí solo se arma el payload y se refresca.
 */

const campo = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

export async function guardarAnuncio(f: FormData) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("academia_guardar_anuncio", {
    p_academy: campo(f, "academyId"),
    p_id: (campo(f, "id") || null) as string,
    p_datos: {
      audience: campo(f, "audience"),
      title: campo(f, "title"),
      body: campo(f, "body"),
      expires_on: campo(f, "expires_on"),
    },
  });
  if (error) throw new Error(`No se pudo guardar el anuncio: ${error.message}`);
  revalidatePath("/academia/anuncios");
}

export async function borrarAnuncio(f: FormData) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("academia_borrar_anuncio", {
    p_academy: campo(f, "academyId"),
    p_id: campo(f, "id"),
  });
  if (error) throw new Error(`No se pudo borrar el anuncio: ${error.message}`);
  revalidatePath("/academia/anuncios");
}

export async function guardarRecurso(f: FormData) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("academia_guardar_recurso", {
    p_academy: campo(f, "academyId"),
    p_datos: {
      title: campo(f, "title"),
      description: campo(f, "description"),
      category: campo(f, "category"),
      external_url: campo(f, "external_url"),
    },
  });
  if (error) throw new Error(`No se pudo guardar el recurso: ${error.message}`);
  revalidatePath("/academia/recursos");
}

export async function borrarRecurso(f: FormData) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("academia_borrar_recurso", {
    p_academy: campo(f, "academyId"),
    p_id: campo(f, "id"),
  });
  if (error) throw new Error(`No se pudo borrar el recurso: ${error.message}`);
  revalidatePath("/academia/recursos");
}

export async function mostrarEnFicha(f: FormData) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("academia_mostrar_en_ficha", {
    p_academy: campo(f, "academyId"),
    p_product: campo(f, "productId"),
    p_valor: f.get("mostrar") === "on",
  });
  if (error) throw new Error(`No se pudo guardar: ${error.message}`);
  revalidatePath("/academia/ofertas", "layout");
}
