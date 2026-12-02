import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  cleanText,
  compareStrings,
  displayTitle,
  foldKey,
  MAX_FIELD_LENGTH,
  normaliseAmount,
  parsePrice,
  slugify,
} from "../src/text.ts";

describe("cleanText", () => {
  it.each([
    ["  Oatly   Barista \n Edition ", "Oatly Barista Edition"],
    ["Wild\u200bBay\u0000Kombucha\ufeff", "Wild Bay Kombucha"],
    ["line\u2028separator", "line separator"],
    ["   ", null],
    ["", null],
  ])("cleans %j -> %j", (input, expected) => {
    expect(cleanText(input)).toBe(expected);
  });

  it.each([null, undefined, 42, {}, ["a"]])("returns null for non-string %j", (input) => {
    expect(cleanText(input)).toBeNull();
  });

  it("caps length and re-trims after cutting", () => {
    expect(cleanText("a".repeat(MAX_FIELD_LENGTH + 50))).toHaveLength(MAX_FIELD_LENGTH);
    expect(cleanText("abc def", 4)).toBe("abc");
  });

  it("never returns control characters, newlines or more than the cap (property)", () => {
    fc.assert(
      fc.property(fc.string({ unit: "binary" }), (input) => {
        const out = cleanText(input);
        if (out === null) return;
        expect(out.length).toBeLessThanOrEqual(MAX_FIELD_LENGTH);
        // eslint-disable-next-line no-control-regex -- asserting control characters are absent
        expect(out).not.toMatch(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/);
        expect(out).toBe(out.trim());
        expect(cleanText(out)).toBe(out);
      }),
    );
  });
});

describe("foldKey", () => {
  it.each([
    ["Barry's Tea", "barrys tea"],
    ["Barry’s Tea", "barrys tea"],
    ["Cully&Sully", "cully and sully"],
    ["Cully & Sully", "cully and sully"],
    ["Café Crème", "cafe creme"],
    ["  WILD-BAY  booch co. ", "wild bay booch co"],
  ])("%j -> %j", (input, expected) => {
    expect(foldKey(input)).toBe(expected);
  });

  it("is idempotent and only ever yields [a-z0-9 ] (property)", () => {
    fc.assert(
      fc.property(fc.string(), (input) => {
        const once = foldKey(input);
        expect(once).toMatch(/^[a-z0-9 ]*$/);
        expect(foldKey(once)).toBe(once);
      }),
    );
  });
});

describe("parsePrice", () => {
  it.each([
    ["€2.79", 2.79],
    ["2,79 EUR", 2.79],
    ["EUR 15", 15],
    [" 9.99 ", 9.99],
    [2.79, 2.79],
    [0, 0],
  ])("%j -> %j", (input, expected) => {
    expect(parsePrice(input)).toBe(expected);
  });

  it.each([["free"], [""], [-1], [Number.NaN], [Number.POSITIVE_INFINITY], [null], [undefined], [{}]])(
    "rejects %j",
    (input) => {
      expect(parsePrice(input)).toBeNull();
    },
  );

  describe("thousands separators (regression: '€1,299.00' was read as 1.29)", () => {
    it.each([
      ["€1,299.00", 1299],
      ["1.299,00 €", 1299],
      ["1 299,00 €", 1299],
      ["1\u202f299,00 €", 1299],
      ["1\u00a0299,00 €", 1299],
      ["CHF 1’299.00", 1299],
      ["1'299.50", 1299.5],
      ["€1,299", 1299],
      ["€12,500.50", 12500.5],
      ["€1,234,567.89", 1234567.89],
      ["2,5 €", 2.5],
      ["€12.5", 12.5],
    ])("%j -> %j", (input, expected) => {
      expect(parsePrice(input)).toBe(expected);
    });

    it("parses any amount as formatted by Irish, German, French and Swiss locales (property)", () => {
      const locales = ["en-IE", "de-DE", "fr-FR", "de-CH", "en-GB"];
      fc.assert(
        fc.property(fc.integer({ min: 0, max: 99_999_999 }), fc.constantFrom(...locales), (cents, locale) => {
          const amount = cents / 100;
          const text = new Intl.NumberFormat(locale, { style: "currency", currency: "EUR" }).format(amount);
          expect(parsePrice(text)).toBe(amount);
        }),
      );
    });
  });

  describe("promotions (regression: 'Was €3.49 Now €2.79' was read as 3.49, '2 for €5' as 2)", () => {
    it.each([
      ["Was €3.49 Now €2.79", 2.79],
      ["was €3.49, now only €2.79", 2.79],
      ["NOW €2.79 (was €3.49)", 2.79],
      ["Now €2.79 Save €0.70", 2.79],
      ["2 for €5", 2.5],
      ["3 for €10.00", 3.33],
      ["Any 2 for £5", 2.5],
      ["Now 2 for €5", 2.5],
    ])("%j -> %j", (input, expected) => {
      expect(parsePrice(input)).toBe(expected);
    });

    it.each(["3 for 2", "Buy 2 for 1", "0 for €5"])("returns null rather than a misread number for %j", (input) => {
      expect(parsePrice(input)).toBeNull();
    });
  });

  it("never returns a negative or non-finite number for any string (property)", () => {
    fc.assert(
      fc.property(fc.string(), (input) => {
        const price = parsePrice(input);
        if (price !== null) {
          expect(Number.isFinite(price)).toBe(true);
          expect(price).toBeGreaterThanOrEqual(0);
        }
      }),
    );
  });
});

describe("normaliseAmount", () => {
  it.each([
    ["1299", 1299],
    ["2,79", 2.79],
    ["2.79", 2.79],
    ["1,299", 1299],
    ["1.299", 1299],
    ["1.299,00", 1299],
    ["1,299.00", 1299],
    ["1 299,5", 1299.5],
  ])("%j -> %j", (input, expected) => {
    expect(normaliseAmount(input)).toBe(expected);
  });
});

describe("displayTitle", () => {
  it("title-cases shouting distributor titles", () => {
    expect(displayTitle("CLONAKILTY BLACK PUDDING SLICES 200G")).toBe("Clonakilty Black Pudding Slices 200g");
    expect(displayTitle("CULLY&SULLY LEEK/POTATO")).toBe("Cully&Sully Leek/Potato");
  });

  it("leaves mixed case and letterless titles alone", () => {
    expect(displayTitle("Oatly Oat Drink")).toBe("Oatly Oat Drink");
    expect(displayTitle("123 456")).toBe("123 456");
  });
});

describe("slugify", () => {
  it("hyphenates the folded key", () => {
    expect(slugify("Barry's Tea")).toBe("barrys-tea");
  });
});

describe("compareStrings", () => {
  it("orders by code unit, independent of locale", () => {
    expect(compareStrings("a", "b")).toBe(-1);
    expect(compareStrings("b", "a")).toBe(1);
    expect(compareStrings("a", "a")).toBe(0);
    expect(["b", "B", "a", "A"].sort(compareStrings)).toEqual(["A", "B", "a", "b"]);
  });
});
