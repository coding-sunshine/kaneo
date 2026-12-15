import { createHash, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";
import "../../apps/api/src/notification";
import { auth } from "../../apps/api/src/auth";
import db, { schema } from "../../apps/api/src/database";
import { createApp } from "../../apps/api/src/index";
import { needsYou } from "../../apps/api/src/notification/needs-you";
import { taskFollowerIds } from "../../apps/api/src/notification/task-followers";
import { alertsWorld, rowsFor } from "./helpers/alerts-world";
import { mockAnonymousSession, mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import { createProjectFixture } from "./helpers/fixtures";
import { restrictToProjects } from "./helpers/project-access/restrict-to-projects";

vi.mock("../../apps/api/src/events", async (original) => {
  const events = await original<typeof import("../../apps/api/src/events")>();
  return {
    ...events,
    publishEvent: (...args: Parameters<typeof events.publishEvent>) =>
      events.publishEvent(args[0], args[1], { waitForHandlers: true }),
  };
});
vi.mock("../../apps/api/src/notification/task-followers", async (original) => {
  const module =
    await original<
      typeof import("../../apps/api/src/notification/task-followers")
    >();
  return { ...module, taskFollowerIds: vi.fn(module.taskFollowerIds) };
});
vi.mock("../../apps/api/src/notification-preferences/delivery", () => ({
  deliverNotification: vi.fn(async () => undefined),
}));

beforeEach(resetTestDatabase);
afterEach(() => vi.unstubAllEnvs());

const { app } = createApp();
const asUser = (user: Parameters<typeof mockAuthenticatedSession>[0]) =>
  mockAuthenticatedSession(user);
const post = (
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
) =>
  app.request(`/api/notification${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });

async function askedWorld() {
  const w = await alertsWorld();
  const person = await w.join("Person");
  const stranger = await w.join("Stranger");
  const task = await w.task({
    assigneeId: person.id,
    followers: [w.actor.user.id],
  });
  const [row] = await db
    .insert(schema.notificationTable)
    .values({
      userId: person.id,
      type: "task_assignee_changed",
      resourceType: "task",
      resourceId: task.id,
      eventData: {
        taskTitle: task.title,
        actorId: w.actor.user.id,
        actorName: "Actor",
        ask: { text: "Take this", kind: "do" },
      },
    })
    .returning();
  return { ...w, person, stranger, task, row };
}

describe("GET /api/notification/needs-you", () => {
  it("splits needs-you from news, skips read, snoozed and chat rows, marks nothing", async () => {
    const w = await askedWorld();
    await db.insert(schema.notificationTable).values([
      {
        userId: w.person.id,
        type: "task_status_changed",
        resourceType: "task",
        resourceId: w.task.id,
      },
      {
        userId: w.person.id,
        type: "task_comment",
        resourceType: "task",
        resourceId: w.task.id,
        eventData: { needsYou: true, commentPreview: "hi" },
      },
      {
        userId: w.person.id,
        type: "task_mention",
        resourceType: "task",
        resourceId: w.task.id,
        isRead: true,
      },
      {
        userId: w.person.id,
        type: "task_mention",
        resourceType: "task",
        resourceId: w.task.id,
        snoozedUntil: new Date(Date.now() + 3_600_000),
      },
      { userId: w.person.id, type: "chat_mention" },
    ]);
    asUser(w.person);
    const response = await app.request(
      `/api/notification/needs-you?workspaceId=${w.workspaceId}&ticketId=${w.project.slug.toUpperCase()}-${w.task.number}`,
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(
      body.needsYou.map((item: { type: string }) => item.type).sort(),
    ).toEqual(["task_assignee_changed", "task_comment"]);
    expect(body.news.map((item: { type: string }) => item.type)).toEqual([
      "task_status_changed",
    ]);
    const asked = body.needsYou.find(
      (item: { id: string }) => item.id === w.row.id,
    );
    expect(asked).toMatchObject({
      taskId: w.task.id,
      ticketKey: `${w.project.slug.toUpperCase()}-${w.task.number}`,
      actorName: "Actor",
      ask: { text: "Take this", kind: "do" },
    });
    expect(body.ticket).toMatchObject({ id: w.task.id, title: w.task.title });
    const unread = (await rowsFor(w.person.id)).filter(
      (row) => row.isRead === false,
    );
    expect(unread).toHaveLength(5);
  });

  it("shows no ticket and no task rows to an API key without task read", async () => {
    const w = await askedWorld();
    mockAnonymousSession();
    const key = `test_${randomUUID()}`;
    await db.insert(schema.apikeyTable).values({
      referenceId: w.person.id,
      userId: w.person.id,
      key: createHash("sha256").update(key).digest("base64url"),
      permissions: JSON.stringify({ workspace: ["read"] }),
      enabled: true,
      rateLimitEnabled: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const response = await app.request(
      `/api/notification/needs-you?workspaceId=${w.workspaceId}&ticketId=${w.project.slug.toUpperCase()}-${w.task.number}`,
      { headers: { "x-api-key": key } },
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      needsYou: [],
      news: [],
      ticket: null,
    });
  });

  it("hides the ticket and its alerts from someone outside a private team", async () => {
    const w = await askedWorld();
    const elsewhere = await createProjectFixture({
      workspaceId: w.workspaceId,
    });
    await restrictToProjects(w.workspaceId, w.person.id, [
      elsewhere.project.id,
    ]);
    asUser(w.person);
    const response = await app.request(
      `/api/notification/needs-you?workspaceId=${w.workspaceId}&ticketId=${w.project.slug.toUpperCase()}-${w.task.number}`,
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      needsYou: [],
      news: [],
      ticket: null,
    });
  });
});

describe("POST /api/notification/{id}/respond", () => {
  it("posts the answer, closes the row and alerts the asker once", async () => {
    const w = await askedWorld();
    asUser(w.person);
    const response = await post(`/${w.row.id}/respond`, {
      response: "accept",
      note: "On it",
    });
    expect(response.status).toBe(200);
    const comments = await db
      .select()
      .from(schema.activityTable)
      .where(eq(schema.activityTable.taskId, w.task.id));
    expect(comments.map((comment) => comment.content)).toEqual([
      "Accepted: On it",
    ]);
    const [stored] = await db
      .select()
      .from(schema.notificationTable)
      .where(eq(schema.notificationTable.id, w.row.id));
    expect(stored).toMatchObject({ isRead: true });
    expect(stored.seenAt).not.toBeNull();
    const asker = await rowsFor(w.actor.user.id);
    expect(asker.map((row) => row.type)).toEqual(["ask_answered"]);
    expect(asker[0].eventData).toMatchObject({
      response: "accept",
      actorName: "Person",
    });
    expect(needsYou(asker[0])).toBe(false);
    const [task] = await db
      .select()
      .from(schema.taskTable)
      .where(eq(schema.taskTable.id, w.task.id));
    expect(task.status).toBe(w.task.status);
  });

  it.each(["question", "decline"])(
    "needs the asker when the answer is %s",
    async (answer) => {
      const w = await askedWorld();
      asUser(w.person);
      await post(`/${w.row.id}/respond`, { response: answer, note: "Which?" });
      const [row] = await rowsFor(w.actor.user.id, "ask_answered");
      expect(needsYou(row)).toBe(true);
    },
  );

  it("posts one comment when answered twice", async () => {
    const w = await askedWorld();
    asUser(w.person);
    const first = await post(`/${w.row.id}/respond`, { response: "done" });
    const second = await post(`/${w.row.id}/respond`, { response: "done" });
    expect(second.status).toBe(200);
    expect((await second.json()).eventData.answered).toEqual(
      (await first.json()).eventData.answered,
    );
    const comments = await db
      .select()
      .from(schema.activityTable)
      .where(eq(schema.activityTable.taskId, w.task.id));
    expect(comments).toHaveLength(1);
    expect(await rowsFor(w.actor.user.id, "ask_answered")).toHaveLength(1);
  });

  it("answers 404 the same for someone else's row and a missing row", async () => {
    const w = await askedWorld();
    asUser(w.stranger);
    const others = await post(`/${w.row.id}/respond`, { response: "accept" });
    const missing = await post(`/does-not-exist/respond`, {
      response: "accept",
    });
    expect(others.status).toBe(404);
    expect(await others.text()).toBe(await missing.text());
    const comments = await db
      .select()
      .from(schema.activityTable)
      .where(eq(schema.activityTable.taskId, w.task.id));
    expect(comments).toHaveLength(0);
  });

  it("changes the due date when one is given", async () => {
    const w = await askedWorld();
    asUser(w.person);
    await post(`/${w.row.id}/respond`, {
      response: "accept",
      dueDate: "2031-05-04",
    });
    const [task] = await db
      .select()
      .from(schema.taskTable)
      .where(eq(schema.taskTable.id, w.task.id));
    expect(task.dueDate?.toISOString().slice(0, 10)).toBe("2031-05-04");
  });

  it("keeps the answer when a later step of the comment fails", async () => {
    const w = await askedWorld();
    asUser(w.person);
    vi.mocked(taskFollowerIds).mockRejectedValueOnce(new Error("boom"));
    const first = await post(`/${w.row.id}/respond`, { response: "done" });
    expect(first.status).toBe(200);
    const second = await post(`/${w.row.id}/respond`, { response: "done" });
    const comments = await db
      .select()
      .from(schema.activityTable)
      .where(eq(schema.activityTable.taskId, w.task.id));
    expect(comments).toHaveLength(1);
    expect((await first.json()).eventData.answered).toEqual({
      response: "done",
      commentId: comments[0].id,
    });
    expect((await second.json()).eventData.answered.commentId).toBe(
      comments[0].id,
    );
    expect(await rowsFor(w.actor.user.id, "ask_answered")).toHaveLength(1);
  });

  it("clears the claim when the comment was never inserted", async () => {
    const w = await askedWorld();
    asUser(w.person);
    const response = await post(`/${w.row.id}/respond`, {
      response: "accept",
      dueDate: "not a date",
    });
    expect(response.status).toBe(400);
    const [stored] = await db
      .select()
      .from(schema.notificationTable)
      .where(eq(schema.notificationTable.id, w.row.id));
    expect(stored.isRead).toBe(false);
  });

  describe("billing", () => {
    beforeEach(async () => {
      vi.stubEnv("KANEO_CLOUD", "true");
      vi.stubEnv("CREEM_API_KEY", "creem_test_dummy");
      vi.stubEnv("CREEM_WEBHOOK_SECRET", "whsec_dummy");
    });

    async function expiredWorld() {
      const w = await askedWorld();
      await db.insert(schema.workspaceBillingTable).values({
        workspaceId: w.workspaceId,
        foundingFree: false,
        trialEndsAt: new Date(Date.now() - 60_000),
      });
      asUser(w.person);
      return w;
    }

    it("refuses a due date in an expired workspace and changes nothing", async () => {
      const w = await expiredWorld();
      const response = await post(`/${w.row.id}/respond`, {
        response: "accept",
        dueDate: "2031-05-04",
      });
      expect(response.status).toBe(402);
      const [stored] = await db
        .select()
        .from(schema.notificationTable)
        .where(eq(schema.notificationTable.id, w.row.id));
      expect(stored.isRead).toBe(false);
    });

    it("still takes an answer without a due date", async () => {
      const w = await expiredWorld();
      const response = await post(`/${w.row.id}/respond`, {
        response: "accept",
      });
      expect(response.status).toBe(200);
    });
  });

  describe("who may answer", () => {
    it("answers 403 to an API key that can only read tasks", async () => {
      const w = await askedWorld();
      mockAnonymousSession();
      const key = `test_${randomUUID()}`;
      await db.insert(schema.apikeyTable).values({
        referenceId: w.person.id,
        userId: w.person.id,
        key: createHash("sha256").update(key).digest("base64url"),
        permissions: JSON.stringify({ task: ["read"] }),
        enabled: true,
        rateLimitEnabled: false,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      const response = await post(
        `/${w.row.id}/respond`,
        { response: "accept" },
        { "x-api-key": key },
      );
      expect(response.status).toBe(403);
      expect(
        await db
          .select()
          .from(schema.activityTable)
          .where(eq(schema.activityTable.taskId, w.task.id)),
      ).toHaveLength(0);
    });

    it("answers 404 once the person lost access to the private team", async () => {
      const w = await askedWorld();
      const elsewhere = await createProjectFixture({
        workspaceId: w.workspaceId,
      });
      await restrictToProjects(w.workspaceId, w.person.id, [
        elsewhere.project.id,
      ]);
      asUser(w.person);
      const response = await post(`/${w.row.id}/respond`, {
        response: "accept",
      });
      expect(response.status).toBe(404);
      expect(
        await db
          .select()
          .from(schema.activityTable)
          .where(eq(schema.activityTable.taskId, w.task.id)),
      ).toHaveLength(0);
    });

    it("refuses a session limited to documents", async () => {
      const w = await askedWorld();
      const sessionFor = (mcpScope: string | null) =>
        vi.spyOn(auth.api, "getSession").mockResolvedValue({
          session: {
            id: "scoped",
            token: "scoped",
            userId: w.person.id,
            expiresAt: new Date(Date.now() + 3_600_000),
            createdAt: new Date(),
            updatedAt: new Date(),
            ipAddress: null,
            userAgent: null,
            mcpScope,
          },
          user: w.person,
        } as never);
      sessionFor("docs:write");
      const response = await post(`/${w.row.id}/respond`, {
        response: "accept",
      });
      expect(response.status).toBe(403);
      expect(
        await db
          .select()
          .from(schema.activityTable)
          .where(eq(schema.activityTable.taskId, w.task.id)),
      ).toHaveLength(0);
      sessionFor(null);
      expect(
        (await post(`/${w.row.id}/respond`, { response: "accept" })).status,
      ).toBe(200);
    });
  });
});

describe("marking read", () => {
  it("sets seenAt once, and unread clears only isRead", async () => {
    const w = await askedWorld();
    asUser(w.person);
    const patch = (path: string) =>
      app.request(`/api/notification/${w.row.id}/${path}`, { method: "PATCH" });
    expect((await patch("read")).status).toBe(200);
    const [read] = await rowsFor(w.person.id);
    expect(read.seenAt).not.toBeNull();
    await patch("unread");
    const [unread] = await rowsFor(w.person.id);
    expect(unread.isRead).toBe(false);
    expect(unread.seenAt?.getTime()).toBe(read.seenAt?.getTime());
    await app.request("/api/notification/read-all", { method: "PATCH" });
    const [all] = await rowsFor(w.person.id);
    expect(all.isRead).toBe(true);
    expect(all.seenAt?.getTime()).toBe(read.seenAt?.getTime());
  });
});

describe("PUT /api/task/{id}", () => {
  it("carries the ask to the new assignee", async () => {
    const w = await askedWorld();
    // Changing the assignee needs task:assign, which plain members lack.
    await db
      .update(schema.workspaceUserTable)
      .set({ role: "admin" })
      .where(eq(schema.workspaceUserTable.userId, w.actor.user.id));
    asUser(w.actor.user);
    const response = await app.request(`/api/task/${w.task.id}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        title: w.task.title,
        description: "",
        priority: "low",
        status: w.task.status,
        projectId: w.project.id,
        position: 1,
        userId: w.stranger.id,
        ask: { text: "Please take over", kind: "do" },
      }),
    });
    expect(response.status).toBe(200);
    const [row] = await rowsFor(w.stranger.id, "task_assignee_changed");
    expect(row.eventData).toMatchObject({
      ask: { text: "Please take over", kind: "do" },
    });
  });
});
