import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { stubAdjudicator } from "../src/llm/adjudicator.ts";
import { BrandIndex } from "../src/normalize/brand.ts";
import { matchListings, nameRank, sourceStats } from "../src/pipeline.ts";
import { listing } from "./helpers.ts";

const brands = new BrandIndex([
  { brandId: "b-oatly", name: "Oatly", aliases: ["Oatly AB"] },
  { brandId: "b-wildbay", name: "Wild Bay", aliases: ["Wild Bay Booch Co"] },
]);

describe("matchListings", () => {
  it("dedupes repeated listing ids with a warning, keeping the first", async () => {
    const result = await matchListings(
      [listing({ id: "1", title: "Oatly Barista", brand: "Oatly" }), listing({ id: "1", title: "Something Else" })],
      brands,
      stubAdjudicator,
      [{ source: "x", ref: "y", message: "upstream" }],
    );
    expect(result.summary.listings).toBe(1);
    expect(result.products[0]?.name).toBe("Oatly Barista");
    expect(result.warnings).toEqual([
      { source: "x", ref: "y", message: "upstream" },
      { source: "test-source", ref: "1", message: "duplicate listing id; kept the first" },
    ]);
  });

  it("names the product from the best title and uses brand + descriptors for its id", async () => {
    const result = await matchListings(
      [
        listing({ source: "dist", id: "D1", title: "WILD BAY KOMBUCHA MANGO PASSION 330ML", brand: "Wild Bay Booch Co" }),
        listing({ source: "shop", id: "S1", title: "Tropical Mango & Passionfruit Kombucha", brand: "Wild Bay Booch Co." }),
        listing({ source: "site", id: "W1", title: "Wild Bay Mango & Passionfruit Kombucha", brand: "Wild Bay" }),
      ],
      brands,
      stubAdjudicator,
    );
    expect(result.products).toHaveLength(1);
    expect(result.products[0]).toMatchObject({
      productId: "wild-bay--kombucha-mango-passionfruit",
      name: "Wild Bay Mango & Passionfruit Kombucha",
      brand: { status: "known", brandId: "b-wildbay", name: "Wild Bay" },
      sources: ["dist", "shop", "site"],
    });
  });

  it("handles unbranded and descriptor-less listings, and keeps colliding ids unique", async () => {
    const result = await matchListings(
      [
        listing({ id: "1", title: "Mystery Bar" }),
        listing({ id: "2", title: "Oatly 1L", brand: "Oatly" }),
        listing({ id: "3", title: "Oatly 6 x 1L", brand: "Oatly AB", size: "6 x 1L" }),
        listing({ source: "other", id: "4", title: "Oatly 500ml", brand: "Oatly" }),
      ],
      brands,
      stubAdjudicator,
    );
    expect(result.products.map((p) => p.productId)).toEqual([
      "oatly--unnamed",
      "oatly--unnamed-2",
      "oatly--unnamed-3",
      "unbranded--bar-mystery",
    ]);
    expect(result.unknownBrands).toEqual([{ name: null, productIds: ["unbranded--bar-mystery"] }]);
  });

  it("groups unknown brands by normalised name; black and white pudding are separate products", async () => {
    const result = await matchListings(
      [
        listing({ id: "1", title: "Black Pudding Slices", brand: "Clonakilty Food Co" }),
        listing({ id: "2", title: "White Pudding Slices", brand: "Clonakilty Food Co." }),
      ],
      brands,
      stubAdjudicator,
    );
    expect(result.unknownBrands).toEqual([
      { name: "Clonakilty Food Co", productIds: ["clonakilty-food-co--black-pudding-slice", "clonakilty-food-co--pudding-slice-white"] },
    ]);
    // they share only F&B format nouns ("pudding", "slice"), which never justify a match on their own
    expect(result.summary).toEqual({ listings: 2, products: 2, variantListings: 0, unknownBrands: 1, reviewItems: 0 });
  });

  it("breaks exact name-rank ties by listing key", async () => {
    const result = await matchListings(
      [listing({ source: "b", id: "1", title: "Oatly Gold Blend" }), listing({ source: "a", id: "1", title: "Oatly Blend Gold" })],
      brands,
      stubAdjudicator,
    );
    expect(result.products[0]?.name).toBe("Oatly Blend Gold");
  });
});

describe("categories", () => {
  it("collects each listing's source category onto the product, deduplicated and sorted", async () => {
    const result = await matchListings(
      [
        listing({ source: "a", id: "1", title: "Oatly Barista", brand: "Oatly", category: "Dairy Alt" }),
        listing({ source: "b", id: "2", title: "OATLY BARISTA", brand: "Oatly", category: "Chilled" }),
        listing({ source: "c", id: "3", title: "Oatly Barista Edition", brand: "Oatly", category: "Dairy Alt" }),
        listing({ source: "d", id: "4", title: "Oatly Barista Oat", brand: "Oatly" }),
      ],
      brands,
      stubAdjudicator,
    );
    expect(result.products).toHaveLength(1);
    expect(result.products[0]?.categories).toEqual(["Chilled", "Dairy Alt"]);
    expect(result.products[0]?.listings.map((l) => l.category)).toEqual(["Dairy Alt", "Chilled", "Dairy Alt", null]);
  });
});

describe("sourceStats", () => {
  it("counts listings, warnings and extraction methods per source, sorted by name", () => {
    expect(
      sourceStats(
        [
          listing({ source: "b", id: "1", title: "x", extractedVia: "json-ld" }),
          listing({ source: "b", id: "2", title: "y", extractedVia: "dom-heuristic" }),
          listing({ source: "b", id: "3", title: "z", extractedVia: "json-ld" }),
          listing({ source: "a", id: "1", title: "x", extractedVia: "feed" }),
        ],
        [
          { source: "c", ref: "r", message: "dead" },
          { source: "b", ref: "r", message: "one bad page" },
        ],
      ),
    ).toEqual({
      a: { listings: 1, warnings: 0, extractedVia: { feed: 1 } },
      b: { listings: 3, warnings: 1, extractedVia: { "json-ld": 2, "dom-heuristic": 1 } },
      c: { listings: 0, warnings: 1, extractedVia: {} },
    });
    expect(Object.keys(sourceStats([], [{ source: "z", ref: "", message: "" }, { source: "m", ref: "", message: "" }]))).toEqual([
      "m",
      "z",
    ]);
  });

  it("counts deduplicated listings and includes the duplicate warning", async () => {
    const result = await matchListings(
      [listing({ id: "1", title: "Oatly Barista", brand: "Oatly" }), listing({ id: "1", title: "Oatly Barista", brand: "Oatly" })],
      brands,
      stubAdjudicator,
    );
    expect(result.sources).toEqual({ "test-source": { listings: 1, warnings: 1, extractedVia: { "dom-heuristic": 1 } } });
  });
});

describe("nameRank", () => {
  it("prefers mixed case, then titles naming the brand on word boundaries, then longer titles", () => {
    expect(nameRank("OATLY BARISTA", "Oatly")).toEqual([1, 0, -13]);
    expect(nameRank("Oatly Barista", "Oatly")).toEqual([0, 0, -13]);
    expect(nameRank("Oatlyish Barista", "Oatly")).toEqual([0, 1, -16]);
    expect(nameRank("Barista", null)).toEqual([0, 1, -7]);
  });
});

describe("matchListings determinism (property)", () => {
  it("produces identical output for any ordering of the same listings", async () => {
    const pool = [
      listing({ source: "a", id: "1", title: "Oatly Oat Drink Barista Edition", brand: "Oatly", size: "1L" }),
      listing({ source: "a", id: "2", title: "Oatly Oat Drink Barista Edition 6x1L Case", brand: "Oatly", size: "6 x 1L" }),
      listing({ source: "b", id: "3", title: "OATLY BARISTA OAT 1LTR", brand: "Oatly AB", size: "1 ltr" }),
      listing({ source: "c", id: "4", title: "Wild Bay Ginger Kombucha", brand: "Wild Bay" }),
      listing({ source: "c", id: "5", title: "Wild Bay Mango Kombucha", brand: "Wild Bay" }),
      listing({ source: "a", id: "6", title: "Protein Bar", brand: "Fuel10K" }),
    ];
    const expected = await matchListings(pool, brands, stubAdjudicator);
    await fc.assert(
      fc.asyncProperty(fc.shuffledSubarray(pool, { minLength: pool.length }), async (shuffled) => {
        expect(await matchListings(shuffled, brands, stubAdjudicator)).toEqual(expected);
      }),
      { numRuns: 50 },
    );
  });
});
