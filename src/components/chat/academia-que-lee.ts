"use client";

import { useEffect, useState } from "react";

import { createClient } from "@/lib/supabase/client";

/**
 * RA-19 · ¿HAY UNA ACADEMIA LEYENDO ESTE HILO?
 *
 * La academia lee —solo lee— los chats de sus tutores con sus alumnos
 * (`academia_conversaciones` / `academia_mensajes`, `20261209170100`). Lo que
 * se lee sin avisar es espiar, así que los DOS lados del hilo tienen que verlo
 * escrito: «{Academia} puede ver esta conversación».
 *
 * Se resuelve con UNA llamada a la RPC `academia_que_lee(p_conversation)`
 * (`20261209170500`), `security definer`, desde el cliente del navegador y sin
 * `service_role` (regla 3). Solo responde a un PARTICIPANTE del hilo y tiene el
 * MISMO ALCANCE que `academia_conversaciones`: el TUTOR del hilo es de la
 * academia, sin mirar su `approval_status`, y la academia tiene dueño y no está
 * suspendida (que es cuando `academia_puerta` la deja leer). Con eso queda
 * cerrado el hueco de la vía anterior por `tutor_profiles`: al alumno de un
 * tutor `suspended` o en revisión no le llegaba el aviso mientras la academia
 * seguía leyendo.
 *
 * ⚠️ Si el tutor de academia es el ALUMNO del hilo, la academia no lo ve y aquí
 * no se avisa — a propósito, mismo alcance que la RPC de la academia.
 *
 * Nombre → hay aviso con ese nombre. `null` → no lee nadie. Error → se registra
 * en consola y no se avisa (no hay forma de saberlo sin la RPC).
 *
 * `tutorId` se queda en la firma por `chat-thread.tsx`, que lo usa solo para el
 * respaldo «Tu academia» cuando falta el nombre; la RPC siempre lo trae, así
 * que ya no se resuelve y vale `null`.
 */
export function useAcademiaQueLee(conversationId: string | null): {
  /** `true` si una academia puede leer este hilo. */
  hay: boolean;
  /** Nombre de la academia, o `null` si no la hay. */
  nombre: string | null;
  /** Ya no se resuelve (ver cabecera): siempre `null`. */
  tutorId: string | null;
} {
  const [estado, setEstado] = useState<{
    id: string | null;
    hay: boolean;
    nombre: string | null;
  }>({ id: null, hay: false, nombre: null });

  useEffect(() => {
    if (!conversationId) return;
    let cancelado = false;

    void (async () => {
      const supabase = createClient();
      const { data, error } = await supabase.rpc("academia_que_lee", {
        p_conversation: conversationId,
      });
      if (error) {
        console.error("[chat/RA-19] academia_que_lee:", error.code, error.message);
      }
      const nombre = error ? null : data?.trim() || null;
      if (!cancelado) {
        setEstado({ id: conversationId, hay: nombre !== null, nombre });
      }
    })();

    return () => {
      cancelado = true;
    };
  }, [conversationId]);

  // Un estado de OTRO hilo (la bandeja reutiliza el componente) no vale.
  if (!conversationId || estado.id !== conversationId) {
    return { hay: false, nombre: null, tutorId: null };
  }
  return { hay: estado.hay, nombre: estado.nombre, tutorId: null };
}
