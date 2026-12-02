import { execFile } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { defaultDeps, EXIT_FAILURE, EXIT_OK, EXIT_USAGE, run, type CliDeps } from "../src/cli.ts";
import { errorMessage, nodeFs } from "../src/fs.ts";
import { stubAdjudicator } from "../src/llm/adjudicator.ts";
import { stubPageExtractor } from "../src/llm/pageExtractor.ts";
import { memFs, sink } from "./helpers.ts";

const BRANDS = '[{"brandId":"b-oatly","name":"Oatly","aliases":[]}]';

function deps(files: Record<string, string>): CliDeps & { out: ReturnType<typeof sink>; err: ReturnType<typeof sink> } {
  const out = sink();
  const err = sink();
  return { fs: memFs(files), stdout: out, stderr: err, adjudicator: stubAdjudicator, pageExtractor: stubPageExtractor, out, err };
}

describe("run", () => {
  it("prints help", async () => {
    const d = deps({});
    expect(await run(["--help"], d)).toBe(EXIT_OK);
    expect(d.out.text()).toMatch(/^Usage: talio-match/);
  });

  it("accepts a leading '--' as forwarded by `pnpm match -- --date X` (regression)", async () => {
    const d = deps({});
    expect(await run(["--", "--help"], d)).toBe(EXIT_OK);
    expect(d.out.text()).toMatch(/^Usage: talio-match/);
    const bad = deps({});
    expect(await run(["--", "--", "--help"], bad)).toBe(EXIT_USAGE); // only one leading "--" is skipped
  });

  it.each([[["--bogus"]], [["positional"]], [["--date"]]])("rejects bad arguments %j with usage", async (argv) => {
    const d = deps({});
    expect(await run(argv, d)).toBe(EXIT_USAGE);
    expect(d.err.text()).toMatch(/Usage:/);
  });

  it("rejects a malformed date", async () => {
    const d = deps({});
    expect(await run(["--date", "02/10/2026"], d)).toBe(EXIT_USAGE);
    expect(d.err.text()).toMatch(/Invalid --date "02\/10\/2026"/);
  });

  it.each([
    [{}, /Cannot load known brands: ENOENT/],
    [{ "fx/known-brands.json": "{" }, /Cannot load known brands: .*JSON/s],
    [{ "fx/known-brands.json": '[{"name":"no id"}]' }, /Cannot load known brands: .*brandId/s],
    [{ "fx/known-brands.json": '[{"brandId":"a","name":"X"},{"brandId":"b","name":"X Ltd"}]' }, /claimed by both/],
  ])("fails clearly when known brands are unusable (%#)", async (files, message) => {
    const d = deps(files);
    expect(await run(["--fixtures", "fx"], d)).toBe(EXIT_FAILURE);
    expect(d.err.text()).toMatch(message);
  });

  it("fails and lists warnings when no source has data for the date", async () => {
    const d = deps({ "fx/known-brands.json": BRANDS, "fx/shop/snapshot-2026-01-01/a.html": "" });
    expect(await run(["--fixtures", "fx"], d)).toBe(EXIT_FAILURE);
    expect(d.err.text()).toMatch(/No listings found for 2026-10-02 under fx\n {2}shop fx\/shop: no snapshot or feed/);
  });

  it("prints the JSON result and a one-line summary", async () => {
    const d = deps({
      "fx/known-brands.json": BRANDS,
      "fx/shop/feed-2026-10-02.json": '[{"id":"1","title":"Oatly Barista","brand":"Oatly"},{"title":"x"},{"id":"bad"}]',
    });
    expect(await run(["--fixtures", "fx"], d)).toBe(EXIT_OK);
    const output = JSON.parse(d.out.text());
    expect(output).toMatchObject({ snapshot: "2026-10-02", summary: { listings: 2, products: 2 } });
    expect(d.err.text()).toBe(
      "2 listings -> 2 products (0 variant listings), 1 unknown brands, 0 for review, 1 warnings\n" +
        "  shop: 2 listings (feed 2), 1 warnings\n",
    );
  });

  it("reports a source that yielded nothing but warnings", async () => {
    const d = deps({
      "fx/known-brands.json": BRANDS,
      "fx/good/feed-2026-10-02.json": '[{"title":"Oatly Barista","brand":"Oatly"}]',
      "fx/broken/feed-2026-10-02.json": "{",
    });
    expect(await run(["--fixtures", "fx"], d)).toBe(EXIT_OK);
    expect(d.err.text()).toMatch(/\n {2}broken: 0 listings \(none\), 1 warnings\n {2}good: 1 listings \(feed 1\), 0 warnings\n$/);
  });

  it("wires real dependencies by default", () => {
    expect(defaultDeps()).toEqual({
      fs: nodeFs,
      stdout: process.stdout,
      stderr: process.stderr,
      adjudicator: stubAdjudicator,
      pageExtractor: stubPageExtractor,
    });
  });
});

describe("nodeFs and errorMessage", () => {
  it("reads and lists real files", async () => {
    const dir = mkdtempSync(join(tmpdir(), "talio-"));
    writeFileSync(join(dir, "a.txt"), "hello");
    expect(await nodeFs.readText(join(dir, "a.txt"))).toBe("hello");
    expect(await nodeFs.listDir(dir)).toEqual(["a.txt"]);
  });

  it("formats errors and non-errors", () => {
    expect(errorMessage(new Error("boom"))).toBe("boom");
    expect(errorMessage("plain")).toBe("plain");
  });
});

describe("bin (end to end, real process)", () => {
  const exec = promisify(execFile);

  it("runs the fixtures through node and exits 0 with JSON on stdout", async () => {
    const { stdout, stderr } = await exec(process.execPath, ["src/bin.ts"]);
    expect(JSON.parse(stdout)).toMatchObject({ snapshot: "2026-10-02", summary: { products: 12 } });
    expect(stderr).toMatch(/22 listings -> 12 products/);
  });

  it("sets a non-zero exit code on usage errors", async () => {
    await expect(exec(process.execPath, ["src/bin.ts", "--nope"])).rejects.toMatchObject({ code: EXIT_USAGE });
  });
});
