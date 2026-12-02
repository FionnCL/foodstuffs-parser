import { describe, expect, it } from "vitest";
import { parseFeedDocument, parseFeedRecord } from "../../src/formats/feed.ts";

describe("parseFeedDocument", () => {
  it("accepts a top-level array", () => {
    expect(parseFeedDocument('[{"a":1}]')).toEqual({ ok: true, value: [{ a: 1 }] });
  });

  it("prefers conventional keys, then any array", () => {
    expect(parseFeedDocument('{"meta":[1],"products":[2]}')).toEqual({ ok: true, value: [2] });
    expect(parseFeedDocument('{"generated":"x","catalogue":[3]}')).toEqual({ ok: true, value: [3] });
  });

  it.each([
    ["{", /not valid JSON/],
    ['{"products":"nope"}', /no array of records/],
    ["42", /no array of records/],
    ["null", /no array of records/],
  ])("rejects %j", (text, message) => {
    const result = parseFeedDocument(text);
    expect(result.ok).toBe(false);
    expect(!result.ok && result.message).toMatch(message);
  });
});

describe("parseFeedRecord", () => {
  it("maps the Dublin Wholesale row shape: case quantity means a case price, size stays the unit", () => {
    const raw = {
      id: "DW-55",
      title: "OATLY BARISTA OAT 1LTR",
      manufacturer: "Oatly AB",
      unit: "1 ltr",
      case_qty: 12,
      trade_price_eur: 24.6,
      cat: "Dairy Alt",
    };
    expect(parseFeedRecord(raw, "row-0")).toEqual({
      ok: true,
      value: {
        id: "DW-55",
        title: "OATLY BARISTA OAT 1LTR",
        brand: "Oatly AB",
        size: "1 ltr",
        category: "Dairy Alt",
        price: { amount: 24.6, currency: "EUR", basis: "case", caseQty: 12 },
        url: null,
        extractedVia: "feed",
      },
    });
  });

  it("finds fields through synonyms and normalises key spelling", () => {
    const raw = { "Product Name": "Gold Blend", SKU: 123, Brand: "Barry's", "Pack-Size": "80s", Price: "€4.49" };
    expect(parseFeedRecord(raw, "row-1")).toMatchObject({
      ok: true,
      value: { id: "123", title: "Gold Blend", brand: "Barry's", size: "80s", price: { amount: 4.49, basis: "unit" } },
    });
  });

  it("reads currency from an explicit field, then a key suffix, then defaults to EUR", () => {
    const price = (raw: object): unknown => (parseFeedRecord({ title: "x", ...raw }, "r") as { value: { price: unknown } }).value.price;
    expect(price({ price: 2, currency: "gbp" })).toEqual({ amount: 2, currency: "GBP", basis: "unit" });
    expect(price({ price_gbp: 2 })).toEqual({ amount: 2, currency: "GBP", basis: "unit" });
    expect(price({ price: 2 })).toEqual({ amount: 2, currency: "EUR", basis: "unit" });
  });

  it("ignores non-positive or fractional case quantities", () => {
    for (const case_qty of [0, -3, 1.5, "lots"]) {
      expect(parseFeedRecord({ title: "x", price: 2, case_qty }, "r")).toMatchObject({ value: { price: { basis: "unit" } } });
    }
  });

  it("skips unusable values and falls through to later synonyms", () => {
    const raw = { title: "  ", name: "Real Name", brand: { evil: true }, manufacturer: "Maker", price: "n/a" };
    expect(parseFeedRecord(raw, "row-9")).toEqual({
      ok: true,
      value: {
        id: "row-9",
        title: "Real Name",
        brand: "Maker",
        size: null,
        category: null,
        price: null,
        url: null,
        extractedVia: "feed",
      },
    });
  });

  it.each([null, "string", 42, ["array"]])("rejects non-object record %j", (raw) => {
    expect(parseFeedRecord(raw, "r")).toEqual({ ok: false, message: "record is not an object" });
  });

  it.each([["category"], ["cat"], ["Product Type"], ["department"]])("reads the source category from %j", (key) => {
    expect(parseFeedRecord({ title: "x", [key]: "Snacks" }, "r")).toMatchObject({ value: { category: "Snacks" } });
  });

  it("rejects a record with no title", () => {
    expect(parseFeedRecord({ id: "1", brand: "x" }, "r")).toEqual({
      ok: false,
      message: "record has no recognisable title field",
    });
  });
});
