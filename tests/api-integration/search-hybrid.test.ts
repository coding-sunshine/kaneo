import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import db, { schema } from "../../apps/api/src/database";
import { documentTable } from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import { indexSemanticChunks } from "../../apps/api/src/semantic-search/index-chunks";
import { saveSemanticSearchSwitch } from "../../apps/api/src/semantic-search/workspace-setting";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";

// Texts with different words but one concept share a dimension.
const CONCEPTS = [
  ["outage", "downtime", "crashed", "broke"],
  ["pizza", "lunch"],
];
const fakeEmbedding = (text: string) =>
  CONCEPTS.map(
    (words) =>
      (text.toLowerCase().match(/[a-z]+/g) ?? []).filter((w) =>
        words.includes(w),
      ).length,
  );
const realFetch = globalThis.fetch;
const embeddingCalls: string[][] = [];
let embeddingDown = false;

type Hit = { id: string; type: string; matchedIn?: string; snippet?: string };

async function setup() {
  const member = await createWorkspaceMember({ role: "owner" });
  const ws = member.workspace.id;
  const { project, columns } = await createProjectFixture({ workspaceId: ws });
  const { app } = createApp();
  const task = async (title: string, description: string, number: number) =>
    (
      await db
        .insert(schema.taskTable)
        .values({
          projectId: project.id,
          title,
          description,
          number,
          status: "to-do",
          columnId: columns.todo.id,
        })
        .returning()
    )[0] as typeof schema.taskTable.$inferSelect;
  const search = async (q: string, meaning = true) => {
    mockAuthenticatedSession(member.user);
    const res = await app.request(
      `/api/search?${new URLSearchParams({ q, workspaceId: ws, ...(meaning ? { meaning: "1" } : {}) })}`,
    );
    expect(res.status, await res.clone().text()).toBe(200);
    return (await res.json()).results as Hit[];
  };
  return { member, ws, task, search };
}

describe("search: hybrid keyword and meaning", () => {
  beforeEach(async () => {
    await resetTestDatabase();
    process.env.EMBEDDING_API_KEY = "test-embedding-key";
    process.env.EMBEDDING_API_URL = "https://embeddings.example.test/v1";
    embeddingCalls.length = 0;
    embeddingDown = false;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL, init?: RequestInit) => {
        if (String(url) !== process.env.EMBEDDING_API_URL)
          return realFetch(url, init);
        if (embeddingDown) return new Response("no", { status: 503 });
        const { input } = JSON.parse(String(init?.body)) as { input: string[] };
        embeddingCalls.push(input);
        return new Response(
          JSON.stringify({
            data: input.map((text, index) => ({
              index,
              embedding: fakeEmbedding(text),
            })),
          }),
        );
      }),
    );
  });

  it("adds a task found only by meaning, and only when the setting is on", async () => {
    const { member, ws, task, search } = await setup();
    const meant = await task("Checkout page", "downtime after the release", 1);
    await task("Lunch plan", "pizza on friday", 2);
    const query = "what caused outage";

    expect(await search(query)).toEqual([]);

    await saveSemanticSearchSwitch(ws, member.user.id, true);
    await indexSemanticChunks();
    embeddingCalls.length = 0;
    const hit = (await search(query)).find((r) => r.id === meant.id);
    expect(hit).toMatchObject({ type: "task", matchedIn: "meaning" });
    expect(hit?.snippet).toContain("downtime");
    expect(embeddingCalls).toEqual([[query]]);

    // Without the flag: keyword only, no embedding call.
    embeddingCalls.length = 0;
    expect((await search(query, false)).find((r) => r.id === meant.id)).toBe(
      undefined,
    );
    expect(embeddingCalls).toEqual([]);

    // Under 3 words: meaning joins in at a reduced weight, so it still embeds.
    embeddingCalls.length = 0;
    expect(
      (await search("outage cause")).find((r) => r.id === meant.id),
    ).toMatchObject({ matchedIn: "meaning" });
    expect(embeddingCalls).toEqual([["outage cause"]]);

    // Embedding failure: keyword results only. A query not seen before, since
    // a cached vector would not call the embedding service again.
    embeddingDown = true;
    expect(await search("what triggered outage")).toEqual([]);
  });

  it("never returns a document the caller cannot read", async () => {
    const { member, ws, search } = await setup();
    const other = await createWorkspaceMember({ role: "owner" });
    const [secret] = await db
      .insert(documentTable)
      .values({
        workspaceId: ws,
        title: "Private postmortem",
        content: "the site crashed and we lost downtime",
        creatorId: other.user.id,
        scope: "private",
      })
      .returning();
    await saveSemanticSearchSwitch(ws, member.user.id, true);
    await indexSemanticChunks();
    const hits = await search("what caused outage");
    expect(hits.find((r) => r.id === secret?.id)).toBeUndefined();
  });
});
