import { describe, expect, it } from "vitest";
import { parseHttpUrl, parseSitemap, sitemapHost, snapshotPathForUrl } from "../../src/formats/sitemap.ts";

describe("parseSitemap", () => {
  it("reads every <loc>, trimmed, skipping empty ones", () => {
    const xml = `<?xml version="1.0"?>
      <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
        <url><loc> https://x.example/products/a </loc><lastmod>2026-10-02</lastmod></url>
        <url><loc></loc></url>
        <url><loc>https://x.example/products/b</loc></url>
      </urlset>`;
    expect(parseSitemap(xml)).toEqual(["https://x.example/products/a", "https://x.example/products/b"]);
  });

  it("returns nothing for garbage", () => {
    expect(parseSitemap("not xml at all")).toEqual([]);
  });
});

describe("snapshotPathForUrl", () => {
  it.each([
    ["https://wildbay.example/products/wb-mango", "products/wb-mango.html"],
    ["https://wildbay.example/products/wb-mango/", "products/wb-mango.html"],
    ["https://x.example/p/item.html", "p/item.html"],
    ["https://x.example/p/item?ref=sitemap#top", "p/item.html"],
  ])("%j -> %j", (loc, expected) => {
    expect(snapshotPathForUrl(loc)).toBe(expected);
  });

  it.each([
    "not a url",
    "https://x.example/",
    "https://x.example/products/%2e%2e/%2e%2e/etc/passwd",
    "https://x.example/products/..%2Fsecret",
    "https://x.example/products/.hidden",
    "https://x.example/products/a%20b",
    "https://x.example/products/../secret",
    "https://x.example/products/./a",
    "https://x.example/products/%2E%2E",
    "https://x.example/products/..?q=1",
    // regression: non-http schemes must never become digest links
    "javascript:alert(1)",
    "data:text/html,<script>x()</script>",
    "file:///etc/passwd",
    "ftp://x.example/products/a",
  ])("rejects unsafe or unusable URL %j", (loc) => {
    expect(snapshotPathForUrl(loc)).toBeNull();
  });
});

describe("parseHttpUrl", () => {
  it("accepts only http and https", () => {
    expect(parseHttpUrl("http://x.example/a")?.hostname).toBe("x.example");
    expect(parseHttpUrl("HTTPS://X.example/a")?.hostname).toBe("x.example");
    expect(parseHttpUrl("javascript:alert(1)")).toBeNull();
    expect(parseHttpUrl("not a url")).toBeNull();
  });
});

describe("sitemapHost", () => {
  it("is the most common http(s) host, ties going to the first seen", () => {
    expect(sitemapHost(["https://a.example/1", "https://b.example/1", "https://b.example/2"])).toBe("b.example");
    expect(sitemapHost(["https://a.example/1", "https://b.example/1"])).toBe("a.example");
    expect(sitemapHost(["javascript:x", "https://a.example/1"])).toBe("a.example");
  });

  it("is null when no URL is usable", () => {
    expect(sitemapHost([])).toBeNull();
    expect(sitemapHost(["javascript:x", "nope"])).toBeNull();
  });
});
