"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
// Las mismas clases de etiqueta que los campos del panel del tutor: se importan,
// no se copian, para que no se separen.
import { LABEL } from "../../tutor/products/asistente/estilos";

/** Lo que devuelve `/api/academia/alumnos` cuando sale bien. */
type Respuesta = {
  resultado: {
    vinculados: string[];
    invitados: string[];
    invalidos: string[];
    ya_estaban: string[];
  };
  correos: { enviados: number; sinCorreo: string[]; sinCredencial: boolean };
};

const TOPE = 200;
const TANDA = 25;

/**
 * A3 · §5 Alumnos · «Agregar»: un correo por línea → `academia_invitar_alumnos`
 * (por `/api/academia/alumnos`, que además manda NTF-42 a los que no tienen
 * cuenta). Debajo, el resumen de lo que pasó con cada grupo de correos.
 *
 * Se aceptan también comas y punto y coma: quien pega una columna de una hoja
 * de cálculo trae saltos de línea, pero quien copia de un correo trae comas.
 * La validación de verdad (formato, tope de 200, minúsculas) es de la RPC.
 */
export function AgregarAlumnos({ academyId }: { academyId: string }) {
  const router = useRouter();
  const [texto, setTexto] = useState("");
  const [busy, setBusy] = useState(false);
  const [resumen, setResumen] = useState<Respuesta | null>(null);

  const correos = [
    ...new Set(
      texto
        .split(/[\n,;]+/)
        .map((x) => x.trim().toLowerCase())
        .filter(Boolean),
    ),
  ];

  async function agregar(e: React.FormEvent) {
    e.preventDefault();
    if (correos.length === 0) return;
    setBusy(true);
    // En tandas: el handler manda NTF-42 en serie (Resend) y tiene un tope de
    // 60 s. Con 200 correos de una vez no llegaba; con 25 sobra margen.
    const total: Respuesta = {
      resultado: { vinculados: [], invitados: [], invalidos: [], ya_estaban: [] },
      correos: { enviados: 0, sinCorreo: [], sinCredencial: false },
    };
    let fallo: string | null = null;
    let pendientes: string[] = [];
    for (let i = 0; i < correos.length; i += TANDA) {
      const tanda = correos.slice(i, i + TANDA);
      // Sin red, `fetch` lanza: sin el `catch` el botón se quedaba en
      // «Agregando…» para siempre.
      const res = await fetch("/api/academia/alumnos", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ academyId, emails: tanda }),
      }).catch(() => null);
      const body = (res ? await res.json().catch(() => ({})) : {}) as Partial<Respuesta> & {
        error?: string;
      };
      if (!res?.ok || !body.resultado || !body.correos) {
        fallo = body.error ?? "No pudimos agregar a los alumnos.";
        pendientes = correos.slice(i);
        break;
      }
      for (const k of ["vinculados", "invitados", "invalidos", "ya_estaban"] as const) {
        total.resultado[k].push(...body.resultado[k]);
      }
      total.correos.enviados += body.correos.enviados;
      total.correos.sinCorreo.push(...body.correos.sinCorreo);
      total.correos.sinCredencial ||= body.correos.sinCredencial;
    }
    setBusy(false);
    if (fallo && pendientes.length === correos.length) {
      toast.error(fallo);
      return;
    }
    setResumen(total);
    // Lo que no entró (correos mal escritos, o la tanda que falló) se queda en
    // la caja para corregirlo o reintentarlo; el resto ya está en la lista.
    setTexto([...total.resultado.invalidos, ...pendientes].join("\n"));
    if (fallo) toast.error(`${fallo} Quedaron ${pendientes.length} correos en la caja para reintentar.`);
    else toast.success("Lista actualizada.");
    router.refresh();
  }

  return (
    <div>
      <form onSubmit={agregar} className="mt-3.5 grid gap-1.5">
        <Label htmlFor="correos-alumnos" className={LABEL}>
          Correos de los alumnos (uno por línea)
        </Label>
        <Textarea
          id="correos-alumnos"
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          rows={5}
          placeholder={"ana@ejemplo.com\nluis@ejemplo.com"}
          className="rounded-[8px] px-3.5 placeholder:text-[#8c8c8c]"
        />
        <p className="text-xs text-[#6b6b6b]">
          Si el correo ya tiene cuenta en Enséñame Ya, entra a tu lista al
          momento. Si no, le enviamos una invitación y entra cuando se registre
          con ese correo. Hasta {TOPE} correos por vez.
        </p>
        <div className="mt-1.5 flex flex-wrap items-center gap-3">
          <Button
            type="submit"
            disabled={busy || correos.length === 0 || correos.length > TOPE}
            className="h-10 rounded-[8px] px-5 text-[13px]"
          >
            {busy
              ? "Agregando…"
              : correos.length > 1
                ? `Agregar ${correos.length} alumnos`
                : "Agregar alumnos"}
          </Button>
          {correos.length > TOPE ? (
            <p className="text-[12.5px] text-[#bf3333]">
              Son {correos.length} correos: agrega como máximo {TOPE} por vez.
            </p>
          ) : null}
        </div>
      </form>

      {resumen ? <Resumen r={resumen} /> : null}
    </div>
  );
}

/** El resumen del último lote: una línea por grupo, solo los que tienen algo. */
function Resumen({ r }: { r: Respuesta }) {
  const { vinculados, invitados, invalidos, ya_estaban } = r.resultado;
  const { enviados, sinCorreo, sinCredencial } = r.correos;

  const filas: { titulo: string; detalle: string; correos: string[] }[] = [
    {
      titulo: "Vinculados",
      detalle: "Ya tenían cuenta: están en tu lista y les avisamos por correo.",
      correos: vinculados,
    },
    {
      titulo: "Invitados",
      detalle: sinCredencial
        ? "No tienen cuenta todavía. En este entorno no se envían correos: entran a tu lista cuando se registren con ese correo."
        : `No tienen cuenta todavía. Enviamos ${enviados} ${enviados === 1 ? "invitación" : "invitaciones"}; entran a tu lista cuando se registren con ese correo.`,
      correos: invitados,
    },
    {
      titulo: "Ya estaban",
      detalle: "Ya estaban en tu lista o invitados. No reenviamos la invitación.",
      correos: ya_estaban,
    },
    {
      titulo: "Correos inválidos",
      detalle: "No tienen forma de correo. Los dejamos en la caja para que los corrijas.",
      correos: invalidos,
    },
  ].filter((f) => f.correos.length > 0);

  return (
    <div className="mt-4 border-t border-[#e0e0e0] pt-3">
      <ul className="divide-y divide-[#e0e0e0]">
        {filas.map((f) => (
          <li key={f.titulo} className="py-2.5">
            <p className="text-[13px] font-semibold text-[#19191f]">
              {f.titulo}{" "}
              <span className="font-normal text-[#6b6b6b] tabular-nums">
                ({f.correos.length})
              </span>
            </p>
            <p className="text-xs text-[#404040]">{f.detalle}</p>
            <p className="mt-0.5 text-xs break-all text-[#6b6b6b]">
              {f.correos.join(", ")}
            </p>
          </li>
        ))}
      </ul>
      {sinCorreo.length > 0 ? (
        <p className="mt-2 text-[12.5px] text-[#bf3333]">
          La invitación no les llegó por correo a {sinCorreo.join(", ")}. Siguen
          invitados: avísales tú que se registren con ese correo.
        </p>
      ) : null}
    </div>
  );
}
