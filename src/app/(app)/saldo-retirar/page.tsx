import { obtenerSaldos, saldosPorMercado } from "@/lib/datos/saldos";
import { formatFechaHora, formatMoneda } from "@/lib/format";
import { Bandera } from "@/components/Bandera";
import { modoDemo } from "@/lib/auth/demo";
import { AvisoDemo } from "@/components/AvisoDemo";

/**
 * What Amazon can pay out now in each marketplace (Seller Central's «Fondos disponibles», next to «Solicitar pago»):
 * sales released in the open settlement period, minus refunds and Amazon's fees. Refreshed by every sync (5 min).
 */
export default async function SaldoRetirarPage() {
  // A guest sees it empty: nothing of the owner's is loaded.
  const demo = await modoDemo();
  const paises = demo ? [] : (await saldosPorMercado()).filter((p) => p.disponible > 0 || p.retenido !== 0).sort((a, b) => b.disponibleEur - a.disponibleEur);
  const actualizadoEn = demo ? null : (await obtenerSaldos()).actualizadoEn;
  const r2 = (v: number) => Math.round(v * 100) / 100;
  const total = r2(paises.reduce((t, p) => t + p.disponibleEur, 0));
  const retenido = r2(paises.reduce((t, p) => t + p.retenidoEur, 0));

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Saldo a retirar</h1>
        <p className="mt-1 text-sm text-ink-400">
          Lo que Amazon ya puede pagarte en cada país («Fondos disponibles» junto a «Solicitar pago»): ventas liberadas, menos reembolsos y gastos de Amazon.
          {actualizadoEn && ` Actualizado: ${formatFechaHora(new Date(actualizadoEn))} (cada 5 minutos).`}
        </p>
      </div>
      {demo && <AvisoDemo />}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <article className="overflow-hidden rounded-xl border border-accent-500/50 bg-ink-900/80 shadow-soft">
          <header className="bg-accent-500 px-4 py-2.5 text-ink-950">
            <p className="text-[15px] font-semibold">Total para retirar</p>
          </header>
          <div className="px-4 py-4">
            <p className="tabular text-3xl font-semibold tracking-tight text-ink-100">{formatMoneda(total, "EUR")}</p>
            <p className="mt-1 text-xs text-ink-400">Todos los países, en euros (libras al cambio de hoy).</p>
          </div>
        </article>
        <article className="overflow-hidden rounded-xl border border-white/[0.06] bg-ink-900/80 shadow-soft">
          <header className="bg-[#4d6690] px-4 py-2.5 text-white">
            <p className="text-[15px] font-semibold">Aún retenido</p>
          </header>
          <div className="px-4 py-4">
            <p className="tabular text-3xl font-semibold tracking-tight text-ink-300">{formatMoneda(retenido, "EUR")}</p>
            <p className="mt-1 text-xs text-ink-400">«Transacciones diferidas»: ventas que Amazon libera unos días después de la entrega.</p>
          </div>
        </article>
      </div>

      <div className="overflow-x-auto rounded-xl border border-white/[0.06] bg-ink-900/80 shadow-soft">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-white/[0.06] text-left text-xs text-ink-400">
              <th className="px-4 py-2.5 font-medium">País</th>
              <th className="px-4 py-2.5 text-right font-medium">Para retirar</th>
              <th className="px-4 py-2.5 text-right font-medium">Aún retenido</th>
              <th className="px-4 py-2.5 text-right font-medium">Saldo total</th>
            </tr>
          </thead>
          <tbody>
            {paises.map((p) => (
              <tr key={p.marketplaceId} className="border-b border-white/[0.04] last:border-0">
                <td className="px-4 py-3">
                  <span className="inline-flex items-center gap-2 text-ink-100">
                    {p.codigoPais && <Bandera codigo={p.codigoPais} />}
                    {p.pais}
                  </span>
                </td>
                <td className="tabular px-4 py-3 text-right">
                  <span className="text-base font-semibold text-accent-400">{formatMoneda(p.disponible, p.moneda)}</span>
                  {p.moneda !== "EUR" && <span className="block text-xs text-ink-400">≈ {formatMoneda(p.disponibleEur, "EUR")}</span>}
                </td>
                <td className="tabular px-4 py-3 text-right text-ink-300">{formatMoneda(p.retenido, p.moneda)}</td>
                <td className="tabular px-4 py-3 text-right text-ink-300">{formatMoneda(p.importe, p.moneda)}</td>
              </tr>
            ))}
            {paises.length === 0 && (
              <tr>
                <td colSpan={4} className="px-4 py-6 text-center text-ink-400">
                  Sin datos todavía: aparecen tras la próxima sincronización completa.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-ink-600">Puede ir unos minutos por delante o por detrás de Seller Central, según cuándo se libere cada venta.</p>
    </div>
  );
}
