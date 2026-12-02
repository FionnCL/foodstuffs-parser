import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { MATCH_THRESHOLD, REVIEW_THRESHOLD } from "../../src/match/cluster.ts";
import { DIFFERENTIATOR_CAP, similarity, tokensMatch } from "../../src/match/similarity.ts";

const t = (s: string): string[] => s.split(" ").sort();

describe("tokensMatch", () => {
  it.each([
    ["mango", "mango", true],
    ["passion", "passionfruit", true],
    ["passionfruit", "passion", true],
    ["oat", "oatmeal", false], // prefixes under 4 letters are too ambiguous
    ["mango", "mangosteen", true],
    ["gold", "golden", true],
    ["smoky", "smoked", false],
  ])("%j ~ %j = %s", (a, b, expected) => {
    expect(tokensMatch(a, b)).toBe(expected);
  });
});

describe("similarity on the fixture pairs that must merge", () => {
  it.each([
    ["oat drink barista edition", "barista oat"],
    ["organic greek style natural yogurt", "greek style natural"],
    ["original relish", "relish original"],
    ["gold blend", "gold"],
    ["hearty leek potato soup", "leek potato"],
    ["tropical mango passionfruit kombucha", "kombucha mango passion"],
    ["mango passionfruit kombucha", "tropical mango passionfruit kombucha"],
    ["crisp smoky rasher", "crisp rasher smoky"],
  ])("%j ~ %j", (a, b) => {
    expect(similarity(t(a), t(b))).toBeGreaterThanOrEqual(MATCH_THRESHOLD);
  });
});

describe("similarity on pairs that must stay apart", () => {
  it.each([
    // same brand, same pack, different flavour: only the category noun is shared
    ["atlantic sea salt irish cider vinegar crisp", "crisp smoky rasher"],
    ["ginger lemon kombucha", "raspberry hibiscus kombucha"],
    ["ginger lemon kombucha", "mango passionfruit kombucha"],
    // a lone category word is never enough, however much it "contains"
    ["crisp", "crisp smoky rasher"],
    ["kombucha", "kombucha"],
  ])("%j vs %j scores 0", (a, b) => {
    expect(similarity(t(a), t(b))).toBe(0);
  });

  it.each([
    ["black pudding slice", "pudding slice white"],
    ["apple juice", "juice orange"],
    ["original sausage", "sausage"],
  ])("F&B format nouns alone never match: %j vs %j", (a, b) => {
    expect(similarity(t(a), t(b))).toBe(0);
  });

  it.each([
    ["whole milk", "milk semi skimmed"],
    ["sparkling water elderflower", "elderflower still water"],
    ["cola", "cola zero sugar"],
    ["ice cream vanilla", "frozen vanilla yogurt"],
    ["chocolate bar", "bar chocolate mini"],
    ["cola", "cola free caffeine"],
    ["beer lager", "alcohol free lager"],
    ["butter irish", "butter irish unsalted"],
    ["cheddar", "cheddar vegan"],
  ])("F&B variant words keep %j and %j out of an automatic merge", (a, b) => {
    expect(similarity(t(a), t(b))).toBeLessThan(MATCH_THRESHOLD);
  });

  it("sends differentiator-only differences to review instead of merging", () => {
    const score = similarity(t("gold blend"), t("gold blend decaf"));
    expect(score).toBe(DIFFERENTIATOR_CAP);
    expect(score).toBeGreaterThanOrEqual(REVIEW_THRESHOLD);
    expect(score).toBeLessThan(MATCH_THRESHOLD);
  });

  it("does not raise low scores up to the differentiator cap", () => {
    // overlap 1 of 3 vs 4 tokens: containment 1/3, dice 2/7 -> (1/3 + 2/7) / 2, unaffected by the cap
    expect(similarity(t("gold alpha beta"), t("gold gamma delta zero"))).toBeCloseTo((1 / 3 + 2 / 7) / 2, 10);
  });

  it("is 0 when either side has no tokens", () => {
    expect(similarity([], t("gold"))).toBe(0);
    expect(similarity(t("gold"), [])).toBe(0);
  });
});

describe("similarity properties", () => {
  const vocab = fc.constantFrom(
    "mango", "passion", "passionfruit", "kombucha", "gold", "blend", "crisp", "smoky", "decaf", "oat", "barista", "tea",
  );
  const tokens = fc.uniqueArray(vocab, { maxLength: 6 }).map((a) => a.sort());

  it("is symmetric, bounded to [0, 1], and 1 for identical informative lists", () => {
    fc.assert(
      fc.property(tokens, tokens, (a, b) => {
        const ab = similarity(a, b);
        expect(ab).toBe(similarity(b, a));
        expect(ab).toBeGreaterThanOrEqual(0);
        expect(ab).toBeLessThanOrEqual(1);
      }),
    );
    expect(similarity(t("gold blend"), t("gold blend"))).toBe(1);
  });
});
