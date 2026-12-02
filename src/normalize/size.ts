/**
 * Deterministic pack-size parsing for food and drink. Sizes are a small, closed grammar ("330ml", "6 x 1L", "80s",
 * "4 Pack", "12 capsules"), so regexes beat an LLM here: they are free, instant, testable and never hallucinate a unit.
 *
 * Three dimensions cover F&B: volume (drinks, sauces), mass (most food) and a count of items inside one sellable
 * unit (tea bags, capsules, eggs, slices). Containers ("6 cans") are a multipack count, not items.
 */

export type Dimension = "ml" | "g" | "items";

export interface Pack {
  /** Number of sellable units bundled together (4 for "4 x 330ml"). */
  count: number;
  /** Size of one unit, per dimension. A listing can carry more than one ("250g", "80 bags"). */
  measures: Partial<Record<Dimension, number>>;
}

const UNIT_FACTORS: Record<string, [Dimension, number]> = {
  ml: ["ml", 1],
  cl: ["ml", 10],
  l: ["ml", 1000],
  ltr: ["ml", 1000],
  ltrs: ["ml", 1000],
  litre: ["ml", 1000],
  litres: ["ml", 1000],
  liter: ["ml", 1000],
  liters: ["ml", 1000],
  g: ["g", 1],
  gram: ["g", 1],
  grams: ["g", 1],
  kg: ["g", 1000],
  // Imperial sizes on UK and US imports. "oz" is weight; fluid ounces are always written "fl oz" (UK, 28.41ml).
  oz: ["g", 28.3495],
  lb: ["g", 453.592],
  lbs: ["g", 453.592],
  floz: ["ml", 28.4131],
};

const LEAD = String.raw`(?<![a-z0-9.,])`;
const TRAIL = String.raw`(?![a-z0-9])`;
const NUM = String.raw`(\d+(?:[.,]\d+)?)`;
const UNIT = String.raw`(ml|cl|ltrs?|litres?|liters?|l|kg|g|grams?|fl\.?\s*oz|oz|lbs?)`;
/** What is counted inside one unit: "80 tea bags", "10 capsules", "6 eggs", "8 slices". */
const CONTENTS = String.raw`tea\s*bags?|teabags?|bags?|pcs|pieces|capsules?|pods?|sachets?|eggs?|slices?|portions?|servings?|rolls?|bars?`;
/** What a multipack is made of: "6 cans" is six sellable units. */
const CONTAINERS = String.raw`pack|pk|multipack|cans?|bottles?|cartons?|tins?|jars?|pouches|pouch|pots?|tubs?`;

const MULTI = new RegExp(String.raw`${LEAD}(\d+)\s*[x×]\s*${NUM}\s*${UNIT}${TRAIL}`, "gi");
// The same thing written the other way round: "330ml x 4".
const MULTI_REVERSED = new RegExp(String.raw`${LEAD}${NUM}\s*${UNIT}\s*[x×]\s*(\d+)${TRAIL}`, "gi");
const MEASURE = new RegExp(String.raw`${LEAD}${NUM}\s*${UNIT}${TRAIL}`, "gi");
const ITEMS = new RegExp(String.raw`${LEAD}(\d+)(?:s|\s*(?:${CONTENTS}))${TRAIL}`, "gi");
const MULTIPACK = new RegExp(String.raw`${LEAD}(\d+)\s*-?\s*(?:${CONTAINERS})${TRAIL}`, "gi");
const NUMBER_WORDS: Record<string, number> = {
  two: 2, three: 3, four: 4, five: 5, six: 6, eight: 8, ten: 10, twelve: 12, sixteen: 16, eighteen: 18, twenty: 20,
  "twenty-four": 24,
};
// "Pack of 4", "Case of six", "Box of 12".
const PACK_OF = new RegExp(
  String.raw`\b(?:pack|case|box|tray|multipack)\s+of\s+(\d+|${Object.keys(NUMBER_WORDS).sort((a, b) => b.length - a.length).join("|")})${TRAIL}`,
  "gi",
);
// Bare pack and container words ("Cola Can", "Water Bottle") are packaging, not product. "pot" and "tub" are kept:
// they appear in product names ("Pot Noodle").
const PACK_WORDS = /\b(?:case|multipack|pack|pk|cans?|bottles?|cartons?|tins?|jars?|pouch(?:es)?)\b/gi;

const round = (n: number): number => Math.round(n * 1000) / 1000;

function toMeasure(amount: string, unit: string): [Dimension, number] | null {
  const [dimension, factor] = UNIT_FACTORS[unit.toLowerCase().replace(/[\s.]/g, "")] as [Dimension, number];
  const value = round(Number(amount.replace(",", ".")) * factor);
  return value > 0 ? [dimension, value] : null;
}

/** Extracts pack facts from free text (a size field or a title). Returns null if it finds none. */
export function parsePack(text: string | null): Pack | null {
  if (text === null) return null;
  const measures: Pack["measures"] = {};
  let count = 1;
  let found = false;

  const setMeasure = (amount: string, unit: string): void => {
    const measure = toMeasure(amount, unit);
    if (measure && measures[measure[0]] === undefined) {
      measures[measure[0]] = measure[1];
      found = true;
    }
  };

  const setCount = (n: number): void => {
    if (n > 0) {
      found = true;
      if (count === 1) count = n;
    }
  };

  for (const [, n, amount, unit] of text.matchAll(MULTI)) {
    setCount(Number(n));
    setMeasure(amount as string, unit as string);
  }
  for (const [, amount, unit, n] of text.matchAll(MULTI_REVERSED)) {
    setCount(Number(n));
    setMeasure(amount as string, unit as string);
  }
  const rest = text.replace(MULTI, " ").replace(MULTI_REVERSED, " ");
  for (const [, amount, unit] of rest.matchAll(MEASURE)) setMeasure(amount as string, unit as string);
  for (const [, n] of rest.matchAll(ITEMS)) {
    if (Number(n) > 0 && measures.items === undefined) {
      measures.items = Number(n);
      found = true;
    }
  }
  for (const [, n] of rest.matchAll(MULTIPACK)) setCount(Number(n));
  for (const [, n] of rest.matchAll(PACK_OF)) {
    const word = (n as string).toLowerCase();
    setCount(NUMBER_WORDS[word] ?? Number(word));
  }
  return found ? { count, measures } : null;
}

/** Removes size and pack wording so it does not pollute name comparison: "Kombucha 4 Pack 330ml" -> "Kombucha". */
export function stripPackText(text: string): string {
  return text
    .replace(MULTI, " ")
    .replace(MULTI_REVERSED, " ")
    .replace(PACK_OF, " ")
    .replace(MEASURE, " ")
    .replace(ITEMS, " ")
    .replace(MULTIPACK, " ")
    .replace(PACK_WORDS, " ");
}

/**
 * Combines the size field (authoritative) with facts found in the title (fills gaps).
 * A title saying "4 Pack" upgrades a size field of "330ml" to 4 x 330ml.
 */
export function mergePacks(primary: Pack | null, secondary: Pack | null): Pack | null {
  if (primary === null) return secondary;
  if (secondary === null) return primary;
  return {
    count: primary.count > 1 ? primary.count : secondary.count,
    measures: { ...secondary.measures, ...primary.measures },
  };
}

const DIMENSIONS: Dimension[] = ["ml", "g", "items"];

/**
 * Same pack if the unit count matches and every dimension both sides know about agrees.
 * Dimensions only one side knows are ignored: "250g" and "80 bags" can both describe the same box of tea.
 */
export function packsEquivalent(a: Pack, b: Pack): boolean {
  if (a.count !== b.count) return false;
  return DIMENSIONS.every((d) => {
    const x = a.measures[d];
    const y = b.measures[d];
    return x === undefined || y === undefined || Math.abs(x - y) <= 0.005 * Math.max(x, y);
  });
}

/** The first known measure, used to order otherwise-equal packs (smaller first). */
export function primaryMeasure(pack: Pack): number {
  return DIMENSIONS.map((d) => pack.measures[d]).find((m) => m !== undefined) ?? 0;
}

export function formatPack(pack: Pack): string {
  const parts: string[] = [];
  const { ml, g, items } = pack.measures;
  if (ml !== undefined) parts.push(ml >= 1000 ? `${round(ml / 1000)}L` : `${ml}ml`);
  if (g !== undefined) parts.push(g >= 1000 ? `${round(g / 1000)}kg` : `${g}g`);
  if (items !== undefined) parts.push(`${items} pcs`);
  if (parts.length === 0) return `${pack.count} pack`;
  const unit = parts.join(" / ");
  return pack.count > 1 ? `${pack.count} x ${unit}` : unit;
}
