import { NextResponse, type NextRequest } from "next/server";
import { borrarPedidoAlibaba, editarPedidoAlibaba } from "@/lib/datos/pedidosAlibaba";
import { volcarConsumo } from "@/lib/datos/consumo";
import { fallo, permitido } from "../permiso";

type Ctx = { params: Promise<{ id: string }> };

/** Edits an order: only the fields sent change. */
export async function PATCH(req: NextRequest, { params }: Ctx) {
  const no = await permitido(req);
  if (no) return no;
  try {
    const pedido = await editarPedidoAlibaba((await params).id, (await req.json().catch(() => ({}))) as Record<string, unknown>);
    await volcarConsumo().catch(() => {});
    return NextResponse.json({ ok: true, pedido });
  } catch (e) {
    return fallo(e, "No se pudo guardar");
  }
}

/** Deletes the order and its files. */
export async function DELETE(req: NextRequest, { params }: Ctx) {
  const no = await permitido(req);
  if (no) return no;
  try {
    await borrarPedidoAlibaba((await params).id);
    await volcarConsumo().catch(() => {});
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error("[api/pedidos-alibaba]", e);
    return fallo(e, "No se pudo borrar");
  }
}
