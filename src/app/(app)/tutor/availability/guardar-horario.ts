/**
 * L2 · RA-14 · el contrato entre los gestores de horario (`AvailabilityManager`,
 * `ExceptionsManager`) y quien escribe la agenda cuando NO es el propio tutor.
 *
 * Sin la prop `guardar`, los gestores escriben las tablas directamente con la
 * sesión del tutor, como siempre (tutor independiente). Con ella —el portal de
 * la academia, `/academia/horarios`— le pasan los cambios a esta función, que
 * los manda a `/api/academia/horarios` → `academia_guardar_horario`
 * (`20261209170000`). La forma de `CambiosHorario` ES la de `p_cambios`:
 *
 *   reglas             con `id` → UPDATE de esa franja; sin `id` → INSERT
 *   reglas_borrar      ids a borrar (arrastran sus enlaces a ofertas)
 *   excepciones        con `id` → UPDATE; sin `id` → INSERT
 *   excepciones_borrar ids a borrar
 *
 * ⚠️ Operaciones sueltas, NUNCA «estado completo + diff»: con dos pestañas
 * abiertas un diff borraría lo que la otra acaba de crear (cabecera de la
 * migración).
 *
 * Puro y sin `"use client"`: lo importan los gestores (cliente) y el Route
 * Handler (servidor).
 */

export type ReglaCambio = {
  id?: string;
  weekday: number;
  start_time: string;
  end_time: string;
  is_active?: boolean;
};

export type ExcepcionCambio = {
  id?: string;
  date: string;
  type: "block" | "open";
  start_time?: string | null;
  end_time?: string | null;
  reason?: string | null;
};

export type CambiosHorario = {
  reglas?: ReglaCambio[];
  reglas_borrar?: string[];
  excepciones?: ExcepcionCambio[];
  excepciones_borrar?: string[];
};

/** Devuelve `null` si se guardó, o el mensaje que hay que enseñar. */
export type GuardarHorario = (cambios: CambiosHorario) => Promise<string | null>;
