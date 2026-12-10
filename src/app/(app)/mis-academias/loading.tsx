import { PanelShell } from "@/components/layout/panel-shell";
import { PageLoading } from "@/components/layout/page-loading";

/**
 * La espera de `/mis-academias`. Pantalla de ALUMNO, como «Mis reservas»: su
 * menú es el de alumno siempre, así que aquí sí se pinta (no hay cookie de
 * panel que adivinar).
 */
export default function MisAcademiasLoading() {
  return (
    <PanelShell>
      <div>
        <h1 className="text-[28px] font-bold tracking-tight text-[#19191f]">
          Mis academias
        </h1>
        <p className="mt-1 text-[13px] text-[#6b6b6b]">
          Las academias en las que estás inscrito y sus mentorías para alumnos.
        </p>
      </div>
      <PageLoading />
    </PanelShell>
  );
}
