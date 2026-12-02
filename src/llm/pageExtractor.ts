import { z } from "zod";
import { visibleText, type PageContext } from "../formats/htmlPage.ts";
import { cleanText } from "../text.ts";
import type { ExtractedListing, Parsed } from "../types.ts";

/**
 * LLM fallback for pages where neither structured data nor DOM heuristics found a product. In production this
 * is a small, cheap model with structured output; here it is an interface with a stub.
 *
 * The model's answer is treated as untrusted as the page itself: it is validated against a strict schema, its
 * strings are cleaned and capped, and it can never choose the listing id. It has no tools, so an injected
 * instruction can at worst produce a wrong field value, which the schema and the downstream matcher bound.
 */
export interface LlmPageExtractor {
  extract(visibleText: string, ctx: PageContext): Promise<unknown>;
}

/** Stub used by the CLI: no model, so pages without structured data or recognisable markup are reported. */
export const stubPageExtractor: LlmPageExtractor = {
  extract: () => Promise.resolve(null),
};

export const LlmListingSchema = z
  .object({
    title: z.string().min(1).max(300),
    brand: z.string().max(120).nullable(),
    size: z.string().max(60).nullable(),
    category: z.string().max(120).nullable(),
    price: z.number().nonnegative().max(100_000).nullable(),
    currency: z.string().regex(/^[A-Z]{3}$/).nullable(),
  })
  .strict();

export async function extractWithLlm(
  extractor: LlmPageExtractor,
  html: string,
  ctx: PageContext,
): Promise<Parsed<ExtractedListing>> {
  const raw = await extractor.extract(visibleText(html), ctx);
  if (raw === null || raw === undefined) return { ok: false, message: "LLM extraction returned nothing" };
  const parsed = LlmListingSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, message: "LLM extraction rejected: output failed schema validation" };
  const out = parsed.data;
  const title = cleanText(out.title);
  if (title === null) return { ok: false, message: "LLM extraction rejected: empty title" };
  return {
    ok: true,
    value: {
      id: ctx.fallbackId,
      title,
      brand: cleanText(out.brand),
      size: cleanText(out.size),
      category: cleanText(out.category),
      price: out.price === null ? null : { amount: out.price, currency: out.currency ?? "EUR", basis: "unit" },
      url: ctx.url,
      extractedVia: "llm",
    },
  };
}
