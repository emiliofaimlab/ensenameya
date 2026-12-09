/**
 * Los campos de RA-06 que edita `/academia/perfil`: la MISMA lista blanca que
 * `academia_proponer_perfil` y `admin_resolver_cambios_academia`
 * (`20261209160100`). Fuera del fichero `"use client"` a propósito: la página
 * (servidor) la recorre, y un array importado de un módulo de cliente llega
 * como referencia, no como array.
 */
export const CAMPOS_PERFIL = [
  "name",
  "tagline",
  "description",
  "logo_path",
  "cover_path",
  "brand_color",
  "website",
  "policies_url",
] as const;

export type CampoPerfil = (typeof CAMPOS_PERFIL)[number];

/** En texto: vacío = NULL al aprobar. */
export type PerfilAcademia = Record<CampoPerfil, string>;
