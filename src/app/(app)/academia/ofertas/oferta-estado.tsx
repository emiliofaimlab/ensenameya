"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { EyeIcon, MoreHorizontalIcon } from "lucide-react";

// De `panel-controls` y no de `panel-shell`: esto es cliente (mismo motivo que
// `tutor/products/product-status-actions.tsx`).
import { PanelIconButton } from "@/components/layout/panel-controls";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

type Estado = "draft" | "active" | "paused" | "archived";

type Accion = {
  label: string;
  to: "active" | "paused" | "archived";
  done: string;
  confirm?: string;
};

/**
 * La matriz de `product-status-actions.tsx` (`ACTIONS`), que es también la de
 * `academia_estado_oferta` (20261209170100): `archived` es terminal.
 */
const ACCIONES: Record<Estado, Accion[]> = {
  draft: [
    { label: "Publicar", to: "active", done: "Oferta publicada." },
    {
      label: "Descartar",
      to: "archived",
      done: "Borrador descartado.",
      confirm: "¿Descartar este borrador? Es definitivo.",
    },
  ],
  active: [
    { label: "Pausar", to: "paused", done: "Oferta pausada. Las reservas hechas siguen en pie." },
    {
      label: "Archivar",
      to: "archived",
      done: "Oferta archivada.",
      confirm: "¿Archivar? Es definitivo, no se reactiva.",
    },
  ],
  paused: [
    { label: "Reanudar", to: "active", done: "Oferta reanudada." },
    {
      label: "Archivar",
      to: "archived",
      done: "Oferta archivada.",
      confirm: "¿Archivar? Es definitivo, no se reactiva.",
    },
  ],
  archived: [],
};

/**
 * El «···» de cada oferta en `/academia/ofertas`. Copia el menú del tutor
 * (`ProductStatusActions`) sin «Compartir» ni «Duplicar»: el cambio de estado
 * va por `/api/academia/ofertas/estado` → `academia_estado_oferta`, que vuelve
 * a mirar RA-22, el permiso de públicas y el tutor activo al publicar.
 */
export function OfertaEstado({
  academyId,
  productId,
  title,
  status,
}: {
  academyId: string;
  productId: string;
  /** Solo para la etiqueta: con varias filas hay varios «Más acciones». */
  title: string;
  status: Estado;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const acciones = ACCIONES[status] ?? [];

  async function run(a: Accion) {
    if (a.confirm && !window.confirm(a.confirm)) return;
    setBusy(true);
    const res = await fetch("/api/academia/ofertas/estado", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ academyId, productId, estado: a.to }),
    }).catch(() => null);
    setBusy(false);
    if (!res?.ok) {
      const body = (await res?.json().catch(() => null)) as { error?: string } | null;
      toast.error(body?.error ?? "No se pudo actualizar la oferta. Revisa tu conexión.");
      return;
    }
    toast.success(a.done);
    router.refresh();
  }

  return (
    <DropdownMenu>
      <PanelIconButton asChild label={`Más acciones: ${title}`}>
        <DropdownMenuTrigger disabled={busy} className="disabled:opacity-50">
          <MoreHorizontalIcon aria-hidden className="size-4" />
        </DropdownMenuTrigger>
      </PanelIconButton>
      <DropdownMenuContent align="end" className="w-56">
        {/* La ficha pública solo existe para las activas (mismo criterio y
            mismo `aria-disabled` que el menú del tutor). */}
        {status === "active" ? (
          <DropdownMenuItem asChild>
            <Link href={`/mentorias/${productId}`}>
              <EyeIcon aria-hidden />
              Ver como alumno
            </Link>
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem
            aria-disabled="true"
            onSelect={(e) => e.preventDefault()}
            className="cursor-not-allowed opacity-50 focus:bg-transparent"
          >
            <EyeIcon aria-hidden />
            <span>
              Ver como alumno
              <span className="block text-xs text-muted-foreground">
                Disponible cuando la oferta esté activa
              </span>
            </span>
          </DropdownMenuItem>
        )}
        {acciones.length ? <DropdownMenuSeparator /> : null}
        {acciones.map((a) => (
          <DropdownMenuItem
            key={a.label}
            disabled={busy}
            variant={a.to === "archived" ? "destructive" : "default"}
            onSelect={() => void run(a)}
          >
            {a.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
