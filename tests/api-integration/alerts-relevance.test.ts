import * as email from "@kaneo/email";
import { eq, sql } from "drizzle-orm";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";
import db, { schema } from "../../apps/api/src/database";
import { createApp } from "../../apps/api/src/index";
import { sendAskEmails } from "../../apps/api/src/scheduler/ask-email";
import { resetAskEmailBackoff } from "../../apps/api/src/scheduler/ask-email-backoff";
import { alertsWorld } from "./helpers/alerts-world";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";

vi.mock("@kaneo/email", async (original) => ({
  ...(await original<object>()),
  isSmtpConfigured: () => true,
  sendNotificationEmail: vi.fn(async () => ({ success: true })),
}));

// Lets a test change a row between the read and the claim.
const between = vi.hoisted(() => ({
  run: null as null | (() => Promise<void>),
}));
vi.mock("../../apps/api/src/notification/resource-access", async (original) => {
  const access =
    await original<
      typeof import("../../apps/api/src/notification/resource-access")
    >();
  return {
    ...access,
    canReceiveResourceNotification: async (
      ...args: Parameters<typeof access.canReceiveResourceNotification>
    ) => {
      const hook = between.run;
      between.run = null;
      await hook?.();
      return access.canReceiveResourceNotification(...args);
    },
  };
});

const sent = vi.mocked(email.sendNotificationEmail);
const start = new Date("2026-01-05T10:00:00.000Z");
const at = (minutes: number) => new Date(start.getTime() + minutes * 60_000);
const to = (address: string) =>
  sent.mock.calls.filter(([target]) => target === address);

async function world() {
  const w = await alertsWorld();
  const person = await w.join("Person");
  const other = await w.join("Other");
  const [done] = await db
    .select()
    .from(schema.columnTable)
    .where(eq(schema.columnTable.projectId, w.project.id))
    .then((rows) => rows.filter((row) => row.isFinal));
  const alerts = (
    userId: string,
    resourceId: string,
    count = 1,
    over: Partial<typeof schema.notificationTable.$inferInsert> = {},
  ) =>
    db
      .insert(schema.notificationTable)
      .values(
        Array.from({ length: count }, (_, index) => ({
          userId,
          type: "task_assignee_changed",
          eventData: { taskTitle: "x", actorName: "Sam" },
          resourceId,
          resourceType: "task",
          createdAt: new Date(start.getTime() + index),
          ...over,
        })),
      )
      .returning();
  return { ...w, person, other, done, alerts };
}

describe("API integration: only alerts that still matter", () => {
  beforeEach(async () => {
    vi.stubEnv("ASK_EMAILS", "true");
    await resetTestDatabase();
    vi.clearAllMocks();
    resetAskEmailBackoff();
  });
  afterEach(() => vi.unstubAllEnvs());

  it("is not blocked by 500 older rows about finished work", async () => {
    const w = await world();
    const finished = await w.task({ assigneeId: w.person.id });
    await db
      .update(schema.taskTable)
      .set({ columnId: w.done.id, status: w.done.slug })
      .where(eq(schema.taskTable.id, finished.id));
    await w.alerts(w.person.id, finished.id, 500, {
      createdAt: new Date(start.getTime() - 3_600_000),
    });
    const live = await w.task({ assigneeId: w.person.id });
    await w.alerts(w.person.id, live.id);
    await sendAskEmails(at(10));
    expect(to(w.person.email)).toHaveLength(1);
  });

  it("is not blocked by 500 unreadable rows of another person", async () => {
    const w = await world();
    const task = await w.task({ assigneeId: w.person.id });
    await w.alerts(w.other.id, task.id, 500, {
      createdAt: new Date(start.getTime() - 3_600_000),
    });
    await db
      .delete(schema.workspaceUserTable)
      .where(eq(schema.workspaceUserTable.userId, w.other.id));
    await w.alerts(w.person.id, task.id);
    await sendAskEmails(at(10));
    expect(to(w.person.email)).toHaveLength(1);
    expect(to(w.other.email)).toHaveLength(0);
  });

  it("sends a row whose createdAt has microseconds", async () => {
    const w = await world();
    const task = await w.task({ assigneeId: w.person.id });
    await w.alerts(w.person.id, task.id, 1, { createdAt: at(0) });
    await db.execute(
      sql`update notification set created_at = created_at + interval '456 microseconds'`,
    );
    await sendAskEmails(at(10));
    expect(to(w.person.email)).toHaveLength(1);
  });

  it("leaves a row that changed after it was read for the next run", async () => {
    const w = await world();
    const task = await w.task({ assigneeId: w.person.id });
    const [row] = await w.alerts(w.person.id, task.id);
    between.run = async () => {
      await db
        .update(schema.notificationTable)
        .set({ createdAt: at(8) })
        .where(eq(schema.notificationTable.id, row.id));
    };
    await sendAskEmails(at(10));
    expect(to(w.person.email)).toHaveLength(0);
    const [after] = await db
      .select()
      .from(schema.notificationTable)
      .where(eq(schema.notificationTable.id, row.id));
    expect(after.emailedAt).toBeNull();
    await sendAskEmails(at(20));
    expect(to(w.person.email)).toHaveLength(1);
  });

  it("keeps finished, reassigned, archived and missing-task rows out of needsYou, and the rest in", async () => {
    const w = await world();
    const todo = (await w.task({ assigneeId: w.person.id })).id;
    const finished = await w.task({ assigneeId: w.person.id });
    await db
      .update(schema.taskTable)
      .set({ columnId: w.done.id, status: w.done.slug })
      .where(eq(schema.taskTable.id, finished.id));
    const bySlug = await w.task({ assigneeId: w.person.id });
    await db
      .update(schema.taskTable)
      .set({ columnId: null, status: w.done.slug })
      .where(eq(schema.taskTable.id, bySlug.id));
    const reassigned = (await w.task({ assigneeId: w.other.id })).id;
    const archived = await w.task({ assigneeId: w.person.id });
    await db
      .update(schema.taskTable)
      .set({ archivedAt: new Date() })
      .where(eq(schema.taskTable.id, archived.id));
    const canceled = await w.task({ assigneeId: w.person.id });
    await db
      .update(schema.taskTable)
      .set({ canceledAt: new Date() })
      .where(eq(schema.taskTable.id, canceled.id));
    const mention = await w.task({ assigneeId: w.other.id });
    const rows = (id: string, type = "task_assignee_changed") =>
      db.insert(schema.notificationTable).values({
        userId: w.person.id,
        type,
        resourceType: "task",
        resourceId: id,
      });
    await rows(todo);
    await rows(finished.id);
    await rows(bySlug.id);
    await rows(reassigned);
    await rows(archived.id);
    await rows(canceled.id);
    // A mention needs the person whoever holds the task, while it is open.
    await rows(mention.id, "task_mention");
    await db.insert(schema.notificationTable).values({
      userId: w.person.id,
      type: "design_review_requested",
    });
    mockAuthenticatedSession(w.person);
    const { app } = createApp();
    const response = await app.request(
      `/api/notification/needs-you?workspaceId=${w.workspaceId}`,
    );
    const body = await response.json();
    expect(
      body.needsYou
        .map((item: { taskId: string | null }) => item.taskId)
        .sort(),
    ).toEqual([null, todo, mention.id].sort());
  });
});
