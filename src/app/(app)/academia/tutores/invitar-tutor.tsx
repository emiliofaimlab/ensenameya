"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { MailIcon } from "lucide-react";
import { toast } from "sonner";

import { PanelCard } from "@/components/layout/panel-shell";
import { PanelIconButton } from "@/components/layout/panel-controls";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FIELD_CLASS } from "@/components/onboarding/wizard";

type Respuesta = {
  error?: string;
  resultado?: "invitado" | "reinvitado" | "ya_activo";
  correo?: "enviado" | "duplicado" | "sin-credencial" | "fallo" | "no-aplica";
};

/** POST a `/api/academia/tutores` (→ `academia_invitar_tutor` + NTF-41). */
async function invitar(academyId: string, email: string): Promise<Respuesta & { ok: boolean }> {
  const res = await fetch("/api/academia/tutores", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ academyId, email }),
  });
  const body = (await res.json().catch(() => ({}))) as Respuesta;
  return { ...body, ok: res.ok };
}

/** El aviso de éxito, según lo que pasó con el correo de la invitación. */
function avisoDeExito(r: Respuesta, email: string) {
  if (r.resultado === "ya_activo") {
    toast.info(`${email} ya es tutor de tu academia.`);
    return;
  }
  const base = r.resultado === "reinvitado" ? "Invitación renovada" : "Invitación creada";
  if (r.correo === "enviado") toast.success(`${base}: le enviamos el correo a ${email}.`);
  else if (r.correo === "duplicado")
    toast.success(`${base}. El correo ya salió hoy; no lo mandamos dos veces.`);
  else
    toast.warning(
      `${base}, pero el correo no salió. Cuando ${email} cree su cuenta con ese correo, entra solo a tu academia.`,
    );
}

/**
 * A3 · §5 Tutores · RA-03 · invitar por correo. El rechazo de RA-03 (tutor
 * independiente o de otra academia) viene de la RPC y se pinta TAL CUAL debajo
 * del campo: es largo y explica qué hacer, así que no cabe en un toast que se va.
 */
export function InvitarTutor({ academyId }: { academyId: string }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function enviar(e: React.FormEvent) {
    e.preventDefault();
    const correo = email.trim();
    if (!correo) return;
    setBusy(true);
    setError(null);
    const r = await invitar(academyId, correo);
    setBusy(false);
    if (!r.ok) {
      setError(r.error ?? "No pudimos invitar al tutor. Inténtalo de nuevo.");
      return;
    }
    avisoDeExito(r, correo);
    setEmail("");
    router.refresh();
  }

  return (
    <PanelCard>
      <h2 className="text-base font-semibold text-[#19191f]">Invitar a un tutor</h2>
      <p className="mt-0.5 text-[12.5px] text-[#6b6b6b]">
        Le llega un correo para crear su cuenta. Solo tendrá que verificar su
        identidad; el resto de su ficha lo editas tú.
      </p>
      <form onSubmit={enviar} className="mt-3.5 flex flex-wrap gap-2">
        <label htmlFor="invitar-tutor" className="sr-only">
          Correo del tutor
        </label>
        <Input
          id="invitar-tutor"
          type="email"
          required
          autoComplete="off"
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            if (error) setError(null);
          }}
          placeholder="correo@ejemplo.com"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "invitar-tutor-error" : undefined}
          disabled={busy}
          className={`${FIELD_CLASS} min-w-[220px] flex-1`}
        />
        <Button
          type="submit"
          disabled={busy || !email.trim()}
          className="h-[45px] rounded-[8px] px-5 text-[13px] font-semibold"
        >
          {busy ? "Invitando…" : "Invitar"}
        </Button>
      </form>
      {error ? (
        <p id="invitar-tutor-error" role="alert" className="mt-2 text-[13px] text-[#bf3333]">
          {error}
        </p>
      ) : null}
    </PanelCard>
  );
}

/**
 * «Reenviar invitación» de una fila «Invitado». Es la misma RPC (devuelve
 * `reinvitado`) y el mismo correo; la idempotencia de NTF-41 es por día, así
 * que dos clics el mismo día no mandan dos correos.
 */
export function ReenviarInvitacion({
  academyId,
  email,
}: {
  academyId: string;
  email: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function reenviar() {
    setBusy(true);
    const r = await invitar(academyId, email);
    setBusy(false);
    if (!r.ok) {
      toast.error(r.error ?? "No pudimos reenviar la invitación.");
      return;
    }
    avisoDeExito(r, email);
    router.refresh();
  }

  return (
    <PanelIconButton asChild label="Reenviar invitación">
      <button type="button" disabled={busy} onClick={reenviar}>
        <MailIcon aria-hidden className="size-4" />
      </button>
    </PanelIconButton>
  );
}
