import "server-only";

import { randomUUID } from "node:crypto";
import { adminDb } from "@/lib/firebase/admin";
import { bucket } from "./documentos";
import { contarEscrituras, contarLecturas } from "./consumo";

/*
 * «Pedidos Alibaba»: production orders placed with suppliers, each with a photo, the receipt of the deposit (usually
 * 30 % to start production) and what is still left to pay.
 *
 * - One doc, `config/pedidosAlibaba`, kept in memory (one read per server start, one write per change).
 * - Files in Firebase Storage under `pedidosAlibaba/{order id}/{file id}-{file name}`, private.
 */

export const MONEDAS = ["USD", "EUR", "CNY"] as const;
export type MonedaPedido = (typeof MONEDAS)[number];

/** The files an order can hold, one of each. */
export const CAMPOS_ARCHIVO = ["imagen", "documentoPedido", "comprobante", "comprobanteRestante"] as const;
export type CampoArchivo = (typeof CAMPOS_ARCHIVO)[number];
export const esCampoArchivo = (v: unknown): v is CampoArchivo => CAMPOS_ARCHIVO.includes(v as CampoArchivo);

export type ArchivoPedido = { id: string; nombre: string; archivo: string; contentType: string; tamano: number; subidoEn: string };

export type PedidoAlibaba = {
  id: string;
  /** What is ordered: «Alfombra 1.000 uds», «Calcetines azules»… */
  nombre: string;
  proveedor: string;
  /** Order date, "2026-12-18". */
  fecha: string;
  moneda: MonedaPedido;
  /** Units ordered. */
  unidades?: number | null;
  total: number | null;
  /** Deposit already paid to start production (usually 30 %). */
  deposito: number | null;
  /** What is still left to pay (usually 70 %, when the goods are finished). */
  restante: number | null;
  /** true once the rest has been paid (then `restante` is the real amount in euros). */
  restantePagado?: boolean;
  notas: string;
  imagen: ArchivoPedido | null;
  /** The order on Alibaba with its total (a screenshot or PDF). */
  documentoPedido?: ArchivoPedido | null;
  /** Receipt of the deposit. */
  comprobante: ArchivoPedido | null;
  /** Receipt of the rest. */
  comprobanteRestante?: ArchivoPedido | null;
  creadoEn: string;
};

export const TAMANO_MAXIMO_ARCHIVO = 20 * 1024 * 1024;

const g = globalThis as unknown as { __pedidosAlibaba?: PedidoAlibaba[] };
const ref = () => adminDb().collection("config").doc("pedidosAlibaba");
const ruta = (p: Pick<PedidoAlibaba, "id">, a: Pick<ArchivoPedido, "id" | "archivo">) => `pedidosAlibaba/${p.id}/${a.id}-${a.archivo}`;
const nombreArchivo = (n: string) => n.normalize("NFKD").replace(/[^\w.\- ]+/g, "").replace(/\s+/g, "_").slice(-120) || "archivo";

async function cargar(): Promise<PedidoAlibaba[]> {
  if (g.__pedidosAlibaba) return g.__pedidosAlibaba;
  const snap = await ref().get();
  contarLecturas(1);
  g.__pedidosAlibaba = (snap.get("lista") as PedidoAlibaba[] | undefined) ?? [];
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

/** The editable fields, checked. Missing ones keep `previo`'s value. */
function campos(body: Record<string, unknown>, previo?: PedidoAlibaba) {
  const nombre = "nombre" in body ? texto(body.nombre, 120) : (previo?.nombre ?? "");
  if (!nombre) throw new Error("Pon un nombre al pedido");
  const fecha = "fecha" in body ? texto(body.fecha, 10) : (previo?.fecha ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) throw new Error("Fecha no válida");
  const moneda = "moneda" in body ? body.moneda : (previo?.moneda ?? "USD");
  if (!MONEDAS.includes(moneda as MonedaPedido)) throw new Error("Moneda no válida");
  return {
    nombre,
    proveedor: "proveedor" in body ? texto(body.proveedor, 120) : (previo?.proveedor ?? ""),
    fecha,
    moneda: moneda as MonedaPedido,
    unidades: "unidades" in body ? enteras(body.unidades) : (previo?.unidades ?? null),
    total: "total" in body ? importe(body.total) : (previo?.total ?? null),
    deposito: "deposito" in body ? importe(body.deposito) : (previo?.deposito ?? null),
    restante: "restante" in body ? importe(body.restante) : (previo?.restante ?? null),
    restantePagado: "restantePagado" in body ? body.restantePagado === true : (previo?.restantePagado ?? false),
    notas: "notas" in body ? texto(body.notas, 2000) : (previo?.notas ?? ""),
  };
}

export async function crearPedidoAlibaba(body: Record<string, unknown>): Promise<PedidoAlibaba> {
  const pedido: PedidoAlibaba = { id: randomUUID().slice(0, 8), ...campos(body), imagen: null, comprobante: null, creadoEn: new Date().toISOString() };
  await guardar([...(await cargar()), pedido]);
  return pedido;
}

function buscar(lista: PedidoAlibaba[], id: string) {
  const p = lista.find((x) => x.id === id);
  if (!p) throw new Error("Pedido no encontrado");
  return p;
}

export async function editarPedidoAlibaba(id: string, body: Record<string, unknown>): Promise<PedidoAlibaba> {
  const lista = await cargar();
  const nuevo = { ...buscar(lista, id), ...campos(body, buscar(lista, id)) };
  await guardar(lista.map((p) => (p.id === id ? nuevo : p)));
  return nuevo;
}

/** Deletes the order and its files. */
export async function borrarPedidoAlibaba(id: string): Promise<void> {
  const lista = await cargar();
  const p = buscar(lista, id);
  for (const campo of CAMPOS_ARCHIVO) {
    const a = p[campo] ?? null;
    if (a) await bucket().file(ruta(p, a)).delete({ ignoreNotFound: true });
  }
  await guardar((await cargar()).filter((x) => x.id !== id));
}

/** Puts the order's photo or a payment receipt, replacing the previous one. Images (and PDF for the receipts). */
export async function subirArchivoPedido(id: string, campo: unknown, archivo: File): Promise<ArchivoPedido> {
  if (!esCampoArchivo(campo)) throw new Error("Archivo no válido");
  if (archivo.size === 0) throw new Error("El archivo está vacío");
  if (archivo.size > TAMANO_MAXIMO_ARCHIVO) throw new Error("El archivo pasa de 20 MB");
  const contentType = archivo.type || "application/octet-stream";
  const valido = contentType.startsWith("image/") || (campo !== "imagen" && contentType === "application/pdf");
  if (!valido) throw new Error(campo === "imagen" ? "Solo imágenes" : "Solo imágenes o PDF");
  const p = buscar(await cargar(), id);
  const nuevo: ArchivoPedido = {
    id: randomUUID().slice(0, 8),
    nombre: archivo.name.slice(0, 160) || campo,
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
  const anterior = p[campo] ?? null;
  // Re-read the list after the upload: the order may have changed meanwhile.
  await guardar((await cargar()).map((x) => (x.id === id ? { ...x, [campo]: nuevo } : x)));
  if (anterior) await bucket().file(ruta(p, anterior)).delete({ ignoreNotFound: true });
  return nuevo;
}

export async function borrarArchivoPedido(id: string, campo: unknown): Promise<void> {
  if (!esCampoArchivo(campo)) throw new Error("Archivo no válido");
  const lista = await cargar();
  const p = buscar(lista, id);
  const a = p[campo] ?? null;
  if (!a) return;
  await bucket().file(ruta(p, a)).delete({ ignoreNotFound: true });
  await guardar(lista.map((x) => (x.id === id ? { ...x, [campo]: null } : x)));
}

/** A short-lived signed link to view the file, or to download it. */
export async function enlaceArchivoPedido(id: string, campo: unknown, descargar = false): Promise<string> {
  if (!esCampoArchivo(campo)) throw new Error("Archivo no válido");
  const p = buscar(await cargar(), id);
  const a = p[campo] ?? null;
  if (!a) throw new Error("No hay archivo");
  const [url] = await bucket()
    .file(ruta(p, a))
    .getSignedUrl({ action: "read", expires: Date.now() + 10 * 60_000, responseDisposition: `${descargar ? "attachment" : "inline"}; filename="${a.archivo}"`, responseType: a.contentType });
  return url;
}
