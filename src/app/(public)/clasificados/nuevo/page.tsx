import { getSessionContext, getViewerTimezone } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";
import { zonaLabel } from "@/lib/clasificados";
import { PanelShell } from "@/components/layout/panel-shell";
import { Formulario } from "./formulario";

export const metadata = { title: "Publicar un clasificado · Enséñame Ya" };

/** «YYYY-MM-DD» de hoy en `tz`. A nivel de módulo: leer el reloj en el render lo veta react-hooks. */
function hoyEn(tz: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date());
}

function masDias(fecha: string, dias: number): string {
  return new Date(Date.parse(`${fecha}T00:00:00Z`) + dias * 86_400_000).toISOString().slice(0, 10);
}

/**
 * Clasificados · el alumno publica lo que quiere lograr. Quien valida es
 * `publicar_clasificado` (`20261125120000`); aquí solo se ayuda a rellenar.
 *
 * Vive en `(public)` y SIN guarda desde el 30-nov-2026: el anónimo rellena el
 * clasificado y la cuenta nace al final, con el mismo alta de invitado del
 * checkout (`DatosInvitado` → `/api/checkout/invitado`). La RPC sigue exigiendo
 * `auth.uid()`: para cuando se llama, la sesión ya existe.
 */
export default async function NuevoClasificadoPage({
  searchParams,
}: {
  searchParams: Promise<{ categoria?: string; q?: string }>;
}) {
  const [ctx, sp, zonaVisitante] = await Promise.all([
    getSessionContext(),
    searchParams,
    getViewerTimezone(),
  ]);
  const supabase = await createClient();

  const cats = await supabase
    .from("categories")
    .select("id, slug, name")
    .eq("is_active", true)
    .order("sort_order");
  if (cats.error) console.error("[clasificados/nuevo] categorías", cats.error);

  // La MISMA zona que tomará el SQL: con sesión, la del perfil o UTC (no la del
  // navegador: la franja se guarda con la del perfil y decir otra sería mentir).
  // Sin sesión, la del navegador, que es la que el alta de invitado escribirá
  // en el perfil (cookie de zona, `api/checkout/invitado`).
  const tz = ctx.user ? ctx.timezone || "UTC" : zonaVisitante;
  const hoy = hoyEn(tz);
  const categorias = cats.data ?? [];
  const inicial = categorias.find((c) => c.slug === sp.categoria)?.id ?? "";

  return (
    <PanelShell
      // El menú del panel (Mis reservas, Salir…) no pinta nada ante un anónimo.
      sidebar={Boolean(ctx.user)}
      title="Publica lo que quieres lograr"
      description="Los tutores de la categoría te escriben con una propuesta de clase lista para pagar. Sin datos personales: tu nombre no se publica."
    >
      {cats.error ? (
        <p className="text-sm text-destructive">
          No pudimos cargar las categorías. Recarga la página en un momento.
        </p>
      ) : (
        <Formulario
          categorias={categorias.map((c) => ({ id: c.id, name: c.name }))}
          categoriaInicial={inicial}
          objetivoInicial={(sp.q ?? "").trim().slice(0, 120)}
          zona={zonaLabel(tz)}
          hoy={hoy}
          maximo={masDias(hoy, 90)}
          conSesion={Boolean(ctx.user)}
        />
      )}
    </PanelShell>
  );
}
