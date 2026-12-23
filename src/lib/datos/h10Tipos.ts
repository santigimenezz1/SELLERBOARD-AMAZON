/*
 * Shapes of a Helium 10 study, shared by the stored studies, the sample ones and the views. Amounts are in the
 * marketplace's own currency (`moneda`): the analysis converts them to euros.
 */

// ---------- Xray: one keyword in one country ----------

export type CodigoPais = "ES" | "DE" | "FR" | "IT" | "GB" | "US";
export const PAISES_H10: CodigoPais[] = ["ES", "DE", "FR", "IT", "GB", "US"];
/**
 * The countries the app can ask Amazon about: its keys are for the European marketplaces. The United States works
 * only with what's uploaded from Helium 10.
 */
export type PaisAmazon = Exclude<CodigoPais, "US">;
export const PAISES_AMAZON: PaisAmazon[] = ["ES", "DE", "FR", "IT", "GB"];
export const conAmazon = (v: unknown): v is PaisAmazon => typeof v === "string" && (PAISES_AMAZON as string[]).includes(v);
export const SIN_AMAZON_USA = "La app no puede consultar Amazon Estados Unidos (su conexión es la de Europa): usa los archivos de Helium 10";
/**
 * A study is of one zone, never both: Europe (its five countries, compared together) or the United States, on its own.
 * The same product can have one of each («pareja»), with nothing shared: files, costs, kits and report are its own.
 */
export type ZonaH10 = "EU" | "US";
export const zonaDePais = (p: CodigoPais): ZonaH10 => (p === "US" ? "US" : "EU");
export const paisesDeZona = (z: ZonaH10): CodigoPais[] => PAISES_H10.filter((p) => zonaDePais(p) === z);
export const nombreZona = (z: ZonaH10) => (z === "US" ? "Estados Unidos" : "Europa");
export type MonedaH10 = "EUR" | "GBP" | "USD";
export const simboloMoneda = (m: string) => (m === "GBP" ? "£" : m === "USD" ? "$" : "€");
/** The currency of a file's amounts: dollars in the US and only there, else what was read from it. */
export const monedaDelPais = (pais: CodigoPais, leida: MonedaH10): MonedaH10 => (pais === "US" ? "USD" : leida === "USD" ? (pais === "GB" ? "GBP" : "EUR") : leida);
export const esCodigoPais = (v: unknown): v is CodigoPais => typeof v === "string" && (PAISES_H10 as string[]).includes(v);

export type CompetidorXray = {
  puesto: number;
  titulo: string;
  marca: string;
  precio: number;
  /** Units sold in the month, when the source has that column. */
  ventas: number | null;
  facturacion: number;
  resenas: number;
  variacionResenas: number;
  /** «AC» = Amazon's Choice, «ABA #1» = Brand Analytics position. */
  etiquetas: string[];
  // Only in CSV exports.
  asin?: string | null;
  valoracion?: number | null;
  bsr?: number | null;
  tarifaFba?: number | null;
  tamano?: string | null;
  peso?: string | null;
  /** Main photo («Image URL»); undefined in Xrays read before the app took that column. */
  foto?: string | null;
};

export type MercadoXray = {
  codigoPais: CodigoPais;
  moneda: MonedaH10;
  /** Euros per pound or dollar at the ECB on the Xray's day (markets not in euros; set when the study is put together). */
  eurPorUnidad?: number;
  palabraClave: string;
  fecha: string;
  /** Monthly searches of the keyword (null when the source doesn't give it, e.g. an Xray CSV). */
  busquedas: number | null;
  facturacionTotal: number;
  facturacionMedia: number;
  precioMedio: number;
  bsrMedio: number;
  resenasMedias: number;
  /** Of the top 10: how many make more than 5,000 a month, how many have under 75 reviews. */
  top10Mas5000: number;
  top10Menos75: number;
  asins: number;
  competidores: CompetidorXray[];
};

export type EstudioH10 = {
  id: string;
  nombre: string;
  descripcion: string;
  /** Europe when it isn't said (the sample ones). */
  zona?: ZonaH10;
  /** The same product's study in the other zone. */
  pareja?: string;
  mercados: MercadoXray[];
  /** Amazon's revenue calculator read per country (the latest one). */
  calculadoras?: Partial<Record<CodigoPais, CalculadoraAmazon>>;
  /** The owner's own costs and assumptions for the profitability tab. */
  supuestos?: SupuestosRentabilidad;
  /** Competitors read straight from Amazon (any ASIN, per country), with their daily follow-up. */
  amazon?: SeguimientoAmazon[];
  /** ASINs added by hand to the Amazon follow-up (they're fetched in every country). */
  asinsManuales?: string[];
  /** Your own product once launched (its ASIN, country and launch day): the report's forecast is compared with its real sales. */
  lanzamiento?: LanzamientoPropio;
  /** The product improvements noted by hand, in their order. */
  mejoras?: MejoraProducto[];
  /** The keywords taken to «Lanzamiento», in their order. */
  palabrasLanzamiento?: PalabraLanzamiento[];
  /** Your own listing for each country, written in «Lanzamiento». */
  listingPropio?: Partial<Record<CodigoPais, ListingPropio>>;
  /** The best sellers of each country with what their kits include («Kits competidores»). */
  kitsCompetidores?: KitsCompetidores;
  /** Listings taken out of the «Listings» top 10 by hand, as «ES|B0…»: the next one by revenue takes their place. */
  listingsQuitados?: string[];
  /** «Precio por mercado»: your kit, the rivals chosen by hand and your own prices. */
  precioMercado?: PrecioMercado;
  /** Monthly searches of each country's keyword over the last years (Helium 10's «Search Volume» chart). */
  busquedas?: Partial<Record<CodigoPais, HistorialBusquedas>>;
  /** Each competitor's Helium 10 «Review Analysis», and the themes the AI put together from all of them. */
  resenasH10?: ResenasCompetidorH10[];
  resenasAgrupadas?: ResenasAgrupadas;
  /** Competitors whose every review was uploaded (Review Downloader CSV): only the counts; the texts load on their page. */
  resenasCompletas?: ResumenResenasCompletas[];
  /** Star-by-star analysis of a whole country («DE»…) or of every country («TODOS»). */
  estrellasAmbito?: Record<string, QuejasPorEstrellas>;
  /** The research agent's report, only when the owner asked for it. */
  informe?: InformeEstrategico;
  /** Older Xrays of each country (without their competitors): more months to work out revenue per search. */
  xraysAnteriores?: Partial<Record<CodigoPais, MercadoXray[]>>;
  /** Competitors' real listings (title, bullets, photos…) from «ficha» JSON files, the newest of each country and ASIN. */
  listings?: ListingAmazon[];
  /** A built-in sample study (not stored, can't be changed). */
  ejemplo?: boolean;
};

/** A keyword's searches month by month, read from Helium 10's «Search Volume» chart (3 or 5 years). */
export type HistorialBusquedas = {
  codigoPais: CodigoPais;
  palabraClave: string;
  /** Oldest first; `mes` is YYYY-MM. */
  meses: { mes: string; busquedas: number }[];
  /** The chart's weekly points (YYYY-MM-DD), when it came as CSV: they match an Xray's exact 30 days. */
  semanas?: { dia: string; busquedas: number }[];
  fecha: string;
};

// ---------- Profitability ----------

/** What Amazon's revenue calculator shows for an ASIN with Logística de Amazon (amounts in the marketplace currency). */
export type CalculadoraAmazon = {
  codigoPais: CodigoPais;
  moneda: MonedaH10;
  asin: string;
  producto: string;
  precio: number;
  /** Referral fee (Tarifa por referencia), in money. */
  comision: number;
  /** Fulfilment fee (Tarifas de gestión logística). */
  tarifaFba: number;
  /** Storage per unit and month, January–September. */
  almacenamientoMes: number;
  /** VAT rate, in %. */
  iva: number;
  peso: string;
  dimensiones: string;
  fecha: string;
};

/** The owner's numbers: what the calculator can't know. Money in euros, per unit. */
export type SupuestosRentabilidad = {
  /** Factory price per unit. */
  costeFabrica: number;
  /** Freight to Amazon's warehouse plus customs, per unit. */
  envioUnidad: number;
  /** Ad clicks that end in a sale, in %. */
  conversion: number;
  /** Units returned, in %. */
  devoluciones: number;
  /** Average months a unit waits in Amazon's warehouse. */
  mesesStock: number;
  /** One-off launch spend (extra ads, Vine, photos…), in euros. */
  lanzamiento: number;
  /** Your own selling price per country, in euros (else the calculator's, or the same as another country). */
  precios?: Partial<Record<CodigoPais, number>>;
  /** Your product's box, in cm and kg: picks the competitor whose FBA fee is like yours. */
  miCaja?: Paquete;
};

// ---------- Competitors read from Amazon ----------

export type Paquete = { largo: number; ancho: number; alto: number; peso: number };

/** One competitor ASIN in one country, as Amazon gives it (amounts in the marketplace currency). */
export type FichaAmazon = {
  asin: string;
  codigoPais: CodigoPais;
  moneda: MonedaH10;
  titulo: string | null;
  marca: string | null;
  paquete: Paquete | null;
  rankings: { rank: number; categoria: string }[];
  /** Featured-offer price (or the lowest), and how many sellers offer it. */
  precio: number | null;
  ofertas: number | null;
  destacadaFba: boolean | null;
  /** Amazon's fee estimate at `precioTarifas` (FBA, stock in that country). */
  comision: number | null;
  tarifaFba: number | null;
  precioTarifas: number | null;
  tarifasEn: string | null;
  actualizadoEn: string;
  /** Not sold in that country, or Amazon didn't answer. */
  error?: string;
};

/** A day of the follow-up: price, sellers and main sales rank. */
export type PuntoSeguimiento = { dia: string; precio: number | null; ofertas: number | null; rank: number | null };

export type SeguimientoAmazon = { ficha: FichaAmazon; puntos: PuntoSeguimiento[] };

/**
 * A competitor's listing as its Amazon page shows it (a «ficha» JSON file): texts in the marketplace's language and
 * the photos' links on Amazon. `familia`: the ASINs of its variations (colours, sizes), which share this listing.
 */
export type ListingAmazon = {
  asin: string;
  codigoPais: CodigoPais;
  parent: string | null;
  familia: string[];
  url: string;
  titulo: string;
  marca: string;
  /** As the page showed it (it may lack it), and the Xray's. */
  precio: string | null;
  precioXray: string | null;
  valoracion: string | null;
  resenas: string | null;
  vinetas: string[];
  caracteristicas: string[];
  detalles: string[];
  descripcion: string | null;
  video: boolean;
  fotos: string[];
  aplusTexto: string | null;
  aplusFotos: string[];
  historiaMarca: string | null;
  leidoEn: string;
  /**
   * «pagina»: read from the Amazon page (a «ficha» JSON); «catalogo»: from Amazon's catalog API («Cargar datos»),
   * which has no A+ nor video, so those stay unknown.
   */
  fuente?: "pagina" | "catalogo";
};

export const SUPUESTOS_INICIALES: SupuestosRentabilidad = { costeFabrica: 20, envioUnidad: 6, conversion: 10, devoluciones: 5, mesesStock: 2, lanzamiento: 1500 };

// ---------- Cerebro / Magnet: keywords ----------

/** A keyword of a country. Every figure but the searches can be null: the file didn't have it (no data, not 0). */
export type PalabraClave = {
  texto: string;
  /** Monthly searches. */
  busquedas: number;
  /** Change in searches against the month before, in %. */
  tendencia: number | null;
  /** Products Amazon shows for it. */
  competidores: number | null;
  /** Cerebro Product Rank: sales in 8 days needed to reach page one. */
  cpr: number | null;
  /** How many of the top products carry it in the title. */
  densidadTitulos: number | null;
  /** Suggested PPC bid, in the marketplace currency. */
  pujaPpc: number | null;
  /** Estimated monthly sales coming through it (Cerebro «Keyword Sales»). */
  ventas?: number | null;
  /** Cerebro or Magnet IQ Score: searches against competition, higher is better. */
  iq?: number | null;
  /** Products advertising on it («Sponsored ASINs»). */
  anunciantes?: number | null;
  /** Amazon Brand Analytics: % of the clicks and of the purchases taken by the top 3 products. */
  clicsAba?: number | null;
  conversionAba?: number | null;
  /** The tracked competitors' average rank on it, and how many of them rank. */
  rangoCompetidores?: number | null;
  competidoresPosicionados?: number | null;
  /** Cerebro's «Competitor Performance Score» (1–10). */
  rendimientoCompetidores?: number | null;
  /** Organic position of each tracked competitor (null = it doesn't rank where Cerebro looks). Same order as `rivales`. */
  posiciones: (number | null)[];
};

export type PalabrasMercado = { rivales: string[]; palabras: PalabraClave[] };

// ---------- Reviews ----------

/** One topic of Helium 10's «Review Analysis» of a product: how often its reviews mention it and some snippets. */
export type TemaH10 = {
  tema: string;
  menciones: number;
  /** Its share of the product's topics of the same kind (praise or complaint), in %. */
  porcentaje: number;
  /** Share of the whole category's reviews that mention it, in % (null when not given). */
  categoria: number | null;
  ejemplos: string[];
};

/** Helium 10's «Review Analysis» of one competitor (an Excel per ASIN): its praised and criticised topics. */
export type ResenasH10 = {
  asin: string | null;
  positivos: TemaH10[];
  negativos: TemaH10[];
  /** How much each topic lifts (+) or sinks (−) the product's star rating. */
  impacto: { tema: string; valor: number }[];
};

/** A theme the AI put together from the topics of every competitor and country, in Spanish. */
export type TemaAgrupado = {
  texto: string;
  tipo: "queja" | "elogio";
  /** For complaints: what your product should do about it. */
  mejora: string;
  /** The competitors' topics it gathers: file (archivoId) and the topic as Helium 10 wrote it. */
  fuentes: { archivoId: string; tema: string; tipo: "queja" | "elogio" }[];
};

export type ResenasAgrupadas = { temas: TemaAgrupado[]; generadoEn: string; archivos: string[] };

/** One competitor's review analysis as the page needs it (with its country, brand and file). */
export type ResenasCompetidorH10 = ResenasH10 & { archivoId: string; codigoPais: CodigoPais; marca: string | null; producto: string | null };

// ---------- Uploaded files ----------

/** What a file is: a Helium 10 tool, an Amazon page or one of the owner's own documents. */
export type HerramientaH10 =
  | "xray"
  | "cerebro"
  | "magnet"
  | "resenas"
  | "historial"
  | "busquedas"
  | "calculadora"
  | "ficha"
  | "restricciones"
  | "proveedor"
  | "envio"
  | "medidas"
  | "certificados"
  | "otro";
export const HERRAMIENTAS_H10: { id: HerramientaH10; nombre: string; ayuda: string }[] = [
  { id: "xray", nombre: "Xray", ayuda: "Helium 10: mercado de una búsqueda (competidores, precios, ventas)" },
  { id: "cerebro", nombre: "Cerebro", ayuda: "Helium 10: palabras clave de los competidores y sus posiciones" },
  { id: "magnet", nombre: "Magnet", ayuda: "Helium 10: variantes de la búsqueda con su volumen" },
  { id: "resenas", nombre: "Reseñas", ayuda: "Reseñas de los competidores (Helium 10 o capturas de Amazon)" },
  { id: "historial", nombre: "Historial de ventas", ayuda: "Helium 10: gráficas de ventas, precio y BSR de 12 meses" },
  { id: "busquedas", nombre: "Historial de búsquedas", ayuda: "Helium 10: gráfico «Search Volume» de la palabra clave, de 3 o 5 años" },
  { id: "calculadora", nombre: "Calculadora Amazon", ayuda: "Calculadora de ingresos de Amazon con el ASIN del competidor cargado" },
  { id: "ficha", nombre: "Ficha de competidor", ayuda: "Captura de la página de un competidor en Amazon (fotos, título, viñetas)" },
  { id: "restricciones", nombre: "Restricciones de categoría", ayuda: "Seller Central → Añadir un producto: si la categoría pide aprobación" },
  { id: "proveedor", nombre: "Presupuesto del proveedor", ayuda: "Precio por unidad y cantidad mínima (Alibaba, proforma…)" },
  { id: "envio", nombre: "Envío y aduana", ayuda: "Presupuesto del transitario: transporte hasta Amazon y aranceles" },
  { id: "medidas", nombre: "Medidas y peso", ayuda: "Medidas y peso de la caja de tu producto (ficha del proveedor)" },
  { id: "certificados", nombre: "Certificados", ayuda: "CE, EN 71 (juguetes)… del proveedor" },
  { id: "otro", nombre: "Otro", ayuda: "Cualquier otro archivo" },
];
export const esHerramienta = (v: unknown): v is HerramientaH10 => HERRAMIENTAS_H10.some((h) => h.id === v);

export type ArchivoH10 = {
  id: string;
  nombre: string;
  tipo: string;
  tamano: number;
  subidoEn: string;
  herramienta: HerramientaH10;
  codigoPais: CodigoPais | null;
  /** procesado: its data is in the study · guardado: kept for a later phase · error: couldn't be read. */
  estado: "procesado" | "guardado" | "error";
  /** What was read from it: «Xray · DE · rebounder für fußball · 38 productos». */
  resumen: string;
  /** Xray only: the keyword it analyses (to tell the main search from the secondary ones). */
  palabraClave?: string;
  /** Xray only: uploaded as a secondary search (it never becomes the country's market). */
  secundaria?: boolean;
  error?: string;
};

/** One review as Amazon shows it (Helium 10's «Review Downloader» CSV), in its original language. */
export type ResenaCompleta = {
  fecha: string | null;
  estrellas: 1 | 2 | 3 | 4 | 5;
  titulo: string;
  texto: string;
  verificada: boolean | null;
  variante: string | null;
  autor: string | null;
  util: number | null;
  /**
   * The review's language (ISO 639-1, «es», «it»…) once the AI looked at it, and its Spanish translation when it isn't
   * Spanish. Without `idioma` it hasn't been translated yet.
   */
  idioma?: string;
  tituloEs?: string;
  textoEs?: string;
};

/** A competitor whose reviews were all uploaded: how many and how many of each star (index 0 = 1 star). */
export type ResumenResenasCompletas = {
  archivoId: string;
  codigoPais: CodigoPais;
  asin: string | null;
  total: number;
  porEstrellas: number[];
  /** Reviews the AI hasn't translated yet (uploaded before translation existed, or a failed batch). */
  sinTraducir?: number;
};

/** What the reviews of each star (1 to 5) of one competitor say (AI): complaints and praise, each with how many reviews say it. */
export type QuejasPorEstrellas = {
  generadoEn: string;
  /** Reviews read (up to a limit per star). */
  analizadas: number;
  /** Reviews of batches the AI failed to read twice: left out. */
  sinLeer?: number;
  /** Per star: reviews there are, how many the AI read (older analyses: all) and what they say. */
  grupos: { estrellas: 1 | 2 | 3 | 4 | 5; total: number; leidas?: number; temas: { texto: string; tipo?: "queja" | "elogio"; resenas: number; ejemplo: string | null }[] }[];
};

// ---------- Strategic report (research agent) ----------

/**
 * Where a claim comes from: a figure of the study, a web page (its number in «fuentes») or the agent's own deduction,
 * with how sure it is. «sinVerificar»: figures of a «dato» the automatic check didn't find in the data.
 */
export type PruebaInforme = { tipo: "dato" | "web" | "supuesto"; texto: string; fuente?: number; confianza?: "alta" | "media" | "baja"; sinVerificar?: string[] };

/** The automatic check of a report: figures checked against the data, those not found, and where claims come from. */
export type ControlInforme = {
  revisadas: number;
  sinVerificar: { cifra: string; donde: string }[];
  pruebas: { dato: number; web: number; supuesto: number };
  /** Claims of the evidence sections without a proof. */
  sinPrueba: number;
  /** Sources (their number) no specialist found or read. */
  fuentesNoVistas: number[];
};

/** One block of a report section. Texts may carry **bold**. */
export type BloqueInforme =
  | { tipo: "cifras"; items: { valor: string; etiqueta: string; prueba?: PruebaInforme; sinVerificar?: string[] }[] }
  | { tipo: "texto"; texto: string }
  | { tipo: "destacado"; etiqueta: string; texto: string }
  | { tipo: "cita"; texto: string; nota?: string }
  | { tipo: "lista"; items: { titulo: string; texto: string; prueba?: PruebaInforme }[] }
  | { tipo: "despiece"; piezas: { nombre: string; detalle: string; estado: "consumible" | "incluido" | "estructura" | "anadido" }[] }
  | { tipo: "colores"; items: { nombre: string; hex: string; nota: string; estado: "bien" | "regular" | "mal" }[]; texto?: string }
  | { tipo: "pasos"; items: { titulo: string; texto: string }[] }
  /** Keywords for PPC: whether to bid on each and why (amounts in the marketplace currency). */
  | {
      tipo: "palabras";
      moneda: MonedaH10;
      items: {
        texto: string;
        busquedas: number;
        puja: number | null;
        /** Titles of the first page that carry it. */
        densidad: number;
        /** Sales needed in 8 days to rank on page 1 (Helium 10's CPR). */
        cpr: number;
        veredicto: "atacar" | "probar" | "evitar";
        concordancia: "exacta" | "frase" | "amplia" | null;
        motivo: string;
        /** Its searches or CPR aren't in the study (automatic check). */
        sinVerificar?: boolean;
      }[];
    }
  | { tipo: "etiquetas"; titulo: string; tono: "bien" | "mal"; items: string[]; prueba?: PruebaInforme };

export type SeccionInforme = { id: string; etiqueta: string; titulo: string; bloques: BloqueInforme[] };

/** The research agent's report on a niche: what to make, how to sell it and what to ask the factory. */
export type InformeEstrategico = {
  generadoEn: string;
  /** True while it's a mock-up (no agent behind it yet). */
  simulado: boolean;
  antetitulo: string;
  titular: string;
  /** The title's last words, highlighted. */
  titularDestacado: string;
  resumen: string;
  veredicto: "lanzar" | "validar" | "descartar";
  secciones: SeccionInforme[];
  fuentes: { n: number; titulo: string; url: string }[];
  /** Minutes and dollars the agent took (estimated while simulated). */
  coste: { minutos: number; dolares: number };
  /** How the team worked on it (reports made by the team). */
  trabajo?: TrabajoEquipo;
  /** The automatic check of its figures and proofs (reports made by the team). */
  control?: ControlInforme;
};

/** One step of the research team: who did it, when and what. */
/** «consulta»: «quien» asks «para» something; «respuesta»: «quien» answers «para». */
export type PasoEquipo = { hora: string; texto: string; tipo: "inicio" | "estudio" | "web" | "informe" | "aviso" | "consulta" | "respuesta" | "revision"; quien?: string; para?: string };

/** The director's score of a specialist's analysis (1–10 per criterion), and whether it was sent back and redone. */
export type NotaAnalisis = { especialista: string; nota: number; criterios: { rigor: number; concrecion: number; accion: number; coherencia: number }; comentario: string; rehecho: boolean };
/** The independent reviewer's findings on the final report. */
export type RevisionInforme = { nota: number; problemas: { seccion: string; problema: string; gravedad: "alta" | "media" | "baja" }[] };

/** How the team worked on a report: every step, each specialist's analysis and what it cost. */
export type LanzamientoPropio = { asin: string; codigoPais: CodigoPais; desde: string };
/**
 * A card noted by hand in «Mejoras de producto», ticked once it's done. `tipo`: a market's failing («Fallas del mercado»,
 * the cards made before there were two blocks) or an improvement of your own.
 */
export type MejoraProducto = { id: string; texto: string; hecha: boolean; tipo?: "mercado" | "propia" };
/**
 * A keyword taken to «Lanzamiento», in the order of the launch strategy, with a note. Its key figures are kept as they
 * were when chosen (shown if the keyword is no longer in the study's data).
 */
export type PalabraLanzamiento = {
  pais: CodigoPais;
  texto: string;
  nota: string;
  busquedas: number;
  cpr: number | null;
  densidadTitulos: number | null;
  /** Where it goes in the listing (none yet: still to decide). */
  destino?: DestinoPalabra;
};
/** Where a launch keyword goes: opening the title, in the title, in the bullets, in the hidden search terms, or only in PPC. */
export type DestinoPalabra = "principal" | "titulo" | "bullets" | "backend" | "ppc";
export const DESTINOS_PALABRA: DestinoPalabra[] = ["principal", "titulo", "bullets", "backend", "ppc"];
/** One thing a competitor's kit includes, as its listing says it: «2 × Portería · 120×90 cm». */
/** One kit you might sell («2 porterías + conos…»), against whom and at what price, per country. */
export type CombinacionKit = {
  id: string;
  /** Its name, if you gave it one (else it's named after what it brings). */
  nombre: string;
  /** How many of the study's main element it brings (2 goals) and its extras, as you name them. */
  cantidad: number;
  extras: string[];
  /** Its own product cost and shipping per unit in euros (null: the ones of «Rentabilidad por país»). */
  coste: number | null;
  envio: number | null;
  /** Rivals chosen by hand, «ES|B0…» → in (true) or out (false); the rest go by the size of their kit. */
  rivales: Record<string, boolean>;
  /** Your own price typed for each country (its currency). */
  precios: Partial<Record<CodigoPais, number>>;
};
/** «Precio por mercado»: the kits you weigh up and the one you're looking at. */
export type PrecioMercado = { combinaciones: CombinacionKit[]; activa: string };
export type ElementoKit = { cantidad: number | null; nombre: string; detalle: string | null };
/** A best-selling competitor and what its kit includes (read from its Amazon listing by the AI). */
export type KitCompetidor = {
  asin: string;
  marca: string;
  titulo: string;
  imagen: string | null;
  /** Today's featured-offer price (null: no offer now) and the one in the Xray. */
  precio: number | null;
  precioXray: number | null;
  moneda: MonedaH10;
  ventasMes: number | null;
  facturacion: number;
  resenas: number;
  valoracion: number | null;
  elementos: ElementoKit[];
  /** When it isn't the study's kind of product (a rebounder among goals): what it is. */
  otroProducto: string | null;
};
/** «Kits competidores»: the best sellers of each country with what their kits include. */
export type KitsCompetidores = { generadoEn: string; porPais: Partial<Record<CodigoPais, KitCompetidor[]>> };

/** Your own listing for a country, written in «Lanzamiento»: title and the 5 bullets (the search terms are worked out). */
export type ListingPropio = { titulo: string; bullets: string[] };

/** A specialist's key decisions in figures (handed in with the analysis; the code compares them). */
export type DecisionesEspecialista = {
  paisPrincipal?: string;
  ordenPaises?: string[];
  precioEur?: number;
  ventasMesPrimerAno?: number;
  producto?: string;
  quejasPrincipales?: { queja: string; resenas: number }[];
  palabrasClave?: string[];
};

export type TrabajoEquipo = {
  modo: "ensayo" | "real";
  empezado: string;
  terminado: string;
  pasos: PasoEquipo[];
  analisis: { especialista: string; analisis: string; fuentes: { titulo: string; url: string }[]; sinRespaldo?: string[]; decisiones?: DecisionesEspecialista }[];
  /** Quality control: the director's scores and the reviewer's findings. */
  calidad?: { notas: NotaAnalisis[]; revisor: RevisionInforme | null };
  gasto: { modelo: string; entrada: number; salida: number; cacheEscrita: number; cacheLeida: number; busquedasWeb: number; dolares: number };
};
