import { join } from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import { errorMessage, nodeFs, type FileSystem } from "./fs.ts";
import { stubAdjudicator, type MatchAdjudicator } from "./llm/adjudicator.ts";
import { stubPageExtractor, type LlmPageExtractor } from "./llm/pageExtractor.ts";
import { BrandIndex, KnownBrandSchema } from "./normalize/brand.ts";
import { matchListings } from "./pipeline.ts";
import { loadAllSources } from "./sources.ts";

export interface Writer {
  write(chunk: string): unknown;
}

export interface CliDeps {
  fs: FileSystem;
  stdout: Writer;
  stderr: Writer;
  adjudicator: MatchAdjudicator;
  pageExtractor: LlmPageExtractor;
}

export const defaultDeps = (): CliDeps => ({
  fs: nodeFs,
  stdout: process.stdout,
  stderr: process.stderr,
  adjudicator: stubAdjudicator,
  pageExtractor: stubPageExtractor,
});

export const EXIT_OK = 0;
export const EXIT_FAILURE = 1;
export const EXIT_USAGE = 2;

const USAGE = `Usage: talio-match [--fixtures <dir>] [--date <YYYY-MM-DD>]

Groups the listings in one daily snapshot into canonical products, marks pack variants,
and matches brands against <fixtures>/known-brands.json. Prints JSON to stdout.

Every sub-directory of <fixtures> is a source; its format (json-feed, csv-feed,
sitemap or html-pages) is detected from the snapshot layout, so new sources need no code.

  --fixtures <dir>   fixtures root (default: ./fixtures)
  --date <date>      snapshot date (default: 2026-10-02)
  -h, --help         show this help
`;

export async function run(argv: readonly string[], deps: CliDeps): Promise<number> {
  let values: { fixtures: string; date: string; help: boolean };
  try {
    ({ values } = parseArgs({
      // `pnpm match -- --date X` forwards the literal "--"; npm strips it. Accept both.
      args: argv[0] === "--" ? argv.slice(1) : [...argv],
      options: {
        fixtures: { type: "string", default: "fixtures" },
        date: { type: "string", default: "2026-10-02" },
        help: { type: "boolean", short: "h", default: false },
      },
      strict: true,
      allowPositionals: false,
    }));
  } catch (error) {
    deps.stderr.write(`${errorMessage(error)}\n\n${USAGE}`);
    return EXIT_USAGE;
  }
  if (values.help) {
    deps.stdout.write(USAGE);
    return EXIT_OK;
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(values.date)) {
    deps.stderr.write(`Invalid --date "${values.date}": expected YYYY-MM-DD\n\n${USAGE}`);
    return EXIT_USAGE;
  }

  let brands: BrandIndex;
  try {
    const raw: unknown = JSON.parse(await deps.fs.readText(join(values.fixtures, "known-brands.json")));
    brands = new BrandIndex(z.array(KnownBrandSchema).parse(raw));
  } catch (error) {
    deps.stderr.write(`Cannot load known brands: ${errorMessage(error)}\n`);
    return EXIT_FAILURE;
  }

  const { listings, warnings } = await loadAllSources(deps.fs, values.fixtures, values.date, deps.pageExtractor);
  if (listings.length === 0) {
    deps.stderr.write(`No listings found for ${values.date} under ${values.fixtures}\n`);
    for (const w of warnings) deps.stderr.write(`  ${w.source} ${w.ref}: ${w.message}\n`);
    return EXIT_FAILURE;
  }

  const result = await matchListings(listings, brands, deps.adjudicator, warnings);
  deps.stdout.write(`${JSON.stringify({ snapshot: values.date, ...result }, null, 2)}\n`);
  const s = result.summary;
  deps.stderr.write(
    `${s.listings} listings -> ${s.products} products (${s.variantListings} variant listings), ` +
      `${s.unknownBrands} unknown brands, ${s.reviewItems} for review, ${result.warnings.length} warnings\n`,
  );
  for (const [name, stats] of Object.entries(result.sources)) {
    const via = Object.entries(stats.extractedVia).map(([method, n]) => `${method} ${n}`).join(", ") || "none";
    deps.stderr.write(`  ${name}: ${stats.listings} listings (${via}), ${stats.warnings} warnings\n`);
  }
  return EXIT_OK;
}
