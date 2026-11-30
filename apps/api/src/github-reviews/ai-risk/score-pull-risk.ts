import { eq } from "drizzle-orm";
import { z } from "zod";
import { readJsonReply } from "../../agent/read-json-reply";
import { runModel } from "../../assist/run-model";
import db from "../../database";
import { pullRequestRiskTable } from "../../database/schema";
import { type RiskInput, RISK_SYSTEM, riskPrompt } from "./risk-prompt";

const replySchema = z.object({
  level: z.enum(["low", "medium", "high"]),
  reason: z
    .string()
    .trim()
    .min(1)
    .transform((reason) => (reason.split("\n")[0] ?? "").slice(0, 200)),
});

/**
 * Scores one pull request commit for a workspace, once: the first caller
 * claims the row. A failed call releases the claim so a later load retries;
 * an unreadable reply keeps it, so that commit is not billed again.
 */
export async function scorePullRisk(
  meter: { workspaceId: string; userId: string },
  pull: { url: string } & RiskInput,
) {
  const [claim] = await db
    .insert(pullRequestRiskTable)
    .values({
      workspaceId: meter.workspaceId,
      url: pull.url,
      headSha: pull.headSha,
    })
    .onConflictDoNothing()
    .returning({ id: pullRequestRiskTable.id });
  if (!claim) return;
  const mine = eq(pullRequestRiskTable.id, claim.id);

  let content: string;
  try {
    ({ content } = await runModel({ ...meter, purpose: "pr-risk" }, [
      { role: "system", content: RISK_SYSTEM },
      { role: "user", content: riskPrompt(pull) },
    ]));
  } catch (error) {
    await db.delete(pullRequestRiskTable).where(mine);
    throw error;
  }
  const answer = readJsonReply(content, replySchema);
  if (!answer) return;
  await db
    .update(pullRequestRiskTable)
    .set({ level: answer.level, reason: answer.reason })
    .where(mine);
}
