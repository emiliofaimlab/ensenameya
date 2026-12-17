"use client";

import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { CheckCircle2Icon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

/**
 * Solicitud de una academia para entrar a Enséñame Ya (landing `/para-academias`).
 *
 * ponytail: va por `POST /api/contacto` —guarda en `contact_messages` (un año),
 * honeypot, 3 por IP cada 10 min y correo al buzón— con los campos de la
 * academia escritos dentro del mensaje. Sin tabla ni migración propias: el alta
 * de una academia la hace EY a mano desde `/admin/academias` (RA-21), así que
 * hoy no hay nada que leer de forma estructurada. El día que haya un embudo con
 * estados, esto pasa a su tabla y el formulario no cambia.
 */
const SELECT =
  "h-[45px] w-full rounded-[8px] border border-input bg-muted px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

const TUTORES = ["1 a 5", "6 a 20", "21 a 50", "Más de 50"];
const ALUMNOS = ["Menos de 50", "50 a 200", "201 a 1000", "Más de 1000"];

export function SolicitudAcademia({ origen }: { origen: string | null }) {
  const [enviando, setEnviando] = useState(false);
  const [enviado, setEnviado] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const d = new FormData(e.currentTarget);
    const v = (k: string) => String(d.get(k) ?? "").trim();

    const message = [
      "[Solicitud de academia]",
      `Academia: ${v("academia")}`,
      `País: ${v("pais")}`,
      `Profesores: ${v("tutores")}`,
      `Alumnos: ${v("alumnos")}`,
      `WhatsApp: ${v("telefono") || "—"}`,
      `Web o redes: ${v("web") || "—"}`,
      `Llegó desde: ${origen ?? "directo"}`,
      "",
      v("mensaje") || "(sin comentarios)",
    ].join("\n");

    setEnviando(true);
    try {
      const res = await fetch("/api/contacto", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: v("nombre"),
          email: v("email"),
          message,
          kind: "mensaje",
          website: v("website"),
        }),
      });
      const cuerpo = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error(cuerpo.error ?? "No pudimos enviar tu solicitud. Inténtalo de nuevo.");
        return;
      }
      setEnviado(true);
    } catch {
      toast.error("Sin conexión. Revisa tu internet e inténtalo de nuevo.");
    } finally {
      setEnviando(false);
    }
  }

  if (enviado) {
    return (
      <div className="rounded-2xl border border-border bg-background p-8 text-center">
        <CheckCircle2Icon className="mx-auto size-11 text-brand" aria-hidden />
        <h3 className="mt-4 text-[20px] font-semibold">Solicitud recibida</h3>
        <p className="mt-2 text-[15px] text-muted-foreground">
          Te escribimos en menos de 24 horas hábiles para agendar una llamada y
          conocer tu academia.
        </p>
      </div>
    );
  }

  return (
    <form
      onSubmit={onSubmit}
      className="rounded-2xl border border-border bg-background p-6 text-left sm:p-8"
    >
      <div className="grid gap-5 sm:grid-cols-2">
        <Campo id="nombre" label="Tu nombre" required maxLength={120} autoComplete="name" />
        <Campo id="email" label="Correo electrónico" type="email" required maxLength={254} autoComplete="email" />
        <Campo id="academia" label="Nombre de la academia" required maxLength={120} autoComplete="organization" />
        <Campo id="pais" label="País" required maxLength={60} autoComplete="country-name" />
        <div className="grid gap-2">
          <Label htmlFor="sol-tutores">Profesores</Label>
          <select id="sol-tutores" name="tutores" required defaultValue="" className={SELECT}>
            <option value="" disabled>Elige una opción</option>
            {TUTORES.map((t) => <option key={t}>{t}</option>)}
          </select>
        </div>
        <div className="grid gap-2">
          <Label htmlFor="sol-alumnos">Alumnos</Label>
          <select id="sol-alumnos" name="alumnos" required defaultValue="" className={SELECT}>
            <option value="" disabled>Elige una opción</option>
            {ALUMNOS.map((t) => <option key={t}>{t}</option>)}
          </select>
        </div>
        <Campo id="telefono" label="WhatsApp (opcional)" type="tel" maxLength={30} autoComplete="tel" />
        <Campo id="web" label="Sitio web o redes (opcional)" maxLength={200} />
      </div>

      <div className="mt-5 grid gap-2">
        <Label htmlFor="sol-mensaje">¿Qué enseñan y qué buscan? (opcional)</Label>
        <Textarea id="sol-mensaje" name="mensaje" rows={4} maxLength={3000} />
      </div>

      {/* Honeypot: el mismo campo que mira `/api/contacto`. */}
      <div className="hidden" aria-hidden>
        <label htmlFor="sol-website">No llenes este campo</label>
        <input id="sol-website" name="website" tabIndex={-1} autoComplete="off" />
      </div>

      <Button type="submit" className="mt-6 h-12 w-full px-7 text-[15px] font-semibold sm:w-auto" disabled={enviando}>
        {enviando ? "Enviando…" : "Quiero que mi academia entre"}
      </Button>
      <p className="mt-4 text-[13px] text-muted-foreground">
        Sin costo ni compromiso. Usamos estos datos solo para responderte (
        <a href="/privacy" className="underline hover:text-brand">Privacidad</a>).
      </p>
    </form>
  );
}

function Campo({
  id,
  label,
  ...props
}: { id: string; label: string } & React.ComponentProps<typeof Input>) {
  return (
    <div className="grid gap-2">
      <Label htmlFor={`sol-${id}`}>{label}</Label>
      <Input id={`sol-${id}`} name={id} {...props} />
    </div>
  );
}
