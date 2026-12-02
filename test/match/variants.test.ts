import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { assignVariants, type PackedMember } from "../../src/match/variants.ts";
import type { Pack } from "../../src/normalize/size.ts";

const m = (key: string, count: number | null, measures: Pack["measures"] = {}): PackedMember => ({
  key,
  pack: count === null ? null : { count, measures },
});

const roles = (members: PackedMember[]): Record<string, string> =>
  Object.fromEntries([...assignVariants(members)].map(([k, r]) => [k, r.variantKind ?? r.role]));

describe("assignVariants", () => {
  it("Oatly: the 6x1L case is a multipack of the 1L base sold by two sources", () => {
    expect(
      roles([m("dw-55", 1, { ml: 1000 }), m("fc-1001", 1, { ml: 1000 }), m("fc-1008", 6, { ml: 1000 })]),
    ).toEqual({ "dw-55": "base", "fc-1001": "base", "fc-1008": "multipack" });
  });

  it("Barry's: 250g/80 bags and 80 bags are the same pack, so neither is a variant", () => {
    expect(roles([m("fc", 1, { g: 250, items: 80 }), m("dw", 1, { items: 80 })])).toEqual({ fc: "base", dw: "base" });
  });

  it("a different single-unit size is a pack-size variant; the most-listed size is the base", () => {
    expect(roles([m("a", 1, { ml: 330 }), m("b", 1, { ml: 330 }), m("c", 1, { ml: 750 })])).toEqual({
      a: "base",
      b: "base",
      c: "pack-size",
    });
  });

  it("breaks size ties towards the smaller unit", () => {
    expect(roles([m("big", 1, { ml: 750 }), m("small", 1, { ml: 330 })])).toEqual({ big: "pack-size", small: "base" });
  });

  it("prefers a single unit as base even when the multipack is listed more often", () => {
    expect(roles([m("a", 4, { ml: 330 }), m("b", 4, { ml: 330 }), m("c", 1, { ml: 330 })])).toEqual({
      a: "multipack",
      b: "multipack",
      c: "base",
    });
  });

  it("with only multipacks, the most common one is the base and a different count is a multipack variant", () => {
    expect(roles([m("a", 4, { ml: 330 }), m("b", 4, { ml: 330 }), m("c", 12, { ml: 330 })])).toEqual({
      a: "base",
      b: "base",
      c: "multipack",
    });
  });

  it("treats listings with no parseable size as the base rather than guessing", () => {
    expect(roles([m("unknown", null), m("multi", 4, { ml: 330 }), m("single", 1, { ml: 330 })])).toEqual({
      unknown: "base",
      multi: "multipack",
      single: "base",
    });
    expect(roles([m("x", null), m("y", null)])).toEqual({ x: "base", y: "base" });
  });

  it("assigns every member exactly once and is independent of input order (property)", () => {
    const pool = [
      m("a", 1, { ml: 330 }),
      m("b", 4, { ml: 330 }),
      m("c", 1, { ml: 500 }),
      m("d", null),
      m("e", 1, { ml: 330, g: 340 }),
      m("f", 12, { ml: 330 }),
    ];
    const expected = roles(pool);
    fc.assert(
      fc.property(fc.shuffledSubarray(pool, { minLength: pool.length }), (shuffled) => {
        expect(roles(shuffled)).toEqual(expected);
      }),
    );
    expect(Object.keys(expected).sort()).toEqual(["a", "b", "c", "d", "e", "f"]);
  });
});
