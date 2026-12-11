import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { setBudget } from "../../apps/api/src/agent/budget";
import db, { schema } from "../../apps/api/src/database";
import {
  chatChannelMemberTable,
  chatChannelTable,
  chatMessageTable,
  documentTable,
} from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import { model, reply } from "./helpers/agent-model";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";
import { restrictToProjects } from "./helpers/project-access/restrict-to-projects";

vi.mock("../../apps/api/src/agent/openrouter", async (original) => ({
  ...(await original<object>()),
  createCompletion: vi.fn(async (messages: never) => {
    model.seen.push(messages);
    const next = model.queue.shift();
    if (!next) throw new Error("no scripted reply");
    return next;
  }),
}));

type User = typeof schema.userTable.$inferSelect;
const { app } = createApp();
const json = (method: string, body: unknown) => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

const ask = (user: User, workspaceId: string, question: string) => {
  mockAuthenticatedSession(user);
  return app.request(
    "/api/search/ask",
    json("POST", { workspaceId, question }),
  );
};

const turn = async (user: User, ws: string, searchAnswer: boolean) => {
  mockAuthenticatedSession(user);
  return app.request(
    `/api/agent/workspace/${ws}/ai-features`,
    json("PUT", { searchAnswer }),
  );
};

async function setup() {
  const owner = await createWorkspaceMember({ role: "owner" });
  const ws = owner.workspace.id;
  const open = await createProjectFixture({ workspaceId: ws });
  const closed = await createProjectFixture({ workspaceId: ws });
  const task = async (
    fixture: typeof open,
    title: string,
    description: string,
  ) => {
    const [row] = await db
      .insert(schema.taskTable)
      .values({
        projectId: fixture.project.id,
        title,
        description,
        number: Math.floor(Math.random() * 1e6),
        status: fixture.columns.todo.slug,
        columnId: fixture.columns.todo.id,
      })
      .returning();
    if (!row) throw new Error("task not created");
    return row;
  };
  const visible = await task(
    open,
    "Pelican rollout plan",
    "pelican rollout in March",
  );
  const hidden = await task(
    closed,
    "Pelican budget secret",
    "pelican budget kept private zebra",
  );
  const [doc] = await db
    .insert(documentTable)
    .values({
      workspaceId: ws,
      title: "Pelican notes",
      content: "pelican launch notes for everyone",
      creatorId: owner.user.id,
      scope: "workspace",
    })
    .returning();
  const [noAi] = await db
    .insert(chatChannelTable)
    .values({
      workspaceId: ws,
      name: "noai",
      createdBy: owner.user.id,
      aiDisabled: true,
    })
    .returning();
  await db
    .insert(chatChannelMemberTable)
    .values({ channelId: noAi.id, userId: owner.user.id });
  await db.insert(chatMessageTable).values({
    channelId: noAi.id,
    body: "pelican gossip in the no AI channel",
    userId: owner.user.id,
  });
  const member = (await createWorkspaceMember()).user;
  await db.insert(schema.workspaceUserTable).values({
    workspaceId: ws,
    userId: member.id,
    role: "member",
    joinedAt: new Date(),
  });
  await restrictToProjects(ws, member.id, [open.project.id]);
  return { owner: owner.user, member, ws, visible, hidden, doc };
}

describe("API integration: ask over search", () => {
  beforeEach(async () => {
    await resetTestDatabase();
    process.env.OPENROUTER_API_KEY = "test-key";
    model.queue.length = 0;
    model.seen.length = 0;
  });

  it("is off until an admin turns it on, and makes no model call", async () => {
    const { owner, ws } = await setup();
    const res = await ask(owner, ws, "what is the pelican plan");
    expect(res.status).toBe(403);
    expect(((await res.json()) as { message: string }).message).toMatch(
      /search answers/i,
    );
    expect(model.seen).toHaveLength(0);
  });

  it("answers with sources the reader can open, and sends no private content", async () => {
    const { owner, member, ws, visible, hidden, doc } = await setup();
    expect((await turn(owner, ws, true)).status).toBe(200);
    model.queue.push(
      reply(
        JSON.stringify({
          answer: "The pelican rollout is in March.",
          sources: [visible.id, hidden.id, "made-up"],
        }),
      ),
    );
    const res = await ask(member, ws, "what is the pelican rollout plan");
    expect(res.status, await res.clone().text()).toBe(200);
    const body = (await res.json()) as {
      answer: string;
      sources: { id: string }[];
      results: { id: string }[];
    };
    expect(body.answer).toBe("The pelican rollout is in March.");
    expect(body.sources.map((s) => s.id)).toEqual([visible.id]);
    const ids = body.results.map((r) => r.id);
    expect(ids).toContain(visible.id);
    expect(ids).toContain(doc?.id);
    expect(ids).not.toContain(hidden.id);
    expect(model.seen).toHaveLength(1);
    const sent = JSON.stringify(model.seen[0]);
    expect(sent).toContain("pelican rollout in March");
    expect(sent).not.toContain("zebra");
    expect(sent).not.toContain("no AI channel");
  });

  it("returns the results with a null answer when no chat model is set up", async () => {
    const { owner, ws, visible } = await setup();
    await turn(owner, ws, true);
    delete process.env.OPENROUTER_API_KEY;
    const res = await ask(owner, ws, "what is the pelican rollout plan");
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      answer: string | null;
      results: { id: string }[];
    };
    expect(body.answer).toBeNull();
    expect(body.results.map((r) => r.id)).toContain(visible.id);
    expect(model.seen).toHaveLength(0);
  });

  it("stops with 429 when the budget is used up, before any model call", async () => {
    const { owner, ws } = await setup();
    await turn(owner, ws, true);
    await setBudget(ws, { userDailyTokens: 0, workspaceMonthlyTokens: null });
    const res = await ask(owner, ws, "what is the pelican rollout plan");
    expect(res.status).toBe(429);
    expect(model.seen).toHaveLength(0);
  });

  it("refuses a person outside the workspace", async () => {
    const { owner, ws } = await setup();
    await turn(owner, ws, true);
    const outsider = (await createWorkspaceMember()).user;
    const res = await ask(outsider, ws, "what is the pelican rollout plan");
    expect([403, 404]).toContain(res.status);
    expect(model.seen).toHaveLength(0);
  });

  it("lets only admins read and set the rerank and answer switches", async () => {
    const { owner, member, ws } = await setup();
    expect((await turn(member, ws, true)).status).toBe(403);
    mockAuthenticatedSession(owner);
    const set = await app.request(
      `/api/agent/workspace/${ws}/ai-features`,
      json("PUT", { searchRerank: true, searchAnswer: true }),
    );
    expect(set.status).toBe(200);
    mockAuthenticatedSession(member);
    const got = await app.request(`/api/agent/workspace/${ws}/ai-features`);
    expect(await got.json()).toMatchObject({
      searchRerank: true,
      searchAnswer: true,
    });
  });
});
