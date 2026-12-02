import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { UnionFind } from "../../src/match/unionFind.ts";

describe("UnionFind", () => {
  it("starts with singletons", () => {
    expect(new UnionFind(["b", "a"]).groups()).toEqual([["a"], ["b"]]);
  });

  it("joins transitively and is idempotent", () => {
    const uf = new UnionFind(["a", "b", "c", "d"]);
    uf.union("c", "b");
    uf.union("a", "b");
    uf.union("a", "c"); // already joined
    expect(uf.connected("a", "c")).toBe(true);
    expect(uf.connected("a", "d")).toBe(false);
    expect(uf.groups()).toEqual([["a", "b", "c"], ["d"]]);
  });

  it("throws on unknown keys", () => {
    expect(() => new UnionFind(["a"]).find("zzz")).toThrow(/Unknown key/);
  });

  it("partitions every key exactly once, whatever the union order (property)", () => {
    const keys = ["a", "b", "c", "d", "e", "f"];
    const pair = fc.tuple(fc.constantFrom(...keys), fc.constantFrom(...keys));
    fc.assert(
      fc.property(fc.array(pair, { maxLength: 10 }), (pairs) => {
        const forward = new UnionFind(keys);
        const backward = new UnionFind([...keys].reverse());
        for (const [x, y] of pairs) forward.union(x, y);
        for (const [x, y] of [...pairs].reverse()) backward.union(y, x);
        expect(forward.groups()).toEqual(backward.groups());
        expect(forward.groups().flat().sort()).toEqual(keys);
      }),
    );
  });
});
