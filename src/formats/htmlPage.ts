import * as cheerio from "cheerio";
import { z } from "zod";
import { parsePack } from "../normalize/size.ts";
import { cleanText, parsePrice } from "../text.ts";
import type { ExtractedListing, ExtractionMethod, Parsed } from "../types.ts";

type Root = cheerio.CheerioAPI;
type Scope = cheerio.Cheerio<never>;

export interface PageContext {
  /** Used as the listing id when the page carries no SKU. */
  fallbackId: string;
  url: string | null;
}

interface Fields {
  id: string | null;
  title: string | null;
  brand: string | null;
  size: string | null;
  category: string | null;
  price: number | null;
  currency: string | null;
}

const EMPTY: Fields = { id: null, title: null, brand: null, size: null, category: null, price: null, currency: null };

// ---------------------------------------------------------------------------------------------------------------
// 1. JSON-LD (schema.org Product). Most retailers emit it for SEO, and SPAs often have nothing else.

const OfferSchema = z.object({ price: z.unknown(), priceCurrency: z.unknown() }).partial();

const JsonLdProductSchema = z.object({
  sku: z.unknown(),
  name: z.unknown(),
  brand: z.unknown(),
  size: z.unknown(),
  weight: z.unknown(),
  category: z.unknown(),
  offers: z.union([OfferSchema, z.array(OfferSchema)]),
}).partial();

function isProductNode(node: unknown): node is Record<string, unknown> {
  if (typeof node !== "object" || node === null) return false;
  const type = (node as Record<string, unknown>)["@type"];
  return type === "Product" || (Array.isArray(type) && type.includes("Product"));
}

/** Every JSON-LD node on the page: handles several script blocks, top-level arrays and @graph. */
function jsonLdNodes($: Root): unknown[] {
  const nodes: unknown[] = [];
  $('script[type="application/ld+json"]').each((_, el) => {
    let data: unknown;
    try {
      data = JSON.parse($(el).text());
    } catch {
      return;
    }
    for (const node of Array.isArray(data) ? data : [data]) {
      const graph = (node as { "@graph"?: unknown } | null)?.["@graph"];
      nodes.push(...(Array.isArray(graph) ? graph : [node]));
    }
  });
  return nodes;
}

/** schema.org allows brand as a string or a Brand/Organization object, and sizes as text or QuantitativeValue. */
function nameOf(value: unknown): string | null {
  if (typeof value === "object" && value !== null) {
    const obj = value as Record<string, unknown>;
    return cleanText(obj["name"]) ?? cleanText([obj["value"], obj["unitText"]].filter((v) => v != null).join(" "));
  }
  return typeof value === "number" ? String(value) : cleanText(value);
}

function fromJsonLd($: Root): Fields {
  const parsed = JsonLdProductSchema.safeParse(jsonLdNodes($).find(isProductNode));
  if (!parsed.success) return EMPTY;
  const product = parsed.data;
  const offer = Array.isArray(product.offers) ? product.offers[0] : product.offers;
  return {
    id: nameOf(product.sku),
    title: cleanText(product.name),
    brand: nameOf(product.brand),
    size: nameOf(product.size) ?? nameOf(product.weight),
    category: nameOf(product.category),
    price: parsePrice(offer?.price),
    currency: cleanText(offer?.priceCurrency),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// 2. Microdata (itemprop attributes inside a schema.org/Product itemscope).

function propValue(scope: Scope, prop: string): string | null {
  const el = scope.find(`[itemprop="${prop}"]`).first();
  if (el.length === 0) return null;
  const nested = el.find('[itemprop="name"]').first();
  return cleanText(el.attr("content")) ?? cleanText((nested.length > 0 ? nested : el).text());
}

function fromMicrodata($: Root): Fields {
  const scope = $('[itemscope][itemtype*="schema.org/Product"]').first() as Scope;
  if (scope.length === 0) return EMPTY;
  return {
    id: propValue(scope, "sku"),
    title: propValue(scope, "name"),
    brand: propValue(scope, "brand"),
    size: propValue(scope, "size") ?? propValue(scope, "weight"),
    category: propValue(scope, "category"),
    price: parsePrice(propValue(scope, "price")),
    currency: propValue(scope, "priceCurrency"),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// 3. DOM heuristics: no per-site selectors, just conventions most product pages share. Each candidate is
//    checked (a "price" element must contain a price, a "size" element a parseable size), so a heuristic that
//    lands on the wrong element yields nothing rather than garbage.

const SKU_ATTRS = ["data-sku", "data-product-id", "data-product-sku"];

/**
 * Price elements that are not the current shelf price: the old price, RRP, savings, and price-per-kg/litre.
 * Matched against class names; struck-through prices (<del>, <s>) are skipped as well.
 */
const NOT_SHELF_PRICE_CLASS = /(?:^|[\s_-])(?:was|old|rrp|before|strike|crossed|save|saving|discount|unit|per)(?:$|[\s_-])/i;
const PER_MEASURE_TEXT = /\/\s*(?:\d+\s*)?(?:kg|g|l|ml|litre|liter)\b|\bper\s+(?:\d+\s*)?(?:kg|g|l|ml|litre|liter|100)/i;

function shelfPriceText(scope: Scope): string | null {
  for (const el of scope.find('[class*="price"]').toArray()) {
    const node = scope.find(el);
    if (NOT_SHELF_PRICE_CLASS.test(node.attr("class") as string)) continue;
    if (node.closest("del, s, strike").length > 0) continue;
    const text = cleanText(node.text());
    if (text !== null && !PER_MEASURE_TEXT.test(text) && parsePrice(text) !== null) return text;
  }
  return null;
}

function firstText(scope: Scope, selector: string, accept: (text: string) => boolean = () => true): string | null {
  for (const el of scope.find(selector).toArray()) {
    const text = cleanText(scope.find(el).text());
    if (text !== null && accept(text)) return text;
  }
  return null;
}

const CURRENCY_SYMBOLS: Record<string, string> = { "€": "EUR", "£": "GBP", $: "USD" };

export function currencyFromSymbol(text: string): string | null {
  const symbol = Object.keys(CURRENCY_SYMBOLS).find((s) => text.includes(s));
  return symbol === undefined ? null : (CURRENCY_SYMBOLS[symbol] as string);
}

/** "Oatly Oat Drink | FreshCart" -> "Oatly Oat Drink": drop a trailing " | Site" or " - Site" from <title>. */
export function stripSiteSuffix(title: string): string {
  return title.replace(/\s+[|–—-]\s+[^|–—-]+$/, "");
}

function fromDom($: Root): Fields {
  const skuSelector = SKU_ATTRS.map((a) => `[${a}]`).join(", ");
  const withSku = $(skuSelector).first();
  const scope = (withSku.length > 0 ? withSku : $("body")) as Scope;
  const price = shelfPriceText(scope);
  return {
    id: SKU_ATTRS.map((a) => cleanText(withSku.attr(a))).find((v) => v != null) ?? null,
    title:
      firstText(scope, "h1") ??
      firstText(scope, '[class*="title"]') ??
      cleanText($('meta[property="og:title"]').attr("content")) ??
      cleanText(stripSiteSuffix($("title").first().text())),
    brand: firstText(scope, '[class*="brand"]') ?? cleanText($('meta[property="product:brand"]').attr("content")),
    size: firstText(scope, '[class*="size"], [class*="weight"], [class*="volume"]', (t) => parsePack(t) !== null),
    // Breadcrumbs are too site-specific ("Home > Groceries") to be worth guessing at; structured data or the LLM fills this.
    category: null,
    price: price === null ? null : parsePrice(price),
    currency: price === null ? null : currencyFromSymbol(price),
  };
}

// ---------------------------------------------------------------------------------------------------------------

const STRATEGIES: [ExtractionMethod, ($: Root) => Fields][] = [
  ["json-ld", fromJsonLd],
  ["microdata", fromMicrodata],
  ["dom-heuristic", fromDom],
];

/**
 * Extracts a product listing from any product page. Strategies run from most to least trustworthy; the first one
 * that finds a title owns the listing, and weaker strategies only fill fields it left empty.
 */
export function extractFromHtml(html: string, ctx: PageContext): Parsed<ExtractedListing> {
  const $ = cheerio.load(html);
  let method: ExtractionMethod | null = null;
  const fields: Fields = { ...EMPTY };
  for (const [name, strategy] of STRATEGIES) {
    const found = strategy($);
    if (method === null && found.title !== null) method = name;
    for (const key of Object.keys(fields) as (keyof Fields)[]) {
      (fields as Record<keyof Fields, unknown>)[key] ??= found[key];
    }
  }
  if (method === null) return { ok: false, message: "no product title found on page" };
  return {
    ok: true,
    value: {
      id: fields.id ?? ctx.fallbackId,
      title: fields.title as string,
      brand: fields.brand,
      size: fields.size,
      category: fields.category,
      price: fields.price === null ? null : { amount: fields.price, currency: fields.currency ?? "EUR", basis: "unit" },
      url: ctx.url,
      extractedVia: method,
    },
  };
}

/**
 * The human-visible text of a page, for the LLM fallback: scripts, styles, comments, hidden elements and
 * templates are removed, which drops the cheapest prompt-injection channels before a model ever sees the page.
 */
export function visibleText(html: string): string {
  const $ = cheerio.load(html);
  $("script, style, noscript, template, [hidden], [aria-hidden='true'], [style*='display:none']").remove();
  return cleanText($("body").text(), 8000) ?? "";
}
