"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { AvatarUpload } from "@/components/onboarding/avatar-upload";
import { ChipGroup, Field, FIELD_CLASS } from "@/components/onboarding/wizard";

export type FichaInicial = {
  display_name: string;
  headline: string;
  bio: string;
  avatar_path: string | null;
  categorias: string[];
};

/**
 * A3 · §5 Tutores · la ficha pública del tutor (nombre visible, foto,
 * titular, presentación y materias) → `/api/academia/tutores/editar` →
 * `academia_editar_tutor`. Mismos campos y piezas que el paso 1-2 del
 * onboarding del tutor (`Field`, `AvatarUpload`, `ChipGroup`).
 *
 * Solo viajan las claves que CAMBIARON: en la RPC, clave ausente = no se toca.
 *
 * ⚠️ `inicial = null`: la academia no puede LEER la ficha de un tutor que aún
 * no está aprobado (la RLS de `tutor_profiles` solo deja ver las `approved`, y
 * no hay RPC de lectura de un tutor en el L1). Entonces los campos salen
 * vacíos y se manda solo lo que se escriba: lo vacío no se toca.
 *
 * La foto sube a `avatars/academies/<academyId>/`, la única carpeta en la que
 * la política de storage del L1 deja escribir a la academia, con nombre único.
 */
export function FichaForm({
  academyId,
  tutorId,
  inicial,
  avatarUrl,
  nombreRespaldo,
  categorias,
}: {
  academyId: string;
  tutorId: string;
  inicial: FichaInicial | null;
  avatarUrl: string | null;
  nombreRespaldo: string;
  categorias: { id: string; label: string }[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [nombre, setNombre] = useState(inicial?.display_name ?? "");
  const [headline, setHeadline] = useState(inicial?.headline ?? "");
  const [bio, setBio] = useState(inicial?.bio ?? "");
  const [avatar, setAvatar] = useState<string | null>(null);
  const [cats, setCats] = useState<Set<string>>(new Set(inicial?.categorias ?? []));
  const [catsTocadas, setCatsTocadas] = useState(false);
  // Nombre único por montaje: `AvatarUpload` sube con `upsert` a
  // `<carpeta>/<fileBase>.<ext>`, y así una foto nueva no pisa la publicada.
  const [fileBase] = useState(() => `tutor-${tutorId}-${Date.now()}`);

  function datosCambiados(): Record<string, unknown> {
    const d: Record<string, unknown> = {};
    if (inicial) {
      if (nombre.trim() !== inicial.display_name.trim()) d.display_name = nombre.trim();
      if (headline.trim() !== inicial.headline.trim()) d.headline = headline.trim();
      if (bio.trim() !== inicial.bio.trim()) d.bio = bio.trim();
    } else {
      if (nombre.trim()) d.display_name = nombre.trim();
      if (headline.trim()) d.headline = headline.trim();
      if (bio.trim()) d.bio = bio.trim();
    }
    if (avatar) d.avatar_path = avatar;
    if (catsTocadas) {
      const antes = new Set(inicial?.categorias ?? []);
      const iguales = antes.size === cats.size && [...cats].every((c) => antes.has(c));
      if (!inicial || !iguales) d.categorias = [...cats];
    }
    return d;
  }

  async function guardar(e: React.FormEvent) {
    e.preventDefault();
    const datos = datosCambiados();
    if (Object.keys(datos).length === 0) {
      toast.info("No hay cambios que guardar.");
      return;
    }
    if (inicial && "display_name" in datos && !nombre.trim()) {
      toast.error("El nombre visible no puede quedar vacío.");
      return;
    }
    setBusy(true);
    const res = await fetch("/api/academia/tutores/editar", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ academyId, tutorId, datos }),
    });
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    setBusy(false);
    if (!res.ok) {
      toast.error(body.error ?? "No pudimos guardar la ficha.");
      return;
    }
    toast.success("Ficha guardada.");
    setAvatar(null);
    setCatsTocadas(false);
    router.refresh();
  }

  return (
    <form onSubmit={guardar} className="mt-3.5 flex flex-col gap-5">
      {!inicial ? (
        <p className="text-[12.5px] text-[#6b6b6b]">
          Mientras su identidad está en revisión no podemos mostrarte lo que ya
          tiene su ficha. Lo que escribas aquí reemplaza lo actual; los campos
          que dejes vacíos no se tocan.
        </p>
      ) : null}

      <Field label="Nombre visible" htmlFor="ficha-nombre" hint="Es el nombre con el que lo verán los alumnos.">
        <Input
          id="ficha-nombre"
          value={nombre}
          onChange={(e) => setNombre(e.target.value)}
          placeholder={inicial ? undefined : nombreRespaldo}
          disabled={busy}
          className={FIELD_CLASS}
        />
      </Field>

      <Field label="Foto">
        <AvatarUpload
          userId={`academies/${academyId}`}
          initialUrl={avatarUrl}
          onUploaded={setAvatar}
          name={nombre || nombreRespaldo}
          large
          fileBase={fileBase}
        />
      </Field>

      <Field
        label="Titular"
        htmlFor="ficha-headline"
        hint="Con un « · » en medio se parte en dos: delante el titular, detrás una línea de apoyo de unos 40 caracteres."
      >
        <Input
          id="ficha-headline"
          value={headline}
          onChange={(e) => setHeadline(e.target.value)}
          placeholder="Ej.: Profesora de Matemáticas · Preparo Cálculo I"
          disabled={busy}
          className={FIELD_CLASS}
        />
      </Field>

      <Field label="Presentación" htmlFor="ficha-bio">
        <Textarea
          id="ficha-bio"
          rows={5}
          value={bio}
          onChange={(e) => setBio(e.target.value)}
          placeholder="Su experiencia y el resultado que ayuda a lograr…"
          disabled={busy}
          className="rounded-[8px] px-3.5 placeholder:text-[#8c8c8c]"
        />
      </Field>

      <Field label="Categorías">
        <ChipGroup
          ariaLabel="Categorías"
          options={categorias}
          selected={cats}
          onToggle={(id) => {
            setCatsTocadas(true);
            setCats((prev) => {
              const next = new Set(prev);
              if (next.has(id)) next.delete(id);
              else next.add(id);
              return next;
            });
          }}
        />
      </Field>

      {/* Mismo botón que «Guardar perfil» del tutor (`profile-fields.tsx`). */}
      <Button
        type="submit"
        disabled={busy}
        className="h-10 w-fit rounded-[8px] bg-brand px-4 text-[13.5px] hover:bg-brand/90"
      >
        {busy ? "Guardando…" : "Guardar ficha"}
      </Button>
    </form>
  );
}
