import { parse as parseCsv } from "csv-parse/sync";
import { z } from "zod";
import { cleanText, parsePrice } from "../text.ts";
import type { ExtractedListing, Parsed } from "../types.ts";

/**
 * Generic product-feed parsing. Feeds differ in field names, not in meaning, so fields are found through synonym
 * lists rather than per-source mappings. A new feed whose names are not covered gets one more synonym (or, in
 * production, a per-source override row), not a new parser.
 */
export const FIELD_SYNONYMS = {
  id: ["id", "sku", "product_id", "item_id", "item_code", "code", "gtin", "ean", "upc"],
  title: ["title", "name", "product_name", "product_title", "item_name", "description_short"],
  brand: ["brand", "brand_name", "manufacturer", "supplier", "producer"],
  size: ["size", "pack_size", "unit", "unit_size", "net_quantity", "net_content", "weight", "volume"],
  price: ["price", "unit_price", "trade_price", "price_eur", "trade_price_eur", "price_gbp", "cost"],
  currency: ["currency", "price_currency", "currency_code"],
  caseQty: ["case_qty", "case_size", "units_per_case", "pack_qty", "inner_qty"],
  category: ["category", "cat", "category_name", "product_category", "product_type", "department"],
} as const;

const ARRAY_KEYS = ["products", "items", "data", "records", "entries", "results"];

/** Records from a JSON feed: a top-level array, or the first array under a conventional (or any) key. */
export function parseFeedDocument(text: string): Parsed<unknown[]> {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (error) {
    return { ok: false, message: `feed is not valid JSON: ${(error as Error).message}` };
  }
  if (Array.isArray(data)) return { ok: true, value: data };
  if (typeof data === "object" && data !== null) {
    const obj = data as Record<string, unknown>;
    const key = [...ARRAY_KEYS, ...Object.keys(obj)].find((k) => Array.isArray(obj[k]));
    if (key !== undefined) return { ok: true, value: obj[key] as unknown[] };
  }
  return { ok: false, message: "feed contains no array of records" };
}

/** Records from a CSV feed with a header row. Quoted fields, embedded newlines and a BOM are handled by csv-parse. */
export function parseCsvDocument(text: string): Parsed<unknown[]> {
  try {
    const records: unknown[] = parseCsv(text, { columns: true, bom: true, skip_empty_lines: true, trim: true });
    return { ok: true, value: records };
  } catch (error) {
    return { ok: false, message: `feed is not valid CSV: ${(error as Error).message}` };
  }
}

const normaliseKey = (key: string): string => key.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");

const Scalar = z.union([z.string(), z.number()]);

function pick(record: Map<string, unknown>, field: keyof typeof FIELD_SYNONYMS): [string, string] | null {
  for (const synonym of FIELD_SYNONYMS[field]) {
    const parsed = Scalar.safeParse(record.get(synonym));
    const text = parsed.success ? cleanText(String(parsed.data)) : null;
    if (text !== null) return [synonym, text];
  }
  return null;
}

function currencyFromKey(key: string): string | null {
  const match = /_(eur|gbp|usd)$/.exec(key);
  return match ? (match[1] as string).toUpperCase() : null;
}

/**
 * One feed record. A case quantity means the price is for the whole trade case, and the size describes the
 * single sellable unit: a case is a trade fact about the same product, not a multipack variant.
 */
export function parseFeedRecord(raw: unknown, fallbackId: string): Parsed<ExtractedListing> {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return { ok: false, message: "record is not an object" };
  const record = new Map(Object.entries(raw).map(([k, v]) => [normaliseKey(k), v]));
  const title = pick(record, "title");
  if (title === null) return { ok: false, message: "record has no recognisable title field" };

  const price = pick(record, "price");
  const amount = price === null ? null : parsePrice(price[1]);
  const caseQty = Number(pick(record, "caseQty")?.[1]);
  const listing: ExtractedListing = {
    id: pick(record, "id")?.[1] ?? fallbackId,
    title: title[1],
    brand: pick(record, "brand")?.[1] ?? null,
    size: pick(record, "size")?.[1] ?? null,
    category: pick(record, "category")?.[1] ?? null,
    price: null,
    url: null,
    extractedVia: "feed",
  };
  if (amount !== null) {
    const currency = pick(record, "currency")?.[1].toUpperCase() ?? currencyFromKey((price as [string, string])[0]) ?? "EUR";
    const isCase = Number.isInteger(caseQty) && caseQty > 0;
    listing.price = isCase ? { amount, currency, basis: "case", caseQty } : { amount, currency, basis: "unit" };
  }
  return { ok: true, value: listing };
}
