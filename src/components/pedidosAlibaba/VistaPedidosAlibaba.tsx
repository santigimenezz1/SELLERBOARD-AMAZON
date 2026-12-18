"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { CampoArchivo, MonedaPedido, PedidoAlibaba } from "@/lib/datos/pedidosAlibaba";
import { formatMoneda } from "@/lib/format";
import { Spinner } from "@/components/Spinner";

const MONEDAS: MonedaPedido[] = ["USD", "EUR", "CNY"];
const API = "/api/pedidos-alibaba";
const hoy = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Madrid" });
const fecha = (f: string) => new Date(`${f}T12:00:00`).toLocaleDateString("es-ES", { day: "numeric", month: "short", year: "numeric" });
const dinero = (v: number | null, m: string) => (v === null ? "—" : formatMoneda(v, m));

async function pedir(url: string, init: RequestInit) {
  const res = await fetch(url, init);
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new Error(body.error ?? `Error ${res.status}`);
  return body;
}

/** Production orders with suppliers: photo, deposit receipt and what is left to pay. */
export function VistaPedidosAlibaba({ pedidos, soloLectura }: { pedidos: PedidoAlibaba[]; soloLectura: boolean }) {
  const [nuevo, setNuevo] = useState(false);
  return (
    <div className="flex flex-col gap-6">
      <section className="w-fit min-w-40 rounded-xl border border-white/[0.06] bg-ink-900/70 px-4 py-3">
        <h2 className="text-xs text-ink-400">Pedidos</h2>
        <p className="tabular mt-0.5 text-3xl font-semibold tracking-tight text-ink-100">{pedidos.length}</p>
      </section>
      {!soloLectura &&
        (nuevo ? (
          <FormPedido onCerrar={() => setNuevo(false)} />
        ) : (
          <div>
            <button
              onClick={() => setNuevo(true)}
              className="inline-flex h-9 items-center gap-2 rounded-lg bg-accent-500 px-3.5 text-sm font-medium text-ink-950 transition-all hover:bg-accent-400 hover:shadow-glow"
            >
              + Nuevo pedido
            </button>
          </div>
        ))}

      {pedidos.length === 0 ? (
        <p className="rounded-xl border border-white/[0.06] bg-ink-900/70 px-4 py-10 text-center text-sm text-ink-400">Aún no hay pedidos. Crea el primero con «Nuevo pedido».</p>
      ) : (
        <div className="flex flex-col gap-3">
          {pedidos.map((p) => (
            <TarjetaPedido key={p.id} p={p} soloLectura={soloLectura} />
          ))}
        </div>
      )}
    </div>
  );
}

function TarjetaPedido({ p, soloLectura }: { p: PedidoAlibaba; soloLectura: boolean }) {
  const router = useRouter();
  const [editando, setEditando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<CampoArchivo | "borrar" | null>(null);
  const inputs = { imagen: useRef<HTMLInputElement>(null), comprobante: useRef<HTMLInputElement>(null) };

  async function subir(campo: CampoArchivo, archivo: File | undefined) {
    if (!archivo) return;
    setOcupado(campo);
    setError(null);
    try {
      const form = new FormData();
      form.set("archivo", archivo);
      await pedir(`${API}/${p.id}/archivo/${campo}`, { method: "POST", body: form });
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo subir");
    } finally {
      setOcupado(null);
    }
  }

  async function borrar() {
    if (!confirm(`¿Borrar el pedido «${p.nombre}» con su foto y su comprobante? No se puede deshacer.`)) return;
    setOcupado("borrar");
    try {
      await pedir(`${API}/${p.id}`, { method: "DELETE" });
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo borrar");
      setOcupado(null);
    }
  }

  if (editando) return <FormPedido pedido={p} onCerrar={() => setEditando(false)} />;

  const archivoUrl = (campo: CampoArchivo) => `${API}/${p.id}/archivo/${campo}?v=${p[campo]?.id ?? ""}`;
  const selector = (campo: CampoArchivo, accept: string) => (
    <input ref={inputs[campo]} type="file" accept={accept} className="hidden" onChange={(e) => (subir(campo, e.target.files?.[0]), (e.target.value = ""))} />
  );

  return (
    <article className="flex flex-col gap-4 rounded-2xl border border-white/[0.06] bg-ink-900/70 p-4 sm:flex-row">
      {/* Photo: click to add or replace it. */}
      <div className="shrink-0">
        {selector("imagen", "image/*")}
        <button
          type="button"
          disabled={soloLectura || ocupado !== null}
          onClick={() => inputs.imagen.current?.click()}
          title={p.imagen ? "Cambiar la foto" : "Añadir una foto"}
          className="flex size-28 items-center justify-center overflow-hidden rounded-xl border border-dashed border-white/[0.12] bg-white/[0.03] text-xs text-ink-400 hover:border-accent-500/60 hover:text-ink-100"
        >
          {ocupado === "imagen" ? (
            <Spinner tamano="sm" />
          ) : p.imagen ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={archivoUrl("imagen")} alt={p.nombre} className="size-full bg-white object-contain" />
          ) : (
            "+ Añadir foto"
          )}
        </button>
      </div>

      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <h3 className="text-base font-semibold text-ink-100">{p.nombre}</h3>
              <CampoUnidades p={p} soloLectura={soloLectura} />
            </div>
            <p className="text-xs text-ink-400">
              {[p.proveedor, fecha(p.fecha)].filter(Boolean).join(" · ")}
            </p>
          </div>
          {!soloLectura && (
            <div className="flex gap-3 text-xs">
              <button onClick={() => setEditando(true)} className="text-ink-400 hover:text-ink-100">
                Editar
              </button>
              <button onClick={borrar} disabled={ocupado !== null} className="text-ink-400 hover:text-danger">
                {ocupado === "borrar" ? "Borrando…" : "Borrar"}
              </button>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <div className="rounded-lg bg-white/[0.03] px-3 py-2">
            <p className="text-[11px] text-ink-400">Total del pedido</p>
            <p className="tabular text-lg font-semibold text-ink-100">{dinero(p.total, p.moneda)}</p>
          </div>
          <div className="rounded-lg bg-success/[0.07] px-3 py-2">
            <p className="text-[11px] text-ink-400">Pagado (depósito)</p>
            <p className="tabular text-lg font-semibold text-success">{dinero(p.deposito, p.moneda)}</p>
            {selector("comprobante", "image/*,application/pdf")}
            <div className="mt-0.5 flex flex-wrap gap-x-3 text-[11px]">
              {p.comprobante ? (
                <a href={archivoUrl("comprobante")} target="_blank" rel="noreferrer" className="text-success underline-offset-4 hover:underline">
                  ✓ Ver comprobante
                </a>
              ) : (
                <span className="text-ink-400">Sin comprobante</span>
              )}
              {!soloLectura && (
                <button onClick={() => inputs.comprobante.current?.click()} disabled={ocupado !== null} className="text-ink-400 hover:text-ink-100">
                  {ocupado === "comprobante" ? "Subiendo…" : p.comprobante ? "Cambiar" : "Subir comprobante"}
                </button>
              )}
            </div>
          </div>
          <div className="rounded-lg bg-warning/[0.07] px-3 py-2">
            <p className="text-[11px] text-ink-400">Restante por pagar</p>
            <p className="tabular text-lg font-semibold text-warning">{dinero(p.restante, p.moneda)}</p>
          </div>
        </div>

        {p.notas && <p className="text-sm whitespace-pre-line text-ink-300">{p.notas}</p>}
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
      </div>
    </article>
  );
}

/** «UNIDADES: [ 1000 ]» next to the title: typed in place, saved when leaving the field. */
function CampoUnidades({ p, soloLectura }: { p: PedidoAlibaba; soloLectura: boolean }) {
  const router = useRouter();
  const inicial = p.unidades != null ? String(p.unidades) : "";
  const [valor, setValor] = useState(inicial);
  const [estado, setEstado] = useState<"" | "guardando" | "error">("");

  async function guardar() {
    if (valor === inicial) return;
    setEstado("guardando");
    try {
      await pedir(`${API}/${p.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ unidades: valor }) });
      setEstado("");
      router.refresh();
    } catch {
      setEstado("error");
    }
  }

  return (
    <label className="inline-flex items-center gap-1 text-xs font-semibold tracking-wide text-ink-400">
      UNIDADES:
      <input
        inputMode="numeric"
        value={valor}
        disabled={soloLectura}
        onChange={(e) => setValor(e.target.value.replace(/[^\d]/g, ""))}
        onBlur={guardar}
        onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        placeholder="—"
        size={Math.max(valor.length, 1) + 1}
        title="Haz clic para cambiar las unidades"
        className={`tabular h-7 rounded-md border bg-transparent px-1 text-base font-semibold text-success outline-none placeholder:text-ink-600 hover:border-white/[0.12] focus:border-accent-500/60 focus:bg-ink-950/60 ${estado === "error" ? "border-danger" : "border-transparent"}`}
      />
      {estado === "guardando" && <Spinner tamano="sm" />}
      {estado === "error" && <span className="font-normal text-danger">No se guardó</span>}
    </label>
  );
}

const redondo = (v: number) => String(Math.round(v * 100) / 100);
const numero = (s: string) => (s.trim() === "" ? null : Number(s.replace(",", ".")));

/** New order, or editing one. The deposit (30 %) and the rest (70 %) fill in from the total until typed by hand. */
function FormPedido({ pedido, onCerrar }: { pedido?: PedidoAlibaba; onCerrar: () => void }) {
  const router = useRouter();
  const [f, setF] = useState({
    nombre: pedido?.nombre ?? "",
    proveedor: pedido?.proveedor ?? "",
    fecha: pedido?.fecha ?? hoy(),
    moneda: pedido?.moneda ?? ("USD" as MonedaPedido),
    unidades: pedido?.unidades != null ? String(pedido.unidades) : "",
    total: pedido?.total != null ? String(pedido.total) : "",
    deposito: pedido?.deposito != null ? String(pedido.deposito) : "",
    restante: pedido?.restante != null ? String(pedido.restante) : "",
    notas: pedido?.notas ?? "",
  });
  const [tocado, setTocado] = useState({ deposito: !!pedido, restante: !!pedido });
  const [estado, setEstado] = useState<{ guardando: boolean; error: string | null }>({ guardando: false, error: null });

  function cambiarTotal(v: string) {
    const t = numero(v);
    setF((x) => ({
      ...x,
      total: v,
      deposito: !tocado.deposito && t !== null && Number.isFinite(t) ? redondo(t * 0.3) : x.deposito,
      restante: !tocado.restante && t !== null && Number.isFinite(t) ? redondo(t - (tocado.deposito ? (numero(x.deposito) ?? 0) : t * 0.3)) : x.restante,
    }));
  }
  function cambiarDeposito(v: string) {
    setTocado((x) => ({ ...x, deposito: true }));
    const t = numero(f.total);
    const d = numero(v);
    setF((x) => ({ ...x, deposito: v, restante: !tocado.restante && t !== null && d !== null ? redondo(t - d) : x.restante }));
  }

  async function guardar(e: React.FormEvent) {
    e.preventDefault();
    setEstado({ guardando: true, error: null });
    try {
      await pedir(pedido ? `${API}/${pedido.id}` : API, {
        method: pedido ? "PATCH" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(f),
      });
      router.refresh();
      onCerrar();
    } catch (err) {
      setEstado({ guardando: false, error: err instanceof Error ? err.message : "No se pudo guardar" });
    }
  }

  const campo = "h-9 w-full rounded-lg border border-white/[0.08] bg-ink-950/60 px-3 text-sm text-ink-100 outline-none focus:border-accent-500/60";
  const etiqueta = "flex flex-col gap-1 text-xs text-ink-400";
  return (
    <form onSubmit={guardar} className="flex flex-col gap-4 rounded-2xl border border-accent-500/30 bg-ink-900/70 p-4">
      <h3 className="text-base font-semibold text-ink-100">{pedido ? "Editar pedido" : "Nuevo pedido"}</h3>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className={`${etiqueta} sm:col-span-2`}>
          Pedido
          <input className={campo} value={f.nombre} onChange={(e) => setF({ ...f, nombre: e.target.value })} placeholder="Ej.: Alfombra" required autoFocus />
        </label>
        <label className={etiqueta}>
          Proveedor
          <input className={campo} value={f.proveedor} onChange={(e) => setF({ ...f, proveedor: e.target.value })} placeholder="Ej.: Shenzhen XX Co." />
        </label>
        <label className={etiqueta}>
          Fecha
          <input type="date" className={campo} value={f.fecha} onChange={(e) => setF({ ...f, fecha: e.target.value })} required />
        </label>
        <label className={etiqueta}>
          Unidades
          <input inputMode="numeric" className={`${campo} tabular`} value={f.unidades} onChange={(e) => setF({ ...f, unidades: e.target.value.replace(/[^\d]/g, "") })} placeholder="Ej.: 1000" />
        </label>
        <label className={etiqueta}>
          Moneda
          <select className={campo} value={f.moneda} onChange={(e) => setF({ ...f, moneda: e.target.value as MonedaPedido })}>
            {MONEDAS.map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
        </label>
        <label className={etiqueta}>
          Total del pedido
          <input inputMode="decimal" className={`${campo} tabular`} value={f.total} onChange={(e) => cambiarTotal(e.target.value)} placeholder="0" />
        </label>
        <label className={etiqueta}>
          <span className="text-success">Pagado (depósito 30 %)</span>
          <input inputMode="decimal" className={`${campo} tabular`} value={f.deposito} onChange={(e) => cambiarDeposito(e.target.value)} placeholder="0" />
        </label>
        <label className={etiqueta}>
          <span className="text-warning">Restante por pagar</span>
          <input
            inputMode="decimal"
            className={`${campo} tabular`}
            value={f.restante}
            onChange={(e) => (setTocado((x) => ({ ...x, restante: true })), setF({ ...f, restante: e.target.value }))}
            placeholder="0"
          />
        </label>
        <label className={`${etiqueta} sm:col-span-2 lg:col-span-4`}>
          Notas
          <textarea className={`${campo} h-20 py-2`} value={f.notas} onChange={(e) => setF({ ...f, notas: e.target.value })} placeholder="Opcional" />
        </label>
      </div>
      <p className="text-xs text-ink-400">La foto y el comprobante del pago se suben desde la tarjeta del pedido, una vez guardado.</p>
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="submit"
          disabled={estado.guardando}
          className="inline-flex h-9 items-center gap-2 rounded-lg bg-accent-500 px-3.5 text-sm font-medium text-ink-950 hover:bg-accent-400 disabled:opacity-70"
        >
          {estado.guardando && <Spinner tamano="sm" />}
          {pedido ? "Guardar cambios" : "Crear pedido"}
        </button>
        <button type="button" onClick={onCerrar} className="text-sm text-ink-400 hover:text-ink-100">
          Cancelar
        </button>
        {estado.error && (
          <span role="alert" className="text-sm text-danger">
            {estado.error}
          </span>
        )}
      </div>
    </form>
  );
}
