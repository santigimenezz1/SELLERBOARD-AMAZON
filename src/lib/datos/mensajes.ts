import "server-only";

import { adminDb } from "@/lib/firebase/admin";
import { correosClientesNuevos, type CorreoCliente } from "@/lib/gmail";
import { contarEscrituras, contarLecturas } from "./consumo";
import { avisarMensajesClientes } from "@/lib/telegram";

/*
 * Buyer messages. Amazon's API can't read them, but it emails a copy of each one (…@marketplace.amazon.xx) to the
 * address set in Seller Central's notification preferences; the connected Gmail is read (read only). One doc,
 * `config/mensajesClientes`, kept in memory; every minute (and every sync) adds the new ones and notifies them.
 */

type Doc = { lista: CorreoCliente[]; actualizadoEn: string | null };
const MAXIMO = 400;
const g = globalThis as unknown as { __mensajesClientes?: Doc; __revisandoMensajes?: Promise<CorreoCliente[]> };
const ref = () => adminDb().collection("config").doc("mensajesClientes");

export async function obtenerMensajes(): Promise<Doc> {
  if (g.__mensajesClientes) return g.__mensajesClientes;
  const snap = await ref().get();
  contarLecturas(1);
  g.__mensajesClientes = { lista: (snap.get("lista") as CorreoCliente[] | undefined) ?? [], actualizadoEn: (snap.get("actualizadoEn") as string | undefined) ?? null };
  return g.__mensajesClientes;
}

/**
 * Adds the messages not stored yet and sends each new one to the Telegram group (not on the very first load,
 * which brings the past year). Returns the new ones. Stored before notifying, so a Telegram failure never
 * makes the same message ring twice.
 */
export async function actualizarMensajes(): Promise<CorreoCliente[]> {
  // The every-minute check and a sync can meet: they share one run, so a message never rings twice.
  if (g.__revisandoMensajes) return g.__revisandoMensajes;
  g.__revisandoMensajes = revisar().finally(() => (g.__revisandoMensajes = undefined));
  return g.__revisandoMensajes;
}

async function revisar(): Promise<CorreoCliente[]> {
  const doc = await obtenerMensajes();
  const nuevos = await correosClientesNuevos(new Set(doc.lista.map((m) => m.id)));
  if (nuevos.length === 0 && doc.actualizadoEn) return [];
  const lista = [...nuevos, ...doc.lista].sort((a, b) => b.fecha.localeCompare(a.fecha)).slice(0, MAXIMO);
  const nuevo = { lista, actualizadoEn: new Date().toISOString() };
  await ref().set(nuevo);
  contarEscrituras(1);
  g.__mensajesClientes = nuevo;
  if (doc.actualizadoEn) await avisarMensajesClientes(nuevos);
  return nuevos;
}
