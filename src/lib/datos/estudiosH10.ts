import "server-only";

import { randomUUID } from "node:crypto";
import { adminDb } from "@/lib/firebase/admin";
import { bucket } from "./documentos";
import { contarEscrituras, contarLecturas } from "./consumo";
import { diaMadrid } from "./fechas";
import { cambioAEur, EUR_POR_GBP, nombrePais } from "./h10Analisis";
import { eurPorUnidad } from "@/lib/amazon/tiposCambio";
import { EXTRAS_PALABRA, frecuenciaDesdeCsv, historialDesdeCsv, fotosDeXray, leerCsv, mercadoDesdeCsv, palabrasConocidas, palabrasDesdeCsv, resenasDesdeCsv, type FilaPalabra } from "./h10Csv";
import { agruparTemasResenas, quejasPorEstrellas, unirTemasEstrellas, type ResenaParaAnalizar, esImagen, leerBusquedas, leerCalculadora, leerCaptura, reconocerCsv, type CapturaLeida, type Pista, type TemaParaAgrupar } from "@/lib/ia/leerH10";
import { resenasDesdeExcel } from "./h10Excel";
import { mensajeError } from "@/lib/ia/errores";
import { fichasCompetidores, fichasConFamilia, imagenesCatalogo, ofertasCompetidor, preciosCompetidores, tarifasCompetidor, type ItemCatalogoConFamilia } from "@/lib/amazon/apis";
import { marketplaceConocido } from "./marketplacesConocidos";
import {
  HERRAMIENTAS_H10,
  SUPUESTOS_INICIALES,
  esCodigoPais,
  type ArchivoH10,
  type CodigoPais,
  type CompetidorXray,
  type EstudioH10,
  type HerramientaH10,
  type CalculadoraAmazon,
  type SupuestosRentabilidad,
  type FichaAmazon,
  type PuntoSeguimiento,
  type SeguimientoAmazon,
  conAmazon,
  monedaDelPais,
  PAISES_AMAZON,
  nombreZona,
  zonaDePais,
  type ZonaH10,
  SIN_AMAZON_USA,
  simboloMoneda,
  type MonedaH10,
  type PaisAmazon,
  type MercadoXray,
  type HistorialBusquedas,
  type ResenasAgrupadas,
  type ResenasCompetidorH10,
  type ResenasH10,
  type ResenaCompleta,
  type ResumenResenasCompletas,
  type QuejasPorEstrellas,
  type InformeEstrategico,
  type PalabraClave,
  type PalabrasMercado,
  type ListingAmazon,
  type LanzamientoPropio,
  type MejoraProducto,
  type PrecioMercado,
  type CombinacionKit,
  type PalabraLanzamiento,
  type ListingPropio,
  type KitsCompetidores,
  DESTINOS_PALABRA,
} from "./h10Tipos";
import { listingsDesdeJson } from "./h10Fichas";
import { traducirResenas } from "@/lib/ia/traducirResenas";

/*
 * Stored Helium 10 studies.
 * - `estudiosH10/{id}`: name, description and the list of uploaded files.
 * - `estudiosH10/{id}/datos/{archivoId}`: what was read from each file (an Xray market or a list of keywords), so
 *   deleting a file removes exactly its data. The study shown is put together from them: per country, the latest
 *   Xray and every keyword from Cerebro and Magnet.
 * - `estudiosH10/{id}/informe/actual`: the team's report (big: its own document, not the study's); `…/progreso`:
 *   how the running report is getting on, so a restart (a deploy) doesn't leave it hanging unseen.
 * - Storage `h10/{id}/{archivoId}/{name}`: the original file, kept for good; `h10/{id}/_informe/borrador.json`: the
 *   specialists' analyses of the last report, reused if it has to be run again.
 * Everything is read once per server process and kept in memory.
 */

type EstudioGuardado = {
  id: string;
  nombre: string;
  descripcion: string;
  creadoEn: string;
  actualizadoEn: string;
  archivos: ArchivoH10[];
  /** Missing in the older ones: worked out from their files (zonaDe). */
  zona?: ZonaH10;
  /** The same product's study in the other zone. */
  pareja?: string;
  supuestos?: SupuestosRentabilidad;
  asinsManuales?: string[];
  lanzamiento?: LanzamientoPropio;
  mejoras?: MejoraProducto[];
  palabrasLanzamiento?: PalabraLanzamiento[];
  listingPropio?: Partial<Record<CodigoPais, ListingPropio>>;
  kitsCompetidores?: KitsCompetidores;
  /** «ES|B0…» taken out of the «Listings» top 10. */
  listingsQuitados?: string[];
  precioMercado?: PrecioMercado;
  /** Main photo of the market leader, for the study's card (read once from Amazon's catalog). */
  portada?: { asin: string; codigoPais: CodigoPais; url: string };
  /** The guest who made it (accesos.ts): only they see it. The owners' studies have none and are shared by them. */
  dueno?: string;
  resenasAgrupadas?: ResenasAgrupadas;
  /** Complaints of each competitor's 1–3 star reviews (AI), by «country_ASIN». */
  quejasEstrellas?: Record<string, QuejasPorEstrellas>;
  informe?: InformeEstrategico;
};
type DatosArchivo = {
  herramienta: HerramientaH10;
  codigoPais: CodigoPais | null;
  mercado?: MercadoXray;
  palabras?: { columnasPosicion: string[]; filas: FilaPalabra[] };
  calculadora?: CalculadoraAmazon;
  historial?: HistorialBusquedas;
  resenasH10?: ResenasH10;
  /** Every review of one competitor (Review Downloader CSV). */
  resenasCompletas?: { asin: string | null; resenas: ResenaCompleta[] };
  /** Competitors' listings as their Amazon pages show them («ficha» JSON). */
  listings?: ListingAmazon[];
  /** Helium 10's «Word Frequency»: how often each single word shows up in the competitors' keywords (no searches). */
  frecuencia?: { palabra: string; veces: number }[];
};
/**
 * `amazon`: competitors read from Amazon, by «country|ASIN» (stored in `estudiosH10/{id}/amazon/{country}_{ASIN}`).
 * `listings`: the leaders' listings loaded from Amazon's catalog («Cargar datos»), by «country|ASIN» (stored in
 * `estudiosH10/{id}/listings/{country}_{ASIN}`).
 */
type Entrada = { estudio: EstudioGuardado; datos: Map<string, DatosArchivo>; amazon: Map<string, SeguimientoAmazon>; listings: Map<string, ListingAmazon> };

export const TAMANO_MAXIMO_H10 = 15 * 1024 * 1024;
/** Keywords per country sent to the page (the rest stay stored). */
const PALABRAS_EN_PAGINA = 400;
/** Competitor columns in the keyword table. */
const MAX_RIVALES = 5;

// Renamed when the cached shape changes, so a server reloaded in development doesn't reuse an old one.
const g = globalThis as unknown as { __estudiosH10v5?: Map<string, Entrada> };
const col = () => adminDb().collection("estudiosH10");
const ruta = (id: string, a: Pick<ArchivoH10, "id" | "nombre">) => `h10/${id}/${a.id}/${a.nombre}`;
const texto = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
/** «Rebounder für Fußball» → «rebounder fur fussball». */
const sinAcentos = (t: string) =>
  t
    .toLowerCase()
    .replace(/ß/g, "ss")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\s+/g, " ")
    .trim();
const nombreArchivo = (n: string) => n.normalize("NFKD").replace(/[^\w.\- ]+/g, "").replace(/\s+/g, "_").slice(-120) || "archivo";

async function cargar(): Promise<Map<string, Entrada>> {
  if (g.__estudiosH10v5) return g.__estudiosH10v5;
  const snap = await col().get();
  contarLecturas(Math.max(snap.size, 1));
  const mapa = new Map<string, Entrada>();
  for (const d of snap.docs) {
    const [datos, amazon, listings, informe] = await Promise.all([d.ref.collection("datos").get(), d.ref.collection("amazon").get(), d.ref.collection("listings").get(), d.ref.collection("informe").doc("actual").get()]);
    contarLecturas(Math.max(datos.size, 1) + Math.max(amazon.size, 1) + Math.max(listings.size, 1) + 1);
    const guardado = { id: d.id, ...(d.data() as Omit<EstudioGuardado, "id">) };
    // Reports used to live in the study's document: moved once to their own.
    if (informe.exists) guardado.informe = informe.data() as InformeEstrategico;
    else if (guardado.informe) {
      await d.ref.collection("informe").doc("actual").set(JSON.parse(JSON.stringify(guardado.informe)));
      contarEscrituras(1);
    }
    mapa.set(d.id, {
      estudio: guardado,
      datos: new Map(datos.docs.map((x) => [x.id, x.data() as DatosArchivo])),
      amazon: new Map(amazon.docs.map((x) => { const v = x.data() as SeguimientoAmazon; return [`${v.ficha.codigoPais}|${v.ficha.asin}`, v]; })),
      listings: new Map(listings.docs.map((x) => { const l = x.data() as ListingAmazon; return [`${l.codigoPais}|${l.asin}`, l]; })),
    });
  }
  g.__estudiosH10v5 = mapa;
  return mapa;
}

// ---------- Pounds and dollars to euros ----------

/** ECB euros per pound or dollar by day («GBP|2026-12-01»), for the Xrays not in euros (each day asked once), and the latest pound known. */
const gc = globalThis as unknown as { __cambiosH10?: Map<string, number>; __gbpUltimo?: number };
const cambiosH10 = () => (gc.__cambiosH10 ??= new Map());
const claveCambio = (m: MercadoXray) => (m.moneda !== "EUR" && /^\d{4}-\d{2}-\d{2}/.test(m.fecha) ? `${m.moneda}|${m.fecha.slice(0, 10)}` : null);
/** The latest ECB pound rate known (for prices with no Xray of their own), the fixed one until then. */
const gbpActual = () => gc.__gbpUltimo ?? EUR_POR_GBP;

/** Gets the ECB rate of every pound or dollar Xray's day not known yet (before putting studies together, which is sync). */
async function prepararCambios(entradas: Iterable<Entrada>): Promise<void> {
  const claves = new Set<string>();
  for (const e of entradas)
    for (const d of e.datos.values()) {
      const clave = d.mercado && claveCambio(d.mercado);
      if (clave) claves.add(clave);
    }
  const pedir = async (clave: string) => {
    const [moneda, dia] = clave.split("|");
    cambiosH10().set(clave, await eurPorUnidad(moneda, new Date(`${dia}T12:00:00Z`)));
  };
  await Promise.all([...claves].filter((c) => !cambiosH10().has(c)).map((c) => pedir(c).catch(() => {})));
  const ultimo = [...cambiosH10().keys()].filter((c) => c.startsWith("GBP|")).sort().at(-1);
  if (ultimo) gc.__gbpUltimo = cambiosH10().get(ultimo);
}
/** A pound or dollar market with the ECB rate of its Xray's day, when known. */
const conCambio = (m: MercadoXray): MercadoXray => {
  const clave = claveCambio(m);
  const tasa = clave ? cambiosH10().get(clave) : undefined;
  return tasa ? { ...m, eurPorUnidad: Math.round(tasa * 10000) / 10000 } : m;
};

/**
 * US Xrays read before the app took their photos: taken once from the stored CSV (Amazon can't be asked for them
 * there, as «Cargar datos» does in Europe) and kept.
 */
async function completarFotos(entradas: Iterable<Entrada>): Promise<void> {
  for (const e of entradas)
    await Promise.all(
      e.estudio.archivos.map(async (a) => {
        const d = e.datos.get(a.id);
        if (d?.codigoPais !== "US" || !d.mercado || !/\.csv$/i.test(a.nombre) || d.mercado.competidores.every((c) => c.foto !== undefined)) return;
        try {
          const [csv] = await bucket().file(ruta(e.estudio.id, a)).download();
          const fotos = fotosDeXray(leerCsv(csv.toString("utf8")));
          const nuevo: DatosArchivo = { ...d, mercado: { ...d.mercado, competidores: d.mercado.competidores.map((c) => ({ ...c, foto: (c.asin && fotos.get(c.asin)) || null })) } };
          await col().doc(e.estudio.id).collection("datos").doc(a.id).update({ mercado: JSON.parse(JSON.stringify(nuevo.mercado)) });
          contarEscrituras(1);
          e.datos.set(a.id, nuevo);
        } catch (err) {
          // Without photos the study still works: tried again next time.
          console.error("[estudiosH10] fotos del Xray", err);
        }
      }),
    );
}

async function entrada(id: string): Promise<Entrada> {
  const e = (await cargar()).get(id);
  if (!e) throw new Error("Estudio no encontrado");
  return e;
}

/** Each study's writes, one after the other (two uploads at once could otherwise land out of order). */
const colas = new Map<string, Promise<unknown>>();

/**
 * The study's document, without its report (kept in its own: guardarInforme). Writes go in turn and each writes the
 * latest version in memory, so a slower earlier write never leaves out a file a later one added.
 */
async function guardarEstudio(e: EstudioGuardado) {
  const escribir = async () => {
    const actual = (await cargar()).get(e.id)?.estudio ?? e;
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { id, informe, ...resto } = actual;
    await col().doc(id).set(resto);
  };
  const turno = (colas.get(e.id) ?? Promise.resolve()).catch(() => {}).then(escribir);
  colas.set(e.id, turno);
  await turno;
  contarEscrituras(1);
}

// ---------- Studies ----------

/** Who's asking, to tell their studies apart: a guest sees only the ones they made, the owners only theirs. */
export type QuienPide = { uid: string; rol: "dueno" | "invitado" };
const visiblePara = (e: EstudioGuardado, quien: QuienPide) => (quien.rol === "invitado" ? e.dueno === quien.uid : !e.dueno);

/** A study's zone. The ones made before zones existed: the United States if all their files are from there. */
const zonaDe = (e: EstudioGuardado): ZonaH10 => {
  if (e.zona) return e.zona;
  const paises = e.archivos.flatMap((a) => (a.codigoPais ? [a.codigoPais] : []));
  return paises.length && paises.every((p) => p === "US") ? "US" : "EU";
};
export const zonaEstudio = async (id: string): Promise<ZonaH10> => zonaDe((await entrada(id)).estudio);

/** Whether this user may see and change this study. */
export async function estudioVisible(id: string, quien: QuienPide): Promise<boolean> {
  const e = (await cargar()).get(id);
  return !!e && visiblePara(e.estudio, quien);
}

/** The ids of the studies this user may see. */
export async function estudiosVisibles(quien: QuienPide): Promise<Set<string>> {
  return new Set([...(await cargar()).values()].filter((e) => visiblePara(e.estudio, quien)).map((e) => e.estudio.id));
}

export async function crearEstudio(datos: { nombre?: unknown; descripcion?: unknown; zona?: unknown }, quien: QuienPide): Promise<string> {
  const nombre = texto(datos.nombre, 80);
  if (!nombre) throw new Error("Ponle un nombre al estudio");
  const ahora = new Date().toISOString();
  const estudio: EstudioGuardado = {
    id: randomUUID(),
    nombre,
    descripcion: texto(datos.descripcion, 200),
    creadoEn: ahora,
    actualizadoEn: ahora,
    archivos: [],
    zona: datos.zona === "US" ? "US" : "EU",
    ...(quien.rol === "invitado" && { dueno: quien.uid }),
  };
  await guardarEstudio(estudio);
  (await cargar()).set(estudio.id, { estudio, datos: new Map(), amazon: new Map(), listings: new Map() });
  return estudio.id;
}

/** The same product's study in the other zone: the one it has, or a new empty one tied to it. */
export async function abrirOtraZona(id: string, quien: QuienPide): Promise<string> {
  const e = await entrada(id);
  if (!visiblePara(e.estudio, quien)) throw new Error("Estudio no encontrado");
  const zona = zonaDe(e.estudio);
  if (e.estudio.pareja && (await cargar()).has(e.estudio.pareja)) return e.estudio.pareja;
  const nuevo = await crearEstudio({ nombre: e.estudio.nombre, descripcion: e.estudio.descripcion, zona: zona === "US" ? "EU" : "US" }, quien);
  const otra = await entrada(nuevo);
  otra.estudio = { ...otra.estudio, pareja: id };
  e.estudio = { ...e.estudio, zona, pareja: nuevo };
  await Promise.all([guardarEstudio(otra.estudio), guardarEstudio(e.estudio)]);
  return nuevo;
}

/** A number in a range, or the current value when it isn't one. */
const cifra = (v: unknown, actual: number, max: number) => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= max ? Math.round(v * 100) / 100 : actual);

/** The owner's costs and assumptions of the profitability tab. */
function leerSupuestos(v: unknown, actual: SupuestosRentabilidad): SupuestosRentabilidad {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  return {
    costeFabrica: cifra(o.costeFabrica, actual.costeFabrica, 10_000),
    envioUnidad: cifra(o.envioUnidad, actual.envioUnidad, 10_000),
    conversion: Math.max(0.5, cifra(o.conversion, actual.conversion, 100)),
    devoluciones: cifra(o.devoluciones, actual.devoluciones, 100),
    mesesStock: cifra(o.mesesStock, actual.mesesStock, 36),
    lanzamiento: cifra(o.lanzamiento, actual.lanzamiento, 1_000_000),
    miCaja: (() => {
      const c = (o.miCaja && typeof o.miCaja === "object" ? o.miCaja : {}) as Record<string, unknown>;
      const n = (v: unknown, max: number) => (typeof v === "number" && Number.isFinite(v) && v > 0 && v <= max ? Math.round(v * 100) / 100 : 0);
      const caja = { largo: n(c.largo, 1000), ancho: n(c.ancho, 1000), alto: n(c.alto, 1000), peso: n(c.peso, 1000) };
      return Object.values(caja).some((x) => x > 0) ? caja : actual.miCaja;
    })(),
    precios: Object.fromEntries(
      Object.entries(o.precios && typeof o.precios === "object" ? (o.precios as Record<string, unknown>) : {})
        .filter(([p, v]) => esCodigoPais(p) && typeof v === "number" && v > 0 && v < 10_000)
        .map(([p, v]) => [p, Math.round((v as number) * 100) / 100]),
    ),
  };
}

/** One kit of «Precio por mercado» as the page sends it (an old single kit too). */
function leerCombinacion(v: unknown, i: number): CombinacionKit {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const cantidad = Number(o.cantidad);
  const euros = (x: unknown) => (typeof x === "number" && Number.isFinite(x) && x >= 0 && x < 10_000 ? Math.round(x * 100) / 100 : null);
  const rivales = o.rivales && typeof o.rivales === "object" ? (o.rivales as Record<string, unknown>) : {};
  const precios = o.precios && typeof o.precios === "object" ? (o.precios as Record<string, unknown>) : {};
  return {
    id: typeof o.id === "string" && /^[w-]{1,40}$/.test(o.id) ? o.id : `k${i + 1}`,
    nombre: texto(o.nombre, 80),
    cantidad: Number.isInteger(cantidad) && cantidad > 0 && cantidad <= 1000 ? cantidad : 1,
    extras: (Array.isArray(o.extras) ? o.extras : []).map((x) => texto(x, 60)).filter(Boolean).slice(0, 20),
    coste: euros(o.coste),
    envio: euros(o.envio),
    rivales: Object.fromEntries(Object.entries(rivales).filter(([k, x]) => esClaveListing(k) && typeof x === "boolean").slice(0, 500)) as Record<string, boolean>,
    precios: Object.fromEntries(
      Object.entries(precios)
        .filter(([p, x]) => esCodigoPais(p) && typeof x === "number" && x > 0 && x < 10_000)
        .map(([p, x]) => [p, Math.round((x as number) * 100) / 100]),
    ),
  };
}

/** «Precio por mercado» as the page sends it: up to 20 kits and the one chosen. */
function leerPrecioMercado(v: unknown): PrecioMercado {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const lista = Array.isArray(o.combinaciones) ? o.combinaciones : [o];
  const combinaciones = lista.slice(0, 20).map(leerCombinacion);
  // Ids once each.
  const vistos = new Set<string>();
  for (const [i, c] of combinaciones.entries()) {
    if (vistos.has(c.id)) c.id = `k${i + 1}-${Date.now()}`;
    vistos.add(c.id);
  }
  const activa = typeof o.activa === "string" && combinaciones.some((c) => c.id === o.activa) ? o.activa : combinaciones[0].id;
  return { combinaciones, activa };
}

/** Your launched product: ASIN, country and launch day (null takes it out). */
function leerLanzamiento(v: unknown): LanzamientoPropio | undefined {
  if (v === null) return undefined;
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const asin = typeof o.asin === "string" ? o.asin.trim().toUpperCase() : "";
  if (!esAsin(asin)) throw new Error("Un ASIN tiene 10 letras o números (por ejemplo B0DS9VCV6L)");
  if (!conAmazon(o.codigoPais)) throw new Error("Elige el país");
  if (typeof o.desde !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(o.desde)) throw new Error("Pon la fecha de lanzamiento");
  return { asin, codigoPais: o.codigoPais, desde: o.desde };
}

/** The whole list of product improvements, as the tab sends it: up to 200, each text up to 2,000 characters. */
function leerMejoras(v: unknown): MejoraProducto[] {
  if (!Array.isArray(v)) throw new Error("Lista de mejoras no válida");
  return v.slice(0, 200).map((m) => {
    const o = (m && typeof m === "object" ? m : {}) as Record<string, unknown>;
    const id = typeof o.id === "string" && /^[\w-]{1,40}$/.test(o.id) ? o.id : randomUUID();
    return { id, texto: texto(o.texto, 2000), hecha: o.hecha === true, tipo: o.tipo === "propia" ? ("propia" as const) : ("mercado" as const) };
  });
}

/** The whole list of keywords in «Lanzamiento», as the tab sends it: up to 300, each country and word once. */
function leerPalabrasLanzamiento(v: unknown): PalabraLanzamiento[] {
  if (!Array.isArray(v)) throw new Error("Lista de palabras no válida");
  const cifra = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? Math.round(x * 100) / 100 : null);
  const vistas = new Set<string>();
  const salida: PalabraLanzamiento[] = [];
  for (const p of v.slice(0, 300)) {
    const o = (p && typeof p === "object" ? p : {}) as Record<string, unknown>;
    const palabra = texto(o.texto, 120).toLowerCase();
    if (!esCodigoPais(o.pais) || !palabra || vistas.has(`${o.pais}|${palabra}`)) continue;
    vistas.add(`${o.pais}|${palabra}`);
    const destino = DESTINOS_PALABRA.find((d) => d === o.destino);
    salida.push({
      pais: o.pais,
      texto: palabra,
      nota: texto(o.nota, 1000),
      busquedas: cifra(o.busquedas) ?? 0,
      cpr: cifra(o.cpr),
      densidadTitulos: cifra(o.densidadTitulos),
      ...(destino && { destino }),
    });
  }
  return salida;
}

/** Your listing of each country, as the tab sends it: a title (up to 500 characters) and 5 bullets (1,000 each). */
function leerListingPropio(v: unknown): Partial<Record<CodigoPais, ListingPropio>> {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const salida: Partial<Record<CodigoPais, ListingPropio>> = {};
  for (const [pais, l] of Object.entries(o)) {
    if (!esCodigoPais(pais) || !l || typeof l !== "object") continue;
    const x = l as Record<string, unknown>;
    const bullets = Array.isArray(x.bullets) ? x.bullets : [];
    // Kept as typed (spaces and line breaks too): only the length is limited.
    const crudo = (t: unknown, max: number) => (typeof t === "string" ? t.slice(0, max) : "");
    salida[pais] = { titulo: crudo(x.titulo, 500), bullets: Array.from({ length: 5 }, (_, i) => crudo(bullets[i], 1000)) };
  }
  return salida;
}

/** «ES|B0DS9VCV6L»: a listing of the study in one country. */
const esClaveListing = (v: unknown): v is string => typeof v === "string" && /^(ES|DE|FR|IT|GB|US)\|[A-Z0-9]{10}$/.test(v);

/**
 * Changes a study. `quitarListing` («ES|B0…») takes a listing out of the «Listings» top 10 (kept per study);
 * `restaurarListings` brings them all back.
 */
export async function editarEstudio(
  id: string,
  cambios: { nombre?: unknown; descripcion?: unknown; supuestos?: unknown; quitarListing?: unknown; restaurarListings?: unknown; lanzamiento?: unknown; mejoras?: unknown; palabrasLanzamiento?: unknown; listingPropio?: unknown; precioMercado?: unknown },
): Promise<void> {
  const e = await entrada(id);
  if (cambios.quitarListing !== undefined && !esClaveListing(cambios.quitarListing)) throw new Error("Listing no válido");
  const quitados = cambios.restaurarListings === true ? [] : [...new Set([...(e.estudio.listingsQuitados ?? []), ...(esClaveListing(cambios.quitarListing) ? [cambios.quitarListing] : [])])];
  e.estudio = {
    ...e.estudio,
    listingsQuitados: quitados,
    nombre: texto(cambios.nombre, 80) || e.estudio.nombre,
    descripcion: cambios.descripcion !== undefined ? texto(cambios.descripcion, 200) : e.estudio.descripcion,
    ...(cambios.supuestos !== undefined && { supuestos: leerSupuestos(cambios.supuestos, e.estudio.supuestos ?? SUPUESTOS_INICIALES) }),
    ...(cambios.lanzamiento !== undefined && { lanzamiento: leerLanzamiento(cambios.lanzamiento) }),
    ...(cambios.mejoras !== undefined && { mejoras: leerMejoras(cambios.mejoras) }),
    ...(cambios.palabrasLanzamiento !== undefined && { palabrasLanzamiento: leerPalabrasLanzamiento(cambios.palabrasLanzamiento) }),
    ...(cambios.listingPropio !== undefined && { listingPropio: leerListingPropio(cambios.listingPropio) }),
    ...(cambios.precioMercado !== undefined && { precioMercado: leerPrecioMercado(cambios.precioMercado) }),
    actualizadoEn: new Date().toISOString(),
  };
  // Taken out: no empty field left in the document.
  if (!e.estudio.lanzamiento) delete e.estudio.lanzamiento;
  await guardarEstudio(e.estudio);
}

/** Deletes the study, what was read from its files and the files themselves. */
export async function borrarEstudio(id: string): Promise<void> {
  const e = await entrada(id);
  await bucket().deleteFiles({ prefix: `h10/${id}/` });
  for (const archivoId of e.datos.keys()) await col().doc(id).collection("datos").doc(archivoId).delete();
  for (const v of e.amazon.values()) await col().doc(id).collection("amazon").doc(idAmazon(v.ficha.codigoPais, v.ficha.asin)).delete();
  for (const l of e.listings.values()) await col().doc(id).collection("listings").doc(idAmazon(l.codigoPais, l.asin)).delete();
  for (const doc of ["actual", "progreso"]) await col().doc(id).collection("informe").doc(doc).delete();
  const versiones = await col().doc(id).collection("informes").listDocuments();
  for (const v of versiones) await v.delete();
  contarEscrituras(versiones.length);
  await col().doc(id).delete();
  contarEscrituras(e.datos.size + e.amazon.size + e.listings.size + 3);
  (await cargar()).delete(id);
}

// ---------- Files ----------

/** A market from an Xray screenshot: its header figures, worked out from the rows when the capture lacks them. */
function mercadoDesdeCaptura(c: CapturaLeida, codigoPais: CodigoPais, fecha: string): MercadoXray {
  const competidores: CompetidorXray[] = c.competidores.map((x) => ({ ...x, marca: x.marca || "Genérico" }));
  const top10 = [...competidores].sort((a, b) => b.facturacion - a.facturacion).slice(0, 10);
  const total = competidores.reduce((s, x) => s + x.facturacion, 0);
  const media = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0);
  const k = c.cabecera;
  return {
    codigoPais,
    moneda: monedaDelPais(codigoPais, c.moneda),
    palabraClave: c.palabraClave || "—",
    fecha,
    busquedas: k.busquedas,
    facturacionTotal: k.facturacionTotal ?? total,
    facturacionMedia: k.facturacionMedia ?? (competidores.length ? total / competidores.length : 0),
    precioMedio: k.precioMedio ?? Math.round(media(competidores.map((x) => x.precio)) * 100) / 100,
    bsrMedio: k.bsrMedio ?? 0,
    resenasMedias: k.resenasMedias ?? Math.round(media(competidores.map((x) => x.resenas))),
    top10Mas5000: k.top10Mas5000 ?? top10.filter((x) => x.facturacion > 5000).length,
    top10Menos75: k.top10Menos75 ?? top10.filter((x) => x.resenas < 75).length,
    asins: k.asins ?? competidores.length,
    competidores,
  };
}

/**
 * A CSV saved without its «.csv» (e.g. «XRAY_ALEMANIA_GRINDERS»): no known extension, text, and a first line of
 * quoted or separated columns. Images, PDFs and Excel files start with their own signature and never match.
 */
function pareceCsv(nombre: string, datos: Buffer): boolean {
  if (/\.(png|jpe?g|webp|gif|pdf|xlsx?|json)$/i.test(nombre)) return false;
  const inicio = datos.subarray(0, 2048);
  if (inicio.includes(0)) return false;
  const primera = inicio.toString("utf8").replace(/^﻿/, "").split(/\r?\n/)[0] ?? "";
  return /^"[^"]*"[,;]/.test(primera) || (primera.split(/[,;]/).length >= 2 && /\r?\n/.test(inicio.toString("utf8")));
}

const nombreHerramienta = (h: HerramientaH10) => HERRAMIENTAS_H10.find((x) => x.id === h)?.nombre ?? h;

/** Reads a file (AI) and returns what goes into the study. Never throws: a file it can't read is kept with an error. */
/**
 * The country a file name speaks of («cerebro_francia_arcos.csv», «FR_AMAZON_cerebro_…», «XRAY_UK»), or null. Two
 * letters only count as a whole word, and «de»/«it» only at the start (they're also Spanish and English words).
 */
function paisDelNombre(nombre: string): CodigoPais | null {
  const t = nombre
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\.[a-z0-9]+$/, "")
    .split(/[^a-z]+/)
    .filter(Boolean);
  const frase = ` ${t.join(" ")} `;
  const nombres: [CodigoPais, string[]][] = [
    ["ES", ["espana", "spain", "espagne", "spanien"]],
    ["DE", ["alemania", "germany", "deutschland", "allemagne"]],
    ["FR", ["francia", "france", "frankreich"]],
    ["IT", ["italia", "italy", "italie", "italien"]],
    ["GB", ["reino unido", "united kingdom", "inglaterra", "england", "uk"]],
    ["US", ["estados unidos", "united states", "usa", "eeuu", "ee uu"]],
  ];
  for (const [pais, palabras] of nombres) if (palabras.some((p) => frase.includes(` ${p} `))) return pais;
  const codigos: Record<string, CodigoPais> = { es: "ES", fr: "FR", gb: "GB" };
  for (const x of t) if (codigos[x]) return codigos[x];
  if (t[0] === "de") return "DE";
  if (t[0] === "it") return "IT";
  return null;
}

async function procesar(archivo: File, datos: Buffer, pista: Pista, fecha: string): Promise<{ meta: Omit<ArchivoH10, "id" | "nombre" | "tipo" | "tamano" | "subidoEn">; datos: DatosArchivo | null }> {
  const sinPais = (h: HerramientaH10) => ({
    meta: { herramienta: h, codigoPais: null, estado: "error" as const, resumen: nombreHerramienta(h), error: "No sé de qué país es: bórralo y vuelve a subirlo eligiendo el país" },
    datos: null,
  });
  const guardado = (h: HerramientaH10, pais: CodigoPais | null, resumen: string) => ({
    meta: { herramienta: h, codigoPais: pais, estado: "guardado" as const, resumen: `${resumen} · se analizará en una próxima fase` },
    datos: { herramienta: h, codigoPais: pais },
  });
  try {
    // Competitors' listings (title, bullets, photos…) as JSON: read straight from the file, no AI.
    if (/\.json$/i.test(archivo.name) || archivo.type === "application/json") {
      const listings = listingsDesdeJson(datos.toString("utf8"), fecha);
      if (!listings) throw new Error("El JSON no trae listings con ASIN, país y título");
      const paises = [...new Set(listings.map((l) => l.codigoPais))];
      const porPais = paises.map((p) => `${p} ${listings.filter((l) => l.codigoPais === p).length}`).join(", ");
      return {
        meta: {
          herramienta: "ficha",
          codigoPais: paises.length === 1 ? paises[0] : null,
          estado: "procesado",
          resumen: `Fichas de competidores (datos y fotos) · ${listings.length} ${listings.length === 1 ? "listing" : "listings"} · ${porPais}`,
        },
        datos: { herramienta: "ficha", codigoPais: paises.length === 1 ? paises[0] : null, listings },
      };
    }
    const esCsv = /\.csv$/i.test(archivo.name) || archivo.type === "text/csv" || pareceCsv(archivo.name, datos);
    if (esCsv) {
      const filas = leerCsv(datos.toString("utf8"));
      if (filas.length < 2) throw new Error("El CSV está vacío");
      // Helium 10's «Search Volume» chart as CSV: exact weekly figures, no AI needed.
      const semanas = historialDesdeCsv(filas);
      if (semanas) {
        if (!pista.codigoPais) return sinPais("busquedas");
        const historial: HistorialBusquedas = { codigoPais: pista.codigoPais, palabraClave: "", meses: semanas.meses, semanas: semanas.semanas, fecha };
        return {
          meta: {
            herramienta: "busquedas",
            codigoPais: pista.codigoPais,
            estado: "procesado",
            resumen: `Historial de búsquedas (CSV) · ${pista.codigoPais} · ${semanas.meses.length} meses (${semanas.meses[0].mes} a ${semanas.meses.at(-1)!.mes})`,
          },
          datos: { herramienta: "busquedas", codigoPais: pista.codigoPais, historial },
        };
      }
      // Every review of a competitor (Helium 10's «Review Downloader»): read straight from the file, no AI.
      const leidas = resenasDesdeCsv(filas, archivo.name);
      if (leidas) {
        if (!pista.codigoPais) return sinPais("resenas");
        // Shown in Spanish: the ones in other languages get their translation (the original stays).
        const completas = { ...leidas, resenas: (await traducirResenas(leidas.resenas)).resenas };
        const n = (e: number) => completas.resenas.filter((r) => r.estrellas === e).length;
        return {
          meta: {
            herramienta: "resenas",
            codigoPais: pista.codigoPais,
            estado: "procesado",
            resumen: `Reseñas completas (CSV) · ${pista.codigoPais}${completas.asin ? ` · ${completas.asin}` : ""} · ${completas.resenas.length} reseñas (1★ ${n(1)}, 2★ ${n(2)}, 3★ ${n(3)})`,
          },
          datos: { herramienta: "resenas", codigoPais: pista.codigoPais, resenasCompletas: completas },
        };
      }
      // Helium 10's «Word Frequency»: kept as what it is, never mixed with the keywords (it has no searches).
      const frecuencia = frecuenciaDesdeCsv(filas);
      if (frecuencia) {
        const pais = pista.codigoPais ?? paisDelNombre(archivo.name);
        return {
          meta: {
            herramienta: "otro",
            codigoPais: pais,
            estado: "procesado",
            resumen: `Frecuencia de palabras (Word Frequency)${pais ? ` · ${pais}` : ""} · ${frecuencia.length} palabras · no es un Cerebro: no trae búsquedas`,
          },
          datos: { herramienta: "otro", codigoPais: pais, frecuencia },
        };
      }
      // Cerebro and Magnet: every column found by its exact header (English or Spanish), no AI. The AI only says the
      // country when neither the owner nor the file name do.
      const conocidas = palabrasConocidas(filas[0]);
      if (conocidas) {
        const pais = pista.codigoPais ?? paisDelNombre(archivo.name) ?? (await reconocerCsv(archivo.name, filas.slice(0, 6), pista)).codigoPais;
        if (!pais) return sinPais(conocidas.herramienta);
        const palabras = palabrasDesdeCsv(filas, conocidas.mapa);
        return {
          meta: { herramienta: conocidas.herramienta, codigoPais: pais, estado: "procesado", resumen: `${nombreHerramienta(conocidas.herramienta)} · ${pais} · ${palabras.filas.length} palabras clave` },
          datos: { herramienta: conocidas.herramienta, codigoPais: pais, palabras },
        };
      }
      const r = await reconocerCsv(archivo.name, filas, pista);
      if (r.herramienta === "xray") {
        if (!r.codigoPais) return sinPais("xray");
        const mercado = mercadoDesdeCsv(filas, r.xray, { codigoPais: r.codigoPais, moneda: monedaDelPais(r.codigoPais, r.moneda), palabraClave: pista.palabraClave || r.palabraClave || "—", fecha });
        return {
          meta: { herramienta: "xray", codigoPais: r.codigoPais, estado: "procesado", palabraClave: mercado.palabraClave, resumen: `Xray · ${r.codigoPais} · ${mercado.palabraClave} · ${mercado.asins} productos` },
          datos: { herramienta: "xray", codigoPais: r.codigoPais, mercado },
        };
      }
      if (r.herramienta === "cerebro" || r.herramienta === "magnet") {
        if (!r.codigoPais) return sinPais(r.herramienta);
        const palabras = palabrasDesdeCsv(filas, r.palabras);
        return {
          meta: { herramienta: r.herramienta, codigoPais: r.codigoPais, estado: "procesado", resumen: `${nombreHerramienta(r.herramienta)} · ${r.codigoPais} · ${palabras.filas.length} palabras clave` },
          datos: { herramienta: r.herramienta, codigoPais: r.codigoPais, palabras },
        };
      }
      return guardado(r.herramienta, r.codigoPais, `${nombreHerramienta(r.herramienta)}${r.codigoPais ? ` · ${r.codigoPais}` : ""} · ${filas.length - 1} filas`);
    }
    const tipo = archivo.type;
    const esPdf = tipo === "application/pdf" || /\.pdf$/i.test(archivo.name);
    if (esImagen(tipo) || esPdf) {
      // Amazon's revenue calculator: straight to its own reader when the owner says so, else after the general one.
      const calculadora = async () => {
        if (!esImagen(tipo)) return guardado("calculadora", pista.codigoPais, "Calculadora Amazon (PDF: súbela como captura para leerla)");
        const k = await leerCalculadora(datos, tipo, archivo.name, pista);
        if (!k.codigoPais) return sinPais("calculadora");
        const leida: CalculadoraAmazon = { ...k, codigoPais: k.codigoPais, moneda: monedaDelPais(k.codigoPais, k.moneda), fecha };
        return {
          meta: { herramienta: "calculadora" as const, codigoPais: k.codigoPais, estado: "procesado" as const, resumen: `Calculadora Amazon · ${k.codigoPais} · ${k.asin || k.producto.slice(0, 40)} · ${k.precio} ${simboloMoneda(leida.moneda)}` },
          datos: { herramienta: "calculadora" as const, codigoPais: k.codigoPais, calculadora: leida },
        };
      };
      // Helium 10's «Search Volume» chart: the searches month by month.
      const busquedas = async () => {
        if (!esImagen(tipo)) return guardado("busquedas", pista.codigoPais, "Historial de búsquedas (PDF: súbelo como captura para leerlo)");
        const b = await leerBusquedas(datos, tipo, archivo.name, pista, fecha);
        if (!b.codigoPais) return sinPais("busquedas");
        if (b.meses.length < 3) throw new Error("No se ven bien los meses del gráfico: súbelo más grande, con el eje de fechas a la vista");
        const historial: HistorialBusquedas = { ...b, codigoPais: b.codigoPais, fecha };
        const { mes: desde } = b.meses[0];
        const { mes: hasta } = b.meses.at(-1)!;
        return {
          meta: { herramienta: "busquedas" as const, codigoPais: b.codigoPais, estado: "procesado" as const, resumen: `Historial de búsquedas · ${b.codigoPais}${b.palabraClave ? ` · ${b.palabraClave}` : ""} · ${b.meses.length} meses (${desde} a ${hasta})` },
          datos: { herramienta: "busquedas" as const, codigoPais: b.codigoPais, historial },
        };
      };
      if (pista.herramienta === "calculadora") return await calculadora();
      if (pista.herramienta === "busquedas") return await busquedas();
      const c = await leerCaptura(datos, esPdf ? "application/pdf" : (tipo as Parameters<typeof leerCaptura>[1]), archivo.name, pista);
      if (c.herramienta === "calculadora") return await calculadora();
      if (c.herramienta === "busquedas") return await busquedas();
      if (c.herramienta === "xray" && c.competidores.length) {
        if (!c.codigoPais) return sinPais("xray");
        const mercado = { ...mercadoDesdeCaptura(c, c.codigoPais, fecha), ...(pista.palabraClave && { palabraClave: pista.palabraClave }) };
        return {
          meta: { herramienta: "xray", codigoPais: c.codigoPais, estado: "procesado", palabraClave: mercado.palabraClave, resumen: `Xray (captura) · ${c.codigoPais} · ${mercado.palabraClave} · ${mercado.competidores.length} productos visibles` },
          datos: { herramienta: "xray", codigoPais: c.codigoPais, mercado },
        };
      }
      if ((c.herramienta === "cerebro" || c.herramienta === "magnet") && c.palabras.length) {
        if (!c.codigoPais) return sinPais(c.herramienta);
        const filas: FilaPalabra[] = c.palabras.map((p) => ({
          texto: p.texto.toLowerCase(),
          busquedas: p.busquedas,
          tendencia: p.tendencia ?? null,
          competidores: p.competidores ?? null,
          cpr: p.cpr ?? null,
          densidadTitulos: p.densidadTitulos ?? null,
          pujaPpc: p.pujaPpc ?? null,
          posiciones: {},
        }));
        return {
          meta: { herramienta: c.herramienta, codigoPais: c.codigoPais, estado: "procesado", resumen: `${nombreHerramienta(c.herramienta)} (captura) · ${c.codigoPais} · ${filas.length} palabras clave visibles` },
          datos: { herramienta: c.herramienta, codigoPais: c.codigoPais, palabras: { columnasPosicion: [], filas } },
        };
      }
      return guardado(c.herramienta, c.codigoPais, `${nombreHerramienta(c.herramienta)}${c.codigoPais ? ` · ${c.codigoPais}` : ""} · ${c.descripcion}`);
    }
    // Helium 10's «Review Analysis» Excel of a competitor: read straight from the file, no AI.
    if (/\.xlsx$/i.test(archivo.name) && (pista.herramienta === "resenas" || /review/i.test(archivo.name))) {
      const resenas = resenasDesdeExcel(new Uint8Array(datos), archivo.name);
      if (resenas) {
        if (!pista.codigoPais) return sinPais("resenas");
        return {
          meta: {
            herramienta: "resenas",
            codigoPais: pista.codigoPais,
            estado: "procesado",
            resumen: `Reseñas (Helium 10) · ${pista.codigoPais}${resenas.asin ? ` · ${resenas.asin}` : ""} · ${resenas.negativos.length} ${resenas.negativos.length === 1 ? "queja" : "quejas"}, ${resenas.positivos.length} ${resenas.positivos.length === 1 ? "elogio" : "elogios"}`,
          },
          datos: { herramienta: "resenas", codigoPais: pista.codigoPais, resenasH10: resenas },
        };
      }
    }
    // PDFs, spreadsheets… kept as they are.
    const h = pista.herramienta ?? "otro";
    return guardado(h, pista.codigoPais, `${nombreHerramienta(h)}${/\.xlsx?$/i.test(archivo.name) ? " · Excel (para leerlo, expórtalo en CSV)" : ""}`);
  } catch (e) {
    console.error("[estudiosH10] procesar", e);
    return {
      meta: { herramienta: pista.herramienta ?? "otro", codigoPais: pista.codigoPais, estado: "error", resumen: archivo.name, error: mensajeError(e) },
      datos: null,
    };
  }
}

/** Stores a file of the study, reads it and adds its data. */
export async function subirArchivo(id: string, archivo: File, pista: Pista, secundaria = false): Promise<ArchivoH10> {
  const e = await entrada(id);
  if (archivo.size === 0) throw new Error("El archivo está vacío");
  if (archivo.size > TAMANO_MAXIMO_H10) throw new Error("El archivo pasa de 15 MB");
  const datos = Buffer.from(await archivo.arrayBuffer());
  // Each study takes only its zone's files: a mistaken one is turned away instead of mixing both markets.
  const zona = zonaDe(e.estudio);
  const deOtraZona = () => new Error(zona === "US" ? "Parece de Europa: súbelo en el estudio de Europa" : "Es de Estados Unidos: súbelo en el estudio de Estados Unidos");
  if (pista.codigoPais && zonaDePais(pista.codigoPais) !== zona) throw deOtraZona();
  if (zona === "US") {
    const delNombre = paisDelNombre(archivo.name);
    if (delNombre && delNombre !== "US") throw deOtraZona();
    if (/\.csv$/i.test(archivo.name)) {
      const cabecera = datos.toString("utf8").split("\n", 1)[0];
      if (/[€£]/.test(cabecera)) throw deOtraZona();
    }
    pista = { ...pista, codigoPais: "US" };
  }
  const base = { id: randomUUID(), nombre: nombreArchivo(archivo.name), tipo: archivo.type || "application/octet-stream", tamano: archivo.size, subidoEn: new Date().toISOString() };
  await bucket()
    .file(ruta(id, base))
    .save(datos, { contentType: base.tipo, resumable: false });
  const r = await procesar(archivo, datos, pista, diaMadrid(new Date()));
  const leidos = [r.meta.codigoPais, ...(r.datos?.listings ?? []).map((l) => l.codigoPais)];
  if (leidos.some((p) => p && zonaDePais(p) !== zona)) {
    await bucket().file(ruta(id, base)).delete({ ignoreNotFound: true });
    throw deOtraZona();
  }
  const nuevo: ArchivoH10 = { ...base, ...r.meta };
  if (!nuevo.error) delete nuevo.error;
  if (secundaria && nuevo.herramienta === "xray") nuevo.secundaria = true;
  if (r.datos) {
    await col().doc(id).collection("datos").doc(nuevo.id).set(JSON.parse(JSON.stringify(r.datos)));
    contarEscrituras(1);
    e.datos.set(nuevo.id, r.datos);
  }
  e.estudio = { ...e.estudio, zona, archivos: [nuevo, ...e.estudio.archivos], actualizadoEn: nuevo.subidoEn };
  await guardarEstudio(e.estudio);
  return nuevo;
}

/**
 * Reads a stored file again (as it was uploaded: same country and kind), replacing what was read from it. Useful
 * when the reading improves, e.g. for CSVs read before the app took the «ASIN Revenue» column.
 */
export async function releerArchivo(id: string, archivoId: string): Promise<ArchivoH10> {
  const e = await entrada(id);
  const a = e.estudio.archivos.find((x) => x.id === archivoId);
  if (!a) throw new Error("Archivo no encontrado");
  const [datos] = await bucket().file(ruta(id, a)).download();
  const archivo = new File([new Uint8Array(datos)], a.nombre, { type: a.tipo });
  const r = await procesar(
    archivo,
    datos,
    { codigoPais: a.codigoPais, herramienta: a.herramienta === "otro" ? null : a.herramienta, palabraClave: a.palabraClave && /\p{L}/u.test(a.palabraClave) ? a.palabraClave : null },
    a.subidoEn.slice(0, 10),
  );
  const nuevo: ArchivoH10 = { ...a, ...r.meta };
  if (!r.meta.error) delete nuevo.error;
  if (r.datos) {
    await col().doc(id).collection("datos").doc(a.id).set(JSON.parse(JSON.stringify(r.datos)));
    contarEscrituras(1);
    e.datos.set(a.id, r.datos);
  }
  e.estudio = { ...e.estudio, archivos: e.estudio.archivos.map((x) => (x.id === a.id ? nuevo : x)), actualizadoEn: new Date().toISOString() };
  await guardarEstudio(e.estudio);
  return nuevo;
}

/**
 * The picture of each study's card: the main photo of the product that makes most in its market (every country, in
 * euros). From its listing when «Cargar datos» brought it; else asked once to Amazon's catalog (free, read-only) and
 * kept in the study, until another product leads. null: no Xray yet, or Amazon had no photo.
 */
const gp = globalThis as unknown as { __sinPortada?: Map<string, number> };
const sinPortada = () => (gp.__sinPortada ??= new Map());
const REINTENTO_PORTADA_MS = 6 * 3600_000;

export async function portadasEstudios(): Promise<Record<string, string | null>> {
  const mapa = await cargar();
  await Promise.all([prepararCambios(mapa.values()), completarFotos(mapa.values())]);
  const portadas: Record<string, string | null> = {};
  for (const [id, e] of mapa) {
    const { mercados } = ensamblar(e).estudio;
    const lider = mercados
      .flatMap((m) => m.competidores.filter((c) => c.asin && esAsin(c.asin)).map((c) => ({ asin: c.asin!, foto: c.foto, pais: m.codigoPais, eur: c.facturacion * cambioAEur(m) })))
      // A US leader only when its photo is already stored: Amazon can't be asked for it.
      .filter((x) => conAmazon(x.pais) || x.foto || e.listings.get(`${x.pais}|${x.asin}`)?.fotos[0])
      .sort((a, b) => b.eur - a.eur)[0];
    if (!lider) {
      portadas[id] = null;
      continue;
    }
    const guardada = e.estudio.portada;
    if (guardada?.asin === lider.asin && guardada.codigoPais === lider.pais) {
      portadas[id] = guardada.url;
      continue;
    }
    const delListing = e.listings.get(`${lider.pais}|${lider.asin}`)?.fotos[0] ?? lider.foto;
    // A leader Amazon gave no photo for isn't asked again for a few hours (the list page would wait on it every time).
    const clave = `${lider.pais}|${lider.asin}`;
    const fallo = sinPortada().get(clave);
    if (!delListing && fallo && Date.now() - fallo < REINTENTO_PORTADA_MS) {
      portadas[id] = guardada?.url ?? null;
      continue;
    }
    const url = delListing ?? (conAmazon(lider.pais) ? ((await imagenesCatalogo([lider.asin], mkDe(lider.pais)).catch(() => []))[0]?.imagen ?? null) : null);
    if (!url) sinPortada().set(clave, Date.now());
    portadas[id] = url ?? guardada?.url ?? null;
    if (url) {
      e.estudio = { ...e.estudio, portada: { asin: lider.asin, codigoPais: lider.pais, url } };
      await guardarEstudio(e.estudio);
    }
  }
  return portadas;
}

/** Reviews per product the extension may send (the reader keeps at most 3000 anyway). */
const MAX_RESENAS_EXTENSION = 5000;
const COLUMNAS_RESENAS = ["review_id", "rating", "title", "body", "date", "date_text", "review_country", "verified", "variation", "author", "helpful", "url"] as const;

/**
 * Reviews of one competitor recorded by the browser extension: stored as a reviews CSV of that country (as if
 * uploaded in «Datos»), replacing the one the extension sent before for the same country and ASIN.
 */
export async function guardarResenasExtension(id: string, pais: unknown, asin: unknown, resenas: unknown): Promise<ArchivoH10> {
  if (!esCodigoPais(pais)) throw new Error("País no válido");
  if (!esAsin(asin)) throw new Error("ASIN no válido");
  if (!Array.isArray(resenas) || !resenas.length) throw new Error("No hay reseñas que guardar");
  if (resenas.length > MAX_RESENAS_EXTENSION) throw new Error(`Son más de ${MAX_RESENAS_EXTENSION} reseñas`);
  const e = await entrada(id);
  if (zonaDePais(pais) !== zonaDe(e.estudio)) throw new Error(`Este estudio es de ${nombreZona(zonaDe(e.estudio))}`);
  const celda = (v: unknown) => {
    const s = String(v ?? "").slice(0, 4000);
    return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const filas = resenas
    .filter((r): r is Record<string, unknown> => !!r && typeof r === "object")
    .map((r) => COLUMNAS_RESENAS.map((c) => celda(r[c])).join(","));
  const csv = [COLUMNAS_RESENAS.join(","), ...filas].join("\r\n");
  const nombre = `RESENAS_EXTENSION_${pais}_${asin}.csv`;
  for (const a of e.estudio.archivos.filter((x) => x.nombre === nombre)) await borrarArchivo(id, a.id);
  return subirArchivo(id, new File([csv], nombre, { type: "text/csv" }), { codigoPais: pais, herramienta: "resenas" });
}

/** Deletes a file and the data read from it. */
export async function borrarArchivo(id: string, archivoId: string): Promise<void> {
  const e = await entrada(id);
  const a = e.estudio.archivos.find((x) => x.id === archivoId);
  if (!a) return;
  await bucket().file(ruta(id, a)).delete({ ignoreNotFound: true });
  if (e.datos.has(archivoId)) {
    await col().doc(id).collection("datos").doc(archivoId).delete();
    e.datos.delete(archivoId);
  }
  e.estudio = { ...e.estudio, zona: zonaDe(e.estudio), archivos: e.estudio.archivos.filter((x) => x.id !== archivoId), actualizadoEn: new Date().toISOString() };
  await guardarEstudio(e.estudio);
  contarEscrituras(1);
}

/** A link to the original file valid for 5 minutes. */
export async function enlaceArchivo(id: string, archivoId: string, descargar: boolean): Promise<string> {
  const e = await entrada(id);
  const a = e.estudio.archivos.find((x) => x.id === archivoId);
  if (!a) throw new Error("Archivo no encontrado");
  const [url] = await bucket()
    .file(ruta(id, a))
    .getSignedUrl({ action: "read", expires: Date.now() + 5 * 60_000, responseDisposition: `${descargar ? "attachment" : "inline"}; filename="${a.nombre}"`, responseType: a.tipo });
  return url;
}

// ---------- The study as the page shows it ----------

/** `costesPropios`: the owner already saved their own costs (factory price, freight) in «Rentabilidad». */
/** `paresAmazon`: the competitor ASINs × countries «Traer datos de Amazon» fetches. */
export type EstudioParaVista = {
  estudio: EstudioH10;
  palabras: Record<string, PalabrasMercado>;
  archivos: ArchivoH10[];
  creadoEn: string;
  costesPropios: boolean;
  paresAmazon: { asin: string; codigoPais: CodigoPais }[];
};

/** Per country: the latest Xray, and the keywords of every Cerebro and Magnet merged (a keyword once, with its best data). */
function ensamblar({ estudio, datos, amazon, listings: delCatalogo }: Entrada): EstudioParaVista {
  const subido = new Map(estudio.archivos.map((a) => [a.id, a.subidoEn]));
  const lista = [...datos.entries()].sort((a, b) => (subido.get(b[0]) ?? "").localeCompare(subido.get(a[0]) ?? ""));

  const calculadoras: Partial<Record<CodigoPais, CalculadoraAmazon>> = {};
  for (const [, d] of lista) if (d.calculadora && d.codigoPais && !calculadoras[d.codigoPais]) calculadoras[d.codigoPais] = d.calculadora;

  const busquedas: Partial<Record<CodigoPais, HistorialBusquedas>> = {};
  for (const [, d] of lista) if (d.historial && d.codigoPais && !busquedas[d.codigoPais]) busquedas[d.codigoPais] = d.historial;

  // Each country's main search is its first Xray's (uploaded first) not uploaded as «secondary»; its newest Xray is
  // the market. Xrays of other searches are secondary: they add their searches to the «Datos» list but never replace
  // the market. A country with only secondary Xrays takes its first one.
  const secundario = new Set(estudio.archivos.filter((a) => a.secundaria).map((a) => a.id));
  const principal = new Map<CodigoPais, string>();
  for (const sec of [false, true])
    for (const [aid, d] of [...lista].reverse())
      if (d.mercado && d.codigoPais && !principal.has(d.codigoPais) && secundario.has(aid) === sec) principal.set(d.codigoPais, sinAcentos(d.mercado.palabraClave));
  // Uploaded as secondary without saying its search («—»): it can't be told from a main one whose search isn't known
  // either, so it never takes that one's place.
  const conPrincipal = new Set(lista.flatMap(([aid, d]) => (d.mercado && d.codigoPais && !secundario.has(aid) ? [d.codigoPais] : [])));
  const mercados = new Map<CodigoPais, MercadoXray>();
  const xraysAnteriores: Partial<Record<CodigoPais, MercadoXray[]>> = {};
  for (const [aid, d] of lista) {
    if (!d.mercado || !d.codigoPais) continue;
    if (secundario.has(aid) && conPrincipal.has(d.codigoPais) && !/\p{L}/u.test(d.mercado.palabraClave)) continue;
    if (sinAcentos(d.mercado.palabraClave) !== principal.get(d.codigoPais)) continue;
    if (!mercados.has(d.codigoPais)) mercados.set(d.codigoPais, conCambio(structuredClone(d.mercado)));
    // Older Xrays of the same search: only their totals, for revenue per search. A secondary search's Xray
    // (another keyword) earns less and would lower the main search's revenue per search, so it doesn't count.
    else if (sinAcentos(d.mercado.palabraClave) === sinAcentos(mercados.get(d.codigoPais)!.palabraClave))
      (xraysAnteriores[d.codigoPais] ??= []).push(conCambio({ ...d.mercado, competidores: [] }));
  }

  const palabras: Record<string, PalabrasMercado> = {};
  const paises = new Set(lista.filter(([, d]) => d.palabras && d.codigoPais).map(([, d]) => d.codigoPais!));
  for (const pais of paises) {
    const filas = new Map<string, FilaPalabra>();
    const columnas = new Set<string>();
    // Oldest first, so newer files overwrite; Cerebro after Magnet, so its ranks win.
    const fuentes = lista.filter(([, d]) => d.codigoPais === pais && d.palabras).reverse().sort((a, b) => (a[1].herramienta === "cerebro" ? 1 : 0) - (b[1].herramienta === "cerebro" ? 1 : 0));
    for (const [, d] of fuentes) {
      d.palabras!.columnasPosicion.forEach((c) => columnas.add(c));
      for (const f of d.palabras!.filas) {
        const previa = filas.get(f.texto);
        if (!previa) {
          filas.set(f.texto, f);
          continue;
        }
        // The newer file wins, but only with figures it has: no data (null) keeps the older one's.
        const unida: FilaPalabra = { ...previa, busquedas: Math.max(previa.busquedas, f.busquedas), posiciones: { ...previa.posiciones, ...f.posiciones } };
        for (const k of ["tendencia", "competidores", "cpr", "densidadTitulos", "pujaPpc", ...EXTRAS_PALABRA] as const) if (f[k] !== null && f[k] !== undefined) unida[k] = f[k];
        filas.set(f.texto, unida);
      }
    }
    // Competitor columns: an ASIN header is named after its brand when the Xray of that country has it.
    const mercado = mercados.get(pais);
    const marcaDe = (columna: string) => mercado?.competidores.find((c) => c.asin && columna.toUpperCase().includes(c.asin.toUpperCase()))?.marca ?? columna;
    const todas = [...filas.values()];
    const rivales = [...columnas]
      .map((c) => ({ c, top10: todas.filter((f) => (f.posiciones[c] ?? 999) <= 10).length }))
      .sort((a, b) => b.top10 - a.top10)
      .slice(0, MAX_RIVALES)
      .map((x) => x.c);
    // Two ASINs of the same brand (variations, sizes) get the end of their ASIN, so their columns tell apart.
    const nombres = rivales.map(marcaDe);
    palabras[pais] = {
      rivales: nombres.map((n, i) => (nombres.indexOf(n) !== nombres.lastIndexOf(n) ? `${n} ·${(rivales[i].match(/[A-Z0-9]{10}/i)?.[0] ?? rivales[i]).slice(-4)}` : n)),
      palabras: todas
        .sort((a, b) => b.busquedas - a.busquedas)
        .slice(0, PALABRAS_EN_PAGINA)
        .map(
          (f): PalabraClave => ({
            texto: f.texto,
            busquedas: f.busquedas,
            tendencia: f.tendencia,
            competidores: f.competidores,
            cpr: f.cpr,
            densidadTitulos: f.densidadTitulos,
            pujaPpc: f.pujaPpc,
            // The extra Cerebro figures, only those the file had.
            ...Object.fromEntries(EXTRAS_PALABRA.filter((k) => f[k] !== null && f[k] !== undefined).map((k) => [k, f[k]])),
            posiciones: rivales.map((c) => f.posiciones[c] ?? null),
          }),
        ),
    };
    // An Xray without its keyword's searches (CSV) takes them from the keywords.
    // Compared without accents, umlauts or «ß»: a keyword taken from a file name is often written «fur fussball».
    if (mercado && mercado.busquedas === null) {
      const clave = sinAcentos(mercado.palabraClave);
      mercado.busquedas = todas.find((f) => sinAcentos(f.texto) === clave)?.busquedas ?? null;
    }
  }

  return {
    estudio: {
      id: estudio.id,
      nombre: estudio.nombre,
      descripcion: estudio.descripcion,
      zona: zonaDe(estudio),
      ...(estudio.pareja && g.__estudiosH10v5?.has(estudio.pareja) && { pareja: estudio.pareja }),
      mercados: [...mercados.values()],
      calculadoras,
      busquedas,
      xraysAnteriores,
      resenasH10: lista.flatMap(([archivoId, d]): ResenasCompetidorH10[] => {
        if (!d.resenasH10 || !d.codigoPais) return [];
        // The competitor's brand and name from any Xray that lists its ASIN (its own country first).
        const todos = [mercados.get(d.codigoPais), ...mercados.values()].flatMap((m) => m?.competidores ?? []);
        const c = d.resenasH10.asin ? todos.find((x) => x.asin === d.resenasH10!.asin) : undefined;
        return [{ ...d.resenasH10, archivoId, codigoPais: d.codigoPais, marca: c?.marca ?? null, producto: c?.titulo ?? null }];
      }),
      resenasAgrupadas: estudio.resenasAgrupadas,
      informe: estudio.informe,
      estrellasAmbito: Object.fromEntries(Object.entries(estudio.quejasEstrellas ?? {}).filter(([k]) => !k.includes("_"))),
      // Only the counts: the texts are big and load on the competitor's own page.
      resenasCompletas: lista.flatMap(([archivoId, d]): ResumenResenasCompletas[] => {
        if (!d.resenasCompletas || !d.codigoPais) return [];
        const porEstrellas = [1, 2, 3, 4, 5].map((e) => d.resenasCompletas!.resenas.filter((r) => r.estrellas === e).length);
        const sinTraducir = d.resenasCompletas.resenas.filter((r) => !r.idioma).length;
        return [{ archivoId, codigoPais: d.codigoPais, asin: d.resenasCompletas.asin, total: d.resenasCompletas.resenas.length, porEstrellas, sinTraducir }];
      }),
      supuestos: estudio.supuestos ?? SUPUESTOS_INICIALES,
      // The page only needs the last months of the follow-up.
      amazon: [...amazon.values()].map((v) => ({ ficha: v.ficha, puntos: v.puntos.slice(-PUNTOS_EN_PAGINA) })),
      asinsManuales: estudio.asinsManuales ?? [],
      ...(estudio.lanzamiento && { lanzamiento: estudio.lanzamiento }),
      mejoras: estudio.mejoras ?? [],
      palabrasLanzamiento: estudio.palabrasLanzamiento ?? [],
      listingPropio: estudio.listingPropio ?? {},
      ...(estudio.kitsCompetidores && { kitsCompetidores: estudio.kitsCompetidores }),
      listingsQuitados: estudio.listingsQuitados ?? [],
      ...(estudio.precioMercado && { precioMercado: leerPrecioMercado(estudio.precioMercado) }),
      // Each country and ASIN once: a listing read from its page (newest file) beats the catalog's, which lacks A+ and video.
      listings: [...new Map([...delCatalogo.values(), ...lista.flatMap(([, d]) => d.listings ?? []).reverse()].map((l) => [`${l.codigoPais}|${l.asin}`, l])).values()],
    },
    paresAmazon: zonaDe(estudio) === "US" ? [] : paresAmazon([...mercados.values()], estudio.asinsManuales ?? []),
    palabras,
    archivos: estudio.archivos,
    // Saving only the box (from «Tarifas FBA») is not giving your costs.
    costesPropios: !!estudio.supuestos && (estudio.supuestos.costeFabrica !== SUPUESTOS_INICIALES.costeFabrica || estudio.supuestos.envioUnidad !== SUPUESTOS_INICIALES.envioUnidad),
    creadoEn: estudio.creadoEn,
  };
}

/** One study ready for its page (null: there's no such study). */
export async function estudioParaVista(id: string): Promise<EstudioParaVista | null> {
  const e = (await cargar()).get(id);
  if (!e) return null;
  await Promise.all([prepararCambios([e]), completarFotos([e])]);
  return ensamblar(e);
}

/** Every stored study, newest first, ready for the page. */
export async function estudiosParaVista(): Promise<EstudioParaVista[]> {
  await prepararCambios((await cargar()).values());
  return [...(await cargar()).values()].map(ensamblar).sort((a, b) => b.creadoEn.localeCompare(a.creadoEn));
}

// ---------- Competitors' reviews ----------

/**
 * How many reviews the AI reads: «todas», every one; «selectiva», every 1–3 star review (the complaints are what
 * matters) and 30 % of the 4–5 star ones (they say less).
 */
export type ModoEstrellas = "todas" | "selectiva";
export const esModoEstrellas = (v: unknown): v is ModoEstrellas => v === "todas" || v === "selectiva";
const PARTE_ALTAS_SELECTIVA = 0.3;
/** Characters of each review sent to the AI: a whole country or every country reads them shorter. */
const LARGO_PRODUCTO = 500;
const LARGO_AMBITO = 300;
type Limites = { modo: ModoEstrellas; largo: number };
/** Reviews per AI call: more are read in batches (a few at a time) and their themes merged afterwards. */
const TANDA_ESTRELLAS = 600;
const TANDAS_A_LA_VEZ = 4;

/** What one competitor's reviews say at each star, if the AI already read them. */
export async function quejasEstrellasDe(id: string, pais: CodigoPais, asin: string): Promise<QuejasPorEstrellas | null> {
  return (await entrada(id)).estudio.quejasEstrellas?.[`${pais}_${asin}`] ?? null;
}

/**
 * Has the AI read reviews of one or several competitors and say, for each star from 1 to 5, what they complain about
 * or praise and in how many reviews. With several competitors, each star takes reviews of all of them in turn, so a
 * product with many reviews doesn't drown the rest.
 */
/** The reviews the AI would read, star by star (each star takes reviews of every source in turn). */
function elegirResenas(fuentes: ResenaCompleta[][], limites: Limites) {
  const elegidas: (ResenaParaAnalizar & { original: string })[] = [];
  const grupos: QuejasPorEstrellas["grupos"] = [];
  for (const estrellas of [1, 2, 3, 4, 5] as const) {
    const listas = fuentes.map((l) => l.filter((r) => r.estrellas === estrellas));
    const total = listas.reduce((t, l) => t + l.length, 0);
    const max = estrellas >= 4 && limites.modo === "selectiva" ? Math.ceil(total * PARTE_ALTAS_SELECTIVA) : total;
    let tomadas = 0;
    for (let i = 0; tomadas < max && listas.some((l) => i < l.length); i++)
      for (const l of listas)
        if (i < l.length && tomadas < max) {
          const r = l[i];
          elegidas.push({ n: elegidas.length + 1, estrellas, titulo: r.titulo.slice(0, 120), texto: r.texto.slice(0, limites.largo), original: r.texto });
          tomadas++;
        }
    grupos.push({ estrellas, total, leidas: tomadas, temas: [] });
  }
  return { elegidas, grupos };
}

/**
 * What reading them would cost, roughly (Sonnet: 2 $ / 10 $ per million tokens in / out): about 3,2 characters a
 * token in, and per batch its reasoning and answer out, plus the call that merges the batches.
 */
function costeEstrellas(elegidas: { titulo: string; texto: string }[]): number {
  const tandas = Math.ceil(elegidas.length / TANDA_ESTRELLAS);
  const entrada = elegidas.reduce((s, r) => s + (r.titulo.length + r.texto.length) / 3.2 + 12, 0) + tandas * 600;
  const salida = tandas * 4000 + elegidas.length * 5 + (tandas > 1 ? 3000 : 0);
  return Math.round(((entrada * 2 + salida * 10) / 1_000_000) * 100) / 100;
}

/** How many reviews each mode would read and about what it would cost, before running it (no AI). */
export async function estimarEstrellas(
  id: string,
  objetivo: { pais: CodigoPais; asin: string } | { ambito: CodigoPais | "TODOS" },
): Promise<Record<ModoEstrellas, { resenas: number; dolares: number }>> {
  const [fuentes, largo] = "asin" in objetivo ? [[await resenasCompletasDe(id, objetivo.pais, objetivo.asin)], LARGO_PRODUCTO] : [await fuentesAmbito(id, objetivo.ambito), LARGO_AMBITO];
  const de = (modo: ModoEstrellas) => {
    const { elegidas } = elegirResenas(fuentes, { modo, largo });
    return { resenas: elegidas.length, dolares: costeEstrellas(elegidas) };
  };
  return { todas: de("todas"), selectiva: de("selectiva") };
}

async function leerEstrellas(producto: string, fuentes: ResenaCompleta[][], limites: Limites): Promise<QuejasPorEstrellas> {
  const { elegidas, grupos } = elegirResenas(fuentes, limites);
  if (!elegidas.length) throw new Error("No hay reseñas cargadas");
  const porNumero = new Map(elegidas.map((r) => [r.n, r]));
  /** Only reviews of that star, each once. */
  const deLaNota = (estrellas: number, numeros: number[]) => [...new Set(numeros)].filter((n) => porNumero.get(n)?.estrellas === estrellas);

  // Up to one batch: a single call. More: batches a few at a time, then the AI merges each star's partial themes.
  const tandas: (typeof elegidas)[] = [];
  for (let i = 0; i < elegidas.length; i += TANDA_ESTRELLAS) tandas.push(elegidas.slice(i, i + TANDA_ESTRELLAS));
  // A batch that fails is tried again once; if it fails again it's left out (and said so), not the whole analysis.
  const parciales: Awaited<ReturnType<typeof quejasPorEstrellas>>[] = [];
  const fallidas: typeof elegidas = [];
  let ultimoError: unknown = null;
  const leerTanda = (t: typeof elegidas) =>
    quejasPorEstrellas(producto, t)
      .catch(() => quejasPorEstrellas(producto, t))
      .catch((e) => {
        console.error("[estudiosH10] tanda de estrellas", e);
        ultimoError = e;
        fallidas.push(...t);
        return null;
      });
  for (let i = 0; i < tandas.length; i += TANDAS_A_LA_VEZ)
    for (const p of await Promise.all(tandas.slice(i, i + TANDAS_A_LA_VEZ).map(leerTanda))) if (p) parciales.push(p);
  // Every batch failed: say why (no credit, invalid key, too many requests…), not just that it failed.
  if (!parciales.length) throw new Error(`La IA no pudo leer las reseñas: ${ultimoError ? mensajeError(ultimoError) : "vuelve a intentarlo en un rato"}`);
  let respuesta: { estrellas: number; temas: { texto: string; tipo: "queja" | "elogio"; resenas: number[] }[] }[];
  if (parciales.length === 1) respuesta = parciales[0];
  else {
    const sueltos = [1, 2, 3, 4, 5].map((estrellas) => ({
      estrellas,
      temas: parciales.flatMap((p) => p.filter((x) => x.estrellas === estrellas).flatMap((x) => x.temas)).map((t) => ({ ...t, resenas: deLaNota(estrellas, t.resenas) })).filter((t) => t.resenas.length),
    }));
    const unidos = await unirTemasEstrellas(producto, sueltos.map((g) => ({ estrellas: g.estrellas, temas: g.temas.map((t) => ({ texto: t.texto, tipo: t.tipo, resenas: t.resenas.length })) })));
    respuesta = sueltos.map((g) => ({
      estrellas: g.estrellas,
      temas: (unidos.find((u) => u.estrellas === g.estrellas)?.temas ?? []).map((u) => ({ texto: u.texto, tipo: u.tipo, resenas: u.de.flatMap((k) => g.temas[k - 1]?.resenas ?? []) })),
    }));
  }
  for (const g of grupos)
    g.temas = (respuesta.find((x) => x.estrellas === g.estrellas)?.temas ?? [])
      .map((t) => {
        const suyas = deLaNota(g.estrellas, t.resenas).map((n) => porNumero.get(n)!);
        return { texto: t.texto.trim(), tipo: t.tipo, resenas: suyas.length, ejemplo: suyas[0]?.original.slice(0, 220) ?? null };
      })
      .filter((t) => t.texto && t.resenas > 0)
      .sort((a, b) => b.resenas - a.resenas);
  // The reviews of a batch left out don't count as read.
  for (const g of grupos) if (g.leidas !== undefined) g.leidas -= fallidas.filter((r) => r.estrellas === g.estrellas).length;
  return { generadoEn: new Date().toISOString(), analizadas: elegidas.length - fallidas.length, ...(fallidas.length && { sinLeer: fallidas.length }), grupos };
}

/** One competitor's reviews, star by star (AI). Kept with the study. */
export async function analizarEstrellas(id: string, pais: CodigoPais, asin: string, modo: ModoEstrellas): Promise<QuejasPorEstrellas> {
  const e = await entrada(id);
  const competidor = ensamblar(e).estudio.mercados.find((m) => m.codigoPais === pais)?.competidores.find((c) => c.asin === asin);
  const resultado = await leerEstrellas(competidor ? `${competidor.marca} · ${competidor.titulo}` : asin, [await resenasCompletasDe(id, pais, asin)], { modo, largo: LARGO_PRODUCTO });
  e.estudio = { ...e.estudio, quejasEstrellas: { ...e.estudio.quejasEstrellas, [`${pais}_${asin}`]: resultado } };
  await guardarEstudio(e.estudio);
  return resultado;
}

/** Every competitor of a country, or of every country («TODOS»), star by star (AI). Kept with the study. */
/** The competitors with full reviews of a country, or of every country («TODOS»). */
function productosAmbito(e: Entrada, ambito: CodigoPais | "TODOS") {
  const productos = new Map<string, { pais: CodigoPais; asin: string }>();
  for (const d of e.datos.values())
    if (d.resenasCompletas?.asin && d.codigoPais && (ambito === "TODOS" || d.codigoPais === ambito)) productos.set(`${d.codigoPais}_${d.resenasCompletas.asin}`, { pais: d.codigoPais, asin: d.resenasCompletas.asin });
  if (!productos.size) throw new Error(ambito === "TODOS" ? "No hay reseñas completas cargadas" : `No hay reseñas completas de ${nombrePais(ambito)}`);
  return [...productos.values()];
}

async function fuentesAmbito(id: string, ambito: CodigoPais | "TODOS"): Promise<ResenaCompleta[][]> {
  return Promise.all(productosAmbito(await entrada(id), ambito).map((p) => resenasCompletasDe(id, p.pais, p.asin)));
}

export async function analizarEstrellasAmbito(id: string, ambito: CodigoPais | "TODOS", modo: ModoEstrellas): Promise<QuejasPorEstrellas> {
  const e = await entrada(id);
  const n = productosAmbito(e, ambito).length;
  const resultado = await leerEstrellas(`${e.estudio.nombre} (${n} competidores${ambito === "TODOS" ? ", varios países" : ` de ${nombrePais(ambito)}`})`, await fuentesAmbito(id, ambito), { modo, largo: LARGO_AMBITO });
  e.estudio = { ...e.estudio, quejasEstrellas: { ...e.estudio.quejasEstrellas, [ambito]: resultado } };
  await guardarEstudio(e.estudio);
  return resultado;
}

/**
 * The Xrays of other searches in each country (not its main one): each search's market and its top products, and how
 * many of those are also among the main search's top ones (few: it brings other buyers).
 */
export async function xraysSecundariasDe(id: string) {
  const e = await entrada(id);
  await prepararCambios([e]);
  const principales = new Map(ensamblar(e).estudio.mercados.map((m) => [m.codigoPais, m]));
  const vistas = new Set<string>();
  const salida: { pais: CodigoPais; palabraClave: string; fecha: string; moneda: MonedaH10; busquedas: number | null; productos: number; facturacionTotal: number; enComunConLaPrincipal: number; top: CompetidorXray[] }[] = [];
  const subido = new Map(e.estudio.archivos.map((a) => [a.id, a.subidoEn]));
  const secundario = new Set(e.estudio.archivos.filter((a) => a.secundaria).map((a) => a.id));
  for (const [aid, d] of [...e.datos.entries()].sort((a, b) => (subido.get(b[0]) ?? "").localeCompare(subido.get(a[0]) ?? ""))) {
    const m = d.mercado;
    const principal = m && d.codigoPais ? principales.get(d.codigoPais) : undefined;
    if (!m || !principal || !dentroDelAlcance(id, d.codigoPais) || (sinAcentos(m.palabraClave) === sinAcentos(principal.palabraClave) && !(secundario.has(aid) && !/\p{L}/u.test(m.palabraClave)))) continue;
    // The same search uploaded twice: its newest is enough.
    const clave = `${d.codigoPais}|${sinAcentos(m.palabraClave)}`;
    if (vistas.has(clave)) continue;
    vistas.add(clave);
    const top = [...m.competidores].sort((a, b) => b.facturacion - a.facturacion).slice(0, 10);
    const topPrincipal = new Set([...principal.competidores].sort((a, b) => b.facturacion - a.facturacion).slice(0, 20).map((c) => c.asin));
    salida.push({
      pais: m.codigoPais,
      palabraClave: m.palabraClave,
      fecha: m.fecha,
      moneda: m.moneda,
      busquedas: m.busquedas,
      productos: m.competidores.length,
      facturacionTotal: m.facturacionTotal,
      enComunConLaPrincipal: top.filter((c) => c.asin && topPrincipal.has(c.asin)).length,
      top: top.map((c) => ({ ...c, foto: undefined })),
    });
  }
  return salida;
}

/** A study as the page sees it, with its keywords: what the research agent works from. */
/** The countries a running report is limited to, by study (a test on one country): the agents see only those. */
const ga = globalThis as unknown as { __alcanceAgente?: Map<string, CodigoPais[]> };
const alcances = () => (ga.__alcanceAgente ??= new Map());
/** Limits what the agents read of a study to some countries (null: all of them again). */
export function fijarAlcanceAgente(id: string, paises: CodigoPais[] | null) {
  if (paises?.length) alcances().set(id, paises);
  else alcances().delete(id);
}
const dentroDelAlcance = (id: string, pais: string | null | undefined) => {
  const a = alcances().get(id);
  return !a || (!!pais && a.includes(pais as CodigoPais));
};

export async function estudioParaAgente(id: string) {
  await prepararCambios([await entrada(id)]);
  const { estudio, palabras, costesPropios } = ensamblar(await entrada(id));
  const a = alcances().get(id);
  if (!a) return { estudio, palabras, costesPropios };
  const dentro = (p: string | null | undefined) => !!p && a.includes(p as CodigoPais);
  const porPais = <T,>(o: Partial<Record<CodigoPais, T>> | undefined) => (o ? (Object.fromEntries(Object.entries(o).filter(([p]) => dentro(p))) as Partial<Record<CodigoPais, T>>) : o);
  return {
    estudio: {
      ...estudio,
      mercados: estudio.mercados.filter((m) => dentro(m.codigoPais)),
      busquedas: porPais(estudio.busquedas),
      xraysAnteriores: porPais(estudio.xraysAnteriores),
      resenasH10: estudio.resenasH10?.filter((x) => dentro(x.codigoPais)),
      resenasCompletas: estudio.resenasCompletas?.filter((x) => dentro(x.codigoPais)),
      listings: estudio.listings?.filter((x) => dentro(x.codigoPais)),
      amazon: estudio.amazon?.filter((x) => dentro(x.ficha.codigoPais)),
      listingPropio: porPais(estudio.listingPropio),
      ...(estudio.kitsCompetidores && { kitsCompetidores: { ...estudio.kitsCompetidores, porPais: porPais(estudio.kitsCompetidores.porPais) ?? {} } }),
    },
    palabras: Object.fromEntries(Object.entries(palabras).filter(([p]) => dentro(p))),
    costesPropios,
  };
}

/** Every full review uploaded in the study, with its country and ASIN (for the agent's review search). */
export async function todasLasResenas(id: string): Promise<(ResenaCompleta & { pais: CodigoPais; asin: string })[]> {
  const e = await entrada(id);
  const productos = new Map<string, { pais: CodigoPais; asin: string }>();
  for (const d of e.datos.values()) if (d.resenasCompletas?.asin && d.codigoPais && dentroDelAlcance(id, d.codigoPais)) productos.set(`${d.codigoPais}_${d.resenasCompletas.asin}`, { pais: d.codigoPais, asin: d.resenasCompletas.asin });
  const listas = await Promise.all([...productos.values()].map(async (p) => (await resenasCompletasDe(id, p.pais, p.asin)).map((r) => ({ ...r, ...p }))));
  return listas.flat();
}

/**
 * Translates into Spanish the competitors' reviews of a study still untranslated (uploaded before translations
 * existed, or a batch that failed). Saves each file's reviews as it goes.
 */
export async function traducirResenasEstudio(id: string): Promise<{ traducidas: number; fallos: number; archivos: number }> {
  const e = await entrada(id);
  let traducidas = 0;
  let fallos = 0;
  let archivos = 0;
  for (const [archivoId, d] of e.datos) {
    if (!d.resenasCompletas?.resenas.some((r) => !r.idioma)) continue;
    const r = await traducirResenas(d.resenasCompletas.resenas);
    traducidas += r.traducidas;
    fallos += r.fallos;
    archivos++;
    const nuevo: DatosArchivo = { ...d, resenasCompletas: { ...d.resenasCompletas, resenas: r.resenas } };
    await col().doc(id).collection("datos").doc(archivoId).set(JSON.parse(JSON.stringify(nuevo)));
    contarEscrituras(1);
    e.datos.set(archivoId, nuevo);
  }
  return { traducidas, fallos, archivos };
}

/** Saves the «Kits competidores» analysis in the study. */
export async function guardarKitsCompetidores(id: string, kits: KitsCompetidores): Promise<void> {
  const e = await entrada(id);
  e.estudio = { ...e.estudio, kitsCompetidores: JSON.parse(JSON.stringify(kits)), actualizadoEn: new Date().toISOString() };
  await guardarEstudio(e.estudio);
}

/** Saves the research agent's report in the study (its own document), and drops the specialists' draft it came from. */
export async function guardarInforme(id: string, informe: InformeEstrategico): Promise<void> {
  const e = await entrada(id);
  const limpio = JSON.parse(JSON.stringify(informe));
  await col().doc(id).collection("informe").doc("actual").set(limpio);
  // Every version is kept, to see what changed from one to the next.
  await col().doc(id).collection("informes").doc(idVersion(informe.generadoEn)).set(limpio);
  contarEscrituras(2);
  e.estudio = { ...e.estudio, informe };
  await bucket().file(rutaBorrador(id)).delete({ ignoreNotFound: true }).catch(() => {});
}

/** A report version's id: its date, digits only («20261023094639202»). */
const idVersion = (generadoEn: string) => generadoEn.replace(/\D/g, "");

export type VersionInforme = { version: string; generadoEn: string; veredicto: InformeEstrategico["veredicto"]; titular: string; titularDestacado: string; simulado: boolean; coste: InformeEstrategico["coste"] };

/** Every report the team made for a study, newest first (only their headings: the full one loads on its own). */
export async function historialInformes(id: string): Promise<VersionInforme[]> {
  const e = await entrada(id);
  const snap = await col().doc(id).collection("informes").select("generadoEn", "veredicto", "titular", "titularDestacado", "simulado", "coste").get();
  contarLecturas(Math.max(snap.size, 1));
  const lista = snap.docs.map((d) => ({ version: d.id, ...(d.data() as Omit<VersionInforme, "version">) }));
  // The current one, when it was made before versions were kept.
  const actual = e.estudio.informe;
  if (actual && !lista.some((v) => v.generadoEn === actual.generadoEn))
    lista.push({ version: "actual", generadoEn: actual.generadoEn, veredicto: actual.veredicto, titular: actual.titular, titularDestacado: actual.titularDestacado, simulado: actual.simulado, coste: actual.coste });
  return lista.sort((a, b) => b.generadoEn.localeCompare(a.generadoEn));
}

/** One version of a study's report, whole. */
export async function informeVersion(id: string, version: string): Promise<InformeEstrategico | null> {
  const e = await entrada(id);
  if (version === "actual") return e.estudio.informe ?? null;
  if (!/^\d+$/.test(version)) return null;
  const d = await col().doc(id).collection("informes").doc(version).get();
  contarLecturas(1);
  return d.exists ? (d.data() as InformeEstrategico) : null;
}

/** How a report is getting on, saved now and then while it runs (`proceso`: the server process running it). */
export async function guardarProgresoInforme(id: string, progreso: Record<string, unknown>): Promise<void> {
  await col().doc(id).collection("informe").doc("progreso").set(JSON.parse(JSON.stringify(progreso)));
  contarEscrituras(1);
}

export async function progresoInforme(id: string): Promise<Record<string, unknown> | null> {
  const d = await col().doc(id).collection("informe").doc("progreso").get();
  contarLecturas(1);
  return d.exists ? (d.data() as Record<string, unknown>) : null;
}

/**
 * The specialists' work of a report not finished (their analyses, the director's scores and everything they read, for
 * the figure checker): in Storage, as it can pass a document's 1 MB. Only valid while the study's data is the same.
 */
const rutaBorrador = (id: string) => `h10/${id}/_informe/borrador.json`;

export async function guardarBorradorInforme(id: string, borrador: object): Promise<void> {
  const datosDe = firmaDatos(await entrada(id));
  await bucket().file(rutaBorrador(id)).save(JSON.stringify({ ...borrador, datosDe }), { contentType: "application/json", resumable: false });
}

export async function borradorInforme<T>(id: string): Promise<T | null> {
  const [existe] = await bucket().file(rutaBorrador(id)).exists();
  if (!existe) return null;
  const [datos] = await bucket().file(rutaBorrador(id)).download();
  const b = JSON.parse(datos.toString("utf8")) as T & { datosDe?: string };
  const e = await entrada(id);
  return b.datosDe === firmaDatos(e) ? b : null;
}

/** Changes whenever a file is added, read again or deleted. */
const firmaDatos = (e: Entrada) => e.estudio.archivos.map((a) => `${a.id}:${a.estado}`).join(",");

/** Every uploaded review of one competitor in one country (newest file first; the same review isn't repeated). */
export async function resenasCompletasDe(id: string, pais: CodigoPais, asin: string): Promise<ResenaCompleta[]> {
  const e = await entrada(id);
  const subido = new Map(e.estudio.archivos.map((a) => [a.id, a.subidoEn]));
  const vistas = new Set<string>();
  return [...e.datos.entries()]
    .filter(([, d]) => d.codigoPais === pais && d.resenasCompletas?.asin === asin)
    .sort((a, b) => (subido.get(b[0]) ?? "").localeCompare(subido.get(a[0]) ?? ""))
    .flatMap(([, d]) => d.resenasCompletas!.resenas)
    .filter((r) => {
      const clave = `${r.autor}|${r.fecha}|${r.titulo}|${r.texto.slice(0, 80)}`;
      if (vistas.has(clave)) return false;
      vistas.add(clave);
      return true;
    });
}

/**
 * Has the AI put together the review topics of every competitor (Helium 10's «Review Analysis» files) into common
 * themes in Spanish, with what your product should do about each complaint. Kept with the study.
 */
export async function agruparResenas(id: string): Promise<ResenasAgrupadas> {
  const e = await entrada(id);
  const vista = ensamblar(e).estudio;
  const competidores = vista.resenasH10 ?? [];
  if (!competidores.length) throw new Error("Sube primero el «Review Analysis» de Helium 10 (Excel) de algún competidor");
  const temas: (TemaParaAgrupar & { archivoId: string })[] = [];
  for (const c of competidores)
    for (const [tipo, lista] of [["queja", c.negativos], ["elogio", c.positivos]] as const)
      for (const t of lista)
        temas.push({ n: temas.length + 1, archivoId: c.archivoId, pais: c.codigoPais, producto: c.marca ?? c.asin ?? "competidor", tipo, tema: t.tema, menciones: t.menciones, ejemplos: t.ejemplos.slice(0, 2) });
  if (!temas.length) throw new Error("Los análisis de reseñas subidos no traen temas");
  const grupos = await agruparTemasResenas(e.estudio.nombre, temas);
  const porNumero = new Map(temas.map((t) => [t.n, t]));
  const resultado: ResenasAgrupadas = {
    temas: grupos
      .map((g) => ({
        texto: g.texto.trim(),
        tipo: g.tipo,
        mejora: g.tipo === "queja" ? g.mejora.trim() : "",
        fuentes: g.fuentes.flatMap((n) => {
          const t = porNumero.get(n);
          return t ? [{ archivoId: t.archivoId, tema: t.tema, tipo: t.tipo }] : [];
        }),
      }))
      .filter((g) => g.texto && g.fuentes.length),
    generadoEn: new Date().toISOString(),
    archivos: competidores.map((c) => c.archivoId),
  };
  e.estudio = { ...e.estudio, resenasAgrupadas: resultado };
  await guardarEstudio(e.estudio);
  return resultado;
}

// ---------- Competitors read straight from Amazon ----------

/** Competitors per country taken from its Xray (by revenue), and days of follow-up kept / sent to the page. */
const COMPETIDORES_POR_PAIS = 5;
const PUNTOS_GUARDADOS = 730;
const PUNTOS_EN_PAGINA = 120;
const idAmazon = (pais: string, asin: string) => `${pais}_${asin}`;
/** The Amazon marketplace id of a study country (one the app can ask about). */
export const mkDe = (pais: PaisAmazon) => Object.entries(MARKETPLACES).find(([, c]) => c === pais)![0];
const MARKETPLACES: Record<string, PaisAmazon> = { A1RKKUPIHCS9HS: "ES", A1PA6795UKMFR9: "DE", A13V1IB3VIYZZH: "FR", APJ6JRA9NG5V4: "IT", A1F83G8C2ARO7P: "GB" };
const esAsin = (v: unknown): v is string => typeof v === "string" && /^[A-Z0-9]{10}$/.test(v);

/** What the button fetches: each country's top Xray competitors with an ASIN (CSV exports carry it), plus the hand-added ASINs in every country. */
function paresAmazon(mercados: MercadoXray[], manuales: string[]): { asin: string; codigoPais: PaisAmazon }[] {
  const pares = new Map<string, { asin: string; codigoPais: PaisAmazon }>();
  for (const { codigoPais, competidores } of mercados) {
    if (!conAmazon(codigoPais)) continue;
    for (const c of [...competidores].filter((x) => esAsin(x.asin)).sort((a, b) => b.facturacion - a.facturacion).slice(0, COMPETIDORES_POR_PAIS))
      pares.set(`${codigoPais}|${c.asin}`, { asin: c.asin!, codigoPais });
  }
  for (const asin of manuales) for (const p of PAISES_AMAZON) pares.set(`${p}|${asin}`, { asin, codigoPais: p });
  return [...pares.values()];
}

/** Today's point of the follow-up, replacing an earlier one of the same day. */
function conPunto(puntos: PuntoSeguimiento[], punto: PuntoSeguimiento): PuntoSeguimiento[] {
  return [...puntos.filter((x) => x.dia !== punto.dia), punto].sort((a, b) => a.dia.localeCompare(b.dia)).slice(-PUNTOS_GUARDADOS);
}

async function guardarAmazon(e: Entrada, v: SeguimientoAmazon) {
  await col().doc(e.estudio.id).collection("amazon").doc(idAmazon(v.ficha.codigoPais, v.ficha.asin)).set(JSON.parse(JSON.stringify(v)));
  contarEscrituras(1);
  e.amazon.set(`${v.ficha.codigoPais}|${v.ficha.asin}`, v);
}

/**
 * A price to ask the fees at when the ASIN has no offer in that country, in its currency: its Xray price there, its
 * price in another country, yours, or the middle price of that country's Xray. The commission is a share of the
 * price and the FBA fee hardly depends on it, so an approximate one is enough.
 */
function precioParaTarifas(e: Entrada, pais: CodigoPais, asin: string, moneda: "EUR" | "GBP"): number | null {
  const enMoneda = (v: number, de: string) => Math.round((de === moneda ? v : de === "GBP" ? v * gbpActual() : v / gbpActual()) * 100) / 100;
  const m = [...e.datos.values()].find((d) => d.codigoPais === pais && d.mercado)?.mercado;
  const xray = m?.competidores.find((c) => c.asin === asin)?.precio;
  if (xray) return xray;
  const fuera = [...e.amazon.values()].find((v) => v.ficha.asin === asin && v.ficha.precio)?.ficha;
  if (fuera?.precio) return enMoneda(fuera.precio, fuera.moneda);
  const tuyo = e.estudio.supuestos?.precios?.[pais];
  if (tuyo) return enMoneda(tuyo, "EUR");
  const precios = (m?.competidores ?? []).map((c) => c.precio).filter((p) => p > 0).sort((a, b) => a - b);
  return precios.length ? precios[Math.floor(precios.length / 2)] : null;
}

/**
 * Reads one competitor ASIN in one country from Amazon: catalog (name, package, ranks), offers (price, sellers,
 * featured offer) and the fee estimate at its price. A missing ASIN is kept with its error so the table says so.
 */
export async function traerCompetidorAmazon(id: string, asin: unknown, pais: unknown): Promise<FichaAmazon> {
  if (!esAsin(asin)) throw new Error("ASIN no válido");
  if (!esCodigoPais(pais)) throw new Error("País no válido");
  if (!conAmazon(pais)) throw new Error(SIN_AMAZON_USA);
  const e = await entrada(id);
  const mk = mkDe(pais);
  const moneda = marketplaceConocido(mk)?.moneda === "GBP" ? "GBP" : "EUR";
  const ahora = new Date().toISOString();
  const previo = e.amazon.get(`${pais}|${asin}`);
  const base: FichaAmazon = { asin, codigoPais: pais, moneda, titulo: null, marca: null, paquete: null, rankings: [], precio: null, ofertas: null, destacadaFba: null, comision: null, tarifaFba: null, precioTarifas: null, tarifasEn: null, actualizadoEn: ahora };

  const catalogo = (await fichasCompetidores([asin], mk)).get(asin);
  if (!catalogo) {
    const ficha: FichaAmazon = { ...base, error: `No se vende en ${nombrePais(pais)}` };
    await guardarAmazon(e, { ficha, puntos: previo?.puntos ?? [] });
    return ficha;
  }
  const errores: string[] = [];
  const ofertas = await ofertasCompetidor(asin, mk).catch((x) => (errores.push(`Amazon no dio el precio ni los vendedores (${mensajeError(x)})`), null));
  // Fees at its current price; without offers there, at an approximate one.
  const precioTarifas = ofertas?.precio ?? precioParaTarifas(e, pais, asin, moneda);
  let fallo = "";
  const tarifas = precioTarifas ? await tarifasCompetidor(asin, mk, precioTarifas, moneda).catch((x) => ((fallo = mensajeError(x)), null)) : null;
  // Amazon's fee service fails now and then: the fees it gave before stay, and the daily follow-up asks again.
  const antes = previo?.ficha.tarifaFba != null ? previo.ficha : null;
  if (fallo && !antes)
    errores.push(/InternalError/.test(fallo) ? "Amazon no dio las tarifas ahora (su servicio falla a ratos): vuelve a pulsar el botón o espera a mañana, la app lo reintenta sola" : `Amazon no dio las tarifas: ${fallo}`);
  const ficha: FichaAmazon = {
    ...base,
    ...catalogo,
    precio: ofertas?.precio ?? null,
    ofertas: ofertas?.ofertas ?? null,
    destacadaFba: ofertas?.destacadaFba ?? null,
    comision: tarifas?.comision ?? antes?.comision ?? null,
    tarifaFba: tarifas?.tarifaFba ?? antes?.tarifaFba ?? null,
    precioTarifas: tarifas ? precioTarifas : (antes?.precioTarifas ?? null),
    tarifasEn: tarifas ? ahora : (antes?.tarifasEn ?? null),
    ...(errores.length && { error: errores.join(" · ") }),
  };
  const punto: PuntoSeguimiento = { dia: diaMadrid(new Date()), precio: ficha.precio, ofertas: ficha.ofertas, rank: ficha.rankings[0]?.rank ?? null };
  await guardarAmazon(e, { ficha, puntos: conPunto(previo?.puntos ?? [], punto) });
  return ficha;
}

/** Adds or removes an ASIN of the follow-up by hand (removing it also drops its stored data). */
export async function asinManual(id: string, asin: unknown, accion: "agregar" | "quitar"): Promise<void> {
  const limpio = typeof asin === "string" ? asin.trim().toUpperCase() : "";
  if (!esAsin(limpio)) throw new Error("Un ASIN tiene 10 letras o números (por ejemplo B0DS9VCV6L)");
  const e = await entrada(id);
  const actuales = e.estudio.asinsManuales ?? [];
  if (accion === "agregar") {
    if (actuales.includes(limpio)) return;
    e.estudio = { ...e.estudio, asinsManuales: [...actuales, limpio] };
  } else {
    e.estudio = { ...e.estudio, asinsManuales: actuales.filter((a) => a !== limpio) };
    // Its data goes too, unless an Xray still lists it.
    const siguen = new Set(paresAmazon(ensamblar(e).estudio.mercados, e.estudio.asinsManuales ?? []).map((x) => `${x.codigoPais}|${x.asin}`));
    for (const [clave, v] of [...e.amazon]) {
      if (v.ficha.asin !== limpio || siguen.has(clave)) continue;
      await col().doc(id).collection("amazon").doc(idAmazon(v.ficha.codigoPais, v.ficha.asin)).delete();
      contarEscrituras(1);
      e.amazon.delete(clave);
    }
  }
  await guardarEstudio(e.estudio);
}

// ---------- Leaders' listings from Amazon's catalog («Cargar datos») ----------

/** Listings loaded per country: the leaders by revenue of the ASIN (not of its family), one per variation family. */
const LISTINGS_POR_PAIS = 5;
/** ASINs asked to find them: enough to skip the variations of the same family. */
const CANDIDATOS = 15;
const IDIOMA: Record<PaisAmazon, string> = { ES: "es", DE: "de", FR: "fr", IT: "it", GB: "en" };

/**
 * The leaders' listings of one country from Amazon's catalog: title, bullets, description, photos, features and
 * ranks, in that country's language. From the latest Xray, the ASINs that earn most, skipping the variations of a
 * family already taken. Replaces what the catalog gave before for that country (pages read from a «ficha» JSON stay).
 */
export async function cargarListingsAmazon(id: string, pais: unknown): Promise<ListingAmazon[]> {
  if (!esCodigoPais(pais)) throw new Error("País no válido");
  if (!conAmazon(pais)) throw new Error(SIN_AMAZON_USA);
  const e = await entrada(id);
  const m = ensamblar(e).estudio.mercados.find((x) => x.codigoPais === pais);
  if (!m) throw new Error(`Falta el Xray de ${nombrePais(pais)}`);
  const orden = [...m.competidores].filter((c) => c.asin && esAsin(c.asin)).sort((a, b) => b.facturacion - a.facturacion);
  const candidatos = [...new Set(orden.map((c) => c.asin!))].slice(0, CANDIDATOS);
  if (!candidatos.length) throw new Error(`El Xray de ${nombrePais(pais)} no trae ASIN`);
  const mk = mkDe(pais);
  const items = new Map((await fichasConFamilia(candidatos, mk)).map((it) => [it.asin, it]));
  const relaciones = (it: ItemCatalogoConFamilia) => it.relationships?.find((r) => r.marketplaceId === mk)?.relationships ?? it.relationships?.[0]?.relationships ?? [];
  const padreDe = (it: ItemCatalogoConFamilia) => relaciones(it).find((r) => r.parentAsins?.length)?.parentAsins?.[0] ?? null;

  // One per family, in revenue order.
  const elegidos: ItemCatalogoConFamilia[] = [];
  const familiasVistas = new Set<string>();
  for (const asin of candidatos) {
    const it = items.get(asin);
    if (!it) continue;
    const familia = padreDe(it) ?? asin;
    if (familiasVistas.has(familia)) continue;
    familiasVistas.add(familia);
    elegidos.push(it);
    if (elegidos.length === LISTINGS_POR_PAIS) break;
  }
  if (!elegidos.length) throw new Error(`Amazon no dio ninguno de los líderes de ${nombrePais(pais)}`);

  // The siblings of each family, from its parent.
  const padres = [...new Set(elegidos.map(padreDe).filter((x): x is string => !!x))];
  const hijos = new Map((await fichasConFamilia(padres, mk)).map((p) => [p.asin, relaciones(p).flatMap((r) => r.childAsins ?? [])]));

  const idioma = IDIOMA[pais];
  type Valor = { value?: unknown; language_tag?: string };
  const valores = (it: ItemCatalogoConFamilia, clave: string) => {
    const todos = (it.attributes?.[clave] ?? []) as Valor[];
    const suyos = todos.filter((v) => !v.language_tag || v.language_tag.startsWith(idioma));
    return (suyos.length ? suyos : todos).map((v) => (typeof v.value === "string" ? v.value.trim() : "")).filter(Boolean);
  };
  const leidoEn = new Date().toLocaleDateString("es-ES", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/Madrid" });
  const listings = elegidos.map((it): ListingAmazon => {
    const c = orden.find((x) => x.asin === it.asin)!;
    const s = it.summaries?.find((x) => x.marketplaceId === mk) ?? it.summaries?.[0];
    // One photo per slot (MAIN, PT01…), the biggest of each, the main one first.
    const fotos = new Map<string, string>();
    const imagenes = it.images?.find((g) => g.marketplaceId === mk)?.images ?? it.images?.[0]?.images ?? [];
    for (const f of [...imagenes].sort((a, b) => b.width - a.width)) if (!fotos.has(f.variant)) fotos.set(f.variant, f.link);
    const rangos = it.salesRanks?.find((r) => r.marketplaceId === mk) ?? it.salesRanks?.[0];
    const peso = it.dimensions?.find((d) => d.marketplaceId === mk)?.item?.weight ?? it.dimensions?.[0]?.item?.weight;
    const padre = padreDe(it);
    const moneda = m.moneda === "GBP" ? "£" : "€";
    return {
      asin: it.asin,
      codigoPais: pais,
      parent: padre,
      familia: padre ? [...new Set([...(hijos.get(padre) ?? []), it.asin])] : [],
      url: `https://www.amazon.${pais === "GB" ? "co.uk" : pais.toLowerCase()}/dp/${it.asin}`,
      titulo: valores(it, "item_name")[0] ?? s?.itemName ?? c.titulo,
      marca: s?.brand ?? c.marca,
      precio: null,
      precioXray: c.precio ? `${c.precio.toLocaleString("es-ES", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${moneda}` : null,
      valoracion: c.valoracion ? `${c.valoracion.toLocaleString("es-ES")} de 5 estrellas` : null,
      resenas: c.resenas ? String(c.resenas) : null,
      vinetas: valores(it, "bullet_point"),
      caracteristicas: [
        ...(s?.color ? [`Color: ${s.color}`] : []),
        ...(s?.size ? [`Tamaño: ${s.size}`] : []),
        ...valores(it, "material").slice(0, 1).map((v) => `Material: ${v}`),
        ...(s?.modelNumber ? [`Modelo: ${s.modelNumber}`] : []),
      ],
      detalles: [
        ...(rangos?.displayGroupRanks ?? []).map((r) => `Nº ${r.rank.toLocaleString("es-ES")} en ${r.title}`),
        ...(rangos?.classificationRanks ?? []).map((r) => `Nº ${r.rank.toLocaleString("es-ES")} en ${r.title}`),
        ...(peso?.value ? [`Peso: ${peso.value.toLocaleString("es-ES", { maximumFractionDigits: 2 })} ${peso.unit ?? ""}`.trim()] : []),
        ...(padre ? [`Variantes (mismo parent ${padre}): ${(hijos.get(padre) ?? []).slice(0, 10).join(", ") || "—"}`] : []),
      ],
      descripcion: valores(it, "product_description")[0] ?? null,
      video: false,
      fotos: [...fotos.entries()].sort(([a], [b]) => (a === "MAIN" ? -1 : b === "MAIN" ? 1 : a.localeCompare(b))).map(([, url]) => url).slice(0, 12),
      aplusTexto: null,
      aplusFotos: [],
      historiaMarca: null,
      leidoEn,
      fuente: "catalogo",
    };
  });

  // The country's earlier catalog listings go: the leaders may have changed.
  const refs = col().doc(id).collection("listings");
  for (const [clave, l] of [...e.listings]) {
    if (l.codigoPais !== pais) continue;
    await refs.doc(idAmazon(l.codigoPais, l.asin)).delete();
    e.listings.delete(clave);
  }
  for (const l of listings) {
    await refs.doc(idAmazon(l.codigoPais, l.asin)).set(JSON.parse(JSON.stringify(l)));
    e.listings.set(`${l.codigoPais}|${l.asin}`, l);
  }
  contarEscrituras(listings.length * 2);
  return listings;
}

// ---------- Daily follow-up ----------

const gs = globalThis as unknown as { __seguimientoH10?: { dia: string | null; enCurso: boolean } };
const refSeguimiento = () => adminDb().collection("config").doc("seguimientoH10");
/** Fees are asked again when older than this. */
const TARIFAS_VALIDAS_MS = 7 * 24 * 3600_000;

/**
 * Once a day (called from the hourly sync, runs in the background): price, sellers and sales rank of every
 * competitor already fetched, two calls per country and study (20 ASINs each); the fees again once a week.
 */
export function lanzarSeguimientoH10(): void {
  const estado = (gs.__seguimientoH10 ??= { dia: null, enCurso: false });
  const hoy = diaMadrid(new Date());
  if (estado.enCurso || estado.dia === hoy) return;
  estado.enCurso = true;
  void (async () => {
    try {
      if (estado.dia === null) {
        estado.dia = ((await refSeguimiento().get()).get("dia") as string | undefined) ?? "";
        contarLecturas(1);
        if (estado.dia === hoy) return;
      }
      for (const e of (await cargar()).values()) {
        const porPais = new Map<CodigoPais, SeguimientoAmazon[]>();
        for (const v of e.amazon.values()) if (!v.ficha.error?.startsWith("No se vende") && v.puntos.at(-1)?.dia !== hoy) porPais.set(v.ficha.codigoPais, [...(porPais.get(v.ficha.codigoPais) ?? []), v]);
        for (const [pais, lista] of porPais) {
          if (!conAmazon(pais)) continue;
          const mk = mkDe(pais);
          for (let i = 0; i < lista.length; i += 20) {
            const tanda = lista.slice(i, i + 20);
            const asins = tanda.map((v) => v.ficha.asin);
            const [fichas, precios] = await Promise.all([fichasCompetidores(asins, mk).catch(() => new Map()), preciosCompetidores(asins, mk).catch(() => new Map())]);
            for (const v of tanda) {
              const f = fichas.get(v.ficha.asin);
              const pr = precios.get(v.ficha.asin);
              // Amazon gave nothing of it today: no point (yesterday's figures aren't today's), tomorrow it asks again.
              if (!f && !pr) continue;
              const ficha: FichaAmazon = { ...v.ficha, ...(f && { rankings: f.rankings }), ...(pr && { precio: pr.precio, ofertas: pr.ofertas }), actualizadoEn: new Date().toISOString() };
              // Without offers, at the price they were asked at last time.
              const precioTarifas = ficha.precio ?? ficha.precioTarifas;
              if (precioTarifas && (!ficha.tarifasEn || Date.now() - new Date(ficha.tarifasEn).getTime() > TARIFAS_VALIDAS_MS)) {
                const t = await tarifasCompetidor(ficha.asin, mk, precioTarifas, ficha.moneda).catch(() => null);
                if (t) Object.assign(ficha, { comision: t.comision, tarifaFba: t.tarifaFba, precioTarifas, tarifasEn: new Date().toISOString() });
              }
              // A day that read it all clears the warning of an earlier failed read.
              if (pr && ficha.tarifaFba !== null) delete ficha.error;
              const punto: PuntoSeguimiento = { dia: hoy, precio: pr ? ficha.precio : null, ofertas: pr ? ficha.ofertas : null, rank: f ? (ficha.rankings[0]?.rank ?? null) : null };
              await guardarAmazon(e, { ficha, puntos: conPunto(v.puntos, punto) });
            }
          }
        }
      }
      estado.dia = hoy;
      await refSeguimiento().set({ dia: hoy, hecho: new Date().toISOString() });
      contarEscrituras(1);
    } catch (e) {
      console.error("[seguimientoH10]", e);
    } finally {
      estado.enCurso = false;
    }
  })();
}
