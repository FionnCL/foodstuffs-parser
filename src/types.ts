/** How a listing's fields were obtained. Lets us watch per-source extraction quality and prefer stronger evidence. */
export type ExtractionMethod = "json-ld" | "microdata" | "dom-heuristic" | "feed" | "llm";

export interface Price {
  amount: number;
  currency: string;
  /** Shelf prices are per unit; trade feeds with a case quantity price the whole case. Never compare across bases. */
  basis: "unit" | "case";
  caseQty?: number;
}

/** One product listing as extracted from a source, before any normalisation. All strings are untrusted. */
export interface Listing {
  source: string;
  id: string;
  title: string;
  brand: string | null;
  size: string | null;
  /** The source's own category label ("Dairy Alt", "Soft Drinks"), unmapped. Mapping to Talio's taxonomy is an LLM step. */
  category: string | null;
  price: Price | null;
  url: string | null;
  extractedVia: ExtractionMethod;
}

/** The format-specific part of a listing; the source loader adds `source`. */
export type ExtractedListing = Omit<Listing, "source">;

export interface Warning {
  source: string;
  ref: string;
  message: string;
}

export interface SourceResult {
  listings: Listing[];
  warnings: Warning[];
}

export type Parsed<T> = { ok: true; value: T } | { ok: false; message: string };
