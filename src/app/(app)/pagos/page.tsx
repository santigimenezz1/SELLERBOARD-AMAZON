import { obtenerIngresos, type Pago } from "@/lib/datos/ingresos";
import { saldoTotal } from "@/lib/datos/saldos";
import { marketplaceConocido } from "@/lib/datos/marketplacesConocidos";
import { formatDiaLargo, formatMoneda } from "@/lib/format";
import { Bandera } from "@/components/Bandera";
import { modoDemo } from "@/lib/auth/demo";
import { AvisoDemo } from "@/components/AvisoDemo";

const r2 = (v: number) => Math.round(v * 100) / 100;

/** One payout day: every country Amazon paid that day, and the whole balance before it (when it was noted). */
type DiaPago = { fecha: string; pagos: Pago[]; totalEur: number; antes: number | null };

function porDia(pagos: Pago[]): DiaPago[] {
  const dias = new Map<string, Pago[]>();
  for (const p of pagos) if (!p.fallido) dias.set(p.fecha, [...(dias.get(p.fecha) ?? []), p]);
  return [...dias.entries()]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([fecha, lista]) => {
      const totalEur = r2(lista.reduce((t, p) => t + p.eur, 0));
      // Noted once the day's payouts were seen; the lowest is the one taken after all of them.
      const notados = lista.map((p) => p.saldoDespuesEur).filter((v): v is number => v !== undefined);
      return { fecha, pagos: [...lista].sort((a, b) => b.eur - a.eur), totalEur, antes: notados.length ? r2(Math.min(...notados) + totalEur) : null };
    });
}

function Pais({ pago }: { pago: Pago }) {
  const m = pago.marketplaceId ? marketplaceConocido(pago.marketplaceId) : null;
  if (!m) return <span>{pago.region === "uk" ? "Reino Unido" : "Europa"}</span>;
  return (
    <span className="inline-flex items-center gap-1.5">
      <Bandera codigo={m.codigoPais} />
      {m.pais}
    </span>
  );
}

/** Amazon's payouts at a glance: the balance now and before the last payout, then each payout day (open it for the countries). */
export default async function PagosPage() {
  // A guest sees it empty: nothing of the owner's is loaded.
  const demo = await modoDemo();
  const dias = porDia(demo ? [] : (await obtenerIngresos()).pagos);
  const saldo = demo ? null : await saldoTotal(null);

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-semibold tracking-tight">Pagos de Amazon</h1>
      {demo && <AvisoDemo />}

      <div className="grid grid-cols-2 gap-3 sm:max-w-xl">
        <div className="rounded-xl border border-success/40 bg-success/10 px-4 py-3">
          <p className="text-sm text-success">Saldo actual</p>
          <p className="tabular mt-1 text-2xl font-semibold text-success">{formatMoneda(saldo?.importe ?? null, "EUR")}</p>
        </div>
        <div className="rounded-xl border border-yellow-400/40 bg-yellow-400/10 px-4 py-3">
          <p className="text-sm text-yellow-400">Saldo anterior</p>
          <p className="tabular mt-1 text-2xl font-semibold text-yellow-400">{formatMoneda(dias[0]?.antes ?? null, "EUR")}</p>
        </div>
      </div>

      <div className="flex flex-col gap-2 sm:max-w-xl">
        {dias.map((d) => (
          <details key={d.fecha} className="group rounded-xl border border-white/[0.06] bg-ink-900/80">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3">
              <span className="text-ink-300">{formatDiaLargo(d.fecha)}</span>
              <span className="inline-flex items-center gap-2">
                <span className="tabular text-lg font-semibold text-ink-100">{formatMoneda(d.totalEur, "EUR")}</span>
                <span aria-hidden className="text-ink-500 transition-transform group-open:rotate-180">▾</span>
              </span>
            </summary>
            <ul className="flex flex-col gap-1.5 border-t border-white/[0.06] px-4 py-3 text-sm text-ink-300">
              {d.pagos.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-3">
                  <Pais pago={p} />
                  <span className="tabular text-ink-100">{formatMoneda(p.importe, p.moneda)}</span>
                </li>
              ))}
            </ul>
          </details>
        ))}
        {dias.length === 0 && <p className="text-sm text-ink-400">Sin pagos todavía.</p>}
      </div>
    </div>
  );
}
