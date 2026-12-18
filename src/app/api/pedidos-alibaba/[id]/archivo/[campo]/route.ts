import { NextResponse, type NextRequest } from "next/server";
import { getSessionUser } from "@/lib/auth/session";
import { borrarArchivoPedido, enlaceArchivoPedido, subirArchivoPedido } from "@/lib/datos/pedidosAlibaba";
import { volcarConsumo } from "@/lib/datos/consumo";
import { fallo, permitido } from "../../../permiso";

type Ctx = { params: Promise<{ id: string; campo: string }> };

/** Opens the photo or a part's document (?parte=…) through a short-lived signed link (?descargar=1 downloads it). */
export async function GET(req: NextRequest, { params }: Ctx) {
  const user = await getSessionUser(true);
  if (!user) return NextResponse.redirect(new URL("/login", req.url));
  if (user.rol !== "dueno") return NextResponse.json({ error: "No disponible" }, { status: 403 });
  try {
    const { id, campo } = await params;
    return NextResponse.redirect(await enlaceArchivoPedido(id, campo, req.nextUrl.searchParams.get("parte"), req.nextUrl.searchParams.get("descargar") === "1"));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "No se pudo abrir" }, { status: 404 });
  }
}

/** Uploads (or replaces) the photo or a part's document (?parte=…). Form data: archivo. */
export async function POST(req: NextRequest, { params }: Ctx) {
  const no = await permitido(req);
  if (no) return no;
  const form = await req.formData().catch(() => null);
  const archivo = form?.get("archivo");
  if (!(archivo instanceof File)) return NextResponse.json({ error: "Falta el archivo" }, { status: 400 });
  try {
    const { id, campo } = await params;
    const subido = await subirArchivoPedido(id, campo, req.nextUrl.searchParams.get("parte"), archivo);
    await volcarConsumo().catch(() => {});
    return NextResponse.json({ ok: true, archivo: subido });
  } catch (e) {
    console.error("[api/pedidos-alibaba]", e);
    return fallo(e, "No se pudo subir");
  }
}

export async function DELETE(req: NextRequest, { params }: Ctx) {
  const no = await permitido(req);
  if (no) return no;
  try {
    const { id, campo } = await params;
    await borrarArchivoPedido(id, campo, req.nextUrl.searchParams.get("parte"));
    await volcarConsumo().catch(() => {});
    return NextResponse.json({ ok: true });
  } catch (e) {
    return fallo(e, "No se pudo borrar");
  }
}
