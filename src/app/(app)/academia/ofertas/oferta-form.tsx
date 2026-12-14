"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  CalendarCheckIcon,
  CalendarClockIcon,
  ClockIcon,
  GiftIcon,
  GlobeIcon,
  LockIcon,
  PackageIcon,
  UserCheckIcon,
  WalletIcon,
  type LucideIcon,
} from "lucide-react";

import { createClient } from "@/lib/supabase/client";
import { storageUrl } from "@/lib/catalog/format";
import { cn } from "@/lib/utils";
import { PanelCard } from "@/components/layout/panel-shell";
import { enlaceAcademia } from "@/components/academia/enlaces";
import { CoverImagePicker } from "@/components/tutor/product-uploads";
import { PRODUCT_IMAGE_HINT } from "@/components/tutor/upload-formats";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
// El formulario del tutor NO se toca: se reutilizan sus piezas sueltas (la
// tarjeta-opción, el error de campo, los estilos y las listas de nivel/idioma)
// y se calca su estructura de tarjetas en una sola página.
import { CARD_TITLE, FIELD, LABEL } from "../../tutor/products/asistente/estilos";
import { ErrorCampo, OpcionTarjeta } from "../../tutor/products/asistente/opcion-tarjeta";
import { PRODUCT_LANGUAGES, PRODUCT_LEVELS } from "../../tutor/products/product-form";
import { AGENDA_OFERTA } from "./estados";

type PricingModel = "per_session" | "per_package" | "per_hour";

/** USD fijo, como `product-form.tsx` (y como exige la RPC). */
const CURRENCY = "USD";
/** Los mismos topes y el mismo menú de inicios que el formulario del tutor. */
const MAX_TITULO = 120;
const MAX_OUTCOME = 160;
const INCREMENTOS = [10, 15, 20, 30, 45, 60, 90, 120] as const;

const PRICING: { id: PricingModel; label: string; descripcion: string; icon: LucideIcon }[] = [
  {
    id: "per_session",
    label: "Por sesión",
    descripcion: "El alumno reserva cada sesión por separado.",
    icon: CalendarCheckIcon,
  },
  {
    id: "per_package",
    label: "Paquete",
    descripcion: "Varias sesiones juntas, a un precio cerrado.",
    icon: PackageIcon,
  },
  {
    id: "per_hour",
    label: "Por hora",
    descripcion: "Un precio por hora que se cobra según lo que dure la sesión.",
    icon: ClockIcon,
  },
];

/** Lo que devuelve `academia_oferta()` (20261209170100) y pinta el formulario. */
export type OfertaInicial = {
  id: string;
  tutor_id: string | null;
  title: string;
  description: string | null;
  outcome: string | null;
  pricing_model: string;
  price_amount: number;
  session_duration_min: number | null;
  package_num_sessions: number | null;
  start_time_increment_min: number | null;
  level: string | null;
  language: string | null;
  auto_accept_bookings: boolean;
  image_path: string | null;
  visibility: string;
  assignment_mode: string;
  categorias: string[];
  reservas_vivas: number;
};

type Errores = Partial<
  Record<"tutor_id" | "title" | "categorias" | "price" | "session_duration_min" | "package_num_sessions", string>
>;

/**
 * L2 · §5 Ofertas · el formulario de alta y edición (RA-05, RA-22, RA-23).
 *
 * Calca las tarjetas de `tutor/products/product-form.tsx` en una sola página
 * —una oferta de academia no tiene grupales (RG-21) ni materiales, así que el
 * asistente por pasos sobra— y añade lo que solo existe aquí: el TUTOR que la
 * da (solo los activos) y los TRES controles independientes de RA-23:
 *
 *   · visibilidad: «Pública» solo si EY habilitó `allow_public_offers`;
 *   · precio: «De pago» solo si la academia tiene comisión (RA-22);
 *   · agenda: `products.assignment_mode` (booking | assigned).
 *
 * Un control desactivado se enseña con su motivo, no se esconde. Quien decide
 * de verdad es `academia_guardar_oferta`: esto solo evita el viaje.
 *
 * La portada sube a `product-images/<uid de quien guarda>/<uuid>.<ext>`: la
 * política del bucket solo deja subir a la carpeta propia y la RPC solo acepta
 * esa ruta (o la que ya tenía). Nombre ÚNICO siempre: la portada viva de una
 * oferta de academia no se puede pisar (`oferta_academia_imagen`).
 */
export function OfertaForm({
  academyId,
  verComoId,
  userId,
  tutores,
  categories,
  permitePublicas,
  conComision,
  inicial,
}: {
  academyId: string;
  verComoId: string | null;
  /** `auth.uid()` de quien guarda: primer segmento de la ruta de la portada. */
  userId: string;
  /** Solo tutores ACTIVOS de la academia. */
  tutores: { id: string; nombre: string }[];
  categories: { id: string; name: string }[];
  permitePublicas: boolean;
  conComision: boolean;
  inicial?: OfertaInicial | null;
}) {
  const router = useRouter();
  const isEdit = Boolean(inicial);
  const enlace = (ruta: string) => enlaceAcademia(ruta, verComoId);

  // Una oferta cuyo tutor salió (RA-17) solo se guarda dándole otro: su id no
  // está entre los activos, así que el estado arranca vacío y `validar()` lo
  // marca en el propio campo en vez de dejar que lo rechace la RPC.
  const tutorFuera = isEdit && Boolean(inicial?.tutor_id) && !tutores.some((t) => t.id === inicial?.tutor_id);

  const [tutorId, setTutorId] = useState(tutorFuera ? "" : (inicial?.tutor_id ?? ""));
  const [titulo, setTitulo] = useState(inicial?.title ?? "");
  const [outcome, setOutcome] = useState(inicial?.outcome ?? "");
  const [descripcion, setDescripcion] = useState(inicial?.description ?? "");
  // Solo las categorías que se pintan (activas): una desactivada viajaría oculta
  // y la RPC rechazaría cada guardado sin que el usuario pudiera desmarcarla.
  const [selected, setSelected] = useState<Set<string>>(
    new Set((inicial?.categorias ?? []).filter((id) => categories.some((c) => c.id === id))),
  );
  const [nivel, setNivel] = useState(inicial?.level ?? "");
  const [idioma, setIdioma] = useState(inicial?.language ?? "");
  const [pricingModel, setPricingModel] = useState<PricingModel>(
    (PRICING.some((p) => p.id === inicial?.pricing_model)
      ? inicial!.pricing_model
      : "per_session") as PricingModel,
  );
  const [dePago, setDePago] = useState((inicial?.price_amount ?? 0) > 0);
  const [precio, setPrecio] = useState(
    inicial && inicial.price_amount > 0 ? String(inicial.price_amount / 100) : "",
  );
  const [duracion, setDuracion] = useState(String(inicial?.session_duration_min ?? 60));
  const [paquete, setPaquete] = useState(String(inicial?.package_num_sessions ?? 4));
  const [incremento, setIncremento] = useState(
    inicial?.start_time_increment_min ? String(inicial.start_time_increment_min) : "",
  );
  const [visibilidad, setVisibilidad] = useState<"public" | "private">(
    inicial ? (inicial.visibility === "public" ? "public" : "private") : permitePublicas ? "public" : "private",
  );
  const [agenda, setAgenda] = useState<"booking" | "assigned">(
    inicial?.assignment_mode === "assigned" ? "assigned" : "booking",
  );
  const [autoAccept, setAutoAccept] = useState(inicial?.auto_accept_bookings ?? true);
  // Una pública siempre la reserva el alumno: `assigned` es para alumnos de
  // la lista de la academia (RA-24), que una pública no tiene.
  const agendaEfectiva = visibilidad === "private" ? agenda : "booking";
  const [cover, setCover] = useState<File | null>(null);
  const [errores, setErrores] = useState<Errores>({});
  const [loading, setLoading] = useState(false);

  // El tutor de una oferta con reservas vivas no se cambia: eso es reasignar
  // cada reserva (RA-15), y la RPC lo rechaza igual.
  const tutorBloqueado = isEdit && (inicial?.reservas_vivas ?? 0) > 0;
  const limpiar = (k: keyof Errores) => setErrores((e) => (e[k] ? { ...e, [k]: undefined } : e));
  const invalido = (k: keyof Errores) =>
    errores[k] ? { "aria-invalid": true as const, "aria-describedby": `${k}-error` } : {};

  function toggleCategory(id: string) {
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
    limpiar("categorias");
  }

  function validar(): Errores {
    const e: Errores = {};
    if (!tutorId) e.tutor_id = "Elige el tutor que da la clase.";
    if (!titulo.trim()) e.title = "Escribe un título.";
    if (selected.size === 0) e.categorias = "Elige al menos una categoría.";
    if (dePago && !(Number(precio) > 0)) e.price = "Indica un precio mayor que 0, o márcala gratis.";
    if (!(Number(duracion) >= 30)) e.session_duration_min = "La duración mínima es 30 minutos.";
    if (pricingModel === "per_package" && !(Number(paquete) >= 1))
      e.package_num_sessions = "El paquete debe tener al menos 1 sesión.";
    return e;
  }

  async function onSubmit(ev: FormEvent) {
    ev.preventDefault();
    const e = validar();
    setErrores(e);
    const primero = Object.keys(e)[0];
    if (primero) {
      document.getElementById(primero === "price" ? "price" : primero)?.focus();
      toast.error("Revisa los campos marcados.");
      return;
    }

    setLoading(true);
    const supabase = createClient();

    // Portada primero (como el formulario del tutor): si el bucket falla, no
    // hay oferta a medias. Si luego falla la RPC, se retira lo subido.
    let imagePath = inicial?.image_path ?? null;
    let subida: string | null = null;
    if (cover) {
      const ext = cover.name.split(".").pop()?.toLowerCase() ?? "jpg";
      const path = `${userId}/${crypto.randomUUID()}.${ext}`;
      const { error } = await supabase.storage
        .from("product-images")
        .upload(path, cover, { contentType: cover.type, upsert: false });
      if (error) {
        setLoading(false);
        toast.error("No se pudo subir la portada, así que no se guardó nada. Vuelve a intentarlo.");
        return;
      }
      subida = path;
      imagePath = path;
    }

    const datos: Record<string, unknown> = {
      tutor_id: tutorId,
      title: titulo.trim(),
      outcome: outcome.trim(),
      description: descripcion.trim(),
      categorias: [...selected],
      pricing_model: pricingModel,
      price_amount: dePago ? Math.round(Number(precio) * 100) : 0,
      currency: CURRENCY,
      session_duration_min: Number(duracion),
      package_num_sessions: pricingModel === "per_package" ? Number(paquete) : null,
      start_time_increment_min: incremento ? Number(incremento) : null,
      level: nivel || null,
      language: idioma || null,
      auto_accept_bookings: autoAccept,
      image_path: imagePath,
      visibility: visibilidad,
      assignment_mode: agendaEfectiva,
    };

    const res = await fetch("/api/academia/ofertas", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ academyId, productId: inicial?.id ?? null, datos }),
    }).catch(() => null);

    if (!res?.ok) {
      if (subida) await supabase.storage.from("product-images").remove([subida]);
      setLoading(false);
      const body = (await res?.json().catch(() => null)) as { error?: string } | null;
      toast.error(body?.error ?? "No se pudo guardar. Revisa tu conexión e inténtalo de nuevo.");
      return;
    }

    toast.success(isEdit ? "Cambios guardados." : "Clase creada como borrador. Publícala desde la lista.");
    router.push(enlace("/academia/ofertas"));
    router.refresh();
  }

  const coverUrl = storageUrl("product-images", inicial?.image_path ?? null);

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      {/* ── 1 · Tutor y contenido ─────────────────────────────────────── */}
      <PanelCard className="flex flex-col gap-4">
        <h2 className={CARD_TITLE}>¿Qué se enseña y quién lo da?</h2>

        <div className="grid gap-1.5 sm:max-w-md">
          <Label htmlFor="tutor_id" className={LABEL}>
            Tutor que da la clase
          </Label>
          <select
            id="tutor_id"
            value={tutorId}
            onChange={(e) => {
              setTutorId(e.target.value);
              limpiar("tutor_id");
            }}
            disabled={tutorBloqueado || loading}
            className={`${FIELD} border bg-transparent disabled:opacity-60`}
            {...invalido("tutor_id")}
          >
            <option value="">Elige un tutor</option>
            {tutores.map((t) => (
              <option key={t.id} value={t.id}>
                {t.nombre}
              </option>
            ))}
          </select>
          <ErrorCampo id="tutor_id" msg={errores.tutor_id} />
          {tutorBloqueado ? (
            <p className="text-xs text-[#6b6b6b]">
              Esta clase tiene reservas en curso: para cambiar de tutor,
              reasigna cada reserva desde{" "}
              <Link href={enlace("/academia/reservas")} className="font-semibold text-brand hover:underline">
                Reservas
              </Link>
              .
            </p>
          ) : tutorFuera ? (
            <p className="text-xs text-[#8f6110]">
              El tutor de esta clase ya no está activo en tu academia. Elige
              otro para poder guardarla.
            </p>
          ) : tutores.length === 0 ? (
            <p className="text-xs text-[#6b6b6b]">
              Todavía no tienes tutores activos.{" "}
              <Link href={enlace("/academia/tutores")} className="font-semibold text-brand hover:underline">
                Invita al primero
              </Link>
              .
            </p>
          ) : (
            <p className="text-xs text-[#6b6b6b]">
              Solo aparecen los tutores con la identidad verificada.
            </p>
          )}
        </div>

        <div className="grid gap-1.5">
          <Label htmlFor="title" className={LABEL}>
            Título
          </Label>
          <Input
            id="title"
            value={titulo}
            onChange={(e) => {
              setTitulo(e.target.value);
              limpiar("title");
            }}
            maxLength={MAX_TITULO}
            placeholder="Ej: Inglés para entrevistas tech"
            className={FIELD}
            {...invalido("title")}
          />
          <ErrorCampo id="title" msg={errores.title} />
          <p className="text-xs text-[#6b6b6b]">Máx. {MAX_TITULO} caracteres.</p>
        </div>

        <div className="grid gap-1.5">
          <Label htmlFor="outcome" className={LABEL}>
            Resultado (opcional)
          </Label>
          <Input
            id="outcome"
            value={outcome}
            onChange={(e) => setOutcome(e.target.value)}
            maxLength={MAX_OUTCOME}
            placeholder="Ej: apruebas tu entrevista técnica en inglés"
            className={FIELD}
          />
          <p className="text-xs text-[#6b6b6b]">
            Máx. {MAX_OUTCOME} caracteres. Es la línea que se lee bajo el título.
          </p>
        </div>

        <div className="grid gap-1.5">
          <Label htmlFor="description" className={LABEL}>
            Descripción
          </Label>
          <Textarea
            id="description"
            value={descripcion}
            onChange={(e) => setDescripcion(e.target.value)}
            rows={4}
            placeholder={"Explica la metodología y qué incluye la mentoría…\n\nPara viñetas, empieza la línea con «- »."}
            className="rounded-[8px] px-3.5 placeholder:text-[#8c8c8c]"
          />
        </div>

        <fieldset
          id="categorias"
          tabIndex={-1}
          className="grid gap-2 rounded-[8px] outline-none"
          {...(errores.categorias ? { "aria-describedby": "categorias-error" } : {})}
        >
          <legend className={LABEL}>Categorías (elige al menos 1)</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {categories.map((c) => {
              const on = selected.has(c.id);
              return (
                <label
                  key={c.id}
                  className={cn(
                    "inline-flex h-9 cursor-pointer items-center rounded-full border px-4 text-[13px] transition-colors has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50",
                    on
                      ? "border-brand bg-brand font-semibold text-white"
                      : "border-[#e0e0e0] bg-card text-[#6b6b6b] hover:border-brand hover:text-brand",
                  )}
                >
                  <input
                    type="checkbox"
                    className="sr-only"
                    checked={on}
                    onChange={() => toggleCategory(c.id)}
                  />
                  {c.name}
                </label>
              );
            })}
          </div>
          <ErrorCampo id="categorias" msg={errores.categorias} />
        </fieldset>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label htmlFor="level" className={LABEL}>
              Nivel (opcional)
            </Label>
            <select
              id="level"
              value={nivel}
              onChange={(e) => setNivel(e.target.value)}
              className={`${FIELD} border bg-transparent`}
            >
              <option value="">Sin especificar</option>
              {PRODUCT_LEVELS.map((l) => (
                <option key={l.value} value={l.value}>
                  {l.label}
                </option>
              ))}
            </select>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="language" className={LABEL}>
              Idioma en que se imparte (opcional)
            </Label>
            <select
              id="language"
              value={idioma}
              onChange={(e) => setIdioma(e.target.value)}
              className={`${FIELD} border bg-transparent`}
            >
              <option value="">Sin especificar</option>
              {PRODUCT_LANGUAGES.map((l) => (
                <option key={l.value} value={l.value}>
                  {l.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid gap-1.5">
          <p className={LABEL}>Imagen de portada (opcional)</p>
          <p className="text-xs text-[#6b6b6b]">
            Es la miniatura de la tarjeta en el catálogo. {PRODUCT_IMAGE_HINT}.
          </p>
          <CoverImagePicker
            currentUrl={coverUrl}
            file={cover}
            onPick={setCover}
            onClear={() => setCover(null)}
            disabled={loading}
          />
        </div>
      </PanelCard>

      {/* ── 2 · Formato, precio y duración ────────────────────────────── */}
      <PanelCard className="flex flex-col gap-4">
        <h2 className={CARD_TITLE}>Formato, precio y duración</h2>

        <div role="radiogroup" aria-label="Tipo de clase" className="grid gap-3 sm:grid-cols-3">
          {PRICING.map((p) => (
            <OpcionTarjeta
              key={p.id}
              icon={p.icon}
              titulo={p.label}
              descripcion={p.descripcion}
              selected={pricingModel === p.id}
              onSelect={() => setPricingModel(p.id)}
            />
          ))}
        </div>

        {/* RA-23 · el precio es uno de los tres ajustes independientes.
            RA-22 · sin comisión acordada, «De pago» se enseña apagado y con
            el porqué. */}
        <div role="radiogroup" aria-label="Precio" className="grid gap-3 sm:grid-cols-2">
          <OpcionTarjeta
            icon={GiftIcon}
            titulo="Gratis"
            descripcion="Los alumnos la reservan sin pagar."
            selected={!dePago}
            onSelect={() => {
              setDePago(false);
              limpiar("price");
            }}
          />
          <OpcionTarjeta
            icon={WalletIcon}
            titulo="De pago"
            descripcion={
              conComision
                ? "Los alumnos pagan al reservar."
                : "Disponible cuando tu academia tenga comisión acordada con Enséñame Ya."
            }
            selected={dePago}
            onSelect={() => setDePago(true)}
            disabled={!conComision && !dePago}
          />
        </div>
        {!conComision && dePago ? (
          <p className="text-xs text-[#8f6110]">
            Tu academia ya no tiene comisión acordada: esta clase solo se
            podrá guardar como gratuita.
          </p>
        ) : null}

        <div className="grid gap-4 sm:grid-cols-2">
          {dePago ? (
            <div className="grid gap-1.5 self-start">
              <Label htmlFor="price" className={LABEL}>
                {pricingModel === "per_hour"
                  ? "Precio por hora"
                  : pricingModel === "per_package"
                    ? "Precio del paquete"
                    : "Precio"}
              </Label>
              <Input
                id="price"
                type="number"
                inputMode="decimal"
                min={0}
                step="0.01"
                value={precio}
                onChange={(e) => {
                  setPrecio(e.target.value);
                  limpiar("price");
                }}
                placeholder="40"
                className={FIELD}
                {...invalido("price")}
              />
              <ErrorCampo id="price" msg={errores.price} />
            </div>
          ) : null}
          <div className="grid gap-1.5 self-start">
            <Label className={LABEL}>Moneda</Label>
            <Input value={CURRENCY} disabled readOnly className={FIELD} />
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="grid gap-1.5 self-start">
            <Label htmlFor="session_duration_min" className={LABEL}>
              Duración de la sesión (min)
            </Label>
            <Input
              id="session_duration_min"
              type="number"
              inputMode="numeric"
              min={30}
              step={5}
              value={duracion}
              onChange={(e) => {
                setDuracion(e.target.value);
                limpiar("session_duration_min");
              }}
              className={FIELD}
              {...invalido("session_duration_min")}
            />
            <ErrorCampo id="session_duration_min" msg={errores.session_duration_min} />
          </div>

          {pricingModel === "per_package" ? (
            <div className="grid gap-1.5 self-start">
              <Label htmlFor="package_num_sessions" className={LABEL}>
                Sesiones del paquete
              </Label>
              <Input
                id="package_num_sessions"
                type="number"
                inputMode="numeric"
                min={1}
                step={1}
                value={paquete}
                onChange={(e) => {
                  setPaquete(e.target.value);
                  limpiar("package_num_sessions");
                }}
                className={FIELD}
                {...invalido("package_num_sessions")}
              />
              <ErrorCampo id="package_num_sessions" msg={errores.package_num_sessions} />
            </div>
          ) : (
            <div className="grid gap-1.5 self-start">
              <Label htmlFor="start_time_increment_min" className={LABEL}>
                Las clases pueden empezar
              </Label>
              <select
                id="start_time_increment_min"
                value={incremento}
                onChange={(e) => setIncremento(e.target.value)}
                className={`${FIELD} border bg-transparent`}
              >
                <option value="">Al ritmo de la duración</option>
                {INCREMENTOS.map((n) => (
                  <option key={n} value={n}>
                    Cada {n} min
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      </PanelCard>

      {/* ── 3 · Visibilidad y agenda (RA-23) ──────────────────────────────
          Lote 1 · tres bloques. «¿Quién elige el horario?» solo para las de
          tus alumnos (`assigned` es para alumnos de su lista, RA-24) y
          «¿Cómo se confirma?» solo cuando reserva el alumno. */}
      <PanelCard className="flex flex-col gap-4">
        <h2 className={CARD_TITLE}>¿Quién la ve?</h2>
        <p className="-mt-2 text-[13px] text-[#6b6b6b]">
          Decide si la clase sale en el catálogo o queda solo para los alumnos de tu academia.
        </p>
        <div role="radiogroup" aria-label="Visibilidad" className="grid gap-3 sm:grid-cols-2">
          <OpcionTarjeta
            icon={GlobeIcon}
            titulo="Pública"
            descripcion={
              permitePublicas
                ? "Sale en el catálogo de Enséñame Ya para cualquier alumno."
                : "Enséñame Ya todavía no habilitó clases públicas para tu academia."
            }
            selected={visibilidad === "public"}
            onSelect={() => setVisibilidad("public")}
            disabled={!permitePublicas && visibilidad !== "public"}
          />
          <OpcionTarjeta
            icon={LockIcon}
            titulo="Solo tus alumnos"
            descripcion="La ven y la reservan solo los alumnos de tu academia."
            selected={visibilidad === "private"}
            onSelect={() => setVisibilidad("private")}
          />
        </div>
        {!permitePublicas && visibilidad === "public" ? (
          <p className="text-xs text-[#8f6110]">
            Enséñame Ya retiró el permiso de clases públicas: déjala solo para
            tus alumnos para poder guardarla.
          </p>
        ) : null}
      </PanelCard>

      {visibilidad === "private" ? (
        <PanelCard className="flex flex-col gap-4">
          <h2 className={CARD_TITLE}>¿Quién elige el horario?</h2>
          <p className="-mt-2 text-[13px] text-[#6b6b6b]">
            El alumno puede reservar en la agenda del tutor, o tu academia le asigna un horario fijo.
          </p>
          <div role="radiogroup" aria-label="Agenda" className="grid gap-3 sm:grid-cols-2">
            <OpcionTarjeta
              icon={CalendarCheckIcon}
              titulo={AGENDA_OFERTA.booking}
              descripcion="El alumno elige la hora en la disponibilidad del tutor."
              selected={agenda === "booking"}
              onSelect={() => setAgenda("booking")}
            />
            <OpcionTarjeta
              icon={CalendarClockIcon}
              titulo={AGENDA_OFERTA.assigned}
              descripcion="El alumno no elige la hora: tu academia le asigna el horario."
              selected={agenda === "assigned"}
              onSelect={() => setAgenda("assigned")}
            />
          </div>
        </PanelCard>
      ) : null}

      {agendaEfectiva === "booking" ? (
        <PanelCard className="flex flex-col gap-4">
          <h2 className={CARD_TITLE}>¿Cómo se confirma?</h2>
          <p className="-mt-2 text-[13px] text-[#6b6b6b]">
            Qué pasa cuando un alumno reserva: si queda confirmada al momento o la acepta el tutor.
          </p>
          <div role="radiogroup" aria-label="Aceptación de reservas" className="grid gap-3 sm:grid-cols-2">
            <OpcionTarjeta
              icon={UserCheckIcon}
              titulo="Automática"
              descripcion="La reserva queda confirmada en cuanto el alumno la hace."
              selected={autoAccept}
              onSelect={() => setAutoAccept(true)}
            />
            <OpcionTarjeta
              icon={ClockIcon}
              titulo="Aceptación manual"
              descripcion="El tutor tiene 24 horas para aceptar cada reserva."
              selected={!autoAccept}
              onSelect={() => setAutoAccept(false)}
            />
          </div>
        </PanelCard>
      ) : null}

      <div className="flex flex-wrap items-center justify-end gap-3">
        <Button asChild variant="outline" className="h-[45px] rounded-[8px] px-5">
          <Link href={enlace("/academia/ofertas")}>Cancelar</Link>
        </Button>
        <Button type="submit" disabled={loading} className="h-[45px] rounded-[8px] px-5 font-semibold">
          {loading ? "Guardando…" : isEdit ? "Guardar cambios" : "Crear clase"}
        </Button>
      </div>
    </form>
  );
}
