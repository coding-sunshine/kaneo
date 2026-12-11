import { afterAll, beforeAll, describe, expect, it, vi } from "vite-plus/test";
import db from "../../apps/api/src/database";
import * as schema from "../../apps/api/src/database/schema";
import { addMeaning } from "../../apps/api/src/search/hybrid";
import { meaningDeps } from "../../apps/api/src/search/meaning-deps";
import { createApp } from "../../apps/api/src/index";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  type EvalWorld,
  EMBEDDING_URL,
  indexMeaning,
  seedEvalWorld,
  stubEmbeddings,
} from "./search-eval/fixtures";

// Task comments and document comments found by meaning, with access checked
// when the search runs. Concept vectors stand in for the embedding service.
describe("search by meaning: comment sources", () => {
  let world: EvalWorld;
  const ids: Record<string, string> = {};
  const embeddingCalls: string[][] = [];
  const { app } = createApp();
  const ALL = ["task", "document", "comment", "document_comment"] as const;

  beforeAll(async () => {
    await resetTestDatabase();
    stubEmbeddings();
    const inner = globalThis.fetch;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL, init?: RequestInit) => {
        if (String(url) === EMBEDDING_URL)
          embeddingCalls.push(
            (JSON.parse(String(init?.body)) as { input: string[] }).input,
          );
        return inner(url, init);
      }),
    );
    world = await seedEvalWorld();
    const [privateTeamComment] = await db
      .insert(schema.activityTable)
      .values({
        taskId: world.idOf("secretRoadmap"),
        userId: world.owner.user.id,
        type: "comment",
        content: "Downtime crashed the vault and we hid it from the team",
      })
      .returning();
    const [privateDocComment] = await db
      .insert(schema.documentCommentTable)
      .values({
        documentId: world.idOf("docPrivate"),
        userId: world.owner.user.id,
        content: "Downtime crashed the payroll export",
      })
      .returning();
    const [deletedDoc] = await db
      .insert(schema.documentTable)
      .values({
        workspaceId: world.workspaceId,
        title: "Old notes",
        content: "x",
        creatorId: world.owner.user.id,
        deletedAt: new Date(),
      })
      .returning();
    const [deletedDocComment] = await db
      .insert(schema.documentCommentTable)
      .values({
        documentId: (deletedDoc as { id: string }).id,
        userId: world.owner.user.id,
        content: "Downtime crashed the old notes",
      })
      .returning();
    const [publicDocComment] = await db
      .insert(schema.documentCommentTable)
      .values({
        documentId: world.idOf("docRunbook"),
        userId: world.owner.user.id,
        content: "Downtime crashed the pager last week",
      })
      .returning();
    ids.privateTeamComment = (privateTeamComment as { id: string }).id;
    ids.privateDocComment = (privateDocComment as { id: string }).id;
    ids.deletedDocComment = (deletedDocComment as { id: string }).id;
    ids.publicDocComment = (publicDocComment as { id: string }).id;
    await indexMeaning(world);
  });

  afterAll(() => vi.unstubAllGlobals());

  const found = async (as: "owner" | "restricted", query: string) => {
    const user = as === "owner" ? world.owner.user : world.restricted.user;
    const results = await addMeaning(
      [],
      {
        query,
        userId: user.id,
        workspaceId: world.workspaceId,
        kinds: [...ALL],
      },
      meaningDeps(user.id, world.workspaceId, {}),
    );
    return results;
  };

  it("returns a task comment as a comment result and a document comment as document_comment", async () => {
    const results = await found("owner", "why the site broke");
    const comment = results.find((r) => r.id === world.idOf("commentWentDown"));
    expect(comment).toMatchObject({
      type: "comment",
      matchedIn: "meaning",
      taskId: world.idOf("checkoutRedesign"),
    });
    const docComment = results.find((r) => r.id === ids.publicDocComment);
    expect(docComment).toMatchObject({
      type: "document_comment",
      documentId: world.idOf("docRunbook"),
    });
  });

  it("never returns a private-team comment to an outsider", async () => {
    const owner = await found("owner", "downtime crashed");
    expect(owner.map((r) => r.id)).toContain(ids.privateTeamComment);
    const outsider = await found("restricted", "downtime crashed");
    expect(outsider.map((r) => r.id)).not.toContain(ids.privateTeamComment);
    // The ticket it sits on stays hidden too.
    expect(outsider.map((r) => r.id)).not.toContain(
      world.idOf("secretRoadmap"),
    );
  });

  it("never returns a comment on a private document, or on a deleted one", async () => {
    const owner = await found("owner", "downtime crashed");
    expect(owner.map((r) => r.id)).toContain(ids.privateDocComment);
    expect(owner.map((r) => r.id)).not.toContain(ids.deletedDocComment);
    const outsider = await found("restricted", "downtime crashed");
    expect(outsider.map((r) => r.id)).not.toContain(ids.privateDocComment);
    expect(outsider.map((r) => r.id)).toContain(ids.publicDocComment);
  });

  it("leaves the comment sources out unless asked for", async () => {
    const user = world.owner.user;
    const results = await addMeaning(
      [],
      {
        query: "downtime crashed",
        userId: user.id,
        workspaceId: world.workspaceId,
        kinds: ["task", "document"],
      },
      meaningDeps(user.id, world.workspaceId, {}),
    );
    expect(results.some((r) => r.type.endsWith("comment"))).toBe(false);
  });

  it("embeds a repeated query once", async () => {
    mockAuthenticatedSession(world.owner.user);
    const url = `/api/search?${new URLSearchParams({
      q: "repeated cached sentence about downtime",
      workspaceId: world.workspaceId,
      meaning: "1",
    })}`;
    embeddingCalls.length = 0;
    expect((await app.request(url)).status).toBe(200);
    expect((await app.request(url)).status).toBe(200);
    expect(
      embeddingCalls.filter((c) => c[0]?.includes("repeated cached")),
    ).toHaveLength(1);
  });

  it("does not embed a one-word query", async () => {
    mockAuthenticatedSession(world.owner.user);
    embeddingCalls.length = 0;
    const res = await app.request(
      `/api/search?${new URLSearchParams({ q: "outage", workspaceId: world.workspaceId, meaning: "1" })}`,
    );
    expect(res.status).toBe(200);
    expect(embeddingCalls).toEqual([]);
  });
});
