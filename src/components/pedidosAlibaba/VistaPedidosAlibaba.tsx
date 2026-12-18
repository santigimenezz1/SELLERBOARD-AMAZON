"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { ArchivoPedido, CampoArchivo, MonedaPedido, PedidoAlibaba } from "@/lib/datos/pedidosAlibaba";
import { formatMoneda } from "@/lib/format";
import { Spinner } from "@/components/Spinner";

const API = "/api/pedidos-alibaba";
const hoy = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Madrid" });
const fecha = (f: string) =>
  new Date(`${f}T12:00:00`).toLocaleDateString("es-ES", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
const dinero = (v: number | null, m: string) => (v === null ? "—" : formatMoneda(v, m));

async function pedir(url: string, init: RequestInit) {
  const res = await fetch(url, init);
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new Error(body.error ?? `Error ${res.status}`);
  return body;
}

/** Production orders with suppliers: photo, deposit receipt and what is left to pay. */
export function VistaPedidosAlibaba({ pedidos, soloLectura, usdEur }: { pedidos: PedidoAlibaba[]; soloLectura: boolean; usdEur: number | null }) {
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
        <p className="rounded-xl border border-white/[0.06] bg-ink-900/70 px-4 py-10 text-center text-sm text-ink-400">
          Aún no hay pedidos. Crea el primero con «Nuevo pedido».
        </p>
      ) : (
        <div className="flex flex-col gap-3">
          {pedidos.map((p) => (
            <TarjetaPedido key={p.id} p={p} soloLectura={soloLectura} usdEur={usdEur} />
          ))}
        </div>
      )}
    </div>
  );
}

/** Share of the total paid when the goods are finished, estimated until the real amount in euros is typed. */
const PARTE_RESTANTE = 0.7;

function TarjetaPedido({ p, soloLectura, usdEur }: { p: PedidoAlibaba; soloLectura: boolean; usdEur: number | null }) {
  const router = useRouter();
  const [editando, setEditando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<CampoArchivo | "borrar" | null>(null);
  const inputs = {
    imagen: useRef<HTMLInputElement>(null),
    comprobante: useRef<HTMLInputElement>(null),
    comprobanteRestante: useRef<HTMLInputElement>(null),
    documentoPedido: useRef<HTMLInputElement>(null),
  };
  // Receipt shown in the in-app viewer.
  const [viendo, setViendo] = useState<CampoArchivo | null>(null);
  // Marking the rest as paid: asks for the real amount in euros first.
  const [pago, setPago] = useState<string | null>(null);
  const [guardandoPago, setGuardandoPago] = useState(false);

  async function marcarPagado(pagado: boolean) {
    setGuardandoPago(true);
    setError(null);
    try {
      await pedir(`${API}/${p.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(pagado ? { restante: pago, restantePagado: true } : { restantePagado: false }),
      });
      setPago(null);
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo guardar");
    } finally {
      setGuardandoPago(false);
    }
  }

  async function subir(campo: CampoArchivo, archivo: File | undefined) {
    if (!archivo) return;
    setOcupado(campo);
    setError(null);
    try {
      const form = new FormData();
      form.set("archivo", archivo);
      await pedir(`${API}/${p.id}/archivo/${campo}`, {
        method: "POST",
        body: form,
      });
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo subir");
    } finally {
      setOcupado(null);
    }
  }

  async function borrar() {
    if (!confirm(`¿Borrar el pedido «${p.nombre}» con su foto y sus comprobantes? No se puede deshacer.`)) return;
    setOcupado("borrar");
    try {
      await pedir(`${API}/${p.id}`, { method: "DELETE" });
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo borrar");
      setOcupado(null);
    }
  }

  // The rest in euros: the real amount once typed; until then 70 % of the dollar total at today's rate.
  const restanteUsd = p.total !== null ? Math.round(p.total * PARTE_RESTANTE * 100) / 100 : null;
  const pagado = !!p.restantePagado;
  const estimado = !pagado && p.restante === null && restanteUsd !== null && usdEur !== null;
  const restanteEur = p.restante ?? (estimado ? Math.round(restanteUsd! * usdEur! * 100) / 100 : null);

  if (editando) return <FormPedido pedido={p} onCerrar={() => setEditando(false)} />;

  const archivoUrl = (campo: CampoArchivo) => `${API}/${p.id}/archivo/${campo}?v=${p[campo]?.id ?? ""}`;
  /** A receipt's links: view it here, download it, upload or replace it. */
  const comprobante = (campo: Exclude<CampoArchivo, "imagen">) => {
    const vacio = campo === "documentoPedido" ? "Sin captura" : "Sin comprobante";
    const subirTexto = campo === "documentoPedido" ? "Subir captura" : "Subir comprobante";
    const a = p[campo] ?? null;
    return (
      <>
        {selector(campo, "image/*,application/pdf")}
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px]">
          {a ? (
            <>
              <button onClick={() => setViendo(campo)} className="font-semibold text-success hover:underline">
                ✓ Ver
              </button>
              <a href={`${archivoUrl(campo)}&descargar=1`} className="text-ink-300 hover:text-ink-100 hover:underline">
                Descargar
              </a>
            </>
          ) : (
            <span className="text-ink-400">{vacio}</span>
          )}
          {!soloLectura && (
            <button onClick={() => inputs[campo].current?.click()} disabled={ocupado !== null} className="text-ink-400 hover:text-ink-100">
              {ocupado === campo ? "Subiendo…" : a ? "Cambiar" : subirTexto}
            </button>
          )}
        </div>
      </>
    );
  };
  const selector = (campo: CampoArchivo, accept: string) => (
    <input ref={inputs[campo]} type="file" accept={accept} className="hidden" onChange={(e) => (subir(campo, e.target.files?.[0]), (e.target.value = ""))} />
  );

  return (
    // Red border until the whole order is paid; green once it is.
    <>
      <article className={`flex flex-col gap-4 rounded-2xl border-2 bg-ink-900/70 p-4 sm:flex-row ${pagado ? "border-success/60" : "border-danger/60"}`}>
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
              <p className="text-xs text-ink-400">{[p.proveedor, fecha(p.fecha)].filter(Boolean).join(" · ")}</p>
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
              <p className="text-[11px] text-ink-400">Total del pedido (USD)</p>
              <p className="tabular text-lg font-semibold text-ink-100">{dinero(p.total, "USD")}</p>
              {comprobante("documentoPedido")}
            </div>
            <div className="rounded-lg bg-success/[0.07] px-3 py-2">
              <p className="text-[11px] text-ink-400">Pagado (depósito) en €</p>
              <p className="tabular text-lg font-semibold text-success">{dinero(p.deposito, "EUR")}</p>
              {comprobante("comprobante")}
            </div>
            {pagado ? (
              <div className="rounded-lg bg-success/[0.07] px-3 py-2">
                <p className="text-[11px] text-ink-400">
                  Restante <span className="font-semibold text-success">· PAGADO ✓</span>
                </p>
                <p className="tabular text-lg font-semibold text-success">{dinero(p.restante, "EUR")}</p>
                {comprobante("comprobanteRestante")}
                {!soloLectura && (
                  <button onClick={() => marcarPagado(false)} disabled={guardandoPago} className="mt-0.5 text-[11px] text-ink-400 hover:text-ink-100">
                    Deshacer
                  </button>
                )}
              </div>
            ) : (
              <div className="rounded-lg bg-danger/[0.08] px-3 py-2">
                <p className="text-[11px] text-ink-400">Restante por pagar en € {estimado && <span className="font-semibold text-danger">· ESTIMADO</span>}</p>
                {pago === null ? (
                  <>
                    <p className="tabular text-lg font-semibold text-danger">
                      {estimado && "≈ "}
                      {dinero(restanteEur, "EUR")}
                    </p>
                    {!soloLectura && (
                      <button
                        onClick={() => setPago(restanteEur !== null ? String(restanteEur) : "")}
                        className="mt-1 inline-flex h-7 items-center rounded-md bg-success/15 px-2.5 text-xs font-semibold text-success hover:bg-success/25"
                      >
                        ✓ Marcar como pagado
                      </button>
                    )}
                    {comprobante("comprobanteRestante")}
                  </>
                ) : (
                  <form onSubmit={(e) => (e.preventDefault(), marcarPagado(true))} className="mt-1 flex flex-col gap-1.5">
                    <span className="text-[11px] text-ink-300">¿Cuánto pagaste en €?</span>
                    <input
                      inputMode="decimal"
                      autoFocus
                      value={pago}
                      onChange={(e) => setPago(e.target.value)}
                      className="tabular h-8 w-full rounded-md border border-white/[0.12] bg-ink-950/60 px-2 text-base font-semibold text-ink-100 outline-none focus:border-success/60"
                    />
                    <div className="flex items-center gap-3">
                      <button
                        type="submit"
                        disabled={guardandoPago || pago.trim() === ""}
                        className="inline-flex h-7 items-center gap-1.5 rounded-md bg-success px-2.5 text-xs font-semibold text-ink-950 disabled:opacity-60"
                      >
                        {guardandoPago && <Spinner tamano="sm" />}
                        Confirmar pago
                      </button>
                      <button type="button" onClick={() => setPago(null)} className="text-xs text-ink-400 hover:text-ink-100">
                        Cancelar
                      </button>
                    </div>
                  </form>
                )}
              </div>
            )}
          </div>

          {/* What the goods cost in euros: the deposit plus the rest, as actually paid. */}
          <div
            className={`flex items-baseline justify-between gap-3 rounded-lg border px-3 py-2 ${pagado ? "border-success/40 bg-success/[0.07]" : "border-white/[0.08]"}`}
          >
            <p className="text-sm text-ink-300">
              {pagado ? <span className="font-medium text-success">Total pagado en euros ✓</span> : "Total en euros"}{" "}
              {estimado && <span className="text-xs text-danger">(con el restante estimado)</span>}
            </p>
            <p className={`tabular text-xl font-semibold ${pagado ? "text-success" : "text-ink-100"}`}>
              {estimado && "≈ "}
              {formatMoneda((p.deposito ?? 0) + (restanteEur ?? 0), "EUR")}
            </p>
          </div>
          {/* Cost per unit: only once everything is paid, never estimated. */}
          {pagado && p.unidades ? (
            <div className="flex items-baseline justify-between gap-3 rounded-lg border border-success/40 bg-success/[0.07] px-3 py-2">
              <p className="text-sm font-medium text-success">Coste por unidad</p>
              <p className="tabular text-xl font-semibold text-success">{formatMoneda(((p.deposito ?? 0) + (p.restante ?? 0)) / p.unidades, "EUR")}</p>
            </div>
          ) : null}

          {p.notas && <p className="text-sm whitespace-pre-line text-ink-300">{p.notas}</p>}
          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
        </div>
      </article>
      {viendo && p[viendo] && (
        <Visor url={archivoUrl(viendo)} archivo={p[viendo]!} onCerrar={() => setViendo(null)} descargar={`${archivoUrl(viendo)}&descargar=1`} />
      )}
    </>
  );
}

/** In-app viewer for a receipt: the image, or the PDF in a frame. Esc or the background closes it. */
function Visor({ url, archivo, descargar, onCerrar }: { url: string; archivo: ArchivoPedido; descargar: string; onCerrar: () => void }) {
  useEffect(() => {
    const tecla = (e: KeyboardEvent) => e.key === "Escape" && onCerrar();
    window.addEventListener("keydown", tecla);
    return () => window.removeEventListener("keydown", tecla);
  }, [onCerrar]);
  const pdf = archivo.contentType === "application/pdf";
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={archivo.nombre}
      onClick={onCerrar}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex h-full max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-white/[0.1] bg-ink-900"
      >
        <div className="flex items-center gap-3 border-b border-white/[0.08] px-4 py-2.5">
          <p className="min-w-0 flex-1 truncate text-sm text-ink-100">{archivo.nombre}</p>
          <a href={descargar} className="text-xs text-ink-300 hover:text-ink-100">
            Descargar
          </a>
          <button onClick={onCerrar} aria-label="Cerrar" className="text-lg leading-none text-ink-400 hover:text-ink-100">
            ✕
          </button>
        </div>
        <div className="min-h-0 flex-1 bg-ink-950">
          {pdf ? (
            <iframe src={url} title={archivo.nombre} className="size-full" />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={url} alt={archivo.nombre} className="size-full object-contain" />
          )}
        </div>
      </div>
    </div>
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
      await pedir(`${API}/${p.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ unidades: valor }),
      });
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

/** New order, or editing one. The total is in dollars; the deposit and the rest, in euros as actually paid. */
function FormPedido({ pedido, onCerrar }: { pedido?: PedidoAlibaba; onCerrar: () => void }) {
  const router = useRouter();
  const [f, setF] = useState({
    nombre: pedido?.nombre ?? "",
    proveedor: pedido?.proveedor ?? "",
    fecha: pedido?.fecha ?? hoy(),
    moneda: "USD" as MonedaPedido,
    unidades: pedido?.unidades != null ? String(pedido.unidades) : "",
    total: pedido?.total != null ? String(pedido.total) : "",
    deposito: pedido?.deposito != null ? String(pedido.deposito) : "",
    restante: pedido?.restante != null ? String(pedido.restante) : "",
    notas: pedido?.notas ?? "",
  });
  const [estado, setEstado] = useState<{
    guardando: boolean;
    error: string | null;
  }>({ guardando: false, error: null });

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
      setEstado({
        guardando: false,
        error: err instanceof Error ? err.message : "No se pudo guardar",
      });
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
          <input
            inputMode="numeric"
            className={`${campo} tabular`}
            value={f.unidades}
            onChange={(e) => setF({ ...f, unidades: e.target.value.replace(/[^\d]/g, "") })}
            placeholder="Ej.: 1000"
          />
        </label>
        <label className={etiqueta}>
          Total del pedido (USD)
          <input inputMode="decimal" className={`${campo} tabular`} value={f.total} onChange={(e) => setF({ ...f, total: e.target.value })} placeholder="0 $" />
        </label>
        <label className={etiqueta}>
          <span className="text-success">Pagado (depósito) en €</span>
          <input
            inputMode="decimal"
            className={`${campo} tabular`}
            value={f.deposito}
            onChange={(e) => setF({ ...f, deposito: e.target.value })}
            placeholder="0 €"
          />
        </label>
        <label className={etiqueta}>
          <span className="text-danger">Restante por pagar en €</span>
          <input
            inputMode="decimal"
            className={`${campo} tabular`}
            value={f.restante}
            onChange={(e) => setF({ ...f, restante: e.target.value })}
            placeholder="Vacío = 70 % estimado"
          />
        </label>
        <label className={`${etiqueta} sm:col-span-2 lg:col-span-4`}>
          Notas
          <textarea className={`${campo} h-20 py-2`} value={f.notas} onChange={(e) => setF({ ...f, notas: e.target.value })} placeholder="Opcional" />
        </label>
      </div>
      <p className="text-xs text-ink-400">La foto y los comprobantes de pago se suben desde la tarjeta del pedido, una vez guardado.</p>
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
