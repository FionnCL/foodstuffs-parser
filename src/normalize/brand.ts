import { z } from "zod";
import { foldKey } from "../text.ts";

export const KnownBrandSchema = z.object({
  brandId: z.string().min(1),
  name: z.string().min(1),
  aliases: z.array(z.string()).default([]),
});
export type KnownBrand = z.infer<typeof KnownBrandSchema>;

export type BrandMatch =
  | { status: "known"; brandId: string; name: string; blockKey: string }
  | { status: "unknown"; name: string | null; blockKey: string };

const LEGAL_SUFFIXES = new Set(["ltd", "limited", "co", "company", "inc", "plc", "llc", "ab", "gmbh"]);

/** foldKey plus trailing legal suffixes removed: "Wild Bay Booch Co." -> "wild bay booch". */
export function brandKey(raw: string): string {
  const tokens = foldKey(raw).split(" ");
  while (tokens.length > 1 && LEGAL_SUFFIXES.has(tokens.at(-1) as string)) tokens.pop();
  return tokens.join(" ");
}

export const UNBRANDED_KEY = "unknown:";

/**
 * Exact lookup over normalised names and aliases. Deliberately no fuzzy matching: a false brand match
 * silently merges two companies' products, whereas a miss is surfaced as an unknown brand for a human or an
 * LLM suggestion step to resolve (and then becomes a new alias).
 */
export class BrandIndex {
  private readonly byKey = new Map<string, KnownBrand>();
  private readonly tokensById = new Map<string, Set<string>>();
  private readonly titlePrefixes: [string, KnownBrand][];

  constructor(brands: readonly KnownBrand[]) {
    for (const brand of brands) {
      const tokens = new Set<string>();
      for (const label of [brand.name, ...brand.aliases]) {
        const key = brandKey(label);
        if (key === "") continue;
        const existing = this.byKey.get(key);
        if (existing && existing.brandId !== brand.brandId) {
          throw new Error(`Brand key "${key}" is claimed by both ${existing.brandId} and ${brand.brandId}`);
        }
        this.byKey.set(key, brand);
        for (const token of key.split(" ")) tokens.add(token);
      }
      this.tokensById.set(brand.brandId, tokens);
    }
    this.titlePrefixes = [...this.byKey].sort(([a], [b]) => b.length - a.length || a.localeCompare(b));
  }

  /** Resolves a listing's brand field; falls back to a brand name at the start of the title. */
  resolve(rawBrand: string | null, title: string): BrandMatch {
    if (rawBrand !== null) {
      const key = brandKey(rawBrand);
      // Lookup by brandKey only: the index holds suffix-stripped keys, so "Oatly AB" and "Oatly" meet at "oatly".
      const known = this.byKey.get(key);
      if (known) return { status: "known", brandId: known.brandId, name: known.name, blockKey: `known:${known.brandId}` };
      return { status: "unknown", name: rawBrand, blockKey: `unknown:${key}` };
    }
    const titleKey = foldKey(title);
    const hit = this.titlePrefixes.find(([key]) => titleKey === key || titleKey.startsWith(`${key} `));
    if (hit) return { status: "known", brandId: hit[1].brandId, name: hit[1].name, blockKey: `known:${hit[1].brandId}` };
    return { status: "unknown", name: null, blockKey: UNBRANDED_KEY };
  }

  /** Tokens that name the brand, to be ignored when comparing product names. */
  brandTokens(match: BrandMatch, rawBrand: string | null): Set<string> {
    const tokens = new Set(rawBrand === null ? [] : foldKey(rawBrand).split(" "));
    if (match.status === "known") for (const t of this.tokensById.get(match.brandId) as Set<string>) tokens.add(t);
    return tokens;
  }
}
