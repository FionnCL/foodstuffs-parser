import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  formatPack,
  mergePacks,
  packsEquivalent,
  parsePack,
  primaryMeasure,
  stripPackText,
  type Pack,
} from "../../src/normalize/size.ts";

const pack = (count: number, measures: Pack["measures"]): Pack => ({ count, measures });

describe("parsePack", () => {
  it.each<[string, Pack]>([
    // every size spelling in the 2026-10-02 fixtures
    ["1L", pack(1, { ml: 1000 })],
    ["1 ltr", pack(1, { ml: 1000 })],
    ["330ml", pack(1, { ml: 330 })],
    ["330ML", pack(1, { ml: 330 })],
    ["500g", pack(1, { g: 500 })],
    ["125G", pack(1, { g: 125 })],
    ["80s", pack(1, { items: 80 })],
    ["4 x 330ml", pack(4, { ml: 330 })],
    ["6 x 1L", pack(6, { ml: 1000 })],
    // spellings we expect from other sources
    ["6x1L Case", pack(6, { ml: 1000 })],
    ["12×500ml", pack(12, { ml: 500 })],
    ["1.5 litres", pack(1, { ml: 1500 })],
    ["0,33 l", pack(1, { ml: 330 })],
    ["75cl", pack(1, { ml: 750 })],
    ["2kg", pack(1, { g: 2000 })],
    ["450 grams", pack(1, { g: 450 })],
    ["1 gram", pack(1, { g: 1 })],
    ["80 BAGS", pack(1, { items: 80 })],
    ["40 tea bags", pack(1, { items: 40 })],
    ["10 pcs", pack(1, { items: 10 })],
    ["4 Pack", pack(4, {})],
    ["4-pk", pack(4, {})],
    ["Kombucha 4 Pack 330ml", pack(4, { ml: 330 })],
    ["Tea 80s 250g", pack(1, { g: 250, items: 80 })],
    // regression: reversed multipacks and "pack of N" were read as single units or not at all
    ["330ml x 4", pack(4, { ml: 330 })],
    ["330ML X 4", pack(4, { ml: 330 })],
    ["1L×6", pack(6, { ml: 1000 })],
    ["Kombucha 330ml x 4 Pack", pack(4, { ml: 330 })],
    ["Pack of 4", pack(4, {})],
    ["Case of six", pack(6, {})],
    ["CASE OF 12 x 330ml", pack(12, { ml: 330 })],
    ["Box of twelve 40g", pack(12, { g: 40 })],
    ["Tray of Twenty-Four", pack(24, {})],
    ["Multipack of 8 crisps 25g", pack(8, { g: 25 })],
    // F&B contents counted inside one unit
    ["10 capsules", pack(1, { items: 10 })],
    ["Nespresso compatible 10 pods", pack(1, { items: 10 })],
    ["20 sachets", pack(1, { items: 20 })],
    ["Free Range 6 Eggs", pack(1, { items: 6 })],
    ["8 slices 200g", pack(1, { g: 200, items: 8 })],
    ["4 portions", pack(1, { items: 4 })],
    ["5 x 40g bars", pack(5, { g: 40 })],
    ["Cereal Bars 6 Bars 150g", pack(1, { g: 150, items: 6 })],
    // F&B containers make a multipack
    ["6 cans", pack(6, {})],
    ["Cola 6 Cans 330ml", pack(6, { ml: 330 })],
    ["4 Bottles x 275ml", pack(4, { ml: 275 })],
    ["4 pots 125g", pack(4, { g: 125 })],
    ["2 tubs", pack(2, {})],
    // imperial sizes on imports: oz is weight, fl oz is the UK fluid ounce
    ["14oz", pack(1, { g: 396.893 })],
    ["1lb", pack(1, { g: 453.592 })],
    ["2 lbs", pack(1, { g: 907.184 })],
    ["12 fl oz", pack(1, { ml: 340.957 })],
    ["12 fl. oz", pack(1, { ml: 340.957 })],
    ["6 x 12floz", pack(6, { ml: 340.957 })],
  ])("%j", (input, expected) => {
    expect(parsePack(input)).toEqual(expected);
  });

  it.each([
    null,
    "",
    "Protein Bar Salted Caramel",
    "Fuel10K", // digits glued to a word are not a size
    "v2.5ml", // nor are digits glued to a preceding letter
    "330 mlx", // nor a unit glued to a following letter
    "0ml", // zero amounts are noise
    "0 pack",
    "0s",
    "pack of 0",
    "pack of seven dwarves", // only the number words we list
    "packet of crisps",
    "Black Pudding Slices", // a format word with no count is not a size
    "Yogurt Pot",
    "Egg Mayo Sandwich",
  ])("finds no pack in %j", (input) => {
    expect(parsePack(input)).toBeNull();
  });

  it("keeps the first value per dimension and the first multipack count", () => {
    expect(parsePack("2 x 330ml 3 x 500ml 1L")).toEqual(pack(2, { ml: 330 }));
    expect(parsePack("80s 40s")).toEqual(pack(1, { items: 80 }));
    expect(parsePack("4 pack 6 pack")).toEqual(pack(4, {}));
  });

  it("reads every way of writing the same multipack identically (property)", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 2, max: 48 }),
        fc.integer({ min: 1, max: 2000 }),
        fc.constantFrom("ml", "g"),
        (count, amount, unit) => {
          const expected = pack(count, { [unit]: amount });
          for (const text of [
            `${count} x ${amount}${unit}`,
            `${count}x${amount}${unit}`,
            `${amount}${unit} x ${count}`,
            `${amount} ${unit} × ${count}`,
            `Pack of ${count} ${amount}${unit}`,
            `${amount}${unit} ${count} pack`,
          ]) {
            expect(parsePack(text), text).toEqual(expected);
          }
        },
      ),
    );
  });

  it("ignores a zero multipack count but keeps the unit size", () => {
    expect(parsePack("330ml x 0")).toEqual(pack(1, { ml: 330 }));
    expect(parsePack("0 x 330ml")).toEqual(pack(1, { ml: 330 }));
  });

  it("does not let a pack-count override an explicit N x size", () => {
    expect(parsePack("6 x 1L 4 pack")).toEqual(pack(6, { ml: 1000 }));
  });

  it("avoids float noise in unit conversion", () => {
    expect(parsePack("0.33L")).toEqual(pack(1, { ml: 330 }));
  });

  it("never throws and returns positive values (property)", () => {
    fc.assert(
      fc.property(fc.string(), (input) => {
        const result = parsePack(input);
        if (result === null) return;
        expect(result.count).toBeGreaterThan(0);
        for (const v of Object.values(result.measures)) expect(v).toBeGreaterThan(0);
      }),
    );
  });
});

describe("stripPackText", () => {
  it.each([
    ["Oatly Oat Drink Barista Edition 6x1L Case", "Oatly Oat Drink Barista Edition"],
    ["Wild Bay Mango Kombucha 4 Pack", "Wild Bay Mango Kombucha"],
    ["BARRYS TEA GOLD 80 BAGS", "BARRYS TEA GOLD"],
    ["Barry's Gold Blend Tea 80s", "Barry's Gold Blend Tea"],
    ["OATLY BARISTA OAT 1LTR", "OATLY BARISTA OAT"],
    ["Multipack of crisps", "of crisps"],
    ["Wild Bay Mango Kombucha 330ml x 4", "Wild Bay Mango Kombucha"],
    ["Keogh's Crisps Pack of 6", "Keogh's Crisps"],
    ["Barry's Gold Case of twelve", "Barry's Gold"],
    ["Cola Can", "Cola"],
    ["Still Water Bottles", "Still Water"],
    ["Chopped Tomatoes Tin", "Chopped Tomatoes"],
    ["Pot Noodle Chicken", "Pot Noodle Chicken"],
    ["Yogurt Tub", "Yogurt Tub"],
  ])("%j -> %j", (input, expected) => {
    expect(stripPackText(input).replace(/\s+/g, " ").trim()).toBe(expected);
  });
});

describe("mergePacks", () => {
  const unit = pack(1, { ml: 330 });
  const four = pack(4, {});

  it("returns whichever side exists", () => {
    expect(mergePacks(null, null)).toBeNull();
    expect(mergePacks(unit, null)).toBe(unit);
    expect(mergePacks(null, four)).toBe(four);
  });

  it("takes the multipack count from the title when the size field has none", () => {
    expect(mergePacks(unit, four)).toEqual(pack(4, { ml: 330 }));
  });

  it("prefers the size field on conflicts", () => {
    expect(mergePacks(pack(6, { ml: 1000 }), pack(4, { ml: 500, g: 10 }))).toEqual(pack(6, { ml: 1000, g: 10 }));
  });
});

describe("packsEquivalent", () => {
  it("matches the Barry's case: 250g/80 bags vs 80 bags", () => {
    expect(packsEquivalent(pack(1, { g: 250, items: 80 }), pack(1, { items: 80 }))).toBe(true);
  });

  it("ignores dimensions only one side knows", () => {
    expect(packsEquivalent(pack(1, { g: 250 }), pack(1, { items: 80 }))).toBe(true);
  });

  it("treats a metric pack and its imperial equivalent as the same pack", () => {
    expect(packsEquivalent(parsePack("500g") as Pack, parsePack("17.6oz") as Pack)).toBe(true);
    expect(packsEquivalent(parsePack("454g") as Pack, parsePack("1lb") as Pack)).toBe(true);
    expect(packsEquivalent(parsePack("500g") as Pack, parsePack("16oz") as Pack)).toBe(false);
  });

  it("tolerates rounding within 0.5%", () => {
    expect(packsEquivalent(pack(1, { ml: 1000 }), pack(1, { ml: 1004 }))).toBe(true);
    expect(packsEquivalent(pack(1, { ml: 1000 }), pack(1, { ml: 1010 }))).toBe(false);
  });

  it("separates different counts and sizes", () => {
    expect(packsEquivalent(pack(1, { ml: 330 }), pack(4, { ml: 330 }))).toBe(false);
    expect(packsEquivalent(pack(1, { ml: 330 }), pack(1, { ml: 500 }))).toBe(false);
  });

  it("is reflexive and symmetric (property)", () => {
    const packArb = fc.record({
      count: fc.integer({ min: 1, max: 24 }),
      measures: fc.record(
        { ml: fc.integer({ min: 1, max: 5000 }), g: fc.integer({ min: 1, max: 5000 }), items: fc.integer({ min: 1, max: 200 }) },
        { requiredKeys: [] },
      ),
    });
    fc.assert(
      fc.property(packArb, packArb, (a, b) => {
        expect(packsEquivalent(a, a)).toBe(true);
        expect(packsEquivalent(a, b)).toBe(packsEquivalent(b, a));
      }),
    );
  });
});

describe("primaryMeasure", () => {
  it("uses ml, then g, then items, else 0", () => {
    expect(primaryMeasure(pack(1, { ml: 330, g: 5 }))).toBe(330);
    expect(primaryMeasure(pack(1, { g: 5, items: 3 }))).toBe(5);
    expect(primaryMeasure(pack(1, { items: 3 }))).toBe(3);
    expect(primaryMeasure(pack(4, {}))).toBe(0);
  });
});

describe("formatPack", () => {
  it.each<[Pack, string]>([
    [pack(1, { ml: 330 }), "330ml"],
    [pack(1, { ml: 1000 }), "1L"],
    [pack(1, { ml: 1500 }), "1.5L"],
    [pack(6, { ml: 1000 }), "6 x 1L"],
    [pack(1, { g: 500 }), "500g"],
    [pack(1, { g: 2000 }), "2kg"],
    [pack(1, { g: 250, items: 80 }), "250g / 80 pcs"],
    [pack(4, {}), "4 pack"],
  ])("%j -> %j", (input, expected) => {
    expect(formatPack(input)).toBe(expected);
  });

  it("round-trips through parsePack for single-dimension packs (property)", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 24 }),
        fc.constantFrom<"ml" | "g">("ml", "g"),
        fc.integer({ min: 1, max: 5000 }),
        (count, dim, amount) => {
          const original = pack(count, { [dim]: amount });
          expect(parsePack(formatPack(original))).toEqual(original);
        },
      ),
    );
  });
});
