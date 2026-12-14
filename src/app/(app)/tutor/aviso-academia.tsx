import Image from "next/image";

import { initialsFrom, storageUrl } from "@/lib/catalog/format";
import { createClient } from "@/lib/supabase/server";
import { StatusPill } from "@/components/layout/panel-shell";
import type { AcademiaDelTutor } from "@/lib/tutor/mi-academia";

/**
 * Banner «Bienvenido a tu perfil en {Academia}» (Lote 1, reunión 11-dic).
 * Arriba de TODAS las páginas de `/tutor` del tutor de academia: lo monta
 * `(app)/layout.tsx` junto a `TutorDeAcademiaProvider`, detrás de
 * `SoloEnRutasDeTutor`. Antes era una tarjeta solo en el resumen.
 *
 * Logo + nombre sobre la PORTADA de la academia. El color de marca sigue
 * SOLO en las iniciales, nunca de fondo (lo teclea un humano). Sin portada
 * (o academia no activa: la RLS de `academies` solo enseña las activas), un
 * degradado de EY.
 *
 * Tres estados, y cada uno dice lo que cambia para el tutor:
 *  · activa → quién lleva qué (mentorías, horarios, cobros);
 *  · academia suspendida → que no le van a entrar reservas nuevas;
 *  · dado de baja (RA-17) → que ya no da clases con ella, y que su cuenta
 *    sigue como alumno.
 */
export function AvisoAcademia({
  academia,
  portada,
}: {
  academia: AcademiaDelTutor;
  portada: string | null;
}) {
  const logo = storageUrl("avatars", academia.logo_path);
  const nombre = academia.academy_name?.trim() || "tu academia";
  const baja = academia.dado_de_baja;
  const suspendida = !baja && academia.academy_status === "suspended";

  return (
    <div className="bg-muted pt-6">
      <div className="mx-auto w-full max-w-[1280px] px-4 sm:px-6 lg:px-10">
        <section
          aria-label={`Academia ${nombre}`}
          className="relative isolate flex min-h-[148px] flex-wrap items-center justify-between gap-4 overflow-hidden rounded-[14px] bg-gradient-to-r from-[#0066cc] to-[#0080ff] px-6 py-6"
        >
          {portada ? (
            <Image src={portada} alt="" fill unoptimized className="-z-10 object-cover" />
          ) : null}
          {/* Velo para que el texto blanco se lea sobre cualquier portada. */}
          <div aria-hidden className="absolute inset-0 -z-10 bg-gradient-to-r from-black/65 via-black/40 to-black/10" />

          <div className="flex min-w-0 items-center gap-4">
            <span
              className="grid size-16 shrink-0 place-items-center overflow-hidden rounded-full bg-white text-lg font-semibold ring-2 ring-white/80"
              style={{ color: academia.brand_color ?? "var(--color-brand)" }}
            >
              {logo ? (
                <Image src={logo} alt="" width={64} height={64} className="size-16 object-cover" unoptimized />
              ) : (
                initialsFrom(nombre)
              )}
            </span>
            <div className="min-w-0 text-white">
              <p className="text-xl font-semibold leading-tight">
                {baja ? `Ya no das clases con ${nombre}` : `Bienvenido a tu perfil en ${nombre}`}
              </p>
              <p className="mt-1 max-w-[640px] text-[13px] text-white/85">
                {baja
                  ? "La academia te dio de baja. Tu cuenta sigue activa y puedes reservar mentorías como alumno."
                  : suspendida
                    ? `${nombre} está pausada por ahora: no vas a recibir reservas nuevas. Las clases que ya tienes siguen en tu agenda.`
                    : "Tus mentorías, tus horarios y los cobros los lleva la academia. Aquí ves tus clases y tus próximas sesiones."}
              </p>
            </div>
          </div>
          <StatusPill tone={baja || suspendida ? "red" : "blue"}>
            {baja ? "Dado de baja" : suspendida ? "Academia pausada" : "Tutor de academia"}
          </StatusPill>
        </section>
      </div>
    </div>
  );
}

/**
 * La portada sale de `academies` (la RPC del tutor no la trae, y tocarla es
 * esquema). Va en `Suspense` con el banner sin portada de fallback: no
 * retiene la pantalla ni la mueve. Un fallo se queda en el degradado.
 */
export async function AvisoAcademiaConPortada({ academia }: { academia: AcademiaDelTutor }) {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("academies")
    .select("cover_path")
    .eq("id", academia.academy_id)
    .maybeSingle();
  if (error) console.error("[AvisoAcademia] portada:", error.code, error.message);
  return <AvisoAcademia academia={academia} portada={storageUrl("avatars", data?.cover_path ?? null)} />;
}
