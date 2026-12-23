import { NextResponse, type NextRequest } from "next/server";
import { mismoOrigen } from "@/lib/origen";
import { getSessionUser } from "@/lib/auth/session";
import { abrirOtraZona, crearEstudio } from "@/lib/datos/estudiosH10";
import { volcarConsumo } from "@/lib/datos/consumo";

/** Creates a Helium 10 study. Body: { nombre, descripcion, zona }, or { otraZonaDe: id } for the same product's study in the other zone. */
export async function POST(req: NextRequest) {
  if (!mismoOrigen(req)) return NextResponse.json({ error: "Origen no permitido" }, { status: 403 });
  const user = await getSessionUser(true);
  if (!user) return NextResponse.json({ error: "Sesión caducada: vuelve a iniciar sesión" }, { status: 401 });
  try {
    const cuerpo = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    const id = typeof cuerpo.otraZonaDe === "string" ? await abrirOtraZona(cuerpo.otraZonaDe, user) : await crearEstudio(cuerpo, user);
    await volcarConsumo().catch(() => {});
    return NextResponse.json({ ok: true, id });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "No se pudo crear" }, { status: 400 });
  }
}
