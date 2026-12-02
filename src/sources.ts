import { join } from "node:path";
import { parseCsvDocument, parseFeedDocument, parseFeedRecord } from "./formats/feed.ts";
import { extractFromHtml, type PageContext } from "./formats/htmlPage.ts";
import { parseHttpUrl, parseSitemap, sitemapHost, snapshotPathForUrl } from "./formats/sitemap.ts";
import { errorMessage, type FileSystem } from "./fs.ts";
import { extractWithLlm, type LlmPageExtractor } from "./llm/pageExtractor.ts";
import type { SourceResult, Warning } from "./types.ts";

/**
 * Sources are not special-cased: each one is one of three formats, detected from how the crawler stored its
 * snapshot (the storage contract the crawler and this matcher share):
 *
 *   <source>/feed-<date>.json                 json-feed   a product feed
 *   <source>/feed-<date>.csv                  csv-feed    a product feed with a header row
 *   <source>/snapshot-<date>/sitemap.xml      sitemap     sitemap plus the pages it lists, stored by URL path
 *   <source>/snapshot-<date>/*.html           html-pages  crawled product pages
 */
export type SourceFormat = "json-feed" | "csv-feed" | "sitemap" | "html-pages";

export interface SourceSpec {
  name: string;
  format: SourceFormat;
  /** The feed file, or the snapshot directory. */
  path: string;
}

async function tryListDir(fs: FileSystem, path: string): Promise<string[] | null> {
  try {
    return await fs.listDir(path);
  } catch {
    return null;
  }
}

export async function discoverSources(
  fs: FileSystem,
  root: string,
  date: string,
): Promise<{ specs: SourceSpec[]; warnings: Warning[] }> {
  const specs: SourceSpec[] = [];
  const warnings: Warning[] = [];
  const entries = (await tryListDir(fs, root)) ?? [];
  for (const name of [...entries].sort()) {
    if (name.startsWith(".")) continue;
    const children = await tryListDir(fs, join(root, name));
    if (children === null) continue; // a plain file such as known-brands.json
    const jsonFeed = `feed-${date}.json`;
    const csvFeed = `feed-${date}.csv`;
    const snapshot = `snapshot-${date}`;
    if (children.includes(jsonFeed)) {
      specs.push({ name, format: "json-feed", path: join(root, name, jsonFeed) });
    } else if (children.includes(csvFeed)) {
      specs.push({ name, format: "csv-feed", path: join(root, name, csvFeed) });
    } else if (children.includes(snapshot)) {
      const path = join(root, name, snapshot);
      const inner = (await tryListDir(fs, path)) ?? [];
      specs.push({ name, format: inner.includes("sitemap.xml") ? "sitemap" : "html-pages", path });
    } else {
      warnings.push({ source: name, ref: join(root, name), message: `no snapshot or feed for ${date}` });
    }
  }
  return { specs, warnings };
}

export async function loadSource(fs: FileSystem, spec: SourceSpec, llm: LlmPageExtractor): Promise<SourceResult> {
  const result: SourceResult = { listings: [], warnings: [] };
  const warn = (ref: string, message: string): void => {
    result.warnings.push({ source: spec.name, ref, message });
  };
  const read = async (path: string, ref: string): Promise<string | null> => {
    try {
      return await fs.readText(path);
    } catch (error) {
      warn(ref, `unreadable: ${errorMessage(error)}`);
      return null;
    }
  };
  const page = async (html: string, ref: string, ctx: PageContext): Promise<void> => {
    const structured = extractFromHtml(html, ctx);
    const parsed = structured.ok ? structured : await extractWithLlm(llm, html, ctx);
    if (parsed.ok) result.listings.push({ source: spec.name, ...parsed.value });
    else warn(ref, `${(structured as { message: string }).message}; ${parsed.message}`);
  };

  if (spec.format === "json-feed" || spec.format === "csv-feed") {
    const text = await read(spec.path, spec.path);
    if (text === null) return result;
    const doc = spec.format === "json-feed" ? parseFeedDocument(text) : parseCsvDocument(text);
    if (!doc.ok) {
      warn(spec.path, doc.message);
      return result;
    }
    doc.value.forEach((raw, i) => {
      const parsed = parseFeedRecord(raw, `row-${i}`);
      if (parsed.ok) result.listings.push({ source: spec.name, ...parsed.value });
      else warn(`records[${i}]`, parsed.message);
    });
  } else if (spec.format === "sitemap") {
    const xml = await read(join(spec.path, "sitemap.xml"), "sitemap.xml");
    const locs = xml === null ? [] : parseSitemap(xml);
    const host = sitemapHost(locs);
    for (const loc of locs) {
      if (parseHttpUrl(loc)?.hostname !== host) {
        warn(loc, `sitemap URL rejected: not on the source's host (${host ?? "none"})`);
        continue;
      }
      const path = snapshotPathForUrl(loc);
      if (path === null) {
        warn(loc, "sitemap URL rejected: not a plain path");
        continue;
      }
      const html = await read(join(spec.path, path), loc);
      if (html !== null) await page(html, loc, { fallbackId: path.replace(/\.html$/, ""), url: loc });
    }
  } else {
    const files = ((await tryListDir(fs, spec.path)) ?? []).filter((f) => f.endsWith(".html")).sort();
    for (const file of files) {
      const html = await read(join(spec.path, file), file);
      if (html !== null) await page(html, file, { fallbackId: file.replace(/\.html$/, ""), url: null });
    }
  }
  return result;
}

export async function loadAllSources(
  fs: FileSystem,
  root: string,
  date: string,
  llm: LlmPageExtractor,
): Promise<SourceResult> {
  const { specs, warnings } = await discoverSources(fs, root, date);
  const results = await Promise.all(specs.map((spec) => loadSource(fs, spec, llm)));
  return {
    listings: results.flatMap((r) => r.listings),
    warnings: [...warnings, ...results.flatMap((r) => r.warnings)],
  };
}
