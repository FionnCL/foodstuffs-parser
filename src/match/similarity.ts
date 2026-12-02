/**
 * Name similarity between two descriptor-token lists (see descriptorTokens).
 *
 * Containment matters more than plain Jaccard here: a distributor title ("BARISTA OAT") is usually a subset of
 * the retailer's ("Oat Drink Barista Edition"), and extra marketing words should not count against a match.
 * Two guards stop containment from over-merging:
 *  - category nouns alone ("crisp", "kombucha") never justify a match; some shared word must be specific;
 *  - a variant-defining modifier present on only one side ("decaf", "zero") caps the score into the review band.
 */

/**
 * F&B category and format nouns: they say what kind of thing a product is, not which one it is. Two products from
 * one brand sharing only these ("Black Pudding Slices" / "White Pudding Slices") are different products.
 * Stemmed forms (singular), because they are compared against descriptor tokens.
 */
export const GENERIC_TOKENS: ReadonlySet<string> = new Set([
  "bar", "beer", "biscuit", "bread", "butter", "cake", "cereal", "cheese", "chip", "cider", "coffee", "cookie",
  "cracker", "cream", "crisp", "dip", "drink", "granola", "jam", "juice", "kefir", "kombucha", "lemonade", "milk",
  "noodle", "oil", "pasta", "pie", "pizza", "pudding", "relish", "rice", "salad", "sauce", "sausage", "slice",
  "smoothie", "snack", "soda", "soup", "spread", "stout", "tea", "water", "wine", "wrap", "yogurt", "yoghurt",
]);

/**
 * In F&B these words almost always mean a different SKU, not a re-worded title of the same one: caffeine, sugar,
 * fat and alcohol variants, free-from ranges, milk types, still versus sparkling, chilled versus frozen, mini
 * formats. "Organic" is deliberately absent: distributors often drop it from titles of brands that are wholly
 * organic (Glenisk), so it is left to the review band rather than forcing every such pair there.
 */
export const DIFFERENTIATORS: ReadonlySet<string> = new Set([
  "alcohol", "alcoholic", "caffeine", "dairy", "decaf", "decaffeinated", "diet", "fat", "free", "frozen", "gluten",
  "lactose", "light", "lite", "low", "mini", "non", "reduced", "semi", "skim", "skimmed", "sparkling", "still",
  "sugar", "unsalted", "unsweetened", "vegan", "whole", "zero",
]);

/** Score cap applied when only one side has a differentiator: lands in the review band, never auto-merges. */
export const DIFFERENTIATOR_CAP = 0.6;

/** Equal, or one is a prefix of the other for words of 4+ letters ("passion" ~ "passionfruit"). */
export function tokensMatch(a: string, b: string): boolean {
  if (a === b) return true;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  return short.length >= 4 && long.startsWith(short);
}

function matchedIn(from: readonly string[], to: readonly string[]): string[] {
  return from.filter((t) => to.some((u) => tokensMatch(t, u)));
}

export function similarity(a: readonly string[], b: readonly string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const aMatched = matchedIn(a, b);
  const bMatched = matchedIn(b, a);
  if (![...aMatched, ...bMatched].some((t) => !GENERIC_TOKENS.has(t))) return 0;

  const overlap = Math.min(aMatched.length, bMatched.length);
  const containment = overlap / Math.min(a.length, b.length);
  const dice = (2 * overlap) / (a.length + b.length);
  const score = (containment + dice) / 2;

  const unmatched = [...a.filter((t) => !aMatched.includes(t)), ...b.filter((t) => !bMatched.includes(t))];
  return unmatched.some((t) => DIFFERENTIATORS.has(t)) ? Math.min(score, DIFFERENTIATOR_CAP) : score;
}
