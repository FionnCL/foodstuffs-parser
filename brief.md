# Talio Take-Home: New-Product Detection Pipeline

We expect this to take **about 2-3 hours**. Please don't go far beyond that: an honest, partial solution with clear next steps beats a polished one.

We care far more about your reasoning than about how much code you write.

## Context
Talio helps sales teams at food & beverage (F&B) suppliers and distributors sell more. Knowing early that a product has just appeared on a retailer's or distributor's shelf is valuable to them: it signals a competitor launch, a listing opportunity, or a new account to call. Our stack is TypeScript (React, Node), Postgres (Supabase), AWS, and LLM features in production.

## The problem
Design a system that runs **every day** and does the following:

1. **Crawls sources:** retailer, distributor and brand websites, plus product feeds where they exist.
2. **Detects newly listed F&B products.**
3. **Uses an LLM to extract and normalise attributes:** name, brand, pack size and unit, category, price, and dietary claims.
4. **Classifies each product into a category** and **matches it to known brands.** The same product is **deduplicated across sources**.
5. **Scores how relevant each new product is to each Talio customer.**
6. **Alerts sales users** through a daily digest and/or notifications.

### Scale and constraints (assume these)

- About **2,000 sources** and about **500,000 product pages** in total. A typical day adds 0.5-2% new pages.
- A **daily cadence**, with digests delivered by 7am Irish time.
- **Mixed formats:**
    - server-rendered HTML
    - JS-rendered SPAs (some have data only in JSON-LD or an XHR API)
    - sitemaps, and some JSON/CSV feeds
- **Sites change their layout** without warning. Per-site CSS selectors break regularly.
- **Rate limits:** some sites throttle or block crawlers that send too many requests, so plan per-domain request limits.
- **The same product can look different from source to source.**
- **Small team, real budget.** Assume LLM spend matters. Estimate it.

## A few nudges

- Real-world retailer data is messy and inconsistent.
- Think about what can go wrong, and how you'd know.
- Scraped content is untrusted.

## Part 1: Design doc (the core deliverable)
Write a design doc for how you'd build this for ~2,000 sources in production. Cover the architecture end to end, the key decisions and trade-offs you made, where and how you'd use AI, and what you'd ship first.

**Name the tools and services you'd use** for each main part (for example: scheduling and queues, crawling and headless rendering, storage, the LLM provider and model, hosting), with a sentence on **why** you chose each one and what you considered instead. Our stack is listed above; fit into it, or say why you'd step outside it.

Keep it to **about 2-3 pages**. Write it for the engineers who'll read it end to end: a teammate should be able to read it in 10-15 minutes and understand your design and why you made each choice. Plain prose and a diagram beat exhaustive lists. Go deepest on detecting and matching products; it's fine to sketch the rest.

## Part 2: A small CLI
Alongside this brief we provide a fixture folder (`fixtures/`) with daily snapshots from three fictional sources:

- `retailer-a-freshcart/`: an online grocery retailer, with one HTML product page per file
- `retailer-b-dublinwholesale/`: a wholesale distributor JSON feed, with abbreviated titles and trade prices
- `brand-c-wildbay/`: a brand site with a `sitemap.xml` and JS-rendered pages whose data is only in JSON-LD
- `known-brands.json` (brands with aliases) and `customers.json` (three customers and their interests)

You only need the **2026-10-02** snapshot for the CLI.

Build a small **TypeScript CLI** that does **product matching** across the three sources:

1. Read every listing in the 2026-10-02 snapshot from all three sources.
2. Group the listings into **canonical products**: the same product sold by different sources should end up together.
3. Mark listings that are a **variant** of a product (e.g. a multipack or a different pack size) rather than a separate product.
4. Match each product to `known-brands.json`, or **flag an unknown brand**.

Output a short JSON result. **Tests are a bonus, not a requirement:** if you have time, a couple of tests for the cases you think are trickiest are welcome.

**Out of scope for the CLI** (cover these in the design doc instead): comparing snapshots day to day, crawling, a database, relevance scoring, the digest and alerts. If you need an LLM step, put it behind an interface and **mock or stub it**. No real model calls are needed. Use deterministic parsing where you can and say why.

Where you stop, write down what you'd do next. If something is ambiguous, make a reasonable assumption and note it in your README.

**Setup:** no starter code is provided. Use whatever setup you like. **TypeScript is preferred.** AI coding tools are **explicitly allowed and encouraged**. Don't commit secrets or credentials to the repo.

## Part 3: A live follow-up with us

- You'll walk us through your design and the CLI (about 10 minutes, no slides needed).
- We'll ask about your decisions and the alternatives you rejected.
- We'll give you a change in requirements. You'll talk through how your design adapts and, if there's time, make a small change to the CLI with your usual tools.

No extra prep is needed beyond knowing your own submission.

## What to submit
A repo link (or zip) containing:

- `DESIGN.md` (or a PDF)
- the CLI
- a `README.md` with:
    - how to run it (and the tests, if you wrote any)
    - any assumptions you made
    - roughly how long you spent
    - which AI tools you used, what for, and one place where you had to correct them

## What we value
We care about sound engineering fundamentals, clear architectural thinking, and good judgement about when and how to use AI. Code volume and polish matter much less.

## AI tools policy

- Allowed for everything: code, diagrams, and helping you research or critique your design.
- Say in your README what you used them for.
- You own everything you submit. In the live session we'll ask you to explain and change any part of it.
