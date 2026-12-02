import { NextResponse, type NextRequest } from "next/server";
import { mismoOrigen } from "@/lib/origen";
import { getSessionUser } from "@/lib/auth/session";
import { subirDocumentoImportacion } from "@/lib/datos/importaciones";
import { volcarConsumo } from "@/lib/datos/consumo";

/** Uploads one document to an import. Form data: archivo (image or PDF), tipo (proveedor | aduanas | pago | agl | otro). */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!mismoOrigen(req)) return NextResponse.json({ error: "Origen no permitido" }, { status: 403 });
  const user = await getSessionUser(true);
  if (!user) return NextResponse.json({ error: "Sesión caducada: vuelve a iniciar sesión" }, { status: 401 });
  if (user.rol !== "dueno") return NextResponse.json({ error: "No disponible en las cuentas de invitado" }, { status: 403 });
  const form = await req.formData().catch(() => null);
  const archivo = form?.get("archivo");
  if (!(archivo instanceof File)) return NextResponse.json({ error: "Falta el archivo" }, { status: 400 });
  try {
    const documento = await subirDocumentoImportacion((await params).id, archivo, form?.get("tipo"));
    await volcarConsumo().catch(() => {});
    return NextResponse.json({ ok: true, documento });
  } catch (e) {
    console.error("[api/importaciones]", e);
    return NextResponse.json({ error: e instanceof Error ? e.message : "No se pudo subir" }, { status: 400 });
  }
}
