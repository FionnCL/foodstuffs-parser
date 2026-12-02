import { compareStrings } from "../text.ts";
import type { AdjudicationInput, MatchAdjudicator } from "../llm/adjudicator.ts";
import { similarity } from "./similarity.ts";
import { UnionFind } from "./unionFind.ts";

/** At or above: same product, merged without asking anyone. */
export const MATCH_THRESHOLD = 0.75;
/** At or above (and below MATCH_THRESHOLD): ambiguous, so ask the adjudicator. Below: different products. */
export const REVIEW_THRESHOLD = 0.5;

export interface Candidate {
  key: string;
  /** Only candidates sharing a block are compared. Here the block is the resolved brand. */
  blockKey: string;
  tokens: readonly string[];
  input: AdjudicationInput;
}

export interface ReviewItem {
  a: string;
  b: string;
  score: number;
}

export interface Clustering {
  clusters: string[][];
  review: ReviewItem[];
}

/**
 * Groups candidates into products: pairwise scoring inside each brand block, then connected components.
 * Confident merges happen first, so the adjudicator (an LLM in production) is only called for ambiguous
 * pairs that are not already joined through some other listing.
 */
export async function clusterCandidates(
  candidates: readonly Candidate[],
  adjudicator: MatchAdjudicator,
): Promise<Clustering> {
  const sorted = [...candidates].sort((x, y) => compareStrings(x.key, y.key));
  const uf = new UnionFind(sorted.map((c) => c.key));

  const ambiguous: [Candidate, Candidate, number][] = [];
  for (let i = 0; i < sorted.length; i++) {
    for (let j = i + 1; j < sorted.length; j++) {
      const a = sorted[i] as Candidate;
      const b = sorted[j] as Candidate;
      if (a.blockKey !== b.blockKey) continue;
      const score = similarity(a.tokens, b.tokens);
      if (score >= MATCH_THRESHOLD) uf.union(a.key, b.key);
      else if (score >= REVIEW_THRESHOLD) ambiguous.push([a, b, score]);
    }
  }

  const review: ReviewItem[] = [];
  for (const [a, b, score] of ambiguous) {
    if (uf.connected(a.key, b.key)) continue;
    const verdict = await adjudicator.adjudicate(a.input, b.input);
    if (verdict === "same") uf.union(a.key, b.key);
    else if (verdict === "unsure") review.push({ a: a.key, b: b.key, score: Math.round(score * 1000) / 1000 });
  }

  return { clusters: uf.groups(), review };
}
