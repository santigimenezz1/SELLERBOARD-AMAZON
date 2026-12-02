import { NextResponse, type NextRequest } from "next/server";
import { mismoOrigen } from "@/lib/origen";
import { getSessionUser } from "@/lib/auth/session";
import { isAmazonConfigured } from "@/lib/amazon/cliente";
import { cargarMarketplaces } from "@/lib/datos/panel";
import { actualizarEnvios } from "@/lib/datos/envios";
import { listarImportaciones } from "@/lib/datos/importaciones";
import { volcarConsumo } from "@/lib/datos/consumo";

/** «Sincronizar» on Importaciones: asks Amazon for new or changed inbound shipments and adds the new imports. */
export async function POST(req: NextRequest) {
  if (!mismoOrigen(req)) return NextResponse.json({ error: "Origen no permitido" }, { status: 403 });
  const user = await getSessionUser(true);
  if (!user) return NextResponse.json({ error: "Sesión caducada: vuelve a iniciar sesión" }, { status: 401 });
  if (user.rol !== "dueno") return NextResponse.json({ error: "No disponible en las cuentas de invitado" }, { status: 403 });
  if (!isAmazonConfigured) return NextResponse.json({ error: "Faltan las credenciales de Amazon" }, { status: 500 });
  try {
    const antes = new Set((await listarImportaciones()).map((i) => i.id));
    const marketplaces = await cargarMarketplaces();
    const mk = marketplaces.find((m) => m.id === "A1RKKUPIHCS9HS")?.id ?? marketplaces[0]?.id;
    if (mk) await actualizarEnvios(mk);
    const nuevas = (await listarImportaciones()).filter((i) => !antes.has(i.id)).length;
    await volcarConsumo().catch(() => {});
    return NextResponse.json({ ok: true, nuevas });
  } catch (e) {
    console.error("[api/importaciones/sincronizar]", e);
    return NextResponse.json({ error: e instanceof Error ? e.message : "No se pudo sincronizar" }, { status: 500 });
  }
}
