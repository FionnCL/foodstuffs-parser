/**
 * The one place an LLM would sit in the matcher: deciding pairs whose deterministic score is ambiguous.
 *
 * Only the review band (REVIEW_THRESHOLD..MATCH_THRESHOLD) is sent here, which in production is a small
 * fraction of pairs, so the cost stays bounded. A real implementation would send only these cleaned, length-capped
 * fields (never page HTML or descriptions, which is where injected instructions live), ask for structured output
 * ({ verdict, reason }) validated with zod, and treat anything unparseable as "unsure".
 */

export type Verdict = "same" | "different" | "unsure";

export interface AdjudicationInput {
  source: string;
  title: string;
  brand: string | null;
  pack: string | null;
}

export interface MatchAdjudicator {
  adjudicate(a: AdjudicationInput, b: AdjudicationInput): Promise<Verdict>;
}

/** Stub used by the CLI: never guesses, so every ambiguous pair goes to the human review queue. */
export const stubAdjudicator: MatchAdjudicator = {
  adjudicate: () => Promise.resolve("unsure"),
};
