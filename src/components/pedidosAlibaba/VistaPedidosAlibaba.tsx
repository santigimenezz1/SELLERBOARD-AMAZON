"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { ArchivoPedido, CampoParte, ParteAlibaba, PedidoAlibaba } from "@/lib/datos/pedidosAlibaba";
import { Spinner } from "@/components/Spinner";

const API = "/api/pedidos-alibaba";
const hoy = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Madrid" });
const fecha = (f: string) => new Date(`${f}T12:00:00`).toLocaleDateString("es-ES", { day: "numeric", month: "short", year: "numeric" });
/** Amounts written with the currency code after them: «1.400,00 USD», «918,04 EUR». */
const formatMoneda = (v: number, m: string) => `${v.toLocaleString("es-ES", { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: "always" })} ${m}`;
const dinero = (v: number | null, m: string) => (v === null ? "—" : formatMoneda(v, m));
const redondo = (v: number) => Math.round(v * 100) / 100;

async function pedir(url: string, init: RequestInit) {
  const res = await fetch(url, init);
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new Error(body.error ?? `Error ${res.status}`);
  return body;
}
const json = (method: string, body: unknown): RequestInit => ({ method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

/** Share of the total paid when the goods are finished, estimated until the real amount in euros is typed. */
const PARTE_RESTANTE = 0.7;

/** A part's money in euros: the rest is the real amount once typed, until then 70 % of its dollar total at Wise's rate. */
function cuentas(x: ParteAlibaba, usdEur: number) {
  const pagado = x.restantePagado;
  const estimado = !pagado && x.restante === null && x.total !== null;
  const restanteEur = x.restante ?? (estimado ? redondo(x.total! * PARTE_RESTANTE * usdEur) : null);
  return { pagado, estimado, restanteEur, totalEur: (x.deposito ?? 0) + (restanteEur ?? 0) };
}

/** A file being shown in the in-app viewer. */
type Viendo = { url: string; archivo: ArchivoPedido };

/** Production orders with suppliers: photo, units and one or more parts (separate orders or suppliers). */
export function VistaPedidosAlibaba({ pedidos, soloLectura, usdEur }: { pedidos: PedidoAlibaba[]; soloLectura: boolean; usdEur: number }) {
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
            <TarjetaPedido key={p.id} p={p} soloLectura={soloLectura} usdEur={usdEur} />
          ))}
        </div>
      )}
    </div>
  );
}

function TarjetaPedido({ p, soloLectura, usdEur }: { p: PedidoAlibaba; soloLectura: boolean; usdEur: number }) {
  const router = useRouter();
  const [editando, setEditando] = useState(false);
  const [anadiendo, setAnadiendo] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<"imagen" | "borrar" | null>(null);
  const [viendo, setViendo] = useState<Viendo | null>(null);
  const foto = useRef<HTMLInputElement>(null);

  async function subirFoto(archivo: File | undefined) {
    if (!archivo) return;
    setOcupado("imagen");
    setError(null);
    try {
      const form = new FormData();
      form.set("archivo", archivo);
      await pedir(`${API}/${p.id}/archivo/imagen`, { method: "POST", body: form });
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo subir");
    } finally {
      setOcupado(null);
    }
  }

  async function borrar() {
    if (!confirm(`¿Borrar el pedido «${p.nombre}» con todas sus partes, su foto y sus documentos? No se puede deshacer.`)) return;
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

  // The order adds up its parts: paid only when every part is.
  const partes = p.partes.map((x) => ({ x, c: cuentas(x, usdEur) }));
  const pagado = partes.every(({ c }) => c.pagado);
  const estimado = partes.some(({ c }) => c.estimado);
  const totalEur = partes.reduce((s, { c }) => s + c.totalEur, 0);
  const totalUsd = p.partes.reduce((s, x) => s + (x.total ?? 0), 0);
  const varias = p.partes.length > 1;

  return (
    <>
      {/* Red border until the whole order is paid; green once it is. */}
      <article className={`flex flex-col gap-4 rounded-2xl border-2 bg-ink-900/70 p-4 sm:flex-row ${pagado ? "border-success/60" : "border-danger/60"}`}>
        {/* Photo: click to add or replace it. */}
        <div className="shrink-0">
          <input ref={foto} type="file" accept="image/*" className="hidden" onChange={(e) => (subirFoto(e.target.files?.[0]), (e.target.value = ""))} />
          <button
            type="button"
            disabled={soloLectura || ocupado !== null}
            onClick={() => foto.current?.click()}
            title={p.imagen ? "Cambiar la foto" : "Añadir una foto"}
            className="flex size-28 items-center justify-center overflow-hidden rounded-xl border border-dashed border-white/[0.12] bg-white/[0.03] text-xs text-ink-400 hover:border-accent-500/60 hover:text-ink-100"
          >
            {ocupado === "imagen" ? (
              <Spinner tamano="sm" />
            ) : p.imagen ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={`${API}/${p.id}/archivo/imagen?v=${p.imagen.id}`} alt={p.nombre} className="size-full bg-white object-contain" />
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
                {varias && <span className="rounded bg-accent-500/15 px-1.5 py-0.5 text-[11px] font-semibold text-accent-400">{p.partes.length} PARTES</span>}
              </div>
              <p className="text-xs text-ink-400">{fecha(p.fecha)}</p>
            </div>
            {/* The whole order's total in dollars (all its parts), big at the top. */}
            <div className="ml-auto text-right">
              <p className="text-[11px] font-semibold tracking-wide text-ink-400">TOTAL DEL PEDIDO (USD)</p>
              <p className="tabular text-3xl leading-tight font-bold text-success">{formatMoneda(totalUsd, "USD")}</p>
            </div>
            {!soloLectura && (
              <div className="flex gap-3 self-start text-xs">
                <button onClick={() => setEditando(true)} className="text-ink-400 hover:text-ink-100">
                  Editar
                </button>
                <button onClick={borrar} disabled={ocupado !== null} className="text-ink-400 hover:text-danger">
                  {ocupado === "borrar" ? "Borrando…" : "Borrar"}
                </button>
              </div>
            )}
          </div>

          {partes.map(({ x, c }, i) => (
            <BloqueParte key={x.id} p={p} parte={x} c={c} numero={i + 1} varias={varias} soloLectura={soloLectura} onVer={setViendo} />
          ))}

          {!soloLectura &&
            (anadiendo ? (
              <FormParte p={p} onCerrar={() => setAnadiendo(false)} />
            ) : (
              <button
                onClick={() => setAnadiendo(true)}
                className="w-fit rounded-lg border border-dashed border-white/[0.15] px-3 py-1.5 text-xs text-ink-300 hover:border-accent-500/60 hover:text-ink-100"
              >
                + Añadir otro pedido o proveedor
              </button>
            ))}

          {/* What the goods cost: every part's deposit plus its rest, as actually paid. */}
          <div className={`flex flex-col gap-1 rounded-lg border px-3 py-2 ${pagado ? "border-success/40 bg-success/[0.07]" : "border-white/[0.08]"}`}>
            {varias && (
              <div className="flex items-baseline justify-between gap-3 text-sm text-ink-300">
                <span>Total de las {p.partes.length} partes (USD)</span>
                <span className="tabular font-semibold text-ink-100">{formatMoneda(totalUsd, "USD")}</span>
              </div>
            )}
            <div className="flex items-baseline justify-between gap-3">
              <p className="text-sm text-ink-300">
                {pagado ? <span className="font-medium text-success">Total pagado en euros ✓</span> : "Total en euros"}{" "}
                {estimado && <span className="text-xs text-danger">(con restante estimado)</span>}
              </p>
              <p className={`tabular text-xl font-semibold ${pagado ? "text-success" : "text-ink-100"}`}>
                {estimado && "≈ "}
                {formatMoneda(totalEur, "EUR")}
              </p>
            </div>
          </div>
          {/* Cost per unit: only once everything is paid, never estimated. */}
          {pagado && p.unidades ? (
            <div className="flex items-baseline justify-between gap-3 rounded-lg border border-success/40 bg-success/[0.07] px-3 py-2">
              <p className="text-sm font-medium text-success">Coste por unidad</p>
              <p className="tabular text-xl font-semibold text-success">{formatMoneda(totalEur / p.unidades, "EUR")}</p>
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
      {viendo && <Visor url={viendo.url} archivo={viendo.archivo} onCerrar={() => setViendo(null)} />}
    </>
  );
}

/** One part: its supplier, the dollar total with the Alibaba screenshot, the deposit and the rest with their receipts. */
function BloqueParte({
  p,
  parte,
  c,
  numero,
  varias,
  soloLectura,
  onVer,
}: {
  p: PedidoAlibaba;
  parte: ParteAlibaba;
  c: ReturnType<typeof cuentas>;
  numero: number;
  varias: boolean;
  soloLectura: boolean;
  onVer: (v: Viendo) => void;
}) {
  const router = useRouter();
  const [editando, setEditando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [subiendo, setSubiendo] = useState<CampoParte | null>(null);
  // Marking the rest as paid: asks for the real amount in euros first.
  const [pago, setPago] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const inputs = { documentoPedido: useRef<HTMLInputElement>(null), comprobante: useRef<HTMLInputElement>(null), comprobanteRestante: useRef<HTMLInputElement>(null) };
  const base = `${API}/${p.id}/partes/${parte.id}`;
  const url = (campo: CampoParte) => `${API}/${p.id}/archivo/${campo}?parte=${parte.id}&v=${parte[campo]?.id ?? ""}`;

  async function guardar(cuerpo: Record<string, unknown>) {
    setGuardando(true);
    setError(null);
    try {
      await pedir(base, json("PATCH", cuerpo));
      setPago(null);
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo guardar");
    } finally {
      setGuardando(false);
    }
  }

  async function subir(campo: CampoParte, archivo: File | undefined) {
    if (!archivo) return;
    setSubiendo(campo);
    setError(null);
    try {
      const form = new FormData();
      form.set("archivo", archivo);
      await pedir(url(campo), { method: "POST", body: form });
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo subir");
    } finally {
      setSubiendo(null);
    }
  }

  async function quitar() {
    if (!confirm(`¿Quitar la parte ${numero}${parte.proveedor ? ` (${parte.proveedor})` : ""} con sus documentos? No se puede deshacer.`)) return;
    try {
      await pedir(base, { method: "DELETE" });
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo quitar");
    }
  }

  if (editando) return <FormParte p={p} parte={parte} onCerrar={() => setEditando(false)} />;

  /** A document's links: view it here, download it, upload or replace it. */
  const documento = (campo: CampoParte) => {
    const a = parte[campo];
    const captura = campo === "documentoPedido";
    return (
      <>
        <input ref={inputs[campo]} type="file" accept="image/*,application/pdf" className="hidden" onChange={(e) => (subir(campo, e.target.files?.[0]), (e.target.value = ""))} />
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px]">
          {a ? (
            <>
              <button onClick={() => onVer({ url: url(campo), archivo: a })} className="font-semibold text-success hover:underline">
                ✓ Ver
              </button>
              <a href={`${url(campo)}&descargar=1`} className="text-ink-300 hover:text-ink-100 hover:underline">
                Descargar
              </a>
            </>
          ) : (
            <span className="text-ink-400">{captura ? "Sin captura" : "Sin comprobante"}</span>
          )}
          {!soloLectura && (
            <button onClick={() => inputs[campo].current?.click()} disabled={subiendo !== null} className="text-ink-400 hover:text-ink-100">
              {subiendo === campo ? "Subiendo…" : a ? "Cambiar" : captura ? "Subir captura" : "Subir comprobante"}
            </button>
          )}
        </div>
      </>
    );
  };

  return (
    // Each part shows on its own: a red or green line on the left says whether it is paid.
    <section className={`flex flex-col gap-2 rounded-xl border-l-4 bg-white/[0.02] py-2 pr-2 pl-3 ${c.pagado ? "border-success/70" : "border-danger/70"}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm text-ink-100">
          {varias && <span className="mr-1.5 font-semibold text-accent-400">Parte {numero} ·</span>}
          <span className="text-ink-400">Proveedor:</span> <span className="font-medium">{parte.proveedor || "—"}</span>
          {c.pagado && <span className="ml-2 text-xs font-semibold text-success">PAGADA ✓</span>}
        </p>
        {!soloLectura && (
          <div className="flex gap-3 text-xs">
            <button onClick={() => setEditando(true)} className="text-ink-400 hover:text-ink-100">
              Editar parte
            </button>
            {varias && (
              <button onClick={quitar} className="text-ink-400 hover:text-danger">
                Quitar
              </button>
            )}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <div className="rounded-lg bg-white/[0.03] px-3 py-2">
          <p className="text-[11px] text-ink-400">Total del pedido (USD)</p>
          <p className="tabular text-lg font-semibold text-ink-100">{dinero(parte.total, "USD")}</p>
          {documento("documentoPedido")}
        </div>
        <div className="rounded-lg bg-success/[0.07] px-3 py-2">
          <p className="text-[11px] text-ink-400">Pagado (depósito) en EUR</p>
          <p className="tabular text-lg font-semibold text-success">{dinero(parte.deposito, "EUR")}</p>
          {documento("comprobante")}
        </div>
        {c.pagado ? (
          <div className="rounded-lg bg-success/[0.07] px-3 py-2">
            <p className="text-[11px] text-ink-400">
              Restante <span className="font-semibold text-success">· PAGADO ✓</span>
            </p>
            <p className="tabular text-lg font-semibold text-success">{dinero(parte.restante, "EUR")}</p>
            {documento("comprobanteRestante")}
            {!soloLectura && (
              <button onClick={() => guardar({ restantePagado: false })} disabled={guardando} className="mt-0.5 text-[11px] text-ink-400 hover:text-ink-100">
                Deshacer
              </button>
            )}
          </div>
        ) : (
          <div className="rounded-lg bg-danger/[0.08] px-3 py-2">
            <p className="text-[11px] text-ink-400">Restante por pagar en EUR {c.estimado && <span className="font-semibold text-danger">· ESTIMADO</span>}</p>
            {pago === null ? (
              <>
                <p className="tabular text-lg font-semibold text-danger">
                  {c.estimado && "≈ "}
                  {dinero(c.restanteEur, "EUR")}
                </p>
                {!soloLectura && (
                  <button
                    onClick={() => setPago(c.restanteEur !== null ? String(c.restanteEur) : "")}
                    className="mt-1 inline-flex h-7 items-center rounded-md bg-success/15 px-2.5 text-xs font-semibold text-success hover:bg-success/25"
                  >
                    ✓ Marcar como pagado
                  </button>
                )}
                {documento("comprobanteRestante")}
              </>
            ) : (
              <form onSubmit={(e) => (e.preventDefault(), guardar({ restante: pago, restantePagado: true }))} className="mt-1 flex flex-col gap-1.5">
                <span className="text-[11px] text-ink-300">¿Cuánto pagaste en EUR?</span>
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
                    disabled={guardando || pago.trim() === ""}
                    className="inline-flex h-7 items-center gap-1.5 rounded-md bg-success px-2.5 text-xs font-semibold text-ink-950 disabled:opacity-60"
                  >
                    {guardando && <Spinner tamano="sm" />}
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

      {varias && (
        <p className="text-right text-xs text-ink-400">
          Subtotal parte {numero}:{" "}
          <span className={`tabular font-semibold ${c.pagado ? "text-success" : "text-ink-100"}`}>
            {c.estimado && "≈ "}
            {formatMoneda(c.totalEur, "EUR")}
          </span>
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </section>
  );
}

/** In-app viewer for a document: the image, or the PDF in a frame. Esc or the background closes it. */
function Visor({ url, archivo, onCerrar }: { url: string; archivo: ArchivoPedido; onCerrar: () => void }) {
  useEffect(() => {
    const tecla = (e: KeyboardEvent) => e.key === "Escape" && onCerrar();
    window.addEventListener("keydown", tecla);
    return () => window.removeEventListener("keydown", tecla);
  }, [onCerrar]);
  const pdf = archivo.contentType === "application/pdf";
  return (
    <div role="dialog" aria-modal="true" aria-label={archivo.nombre} onClick={onCerrar} className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4">
      <div onClick={(e) => e.stopPropagation()} className="flex h-full max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-white/[0.1] bg-ink-900">
        <div className="flex items-center gap-3 border-b border-white/[0.08] px-4 py-2.5">
          <p className="min-w-0 flex-1 truncate text-sm text-ink-100">{archivo.nombre}</p>
          <a href={`${url}&descargar=1`} className="text-xs text-ink-300 hover:text-ink-100">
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

/** «UNIDADES: 1000» next to the title: typed in place, saved when leaving the field. */
function CampoUnidades({ p, soloLectura }: { p: PedidoAlibaba; soloLectura: boolean }) {
  const router = useRouter();
  const inicial = p.unidades != null ? String(p.unidades) : "";
  const [valor, setValor] = useState(inicial);
  const [estado, setEstado] = useState<"" | "guardando" | "error">("");

  async function guardar() {
    if (valor === inicial) return;
    setEstado("guardando");
    try {
      await pedir(`${API}/${p.id}`, json("PATCH", { unidades: valor }));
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

const CAMPO = "h-9 w-full rounded-lg border border-white/[0.08] bg-ink-950/60 px-3 text-sm text-ink-100 outline-none focus:border-accent-500/60";
const ETIQUETA = "flex flex-col gap-1 text-xs text-ink-400";

type DatosParte = { proveedor: string; total: string; deposito: string; restante: string };
const datosParte = (x?: ParteAlibaba): DatosParte => ({
  proveedor: x?.proveedor ?? "",
  total: x?.total != null ? String(x.total) : "",
  deposito: x?.deposito != null ? String(x.deposito) : "",
  restante: x?.restante != null ? String(x.restante) : "",
});

/** The part's fields: supplier, dollar total, and the deposit and rest in euros. */
function CamposParte({ d, onCambio }: { d: DatosParte; onCambio: (d: DatosParte) => void }) {
  return (
    <>
      <label className={ETIQUETA}>
        Proveedor
        <input className={CAMPO} value={d.proveedor} onChange={(e) => onCambio({ ...d, proveedor: e.target.value })} placeholder="Ej.: Shenzhen XX Co." />
      </label>
      <label className={ETIQUETA}>
        Total del pedido (USD)
        <input inputMode="decimal" className={`${CAMPO} tabular`} value={d.total} onChange={(e) => onCambio({ ...d, total: e.target.value })} placeholder="0 USD" />
      </label>
      <label className={ETIQUETA}>
        <span className="text-success">Pagado (depósito) en EUR</span>
        <input inputMode="decimal" className={`${CAMPO} tabular`} value={d.deposito} onChange={(e) => onCambio({ ...d, deposito: e.target.value })} placeholder="0 EUR" />
      </label>
      <label className={ETIQUETA}>
        <span className="text-danger">Restante por pagar en EUR</span>
        <input
          inputMode="decimal"
          className={`${CAMPO} tabular`}
          value={d.restante}
          onChange={(e) => onCambio({ ...d, restante: e.target.value })}
          placeholder="Vacío = 70 % estimado"
        />
      </label>
    </>
  );
}

function Botones({ guardando, error, texto, onCerrar }: { guardando: boolean; error: string | null; texto: string; onCerrar: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <button
        type="submit"
        disabled={guardando}
        className="inline-flex h-9 items-center gap-2 rounded-lg bg-accent-500 px-3.5 text-sm font-medium text-ink-950 hover:bg-accent-400 disabled:opacity-70"
      >
        {guardando && <Spinner tamano="sm" />}
        {texto}
      </button>
      <button type="button" onClick={onCerrar} className="text-sm text-ink-400 hover:text-ink-100">
        Cancelar
      </button>
      {error && (
        <span role="alert" className="text-sm text-danger">
          {error}
        </span>
      )}
    </div>
  );
}

/** Saves through the API and refreshes the page; keeps the error on screen. */
function useGuardar(onCerrar: () => void) {
  const router = useRouter();
  const [estado, setEstado] = useState<{ guardando: boolean; error: string | null }>({ guardando: false, error: null });
  async function enviar(url: string, init: RequestInit) {
    setEstado({ guardando: true, error: null });
    try {
      await pedir(url, init);
      router.refresh();
      onCerrar();
    } catch (err) {
      setEstado({ guardando: false, error: err instanceof Error ? err.message : "No se pudo guardar" });
    }
  }
  return { ...estado, enviar };
}

/** New order (with its first part), or editing an order's own fields. */
function FormPedido({ pedido, onCerrar }: { pedido?: PedidoAlibaba; onCerrar: () => void }) {
  const [f, setF] = useState({
    nombre: pedido?.nombre ?? "",
    fecha: pedido?.fecha ?? hoy(),
    unidades: pedido?.unidades != null ? String(pedido.unidades) : "",
    notas: pedido?.notas ?? "",
  });
  // A new order can be made of several parts (separate orders or suppliers) from the start.
  const [partes, setPartes] = useState([datosParte()]);
  const { guardando, error, enviar } = useGuardar(onCerrar);

  return (
    <form
      onSubmit={(e) => (e.preventDefault(), enviar(pedido ? `${API}/${pedido.id}` : API, json(pedido ? "PATCH" : "POST", pedido ? f : { ...f, partes })))}
      className="flex flex-col gap-4 rounded-2xl border border-accent-500/30 bg-ink-900/70 p-4"
    >
      <h3 className="text-base font-semibold text-ink-100">{pedido ? "Editar pedido" : "Nuevo pedido"}</h3>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className={`${ETIQUETA} sm:col-span-2`}>
          Pedido
          <input className={CAMPO} value={f.nombre} onChange={(e) => setF({ ...f, nombre: e.target.value })} placeholder="Ej.: Alfombra" required autoFocus />
        </label>
        <label className={ETIQUETA}>
          Fecha
          <input type="date" className={CAMPO} value={f.fecha} onChange={(e) => setF({ ...f, fecha: e.target.value })} required />
        </label>
        <label className={ETIQUETA}>
          Unidades (todas las partes)
          <input inputMode="numeric" className={`${CAMPO} tabular`} value={f.unidades} onChange={(e) => setF({ ...f, unidades: e.target.value.replace(/[^\d]/g, "") })} placeholder="Ej.: 1000" />
        </label>
        {!pedido &&
          partes.map((d, i) => (
            <div key={i} className="grid grid-cols-1 gap-3 rounded-xl border-l-4 border-accent-500/60 bg-white/[0.02] py-2 pr-2 pl-3 sm:col-span-2 sm:grid-cols-2 lg:col-span-4 lg:grid-cols-4">
              <div className="flex items-center justify-between sm:col-span-2 lg:col-span-4">
                <p className="text-xs font-semibold text-accent-400">{partes.length > 1 ? `Parte ${i + 1}` : "Proveedor y pagos"}</p>
                {partes.length > 1 && (
                  <button type="button" onClick={() => setPartes(partes.filter((_, j) => j !== i))} className="text-xs text-ink-400 hover:text-danger">
                    Quitar
                  </button>
                )}
              </div>
              <CamposParte d={d} onCambio={(n) => setPartes(partes.map((x, j) => (j === i ? n : x)))} />
            </div>
          ))}
        {!pedido && partes.length < 10 && (
          <button
            type="button"
            onClick={() => setPartes([...partes, datosParte()])}
            className="w-fit rounded-lg border border-dashed border-white/[0.15] px-3 py-1.5 text-xs text-ink-300 hover:border-accent-500/60 hover:text-ink-100 sm:col-span-2 lg:col-span-4"
          >
            + Añadir otra parte / proveedor
          </button>
        )}
        <label className={`${ETIQUETA} sm:col-span-2 lg:col-span-4`}>
          Notas
          <textarea className={`${CAMPO} h-20 py-2`} value={f.notas} onChange={(e) => setF({ ...f, notas: e.target.value })} placeholder="Opcional" />
        </label>
      </div>
      {!pedido && <p className="text-xs text-ink-400">La foto, la captura de Alibaba y los comprobantes se suben desde la tarjeta del pedido, una vez guardado.</p>}
      <Botones guardando={guardando} error={error} texto={pedido ? "Guardar cambios" : "Crear pedido"} onCerrar={onCerrar} />
    </form>
  );
}

/** Adding another part to an order (another separate order or supplier), or editing one. */
function FormParte({ p, parte, onCerrar }: { p: PedidoAlibaba; parte?: ParteAlibaba; onCerrar: () => void }) {
  const [d, setD] = useState(datosParte(parte));
  const { guardando, error, enviar } = useGuardar(onCerrar);
  return (
    <form
      onSubmit={(e) => (e.preventDefault(), enviar(parte ? `${API}/${p.id}/partes/${parte.id}` : `${API}/${p.id}/partes`, json(parte ? "PATCH" : "POST", d)))}
      className="flex flex-col gap-3 rounded-xl border border-accent-500/30 bg-ink-950/40 p-3"
    >
      <h4 className="text-sm font-semibold text-ink-100">{parte ? "Editar parte" : `Parte ${p.partes.length + 1}: otro pedido o proveedor`}</h4>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <CamposParte d={d} onCambio={setD} />
      </div>
      <Botones guardando={guardando} error={error} texto={parte ? "Guardar parte" : "Añadir parte"} onCerrar={onCerrar} />
    </form>
  );
}
