import "server-only";

import { adminDb } from "@/lib/firebase/admin";
import { gruposFinancieros, importeLiberado, importeRetenido, mercadosDeGrupo } from "@/lib/amazon/apis";
import { eurPorUnidad } from "@/lib/amazon/tiposCambio";
import { marketplaceConocido, marketplacePorNombre } from "./marketplacesConocidos";
import { contarEscrituras, contarLecturas } from "./consumo";

/*
 * Seller Central's «Saldo total» of each marketplace: the balance of its open settlement period plus the money
 * Amazon is still holding (sales not released yet). Checked against Seller Central to the cent.
 *
 * One doc, `config/saldos`, kept in memory; the complete sync refreshes it.
 */

/** `disponible`: «Fondos disponibles» (what can be paid out now); missing in docs written before it existed. */
export type SaldoMercado = {
  moneda: string;
  abierto: number;
  retenido: number;
  disponible?: number;
  /** Start of the open settlement period (ISO), so the 5-minute sync can recount «disponible» alone. */
  inicio?: string;
};
type Doc = { mercados: Record<string, SaldoMercado>; actualizadoEn: string | null };

const g = globalThis as unknown as { __saldos?: Doc };
const ref = () => adminDb().collection("config").doc("saldos");
const r2 = (v: number) => Math.round(v * 100) / 100;

export async function obtenerSaldos(): Promise<Doc> {
  if (g.__saldos) return g.__saldos;
  const snap = await ref().get();
  contarLecturas(1);
  g.__saldos = { mercados: (snap.get("mercados") as Doc["mercados"] | undefined) ?? {}, actualizadoEn: (snap.get("actualizadoEn") as string | undefined) ?? null };
  return g.__saldos;
}

/** Re-reads every marketplace's balance; `conVentas` adds marketplaces that may hold money without an open period yet. */
export async function actualizarSaldos(conVentas: string[]): Promise<void> {
  const mercados: Record<string, SaldoMercado> = {};
  const hace = (dias: number) => new Date(Date.now() - dias * 24 * 3600_000);

  // Open settlement periods: each belongs to one marketplace, told by its events.
  const inicios: Record<string, Date> = {};
  for (const gr of await gruposFinancieros(hace(90))) {
    const total = Number(gr.OriginalTotal?.CurrencyAmount) || 0;
    if (gr.ProcessingStatus !== "Open" || !gr.FinancialEventGroupId || !total) continue;
    const id = (await mercadosDeGrupo(gr.FinancialEventGroupId)).map(marketplacePorNombre).find(Boolean);
    if (!id) continue;
    const m = (mercados[id] ??= { moneda: gr.OriginalTotal?.CurrencyCode ?? "EUR", abierto: 0, retenido: 0 });
    m.abierto = r2(m.abierto + total);
    const inicio = gr.FinancialEventGroupStart ? new Date(gr.FinancialEventGroupStart) : null;
    if (inicio && (!inicios[id] || inicio < inicios[id])) inicios[id] = inicio;
  }

  // What can be paid out now: released since the open period started (a failure leaves it out: shown as the open balance).
  for (const [id, inicio] of Object.entries(inicios)) {
    mercados[id].inicio = inicio.toISOString();
    const r = await importeLiberado(id, inicio).catch(() => null);
    if (r) mercados[id].disponible = r2(r.importe);
  }

  // Money held back, per marketplace.
  for (const id of new Set([...Object.keys(mercados), ...conVentas])) {
    const r = await importeRetenido(id, hace(60));
    if (!r.importe) continue;
    const m = (mercados[id] ??= { moneda: r.moneda ?? marketplaceConocido(id)?.moneda ?? "EUR", abierto: 0, retenido: 0 });
    m.retenido = r2(m.retenido + r.importe);
  }

  const doc = await obtenerSaldos();
  if (JSON.stringify(doc.mercados) === JSON.stringify(mercados)) return;
  const nuevo = { mercados, actualizadoEn: new Date().toISOString() };
  await ref().set(nuevo);
  contarEscrituras(1);
  g.__saldos = nuevo;
}

/**
 * Light refresh for the 5-minute sync: only «Para retirar», from the open periods the hourly stage found (one or two
 * calls per marketplace). Writes only when an amount changed. Returns writes done.
 */
export async function actualizarDisponibles(): Promise<number> {
  const doc = await obtenerSaldos();
  const mercados = structuredClone(doc.mercados);
  for (const [id, m] of Object.entries(mercados)) {
    if (!m.inicio) continue;
    const r = await importeLiberado(id, new Date(m.inicio)).catch(() => null);
    if (r) m.disponible = r2(r.importe);
  }
  if (JSON.stringify(doc.mercados) === JSON.stringify(mercados)) return 0;
  const nuevo = { mercados, actualizadoEn: new Date().toISOString() };
  await ref().set(nuevo);
  contarEscrituras(1);
  g.__saldos = nuevo;
  return 1;
}

/**
 * `disponible`: what can be paid out now («Fondos disponibles» next to «Solicitar pago»): the open period's balance
 * (never below 0). Amazon may hold part of it as a reserve, which the API doesn't tell until the period closes.
 */
export type SaldoPais = { marketplaceId: string; codigoPais: string; pais: string; importe: number; moneda: string; eur: number; disponible: number; disponibleEur: number; retenido: number; retenidoEur: number };

const disponibleDe = (m: SaldoMercado) => Math.max(0, r2(m.disponible ?? m.abierto));

/** Each marketplace's balance, in its currency and in euros (rounded to the cent), the biggest first. */
export async function saldosPorMercado(): Promise<SaldoPais[]> {
  const { mercados } = await obtenerSaldos();
  const lista: SaldoPais[] = [];
  for (const [id, m] of Object.entries(mercados)) {
    const importe = r2(m.abierto + m.retenido);
    const disponible = disponibleDe(m);
    const cambio = await eurPorUnidad(m.moneda, new Date());
    const conocido = marketplaceConocido(id);
    lista.push({ marketplaceId: id, codigoPais: conocido?.codigoPais ?? "", pais: conocido?.pais ?? id, importe, moneda: m.moneda, eur: r2(importe * cambio), disponible, disponibleEur: r2(disponible * cambio), retenido: r2(m.retenido), retenidoEur: r2(m.retenido * cambio) });
  }
  return lista.sort((a, b) => b.eur - a.eur);
}

/** What can be paid out now: one marketplace in its currency, or all of them in euros (sum of each one's rounded euros). */
export async function disponibleTotal(marketplaceId: string | null): Promise<{ importe: number; moneda: string } | null> {
  const { mercados } = await obtenerSaldos();
  if (marketplaceId) {
    const m = mercados[marketplaceId];
    return { importe: m ? disponibleDe(m) : 0, moneda: m?.moneda ?? marketplaceConocido(marketplaceId)?.moneda ?? "EUR" };
  }
  if (Object.keys(mercados).length === 0) return null;
  return { importe: r2((await saldosPorMercado()).reduce((t, p) => t + p.disponibleEur, 0)), moneda: "EUR" };
}

/**
 * The balance to show: one marketplace in its own currency, or all of them added up in euros (the sum of each one's
 * rounded euros, so the per-country amounts shown next to it always add up to it).
 */
export async function saldoTotal(marketplaceId: string | null): Promise<{ importe: number; moneda: string } | null> {
  const { mercados } = await obtenerSaldos();
  if (marketplaceId) {
    const m = mercados[marketplaceId];
    return { importe: m ? r2(m.abierto + m.retenido) : 0, moneda: m?.moneda ?? marketplaceConocido(marketplaceId)?.moneda ?? "EUR" };
  }
  if (Object.keys(mercados).length === 0) return null;
  return { importe: r2((await saldosPorMercado()).reduce((t, p) => t + p.eur, 0)), moneda: "EUR" };
}
