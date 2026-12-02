# Foreword

The matching and deduplication section covers the actual CLI tool, which is the only functional part of this project. Additionally, the Considerations section covers a few of the decisions around implementation that I encountered when developing this application using Claude CLI. My main methodology for Agentic Engineering was fully fledged, Test Driven Development. This includes 100% Code Coverage enforcement, and 440+ tests! This ensures that less time needs to be spent reviewing actual code, and more time can be spent reviewing the results, and test content to determine the correctness and reliability of the program. Other than the two sections mentioned above, the rest of this document hypothesises how this program would be used in a larger, production setting. It is assumed the output of this web-crawler would be paired with a scheduler, an LLM, alongside other infrastructure to send this analysis to any users in the form of a digest. Realistically, the output data from this CLI could also be utilised by an LLM to detect possible trends in the market by comparing the volume of a certain product across several days/weeks.

# New-product detection: design

Every night we read about 2,000 retailer, distributor and brand sources. We find listings we haven't seen before,
decide whether each is a **new product** or a **new listing of a known product**, and tell each customer's sales
team about the ones that matter to them, before 07:00 Irish time. Four decisions shape the design:

1. **Parsers are written per format, not per site.** Feeds, HTML pages, and sitemaps plus pages are the only
   formats we can rely on. Extraction tries structured data first, then generic page conventions, then an LLM.
   Per-site selectors are an optional override, which keeps 2,000 sources maintainable when layouts change.
2. **Matching is deterministic first.** Explainable scoring within each brand decides the clear cases for free.
   An LLM sees only the ambiguous band, and a human sees only what the LLM is unsure about.
3. **Raw responses are kept** in S3, keyed by content hash. Parsers can be re-run without re-crawling, and
   unchanged pages cost nothing downstream.
4. **Scraped text is data, never instructions.** It never reaches a model with tools, and every model output is
   checked against a closed schema.

```mermaid
flowchart LR
  REG[(Source registry)] -->|00:00 Europe/Dublin| Q[[SQS]]
  Q --> F[Fetchers on Fargate<br/>HTTP / Playwright]
  F <-->|per-domain token bucket| PG[(Supabase Postgres)]
  F -->|raw bytes| S3[(S3)]
  F -->|new or changed| X[Extract<br/>feed / JSON-LD / microdata / DOM / LLM]
  X --> M[Match<br/>brand, GTIN, score, LLM band]
  M --> PG
  M -.->|unsure| HR[Human review]
  PG --> D[Relevance, digest, alerts<br/>06:45]
```

## Crawling

A **source registry** row holds each source's format, entry points, domain, rendering needs and request budget,
so onboarding a source is a row, not code. Discovery diffs each feed or sitemap against yesterday's, using
`lastmod` and ETags. A typical night is 2,000 discovery fetches plus 2.5k–10k new pages and the changed ones. A
rotating 1/14 of all pages is re-verified each night to catch silent changes and delistings.

Fetchers are ECS Fargate workers on SQS, using plain HTTP. Playwright is used only for sources flagged as needing
it, because most single-page apps still ship JSON-LD or call a JSON API we can request directly. Rate limits are a
per-domain token bucket held as a Postgres row. A worker without a token re-queues its message with a delay, and
403 and 429 responses lower that domain's rate. Matching finishes by about 05:30 and digests go out at 06:45. A
slow source never holds the digest back: its results roll into the next day, and it is marked as degraded.

## Detecting new products

A listing's identity is `(source, source_sku)`, falling back to its URL. An unseen listing is either a **new
product** (it matches nothing, e.g. a competitor launch) or a **new distribution** (a known product at a new
retailer). Both are alerted.

A false merge hides a launch. A false split sends a false "new product" alert, which erodes trust. So merges are
precision-first, and a *new product* alert must also pass a looser check against the whole catalogue before it
is sent.

Three guards stop ordinary churn from looking like launches:
- A source producing more than about 5× its usual number of new listings (a re-platform) has its alerts
  quarantined.
- A listing is delisted only after 3 missed crawls.
- A returning seasonal product matches its old self in the catalogue, so it isn't alerted as new.

**Because we only cover F&B:**
- Only F&B entry points are crawled, and the taxonomy step drops anything else.
- EAN-13 barcodes are near-universal and match exactly.
- Retailer own-label ranges are tracked as brands.
- Loose or weighed produce never triggers launch alerts.

## Extraction and normalisation

The extraction chain is: feed fields (matched by field-name synonyms), JSON-LD, microdata, generic DOM heuristics,
then an LLM. Each listing records which step produced it (`extractedVia`). Every heuristic candidate is validated,
so a "price" element must actually parse as a price. Packs, prices and brand aliases are parsed deterministically,
because rules there are free, exact and testable. That covers F&B units and counts, European number formats,
was/now and multi-buy prices, and per-case trade prices.

**Claude Haiku 4.5**, with structured output, does what rules can't:
- maps new products into Talio's taxonomy,
- extracts dietary claims,
- extracts the attributes relevance needs: origin, price tier, pack format and occasion.

Every claim must quote text that we verify is on the page. The model sees only visible text, has no tools, and
can't set IDs, brands or scores, so an injection like the one in `fc-1011` can do at most one wrong field. Only
http(s) links on the source's own domain can reach a digest.

## Matching and deduplication (the core)

The CLI implements this. On the fixtures, 22 listings become 12 products: both multipacks are marked as
variants, both unknown brands are flagged, and nothing goes to review.

1. **Brand.** The name is normalised (case, accents, punctuation, `&`, "Ltd/Co./AB") and looked up exactly in the
   alias table, falling back to the start of the title. There is deliberately **no fuzzy matching**: merging two
   companies' products is worse than flagging an unknown brand. An LLM suggests aliases for unknown brands, and a
   person confirms them.
2. **GTIN**, when present, decides the match outright.
3. **Blocking.** Listings are compared only within a brand. For large brands, pgvector neighbours over title
   embeddings narrow the candidates.
4. **Scoring.** We compare descriptor tokens: the title minus brand, size, pack words and stopwords, with F&B
   trade abbreviations expanded (NAT → natural) and plurals folded. The score is containment plus Dice overlap,
   because distributor titles are abbreviated subsets of retail ones. Two guards stop over-merging:
   - F&B category nouns alone ("crisps", "pudding") never match. This keeps Keogh's flavours apart.
   - A variant word on one side only ("decaf", "semi-skimmed", "alcohol-free") caps the score below the merge
     line.
5. **Decision bands.**
   - **≥0.75:** merge.
   - **0.5–0.75:** **Claude Sonnet 5.5** answers `same`, `different` or `unsure`, and `unsure` goes to a human.
   - **Below 0.5:** keep separate.

   Confident merges run first, so the LLM is never asked about pairs that are already joined.
6. **Variants.** Union-find forms the clusters, and listings with equivalent packs group together. Packs are
   compared dimension by dimension, so Barry's "250g" and "80 bags" agree. The single-unit group sold by the most
   sources is the base. Other groups are `multipack` or `pack-size` variants. A distributor's case quantity is a
   trade fact, not a variant.

**Known weakness:** union-find can chain A≈B≈C into one cluster. A check flags clusters with two SKUs from one
source at the same pack size.

**How we'd know something is wrong:** per-source health goes to CloudWatch alarms. It covers yield against the
trailing median, the extraction-method mix (a source dropping from `json-ld` to `dom-heuristic` overnight means a
layout change), new-listing spikes, LLM schema failures, review-queue age and the 07:00 delivery SLO. Each digest's
footer names degraded sources.

## LLM spend

Prices are per million tokens, input / output. Haiku 4.5 is $1 / $5 and Sonnet 5.5 is $2 / $10. The Batch API
halves both.

| Step | Per day | Tokens (in / out) | Daily cost |
|---|---|---|---|
| Normalise new products (Haiku, Batch) | 2.5k–10k | 1,500 / 200 | $3–$13 |
| Extraction fallback, ~20% of new pages (Haiku, Batch) | 0.5k–2k | 2,500 / 200 | $1–$4 |
| Match adjudication (Sonnet, Batch) | 0.3k–1k pairs | 800 / 100 | $0.4–$1.3 |

That is about **$5–$20 a day ($150–$600 a month)**, plus a one-off backfill of about $600. Anything still pending
at 05:00 is re-sent synchronously, which at worst doubles the cost.

## Tools

| Part | Choice | Why, and what we considered instead |
|---|---|---|
| Scheduling, queues | EventBridge Scheduler, SQS | Follows Irish daylight saving time. Temporal or Step Functions would be overkill for a nightly fan-out. |
| Crawling | Node, `undici`, `cheerio` on Fargate; Playwright where needed | TypeScript fits the team. Lambda's limits make Chromium awkward. |
| Storage | S3, Supabase Postgres + pgvector | Already in the stack. No separate vector database needed at this scale. |
| LLM | Claude Haiku 4.5, Claude Sonnet 5.5, Batch API | Opus-class models cost 4× more for bulk work. Self-hosting means running GPUs. |
| Email, monitoring | SES; CloudWatch + Sentry | Already on AWS. Postmark is the fallback. |

**Ship first:** the registry, structured extraction for the top ~200 sources, this matcher in Postgres, a review
UI, and an internal digest we read for a week to measure precision. Then design-partner digests, the LLM steps
and the health alarms.

## Next steps

**Storing results in a database.** Each run currently starts from nothing. In Supabase Postgres:

| Table | Purpose |
|---|---|
| `sources`, `brands`, `brand_aliases` | the registry, and aliases grown from confirmed decisions |
| `listings` (`first_seen`, `delisted_at`), `listing_observations` | "new" becomes a query, and price history comes free |
| `products`, `product_listings`, `match_decisions` | stable IDs, an audit trail, and a labelled eval set |
| `alerts`, `digests` | dedupe and feedback |

Matching then becomes incremental, so product IDs stay stable, and upserts make re-runs harmless.

**Digest and alerts.** Diffing the fixtures' 10-01 and 10-02 snapshots would give:
- **New products:** Wild Bay Mango (on three sources at once), Keogh's Smoky Rasher, Clonakilty Black Pudding
  and the Fuel10K bar.
- **A new variant:** the Oatly 6×1L case.
- **A possible delisting:** Tayto Cheese & Onion 6 Pack.

Relevance would be a weighted score: taxonomy distance, attribute match, brand relationship, the customer's
retailers, and alert type. On that basis, Liffey Cafés would get the Oatly case, Atlantic Convenience would get
Smoky Rasher, Wild Bay and Fuel10K, and Harbour Hotels would get Clonakilty and Keogh's.

To build it, I'd add:
- a uniqueness key on `(customer, product, alert_type)`, so nobody hears about a launch twice,
- an idempotent 06:45 digest job sent through SES,
- instant notifications only for high scorers,
- "relevant" and "not relevant" buttons to tune the weights.

## Considerations

Decisions made while building this, from my own direction and from AI suggestions I accepted:

- **AI Contribution:** 100% of the code and documentation (minus a few lines in the documentation), were written using Claude CLI.
- **Scope:** about 2–3 hours, so an honest, partial solution with documented next steps.
- **Rigorous testing from the start:**
  - 100% coverage enforced **per file**.
  - Hand-written golden expectations for the real fixtures.
  - Property-based tests: order-independence, and locale-formatted prices.
  - Adversarial cases, and an end-to-end test of the real binary.
- **Generic over per-source:** my correction. The first version had one adapter per source, but only the three
  formats are guaranteed across thousands of sources, so ingestion detects the format and has no
  source-specific code.
- **Gaps found by re-reading the brief, then fixed with regression tests:**
  - thousands separators,
  - was/now and multi-buy prices,
  - reversed and worded multipacks (`330ml x 4`, `Pack of 4`),
  - cross-host and non-http sitemap URLs,
  - category pass-through,
  - per-source health,
  - CSV feeds,
  - relevance attributes,
  - unit-price normalisation,
  - link checks.
- **F&B only:** units, counts, containers, trade abbreviations, category nouns and variant words are tuned for
  food and drink. "Organic" is deliberately not a variant word, because distributors drop it from wholly-organic
  brands' titles.
- **Deterministic first:** rules for sizes, prices and brands. Both LLM steps sit behind stubbed interfaces, with
  no real model calls.
- **No fuzzy brand matching.** An unknown-brand flag is safer than a wrong merge.
- **Precision-first merges,** plus a recall check before any new-product alert.
- **Tooling:**
  - Node 22.18 runs TypeScript directly.
  - pnpm, Vitest and fast-check.
  - TypeScript is pinned to 6, because typescript-eslint doesn't support 7.
  - The CLI accepts pnpm's forwarded `--`.
  - A Docker image runs the CLI and the full test gate with nothing else installed.
- **Documentation:**
  - Next steps cover database storage and the digest and alerts.
  - This document is trimmed to about 2,000 words.
- **Not done:**
  - the pre-commit hook, which was blocked by tool permissions,
  - mutation testing (Stryker), the first thing dropped for time.
