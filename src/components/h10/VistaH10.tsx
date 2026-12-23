"use client";

import { Fragment, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Spinner } from "@/components/Spinner";
import { PestanaDatos } from "./PestanaDatos";
import { DatosAmazon } from "./DatosAmazon";
import { TamanoMercado } from "./TamanoMercado";
import { cajaCompleta, rentabilidadPais } from "@/lib/datos/h10Rentabilidad";
import { conAmazon, nombreZona, type ZonaH10 } from "@/lib/datos/h10Tipos";
import type { ArchivoH10, CodigoPais, EstudioH10, MercadoXray, PalabrasMercado } from "@/lib/datos/h10Tipos";
import { asinsParaCerebro, mismaBusqueda, xrayDesdeTitulos, xraySecundarias, analizarResenas, clasificarPalabra, cambioAEur, informeFinal, marcasDelEstudio, nombrePais, notaProducto, posicionesDeRivales, rangosDePrecio, resumirEstudio, type AnalisisMercado } from "@/lib/datos/h10Analisis";
import { Bandera } from "@/components/Bandera";
import { Barras, euros, Nota, Pais, ProveedorPais, Tarjeta, usePaisEstudio } from "./comun";
import { enlaceAmazon } from "@/lib/datos/h10Enlaces";
import { Markdown } from "@/components/chat/Markdown";
import { PestanaPalabras } from "./PestanaPalabras";
import { PestanaResenas } from "./PestanaResenas";
import { InformeEstrategico } from "./InformeEstrategico";
import { revisarDatos } from "@/lib/datos/h10Calidad";
import { PrediccionRealidad } from "./PrediccionRealidad";
import { PestanaListings } from "./PestanaListings";
import { PestanaAgentes } from "./PestanaAgentes";
import { PestanaMejoras } from "./PestanaMejoras";
import { PestanaLanzamiento, usePalabrasLanzamiento } from "./PestanaLanzamiento";
import { QueKitLanzar } from "./QueKitLanzar";
import { useListingPropio } from "./ListingPropio";
import { PestanaKits, type VentasMercado } from "./PestanaKits";
import { PestanaTarifasFba } from "./PestanaTarifasFba";
import { PrecioPorMercado } from "./PrecioPorMercado";
import { CostesUsa } from "./CostesUsa";
import { VistaCalculadora } from "@/components/calculadora/VistaCalculadora";
import { ConversorDivisas, type Cambios } from "@/components/calculadora/ConversorDivisas";
import type { AjustesCalc } from "@/lib/datos/calculadora";
import { formatMoneda, formatNumero } from "@/lib/format";

/** The study's tabs, in the order of the work (the files, «datos», are a button beside them). */
const PESTANAS = [
  { id: "resumen", texto: "Resumen" },
  { id: "mercado", texto: "Mercado" },
  { id: "competencia", texto: "Competencia" },
  { id: "palabras", texto: "Palabras clave" },
  { id: "numeros", texto: "Números" },
  { id: "producto", texto: "Mi producto" },
  { id: "informe", texto: "Informe" },
  { id: "lanzamiento", texto: "Lanzamiento" },
] as const;
type Pestana = (typeof PESTANAS)[number]["id"] | "datos";
/** Where a tab name in a link («?pestana=…», old ones too) opens now: its tab and sub-tab. */
const ANTES: Record<string, [Pestana, string?]> = {
  datos: ["datos"],
  resumen: ["resumen"],
  mercado: ["mercado"],
  competencia: ["competencia"],
  competidores: ["competencia", "competidores"],
  kits: ["competencia", "kits"],
  listings: ["competencia", "listings"],
  resenas: ["competencia", "resenas"],
  palabras: ["palabras"],
  producto: ["producto"],
  mejoras: ["producto", "mejoras"],
  numeros: ["numeros"],
  tarifas: ["numeros", "tarifas"],
  calculadora: ["numeros", "calculadora"],
  precio: ["numeros", "precio"],
  rentabilidad: ["numeros", "tarifas"],
  lanzamiento: ["lanzamiento"],
  informe: ["informe"],
  conclusiones: ["informe", "conclusiones"],
  agentes: ["informe", "agentes"],
};
const abrirDesde = (p?: string) => (p ? ANTES[p] : undefined);

/**
 * Profitability is hidden for now: the study judges the product only by its market data. Set to true to bring back
 * its tab, the product files it asks for and its weight in the verdict.
 */
const CON_RENTABILIDAD = false;
/** «Datos de Amazon» in Competidores is hidden too (the daily follow-up still runs); true brings the card back. */
const CON_DATOS_AMAZON = false;
/** «Comparativa por país» in Mercado is hidden too (the score still counts every country); true brings it back. */
const CON_COMPARATIVA = false;

/**
 * Each listing's sales in every marketplace of the study, from each country's full Xray (not only its best sellers),
 * the one that sells most first: «Kits competidores» shows them with the total. A listing twice in a country's Xray
 * (it happens) counts once.
 */
function ventasPorAsin(estudio: EstudioH10): Record<string, VentasMercado[]> {
  const res: Record<string, VentasMercado[]> = {};
  for (const m of estudio.mercados)
    for (const c of m.competidores) {
      if (!c.asin || res[c.asin]?.some((x) => x.pais === m.codigoPais)) continue;
      (res[c.asin] ??= []).push({ pais: m.codigoPais, ventas: c.ventas, facturacion: c.facturacion, moneda: m.moneda, eur: c.facturacion * cambioAEur(m) });
    }
  for (const l of Object.values(res)) l.sort((a, b) => (b.ventas ?? -1) - (a.ventas ?? -1));
  return res;
}

/** Empty tab of a study without that data yet. */
function SinDatos({ texto, onIrADatos }: { texto: string; onIrADatos?: () => void }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-white/[0.12] px-4 py-12 text-center text-sm text-ink-400">
      <p className="max-w-md">{texto}</p>
      {onIrADatos && (
        <button onClick={onIrADatos} className="rounded-lg bg-accent-500 px-3.5 py-2 text-sm font-medium text-ink-950 hover:bg-accent-400">
          Ir a «Archivos»
        </button>
      )}
    </div>
  );
}

/** The page of one study («/analisis-h10/<id>»), opening on a tab when it's given. */
export const enlaceEstudio = (id: string, pestana?: string) => `/analisis-h10/${id}${pestana ? `?pestana=${pestana}` : ""}`;

/**
 * «Análisis H10»: only the studies, as cards with their picture. Each one opens its study's page inside the app;
 * a new one opens its own page right away.
 */
/** What a study's card shows, worked out on the server: the page gets this, not the whole studies. */
export type ResumenEstudio = {
  id: string;
  nombre: string;
  descripcion: string;
  ejemplo: boolean;
  zona: ZonaH10;
  /** The product's score (every country together); null without an Xray. */
  nota: number | null;
  paises: CodigoPais[];
  mercadoEur: number | null;
  archivos: number;
  /** Main photo of its market's leader. */
  portada: string | null;
};

export function ListaEstudios({ estudios }: { estudios: ResumenEstudio[] }) {
  const router = useRouter();
  return (
    <div className="flex flex-col gap-8">
      {(["EU", "US"] as const).map((zona) => (
        <section key={zona} className="flex flex-col gap-3">
          <h2 className="flex items-center gap-2 text-lg font-semibold text-ink-100">
            <Bandera codigo={zona} />
            {nombreZona(zona)}
          </h2>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {estudios
              .filter((e) => e.zona === zona)
              .map((e) => (
                <TarjetaEstudio key={e.id} e={e} />
              ))}
            <NuevoEstudio zona={zona} onCreado={(id) => router.push(enlaceEstudio(id))} />
          </div>
        </section>
      ))}
      {!estudios.length && <p className="text-sm text-ink-400">Aún no hay estudios. Crea uno por producto y sube sus archivos de Helium 10.</p>}
    </div>
  );
}

/** One study with its tabs (Datos, Mercado, Competidores…), on its own page. */
export function VistaH10({
  estudio,
  palabras: palabrasEstudio,
  archivos: archivosEstudio,
  costesPropios,
  paresAmazon,
  inicial,
  invitado = false,
  ajustesCalc = null,
  cambios,
}: {
  estudio: EstudioH10;
  palabras: Record<string, PalabrasMercado>;
  /** Its uploaded files. */
  archivos: ArchivoH10[];
  /** Whether its owner already saved their own costs. */
  costesPropios: boolean;
  /** Competitor ASINs × countries «Traer datos de Amazon» fetches. */
  paresAmazon: { asin: string; codigoPais: CodigoPais }[];
  /** Tab to open first (from the URL). */
  inicial?: { pestana?: string };
  /** A guest (accesos.ts): without what runs on the owner's keys (the reviews extension, the agents' test bench). */
  invitado?: boolean;
  /** The calculator's settings (storage per m³, digital services); null for a guest, who doesn't get the calculator. */
  ajustesCalc?: AjustesCalc | null;
  /** The ECB euros per dollar and pound of the day: the calculator in the UK store and «Divisas». */
  cambios?: Cambios;
}) {
  const router = useRouter();
  // A United States study stands alone: without what only exists for Europe (rate cards, calculator, own launches).
  const usa = estudio.zona === "US";
  const abrir = abrirDesde(inicial?.pestana);
  const [elegida, setElegida] = useState<Pestana | undefined>(abrir?.[0]);
  const [subs, setSubs] = useState<Partial<Record<Pestana, string>>>(() => (abrir?.[1] ? { [abrir[0]]: abrir[1] } : {}));
  // The country chosen in any tab, kept in all the others.
  const paisCompartido = useState<CodigoPais | null>(null);
  const pestana: Pestana = elegida ?? (estudio.ejemplo || estudio.mercados.length ? "resumen" : "datos");
  const irA = (p: Pestana, sub?: string) => {
    setElegida(p);
    if (sub) setSubs((x) => ({ ...x, [p]: sub }));
  };
  const resumen = estudio.mercados.length ? resumirEstudio(estudio) : null;
  const paisInicial = resumen?.mejor.mercado.codigoPais ?? Object.keys(palabrasEstudio)[0] ?? (usa ? "US" : "ES");
  const datosAqui = estudio.ejemplo ? undefined : () => irA("datos");
  // The keywords taken to «Lanzamiento»: picked in «Palabras clave», ordered in «Lanzamiento».
  const lanzamiento = usePalabrasLanzamiento(estudio.id, estudio.palabrasLanzamiento ?? []);
  // Your own listing of each country (title and bullets), written in «Lanzamiento».
  const listings = useListingPropio(estudio.id, estudio.listingPropio ?? {});
  const pasos = pasosEstudio(estudio, palabrasEstudio);
  const hecho = (id: Pestana) => pasos.some((p) => p.pestana === id) && pasos.filter((p) => p.pestana === id).every((p) => p.hecho);
  /** Each tab's sub-tabs (the ones this study shows): the first one is open until another is chosen. */
  const subpestanas: Partial<Record<Pestana, [string, string][]>> = {
    competencia: [["competidores", "Competidores"], ...(estudio.ejemplo ? [] : ([["kits", "Kits"]] as [string, string][])), ["listings", "Listings"], ["resenas", "Reseñas"]],
    producto: [
      ["kit", "Qué kit lanzar"],
      ["mejoras", "Mejoras"],
    ],
    numeros: [...((usa ? [["costes", "Tu caja y costes"]] : [["tarifas", "Tarifas FBA y rentabilidad"], ["precio", "Precio por mercado"]]) as [string, string][]), ...(ajustesCalc && !usa ? ([["calculadora", "Calculadora de Amazon"]] as [string, string][]) : []), ...(cambios ? ([["divisas", "Divisas"]] as [string, string][]) : [])],
    lanzamiento: [["estrategia", "Estrategia y listing"], ...(!invitado && !usa ? ([["prediccion", "Predicción vs realidad"]] as [string, string][]) : [])],
    informe: [
      ["conclusiones", "Conclusiones"],
      ["agentes", "Equipo de agentes"],
    ],
  };
  const sub = (p: Pestana) => {
    const lista = subpestanas[p] ?? [];
    const s = subs[p];
    return lista.some(([id]) => id === s) ? s! : lista[0]?.[0];
  };
  const en = (p: Pestana, s?: string) => pestana === p && (!s || sub(p) === s);
  const visibles = PESTANAS.filter((p) => !estudio.ejemplo || (p.id !== "producto" && p.id !== "lanzamiento"));
  const subsAqui = subpestanas[pestana] ?? [];

  return (
    <ProveedorPais value={paisCompartido}>
      <div className="flex flex-col gap-4">
        <CabeceraEstudio key={`cabecera-${estudio.id}`} estudio={estudio} onBorrado={() => router.push("/analisis-h10")} />
        {!estudio.ejemplo && <CambioZona key={`zona-${estudio.id}`} estudio={estudio} />}

        {/* Tabs, in the order of the work; the files are a button at the end. */}
        <nav className="flex flex-wrap items-end gap-x-0.5 border-b border-white/[0.06]">
          {visibles.map((p, i) => (
            <button
              key={p.id}
              onClick={() => irA(p.id)}
              aria-current={pestana === p.id ? "page" : undefined}
              className={`-mb-px border-b-2 px-2.5 py-2 text-sm whitespace-nowrap transition-colors ${pestana === p.id ? "border-accent-500 text-ink-100" : "border-transparent text-ink-400 hover:text-ink-100"}`}
            >
              {p.id !== "resumen" && <span className="mr-1 text-xs text-ink-500">{i}.</span>}
              {p.texto}
              {p.id !== "resumen" && hecho(p.id) && (
                <span className="ml-1 text-xs text-success" title="Con datos">
                  ✓
                </span>
              )}
            </button>
          ))}
          {!estudio.ejemplo && (
            <button
              onClick={() => irA("datos")}
              aria-current={pestana === "datos" ? "page" : undefined}
              className={`mb-1 ml-auto rounded-lg border px-3 py-1 text-xs whitespace-nowrap transition-colors ${pestana === "datos" ? "border-accent-400 bg-accent-500/15 text-accent-200" : "border-white/[0.1] text-ink-300 hover:bg-white/[0.05]"}`}
            >
              📁 Archivos · {archivosEstudio.length}
            </button>
          )}
        </nav>

        {subsAqui.length > 1 && (
          <div className="flex flex-wrap gap-1.5">
            {subsAqui.map(([id, texto]) => (
              <button
                key={id}
                onClick={() => irA(pestana, id)}
                aria-current={sub(pestana) === id ? "page" : undefined}
                className={`rounded-md border px-3 py-1 text-sm ${sub(pestana) === id ? "border-accent-400 bg-accent-500/15 text-accent-200" : "border-white/[0.08] text-ink-400 hover:bg-white/[0.04] hover:text-ink-100"}`}
              >
                {texto}
              </button>
            ))}
          </div>
        )}

        {pestana === "resumen" && <PestanaResumen estudio={estudio} resumen={resumen} pasos={pasos} irA={irA} />}

        {pestana === "datos" && !estudio.ejemplo && (
          <PestanaDatos
            key={estudio.id}
            estudioId={estudio.id}
            zona={estudio.zona ?? "EU"}
            archivos={archivosEstudio}
            costesPropios={costesPropios}
            cajaPropia={cajaCompleta(estudio.supuestos?.miCaja)}
            tarifasAuto={[...new Set((estudio.amazon ?? []).filter((v) => v.ficha.tarifaFba !== null).map((v) => v.ficha.codigoPais))]}
            paisesXray={estudio.mercados.map((m) => m.codigoPais).filter(conAmazon)}
            // The 10 strongest ASINs of each country's Xray, to copy into Cerebro.
            asinsCerebro={Object.fromEntries(estudio.mercados.map((m) => [m.codigoPais, asinsParaCerebro(m)]))}
            // The searches worth a secondary Xray in each country: from its Cerebro (with their searches) or, without
            // one, from its leaders' titles. Only the main search is left out (the first Xray uploaded there), so the
            // list stays put and each one turns «hecha» once an Xray of it is uploaded.
            sugerenciasXray={Object.fromEntries(
              [...new Set([...Object.keys(palabrasEstudio), ...estudio.mercados.map((m) => m.codigoPais)])].map((p) => {
                const m = estudio.mercados.find((x) => x.codigoPais === p);
                const pm = palabrasEstudio[p];
                const xrays = archivosEstudio
                  .filter((a) => a.herramienta === "xray" && a.codigoPais === p && a.estado !== "error" && a.palabraClave)
                  .sort((a, b) => a.subidoEn.localeCompare(b.subidoEn))
                  .map((a) => a.palabraClave!);
                const principal = xrays[0] ?? m?.palabraClave ?? "";
                const subidas = xrays.filter((k) => !mismaBusqueda(k, principal));
                const lista = pm?.palabras.length ? xraySecundarias(pm, [principal], m?.competidores.map((c) => c.marca) ?? []) : m ? xrayDesdeTitulos(m, [principal]) : [];
                return [p, lista.map((x) => ({ ...x, hecha: subidas.some((k) => mismaBusqueda(k, x.texto)) }))];
              }),
            )}
            // Xrays read without their search (screenshots): the main one can't be left out of the suggestions.
            sinPrincipal={estudio.mercados.filter((m) => !/\p{L}/u.test(m.palabraClave)).map((m) => m.codigoPais)}
            listingsAuto={(estudio.listings ?? []).filter((l) => l.fuente === "catalogo").reduce<Record<string, number>>((t, l) => ({ ...t, [l.codigoPais]: (t[l.codigoPais] ?? 0) + 1 }), {})}
          />
        )}

        {pestana === "mercado" &&
          (resumen ? (
            <PestanaMercado key={estudio.id} estudio={estudio} resumen={resumen} tamano={<TamanoMercado key={`tamano-${estudio.id}`} estudio={estudio} onIrADatos={datosAqui} />} />
          ) : (
            <SinDatos texto="Para ver el mercado, sube el Xray (CSV o captura) de al menos un país." onIrADatos={datosAqui} />
          ))}

        {en("competencia", "competidores") && (
          <div className="flex flex-col gap-4">
            {CON_DATOS_AMAZON && (!estudio.ejemplo || !!estudio.amazon?.length) && <DatosAmazon key={`amazon-${estudio.id}`} estudio={estudio} pares={paresAmazon} />}
            {resumen ? (
              <>
                <PestanaCompetidores key={estudio.id} estudio={estudio} palabras={palabrasEstudio} />
                <Marcas estudio={estudio} />
              </>
            ) : (
              <SinDatos texto="La tabla de competidores sale del Xray: súbelo en «Archivos»." onIrADatos={datosAqui} />
            )}
          </div>
        )}
        {en("competencia", "kits") && !estudio.ejemplo && <PestanaKits key={`kits-${estudio.id}`} estudio={estudio} ventasPorAsin={ventasPorAsin(estudio)} />}
        {en("competencia", "listings") &&
          (resumen ? (
            <PestanaListings key={estudio.id} estudio={estudio} palabras={palabrasEstudio} conExtension={!invitado} />
          ) : (
            <SinDatos texto="Para ver los listings líderes, sube el Xray (CSV) de al menos un país." onIrADatos={datosAqui} />
          ))}
        {en("competencia", "resenas") &&
          (estudio.resenasH10?.length || estudio.resenasCompletas?.length ? (
            <PestanaResenas key={estudio.id} estudio={estudio} />
          ) : (
            <SinDatos
              texto={`${usa ? "Sube" : "Graba las reseñas de los competidores con la extensión («Abrir en Amazon» en Listings → «Enviar a la app»), o sube"} en «Archivos» el «Review Analysis» de Helium 10: aquí verás de qué se quejan, qué valoran y qué mejorar.`}
              onIrADatos={datosAqui}
            />
          ))}

        {pestana === "palabras" &&
          (Object.keys(palabrasEstudio).length ? (
            <PestanaPalabras key={estudio.id} estudio={estudio} palabras={palabrasEstudio} inicial={paisInicial} ejemplo={!!estudio.ejemplo} lanzamiento={estudio.ejemplo ? undefined : lanzamiento} />
          ) : (
            <SinDatos texto="Para ver las palabras clave, sube el Cerebro o el Magnet (CSV o captura) de algún país." onIrADatos={datosAqui} />
          ))}

        {en("producto", "kit") && !estudio.ejemplo && <QueKitLanzar key={`kit-${estudio.id}`} estudio={estudio} onIrAKits={() => irA("competencia", "kits")} />}
        {/* Always mounted (hidden when not chosen): coming back to it keeps what was just written, without reloading the study. */}
        {!estudio.ejemplo && (
          <div className={en("producto", "mejoras") ? "" : "hidden"}>
            <PestanaMejoras key={`mejoras-${estudio.id}`} estudioId={estudio.id} inicial={estudio.mejoras ?? []} />
          </div>
        )}

        {en("numeros", "costes") && <CostesUsa key={`costes-${estudio.id}`} estudio={estudio} palabras={palabrasEstudio.US} />}
        {en("numeros", "tarifas") && <PestanaTarifasFba key={`tarifas-${estudio.id}`} estudio={estudio} eurPorGbp={cambios?.GBP} />}
        {en("numeros", "precio") && <PrecioPorMercado key={`precio-${estudio.id}`} estudio={estudio} eurPorGbp={cambios?.GBP} onIrA={(p, x) => irA(p, x)} />}
        {/* Always mounted (hidden when not chosen): coming back to it keeps the product and figures typed. */}
        {ajustesCalc && !estudio.ejemplo && !usa && (
          <div className={en("numeros", "calculadora") ? "" : "hidden"}>
            <VistaCalculadora key={`calc-${estudio.id}`} ajustesIniciales={ajustesCalc} demo={false} paisInicial={conAmazon(paisInicial) ? paisInicial : "ES"} cambios={cambios ?? { EUR: 1, USD: 0.86, GBP: 1.16 }} />
          </div>
        )}
        {en("numeros", "divisas") && cambios && (
          <section className="rounded-xl border border-white/[0.08] bg-ink-900/60 p-4">
            <h2 className="mb-3 text-base font-semibold text-ink-100">Divisas</h2>
            <ConversorDivisas cambios={cambios} />
          </section>
        )}

        {en("lanzamiento", "estrategia") && !estudio.ejemplo && <PestanaLanzamiento l={lanzamiento} palabras={palabrasEstudio} listings={listings} />}
        {en("lanzamiento", "prediccion") && !estudio.ejemplo && !invitado && <PrediccionRealidad estudioId={estudio.id} lanzamiento={estudio.lanzamiento ?? null} />}

        {en("informe", "conclusiones") &&
          (resumen ? (
            <div className="flex flex-col gap-4">
              <InformeEstrategico key={`informe-${estudio.id}`} estudioId={estudio.id} informe={estudio.informe ?? null} calidad={revisarDatos(estudio, palabrasEstudio, costesPropios)} paises={invitado || estudio.ejemplo ? null : estudio.mercados.map((m) => m.codigoPais)} />
              <Informe
                conRentabilidad={CON_RENTABILIDAD}
                informe={informeFinal(resumen, palabrasEstudio[resumen.mejor.mercado.codigoPais], analizarResenas(estudio), CON_RENTABILIDAD ? rentabilidadInforme(estudio, resumen, palabrasEstudio) : undefined)}
              />
              <Tarjeta titulo="Todas las conclusiones" subtitulo="Salen de los datos del estudio: Xray, búsquedas, palabras clave y reseñas.">
                <div className="text-sm leading-relaxed text-ink-300">
                  <Markdown
                    texto={[...resumen.conclusiones, ...conclusionesPalabras(resumen.mejor.mercado.codigoPais, palabrasEstudio), ...conclusionesResenas(estudio)].map((c) => `- ${c}`).join("\n")}
                  />
                </div>
              </Tarjeta>
            </div>
          ) : (
            <SinDatos texto="Las conclusiones necesitan al menos el Xray de un país." onIrADatos={datosAqui} />
          ))}
        {en("informe", "agentes") && <PestanaAgentes key={`agentes-${estudio.id}`} estudioId={estudio.id} informe={estudio.informe ?? null} conBanco={!invitado} />}
      </div>
    </ProveedorPais>
  );
}

/** One step of a study: whether it's done and where it's done. */
type PasoEstudio = { texto: string; ayuda: string; hecho: boolean; pestana: Pestana; sub?: string };

/** The steps of a study in order, each one done or not (for «Resumen» and the ✓ of the tabs). */
function pasosEstudio(estudio: EstudioH10, palabras: Record<string, PalabrasMercado>): PasoEstudio[] {
  const usa = estudio.zona === "US";
  const paises = estudio.mercados.map((m) => m.codigoPais);
  const sinGrafico = paises.filter((p) => !estudio.busquedas?.[p]);
  const kits = Object.values(estudio.kitsCompetidores?.porPais ?? {}).flat().length;
  const conPalabras = Object.keys(palabras);
  const resenas = !!(estudio.resenasCompletas?.length || estudio.resenasH10?.length);
  const caja = cajaCompleta(estudio.supuestos?.miCaja);
  return [
    { texto: usa ? "Xray de Estados Unidos" : "Xray de cada país", ayuda: paises.length ? `Tienes ${paises.join(", ")}` : usa ? "Sube el Xray de Helium 10 de amazon.com" : "Sube el Xray de Helium 10 de al menos un país", hecho: paises.length > 0, pestana: "mercado" },
    {
      texto: "Gráfico de búsquedas de 3 años",
      ayuda: !paises.length ? "Después del Xray" : sinGrafico.length ? `Falta en ${sinGrafico.join(", ")}: sin él, el mercado de ese país sale solo del mes del Xray` : "En todos los países",
      hecho: paises.length > 0 && !sinGrafico.length,
      pestana: "mercado",
    },
    { texto: "Palabras clave (Cerebro o Magnet)", ayuda: conPalabras.length ? `De ${conPalabras.join(", ")}` : "Sube el Cerebro de algún país", hecho: conPalabras.length > 0, pestana: "palabras" },
    { texto: "Reseñas de la competencia", ayuda: resenas ? "Ya hay reseñas guardadas" : usa ? "Sube el «Review Analysis» de Helium 10" : "Grábalas con la extensión desde Competencia → Listings", hecho: resenas, pestana: "competencia", sub: "resenas" },
    { texto: "Kits de la competencia analizados", ayuda: kits ? `${kits} listings analizados` : "En Competencia → Kits, pulsa «Analizar»", hecho: kits > 0, pestana: "producto", sub: "kit" },
    { texto: "Tu caja (medidas y peso)", ayuda: caja ? "Guardada: ya puedes ver tarifas y rentabilidad" : `Ponla en Números → ${usa ? "Tu caja y costes" : "Tarifas FBA"}`, hecho: caja, pestana: "numeros", sub: usa ? "costes" : "tarifas" },
    {
      texto: "Palabras elegidas para el lanzamiento",
      ayuda: estudio.palabrasLanzamiento?.length ? `${estudio.palabrasLanzamiento.length} palabras elegidas` : "Márcalas en Palabras clave",
      hecho: !!estudio.palabrasLanzamiento?.length,
      pestana: "lanzamiento",
      sub: "estrategia",
    },
    { texto: "Informe final", ayuda: estudio.informe ? "Ya generado" : "Genéralo en Informe → Conclusiones", hecho: !!estudio.informe, pestana: "informe", sub: "conclusiones" },
  ];
}

/** «Resumen»: the product at a glance, what's done and what's missing, and the next step. */
function PestanaResumen({
  estudio,
  resumen,
  pasos,
  irA,
}: {
  estudio: EstudioH10;
  resumen: ReturnType<typeof resumirEstudio> | null;
  pasos: PasoEstudio[];
  irA: (p: Pestana, sub?: string) => void;
}) {
  const siguiente = pasos.find((p) => !p.hecho);
  // A missing Xray or search chart is uploaded in the files.
  const ir = (p: PasoEstudio) => (!p.hecho && p.pestana === "mercado" && !estudio.ejemplo ? irA("datos") : p.texto.startsWith("Kits") && !p.hecho ? irA("competencia", "kits") : irA(p.pestana, p.sub));
  const conclusiones = resumen ? resumen.conclusiones.slice(0, 4) : [];
  return (
    <div className="flex flex-col gap-4">
      {resumen ? (
        <CabeceraProducto estudio={estudio} resumen={resumen} />
      ) : (
        <SinDatos texto="Sube el Xray de Helium 10 de al menos un país para ver la nota del producto y el tamaño del mercado." onIrADatos={estudio.ejemplo ? undefined : () => irA("datos")} />
      )}

      {siguiente && !estudio.ejemplo && (
        <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-accent-500/30 bg-accent-500/[0.06] p-4">
          <div>
            <p className="text-[11px] font-semibold tracking-wide text-accent-300 uppercase">Siguiente paso</p>
            <p className="mt-0.5 text-sm font-semibold text-ink-100">{siguiente.texto}</p>
            <p className="text-xs text-ink-400">{siguiente.ayuda}</p>
          </div>
          <button onClick={() => ir(siguiente)} className="rounded-lg bg-accent-500 px-3.5 py-2 text-sm font-medium text-ink-950 hover:bg-accent-400">
            {siguiente.pestana === "mercado" ? "Subir archivos" : "Ir ahora"}
          </button>
        </section>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Tarjeta titulo={`Pasos del estudio · ${pasos.filter((p) => p.hecho).length} de ${pasos.length}`} subtitulo="Toca uno para ir a donde se hace.">
          <ul className="flex flex-col gap-1">
            {pasos.map((p) => (
              <li key={p.texto}>
                <button onClick={() => ir(p)} className="flex w-full items-start gap-2.5 rounded-lg px-2 py-1.5 text-left hover:bg-white/[0.04]">
                  <span className={`mt-0.5 text-sm ${p.hecho ? "text-success" : "text-ink-600"}`}>{p.hecho ? "✓" : "○"}</span>
                  <span className="min-w-0">
                    <span className={`block text-sm ${p.hecho ? "text-ink-200" : "text-ink-100"}`}>{p.texto}</span>
                    <span className="block text-xs text-ink-500">{p.ayuda}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </Tarjeta>
        {conclusiones.length > 0 && (
          <Tarjeta titulo="Lo más importante" subtitulo="Las primeras conclusiones del estudio (todas en Informe → Conclusiones).">
            <div className="text-sm leading-relaxed text-ink-300">
              <Markdown texto={conclusiones.map((c) => `- ${c}`).join("\n")} />
            </div>
            <button onClick={() => irA("informe", "conclusiones")} className="mt-3 text-xs font-medium text-accent-300 hover:text-accent-400">
              Ver el informe completo →
            </button>
          </Tarjeta>
        )}
      </div>
    </div>
  );
}

/** The picture of a study without its leader's photo yet (no Xray, or Amazon had none). */
const IMAGEN_POR_DEFECTO = "/h10/estudio-por-defecto.svg";

/**
 * A study in the list: the main photo of its market's leader, the product's score (every country together) and the money at stake, or what's
 * missing. Opens the study's page inside the app.
 */
function TarjetaEstudio({ e }: { e: ResumenEstudio }) {
  const { nota, portada, archivos } = e;
  return (
    <Link
      href={enlaceEstudio(e.id)}
      className="group flex flex-col overflow-hidden rounded-xl border border-white/[0.06] bg-ink-900/80 text-left transition-colors hover:border-accent-500/50"
    >
      {portada ? (
        // Amazon's product photos come on white: shown whole, on white.
        <span className="flex aspect-video w-full items-center justify-center overflow-hidden bg-white p-3">
          {/* eslint-disable-next-line @next/next/no-img-element -- Amazon's own photo */}
          <img src={portada} alt="" loading="lazy" referrerPolicy="no-referrer" className="h-full w-full object-contain transition-transform duration-300 group-hover:scale-[1.04]" />
        </span>
      ) : (
        // eslint-disable-next-line @next/next/no-img-element -- a small local picture
        <img src={IMAGEN_POR_DEFECTO} alt="" className="aspect-video w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]" />
      )}
      <span className="flex flex-col gap-2 p-4">
      <span className="flex items-center justify-between gap-2">
        <span className="min-w-0 truncate font-semibold text-ink-100">{e.nombre}</span>
        {nota !== null ? <Nota valor={nota} /> : <span className="text-xs text-ink-500">sin datos</span>}
      </span>
      <span className="flex items-center gap-2 text-xs text-ink-400">
        {e.ejemplo && <span className="rounded bg-white/[0.08] px-1.5 py-0.5 text-[10px] font-medium text-ink-300">EJEMPLO</span>}
        <span className="truncate">{e.descripcion || (e.ejemplo ? "" : `${archivos} ${archivos === 1 ? "archivo" : "archivos"}`)}</span>
      </span>
      <span className="flex items-center gap-2 text-xs text-ink-300">
        {e.paises.map((p) => (
          <Bandera key={p} codigo={p} />
        ))}
        {e.mercadoEur !== null && (
          <>
            <span className="text-ink-500">·</span>
            <span className="tabular">{euros(e.mercadoEur)}/mes</span>
          </>
        )}
      </span>
      <span className="text-xs font-medium text-accent-300 group-hover:text-accent-400">Abrir el estudio →</span>
      </span>
    </Link>
  );
}

/** «＋ Nuevo estudio»: a card that turns into the name form. */
function NuevoEstudio({ zona, onCreado }: { zona: ZonaH10; onCreado: (id: string) => void }) {
  const [abierto, setAbierto] = useState(false);
  const [nombre, setNombre] = useState("");
  const [descripcion, setDescripcion] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!abierto)
    return (
      <button
        onClick={() => setAbierto(true)}
        className="flex min-h-48 flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-white/[0.12] p-4 text-center text-sm text-ink-300 transition-colors hover:border-accent-500/50 hover:text-ink-100"
      >
        <span className="text-lg text-accent-400">＋</span>
        Nuevo estudio en {nombreZona(zona)}
        <span className="text-[11px] text-ink-500">Un producto que quieras analizar</span>
      </button>
    );
  return (
    <form
      onSubmit={async (ev) => {
        ev.preventDefault();
        setOcupado(true);
        setError(null);
        try {
          const r = await fetch("/api/h10/estudios", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ nombre, descripcion, zona }) });
          const b = (await r.json().catch(() => ({}))) as { error?: string; id?: string };
          if (!r.ok || !b.id) throw new Error(b.error ?? `Error ${r.status}`);
          setAbierto(false);
          setNombre("");
          setDescripcion("");
          onCreado(b.id);
        } catch (e) {
          setError(e instanceof Error ? e.message : "No se pudo crear");
        } finally {
          setOcupado(false);
        }
      }}
      className="flex flex-col gap-2 rounded-xl border border-accent-500/40 bg-ink-900/80 p-4"
    >
      <input autoFocus required maxLength={80} value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder="Nombre: «Rebounder de fútbol»" className="h-9 rounded-lg border border-white/[0.08] bg-ink-950/60 px-3 text-sm text-ink-100 outline-none focus:border-accent-500/60" />
      <input maxLength={200} value={descripcion} onChange={(e) => setDescripcion(e.target.value)} placeholder="Descripción (opcional)" className="h-9 rounded-lg border border-white/[0.08] bg-ink-950/60 px-3 text-sm text-ink-100 outline-none focus:border-accent-500/60" />
      {error && <p className="text-xs text-danger">{error}</p>}
      <span className="flex justify-end gap-2">
        <button type="button" onClick={() => setAbierto(false)} className="h-8 rounded-lg px-3 text-xs text-ink-400 hover:text-ink-100">
          Cancelar
        </button>
        <button type="submit" disabled={ocupado || !nombre.trim()} className="inline-flex h-8 items-center gap-2 rounded-lg bg-accent-500 px-3 text-xs font-medium text-ink-950 hover:bg-accent-400 disabled:opacity-60">
          {ocupado && <Spinner tamano="sm" />}
          Crear estudio
        </button>
      </span>
    </form>
  );
}

/** Europe | United States: the same product's two studies, each one on its own. */
function CambioZona({ estudio }: { estudio: EstudioH10 }) {
  const router = useRouter();
  const [ocupado, setOcupado] = useState(false);
  const [fallo, setFallo] = useState(false);
  const aqui: ZonaH10 = estudio.zona ?? "EU";
  const crear = async () => {
    setOcupado(true);
    setFallo(false);
    const r = await fetch("/api/h10/estudios", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ otraZonaDe: estudio.id }) }).catch(() => null);
    const b = (await r?.json().catch(() => ({}))) as { id?: string } | undefined;
    if (r?.ok && b?.id) return router.push(enlaceEstudio(b.id));
    setOcupado(false);
    setFallo(true);
  };
  const base = "inline-flex h-9 items-center gap-2 rounded-lg px-3.5 text-sm font-medium";
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex w-fit gap-1 rounded-xl border border-white/[0.08] bg-ink-900/60 p-1">
        {(["EU", "US"] as const).map((z) =>
          z === aqui ? (
            <span key={z} aria-current="page" className={`${base} bg-accent-500/15 text-accent-200`}>
              <Bandera codigo={z} /> {nombreZona(z)}
            </span>
          ) : estudio.pareja ? (
            <Link key={z} href={enlaceEstudio(estudio.pareja)} className={`${base} text-ink-400 hover:bg-white/[0.04] hover:text-ink-100`}>
              <Bandera codigo={z} /> {nombreZona(z)}
            </Link>
          ) : (
            <button key={z} onClick={() => void crear()} disabled={ocupado} className={`${base} text-ink-400 hover:bg-white/[0.04] hover:text-ink-100 disabled:opacity-60`}>
              {ocupado ? <Spinner tamano="sm" /> : <Bandera codigo={z} />} ＋ Crear en {nombreZona(z)}
            </button>
          ),
        )}
      </div>
      {fallo && <span className="text-xs text-danger">No se pudo crear: comprueba la conexión y vuelve a intentarlo</span>}
    </div>
  );
}

/** Name of the open study, with rename and delete for stored ones; a note on sample ones. */
function CabeceraEstudio({ estudio, onBorrado }: { estudio: EstudioH10; onBorrado: () => void }) {
  const router = useRouter();
  const [editando, setEditando] = useState(false);
  const [confirmar, setConfirmar] = useState(false);
  const [datos, setDatos] = useState({ nombre: estudio.nombre, descripcion: estudio.descripcion });
  const [ocupado, setOcupado] = useState(false);
  const [fallo, setFallo] = useState<string | null>(null);
  const pedir = async (metodo: "PATCH" | "DELETE") => {
    setOcupado(true);
    setFallo(null);
    const r = await fetch(`/api/h10/estudios/${estudio.id}`, { method: metodo, headers: { "Content-Type": "application/json" }, body: metodo === "PATCH" ? JSON.stringify(datos) : undefined }).catch(() => null);
    const b = (await r?.json().catch(() => ({}))) as { error?: string } | undefined;
    setOcupado(false);
    if (!r?.ok) return setFallo(b?.error ?? (metodo === "DELETE" ? "No se pudo borrar el estudio" : "No se pudo guardar") + ": comprueba la conexión y vuelve a intentarlo");
    if (metodo === "DELETE") onBorrado();
    else {
      setEditando(false);
      router.refresh();
    }
  };
  if (estudio.ejemplo)
    return (
      <p className="rounded-lg border border-accent-500/30 bg-accent-500/10 px-3 py-2 text-sm text-accent-300">
        <strong>Estudio de ejemplo</strong> con datos de prueba: sirve para ver cómo queda el análisis. Crea el tuyo con «＋ Nuevo estudio» y sube tus archivos de Helium 10.
      </p>
    );
  if (editando)
    return (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void pedir("PATCH");
        }}
        className="flex flex-wrap items-center gap-2"
      >
        <input autoFocus required maxLength={80} value={datos.nombre} onChange={(e) => setDatos({ ...datos, nombre: e.target.value })} className="h-9 min-w-0 flex-1 rounded-lg border border-white/[0.08] bg-ink-950/60 px-3 text-sm text-ink-100 outline-none focus:border-accent-500/60" />
        <input maxLength={200} value={datos.descripcion} onChange={(e) => setDatos({ ...datos, descripcion: e.target.value })} placeholder="Descripción" className="h-9 min-w-0 flex-[2] rounded-lg border border-white/[0.08] bg-ink-950/60 px-3 text-sm text-ink-100 outline-none focus:border-accent-500/60" />
        <button type="button" onClick={() => setEditando(false)} className="h-9 rounded-lg px-3 text-xs text-ink-400 hover:text-ink-100">
          Cancelar
        </button>
        <button type="submit" disabled={ocupado} className="h-9 rounded-lg bg-accent-500 px-3 text-xs font-medium text-ink-950 hover:bg-accent-400 disabled:opacity-60">
          Guardar
        </button>
        {fallo && <p className="w-full text-xs text-danger">{fallo}</p>}
      </form>
    );
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="min-w-0">
        <h2 className="truncate text-lg font-semibold text-ink-100">{estudio.nombre}</h2>
        {estudio.descripcion && <p className="text-xs text-ink-400">{estudio.descripcion}</p>}
      </div>
      <div className="flex items-center gap-1 text-xs">
        {confirmar ? (
          <>
            <span className="text-ink-200">¿Borrar el estudio con todos sus archivos? No se puede deshacer.</span>
            <button onClick={() => void pedir("DELETE")} disabled={ocupado} className="rounded-md bg-danger px-2.5 py-1 font-medium text-white hover:bg-danger/80">
              {ocupado ? "Borrando…" : "Sí, borrar"}
            </button>
            <button onClick={() => setConfirmar(false)} className="rounded-md px-2 py-1 text-ink-300 hover:text-ink-100">
              No
            </button>
          </>
        ) : (
          <>
            <button onClick={() => setEditando(true)} className="rounded-md px-2 py-1.5 text-ink-300 hover:bg-white/[0.05] hover:text-ink-100">
              Renombrar
            </button>
            <button onClick={() => setConfirmar(true)} className="rounded-md px-2 py-1.5 text-ink-400 hover:bg-danger/10 hover:text-danger">
              Borrar estudio
            </button>
          </>
        )}
      </div>
      {fallo && <p className="w-full text-right text-xs text-danger">{fallo}</p>}
    </div>
  );
}

/** The product at a glance: its score and verdict, and the market's size and best price (top of «Resumen»). */
function CabeceraProducto({ estudio, resumen }: { estudio: EstudioH10; resumen: ReturnType<typeof resumirEstudio> }) {
  const nota = notaProducto(resumen, analizarResenas(estudio)).nota;
  const conHistorial = resumen.analisis.filter((x) => x.temporada).length;
  return (
        <section className="rounded-xl border border-white/[0.08] bg-ink-900/80 p-5 shadow-soft">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0">
              <p className="text-xs font-medium tracking-wide text-ink-400 uppercase">Producto</p>
              <h2 className="mt-0.5 truncate text-2xl font-semibold tracking-tight text-ink-100">{estudio.nombre}</h2>
              <p className={`mt-1 text-sm font-medium ${nota >= 7 ? "text-success" : nota >= 5 ? "text-warning" : "text-danger"}`}>
                {nota >= 7 ? "✓ Lanzar" : nota >= 5 ? "◐ Validar primero" : "✕ Descartar"}
              </p>
            </div>
            <div className="text-right">
              <p className="tabular text-4xl font-semibold text-ink-100">
                {nota.toLocaleString("es-ES")}
                <span className="text-lg text-ink-400">/10</span>
              </p>
              <p className="text-xs text-ink-400">nota final · todos los países</p>
            </div>
          </div>
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <div className="rounded-lg border border-accent-500/30 bg-accent-500/[0.06] px-4 py-3">
              <p className="text-xs text-ink-400">Mercado medio al mes</p>
              <p className="tabular mt-0.5 text-3xl font-semibold text-ink-100">{euros(resumen.mercadoTotalEur)}</p>
              <p className="mt-0.5 text-[11px] text-ink-400">
                {conHistorial === resumen.analisis.length
                  ? "media de todo el año, sumando todos los países"
                  : `${conHistorial} de ${resumen.analisis.length} países con la media del año; ${resumen.analisis.filter((a) => !a.temporada).map((a) => a.mercado.codigoPais).join(", ")} con el mes de su Xray (sube su CSV de búsquedas)`}
              </p>
            </div>
            <div className="rounded-lg border border-white/[0.06] bg-ink-950/40 px-4 py-3">
              <p className="text-xs text-ink-400">Mercado al año</p>
              <p className="tabular mt-0.5 text-2xl font-semibold text-ink-100">{euros(resumen.mercadoTotalEur * 12)}</p>
              <p className="mt-0.5 text-[11px] text-ink-400">estimado, todos los países</p>
            </div>
            <div className="rounded-lg border border-white/[0.06] bg-ink-950/40 px-4 py-3">
              <p className="text-xs text-ink-400">Precio con más ventas</p>
              <p className="tabular mt-0.5 text-2xl font-semibold text-ink-100">
                {resumen.precioRecomendado ? `${resumen.precioRecomendado.desde}–${resumen.precioRecomendado.hasta === Infinity ? "+" : resumen.precioRecomendado.hasta} €` : "—"}
              </p>
              <p className="mt-0.5 text-[11px] text-ink-400">en {nombrePais(resumen.mejor.mercado.codigoPais)}, el mercado principal</p>
            </div>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            {[...resumen.analisis]
              .sort((a, b) => b.baseEur - a.baseEur)
              .map((a) => (
                <span key={a.mercado.codigoPais} className="inline-flex items-center gap-2 rounded-lg border border-white/[0.06] px-2.5 py-1.5 text-xs text-ink-300">
                  <Pais codigo={a.mercado.codigoPais} corto />
                  <span className="tabular font-medium text-ink-100">{euros(a.baseEur)}/mes</span>
                  <span className="text-ink-500">{Math.round((a.baseEur / Math.max(1, resumen.mercadoTotalEur)) * 100)} %</span>
                  {(() => {
                    // Where most of that country's money is.
                    const r = [...rangosDePrecio(a.mercado)].sort((x, y) => y.facturacionEur - x.facturacionEur)[0];
                    return r ? <span className="text-ink-400">· más ventas a {r.desde}–{r.hasta === Infinity ? "+" : r.hasta} €</span> : null;
                  })()}
                </span>
              ))}
          </div>
        </section>
  );
}

function PestanaMercado({ estudio, resumen, tamano }: { estudio: EstudioH10; resumen: ReturnType<typeof resumirEstudio>; tamano: React.ReactNode }) {
  const [compartido, setPaisPrecio] = usePaisEstudio(estudio.mercados.map((m) => m.codigoPais));
  const paisPrecio = compartido ?? resumen.mejor.mercado.codigoPais;
  const mercadoPrecio = estudio.mercados.find((m) => m.codigoPais === paisPrecio) ?? resumen.mejor.mercado;
  const avisos = resumen.analisis.flatMap((a) => a.avisos.map((t) => ({ pais: a.mercado.codigoPais, t })));

  return (
    <div className="flex flex-col gap-4">
      {tamano}

      {/* Country comparison */}
      {CON_COMPARATIVA && (
      <Tarjeta titulo="Comparativa por país" subtitulo="Ordenada por oportunidad. Libras pasadas a euros con el cambio del BCE del día de cada Xray.">
        <div className="-mx-4 overflow-x-auto px-4">
          <table className="tabular w-full min-w-[960px] text-sm">
            <thead>
              <tr className="border-b border-white/[0.08] text-left text-xs text-ink-400">
                {["País", "Palabra clave", "Búsquedas", "Facturación/mes", "Precio medio", "Reseñas medias", "Top 10 >5.000 €", "Cuota top 3", "Tamaño", "Hueco", "Reparto", "Tendencia", "Nota"].map((h, i) => (
                  <th key={h} className={`px-2 py-2 font-medium whitespace-nowrap ${i >= 2 ? "text-right" : ""}`}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {resumen.analisis.map((a) => (
                <FilaPais key={a.mercado.codigoPais} a={a} />
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-ink-400">
          <span className="font-medium text-ink-300">Nota (más alta, mejor):</span>
          <span>
            <Nota valor={8} /> 7–10, merece la pena
          </span>
          <span>
            <Nota valor={5.5} /> 4,5–7, posible con más esfuerzo
          </span>
          <span>
            <Nota valor={3} /> menos de 4,5, poco interesante
          </span>
        </p>
        <details className="mt-2 text-xs text-ink-400">
          <summary className="cursor-pointer hover:text-ink-200">¿Cómo se calcula la nota?</summary>
          <p className="mt-2 leading-relaxed">
            Cuatro bloques de 1 a 10 (pasa el ratón por cada número para ver por qué): <strong className="text-ink-200">Tamaño</strong> (40 %), la facturación al mes, con la media del año si hay historial de búsquedas;{" "}
            <strong className="text-ink-200">Hueco</strong> (25 %), si un producto de 4,7 ★ destaca frente a la valoración de los líderes (las reseñas solo restan con más de 2.000);{" "}
            <strong className="text-ink-200">Reparto</strong> (15 %), si una marca acapara el mercado; <strong className="text-ink-200">Tendencia</strong> (20 %), si las búsquedas crecen frente al año anterior.
          </p>
        </details>
      </Tarjeta>
      )}

      <Tarjeta titulo="¿A qué precio se vende más?" subtitulo="Facturación de los competidores visibles por rango de precio">
        <div className="mb-3 flex flex-wrap gap-1.5">
          {estudio.mercados.map((m) => (
            <button
              key={m.codigoPais}
              onClick={() => setPaisPrecio(m.codigoPais)}
              aria-pressed={m.codigoPais === paisPrecio}
              className={`inline-flex h-7 items-center gap-1.5 rounded-lg border px-2.5 text-xs transition-colors ${m.codigoPais === paisPrecio ? "border-accent-500/60 bg-accent-500/10 text-ink-100" : "border-white/[0.08] text-ink-400 hover:text-ink-100"}`}
            >
              <Pais codigo={m.codigoPais} corto />
            </button>
          ))}
        </div>
        <Barras
          filas={rangosDePrecio(mercadoPrecio).map((r) => ({
            clave: String(r.desde),
            etiqueta: r.hasta === Infinity ? `${r.desde} € o más` : `${r.desde}–${r.hasta} €`,
            valor: r.facturacionEur,
            texto: euros(r.facturacionEur),
            detalle: `${r.competidores} ${r.competidores === 1 ? "producto" : "productos"} entre ${r.desde} y ${r.hasta === Infinity ? "más" : r.hasta} € facturan ${euros(r.facturacionEur)} al mes`,
          }))}
        />
      </Tarjeta>

      {avisos.length > 0 && (
        <Tarjeta titulo="Avisos sobre los datos" subtitulo="Cosas raras que conviene comprobar antes de decidir">
          <ul className="flex flex-col gap-2 text-sm text-ink-300">
            {avisos.map((a, i) => (
              <li key={i} className="flex gap-2">
                <span aria-hidden className="text-warning">⚠</span>
                <span>
                  <Pais codigo={a.pais} corto />: {a.t}
                </span>
              </li>
            ))}
          </ul>
        </Tarjeta>
      )}
    </div>
  );
}

function FilaPais({ a }: { a: AnalisisMercado }) {
  const m = a.mercado;
  return (
    <tr className="border-b border-white/[0.05]">
      <td className="px-2 py-2.5">
        <Pais codigo={m.codigoPais} />
      </td>
      <td className="max-w-48 truncate px-2 py-2.5 text-ink-300" title={m.palabraClave}>
        {m.palabraClave}
      </td>
      <td className={`px-2 py-2.5 text-right ${m.busquedas === 0 ? "text-warning" : ""}`} title={m.busquedas === null ? "Sube el Magnet o el Cerebro de este país para tener las búsquedas" : undefined}>
        {m.busquedas !== null ? formatNumero(m.busquedas) : <span className="text-ink-600">—</span>}
      </td>
      <td className="px-2 py-2.5 text-right font-medium text-ink-100" title={a.temporada ? `Media del año; el Xray de ${a.temporada.mesXray} daba ${euros(a.facturacionEur)}` : "El mes del Xray"}>
        {euros(a.baseEur)}
        {a.temporada && <span className="block text-[10px] font-normal text-ink-500">media del año</span>}
      </td>
      <td className="px-2 py-2.5 text-right">{euros(a.precioMedioEur)}</td>
      <td className="px-2 py-2.5 text-right">{formatNumero(m.resenasMedias)}</td>
      <td className="px-2 py-2.5 text-right">{m.top10Mas5000}/10</td>
      <td className="px-2 py-2.5 text-right">{Math.round(a.cuotaTop3 * 100)} %</td>
      {(["tamano", "hueco", "reparto", "tendencia"] as const).map((k) => (
        <td key={k} className="px-2 py-2.5 text-right text-ink-300" title={a.bloques[k].texto}>
          {a.bloques[k].nota.toLocaleString("es-ES")}
        </td>
      ))}
      <td className="px-2 py-2.5 text-right">
        <Nota valor={a.oportunidad} />
      </td>
    </tr>
  );
}

function Marcas({ estudio }: { estudio: EstudioH10 }) {
  const todas = marcasDelEstudio(estudio);
  // Share of the whole market: what the brand makes against every brand of every country added up.
  const total = todas.reduce((s, b) => s + b.facturacionEur, 0);
  const marcas = todas.slice(0, 10);
  return (
    <Tarjeta titulo="Marcas de la competencia" subtitulo="Ordenadas por lo que facturan al mes entre todos sus productos visibles, en qué países están, con cuántos listings y qué parte del mercado se llevan">
      <div className="-mx-4 overflow-x-auto px-4">
        <table className="tabular w-full min-w-[520px] text-sm">
          <thead>
            <tr className="border-b border-white/[0.08] text-left text-xs text-ink-400">
              <th className="px-2 py-2 font-medium">Marca</th>
              {estudio.mercados.map((m) => (
                <th key={m.codigoPais} className="px-2 py-2 text-center font-medium">
                  <Pais codigo={m.codigoPais} corto />
                </th>
              ))}
              <th className="px-2 py-2 text-right font-medium">Listings</th>
              <th className="px-2 py-2 text-right font-medium">Facturación/mes</th>
              <th className="px-2 py-2 text-right font-medium" title="Parte de lo que factura todo el mercado (todas las marcas de todos los países)">% del mercado</th>
            </tr>
          </thead>
          <tbody>
            {marcas.map((b) => (
              <tr key={b.marca} className="border-b border-white/[0.05]">
                <td className="px-2 py-2 font-medium text-ink-100">{b.marca}</td>
                {estudio.mercados.map((m) => (
                  <td key={m.codigoPais} className="px-2 py-2 text-center">
                    {b.paises.includes(m.codigoPais) ? <span className="text-success">✓<span className="sr-only">está</span></span> : <span className="text-ink-600">—</span>}
                  </td>
                ))}
                <td className="px-2 py-2 text-right">{b.listings}</td>
                <td className="px-2 py-2 text-right font-medium text-ink-100">{euros(b.facturacionEur)}</td>
                <td className="px-2 py-2 text-right font-semibold text-success">{total ? `${(Math.round((b.facturacionEur / total) * 1000) / 10).toLocaleString("es-ES")} %` : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Tarjeta>
  );
}

/** The best country's profit, as the report wants it. */
function rentabilidadInforme(estudio: EstudioH10, resumen: NonNullable<ReturnType<typeof resumirEstudio>>, palabras: Record<string, PalabrasMercado>) {
  const r = rentabilidadPais(estudio, resumen.mejor.mercado, palabras[resumen.mejor.mercado.codigoPais]);
  const e = r.escenarios[1];
  return { beneficio: r.desglose.beneficio, margen: r.margen, beneficioMes5: e?.beneficioMes ?? 0, inversion5: e?.inversion ?? 0, meses5: e?.mesesRecuperar ?? null };
}

/** The verdict card: launch / validate / drop, with the score and the reasons. */
function Informe({ informe, conRentabilidad }: { informe: ReturnType<typeof informeFinal>; conRentabilidad: boolean }) {
  const estilo = {
    lanzar: { borde: "border-success/40", fondo: "bg-success/[0.06]", texto: "text-success", etiqueta: "✓ Lanzar" },
    validar: { borde: "border-warning/40", fondo: "bg-warning/[0.06]", texto: "text-warning", etiqueta: "◐ Validar primero" },
    descartar: { borde: "border-danger/40", fondo: "bg-danger/[0.06]", texto: "text-danger", etiqueta: "✕ Descartar" },
  }[informe.veredicto];
  return (
    <section className={`rounded-xl border ${estilo.borde} ${estilo.fondo} p-5 shadow-soft`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className={`text-xs font-semibold tracking-wide uppercase ${estilo.texto}`}>Informe final · {estilo.etiqueta}</p>
          <h2 className="mt-1 text-xl font-semibold text-ink-100">{informe.titular}</h2>
        </div>
        <div className="text-right">
          <p className="tabular text-3xl font-semibold text-ink-100">
            {informe.nota.toLocaleString("es-ES")}
            <span className="text-base text-ink-400">/10</span>
          </p>
          <p className="text-xs text-ink-400">nota final</p>
        </div>
      </div>
      <dl className="mt-4 grid gap-3 sm:grid-cols-2">
        {informe.puntos.map((pt) => (
          <div key={pt.titulo} className="rounded-lg border border-white/[0.06] bg-ink-950/40 p-3">
            <dt className="text-xs font-semibold text-ink-300">{pt.titulo}</dt>
            <dd className="mt-1 text-sm leading-relaxed text-ink-200">{pt.texto}</dd>
          </div>
        ))}
      </dl>
      <details className="mt-3 rounded-lg border border-white/[0.06] bg-ink-950/40 px-3 py-2">
        <summary className="cursor-pointer text-xs font-medium text-ink-300">¿Cómo sale la nota?</summary>
        <div className="mt-2 text-xs leading-relaxed text-ink-300">
          <Markdown texto={informe.desglose.map((d) => `- ${d}`).join("\n")} />
        </div>
        <p className="mt-2 text-[11px] text-ink-500">
          Reglas fijas, no la IA.{conRentabilidad ? " La rentabilidad resta 4 si pierdes dinero, 2 con menos de un 10 % de margen y suma 0,3 con un 25 % o más." : " Solo con los datos del mercado: la rentabilidad se añadirá más adelante."}
        </p>
      </details>
    </section>
  );
}

/** Review lines for the conclusions: what customers complain about and how good the competition is. */
function conclusionesResenas(estudio: EstudioH10): string[] {
  const a = analizarResenas(estudio);
  if (!a) return [];
  const prod = (n: number) => `${n} ${n === 1 ? "producto" : "productos"}`;
  const [q1, q2] = a.quejas;
  const e1 = a.elogios[0];
  return [
    q1 ? `La queja más repetida de la competencia: **«${q1.texto.toLowerCase()}»** (en ${prod(q1.productos)})${q2 ? `, seguida de «${q2.texto.toLowerCase()}» (en ${prod(q2.productos)})` : ""}.` : "",
    e1 ? `Lo que más valoran los clientes: **«${e1.texto.toLowerCase()}»** (en ${prod(e1.productos)}): tu producto también tiene que cumplirlo.` : "",
  ].filter(Boolean);
}

/** Keyword lines for the conclusions: the must-have keywords and the best opportunity in the best country. */
function conclusionesPalabras(pais: string, palabras: Record<string, PalabrasMercado> | undefined): string[] {
  const datos = palabras?.[pais];
  if (!datos) return [];
  const max = Math.max(...datos.palabras.map((p) => p.busquedas));
  const orden = [...datos.palabras].sort((a, b) => b.busquedas - a.busquedas);
  const imprescindibles = orden.filter((p) => clasificarPalabra(p, max) === "imprescindible").slice(0, 3);
  const oportunidad = orden.find((p) => clasificarPalabra(p, max) === "oportunidad");
  const lider = [...posicionesDeRivales(datos)].sort((a, b) => b.busquedasCaptadas - a.busquedasCaptadas)[0];
  return [
    imprescindibles.length ? `Tu título en ${nombrePais(pais)} debe llevar: ${imprescindibles.map((p) => `**«${p.texto}»**`).join(", ")}.` : "",
    oportunidad ? `Oportunidad de palabra clave: **«${oportunidad.texto}»** (${formatNumero(oportunidad.busquedas)} búsquedas y solo ${oportunidad.densidadTitulos} títulos la usan).` : "",
    lider ? `En palabras clave manda **${lider.rival}**: ${lider.enTop10} en el top 10, que le traen ${formatNumero(lider.busquedasCaptadas)} búsquedas al mes.` : "",
  ].filter(Boolean);
}

function PestanaCompetidores({ estudio, palabras }: { estudio: EstudioH10; palabras: Record<string, PalabrasMercado> }) {
  const [pais, setPais] = usePaisEstudio(estudio.mercados.map((m) => m.codigoPais));
  /** Open competitor card: «country|brand». */
  const [abierta, setAbierta] = useState<string | null>(null);
  const tieneFicha = (codigo: string, marca: string) => !!palabras[codigo]?.rivales.includes(marca);
  const filas = estudio.mercados
    .filter((m) => !pais || m.codigoPais === pais)
    .flatMap((m) => m.competidores.map((c) => ({ m, c, eur: c.facturacion * cambioAEur(m) })))
    .sort((a, b) => b.eur - a.eur);
  const moneda = (v: number, m: MercadoXray) => formatMoneda(v, m.moneda);
  // Share of the market shown: every country together (in euros) under «Todos», else the chosen country. So the
  // order by revenue and the share always agree.
  const totalMercado = filas.reduce((t, f) => t + f.eur, 0);

  return (
    <Tarjeta titulo="Competidores" subtitulo="Ordenados por facturación, de más a menos. «% del mercado»: lo que se lleva del total (con «Todos», de todos los países juntos; con un país, de ese país). Toca un producto para abrirlo en Amazon (↗). Las marcas con ▸ tienen ficha con sus palabras clave.">
      <div className="mb-3 flex flex-wrap gap-1.5">
        {[null, ...estudio.mercados.map((m) => m.codigoPais)].map((p) => (
          <button
            key={p ?? "todos"}
            onClick={() => setPais(p)}
            aria-pressed={pais === p}
            className={`inline-flex h-7 items-center gap-1.5 rounded-lg border px-2.5 text-xs transition-colors ${pais === p ? "border-accent-500/60 bg-accent-500/10 text-ink-100" : "border-white/[0.08] text-ink-400 hover:text-ink-100"}`}
          >
            {p ? <Pais codigo={p} corto /> : "Todos"}
          </button>
        ))}
      </div>
      <div className="-mx-4 overflow-x-auto px-4">
        <table className="tabular w-full min-w-[980px] text-sm">
          <thead>
            <tr className="border-b border-white/[0.08] text-left text-xs text-ink-400">
              <th className="px-2 py-2 font-medium">País</th>
              <th className="px-2 py-2 font-medium">Producto</th>
              <th className="px-2 py-2 font-medium">Marca</th>
              <th className="px-2 py-2 text-right font-medium">Precio</th>
              <th className="px-2 py-2 text-right font-medium">Ventas/mes</th>
              <th className="px-2 py-2 text-right font-medium">Facturación/mes</th>
              <th className="px-2 py-2 text-right font-medium">Valoración</th>
              <th className="px-2 py-2 text-right font-medium">Reseñas</th>
              <th className="px-2 py-2 text-right font-medium" title={pais ? `Parte de lo que factura el mercado de ${nombrePais(pais)}` : "Parte de lo que factura el mercado de todos los países juntos (en euros)"}>% del mercado</th>
            </tr>
          </thead>
          <tbody>
            {filas.map(({ m, c, eur }, i) => {
              const clave = `${m.codigoPais}|${c.marca}`;
              const ficha = tieneFicha(m.codigoPais, c.marca);
              // The card opens under the brand's first (highest-earning) row in that country.
              const primera = filas.findIndex((f) => f.m.codigoPais === m.codigoPais && f.c.marca === c.marca) === i;
              return (
              <Fragment key={`${m.codigoPais}-${c.puesto}-${i}`}>
              <tr className="border-b border-white/[0.05]">
                <td className="px-2 py-2">
                  <Pais codigo={m.codigoPais} corto />
                </td>
                <td className="max-w-72 px-2 py-2">
                  <a
                    href={enlaceAmazon(m.codigoPais, c.asin, c.titulo)}
                    target="_blank"
                    rel="noreferrer"
                    title={`${c.titulo} — abrir en Amazon`}
                    className="group flex items-center gap-1.5 text-ink-100 hover:text-accent-300"
                  >
                    <span className="truncate group-hover:underline">{c.titulo}</span>
                    <span aria-hidden className="shrink-0 text-xs text-ink-500 group-hover:text-accent-300">↗</span>
                  </a>
                  {c.etiquetas.length > 0 && (
                    <span className="mt-0.5 flex gap-1">
                      {c.etiquetas.map((t) => (
                        <span key={t} className="rounded bg-serie-ventas/15 px-1 text-[10px] font-medium text-ink-200">
                          {t}
                        </span>
                      ))}
                    </span>
                  )}
                </td>
                <td className="px-2 py-2 text-ink-300">
                  {ficha && primera ? (
                    <button onClick={() => setAbierta(abierta === clave ? null : clave)} aria-expanded={abierta === clave} className="inline-flex items-center gap-1 text-accent-300 hover:text-accent-400">
                      <span aria-hidden className={`inline-block transition-transform ${abierta === clave ? "rotate-90" : ""}`}>▸</span>
                      {c.marca}
                    </button>
                  ) : (
                    c.marca
                  )}
                </td>
                <td className="px-2 py-2 text-right">{moneda(c.precio, m)}</td>
                <td className="px-2 py-2 text-right">{c.ventas !== null ? formatNumero(c.ventas) : <span className="text-ink-600">—</span>}</td>
                <td className="px-2 py-2 text-right font-medium text-ink-100">{moneda(c.facturacion, m)}</td>
                <td className="px-2 py-2 text-right whitespace-nowrap">
                  {c.valoracion ? (
                    // 4,5 or more: hard to beat · under 4: unhappy customers, room for a better product.
                    <span className={c.valoracion >= 4.5 ? "text-success" : c.valoracion < 4 ? "text-danger" : "text-ink-100"} title={`${c.valoracion.toLocaleString("es-ES")} de 5 estrellas`}>
                      <span className="text-accent-400">★</span> {c.valoracion.toLocaleString("es-ES", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}
                    </span>
                  ) : (
                    <span className="text-ink-600">—</span>
                  )}
                </td>
                <td className="px-2 py-2 text-right whitespace-nowrap">
                  {formatNumero(c.resenas)}
                  {c.variacionResenas !== 0 && (
                    <span className={`ml-1 text-xs ${c.variacionResenas > 0 ? "text-success" : "text-danger"}`}>
                      ({c.variacionResenas > 0 ? "+" : ""}
                      {formatNumero(c.variacionResenas)})
                    </span>
                  )}
                </td>
                <td className="px-2 py-2 text-right font-semibold whitespace-nowrap text-success">
                  {totalMercado ? `${(Math.round((eur / totalMercado) * 1000) / 10).toLocaleString("es-ES")} %` : "—"}
                </td>
              </tr>
              {ficha && primera && abierta === clave && (
                <tr className="border-b border-white/[0.05] bg-ink-950/40">
                  <td colSpan={9} className="px-3 py-3">
                    <FichaCompetidor marca={c.marca} mercado={m} palabras={palabras[m.codigoPais]} />
                  </td>
                </tr>
              )}
              </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </Tarjeta>
  );
}

/** A competitor in one country: its listings there (Xray) and where it ranks (Cerebro). */
function FichaCompetidor({ marca, mercado, palabras }: { marca: string; mercado: MercadoXray; palabras: PalabrasMercado }) {
  const listings = mercado.competidores.filter((c) => c.marca === marca);
  const pos = posicionesDeRivales(palabras).find((r) => r.rival === marca);
  const precios = listings.map((l) => l.precio);
  const datos = [
    { t: "Listings en el top", v: formatNumero(listings.length) },
    { t: "Facturación/mes", v: formatMoneda(Math.round(listings.reduce((s, l) => s + l.facturacion, 0)), mercado.moneda).replace(",00", "") },
    { t: "Precios", v: precios.length > 1 ? `${formatMoneda(Math.min(...precios), mercado.moneda)} – ${formatMoneda(Math.max(...precios), mercado.moneda)}` : formatMoneda(precios[0], mercado.moneda) },
    { t: "Reseñas (máx.)", v: formatNumero(Math.max(...listings.map((l) => l.resenas))) },
    { t: "Palabras en el top 10", v: pos ? `${pos.enTop10} de ${palabras.palabras.length}` : "—" },
    { t: "Búsquedas que capta", v: pos ? formatNumero(pos.busquedasCaptadas) : "—" },
  ];
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm font-semibold text-ink-100">
        Ficha de {marca} en {nombrePais(mercado.codigoPais)}
      </p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {datos.map((d) => (
          <div key={d.t} className="rounded-lg border border-white/[0.06] bg-ink-900/80 px-3 py-2">
            <p className="text-[11px] text-ink-400">{d.t}</p>
            <p className="tabular mt-0.5 text-sm font-semibold text-ink-100">{d.v}</p>
          </div>
        ))}
      </div>
      {pos && pos.mejores.length > 0 && (
        <p className="flex flex-wrap items-center gap-1.5 text-xs text-ink-400">
          Sus mejores posiciones:
          {pos.mejores.map((x) => (
            <span key={x.texto} className="tabular rounded bg-white/[0.04] px-1.5 py-0.5 text-ink-300">
              {x.texto} <span className={x.posicion <= 3 ? "font-semibold text-success" : "text-ink-100"}>#{x.posicion}</span>
            </span>
          ))}
        </p>
      )}
    </div>
  );
}
