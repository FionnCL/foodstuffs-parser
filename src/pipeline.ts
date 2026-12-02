import type { MatchAdjudicator } from "./llm/adjudicator.ts";
import { clusterCandidates, type ReviewItem } from "./match/cluster.ts";
import { assignVariants, type VariantKind, type VariantRole } from "./match/variants.ts";
import { BrandIndex, type BrandMatch } from "./normalize/brand.ts";
import { formatPack, mergePacks, parsePack, type Pack } from "./normalize/size.ts";
import { descriptorTokens } from "./normalize/title.ts";
import { compareStrings, displayTitle, foldKey, slugify } from "./text.ts";
import type { ExtractionMethod, Listing, Price, Warning } from "./types.ts";

export interface OutputListing {
  source: string;
  id: string;
  title: string;
  url: string | null;
  pack: string | null;
  category: string | null;
  price: Price | null;
  extractedVia: ExtractionMethod;
  role: "base" | "variant";
  variantKind?: VariantKind;
}

export type OutputBrand =
  | { status: "known"; brandId: string; name: string }
  | { status: "unknown"; name: string | null };

export interface CanonicalProduct {
  productId: string;
  name: string;
  brand: OutputBrand;
  /** Every source category label seen for this product, unmapped. */
  categories: string[];
  sources: string[];
  listings: OutputListing[];
}

export interface UnknownBrand {
  name: string | null;
  productIds: string[];
}

/** Per-source health, so a source that quietly stops yielding (or falls back to weaker extraction) is visible. */
export interface SourceStats {
  listings: number;
  warnings: number;
  extractedVia: Partial<Record<ExtractionMethod, number>>;
}

export interface MatchResult {
  summary: { listings: number; products: number; variantListings: number; unknownBrands: number; reviewItems: number };
  sources: Record<string, SourceStats>;
  products: CanonicalProduct[];
  unknownBrands: UnknownBrand[];
  review: ReviewItem[];
  warnings: Warning[];
}

export function sourceStats(listings: Iterable<Listing>, warnings: readonly Warning[]): Record<string, SourceStats> {
  const stats = new Map<string, SourceStats>();
  const get = (source: string): SourceStats => {
    const existing = stats.get(source);
    if (existing) return existing;
    const created: SourceStats = { listings: 0, warnings: 0, extractedVia: {} };
    stats.set(source, created);
    return created;
  };
  for (const l of listings) {
    const s = get(l.source);
    s.listings++;
    s.extractedVia[l.extractedVia] = (s.extractedVia[l.extractedVia] ?? 0) + 1;
  }
  for (const w of warnings) get(w.source).warnings++;
  return Object.fromEntries([...stats].sort(([a], [b]) => compareStrings(a, b)));
}

interface Prepared {
  key: string;
  listing: Listing;
  brand: BrandMatch;
  tokens: string[];
  pack: Pack | null;
}

/**
 * How good a listing's title is as the product's display name, best first. Decided from the data, not from
 * knowing which sources are brands or distributors: shouting all-caps titles are usually abbreviated trade
 * shorthand, and a title that names the brand reads better in a digest than one that does not.
 */
export function nameRank(title: string, brandName: string | null): number[] {
  const shouting = title === title.toUpperCase() ? 1 : 0;
  const namesBrand = brandName !== null && ` ${foldKey(title)} `.includes(` ${foldKey(brandName)} `) ? 0 : 1;
  return [shouting, namesBrand, -title.length];
}

function compareRanks(a: readonly number[], b: readonly number[]): number {
  const i = a.findIndex((v, idx) => v !== b[idx]);
  return i === -1 ? 0 : (a[i] as number) - (b[i] as number);
}

export const listingKey = (l: Listing): string => `${l.source}:${l.id}`;

function prepare(listing: Listing, brands: BrandIndex): Prepared {
  const brand = brands.resolve(listing.brand, listing.title);
  return {
    key: listingKey(listing),
    listing,
    brand,
    tokens: descriptorTokens(listing.title, brands.brandTokens(brand, listing.brand)),
    pack: mergePacks(parsePack(listing.size), parsePack(listing.title)),
  };
}

function toOutputBrand(brand: BrandMatch): OutputBrand {
  return brand.status === "known"
    ? { status: "known", brandId: brand.brandId, name: brand.name }
    : { status: "unknown", name: brand.name };
}

function buildProduct(members: Prepared[], usedIds: Set<string>): { product: CanonicalProduct; brand: BrandMatch } {
  const roles = assignVariants(members);
  const [representative] = members
    .filter((m) => (roles.get(m.key) as VariantRole).role === "base")
    .sort(
      (x, y) =>
        compareRanks(nameRank(x.listing.title, x.brand.name), nameRank(y.listing.title, y.brand.name)) ||
        compareStrings(x.key, y.key),
    ) as [Prepared];

  const brandSlug = slugify(representative.brand.name ?? "unbranded");
  const baseId = `${brandSlug}--${representative.tokens.join("-") || "unnamed"}`;
  let productId = baseId;
  for (let n = 2; usedIds.has(productId); n++) productId = `${baseId}-${n}`;
  usedIds.add(productId);

  const product: CanonicalProduct = {
    productId,
    name: displayTitle(representative.listing.title),
    brand: toOutputBrand(representative.brand),
    categories: [...new Set(members.flatMap((m) => (m.listing.category === null ? [] : [m.listing.category])))].sort(
      compareStrings,
    ),
    sources: [...new Set(members.map((m) => m.listing.source))].sort(),
    listings: members.map(({ key, listing, pack }) => ({
      source: listing.source,
      id: listing.id,
      title: listing.title,
      url: listing.url,
      pack: pack === null ? null : formatPack(pack),
      category: listing.category,
      price: listing.price,
      extractedVia: listing.extractedVia,
      ...(roles.get(key) as VariantRole),
    })),
  };
  return { product, brand: representative.brand };
}

/**
 * Listings in, canonical products out: resolve brands, block by brand, cluster by name, then split each
 * cluster into a base product and its pack variants. Deterministic for a given input set, whatever its order.
 */
export async function matchListings(
  listings: readonly Listing[],
  brands: BrandIndex,
  adjudicator: MatchAdjudicator,
  warnings: readonly Warning[] = [],
): Promise<MatchResult> {
  const allWarnings = [...warnings];
  const byKey = new Map<string, Prepared>();
  for (const listing of listings) {
    const key = listingKey(listing);
    if (byKey.has(key)) {
      allWarnings.push({ source: listing.source, ref: listing.id, message: "duplicate listing id; kept the first" });
      continue;
    }
    byKey.set(key, prepare(listing, brands));
  }

  const { clusters, review } = await clusterCandidates(
    [...byKey.values()].map((p) => ({
      key: p.key,
      blockKey: p.brand.blockKey,
      tokens: p.tokens,
      input: {
        source: p.listing.source,
        title: p.listing.title,
        brand: p.brand.name,
        pack: p.pack === null ? null : formatPack(p.pack),
      },
    })),
    adjudicator,
  );

  const usedIds = new Set<string>();
  const built = clusters
    .map((keys) => buildProduct(keys.map((k) => byKey.get(k) as Prepared), usedIds))
    .sort((a, b) => compareStrings(a.product.productId, b.product.productId));
  const products = built.map((b) => b.product);

  // Grouped by block key, so "Clonakilty Food Co" and "Clonakilty Food Co." are one unknown brand.
  const unknown = new Map<string, UnknownBrand>();
  for (const { product, brand } of built) {
    if (brand.status !== "unknown") continue;
    const entry = unknown.get(brand.blockKey) ?? { name: brand.name, productIds: [] };
    entry.productIds.push(product.productId);
    unknown.set(brand.blockKey, entry);
  }

  return {
    summary: {
      listings: byKey.size,
      products: products.length,
      variantListings: products.flatMap((p) => p.listings).filter((l) => l.role === "variant").length,
      unknownBrands: unknown.size,
      reviewItems: review.length,
    },
    sources: sourceStats([...byKey.values()].map((p) => p.listing), allWarnings),
    products,
    unknownBrands: [...unknown.values()],
    review,
    warnings: allWarnings,
  };
}
