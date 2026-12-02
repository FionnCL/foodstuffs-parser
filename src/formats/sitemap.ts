import * as cheerio from "cheerio";
import { cleanText } from "../text.ts";

export function parseSitemap(xml: string): string[] {
  const $ = cheerio.load(xml, { xml: true });
  return $("url > loc")
    .map((_, el) => cleanText($(el).text()))
    .get()
    .filter((loc): loc is string => loc !== null);
}

/** An http(s) URL, or null: no javascript:, data:, file: or anything else that could end up as a digest link. */
export function parseHttpUrl(loc: string): URL | null {
  try {
    const url = new URL(loc);
    return url.protocol === "http:" || url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

/**
 * The host a sitemap is about: the most common host among its URLs (ties go to the first seen). In production the
 * source registry holds the domain; here it is inferred. Entries on any other host are rejected, because sitemap
 * URLs become links in customer digests and an injected entry would otherwise be a phishing link with our name on it.
 */
export function sitemapHost(locs: readonly string[]): string | null {
  const counts = new Map<string, number>();
  for (const loc of locs) {
    const host = parseHttpUrl(loc)?.hostname;
    if (host !== undefined) counts.set(host, (counts.get(host) ?? 0) + 1);
  }
  let best: string | null = null;
  for (const [host, n] of counts) if (best === null || n > (counts.get(best) as number)) best = host;
  return best;
}

const SAFE_SEGMENT = /^[a-z0-9][a-z0-9._-]*$/i;

/**
 * Where the crawler stored a sitemap URL's page inside the snapshot: /products/wb-mango -> products/wb-mango.html.
 * Sitemap URLs are untrusted and become file paths, so only plain path segments are accepted (no "..", no
 * encoded slashes, nothing absolute).
 */
export function snapshotPathForUrl(loc: string): string | null {
  // URL parsing silently resolves (encoded) dot segments, so check the raw string first.
  if (/(?:^|\/)(?:\.|%2e){1,2}(?:[/?#]|%2f|$)/i.test(loc)) return null;
  const url = parseHttpUrl(loc);
  if (url === null) return null;
  const pathname = url.pathname;
  const segments = pathname.split("/").filter(Boolean);
  if (segments.length === 0 || !segments.every((s) => SAFE_SEGMENT.test(s))) return null;
  const path = segments.join("/");
  return path.endsWith(".html") ? path : `${path}.html`;
}
