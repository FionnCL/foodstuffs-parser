import { foldKey } from "../text.ts";
import { stripPackText } from "./size.ts";

const STOPWORDS = new Set(["and", "with", "the", "of", "a", "in", "for", "x"]);

/**
 * F&B trade-feed abbreviations seen in distributor titles ("GLENISK GREEK STYLE NAT", "CHKN & MUSH PIE").
 * Small and explicit; extend as new feeds are onboarded. Words of 4+ letters also match by prefix
 * ("passion" ~ "passionfruit"), so only short or vowel-dropped forms need an entry here.
 */
export const ABBREVIATIONS: Readonly<Record<string, string>> = {
  orig: "original",
  nat: "natural",
  choc: "chocolate",
  org: "organic",
  straw: "strawberry",
  strawb: "strawberry",
  rasp: "raspberry",
  van: "vanilla",
  chkn: "chicken",
  chs: "cheese",
  crm: "cream",
  yog: "yogurt",
  bisc: "biscuit",
  mush: "mushroom",
  tom: "tomato",
  veg: "vegetable",
  wht: "white",
  blk: "black",
  brn: "brown",
  ww: "wholewheat",
  sprk: "sparkling",
  spk: "sparkling",
  flav: "flavour",
  dbl: "double",
};

/** Naive plural folding ("crisps" -> "crisp") that leaves "glass", "hibiscus" and "citrus"-style words alone. */
export function stem(token: string): string {
  return token.length > 3 && token.endsWith("s") && !/(?:ss|us|is)$/.test(token) ? token.slice(0, -1) : token;
}

/**
 * The words that describe *what* the product is, with brand, size, pack wording, stopwords and bare numbers
 * removed. Sorted and de-duplicated so word order never matters ("RELISH ORIG" == "Original Relish").
 */
export function descriptorTokens(title: string, brandTokens: ReadonlySet<string>): string[] {
  const tokens = foldKey(stripPackText(title))
    .split(" ")
    .filter((t) => t !== "" && !brandTokens.has(t) && !STOPWORDS.has(t) && !/^\d+$/.test(t))
    .map((t) => stem(ABBREVIATIONS[t] ?? t));
  return [...new Set(tokens)].sort();
}
