import "server-only";

import { cache } from "react";

import { createClient } from "@/lib/supabase/server";
import { getFormatoHora, getViewerTimezone } from "@/lib/auth/server";
import { formatSessionTime } from "@/lib/booking";
import type { Database } from "@/lib/database.types";
import { parseFaqs, type Faq } from "@/lib/tutor-faqs";
import { parseRequirements } from "@/lib/product-requirements";
import { stripAccents } from "./format";

/**
 * Consultas del catálogo público (EP-03). Todo pasa por el cliente ANON + RLS:
 * solo devuelve tutores `approved` y productos `active` de tutores aprobados
 * (Doc 3 / RN-24). Los `.eq('approval_status','approved')` / `.eq('status','active')`
 * son explícitos para leer la intención, aunque RLS ya lo garantice.
 */

type PricingModel = Database["public"]["Enums"]["pricing_model"];
/** DD-03 · el nivel de la mentoría reusa el enum del nivel del tutor. */
export type TeachingLevel = Database["public"]["Enums"]["teaching_level"];

export type CategoryTag = {
  slug: string;
  name: string;
  /** Clave del icono en la paleta del frontend; nulo = genérico. */
  icon?: string | null;
};

export type TutorCardData = {
  id: string;
  /** Nivel que enseña (IV-02). Es del TUTOR, no por materia. */
  teachingLevel?: string | null;
  /** Nombre público que el tutor decide mostrar (DD-01); null = sin publicar. */
  displayName: string | null;
  /** Ruta en el bucket público `avatars` (DD-01). */
  avatarPath: string | null;
  headline: string | null;
  bio: string | null;
  ratingAvg: number | null;
  ratingCount: number;
  /**
   * §5.2 · el «Marzo 2026 / tutor desde» de las estadísticas del perfil, de
   * `tutor_profiles.approved_at`. Lo baja **solo** `getTutorDetail`: los
   * listados no pintan esa estadística y sus `select` se quedan mínimos a
   * propósito (el porqué, en el aviso del `select` de tutor de
   * `getProductDetail`). `null` = o no se consultó, o el tutor no tiene fecha;
   * en los dos casos la estadística no se pinta, que es lo mismo que hacer.
   */
  approvedAt: string | null;
  /** `/tutores/<slug>`; solo lo baja `getTutorDetail`. Ver `tutorPath`. */
  slug?: string | null;
  /** EY-231 · `tutor_profiles.badges`; sin consultar = la de siempre. Ver `TutorBadges`. */
  badges?: string[] | null;
};

export type ProductTutor = {
  id: string;
  displayName: string | null;
  avatarPath: string | null;
  headline: string | null;
  ratingAvg: number | null;
  ratingCount: number;
  /** EY-231 · solo lo baja `getProductDetail`. */
  badges?: string[] | null;
};

export type ProductCardData = {
  id: string;
  title: string;
  outcome: string | null;
  pricingModel: PricingModel;
  priceAmount: number;
  currency: string;
  sessionDurationMin: number | null;
  packageNumSessions: number | null;
  /** Ruta en el bucket público `product-images` (DD-02). */
  imagePath: string | null;
  categories: CategoryTag[];
  /** DD-03 — de la mentoría; `null` en las que se publicaron antes del campo. */
  level: string | null;
  language: string | null;
  /**
   * G-03 · la confirmación es POR MENTORÍA (`products.auto_accept_bookings`,
   * migración `20260817180000`), nunca del perfil del tutor.
   *
   * No es opcional a propósito: el distintivo de la tarjeta solo tiene dos
   * caras, y una tarjeta que no supiera el dato caería en la conservadora
   * («El tutor confirma en 24 h») sobre una mentoría que sí confirma al
   * instante. Prometer de menos en la pantalla donde se comparan mentorías es
   * tan falso como prometer de más, así que el tipo obliga a traerlo.
   */
  autoAccept: boolean;
  /** Solo lo rellena el listado de P05; `null` donde no se consultó. */
  tutor?: ProductTutor | null;
  /**
   * G2 · solo en una clase grupal YA NACIDA (con fechas); lo pone
   * `conGrupales`. En la PLANTILLA (lo que lista el catálogo) es `null`: no
   * tiene fechas propias, la hora la elige el alumno (RG-01, 24-oct).
   */
  grupal?: GrupalInfo | null;
  /**
   * L4 · RA-06 · la academia de la mentoría, para «{Academia} · con {tutor}».
   * `null` en las independientes. Sale del embed con la FK NOMBRADA
   * `academies!products_academy_id_fkey` (regla 10: `bookings` también une
   * `products` con `academies`). La RLS de `academies` solo deja ver las
   * ACTIVAS, así que una academia suspendida también llega como `null`.
   */
  academia: AcademiaMarca | null;
};

/** L4 · lo que una tarjeta o una ficha enseñan de la academia. */
export type AcademiaMarca = { name: string; slug: string };

/** `products.visibility` llega como `text`: se estrecha cerrando hacia privada. */
export type Visibilidad = "public" | "private";
const comoVisibilidad = (v: string | null | undefined): Visibilidad =>
  v === "public" ? "public" : "private";

/**
 * L4 · embed de la academia en cualquier `select` de `products`. FK NOMBRADA
 * (regla 10); va en una const para que todas las tarjetas lo pidan igual.
 */
const ACADEMIA_EMBED = "academia:academies!products_academy_id_fkey(name, slug)" as const;

/**
 * G2 · lo que el catálogo enseña de una clase grupal, de `group_classes_public`
 * (solo fechas `scheduled`). `abierta` = no ha empezado su primera fecha no
 * cancelada (`products.inscripcion_cierra_at`): es el mismo corte con el que
 * `create_booking_line` cierra la inscripción.
 */
export type GrupalInfo = {
  fechas: { startAt: string; endAt: string }[];
  /** «mar, 21 oct, 18:00» en la zona y el formato de quien mira. */
  primeraFecha: string | null;
  cuposLibres: number;
  capacity: number;
  abierta: boolean;
  /** RG-17 · se puede regalar un cupo: quedan cupos y faltan más de 24 h. */
  regalable: boolean;
  /** A12 · `products.min_seats`; null = sin mínimo. */
  minSeats: number | null;
  /** P8 · la primera fecha empieza en menos de 24 h (la baja sería al 50 %). */
  menosDe24h: boolean;
  /** M4 · cupos retenidos por un pago en curso (`pending_payment`), sin decir de quién. */
  cuposApartados: number;
};

export type ProductDetail = ProductCardData & {
  /** `/mentorias/<slug>`; ver `productPath`. */
  slug: string | null;
  /**
   * RG-01 (24-oct) · en una clase grupal NACIDA, la plantilla de la que nació
   * (`products.group_template_id`). `null` en todo lo demás, plantillas
   * incluidas. Las fichas y el selector pintan la plantilla; el checkout cobra
   * la nacida.
   */
  groupTemplateId: string | null;
  /**
   * L4 · `products.academy_id`. No es lo mismo que `academia`: con la academia
   * suspendida el embed llega `null` (RLS) y esto no. La ficha esconde
   * «Regalar» y los créditos con esto (RA-13), no con la marca.
   */
  academyId: string | null;
  /**
   * L4 · RA-07. La ficha NO filtra por visibilidad: el alumno de la lista
   * tiene que poder abrir y reservar la privada. Quien pinta decide.
   */
  visibility: Visibilidad;
  /** RG-03/04 · cupo máximo y mínimo; solo en grupales (plantilla o nacida). */
  capacity: number | null;
  minSeats: number | null;
  description: string | null;
  tutor: ProductTutor & {
    bio: string | null;
    /**
     * EY-194 · FAQ del TUTOR, las mismas en todas sus mentorías. Llegan
     * separadas de las de la mentoría a propósito: la ficha las pinta en orden
     * (primero las de esta mentoría) y ese orden se pierde si se fusionan aquí.
     *
     * ⚠️ Desde el 28-ago llega SIEMPRE vacía: la sección de FAQ de perfil está
     * oculta y la columna ya no se consulta. El campo se conserva para no tener
     * que rehacer el tipo al reactivarla.
     */
    faqs: Faq[];
  };
  /** FAQ propias de la mentoría (R24-17); vacío = se muestran las genéricas. */
  faqs: Faq[];
  /**
   * Requerimientos de sesión: lo que el alumno tiene que tener listo ANTES de
   * la clase (`20260828143000`). Vacío = el tutor no puso ninguno y la ficha
   * NO pinta la sección — aquí no hay lista genérica de plataforma a la que
   * caer, como sí la hay con las FAQ: inventarle requisitos a una mentoría
   * sería anunciar condiciones que su tutor no ha puesto.
   */
  requirements: string[];
};

const PAGE_SIZE = 12;

function toCategoryTags(
  pc: { categories: CategoryTag | null }[] | null | undefined,
): CategoryTag[] {
  return (pc ?? [])
    .map((row) => row.categories)
    .filter((c): c is CategoryTag => c != null);
}

/** Fila de producto con el embed de categorías → tarjeta. Compartido por las
 *  consultas de listado/búsqueda; donde el mismo `select` se usa dos veces vive
 *  en una const (`TUTOR_PRODUCT_SELECT`, `PRODUCT_CARD_SELECT`): una const de
 *  string conserva el tipo literal que Supabase necesita para inferir la fila. */
function mapProductCard(r: {
  id: string;
  title: string;
  outcome: string | null;
  pricing_model: PricingModel;
  price_amount: number;
  currency: string;
  session_duration_min: number | null;
  package_num_sessions: number | null;
  image_path: string | null;
  // Obligatorio y no `?` como `level`/`language`: así el `select` que se olvide
  // de bajarlo no compila, en vez de pintar el distintivo equivocado (G-03).
  auto_accept_bookings: boolean;
  level?: string | null;
  language?: string | null;
  product_categories: { categories: CategoryTag | null }[] | null;
  // L4 · obligatorio por lo mismo que `auto_accept_bookings`: un `select` que
  // olvide `ACADEMIA_EMBED` no compila, en vez de pintar una oferta de academia
  // como independiente.
  academia: AcademiaMarca | null;
}): ProductCardData {
  return {
    id: r.id,
    title: r.title,
    outcome: r.outcome,
    pricingModel: r.pricing_model,
    priceAmount: r.price_amount,
    currency: r.currency,
    sessionDurationMin: r.session_duration_min,
    packageNumSessions: r.package_num_sessions,
    imagePath: r.image_path,
    level: r.level ?? null,
    language: r.language ?? null,
    autoAccept: r.auto_accept_bookings,
    categories: toCategoryTags(r.product_categories),
    academia: r.academia ? { name: r.academia.name, slug: r.academia.slug } : null,
  };
}

/** Añade a cada producto su tutor (nombre público, foto y rating). `products`
 *  apunta a `profiles`, no a `tutor_profiles`, así que PostgREST no lo embebe:
 *  va en una segunda consulta. Lo usan el listado (P05) y la búsqueda (P09). */
async function withTutors<T extends ProductCardData & { tutorId: string }>(
  rows: T[],
): Promise<ProductCardData[]> {
  if (rows.length === 0) return [];
  const supabase = await createClient();
  const { data } = await supabase
    .from("tutor_profiles")
    .select("profile_id, display_name, avatar_path, headline, rating_avg, rating_count")
    .in("profile_id", [...new Set(rows.map((r) => r.tutorId))]);

  const tutors = new Map<string, ProductTutor>();
  for (const t of data ?? []) {
    tutors.set(t.profile_id, {
      id: t.profile_id,
      displayName: t.display_name,
      avatarPath: t.avatar_path,
      headline: t.headline,
      ratingAvg: t.rating_avg,
      ratingCount: t.rating_count,
    });
  }
  return rows.map(({ tutorId, ...p }) => ({
    ...p,
    tutor: tutors.get(tutorId) ?? null,
  }));
}


/**
 * G2 · cuelga `grupal` de cada producto grupal (una consulta para toda la
 * página) y, con `soloAbiertas`, quita las clases cuya inscripción ya cerró:
 * un listado no debe ofrecer lo que no se puede comprar.
 *
 * M9 · el corte de verdad va ya EN LA CONSULTA de los listados paginados
 * (`soloInscribibles`): este filtro queda de red para los que no paginan.
 */
/**
 * M9 · filtro PostgREST de los listados, en la consulta y no después, para que
 * el `count` y las páginas cuadren (el catálogo decía «3 mentorías» y pintaba 2).
 *
 * RG-01 (24-oct) · desde que la hora de una grupal la fija el primer alumno, el
 * catálogo lista la PLANTILLA (siempre inscribible, como una 1:1) y NUNCA las
 * clases que nacieron de ella (`group_template_id` no nulo): esas se ofrecen
 * dentro del selector de horario de su plantilla. Va en un `.or()` de una sola
 * rama para no tocar las llamadas.
 */
export function soloInscribibles(): string {
  return "group_template_id.is.null";
}

export async function conGrupales<T extends ProductCardData>(
  rows: T[],
  { soloAbiertas = true }: { soloAbiertas?: boolean } = {},
): Promise<T[]> {
  const ids = rows.filter((r) => r.pricingModel === "group").map((r) => r.id);
  if (ids.length === 0) return rows;
  const supabase = await createClient();
  const [{ data }, tz, formato] = await Promise.all([
    supabase
      .from("group_classes_public")
      .select("product_id, start_at, end_at, cupos_libres, capacity, inscripcion_cierra_at, min_seats, cupos_apartados")
      .in("product_id", ids)
      .order("start_at"),
    getViewerTimezone(),
    getFormatoHora(),
  ]);
  const ahora = Date.now();
  const porProducto = new Map<string, GrupalInfo>();
  for (const g of data ?? []) {
    if (!g.product_id || !g.start_at || !g.end_at) continue;
    // B2/M25 · el corte es la primera fecha NO cancelada (`cierre_de_inscripcion`),
    // no la primera pendiente: en un ciclo ya empezado la que sigue no reabre nada.
    const cierre = g.inscripcion_cierra_at ? Date.parse(g.inscripcion_cierra_at) : 0;
    const info = porProducto.get(g.product_id) ?? {
      fechas: [],
      primeraFecha: formatSessionTime(g.start_at, tz, formato),
      cuposLibres: g.cupos_libres ?? 0,
      capacity: g.capacity ?? 0,
      abierta: cierre > ahora,
      regalable: (g.cupos_libres ?? 0) > 0 && cierre - ahora > 24 * 3_600_000,
      minSeats: g.min_seats ?? null,
      menosDe24h: cierre - ahora < 24 * 3_600_000,
      cuposApartados: g.cupos_apartados ?? 0,
    };
    info.fechas.push({ startAt: g.start_at, endAt: g.end_at });
    porProducto.set(g.product_id, info);
  }
  // RG-01 (24-oct) · una grupal SIN fechas es una plantilla: siempre se
  // ofrece (el alumno elige la hora). Solo una clase nacida cerrada sale fuera.
  return rows
    .map((r) =>
      r.pricingModel === "group" ? { ...r, grupal: porProducto.get(r.id) ?? null } : r,
    )
    .filter((r) => !soloAbiertas || r.pricingModel !== "group" || !r.grupal || r.grupal.abierta);
}

/**
 * RG-01 (24-oct) · una clase grupal que ya nació de una plantilla y todavía
 * admite gente: lo que el selector pinta DESTACADO y PRIMERO («Jue 18:00 · 3
 * inscritos · quedan 5 cupos»). Elegirla es sumarse: su checkout, sin elegir
 * nada más.
 */
export type ClaseAbierta = {
  /** El producto NACIDO: es el que se paga. */
  productId: string;
  fechas: { startAt: string; endAt: string }[];
  capacity: number;
  cuposLibres: number;
  /** Pagados (confirmed | in_progress): «3 inscritos». */
  inscritos: number;
  /** M4 · pagos en curso, sin decir de quién. */
  cuposApartados: number;
  minSeats: number | null;
};

/**
 * Las clases nacidas de `templateId` que siguen abiertas, la más cercana
 * primero. Una LLENA no se ofrece (encargo del 24-oct), salvo que lo esté solo
 * por pagos en curso: esa se enseña sin botón, porque en minutos puede volver.
 *
 * ⚠️ Mira el `error`: esta lista alimenta lo primero que ve el alumno, y una
 * lectura caída pintada como «no hay clases» lo mandaría a abrir otra a la
 * misma hora (regla de oro 10).
 */
export async function listClasesAbiertas(templateId: string): Promise<ClaseAbierta[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("group_classes_public")
    .select("product_id, start_at, end_at, capacity, cupos_libres, inscritos_pagados, cupos_apartados, min_seats, inscripcion_cierra_at")
    .eq("group_template_id", templateId)
    .order("start_at");
  if (error) throw error;
  const ahora = Date.now();
  const porClase = new Map<string, ClaseAbierta>();
  const cierre = new Map<string, number>();
  for (const g of data ?? []) {
    if (!g.product_id || !g.start_at || !g.end_at) continue;
    if (!cierre.has(g.product_id)) {
      cierre.set(g.product_id, g.inscripcion_cierra_at ? Date.parse(g.inscripcion_cierra_at) : 0);
    }
    const c = porClase.get(g.product_id) ?? {
      productId: g.product_id,
      fechas: [],
      capacity: g.capacity ?? 0,
      cuposLibres: g.cupos_libres ?? 0,
      inscritos: g.inscritos_pagados ?? 0,
      cuposApartados: g.cupos_apartados ?? 0,
      minSeats: g.min_seats ?? null,
    };
    c.fechas.push({ startAt: g.start_at, endAt: g.end_at });
    porClase.set(g.product_id, c);
  }
  return [...porClase.values()]
    // B2 · el corte es la primera fecha no cancelada: un ciclo empezado ya no admite a nadie.
    .filter((c) => (cierre.get(c.productId) ?? 0) > ahora)
    .filter((c) => c.cuposLibres > 0 || c.cuposApartados > 0);
}

/** Categorías activas (para filtros); RLS ya limita a `is_active`. */
export async function listActiveCategories(): Promise<CategoryTag[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("categories")
    .select("slug, name, icon")
    // `is_active` explícito y no sólo por RLS: la política pública filtra por
    // él, pero `categories_select_admin` deja al admin verlas TODAS — así que
    // un admin navegando el catálogo público veía también las desactivadas,
    // y el resto del mundo no. Lo que se enseña no puede depender de quién mira.
    .eq("is_active", true)
    .order("sort_order");
  return data ?? [];
}

export type FeaturedTutor = TutorCardData & {
  /** Precio más bajo entre sus productos activos (unidades menores). */
  priceFromMinor: number | null;
  currency: string | null;
  /** Categorías de sus productos activos (P04 muestra un par en la tarjeta). */
  categories: CategoryTag[];
};

type TutorRow = {
  profile_id: string;
  display_name: string | null;
  avatar_path: string | null;
  headline: string | null;
  bio: string | null;
  rating_avg: number | null;
  rating_count: number;
  badges?: string[] | null;
};

/**
 * Añade a cada tutor su precio de entrada y las categorías de sus productos
 * activos. Una sola consulta extra para las dos cosas (P01 y P04 las piden).
 */
async function withProductFacts(rows: TutorRow[]): Promise<FeaturedTutor[]> {
  if (rows.length === 0) return [];
  const supabase = await createClient();
  const { data } = await supabase
    .from("products")
    .select(
      "tutor_id, price_amount, currency, product_categories(categories(slug, name))",
    )
    .eq("status", "active")
    // L4 · §6: la RLS deja a la lista ver las privadas de su academia; el
    // «desde $X» de una tarjeta pública no puede salir de una de ellas. Las
    // clases nacidas de una grupal tampoco son oferta (RG-01).
    .eq("visibility", "public")
    .is("group_template_id", null)
    .in(
      "tutor_id",
      rows.map((r) => r.profile_id),
    );

  const cheapest = new Map<string, { amount: number; currency: string }>();
  const cats = new Map<string, Map<string, string>>();
  for (const p of data ?? []) {
    const current = cheapest.get(p.tutor_id);
    if (!current || p.price_amount < current.amount) {
      cheapest.set(p.tutor_id, { amount: p.price_amount, currency: p.currency });
    }
    const bucket = cats.get(p.tutor_id) ?? new Map<string, string>();
    for (const tag of toCategoryTags(p.product_categories)) {
      bucket.set(tag.slug, tag.name);
    }
    cats.set(p.tutor_id, bucket);
  }

  return rows.map((r) => ({
    id: r.profile_id,
    displayName: r.display_name,
    avatarPath: r.avatar_path,
    headline: r.headline,
    bio: r.bio,
    ratingAvg: r.rating_avg,
    ratingCount: r.rating_count,
    badges: r.badges,
    // Ninguna tarjeta de listado pinta «tutor desde», así que sus `select` no
    // bajan `approved_at`: aquí `null` significa «no consultado» (§5.2).
    approvedAt: null,
    priceFromMinor: cheapest.get(r.profile_id)?.amount ?? null,
    currency: cheapest.get(r.profile_id)?.currency ?? null,
    categories: [...(cats.get(r.profile_id) ?? new Map())].map(
      ([slug, name]) => ({ slug, name }),
    ),
  }));
}

/** Filtro de disponibilidad de P04. Las reglas son semanales (weekday + rango),
 *  así que "esta semana" = tiene cualquier regla activa. */
export type AvailabilityFilter = "today" | "week" | "weekend";
/** Orden de P04. El precio no entra: sale de los productos, no de la fila del
 *  tutor, y ordenar por él rompería la paginación (pide DD-04 / `EY-114`). */
export type TutorSort = "rating" | "reviews";

/**
 * DD-04 · "Inversión por clase" de P04: **rango continuo**, no tramos fijos
 * (decisión de Jose en EY-114). Los extremos que ofrece el deslizador salen de
 * los datos, no de una constante — ver `tutorPriceBounds`.
 *
 * Filtra por el **precio de entrada**, que es el mismo "Desde $18" que enseña
 * la tarjeta: la mentoría activa más barata del tutor. Lo calcula la vista
 * `tutors_public` en Postgres, así que aquí es un `gte`/`lte` normal y el
 * rango, la paginación y el `count` los resuelve el motor.
 *
 * Los tutores sin producto activo tienen `price_from` nulo y quedan fuera en
 * cuanto se toca el filtro: no tienen precio de entrada que comparar.
 */
export async function tutorPriceBounds(): Promise<{ min: number; max: number } | null> {
  const supabase = await createClient();
  // Dos consultas de UNA fila (order + limit 1); PostgREST no agrega sin RPC y
  // montar una función para esto sería más pieza que problema.
  const [{ data: barato }, { data: caro }] = await Promise.all([
    supabase
      .from("tutors_public")
      .select("price_from")
      .not("price_from", "is", null)
      .order("price_from", { ascending: true })
      .limit(1)
      .maybeSingle(),
    supabase
      .from("tutors_public")
      .select("price_from")
      .not("price_from", "is", null)
      .order("price_from", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);

  if (barato?.price_from == null || caro?.price_from == null) return null;
  return { min: barato.price_from, max: caro.price_from };
}

/** US-301 — tutores aprobados, filtrables por categoría y rating, paginados. */
export async function listApprovedTutors(opts: {
  categorySlug?: string;
  minRating?: number;
  availability?: AvailabilityFilter;
  /** DD-04 · extremos del rango en unidades menores (inclusivos). */
  minPrice?: number;
  maxPrice?: number;
  /** DD-03 · "Idioma del tutor" (386:1006): el de las clases que publica. */
  language?: string;
  sort?: TutorSort;
  page: number;
}): Promise<{ tutors: FeaturedTutor[]; hasMore: boolean; total: number }> {
  const supabase = await createClient();
  const from = (opts.page - 1) * PAGE_SIZE;

  // Filtro por categoría: ids de tutores con ≥1 producto activo en esa categoría.
  let tutorIds: string[] | null = null;
  if (opts.categorySlug) {
    const { data } = await supabase
      .from("products")
      .select("tutor_id, product_categories!inner(categories!inner(slug))")
      .eq("status", "active")
      .eq("visibility", "public") // L4 · §6
      .eq("product_categories.categories.slug", opts.categorySlug);
    tutorIds = [...new Set((data ?? []).map((r) => r.tutor_id))];
    if (tutorIds.length === 0) return { tutors: [], hasMore: false, total: 0 };
  }

  // Disponibilidad: se mira la REGLA semanal, no los huecos libres reales.
  // ponytail: no descuenta excepciones ni sesiones ya reservadas — para un
  // filtro de listado basta; el hueco de verdad se comprueba al reservar.
  if (opts.availability) {
    let rules = supabase
      .from("availability_rules")
      .select("tutor_id")
      .eq("is_active", true);
    if (opts.availability === "today") {
      rules = rules.eq("weekday", new Date().getUTCDay());
    } else if (opts.availability === "weekend") {
      rules = rules.in("weekday", [0, 6]);
    }
    const { data } = await rules;
    const withSlots = [...new Set((data ?? []).map((r) => r.tutor_id))];
    tutorIds = tutorIds
      ? tutorIds.filter((id) => withSlots.includes(id))
      : withSlots;
    if (tutorIds.length === 0) return { tutors: [], hasMore: false, total: 0 };
  }

  // DD-03 · "Idioma del tutor" del Figma. No hay columna de idioma en el
  // tutor: se deriva de las clases que publica, que es lo que el alumno
  // pregunta de verdad ("¿da clases en inglés?").
  if (opts.language) {
    const { data } = await supabase
      .from("products")
      .select("tutor_id")
      .eq("status", "active")
      .eq("visibility", "public") // L4 · §6
      .eq("language", opts.language);
    const speak = [...new Set((data ?? []).map((r) => r.tutor_id))];
    tutorIds = tutorIds ? tutorIds.filter((id) => speak.includes(id)) : speak;
    if (tutorIds.length === 0) return { tutors: [], hasMore: false, total: 0 };
  }

  // La vista trae el precio de entrada ya resuelto por Postgres (DD-04), así
  // que el filtro de precio es un `gte`/`lte` más: nada que reducir en memoria,
  // y el `count` sigue siendo el del conjunto filtrado.
  // L4 · la vista ya deja fuera a los tutores de academia (`academy_id is
  // null`, `20261209190000`): es la FUENTE del criterio del directorio, y
  // `listFeaturedTutors` y `searchTutors` lo copian sobre `tutor_profiles`.
  let base = supabase
    .from("tutors_public")
    .select("profile_id, display_name, avatar_path, headline, bio, rating_avg, rating_count, badges", {
      count: "exact",
    })
    .eq("approval_status", "approved");
  if (tutorIds) base = base.in("profile_id", tutorIds);
  if (opts.minRating) base = base.gte("rating_avg", opts.minRating);
  // Los extremos son inclusivos: el deslizador enseña el número que el usuario
  // ve, y un tutor que cueste exactamente el tope tiene que entrar.
  if (opts.minPrice != null) base = base.gte("price_from", opts.minPrice);
  if (opts.maxPrice != null) base = base.lte("price_from", opts.maxPrice);

  const orderBy = opts.sort === "reviews" ? "rating_count" : "rating_avg";
  const { data, count } = await base
    .order(orderBy, { ascending: false, nullsFirst: false })
    .range(from, from + PAGE_SIZE); // 1 fila extra = ¿hay más?

  // Postgres no declara NOT NULL en las columnas de una vista, así que los
  // tipos generados las dan todas nullable aunque vengan de columnas que no lo
  // son. Se estrecha aquí, en el borde, en vez de esparcir el `| null` por toda
  // la UI: `profile_id` es la PK de `tutor_profiles` y el `from` de la vista.
  const rows = (data ?? [])
    .filter((r): r is typeof r & { profile_id: string } => r.profile_id !== null)
    .map((r) => ({ ...r, rating_count: r.rating_count ?? 0 }));
  const hasMore = rows.length > PAGE_SIZE;
  return {
    tutors: await withProductFacts(rows.slice(0, PAGE_SIZE)),
    hasMore,
    total: count ?? rows.length,
  };
}

/**
 * P01 — "Tutores destacados": los mejor valorados, con su precio de entrada.
 * Nombre y foto salen de `tutor_profiles.display_name/avatar_path` (DD-01):
 * copias públicas que el tutor publica, no lecturas de `profiles`.
 */
export async function listFeaturedTutors(limit = 4): Promise<FeaturedTutor[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("tutor_profiles")
    .select(
      "profile_id, display_name, avatar_path, headline, bio, rating_avg, rating_count, badges",
    )
    .eq("approval_status", "approved")
    // L4 · el directorio va sin tutores de academia. Mismo criterio que la
    // vista `tutors_public` (`20261209190000`), que es su fuente: si cambia
    // allí, cambia aquí y en `searchTutors`.
    .is("academy_id", null)
    .order("rating_avg", { ascending: false, nullsFirst: false })
    .limit(limit);

  return withProductFacts(data ?? []);
}

/**
 * Mentorías de un tutor tal y como las pintan su ficha (§1) y la ficha de
 * mentoría (§3.6). Sobre lo que necesita la tarjeta baja tres columnas que los
 * `select` de listado **no** traen:
 *
 *  · `auto_accept_bookings` — el distintivo de confirmación es por mentoría (G-03);
 *  · `level` y `language` — de ellas salen las estadísticas «2 niveles» y
 *    «Español · Inglés» del perfil (§5.2) y los chips de «Lo que enseño», que
 *    ya no repiten el nivel del tutor.
 */
const TUTOR_PRODUCT_SELECT =
  `id, title, outcome, pricing_model, price_amount, currency, session_duration_min, package_num_sessions, image_path, auto_accept_bookings, level, language, product_categories(categories(slug, name, icon)), ${ACADEMIA_EMBED}` as const;

/**
 * US-304 (P07) — perfil público del tutor + sus clases activas.
 *
 * Dos datos de la tira de estadísticas (§1) NO se bajan aquí, y no por olvido:
 *
 * TODO(DP-31.1) · «148 / sesiones impartidas». Hoy no hay de dónde sacarlo con
 *   el cliente anónimo: `sessions` no es legible desde el catálogo público, así
 *   que el recuento tendría que ser columna nueva de la vista `tutors_public` o
 *   una RPC pública. Las dos cosas son migración y la decisión sigue abierta —
 *   mientras tanto la tira se pinta con tres estadísticas, no con un cero.
 *
 * TODO(DP-31.4) · insignia «Tutor verificado». Sale de `approval_status`, que
 *   ya se filtra arriba. Si se decide condicionarla a
 *   `identity_verification_status = 'verified'`, esa columna entra en el
 *   `select` de abajo y en `TutorCardData`; hasta entonces no se pide, porque
 *   bajar una columna que nadie lee es justo lo que avisa `getProductDetail`.
 */
/**
 * ⚠️ `cache()` NO es adorno (§5.6, 10-sep). `generateMetadata` y el propio
 * componente de página llaman a esto con el MISMO id dentro de la MISMA
 * petición, así que sin memorizar por request son dos viajes idénticos a
 * Postgres por cada visita a una ficha. Antes de los metadatos la segunda
 * llamada no existía; ahora existe siempre. Es el mismo patrón que
 * `getSessionContext()` en `lib/auth/server.ts`, y por el mismo motivo: se
 * memoriza por PETICIÓN, no entre peticiones, así que no cachea datos de nadie.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * `/tutores/[id]` acepta el slug («nestor-valderrama») y el uuid de siempre,
 * que es lo que siguen enlazando los correos ya enviados y media app. Un uuid
 * no cuesta consulta; un slug, una — y va antes del `Promise.all` de la ficha.
 */
export const tutorIdFrom = cache(async (param: string): Promise<string | null> => {
  if (UUID.test(param)) return param;
  const supabase = await createClient();
  const { data } = await supabase
    .from("tutor_profiles")
    .select("profile_id")
    .eq("slug", param)
    .maybeSingle();
  return data?.profile_id ?? null;
});

/** La URL buena de la ficha: con slug si lo tiene. */
export function tutorPath(t: { id: string; slug?: string | null }): string {
  return `/tutores/${t.slug ?? t.id}`;
}

/** Lo mismo que `tutorIdFrom`, para `/mentorias/[id]` (2-oct). */
export const productIdFrom = cache(async (param: string): Promise<string | null> => {
  if (UUID.test(param)) return param;
  const supabase = await createClient();
  const { data } = await supabase
    .from("products")
    .select("id")
    .eq("slug", param)
    .maybeSingle();
  return data?.id ?? null;
});

export function productPath(p: { id: string; slug?: string | null }): string {
  return `/mentorias/${p.slug ?? p.id}`;
}

/** L4 · RA-07 · motivos que devuelve `acceso_a_la_oferta` (ver su comentario). */
export type MotivoAcceso =
  | "solo_alumnos"
  | "academia_no_disponible"
  | "no_disponible"
  | "la_asigna_la_academia"
  | "sin_acuerdo"
  | "grupal_no_disponible";

export type AccesoALaOferta = {
  /** `null` cuando quien mira NO puede ver la oferta (aviso RA-07). */
  ofertaId: string | null;
  puedeVer: boolean;
  /** `null` = «no lo sé» (grupal independiente: su flujo decide). */
  puedeReservar: boolean | null;
  motivo: MotivoAcceso | null;
  academia: { id: string; name: string; slug: string } | null;
};

/**
 * L4 · RA-07 · para cuando la ficha `/mentorias/[id]` cae a `null` por RLS
 * (privada de academia que quien mira no puede ver). Acepta el SLUG o el uuid,
 * igual que la ruta: `productIdFrom` no resuelve el slug de una privada.
 *
 * `null` = 404: la función no contesta nada para lo que no existe, está pausada
 * o es de una academia suspendida, sin confirmar que exista. Con
 * `{ puedeVer: false, motivo: 'solo_alumnos' }` la página pinta «Esta clase es
 * solo para alumnos de {academia.name}» con enlace a `/academias/<slug>`.
 * Solo pinta: la barrera sigue siendo `create_booking_line`.
 */
export const accesoALaOferta = cache(async (ref: string): Promise<AccesoALaOferta | null> => {
  if (!ref) return null;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("acceso_a_la_oferta", { p_ref: ref });
  if (error) {
    // Se cae a 404, pero queda escrito: un fallo aquí no es «no existe».
    console.error("[accesoALaOferta]", error.code, error.message);
    return null;
  }
  const r = data?.[0];
  if (!r) return null;
  return {
    ofertaId: r.oferta_id ?? null,
    puedeVer: r.puede_ver === true,
    puedeReservar: r.puede_reservar ?? null,
    motivo: (r.motivo as MotivoAcceso | null) ?? null,
    academia:
      r.academia_id && r.academia_nombre && r.academia_slug
        ? { id: r.academia_id, name: r.academia_nombre, slug: r.academia_slug }
        : null,
  };
});

export type TutorDetail = {
  tutor: TutorCardData;
  products: ProductCardData[];
  /** L4 · la academia del tutor (activa); `null` si es independiente. */
  academia: AcademiaMarca | null;
  /**
   * L4 · D-8 · tutor de academia cuya academia NO es visible (suspendida o en
   * borrador): la página hace `notFound()`. En ese caso `products` llega vacío.
   */
  academiaNoVisible: boolean;
  /**
   * L4 · RA-22 / RA-24 · ids de las ofertas (públicas, de academia) que se ven
   * en la ficha pero NO se reservan desde su panel: `assignment_mode =
   * 'assigned'` (la asigna la academia) o, si son de pago, una academia sin
   * acuerdo de comisión. Mismas reglas que `create_booking_line`, que sigue
   * siendo la barrera; `acceso_a_la_oferta` sigue de red en `/mentorias`.
   * Vacío en un tutor independiente.
   */
  noReservables: string[];
};

/**
 * L4 · RA-22 · ¿la academia tiene acuerdo de comisión? `commission_pct` NO
 * tiene grant de columna a anon ni a authenticated (`20261009170100:89`), así
 * que embeberla tumba la consulta entera con 42501. Se pregunta UNA vez por
 * ficha a `acceso_a_la_oferta` con una oferta de pago representativa: pública,
 * activa, 1:1, no asignada y de academia activa (todo eso ya lo garantizan la
 * consulta y la RLS), así que el único motivo que le queda es `sin_acuerdo`.
 * Cierra: un fallo de la RPC (`null`) o cualquier otro motivo = sin acuerdo.
 */
async function academiaConAcuerdo(ofertaDePago: string): Promise<boolean> {
  const acceso = await accesoALaOferta(ofertaDePago);
  return acceso?.puedeReservar === true;
}

/**
 * L4 · las ofertas de academia que se ven pero NO entran en un panel de
 * reserva (ver `TutorDetail.noReservables`). La comparten la ficha del tutor y
 * la de la academia. Representante del acuerdo: una de pago PÚBLICA si la hay
 * (a quien no está en la lista, una privada le respondería `solo_alumnos` y se
 * leería como «sin acuerdo»); si no, cualquiera, que entonces solo la ve la lista.
 */
async function calcularNoReservables(
  filas: {
    id: string;
    academy_id: string | null;
    assignment_mode: string | null;
    pricing_model: string;
    price_amount: number;
    visibility?: string;
  }[],
): Promise<string[]> {
  // Las grupales de academia no pasan por aquí: no van al panel (su propio
  // selector) y `create_booking_line` las rechaza hasta la Fase I (RG-21).
  const deAcademia = filas.filter((r) => r.academy_id != null && r.pricing_model !== "group");
  const asignadas = deAcademia.filter((r) => r.assignment_mode === "assigned");
  const dePago = deAcademia.filter((r) => r.assignment_mode !== "assigned" && r.price_amount > 0);
  const representante = new Map<string, string>();
  for (const r of [...dePago].sort(
    (x, y) => Number(x.visibility === "private") - Number(y.visibility === "private"),
  )) {
    if (r.academy_id && !representante.has(r.academy_id)) representante.set(r.academy_id, r.id);
  }
  // Una pregunta por ACADEMIA, no por oferta.
  const acuerdos = await Promise.all(
    [...representante].map(
      async ([academia, oferta]) => [academia, await academiaConAcuerdo(oferta)] as const,
    ),
  );
  const sinAcuerdo = new Set(acuerdos.filter(([, ok]) => !ok).map(([academia]) => academia));
  return [
    ...asignadas,
    ...dePago.filter((r) => r.academy_id != null && sinAcuerdo.has(r.academy_id)),
  ].map((r) => r.id);
}

export const getTutorDetail = cache(async (
  id: string,
): Promise<TutorDetail | null> => {
  const supabase = await createClient();

  const { data: t } = await supabase
    .from("tutor_profiles")
    .select(
      // L4 · FK NOMBRADA (regla 10). La RLS de `academies` solo deja ver las
      // activas (el admin de EY, también los borradores: por eso `status`).
      "profile_id, slug, display_name, avatar_path, headline, bio, rating_avg, rating_count, badges, teaching_level, approved_at, academy_id, academia:academies!tutor_profiles_academy_id_fkey(name, slug, status)",
    )
    .eq("profile_id", id)
    .eq("approval_status", "approved")
    .maybeSingle();
  if (!t) return null;

  // D-8 · `academy_id` sin academia legible y activa = suspendida o borrador.
  const academiaNoVisible =
    t.academy_id != null && (!t.academia || t.academia.status !== "active");

  let products: ProductCardData[] = [];
  let noReservables: string[] = [];
  if (!academiaNoVisible) {
    const { data: prods, error: prodsError } = await supabase
      .from("products")
      // L4 · `academy_id` y `assignment_mode` deciden qué ofertas de academia
      // entran en el panel de reserva (ver `noReservables`).
      .select(`academy_id, assignment_mode, ${TUTOR_PRODUCT_SELECT}`)
      .eq("tutor_id", id)
      .eq("status", "active")
      // L4 · §6: la ficha del tutor es pública; las privadas de su academia
      // solo salen en la página de la academia y en «Mis academias».
      .eq("visibility", "public")
      // RG-01 (24-oct) · las clases grupales nacidas no se listan: su plantilla sí.
      .is("group_template_id", null)
      .order("created_at", { ascending: false });
    // Regla 10 · un fallo no es «este tutor no tiene mentorías».
    if (prodsError) throw new Error(`getTutorDetail:products ${prodsError.code}`);
    const filas = prods ?? [];
    // En paralelo con las grupales: no añade profundidad a la cascada.
    [noReservables, products] = await Promise.all([
      calcularNoReservables(filas),
      conGrupales(filas.map(mapProductCard)),
    ]);
  }

  return {
    noReservables,
    academia:
      !academiaNoVisible && t.academia
        ? { name: t.academia.name, slug: t.academia.slug }
        : null,
    academiaNoVisible,
    tutor: {
      id: t.profile_id,
      displayName: t.display_name,
      avatarPath: t.avatar_path,
      teachingLevel: t.teaching_level,
      headline: t.headline,
      bio: t.bio,
      ratingAvg: t.rating_avg,
      ratingCount: t.rating_count,
      approvedAt: t.approved_at,
      slug: t.slug,
      badges: t.badges,
    },
    products,
  };
});

/**
 * §3.6 · «Otras mentorías de {tutor}» de la ficha de mentoría: las activas del
 * tutor menos la que se está viendo. Mismo `select`, mismo orden y mismo mapeo
 * que la ficha del tutor —es la misma tarjeta—, por eso comparten const.
 *
 * `limit` es un tope, no un recuento: quien pinta decide cuántas caben (dos en
 * escritorio, fila desplazable en móvil). Está para no bajar el catálogo entero
 * de un tutor con veinte mentorías por una sección secundaria de la página.
 */
export async function listTutorProducts(
  tutorId: string,
  excludeId?: string,
  limit = 4,
): Promise<ProductCardData[]> {
  const supabase = await createClient();
  let q = supabase
    .from("products")
    .select(TUTOR_PRODUCT_SELECT)
    .eq("tutor_id", tutorId)
    .eq("status", "active")
    // L4 · §6: «Otras mentorías de {tutor}» es superficie pública aunque la
    // ficha que la contiene sea una privada que el alumno de la lista sí ve.
    .eq("visibility", "public")
    .or(soloInscribibles());
  // Se excluye en la consulta y no al mapear: filtrándola después, la propia
  // mentoría se comería uno de los huecos del `limit` y la sección enseñaría
  // una tarjeta de menos justo en los tutores con pocas mentorías.
  if (excludeId) q = q.neq("id", excludeId);

  const { data } = await q
    .order("created_at", { ascending: false })
    .limit(limit);
  return conGrupales((data ?? []).map(mapProductCard));
}

export type TutorReview = {
  id: string;
  rating: number;
  comment: string | null;
  createdAt: string;
  /** Firma del alumno si consintió publicarla (decisión 18); si no, null. */
  author: string | null;
  /**
   * §5.4 · de qué mentoría habla la reseña, para la línea de contexto bajo el
   * autor. `reviews.product_id` es NOT NULL en el esquema, pero el embed puede
   * llegar vacío si esa mentoría ya no es legible, así que el título se trata
   * como opcional: sin él la reseña se pinta sin su línea, no se esconde.
   */
  productId: string | null;
  productTitle: string | null;
  /** Si su ficha se puede abrir (una grupal terminada queda archivada). */
  productActiva: boolean;
};

/**
 * El embed **nombra su FK** (regla 10 de CLAUDE.md): el día que alguien cuelgue
 * una tabla puente entre `reviews` y `products`, un embed sin nombrar no se
 * degrada — se cae entero con `PGRST201`. Por eso mismo las dos consultas de
 * abajo sí miran el `error`: un `const { data } = …` convertiría ese fallo en
 * «este tutor no tiene reseñas», que es la clase de mentira que nadie reporta.
 */
const REVIEW_SELECT =
  "id, rating, comment, created_at, author_display, product_id, products!reviews_product_id_fkey(title, status)";

function mapReview(r: {
  id: string;
  rating: number;
  comment: string | null;
  created_at: string;
  author_display: string | null;
  product_id: string;
  products: { title: string; status: string } | null;
}): TutorReview {
  return {
    id: r.id,
    rating: r.rating,
    comment: r.comment,
    createdAt: r.created_at,
    author: r.author_display,
    productId: r.product_id,
    productTitle: r.products?.title ?? null,
    // R1 · una grupal terminada se archiva (lote 1, M9) y su ficha da 404.
    productActiva: r.products?.status === "active",
  };
}

/**
 * US-902 — reseñas públicas del tutor. Van **anónimas salvo consentimiento**:
 * el perfil es público (cliente anon) y `profiles` está cerrado por RLS, así
 * que el nombre no se lee de ahí — es la copia enmascarada que `submit_review`
 * guarda en la propia reseña cuando el alumno acepta firmarla (decisión 18).
 */
export async function listTutorReviews(tutorId: string): Promise<TutorReview[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("reviews")
    .select(REVIEW_SELECT)
    .eq("tutor_id", tutorId)
    .order("created_at", { ascending: false })
    .limit(50);
  if (error) console.error("[listTutorReviews]", error.code, error.message);

  return (data ?? []).map(mapReview);
}

/**
 * §5.3 — reseñas de UNA mentoría. Mismo `select` y mismo tope que las del
 * tutor; lo que cambia es la clave de búsqueda y que aquí hacen falta las tres
 * cifras, porque `products` no lleva copia de la media como sí la lleva
 * `tutor_profiles.rating_avg`:
 *
 *  · `count` es el EXACTO de la BD, no `reviews.length`. El botón dice «Ver las
 *    12 reseñas» y con más de 50 el tope de la lista haría mentir a ese número.
 *  · `avg` se calcula sobre las cargadas (las 50 más recientes) y es `null` sin
 *    reseñas: un 0 pintaría cinco estrellas vacías donde lo que hay es «aún no
 *    hay valoraciones».
 */
export async function listProductReviews(
  productId: string,
): Promise<{ reviews: TutorReview[]; count: number; avg: number | null }> {
  const supabase = await createClient();
  const { data, error, count } = await supabase
    .from("reviews")
    .select(REVIEW_SELECT, { count: "exact" })
    .eq("product_id", productId)
    .order("created_at", { ascending: false })
    .limit(50);
  if (error) console.error("[listProductReviews]", error.code, error.message);

  const reviews = (data ?? []).map(mapReview);
  // Media sin redondear: la decide quien la pinta (una cifra de 44 px con un
  // decimal), y redondear aquí impediría distinguir 4,45 de 4,5 al ordenar.
  const avg =
    reviews.length > 0
      ? reviews.reduce((total, r) => total + r.rating, 0) / reviews.length
      : null;
  // Sin `count` (solo pasa si la consulta falló) manda lo que sí se cargó, que
  // es cero: es preferible a un `NaN` en «Ver las N reseñas».
  return { reviews, count: count ?? reviews.length, avg };
}

/** US-304 (P08) — detalle de producto; null si no es visible (RN-24). */
/**
 * ⚠️ `cache()` NO es adorno (§5.6, 10-sep). `generateMetadata` y el propio
 * componente de página llaman a esto con el MISMO id dentro de la MISMA
 * petición, así que sin memorizar por request son dos viajes idénticos a
 * Postgres por cada visita a una ficha. Antes de los metadatos la segunda
 * llamada no existía; ahora existe siempre. Es el mismo patrón que
 * `getSessionContext()` en `lib/auth/server.ts`, y por el mismo motivo: se
 * memoriza por PETICIÓN, no entre peticiones, así que no cachea datos de nadie.
 */
export const getProductDetail = cache(async (
  id: string,
): Promise<ProductDetail | null> => {
  const supabase = await createClient();

  const { data: p } = await supabase
    .from("products")
    .select(
      `id, slug, title, description, outcome, pricing_model, price_amount, currency, session_duration_min, package_num_sessions, image_path, auto_accept_bookings, faqs, requirements, level, language, tutor_id, group_template_id, capacity, min_seats, academy_id, visibility, product_categories(categories(slug, name, icon)), ${ACADEMIA_EMBED}`,
    )
    .eq("id", id)
    .eq("status", "active")
    // L4 · aquí NO se filtra `visibility`: el alumno de la lista tiene que
    // abrir y reservar la privada (la RLS ya se la esconde a los demás). Lo
    // que sí se baja es `visibility` y `academy_id`, para que cada pantalla
    // decida: el regalo y /api/compartir dan 404 con `academyId`.
    .maybeSingle();
  if (!p) return null;

  // El tutor debe estar aprobado (RLS ya lo exige para que el producto salga).
  const { data: tutor } = await supabase
    .from("tutor_profiles")
    // ⚠️ `faqs` va SOLO aquí, y esa exclusividad es deliberada. Este mismo
    // `select` aparece en `listFeaturedTutors` y en `searchTutors`, y en los
    // dos la fila acaba en `withProductFacts`, que mapea campo a campo y NUNCA
    // lee la columna: pedirla allí sería bajar un jsonb sin tope de tamaño —la
    // migración `20260826150000` solo comprueba que sea una lista— para tirarlo.
    // Y `searchTutors` cuelga del typeahead, que dispara con cada pulsación de
    // cualquier visitante anónimo. El typecheck no protege de esto: las
    // propiedades de más se admiten al pasar la variable, así que si se añade
    // una columna a un `select` de listado nadie se entera. Este comentario es
    // la única barrera.
    .select(
      // 28-ago: `faqs` sale del select mientras la sección de FAQ de perfil esté
      // oculta — la ficha ya no las pinta y bajar un jsonb sin tope para tirarlo
      // es justo lo que avisa el párrafo de abajo. Al reactivar la sección hay
      // que reponerlo aquí y en el mapeo de `tutor.faqs`.
      "profile_id, display_name, avatar_path, headline, bio, rating_avg, rating_count, badges",
    )
    .eq("profile_id", p.tutor_id)
    .eq("approval_status", "approved")
    .maybeSingle();
  if (!tutor) return null;

  const detalle: ProductDetail = {
    id: p.id,
    slug: p.slug,
    groupTemplateId: p.group_template_id,
    academyId: p.academy_id,
    visibility: comoVisibilidad(p.visibility),
    academia: p.academia ? { name: p.academia.name, slug: p.academia.slug } : null,
    capacity: p.capacity,
    minSeats: p.min_seats,
    title: p.title,
    description: p.description,
    outcome: p.outcome,
    pricingModel: p.pricing_model,
    priceAmount: p.price_amount,
    currency: p.currency,
    sessionDurationMin: p.session_duration_min,
    packageNumSessions: p.package_num_sessions,
    imagePath: p.image_path,
    level: p.level,
    language: p.language,
    // G-03 · de aquí salen el chip del hero, el paso 2 de «Cómo funciona» y la
    // línea bajo el CTA; las tres dicen lo mismo porque leen el mismo dato.
    autoAccept: p.auto_accept_bookings,
    categories: toCategoryTags(p.product_categories),
    // jsonb → lista tipada; se ignora lo que no tenga forma {q,a}. El parseo es
    // el MISMO que el de las FAQ del tutor (EY-194) a propósito: las dos listas
    // se concatenan al pintar y una diferencia de criterio se vería como
    // preguntas que aparecen o desaparecen según de dónde vengan.
    faqs: parseFaqs(p.faqs),
    // Igual que las FAQ: jsonb sin garantías más allá de «es una lista», así
    // que se filtra aquí y no en cada pantalla que lo pinta.
    requirements: parseRequirements(p.requirements),
    tutor: {
      id: tutor.profile_id,
      displayName: tutor.display_name,
      avatarPath: tutor.avatar_path,
      headline: tutor.headline,
      bio: tutor.bio,
      ratingAvg: tutor.rating_avg,
      ratingCount: tutor.rating_count,
      badges: tutor.badges,
      // Vacío a propósito: la columna ya no se consulta (ver el select de arriba).
      faqs: [],
    },
  };
  // La ficha SÍ se pinta con la inscripción cerrada: el enlace puede venir de
  // un correo o de compartir, y un 404 no explica nada.
  const [conGrupal] = await conGrupales([detalle], { soloAbiertas: false });
  return conGrupal;
});

/** Nombre de una categoría activa (o null si no existe / inactiva por RLS). */
export async function getCategoryBySlug(
  slug: string,
): Promise<{ name: string; description: string | null } | null> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("categories")
    .select("name, description")
    .eq("slug", slug)
    .maybeSingle();
  return data ?? null;
}

/**
 * US-302 — productos activos (de tutores aprobados por RLS), filtrables y
 * paginados. Precio y sesiones se filtran en la BD porque son columnas de
 * `products`; no hace falta el rodeo que sí necesita el precio del tutor.
 * ponytail: sin filtros de nivel ni idioma — el Figma los pide pero `products`
 * no tiene esas columnas; requieren migración.
 */
/** Orden de P05. Todo se resuelve en columnas de `products`, así que la
 *  paginación sigue siendo consistente. */
export type ProductSort = "recent" | "price_asc" | "price_desc" | "starts_soon";

export async function listActiveProducts(opts: {
  categorySlug?: string;
  /** P06 · "Temas": cruza con otra categoría del mismo producto (N–M). */
  secondCategorySlug?: string;
  model?: PricingModel;
  minPriceMinor?: number;
  maxPriceMinor?: number;
  minSessions?: number;
  maxSessions?: number;
  /** DD-03 · nivel e idioma DE LA MENTORÍA (filtros de P05/P06). */
  level?: TeachingLevel;
  language?: string;
  sort?: ProductSort;
  /**
   * L4 · RA-13 · fuera las ofertas de academia (`academy_id` no nulo): no se
   * regalan ni se pagan con créditos. Lo pide el catálogo de `/regalar`.
   */
  sinAcademias?: boolean;
  page: number;
}): Promise<{
  products: ProductCardData[];
  hasMore: boolean;
  total: number;
}> {
  const supabase = await createClient();
  const from = (opts.page - 1) * PAGE_SIZE;

  // Filtro por categoría: ids de productos activos en esa categoría (2 pasos para
  // conservar TODAS las categorías del producto en la tarjeta, no solo la filtrada).
  let ids: string[] | null = null;
  for (const slug of [opts.categorySlug, opts.secondCategorySlug]) {
    if (!slug) continue;
    const { data } = await supabase
      .from("product_categories")
      .select("product_id, categories!inner(slug), products!inner(status, visibility)")
      .eq("categories.slug", slug)
      .eq("products.status", "active")
      // L4 · §6: la consulta de abajo ya lo filtra, pero así no viajan ids de privadas.
      .eq("products.visibility", "public");
    const found = [...new Set((data ?? []).map((r) => r.product_id))];
    // Con las dos, intersección: el producto tiene que estar en ambas.
    ids = ids ? ids.filter((id) => found.includes(id)) : found;
    if (ids.length === 0) return { products: [], hasMore: false, total: 0 };
  }

  let base = supabase
    .from("products")
    .select(
      `id, tutor_id, title, outcome, pricing_model, price_amount, currency, session_duration_min, package_num_sessions, image_path, auto_accept_bookings, level, language, product_categories(categories(slug, name, icon)), ${ACADEMIA_EMBED}`,
      { count: "exact" },
    )
    .eq("status", "active")
    // L4 · §6: la RLS deja a la lista de una academia ver sus privadas; el
    // catálogo general solo enseña las públicas, mire quien mire.
    .eq("visibility", "public")
    .or(soloInscribibles());
  if (opts.sinAcademias) base = base.is("academy_id", null);
  if (ids) base = base.in("id", ids);
  if (opts.model) base = base.eq("pricing_model", opts.model);
  if (opts.minPriceMinor) base = base.gte("price_amount", opts.minPriceMinor);
  if (opts.maxPriceMinor) base = base.lte("price_amount", opts.maxPriceMinor);
  if (opts.minSessions) {
    base = base.gte("package_num_sessions", opts.minSessions);
  }
  if (opts.maxSessions) {
    base = base.lte("package_num_sessions", opts.maxSessions);
  }
  // DD-03: quien no lo rellenó no aparece bajo ningún nivel ni idioma. Es lo
  // correcto — un filtro no debe colar lo que no sabe si encaja.
  if (opts.level) base = base.eq("level", opts.level);
  if (opts.language) base = base.eq("language", opts.language);

  const { data, count } =
    opts.sort === "price_asc" || opts.sort === "price_desc"
      ? await base
          .order("price_amount", { ascending: opts.sort === "price_asc" })
          .range(from, from + PAGE_SIZE)
      // RG-01 (24-oct) · «starts_soon» (P36) se queda en el tipo por los
      // enlaces viejos, pero ya ordena como «recent»: una plantilla grupal no
      // tiene fecha de inicio.
      : await base
          .order("created_at", { ascending: false })
          .range(from, from + PAGE_SIZE); // 1 fila extra = ¿hay más?

  const rows = (data ?? []).slice(0, PAGE_SIZE);
  const hasMore = (data ?? []).length > PAGE_SIZE;

  // El tutor va aparte: products apunta a `profiles`, no a `tutor_profiles`,
  // así que PostgREST no puede embeberlo desde aquí.
  const tutors = new Map<string, ProductTutor>();
  if (rows.length > 0) {
    const { data: tp } = await supabase
      .from("tutor_profiles")
      .select("profile_id, display_name, avatar_path, headline, rating_avg, rating_count")
      .in("profile_id", [...new Set(rows.map((r) => r.tutor_id))]);
    for (const t of tp ?? []) {
      tutors.set(t.profile_id, {
        id: t.profile_id,
        displayName: t.display_name,
        avatarPath: t.avatar_path,
        headline: t.headline,
        ratingAvg: t.rating_avg,
        ratingCount: t.rating_count,
      });
    }
  }

  return {
    products: await conGrupales(
      rows.map((r) => ({
        ...mapProductCard(r),
        tutor: tutors.get(r.tutor_id) ?? null,
      })),
    ),
    hasMore,
    total: count ?? rows.length,
  };
}

/**
 * Deja el término apto para un patrón `ilike`: fuera los comodines `%`/`_`,
 * para que el usuario no controle el patrón, y sin acentos.
 */
function likeSafe(q: string): string {
  return stripAccents(q).replace(/[%_\\]/g, " ").trim().slice(0, 60);
}

/**
 * EY-239 · palabras que NO dicen el tema. El placeholder sugiere «hablar
 * inglés» / «aprobar cálculo» y la búsqueda exigía la frase entera: ninguna
 * mentoría se llama así. Quitando el verbo de intención y el relleno queda el
 * tema («ingles», «calculo»), que es lo que se busca.
 * ponytail: lista a mano; si se queda corta, se añade la palabra aquí.
 */
const RELLENO = new Set(
  (
    "que para por con sin los las del una uno unos unas como mas muy mis tus sus " +
    "busco buscar quiero quisiera necesito ayuda aprender aprendo aprobar pasar " +
    "hablar dominar mejorar practicar estudiar entender saber hacer lograr " +
    "clase clases curso cursos mentoria mentorias tutor tutores profesor " +
    "examen final parcial nivel desde cero fluido basico avanzado hoy"
  ).split(" "),
);

/** Palabras clave del término, sin acentos ni relleno, aptas para un `.or()`
 *  de PostgREST (solo letras y dígitos: no hay gramática que romper). */
function palabrasClave(q: string): string[] {
  const palabras = stripAccents(q)
    .toLowerCase()
    .split(/[^a-z0-9ñ]+/)
    .filter((w) => w.length >= 3);
  const clave = palabras.filter((w) => !RELLENO.has(w));
  // Todo era relleno («hablar»): mejor buscar lo tecleado que nada.
  return [...new Set(clave.length ? clave : palabras)].slice(0, 8);
}

const orIlike = (col: string, palabras: string[]) =>
  palabras.map((w) => `${col}.ilike.%${w}%`).join(",");

/**
 * US-303 — tutores cuyo **nombre**, headline o bio menciona el término. Busca
 * contra `search_text`, la columna generada sin acentos (EY-109 + R24-04:
 * incluye `display_name`). Al ser una sola columna se acabó el `or(...)`: ya no
 * hay gramática de PostgREST que romper.
 */
export async function searchTutors(
  q: string,
  categorySlug?: string,
): Promise<FeaturedTutor[]> {
  const term = likeSafe(q);
  if (!term) return [];
  const supabase = await createClient();

  // Acotar a una categoría = quedarse con los tutores que tienen ≥1 producto
  // activo en ella (mismo criterio que `listApprovedTutors`).
  let tutorIds: string[] | null = null;
  if (categorySlug) {
    const { data } = await supabase
      .from("products")
      .select("tutor_id, product_categories!inner(categories!inner(slug))")
      .eq("status", "active")
      .eq("visibility", "public") // L4 · §6
      .eq("product_categories.categories.slug", categorySlug);
    tutorIds = [...new Set((data ?? []).map((r) => r.tutor_id))];
    if (tutorIds.length === 0) return [];
  }

  let query = supabase
    .from("tutor_profiles")
    .select(
      "profile_id, display_name, avatar_path, headline, bio, rating_avg, rating_count, badges",
    )
    .eq("approval_status", "approved")
    // L4 · sin tutores de academia: mismo criterio que la vista
    // `tutors_public` (`20261209190000`), que es la fuente.
    .is("academy_id", null);
  // EY-239 · basta con que case una palabra clave, no la frase entera.
  const clave = palabrasClave(q);
  query = clave.length
    ? query.or(orIlike("search_text", clave))
    : query.ilike("search_text", `%${term}%`);
  if (tutorIds) query = query.in("profile_id", tutorIds);

  const { data } = await query
    .order("rating_avg", { ascending: false, nullsFirst: false })
    .limit(PAGE_SIZE);

  return withProductFacts(data ?? []);
}

/**
 * US-303 — categorías cuyo nombre menciona el término.
 * ponytail: filtrado en memoria. Son 8 filas que el buscador ya trae enteras
 * para los chips; una consulta más (y una columna sin acentos en la tabla)
 * sobraba.
 */
export async function searchCategories(q: string): Promise<CategoryTag[]> {
  const term = likeSafe(q).toLowerCase();
  if (!term) return [];
  const clave = palabrasClave(q);
  const all = await listActiveCategories();
  return all.filter((c) => {
    const name = stripAccents(c.name).toLowerCase();
    return name.includes(term) || clave.some((w) => name.includes(w));
  });
}

/** Sugerencias del buscador global (R24-05): tutores/clases/categorías, pocas de
 *  cada una, para el desplegable typeahead del header. Reusa las 3 búsquedas. */
export type SearchSuggestions = {
  tutors: { id: string; name: string; headline: string | null }[];
  products: { id: string; title: string }[];
  categories: CategoryTag[];
};

export async function suggestSearch(q: string): Promise<SearchSuggestions> {
  if (!q.trim()) return { tutors: [], products: [], categories: [] };
  const [tutors, products, categories] = await Promise.all([
    searchTutors(q),
    searchProducts(q),
    searchCategories(q),
  ]);
  return {
    tutors: tutors.slice(0, 4).map((t) => ({
      id: t.id,
      name: t.displayName ?? "Tutor",
      headline: t.headline,
    })),
    products: products.slice(0, 4).map((p) => ({ id: p.id, title: p.title })),
    categories: categories.slice(0, 4),
  };
}

const PRODUCT_CARD_SELECT =
  `id, tutor_id, title, outcome, pricing_model, price_amount, currency, session_duration_min, package_num_sessions, image_path, auto_accept_bookings, product_categories(categories(slug, name, icon)), ${ACADEMIA_EMBED}` as const;

/**
 * RV-17 · cuánto pesa que el término esté en el TÍTULO.
 *
 * Las tres ramas de `searchProducts` buscan contra `search_vector`/`search_text`,
 * que son título **y** descripción pegados: `?q=calculo` devolvía "Álgebra y
 * Cálculo desde cero" (bien) al mismo nivel que "Finanzas para emprendedores",
 * que solo menciona "cálculo" de pasada en su cuerpo. No es un falso positivo
 * —el alumno puede querer encontrarla— pero no puede salir por delante de la
 * que lo lleva en el nombre.
 *
 * 3 = el término entero en el título · 2 = todas sus palabras · 1 = alguna ·
 * 0 = solo casa por el cuerpo.
 */
function tituloScore(title: string, termino: string, palabras: string[]): number {
  const t = stripAccents(title).toLowerCase();
  if (termino && t.includes(termino)) return 3;
  // Con `palabras` vacío (término de 1-2 letras) `every` daría `true` sobre la
  // lista vacía y TODO puntuaría 2: el guard evita ese empate falso.
  if (palabras.length === 0) return 0;
  if (palabras.every((w) => t.includes(w))) return 2;
  return palabras.some((w) => t.includes(w)) ? 1 : 0;
}

/**
 * US-303 — búsqueda por texto en productos (título+descripción, RN-20).
 *
 * Dos caminos que se complementan (EY-109):
 *  1. `search_vector` (tsvector español) con el término tal cual y, si lleva
 *     tildes, también sin ellas → relevancia lingüística: "programación"
 *     encuentra "programar" porque ambos stemean a `program`.
 *  2. `search_text` (texto sin acentos) con `ilike` → red de seguridad para el
 *     tecleo **sin tildes**. Hace falta porque el stemmer español es sensible
 *     al acento: "programacion" no stemea a `program`, así que por el camino 1
 *     no casaría nunca aunque el vector guarde las dos ramas.
 *  3. `search_product_ids_fuzzy` (word_similarity de pg_trgm) → el último
 *     hueco: sin tilde y sin ser subcadena, "programacion" ~ "programar" solo
 *     se alcanza por similitud de raíz.
 *
 * Las tres se unen por id conservando el orden: manda la relevancia del
 * tsvector y las otras dos solo añaden lo que aquélla no alcanzó.
 */
export async function searchProducts(
  q: string,
  categorySlug?: string,
  /** L4 · RA-13 · `sinAcademias`: el buscador de `/regalar` (ver `listActiveProducts`). */
  { sinAcademias = false }: { sinAcademias?: boolean } = {},
): Promise<ProductCardData[]> {
  const raw = q.trim();
  if (!raw) return [];
  const plain = stripAccents(raw);
  const terms = plain === raw ? [raw] : [raw, plain];

  const supabase = await createClient();
  // `likeSafe` puede dejar el término vacío (p. ej. si era solo comodines):
  // sin este guard, `ilike '%%'` devolvería el catálogo entero.
  const likeTerm = likeSafe(raw);

  // Acotar a una categoría: ids de productos activos en ella (N–M, RN-09). El
  // filtro se aplica DENTRO de cada rama, no sobre el resultado final: si no,
  // el `limit` se gastaría en productos de otras categorías y se perderían
  // coincidencias válidas.
  let allowed: Set<string> | null = null;
  if (categorySlug) {
    const { data } = await supabase
      .from("product_categories")
      .select("product_id, categories!inner(slug), products!inner(status, visibility)")
      .eq("categories.slug", categorySlug)
      .eq("products.status", "active")
      .eq("products.visibility", "public"); // L4 · §6
    allowed = new Set((data ?? []).map((r) => r.product_id));
    if (allowed.size === 0) return [];
  }
  const allowedIds = allowed ? [...allowed] : null;

  // Rama 3 (EY-109): similitud por palabra. Rescata el caso que ni el stemmer
  // ni la subcadena alcanzan — teclear sin tilde una palabra que solo casa por
  // su raíz ("programacion" ~ "programar"). Devuelve ids; la fila la lee el
  // `select` de abajo, con la RLS de siempre.
  const { data: fuzzy } = await supabase.rpc("search_product_ids_fuzzy", {
    p_q: raw,
    p_limit: PAGE_SIZE,
  });
  const fuzzyIds = (fuzzy ?? [])
    .map((r) => r.id)
    .filter((id) => !allowed || allowed.has(id));

  // L4 · la base de TODAS las ramas, para que ninguna se olvide de un filtro:
  // activa, PÚBLICA (§6: la RLS deja a la lista ver sus privadas) y sin clases
  // grupales nacidas (RG-01, 24-oct: se busca la plantilla). Antes la rama
  // difusa no filtraba ni `status`: un tutor veía ahí sus borradores.
  const catalogo = () => {
    const b = supabase
      .from("products")
      .select(PRODUCT_CARD_SELECT)
      .eq("status", "active")
      .eq("visibility", "public")
      .is("group_template_id", null);
    return sinAcademias ? b.is("academy_id", null) : b;
  };

  const branches = [];
  for (const term of terms) {
    let b = catalogo()
      .textSearch("search_vector", term, {
        type: "websearch",
        config: "spanish",
      });
    if (allowedIds) b = b.in("id", allowedIds);
    branches.push(b.limit(PAGE_SIZE));
  }
  // Rama sin acentos. Va después a propósito: primero manda la relevancia del
  // tsvector y esto solo añade lo que aquélla no alcanzó.
  if (likeTerm) {
    let b = catalogo().ilike("search_text", `%${likeTerm}%`);
    if (allowedIds) b = b.in("id", allowedIds);
    branches.push(b.limit(PAGE_SIZE));
  }
  // EY-239 · rama por palabras clave: «hablar inglés» casa con «Inglés
  // conversacional». Va detrás de las de frase: solo añade lo que no alcanzaron.
  const clave = palabrasClave(raw);
  if (clave.length) {
    let b = catalogo().or(orIlike("search_text", clave));
    if (allowedIds) b = b.in("id", allowedIds);
    branches.push(b.limit(PAGE_SIZE));
  }
  if (fuzzyIds.length) {
    branches.push(catalogo().in("id", fuzzyIds));
  }

  const results = await Promise.all(branches);

  // Unir por id conservando el orden de la primera rama.
  const seen = new Map<string, ProductCardData & { tutorId: string }>();
  for (const { data } of results) {
    for (const row of data ?? []) {
      if (!seen.has(row.id)) {
        seen.set(row.id, { ...mapProductCard(row), tutorId: row.tutor_id });
      }
    }
  }

  // RV-17 · el título por delante del cuerpo. Se reordena AQUÍ y no en SQL a
  // propósito: llevar el ranking a Postgres es tocar `search_vector` /
  // `search_text`, y ese arreglo (EY-109, migraciones `20260727120000` y
  // `20260727130000`) costó dos intentos — no se mueve por una cuestión de
  // orden. Son ≤4 ramas de PAGE_SIZE filas, ya traídas.
  //
  // El desempate es el índice de llegada, explícito y no confiando en que
  // `sort` sea estable: dentro del mismo peso sigue mandando la relevancia del
  // tsvector, y la rama sin acentos y la difusa quedan detrás, que es el orden
  // en que llegaron.
  const termino = plain.toLowerCase();
  const palabras = clave;
  const ordenados = [...seen.values()]
    .map((p, i) => ({ p, i, peso: tituloScore(p.title, termino, palabras) }))
    .sort((a, b) => b.peso - a.peso || a.i - b.i)
    .map((x) => x.p);

  // El corte va DESPUÉS de ordenar: cortando antes, una coincidencia de título
  // que llegó por la rama difusa se perdía sin llegar a subir.
  // La tarjeta de P09 firma con el tutor: hay que traerlo.
  return conGrupales(await withTutors(ordenados.slice(0, PAGE_SIZE)));
}

/** Cifras de la home (P01). La RPC agrega en vivo; los países se derivan de la
 *  zona horaria del tutor hasta que C-13 cierre el país de cobro (RN-15). */
export type HomeStats = {
  tutors: number;
  sessions: number;
  ratingAvg: number | null;
  countries: number;
};

export async function getHomeStats(): Promise<HomeStats | null> {
  const supabase = await createClient();
  const { data } = await supabase.rpc("home_stats");
  if (!data || typeof data !== "object") return null;
  const s = data as Record<string, number | null>;
  return {
    tutors: Number(s.tutors ?? 0),
    sessions: Number(s.sessions ?? 0),
    ratingAvg: s.rating_avg == null ? null : Number(s.rating_avg),
    countries: Number(s.countries ?? 0),
  };
}

/** Testimonios de la home (P01): reseñas reales de ≥4★ con comentario. El autor
 *  llega ya enmascarado desde la RPC ("Marina G."), sin abrir `profiles`. */
export type Testimonial = {
  id: string;
  comment: string;
  rating: number;
  author: string;
  context: string;
};

export async function listTestimonials(limit = 7): Promise<Testimonial[]> {
  const supabase = await createClient();
  const { data } = await supabase.rpc("home_testimonials", { p_limit: limit });
  return (data ?? []).map((r) => ({
    id: r.id,
    comment: r.comment ?? "",
    rating: r.rating,
    author: r.author ?? "Alumno",
    context: r.context ?? "",
  }));
}

/** Índice de categorías: cada una con cuántas mentorías activas tiene.
 *  Una sola consulta al puente + recuento en memoria; con ~10 categorías y el
 *  volumen del MVP no hace falta agregación en BD. */
export async function listCategoriesWithCounts(): Promise<
  (CategoryTag & { products: number; tutors: number })[]
> {
  const supabase = await createClient();
  const [categories, { data }] = await Promise.all([
    listActiveCategories(),
    supabase
      .from("product_categories")
      .select("categories!inner(slug), products!inner(status, tutor_id, visibility, group_template_id, academy_id)")
      .eq("products.status", "active")
      // L4 · §6: ni privadas de academia ni clases grupales nacidas (RG-01);
      // esto último ya contaba de más antes de este lote.
      .eq("products.visibility", "public")
      .is("products.group_template_id", null),
  ]);

  const counts = new Map<string, number>();
  const tutors = new Map<string, Set<string>>();
  for (const row of data ?? []) {
    const slug = (row.categories as unknown as { slug: string }).slug;
    const p = row.products as unknown as { tutor_id: string; academy_id: string | null };
    counts.set(slug, (counts.get(slug) ?? 0) + 1);
    // L4 · RA-13 · el recuento de TUTORES sigue el criterio del directorio
    // (`tutors_public`, `listFeaturedTutors`, `searchTutors`: `academy_id is
    // null`). Contar al tutor de una academia aquí prometía «N tutores» que
    // `/tutores?categoria=…` luego no enseña. Las mentorías sí cuentan todas.
    if (p.academy_id == null) {
      tutors.set(slug, (tutors.get(slug) ?? new Set()).add(p.tutor_id));
    }
  }
  return categories.map((c) => ({
    ...c,
    products: counts.get(c.slug) ?? 0,
    tutors: tutors.get(c.slug)?.size ?? 0,
  }));
}

/**
 * Hasta dónde llega la agenda que se PUBLICA. **Un solo número para todo el
 * cliente**, y no es una preferencia estética: los mismos huecos se pintaban con
 * tres ventanas distintas y eso era un bug con cara de mentira.
 *
 *   · la ficha pública pedía **60 días**;
 *   · el selector de `/reservar/<id>` no pasaba rango y caía al default de la
 *     RPC, **21 días**;
 *   · `create_booking` revalida contra `current_date + 30` antes de escribir.
 *
 * Resultado: la vitrina ofrecía horarios del día +45 que la reserva rechazaba, y
 * el error mentía —«algún horario ya no está disponible»— cuando el hueco estaba
 * libre y el problema era la fecha. Y por el otro lado, un hueco del día +25 era
 * reservable pero invisible en el selector.
 *
 * Se elige **30 = el límite que la base de datos YA acepta**, no un número nuevo:
 * bajar la vitrina no necesita migración y ninguna reserva que hoy funciona deja
 * de funcionar. Subir el tope de `create_booking` habría sido tocar dinero y
 * disponibilidad para enseñar tres semanas más de agenda que casi nadie reserva.
 *
 * ⚠️ El default de la RPC sigue siendo 21 y **no se toca** (regla de oro 5: la
 * migración está aplicada). Se neutraliza por el otro lado: **todo llamador pasa
 * el rango explícito**, así que ese default no se alcanza desde el cliente. Si
 * añades una llamada a `get_available_slots`, pásale `rangoPublicado()` — si la
 * dejas sin rango vuelves a tener dos verdades, y esta vez en silencio.
 *
 * Y si algún día hay que subirlo: se cambia AQUÍ **y** en `create_booking`, con
 * migración nueva. Cambiar solo uno reabre exactamente este bug.
 */
export const HORIZONTE_RESERVA_DIAS = 30;

/**
 * Rango `date` que espera `get_available_slots`, en el mismo huso en el que
 * Postgres evalúa `current_date` (UTC en Supabase) — por eso el corte se hace
 * con `toISOString()` y no con la fecha local del servidor de Next: un `new
 * Date().getDate()` en Vercel y el `current_date` de la BD no siempre son el
 * mismo día, y ahí se cuela el hueco fantasma del borde.
 */
export function rangoPublicado(days = HORIZONTE_RESERVA_DIAS) {
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const hoy = new Date();
  return {
    p_from: iso(hoy),
    p_to: iso(new Date(hoy.getTime() + days * 86400000)),
  };
}

/** P07 · huecos libres de un producto para pintar el calendario público.
 *  `get_available_slots` ya descuenta reglas, excepciones y sesiones ocupadas. */
export async function listProductSlots(
  productId: string,
  days = HORIZONTE_RESERVA_DIAS,
): Promise<{ start: string; end: string }[]> {
  const supabase = await createClient();
  const { data } = await supabase.rpc("get_available_slots", {
    p_product_id: productId,
    ...rangoPublicado(days),
  });
  return (data ?? []).map((s) => ({ start: s.slot_start, end: s.slot_end }));
}

// ── Academias (B2B) ─────────────────────────────────────────────────────────
//
// Una academia AGRUPA tutores que ya existen: no tiene mentorías propias, no
// cobra y no recibe payouts. Reservar desde su ficha crea exactamente el mismo
// `booking` contra el mismo tutor que reservar desde `/tutores`.
// Ver `docs/B2B-ACADEMIAS.md` y `20260915180000_las_academias_agrupan_tutores`.

export type AcademyCardData = {
  id: string;
  slug: string;
  name: string;
  tagline: string | null;
  /** Ruta en el bucket público `avatars`; null = se pintan las iniciales. */
  logoPath: string | null;
  /** Hex `#rrggbb` de la academia; null = azul de Enséñame Ya. */
  brandColor: string | null;
  tutorCount: number;
  /** Media PONDERADA por reseñas de sus tutores; null = aún no hay ninguna. */
  ratingAvg: number | null;
  ratingCount: number;
  productCount: number;
  /** La mentoría activa más barata de sus tutores (unidades menores). */
  priceFromMinor: number | null;
  priceCurrency: string | null;
};

export type AcademyDetail = AcademyCardData & {
  description: string | null;
  website: string | null;
  /**
   * L4 · RA-06 · `academies.policies_url` (la vista no la trae). La página la
   * pasa por `tienePoliticas`/`hrefPoliticas`; `null` = sin enlace.
   */
  policiesUrl: string | null;
  /**
   * L4 · RA-20 · `academies.status`. `getAcademyDetail` ya devuelve `null` si
   * no es `active`, así que aquí siempre llega `"active"`: va para que la
   * página no tenga que volver a leer `academies` para comprobarlo.
   */
  status: string;
};

/**
 * Columnas explícitas de `academies_public`. La vista las trae ya agregadas
 * (recuento de tutores, nota ponderada, precio de entrada) para que la ficha no
 * dispare tres consultas más por pantalla.
 */
const ACADEMY_SELECT =
  "id, slug, name, tagline, description, logo_path, brand_color, website, tutor_count, rating_avg, rating_count, product_count, price_from, price_currency";

/**
 * Fila de la vista → tarjeta. Todas las columnas de una vista llegan tipadas
 * como nullable, así que `id`/`slug`/`name` —que en la tabla son NOT NULL— se
 * comprueban en `listAcademies` y aquí se dan por buenas.
 */
function mapAcademy(r: {
  id: string;
  slug: string;
  name: string;
  tagline: string | null;
  description: string | null;
  logo_path: string | null;
  brand_color: string | null;
  website: string | null;
  tutor_count: number | null;
  rating_avg: number | null;
  rating_count: number | null;
  product_count: number | null;
  price_from: number | null;
  price_currency: string | null;
}): Omit<AcademyDetail, "policiesUrl" | "status"> {
  return {
    id: r.id,
    slug: r.slug,
    name: r.name,
    tagline: r.tagline,
    description: r.description,
    logoPath: r.logo_path,
    brandColor: r.brand_color,
    website: r.website,
    tutorCount: r.tutor_count ?? 0,
    ratingAvg: r.rating_avg,
    ratingCount: r.rating_count ?? 0,
    productCount: r.product_count ?? 0,
    priceFromMinor: r.price_from,
    priceCurrency: r.price_currency,
  };
}

/**
 * Academias del catálogo público. La RLS de `academies` es la que decide qué
 * se ve: `anon` solo alcanza las `active`, y los borradores quedan para el
 * admin. Aquí no hay `.eq('status', …)` porque la vista no expone la columna
 * —enseñar el estado de publicación en una superficie pública no aporta nada.
 *
 * Se mira el `error`: esto alimenta una lista, y un `const { data } = …`
 * convertiría un fallo en «todavía no hay academias», que es la clase de
 * mentira que nadie reporta (regla de oro 10).
 */
export async function listAcademies(): Promise<AcademyCardData[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("academies_public")
    .select(ACADEMY_SELECT)
    // Primero las que más tutores reúnen: una academia con un solo tutor aún
    // no demuestra el modelo, y encabezar con ella lo vende peor.
    .order("tutor_count", { ascending: false })
    .order("name", { ascending: true });
  if (error) console.error("[listAcademies]", error.code, error.message);

  return (data ?? [])
    .filter((r) => r.id && r.slug && r.name)
    .map((r) => mapAcademy(r as Parameters<typeof mapAcademy>[0]));
}

/**
 * Ficha pública de una academia: la academia, sus tutores, las mentorías de
 * esos tutores y las reseñas que han dejado sus alumnos.
 *
 * Las reseñas son las de SUS TUTORES: una academia no recibe reseñas propias
 * porque nadie reserva «con la academia» —se reserva con una persona—, y
 * inventarle una tabla aparte sería pedirle al alumno una segunda valoración
 * de la misma clase.
 *
 * Tres consultas en cascada de profundidad 2 (academia → tutores → mentorías y
 * reseñas en paralelo). La profundidad es lo que se mide, no el número
 * (`CLAUDE.md` § Rendimiento).
 */
export const getAcademyDetail = cache(async (
  slug: string,
): Promise<
  | {
      academy: AcademyDetail;
      tutors: FeaturedTutor[];
      /**
       * L4 · las ofertas DE LA ACADEMIA (`products.academy_id`), con su
       * `visibility` para que la página separe las privadas («Solo alumnos»).
       * Las públicas, para todos; las privadas, solo las que la RLS deja ver
       * (la lista activa y el owner, `products_select_academia`).
       */
      products: (ProductCardData & { visibility: Visibilidad })[];
      /** Ids que se ven pero no van al panel de reserva (`calcularNoReservables`). */
      noReservables: string[];
      reviews: TutorReview[];
    }
  | null
> => {
  const supabase = await createClient();

  // L4 · RA-20 · 404 si la academia no es visible. `academies_public` no
  // expone `status` ni `policies_url`, y el admin de EY (y el owner, la suya
  // suspendida) también los ve por RLS, así que el estado y el enlace de
  // políticas se leen en `academies` (grant de columna a anon), en paralelo:
  // no añade profundidad. Es la ÚNICA lectura de `academies` de la ficha: la
  // página no repite la consulta.
  const [{ data: a, error: aError }, { data: estado, error: estadoError }] = await Promise.all([
    supabase
      .from("academies_public")
      .select(ACADEMY_SELECT)
      .eq("slug", slug)
      .maybeSingle(),
    supabase
      .from("academies")
      .select("id, status, policies_url")
      .eq("slug", slug)
      .maybeSingle(),
  ]);
  if (aError) {
    console.error("[getAcademyDetail:academy]", aError.code, aError.message);
    throw new Error(`getAcademyDetail:academy ${aError.code}`);
  }
  // Un fallo aquí NO es «no existe»: pintarlo como 404 sería la mentira
  // creíble de la regla 10 en una ficha. Se lanza y lo recoge `error.tsx`.
  if (estadoError) {
    console.error("[getAcademyDetail:status]", estadoError.code, estadoError.message);
    throw new Error(`getAcademyDetail:status ${estadoError.code}`);
  }
  if (!a?.id || !a.slug || !a.name) return null;
  if (!estado || estado.status !== "active" || estado.id !== a.id) return null;

  const academy: AcademyDetail = {
    ...mapAcademy(a as Parameters<typeof mapAcademy>[0]),
    policiesUrl: estado.policies_url,
    status: estado.status,
  };

  const { data: tutorRows, error: tutorError } = await supabase
    .from("tutor_profiles")
    .select(
      "profile_id, display_name, avatar_path, headline, bio, rating_avg, rating_count, badges",
    )
    .eq("academy_id", academy.id)
    .eq("approval_status", "approved")
    .order("rating_avg", { ascending: false, nullsFirst: false });
  if (tutorError) {
    console.error("[getAcademyDetail:tutors]", tutorError.code, tutorError.message);
  }

  const ids = (tutorRows ?? []).map((t) => t.profile_id);

  // Sin tutores no hay mentorías ni reseñas que buscar, y un `.in()` con lista
  // vacía es una consulta que siempre vuelve vacía: se ahorran dos viajes.
  if (ids.length === 0) {
    return { academy, tutors: [], products: [], noReservables: [], reviews: [] };
  }

  const [tutors, prods, revs] = await Promise.all([
    withProductFacts(tutorRows ?? []),
    supabase
      .from("products")
      .select(`tutor_id, visibility, academy_id, assignment_mode, ${TUTOR_PRODUCT_SELECT}`)
      // L4 · por la academia y no solo por el tutor: un tutor que llegó a la
      // academia con ofertas independientes no las convierte en de la
      // academia. El `.in` de tutores aprobados se queda: el owner ve por RLS
      // también las de un tutor sin aprobar, que no son oferta.
      .eq("academy_id", academy.id)
      .in("tutor_id", ids)
      .eq("status", "active")
      // Sin filtro de `visibility` A PROPÓSITO: las privadas solo llegan a
      // quien la RLS se las deja ver, y la página las separa.
      .is("group_template_id", null)
      .order("price_amount", { ascending: true }),
    supabase
      .from("reviews")
      .select(REVIEW_SELECT)
      .in("tutor_id", ids)
      .order("created_at", { ascending: false })
      .limit(50),
  ]);

  // Regla 10 · las ofertas son el contenido de la ficha: un fallo va a
  // `error.tsx`, no se pinta como «sin mentorías». Las reseñas sí degradan.
  if (prods.error) {
    console.error("[getAcademyDetail:products]", prods.error.code, prods.error.message);
    throw new Error(`getAcademyDetail:products ${prods.error.code}`);
  }
  if (revs.error) {
    console.error("[getAcademyDetail:reviews]", revs.error.code, revs.error.message);
  }

  // Cada tarjeta lleva su tutor: en una academia la mentoría y quien la imparte
  // son datos distintos, y sin el nombre el alumno no sabe con quién reserva.
  const visibilidad = new Map(
    (prods.data ?? []).map((r) => [r.id, comoVisibilidad(r.visibility)] as const),
  );
  const [conTutor, noReservables] = await Promise.all([
    withTutors(
      (prods.data ?? []).map((r) => ({
        ...mapProductCard(r),
        tutorId: r.tutor_id,
      })),
    ),
    calcularNoReservables(prods.data ?? []),
  ]);
  const products = conTutor.map((p) => ({
    ...p,
    visibility: visibilidad.get(p.id) ?? ("private" as const),
  }));

  return {
    academy,
    tutors,
    products,
    noReservables,
    reviews: (revs.data ?? []).map(mapReview),
  };
});
