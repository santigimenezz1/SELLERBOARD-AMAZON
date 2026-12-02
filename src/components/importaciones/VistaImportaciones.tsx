"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { DocumentoImportacion, ImportacionVista, TipoDocumento } from "@/lib/datos/importaciones";
import { formatMoneda, formatNumero } from "@/lib/format";
import { Bandera } from "@/components/Bandera";
import { Spinner } from "@/components/Spinner";

// Same names as the server's NOMBRES_DOCUMENTO (that module is server-only).
const DOCUMENTOS: { tipo: TipoDocumento; nombre: string; obligatorio: boolean }[] = [
  { tipo: "proveedor", nombre: "Factura del proveedor", obligatorio: true },
  { tipo: "aduanas", nombre: "Factura del agente de aduanas / DUA", obligatorio: true },
  { tipo: "pago", nombre: "Recibo del pago", obligatorio: true },
  { tipo: "agl", nombre: "Factura de AGL", obligatorio: true },
  { tipo: "otro", nombre: "Otros", obligatorio: false },
];
const MESES_TRIMESTRE = ["enero – marzo", "abril – junio", "julio – septiembre", "octubre – diciembre"];
const ESTADOS: Record<string, string> = {
  WORKING: "En preparación",
  READY_TO_SHIP: "Listo para enviar",
  SHIPPED: "Enviado",
  IN_TRANSIT: "En tránsito",
  DELIVERED: "Entregado",
  CHECKED_IN: "Registrado",
  RECEIVING: "Recibiendo",
  CLOSED: "Cerrado",
};

const tituloTrimestre = (t: string) => {
  const m = t.match(/^(\d{4})-T([1-4])$/);
  return m ? { titulo: `${m[2]}.º trimestre ${m[1]}`, meses: MESES_TRIMESTRE[Number(m[2]) - 1] } : { titulo: t, meses: "" };
};
const fecha = (s: string | null) => (s ? new Date(s).toLocaleDateString("es-ES", { day: "numeric", month: "short", year: "numeric" }) : "Sin fecha");
const faltanDe = (i: ImportacionVista) => DOCUMENTOS.filter((d) => d.obligatorio && !i.documentos.some((x) => x.tipo === d.tipo));

/** Imports by year and quarter (pick one), each with its papers; the accountant gets a quarter's ZIP. */
export function VistaImportaciones({ importaciones, soloLectura }: { importaciones: ImportacionVista[]; soloLectura: boolean }) {
  // The newest quarter with imports is shown first.
  const [elegido, setElegido] = useState(importaciones[0]?.trimestre ?? "");
  if (importaciones.length === 0)
    return <p className="rounded-xl border border-white/[0.06] bg-ink-900/70 px-4 py-6 text-center text-sm text-ink-400">Aún no hay importaciones: aparecen solas con los envíos a Amazon que salen desde China.</p>;

  const anios = [...new Set(importaciones.map((i) => i.trimestre.slice(0, 4)))].filter((a) => /^\d{4}$/.test(a)).sort().reverse();
  const sinFecha = importaciones.some((i) => i.trimestre === "Sin fecha");
  const anio = /^\d{4}/.test(elegido) ? elegido.slice(0, 4) : null;
  const resumen = (t: string) => {
    const lista = importaciones.filter((i) => i.trimestre === t);
    return { lista, faltan: lista.reduce((n, i) => n + faltanDe(i).length, 0), unidades: lista.reduce((n, i) => n + i.productos.reduce((m, p) => m + p.enviado, 0), 0) };
  };
  const pastilla = (activo: boolean) =>
    `inline-flex h-9 items-center gap-1.5 rounded-lg border px-3.5 text-sm transition-colors ${activo ? "border-accent-500/60 bg-accent-500/15 text-ink-100" : "border-white/[0.08] text-ink-400 hover:border-white/[0.2] hover:text-ink-100"}`;

  return (
    <div className="flex flex-col gap-5">
      {/* Year, then its four quarters. */}
      <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Año">
        {anios.map((a) => {
          const n = importaciones.filter((i) => i.trimestre.startsWith(a)).length;
          return (
            <button
              key={a}
              role="tab"
              aria-selected={anio === a}
              // Picking a year opens its newest quarter with imports.
              onClick={() => setElegido(importaciones.find((i) => i.trimestre.startsWith(a))!.trimestre)}
              className={pastilla(anio === a)}
            >
              <span className="font-semibold">{a}</span>
              <span className="text-xs text-ink-400">{n === 1 ? "1 importación" : `${n} importaciones`}</span>
            </button>
          );
        })}
        {sinFecha && (
          <button role="tab" aria-selected={elegido === "Sin fecha"} onClick={() => setElegido("Sin fecha")} className={pastilla(elegido === "Sin fecha")}>
            Sin fecha
          </button>
        )}
      </div>

      {anio && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="tablist" aria-label="Trimestre">
          {[1, 2, 3, 4].map((q) => {
            const t = `${anio}-T${q}`;
            const r = resumen(t);
            const activo = elegido === t;
            const vacio = r.lista.length === 0;
            return (
              <button
                key={t}
                role="tab"
                aria-selected={activo}
                disabled={vacio}
                onClick={() => setElegido(t)}
                className={`rounded-xl border px-3 py-2.5 text-left transition-colors disabled:cursor-default disabled:opacity-40 ${activo ? "border-accent-500/60 bg-accent-500/10" : "border-white/[0.08] bg-ink-900/60 enabled:hover:border-white/[0.2]"}`}
              >
                <p className={`text-sm font-semibold ${activo ? "text-accent-400" : "text-ink-100"}`}>{q}.º trimestre</p>
                <p className="text-xs text-ink-400">{MESES_TRIMESTRE[q - 1]}</p>
                <p className="mt-1 text-xs">
                  {vacio ? (
                    <span className="text-ink-600">Sin importaciones</span>
                  ) : (
                    <>
                      <span className="text-ink-300">{r.lista.length === 1 ? "1 importación" : `${r.lista.length} importaciones`}</span>
                      {" · "}
                      {r.faltan ? <span className="text-warning">faltan {r.faltan}</span> : <span className="text-success">completo</span>}
                    </>
                  )}
                </p>
              </button>
            );
          })}
        </div>
      )}

      {[elegido].map((t) => {
        const { lista, faltan, unidades } = resumen(t);
        const { titulo, meses } = tituloTrimestre(t);
        return (
          <section key={t}>
            <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold tracking-tight text-ink-100">
                  {titulo} <span className="text-sm font-normal text-ink-400">{meses}</span>
                </h2>
                <p className="text-xs text-ink-400">
                  {lista.length === 1 ? "1 importación" : `${lista.length} importaciones`} · {formatNumero(unidades)} unidades ·{" "}
                  {faltan ? <span className="text-warning">{faltan === 1 ? "falta 1 documento" : `faltan ${faltan} documentos`}</span> : <span className="text-success">documentación completa</span>}
                </p>
              </div>
              {/^\d{4}-T[1-4]$/.test(t) && (
                <a
                  href={`/api/importaciones/descargar?trimestre=${t}`}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent-500 px-3.5 text-sm font-medium text-ink-950 hover:bg-accent-400"
                >
                  ↓ Descargar trimestre (.zip)
                </a>
              )}
            </div>
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
              {lista.map((i) => (
                <TarjetaImportacion key={i.id} imp={i} soloLectura={soloLectura} />
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function TarjetaImportacion({ imp, soloLectura }: { imp: ImportacionVista; soloLectura: boolean }) {
  const faltan = faltanDe(imp);
  return (
    <article className={`flex flex-col overflow-hidden rounded-xl border bg-ink-900/80 shadow-soft ${faltan.length ? "border-warning/30" : "border-success/30"}`}>
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] px-4 py-3">
        <div>
          <p className="flex items-center gap-2 text-[15px] font-semibold text-ink-100">
            {imp.destino.codigoPais && <Bandera codigo={imp.destino.codigoPais} />}
            {fecha(imp.creado)} → {imp.destino.pais}
          </p>
          <p className="text-xs text-ink-400">
            {imp.id} · almacén {imp.centro} · desde {imp.paisOrigen === "CN" ? "China" : imp.paisOrigen}
          </p>
        </div>
        <span className="rounded-md border border-white/[0.08] px-2 py-0.5 text-xs text-ink-300">{ESTADOS[imp.estado] ?? imp.estado}</span>
      </header>

      <div className="space-y-1.5 px-4 pt-3 text-sm">
        {imp.productos.map((p) => (
          <div key={p.sku} className="flex items-baseline justify-between gap-3">
            <span className="min-w-0 truncate text-ink-300" title={p.titulo ?? p.sku}>
              <span className="font-medium text-ink-100">{p.sku}</span>
              {p.titulo && <span className="text-ink-400"> · {p.titulo}</span>}
            </span>
            <span className="tabular shrink-0 text-ink-100" title={`Enviadas ${p.enviado} · recibidas por Amazon ${p.recibido}`}>
              {formatNumero(p.enviado)} ud
            </span>
          </div>
        ))}
        {imp.costeAgl && (
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-ink-400">Coste AGL (cobrado por Amazon)</span>
            <span className="tabular text-ink-100">
              {formatMoneda(imp.costeAgl.total, imp.costeAgl.moneda)}
              {imp.costeAgl.moneda !== "EUR" && imp.costeAgl.euros != null && <span className="text-xs text-ink-400"> ≈ {formatMoneda(imp.costeAgl.euros, "EUR")}</span>}
            </span>
          </div>
        )}
      </div>

      <ul className="mt-3 flex-1 space-y-2 border-t border-white/[0.06] px-4 py-3">
        {DOCUMENTOS.map((d) => (
          <FilaDocumento key={d.tipo} imp={imp} tipo={d.tipo} nombre={d.nombre} obligatorio={d.obligatorio} documentos={imp.documentos.filter((x) => x.tipo === d.tipo)} soloLectura={soloLectura} />
        ))}
      </ul>
    </article>
  );
}

function FilaDocumento(props: { imp: ImportacionVista; tipo: TipoDocumento; nombre: string; obligatorio: boolean; documentos: DocumentoImportacion[]; soloLectura: boolean }) {
  const { imp, tipo, nombre, obligatorio, documentos, soloLectura } = props;
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const falta = obligatorio && documentos.length === 0;

  async function subir(archivos: FileList | null) {
    if (!archivos?.length) return;
    setOcupado(true);
    setError(null);
    try {
      for (const archivo of Array.from(archivos)) {
        const form = new FormData();
        form.set("archivo", archivo);
        form.set("tipo", tipo);
        const res = await fetch(`/api/importaciones/${imp.id}/documentos`, { method: "POST", body: form });
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) throw new Error(body.error ?? `Error ${res.status}`);
      }
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo subir");
    } finally {
      setOcupado(false);
      if (input.current) input.current.value = "";
    }
  }

  async function borrar(d: DocumentoImportacion) {
    if (!confirm(`¿Borrar «${d.nombre}»? No se puede deshacer.`)) return;
    setOcupado(true);
    setError(null);
    try {
      const res = await fetch(`/api/importaciones/${imp.id}/documentos/${d.id}`, { method: "DELETE" });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(body.error ?? `Error ${res.status}`);
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo borrar");
    } finally {
      setOcupado(false);
    }
  }

  return (
    <li>
      <div className="flex items-center justify-between gap-2">
        <span className={`text-sm ${falta ? "text-warning" : "text-ink-300"}`}>
          {falta ? "⚠" : documentos.length ? <span className="text-success">✓</span> : "·"} {nombre}
          {falta && <span className="ml-1 text-xs">(falta)</span>}
        </span>
        {!soloLectura && (
          <>
            <input ref={input} type="file" accept="image/*,application/pdf" multiple hidden onChange={(e) => subir(e.target.files)} />
            <button
              onClick={() => input.current?.click()}
              disabled={ocupado}
              className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md border border-white/[0.1] px-2 text-xs text-ink-300 hover:border-white/[0.2] hover:text-ink-100 disabled:opacity-50"
            >
              {ocupado ? <Spinner tamano="sm" /> : "+"} Subir
            </button>
          </>
        )}
      </div>
      {documentos.length > 0 && (
        <ul className="mt-1 space-y-1 pl-5">
          {documentos.map((d) => (
            <li key={d.id} className="flex items-center justify-between gap-2 text-xs">
              <a href={`/api/importaciones/${imp.id}/documentos/${d.id}`} target="_blank" rel="noopener noreferrer" className="min-w-0 truncate text-accent-400 hover:underline" title={d.nombre}>
                {d.contentType === "application/pdf" ? "📄" : "🖼"} {d.nombre}
              </a>
              {!soloLectura && (
                <button onClick={() => borrar(d)} disabled={ocupado} aria-label={`Borrar ${d.nombre}`} className="shrink-0 px-1 text-ink-600 hover:text-danger disabled:opacity-50">
                  ×
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {error && <p className="mt-1 pl-5 text-xs text-danger">{error}</p>}
    </li>
  );
}
