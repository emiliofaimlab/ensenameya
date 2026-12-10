import { PanelCard, PanelCardTitle } from "@/components/layout/panel-shell";
import { cn } from "@/lib/utils";

const WEEKDAY_HEAD = ["L", "M", "M", "J", "V", "S", "D"];

/**
 * Calendario del mes ACTUAL de `/tutor/availability` (194:107): azul = weekday
 * con regla activa; ámbar = fecha con excepción. Server-render puro: pinta el
 * estado, no navega meses.
 *
 * L2 · salió de `page.tsx` tal cual, sin cambiar una clase, para que
 * `/academia/horarios` pinte EXACTAMENTE la misma tarjeta (no hay Figma de
 * academias: el portal copia al panel del tutor).
 */
export function CalendarioDelMes({
  rules,
  exceptions,
  id,
  className,
}: {
  rules: { weekday: number; is_active: boolean }[];
  exceptions: { date: string }[];
  id?: string;
  className?: string;
}) {
  const activeWeekdays = new Set(
    rules.filter((r) => r.is_active).map((r) => r.weekday),
  );
  const exceptionDates = new Set(exceptions.map((x) => x.date));

  const now = new Date();
  const monthLabel = now.toLocaleDateString("es", {
    month: "long",
    year: "numeric",
  });
  const first = new Date(now.getFullYear(), now.getMonth(), 1);
  const offset = (first.getDay() + 6) % 7; // rejilla que empieza en lunes
  const total = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const cells: (Date | null)[] = [
    ...Array.from({ length: offset }, () => null),
    ...Array.from(
      { length: total },
      (_, i) => new Date(now.getFullYear(), now.getMonth(), i + 1),
    ),
  ];
  const iso = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

  return (
    <PanelCard id={id} className={className}>
      <PanelCardTitle className="first-letter:uppercase">
        Calendario · {monthLabel}
      </PanelCardTitle>
      <div className="mt-4 grid grid-cols-7 gap-1.5 text-center">
        {WEEKDAY_HEAD.map((d, i) => (
          <span key={i} className="text-xs text-[#6b6b6b]">
            {d}
          </span>
        ))}
        {cells.map((d, i) => {
          if (!d) return <span key={`x${i}`} />;
          const hasRule = activeWeekdays.has(d.getDay());
          const hasExc = exceptionDates.has(iso(d));
          return (
            <span
              key={iso(d)}
              className={cn(
                "grid h-9 place-items-center rounded-[8px] border border-[#e0e0e0] text-xs font-medium",
                hasExc
                  ? "bg-[#faedcc] text-[#a67314]"
                  : hasRule
                    ? "bg-[#dbedff] text-brand"
                    : "bg-card text-[#595959]",
              )}
            >
              {d.getDate()}
            </span>
          );
        })}
      </div>
      <div className="mt-4 flex gap-4 text-xs text-[#6b6b6b]">
        <span className="flex items-center gap-1.5">
          <span className="size-2 rounded-full bg-brand" />
          Disponible
        </span>
        <span className="flex items-center gap-1.5">
          <span className="size-2 rounded-full bg-[#a67314]" />
          Excepción
        </span>
      </div>
    </PanelCard>
  );
}
