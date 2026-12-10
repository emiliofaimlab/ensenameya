"use client";

import { useCallback } from "react";

import type { Rule } from "@/lib/availability";
import { AvailabilityManager } from "@/app/(app)/tutor/availability/availability-manager";
import {
  ExceptionsManager,
  type Exception,
} from "@/app/(app)/tutor/availability/exceptions-manager";
import type {
  CambiosHorario,
  GuardarHorario,
} from "@/app/(app)/tutor/availability/guardar-horario";

/**
 * L2 · RA-14 · el `guardar` de los gestores del tutor cuando quien escribe es
 * la academia: `POST /api/academia/horarios` → `academia_guardar_horario`.
 *
 * Vive en un componente de cliente porque una función no cruza de servidor a
 * cliente como prop: la página pasa los ids y aquí se arma la función.
 */
function useGuardarHorario(academyId: string, tutorId: string): GuardarHorario {
  return useCallback(
    async (cambios: CambiosHorario) => {
      const res = await fetch("/api/academia/horarios", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ academyId, tutorId, cambios }),
      }).catch(() => null);
      if (res?.ok) return null;
      const json = (await res?.json().catch(() => null)) as { error?: string } | null;
      return json?.error ?? "No pudimos guardar el horario. Inténtalo de nuevo.";
    },
    [academyId, tutorId],
  );
}

/** «Horario semanal» del tutor elegido: el gestor del tutor, tal cual, con `guardar`. */
export function HorarioSemanalDeAcademia({
  academyId,
  tutorId,
  rules,
}: {
  academyId: string;
  tutorId: string;
  rules: Rule[];
}) {
  const guardar = useGuardarHorario(academyId, tutorId);
  return (
    <AvailabilityManager
      titulo="Horario semanal"
      userId={tutorId}
      rules={rules}
      guardar={guardar}
      vacio="Este tutor todavía no tiene horarios. Agrega al menos uno para que puedan reservarle."
    />
  );
}

/** «Excepciones» del tutor elegido: bloqueos y horas extra, con `guardar`. */
export function ExcepcionesDeAcademia({
  academyId,
  tutorId,
  exceptions,
}: {
  academyId: string;
  tutorId: string;
  exceptions: Exception[];
}) {
  const guardar = useGuardarHorario(academyId, tutorId);
  return (
    <ExceptionsManager
      titulo="Excepciones"
      userId={tutorId}
      exceptions={exceptions}
      guardar={guardar}
      vacio="Sin excepciones. Bloquea un día libre o abre un horario extra puntual."
    />
  );
}
