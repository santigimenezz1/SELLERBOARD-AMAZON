import { NextResponse, type NextRequest } from "next/server";
import { crearPedidoAlibaba } from "@/lib/datos/pedidosAlibaba";
import { volcarConsumo } from "@/lib/datos/consumo";
import { fallo, permitido } from "./permiso";

/** Creates an order with its first part. Body: { nombre, fecha, unidades, notas, proveedor, total, deposito, restante }. */
export async function POST(req: NextRequest) {
  const no = await permitido(req);
  if (no) return no;
  try {
    const pedido = await crearPedidoAlibaba((await req.json().catch(() => ({}))) as Record<string, unknown>);
    await volcarConsumo().catch(() => {});
    return NextResponse.json({ ok: true, pedido });
  } catch (e) {
    return fallo(e, "No se pudo crear");
  }
}
