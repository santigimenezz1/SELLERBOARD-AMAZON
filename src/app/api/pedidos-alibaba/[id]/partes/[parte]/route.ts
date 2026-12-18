import { NextResponse, type NextRequest } from "next/server";
import { borrarParte, editarParte } from "@/lib/datos/pedidosAlibaba";
import { volcarConsumo } from "@/lib/datos/consumo";
import { fallo, permitido } from "../../../permiso";

type Ctx = { params: Promise<{ id: string; parte: string }> };

/** Edits a part: only the fields sent change (proveedor, total, deposito, restante, restantePagado). */
export async function PATCH(req: NextRequest, { params }: Ctx) {
  const no = await permitido(req);
  if (no) return no;
  try {
    const { id, parte } = await params;
    const pedido = await editarParte(id, parte, (await req.json().catch(() => ({}))) as Record<string, unknown>);
    await volcarConsumo().catch(() => {});
    return NextResponse.json({ ok: true, pedido });
  } catch (e) {
    return fallo(e, "No se pudo guardar");
  }
}

/** Removes a part and its files (an order keeps at least one). */
export async function DELETE(req: NextRequest, { params }: Ctx) {
  const no = await permitido(req);
  if (no) return no;
  try {
    const { id, parte } = await params;
    await borrarParte(id, parte);
    await volcarConsumo().catch(() => {});
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error("[api/pedidos-alibaba]", e);
    return fallo(e, "No se pudo quitar");
  }
}
