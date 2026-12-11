import { beforeAll, describe, expect, it } from "vite-plus/test";
import { createApp } from "../../apps/api/src/index";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import type { EvalCase, EvalCaseFile } from "./search-eval/cases/types";
import {
  type EvalWorld,
  indexMeaning,
  seedEvalWorld,
  stubEmbeddings,
} from "./search-eval/fixtures";
import { mean, recallAtK, reciprocalRank } from "./search-eval/metrics";

const AI_READER_HEADER = "x-kaneo-ai-reader";

const caseFiles = Object.values(
  import.meta.glob<{ default: EvalCaseFile }>("./search-eval/cases/*.ts", {
    eager: true,
  }),
)
  .map((module) => module.default)
  .filter((file): file is EvalCaseFile => Array.isArray(file?.cases))
  .sort((a, b) => a.feature.localeCompare(b.feature));

type Scored = { recall: number; rr: number; found: string[] };

describe("search eval: metrics", () => {
  it("scores recall@k and reciprocal rank on known lists", () => {
    const ranked = ["a", "b", "c", "d", "e", "f"];
    expect(recallAtK(ranked, ["a", "c"])).toBe(1);
    expect(recallAtK(ranked, ["a", "f"])).toBe(0.5);
    expect(recallAtK(ranked, ["f"], 5)).toBe(0);
    expect(recallAtK(ranked, ["f"], 6)).toBe(1);
    expect(recallAtK(ranked, [])).toBe(1);
    expect(reciprocalRank(ranked, ["c", "e"])).toBeCloseTo(1 / 3);
    expect(reciprocalRank(ranked, ["z"])).toBe(0);
    expect(mean([1, 0.5, 0])).toBe(0.5);
    expect(mean([])).toBe(0);
  });
});

describe("search eval: golden queries", () => {
  let world: EvalWorld;
  const { app } = createApp();

  beforeAll(async () => {
    await resetTestDatabase();
    stubEmbeddings();
    world = await seedEvalWorld();
    await indexMeaning(world);
  });

  async function run(c: EvalCase) {
    const user = c.as === "owner" ? world.owner.user : world.restricted.user;
    mockAuthenticatedSession(user);
    const params = new URLSearchParams({
      q: c.query,
      workspaceId: world.workspaceId,
      limit: "10",
      ...(c.opts?.type ? { type: c.opts.type } : {}),
      ...(c.opts?.meaning ? { meaning: "1" } : {}),
      ...c.opts?.params,
    });
    const res = await app.request(`/api/search?${params}`, {
      headers: c.opts?.forAi ? { [AI_READER_HEADER]: "1" } : {},
    });
    expect(res.status, `${c.query}: ${await res.clone().text()}`).toBe(200);
    const { results } = (await res.json()) as { results: { id: string }[] };
    return results.flatMap((r) => world.keyOf(r.id) ?? []);
  }

  it("meets each live threshold and never leaks a mustNotInclude key", async () => {
    const lines: string[] = [];
    const all: Scored[] = [];
    const failures: string[] = [];

    for (const file of caseFiles) {
      const scored: Scored[] = [];
      for (const c of file.cases) {
        const found = await run(c);
        const withHits = c.expect.length > 0;
        const row = {
          recall: recallAtK(found, c.expect),
          rr: withHits ? reciprocalRank(found, c.expect) : 1,
          found,
        };
        // A case that expects nothing only guards mustNotInclude.
        if (withHits) scored.push(row);
        for (const key of c.mustNotInclude ?? [])
          if (found.includes(key))
            failures.push(
              `${file.feature}: "${c.query}" as ${c.as} leaked ${key}`,
            );
        if (withHits && row.recall < 1)
          lines.push(
            `  miss [${file.feature}] "${c.query}" -> ${found.slice(0, 5).join(", ") || "(none)"}`,
          );
      }
      const recall = mean(scored.map((s) => s.recall));
      const mrr = mean(scored.map((s) => s.rr));
      if (file.live) all.push(...scored);
      lines.unshift(
        `${file.feature.padEnd(18)} ${file.live ? "live" : "off "}  cases ${String(file.cases.length).padStart(2)}  recall@5 ${recall.toFixed(2)}  mrr ${mrr.toFixed(2)}  (min ${file.minRecallAt5} / ${file.minMrr})`,
      );
      if (file.live) {
        if (recall < file.minRecallAt5)
          failures.push(
            `${file.feature}: recall@5 ${recall.toFixed(3)} under ${file.minRecallAt5}`,
          );
        if (mrr < file.minMrr)
          failures.push(
            `${file.feature}: mrr ${mrr.toFixed(3)} under ${file.minMrr}`,
          );
      }
    }
    lines.push(
      `${"overall (live)".padEnd(18)}       recall@5 ${mean(all.map((s) => s.recall)).toFixed(2)}  mrr ${mean(all.map((s) => s.rr)).toFixed(2)}`,
    );
    process.stdout.write(`\nsearch eval\n${lines.join("\n")}\n\n`);
    expect(failures).toEqual([]);
  });
});
