"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { MailIcon } from "lucide-react";
import { toast } from "sonner";

import { PanelCard } from "@/components/layout/panel-shell";
import { PanelIconButton } from "@/components/layout/panel-controls";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { AvatarUpload } from "@/components/onboarding/avatar-upload";
import { ChipGroup, Field, FIELD_CLASS } from "@/components/onboarding/wizard";
import { createClient } from "@/lib/supabase/client";
import type { Json } from "@/lib/database.types";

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
export function InvitarTutor({
  academyId,
  categorias,
}: {
  academyId: string;
  /** Reunión 11-dic · materias para el paquete inicial. */
  categorias: { id: string; label: string }[];
}) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Reunión 11-dic · paquete inicial: la ficha se rellena AL INVITAR y se
  // aplica sola cuando el tutor acepta (`academy_members.paquete`, trigger de
  // `20261214130000`). Todo opcional.
  const [nombre, setNombre] = useState("");
  const [headline, setHeadline] = useState("");
  const [bio, setBio] = useState("");
  const [avatar, setAvatar] = useState<string | null>(null);
  const [cats, setCats] = useState<Set<string>>(new Set());
  const [fotoKey, setFotoKey] = useState(() => Date.now());

  function paquete(): Record<string, Json> | null {
    const d: Record<string, Json> = {};
    if (nombre.trim()) d.display_name = nombre.trim();
    if (headline.trim()) d.headline = headline.trim();
    if (bio.trim()) d.bio = bio.trim();
    if (avatar) d.avatar_path = avatar;
    if (cats.size > 0) d.categorias = [...cats];
    return Object.keys(d).length > 0 ? d : null;
  }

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
    const datos = r.resultado === "ya_activo" ? null : paquete();
    if (datos) {
      // La invitación ya existe: si esto falla no se deshace; la ficha se
      // puede completar después desde la del tutor.
      const { error: errPaquete } = await createClient().rpc("academia_guardar_paquete_tutor", {
        p_academy: academyId,
        p_email: correo,
        p_datos: datos as Json,
      });
      if (errPaquete) toast.error(`La invitación salió, pero no se guardó su ficha: ${errPaquete.message}`);
      else toast.success("Su ficha queda lista: se aplica cuando acepte.");
    }
    setEmail("");
    setNombre("");
    setHeadline("");
    setBio("");
    setAvatar(null);
    setCats(new Set());
    setFotoKey(Date.now());
    router.refresh();
  }

  return (
    <PanelCard>
      <h2 className="text-base font-semibold text-[#19191f]">Invitar a un tutor</h2>
      <p className="mt-0.5 text-[12.5px] text-[#6b6b6b]">
        Le llega un correo para crear su cuenta. Solo tendrá que verificar su
        identidad; el resto de su ficha lo editas tú. Usa un correo que aún no
        tenga cuenta en Enséñame Ya.
      </p>
      <form onSubmit={enviar} className="mt-3.5">
      <div className="flex flex-wrap gap-2">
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
      </div>
      <details className="mt-3 rounded-[8px] border border-[#e0e0e0] px-3.5 py-2.5">
        <summary className="cursor-pointer text-[13px] font-semibold text-[#404040]">
          Completar su ficha ahora (opcional)
        </summary>
        <p className="mt-1 text-[12.5px] text-[#6b6b6b]">
          Se aplica sola cuando acepte la invitación. Lo que dejes vacío lo puedes completar después.
        </p>
        <div className="mt-3 flex flex-col gap-4">
          <Field label="Nombre visible" htmlFor="paquete-nombre" hint="Es el nombre con el que lo verán los alumnos.">
            <Input
              id="paquete-nombre"
              value={nombre}
              onChange={(e) => setNombre(e.target.value)}
              disabled={busy}
              className={FIELD_CLASS}
            />
          </Field>
          <Field label="Foto">
            <AvatarUpload
              key={fotoKey}
              userId={`academies/${academyId}`}
              initialUrl={null}
              onUploaded={setAvatar}
              name={nombre || email}
              fileBase={`paquete-${fotoKey}`}
            />
          </Field>
          <Field label="Titular" htmlFor="paquete-headline">
            <Input
              id="paquete-headline"
              value={headline}
              onChange={(e) => setHeadline(e.target.value)}
              placeholder="Ej.: Profesora de Matemáticas · 5.º y 6.º grado"
              disabled={busy}
              className={FIELD_CLASS}
            />
          </Field>
          <Field label="Presentación" htmlFor="paquete-bio">
            <Textarea
              id="paquete-bio"
              rows={3}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              disabled={busy}
              className="rounded-[8px] px-3.5 placeholder:text-[#8c8c8c]"
            />
          </Field>
          <Field label="Materias">
            <ChipGroup
              ariaLabel="Materias"
              options={categorias}
              selected={cats}
              onToggle={(id) =>
                setCats((prev) => {
                  const next = new Set(prev);
                  if (next.has(id)) next.delete(id);
                  else next.add(id);
                  return next;
                })
              }
            />
          </Field>
        </div>
      </details>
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
