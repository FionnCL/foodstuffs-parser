export const MAX_FIELD_LENGTH = 300;

// C0/C1 control characters, zero-width characters and BOMs: invisible, never meaningful in a product field.
// eslint-disable-next-line no-control-regex
const INVISIBLE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028\u2029\ufeff]/g;

/**
 * Turns an untrusted scraped value into a bounded, single-line string, or null if there is nothing usable.
 * Everything read from a source goes through here before the rest of the pipeline sees it.
 */
export function cleanText(input: unknown, max = MAX_FIELD_LENGTH): string | null {
  if (typeof input !== "string") return null;
  const text = input.replace(INVISIBLE, " ").replace(/\s+/g, " ").trim().slice(0, max).trim();
  return text === "" ? null : text;
}

/** Case-, accent- and punctuation-insensitive form used for comparing names: "Barry's Tea" -> "barrys tea". */
export function foldKey(input: string): string {
  return input
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/['’`]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

// A money amount, with optional thousands separators ("1,299.00", "1.299,00", "1 299,00", Swiss "1’299.00")
// and 1-2 decimals.
const AMOUNT = String.raw`\d{1,3}(?:[.,\u00a0\u202f '’]\d{3})+(?:[.,]\d{1,2})?(?!\d)|\d+(?:[.,]\d{1,2})?(?!\d)`;
const AMOUNT_RE = new RegExp(AMOUNT);
// "2 for €5" / "3 for £10.00": a multi-buy with an explicit price.
const MULTI_BUY = new RegExp(String.raw`(\d+)\s*for\s*[€£$]\s*(${AMOUNT})`, "i");
// "3 for 2" / "2 for 1": a deal with no price in it at all.
const PRICELESS_DEAL = /\b\d+\s*for\s*\d+\b(?!\s*[.,]\d)/i;

/**
 * "1,299.00" and "1.299,00" are both 1299: the last separator is the decimal point only if 1-2 digits follow it,
 * otherwise every separator is a thousands separator.
 */
export function normaliseAmount(text: string): number {
  const compact = text.replace(/[\u00a0\u202f '’]/g, "");
  const last = Math.max(compact.lastIndexOf("."), compact.lastIndexOf(","));
  const decimals = compact.length - last - 1;
  if (last === -1 || decimals === 3) return Number(compact.replace(/[.,]/g, ""));
  return Number(`${compact.slice(0, last).replace(/[.,]/g, "")}.${compact.slice(last + 1)}`);
}

const round2 = (n: number): number => Math.round(n * 100) / 100;

/**
 * Parses a price as shown on a shelf: "€2.79", "2,79 EUR", "€1,299.00", "1.299,00 €" or 2.79.
 * "Was €3.49 Now €2.79" is the current price (2.79); "2 for €5" is the effective unit price (2.50);
 * a deal with no price ("3 for 2") is null rather than a misread number.
 */
export function parsePrice(raw: unknown): number | null {
  if (typeof raw === "number") return Number.isFinite(raw) && raw >= 0 ? raw : null;
  if (typeof raw !== "string") return null;
  const now = /\bnow\b/i.exec(raw);
  const text = now ? raw.slice(now.index) : raw;
  const multiBuy = MULTI_BUY.exec(text);
  if (multiBuy) {
    const qty = Number(multiBuy[1]);
    return qty > 0 ? round2(normaliseAmount(multiBuy[2] as string) / qty) : null;
  }
  if (PRICELESS_DEAL.test(text)) return null;
  const match = AMOUNT_RE.exec(text);
  return match ? normaliseAmount(match[0]) : null;
}

/** "CLONAKILTY BLACK PUDDING" -> "Clonakilty Black Pudding"; mixed-case input is left alone. */
export function displayTitle(title: string): string {
  if (title !== title.toUpperCase() || !/[A-Z]/.test(title)) return title;
  return title.toLowerCase().replace(/(^|[\s&/-])([a-z])/g, (_, sep: string, ch: string) => sep + ch.toUpperCase());
}

export function slugify(input: string): string {
  return foldKey(input).replace(/ /g, "-");
}

/** Locale-independent string ordering, so output order never depends on the machine's ICU data. */
export function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
