"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { cn } from "@/lib/utils";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export type Grupo = { id: string; name: string; alumnos: number };

/**
 * Reunión 11-dic · grupos de alumnos («5.º B»). Chips para filtrar la lista,
 * crear uno, y renombrar o borrar el que está elegido. Escribe por RPC
 * (`academia_guardar_grupo` / `academia_borrar_grupo`), que ponen la puerta.
 */
export function Grupos({
  academyId,
  grupos,
  actual,
  enlace,
  total,
  sinGrupo,
}: {
  academyId: string;
  grupos: Grupo[];
  /** id del grupo filtrado, `sin-grupo`, o null (todos). */
  actual: string | null;
  /** `?g=` ya con el `?a=` de «Ver como»: lo resuelve el servidor. */
  enlace: Record<string, string>;
  total: number;
  sinGrupo: number;
}) {
  const router = useRouter();
  const [nuevo, setNuevo] = useState("");
  const [busy, setBusy] = useState(false);
  const elegido = grupos.find((g) => g.id === actual) ?? null;

  async function guardar(id: string | null, nombre: string) {
    if (!nombre.trim()) return;
    setBusy(true);
    const { error } = await createClient().rpc("academia_guardar_grupo", {
      p_academy: academyId,
      p_id: id as string,
      p_nombre: nombre.trim(),
    });
    setBusy(false);
    if (error) {
      toast.error(error.code === "23505" ? "Ya tienes un grupo con ese nombre." : "No se pudo guardar el grupo.");
      return;
    }
    setNuevo("");
    router.refresh();
  }

  async function borrar(g: Grupo) {
    if (!confirm(`¿Borrar el grupo «${g.name}»? Sus alumnos quedan sin grupo.`)) return;
    setBusy(true);
    const { error } = await createClient().rpc("academia_borrar_grupo", { p_academy: academyId, p_id: g.id });
    setBusy(false);
    if (error) {
      toast.error("No se pudo borrar el grupo.");
      return;
    }
    router.push(enlace.todos);
    router.refresh();
  }

  const chip = (href: string, on: boolean, texto: string) => (
    <Link
      key={href}
      href={href}
      className={cn(
        "inline-flex h-9 items-center rounded-full border px-4 text-[13px] transition-colors",
        on
          ? "border-brand bg-brand font-semibold text-white"
          : "border-[#e0e0e0] bg-card text-[#6b6b6b] hover:border-brand hover:text-brand",
      )}
    >
      {texto}
    </Link>
  );

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        {chip(enlace.todos, actual === null, `Todos (${total})`)}
        {grupos.map((g) => chip(enlace[g.id], actual === g.id, `${g.name} (${g.alumnos})`))}
        {sinGrupo > 0 && grupos.length > 0
          ? chip(enlace["sin-grupo"], actual === "sin-grupo", `Sin grupo (${sinGrupo})`)
          : null}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void guardar(null, nuevo);
        }}
        className="flex flex-wrap gap-2"
      >
        <label htmlFor="grupo-nuevo" className="sr-only">Nombre del grupo nuevo</label>
        <Input
          id="grupo-nuevo"
          value={nuevo}
          onChange={(e) => setNuevo(e.target.value)}
          placeholder="Nuevo grupo, p. ej. 5.º B"
          maxLength={60}
          disabled={busy}
          className="h-9 max-w-[240px]"
        />
        <Button type="submit" variant="outline" disabled={busy || !nuevo.trim()} className="h-9">
          Crear grupo
        </Button>
        {elegido ? (
          <>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              className="h-9"
              onClick={() => {
                const n = prompt("Nuevo nombre del grupo", elegido.name);
                if (n && n.trim() !== elegido.name) void guardar(elegido.id, n);
              }}
            >
              Renombrar «{elegido.name}»
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              className="h-9 text-[#bf3333]"
              onClick={() => void borrar(elegido)}
            >
              Borrar grupo
            </Button>
          </>
        ) : null}
      </form>
    </div>
  );
}
