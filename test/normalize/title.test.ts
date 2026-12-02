import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { descriptorTokens, stem } from "../../src/normalize/title.ts";

const none = new Set<string>();

describe("descriptorTokens", () => {
  it.each<[string, string[], string[]]>([
    ["BALLYMALOE RELISH ORIG 310G", ["ballymaloe"], ["original", "relish"]],
    ["Ballymaloe Original Relish", ["ballymaloe"], ["original", "relish"]],
    ["GLENISK GREEK STYLE NAT 500G", ["glenisk"], ["greek", "natural", "style"]],
    ["Oatly Oat Drink Barista Edition 6x1L Case", ["oatly"], ["barista", "drink", "edition", "oat"]],
    ["OATLY BARISTA OAT 1LTR", ["oatly"], ["barista", "oat"]],
    ["BARRYS TEA GOLD 80 BAGS", ["barrys", "tea"], ["gold"]],
    ["Wild Bay Mango & Passionfruit Kombucha 4 Pack", ["wild", "bay"], ["kombucha", "mango", "passionfruit"]],
    ["Keogh's Smoky Rasher Crisps", ["keoghs"], ["crisp", "rasher", "smoky"]],
    ["Wild Bay Raspberry & Hibiscus Kombucha", ["wild", "bay"], ["hibiscus", "kombucha", "raspberry"]],
  ])("%j", (title, brand, expected) => {
    expect(descriptorTokens(title, new Set(brand))).toEqual(expected);
  });

  it.each<[string, string[]]>([
    ["CHKN & MUSH PIE", ["chicken", "mushroom", "pie"]],
    ["STRAWB YOG 4X125G", ["strawberry", "yogurt"]],
    ["WHT CHS SLICES", ["cheese", "slice", "white"]],
    ["SPRK WATER 500ML", ["sparkling", "water"]],
    ["Yogurt Pot", ["pot", "yogurt"]], // "pot" is never expanded to "potato"
  ])("expands F&B trade abbreviations in %j", (title, expected) => {
    expect(descriptorTokens(title, none)).toEqual(expected);
  });

  it("drops bare numbers and stopwords", () => {
    expect(descriptorTokens("The 2 of Us and a Cat 2024", none)).toEqual(["cat", "us"]);
  });

  it("is order-insensitive and sorted (property)", () => {
    const word = fc.constantFrom("mango", "oat", "gold", "relish", "smoky", "kombucha", "natural");
    fc.assert(
      fc.property(fc.array(word, { minLength: 1, maxLength: 6 }), (words) => {
        const forward = descriptorTokens(words.join(" "), none);
        expect(descriptorTokens([...words].reverse().join(" "), none)).toEqual(forward);
        expect(forward).toEqual([...forward].sort());
      }),
    );
  });

  it("never returns empty strings, digits-only tokens or brand tokens (property)", () => {
    fc.assert(
      fc.property(fc.string(), fc.constantFrom("oatly", "wild", "keoghs"), (title, brand) => {
        for (const token of descriptorTokens(`${brand} ${title}`, new Set([brand]))) {
          expect(token).not.toBe("");
          expect(token).not.toMatch(/^\d+$/);
          expect(token).not.toBe(brand);
        }
      }),
    );
  });
});

describe("stem", () => {
  it.each([
    ["crisps", "crisp"],
    ["slices", "slice"],
    ["glass", "glass"],
    ["hibiscus", "hibiscus"],
    ["citrus", "citrus"],
    ["swiss", "swiss"],
    ["chips", "chip"],
    ["bus", "bus"],
    ["oats", "oat"],
  ])("%j -> %j", (input, expected) => {
    expect(stem(input)).toBe(expected);
  });
});
