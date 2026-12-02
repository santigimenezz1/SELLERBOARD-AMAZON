import { NextResponse, type NextRequest } from "next/server";
import { getSessionUser } from "@/lib/auth/session";
import { zipTrimestre } from "@/lib/datos/importaciones";

/** A quarter's imports as a ZIP for the accountant: `?trimestre=2026-T1`. */
export async function GET(req: NextRequest) {
  const user = await getSessionUser(true);
  if (!user) return NextResponse.redirect(new URL("/login", req.url));
  if (user.rol !== "dueno") return NextResponse.json({ error: "No disponible" }, { status: 403 });
  const trimestre = req.nextUrl.searchParams.get("trimestre") ?? "";
  if (!/^\d{4}-T[1-4]$/.test(trimestre)) return NextResponse.json({ error: "Trimestre no válido" }, { status: 400 });
  try {
    const { zip, cuantas } = await zipTrimestre(trimestre);
    if (!cuantas) return NextResponse.json({ error: "No hay importaciones en ese trimestre" }, { status: 404 });
    const nombre = `Importaciones ${trimestre.replace("-", " ")}.zip`;
    return new NextResponse(Buffer.from(zip), {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${nombre}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    console.error("[api/importaciones/descargar]", e);
    return NextResponse.json({ error: e instanceof Error ? e.message : "No se pudo preparar la descarga" }, { status: 500 });
  }
}
