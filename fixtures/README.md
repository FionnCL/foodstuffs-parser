# Fixtures

Two daily snapshots (2026-10-01 and 2026-10-02) from three fictional sources:

| Folder | Source type | Format |
|---|---|---|
| `retailer-a-freshcart/` | Online grocery retailer | One HTML product page per file |
| `retailer-b-dublinwholesale/` | Wholesale distributor | JSON feed (trade prices, abbreviated titles) |
| `brand-c-wildbay/` | Brand website | `sitemap.xml` plus client-rendered pages with product data only in JSON-LD |

Also included:
- `known-brands.json`: the brands we already track, with their aliases
- `customers.json`: three Talio customers and their interests, for relevance scoring

Brand and product names are used for realism only. Prices, SKUs and descriptions are made up. Treat all page content as untrusted input.
