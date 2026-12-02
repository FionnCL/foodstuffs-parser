import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BrandIndex, brandKey, UNBRANDED_KEY, type KnownBrand } from "../../src/normalize/brand.ts";

const knownBrands = JSON.parse(readFileSync("fixtures/known-brands.json", "utf8")) as KnownBrand[];
const index = new BrandIndex(knownBrands);

describe("brandKey", () => {
  it.each([
    ["Wild Bay Booch Co.", "wild bay booch"],
    ["Barry's Tea Ltd", "barrys tea"],
    ["Oatly AB", "oatly"],
    ["Acme Company Limited", "acme"],
    ["Co", "co"], // never strips a name down to nothing
    ["Cully&Sully", "cully and sully"],
  ])("%j -> %j", (input, expected) => {
    expect(brandKey(input)).toBe(expected);
  });
});

describe("BrandIndex.resolve", () => {
  // Every brand spelling that appears in the 2026-10-02 snapshot.
  it.each([
    ["Oatly", "b-oatly"],
    ["Oatly AB", "b-oatly"],
    ["Barry's Tea", "b-barrys"],
    ["Barry's Tea Ltd", "b-barrys"],
    ["Glenisk Ltd", "b-glenisk"],
    ["Ballymaloe Foods", "b-ballymaloe"],
    ["Cully & Sully", "b-cullysully"],
    ["Keogh's", "b-keoghs"],
    ["Keogh's Farm", "b-keoghs"],
    ["Wild Bay", "b-wildbay"],
    ["Wild Bay Booch Co.", "b-wildbay"],
    ["Wild Bay Booch Co", "b-wildbay"],
    ["WILD BAY", "b-wildbay"],
    ["Barry’s Tea", "b-barrys"], // typographic apostrophe
  ])("resolves %j to %s", (raw, brandId) => {
    const match = index.resolve(raw, "irrelevant");
    expect(match).toMatchObject({ status: "known", brandId, blockKey: `known:${brandId}` });
  });

  it("returns the canonical brand name, not the alias", () => {
    expect(index.resolve("Wild Bay Booch Co.", "")).toMatchObject({ name: "Wild Bay" });
  });

  it.each([
    ["Fuel10K", "unknown:fuel10k"],
    ["Clonakilty Food Co", "unknown:clonakilty food"],
    ["Clonakilty Food Co.", "unknown:clonakilty food"],
  ])("flags %j as unknown with a stable block key", (raw, blockKey) => {
    expect(index.resolve(raw, "")).toEqual({ status: "unknown", name: raw, blockKey });
  });

  it("does not fuzzy-match near misses: a wrong brand merge is worse than an unknown brand", () => {
    expect(index.resolve("Oatley", "").status).toBe("unknown");
    expect(index.resolve("Tayto Park", "").status).toBe("unknown");
  });

  it("falls back to a brand at the start of the title when the brand field is missing", () => {
    expect(index.resolve(null, "Oatly Oat Drink Barista Edition")).toMatchObject({ brandId: "b-oatly" });
    expect(index.resolve(null, "Tayto")).toMatchObject({ brandId: "b-tayto" });
    expect(index.resolve(null, "Wild Bay Booch Kombucha")).toMatchObject({ brandId: "b-wildbay" });
  });

  it("only matches a title prefix on a word boundary", () => {
    expect(index.resolve(null, "Taytos Imitation Crisps")).toEqual({ status: "unknown", name: null, blockKey: UNBRANDED_KEY });
    expect(index.resolve(null, "Crisps by Tayto")).toMatchObject({ status: "unknown" });
  });

  it("prefers the longest matching title prefix", () => {
    const overlapping = new BrandIndex([
      { brandId: "b-wild", name: "Wild", aliases: [] },
      { brandId: "b-wildbay", name: "Wild Bay", aliases: [] },
      { brandId: "b-wilds", name: "Wilds", aliases: [] }, // same length as another key, exercises the tiebreak
      { brandId: "b-wildo", name: "Wildo", aliases: [] },
    ]);
    expect(overlapping.resolve(null, "Wild Bay Kombucha")).toMatchObject({ brandId: "b-wildbay" });
    expect(overlapping.resolve(null, "Wild Kombucha")).toMatchObject({ brandId: "b-wild" });
  });
});

describe("BrandIndex construction", () => {
  it("rejects two brands that normalise to the same key", () => {
    expect(
      () =>
        new BrandIndex([
          { brandId: "b-1", name: "Keogh's", aliases: [] },
          { brandId: "b-2", name: "Keoghs Ltd", aliases: [] },
        ]),
    ).toThrow(/claimed by both b-1 and b-2/);
  });

  it("allows a brand to repeat its own key and ignores labels that normalise to nothing", () => {
    const idx = new BrandIndex([{ brandId: "b-1", name: "Keogh's", aliases: ["Keoghs", "!!!"] }]);
    expect(idx.resolve("KEOGHS", "")).toMatchObject({ brandId: "b-1" });
  });
});

describe("BrandIndex.brandTokens", () => {
  it("includes the raw brand words and every alias word for known brands", () => {
    const match = index.resolve("Wild Bay Booch Co.", "");
    expect([...index.brandTokens(match, "Wild Bay Booch Co.")].sort()).toEqual(["bay", "booch", "co", "wild"]);
  });

  it("uses only the raw words for unknown brands, and nothing when there is no brand", () => {
    expect([...index.brandTokens(index.resolve("Fuel10K", ""), "Fuel10K")]).toEqual(["fuel10k"]);
    expect([...index.brandTokens(index.resolve(null, "Mystery Bar"), null)]).toEqual([]);
  });
});
