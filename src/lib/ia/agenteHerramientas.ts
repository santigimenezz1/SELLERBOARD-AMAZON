import "server-only";

import type Anthropic from "@anthropic-ai/sdk";
import { estudioParaAgente, mkDe, todasLasResenas, xraysSecundariasDe } from "@/lib/datos/estudiosH10";
import { fichasCatalogo } from "@/lib/amazon/apis";
import { hojaNumeros } from "./hojaNumeros";
import { analizarResenas, cambioAEur, marcasDelEstudio, nombrePais, rangosDePrecio, resumirEstudio } from "@/lib/datos/h10Analisis";
import { esCodigoPais, conAmazon, SIN_AMAZON_USA } from "@/lib/datos/h10Tipos";
import { EQUIPO } from "@/lib/datos/h10Equipo";

/*
 * The research agent's tools: read-only questions about the study it's writing the report for (market, keywords,
 * reviews, one competitor), the numbers sheet (hojaNumeros.ts) and competitors' real listings read from Amazon's
 * catalog (text, and photos the model looks at). Each returns compact JSON text, plus image links for the photos. The report itself is handed in with «entregar_informe»,
 * whose input is checked in agenteInforme.ts.
 */

type Datos = Awaited<ReturnType<typeof estudioParaAgente>>;

const r1 = (n: number) => Math.round(n * 10) / 10;
const texto = (v: unknown, max = 80) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const entero = (v: unknown, porDefecto: number, max: number) => (typeof v === "number" && Number.isFinite(v) ? Math.max(1, Math.min(max, Math.round(v))) : porDefecto);

/** Tool definitions sent to the model (the web ones are added in real mode). */
export const HERRAMIENTAS: Anthropic.Tool[] = [
  {
    name: "resumen_mercado",
    description:
      "Resumen del mercado del estudio en cada país: facturación al mes (media del año), precio con más ventas, temporada (mes fuerte y flojo, crecimiento anual), los 8 competidores que más facturan (marca, ASIN, precio, ventas, facturación, valoración, reseñas) y las marcas con su cuota. Úsala primero.",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "palabras_clave",
    description:
      "Palabras clave del Cerebro (o Magnet) de un país. Cada palabra trae SOLO los datos que tenía el archivo (si un campo no aparece, no hay dato: no es 0). Campos: «busquedas» = búsquedas al mes en Amazon; «tendencia» = % de cambio de las búsquedas frente al mes anterior; «competidores» = productos que Amazon muestra para esa búsqueda; «cpr» = ventas en 8 días necesarias para entrar en la página 1 (Cerebro Product Rank); «densidadTitulos» = cuántos productos de la primera página la llevan en el título; «puja» = puja PPC sugerida en la moneda del país; «ventasPalabra» = ventas al mes estimadas que llegan por esa búsqueda (Keyword Sales); «iq» = Cerebro IQ Score (búsquedas frente a competencia: más alto, mejor oportunidad); «anunciantes» = productos que hacen publicidad en ella (Sponsored ASINs); «clicsTop3Aba» y «conversionTop3Aba» = % de clics y de compras que se llevan los 3 primeros productos según Amazon Brand Analytics (alto = mercado concentrado); «posicionMediaCompetidores» y «competidoresQuePosicionan» = posición orgánica media de los competidores seguidos y cuántos de ellos salen; «rendimientoCompetidores» = Competitor Performance Score de Cerebro (1–10: lo bien que les va a los competidores en ella); «posiciones» = puesto orgánico de cada competidor seguido (marca → puesto; si no sale, no posiciona en lo que mide Cerebro). Puedes filtrar por un texto o quedarte con las palabras en las que posiciona un competidor.",
    input_schema: {
      type: "object",
      properties: {
        pais: { type: "string", description: "ES, DE, FR, IT, GB o US" },
        contiene: { type: "string", description: "Solo las palabras que contienen este texto (opcional)" },
        desde: { type: "integer", description: "Para recorrerlas todas por páginas: posición desde la que empezar (0 = la más buscada)" },
        limite: { type: "integer", description: "Cuántas devolver, las más buscadas primero (máx. 100, por defecto 40)" },
        rival: { type: "string", description: "Solo las palabras en las que este competidor (su marca, como sale en «rivales») está en el top 100 (opcional)" },
      },
      required: ["pais"],
      additionalProperties: false,
    },
  },
  {
    name: "quejas_por_estrellas",
    description: "Lo que dicen las reseñas de cada nota (1 a 5 estrellas): quejas y elogios con cuántas reseñas los mencionan. Ámbito «TODOS» o un país. Si no está analizado, usa también los temas de Helium 10 de cada competidor.",
    input_schema: {
      type: "object",
      properties: { ambito: { type: "string", description: "TODOS, ES, DE, FR, IT, GB o US" } },
      required: ["ambito"],
      additionalProperties: false,
    },
  },
  {
    name: "buscar_resenas",
    description:
      "Busca un texto en las reseñas completas de los competidores, en su idioma original y en su traducción al español (sin importar acentos ni mayúsculas). Devuelve cuántas lo mencionan por estrellas y por año, y hasta 12 ejemplos, los más recientes primero.",
    input_schema: {
      type: "object",
      properties: {
        texto: { type: "string", description: "Palabra o frase, p. ej. «Deckel» o «leak»" },
        pais: { type: "string", description: "Solo un país (opcional)" },
        estrellas_max: { type: "integer", description: "Solo reseñas con esta nota o menos (opcional)" },
      },
      required: ["texto"],
      additionalProperties: false,
    },
  },
  {
    name: "competidores",
    description: "Todos los productos del Xray de un país, de más a menos facturación, con todos sus datos (precio, ventas, facturación, valoración, reseñas, BSR, tarifa FBA, tamaño, peso, título completo). Por páginas.",
    input_schema: {
      type: "object",
      properties: {
        pais: { type: "string" },
        desde: { type: "integer", description: "Posición desde la que empezar (0 = el que más factura)" },
        cuantos: { type: "integer", description: "Máx. 50, por defecto 25" },
      },
      required: ["pais"],
      additionalProperties: false,
    },
  },
  {
    name: "leer_resenas",
    description:
      "Lee reseñas completas, enteras y en su idioma, por páginas. Filtra por país, ASIN, nota y fecha, y ordénalas por fecha o por votos de «útil». Úsala para leer de verdad lo que dicen los clientes, no solo contar (y para ver si una queja sigue en las recientes o ya se arregló).",
    input_schema: {
      type: "object",
      properties: {
        pais: { type: "string", description: "Opcional" },
        asin: { type: "string", description: "Opcional" },
        estrellas: { type: "integer", description: "Solo esta nota (opcional)" },
        desde_fecha: { type: "string", description: "Solo las escritas desde este día, AAAA-MM-DD (opcional)" },
        orden: { type: "string", enum: ["recientes", "antiguas", "utiles"], description: "Por defecto, las más recientes primero" },
        desde: { type: "integer", description: "Posición desde la que empezar" },
        cuantas: { type: "integer", description: "Máx. 60, por defecto 30" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "historial_busquedas",
    description: "Búsquedas de la palabra principal de un país mes a mes (hasta 5 años) y la facturación estimada de cada mes: para ver la temporada, la tendencia y cuándo lanzar.",
    input_schema: { type: "object", properties: { pais: { type: "string" } }, required: ["pais"], additionalProperties: false },
  },
  {
    name: "hoja_numeros",
    description:
      "La hoja de números del producto, calculada por código con las tarifas FBA REALES de Amazon: precio, IVA, comisión, tarifa FBA, almacenamiento, publicidad por venta, devoluciones, coste del producto, beneficio por unidad, margen, ACoS de equilibrio, precio mínimo sin perder, inversión y meses para recuperarla según la cuota. Con «precio» la recalcula a ese precio (en euros) en el país dado. Usa SIEMPRE estas cifras: no hagas tus propias cuentas de margen, ACoS o inversión.",
    input_schema: {
      type: "object",
      properties: {
        pais: { type: "string", description: "Un país (opcional; sin él, todos)" },
        precio: { type: "number", description: "Precio de venta en euros para recalcular (opcional, necesita «pais»)" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "ver_listing",
    description:
      "El listing REAL de un producto en Amazon: título, marca, bullets, descripción, fotos y, cuando se leyó de su página, el A+, el vídeo y la historia de la marca. Primero el guardado en el estudio; si no está, lo lee ahora del catálogo de Amazon. Úsala con los líderes para ver cómo venden de verdad (no te lo imagines).",
    input_schema: { type: "object", properties: { pais: { type: "string" }, asin: { type: "string" } }, required: ["pais", "asin"], additionalProperties: false },
  },
  {
    name: "ver_fotos",
    description: "Las fotos REALES de un listing de Amazon, para que las veas: la principal y las secundarias, en orden (hasta 9). Úsala con el líder y 2–3 competidores más, no con todos: cada foto cuesta.",
    input_schema: {
      type: "object",
      properties: { pais: { type: "string" }, asin: { type: "string" }, cuantas: { type: "integer", description: "Máx. 9, por defecto 7" } },
      required: ["pais", "asin"],
      additionalProperties: false,
    },
  },
  {
    name: "nuevos_entrantes",
    description:
      "Lo que vende de verdad un producto nuevo en el mercado de un país: los productos con pocas reseñas (menos de «max_resenas», por defecto 100) con sus ventas y facturación al mes, y la mediana y el percentil 75 frente a los líderes. Es la referencia para estimar cuánto puede vender un recién llegado el primer año.",
    input_schema: {
      type: "object",
      properties: { pais: { type: "string" }, max_resenas: { type: "integer", description: "Por defecto 100" } },
      required: ["pais"],
      additionalProperties: false,
    },
  },
  {
    name: "seguimiento_competidores",
    description:
      "La evolución diaria que la app sigue en Amazon de los competidores (precio, número de vendedores y ranking de ventas) en un país o en todos: primer y último día, precio mínimo y máximo, cambios de precio y cómo va su ranking. Para ver guerras de precios, promociones y quién gana o pierde ventas.",
    input_schema: { type: "object", properties: { pais: { type: "string", description: "Opcional" } }, additionalProperties: false },
  },
  {
    name: "xray_secundarias",
    description:
      "Los Xray de otras búsquedas de cada país (no la principal): su mercado, sus 10 productos que más facturan y cuántos coinciden con los de la búsqueda principal (pocos: trae otros compradores). Para ver nichos cercanos, otras formas de buscar el producto y palabras para PPC.",
    input_schema: { type: "object", properties: { pais: { type: "string", description: "Opcional" } }, additionalProperties: false },
  },
  {
    name: "ver_competidor",
    description: "Todo lo que hay de un competidor en un país: su fila del Xray, su puesto y cuota, sus temas de reseñas de Helium 10 y cuántas reseñas completas hay de cada nota.",
    input_schema: {
      type: "object",
      properties: { pais: { type: "string" }, asin: { type: "string" } },
      required: ["pais", "asin"],
      additionalProperties: false,
    },
  },
];

function resumenMercado(d: Datos) {
  const r = resumirEstudio(d.estudio);
  const marcas = marcasDelEstudio(d.estudio);
  const total = marcas.reduce((t, b) => t + b.facturacionEur, 0);
  return {
    producto: d.estudio.nombre,
    // Factory price and freight per unit, for the margin and the break-even ACoS (only when the owner saved his own).
    costesDelVendedor: d.costesPropios && d.estudio.supuestos ? { fabricaEurUnidad: d.estudio.supuestos.costeFabrica, envioEurUnidad: d.estudio.supuestos.envioUnidad } : "No los ha puesto: si hacen falta, di qué supones y márcalo como supuesto",
    mercadoTotalEurMes: Math.round(r.mercadoTotalEur),
    paisPrincipal: r.mejor.mercado.codigoPais,
    precioConMasVentas: r.precioRecomendado,
    paises: r.analisis.map((a) => ({
      pais: a.mercado.codigoPais,
      palabraClave: a.mercado.palabraClave,
      moneda: a.mercado.moneda,
      facturacionMediaEurMes: Math.round(a.baseEur),
      nota: r1(a.oportunidad),
      notaPorPartes: Object.fromEntries(Object.entries(a.bloques).map(([k, b]) => [k, { nota: b.nota, porque: b.texto }])),
      facturacionMesDelXrayEur: Math.round(a.facturacionEur),
      busquedasPalabraPrincipal: a.mercado.busquedas,
      cuotaTop3Pct: r1(a.cuotaTop3 * 100),
      avisosSobreLosDatos: a.avisos,
      temporada: a.temporada ? { mesFuerte: a.temporada.fuerte.mes, mesFlojo: a.temporada.flojo.mes, crecimientoAnual: a.temporada.crecimiento === null ? null : r1(a.temporada.crecimiento * 100) } : null,
      rangosPrecio: rangosDePrecio(a.mercado).map((x) => ({ desde: x.desde, hasta: x.hasta === Infinity ? null : x.hasta, facturacionEur: Math.round(x.facturacionEur), productos: x.competidores })),
      lideres: [...a.mercado.competidores]
        .sort((x, y) => y.facturacion - x.facturacion)
        .slice(0, 8)
        .map((c) => ({ marca: c.marca, asin: c.asin ?? null, titulo: c.titulo.slice(0, 120), precio: c.precio, ventas: c.ventas, facturacion: Math.round(c.facturacion), valoracion: c.valoracion ?? null, resenas: c.resenas })),
    })),
    marcas: marcas.slice(0, 10).map((b) => ({ marca: b.marca, paises: b.paises, facturacionEurMes: Math.round(b.facturacionEur), cuota: total ? r1((b.facturacionEur / total) * 100) : 0 })),
  };
}

function palabrasClave(d: Datos, i: Record<string, unknown>) {
  const pais = texto(i.pais, 2).toUpperCase();
  const lista = d.palabras[pais]?.palabras;
  if (!lista?.length) return { error: `No hay palabras clave de ${pais}. Países con Cerebro: ${Object.keys(d.palabras).join(", ") || "ninguno"}` };
  const filtro = texto(i.contiene).toLowerCase();
  const rivales = d.palabras[pais]?.rivales ?? [];
  const rival = texto(i.rival).toLowerCase();
  const iRival = rival ? rivales.findIndex((r) => r.toLowerCase().includes(rival)) : -1;
  if (rival && iRival < 0) return { error: `«${i.rival}» no está entre los competidores seguidos en el Cerebro de ${pais}: ${rivales.join(", ") || "ninguno"}` };
  const filtradas = [...lista].filter((p) => (!filtro || p.texto.includes(filtro)) && (iRival < 0 || p.posiciones[iRival] !== null));
  return {
    pais,
    total: lista.length,
    coinciden: filtradas.length,
    rivales,
    palabras: filtradas
      .sort((a, b) => b.busquedas - a.busquedas)
      .slice(Math.max(0, Number(i.desde) || 0), Math.max(0, Number(i.desde) || 0) + entero(i.limite, 40, 100))
      // Only the figures the file had: a missing one is left out, so it can't be read as a 0.
      .map((p) =>
        Object.fromEntries(
          Object.entries({
            palabra: p.texto,
            busquedas: p.busquedas,
            tendencia: p.tendencia,
            competidores: p.competidores,
            cpr: p.cpr,
            densidadTitulos: p.densidadTitulos,
            puja: p.pujaPpc,
            ventasPalabra: p.ventas,
            iq: p.iq,
            anunciantes: p.anunciantes,
            clicsTop3Aba: p.clicsAba,
            conversionTop3Aba: p.conversionAba,
            posicionMediaCompetidores: p.rangoCompetidores,
            competidoresQuePosicionan: p.competidoresPosicionados,
            rendimientoCompetidores: p.rendimientoCompetidores,
            posiciones: Object.fromEntries(rivales.flatMap((r, n) => (p.posiciones[n] !== null && p.posiciones[n] !== undefined ? [[r, p.posiciones[n]]] : []))),
          }).filter(([, v]) => v !== null && v !== undefined),
        ),
      ),
  };
}

function quejasPorEstrellas(d: Datos, i: Record<string, unknown>) {
  const ambito = texto(i.ambito, 5).toUpperCase() || "TODOS";
  const guardado = d.estudio.estrellasAmbito?.[ambito];
  const h10 = analizarResenas(ambito === "TODOS" ? d.estudio : { ...d.estudio, resenasH10: (d.estudio.resenasH10 ?? []).filter((c) => c.codigoPais === ambito) });
  return {
    ambito,
    porEstrellas: guardado ? guardado.grupos.map((g) => ({ estrellas: g.estrellas, resenas: g.total, leidas: g.leidas ?? g.total, temas: g.temas.map((t) => ({ texto: t.texto, tipo: t.tipo ?? "queja", resenas: t.resenas })) })) : "Sin analizar por estrellas en este ámbito",
    temasHelium10: h10 ? { quejas: h10.quejas.slice(0, 10).map((q) => ({ texto: q.texto, resenas: q.menciones, productos: q.productos })), elogios: h10.elogios.slice(0, 8).map((q) => ({ texto: q.texto, resenas: q.menciones, productos: q.productos })) } : null,
  };
}

/** «Füße», «PIES», «pies» → «fusse», «pies», «pies»: to search however it's written. */
const plano = (t: string) =>
  t
    .toLowerCase()
    .replace(/ß/g, "ss")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "");

async function buscarResenas(id: string, i: Record<string, unknown>) {
  const t = plano(texto(i.texto));
  if (t.length < 2) return { error: "Escribe al menos 2 letras" };
  const pais = texto(i.pais, 2).toUpperCase();
  const max = entero(i.estrellas_max, 5, 5);
  const todas = (await todasLasResenas(id)).filter((r) => (!pais || r.pais === pais) && r.estrellas <= max);
  // In the original language and in its Spanish translation.
  const con = todas.filter((r) => plano(`${r.titulo} ${r.texto} ${r.tituloEs ?? ""} ${r.textoEs ?? ""}`).includes(t)).sort((a, b) => (b.fecha ?? "").localeCompare(a.fecha ?? ""));
  const anos = [...new Set(con.map((r) => r.fecha?.slice(0, 4)).filter((x): x is string => !!x))].sort();
  return {
    buscado: texto(i.texto),
    revisadas: todas.length,
    encontradas: con.length,
    porEstrellas: [1, 2, 3, 4, 5].map((e) => ({ estrellas: e, resenas: con.filter((r) => r.estrellas === e).length })),
    porAno: anos.map((a) => ({ ano: a, resenas: con.filter((r) => r.fecha?.startsWith(a)).length, deTodas: todas.filter((r) => r.fecha?.startsWith(a)).length })),
    ejemplos: con.slice(0, 12).map((r) => ({ pais: r.pais, asin: r.asin, estrellas: r.estrellas, fecha: r.fecha, titulo: r.titulo, texto: r.texto.slice(0, 280), ...(r.textoEs && { enEspanol: r.textoEs.slice(0, 280) }) })),
  };
}

function competidores(d: Datos, i: Record<string, unknown>) {
  const pais = texto(i.pais, 2).toUpperCase();
  const m = d.estudio.mercados.find((x) => x.codigoPais === pais);
  if (!m) return { error: `No hay Xray de ${pais}. Países: ${d.estudio.mercados.map((x) => x.codigoPais).join(", ")}` };
  const desde = Math.max(0, Number(i.desde) || 0);
  const orden = [...m.competidores].sort((a, b) => b.facturacion - a.facturacion);
  return {
    pais,
    moneda: m.moneda,
    total: orden.length,
    desde,
    productos: orden.slice(desde, desde + entero(i.cuantos, 25, 50)).map((c, n) => ({ ...c, foto: undefined, puesto: desde + n + 1 })),
  };
}

async function leerResenas(id: string, i: Record<string, unknown>) {
  const pais = texto(i.pais, 2).toUpperCase();
  const asin = texto(i.asin, 10).toUpperCase();
  const estrellas = typeof i.estrellas === "number" ? i.estrellas : null;
  const desdeFecha = /^\d{4}-\d{2}-\d{2}$/.test(texto(i.desde_fecha, 10)) ? texto(i.desde_fecha, 10) : null;
  const orden = i.orden === "antiguas" || i.orden === "utiles" ? i.orden : "recientes";
  const todas = (await todasLasResenas(id))
    .filter((r) => (!pais || r.pais === pais) && (!asin || r.asin === asin) && (estrellas === null || r.estrellas === estrellas) && (!desdeFecha || (r.fecha ?? "") >= desdeFecha))
    .sort((a, b) => (orden === "utiles" ? (b.util ?? 0) - (a.util ?? 0) : orden === "antiguas" ? (a.fecha ?? "").localeCompare(b.fecha ?? "") : (b.fecha ?? "").localeCompare(a.fecha ?? "")));
  const desde = Math.max(0, Number(i.desde) || 0);
  return {
    total: todas.length,
    orden,
    desde,
    resenas: todas.slice(desde, desde + entero(i.cuantas, 30, 60)).map((r) => ({ pais: r.pais, asin: r.asin, estrellas: r.estrellas, fecha: r.fecha, util: r.util, variante: r.variante, titulo: r.titulo, texto: r.texto })),
  };
}

function historialBusquedas(d: Datos, i: Record<string, unknown>) {
  const pais = texto(i.pais, 2).toUpperCase();
  const h = d.estudio.busquedas?.[pais as keyof NonNullable<typeof d.estudio.busquedas>];
  if (!h) return { error: `No hay historial de búsquedas de ${pais}` };
  const a = resumirEstudio(d.estudio).analisis.find((x) => x.mercado.codigoPais === pais);
  return {
    pais,
    palabraClave: a?.mercado.palabraClave ?? h.palabraClave,
    eurosPorBusqueda: a?.temporada ? r1(a.temporada.porBusqueda) : null,
    meses: h.meses.map((m) => ({ mes: m.mes, busquedas: m.busquedas, facturacionEstimadaEur: a?.temporada ? Math.round(m.busquedas * a.temporada.porBusqueda) : null })),
  };
}

async function verCompetidor(id: string, d: Datos, i: Record<string, unknown>) {
  const pais = texto(i.pais, 2).toUpperCase();
  const asin = texto(i.asin, 10).toUpperCase();
  if (!esCodigoPais(pais)) return { error: "País no válido" };
  const m = d.estudio.mercados.find((x) => x.codigoPais === pais);
  const c = m?.competidores.find((x) => x.asin === asin);
  if (!m || !c) return { error: `No está ${asin} en el Xray de ${nombrePais(pais)}` };
  const orden = [...m.competidores].sort((a, b) => b.facturacion - a.facturacion);
  const total = orden.reduce((t, x) => t + x.facturacion, 0);
  const temas = analizarResenas({ ...d.estudio, resenasH10: (d.estudio.resenasH10 ?? []).filter((x) => x.codigoPais === pais && x.asin === asin) });
  const completas = (await todasLasResenas(id)).filter((r) => r.pais === pais && r.asin === asin);
  return {
    pais,
    moneda: m.moneda,
    competidor: { ...c, foto: undefined, puesto: orden.indexOf(c) + 1, cuotaPais: total ? r1((c.facturacion / total) * 100) : 0, facturacionEur: Math.round(c.facturacion * cambioAEur(m)) },
    temasHelium10: temas ? { quejas: temas.quejas.map((q) => ({ texto: q.texto, resenas: q.menciones })), elogios: temas.elogios.map((q) => ({ texto: q.texto, resenas: q.menciones })) } : null,
    resenasCompletas: { total: completas.length, porEstrellas: [1, 2, 3, 4, 5].map((e) => completas.filter((r) => r.estrellas === e).length) },
  };
}

type ValorCatalogo = { value?: unknown };
const valores = (a: Record<string, ValorCatalogo[]> | undefined, clave: string) =>
  (a?.[clave] ?? []).map((v) => (typeof v.value === "string" ? v.value.trim() : "")).filter(Boolean);

/** One listing as Amazon's catalog has it (in the marketplace's language), or why not. */
async function leerListing(i: Record<string, unknown>) {
  const pais = texto(i.pais, 2).toUpperCase();
  const asin = texto(i.asin, 10).toUpperCase();
  if (!esCodigoPais(pais)) return { error: "País no válido: ES, DE, FR, IT, GB o US" };
  if (!conAmazon(pais)) return { error: SIN_AMAZON_USA };
  if (!/^[A-Z0-9]{10}$/.test(asin)) return { error: "ASIN no válido" };
  const it = (await fichasCatalogo([asin], mkDe(pais)))[0];
  if (!it) return { error: `${asin} no se vende en ${nombrePais(pais)}` };
  // One photo per slot (MAIN, PT01…), the biggest of each.
  const fotos = new Map<string, string>();
  for (const f of [...(it.images?.[0]?.images ?? [])].sort((a, b) => b.width - a.width)) if (!fotos.has(f.variant)) fotos.set(f.variant, f.link);
  const orden = [...fotos.entries()].sort(([a], [b]) => (a === "MAIN" ? -1 : b === "MAIN" ? 1 : a.localeCompare(b)));
  return { pais, asin, it, orden };
}

async function verListing(d: Datos, i: Record<string, unknown>) {
  const pais = texto(i.pais, 2).toUpperCase();
  const asin = texto(i.asin, 10).toUpperCase();
  // The one stored in the study: read from its page (with A+, video and brand story) or loaded from the catalog.
  const guardado = (d.estudio.listings ?? []).find((x) => x.codigoPais === pais && x.asin === asin);
  if (guardado)
    return {
      pais,
      asin,
      leidoDe: guardado.fuente === "catalogo" ? "catálogo de Amazon (sin A+ ni vídeo)" : "su página de Amazon",
      leidoEl: guardado.leidoEn,
      marca: guardado.marca,
      titulo: guardado.titulo,
      caracteresTitulo: guardado.titulo?.length ?? 0,
      precio: guardado.precio ?? guardado.precioXray,
      valoracion: guardado.valoracion,
      resenas: guardado.resenas,
      bullets: guardado.vinetas,
      caracteristicas: guardado.caracteristicas,
      detalles: guardado.detalles,
      descripcion: guardado.descripcion?.slice(0, 1500) ?? null,
      aplus: guardado.aplusTexto?.slice(0, 2500) ?? null,
      fotosAplus: guardado.aplusFotos?.length ?? 0,
      video: guardado.video,
      historiaMarca: guardado.historiaMarca?.slice(0, 800) ?? null,
      variantes: guardado.familia?.length ?? 0,
      fotos: { total: guardado.fotos.length },
    };
  const l = await leerListing(i);
  if ("error" in l) return l;
  const a = l.it.attributes as Record<string, ValorCatalogo[]> | undefined;
  const titulo = valores(a, "item_name")[0] ?? l.it.summaries?.[0]?.itemName ?? null;
  return {
    pais: l.pais,
    asin: l.asin,
    marca: l.it.summaries?.[0]?.brand ?? null,
    titulo,
    caracteresTitulo: titulo?.length ?? 0,
    bullets: valores(a, "bullet_point"),
    descripcion: valores(a, "product_description")[0]?.slice(0, 1500) ?? null,
    fotos: { total: l.orden.length, tipos: l.orden.map(([v]) => v) },
  };
}

/** Amazon serves any photo smaller by adding a size before the extension: 500 px is plenty to judge it, and cheap. */
const fotoPequena = (url: string) => url.replace(/(\.[a-z]+)$/i, "._SL500_$1");

async function verFotos(i: Record<string, unknown>) {
  const l = await leerListing(i);
  if ("error" in l) return { r: l, imagenes: [] };
  const elegidas = l.orden.slice(0, entero(i.cuantas, 7, 9));
  return {
    r: { pais: l.pais, asin: l.asin, fotos: elegidas.map(([v], n) => `${n + 1}: ${v === "MAIN" ? "principal" : v}`), nota: "Las fotos van a continuación, en este orden" },
    imagenes: elegidas.map(([, url]) => fotoPequena(url)),
  };
}

const mediana = (xs: number[]) => {
  const o = [...xs].sort((a, b) => a - b);
  return o.length ? (o.length % 2 ? o[(o.length - 1) / 2] : (o[o.length / 2 - 1] + o[o.length / 2]) / 2) : null;
};
const percentil = (xs: number[], p: number) => {
  const o = [...xs].sort((a, b) => a - b);
  return o.length ? o[Math.min(o.length - 1, Math.floor(o.length * p))] : null;
};

/** What products with few reviews sell in a country: a newcomer's realistic benchmark. */
function nuevosEntrantes(d: Datos, i: Record<string, unknown>) {
  const pais = texto(i.pais, 2).toUpperCase();
  const m = d.estudio.mercados.find((x) => x.codigoPais === pais);
  if (!m) return { error: `No hay Xray de ${pais}. Países: ${d.estudio.mercados.map((x) => x.codigoPais).join(", ")}` };
  const max = entero(i.max_resenas, 100, 5000);
  const orden = [...m.competidores].sort((a, b) => b.facturacion - a.facturacion);
  const nuevos = orden.filter((c) => c.resenas < max);
  const lideres = orden.filter((c) => c.resenas >= max).slice(0, 10);
  const cifras = (xs: typeof orden) => {
    const ventas = xs.map((c) => c.ventas).filter((v): v is number => v !== null);
    const fact = xs.map((c) => c.facturacion);
    return { productos: xs.length, ventasMesMediana: mediana(ventas), ventasMesP75: percentil(ventas, 0.75), facturacionMesMediana: mediana(fact) === null ? null : Math.round(mediana(fact)!), facturacionMesP75: percentil(fact, 0.75) === null ? null : Math.round(percentil(fact, 0.75)!) };
  };
  return {
    pais,
    moneda: m.moneda,
    criterio: `menos de ${max} reseñas`,
    nuevos: cifras(nuevos),
    lideresConMasResenas: cifras(lideres),
    detalle: nuevos.slice(0, 25).map((c) => ({ marca: c.marca, asin: c.asin, puesto: orden.indexOf(c) + 1, precio: c.precio, ventas: c.ventas, facturacion: Math.round(c.facturacion), resenas: c.resenas, valoracion: c.valoracion, titulo: c.titulo.slice(0, 100) })),
  };
}

/** The daily follow-up of competitors on Amazon (price, sellers, sales rank), summarised per product. */
function seguimientoCompetidores(d: Datos, i: Record<string, unknown>) {
  const pais = texto(i.pais, 2).toUpperCase();
  const lista = (d.estudio.amazon ?? []).filter((v) => (!pais || v.ficha.codigoPais === pais) && v.puntos.length);
  if (!lista.length) return { error: `La app aún no sigue a ningún competidor${pais ? ` de ${pais}` : ""} en Amazon («Traer datos de Amazon» en la pestaña Competidores)` };
  return {
    productos: lista.map((v) => {
      const p = v.puntos;
      const precios = p.map((x) => x.precio).filter((x): x is number => x !== null);
      const ranks = p.map((x) => x.rank).filter((x): x is number => x !== null);
      let cambios = 0;
      for (let n = 1; n < p.length; n++) if (p[n].precio !== null && p[n - 1].precio !== null && p[n].precio !== p[n - 1].precio) cambios++;
      return {
        pais: v.ficha.codigoPais,
        asin: v.ficha.asin,
        marca: v.ficha.marca,
        moneda: v.ficha.moneda,
        dias: { desde: p[0].dia, hasta: p.at(-1)!.dia, conDatos: p.length },
        precio: precios.length ? { primero: precios[0], ultimo: precios.at(-1), minimo: Math.min(...precios), maximo: Math.max(...precios), cambios } : null,
        vendedores: { primero: p.find((x) => x.ofertas !== null)?.ofertas ?? null, ultimo: [...p].reverse().find((x) => x.ofertas !== null)?.ofertas ?? null },
        // Sales rank: lower is better.
        ranking: ranks.length ? { primero: ranks[0], ultimo: ranks.at(-1), mejor: Math.min(...ranks), peor: Math.max(...ranks), mediana: mediana(ranks) } : null,
        tarifas: { comision: v.ficha.comision, tarifaFba: v.ficha.tarifaFba },
      };
    }),
  };
}

async function xraySecundarias(id: string, i: Record<string, unknown>) {
  const pais = texto(i.pais, 2).toUpperCase();
  const lista = (await xraysSecundariasDe(id)).filter((x) => !pais || x.pais === pais);
  if (!lista.length) return { error: `No hay Xray de otras búsquedas${pais ? ` en ${pais}` : ""}` };
  return {
    busquedas: lista.map((x) => ({
      pais: x.pais,
      palabraClave: x.palabraClave,
      fecha: x.fecha,
      moneda: x.moneda,
      busquedasMes: x.busquedas,
      productos: x.productos,
      facturacionMes: Math.round(x.facturacionTotal),
      enComunConLaPrincipal: `${x.enComunConLaPrincipal} de sus 10 primeros están entre los 20 primeros de la búsqueda principal`,
      top: x.top.map((c) => ({ marca: c.marca, asin: c.asin, precio: c.precio, ventas: c.ventas, facturacion: Math.round(c.facturacion), resenas: c.resenas, titulo: c.titulo.slice(0, 90) })),
    })),
  };
}

/** Runs one of the study tools; errors come back as text for the model, never thrown. Photos come as image links. */
export async function ejecutarHerramienta(id: string, nombre: string, entrada: unknown): Promise<{ texto: string; error: boolean; imagenes?: string[] }> {
  const i = (entrada && typeof entrada === "object" ? entrada : {}) as Record<string, unknown>;
  try {
    if (nombre === "ver_fotos") {
      const { r, imagenes } = await verFotos(i);
      return { texto: JSON.stringify(r), error: "error" in r, imagenes };
    }
    const d = await estudioParaAgente(id);
    const r =
      nombre === "resumen_mercado"
        ? resumenMercado(d)
        : nombre === "palabras_clave"
          ? palabrasClave(d, i)
          : nombre === "quejas_por_estrellas"
            ? quejasPorEstrellas(d, i)
            : nombre === "buscar_resenas"
              ? await buscarResenas(id, i)
              : nombre === "ver_competidor"
                ? await verCompetidor(id, d, i)
                : nombre === "competidores"
                  ? competidores(d, i)
                  : nombre === "leer_resenas"
                    ? await leerResenas(id, i)
                    : nombre === "historial_busquedas"
                      ? historialBusquedas(d, i)
                      : nombre === "hoja_numeros"
                        ? await hojaNumeros(id, { pais: texto(i.pais, 2) || undefined, precio: typeof i.precio === "number" ? i.precio : undefined })
                        : nombre === "ver_listing"
                          ? await verListing(d, i)
                          : nombre === "nuevos_entrantes"
                            ? nuevosEntrantes(d, i)
                            : nombre === "seguimiento_competidores"
                              ? seguimientoCompetidores(d, i)
                              : nombre === "xray_secundarias"
                                ? await xraySecundarias(id, i)
                          : { error: `Herramienta desconocida: ${nombre}` };
    return { texto: JSON.stringify(r), error: "error" in r };
  } catch (e) {
    return { texto: JSON.stringify({ error: e instanceof Error ? e.message : "Error" }), error: true };
  }
}

/** What the agent is doing, in words for the progress list. */
export function describirPaso(nombre: string, entrada: unknown): string {
  const i = (entrada && typeof entrada === "object" ? entrada : {}) as Record<string, unknown>;
  switch (nombre) {
    case "resumen_mercado":
      return "Leyendo el mercado de cada país";
    case "palabras_clave":
      return `Revisando las palabras clave de ${nombrePais(String(i.pais ?? ""))}${i.contiene ? ` con «${i.contiene}»` : ""}`;
    case "quejas_por_estrellas":
      return `Revisando qué dicen las reseñas en cada estrella (${i.ambito === "TODOS" ? "todos los países" : nombrePais(String(i.ambito ?? ""))})`;
    case "buscar_resenas":
      return `Buscando «${i.texto}» en las reseñas`;
    case "ver_competidor":
      return `Estudiando el competidor ${i.asin} (${i.pais})`;
    case "competidores":
      return `Revisando los productos del Xray de ${nombrePais(String(i.pais ?? ""))}${i.desde ? ` (desde el ${Number(i.desde) + 1}º)` : ""}`;
    case "leer_resenas":
      return `Leyendo reseñas${i.estrellas ? ` de ${i.estrellas}★` : ""}${i.pais ? ` de ${nombrePais(String(i.pais))}` : ""}${i.asin ? ` de ${i.asin}` : ""}${i.desde ? ` (desde la ${Number(i.desde) + 1}ª)` : ""}`;
    case "historial_busquedas":
      return `Revisando el historial de búsquedas de ${nombrePais(String(i.pais ?? ""))}`;
    case "hoja_numeros":
      return i.precio ? `Calculando los números a ${i.precio} € en ${nombrePais(String(i.pais ?? ""))}` : "Consultando la hoja de números";
    case "ver_listing":
      return `Leyendo el listing real de ${i.asin} en Amazon ${String(i.pais ?? "")}`;
    case "ver_fotos":
      return `Mirando las fotos de ${i.asin} en Amazon ${String(i.pais ?? "")}`;
    case "nuevos_entrantes":
      return `Viendo cuánto venden los productos nuevos en ${nombrePais(String(i.pais ?? ""))}`;
    case "seguimiento_competidores":
      return `Revisando la evolución de precios y ventas de los competidores${i.pais ? ` de ${nombrePais(String(i.pais))}` : ""}`;
    case "xray_secundarias":
      return `Revisando las otras búsquedas${i.pais ? ` de ${nombrePais(String(i.pais))}` : ""}`;
    case "responder_directora":
      return "Responde a la directora";
    case "entregar_analisis":
      return "Entrega su análisis a la directora";
    case "entregar_revision":
      return "Entrega su revisión a la directora";
    case "preguntar_especialista":
      return `Pregunta a ${EQUIPO.find((m) => m.quien === i.especialista)?.persona ?? i.especialista}: «${String(i.pregunta ?? "").slice(0, 90)}»`;
    case "web_search":
      return `Buscando en internet: «${i.query ?? ""}»`;
    // The web tools filter what they found by running code on Anthropic's side.
    case "code_execution":
    case "bash_code_execution":
    case "text_editor_code_execution":
      return "Filtrando lo que encontró en internet";
    case "web_fetch":
      return `Leyendo la página ${String(i.url ?? "").replace(/^https?:\/\//, "").slice(0, 60)}`;
    case "entregar_informe":
      return "Escribiendo el informe";
    default:
      return nombre;
  }
}
