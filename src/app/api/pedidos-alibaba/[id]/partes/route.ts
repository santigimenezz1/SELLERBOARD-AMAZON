import { NextResponse, type NextRequest } from "next/server";
import { anadirParte } from "@/lib/datos/pedidosAlibaba";
import { volcarConsumo } from "@/lib/datos/consumo";
import { fallo, permitido } from "../../permiso";

/** Adds a part to an order (another separate order or supplier). Body: { proveedor, total, deposito, restante }. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const no = await permitido(req);
  if (no) return no;
  try {
    const pedido = await anadirParte((await params).id, (await req.json().catch(() => ({}))) as Record<string, unknown>);
    await volcarConsumo().catch(() => {});
    return NextResponse.json({ ok: true, pedido });
  } catch (e) {
    return fallo(e, "No se pudo añadir");
  }
}
