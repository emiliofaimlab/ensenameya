import { createClient } from "@/lib/supabase/server";
import { PanelCard, StatusPill } from "@/components/layout/panel-shell";
import { AceptarInvitacion } from "./aceptar-invitacion";

/**
 * L3 · «Te invitaron a una academia», para quien YA tenía cuenta cuando lo
 * invitaron: el aterrizaje automático (L1) solo corre al registrarse, así que
 * sin esta tarjeta la invitación se quedaba esperando para siempre.
 * Lee `mis_invitaciones_academia()` (20261209180100): solo con el correo
 * CONFIRMADO, sin las de academias suspendidas.
 *
 * Server Component autónomo: se monta en `/tutor` y en `/app` con una línea, y
 * no pinta NADA si no hay invitaciones (no ocupa sitio a quien no le toca).
 *
 * · `puede_aceptar = false` → sin botón y con el motivo (RA-03: la cuenta ya es
 *   de un tutor independiente o de otra academia).
 * · `puede_aceptar = true` con `motivo` → el motivo es un AVISO junto al botón
 *   (varias invitaciones de tutor: solo se puede aceptar una).
 *
 * Regla 10: si la consulta falla se dice, no se convierte en «no tienes
 * invitaciones».
 */
const ROL: Record<string, string> = {
  admin: "Administrador",
  student: "Alumno",
  tutor: "Tutor",
};

const QUE_ES: Record<string, string> = {
  admin: "para administrar la academia",
  student: "como alumno",
  tutor: "para dar clases como tutor",
};

export async function InvitacionesAcademia() {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("mis_invitaciones_academia");

  if (error) {
    console.error("[InvitacionesAcademia] mis_invitaciones_academia:", error.code, error.message);
    return (
      <PanelCard>
        <p className="text-[12.5px] text-[#bf3333]">
          No pudimos revisar si tienes invitaciones de academias. Recarga la página.
        </p>
      </PanelCard>
    );
  }
  const invitaciones = data ?? [];
  if (invitaciones.length === 0) return null;

  return (
    <PanelCard className="border-[1.5px] border-brand/40">
      <h2 className="text-base font-semibold text-[#19191f]">
        {invitaciones.length === 1
          ? "Te invitaron a una academia"
          : "Te invitaron a academias"}
      </h2>
      <ul className="mt-2 divide-y divide-[#e0e0e0]">
        {invitaciones.map((i) => {
          const academia = i.academy_name?.trim() || "Una academia";
          return (
            <li
              key={i.member_id}
              className="flex flex-wrap items-center justify-between gap-3 py-3 last:pb-0"
            >
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="text-[13px] font-medium text-[#19191f]">{academia}</span>
                  <StatusPill tone="blue">{ROL[i.rol] ?? i.rol}</StatusPill>
                </span>
                <span className="mt-0.5 block text-xs text-[#6b6b6b]">
                  Te invitó {QUE_ES[i.rol] ?? "a unirte"}.
                </span>
                {i.motivo ? (
                  <span
                    className={
                      i.puede_aceptar
                        ? "mt-1 block text-xs text-[#9a6b00]"
                        : "mt-1 block text-xs text-[#bf3333]"
                    }
                  >
                    {i.motivo}
                  </span>
                ) : null}
              </span>
              {i.puede_aceptar ? (
                <AceptarInvitacion memberId={i.member_id} academia={academia} />
              ) : (
                <StatusPill tone="gray">No disponible</StatusPill>
              )}
            </li>
          );
        })}
      </ul>
    </PanelCard>
  );
}
