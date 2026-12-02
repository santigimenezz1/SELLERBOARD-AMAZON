import "server-only";

import { randomUUID } from "node:crypto";
import { zipSync } from "fflate";
import { adminDb } from "@/lib/firebase/admin";
import type { ArticuloEnvio } from "@/lib/amazon/apis";
import { bucket } from "./documentos";
import { obtenerEnvios } from "./envios";
import { listingsPropios } from "./listings";
import { conEuros, costesPorEnvio, obtenerCostesEnvios } from "./costesEnvios";
import { contarEscrituras, contarLecturas } from "./consumo";

/*
 * «Importaciones»: every shipment from abroad (China) to Amazon's warehouses, by quarter, with the papers the
 * accountant asks for (supplier's invoice, customs broker's invoice, payment receipt, AGL invoice…).
 *
 * - Built from the FBA inbound shipments (`config/enviosFBA`) whose origin isn't Spain; kept here for good, even once
 *   the shipments list drops them (it only keeps a year).
 * - One doc, `config/importaciones`, kept in memory (one read per server start, one write per change).
 * - Files in Firebase Storage under `importaciones/{shipment id}/{document id}-{file name}`, private.
 */

export const TIPOS_DOCUMENTO = ["proveedor", "aduanas", "pago", "agl", "otro"] as const;
export type TipoDocumento = (typeof TIPOS_DOCUMENTO)[number];
export const esTipoDocumento = (v: unknown): v is TipoDocumento => TIPOS_DOCUMENTO.includes(v as TipoDocumento);
/** The papers every import should have (the «otro» ones are optional). */
export const OBLIGATORIOS: TipoDocumento[] = ["proveedor", "aduanas", "pago", "agl"];
export const NOMBRES_DOCUMENTO: Record<TipoDocumento, string> = {
  proveedor: "Factura del proveedor",
  aduanas: "Factura del agente de aduanas / DUA",
  pago: "Recibo del pago",
  agl: "Factura de AGL",
  otro: "Otros",
};

export type DocumentoImportacion = { id: string; tipo: TipoDocumento; nombre: string; archivo: string; contentType: string; tamano: number; subidoEn: string };

export type Importacion = {
  /** Amazon's shipment id (FBA15…). */
  id: string;
  /** When the shipment was created ("2026-03-02T15:15:00", Madrid time); null for renamed shipments. */
  creado: string | null;
  centro: string;
  region: "eu" | "uk";
  paisOrigen: string;
  estado: string;
  articulos: ArticuloEnvio[];
  documentos: DocumentoImportacion[];
};

/** What the page shows: the import plus product names, destination and AGL cost. */
export type ImportacionVista = Importacion & {
  trimestre: string;
  destino: { pais: string; codigoPais: string };
  productos: { sku: string; titulo: string | null; enviado: number; recibido: number }[];
  costeAgl: { total: number; moneda: string; euros: number | null } | null;
};

export const TAMANO_MAXIMO_DOCUMENTO = 20 * 1024 * 1024;

const g = globalThis as unknown as { __importaciones?: Importacion[] };
const ref = () => adminDb().collection("config").doc("importaciones");
const ruta = (imp: Pick<Importacion, "id">, d: Pick<DocumentoImportacion, "id" | "archivo">) => `importaciones/${imp.id}/${d.id}-${d.archivo}`;
const nombreArchivo = (n: string) => n.normalize("NFKD").replace(/[^\w.\- ]+/g, "").replace(/\s+/g, "_").slice(-120) || "documento";

async function cargar(): Promise<Importacion[]> {
  if (g.__importaciones) return g.__importaciones;
  const snap = await ref().get();
  contarLecturas(1);
  g.__importaciones = (snap.get("lista") as Importacion[] | undefined) ?? [];
  return g.__importaciones;
}

async function guardar(lista: Importacion[]) {
  await ref().set({ lista, actualizadoEn: new Date().toISOString() });
  contarEscrituras(1);
  g.__importaciones = lista;
}

/** Brings in new imports from the FBA shipments and updates the status/units of known ones (writes only on change). */
async function alDia(): Promise<Importacion[]> {
  const actual = await cargar();
  const porId = new Map(actual.map((i) => [i.id, i]));
  for (const e of (await obtenerEnvios()).envios) {
    if (!e.paisOrigen || e.paisOrigen === "ES" || e.estado === "CANCELLED" || e.estado === "DELETED") continue;
    const previa = porId.get(e.id);
    porId.set(e.id, { id: e.id, creado: e.creado, centro: e.centro, region: e.region, paisOrigen: e.paisOrigen, estado: e.estado, articulos: e.articulos, documentos: previa?.documentos ?? [] });
  }
  const lista = [...porId.values()].sort((a, b) => (b.creado ?? "").localeCompare(a.creado ?? "") || b.id.localeCompare(a.id));
  if (JSON.stringify(lista) !== JSON.stringify(actual)) await guardar(lista);
  return lista;
}

/** "2026-T1" from "2026-03-02T…" ("Sin fecha" when unknown). */
export const trimestreDe = (creado: string | null) => (creado ? `${creado.slice(0, 4)}-T${Math.ceil(Number(creado.slice(5, 7)) / 3)}` : "Sin fecha");

// Fulfilment centre → country, by its airport-like prefix.
const CENTROS: [RegExp, string, string][] = [
  [/^(DTM|HAJ|LEJ|MUC|FRA|STR|DUS|CGN|BER|EDE|PAD|XDE|DTM|WRO|ERF|KSF|FMO|BRE|HAM|SCN|ZWE|NUE|ILE|EUS|CSW|HHN|DUI|XFE|XLX|XSC)/, "Alemania", "DE"],
  [/^(ZAZ|MAD|BCN|SVQ|VLC|XES|XMA|PESA|BIO|AGP|RMU)/, "España", "ES"],
  [/^(ORY|MRS|LYS|LIL|CDG|BVA|ETZ|SXB|XFR|XOR|XVF|TLS|NTE)/, "Francia", "FR"],
  [/^(MXP|FCO|BLQ|TRN|XIT|PSR|LIN|BGY|VCE)/, "Italia", "IT"],
  [/^(POZ|KTW|SZZ|LCJ|XWR|WAW|GDN)/, "Polonia", "PL"],
  [/^(PRG|BRQ|XCZ)/, "Chequia", "CZ"],
  [/^(EIN|RTM|AMS|XNL)/, "Países Bajos", "NL"],
];

function destinoDe(imp: Importacion): { pais: string; codigoPais: string } {
  if (imp.region === "uk") return { pais: "Reino Unido", codigoPais: "GB" };
  const c = CENTROS.find(([re]) => re.test(imp.centro));
  return c ? { pais: c[1], codigoPais: c[2] } : { pais: imp.centro || "Europa", codigoPais: "" };
}

/** Every import, newest first, ready to show. */
export async function listarImportaciones(): Promise<ImportacionVista[]> {
  const lista = await alDia();
  // Product names: the listing title, Spain's first.
  const titulos = new Map<string, string>();
  for (const l of [...(await listingsPropios())].sort((a, b) => Number(b.marketplaceId === "A1RKKUPIHCS9HS") - Number(a.marketplaceId === "A1RKKUPIHCS9HS")))
    if (l.titulo && !titulos.has(l.sku)) titulos.set(l.sku, l.titulo);
  const costes = await conEuros(costesPorEnvio(await obtenerCostesEnvios()), Object.fromEntries(lista.map((i) => [i.id, i.creado])));
  return lista.map((i) => ({
    ...i,
    trimestre: trimestreDe(i.creado),
    destino: destinoDe(i),
    productos: i.articulos.map((a) => ({ sku: a.sku, titulo: titulos.get(a.sku) ?? null, enviado: a.enviado, recibido: a.recibido })),
    costeAgl: costes[i.id] ? { total: costes[i.id].total, moneda: costes[i.id].moneda, euros: costes[i.id].euros } : null,
  }));
}

/** Adds a file (image or PDF) of the given type to an import. */
export async function subirDocumentoImportacion(idImportacion: string, archivo: File, tipo: unknown): Promise<DocumentoImportacion> {
  if (!esTipoDocumento(tipo)) throw new Error("Tipo de documento no válido");
  if (archivo.size === 0) throw new Error("El archivo está vacío");
  if (archivo.size > TAMANO_MAXIMO_DOCUMENTO) throw new Error("El archivo pasa de 20 MB");
  const contentType = archivo.type || "application/octet-stream";
  if (!contentType.startsWith("image/") && contentType !== "application/pdf") throw new Error("Solo imágenes o PDF");
  const lista = await cargar();
  const imp = lista.find((i) => i.id === idImportacion);
  if (!imp) throw new Error("Importación no encontrada");
  const doc: DocumentoImportacion = {
    id: randomUUID().slice(0, 8),
    tipo,
    nombre: archivo.name.slice(0, 160) || "documento",
    archivo: nombreArchivo(archivo.name),
    contentType,
    tamano: archivo.size,
    subidoEn: new Date().toISOString(),
  };
  try {
    await bucket().file(ruta(imp, doc)).save(Buffer.from(await archivo.arrayBuffer()), { contentType, resumable: false });
  } catch (e) {
    if (e instanceof Error && /bucket does not exist/i.test(e.message)) throw new Error("Falta activar Storage en la consola de Firebase (Storage → Comenzar)");
    throw e;
  }
  // Re-read the list after the upload: another document may have been added meanwhile.
  await guardar((await cargar()).map((i) => (i.id === imp.id ? { ...i, documentos: [...i.documentos, doc] } : i)));
  return doc;
}

function buscar(lista: Importacion[], idImportacion: string, idDocumento: string) {
  const imp = lista.find((i) => i.id === idImportacion);
  const doc = imp?.documentos.find((d) => d.id === idDocumento);
  if (!imp || !doc) throw new Error("Documento no encontrado");
  return { imp, doc };
}

/** Changes a document's type. */
export async function cambiarTipoDocumento(idImportacion: string, idDocumento: string, tipo: unknown): Promise<void> {
  if (!esTipoDocumento(tipo)) throw new Error("Tipo de documento no válido");
  const lista = await cargar();
  buscar(lista, idImportacion, idDocumento);
  await guardar(lista.map((i) => (i.id === idImportacion ? { ...i, documentos: i.documentos.map((d) => (d.id === idDocumento ? { ...d, tipo } : d)) } : i)));
}

export async function borrarDocumentoImportacion(idImportacion: string, idDocumento: string): Promise<void> {
  const lista = await cargar();
  const { imp, doc } = buscar(lista, idImportacion, idDocumento);
  await bucket().file(ruta(imp, doc)).delete({ ignoreNotFound: true });
  await guardar(lista.map((i) => (i.id === idImportacion ? { ...i, documentos: i.documentos.filter((d) => d.id !== idDocumento) } : i)));
}

/** A short-lived signed link to view the file. */
export async function enlaceDocumentoImportacion(idImportacion: string, idDocumento: string): Promise<string> {
  const { imp, doc } = buscar(await cargar(), idImportacion, idDocumento);
  const [url] = await bucket()
    .file(ruta(imp, doc))
    .getSignedUrl({ action: "read", expires: Date.now() + 10 * 60_000, responseDisposition: `inline; filename="${doc.archivo}"`, responseType: doc.contentType });
  return url;
}

const limpio = (s: string) => s.normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^\w\-. ]+/g, "").replace(/\s+/g, " ").trim().slice(0, 60);
const celda = (s: string) => (/[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
const decimal = (v: number | null | undefined) => (v == null ? "" : v.toFixed(2).replace(".", ","));

/**
 * The quarter's ZIP for the accountant: one folder per import («2026-03-02 FBA15… Alemania») with its documents named
 * by type, plus «resumen.csv» (opens in Excel) listing the imports, their products and the missing papers.
 */
export async function zipTrimestre(trimestre: string): Promise<{ zip: Uint8Array; cuantas: number }> {
  const lista = (await listarImportaciones()).filter((i) => i.trimestre === trimestre).reverse();
  const archivos: Record<string, [Uint8Array, { level: 0 }]> = {};
  const filas = ["Fecha;Envío;Destino;Productos;Unidades enviadas;Unidades recibidas;Coste AGL;Moneda;Coste AGL (EUR);Documentos;Faltan"];
  for (const imp of lista) {
    const carpeta = limpio(`${imp.creado?.slice(0, 10) ?? "sin fecha"} ${imp.id} ${imp.destino.pais}`);
    for (const d of imp.documentos) {
      const [datos] = await bucket().file(ruta(imp, d)).download();
      const ext = d.archivo.match(/\.[a-z0-9]+$/i)?.[0].toLowerCase() ?? "";
      const base = `${carpeta}/${limpio(NOMBRES_DOCUMENTO[d.tipo].replace("/", "o"))} - ${limpio(d.nombre.replace(/\.[^.]+$/, ""))}`;
      let nombre = `${base}${ext}`;
      for (let n = 2; archivos[nombre]; n++) nombre = `${base} (${n})${ext}`;
      archivos[nombre] = [new Uint8Array(datos), { level: 0 }];
    }
    const faltan = OBLIGATORIOS.filter((t) => !imp.documentos.some((d) => d.tipo === t)).map((t) => NOMBRES_DOCUMENTO[t]);
    filas.push(
      [
        imp.creado?.slice(0, 10) ?? "",
        imp.id,
        imp.destino.pais,
        imp.productos.map((p) => `${p.sku}${p.titulo ? ` (${p.titulo.slice(0, 60)})` : ""}`).join(" + "),
        String(imp.productos.reduce((t, p) => t + p.enviado, 0)),
        String(imp.productos.reduce((t, p) => t + p.recibido, 0)),
        decimal(imp.costeAgl?.total),
        imp.costeAgl?.moneda ?? "",
        decimal(imp.costeAgl?.euros),
        String(imp.documentos.length),
        faltan.join(", "),
      ]
        .map(celda)
        .join(";"),
    );
  }
  // BOM so Excel opens the accents right.
  archivos["resumen.csv"] = [new TextEncoder().encode(`﻿${filas.join("\r\n")}\r\n`), { level: 0 }];
  return { zip: zipSync(archivos), cuantas: lista.length };
}
