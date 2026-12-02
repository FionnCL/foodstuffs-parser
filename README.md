# Talio take-home: product matching CLI

- [`DESIGN.md`](DESIGN.md): the production design. This is the main deliverable.
- `src/`: a TypeScript CLI that groups the 2026-10-02 snapshot into canonical products across all three sources,
  marks pack variants, and matches brands to `known-brands.json` or flags them as unknown.

## Run it

### With Docker (recommended: nothing else to install)

Requires only Docker. The image pins Node 24 and pnpm 10.33, installs from the lockfile, and contains the fixtures.

```bash
docker build -t talio-match .

docker run --rm talio-match                          # match 2026-10-02 -> JSON on stdout, summary on stderr
docker run --rm talio-match > out.json               # save the result
docker run --rm talio-match --date 2026-10-01        # any CLI flag works as-is
docker run --rm talio-match --help

# your own fixtures: mount a folder laid out like fixtures/ (with known-brands.json at its root)
docker run --rm -v "$PWD/fixtures:/data:ro" talio-match --fixtures /data

# typecheck + lint + all tests with the 100% coverage gate
docker run --rm --entrypoint pnpm talio-match check
```

The container runs as an unprivileged user, and exit codes are passed through: 0 means success, 1 means a
failure such as missing data, and 2 means bad arguments.

### Locally

Requires Node ≥ 22.18, which runs `.ts` files directly, so there is no build step. pnpm is the package manager:
run `corepack enable` once to get the version pinned in `package.json`.

```bash
pnpm install
pnpm match                                    # fixtures/, 2026-10-02 -> JSON on stdout, summary on stderr
pnpm match --date 2026-10-01
pnpm match --fixtures fixtures --date 2026-10-01
pnpm match --help
```

```
22 listings -> 12 products (2 variant listings), 2 unknown brands, 0 for review, 0 warnings
  brand-c-wildbay: 4 listings (json-ld 4), 0 warnings
  retailer-a-freshcart: 10 listings (dom-heuristic 10), 0 warnings
  retailer-b-dublinwholesale: 8 listings (feed 8), 0 warnings
```

The output has these parts:

- `sources`: per-source health, meaning listing count, warnings, and how listings were extracted. A source that
  quietly stops yielding, or drops from `json-ld` to `dom-heuristic`, shows up here.
- `products`: each canonical product with its listings and the source category labels seen for it (`categories`).
  Each listing has a `role` of `base` or `variant`, a `variantKind` of `multipack` or `pack-size` for variants, a
  normalised `pack`, the source's raw `category`, a `price` with its basis (`unit`, or `case` for trade prices), and
  `extractedVia`.
- `unknownBrands`
- `review`: ambiguous pairs that the stubbed LLM adjudicator declined to decide.
- `warnings`

## Tests

```bash
docker run --rm --entrypoint pnpm talio-match check   # the same gate, in Docker
pnpm test     # vitest + v8 coverage; fails below 100% lines/branches/functions/statements, per file
pnpm check    # typecheck (strict, noUncheckedIndexedAccess) + eslint (typescript-eslint strict) + tests
```

There are 445 tests, and coverage is enforced at 100% **per file**. The only exclusion is `src/bin.ts`, a two-line
process shim that an end-to-end test runs as a real `node` child process. Coverage is a floor, not the goal. The
suite is designed to catch wrong behaviour, not just to execute lines:

- **Golden test on the real fixtures** (`test/fixtures.golden.test.ts`). The expected groupings are written out by
  hand from reading the data, so the test states what "correct" means. A snapshot sits on top only as a tripwire.
- **Adversarial cases:**
  - Keogh's flavours stay apart.
  - The Oatly 6×1L case is a multipack, but the distributor's `case_qty` is not a variant.
  - Barry's 250g against 80 bags is not a conflict.
  - Gold Blend against Gold Blend Decaf goes to review.
  - The injected instructions in `fc-1011` change nothing.
  - Sitemap URLs that try path traversal (including percent-encoded `..`), use a non-http scheme, or point at
    another host are rejected.
- **Messy real-world input, each with a regression test:**
  - Prices with thousands separators in Irish, German, French and Swiss formats (`€1,299.00`, `1.299,00 €`,
    `1 299,00 €`, `1’299.00`).
  - `Was €3.49 Now €2.79`, and was/RRP/struck-through/per-kg price elements, are never taken as the shelf price.
  - Multi-buys (`2 for €5` → €2.50 each), and priceless deals (`3 for 2` → no price rather than a wrong one).
  - Reversed and worded multipacks: `330ml x 4`, `Pack of 4`, `Case of six`.
- **Property-based tests** (fast-check):
  - Matching, clustering and variant assignment give identical output for any input order.
  - Similarity is symmetric and bounded.
  - Normalisers are idempotent.
  - Any amount formatted by five locales' currency formatters parses back exactly. This test found the Swiss
    apostrophe separator.
  - Every spelling of a multipack (`4 x 330ml`, `330ml x 4`, `Pack of 4 330ml`, …) parses identically.
  - `cleanText` never emits control characters.
  - `formatPack` and `parsePack` round-trip.
- **Resilience:** a fixture where a site has been "redesigned" (different class names, no `h1`, a different SKU
  attribute) still extracts correctly. Malformed JSON-LD, feeds and sitemaps produce warnings, never crashes.
  LLM output that fails the schema is rejected.

## How it works

| Stage | File | Approach |
|---|---|---|
| Discover sources | `src/sources.ts` | Each fixture sub-directory is a source. Its format is detected from the snapshot layout: `feed-<date>.json`, `feed-<date>.csv`, `snapshot-<date>/sitemap.xml`, or `snapshot-<date>/*.html`. There is **no code for any particular source**. |
| Extract | `src/formats/` | JSON and CSV feeds: field-name synonyms. HTML: JSON-LD, then microdata, then generic DOM heuristics, then a stubbed LLM fallback (`src/llm/pageExtractor.ts`). |
| Normalise | `src/normalize/` | Pack-size grammar, brand alias index, descriptor tokens (brand, size and stopwords removed, abbreviations expanded). |
| Match | `src/match/` | Brand blocking, then containment and Dice scoring with guards, then union-find. The review band goes to a stubbed `MatchAdjudicator` that always answers "unsure". Pack groups decide base and variants. |

Parsing is deterministic wherever the input is a small closed grammar (sizes, prices, brand aliases). There, rules
are free, exact and testable, and an LLM only adds cost and risk. Both LLM steps sit behind interfaces with stubs,
as the brief asks. `DESIGN.md` explains where the real models would go.

## Assumptions

- **Snapshot layout is the crawler's storage contract.** Sitemap pages are stored by URL path
  (`/products/wb-mango` → `products/wb-mango.html`). Pages not listed in the sitemap are ignored.
- **Distributor `unit` is the sellable unit, and `case_qty` is units per trade case.** So `trade_price_eur` is a
  case price, and a case is not a multipack variant. FreshCart's "6x1L Case", sold as one shelf item, *is* a variant.
- **A different pack of the same product is a variant, not a separate product.** The base is the single-unit pack
  sold by the most sources.
- **Every listing is food or drink.** The word lists, units and abbreviations are F&B-specific:
  - **Contents counted inside one unit:** tea bags, capsules, eggs, slices.
  - **Containers that make a multipack:** "6 cans".
  - **Imperial sizes:** oz is weight, fl oz is the UK fluid ounce.
  - **Trade abbreviations:** CHKN, YOG, NAT.
  - **Category and format nouns** that never justify a match alone: crisps, pudding, juice, slices.
  - **Variant words** that keep two listings out of an automatic merge: decaf, zero, semi-skimmed, alcohol-free,
    vegan, sparkling or still, mini.

  "Organic" is deliberately not a variant word: distributors drop it from titles of wholly-organic brands such as
  Glenisk, and would otherwise force those pairs into review. Filtering out non-F&B listings is a pipeline step in
  `DESIGN.md`, not something the CLI does.
- **Currency defaults to EUR** when a source gives neither a symbol nor a currency field.
- **A multi-buy is reported as its effective unit price** (`2 for €5` → 2.50). A deal with no price in it
  (`3 for 2`) gives no price rather than a wrong one. A separate shelf-price element is preferred when the page has one.
- **A sitemap is about one host:** the most common host among its URLs. In production the source registry holds the
  domain. Entries on other hosts, and non-http(s) URLs, are rejected with a warning.
- **Category is passed through raw** (`Dairy Alt`, `Soft Drinks`), from feeds, JSON-LD and microdata. Mapping it to
  Talio's taxonomy is the LLM normalisation step in `DESIGN.md`, and is out of scope for the CLI, as is the
  customer-relevance scoring that uses it.
- **Dietary claims are not extracted by the CLI.** They live in free-text descriptions ("Vegan", "Organic",
  "Contains oats"), which the CLI deliberately never reads. `DESIGN.md` extracts them with an LLM that has to quote
  its evidence, which is verified against the page.
- **Barry's "250g" and "80s" describe the same box**, so packs only conflict on a dimension that both sides know.
- **Descriptions are never read.** They add little for matching and are where the injected instructions are.
  Production uses them only through the evidence-checked LLM step described in `DESIGN.md`.
- **Brand matching is exact after normalisation, with no fuzzy matching.** A wrong brand merge is worse than an
  unknown-brand flag.
- **Day-to-day diffing, crawling, the database, relevance scoring and alerts are out of scope**, as the brief says.

## What I'd do next

1. **Sitemap index files** (`<sitemapindex>`), a small addition to `src/formats/sitemap.ts`.
2. **GTIN/EAN as a hard match key** when present.
3. **Incremental matching against stored canonical products**, with stable IDs, instead of re-clustering a snapshot.
4. **A labelled pair set from human review decisions,** to tune `MATCH_THRESHOLD` and `REVIEW_THRESHOLD`, and to
   grow the F&B word lists (category nouns, variant words, trade abbreviations) from real disagreements instead
   of intuition.
5. **A chaining guard:** flag clusters with two different SKUs from one source at the same pack size.
6. **Unit-price normalisation** (case price ÷ case quantity, price per litre or kg), so prices are comparable across
   retail and trade sources.
7. **Mutation testing (Stryker) on `src/match` and `src/normalize`,** to measure how well the tests detect changes
   in behaviour, beyond coverage.

## Time spent and AI use

> **TODO (candidate):** fill in your actual time.

- **Time:** about _N_ hours.
- **AI tools:** Claude Code (Claude Opus 5.5), used for planning, writing the CLI and tests, drafting `DESIGN.md`,
  and checking current Claude pricing for the cost estimate.
- **A correction I had to make:** Claude's first version had one adapter per source (FreshCart, Dublin Wholesale,
  Wild Bay). That works for three fixtures but is the wrong shape for 2,000 sources. I had it rebuild ingestion
  around the three **formats**, with generic extraction chains and no source-specific code. The same matcher then
  produced identical results on the fixtures, which the golden test confirms.
