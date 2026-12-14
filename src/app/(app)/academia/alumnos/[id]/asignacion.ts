/**
 * L3 · A3b · lo que comparten «Asignar horario» y la lista de asignaciones.
 * Puro: lo usan la página (servidor) y los formularios (cliente).
 */

/** Un conflicto de `asignacion_conflictos` (20261209180000), tal cual lo devuelve la RPC. */
export type Conflicto = { inicio: string; motivo: string };

/** `motivo` de la RPC → lo que lee la academia. */
export const MOTIVO_CONFLICTO: Record<string, string> = {
  pasada: "Ya pasó",
  dia_libre: "El tutor tiene ese día libre",
  fuera_de_agenda: "Fuera del horario del tutor",
  choque_tutor: "El tutor ya tiene otra clase a esa hora",
  choque_alumno: "El alumno ya tiene otra clase a esa hora",
};

export const motivoLegible = (m: string) => MOTIVO_CONFLICTO[m] ?? "No se puede a esa hora";

/** Hoy (`YYYY-MM-DD`) en la zona de quien mira, no en UTC: de noche en LatAm
 *  `toISOString()` ya es mañana y el `min` del calendario se come el día. */
export const hoyEn = (tz: string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(
    new Date(),
  );

/** Una oferta que se puede asignar (de `academia_ofertas`, ya filtrada). */
export type OfertaAsignable = {
  id: string;
  title: string;
  tutorName: string | null;
  pricingModel: string;
  priceAmount: number;
  currency: string;
  packageNumSessions: number | null;
  sessionDurationMin: number;
};

/** RA-24 · de `academia_ofertas`, solo las «La asigna la academia», activas y 1:1. */
export function ofertasAsignables(
  rows: {
    id: string;
    title: string;
    tutor_name: string | null;
    assignment_mode: string | null;
    status: string;
    pricing_model: string;
    price_amount: number | null;
    currency: string;
    package_num_sessions: number | null;
    session_duration_min: number;
  }[],
): OfertaAsignable[] {
  return rows
    .filter((o) => o.assignment_mode === "assigned" && o.status === "active" && o.pricing_model !== "group")
    .map((o) => ({
      id: o.id,
      title: o.title,
      tutorName: o.tutor_name,
      pricingModel: o.pricing_model,
      priceAmount: Number(o.price_amount ?? 0),
      currency: o.currency,
      packageNumSessions: o.package_num_sessions,
      sessionDurationMin: o.session_duration_min,
    }));
}

/** Una asignación del alumno: `academia_asistencia` + sus sesiones futuras. */
export type Asignacion = {
  bookingId: string;
  title: string;
  status: string;
  totalAmount: number;
  currency: string;
  sesiones: number;
  completadas: number;
  ausencias: number;
  canceladas: number;
  pendientes: number;
  primera: string | null;
  ultima: string | null;
  /** Sesiones `scheduled` con inicio futuro: las únicas que se mueven o cancelan. */
  futuras: { id: string; startAt: string }[];
  /** Si no se pudieron leer las sesiones: las acciones se apagan con un aviso. */
  sinSesiones: boolean;
};

/** Sesiones ni futuras ni canceladas (dadas, ausentes, en curso o pasadas sin
 *  cerrar). La misma cuenta que `v_todas` de `academia_editar_asignacion`: con
 *  alguna, cancelar todo lo futuro NO es la asignación entera. */
export const yaTocadas = (a: Asignacion) => a.sesiones - a.canceladas - a.futuras.length;

/** Estados en los que la RPC deja editar una asignación. */
export const EDITABLE = new Set(["pending_payment", "pending_acceptance", "confirmed", "in_progress"]);

/**
 * Hora de pared en una zona → instante UTC (ISO). Sin librería: se adivina con
 * UTC y se corrige por el desfase de la zona en ese instante, dos veces para
 * caer bien en los cambios de horario de verano.
 */
export function paredAUtc(fecha: string, hora: string, zona: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(fecha);
  const h = /^(\d{2}):(\d{2})$/.exec(hora);
  if (!m || !h) return null;
  const objetivo = Date.UTC(+m[1], +m[2] - 1, +m[3], +h[1], +h[2]);
  const desfase = (t: number) => {
    const p = Object.fromEntries(
      new Intl.DateTimeFormat("en-US", {
        timeZone: zona,
        hourCycle: "h23",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      })
        .formatToParts(new Date(t))
        .map((x) => [x.type, x.value]),
    );
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) - t;
  };
  try {
    let t = objetivo - desfase(objetivo);
    t = objetivo - desfase(t);
    return new Date(t).toISOString();
  } catch {
    return null;
  }
}
