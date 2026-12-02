import { listarImportaciones } from "@/lib/datos/importaciones";
import { modoDemo } from "@/lib/auth/demo";
import { AvisoDemo } from "@/components/AvisoDemo";
import { VistaImportaciones } from "@/components/importaciones/VistaImportaciones";
import { SincronizarImportaciones } from "@/components/importaciones/SincronizarImportaciones";

/** Imports from China to Amazon, by quarter, with the papers the accountant needs (from the FBA shipments). */
export default async function ImportacionesPage() {
  // A guest sees it empty: nothing of the owner's is loaded.
  const demo = await modoDemo();
  return (
    <div className="flex flex-col gap-6">
      <div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-semibold tracking-tight">Importaciones</h1>
          {!demo && <SincronizarImportaciones />}
        </div>
        <p className="mt-1 text-sm text-ink-400">
          Cada envío a Amazon que sale desde China, por trimestre. Sube a cada uno la factura del proveedor, la del agente de aduanas, el recibo del pago y la factura de AGL, y descarga el trimestre en un .zip para el gestor.
        </p>
      </div>
      {demo && <AvisoDemo />}
      <VistaImportaciones importaciones={demo ? [] : await listarImportaciones()} soloLectura={demo} />
    </div>
  );
}
