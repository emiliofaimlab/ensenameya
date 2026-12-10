"use client";

import { useSearchParams } from "next/navigation";

import { PanelShell } from "@/components/layout/panel-shell";
import { ACADEMIA_ITEMS } from "@/components/layout/app-sidebar";
import { PageLoading } from "@/components/layout/page-loading";
import { queryVerComo } from "@/components/academia/enlaces";

/**
 * L7 · el esqueleto de carga del portal, CON su menú y con el `?a=<id>` de
 * «Ver como» pegado a los enlaces. Un `loading.tsx` no recibe `searchParams`,
 * así que la query se lee aquí, en cliente: sin ella, el admin de EY que
 * pulsaba el menú mientras cargaba salía del contexto y la guarda lo devolvía
 * a su panel. Solo pinta: la puerta sigue siendo `requireAcademiaPropia()`.
 */
export function CargaConMenu() {
  const a = useSearchParams().get("a");
  return (
    <PanelShell items={ACADEMIA_ITEMS} hrefQuery={queryVerComo(a)}>
      <PageLoading />
    </PanelShell>
  );
}
