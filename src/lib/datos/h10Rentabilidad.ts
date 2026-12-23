import { cambioAEur, rangosDePrecio } from "./h10Analisis";
import { calcularTarifa, formatPesoTramo } from "./tarifasFba";
import { SUPUESTOS_INICIALES, type CodigoPais, type EstudioH10, type FichaAmazon, type MercadoXray, type Paquete, type PalabrasMercado, type SupuestosRentabilidad } from "./h10Tipos";

/*
 * What you'd make per unit selling the study's product in one country, and with a share of the market. Pure maths, all
 * in euros: Amazon's figures come from its revenue calculator when uploaded (else estimated, and said so), the rest
 * from the owner's own costs.
 */

const IVA: Record<CodigoPais, number> = { ES: 21, DE: 19, FR: 20, IT: 22, GB: 20, US: 0 };
/** Referral fee of most sports and toy categories. */
const COMISION_HABITUAL = 0.15;
/** Fallbacks when nothing better is known. */
const FBA_POR_DEFECTO = 7;
const ALMACENAMIENTO_POR_DEFECTO = 0.5;
const PUJA_POR_DEFECTO = 0.8;
export const CUOTAS = [0.02, 0.05, 0.1];
/** Months of stock bought up front in the scenarios. */
const MESES_STOCK_INICIAL = 3;

const r2 = (v: number) => Math.round(v * 100) / 100;
const mediana = (xs: number[]) => {
  const o = [...xs].sort((a, b) => a - b);
  return o.length ? (o.length % 2 ? o[(o.length - 1) / 2] : (o[o.length / 2 - 1] + o[o.length / 2]) / 2) : null;
};

/** A figure and where it came from, shown next to it. */
export type Dato = { valor: number; fuente: string };

export type Desglose = {
  precio: number;
  iva: number;
  comision: number;
  tarifaFba: number;
  almacenamiento: number;
  publicidad: number;
  devoluciones: number;
  producto: number;
  beneficio: number;
};

export type RentabilidadPais = {
  codigoPais: CodigoPais;
  entradas: { precio: Dato; comisionPct: Dato; tarifaFba: Dato; almacenamientoMes: Dato; iva: Dato; pujaPpc: Dato };
  /** The competitor whose Amazon fees stand for yours in this country (null without Amazon data). */
  referencia: Referencia | null;
  desglose: Desglose;
  margen: number;
  roi: number;
  /** Highest ACoS (ad spend over ad sales) before a sale loses money. */
  acosMaximo: number;
  /** Lowest price that still covers every cost. */
  precioMinimo: number;
  precios: { precio: number; beneficio: number; margen: number }[];
  /** Units the whole search sells a month (estimate from Xray). */
  unidadesMercado: number;
  escenarios: { cuota: number; unidades: number; beneficioMes: number; inversion: number; mesesRecuperar: number | null }[];
};

/**
 * The competitor read from Amazon whose fees stand for yours: with your box, the one whose package is most alike
 * (`parecido`: every side and the weight within 20 %); without it, the one that sells most there.
 */
export type Referencia = { ficha: FichaAmazon; parecido: boolean | null; motivo: string };

/** How far two packages are apart: the biggest ratio between matching sides (sorted) or weights, as a log. */
function distancia(a: Paquete, b: Paquete): number {
  const la = [a.largo, a.ancho, a.alto].sort((x, y) => y - x);
  const lb = [b.largo, b.ancho, b.alto].sort((x, y) => y - x);
  return Math.max(...la.map((x, i) => Math.abs(Math.log(x / lb[i]))), Math.abs(Math.log(a.peso / b.peso)));
}
const PARECIDO = Math.log(1.2);
export const cajaCompleta = (c?: Paquete | null): c is Paquete => !!c && c.largo > 0 && c.ancho > 0 && c.alto > 0 && c.peso > 0;

export function referenciaAmazon(estudio: EstudioH10, m: MercadoXray, s: SupuestosRentabilidad): Referencia | null {
  const fichas = (estudio.amazon ?? []).map((v) => v.ficha).filter((f) => f.codigoPais === m.codigoPais && f.tarifaFba !== null);
  if (!fichas.length) return null;
  if (cajaCompleta(s.miCaja)) {
    const conCaja = fichas.filter((f) => cajaCompleta(f.paquete));
    if (conCaja.length) {
      const mejor = conCaja.map((f) => ({ f, d: distancia(s.miCaja!, f.paquete!) })).sort((a, b) => a.d - b.d)[0];
      return { ficha: mejor.f, parecido: mejor.d <= PARECIDO, motivo: mejor.d <= PARECIDO ? "su caja es la más parecida a la tuya" : "es la caja menos distinta, pero ninguna se parece a la tuya" };
    }
  }
  // Without your box: the competitor that makes most there (Xray), else the first one read.
  const facturacion = new Map(m.competidores.map((c) => [c.asin, c.facturacion]));
  const lider = [...fichas].sort((a, b) => (facturacion.get(b.asin) ?? 0) - (facturacion.get(a.asin) ?? 0))[0];
  return { ficha: lider, parecido: null, motivo: "es el que más vende (pon las medidas de tu caja para elegir el más parecido)" };
}

/** Profit per unit at a given price, with everything else fixed. */
function desgloseA(precio: number, e: { comisionPct: number; tarifaFba: number; almacenamientoMes: number; iva: number; pujaPpc: number }, s: SupuestosRentabilidad): Desglose {
  const iva = precio - precio / (1 + e.iva / 100);
  const comision = precio * e.comisionPct;
  const almacenamiento = e.almacenamientoMes * s.mesesStock;
  const publicidad = e.pujaPpc / (Math.max(s.conversion, 0.5) / 100);
  const producto = s.costeFabrica + s.envioUnidad;
  // A returned unit usually can't be sold again: its product, freight and fulfilment are lost.
  const devoluciones = (s.devoluciones / 100) * (producto + e.tarifaFba);
  const beneficio = precio - iva - comision - e.tarifaFba - almacenamiento - publicidad - devoluciones - producto;
  return { precio: r2(precio), iva: r2(iva), comision: r2(comision), tarifaFba: r2(e.tarifaFba), almacenamiento: r2(almacenamiento), publicidad: r2(publicidad), devoluciones: r2(devoluciones), producto: r2(producto), beneficio: r2(beneficio) };
}

/** Units a month of the whole search: the units column when the source has it, else revenue over average price. */
function unidadesDelMercado(m: MercadoXray): number {
  const conVentas = m.competidores.filter((c) => c.ventas !== null);
  if (conVentas.length >= m.competidores.length * 0.8 && conVentas.length) {
    // The visible rows only: scaled up to the whole search by revenue.
    const ventas = conVentas.reduce((s, c) => s + (c.ventas ?? 0), 0);
    const facturacionVisible = m.competidores.reduce((s, c) => s + c.facturacion, 0);
    return Math.round(facturacionVisible > 0 ? (ventas * m.facturacionTotal) / facturacionVisible : ventas);
  }
  return m.precioMedio > 0 ? Math.round(m.facturacionTotal / m.precioMedio) : 0;
}

export function rentabilidadPais(estudio: EstudioH10, m: MercadoXray, palabras: PalabrasMercado | undefined, supuestos?: SupuestosRentabilidad): RentabilidadPais {
  const s = supuestos ?? estudio.supuestos ?? SUPUESTOS_INICIALES;
  // Pounds and dollars at the ECB rate of this country's Xray.
  const aEur = (v: number, moneda: string) => v * cambioAEur({ moneda, eurPorUnidad: moneda === m.moneda ? m.eurPorUnidad : undefined });
  const calc = estudio.calculadoras?.[m.codigoPais];
  const otra = Object.values(estudio.calculadoras ?? {}).find((c) => c && c.codigoPais !== m.codigoPais);
  const ref = calc ? null : referenciaAmazon(estudio, m, s);
  const rf = ref?.ficha;
  const nombreRef = rf ? rf.marca || rf.asin : "";

  // Price: yours; else the calculator's; else the same as in a country that has one (it's the same product);
  // else the middle of the band that sells most; else the average.
  const banda = [...rangosDePrecio(m)].sort((a, b) => b.facturacionEur - a.facturacionEur)[0];
  const tuyo = s.precios?.[m.codigoPais];
  const precio: Dato = tuyo
    ? { valor: tuyo, fuente: "Tu precio" }
    : calc
    ? { valor: aEur(calc.precio, calc.moneda), fuente: "Calculadora de Amazon" }
    : rf?.precio
    ? { valor: aEur(rf.precio, rf.moneda), fuente: `Precio actual de ${nombreRef} (Amazon)` }
    : otra
    ? { valor: aEur(otra.precio, otra.moneda), fuente: `Mismo precio que en ${otra.codigoPais} (calculadora)` }
    : banda
      ? { valor: banda.desde + 5, fuente: "Rango de precio que más vende (Xray)" }
      : { valor: aEur(m.precioMedio, m.moneda), fuente: "Precio medio (Xray)" };
  const comisionPct: Dato =
    calc && calc.precio > 0
      ? { valor: calc.comision / calc.precio, fuente: "Calculadora de Amazon" }
      : rf?.comision && rf.precioTarifas
        ? { valor: rf.comision / rf.precioTarifas, fuente: `Amazon (automático) · ${nombreRef}` }
        : { valor: COMISION_HABITUAL, fuente: "Habitual en la categoría" };
  const fbaXray = mediana(m.competidores.map((c) => c.tarifaFba).filter((v): v is number => !!v));
  // With your box: Amazon's official rate card (Feb 2026) for its size tier and weight band, the most exact one.
  const paisTabla = m.codigoPais === "GB" ? "UK" : m.codigoPais;
  const conCaja = cajaCompleta(s.miCaja) && ["ES", "DE", "FR", "UK"].includes(paisTabla) ? calcularTarifa({ largo: s.miCaja!.largo, ancho: s.miCaja!.ancho, alto: s.miCaja!.alto, pesoG: Math.round(s.miCaja!.peso * 1000) }, false) : null;
  const deTabla = conCaja?.categoria ? conCaja.paises.find((x) => x.pais === paisTabla) : undefined;
  const tarifaFba: Dato = deTabla
    ? {
        valor: aEur(deTabla.total, paisTabla === "UK" ? "GBP" : "EUR"),
        fuente: `Tabla oficial de Amazon con tu caja (${conCaja!.categoria!.nombre}, ${conCaja!.categoria!.porKg ? "tamaño grande" : formatPesoTramo(conCaja!.categoria!.tramos[conCaja!.tramo].hasta)}${paisTabla === "UK" ? `, ${deTabla.total.toLocaleString("es-ES")} £` : ""})`,
      }
    : calc
    ? { valor: aEur(calc.tarifaFba, calc.moneda), fuente: "Calculadora de Amazon" }
    : rf?.tarifaFba !== undefined && rf?.tarifaFba !== null
      ? { valor: aEur(rf.tarifaFba, rf.moneda), fuente: `Amazon (automático) · como el de ${nombreRef}, con stock en ese país` }
      : m.codigoPais === "US" && fbaXray
      ? { valor: aEur(fbaXray, m.moneda), fuente: "Mediana de los competidores (Xray)" }
      : otra
      ? { valor: aEur(otra.tarifaFba, otra.moneda), fuente: `Calculadora de ${otra.codigoPais} (estimado)` }
      : fbaXray
        ? { valor: aEur(fbaXray, m.moneda), fuente: "Mediana de los competidores (Xray)" }
        : { valor: FBA_POR_DEFECTO, fuente: "Estimado" };
  // With your box: its volume at the rate card's standard-size storage (Jan–Sep): 27,54 €/m³ in the EU, 0,76 £/ft³ in the UK.
  const m3Caja = cajaCompleta(s.miCaja) ? (s.miCaja.largo * s.miCaja.ancho * s.miCaja.alto) / 1_000_000 : null;
  const almacenamientoMes: Dato =
    m3Caja && !calc
      ? { valor: m3Caja * (m.codigoPais === "GB" ? aEur(0.76 * 35.3147, "GBP") : 27.54), fuente: m.codigoPais === "US" ? "Estimado con la tarifa europea y tu caja" : "Tabla oficial de Amazon con tu caja (ene–sep)" }
      : calc
    ? { valor: aEur(calc.almacenamientoMes, calc.moneda), fuente: "Calculadora de Amazon (ene–sep)" }
    : otra
      ? { valor: aEur(otra.almacenamientoMes, otra.moneda), fuente: `Calculadora de ${otra.codigoPais} (estimado)` }
      : { valor: ALMACENAMIENTO_POR_DEFECTO, fuente: "Estimado" };
  const iva: Dato = calc?.iva ? { valor: calc.iva, fuente: "Calculadora de Amazon" } : { valor: IVA[m.codigoPais], fuente: m.codigoPais === "US" ? "Sin IVA: el impuesto de venta va aparte del precio" : "IVA del país" };
  // Bid of the most searched keyword.
  const principal = palabras?.palabras.filter((p): p is typeof p & { pujaPpc: number } => (p.pujaPpc ?? 0) > 0).sort((a, b) => b.busquedas - a.busquedas)[0];
  const pujaPpc: Dato = principal ? { valor: aEur(principal.pujaPpc, m.moneda), fuente: `Puja de «${principal.texto}» (Cerebro)` } : { valor: PUJA_POR_DEFECTO, fuente: "Estimado" };

  const e = { comisionPct: comisionPct.valor, tarifaFba: tarifaFba.valor, almacenamientoMes: almacenamientoMes.valor, iva: iva.valor, pujaPpc: pujaPpc.valor };
  const d = desgloseA(precio.valor, e, s);
  const fijos = d.tarifaFba + d.almacenamiento + d.publicidad + d.devoluciones + d.producto;
  const factor = 1 / (1 + e.iva / 100) - e.comisionPct;
  const unidadesMercado = unidadesDelMercado(m);
  const producto = s.costeFabrica + s.envioUnidad;

  return {
    codigoPais: m.codigoPais,
    entradas: { precio, comisionPct, tarifaFba, almacenamientoMes, iva, pujaPpc },
    referencia: ref,
    desglose: d,
    margen: d.precio > 0 ? d.beneficio / d.precio : 0,
    roi: producto > 0 ? d.beneficio / producto : 0,
    acosMaximo: d.precio > 0 ? Math.max(0, (d.beneficio + d.publicidad) / d.precio) : 0,
    precioMinimo: factor > 0 ? r2(fijos / factor) : 0,
    precios: [-10, 0, 10]
      .map((x) => precio.valor + x)
      .filter((p) => p > 0)
      .map((p) => {
        const x = desgloseA(p, e, s);
        return { precio: r2(p), beneficio: x.beneficio, margen: p > 0 ? x.beneficio / p : 0 };
      }),
    unidadesMercado,
    escenarios: CUOTAS.map((cuota) => {
      const unidades = Math.round(unidadesMercado * cuota);
      const beneficioMes = r2(unidades * d.beneficio);
      const inversion = r2(unidades * MESES_STOCK_INICIAL * producto + s.lanzamiento);
      return { cuota, unidades, beneficioMes, inversion, mesesRecuperar: beneficioMes > 0 ? Math.round((inversion / beneficioMes) * 10) / 10 : null };
    }),
  };
}

/** Every country of the study, best profit per unit first. */
export function rentabilidadEstudio(estudio: EstudioH10, palabras: Record<string, PalabrasMercado>, supuestos?: SupuestosRentabilidad): RentabilidadPais[] {
  return estudio.mercados.map((m) => rentabilidadPais(estudio, m, palabras[m.codigoPais], supuestos)).sort((a, b) => b.desglose.beneficio - a.desglose.beneficio);
}
