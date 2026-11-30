import { and, eq, inArray } from "drizzle-orm";
import { isAgentEnabled } from "../../agent/openrouter";
import db from "../../database";
import {
  pullRequestRiskTable,
  workspaceUserTable,
} from "../../database/schema";
import type { RiskInput } from "./risk-prompt";
import { scorePullRisk } from "./score-pull-risk";

export type AiRisk = { level: "low" | "medium" | "high"; reason: string };

// ponytail: at most 10 new scores per load, 3 at a time; the rest score on later loads.
const PER_LOAD = 10;
const AT_ONCE = 3;

const running = new Set<Promise<void>>();

/** Waits for the scorings started by earlier loads. */
export async function settleRiskScoring() {
  while (running.size) await Promise.all([...running]);
}

async function scoreInBackground(
  meter: { workspaceId: string; userId: string },
  pulls: ({ url: string } & RiskInput)[],
) {
  for (let i = 0; i < pulls.length; i += AT_ONCE) {
    const results = await Promise.allSettled(
      pulls.slice(i, i + AT_ONCE).map((pull) => scorePullRisk(meter, pull)),
    );
    // A spent budget, AI paused or a failed call: stop until the next load.
    if (results.some((result) => result.status === "rejected")) return;
  }
}

/**
 * The AI's risk scores for the pull requests a person listed, read only from
 * the workspace's own scores and only by its members, while AI is on. Open
 * pull requests whose head commit has no score yet are scored in the
 * background, billed to the person; they show on a later load. A pull request
 * without `riskInput` (closed, draft, or scored by a trusted comment) gets none.
 */
export async function findAiRisks(
  userId: string,
  workspaceId: string | undefined,
  pulls: { url: string; riskInput?: RiskInput }[],
) {
  const risks = new Map<string, AiRisk>();
  const forPull = (url: string) => risks.get(url) ?? null;
  const scorable = new Map(
    pulls.flatMap((pull) =>
      pull.riskInput ? [[pull.url, { url: pull.url, ...pull.riskInput }]] : [],
    ),
  );
  if (!workspaceId || scorable.size === 0 || !isAgentEnabled()) return forPull;

  const [membership] = await db
    .select({ id: workspaceUserTable.id })
    .from(workspaceUserTable)
    .where(
      and(
        eq(workspaceUserTable.workspaceId, workspaceId),
        eq(workspaceUserTable.userId, userId),
      ),
    )
    .limit(1);
  if (!membership) return forPull;

  const rows = await db
    .select({
      url: pullRequestRiskTable.url,
      headSha: pullRequestRiskTable.headSha,
      level: pullRequestRiskTable.level,
      reason: pullRequestRiskTable.reason,
    })
    .from(pullRequestRiskTable)
    .where(
      and(
        eq(pullRequestRiskTable.workspaceId, workspaceId),
        inArray(pullRequestRiskTable.url, [...scorable.keys()]),
        inArray(
          pullRequestRiskTable.headSha,
          [...scorable.values()].map((pull) => pull.headSha),
        ),
      ),
    );
  const claimed = new Set<string>();
  for (const row of rows) {
    if (row.headSha !== scorable.get(row.url)?.headSha) continue;
    claimed.add(row.url);
    if (row.level && row.reason)
      risks.set(row.url, { level: row.level, reason: row.reason });
  }

  const todo = [...scorable.values()]
    .filter((pull) => !claimed.has(pull.url))
    .slice(0, PER_LOAD);
  if (todo.length) {
    const run = scoreInBackground({ workspaceId, userId }, todo);
    running.add(run);
    void run.finally(() => running.delete(run));
  }
  return forPull;
}
