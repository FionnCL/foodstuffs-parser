import { describe, expect, it, vi } from "vitest";
import type { FileSystem } from "../src/fs.ts";
import type { LlmPageExtractor } from "../src/llm/pageExtractor.ts";
import { stubPageExtractor } from "../src/llm/pageExtractor.ts";
import { discoverSources, loadAllSources, loadSource, type SourceSpec } from "../src/sources.ts";
import { memFs } from "./helpers.ts";

const D = "2026-10-02";
const page = (title: string, extra = "") => `<html><body><div data-sku="${title}"><h1>${title}</h1>${extra}</div></body></html>`;

describe("discoverSources", () => {
  it("detects each format from the snapshot layout and ignores files, hidden dirs and other dates", async () => {
    const fs = memFs({
      "root/known-brands.json": "[]",
      "root/.git/HEAD": "x",
      "root/feedy/feed-2026-10-02.json": "[]",
      "root/feedy/feed-2026-10-01.json": "[]",
      "root/csvy/feed-2026-10-02.csv": "title\nx",
      "root/both/feed-2026-10-02.json": "[]",
      "root/both/feed-2026-10-02.csv": "title\nx",
      "root/mapped/snapshot-2026-10-02/sitemap.xml": "<urlset/>",
      "root/paged/snapshot-2026-10-02/a.html": "",
      "root/stale/snapshot-2026-10-01/a.html": "",
    });
    expect(await discoverSources(fs, "root", D)).toEqual({
      specs: [
        // JSON wins when a source has both feeds
        { name: "both", format: "json-feed", path: "root/both/feed-2026-10-02.json" },
        { name: "csvy", format: "csv-feed", path: "root/csvy/feed-2026-10-02.csv" },
        { name: "feedy", format: "json-feed", path: "root/feedy/feed-2026-10-02.json" },
        { name: "mapped", format: "sitemap", path: "root/mapped/snapshot-2026-10-02" },
        { name: "paged", format: "html-pages", path: "root/paged/snapshot-2026-10-02" },
      ],
      warnings: [{ source: "stale", ref: "root/stale", message: `no snapshot or feed for ${D}` }],
    });
  });

  it("finds nothing under a missing root", async () => {
    expect(await discoverSources(memFs({}), "nowhere", D)).toEqual({ specs: [], warnings: [] });
  });

  it("treats an unlistable snapshot directory as html-pages with no pages", async () => {
    const fs: FileSystem = {
      readText: () => Promise.reject(new Error("no")),
      listDir: (p) =>
        p === "root" ? Promise.resolve(["s"]) : p === "root/s" ? Promise.resolve([`snapshot-${D}`]) : Promise.reject(new Error("EACCES")),
    };
    const { specs } = await discoverSources(fs, "root", D);
    expect(specs).toEqual([{ name: "s", format: "html-pages", path: `root/s/snapshot-${D}` }]);
    expect(await loadSource(fs, specs[0] as SourceSpec, stubPageExtractor)).toEqual({ listings: [], warnings: [] });
  });
});

describe("loadSource: json-feed", () => {
  const spec = { name: "feedy", format: "json-feed" as const, path: "f.json" };

  it("keeps good records and warns per bad record", async () => {
    const fs = memFs({ "f.json": JSON.stringify({ products: [{ id: "1", title: "Good" }, { id: "2" }, "junk"] }) });
    const result = await loadSource(fs, spec, stubPageExtractor);
    expect(result.listings).toMatchObject([{ source: "feedy", id: "1", title: "Good", extractedVia: "feed" }]);
    expect(result.warnings).toEqual([
      { source: "feedy", ref: "records[1]", message: "record has no recognisable title field" },
      { source: "feedy", ref: "records[2]", message: "record is not an object" },
    ]);
  });

  it("loads a CSV feed through the same record parser", async () => {
    const csv = [
      "\ufeffSKU,Product Name,Manufacturer,Pack Size,Case Qty,Trade Price EUR,Category",
      'DW-55,"OATLY BARISTA OAT, 1LTR",Oatly AB,1 ltr,12,24.60,Dairy Alt',
      "DW-56,,Barry's Tea Ltd,80s,6,21.00,Hot Bev",
      "",
    ].join("\n");
    const csvSpec = { name: "csvy", format: "csv-feed" as const, path: "f.csv" };
    const result = await loadSource(memFs({ "f.csv": csv }), csvSpec, stubPageExtractor);
    expect(result.listings).toEqual([
      {
        source: "csvy",
        id: "DW-55",
        title: "OATLY BARISTA OAT, 1LTR",
        brand: "Oatly AB",
        size: "1 ltr",
        category: "Dairy Alt",
        price: { amount: 24.6, currency: "EUR", basis: "case", caseQty: 12 },
        url: null,
        extractedVia: "feed",
      },
    ]);
    expect(result.warnings).toEqual([{ source: "csvy", ref: "records[1]", message: "record has no recognisable title field" }]);
  });

  it("warns once for a malformed CSV feed", async () => {
    const csvSpec = { name: "csvy", format: "csv-feed" as const, path: "f.csv" };
    const result = await loadSource(memFs({ "f.csv": 'a,b\n"unterminated,1' }), csvSpec, stubPageExtractor);
    expect(result.warnings).toMatchObject([{ ref: "f.csv", message: expect.stringMatching(/not valid CSV/) }]);
  });

  it("warns once for an unreadable or malformed feed", async () => {
    const missing = await loadSource(memFs({}), spec, stubPageExtractor);
    expect(missing.warnings).toEqual([{ source: "feedy", ref: "f.json", message: "unreadable: ENOENT: f.json" }]);
    const broken = await loadSource(memFs({ "f.json": "{" }), spec, stubPageExtractor);
    expect(broken.warnings).toMatchObject([{ ref: "f.json", message: expect.stringMatching(/not valid JSON/) }]);
  });
});

describe("loadSource: sitemap", () => {
  const spec = { name: "mapped", format: "sitemap" as const, path: "snap" };
  const sitemap = (...locs: string[]) => `<urlset>${locs.map((l) => `<url><loc>${l}</loc></url>`).join("")}</urlset>`;

  it("loads each listed page from its URL path, with the URL attached", async () => {
    const fs = memFs({
      "snap/sitemap.xml": sitemap("https://b.example/products/mango"),
      "snap/products/mango.html": `<script type="application/ld+json">{"@type":"Product","name":"Mango"}</script>`,
      "snap/products/unlisted.html": page("Unlisted"),
    });
    const result = await loadSource(fs, spec, stubPageExtractor);
    expect(result).toEqual({
      listings: [
        {
          source: "mapped",
          id: "products/mango",
          title: "Mango",
          brand: null,
          size: null,
          category: null,
          price: null,
          url: "https://b.example/products/mango",
          extractedVia: "json-ld",
        },
      ],
      warnings: [],
    });
  });

  it("warns for unsafe URLs, pages not captured, and a missing sitemap", async () => {
    const fs = memFs({ "snap/sitemap.xml": sitemap("https://b.example/../../etc/passwd", "https://b.example/products/gone") });
    expect((await loadSource(fs, spec, stubPageExtractor)).warnings).toEqual([
      { source: "mapped", ref: "https://b.example/../../etc/passwd", message: "sitemap URL rejected: not a plain path" },
      { source: "mapped", ref: "https://b.example/products/gone", message: "unreadable: ENOENT: snap/products/gone.html" },
    ]);
    expect((await loadSource(memFs({}), spec, stubPageExtractor)).warnings).toEqual([
      { source: "mapped", ref: "sitemap.xml", message: "unreadable: ENOENT: snap/sitemap.xml" },
    ]);
  });

  it("rejects entries on another host (regression: they became phishing links in the output)", async () => {
    const fs = memFs({
      "snap/sitemap.xml": sitemap(
        "https://b.example/products/mango",
        "https://evil.example/products/ginger",
        "https://b.example/products/raspberry",
        "javascript:alert(1)",
      ),
      "snap/products/mango.html": page("Mango"),
      "snap/products/ginger.html": page("Ginger"),
      "snap/products/raspberry.html": page("Raspberry"),
    });
    const result = await loadSource(fs, spec, stubPageExtractor);
    expect(result.listings.map((l) => l.url)).toEqual([
      "https://b.example/products/mango",
      "https://b.example/products/raspberry",
    ]);
    expect(result.warnings).toEqual([
      { source: "mapped", ref: "https://evil.example/products/ginger", message: "sitemap URL rejected: not on the source's host (b.example)" },
      { source: "mapped", ref: "javascript:alert(1)", message: "sitemap URL rejected: not on the source's host (b.example)" },
    ]);
  });

  it("rejects everything when the sitemap has no usable http(s) URL", async () => {
    const fs = memFs({ "snap/sitemap.xml": sitemap("javascript:alert(1)") });
    expect((await loadSource(fs, spec, stubPageExtractor)).warnings).toEqual([
      { source: "mapped", ref: "javascript:alert(1)", message: "sitemap URL rejected: not on the source's host (none)" },
    ]);
  });
});

describe("loadSource: html-pages", () => {
  const spec = { name: "paged", format: "html-pages" as const, path: "snap" };

  it("loads .html files in name order, using the file name as fallback id", async () => {
    const fs = memFs({
      "snap/b.html": "<title>Bravo | Shop</title>",
      "snap/a.html": page("Alpha"),
      "snap/notes.txt": "ignored",
    });
    const result = await loadSource(fs, spec, stubPageExtractor);
    expect(result.listings.map((l) => [l.id, l.title])).toEqual([["Alpha", "Alpha"], ["b", "Bravo"]]);
    expect(result.warnings).toEqual([]);
  });

  it("falls back to the LLM extractor only when structured extraction fails", async () => {
    const llm: LlmPageExtractor & { extract: ReturnType<typeof vi.fn> } = {
      extract: vi.fn(() =>
        Promise.resolve({ title: "Rescued", brand: null, size: null, category: null, price: null, currency: null }),
      ),
    };
    const fs = memFs({ "snap/good.html": page("Good"), "snap/odd.html": "<p>Rescued Bar 55g</p>" });
    const result = await loadSource(fs, spec, llm);
    expect(result.listings.map((l) => [l.id, l.title, l.extractedVia])).toEqual([
      ["Good", "Good", "dom-heuristic"],
      ["odd", "Rescued", "llm"],
    ]);
    expect(llm.extract).toHaveBeenCalledTimes(1);
  });

  it("reports both failures when structured extraction and the LLM both fail", async () => {
    const fs = memFs({ "snap/odd.html": "<p>nothing</p>" });
    expect((await loadSource(fs, spec, stubPageExtractor)).warnings).toEqual([
      { source: "paged", ref: "odd.html", message: "no product title found on page; LLM extraction returned nothing" },
    ]);
  });

  it("warns for a page that cannot be read", async () => {
    const fs: FileSystem = { listDir: () => Promise.resolve(["x.html"]), readText: () => Promise.reject("disk on fire") };
    expect((await loadSource(fs, spec, stubPageExtractor)).warnings).toEqual([
      { source: "paged", ref: "x.html", message: "unreadable: disk on fire" },
    ]);
  });
});

describe("loadAllSources", () => {
  it("combines listings and discovery and load warnings from every source", async () => {
    const fs = memFs({
      "r/one/feed-2026-10-02.json": '[{"title":"A"}]',
      "r/two/snapshot-2026-10-02/x.html": page("B"),
      "r/three/feed-2026-10-02.json": "nope",
      "r/four/other.txt": "",
    });
    const result = await loadAllSources(fs, "r", D, stubPageExtractor);
    expect(result.listings.map((l) => `${l.source}:${l.title}`).sort()).toEqual(["one:A", "two:B"]);
    expect(result.warnings.map((w) => w.source)).toEqual(["four", "three"]);
  });
});
