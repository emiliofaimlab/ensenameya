import { headers } from "next/headers";

import { requireAcademiaPropia } from "@/lib/auth/academia";
import { createClient } from "@/lib/supabase/server";
import { getUserTimezone } from "@/lib/auth/server";
import { formatMoney } from "@/lib/catalog/format";
import {
  canalesServibles,
  familiasQueSePiden,
  metodosDelPais,
  motivoDeVeto,
  preferenciaVigente,
  rielesDelPais,
} from "@/lib/payments";
import { MONEDA_DEL_SALDO, PAYOUT_BADGE, nombrePais } from "@/lib/payouts";
import { leerCanalesManuales, leerDestinosManuales } from "@/lib/payout-manual";
import type {
  BancoDePais,
  CanalManual,
  CuentaEnmascarada,
  DestinoManualEnmascarado,
  ReglaDePais,
} from "@/lib/payout-account";
import { AcademiaShell } from "@/components/layout/academia-shell";
import {
  PanelCard,
  StatusPill,
  type PillTone,
} from "@/components/layout/panel-shell";
import { PayoutAccountForm } from "../../tutor/payouts/payout-account-form";
import { PaypalConectar } from "../../tutor/payouts/paypal-conectar";
import { PayoutManualForm } from "../../tutor/payouts/payout-manual-form";
import {
  MetodosDeCobro,
  type TarjetaMetodo,
} from "../../tutor/payouts/metodos-de-cobro";
import { LOGOS } from "../../tutor/payouts/logos";

export const metadata = { title: "Ingresos · Enséñame Ya" };

/*
 * ═══════════════════════════════════════════════════════════════════════════
 *  /academia/ingresos (L2 · REQUERIMIENTOS §5 «Ingresos», RA-11, D-5)
 *
 *  Copia `tutor/payouts/page.tsx` (§0.2 del plan: no hay Figma de academias):
 *  la vuelta de PayPal arriba, la fila de cifras, «Cómo cobras», «Mis cuentas»
 *  con el MISMO `MetodosDeCobro` y la tabla de movimientos (aquí, «Órdenes de
 *  pago»). Sin selector de periodo: la pantalla del tutor no lo tiene.
 *
 *  · Cifras: `academia_ingresos` (L1) por moneda, sin convertir. La comisión de
 *    EY es `payments.platform_fee_amount`, NO `commission_pct` (esa es la parte
 *    de la academia y la cifra saldría invertida).
 *  · Órdenes y estado de las cuentas: `academia_ordenes_de_pago` (170300), que
 *    da TODAS las abiertas y las 50 cerradas más recientes.
 *  · «Mis cuentas»: el administrador (`academies.owner_id`) no tiene fila en
 *    `tutor_profiles`; las RPC de escritura ya lo admiten (170300) y los
 *    componentes del tutor no leen `tutor_profiles`, así que se reutilizan tal
 *    cual. El país sale de `academies.payout_country` y lo fija EY.
 *  · D-5: Stripe no paga a academias. Se quita del ruteo con el mismo
 *    `motivoDeVeto` que usa el job, así que la pantalla no puede ofrecer un
 *    riel que el job vaya a saltarse.
 *  · ⚠️ En «Ver como» (admin de EY) NO se pintan los formularios: escribirían
 *    en las cuentas DEL ADMIN, no en las del administrador de la academia. Se
 *    enseña el estado en solo lectura, de los booleanos de la RPC.
 * ═══════════════════════════════════════════════════════════════════════════
 */

/** Una moneda de `academia_ingresos.por_moneda` (jsonb). */
type PorMoneda = {
  moneda: string;
  pagos: number;
  cobrado: number;
  comision_ey: number;
  neto: number;
  reembolsado: number;
  pendiente_sin_orden: number;
  pendiente_en_orden: number;
  pendiente: number;
};

/** Lo que devuelve `academia_ordenes_de_pago(p_academy)` (jsonb). */
type OrdenesDePago = {
  pais_de_cobro: string | null;
  cuentas: {
    banco: boolean;
    banco_wise: boolean;
    paypal: boolean;
    canales: string[];
    metodo_preferido: string | null;
    pais_cuenta: string | null;
    pais_en_conflicto: boolean;
  } | null;
  ordenes: {
    id: string;
    amount: number;
    currency: string;
    status: keyof typeof PAYOUT_BADGE;
    provider: string | null;
    payee_country: string | null;
    retention_until: string | null;
    scheduled_for: string | null;
    paid_at: string | null;
    failed_at: string | null;
    failure_reason: string | null;
    created_at: string;
    abierta: boolean;
    reservas: number;
  }[];
};

/** Mismas píldoras que `tutor/payouts`. */
const PAYOUT_PILL: Record<string, PillTone> = {
  paid: "green",
  processing: "blue",
  scheduled: "blue",
  pending: "amber",
  failed: "red",
  on_hold: "red",
};

/** Mismo criterio que `tutor/payouts`: los tres rieles de banco dicen lo mismo. */
const VIA: Record<string, string> = {
  dlocal: "Transferencia bancaria",
  wise: "Transferencia bancaria",
  stripe: "Transferencia bancaria",
  paypal: "PayPal",
  manual: "Envío a mano",
  "banco-manual": "Transferencia a mano",
  simulated: "Simulado",
};

function moneyLine(list: { currency: string; amount: number }[]): string {
  if (list.length === 0) return "—";
  return list.map((m) => formatMoney(m.amount, m.currency)).join(" · ");
}

/** Igual que `tutor/payouts`, pero en la hora de quien mira (regla de oro 4):
 *  el año solo cuando no es el de hoy. */
const fmtDate = (iso: string, tz: string) => {
  const d = new Date(iso);
  const anio = (x: Date) => x.toLocaleDateString("en", { year: "numeric", timeZone: tz });
  return d.toLocaleDateString("es", {
    day: "numeric",
    month: "short",
    year: anio(d) === anio(new Date()) ? undefined : "numeric",
    timeZone: tz,
  });
};

/** Dos letras para el cuadradito de cada tarjeta (copia de `tutor/payouts`). */
const monograma = (nombre: string) => {
  const mayusculas = nombre.replace(/[^A-ZÁÉÍÓÚÑ]/g, "");
  return (mayusculas.length >= 2 ? mayusculas.slice(0, 2) : nombre.slice(0, 2)).toUpperCase();
};

/** Un tile de cifra, con la estructura de `TileDeSaldo` del tutor. */
function Tile({
  rotulo,
  valor,
  nota,
  className,
}: {
  rotulo: string;
  valor: string;
  nota?: string;
  className?: string;
}) {
  return (
    <PanelCard className={className ?? "p-5"}>
      <dl>
        <dt className="text-xs text-[#6b6b6b]">{rotulo}</dt>
        <dd className="mt-1.5 text-2xl leading-tight font-bold tabular-nums text-[#19191f]">
          {valor}
        </dd>
        {nota ? (
          <dd className="mt-1 text-[12px] leading-[1.4] text-[#6b6b6b]">{nota}</dd>
        ) : null}
      </dl>
    </PanelCard>
  );
}

/** La vuelta de PayPal (`?paypal=`), los mismos seis finales que el tutor. */
function vueltaDePaypal(clave: string | undefined, otraVia: string | null) {
  switch (clave) {
    case "conectado":
      return { urgente: false, titulo: "Tu cuenta de PayPal quedó conectada.",
               detalle: "A partir de ahora te pagamos a esa cuenta." };
    case "cancelado":
      return { urgente: false, titulo: "No conectaste tu cuenta de PayPal.",
               detalle: "Saliste de PayPal sin autorizar. Puedes intentarlo otra vez cuando quieras." };
    case "rechazado":
      return {
        urgente: true,
        titulo: "PayPal no dejó conectar tu cuenta.",
        detalle:
          "Pasa cuando el país o el tipo de cuenta no admite los permisos que PayPal nos pide para pagarte, y no se arregla reintentando." +
          (otraVia
            ? ` Usa ${otraVia}: te pagamos lo mismo y llega igual de bien.`
            : " Escríbenos a info@ensenameya.com y lo resolvemos contigo."),
      };
    case "sin-codigo":
    case "state-invalido":
    case "no-guardado":
    case "error":
      return {
        urgente: true,
        titulo: "No pudimos terminar la conexión con PayPal.",
        detalle:
          "No se guardó nada, así que puedes volver a intentarlo. Si se repite, escríbenos a info@ensenameya.com.",
      };
    default:
      return null;
  }
}

export default async function AcademiaIngresosPage({
  searchParams,
}: {
  searchParams: Promise<{ a?: string; paypal?: string }>;
}) {
  const { a, paypal } = await searchParams;
  const { academia, academyId, verComoId, user } = await requireAcademiaPropia(a);
  const supabase = await createClient();

  // ¿Quien mira es el administrador? Solo él edita «Mis cuentas»: el admin de
  // EY en «Ver como» escribiría en SUS propias cuentas.
  const esElAdministrador = !verComoId && user?.id === academia.owner_id;
  const userId = user?.id ?? "";

  const [
    { data: ingresosData, error: errorIngresos },
    { data: ordenesData, error: errorOrdenes },
    tz,
    { data: catalogoCanales },
  ] = await Promise.all([
    supabase.rpc("academia_ingresos", { p_academy: academyId }),
    supabase.rpc("academia_ordenes_de_pago", { p_academy: academyId }),
    getUserTimezone(),
    // Catálogo público: solo para poner nombre a los canales en «Ver como».
    // Si falla, se cae a la clave; no alimenta ninguna lista.
    leerCanalesManuales(supabase),
  ]);
  const etiquetaCanal = (clave: string) =>
    (catalogoCanales as CanalManual[]).find((c) => c.channel === clave)?.label ?? clave;
  // Regla de oro 10: un fallo NO se pinta como «0» ni como «sin órdenes».
  if (errorIngresos) {
    console.error("[academia/ingresos] academia_ingresos:", errorIngresos.code, errorIngresos.message);
  }
  if (errorOrdenes) {
    console.error("[academia/ingresos] academia_ordenes_de_pago:", errorOrdenes.code, errorOrdenes.message);
  }
  const porMoneda =
    ((ingresosData as { por_moneda?: PorMoneda[] } | null)?.por_moneda ?? []) as PorMoneda[];
  const op = (ordenesData ?? null) as OrdenesDePago | null;
  const ordenes = op?.ordenes ?? [];
  const cuentasRpc = op?.cuentas ?? null;
  const paisDeCobro = op?.pais_de_cobro ?? academia.payout_country ?? null;

  const linea = (campo: keyof PorMoneda) =>
    moneyLine(
      porMoneda
        .filter((m) => Number(m[campo]) !== 0)
        .map((m) => ({ currency: m.moneda, amount: Number(m[campo]) })),
    );

  // ── «Mis cuentas» del administrador ───────────────────────────────────────
  // Lo mismo que lee `tutor/payouts`, con el `userId` del administrador. Solo
  // se pide si él es quien mira.
  let tarjetas: TarjetaMetodo[] = [];
  let preferida: string | null = null;
  const formularios: Record<string, React.ReactNode> = {};
  const acciones: Record<string, React.ReactNode> = {};
  let fallaLaCuenta = false;
  let hayRieles = false;

  if (esElAdministrador && paisDeCobro) {
    const [
      { data: reglas, error: errorReglas },
      { data: cuentaData, error: errorCuenta },
      { data: canalesData, error: errorCanales },
      { data: destinosData, error: errorDestinos },
      { data: prefData, error: errorPref },
      { rieles: rielesTodos },
      { data: bancosData, error: errorBancos },
    ] = await Promise.all([
      supabase
        .from("payout_country_rules")
        .select(
          "country, currency, account_label, account_help, account_types, account_patterns, document_patterns, requires_branch, branch_pattern, branch_label, branch_help, wise_account_type",
        )
        .eq("country", paisDeCobro),
      supabase
        .from("tutor_payout_accounts")
        .select(
          "country, beneficiary_first_name, beneficiary_last_name, beneficiary_document_type, bank_code, bank_account_last4, bank_account_type, bank_branch, updated_at, beneficiary_address_line, beneficiary_city, beneficiary_state, beneficiary_postcode, beneficiary_phone",
        )
        .eq("tutor_id", userId)
        .maybeSingle(),
      leerCanalesManuales(supabase),
      leerDestinosManuales(supabase, userId),
      supabase
        .from("tutor_payout_preferences")
        .select("method")
        .eq("tutor_id", userId)
        .maybeSingle(),
      rielesDelPais(paisDeCobro),
      supabase
        .from("payout_banks")
        .select("bank_code, name, rejects_cpf")
        .eq("country", paisDeCobro)
        .order("name"),
    ]);

    fallaLaCuenta = Boolean(
      errorCuenta ?? errorReglas ?? errorCanales ?? errorDestinos ?? errorPref ?? errorBancos,
    );

    // 🔴 D-5 · fuera los rieles vetados para una orden de academia, con la
    // MISMA función que usa el job. Las familias se recalculan sobre lo que
    // queda: si Stripe era lo único de banco, no hay tarjeta de banco.
    const rieles = rielesTodos.filter((r) => !motivoDeVeto(r.clave, { academia: true }));
    hayRieles = rieles.length > 0;
    const regla = ((reglas ?? []) as ReglaDePais[])[0] ?? null;
    const familias = familiasQueSePiden(rieles.map((r) => r.clave)).filter(
      (f) => f !== "banco" || regla !== null,
    );
    const cuenta = (cuentaData ?? null) as CuentaEnmascarada | null;
    const canales = canalesData as CanalManual[];
    const destinos = destinosData as DestinoManualEnmascarado[];
    const bancos = (bancosData ?? []) as BancoDePais[];

    const canalesQueSirven = new Set(
      canalesServibles(
        rieles.map((r) => r.clave),
        canales.map((c) => c.channel),
      ),
    );
    const canalesOfrecidos: CanalManual[] = canales.map((c) => ({
      ...c,
      is_active: c.is_active && canalesQueSirven.has(c.channel),
    }));
    const metodos = metodosDelPais({
      rieles,
      familias,
      canalesActivos: canalesOfrecidos.filter((c) => c.is_active).map((c) => c.channel),
    });
    preferida = preferenciaVigente(prefData?.method ?? null, metodos);

    const cuentaDeEstePais = cuenta !== null && cuenta.country === paisDeCobro;
    const destinoDe = (canal: string) => destinos.find((d) => d.channel === canal) ?? null;
    const faltaDireccion =
      cuentaDeEstePais &&
      regla?.wise_account_type != null &&
      !(
        cuenta?.beneficiary_address_line &&
        cuenta?.beneficiary_city &&
        cuenta?.beneficiary_postcode &&
        cuenta?.beneficiary_phone
      );
    const paypalTieneAlternativa = metodos.some((m) => m.clave !== "paypal");

    tarjetas = metodos.map((m): TarjetaMetodo => {
      if (m.clave === "banco") {
        const nombreDelBanco =
          bancos.find((b) => b.bank_code === cuenta?.bank_code)?.name ?? null;
        return {
          clave: "banco",
          nombre: "Transferencia bancaria",
          logo: null,
          monograma: "TR",
          descripcion: `A tu cuenta en ${nombrePais(paisDeCobro)}, en ${regla?.currency ?? MONEDA_DEL_SALDO}.`,
          automatico: m.automatico,
          listo: cuentaDeEstePais,
          detalle: cuentaDeEstePais
            ? `${nombreDelBanco ?? cuenta!.bank_code} · ····${cuenta!.bank_account_last4}`
            : cuenta
              ? `Tienes datos de ${nombrePais(cuenta.country)} guardados, pero a ${nombrePais(paisDeCobro)} no llega esa transferencia.`
              : null,
          aviso: null,
          subtarea: faltaDireccion ? "Te faltan datos del titular." : null,
          conectar: false,
        };
      }
      const canal = canales.find((c) => c.channel === m.canal);
      const destino = destinoDe(m.canal!);
      const conectadaPorOauth = Boolean(destino?.verified_account_id);
      return {
        clave: m.clave,
        nombre: canal?.label ?? m.clave,
        logo: LOGOS[m.clave] ?? null,
        monograma: monograma(canal?.label ?? m.clave),
        descripcion: m.clave === "paypal" ? "A tu saldo de PayPal, en dólares." : "",
        automatico: m.automatico,
        listo: destino !== null,
        detalle: destino
          ? `${conectadaPorOauth ? "Cuenta conectada" : "Registrada"} · ${destino.handle_masked}`
          : null,
        aviso:
          m.clave === "paypal" && destino === null
            ? {
                texto: paypalTieneAlternativa
                  ? "Si PayPal te dice que esto no está disponible en tu país, no insistas: no depende de ti ni de nosotros. Elige otro método de esta lista y te pagamos lo mismo."
                  : "Si PayPal te dice que esto no está disponible en tu país, escríbenos a info@ensenameya.com: buscamos otra vía para pagarte.",
                tono: "info" as const,
              }
            : null,
        subtarea: null,
        conectar: m.clave === "paypal",
      };
    });

    // La IP para sellar la autorización del formulario bancario, como el tutor.
    const cabeceras = await headers();
    const ip =
      cabeceras.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      cabeceras.get("x-real-ip")?.trim() ||
      null;

    for (const m of metodos) {
      if (m.clave === "banco" && regla) {
        formularios.banco = (
          <PayoutAccountForm
            key={paisDeCobro}
            regla={regla}
            bancos={bancos}
            cuenta={cuenta}
            paisDeclarado={paisDeCobro}
            ipDelTutor={ip}
            etiquetaPais={nombrePais(paisDeCobro)}
            etiquetaPaisGuardado={cuenta ? nombrePais(cuenta.country) : null}
          />
        );
      } else if (m.clave === "paypal") {
        // 🔑 La vuelta del OAuth a ESTA pantalla (`lib/payments/paypal-vuelta`).
        acciones.paypal = (
          <PaypalConectar
            key="paypal"
            conectada={Boolean(destinoDe("paypal")?.verified_account_id)}
            compacto
            vuelta="/academia/ingresos"
          />
        );
      } else if (m.canal) {
        formularios[m.clave] = (
          <PayoutManualForm
            key={`${paisDeCobro}-${m.canal}`}
            canales={canalesOfrecidos}
            destinos={destinos}
            etiquetaPais={nombrePais(paisDeCobro)}
            esLaUnicaVia={metodos.length === 1}
            canalFijo={m.canal}
          />
        );
      }
    }
  }

  const otraVia = tarjetas.find((t) => t.clave !== "paypal")?.nombre ?? null;
  const vuelta = esElAdministrador ? vueltaDePaypal(paypal, otraVia) : null;

  // Estado de las cuentas en solo lectura (admin de EY en «Ver como»).
  const resumenCuentas = cuentasRpc
    ? [
        cuentasRpc.paypal ? "PayPal" : null,
        cuentasRpc.banco ? "Transferencia bancaria" : null,
        ...cuentasRpc.canales.filter((c) => c !== "paypal").map(etiquetaCanal),
      ].filter((x): x is string => Boolean(x))
    : [];

  return (
    <AcademiaShell
      verComoId={verComoId}
      title="Ingresos"
      description="Lo que cobra tu academia, la comisión de Enséñame Ya y las órdenes de pago. Se paga cada lunes al administrador de la academia."
    >
      {vuelta ? (
        <PanelCard
          className={
            vuelta.urgente
              ? "border-[1.5px] border-[#f0bfbf] bg-[#fff8f8]"
              : "border-[1.5px] border-[#bfe3c9] bg-success-muted"
          }
        >
          <div role="status">
            <p className="text-[15px] font-bold text-[#19191f]">{vuelta.titulo}</p>
            <p className="mt-1 text-[13px] leading-[1.55] text-[#4d4d4d]">{vuelta.detalle}</p>
          </div>
        </PanelCard>
      ) : null}

      {/* RA-11 · una cuenta por persona y país: si el administrador también es
          tutor en otro país, su cuenta no puede pagar las dos órdenes. */}
      {cuentasRpc?.pais_en_conflicto ? (
        <PanelCard className="border-[1.5px] border-[#f0bfbf] bg-[#fff8f8]">
          <p className="text-[15px] font-bold text-[#19191f]">
            {esElAdministrador
              ? "Tu cuenta bancaria no puede recibir los pagos de la academia"
              : "La cuenta bancaria del administrador no puede recibir los pagos de la academia"}
          </p>
          <p className="mt-1 text-[13px] leading-[1.55] text-[#4d4d4d]">
            {cuentasRpc.pais_cuenta
              ? `${esElAdministrador ? "Tus datos bancarios son" : "Sus datos bancarios son"} de ${nombrePais(cuentasRpc.pais_cuenta)}`
              : esElAdministrador
                ? "Tus datos de cobro como tutor son de otro país"
                : "Sus datos de cobro como tutor son de otro país"}
            {paisDeCobro ? ` y la academia cobra en ${nombrePais(paisDeCobro)}` : ""}.
            {esElAdministrador
              ? " Usa PayPal para la academia o escríbenos a info@ensenameya.com y lo resolvemos contigo."
              : " Solo el administrador puede resolverlo, con PayPal o escribiendo a info@ensenameya.com."}
          </p>
        </PanelCard>
      ) : null}

      {/* Cifras. Por moneda y sin convertir (decisión del 11-sep: sin tasa). */}
      {errorIngresos ? (
        <PanelCard className="border-[#f0bfbf] bg-[#fdf5f5]">
          <p className="text-[13px] text-[#bf3333]">
            No pudimos cargar tus cifras. Recarga la página; si vuelve a fallar,
            escríbenos a soporte.
          </p>
        </PanelCard>
      ) : (
        <div id="saldo" className="grid scroll-mt-24 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Tile
            className="border-brand p-5"
            rotulo="Pendiente de pago"
            valor={linea("pendiente")}
            nota="Lo ganado que todavía no se pagó."
          />
          <Tile
            rotulo="Cobrado"
            valor={linea("cobrado")}
            nota="Lo que pagaron tus alumnos, sin el cargo por servicio."
          />
          <Tile rotulo="Comisión de Enséñame Ya" valor={linea("comision_ey")} />
          <Tile rotulo="Neto para la academia" valor={linea("neto")} />
        </div>
      )}

      {/* Cómo cobras — mismos rótulos que el tutor. */}
      <PanelCard id="como-cobras" className="scroll-mt-24">
        <h2 className="text-base font-semibold text-[#19191f]">Cómo cobras</h2>
        <dl className="mt-4 grid gap-x-8 gap-y-5 sm:grid-cols-3">
          <div>
            <dt className="text-xs text-[#6b6b6b]">País de pago</dt>
            <dd
              className="mt-1.5 text-sm text-[#19191f]"
              title="El país de cobro de la academia lo fija Enséñame Ya."
            >
              {paisDeCobro ? (
                nombrePais(paisDeCobro)
              ) : (
                <StatusPill tone="amber">Sin determinar</StatusPill>
              )}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-[#6b6b6b]">Frecuencia</dt>
            <dd className="mt-1.5 text-sm text-[#19191f]">Cada lunes</dd>
          </div>
          <div>
            <dt className="text-xs text-[#6b6b6b]">Método preferido</dt>
            <dd className="mt-1.5 flex flex-wrap items-center gap-2 text-sm text-[#19191f]">
              {(() => {
                const clave = esElAdministrador ? preferida : cuentasRpc?.metodo_preferido ?? null;
                if (!clave) return <StatusPill tone="amber">Sin elegir</StatusPill>;
                const nombre =
                  tarjetas.find((t) => t.clave === clave)?.nombre ??
                  (clave === "banco" ? "Transferencia bancaria" : clave === "paypal" ? "PayPal" : etiquetaCanal(clave));
                return <StatusPill tone="blue">{nombre}</StatusPill>;
              })()}
            </dd>
          </div>
        </dl>
      </PanelCard>

      {/* Mis cuentas — el MISMO componente que el tutor, para el administrador. */}
      <PanelCard id="mis-cuentas" className="scroll-mt-24">
        <h2 className="text-base font-semibold text-[#19191f]">Mis cuentas</h2>

        {!paisDeCobro ? (
          <p className="mt-2 max-w-[70ch] text-[13px] leading-[1.6] text-[#4d4d4d]">
            Enséñame Ya todavía no fijó el país de cobro de tu academia. Escríbenos
            a info@ensenameya.com; mientras tanto, lo que gana tu academia se
            sigue acumulando.
          </p>
        ) : !esElAdministrador ? (
          // «Ver como»: solo lectura, sin un dato de cobro.
          errorOrdenes ? (
            <p className="mt-2 text-[13px] font-medium text-[#bf3333]">
              No pudimos leer el estado de las cuentas.
            </p>
          ) : (
            <p className="mt-2 max-w-[70ch] text-[13px] leading-[1.6] text-[#4d4d4d]">
              {cuentasRpc === null
                ? "La academia no tiene administrador asignado: no hay cuentas que mostrar."
                : resumenCuentas.length > 0
                  ? `Cuentas del administrador: ${resumenCuentas.join(", ")}.`
                  : "El administrador todavía no conectó ninguna cuenta de cobro."}{" "}
              Solo el administrador de la academia puede editarlas.
            </p>
          )
        ) : fallaLaCuenta ? (
          <p className="mt-2 max-w-[620px] text-[13px] font-medium text-[#bf3333]">
            No pudimos leer tus datos de cobro ahora mismo. Vuelve a cargar la
            página; si sigue igual, escríbenos antes de volver a completarlos —
            lo que tengas guardado sigue estando.
          </p>
        ) : !hayRieles || tarjetas.length === 0 ? (
          <p className="mt-2 max-w-[70ch] text-[13px] leading-[1.6] text-[#4d4d4d]">
            Hoy no tenemos ninguna vía para hacerte llegar dinero a{" "}
            {nombrePais(paisDeCobro)}, así que no te pedimos datos que no íbamos
            a poder usar. <strong>Tu academia sigue vendiendo igual</strong>:
            te avisaremos en cuanto se abra.
          </p>
        ) : (
          <>
            <p className="mt-1 text-[13px] leading-[1.6] text-[#4d4d4d]">
              Conecta las que quieras; la estrella marca la predeterminada.
            </p>
            <MetodosDeCobro
              tarjetas={tarjetas}
              preferida={preferida}
              formularios={formularios}
              acciones={acciones}
            />
          </>
        )}

        {/* D-5, en una línea, y solo si hay tarjetas que explicar. */}
        {hayRieles ? (
          <p className="mt-3 text-[12px] text-[#6b6b6b]">
            Stripe todavía no paga a academias; por eso no aparece aquí.
          </p>
        ) : null}
      </PanelCard>

      {/* Órdenes de pago — la tabla de «Movimientos» del tutor. */}
      <PanelCard id="ordenes" className="scroll-mt-24">
        <h2 className="text-base font-semibold text-[#19191f]">Órdenes de pago</h2>
        {errorOrdenes ? (
          <p className="mt-3 text-[13px] text-[#bf3333]">
            No pudimos cargar las órdenes de pago. Recarga la página; no quiere
            decir que no las haya.
          </p>
        ) : ordenes.length === 0 ? (
          <p className="mt-3 text-[13px] text-[#6b6b6b]">
            Aquí verás cada orden de pago con su estado y las reservas que la
            componen. Todavía no tienes ninguna.
          </p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[680px] border-collapse">
              <thead>
                <tr>
                  {["Fecha", "Vía", "Reservas", "Estado", "Monto"].map((h, i) => (
                    <th
                      key={h}
                      scope="col"
                      className={`border-b border-[#e0e0e0] pb-2.5 pr-3 text-[11px] font-semibold uppercase tracking-[0.05em] text-[#6b6b6b] ${
                        i === 4 ? "pr-0 text-right" : "text-left"
                      }`}
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {ordenes.map((p) => {
                  const b = PAYOUT_BADGE[p.status];
                  const n = Number(p.reservas);
                  return (
                    <tr key={p.id}>
                      <td className="border-b border-[#efefef] py-3.5 pr-3 align-top text-[13px] text-[#19191f]">
                        {fmtDate(p.paid_at ?? p.scheduled_for ?? p.created_at, tz)}
                        {p.abierta ? (
                          <span className="mt-0.5 block text-[11.5px] text-[#6b6b6b]">
                            {p.scheduled_for ? "Programado" : "En cola"}
                          </span>
                        ) : null}
                      </td>
                      <td className="border-b border-[#efefef] py-3.5 pr-3 align-top text-[13px] text-[#4d4d4d]">
                        {p.provider ? (VIA[p.provider] ?? p.provider) : "Por decidir"}
                      </td>
                      <td className="border-b border-[#efefef] py-3.5 pr-3 align-top text-[13px] text-[#4d4d4d]">
                        {/* Cero no es «cero reservas» (regla 10): se dice «—». */}
                        {n > 0 ? `${n} ${n === 1 ? "reserva" : "reservas"}` : "—"}
                      </td>
                      <td className="border-b border-[#efefef] py-3.5 pr-3 align-top">
                        <StatusPill tone={PAYOUT_PILL[p.status] ?? "neutral"}>
                          {b?.label ?? p.status}
                        </StatusPill>
                        {p.failure_reason && (p.status === "failed" || p.status === "on_hold") ? (
                          <span className="mt-1 block max-w-[260px] text-[11.5px] text-[#6b6b6b]">
                            {p.failure_reason}
                          </span>
                        ) : null}
                      </td>
                      <td className="border-b border-[#efefef] py-3.5 text-right align-top text-[13px] font-semibold tabular-nums text-[#19191f]">
                        {formatMoney(p.amount, p.currency)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </PanelCard>
    </AcademiaShell>
  );
}
