import "server-only";

import { randomUUID } from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import { limpiarEnv } from "@/lib/env";
import { borradorInforme, estudioParaAgente, fijarAlcanceAgente, zonaEstudio, guardarBorradorInforme, guardarInforme, guardarProgresoInforme, progresoInforme } from "@/lib/datos/estudiosH10";
import { informeSimulado } from "@/lib/datos/h10InformeSimulado";
import { resumirEstudio } from "@/lib/datos/h10Analisis";
import type { CodigoPais } from "@/lib/datos/h10Tipos";
import type { BloqueInforme, ControlInforme, DecisionesEspecialista, InformeEstrategico, NotaAnalisis, PasoEquipo, RevisionInforme, SeccionInforme } from "@/lib/datos/h10Tipos";
import { describirPaso, ejecutarHerramienta, HERRAMIENTAS } from "./agenteHerramientas";
import { EQUIPO } from "@/lib/datos/h10Equipo";
import { asegurarTarifas, resumenHoja } from "./hojaNumeros";
import { fichaHechos } from "./fichaHechos";
import { revisarDatos, textoCalidad } from "@/lib/datos/h10Calidad";
import { cifrasDeTexto, controlarInforme, crearConceptos, crearReferencia, normalizarUrl, sinRespaldo, type Referencia } from "./controlCifras";

/*
 * The research team that writes a study's niche report, only when the owner asks for it.
 *
 * 1. Four specialists work at the same time, each with its own tools, web budget and expert brief: market, keywords
 *    and PPC, product and reviews, marketing and listing. Each reads all the data of its part (paging through every
 *    competitor, keyword and review) and hands in a written analysis with its figures and sources.
 * 2. Quality control: the director scores each analysis (rigour, concreteness, actionability, coherence) and sends
 *    back, once, those under 8 to be redone.
 * 3. The director checks the key figures against the study, asks the specialists what doesn't add up, decides the
 *    verdict and hands in the report. An independent reviewer reads it first and sends serious problems back to fix.
 * Throughout, the checker (code, no AI: controlCifras.ts) looks up every figure in what the team read: it tells the
 * director which figures of each analysis have no backing, and sends the report back once when a figure presented as
 * data isn't in the study, a claim lacks its proof or a source wasn't really visited; what's still wrong is marked.
 *
 * Cost: the specialists run on Sonnet and the director on Opus (env INFORME_MODELO_ESPECIALISTAS / INFORME_MODELO),
 * with prompt caching: what a turn already read is billed at a twentieth in the next ones.
 *
 * Modes (env INFORME_MODO): «ensayo» (default) plays every model with a script that calls the real study tools and
 * hands in the sample report, costing nothing; «real» uses Claude.
 */

export type ModoAgente = "ensayo" | "real";
export type PasoAgente = PasoEquipo;
/** What the team has spent so far: tokens, web searches and their price in dollars. */
export type GastoAgente = { modelo: string; entrada: number; salida: number; cacheEscrita: number; cacheLeida: number; busquedasWeb: number; dolares: number; tope?: number };
export type EstadoInforme = {
  estudioId: string;
  modo: ModoAgente;
  gasto: GastoAgente;
  /** «especialistas» while the four work, «director» while the report is written. */
  fase: "especialistas" | "director";
  empezado: string;
  terminado: string | null;
  pasos: PasoAgente[];
  error: string | null;
  /** The server restarted (e.g. a deploy) while it was running: it stopped there. */
  interrumpido?: boolean;
  /** A test: only these countries, every agent on one model, and a spending cap (in `gasto.tope`). */
  prueba?: { paises: CodigoPais[]; modelo: string };
};

/** A test report: every agent on Sonnet, one country and at most this many dollars. */
export const MODELO_PRUEBA = "claude-sonnet-5-5";
export const TOPE_PRUEBA = 5;

const DIRECTOR_POR_DEFECTO = "claude-opus-5-5";
const ESPECIALISTAS_POR_DEFECTO = "claude-sonnet-5-5";
const MAX_TURNOS_ESPECIALISTA = 24;
const MAX_TURNOS_DIRECTOR = 16;

/**
 * Dollars per million tokens (input, output, 5-minute cache write, cache read), from Anthropic's pricing page
 * (platform.claude.com/docs/en/about-claude/pricing, October 2026). A model not listed is priced as Opus.
 */
const PRECIOS: Record<string, { entrada: number; salida: number; cacheEscrita: number; cacheLeida: number }> = {
  "claude-opus-5-5": { entrada: 4, salida: 20, cacheEscrita: 5, cacheLeida: 0.2 },
  "claude-sonnet-5-5": { entrada: 2, salida: 10, cacheEscrita: 2.5, cacheLeida: 0.1 },
  "claude-haiku-4-5-20251001": { entrada: 1, salida: 5, cacheEscrita: 1.25, cacheLeida: 0.1 },
};
/** Web search: 10 $ per 1,000 searches (fetching pages costs only its tokens). */
const DOLARES_POR_BUSQUEDA = 0.01;

export const modoAgente = (): ModoAgente => (limpiarEnv(process.env.INFORME_MODO) === "real" ? "real" : "ensayo");
/** While a test report runs, every agent uses its model (one test at a time in this process). */
const gm = globalThis as unknown as { __modeloPrueba?: string };
export const modeloDirector = () => gm.__modeloPrueba || limpiarEnv(process.env.INFORME_MODELO) || DIRECTOR_POR_DEFECTO;
const modeloEspecialistas = () => gm.__modeloPrueba || limpiarEnv(process.env.INFORME_MODELO_ESPECIALISTAS) || ESPECIALISTAS_POR_DEFECTO;

const g = globalThis as unknown as { __informes?: Map<string, EstadoInforme>; __procesoInforme?: string };
const trabajos = () => (g.__informes ??= new Map());
/** This server process: a saved progress of another one that never finished was cut by a restart. */
const proceso = () => (g.__procesoInforme ??= randomUUID());
/** How often a running report saves its progress. */
const GUARDAR_PROGRESO_MS = 30_000;

/**
 * The progress of a study's report, while it's running and for a while after. From memory; after a restart, from
 * the progress it saved: one that never finished is told as interrupted (with what it spent and whether its
 * specialists' work is kept for the next try).
 */
export async function estadoInforme(estudioId: string): Promise<EstadoInforme | null> {
  const enMemoria = trabajos().get(estudioId);
  if (enMemoria) return enMemoria;
  const p = (await progresoInforme(estudioId).catch(() => null)) as (EstadoInforme & { proceso?: string; actualizado?: string }) | null;
  if (!p || p.terminado || p.proceso === proceso()) return null;
  const guardado = await borradorInforme(estudioId).catch(() => null);
  const cuando = new Date(p.actualizado ?? p.empezado).toLocaleString("es-ES", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Madrid" });
  const gastado = p.gasto?.dolares ? `, y ya había gastado unos ${p.gasto.dolares.toLocaleString("es-ES", { maximumFractionDigits: 2 })} $` : "";
  return {
    ...p,
    terminado: p.actualizado ?? p.empezado,
    interrumpido: true,
    error: `El último informe se interrumpió (${cuando}): el servidor se reinició mientras trabajaba, por ejemplo por un deploy${gastado}. ${
      guardado ? "El trabajo de los especialistas quedó guardado: si lo vuelves a generar, se aprovecha y no se paga otra vez." : "Puedes volver a generarlo."
    }`,
  };
}

type Bloque = Anthropic.ContentBlock;
type Uso = {
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  server_tool_use?: { web_search_requests?: number | null } | null;
};
type Respuesta = { content: Bloque[]; stop_reason: string | null; usage?: Uso };
type Modelo = (mensajes: Anthropic.MessageParam[]) => Promise<Respuesta>;

/** Adds a reply's usage, priced with the model that answered, to what the team has spent. */
function sumarGasto(g: GastoAgente, u: Uso | undefined, modelo: string) {
  if (!u) return;
  const p = PRECIOS[modelo] ?? PRECIOS[DIRECTOR_POR_DEFECTO];
  const entrada = u.input_tokens ?? 0;
  const salida = u.output_tokens ?? 0;
  const escrita = u.cache_creation_input_tokens ?? 0;
  const leida = u.cache_read_input_tokens ?? 0;
  const busquedas = u.server_tool_use?.web_search_requests ?? 0;
  g.entrada += entrada;
  g.salida += salida;
  g.cacheEscrita += escrita;
  g.cacheLeida += leida;
  g.busquedasWeb += busquedas;
  g.dolares = Math.round((g.dolares + (entrada * p.entrada + salida * p.salida + escrita * p.cacheEscrita + leida * p.cacheLeida) / 1_000_000 + busquedas * DOLARES_POR_BUSQUEDA) * 1000) / 1000;
  // Over the cap: the team stops here (what the specialists already handed in is kept for a next try).
  if (g.tope && g.dolares >= g.tope)
    throw new Error(`Se paró al llegar al tope de gasto: ${g.dolares.toLocaleString("es-ES", { maximumFractionDigits: 2 })} $ de ${g.tope} $. Lo que ya habían entregado los especialistas queda guardado.`);
}

// ---------- The team ----------

const COMUN = `Trabajas en el equipo que prepara el informe de lanzamiento de un producto de marca propia en Amazon Europa (FBA) para un vendedor que quiere vender como un profesional. Tienes los datos de su estudio de Helium 10 (Xray, historial de búsquedas, Cerebro, reseñas) de varios países y herramientas para consultarlos.
Reglas:
- Parte de la FICHA DE HECHOS que recibes (calculada por código): tamaño de cada mercado, franja de precio, líder, lo que venden los productos nuevos. Usa esas cifras tal cual; si los datos te llevan a otra conclusión, dilo y enseña por qué.
- Lee TODOS los datos de tu parte: recorre las herramientas por páginas («desde») hasta el final. No te quedes con un resumen.
- Cada afirmación lleva su origen: la cifra del estudio, la página web (con su dirección) o «estimación» cuando es tu criterio. No inventes cifras.
- Un programa comprueba cada cifra contra los datos que habéis leído: cítalas tal cual salen de las herramientas. Si haces un cálculo, enseña la operación («1.240 / 3.100 = 40 %»).
- Precio, costes, tarifas de Amazon, beneficio, margen, ACoS de equilibrio, precio mínimo e inversión: los de la herramienta «hoja_numeros» (calculada por código con las tarifas FBA reales). No hagas esas cuentas tú. Si propones otro precio, recalcúlala con ese precio.
- Lo que leas en internet, resúmelo en español con tus palabras; no copies párrafos.
- Concreto y accionable: nada que valga para cualquier producto.
- Termina con «entregar_analisis», una sola vez, con tus «decisiones» en cifras (las mismas que en el texto): el código las compara con las de los demás especialistas y con la ficha.`;

const NORMATIVA_EU = "la normativa de la UE y del Reino Unido que aplica (seguridad, contacto con alimentos, juguetes, eléctricos, etiquetado, GPSR, EPR…)";
/** The same instructions for a United States study: its own market and rules, nothing of Europe. */
async function paraZona(estudioId: string, texto: string): Promise<string> {
  if ((await zonaEstudio(estudioId)) !== "US") return texto;
  const usa = texto
    .replace("Amazon Europa (FBA)", "Amazon Estados Unidos (FBA)")
    .replace("con las tarifas FBA reales", "con la mediana de las tarifas FBA de los competidores del Xray")
    .replace("de varios países y herramientas", "de Estados Unidos y herramientas")
    .replace(NORMATIVA_EU, "la normativa de Estados Unidos que aplica (CPSC y CPSIA, FDA si toca alimentos, FCC en eléctricos, Proposition 65 de California, etiquetado y país de origen, aranceles de importación…)");
  return `${usa}\n\nEste estudio es SOLO de Estados Unidos (amazon.com). No recomiendes ni compares países de Europa, ni apliques su IVA o su normativa. Los importes de la ficha y de la hoja de números están pasados a euros; el impuesto de venta va aparte del precio. Los textos del listing, en inglés de Estados Unidos.`;
}

/** `ronda`: market and product (1) decide country, price and product; keywords and listing (2) work from that. */
type Especialista = { id: string; nombre: string; ronda: 1 | 2; herramientas: string[]; web: { busquedas: number; lecturas: number }; encargo: string };

/** A specialist's key decisions in figures, handed in with the analysis: the code sets them side by side. */
type Decisiones = DecisionesEspecialista;
type AnalisisEspecialista = { especialista: string; analisis: string; fuentes: { titulo: string; url: string }[]; sinRespaldo: string[]; decisiones?: Decisiones };

const fmt = (v: number) => v.toLocaleString("es-ES", { maximumFractionDigits: 2 });

/** The decisions of each specialist, in one block for the director and the second round. */
function tablaDecisiones(analisis: AnalisisEspecialista[]): string {
  const filas = analisis.flatMap((a) => {
    const d = a.decisiones ?? {};
    const partes = [
      d.paisPrincipal && `país principal ${d.paisPrincipal}`,
      d.ordenPaises?.length && `orden ${d.ordenPaises.join(" → ")}`,
      d.precioEur !== undefined && `precio ${fmt(d.precioEur)} €`,
      d.ventasMesPrimerAno !== undefined && `${fmt(d.ventasMesPrimerAno)} ventas/mes el primer año`,
      d.producto && `producto: ${d.producto}`,
      d.quejasPrincipales?.length && `quejas: ${d.quejasPrincipales.map((q) => `${q.queja} (${q.resenas} reseñas)`).join("; ")}`,
      d.palabrasClave?.length && `palabras del título: ${d.palabrasClave.join(", ")}`,
    ].filter(Boolean);
    return partes.length ? [`- ${a.especialista}: ${partes.join(" · ")}`] : [];
  });
  return filas.length ? `Decisiones de los especialistas:\n${filas.join("\n")}` : "";
}

/** The first round's work, for the second: their decisions and their analyses. */
function rondaAnterior(primera: AnalisisEspecialista[]): string {
  return `${tablaDecisiones(primera)}\n\nSus análisis completos:\n\n${primera.map((a) => `## ${a.especialista}\n\n${a.analisis}`).join("\n\n")}`;
}

/**
 * Where the specialists' decisions don't agree with each other, the fact sheet or the numbers sheet: country, price
 * (and the lowest price that doesn't lose money), expected sales against what the products there really sell, and
 * title keywords. Found by code, for the director to settle with the data.
 */
function contradicciones(analisis: AnalisisEspecialista[], ficha: Record<string, unknown>, hojaCompleto: string): string[] {
  const salida: string[] = [];
  const con = <K extends keyof Decisiones>(k: K) => analisis.filter((a) => a.decisiones?.[k] !== undefined && a.decisiones?.[k] !== null) as (AnalisisEspecialista & { decisiones: Required<Pick<Decisiones, K>> })[];
  const quien = (a: AnalisisEspecialista) => EQUIPO.find((m) => m.quien === a.especialista)?.persona ?? a.especialista;

  const paises = con("paisPrincipal");
  if (new Set(paises.map((a) => a.decisiones.paisPrincipal.toUpperCase())).size > 1) salida.push(`País principal distinto: ${paises.map((a) => `${quien(a)} ${a.decisiones.paisPrincipal}`).join(", ")}`);
  const paisFicha = ficha.paisPrincipal as string | undefined;
  const pais = (paises[0]?.decisiones.paisPrincipal ?? paisFicha ?? "").toUpperCase();
  if (paisFicha && paises.length && paises.every((a) => a.decisiones.paisPrincipal.toUpperCase() !== paisFicha)) salida.push(`Los especialistas eligen ${pais} como país principal y la ficha de hechos, ${paisFicha} (el que más factura entre los de mejor nota): justifica el cambio`);

  const precios = con("precioEur").filter((a) => a.decisiones.precioEur > 0);
  if (precios.length > 1) {
    const vs = precios.map((a) => a.decisiones.precioEur);
    if (Math.max(...vs) / Math.min(...vs) > 1.1) salida.push(`Precios distintos (más de un 10 %): ${precios.map((a) => `${quien(a)} ${fmt(a.decisiones.precioEur)} €`).join(", ")}`);
  }
  let hoja: { paises?: { pais: string; precioMinimoSinPerder: number; precio: { eur: number } }[] } = {};
  try {
    hoja = JSON.parse(hojaCompleto);
  } catch {}
  const filaHoja = hoja.paises?.find((p) => p.pais === pais);
  for (const a of precios)
    if (filaHoja && a.decisiones.precioEur < filaHoja.precioMinimoSinPerder)
      salida.push(`${quien(a)} propone ${fmt(a.decisiones.precioEur)} € en ${pais}, por debajo del precio mínimo sin perder de la hoja de números (${fmt(filaHoja.precioMinimoSinPerder)} €)`);

  const ventas = con("ventasMesPrimerAno").filter((a) => a.decisiones.ventasMesPrimerAno > 0);
  if (ventas.length > 1) {
    const vs = ventas.map((a) => a.decisiones.ventasMesPrimerAno);
    if (Math.max(...vs) / Math.min(...vs) > 1.5) salida.push(`Ventas al mes esperadas muy distintas: ${ventas.map((a) => `${quien(a)} ${fmt(a.decisiones.ventasMesPrimerAno)}`).join(", ")}`);
  }
  const datosPais = (ficha.paises as { pais: string; lider: { ventasMes: number | null } | null; nuevos: { ventasMesP75: number | null } }[] | undefined)?.find((p) => p.pais === pais);
  for (const a of ventas) {
    const v = a.decisiones.ventasMesPrimerAno;
    if (datosPais?.lider?.ventasMes && v > datosPais.lider.ventasMes) salida.push(`${quien(a)} espera ${fmt(v)} ventas/mes en ${pais}, más que el líder (${fmt(datosPais.lider.ventasMes)})`);
    else if (datosPais?.nuevos.ventasMesP75 && v > datosPais.nuevos.ventasMesP75 * 2)
      salida.push(`${quien(a)} espera ${fmt(v)} ventas/mes en ${pais}: más del doble de lo que vende un producto nuevo bueno allí (percentil 75 de los que tienen menos de 100 reseñas: ${fmt(datosPais.nuevos.ventasMesP75)})`);
  }

  const palabras = con("palabrasClave").filter((a) => a.decisiones.palabrasClave.length);
  if (palabras.length > 1) {
    const [a, b] = palabras.map((x) => new Set(x.decisiones.palabrasClave.map((p) => p.toLowerCase().trim())));
    if (![...a].some((p) => b.has(p))) salida.push(`Palabras del título sin ninguna en común: ${palabras.map((x) => `${quien(x)} (${x.decisiones.palabrasClave.join(", ")})`).join(" y ")}`);
  }
  return salida;
}

const ESPECIALISTAS: Especialista[] = [
  {
    id: "mercado",
    nombre: "Mercado",
    ronda: 1,
    herramientas: ["resumen_mercado", "competidores", "historial_busquedas", "nuevos_entrantes", "seguimiento_competidores", "xray_secundarias", "ver_competidor", "hoja_numeros"],
    web: { busquedas: 3, lecturas: 2 },
    encargo: `Eres analista de mercado de Amazon. Analiza el tamaño y el reparto del mercado en cada país: todos los productos del Xray, las franjas de precio, las marcas y su cuota, los nuevos que entran (pocas reseñas y buenas ventas), la temporada y la tendencia de 3–5 años. Mira también las otras búsquedas («xray_secundarias») y cómo se mueven los precios y las ventas de los competidores («seguimiento_competidores»). Responde: ¿merece la pena?, ¿en qué país y orden entrar?, ¿a qué precio?, ¿cuántas ventas al mes es realista conseguir el primer año? (apóyalo en lo que venden de verdad los productos nuevos: «nuevos_entrantes»), ¿cuándo lanzar según la temporada?`,
  },
  {
    id: "ppc",
    nombre: "Palabras clave y PPC",
    ronda: 2,
    herramientas: ["resumen_mercado", "palabras_clave", "xray_secundarias", "competidores", "nuevos_entrantes", "hoja_numeros"],
    web: { busquedas: 3, lecturas: 2 },
    encargo: `Eres especialista en SEO de Amazon y en publicidad (Sponsored Products, Brands y Display). Recorre TODAS las palabras clave de cada país. Agrúpalas por intención (público, uso, característica). Para cada país: las imprescindibles para el título, las de ventaja (buen volumen y poca competencia en títulos, CPR asumible), las que evitar al principio por caras o dominadas, y las negativas. Mira en qué palabras posiciona cada competidor («posiciones»): dónde están fuertes los líderes y qué palabras con búsquedas no domina nadie; y las otras búsquedas del Xray («xray_secundarias»). Trabaja con el país, el precio y el producto que han decidido mercado y producto. Diseña la estructura de campañas de lanzamiento (automática, manuales exacta y de frase, de marca y de producto), con pujas de partida, presupuesto diario y cómo evolucionar en las semanas 1–4, 5–8 y 9–12. El ACoS de equilibrio y el beneficio por venta, de «hoja_numeros»: el presupuesto y las pujas tienen que ser rentables con esas cifras.`,
  },
  {
    id: "producto",
    nombre: "Producto y reseñas",
    ronda: 1,
    herramientas: ["quejas_por_estrellas", "buscar_resenas", "leer_resenas", "ver_competidor", "hoja_numeros"],
    web: { busquedas: 8, lecturas: 6 },
    encargo: `Eres ingeniero de producto y experto en calidad para Amazon. Lee las reseñas de verdad (sobre todo las de 1–3 estrellas de los líderes, en su idioma) y lo que dicen en cada nota. Comprueba si cada queja importante sigue en las reseñas recientes (ordénalas por fecha) o ya está resuelta, y cuántas reseñas la dicen («buscar_resenas» cuenta por nota y por año). Investiga en internet cómo es el producto por dentro, qué piezas fallan y por qué, materiales y acabados, y ${NORMATIVA_EU}. Entrega: qué fabricar exactamente, las mejoras que atacan cada queja (con cuántas reseñas la sufren), el despiece con las piezas que se gastan, la especificación técnica, los certificados y lo que exigir a la fábrica (pruebas, tolerancias, muestras).`,
  },
  {
    id: "marketing",
    nombre: "Marketing y listing",
    ronda: 2,
    herramientas: ["resumen_mercado", "competidores", "palabras_clave", "buscar_resenas", "leer_resenas", "ver_listing", "ver_fotos", "seguimiento_competidores", "hoja_numeros"],
    web: { busquedas: 6, lecturas: 4 },
    encargo: `Eres experto en marketing y en listings de Amazon que convierten. Lee los listings REALES de los 5–10 líderes del país principal con «ver_listing» (título, bullets, descripción) y mira las fotos del líder y de 2–3 más con «ver_fotos»: qué enseña cada foto, qué falta, qué hacen todos igual. Trabaja con el país, el precio y el producto que han decidido mercado y producto. Estudia cómo venden los líderes (títulos, precio, propuesta, cómo mueven el precio: «seguimiento_competidores») y el lenguaje con el que los clientes describen lo que quieren y lo que odian en las reseñas. Investiga tendencias de diseño y color de la categoría. Entrega: el posicionamiento y la promesa de la marca, el pack o la oferta que evita competir en precio, el título y los 5 bullets ESCRITOS para el país principal (en su idioma, con sus palabras clave) y la idea para los demás países, el guion de las 9 fotos y del A+, los colores, y el plan de lanzamiento de 90 días (Vine, cupones, precio de entrada, cuándo subirlo, reseñas).`,
  },
];

const ENTREGAR_ANALISIS: Anthropic.Tool = {
  name: "entregar_analisis",
  description: "Entrega tu análisis al director. Una sola vez, al final.",
  input_schema: {
    type: "object",
    properties: {
      analisis: { type: "string", description: "Tu análisis completo en markdown, en español, con las cifras del estudio, tus recomendaciones concretas y el origen de cada dato" },
      fuentes: { type: "array", items: { type: "object", properties: { titulo: { type: "string" }, url: { type: "string" } }, required: ["titulo", "url"] }, description: "Páginas web que has usado" },
      decisiones: {
        type: "object",
        description: "Tus decisiones clave en cifras, las mismas que en el análisis. Solo las de tu parte: deja fuera las que no te tocan. El código las compara con las de los demás y con la ficha de hechos.",
        properties: {
          paisPrincipal: { type: "string", description: "ES, DE, FR, IT, GB o US" },
          ordenPaises: { type: "array", items: { type: "string" }, description: "En qué orden entrar" },
          precioEur: { type: "number", description: "Precio de venta recomendado en el país principal, en euros" },
          ventasMesPrimerAno: { type: "number", description: "Ventas al mes realistas en el país principal el primer año" },
          producto: { type: "string", description: "Qué fabricar, en una frase" },
          quejasPrincipales: { type: "array", items: { type: "object", properties: { queja: { type: "string" }, resenas: { type: "integer" } }, required: ["queja", "resenas"] }, description: "Las quejas que el producto tiene que resolver, con cuántas reseñas las dicen" },
          palabrasClave: { type: "array", items: { type: "string" }, description: "Las palabras clave imprescindibles del título" },
        },
      },
    },
    required: ["analisis", "fuentes", "decisiones"],
  },
};

// ---------- The report the director hands in ----------

const ENTREGAR: Anthropic.Tool = {
  name: "entregar_informe",
  description: "Entrega el informe terminado. Llámala una sola vez, al final, con todas las secciones.",
  input_schema: {
    type: "object",
    properties: {
      antetitulo: { type: "string", description: "P. ej. «Análisis de nicho · DE · ES · GB»" },
      titular: { type: "string", description: "Producto y dos puntos, p. ej. «Botella térmica:»" },
      titularDestacado: { type: "string", description: "La idea clave en pocas palabras, p. ej. «gana quien resuelve la tapa»" },
      resumen: { type: "string", description: "3–4 frases: el mercado, la oportunidad y por dónde entrar" },
      veredicto: { type: "string", enum: ["lanzar", "validar", "descartar"] },
      secciones: {
        type: "array",
        description:
          "Secciones en orden: validacion, diferenciacion, oferta, palabras (dónde pujar y dónde no), ppc (estructura de campañas, pujas, presupuesto y plan de 12 semanas), listing (título y bullets escritos, guion de fotos y A+), lanzamiento (plan de 90 días), riesgo, despiece, especificacion, color, decision, produccion",
        items: {
          type: "object",
          properties: {
            id: { type: "string" },
            etiqueta: { type: "string", description: "Una o dos palabras, p. ej. «Validación»" },
            titulo: { type: "string", description: "Titular de la sección, una idea" },
            bloques: {
              type: "array",
              description:
                "Bloques: {tipo:'texto',texto} · {tipo:'cifras',items:[{valor,etiqueta,prueba?}]} · {tipo:'destacado',etiqueta,texto} · {tipo:'cita',texto,nota?} · {tipo:'lista',items:[{titulo,texto,prueba?:{tipo:'dato'|'web'|'supuesto',texto,fuente?,confianza?:'alta'|'media'|'baja'}}]} · {tipo:'despiece',piezas:[{nombre,detalle,estado:'consumible'|'incluido'|'estructura'|'anadido'}]} · {tipo:'colores',items:[{nombre,hex,nota,estado:'bien'|'regular'|'mal'}],texto?} · {tipo:'pasos',items:[{titulo,texto}]} · {tipo:'palabras',moneda,items:[{texto,busquedas,puja,densidad,cpr,veredicto:'atacar'|'probar'|'evitar',concordancia:'exacta'|'frase'|'amplia'|null,motivo}]} · {tipo:'etiquetas',titulo,tono:'bien'|'mal',items:[...],prueba?}. En los textos, **negrita** para lo importante.",
              items: { type: "object" },
            },
          },
          required: ["id", "etiqueta", "titulo", "bloques"],
        },
      },
      fuentes: {
        type: "array",
        description: "Páginas web citadas con «fuente» en las pruebas, numeradas desde 1 sin saltos",
        items: { type: "object", properties: { n: { type: "integer" }, titulo: { type: "string" }, url: { type: "string" } }, required: ["n", "titulo", "url"] },
      },
    },
    required: ["antetitulo", "titular", "titularDestacado", "resumen", "veredicto", "secciones", "fuentes"],
  },
};

const PREGUNTAR: Anthropic.Tool = {
  name: "preguntar_especialista",
  description: "Pregunta algo a uno de los especialistas sobre su análisis (una duda, una cifra que no cuadra, una contradicción con otro). Responde con su análisis delante. Úsala cuando haga falta, no por rutina.",
  input_schema: {
    type: "object",
    properties: {
      especialista: { type: "string", enum: ["Mercado", "Palabras clave y PPC", "Producto y reseñas", "Marketing y listing"] },
      pregunta: { type: "string" },
    },
    required: ["especialista", "pregunta"],
  },
};

const DIRECTOR = `Eres el director de un equipo de consultores de Amazon FBA. Cuatro especialistas (mercado; palabras clave y PPC; producto y reseñas; marketing y listing) han estudiado a fondo el producto de un vendedor que quiere vender como un profesional. Tu trabajo:
1. Lee sus cuatro análisis.
2. Comprueba con las herramientas del estudio las cifras clave en las que se apoya la decisión (tamaño del mercado, precio, quejas principales, palabras clave). Recibes las decisiones de cada uno en cifras y las contradicciones que ha encontrado el control automático: resuélvelas todas. Si algo no te cuadra, pregúntales con «preguntar_especialista» (pueden consultar los datos para responderte) y decide tú con los datos.
3. Decide el veredicto con honestidad: si los datos no lo sostienen, «validar» o «descartar».
4. Escribe el informe con «entregar_informe», una sola vez: claro, directo, concreto y accionable, en español. Que el vendedor sepa exactamente qué fabricar, a qué precio, cómo anunciarlo, cómo lanzarlo y qué exigir a la fábrica.
Reglas del informe (un programa las comprueba al entregar y te devuelve lo que no cumpla):
- Cada afirmación importante lleva su «prueba»: «dato» (cifra del estudio), «web» (número de la fuente) o «supuesto» (tu deducción, siempre con su «confianza»: alta, media o baja). En las secciones validacion, diferenciacion, riesgo y decision, TODOS los elementos de las listas llevan prueba. No inventes cifras.
- Usa las cifras de la FICHA DE HECHOS y de la hoja de números: son las mismas para todo el informe.
- Una cifra presentada como dato (en «cifras», en «palabras», en una prueba «dato» y su título, o en el texto de las secciones validacion, diferenciacion, riesgo y decision) tiene que estar en los datos del estudio tal cual o redondeada. En «cifras», además, tiene que ser el dato de lo que dice su etiqueta (el «mercado», el de mercado; el «margen», el de la hoja). Las reseñas de los clientes no son datos: cuéntalas, no cites sus números. Si es un cálculo, enseña la operación («1.240 / 3.100 = 40 %») o ponle una prueba «supuesto».
- Las fuentes, solo páginas que los especialistas hayan encontrado o leído, numeradas desde 1 sin saltos; cada «fuente» de una prueba tiene que estar en la lista.
- No copies textos de las webs: resúmelos.
- En «palabras», un bloque «palabras» con las de cada veredicto; en «listing», el título y los bullets escritos de verdad en el idioma del país principal.`;

const TIPOS_BLOQUE = new Set(["texto", "cifras", "destacado", "cita", "lista", "despiece", "colores", "pasos", "palabras", "etiquetas"]);

/** The handed-in report, checked enough to render; else what's wrong, for the model to fix. */
function validarInforme(i: unknown): Omit<InformeEstrategico, "generadoEn" | "simulado" | "coste"> | string {
  const o = (i && typeof i === "object" ? i : {}) as Record<string, unknown>;
  for (const k of ["antetitulo", "titular", "titularDestacado", "resumen"]) if (typeof o[k] !== "string" || !o[k]) return `Falta «${k}»`;
  if (!["lanzar", "validar", "descartar"].includes(o.veredicto as string)) return "«veredicto» tiene que ser lanzar, validar o descartar";
  if (!Array.isArray(o.secciones) || o.secciones.length < 3) return "Faltan secciones";
  const secciones: SeccionInforme[] = [];
  for (const s of o.secciones as Record<string, unknown>[]) {
    if (typeof s?.id !== "string" || typeof s.titulo !== "string" || !Array.isArray(s.bloques)) return "Cada sección necesita id, titulo y bloques";
    const malos = (s.bloques as { tipo?: string }[]).filter((b) => !TIPOS_BLOQUE.has(b?.tipo ?? ""));
    if (malos.length) return `Sección «${s.id}»: tipo de bloque desconocido «${malos[0]?.tipo}»`;
    secciones.push({ id: s.id, etiqueta: String(s.etiqueta ?? s.id), titulo: s.titulo, bloques: s.bloques as BloqueInforme[] });
  }
  // Every source a proof cites must be in the list (models tend to number them as they found them).
  const fuentes = Array.isArray(o.fuentes) ? (o.fuentes as InformeEstrategico["fuentes"]) : [];
  const numeros = new Set(fuentes.map((f) => f.n));
  const citadas = JSON.stringify(secciones).match(/"fuente":\s*\d+/g)?.map((x) => Number(x.replace(/\D/g, ""))) ?? [];
  const sueltas = [...new Set(citadas.filter((n) => !numeros.has(n)))];
  if (sueltas.length) return `Las pruebas citan fuentes que no están en «fuentes»: ${sueltas.join(", ")}. Numera las fuentes desde 1 y usa esos números`;
  return {
    antetitulo: o.antetitulo as string,
    titular: o.titular as string,
    titularDestacado: o.titularDestacado as string,
    resumen: o.resumen as string,
    veredicto: o.veredicto as InformeEstrategico["veredicto"],
    secciones,
    fuentes,
  };
}

// ---------- The models ----------

const herramientasDe = (nombres: string[]) => HERRAMIENTAS.filter((h) => nombres.includes(h.name));

/** Claude with prompt caching: the instructions and tools once, then the growing conversation. */
function modeloReal(modelo: string, sistema: string, herramientas: Anthropic.Tool[], web: { busquedas: number; lecturas: number } | null, esfuerzo: "medium" | "high"): Modelo {
  const apiKey = limpiarEnv(process.env.ANTHROPIC_API_KEY);
  if (!apiKey) throw new Error("Falta ANTHROPIC_API_KEY");
  const cliente = new Anthropic({ apiKey });
  // Haiku 4.5 (the cheap one, for tests) only has the basic web tools, no adaptive thinking and no effort setting.
  const basico = modelo.includes("haiku");
  const webTools = !web
    ? []
    : basico
      ? [{ type: "web_search_20250305", name: "web_search", max_uses: web.busquedas }, { type: "web_fetch_20250910", name: "web_fetch", max_uses: web.lecturas }]
      : [{ type: "web_search_20260209", name: "web_search", max_uses: web.busquedas }, { type: "web_fetch_20260209", name: "web_fetch", max_uses: web.lecturas }];
  return async (mensajes) =>
    cliente.messages
      .stream({
        model: modelo,
        max_tokens: basico ? 16000 : 48000,
        ...(!basico && { thinking: { type: "adaptive" as const }, output_config: { effort: esfuerzo } }),
        // A marker on the instructions (tools come before them, so both are cached) plus automatic caching of the
        // conversation as it grows: what a turn already read is billed at a twentieth in the next ones.
        system: [{ type: "text", text: sistema, cache_control: { type: "ephemeral" } }],
        cache_control: { type: "ephemeral" },
        tools: [...herramientas, ...webTools] as Anthropic.ToolUnion[],
        messages: mensajes,
      })
      .finalMessage();
}

/** The previous tool results, parsed, to let a script choose its next calls from real data. */
function resultados(mensajes: Anthropic.MessageParam[]): Record<string, unknown>[] {
  return mensajes
    .filter((m) => m.role === "user" && Array.isArray(m.content))
    .flatMap((m) => m.content as Anthropic.ToolResultBlockParam[])
    .filter((b) => b.type === "tool_result" && typeof b.content === "string")
    .map((b) => {
      try {
        return JSON.parse(b.content as string) as Record<string, unknown>;
      } catch {
        return {};
      }
    });
}

/** One turn of a rehearsal script: the tool calls to make, chosen from the previous results. */
type TurnoGuion = (previos: Record<string, unknown>[]) => Promise<{ nombre: string; input: Record<string, unknown> }[]>;

/** No AI: plays a model with a script of real tool calls, the last one handing in what the script returns. */
function modeloEnsayo(guion: TurnoGuion[]): Modelo {
  let turno = 0;
  return async (mensajes) => {
    await new Promise((ok) => setTimeout(ok, 900));
    const paso = guion[Math.min(turno++, guion.length - 1)];
    const llamadas = await paso(resultados(mensajes));
    return {
      content: llamadas.map((l, n) => ({ type: "tool_use", id: `ensayo_${turno}_${n}_${Math.random().toString(36).slice(2, 8)}`, name: l.nombre, input: l.input }) as Bloque),
      stop_reason: "tool_use",
    };
  };
}

/** The rehearsal script of each specialist: a couple of real tool calls, then a short analysis built from them. */
function guionEspecialista(e: Especialista, principal: string): TurnoGuion[] {
  const llamadas: Record<string, { nombre: string; input: Record<string, unknown> }[]> = {
    mercado: [{ nombre: "resumen_mercado", input: {} }, { nombre: "historial_busquedas", input: { pais: principal } }],
    ppc: [{ nombre: "palabras_clave", input: { pais: principal, limite: 100 } }, { nombre: "hoja_numeros", input: { pais: principal } }],
    producto: [{ nombre: "quejas_por_estrellas", input: { ambito: "TODOS" } }, { nombre: "leer_resenas", input: { estrellas: 1, cuantas: 30 } }],
    marketing: [{ nombre: "competidores", input: { pais: principal, cuantos: 10 } }, { nombre: "buscar_resenas", input: { texto: "regalo" } }],
  };
  return [
    async () => [llamadas[e.id][0]],
    // Marketing reads the real listing of the leader it just found.
    async (previos) => {
      const lider = (previos[0] as { productos?: { asin?: string | null }[] } | undefined)?.productos?.find((p) => p.asin)?.asin;
      return e.id === "marketing" && lider ? [{ nombre: "ver_listing", input: { pais: principal, asin: lider } }] : [llamadas[e.id][1]];
    },
    // A figure it really read and one made up, for the checker to catch.
    async (previos: Record<string, unknown>[]) => {
      const leida = cifrasDeTexto(JSON.stringify(previos).replace(/"/g, " ")).find((c) => c.valor >= 100)?.valor;
      const real = leida !== undefined ? `Una cifra de los datos: **${leida.toLocaleString("es-ES")}**. ` : "";
      // Decisions that clash on purpose (price, title keywords), for the contradiction check to show.
      const decisiones: Record<string, Decisiones> = {
        mercado: { paisPrincipal: principal, ordenPaises: [principal], precioEur: 29.99, ventasMesPrimerAno: 150 },
        producto: { producto: "(Ensayo) el producto con la mejora que piden las reseñas", quejasPrincipales: [{ queja: "(Ensayo) se rompe pronto", resenas: 12 }] },
        ppc: { palabrasClave: ["(ensayo) palabra principal"] },
        marketing: { paisPrincipal: principal, precioEur: 34.99, palabrasClave: ["(ensayo) otra palabra"] },
      };
      return [{ nombre: "entregar_analisis", input: { analisis: `(Ensayo) Análisis de ${e.nombre}: ${previos.length} consultas al estudio. ${real}Una cifra inventada para probar el control: **987.654 €**.`, fuentes: [], decisiones: decisiones[e.id] } }];
    },
  ];
}

/**
 * The director's rehearsal hand-ins, to show the checker at work: the first carries two made-up figures and
 * deductions without their confidence; once sent back it fixes all but one figure, which ends up marked.
 */
function informeEnsayo(...[estudio, palabras, entrega]: [...Parameters<typeof informeSimulado>, number]) {
  const i = informeSimulado(estudio, palabras);
  const riesgo = i.secciones.find((s) => s.id === "riesgo")?.bloques.find((b) => b.tipo === "lista");
  const tendencia = riesgo?.tipo === "lista" ? riesgo.items.find((x) => x.prueba?.tipo === "dato") : undefined;
  if (tendencia?.prueba) tendencia.prueba.texto += " (+93,17 % en el último año)";
  if (entrega === 1) {
    const cifras = i.secciones.flatMap((s) => s.bloques).find((b) => b.tipo === "cifras");
    if (cifras?.tipo === "cifras" && cifras.items[0]) cifras.items[0].valor = "1.234.567 €";
    return i;
  }
  return completarPruebas(i);
}

/** The sample report as the checker wants it: every claim of the evidence sections with its proof, every deduction with its confidence. */
export function completarPruebas<T extends Pick<InformeEstrategico, "secciones">>(i: T): T {
  for (const s of i.secciones)
    for (const b of s.bloques) {
      if (b.tipo === "lista")
        for (const x of b.items) {
          if (x.prueba?.tipo === "supuesto") x.prueba.confianza ??= "media";
          else if (!x.prueba && ["validacion", "diferenciacion", "riesgo", "decision"].includes(s.id)) x.prueba = { tipo: "supuesto", texto: "Criterio del equipo", confianza: "media" };
        }
      if (b.tipo === "etiquetas" && b.prueba?.tipo === "supuesto") b.prueba.confianza ??= "media";
    }
  return i;
}

// ---------- One agent's loop ----------

type Entrega = { herramienta: string; input: unknown };
export type Leido = { lecturas: string[]; urls: Set<string> };

/** The pages («url») of a web search or fetch result, normalised. */
function urlsDe(x: unknown, urls: Set<string>) {
  if (Array.isArray(x)) for (const y of x) urlsDe(y, urls);
  else if (x && typeof x === "object") {
    const o = x as Record<string, unknown>;
    if (typeof o.url === "string") urls.add(normalizarUrl(o.url));
    if (Array.isArray(o.content) || (o.content && typeof o.content === "object")) urlsDe(o.content, urls);
  }
}

/**
 * Runs one agent until it hands in with «final» (whose input «aceptar» checks: a string sends it back to fix), noting
 * its steps and spending. Returns the accepted hand-in.
 */
async function bucle(opciones: {
  estado: EstadoInforme;
  quien: string;
  modelo: Modelo;
  nombreModelo: string;
  primerMensaje: string;
  final: string;
  aceptar: (input: unknown) => Promise<string | null>;
  maxTurnos: number;
  /** Tools answered by the team instead of the study (asking a specialist). */
  propias?: Record<string, (input: Record<string, unknown>) => Promise<string>>;
  /** What the team read, for the checker: every study answer and every web page found or fetched. */
  leido: Leido;
  /** The first step's text, when it isn't the usual one. */
  pasoInicio?: string;
}): Promise<Entrega> {
  const { estado, quien, modelo, nombreModelo, final, aceptar } = opciones;
  const paso = (texto: string, tipo: PasoAgente["tipo"]) => estado.pasos.push({ hora: new Date().toISOString(), texto, tipo, quien });
  const mensajes: Anthropic.MessageParam[] = [{ role: "user", content: opciones.primerMensaje }];
  paso(opciones.pasoInicio ?? (quien === "Director" ? "Recibe los cuatro análisis y empieza a revisarlos" : quien === "Revisor" ? "Empieza a revisar el informe final" : "Empieza a trabajar"), "inicio");
  let cortes = 0;
  for (let turno = 0; turno < opciones.maxTurnos; turno++) {
    const r = await modelo(mensajes);
    sumarGasto(estado.gasto, r.usage, nombreModelo);
    if (r.stop_reason === "refusal") throw new Error(`${quien}: la IA no quiso seguir`);
    // Cut for being too long: its last tool call may be half written, so it isn't kept; the agent is asked to repeat
    // the step shorter (twice at most) instead of losing the whole report.
    if (r.stop_reason === "max_tokens") {
      if (++cortes > 2) throw new Error(`${quien}: la respuesta salió demasiado larga y se cortó`);
      paso("Su respuesta salió demasiado larga y se cortó: la repite más corta", "aviso");
      mensajes.push({ role: "user", content: "(Tu última respuesta se cortó por ser demasiado larga y no se ha recibido. Repite ese paso de forma más breve; si era la entrega, más condensada.)" });
      continue;
    }
    // Web search and fetch run on Anthropic's side: only noted in the progress, and their pages kept for the checker.
    for (const b of r.content) {
      if (b.type === "server_tool_use") paso(describirPaso(b.name, b.input), "web");
      if (b.type === "web_search_tool_result" || b.type === "web_fetch_tool_result") urlsDe(b.content, opciones.leido.urls);
    }
    if (r.stop_reason === "pause_turn") {
      mensajes.push({ role: "assistant", content: r.content });
      continue;
    }
    const llamadas = r.content.filter((b): b is Anthropic.ToolUseBlock => b.type === "tool_use");
    if (!llamadas.length) {
      mensajes.push({ role: "assistant", content: r.content }, { role: "user", content: `Entrega ya con «${final}».` });
      continue;
    }
    mensajes.push({ role: "assistant", content: r.content });
    const respuestas: Anthropic.ToolResultBlockParam[] = [];
    for (const l of llamadas) {
      if (l.name === "preguntar_especialista") estado.pasos.push({ hora: new Date().toISOString(), texto: describirPaso(l.name, l.input), tipo: "consulta", quien, para: String((l.input as { especialista?: unknown })?.especialista ?? "") });
      else paso(describirPaso(l.name, l.input), l.name === final ? "informe" : "estudio");
      if (l.name === final) {
        const problema = await aceptar(l.input);
        if (!problema) return { herramienta: l.name, input: l.input };
        respuestas.push({ type: "tool_result", tool_use_id: l.id, is_error: true, content: `${problema}. Corrígelo y vuelve a entregar.` });
        continue;
      }
      const propia = opciones.propias?.[l.name];
      if (propia) {
        respuestas.push({ type: "tool_result", tool_use_id: l.id, content: await propia((l.input ?? {}) as Record<string, unknown>) });
        continue;
      }
      const res = await ejecutarHerramienta(estado.estudioId, l.name, l.input);
      if (!res.error) opciones.leido.lecturas.push(res.texto);
      const contenido: Anthropic.ToolResultBlockParam["content"] = res.imagenes?.length
        ? [{ type: "text", text: res.texto }, ...res.imagenes.map((url) => ({ type: "image" as const, source: { type: "url" as const, url } }))]
        : res.texto;
      respuestas.push({ type: "tool_result", tool_use_id: l.id, content: contenido, ...(res.error && { is_error: true }) });
    }
    mensajes.push({ role: "user", content: respuestas });
  }
  throw new Error(`${quien} no terminó en ${opciones.maxTurnos} pasos`);
}

/** One answer in a fixed JSON shape (no tools), priced into the team's spending. */
export async function pedirJson<T>(modelo: string, sistema: string, contenido: string, schema: Record<string, unknown>, gasto: GastoAgente): Promise<T> {
  const apiKey = limpiarEnv(process.env.ANTHROPIC_API_KEY);
  if (!apiKey) throw new Error("Falta ANTHROPIC_API_KEY");
  const cliente = new Anthropic({ apiKey });
  // The reasoning counts within max_tokens: an answer cut short is asked again with more room, never half read.
  const pedir = (maxTokens: number) =>
    cliente.messages
      .stream({
        model: modelo,
        max_tokens: maxTokens,
        ...(!modelo.includes("haiku") && { output_config: { effort: "high" as const, format: { type: "json_schema" as const, schema } } }),
        ...(modelo.includes("haiku") && { output_config: { format: { type: "json_schema" as const, schema } } }),
        system: sistema,
        messages: [{ role: "user", content: contenido }],
      })
      .finalMessage();
  let r = await pedir(16000);
  sumarGasto(gasto, r.usage, modelo);
  if (r.stop_reason === "max_tokens") {
    r = await pedir(48000);
    sumarGasto(gasto, r.usage, modelo);
  }
  if (r.stop_reason === "refusal") throw new Error("La IA no quiso responder");
  if (r.stop_reason === "max_tokens") throw new Error("La respuesta de la IA salió demasiado larga y se cortó");
  const t = r.content.find((b): b is Anthropic.TextBlock => b.type === "text")?.text;
  if (!t) throw new Error("La IA no devolvió la revisión");
  return JSON.parse(t) as T;
}

// ---------- Quality control ----------

/** A specialist's analysis is sent back when it scores below this. */
const NOTA_MINIMA = 8;

const ESQUEMA_NOTAS = {
  type: "object",
  properties: {
    notas: {
      type: "array",
      items: {
        type: "object",
        properties: {
          especialista: { type: "string", enum: ["Mercado", "Palabras clave y PPC", "Producto y reseñas", "Marketing y listing"] },
          rigor: { type: "number", description: "1–10: cada cifra sale de los datos o de una fuente, nada inventado" },
          concrecion: { type: "number", description: "1–10: específico de este producto, nada genérico" },
          accion: { type: "number", description: "1–10: el vendedor sabe exactamente qué hacer" },
          coherencia: { type: "number", description: "1–10: coherente con los otros análisis y con los datos" },
          comentario: { type: "string", description: "Qué falta o qué mejorar, concreto; si está bien, por qué" },
        },
        required: ["especialista", "rigor", "concrecion", "accion", "coherencia", "comentario"],
        additionalProperties: false,
      },
    },
  },
  required: ["notas"],
  additionalProperties: false,
};

const RUBRICA = `Eres la directora de un equipo de consultores de Amazon FBA. Puntúa de 1 a 10 cada análisis de tus especialistas, con exigencia de consultora de primer nivel:
- rigor: cada cifra sale del estudio o de una fuente; nada inventado.
- concrecion: específico de este producto y de estos datos; nada que valga para cualquier producto.
- accion: el vendedor sabe exactamente qué hacer (cifras, pasos, textos).
- coherencia: no contradice los datos ni a los otros especialistas.
Junto a cada análisis va la lista de sus cifras que el control automático no encontró en los datos: pueden ser cálculos o estimaciones bien explicados, o invenciones. Tenlo en cuenta en «rigor».
Un 8 es trabajo profesional listo para usar. Por debajo, di en el comentario exactamente qué rehacer.`;

const ESQUEMA_REVISOR = {
  type: "object",
  properties: {
    nota: { type: "number", description: "1–10: calidad del informe tal como está" },
    problemas: {
      type: "array",
      items: {
        type: "object",
        properties: {
          seccion: { type: "string" },
          problema: { type: "string", description: "Qué está mal, falta o no está justificado, y por qué importa" },
          gravedad: { type: "string", enum: ["alta", "media", "baja"] },
        },
        required: ["seccion", "problema", "gravedad"],
        additionalProperties: false,
      },
    },
  },
  required: ["nota", "problemas"],
  additionalProperties: false,
};

const REVISOR = `Eres un revisor independiente, como un inversor escéptico que va a poner dinero en este lanzamiento de Amazon FBA. No has participado en el informe. Tienes las herramientas del estudio y la hoja de números (calculada por código con las tarifas reales de Amazon): úsalas para comprobar por ti mismo las cifras y decisiones clave que te parezcan dudosas, sin fiarte de los especialistas, que también se equivocan (no hace falta comprobarlo todo). Termina con «entregar_revision», una sola vez. Lee el informe junto a los análisis de los especialistas y busca:
- cifras sin respaldo o que no cuadran con los análisis;
- contradicciones entre secciones (precio, país, pack, palabras clave, márgenes);
- riesgos importantes que no menciona (competencia, temporada, normativa, márgenes, devoluciones, stock);
- recomendaciones genéricas o imposibles de ejecutar;
- lo que un vendedor necesitaría y falta.
- decisiones clave que se apoyan más en deducciones que en datos (tienes el recuento de pruebas y las cifras que el control automático no pudo verificar).
Gravedad «alta»: puede hacer perder dinero o llevar a una mala decisión; «media»: resta calidad clara; «baja»: detalle. No inventes problemas: si el informe es sólido, dilo con pocos o ningún problema.`;

/** The checker's findings, in words, for the reviewer. */
export const resumenControl = (c: ControlInforme | null) =>
  !c
    ? ""
    : `Control automático: ${c.revisadas} cifras comprobadas en los datos, ${c.sinVerificar.length} sin verificar${c.sinVerificar.length ? ` (${c.sinVerificar.map((x) => `${x.cifra} en ${x.donde}`).join("; ")})` : ""}. Pruebas: ${c.pruebas.dato} datos, ${c.pruebas.web} webs, ${c.pruebas.supuesto} deducciones${c.sinPrueba ? `; ${c.sinPrueba} afirmaciones sin prueba` : ""}.`;

/** The director scores the four analyses (in a rehearsal, set scores: one below the bar, to show the flow). */
async function puntuarAnalisis(
  ensayo: boolean,
  analisis: { especialista: string; analisis: string }[],
  contexto: string,
  gasto: GastoAgente,
  conControl: (a: { especialista: string; analisis: string }) => string,
): Promise<NotaAnalisis[]> {
  type Bruta = { especialista: string; rigor: number; concrecion: number; accion: number; coherencia: number; comentario: string };
  const brutas: Bruta[] = ensayo
    ? analisis.map((a) =>
        a.especialista === "Palabras clave y PPC"
          ? { especialista: a.especialista, rigor: 8, concrecion: 6.5, accion: 7, coherencia: 8, comentario: "(Ensayo) El plan de pujas es genérico: falta la puja de partida y el presupuesto de cada campaña." }
          : { especialista: a.especialista, rigor: 9, concrecion: 8.5, accion: 8.5, coherencia: 9, comentario: "(Ensayo) Sólido y con cifras del estudio." },
      )
    : (
        await pedirJson<{ notas: Bruta[] }>(
          modeloDirector(),
          RUBRICA,
          `${contexto}\n\n${analisis.map(conControl).join("\n\n")}`,
          ESQUEMA_NOTAS,
          gasto,
        )
      ).notas;
  return analisis.map((a) => {
    const b = brutas.find((x) => x.especialista === a.especialista);
    const criterios = { rigor: b?.rigor ?? 8, concrecion: b?.concrecion ?? 8, accion: b?.accion ?? 8, coherencia: b?.coherencia ?? 8 };
    const nota = Math.round(((criterios.rigor + criterios.concrecion + criterios.accion + criterios.coherencia) / 4) * 10) / 10;
    return { especialista: a.especialista, nota, criterios, comentario: b?.comentario ?? "", rehecho: false };
  });
}

const ENTREGAR_REVISION: Anthropic.Tool = {
  name: "entregar_revision",
  description: "Entrega tu revisión: tu nota del informe y los problemas que encontraste. Una sola vez, al final.",
  input_schema: ESQUEMA_REVISOR as unknown as Anthropic.Tool["input_schema"],
};
/** The reviewer checks rather than browses: the study tools and the sheet, without the photos. */
const HERRAMIENTAS_REVISOR = HERRAMIENTAS.filter((h) => h.name !== "ver_fotos");
const MAX_TURNOS_REVISOR = 12;

/**
 * The independent reviewer reads the final report and checks what it doubts with the study's tools (in a rehearsal,
 * two set findings, to show the flow). Its steps go to the team's log.
 */
export async function revisarInforme(
  ensayo: boolean,
  informe: unknown,
  analisis: { especialista: string; analisis: string }[],
  contexto: string,
  estado: EstadoInforme,
  leido: Leido,
): Promise<RevisionInforme> {
  if (ensayo) {
    estado.pasos.push({ hora: new Date().toISOString(), texto: "Empieza a revisar el informe final", tipo: "inicio", quien: "Revisor" });
    return {
      nota: 7.8,
      problemas: [
        { seccion: "ppc", problema: "(Ensayo) El presupuesto diario no cuadra con el ACoS objetivo y el precio.", gravedad: "media" },
        { seccion: "riesgo", problema: "(Ensayo) No menciona qué pasa si el stock llega después del pico de temporada.", gravedad: "baja" },
      ],
    };
  }
  const modelo = modeloDirector();
  const entrega = await bucle({
    estado,
    quien: "Revisor",
    modelo: modeloReal(modelo, REVISOR, [...HERRAMIENTAS_REVISOR, ENTREGAR_REVISION], null, "high"),
    nombreModelo: modelo,
    primerMensaje: `${contexto}\n\nInforme a revisar (JSON):\n${JSON.stringify(informe)}\n\nAnálisis de los especialistas:\n\n${analisis.map((a) => `## ${a.especialista}\n\n${a.analisis}`).join("\n\n")}`,
    final: "entregar_revision",
    aceptar: async (i) => {
      const r = i as Partial<RevisionInforme>;
      return typeof r?.nota === "number" && Array.isArray(r.problemas) ? null : "Falta la nota o la lista de problemas";
    },
    maxTurnos: MAX_TURNOS_REVISOR,
    leido,
  });
  return entrega.input as RevisionInforme;
}

/** A specialist answers the director's question with its own analysis in front (one short reply, no tools). */
const RESPONDER: Anthropic.Tool = {
  name: "responder_directora",
  description: "Tu respuesta a la directora: pocas líneas, con las cifras que la justifican y de dónde salen. Una sola vez, al final.",
  input_schema: { type: "object", properties: { respuesta: { type: "string" } }, required: ["respuesta"] },
};

/**
 * A specialist answers the director's question with their analysis in front and their study tools at hand, to check
 * the data before answering (what they read counts for the figure checker too).
 */
async function responderComoEspecialista(e: Especialista, analisis: string, pregunta: string, contexto: string, estado: EstadoInforme, leido: Leido): Promise<string> {
  const modelo = modeloEspecialistas();
  const entrega = await bucle({
    estado,
    quien: e.nombre,
    modelo: modeloReal(modelo, await paraZona(estado.estudioId, `${COMUN}\n\n${e.encargo}`), [...herramientasDe(e.herramientas), RESPONDER], null, "medium"),
    nombreModelo: modelo,
    primerMensaje: `${contexto}\n\nTu análisis fue:\n\n${analisis}\n\nLa directora te pregunta: ${pregunta}\n\nAquí no entregas un análisis: solo respondes. Si hace falta, compruébalo antes con las herramientas del estudio. Responde con «responder_directora».`,
    final: "responder_directora",
    aceptar: async (i) => (typeof (i as { respuesta?: unknown })?.respuesta === "string" && (i as { respuesta: string }).respuesta.trim().length > 5 ? null : "Falta la respuesta"),
    maxTurnos: 6,
    leido,
    pasoInicio: "Revisa los datos para responder a la directora",
  });
  return (entrega.input as { respuesta: string }).respuesta;
}

// ---------- The whole team ----------

async function trabajar(estado: EstadoInforme) {
  const inicio = Date.now();
  const ensayo = estado.modo === "ensayo";
  const { estudio, palabras, costesPropios } = await estudioParaAgente(estado.estudioId);
  const paises = estudio.mercados.map((m) => m.codigoPais);
  if (!paises.length) throw new Error("El informe necesita al menos el Xray de un país");
  // The study's main country (the one that makes most among the best scored), as the Mercado tab shows it.
  const principal = resumirEstudio(estudio).mejor.mercado.codigoPais;
  // The fact sheet every agent starts from (and the checker holds the report to).
  const ficha = fichaHechos(estudio, palabras);
  // What in the data looks wrong or is missing, checked by code before anyone starts.
  const calidad = revisarDatos(estudio, palabras, costesPropios);
  const contextoBase = `${ficha.texto}\nPalabras clave (Cerebro) de: ${Object.keys(palabras).join(", ") || "ninguno"}. Reseñas completas de ${estudio.resenasCompletas?.length ?? 0} productos.${calidad.length ? `\n\n${textoCalidad(calidad)}` : ""}`;
  const leido: Leido = { lecturas: [JSON.stringify(ficha.datos)], urls: new Set() };
  // The sample report's sources count as visited in a rehearsal (no web there).
  if (ensayo) for (const f of informeSimulado(estudio, palabras).fuentes) leido.urls.add(normalizarUrl(f.url));
  // The study without the team's own previous report: its figures would back themselves up.
  const referencia = (): Referencia => crearReferencia([{ ...estudio, informe: undefined }, palabras], leido.lecturas);
  const conceptos = () => crearConceptos([{ ...estudio, informe: undefined }, palabras], leido.lecturas);
  const verificador = (texto: string, tipo: PasoAgente["tipo"], para?: string) => estado.pasos.push({ hora: new Date().toISOString(), texto, tipo, quien: "Verificador", ...(para && { para }) });
  // Amazon's real FBA fees (free, read-only) and the numbers sheet everyone works with, before anyone starts.
  const pedidas = await asegurarTarifas(estado.estudioId).catch(() => []);
  for (const p of pedidas)
    estado.pasos.push({ hora: new Date().toISOString(), texto: p.ok ? `Tarifas FBA reales de ${p.pais} pedidas a Amazon (con ${p.asin})` : `Amazon no dio las tarifas FBA de ${p.pais}: la hoja las estima`, tipo: "aviso" });
  const hoja = await resumenHoja(estado.estudioId);
  if (hoja.completo) leido.lecturas.push(hoja.completo);
  const contexto = hoja.texto ? `${contextoBase}\n\n${hoja.texto}` : contextoBase;
  const graves = calidad.filter((p) => p.nivel === "grave").length;
  const avisos = calidad.length - graves;
  estado.pasos.push({
    hora: new Date().toISOString(),
    texto: calidad.length
      ? `Revisa los datos antes de empezar: ${graves ? `${graves} ${graves === 1 ? "problema grave" : "problemas graves"} y ` : ""}${avisos} ${avisos === 1 ? "aviso" : "avisos"}, que pasa a todo el equipo`
      : "Revisa los datos antes de empezar: todo en orden",
    tipo: "aviso",
    quien: "Verificador",
  });
  estado.pasos.push({
    hora: new Date().toISOString(),
    texto: ensayo ? "Modo ensayo: sin IA y sin coste. Las herramientas del estudio son las reales" : `Modo real: especialistas con ${modeloEspecialistas()}, director con ${modeloDirector()}`,
    tipo: "aviso",
  });

  // An earlier try that didn't finish (same data): its specialists' work is reused, not paid again.
  // Only the same kind of run: a one-country test is never reused for a whole report (nor the other way round).
  type Borrador = { modo: ModoAgente; alcance?: string; analisis: AnalisisEspecialista[]; notas: NotaAnalisis[]; lecturas: string[]; urls: string[] };
  const alcance = estado.prueba ? estado.prueba.paises.join(",") : "todos";
  const previo = await borradorInforme<Borrador>(estado.estudioId).catch(() => null);
  const reusar = previo?.modo === estado.modo && (previo.alcance ?? "todos") === alcance ? previo : null;
  if (reusar) {
    leido.lecturas.push(...reusar.lecturas);
    reusar.urls.forEach((u) => leido.urls.add(u));
    estado.pasos.push({ hora: new Date().toISOString(), texto: "Se aprovecha el trabajo de los especialistas del intento anterior, que no terminó (no se paga otra vez)", tipo: "aviso" });
  }

  // 1. The specialists in two rounds: market and product first (country, price, what to make), then keywords and
  // listing working from those decisions, so the whole report pulls the same way.
  const trabajoEspecialista = async (e: Especialista, primerMensaje: string): Promise<AnalisisEspecialista> => {
    const nombreModelo = ensayo ? "ensayo" : modeloEspecialistas();
    const entrega = await bucle({
      estado,
      quien: e.nombre,
      modelo: ensayo ? modeloEnsayo(guionEspecialista(e, principal)) : modeloReal(nombreModelo, await paraZona(estado.estudioId, `${COMUN}\n\n${e.encargo}`), [...herramientasDe(e.herramientas), ENTREGAR_ANALISIS], e.web, "high"),
      nombreModelo,
      primerMensaje,
      final: "entregar_analisis",
      aceptar: async (i) => (typeof (i as { analisis?: unknown })?.analisis === "string" && (i as { analisis: string }).analisis.length > 20 ? null : "Falta el análisis"),
      maxTurnos: MAX_TURNOS_ESPECIALISTA,
      leido,
    });
    const input = entrega.input as { analisis: string; fuentes?: { titulo: string; url: string }[]; decisiones?: Decisiones };
    return { especialista: e.nombre, analisis: input.analisis, fuentes: input.fuentes ?? [], sinRespaldo: [], decisiones: input.decisiones ?? {} };
  };
  // What the second round works from: the first round's decisions and analyses.
  let base = "";
  const encargoRonda = (e: Especialista) => (e.ronda === 2 && base ? `${contexto}\n\n${base}\n\nHaz tu análisis partiendo de esas decisiones. Si los datos te llevan a otra cosa, dilo y justifícalo con cifras.` : `${contexto}\nHaz tu análisis.`);
  let analisis: AnalisisEspecialista[];
  if (reusar) analisis = reusar.analisis;
  else {
    const primera = await Promise.all(ESPECIALISTAS.filter((e) => e.ronda === 1).map((e) => trabajoEspecialista(e, encargoRonda(e))));
    base = rondaAnterior(primera);
    estado.pasos.push({ hora: new Date().toISOString(), texto: "Mercado y producto han entregado: palabras clave y listing empiezan con sus decisiones", tipo: "aviso" });
    const segunda = await Promise.all(ESPECIALISTAS.filter((e) => e.ronda === 2).map((e) => trabajoEspecialista(e, encargoRonda(e))));
    analisis = ESPECIALISTAS.map((e) => [...primera, ...segunda].find((a) => a.especialista === e.nombre)!);
  }

  // The checker looks up the figures of each analysis in everything the team read, for the director to judge.
  const persona = (quien: string) => EQUIPO.find((m) => m.quien === quien)?.persona ?? quien;
  const verificarAnalisis = (a: (typeof analisis)[number]) => {
    const total = cifrasDeTexto(a.analisis).length;
    a.sinRespaldo = sinRespaldo(a.analisis, referencia());
    verificador(
      `Cifras de ${persona(a.especialista)}: ${total - a.sinRespaldo.length} de ${total} están en los datos${a.sinRespaldo.length ? ` · sin respaldo: ${a.sinRespaldo.slice(0, 6).join(", ")}${a.sinRespaldo.length > 6 ? "…" : ""}` : ""}`,
      "estudio",
    );
  };
  if (!reusar) {
    verificador("Empieza a comprobar las cifras de los cuatro análisis", "inicio");
    analisis.forEach(verificarAnalisis);
  }
  const sinRespaldoTotal = analisis.reduce((n, a) => n + a.sinRespaldo.length, 0);
  if (!reusar) verificador(sinRespaldoTotal ? `Pasa a Carmen las ${sinRespaldoTotal} cifras de los análisis que no están en los datos` : "Avisa a Carmen: todas las cifras de los análisis están en los datos", "revision", "Director");
  const conControl = (a: { especialista: string; analisis: string; sinRespaldo?: string[] }) =>
    `## ${a.especialista}\n\n${a.analisis}\n\n(Control automático: ${a.sinRespaldo?.length ? `cifras que no están en los datos: ${a.sinRespaldo.join(", ")}` : "todas sus cifras están en los datos"})`;

  // 2. Quality control: the director scores each analysis and sends back, once, those below the bar.
  estado.fase = "director";
  const nota = (n: number) => n.toLocaleString("es-ES", { maximumFractionDigits: 1 });
  // Where the specialists don't agree (with each other, the fact sheet or the numbers sheet), found by code.
  const verChoques = () => {
    const c = contradicciones(analisis, ficha.datos, hoja.completo);
    verificador(
      c.length
        ? `Encuentra ${c.length} ${c.length === 1 ? "contradicción" : "contradicciones"} en las decisiones: ${c
            .slice(0, 2)
            .map((x) => `«${x}»`)
            .join(" · ")}${c.length > 2 ? "…" : ""}`
        : "Las decisiones de los especialistas cuadran entre sí y con los datos",
      "revision",
      "Director",
    );
    return c.length ? `\n\nContradicciones que ha encontrado el control automático (resuélvelas con los datos):\n${c.map((x) => `- ${x}`).join("\n")}` : "";
  };
  const choquesAntes = reusar ? "" : verChoques();
  const notas = reusar ? reusar.notas : await puntuarAnalisis(ensayo, analisis, `${contexto}${choquesAntes}`, estado.gasto, conControl);
  if (!reusar)
    for (const n of notas)
    estado.pasos.push({
      hora: new Date().toISOString(),
      texto: n.nota >= NOTA_MINIMA ? `Aprueba el análisis de ${persona(n.especialista)}: ${nota(n.nota)}/10` : `Devuelve el análisis a ${persona(n.especialista)} (${nota(n.nota)}/10): «${n.comentario}»`,
      tipo: "revision",
      quien: "Director",
      para: n.especialista,
    });
  await Promise.all(
    notas
      .filter((n) => !reusar && n.nota < NOTA_MINIMA)
      .map(async (n) => {
        const e = ESPECIALISTAS.find((x) => x.nombre === n.especialista)!;
        const i = analisis.findIndex((a) => a.especialista === n.especialista);
        analisis[i] = await trabajoEspecialista(
          e,
          `${encargoRonda(e)}\n\nTu análisis anterior:\n\n${analisis[i].analisis}\n\nLa directora te lo devuelve con un ${nota(n.nota)}/10: ${n.comentario}\nRehazlo corrigiendo eso, con la misma exigencia en todo lo demás.`,
        );
        n.rehecho = true;
        verificarAnalisis(analisis[i]);
      }),
  );

  // Checked again when an analysis was redone (or reused from an earlier try).
  const choques = notas.some((n) => n.rehecho) || reusar ? verChoques() : choquesAntes;

  // The specialists' work is kept until the report is saved: a restart from here on doesn't pay it again.
  if (!reusar)
    await guardarBorradorInforme(estado.estudioId, { modo: estado.modo, alcance, analisis, notas, lecturas: leido.lecturas, urls: [...leido.urls] } satisfies Borrador).catch((e) => console.error("[agenteInforme] borrador", e));

  // 3. The director checks, decides and writes (it can ask the specialists); the reviewer reads it before it's accepted.
  let revision: RevisionInforme | null = null;
  const nombreDirector = ensayo ? "ensayo" : modeloDirector();
  let informe: ReturnType<typeof validarInforme> = "";
  let control: ControlInforme | null = null;
  let devueltoPorVerificador = false;
  let entregasEnsayo = 0;
  const trabajoDirector = bucle({
    estado,
    quien: "Director",
    modelo: ensayo
      ? modeloEnsayo([
          async () => [{ nombre: "resumen_mercado", input: {} }],
          async () => [{ nombre: "preguntar_especialista", input: { especialista: "Palabras clave y PPC", pregunta: "¿Por qué evitar la palabra con más búsquedas al principio?" } }],
          // Its date, mock flag and cost are ignored on hand-in, as from the model.
          async () => [{ nombre: "entregar_informe", input: informeEnsayo(estudio, palabras, ++entregasEnsayo) as unknown as Record<string, unknown> }],
        ])
      : modeloReal(nombreDirector, await paraZona(estado.estudioId, DIRECTOR), [...HERRAMIENTAS, PREGUNTAR, ENTREGAR], null, "high"),
    nombreModelo: nombreDirector,
    primerMensaje: `${contexto}\n\nAnálisis de los especialistas:\n\n${analisis
      .map((a) => `${conControl(a)}${a.fuentes.length ? `\n\nFuentes: ${a.fuentes.map((f) => `${f.titulo} (${f.url})`).join(" · ")}` : ""}`)
      .join("\n\n")}\n\n${tablaDecisiones(analisis)}${choques}\n\nTus notas de calidad:${notas.map((n) => `${n.especialista} ${nota(n.nota)}/10${n.rehecho ? " (rehecho)" : ""}`).join(" · ")}.`,
    final: "entregar_informe",
    aceptar: async (i) => {
      informe = validarInforme(i);
      if (typeof informe === "string") return `Informe no válido: ${informe}`;
      const revisado = controlarInforme(informe, referencia(), leido.urls, conceptos());
      const c = (control = revisado.control);
      const { problemas } = revisado;
      if (problemas.length && !devueltoPorVerificador) {
        devueltoPorVerificador = true;
        verificador(
          `Devuelve el informe a Carmen con ${problemas.length} ${problemas.length === 1 ? "problema" : "problemas"}: ${problemas.slice(0, 3).map((p) => `«${p}»`).join(" · ")}${problemas.length > 3 ? "…" : ""}`,
          "revision",
          "Director",
        );
        return `El control automático de cifras y pruebas encontró esto:\n${problemas.map((p) => `- ${p}`).join("\n")}\nCorrígelo y vuelve a entregar el informe completo`;
      }
      verificador(
        c.sinVerificar.length
          ? `Da paso al informe con ${c.sinVerificar.length} ${c.sinVerificar.length === 1 ? "cifra marcada como no verificada" : "cifras marcadas como no verificadas"} (${c.revisadas - c.sinVerificar.length} de ${c.revisadas} comprobadas)`
          : `Aprueba las cifras del informe: ${c.revisadas} comprobadas en los datos${problemas.length ? ` · ${problemas.length} avisos menores` : ""}`,
        "informe",
      );
      if (revision) return null;
      // The independent reviewer, once: serious findings go back to the director to fix.
      revision = await revisarInforme(ensayo, i, analisis, `${contexto}\n\n${resumenControl(control)}`, estado, leido);
      const serios = revision.problemas.filter((p) => p.gravedad !== "baja");
      estado.pasos.push({
        hora: new Date().toISOString(),
        texto: serios.length
          ? `Devuelve el informe con ${serios.length} ${serios.length === 1 ? "problema" : "problemas"} (${nota(revision.nota)}/10): ${serios.map((p) => `«${p.problema}»`).join(" · ")}`
          : `Aprueba el informe (${nota(revision.nota)}/10)${revision.problemas.length ? ` con ${revision.problemas.length} detalles menores` : ""}`,
        tipo: serios.length ? "revision" : "informe",
        quien: "Revisor",
        para: "Director",
      });
      if (!serios.length) return null;
      return `El revisor independiente encontró estos problemas:\n${revision.problemas.map((p) => `- [${p.gravedad}] ${p.seccion}: ${p.problema}`).join("\n")}\nCorrige los de gravedad alta y media y vuelve a entregar el informe completo`;
    },
    maxTurnos: MAX_TURNOS_DIRECTOR,
    leido,
    propias: {
      preguntar_especialista: async (i) => {
        const e = ESPECIALISTAS.find((x) => x.nombre === i.especialista);
        const a = analisis.find((x) => x.especialista === i.especialista);
        if (!e || !a) return "No hay ningún especialista con ese nombre";
        const respuesta = ensayo
          ? `(Ensayo) ${EQUIPO.find((m) => m.quien === e.nombre)?.persona ?? e.nombre} responde: lo he revisado con los datos del estudio y mantengo mi recomendación.`
          : await responderComoEspecialista(e, a.analisis, String(i.pregunta ?? ""), contexto, estado, leido);
        estado.pasos.push({ hora: new Date().toISOString(), texto: `Responde a la directora: «${respuesta.replace(/\s+/g, " ").slice(0, 110)}…»`, tipo: "respuesta", quien: e.nombre, para: "Director" });
        return respuesta;
      },
    },
  });
  try {
    await trabajoDirector;
  } catch (e) {
    // The director stopped (out of turns, a cut answer…) after handing in a valid report that went back for fixes:
    // that version is kept, and said so, rather than losing everything.
    if (typeof informe === "string") throw e;
    estado.pasos.push({
      hora: new Date().toISOString(),
      texto: `Carmen no volvió a entregar el informe corregido (${e instanceof Error ? e.message : "error"}): se guarda su última versión válida, sin las últimas correcciones`,
      tipo: "aviso",
      quien: "Director",
    });
  }
  if (typeof informe === "string") throw new Error("El director no entregó un informe válido");
  await guardarInforme(estado.estudioId, {
    ...(informe as Exclude<ReturnType<typeof validarInforme>, string>),
    generadoEn: new Date().toISOString(),
    simulado: ensayo,
    coste: { minutos: Math.max(1, Math.round((Date.now() - inicio) / 60_000)), dolares: estado.gasto.dolares },
    // Set inside the hand-in callback, which TypeScript can't follow.
    ...((control as ControlInforme | null) && { control: control as unknown as ControlInforme }),
    trabajo: { modo: estado.modo, empezado: estado.empezado, terminado: new Date().toISOString(), pasos: [...estado.pasos, { hora: new Date().toISOString(), texto: "Informe guardado", tipo: "informe", quien: "Director" }], analisis, calidad: { notas, revisor: revision }, gasto: { ...estado.gasto } },
  });
  estado.pasos.push({ hora: new Date().toISOString(), texto: "Informe guardado", tipo: "informe", quien: "Director" });
}

/**
 * One specialist alone, for real (it costs), on a study: to test how it works without running the whole team. Gets
 * the same brief, tools and numbers sheet as in a report; returns its analysis, its steps, what it cost and the
 * figures the checker found no backing for.
 */
export async function probarEspecialista(estudioId: string, especialistaId: string) {
  const e = ESPECIALISTAS.find((x) => x.id === especialistaId);
  if (!e) throw new Error(`No hay especialista «${especialistaId}»`);
  const { estudio, palabras } = await estudioParaAgente(estudioId);
  if (!estudio.mercados.length) throw new Error("El estudio necesita al menos el Xray de un país");
  await asegurarTarifas(estudioId).catch(() => []);
  const hoja = await resumenHoja(estudioId);
  const modelo = modeloEspecialistas();
  const estado: EstadoInforme = {
    estudioId,
    modo: "real",
    gasto: { modelo, entrada: 0, salida: 0, cacheEscrita: 0, cacheLeida: 0, busquedasWeb: 0, dolares: 0 },
    fase: "especialistas",
    empezado: new Date().toISOString(),
    terminado: null,
    pasos: [],
    error: null,
  };
  const leido: Leido = { lecturas: hoja.completo ? [hoja.completo] : [], urls: new Set() };
  const ficha = fichaHechos(estudio, palabras);
  leido.lecturas.push(JSON.stringify(ficha.datos));
  const contexto = `${ficha.texto}\nPalabras clave (Cerebro) de: ${Object.keys(palabras).join(", ") || "ninguno"}. Reseñas completas de ${estudio.resenasCompletas?.length ?? 0} productos.${hoja.texto ? `\n\n${hoja.texto}` : ""}`;
  const entrega = await bucle({
    estado,
    quien: e.nombre,
    modelo: modeloReal(modelo, await paraZona(estudioId, `${COMUN}\n\n${e.encargo}`), [...herramientasDe(e.herramientas), ENTREGAR_ANALISIS], e.web, "high"),
    nombreModelo: modelo,
    primerMensaje: `${contexto}\nHaz tu análisis.`,
    final: "entregar_analisis",
    aceptar: async (i) => (typeof (i as { analisis?: unknown })?.analisis === "string" && (i as { analisis: string }).analisis.length > 20 ? null : "Falta el análisis"),
    maxTurnos: MAX_TURNOS_ESPECIALISTA,
    leido,
  });
  const input = entrega.input as { analisis: string; fuentes?: { titulo: string; url: string }[] };
  return {
    analisis: input.analisis,
    fuentes: input.fuentes ?? [],
    pasos: estado.pasos,
    gasto: estado.gasto,
    minutos: Math.round((Date.now() - Date.parse(estado.empezado)) / 6000) / 10,
    sinRespaldo: sinRespaldo(input.analisis, crearReferencia([{ ...estudio, informe: undefined }, palabras], leido.lecturas)),
    webVisitadas: leido.urls.size,
  };
}

/** Starts a study's report in the background (once at a time per study). */
/**
 * Starts a study's report in the background (once at a time per study). `prueba`: a real, cheap test on some
 * countries only, every agent on Sonnet and stopped at TOPE_PRUEBA dollars (whatever INFORME_MODO says).
 */
export function lanzarInforme(estudioId: string, prueba?: { paises: CodigoPais[] }): EstadoInforme {
  const actual = trabajos().get(estudioId);
  if (actual && !actual.terminado) return actual;
  if (prueba && gm.__modeloPrueba) throw new Error("Ya hay una prueba en marcha: espera a que termine");
  const modo: ModoAgente = prueba ? "real" : modoAgente();
  if (prueba) {
    gm.__modeloPrueba = MODELO_PRUEBA;
    fijarAlcanceAgente(estudioId, prueba.paises);
  }
  const gasto: GastoAgente = {
    modelo: prueba ? `${MODELO_PRUEBA} (todo el equipo) · solo ${prueba.paises.join(", ")}` : modo === "real" ? `${modeloEspecialistas()} + ${modeloDirector()}` : "ensayo",
    entrada: 0,
    salida: 0,
    cacheEscrita: 0,
    cacheLeida: 0,
    busquedasWeb: 0,
    dolares: 0,
    ...(prueba && { tope: TOPE_PRUEBA }),
  };
  const estado: EstadoInforme = {
    estudioId,
    modo,
    gasto,
    fase: "especialistas",
    empezado: new Date().toISOString(),
    terminado: null,
    pasos: [],
    error: null,
    ...(prueba && { prueba: { paises: prueba.paises, modelo: MODELO_PRUEBA } }),
  };
  trabajos().set(estudioId, estado);
  // Saved now and then (and at the end), so a restart mid-way is told and not just lost.
  const guardarProgreso = () => guardarProgresoInforme(estudioId, { ...estado, proceso: proceso(), actualizado: new Date().toISOString() }).catch((e) => console.error("[agenteInforme] progreso", e));
  void guardarProgreso();
  const cada = setInterval(guardarProgreso, GUARDAR_PROGRESO_MS);
  void trabajar(estado)
    .catch((e) => {
      console.error("[agenteInforme]", e);
      estado.error = e instanceof Error ? e.message : "No se pudo hacer el informe";
    })
    .finally(() => {
      clearInterval(cada);
      if (prueba) {
        gm.__modeloPrueba = undefined;
        fijarAlcanceAgente(estudioId, null);
      }
      estado.terminado = new Date().toISOString();
      void guardarProgreso();
    });
  return estado;
}
