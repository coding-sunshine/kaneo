import { and, eq, gte, like, sql } from "drizzle-orm";
import db from "../database";
import { aiUsageTable } from "../database/schema";

/** Which limit stopped an embedding call. */
export type CapScope = "instance" | "workspace" | "run";

/** Thrown before a request is sent, so nothing is spent. */
export class EmbeddingCapError extends Error {
  constructor(readonly scope: CapScope) {
    super(`The embedding cap was reached (${scope})`);
    this.name = "EmbeddingCapError";
  }
}

const DEFAULTS = {
  EMBEDDING_DAILY_TOKEN_CAP: 2_000_000,
  EMBEDDING_WORKSPACE_DAILY_TOKEN_CAP: 500_000,
  EMBEDDING_MAX_PARTS_PER_RUN: 512,
};

// Unset or invalid means the default; 0 is a real value and stops everything.
const read = (name: keyof typeof DEFAULTS) => {
  const raw = process.env[name]?.trim();
  const value = raw ? Number(raw) : Number.NaN;
  return Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : DEFAULTS[name];
};

export const embeddingCaps = () => ({
  instance: read("EMBEDDING_DAILY_TOKEN_CAP"),
  workspace: read("EMBEDDING_WORKSPACE_DAILY_TOKEN_CAP"),
  partsPerRun: read("EMBEDDING_MAX_PARTS_PER_RUN"),
});

/** About 4 characters a token, for responses that report no usage. */
export const estimateTokens = (texts: string[]) =>
  texts.reduce((sum, text) => sum + Math.ceil(text.length / 4), 0);

export const tokensOf = (
  usage: { total_tokens?: number; prompt_tokens?: number } | undefined,
  texts: string[],
) => usage?.total_tokens ?? usage?.prompt_tokens ?? estimateTokens(texts);

/** Throws when the instance or the workspace has spent its tokens today (UTC). */
export async function assertEmbeddingBudget(workspaceId: string) {
  const caps = embeddingCaps();
  if (caps.instance === 0) throw new EmbeddingCapError("instance");
  if (caps.workspace === 0) throw new EmbeddingCapError("workspace");
  const start = new Date();
  start.setUTCHours(0, 0, 0, 0);
  const tokens = sql`${aiUsageTable.promptTokens} + ${aiUsageTable.completionTokens}`;
  const [row] = await db
    .select({
      instance: sql<number>`coalesce(sum(${tokens}), 0)::float8`,
      workspace: sql<number>`coalesce(sum(${tokens}) filter (where ${eq(aiUsageTable.workspaceId, workspaceId)}), 0)::float8`,
    })
    .from(aiUsageTable)
    .where(
      and(
        like(aiUsageTable.purpose, "embedding-%"),
        gte(aiUsageTable.createdAt, start),
      ),
    );
  if ((row?.instance ?? 0) >= caps.instance)
    throw new EmbeddingCapError("instance");
  if ((row?.workspace ?? 0) >= caps.workspace)
    throw new EmbeddingCapError("workspace");
}

// Parts sent in the current index run, across all workspaces.
let partsThisRun = 0;

export const startIndexRun = () => {
  partsThisRun = 0;
};

/**
 * Takes up to `wanted` parts from the run's allowance and returns how many it
 * got; throws when none are left.
 */
export function takeRunParts(wanted: number) {
  const room = embeddingCaps().partsPerRun - partsThisRun;
  if (room <= 0) throw new EmbeddingCapError("run");
  const taken = Math.min(wanted, room);
  partsThisRun += taken;
  return taken;
}
