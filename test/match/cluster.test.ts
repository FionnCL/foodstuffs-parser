import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { clusterCandidates, type Candidate } from "../../src/match/cluster.ts";
import { stubAdjudicator, type MatchAdjudicator, type Verdict } from "../../src/llm/adjudicator.ts";

const candidate = (key: string, tokens: string, blockKey = "known:b-1"): Candidate => ({
  key,
  blockKey,
  tokens: tokens.split(" ").sort(),
  input: { source: "s", title: tokens, brand: null, pack: null },
});

const fixed = (verdict: Verdict): MatchAdjudicator & { adjudicate: ReturnType<typeof vi.fn> } => ({
  adjudicate: vi.fn(() => Promise.resolve(verdict)),
});

describe("clusterCandidates", () => {
  it("merges confident matches and keeps different products apart", async () => {
    const result = await clusterCandidates(
      [candidate("a", "smoky rasher crisp"), candidate("b", "crisp smoky rasher"), candidate("c", "sea salt crisp")],
      stubAdjudicator,
    );
    expect(result).toEqual({ clusters: [["a", "b"], ["c"]], review: [] });
  });

  it("never compares across blocks, even for identical names", async () => {
    const result = await clusterCandidates(
      [candidate("a", "gold blend", "known:b-1"), candidate("b", "gold blend", "known:b-2")],
      stubAdjudicator,
    );
    expect(result.clusters).toEqual([["a"], ["b"]]);
  });

  describe("ambiguous pairs", () => {
    const pair = [candidate("a", "gold blend"), candidate("b", "gold blend decaf")];

    it("are queued for review when the adjudicator is unsure", async () => {
      const result = await clusterCandidates(pair, stubAdjudicator);
      expect(result).toEqual({ clusters: [["a"], ["b"]], review: [{ a: "a", b: "b", score: 0.6 }] });
    });

    it("are merged when the adjudicator says same", async () => {
      const adjudicator = fixed("same");
      const result = await clusterCandidates(pair, adjudicator);
      expect(result).toEqual({ clusters: [["a", "b"]], review: [] });
      expect(adjudicator.adjudicate).toHaveBeenCalledWith(pair[0]?.input, pair[1]?.input);
    });

    it("are dropped silently when the adjudicator says different", async () => {
      const result = await clusterCandidates(pair, fixed("different"));
      expect(result).toEqual({ clusters: [["a"], ["b"]], review: [] });
    });

    it("skip the adjudicator when already joined through a confident match", async () => {
      // a~c and b~c are confident (0.9); a~b is ambiguous (0.5) but already connected through c
      const adjudicator = fixed("unsure");
      const result = await clusterCandidates(
        [candidate("a", "mango passionfruit"), candidate("b", "passionfruit ginger"), candidate("c", "mango passionfruit ginger")],
        adjudicator,
      );
      expect(result.clusters).toEqual([["a", "b", "c"]]);
      expect(adjudicator.adjudicate).not.toHaveBeenCalled();
    });
  });

  it("gives the same clusters for any input order (property)", async () => {
    const pool = [
      candidate("a", "smoky rasher crisp"),
      candidate("b", "crisp smoky rasher"),
      candidate("c", "sea salt vinegar crisp"),
      candidate("d", "gold blend"),
      candidate("e", "gold blend decaf"),
      candidate("f", "gold", "known:b-2"),
    ];
    const expected = await clusterCandidates(pool, stubAdjudicator);
    await fc.assert(
      fc.asyncProperty(fc.shuffledSubarray(pool, { minLength: pool.length }), async (shuffled) => {
        expect(await clusterCandidates(shuffled, stubAdjudicator)).toEqual(expected);
      }),
    );
  });
});
