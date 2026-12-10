import type { MetadataRoute } from "next";
import { createClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/database.types";
import { siteUrl } from "@/lib/site-url";
import { RUTAS_FIJAS } from "@/lib/seo";
import { productPath, tutorPath } from "@/lib/catalog/queries";

/**
 * L4 · sin cookies, el sitemap ya no es dinámico: se regenera cada hora. Una
 * hora de retraso en anunciar una ficha nueva no le cuesta nada a Google.
 */
export const revalidate = 3600;

/**
 * L4 · cliente ANÓNIMO, sin cookies ni sesión. Con el cliente de
 * `lib/supabase/server` el sitemap se generaba con la sesión de quien lo
 * pidiera: un alumno de la lista de una academia veía (y podía dejar cacheadas)
 * las ofertas PRIVADAS, y un tutor sus borradores. Lo que se le ofrece a
 * Google es lo que ve un anónimo, ni más ni menos. Es la clave pública
 * (`NEXT_PUBLIC_*`), no `service_role`: sigue sujeto a la RLS.
 */
function clienteAnonimo() {
  return createClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } },
  );
}

/**
 * Lo que se le ofrece a Google. Las fijas salen de `lib/seo.ts`; las de ficha
 * —tutores, mentorías, categorías y academias— de la base, porque son las que
 * cambian solas cada vez que un tutor se aprueba o publica.
 *
 * Los filtros (`approved`, `active`) son los MISMOS que pinta el catálogo
 * (`lib/catalog/queries.ts`): anunciar una ficha que luego devuelve 404 es la
 * forma más barata de que Search Console se llene de errores.
 *
 * ⚠️ Se mira el `error` de cada consulta, no solo el `data`: un `const { data }`
 * a secas convierte un fallo en una lista vacía —un sitemap con 12 URL en vez
 * de 200, sin que nada se ponga rojo— que es la mentira creíble de la regla de
 * oro 10. Aquí no se aborta: media lista es mejor que ninguna, pero queda
 * escrita en los logs.
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = siteUrl();
  const supabase = clienteAnonimo();

  const [tutores, productos, categorias, academias] = await Promise.all([
    supabase
      // La tabla y no `tutors_public`: el slug no está en la vista, y anon
      // tiene `select` de tabla sobre `tutor_profiles`.
      .from("tutor_profiles")
      // L4 · D-8 · el tutor de una academia suspendida o en borrador da 404:
      // no se anuncia. FK NOMBRADA (regla 10); a un anónimo la RLS de
      // `academies` solo le deja ver las activas, así que el embed nulo con
      // `academy_id` puesto es exactamente ese caso.
      .select("profile_id, slug, academy_id, academia:academies!tutor_profiles_academy_id_fkey(status)")
      .eq("approval_status", "approved"),
    // RG-01 (24-oct) · la plantilla grupal es la ficha que se indexa, como una
    // 1:1; las clases que nacen de ella (`group_template_id`) no tienen ficha propia.
    supabase
      .from("products")
      .select("id, slug, updated_at")
      .eq("status", "active")
      // L4 · §6: explícito aunque el cliente sea anónimo y la RLS ya lo tape.
      .eq("visibility", "public")
      .is("group_template_id", null),
    supabase.from("categories").select("slug").eq("is_active", true),
    supabase.from("academies_public").select("slug"),
  ]);

  for (const [nombre, r] of [
    ["tutor_profiles", tutores],
    ["products", productos],
    ["categories", categorias],
    ["academies_public", academias],
  ] as const) {
    if (r.error) console.error("[sitemap]", nombre, r.error.code, r.error.message);
  }

  const ahora = new Date();
  const url = (ruta: string, lastModified: Date = ahora) => ({
    url: `${base}${ruta}`,
    lastModified,
  });

  return [
    ...RUTAS_FIJAS.map((r) => url(r)),
    ...(tutores.data ?? [])
      .filter((t) => t.academy_id == null || t.academia?.status === "active")
      .map((t) => url(tutorPath({ id: t.profile_id, slug: t.slug }))),
    ...(productos.data ?? []).map((p) =>
      url(productPath(p), p.updated_at ? new Date(p.updated_at) : ahora),
    ),
    ...(categorias.data ?? [])
      .filter((c) => c.slug)
      .map((c) => url(`/categorias/${c.slug}`)),
    ...(academias.data ?? [])
      .filter((a) => a.slug)
      .map((a) => url(`/academias/${a.slug}`)),
  ];
}
