import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";
import db, { schema } from "../../apps/api/src/database";
import { aiUsageTable } from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import { indexSemanticChunks } from "../../apps/api/src/semantic-search/index-chunks";
import { saveSemanticSearchSwitch } from "../../apps/api/src/semantic-search/workspace-setting";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";

const realFetch = globalThis.fetch;
const embeddingCalls: string[][] = [];

const CAP_KEYS = [
  "EMBEDDING_DAILY_TOKEN_CAP",
  "EMBEDDING_WORKSPACE_DAILY_TOKEN_CAP",
  "EMBEDDING_MAX_PARTS_PER_RUN",
];

async function setup(taskCount = 1) {
  const member = await createWorkspaceMember({ role: "owner" });
  const ws = member.workspace.id;
  const { project, columns } = await createProjectFixture({ workspaceId: ws });
  const titles: string[] = [];
  for (let n = 1; n <= taskCount; n++) {
    const title = `Downtime report ${n}`;
    titles.push(title);
    await db.insert(schema.taskTable).values({
      projectId: project.id,
      title,
      description: "the checkout crashed after the release",
      number: n,
      status: "to-do",
      columnId: columns.todo.id,
    });
  }
  await saveSemanticSearchSwitch(ws, member.user.id, true);
  const { app } = createApp();
  const search = async (q: string) => {
    mockAuthenticatedSession(member.user);
    const res = await app.request(
      `/api/search?${new URLSearchParams({ q, workspaceId: ws, meaning: "1" })}`,
    );
    return { status: res.status, body: await res.json() };
  };
  return { member, ws, search };
}

const usageRows = () => db.select().from(aiUsageTable);

describe("embedding spend cap", () => {
  beforeEach(async () => {
    await resetTestDatabase();
    process.env.EMBEDDING_API_KEY = "test-embedding-key";
    process.env.EMBEDDING_API_URL = "https://embeddings.example.test/v1";
    embeddingCalls.length = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL, init?: RequestInit) => {
        if (String(url) !== process.env.EMBEDDING_API_URL)
          return realFetch(url, init);
        const { input } = JSON.parse(String(init?.body)) as { input: string[] };
        embeddingCalls.push(input);
        return new Response(
          JSON.stringify({
            data: input.map((_, index) => ({ index, embedding: [1, 0] })),
          }),
        );
      }),
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    for (const key of CAP_KEYS) delete process.env[key];
  });

  it("records an ai_usage row per request with the workspace and purpose", async () => {
    const { ws, search } = await setup();
    await indexSemanticChunks();
    expect((await search("what caused the outage")).status).toBe(200);
    const rows = await usageRows();
    expect(rows.map((row) => row.purpose).sort()).toEqual([
      "embedding-index",
      "embedding-query",
    ]);
    expect(rows.every((row) => row.workspaceId === ws)).toBe(true);
    // No usage in the response: ceil(chars / 4).
    expect(rows.every((row) => row.promptTokens > 0)).toBe(true);
  });

  it("stops the index run at the cap and resumes on the next UTC day", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-10T10:00:00Z"));
    // 20 sources: two requests of at most 16 parts each.
    await setup(20);
    process.env.EMBEDDING_DAILY_TOKEN_CAP = "1";

    await indexSemanticChunks();
    // The first request spent the cap, so the second was never sent.
    expect(embeddingCalls).toHaveLength(1);
    await indexSemanticChunks();
    expect(embeddingCalls).toHaveLength(1);
    const callsFirstRun = embeddingCalls.length;

    // The database stamps rows with its own clock, so date them on day one.
    await db
      .update(aiUsageTable)
      .set({ createdAt: new Date("2026-12-10T10:00:00Z") });
    vi.setSystemTime(new Date("2026-12-11T00:00:01Z"));
    await indexSemanticChunks();
    expect(embeddingCalls.length).toBeGreaterThan(callsFirstRun);
  });

  it("stops after the parts limit of one run", async () => {
    await setup(3);
    process.env.EMBEDDING_MAX_PARTS_PER_RUN = "1";
    const sentParts = () => embeddingCalls.flat().length;
    await indexSemanticChunks();
    expect(sentParts()).toBeLessThanOrEqual(1);
    // The next run starts with a fresh allowance and makes progress.
    const before = sentParts();
    await indexSemanticChunks();
    expect(sentParts()).toBeGreaterThan(before);
  });

  it("answers a search over the cap with keyword results and 200", async () => {
    const { search } = await setup();
    await indexSemanticChunks();
    embeddingCalls.length = 0;
    process.env.EMBEDDING_WORKSPACE_DAILY_TOKEN_CAP = "1";
    const { status, body } = await search("downtime report checkout");
    expect(status).toBe(200);
    expect(body.results.length).toBeGreaterThan(0);
    expect(embeddingCalls).toEqual([]);
  });

  it("sends no request at all when a cap is 0", async () => {
    const { search } = await setup();
    process.env.EMBEDDING_DAILY_TOKEN_CAP = "0";
    expect((await indexSemanticChunks()).indexed).toBe(0);
    expect((await search("what caused the outage")).status).toBe(200);
    expect(embeddingCalls).toEqual([]);
    expect(await usageRows()).toEqual([]);
  });

  it("never records a usage row without a workspace", async () => {
    const { search } = await setup();
    await indexSemanticChunks();
    await search("what caused the outage");
    const rows = await usageRows();
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.filter((row) => !row.workspaceId)).toEqual([]);
  });
});
