"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { Field, FIELD_CLASS } from "@/components/onboarding/wizard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { CAMPOS_PERFIL, type PerfilAcademia } from "./campos";
import { ImagenAcademia } from "./imagen-academia";

const COLOR = /^#[0-9a-fA-F]{6}$/;
const WEB = /^https?:\/\/\S+$/i;

/**
 * RA-06 · campos del perfil público de la academia. Misma piel que
 * `components/tutor/profile-fields.tsx` (Field + FIELD_CLASS + botón naranja).
 *
 * «Enviar a revisión» manda SOLO lo que difiere de lo PUBLICADO, no de lo que
 * había en pantalla al entrar: `academia_proponer_perfil` reemplaza
 * `pending_changes` entero, así que comparar contra lo pendiente perdería lo
 * que ya se había propuesto y no se tocó ahora.
 */
export function PerfilAcademiaForm({
  academyId,
  publicado,
  inicial,
  logoUrl,
  portadaUrl,
}: {
  academyId: string;
  publicado: PerfilAcademia;
  inicial: PerfilAcademia;
  logoUrl: string | null;
  portadaUrl: string | null;
}) {
  const router = useRouter();
  const [d, setD] = useState<PerfilAcademia>(inicial);
  const [busy, setBusy] = useState(false);

  const set =
    (k: keyof PerfilAcademia) =>
    (e: { target: { value: string } }) =>
      setD((x) => ({ ...x, [k]: e.target.value }));

  async function enviar(e: React.FormEvent) {
    e.preventDefault();
    const v = Object.fromEntries(
      CAMPOS_PERFIL.map((k) => [k, d[k].trim()]),
    ) as PerfilAcademia;

    // Las mismas reglas que la RPC, dichas antes de ir al servidor.
    if (!v.name) return void toast.error("Escribe el nombre de la academia.");
    if (v.brand_color && !COLOR.test(v.brand_color)) {
      return void toast.error("El color tiene que ser un código como #0080ff.");
    }
    if ((v.website && !WEB.test(v.website)) || (v.policies_url && !WEB.test(v.policies_url))) {
      return void toast.error("Las direcciones web tienen que empezar por https://");
    }

    const datos: Record<string, string | null> = {};
    for (const k of CAMPOS_PERFIL) {
      if (v[k] !== publicado[k].trim()) datos[k] = v[k] || null;
    }
    if (Object.keys(datos).length === 0) {
      return void toast.error("No hay cambios respecto a lo que ya está publicado.");
    }

    setBusy(true);
    const res = await fetch("/api/academia/perfil", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ academyId, datos }),
    }).catch(() => null);
    const body = (await res?.json().catch(() => ({}))) as { error?: string } | undefined;
    setBusy(false);

    if (!res?.ok) {
      toast.error(body?.error ?? "No se pudo enviar. Revisa tu conexión e inténtalo de nuevo.");
      return;
    }
    toast.success("Enviado a revisión. Te avisaremos cuando Enséñame Ya lo apruebe.");
    router.refresh();
  }

  return (
    <form onSubmit={enviar} className="flex flex-col gap-5">
      <Field label="Nombre (obligatorio)" htmlFor="ac-name">
        <Input
          id="ac-name"
          value={d.name}
          onChange={set("name")}
          maxLength={120}
          className={FIELD_CLASS}
        />
      </Field>

      <Field label="Logo">
        <ImagenAcademia
          academyId={academyId}
          tipo="logo"
          initialUrl={logoUrl}
          initialPath={inicial.logo_path}
          nombre={d.name}
          onUploaded={(path) => setD((x) => ({ ...x, logo_path: path }))}
        />
      </Field>

      <Field label="Portada">
        <ImagenAcademia
          academyId={academyId}
          tipo="portada"
          initialUrl={portadaUrl}
          initialPath={inicial.cover_path}
          nombre={d.name}
          onUploaded={(path) => setD((x) => ({ ...x, cover_path: path }))}
        />
      </Field>

      <Field
        label="Lema"
        htmlFor="ac-tagline"
        hint="Una frase que acompaña al nombre en tu página. Hasta 160 caracteres."
      >
        <Input
          id="ac-tagline"
          value={d.tagline}
          onChange={set("tagline")}
          maxLength={160}
          placeholder="Ej.: Inglés para el trabajo, en clases de 1 a 1"
          className={FIELD_CLASS}
        />
      </Field>

      <Field label="Descripción" htmlFor="ac-description">
        <Textarea
          id="ac-description"
          rows={4}
          value={d.description}
          onChange={set("description")}
          placeholder="Qué enseñan, a quién y cómo trabajan…"
          className="rounded-[8px] px-3.5 placeholder:text-[#8c8c8c]"
        />
      </Field>

      <Field
        label="Color de marca"
        htmlFor="ac-color"
        hint="Se usa como acento en tu página pública: el aro del logo y las iniciales."
      >
        <div className="flex gap-2">
          <input
            type="color"
            aria-label="Elegir color de marca"
            value={COLOR.test(d.brand_color) ? d.brand_color : "#0080ff"}
            onChange={set("brand_color")}
            className="h-11 w-14 shrink-0 cursor-pointer rounded-[8px] border border-[#e5e5e5] bg-white p-1"
          />
          <Input
            id="ac-color"
            value={d.brand_color}
            onChange={set("brand_color")}
            maxLength={7}
            placeholder="#0080ff"
            className={FIELD_CLASS}
          />
        </div>
      </Field>

      <Field label="Sitio web" htmlFor="ac-website">
        <Input
          id="ac-website"
          type="url"
          value={d.website}
          onChange={set("website")}
          placeholder="https://"
          className={FIELD_CLASS}
        />
      </Field>

      <Field
        label="Enlace a sus políticas"
        htmlFor="ac-policies"
        hint="Las condiciones propias de tu academia, si las tienen publicadas."
      >
        <Input
          id="ac-policies"
          type="url"
          value={d.policies_url}
          onChange={set("policies_url")}
          placeholder="https://"
          className={FIELD_CLASS}
        />
      </Field>

      <Button
        type="submit"
        disabled={busy}
        className="h-10 w-fit rounded-[8px] bg-brand px-4 text-[13.5px] hover:bg-brand/90"
      >
        {busy ? "Enviando…" : "Enviar a revisión"}
      </Button>
    </form>
  );
}
