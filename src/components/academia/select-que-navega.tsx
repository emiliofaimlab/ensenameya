"use client";

import { useRouter } from "next/navigation";

import { SearchableSelect, type SearchableOption } from "@/components/form/searchable-select";

/**
 * Lote 1 · `SearchableSelect` cuyas opciones son ENLACES: elegir una navega.
 * Para filtros de pantallas de servidor (cada valor es otra lectura), donde
 * los chips dejaban de caber con muchos tutores. El `value` de cada opción es
 * el href ya resuelto (con el `?a=` de «Ver como» incluido).
 */
export function SelectQueNavega({
  id,
  ariaLabel,
  value,
  options,
  placeholder,
  className,
}: {
  id: string;
  ariaLabel: string;
  value: string;
  options: SearchableOption[];
  placeholder?: string;
  className?: string;
}) {
  const router = useRouter();
  return (
    <SearchableSelect
      id={id}
      ariaLabel={ariaLabel}
      value={value}
      options={options}
      onChange={(href) => router.push(href)}
      placeholder={placeholder}
      searchPlaceholder="Buscar tutor…"
      className={className}
      triggerClassName="h-10 rounded-[8px] border border-[#e0e0e0] bg-card px-3 text-[13px]"
    />
  );
}
