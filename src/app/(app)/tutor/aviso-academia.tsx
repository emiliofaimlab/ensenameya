import Image from "next/image";

import { initialsFrom, storageUrl } from "@/lib/catalog/format";
import { cn } from "@/lib/utils";
import { PanelCard, StatusPill } from "@/components/layout/panel-shell";
import type { AcademiaDelTutor } from "@/lib/tutor/mi-academia";

/**
 * L3 · «Das clases con {Academia}» (REQUERIMIENTOS §5), arriba del resumen
 * `/tutor`. Es la misma tarjeta que el aviso de cuenta de esa pantalla
 * (`PanelCard` + título 14/600 + línea 12.5 gris + píldora a la derecha), con
 * el logo de la academia delante como en su tarjeta pública (`academy-card`):
 * el color de marca SOLO en las iniciales, nunca de fondo (lo teclea un humano).
 *
 * Tres estados, y cada uno dice lo que cambia para el tutor:
 *  · activa → quién lleva qué (mentorías, horarios, cobros);
 *  · academia suspendida → que no le van a entrar reservas nuevas;
 *  · dado de baja (RA-17) → que ya no da clases con ella, y que su cuenta
 *    sigue como alumno. Sustituye al «Tu perfil está suspendido» genérico, que
 *    contaría otra historia (la suspensión es de la academia, no de EY).
 */
export function AvisoAcademia({ academia }: { academia: AcademiaDelTutor }) {
  const logo = storageUrl("avatars", academia.logo_path);
  const nombre = academia.academy_name?.trim() || "tu academia";
  const baja = academia.dado_de_baja;
  const suspendida = !baja && academia.academy_status === "suspended";

  return (
    <PanelCard
      className={cn(
        "flex flex-wrap items-center justify-between gap-3",
        (baja || suspendida) && "border-[#f0bfbf]",
      )}
    >
      <div className="flex min-w-0 items-center gap-3">
        <span
          className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-full bg-muted text-sm font-semibold"
          style={{ color: academia.brand_color ?? "var(--color-brand)" }}
        >
          {logo ? (
            <Image
              src={logo}
              alt=""
              width={40}
              height={40}
              className="size-10 object-cover"
              unoptimized
            />
          ) : (
            initialsFrom(nombre)
          )}
        </span>
        <div className="min-w-0">
          <p className="text-sm font-semibold text-[#19191f]">
            {baja ? `Ya no das clases con ${nombre}` : `Das clases con ${nombre}`}
          </p>
          <p className="mt-0.5 text-[12.5px] text-[#6b6b6b]">
            {baja
              ? "La academia te dio de baja. Tu cuenta sigue activa y puedes reservar mentorías como alumno."
              : suspendida
                ? `${nombre} está pausada por ahora: no vas a recibir reservas nuevas. Las clases que ya tienes siguen en tu agenda.`
                : "Tus mentorías, tus horarios y los cobros los lleva la academia. Aquí ves tus reservas y tus próximas sesiones."}
          </p>
        </div>
      </div>
      <StatusPill tone={baja || suspendida ? "red" : "blue"}>
        {baja ? "Dado de baja" : suspendida ? "Academia pausada" : "Tutor de academia"}
      </StatusPill>
    </PanelCard>
  );
}
