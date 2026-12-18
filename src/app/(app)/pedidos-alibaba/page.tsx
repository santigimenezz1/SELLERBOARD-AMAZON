import { listarPedidosAlibaba } from "@/lib/datos/pedidosAlibaba";
import { modoDemo } from "@/lib/auth/demo";
import { AvisoDemo } from "@/components/AvisoDemo";
import { VistaPedidosAlibaba } from "@/components/pedidosAlibaba/VistaPedidosAlibaba";

/** Dollars per euro at Wise, used for the estimate. Change it here when the rate moves. */
const USD_POR_EURO = 1.0675;

/** Production orders with suppliers (Alibaba): photo, deposit receipt and what is left to pay. */
export default async function PedidosAlibabaPage() {
  // A guest sees it empty: nothing of the owner's is loaded.
  const demo = await modoDemo();
  // Wise's rate (1 € = 1,0675 $), to estimate the rest (70 %) in euros until the real amount is typed.
  const usdEur = 1 / USD_POR_EURO;
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Pedidos Alibaba</h1>
        <p className="mt-1 text-sm text-ink-400">Cada pedido de producción a un proveedor: su foto, el comprobante del depósito y lo que queda por pagar.</p>
      </div>
      {demo && <AvisoDemo />}
      <VistaPedidosAlibaba pedidos={demo ? [] : await listarPedidosAlibaba()} soloLectura={demo} usdEur={usdEur} />
    </div>
  );
}
