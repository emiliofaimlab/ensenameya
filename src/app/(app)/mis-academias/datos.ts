import "server-only";

import { cache } from "react";

import { getSessionContext } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";
import type {
  CategoryTag,
  ProductCardData,
  ProductTutor,
} from "@/lib/catalog/queries";
import type { Database } from "@/lib/database.types";

/**
 * L4 · A4 · lo que el ALUMNO de una academia lee de ella: en qué academias
 * está y sus ofertas PRIVADAS (RA-07). Lo usan `/mis-academias`, el bloque de
 * `/app`, el menú y la sección «Solo para alumnos de la academia» de
 * `/academias/<slug>`.
 *
 * TODO POR RLS, con el cliente de servidor (ANON + sesión), nunca con
 * `service_role`:
 *   · `academy_members_select_propio` deja leer SOLO las filas propias;
 *   · `academies_select_active` solo deja ver las ACTIVAS, así que el embed de
 *     una academia suspendida o en borrador llega `null` y se descarta aquí
 *     (RA-20: desaparece también para su lista);
 *   · `products_select_academia` (20261209190000) deja a la lista activa leer
 *     las ofertas ACTIVAS de tutor aprobado y academia activa, privadas
 *     incluidas. El `.eq("visibility", "private")` de abajo NO es seguridad:
 *     es lo que separa esta sección de la pública, que pinta el catálogo.
 *
 * Regla 10: las FK van NOMBRADAS (`academy_members`, `products` y `bookings`
 * unen con `academies`) y cada lectura devuelve su `error`: una lista que
 * alimenta una pantalla no puede convertir un fallo en «no tienes academias».
 */

export type MiAcademia = {
  id: string;
  slug: string;
  name: string;
  tagline: string | null;
  logoPath: string | null;
  brandColor: string | null;
  policiesUrl: string | null;
  /** Cuándo entró a la lista (`accepted_at`, o `invited_at` si falta). */
  desde: string | null;
};

/** Oferta privada para la tarjeta: la de siempre + a qué academia pertenece. */
export type OfertaPrivada = ProductCardData & {
  academyId: string;
};

type Fallo = { message: string } | null;

/**
 * Las academias en las que quien mira está ACTIVO como alumno. Memoizada por
 * petición: la piden el menú y la pantalla en el mismo render.
 */
export const misAcademias = cache(
  async (): Promise<{ academias: MiAcademia[]; error: Fallo }> => {
    // `getSessionContext()` y no `auth.getUser()`: ya está memoizada y la
    // pidió el layout (CLAUDE.md § Rendimiento).
    const { user } = await getSessionContext();
    if (!user) return { academias: [], error: null };
    const uid = user.id;
    const supabase = await createClient();

    const { data, error } = await supabase
      .from("academy_members")
      .select(
        "accepted_at, invited_at, academia:academies!academy_members_academy_id_fkey(id, slug, name, tagline, logo_path, brand_color, policies_url, status)",
      )
      // La política ya filtra por `profile_id = auth.uid()`; el `eq` es para
      // que el planner use `academy_members_profile_idx` y no por seguridad.
      .eq("profile_id", uid)
      .eq("role", "student")
      .eq("status", "active");

    if (error) {
      console.error("[misAcademias]", error.code, error.message);
      return { academias: [], error };
    }

    const academias = (data ?? [])
      .filter((m) => m.academia && m.academia.status === "active")
      .map((m) => ({
        id: m.academia!.id,
        slug: m.academia!.slug,
        name: m.academia!.name,
        tagline: m.academia!.tagline,
        logoPath: m.academia!.logo_path,
        brandColor: m.academia!.brand_color,
        policiesUrl: m.academia!.policies_url,
        desde: m.accepted_at ?? m.invited_at,
      }))
      .sort((a, b) => a.name.localeCompare(b.name, "es"));

    return { academias, error: null };
  },
);

/**
 * ¿Tiene alguna? Para la entrada «Mis academias» del menú y el bloque de
 * `/app`. Un fallo cuenta como «no»: un enlace de menú no tumba la pantalla.
 */
export async function tengoAcademiasDeAlumno(): Promise<boolean> {
  const { academias } = await misAcademias();
  return academias.length > 0;
}

const PRIVADA_SELECT =
  "id, tutor_id, academy_id, title, outcome, pricing_model, price_amount, currency, session_duration_min, package_num_sessions, image_path, auto_accept_bookings, level, language, product_categories(categories(slug, name, icon)), academia:academies!products_academy_id_fkey(name, slug)" as const;

type PricingModel = Database["public"]["Enums"]["pricing_model"];

/**
 * Las ofertas PRIVADAS vivas y RESERVABLES de esas academias, con su tutor. Sin academias no
 * hay viaje. Devuelve `[]` a quien no está en la lista: la RLS no le deja
 * leer ni una.
 *
 * `tutores` es opcional: la página de la academia ya los tiene cargados
 * (`getAcademyDetail`) y así se ahorra un peldaño; `/mis-academias` no los
 * tiene y los pide aquí.
 */
export async function ofertasPrivadas(
  academyIds: string[],
  tutores?: Map<string, ProductTutor>,
): Promise<{ ofertas: OfertaPrivada[]; error: Fallo }> {
  if (academyIds.length === 0) return { ofertas: [], error: null };
  const supabase = await createClient();

  const { data, error } = await supabase
    .from("products")
    .select(PRIVADA_SELECT)
    .in("academy_id", academyIds)
    .eq("visibility", "private")
    .eq("status", "active")
    // RG-01 · las clases nacidas de una grupal no son oferta.
    .is("group_template_id", null)
    // RA-24 · las que asigna la academia no se ofrecen al alumno: no puede
    // reservarlas, y quien tiene el horario lo ve en «Mis reservas».
    .eq("assignment_mode", "booking")
    .order("price_amount", { ascending: true });

  if (error) {
    console.error("[ofertasPrivadas]", error.code, error.message);
    return { ofertas: [], error };
  }
  const filas = data ?? [];

  let porTutor = tutores;
  if (!porTutor) {
    porTutor = new Map();
    const ids = [...new Set(filas.map((f) => f.tutor_id))];
    if (ids.length > 0) {
      const { data: tps, error: errorTutores } = await supabase
        .from("tutor_profiles")
        .select("profile_id, display_name, avatar_path, headline, rating_avg, rating_count")
        .in("profile_id", ids);
      // Sin tutores la tarjeta se pinta igual (sin nombre): no es motivo para
      // esconder la oferta, pero sí para dejarlo registrado.
      if (errorTutores) {
        console.error("[ofertasPrivadas:tutores]", errorTutores.code, errorTutores.message);
      }
      for (const t of tps ?? []) {
        porTutor.set(t.profile_id, {
          id: t.profile_id,
          displayName: t.display_name,
          avatarPath: t.avatar_path,
          headline: t.headline,
          ratingAvg: t.rating_avg,
          ratingCount: t.rating_count,
        });
      }
    }
  }

  const ofertas: OfertaPrivada[] = filas
    .filter((f) => f.academy_id)
    .map((f) => ({
      id: f.id,
      title: f.title,
      outcome: f.outcome,
      pricingModel: f.pricing_model as PricingModel,
      priceAmount: f.price_amount,
      currency: f.currency,
      sessionDurationMin: f.session_duration_min,
      packageNumSessions: f.package_num_sessions,
      imagePath: f.image_path,
      level: f.level ?? null,
      language: f.language ?? null,
      autoAccept: f.auto_accept_bookings,
      categories: (f.product_categories ?? [])
        .map((pc) => pc.categories as CategoryTag | null)
        .filter((c): c is CategoryTag => c != null),
      academia: f.academia ? { name: f.academia.name, slug: f.academia.slug } : null,
      tutor: porTutor.get(f.tutor_id) ?? null,
      academyId: f.academy_id!,
    }));

  return { ofertas, error: null };
}

/**
 * Reunión 11-dic · las privadas reservables de TODAS las academias de quien
 * mira, para el buscador, el listado de mentorías y la ficha del tutor. Sin
 * sesión o sin academias no hay viaje. Un fallo devuelve `[]`: es una sección
 * de más sobre una lista pública, no la lista (ya lo registra `ofertasPrivadas`).
 */
export async function privadasDelVisitante(): Promise<OfertaPrivada[]> {
  const { academias } = await misAcademias();
  if (academias.length === 0) return [];
  const { ofertas } = await ofertasPrivadas(academias.map((a) => a.id));
  return ofertas;
}
