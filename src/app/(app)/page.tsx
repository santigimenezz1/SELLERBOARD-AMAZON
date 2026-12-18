import { cargarMarketplaces, cargarUltimaSync, syncEnCurso } from "@/lib/datos/panel";
import { datosVentas } from "@/lib/datos/almacen";
import { consumoDeHoy } from "@/lib/datos/consumo";
import { construirPanel, resolverPanel } from "@/lib/datos/tablero";
import { formatFechaHora, formatMoneda } from "@/lib/format";
import { saldosPorMercado, saldoTotal } from "@/lib/datos/saldos";
import { saldoPendiente } from "@/lib/datos/saldoPendiente";
import { Bandera } from "@/components/Bandera";
import { isAmazonConfigured } from "@/lib/amazon/cliente";
import { BotonSync } from "@/components/panel/BotonSync";
import { VistaPanel } from "@/components/panel/VistaPanel";
import { AvisoSuscripciones } from "@/components/suscripciones/AvisoSuscripciones";
import { listarSuscripciones } from "@/lib/datos/suscripciones";
import { CON_SUSCRIPCIONES } from "@/lib/datos/suscripcionesCalc";
import { diaMadrid } from "@/lib/datos/fechas";
import { modoDemo } from "@/lib/auth/demo";
import { AvisoDemo } from "@/components/AvisoDemo";
import type { DatosVentas } from "@/lib/datos/almacen";

const texto = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

/*
 * Simplified phase 1: sales, orders and units only. The profit maths (fees,
 * VAT, cost, net profit) still runs in the sync and in cargarPanel; the
 * <Tarjetas>, <GraficoDiario> and <TablaProductos> components show it once
 * re-enabled.
 */
export default async function PanelPage({ searchParams }: PageProps<"/">) {
  const sp = await searchParams;
  // A guest sees the panel empty: nothing of the owner's is loaded.
  const demo = await modoDemo();
  const [marketplaces, ultimaSync, enCurso] = demo
    ? ([[], null, false] as [Awaited<ReturnType<typeof cargarMarketplaces>>, null, boolean])
    : await Promise.all([cargarMarketplaces(), cargarUltimaSync(), syncEnCurso()]);

  const panel = resolverPanel(
    { p: texto(sp.p), e: texto(sp.e), desde: texto(sp.desde), hasta: texto(sp.hasta), pais: texto(sp.pais), mes: texto(sp.mes) },
    marketplaces.map((m) => m.id),
  );
  // ~3 Firestore reads per load: the sales data comes from the in-memory mirror (lib/datos/almacen.ts).
  const vacio: DatosVentas = { lineas: [], reembolsos: [], imagenes: new Map() };
  const { lineas, reembolsos, imagenes } = demo ? vacio : await datosVentas(ultimaSync?.id ?? null);
  const consumo = demo ? { lecturas: 0, escrituras: 0 } : await consumoDeHoy();
  const { tarjetas, productos, serie, pedidos } = construirPanel(lineas, reembolsos, panel);
  const fotosPedidos = Object.fromEntries([...new Set(pedidos.pedidos.flatMap((p) => p.lineas.map((l) => l.asin)))].flatMap((a) => (imagenes.has(a) ? [[a, imagenes.get(a)!]] : [])));
  const conVentas = new Set(lineas.map((l) => l.marketplaceId));
  // Seller Central's «Saldo total»: the selected marketplace's, or all of them in euros.
  const saldo = demo ? null : await saldoTotal(panel.estado.pais);
  // With every market: each one's balance next to the total, in euros (they add up to it).
  // Orders placed that Amazon has not charged yet: what will still be added to that balance.
  const pendiente = demo ? null : await saldoPendiente(ultimaSync?.id ?? null, panel.estado.pais);
  const saldosPais = demo || panel.estado.pais ? [] : (await saldosPorMercado()).filter((p) => p.importe !== 0);
  // Payments about to be charged, shown on top (from memory after the first load).
  const suscripciones = !demo && CON_SUSCRIPCIONES ? await listarSuscripciones().catch(() => []) : [];

  return (
    <VistaPanel
      base="/"
      estado={panel.estado}
      hoy={panel.hoy}
      tarjetas={tarjetas}
      seleccionado={panel.seleccionado}
      serie={serie}
      consumo={consumo}
      productos={productos.map((p) => ({ ...p, imagen: imagenes.get(p.asin) ?? null }))}
      pedidos={pedidos}
      imagenes={fotosPedidos}
      // The filter only lists markets with sales: Amazon enrols the account in many more.
      marketplaces={marketplaces.filter((m) => conVentas.has(m.id))}
      acciones={
        demo ? null : (
        <BotonSync
          ultima={ultimaSync ? formatFechaHora(ultimaSync.fecha) : null}
          enCurso={enCurso}
          saldo={
            saldo && (
              <span className="flex items-baseline gap-2 border-l border-white/[0.08] pl-3">
                <span className="text-xs text-ink-400">Saldo total</span>
                <span className="flex flex-col items-end">
                  <span className={`tabular text-xl font-semibold ${saldo.importe < 0 ? "text-danger" : "text-success"}`}>{formatMoneda(saldo.importe, saldo.moneda)}</span>
                  {pendiente && pendiente.importe > 0 && (
                    <span className="tabular text-sm font-medium text-warning" title={`${pendiente.unidades} unidades vendidas que Amazon aún no ha cobrado (estimado)`}>
                      + {formatMoneda(pendiente.importe, pendiente.moneda)} <span className="text-xs font-normal">(saldo pendiente)</span>
                    </span>
                  )}
                </span>
                {saldosPais.length > 1 && (
                  <span className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-l border-white/[0.08] pl-3">
                    {saldosPais.map((p) => (
                      <span
                        key={p.marketplaceId}
                        className="tabular inline-flex items-center gap-1.5 text-sm"
                        title={`${p.pais}: ${formatMoneda(p.importe, p.moneda)}${p.moneda !== "EUR" ? ` (${formatMoneda(p.eur, "EUR")} al cambio de hoy)` : ""}`}
                      >
                        {p.codigoPais && <Bandera codigo={p.codigoPais} />}
                        <span className={p.eur < 0 ? "text-danger" : "text-success"}>{formatMoneda(p.eur, "EUR")}</span>
                      </span>
                    ))}
                  </span>
                )}
              </span>
            )
          }
        />
        )
      }
      avisos={
        demo ? (
          <AvisoDemo />
        ) : (
        <>
          {CON_SUSCRIPCIONES && <AvisoSuscripciones lista={suscripciones} hoy={diaMadrid(new Date())} />}
          {!isAmazonConfigured && (
            <p className="rounded-xl border border-warning/20 bg-warning/10 px-4 py-3 text-sm text-warning">
              Faltan las credenciales de Amazon en <code className="font-mono text-xs">.env.local</code> (SPAPI_LWA_CLIENT_ID, SPAPI_LWA_CLIENT_SECRET, SPAPI_REFRESH_TOKEN).
            </p>
          )}
          {isAmazonConfigured && !ultimaSync && !enCurso && (
            <p className="rounded-xl border border-white/[0.06] bg-ink-900/70 px-4 py-3 text-sm text-ink-300">
              Aún no hay datos. Pulsa <strong className="text-ink-100">Sincronizar ahora</strong> para traer los pedidos de Amazon.
            </p>
          )}
        </>
        )
      }
    />
  );
}
