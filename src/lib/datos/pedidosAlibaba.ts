import "server-only";

import { randomUUID } from "node:crypto";
import { adminDb } from "@/lib/firebase/admin";
import { bucket } from "./documentos";
import { contarEscrituras, contarLecturas } from "./consumo";

/*
 * «Pedidos Alibaba»: production orders placed with suppliers. An order (one product, one photo, its units) can be made
 * of several parts: separate orders, or the same product from different suppliers. Each part has its dollar total
 * (with the Alibaba screenshot), the deposit paid in euros (usually 30 %, with its receipt) and the rest (usually 70 %,
 * estimated until paid, with its receipt).
 *
 * - One doc, `config/pedidosAlibaba`, kept in memory (one read per server start, one write per change).
 * - Files in Firebase Storage under `pedidosAlibaba/{order id}/{file id}-{file name}`, private.
 * - Orders saved before parts existed carry the part's fields on the order itself: read as a single part.
 */

/** The order's own file. */
export const CAMPO_IMAGEN = "imagen";
/** Each part's files. */
export const CAMPOS_PARTE = ["documentoPedido", "comprobante", "comprobanteRestante"] as const;
export type CampoParte = (typeof CAMPOS_PARTE)[number];
export type CampoArchivo = typeof CAMPO_IMAGEN | CampoParte;
const esCampoParte = (v: unknown): v is CampoParte => CAMPOS_PARTE.includes(v as CampoParte);

export type ArchivoPedido = { id: string; nombre: string; archivo: string; contentType: string; tamano: number; subidoEn: string };

export type ParteAlibaba = {
  id: string;
  proveedor: string;
  /** Total in dollars. */
  total: number | null;
  /** Deposit paid to start production, in euros (usually 30 %). */
  deposito: number | null;
  /** What is left to pay, in euros (usually 70 %, when the goods are finished); null = not known yet. */
  restante: number | null;
  /** true once the rest has been paid (then `restante` is the real amount). */
  restantePagado: boolean;
  /** The order on Alibaba with its total (a screenshot or PDF). */
  documentoPedido: ArchivoPedido | null;
  /** Receipt of the deposit. */
  comprobante: ArchivoPedido | null;
  /** Receipt of the rest. */
  comprobanteRestante: ArchivoPedido | null;
};

export type PedidoAlibaba = {
  id: string;
  /** What is ordered: «Alfombra», «Calcetines azules»… */
  nombre: string;
  /** Order date, "2026-12-18". */
  fecha: string;
  /** Units ordered, all parts together. */
  unidades: number | null;
  notas: string;
  imagen: ArchivoPedido | null;
  partes: ParteAlibaba[];
  creadoEn: string;
};

export const TAMANO_MAXIMO_ARCHIVO = 20 * 1024 * 1024;

const g = globalThis as unknown as { __pedidosAlibaba?: PedidoAlibaba[] };
const ref = () => adminDb().collection("config").doc("pedidosAlibaba");
const ruta = (p: Pick<PedidoAlibaba, "id">, a: Pick<ArchivoPedido, "id" | "archivo">) => `pedidosAlibaba/${p.id}/${a.id}-${a.archivo}`;
const nombreArchivo = (n: string) => n.normalize("NFKD").replace(/[^\w.\- ]+/g, "").replace(/\s+/g, "_").slice(-120) || "archivo";
const nuevoId = () => randomUUID().slice(0, 8);

/** An order as stored, possibly from before parts existed (the part's fields on the order). */
type Guardado = Partial<PedidoAlibaba> & Partial<Omit<ParteAlibaba, "id">> & { id: string };

function normalizar(x: Guardado): PedidoAlibaba {
  const partes: ParteAlibaba[] = Array.isArray(x.partes)
    ? x.partes
    : [
        {
          id: "1",
          proveedor: x.proveedor ?? "",
          total: x.total ?? null,
          deposito: x.deposito ?? null,
          restante: x.restante ?? null,
          restantePagado: x.restantePagado ?? false,
          documentoPedido: x.documentoPedido ?? null,
          comprobante: x.comprobante ?? null,
          comprobanteRestante: x.comprobanteRestante ?? null,
        },
      ];
  return {
    id: x.id,
    nombre: x.nombre ?? "",
    fecha: x.fecha ?? "",
    unidades: x.unidades ?? null,
    notas: x.notas ?? "",
    imagen: x.imagen ?? null,
    partes,
    creadoEn: x.creadoEn ?? "",
  };
}

async function cargar(): Promise<PedidoAlibaba[]> {
  // A list kept in memory from before parts existed (a hot reload) is converted too.
  if (g.__pedidosAlibaba) {
    if (g.__pedidosAlibaba.some((x) => !Array.isArray(x.partes))) g.__pedidosAlibaba = (g.__pedidosAlibaba as Guardado[]).map(normalizar);
    return g.__pedidosAlibaba;
  }
  const snap = await ref().get();
  contarLecturas(1);
  g.__pedidosAlibaba = ((snap.get("lista") as Guardado[] | undefined) ?? []).map(normalizar);
  return g.__pedidosAlibaba;
}

async function guardar(lista: PedidoAlibaba[]) {
  await ref().set({ lista, actualizadoEn: new Date().toISOString() });
  contarEscrituras(1);
  g.__pedidosAlibaba = lista;
}

/** Newest order first. */
export async function listarPedidosAlibaba(): Promise<PedidoAlibaba[]> {
  return [...(await cargar())].sort((a, b) => b.fecha.localeCompare(a.fecha) || b.creadoEn.localeCompare(a.creadoEn));
}

const texto = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
function importe(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number(String(v).replace(",", "."));
  if (!Number.isFinite(n) || n < 0) throw new Error("Importe no válido");
  return Math.round(n * 100) / 100;
}
function enteras(v: unknown): number | null {
  const n = importe(v);
  if (n !== null && !Number.isInteger(n)) throw new Error("Unidades no válidas");
  return n;
}

/** The order's own fields, checked. Missing ones keep `previo`'s value. */
function camposPedido(body: Record<string, unknown>, previo?: PedidoAlibaba) {
  const nombre = "nombre" in body ? texto(body.nombre, 120) : (previo?.nombre ?? "");
  if (!nombre) throw new Error("Pon un nombre al pedido");
  const fecha = "fecha" in body ? texto(body.fecha, 10) : (previo?.fecha ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) throw new Error("Fecha no válida");
  return {
    nombre,
    fecha,
    unidades: "unidades" in body ? enteras(body.unidades) : (previo?.unidades ?? null),
    notas: "notas" in body ? texto(body.notas, 2000) : (previo?.notas ?? ""),
  };
}

/** A part's fields, checked. Missing ones keep `previo`'s value. */
function camposParte(body: Record<string, unknown>, previo?: ParteAlibaba) {
  return {
    proveedor: "proveedor" in body ? texto(body.proveedor, 120) : (previo?.proveedor ?? ""),
    total: "total" in body ? importe(body.total) : (previo?.total ?? null),
    deposito: "deposito" in body ? importe(body.deposito) : (previo?.deposito ?? null),
    restante: "restante" in body ? importe(body.restante) : (previo?.restante ?? null),
    restantePagado: "restantePagado" in body ? body.restantePagado === true : (previo?.restantePagado ?? false),
  };
}

const parteVacia = (body: Record<string, unknown>): ParteAlibaba => ({
  id: nuevoId(),
  ...camposParte(body),
  documentoPedido: null,
  comprobante: null,
  comprobanteRestante: null,
});

/** Most parts an order can have. */
const MAXIMO_PARTES = 10;

/** New order with its parts: `partes` [{ proveedor, total, deposito, restante }…], or a single part in the body itself. */
export async function crearPedidoAlibaba(body: Record<string, unknown>): Promise<PedidoAlibaba> {
  const lista = Array.isArray(body.partes) ? (body.partes as unknown[]).filter((x): x is Record<string, unknown> => !!x && typeof x === "object") : [];
  if (lista.length > MAXIMO_PARTES) throw new Error(`Como mucho ${MAXIMO_PARTES} partes`);
  const partes = lista.length ? lista.map(parteVacia) : [parteVacia(body)];
  const pedido: PedidoAlibaba = { id: nuevoId(), ...camposPedido(body), imagen: null, partes, creadoEn: new Date().toISOString() };
  await guardar([...(await cargar()), pedido]);
  return pedido;
}

function buscar(lista: PedidoAlibaba[], id: string) {
  const p = lista.find((x) => x.id === id);
  if (!p) throw new Error("Pedido no encontrado");
  return p;
}
function buscarParte(p: PedidoAlibaba, parteId: string) {
  const parte = p.partes.find((x) => x.id === parteId);
  if (!parte) throw new Error("Parte no encontrada");
  return parte;
}

/** Changes `id` with `cambio` and saves, re-reading the list first. */
async function cambiar(id: string, cambio: (p: PedidoAlibaba) => PedidoAlibaba): Promise<PedidoAlibaba> {
  const lista = await cargar();
  const nuevo = cambio(buscar(lista, id));
  await guardar(lista.map((p) => (p.id === id ? nuevo : p)));
  return nuevo;
}

export async function editarPedidoAlibaba(id: string, body: Record<string, unknown>): Promise<PedidoAlibaba> {
  return cambiar(id, (p) => ({ ...p, ...camposPedido(body, p) }));
}

/** Adds another part: another separate order, or another supplier. */
export async function anadirParte(id: string, body: Record<string, unknown>): Promise<PedidoAlibaba> {
  return cambiar(id, (p) => {
    if (p.partes.length >= MAXIMO_PARTES) throw new Error(`Como mucho ${MAXIMO_PARTES} partes`);
    return { ...p, partes: [...p.partes, parteVacia(body)] };
  });
}

export async function editarParte(id: string, parteId: string, body: Record<string, unknown>): Promise<PedidoAlibaba> {
  return cambiar(id, (p) => {
    const parte = buscarParte(p, parteId);
    return { ...p, partes: p.partes.map((x) => (x.id === parteId ? { ...parte, ...camposParte(body, parte) } : x)) };
  });
}

/** Removes a part and its files; an order keeps at least one. */
export async function borrarParte(id: string, parteId: string): Promise<PedidoAlibaba> {
  const p = buscar(await cargar(), id);
  const parte = buscarParte(p, parteId);
  if (p.partes.length === 1) throw new Error("El pedido necesita al menos una parte: borra el pedido entero");
  for (const campo of CAMPOS_PARTE) {
    const a = parte[campo];
    if (a) await bucket().file(ruta(p, a)).delete({ ignoreNotFound: true });
  }
  return cambiar(id, (x) => ({ ...x, partes: x.partes.filter((y) => y.id !== parteId) }));
}

/** Deletes the order and all its files. */
export async function borrarPedidoAlibaba(id: string): Promise<void> {
  const p = buscar(await cargar(), id);
  const archivos = [p.imagen, ...p.partes.flatMap((x) => CAMPOS_PARTE.map((c) => x[c]))];
  for (const a of archivos) if (a) await bucket().file(ruta(p, a)).delete({ ignoreNotFound: true });
  await guardar((await cargar()).filter((x) => x.id !== id));
}

/** Where a file lives: the order's photo, or one of a part's documents. */
function archivoDe(p: PedidoAlibaba, campo: unknown, parteId: string | null): ArchivoPedido | null {
  if (campo === CAMPO_IMAGEN) return p.imagen;
  if (!esCampoParte(campo) || !parteId) throw new Error("Archivo no válido");
  return buscarParte(p, parteId)[campo];
}
function conArchivo(p: PedidoAlibaba, campo: CampoArchivo, parteId: string | null, a: ArchivoPedido | null): PedidoAlibaba {
  if (campo === CAMPO_IMAGEN) return { ...p, imagen: a };
  return { ...p, partes: p.partes.map((x) => (x.id === parteId ? { ...x, [campo]: a } : x)) };
}

/** Puts the order's photo or a part's document, replacing the previous one. Images (and PDF for the documents). */
export async function subirArchivoPedido(id: string, campo: unknown, parteId: string | null, archivo: File): Promise<ArchivoPedido> {
  const p = buscar(await cargar(), id);
  const anterior = archivoDe(p, campo, parteId);
  const c = campo as CampoArchivo;
  if (archivo.size === 0) throw new Error("El archivo está vacío");
  if (archivo.size > TAMANO_MAXIMO_ARCHIVO) throw new Error("El archivo pasa de 20 MB");
  const contentType = archivo.type || "application/octet-stream";
  const valido = contentType.startsWith("image/") || (c !== CAMPO_IMAGEN && contentType === "application/pdf");
  if (!valido) throw new Error(c === CAMPO_IMAGEN ? "Solo imágenes" : "Solo imágenes o PDF");
  const nuevo: ArchivoPedido = {
    id: nuevoId(),
    nombre: archivo.name.slice(0, 160) || c,
    archivo: nombreArchivo(archivo.name),
    contentType,
    tamano: archivo.size,
    subidoEn: new Date().toISOString(),
  };
  try {
    await bucket().file(ruta(p, nuevo)).save(Buffer.from(await archivo.arrayBuffer()), { contentType, resumable: false });
  } catch (e) {
    if (e instanceof Error && /bucket does not exist/i.test(e.message)) throw new Error("Falta activar Storage en la consola de Firebase (Storage → Comenzar)");
    throw e;
  }
  // Re-read the list after the upload: the order may have changed meanwhile.
  await cambiar(id, (x) => conArchivo(x, c, parteId, nuevo));
  if (anterior) await bucket().file(ruta(p, anterior)).delete({ ignoreNotFound: true });
  return nuevo;
}

export async function borrarArchivoPedido(id: string, campo: unknown, parteId: string | null): Promise<void> {
  const p = buscar(await cargar(), id);
  const a = archivoDe(p, campo, parteId);
  if (!a) return;
  await bucket().file(ruta(p, a)).delete({ ignoreNotFound: true });
  await cambiar(id, (x) => conArchivo(x, campo as CampoArchivo, parteId, null));
}

/** A short-lived signed link to view the file, or to download it. */
export async function enlaceArchivoPedido(id: string, campo: unknown, parteId: string | null, descargar = false): Promise<string> {
  const p = buscar(await cargar(), id);
  const a = archivoDe(p, campo, parteId);
  if (!a) throw new Error("No hay archivo");
  const [url] = await bucket()
    .file(ruta(p, a))
    .getSignedUrl({ action: "read", expires: Date.now() + 10 * 60_000, responseDisposition: `${descargar ? "attachment" : "inline"}; filename="${a.archivo}"`, responseType: a.contentType });
  return url;
}
