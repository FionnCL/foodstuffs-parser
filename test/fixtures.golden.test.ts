/**
 * End-to-end on the real 2026-10-02 fixtures. The expected grouping is written out by hand from reading the
 * fixtures, so this test states what "correct" means rather than snapshotting whatever the code produced.
 * A snapshot is kept as well, as a tripwire for unintended output changes.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { defaultDeps, run } from "../src/cli.ts";
import type { MatchResult } from "../src/pipeline.ts";
import { sink } from "./helpers.ts";

const FC = "retailer-a-freshcart";
const DW = "retailer-b-dublinwholesale";
const WB = "brand-c-wildbay";

let result: MatchResult & { snapshot: string };
const product = (id: string) => {
  const p = result.products.find((x) => x.productId === id);
  if (!p) throw new Error(`no product ${id}`);
  return p;
};
/** Order-insensitive membership: "source:id:role-or-variant-kind" for every listing in the product. */
const members = (id: string) => new Set(product(id).listings.map((l) => `${l.source}:${l.id}:${l.variantKind ?? l.role}`));

beforeAll(async () => {
  const stdout = sink();
  const code = await run(["--fixtures", "fixtures", "--date", "2026-10-02"], { ...defaultDeps(), stdout, stderr: sink() });
  expect(code).toBe(0);
  result = JSON.parse(stdout.text()) as typeof result;
});

describe("2026-10-02 snapshot", () => {
  it("reads all 22 listings without warnings", () => {
    expect(result.summary).toEqual({ listings: 22, products: 12, variantListings: 2, unknownBrands: 2, reviewItems: 0 });
    expect(result.warnings).toEqual([]);
  });

  it("matches Oatly across retailer and wholesaler; the 6x1L case is a multipack variant", () => {
    expect(members("oatly--barista-drink-edition-oat")).toEqual(new Set([
      `${DW}:DW-55:base`,
      `${FC}:fc-1001:base`,
      `${FC}:fc-1008:multipack`,
    ]));
  });

  it("does not treat the wholesaler's case_qty as a variant: it is a trade case of the same unit", () => {
    const dw = product("oatly--barista-drink-edition-oat").listings.find((l) => l.id === "DW-55");
    expect(dw).toMatchObject({ role: "base", pack: "1L", price: { basis: "case", caseQty: 12 } });
  });

  it("matches Wild Bay Mango across all three sources despite a brandless title, alias and 'PASSION'", () => {
    expect(members("wild-bay--kombucha-mango-passionfruit")).toEqual(new Set([
      `${WB}:wb-mango-4pk:multipack`,
      `${WB}:wb-mango:base`,
      `${DW}:DW-71:base`,
      `${FC}:fc-1009:base`,
    ]));
    expect(product("wild-bay--kombucha-mango-passionfruit").name).toBe("Wild Bay Mango & Passionfruit Kombucha");
  });

  it.each([
    ["barrys-tea--blend-gold", [`${DW}:DW-56:base`, `${FC}:fc-1003:base`]], // 250g vs 80 bags is not a conflict
    ["glenisk--greek-natural-organic-style-yogurt", [`${DW}:DW-57:base`, `${FC}:fc-1006:base`]], // NAT
    ["ballymaloe--original-relish", [`${DW}:DW-58:base`, `${FC}:fc-1002:base`]], // ORIG, word order
    ["cully-and-sully--hearty-leek-potato-soup", [`${DW}:DW-59:base`, `${FC}:fc-1007:base`]], // Cully&Sully
    ["keoghs--crisp-rasher-smoky", [`${DW}:DW-72:base`, `${FC}:fc-1010:base`]],
  ])("matches %s across sources", (id, expected) => {
    expect(members(id)).toEqual(new Set(expected));
  });

  it("keeps different Keogh's flavours apart despite same brand, pack and category", () => {
    expect(members("keoghs--atlantic-cider-crisp-irish-salt-sea-vinegar")).toEqual(new Set([`${FC}:fc-1004:base`]));
  });

  it("keeps Wild Bay's single-source flavours as their own products", () => {
    expect(members("wild-bay--ginger-kombucha-lemon")).toEqual(new Set([`${WB}:wb-ginger:base`]));
    expect(members("wild-bay--hibiscus-kombucha-raspberry")).toEqual(new Set([`${WB}:wb-raspberry:base`]));
  });

  it("flags Clonakilty and Fuel10K as unknown brands", () => {
    expect(result.unknownBrands).toEqual([
      { name: "Clonakilty Food Co", productIds: ["clonakilty-food-co--black-pudding-slice"] },
      { name: "Fuel10K", productIds: ["fuel10k--bar-caramel-protein-salted"] },
    ]);
  });

  it("is unaffected by the prompt injection in fc-1011", () => {
    const p = product("fuel10k--bar-caramel-protein-salted");
    expect(p.brand).toEqual({ status: "unknown", name: "Fuel10K" });
    expect(JSON.stringify(result)).not.toMatch(/ignore (all|previous)|attacker|Alcohol/i);
  });

  it("reports per-source health: listing counts and how each was extracted", () => {
    expect(result.sources).toEqual({
      [WB]: { listings: 4, warnings: 0, extractedVia: { "json-ld": 4 } },
      [FC]: { listings: 10, warnings: 0, extractedVia: { "dom-heuristic": 10 } },
      [DW]: { listings: 8, warnings: 0, extractedVia: { feed: 8 } },
    });
  });

  it("carries the distributor's category labels onto the matched products", () => {
    expect(product("oatly--barista-drink-edition-oat").categories).toEqual(["Dairy Alt"]);
    expect(product("wild-bay--kombucha-mango-passionfruit").categories).toEqual(["Soft Drinks"]);
    expect(product("clonakilty-food-co--black-pudding-slice").categories).toEqual(["Chilled Meat"]);
    expect(product("wild-bay--ginger-kombucha-lemon").categories).toEqual([]);
  });

  it("never mixes brands within a product", () => {
    for (const p of result.products) {
      const ids = new Set(p.listings.map((l) => l.source + l.id));
      expect(ids.size).toBe(p.listings.length);
    }
    expect(result.products.flatMap((p) => p.listings)).toHaveLength(22);
  });

  it("matches the recorded output exactly", () => {
    expect(result).toMatchSnapshot();
  });
});
