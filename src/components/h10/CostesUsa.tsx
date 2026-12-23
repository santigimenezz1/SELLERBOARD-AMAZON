"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Spinner } from "@/components/Spinner";
import { rentabilidadPais } from "@/lib/datos/h10Rentabilidad";
import { SUPUESTOS_INICIALES, type EstudioH10, type PalabrasMercado, type SupuestosRentabilidad } from "@/lib/datos/h10Tipos";
import { formatMoneda } from "@/lib/format";
import { Tarjeta } from "./comun";

const texto = (v: number | undefined) => (v ? String(v).replace(".", ",") : "");
const leer = (s: string) => {
  const v = Number(s.replace(",", "."));
  return Number.isFinite(v) && v > 0 ? v : 0;
};

/**
 * «Números» of a United States study: your box and costs, and what's left per unit. The app's rate cards and
 * calculator are European, so Amazon's fee is the median of the competitors in the Xray.
 */
export function CostesUsa({ estudio, palabras }: { estudio: EstudioH10; palabras?: PalabrasMercado }) {
  const router = useRouter();
  const s = estudio.supuestos ?? SUPUESTOS_INICIALES;
  const propios = s.costeFabrica !== SUPUESTOS_INICIALES.costeFabrica || s.envioUnidad !== SUPUESTOS_INICIALES.envioUnidad;
  const m = estudio.mercados.find((x) => x.codigoPais === "US");
  const [c, setC] = useState({
    fabrica: propios ? texto(s.costeFabrica) : "",
    envio: propios ? texto(s.envioUnidad) : "",
    precio: texto(s.precios?.US),
    largo: texto(s.miCaja?.largo),
    ancho: texto(s.miCaja?.ancho),
    alto: texto(s.miCaja?.alto),
    peso: texto(s.miCaja?.peso),
  });
  const [estado, setEstado] = useState<"" | "guardando" | "ok" | "error">("");
  const caja = { largo: leer(c.largo), ancho: leer(c.ancho), alto: leer(c.alto), peso: leer(c.peso) };
  const conCostes = leer(c.fabrica) > 0;
  const nuevos: SupuestosRentabilidad = {
    ...s,
    ...(conCostes && { costeFabrica: leer(c.fabrica), envioUnidad: leer(c.envio) }),
    ...(Object.values(caja).some((v) => v > 0) && { miCaja: caja }),
    precios: leer(c.precio) ? { US: leer(c.precio) } : {},
  };
  const r = m && conCostes ? rentabilidadPais(estudio, m, palabras, nuevos) : null;

  const guardar = async () => {
    setEstado("guardando");
    const res = await fetch(`/api/h10/estudios/${estudio.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ supuestos: nuevos }) }).catch(() => null);
    setEstado(res?.ok ? "ok" : "error");
    if (res?.ok) router.refresh();
  };
  const campo = (clave: keyof typeof c, etiqueta: string, unidad: string) => (
    <label className="flex flex-col gap-1 text-xs text-ink-400">
      {etiqueta}
      <span className="flex items-center rounded-lg border border-white/[0.08] bg-ink-950/60 focus-within:border-accent-500/60">
        <input
          inputMode="decimal"
          value={c[clave]}
          placeholder="0"
          onChange={(e) => {
            setEstado("");
            setC({ ...c, [clave]: e.target.value.replace(/[^\d.,]/g, "") });
          }}
          className="tabular h-9 w-full min-w-0 bg-transparent px-3 text-sm text-ink-100 outline-none"
        />
        <span className="pr-3 text-ink-500">{unidad}</span>
      </span>
    </label>
  );
  const d = r?.desglose;
  const filas: [string, number, string?][] =
    r && d
      ? [
          ["Comisión de Amazon", d.comision, r.entradas.comisionPct.fuente],
          ["Tarifa FBA", d.tarifaFba, r.entradas.tarifaFba.fuente],
          ["Almacenamiento", d.almacenamiento, r.entradas.almacenamientoMes.fuente],
          ["Publicidad", d.publicidad, r.entradas.pujaPpc.fuente],
          ["Devoluciones", d.devoluciones],
          ["Producto y envío", d.producto, "Tus costes"],
        ]
      : [];
  return (
    <div className="flex flex-col gap-4">
      <Tarjeta titulo="Tu caja y tus costes para Estados Unidos" subtitulo="En euros. Son solo de este estudio: no cambian los de Europa.">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {campo("fabrica", "Precio de fábrica", "€")}
          {campo("envio", "Envío y aduana por unidad", "€")}
          {campo("precio", "Tu precio de venta (opcional)", "€")}
          <span className="hidden sm:block" />
          {campo("largo", "Largo de la caja", "cm")}
          {campo("ancho", "Ancho", "cm")}
          {campo("alto", "Alto", "cm")}
          {campo("peso", "Peso", "kg")}
        </div>
        <div className="mt-3 flex items-center gap-3">
          <button onClick={() => void guardar()} disabled={estado === "guardando"} className="inline-flex h-9 items-center gap-2 rounded-lg bg-accent-500 px-3.5 text-sm font-medium text-ink-950 hover:bg-accent-400 disabled:opacity-60">
            {estado === "guardando" && <Spinner tamano="sm" />}
            Guardar
          </button>
          {estado === "ok" && <span className="text-xs text-success">Guardado</span>}
          {estado === "error" && <span className="text-xs text-danger">No se pudo guardar: comprueba la conexión y vuelve a intentarlo</span>}
        </div>
      </Tarjeta>
      <Tarjeta titulo="Lo que te queda por unidad" subtitulo="Estimación con tu Xray de Estados Unidos: la app no tiene las tarifas oficiales de allí.">
        {r && d ? (
          <ul className="tabular max-w-xl divide-y divide-white/[0.05] text-sm">
            <li className="flex justify-between gap-3 py-1.5 font-medium text-ink-100">
              <span>
                Precio de venta <span className="text-xs font-normal text-ink-500">· {r.entradas.precio.fuente}</span>
              </span>
              {formatMoneda(d.precio, "EUR")}
            </li>
            {filas.map(([t, v, fuente]) => (
              <li key={t} className="flex justify-between gap-3 py-1.5 text-ink-300">
                <span>
                  {t} {fuente && <span className="text-xs text-ink-500">· {fuente}</span>}
                </span>
                −{formatMoneda(v, "EUR")}
              </li>
            ))}
            <li className={`flex justify-between gap-3 py-2 text-base font-semibold ${d.beneficio >= 0 ? "text-success" : "text-danger"}`}>
              <span>Beneficio</span>
              {formatMoneda(d.beneficio, "EUR")}
            </li>
          </ul>
        ) : (
          <p className="text-sm text-ink-400">{m ? "Pon tu precio de fábrica para verlo." : "Sube primero el Xray de Estados Unidos en «Archivos»."}</p>
        )}
      </Tarjeta>
    </div>
  );
}
