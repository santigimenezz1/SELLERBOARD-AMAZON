import { NextResponse, type NextRequest } from "next/server";
import { mismoOrigen } from "@/lib/origen";
import { getSessionUser } from "@/lib/auth/session";
import { borrarDocumentoImportacion, cambiarTipoDocumento, enlaceDocumentoImportacion } from "@/lib/datos/importaciones";
import { volcarConsumo } from "@/lib/datos/consumo";

type Ctx = { params: Promise<{ id: string; doc: string }> };

/** Opens the document through a short-lived signed link. */
export async function GET(req: NextRequest, { params }: Ctx) {
  const user = await getSessionUser(true);
  if (!user) return NextResponse.redirect(new URL("/login", req.url));
  if (user.rol !== "dueno") return NextResponse.json({ error: "No disponible" }, { status: 403 });
  try {
    const { id, doc } = await params;
    return NextResponse.redirect(await enlaceDocumentoImportacion(id, doc));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "No se pudo abrir" }, { status: 404 });
  }
}

async function permitido(req: NextRequest) {
  if (!mismoOrigen(req)) return NextResponse.json({ error: "Origen no permitido" }, { status: 403 });
  const user = await getSessionUser(true);
  if (!user) return NextResponse.json({ error: "Sesión caducada: vuelve a iniciar sesión" }, { status: 401 });
  if (user.rol !== "dueno") return NextResponse.json({ error: "No disponible en las cuentas de invitado" }, { status: 403 });
  return null;
}

/** Body: { tipo }. */
export async function PATCH(req: NextRequest, { params }: Ctx) {
  const no = await permitido(req);
  if (no) return no;
  try {
    const { id, doc } = await params;
    const body = (await req.json().catch(() => ({}))) as { tipo?: unknown };
    await cambiarTipoDocumento(id, doc, body.tipo);
    await volcarConsumo().catch(() => {});
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "No se pudo guardar" }, { status: 400 });
  }
}

export async function DELETE(req: NextRequest, { params }: Ctx) {
  const no = await permitido(req);
  if (no) return no;
  try {
    const { id, doc } = await params;
    await borrarDocumentoImportacion(id, doc);
    await volcarConsumo().catch(() => {});
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error("[api/importaciones]", e);
    return NextResponse.json({ error: e instanceof Error ? e.message : "No se pudo borrar" }, { status: 400 });
  }
}
