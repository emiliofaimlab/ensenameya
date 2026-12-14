"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { SearchableSelect, type SearchableOption } from "@/components/form/searchable-select";
import { ImagenAcademia } from "@/app/(app)/academia/perfil/imagen-academia";

/** Lo que edita el formulario, en texto: vacío = NULL en la RPC. */
export type DatosAcademia = {
  name: string;
  slug: string;
  tagline: string;
  description: string;
  website: string;
  brand_color: string;
  policies_url: string;
  payout_country: string;
  allow_public_offers: boolean;
  commission_pct: string;
  /** En unidades de la moneda (dólares), no en mínimas: se convierte al guardar. */
  fixed_fee: string;
  fixed_fee_currency: string;
  fixed_fee_period: string;
  included_free_classes: string;
  agreement_starts_on: string;
  agreement_notes: string;
};

export const VACIA: DatosAcademia = {
  name: "", slug: "", tagline: "", description: "", website: "", brand_color: "",
  policies_url: "", payout_country: "", allow_public_offers: true, commission_pct: "",
  fixed_fee: "", fixed_fee_currency: "USD", fixed_fee_period: "", included_free_classes: "",
  agreement_starts_on: "", agreement_notes: "",
};

const slugDe = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);

/** A2 · crear / editar: perfil, país de cobro y el bloque «Acuerdo» (RA-21). */
export function FormularioAcademia({
  id,
  inicial,
  paises,
  imagenes,
}: {
  id: string | null;
  inicial: DatosAcademia;
  /** `paisesDeCobro()`: los que la app ya sabe pagar. */
  paises: SearchableOption[];
  /**
   * Reunión 11-dic · logo y portada, solo al EDITAR: la carpeta del bucket es
   * `academies/<id>/` y al crear aún no hay id. Se publican al guardar, sin
   * pasar por «cambios por aprobar» (quien aprueba es EY).
   */
  imagenes?: { logoPath: string; coverPath: string; logoUrl: string | null; coverUrl: string | null };
}) {
  const router = useRouter();
  const [d, setD] = useState(inicial);
  const [busy, setBusy] = useState(false);
  // L1 · A2 · el administrador se nombra EN EL MISMO alta (solo al crear: en la
  // ficha lo cambia «Permisos»). Opcional: sin él la academia nace en borrador.
  const [adminEmail, setAdminEmail] = useState("");
  const [logoPath, setLogoPath] = useState(imagenes?.logoPath ?? "");
  const [coverPath, setCoverPath] = useState(imagenes?.coverPath ?? "");
  const set = (k: keyof DatosAcademia) => (e: { target: { value: string } }) =>
    setD((x) => ({ ...x, [k]: e.target.value }));

  async function guardar(e: React.FormEvent) {
    e.preventDefault();
    const { fixed_fee, ...resto } = d;
    const cuota = fixed_fee.trim() === "" ? "" : String(Math.round(Number(fixed_fee) * 100));
    if (cuota !== "" && !(Number(cuota) >= 0)) {
      toast.error("La cuota fija tiene que ser un número.");
      return;
    }
    setBusy(true);
    const { data, error } = await createClient().rpc("admin_guardar_academia", {
      // El tipo generado no admite null en `p_id`, pero la RPC lo espera para crear.
      p_id: id as string,
      p_datos: {
        ...resto,
        slug: resto.slug || slugDe(resto.name),
        fixed_fee_amount: cuota,
        // Clave ausente = la RPC no toca la imagen.
        ...(imagenes && logoPath !== imagenes.logoPath ? { logo_path: logoPath } : {}),
        ...(imagenes && coverPath !== imagenes.coverPath ? { cover_path: coverPath } : {}),
      },
    });
    setBusy(false);
    if (error) {
      toast.error(
        error.code === "23505" ? "Ese slug ya lo usa otra academia."
        : error.code === "23514" ? "Revisa los campos: slug (minúsculas y guiones), color #rrggbb, país de 2 letras y comisión entre 0 y 100."
        : error.code === "22P02" || error.code === "22007" ? "Hay un número o una fecha mal escritos."
        : "No se pudo guardar.",
      );
      return;
    }
    if (id) {
      toast.success("Academia guardada.");
      router.refresh();
      return;
    }

    const correo = adminEmail.trim();
    if (!correo) {
      toast.success("Academia creada en borrador.");
      router.push(`/admin/academias/${data}`);
      return;
    }

    // Segundo paso: la MISMA ruta que usa la ficha (RPC + NTF-40). La academia
    // ya existe: si esto falla no se deshace, se abre su ficha con el aviso y
    // el campo de «Permisos» para reintentar.
    setBusy(true);
    const res = await fetch("/api/admin/academias/administrador", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ academyId: data, email: correo }),
    }).catch(() => null);
    const body = (await res?.json().catch(() => ({}))) as { error?: string; resultado?: string; correo?: string } | undefined;
    setBusy(false);
    if (!res?.ok) {
      toast.error(
        `La academia se creó, pero no se pudo nombrar al administrador: ${body?.error ?? "error de conexión"}. Vuelve a intentarlo en «Permisos».`,
        { duration: 12_000 },
      );
      router.push(`/admin/academias/${data}?administrador=fallo#administrador`);
      return;
    }
    const aviso =
      body?.correo === "enviado" ? " Le enviamos el correo."
      : body?.correo === "fallo" ? " ⚠️ El correo no salió: avísale tú."
      : " (Sin correo configurado en este entorno.)";
    toast.success(
      (body?.resultado === "vinculado"
        ? "Academia creada y administrador vinculado."
        : "Academia creada. Queda en borrador hasta que el administrador acepte la invitación.") + aviso,
    );
    router.push(`/admin/academias/${data}`);
  }

  const campo = (k: keyof DatosAcademia, label: string, props: React.ComponentProps<typeof Input> = {}) => (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={k}>{label}</Label>
      <Input id={k} value={String(d[k])} onChange={set(k)} {...props} />
    </div>
  );

  return (
    <form onSubmit={guardar} className="space-y-6 text-[13px]">
      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-2 text-[15px] font-semibold">Perfil</legend>
        {campo("name", "Nombre", { required: true, maxLength: 120 })}
        {campo("slug", "Slug (URL /academias/…)", { placeholder: slugDe(d.name) || "mi-academia", maxLength: 60 })}
        {campo("tagline", "Lema", { maxLength: 160 })}
        {campo("website", "Web", { type: "url" })}
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="brand_color">Color de marca</Label>
          <div className="flex gap-2">
            <input
              type="color"
              aria-label="Elegir color de marca"
              value={/^#[0-9a-f]{6}$/i.test(d.brand_color) ? d.brand_color : "#0080ff"}
              onChange={set("brand_color")}
              className="h-9 w-12 shrink-0 cursor-pointer rounded-md border bg-transparent p-0.5"
            />
            <Input id="brand_color" value={d.brand_color} onChange={set("brand_color")} maxLength={7} placeholder="#0080ff" />
          </div>
        </div>
        {campo("policies_url", "Enlace a sus políticas", { type: "url" })}
        {id && imagenes ? (
          <>
            <div className="flex flex-col gap-1.5">
              <Label>Logo</Label>
              <ImagenAcademia
                academyId={id}
                tipo="logo"
                initialUrl={imagenes.logoUrl}
                initialPath={imagenes.logoPath}
                nombre={d.name}
                onUploaded={setLogoPath}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label>Portada</Label>
              <ImagenAcademia
                academyId={id}
                tipo="portada"
                initialUrl={imagenes.coverUrl}
                initialPath={imagenes.coverPath}
                nombre={d.name}
                onUploaded={setCoverPath}
              />
            </div>
          </>
        ) : (
          <p className="text-[#6b6b6b] sm:col-span-2">El logo y la portada se suben al guardar la academia, desde su ficha.</p>
        )}
        <div className="flex flex-col gap-1.5 sm:col-span-2">
          <Label htmlFor="description">Descripción</Label>
          <Textarea id="description" rows={4} value={d.description} onChange={set("description")} />
        </div>
      </fieldset>

      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-2 text-[15px] font-semibold">Cobro y permisos</legend>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="payout_country">País de cobro</Label>
          <SearchableSelect
            id="payout_country"
            value={d.payout_country}
            options={[
              { value: "", label: "Sin país" },
              ...paises,
              // Un código guardado que ya no está en la lista se sigue viendo.
              ...(d.payout_country && !paises.some((p) => p.value === d.payout_country)
                ? [{ value: d.payout_country, label: d.payout_country }]
                : []),
            ]}
            onChange={(v) => setD((x) => ({ ...x, payout_country: v }))}
            placeholder="Elegir país…"
            searchPlaceholder="Buscar país…"
            triggerClassName="h-8 rounded-lg border border-input bg-transparent px-2.5 text-sm"
          />
        </div>
        <label className="flex items-center gap-2 self-end pb-2">
          <input
            type="checkbox"
            checked={d.allow_public_offers}
            onChange={(e) => setD((x) => ({ ...x, allow_public_offers: e.target.checked }))}
          />
          Puede publicar ofertas públicas
        </label>
      </fieldset>

      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-2 text-[15px] font-semibold">Acuerdo</legend>
        {d.commission_pct.trim() === "" ? (
          <p className="rounded-lg bg-[#faedcc] px-3 py-2 text-[#805710] sm:col-span-2">
            Sin acuerdo: solo ofertas gratuitas.
          </p>
        ) : null}
        {campo("commission_pct", "% que se queda la academia por clase de pago", { inputMode: "decimal" })}
        {campo("agreement_starts_on", "Fecha de inicio", { type: "date" })}
        {campo("fixed_fee", "Cuota fija (se factura fuera)", { inputMode: "decimal" })}
        {campo("fixed_fee_currency", "Moneda de la cuota", { maxLength: 3 })}
        {campo("fixed_fee_period", "Periodicidad de la cuota", { placeholder: "mensual" })}
        {campo("included_free_classes", "Clases gratis incluidas")}
        <div className="flex flex-col gap-1.5 sm:col-span-2">
          <Label htmlFor="agreement_notes">Notas del acuerdo (solo las ve EY)</Label>
          <Textarea id="agreement_notes" rows={3} value={d.agreement_notes} onChange={set("agreement_notes")} />
        </div>
      </fieldset>

      {id ? null : (
        <fieldset className="grid gap-4 sm:grid-cols-2">
          <legend className="mb-2 text-[15px] font-semibold">Administrador</legend>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="admin_email">Correo del administrador (opcional)</Label>
            <Input
              id="admin_email"
              type="email"
              value={adminEmail}
              onChange={(e) => setAdminEmail(e.target.value)}
              placeholder="correo@academia.com"
            />
          </div>
          <p className="self-end pb-2 text-[#6b6b6b]">
            Si ya tiene cuenta, queda vinculado y la academia pasa a activa. Si no, le llega la invitación y la academia queda en borrador hasta que la acepte.
          </p>
        </fieldset>
      )}

      <Button type="submit" disabled={busy}>
        {id ? "Guardar cambios" : "Crear academia"}
      </Button>
    </form>
  );
}
