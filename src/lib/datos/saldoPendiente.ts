import "server-only";

import { eurPorUnidad } from "@/lib/amazon/tiposCambio";
import { asegurarAlmacen, pedidosEnAlmacen } from "./almacen";
import { esVentaAmazon, type Pedido } from "./tipos";

/*
 * «Saldo pendiente»: what the orders already placed will add to the Amazon balance once Amazon ships them (it charges
 * a sale, and adds it to the balance, when it ships: PENDING and UNSHIPPED orders are not in it yet). Estimated from the order amount and what Amazon
 * actually paid on the recently settled sales of the same SKU and market (VAT, fees and FBA taken off).
 * Everything comes from the in-memory mirror: no Firestore reads.
 */

const DIA = 86_400_000;
/** Older unshipped lines are not waiting to ship any more (lost, replaced…): left out. */
const VENTANA_PENDIENTE = 30 * DIA;
/** Settled sales used to learn the payout ratio. */
const VENTANA_RATIO = 60 * DIA;
/** Fewer settled lines than this for a SKU and market: fall back to the market's ratio, then to the whole account's. */
const MINIMO = 5;

const SIN_ENVIAR = new Set(["PENDING", "UNSHIPPED", "PARTIALLY_SHIPPED"]);

const pagado = (p: Pedido) => p.ventaTotal - p.impuestos - p.comisionesAmazon;

export async function saldoPendiente(version: string | null, marketplaceId: string | null): Promise<{ importe: number; moneda: string; unidades: number } | null> {
  await asegurarAlmacen(version);
  const ahora = Date.now();
  const sumas = new Map<string, { venta: number; pago: number; n: number }>();
  const sumar = (k: string, p: Pedido) => {
    const s = sumas.get(k) ?? { venta: 0, pago: 0, n: 0 };
    s.venta += p.ventaTotal;
    s.pago += pagado(p);
    s.n++;
    sumas.set(k, s);
  };
  const pendientes: Pedido[] = [];
  for (const p of pedidosEnAlmacen().values()) {
    if (!esVentaAmazon(p) || p.estado === "CANCELLED" || p.ventaTotal <= 0) continue;
    const edad = ahora - p.fecha.getTime();
    if (p.liquidado) {
      if (edad > VENTANA_RATIO || p.reembolso > 0) continue;
      sumar(`${p.sku}|${p.marketplaceId}`, p);
      sumar(p.marketplaceId, p);
      sumar("", p);
    }
    if (SIN_ENVIAR.has(p.estado) && edad <= VENTANA_PENDIENTE && (!marketplaceId || p.marketplaceId === marketplaceId)) {
      pendientes.push(p);
    }
  }
  const ratio = (p: Pedido) => {
    for (const k of [`${p.sku}|${p.marketplaceId}`, p.marketplaceId, ""]) {
      const s = sumas.get(k);
      if (s && s.n >= MINIMO && s.venta > 0) return s.pago / s.venta;
    }
    return null;
  };
  let eur = 0;
  let unidades = 0;
  for (const p of pendientes) {
    const r = ratio(p);
    if (r === null) continue;
    eur += p.ventaTotal * r;
    unidades += p.unidades;
  }
  // A single market is shown in its own currency, like its balance.
  const moneda = marketplaceId ? (pendientes[0]?.moneda ?? "EUR") : "EUR";
  const importe = moneda === "EUR" ? eur : eur / (await eurPorUnidad(moneda, new Date()));
  return { importe: Math.round(importe * 100) / 100, moneda, unidades };
}
