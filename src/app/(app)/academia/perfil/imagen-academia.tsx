"use client";

import { useRef, useState } from "react";
import Image from "next/image";
import { toast } from "sonner";
import { ImageIcon } from "lucide-react";

import { cn } from "@/lib/utils";
import { createClient } from "@/lib/supabase/client";
import { initialsFrom } from "@/lib/catalog/format";
import { Button } from "@/components/ui/button";
import {
  AVATAR_HINT,
  AVATAR_MAX_BYTES,
  AVATAR_TYPES,
  fileProblem,
} from "@/components/tutor/upload-formats";

/**
 * Logo o portada de la academia. Es `AvatarUpload`
 * (`components/onboarding/avatar-upload.tsx`) con su misma UI, tope y formatos
 * (bucket `avatars`), y DOS diferencias que ese componente no admite sin
 * tocarlo:
 *
 *  · NOMBRE ÚNICO (`academies/<id>/<tipo>-<timestamp>.<ext>`) y sin `upsert`.
 *    El bucket es público: la política `avatars_academia_*`
 *    (`20261209160300`) niega pisar la imagen publicada o la que espera
 *    aprobación, porque pisarla la publicaría antes de que EY la apruebe.
 *  · Sube, pero NO guarda: la ruta va al formulario, que la manda a
 *    `pending_changes` junto con lo demás.
 *
 * Si se cambia la imagen dos veces antes de enviar, la subida intermedia (que
 * nadie va a revisar) se borra. Nunca la inicial: esa es la publicada o la
 * pendiente, y la política tampoco dejaría.
 */
export function ImagenAcademia({
  academyId,
  tipo,
  initialUrl,
  initialPath,
  nombre,
  onUploaded,
}: {
  academyId: string;
  tipo: "logo" | "portada";
  initialUrl: string | null;
  initialPath: string;
  /** Sin logo se pintan las iniciales, como en la página pública. */
  nombre: string;
  onUploaded: (path: string) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [url, setUrl] = useState<string | null>(initialUrl);
  const [busy, setBusy] = useState(false);
  // La última subida de ESTA visita, que aún nadie revisó.
  const subidaRef = useRef<string | null>(null);

  async function pick(file: File) {
    const problema = fileProblem(file, {
      types: AVATAR_TYPES,
      maxBytes: AVATAR_MAX_BYTES,
      hint: AVATAR_HINT,
    });
    if (problema) {
      toast.error(problema);
      return;
    }

    setBusy(true);
    const supabase = createClient();
    const ext = file.name.split(".").pop()?.toLowerCase() ?? "jpg";
    const base = tipo === "logo" ? "logo" : "cover";
    const path = `academies/${academyId}/${base}-${Date.now()}.${ext}`;

    const { error } = await supabase.storage
      .from("avatars")
      .upload(path, file, { upsert: false, contentType: file.type });

    if (error) {
      toast.error(
        tipo === "logo" ? "No se pudo subir el logo." : "No se pudo subir la portada.",
      );
      setBusy(false);
      return;
    }

    const anterior = subidaRef.current;
    if (anterior && anterior !== initialPath) {
      // Limpieza, no requisito: si falla, queda un fichero huérfano sin más.
      void supabase.storage.from("avatars").remove([anterior]);
    }
    subidaRef.current = path;

    const { data } = supabase.storage.from("avatars").getPublicUrl(path);
    setUrl(data.publicUrl);
    onUploaded(path);
    setBusy(false);
  }

  const etiqueta =
    tipo === "logo"
      ? url
        ? "Cambiar logo"
        : "Subir logo"
      : url
        ? "Cambiar portada"
        : "Subir portada";

  return (
    <div className="flex items-center gap-4">
      <span
        className={cn(
          "grid shrink-0 place-items-center overflow-hidden bg-muted text-lg font-semibold text-[#6b6b6b]",
          // El logo es cuadrado con esquinas, como en `/academias/<slug>`; la
          // portada, apaisada.
          tipo === "logo"
            ? "size-[72px] rounded-[16px]"
            : "h-[72px] w-[128px] rounded-[10px]",
        )}
      >
        {url ? (
          <Image
            src={url}
            alt={tipo === "logo" ? "Logo de la academia" : "Portada de la academia"}
            width={tipo === "logo" ? 72 : 128}
            height={72}
            className={cn(
              "object-cover",
              tipo === "logo" ? "size-[72px]" : "h-[72px] w-[128px]",
            )}
            unoptimized
          />
        ) : tipo === "logo" && nombre.trim() ? (
          initialsFrom(nombre)
        ) : (
          <ImageIcon className="size-7 text-muted-foreground" />
        )}
      </span>

      <div>
        <input
          ref={inputRef}
          type="file"
          accept={AVATAR_TYPES.join(",")}
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void pick(f);
            e.target.value = "";
          }}
        />
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={() => inputRef.current?.click()}
          className="h-[42px] rounded-[8px] px-5 text-[13.5px] text-[#404040]"
        >
          {busy ? "Subiendo…" : etiqueta}
        </Button>
        <p className="mt-1.5 text-xs text-[#6b6b6b]">{AVATAR_HINT}</p>
      </div>
    </div>
  );
}
