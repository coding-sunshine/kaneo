import * as email from "@kaneo/email";
import { eq } from "drizzle-orm";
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
import { deliverNotification } from "../../apps/api/src/notification-preferences/delivery";
import { sendAskEmails } from "../../apps/api/src/scheduler/ask-email";
import { resetAskEmailBackoff } from "../../apps/api/src/scheduler/ask-email-backoff";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";

vi.mock("@kaneo/email", async (original) => ({
  ...(await original<object>()),
  isSmtpConfigured: () => true,
  sendNotificationEmail: vi.fn(async () => ({ success: true })),
}));

const sent = vi.mocked(email.sendNotificationEmail);
const minutes = (count: number) => count * 60_000;
// A Monday morning in UTC; rows and runs are pinned around it.
const start = new Date("2026-01-05T10:00:00.000Z");
const at = (offset: number) => new Date(start.getTime() + minutes(offset));

type Seeded = Awaited<ReturnType<typeof createWorkspaceMember>>;

async function setup() {
  const actor = await createWorkspaceMember({ role: "owner", userName: "Sam" });
  const person = await createWorkspaceMember({ userName: "Pat" });
  const ws = actor.workspace.id;
  await db.insert(schema.workspaceUserTable).values({
    workspaceId: ws,
    userId: person.user.id,
    role: "member",
    joinedAt: new Date(),
  });
  const { project, columns } = await createProjectFixture({ workspaceId: ws });
  let counter = 0;
  const task = async (
    over: Partial<typeof schema.taskTable.$inferInsert> = {},
  ) => {
    counter += 1;
    const [row] = await db
      .insert(schema.taskTable)
      .values({
        projectId: project.id,
        title: `Task ${counter}`,
        number: counter,
        userId: person.user.id,
        status: "to-do",
        ...over,
      })
      .returning();
    return row as typeof schema.taskTable.$inferSelect;
  };
  const alert = async (
    taskId: string,
    over: Partial<typeof schema.notificationTable.$inferInsert> = {},
  ) => {
    const [row] = await db
      .insert(schema.notificationTable)
      .values({
        userId: person.user.id,
        type: "task_assignee_changed",
        eventData: { taskTitle: "x", actorName: "Sam" },
        resourceId: taskId,
        resourceType: "task",
        createdAt: at(0),
        ...over,
      })
      .returning();
    return row as typeof schema.notificationTable.$inferSelect;
  };
  const emailed = async (id: string) =>
    (
      await db
        .select({ at: schema.notificationTable.emailedAt })
        .from(schema.notificationTable)
        .where(eq(schema.notificationTable.id, id))
    )[0]?.at ?? null;
  return { actor, person, ws, project, columns, task, alert, emailed };
}

const to = (member: Seeded) =>
  sent.mock.calls.filter(([address]) => address === member.user.email);

describe("API integration: grouped email for alerts that need you", () => {
  beforeEach(async () => {
    vi.stubEnv("ASK_EMAILS", "true");
    await resetTestDatabase();
    vi.clearAllMocks();
    resetAskEmailBackoff();
  });
  afterEach(() => vi.unstubAllEnvs());

  it("sends nothing at all while ASK_EMAILS is unset", async () => {
    vi.stubEnv("ASK_EMAILS", "");
    const { person, task, alert } = await setup();
    await alert((await task()).id);
    await sendAskEmails(at(10));
    expect(to(person)).toHaveLength(0);
  });

  it("groups 12 assignments from two minutes into one email, ten lines and a count", async () => {
    const { person, task, alert } = await setup();
    for (let index = 0; index < 12; index++)
      await alert((await task()).id, { createdAt: at(index / 6) });
    await sendAskEmails(at(10));
    await sendAskEmails(at(11));
    expect(to(person)).toHaveLength(1);
    const [, subject, data] = to(person)[0] ?? [];
    expect(subject).toBe("12 things need you in Integration Test Workspace");
    expect(data?.items).toHaveLength(10);
    expect(data?.moreText).toBe("and 2 more");
    expect(data?.items?.[0]?.href).toContain("/task/");
    expect(data?.settingsUrl).toContain("/settings/account/notifications");
  });

  it("names the ask in the subject and waits for the 5 minute settle", async () => {
    const { person, task, alert } = await setup();
    await alert((await task()).id, {
      type: "task_mention",
      eventData: {
        actorName: "Sam",
        ask: { text: "Approve the copy\r\nBcc: a@example.com", kind: "decide" },
      },
    });
    await sendAskEmails(at(3));
    expect(to(person)).toHaveLength(0);
    await sendAskEmails(at(6));
    expect(sent.mock.calls[0]?.[1]).toBe(
      "Sam needs you: Approve the copy Bcc: a@example.com",
    );
  });

  it("sends nothing for a row that was seen or read", async () => {
    const { person, task, alert } = await setup();
    await alert((await task()).id, { seenAt: at(2) });
    await alert((await task()).id, { isRead: true });
    await sendAskEmails(at(10));
    expect(to(person)).toHaveLength(0);
  });

  it("waits 2 hours after a live channel took the row", async () => {
    const { person, task, alert } = await setup();
    await alert((await task()).id, { deliveredAt: at(1) });
    await sendAskEmails(at(100));
    expect(to(person)).toHaveLength(0);
    await sendAskEmails(at(125));
    expect(to(person)).toHaveLength(1);
  });

  it("holds a second email within the hour, but an urgent one goes", async () => {
    const { person, task, alert } = await setup();
    await alert((await task()).id);
    await sendAskEmails(at(10));
    expect(to(person)).toHaveLength(1);
    await alert((await task()).id, { createdAt: at(11) });
    await sendAskEmails(at(20));
    expect(to(person)).toHaveLength(1);
    await alert((await task({ priority: "urgent" })).id, { createdAt: at(21) });
    await sendAskEmails(at(30));
    expect(to(person)).toHaveLength(2);
    // Both waiting rows travel in the one urgent email.
    expect(to(person)[1]?.[2]?.items).toHaveLength(2);
  });

  it("holds a row for quiet hours and sends it when the window opens", async () => {
    const { person, task, alert } = await setup();
    await db.insert(schema.userNotificationPreferenceTable).values({
      userId: person.user.id,
      scheduleEnabled: true,
      scheduleTimezone: "UTC",
      scheduleDays: [1, 2, 3, 4, 5],
      scheduleStart: "12:00",
      scheduleEnd: "18:00",
    });
    // Three days old: past the 24 hour limit, inside a schedule's 7 days.
    await alert((await task()).id, { createdAt: at(-3 * 24 * 60) });
    await sendAskEmails(at(30));
    expect(to(person)).toHaveLength(0);
    await sendAskEmails(at(150));
    expect(to(person)).toHaveLength(1);
  });

  it("gives the claim back when the send fails, then retries", async () => {
    const { person, task, alert, emailed } = await setup();
    const row = await alert((await task()).id);
    sent.mockRejectedValueOnce(new Error("smtp down"));
    expect(await sendAskEmails(at(10))).toEqual({ degraded: true });
    expect(await emailed(row.id)).toBeNull();
    // The person is left alone for 5 minutes after a failure.
    expect(await sendAskEmails(at(11))).toEqual({ degraded: false });
    expect(to(person)).toHaveLength(1);
    expect(await sendAskEmails(at(16))).toEqual({ degraded: false });
    expect(to(person)).toHaveLength(2);
    expect(await emailed(row.id)).not.toBeNull();
  });

  it("backs off 5, 15, then 60 minutes after repeated failures", async () => {
    const { person, task, alert } = await setup();
    await alert((await task()).id);
    for (let n = 0; n < 4; n++)
      sent.mockRejectedValueOnce(new Error("smtp down"));
    for (const minute of [10, 14, 16, 30, 32, 91, 93]) {
      await sendAskEmails(at(minute));
    }
    // Tried at 10 (wait 5), 16 (wait 15), 32 (wait 60), 93.
    expect(to(person)).toHaveLength(4);
  });

  it("emails an overdue issue once, not on every new comment", async () => {
    const { person, task, alert } = await setup();
    const overdue = await task({ dueDate: at(-24 * 60) });
    await alert(overdue.id);
    await sendAskEmails(at(10));
    expect(to(person)).toHaveLength(1);
    for (const minute of [11, 12]) {
      await alert(overdue.id, {
        type: "task_comment",
        eventData: { needsYou: true, actorName: "Sam" },
        createdAt: at(minute),
      });
      await sendAskEmails(at(minute + 6));
    }
    expect(to(person)).toHaveLength(1);
    // Another pressing issue is still let through within the hour.
    await alert((await task({ priority: "urgent" })).id, { createdAt: at(20) });
    await sendAskEmails(at(30));
    expect(to(person)).toHaveLength(2);
  });

  it("sends once when two runs overlap", async () => {
    const { person, task, alert } = await setup();
    for (let index = 0; index < 3; index++) await alert((await task()).id);
    await Promise.all([sendAskEmails(at(10)), sendAskEmails(at(10))]);
    expect(to(person)).toHaveLength(1);
  });

  it("sends nothing to someone who lost access, was reassigned, or whose issue is finished", async () => {
    const { person, task, alert, ws, columns, actor } = await setup();
    const reassigned = await task({ userId: actor.user.id });
    await alert(reassigned.id);
    const finished = await task({ columnId: columns.done.id, status: "done" });
    await alert(finished.id);
    await sendAskEmails(at(10));
    expect(to(person)).toHaveLength(0);

    await alert((await task()).id);
    await db
      .delete(schema.workspaceUserTable)
      .where(eq(schema.workspaceUserTable.userId, person.user.id));
    await sendAskEmails(at(20));
    expect(to(person)).toHaveLength(0);
    expect(ws).toBeTruthy();
  });

  it("sends nothing when the person switched it off, and counts no preference row as on", async () => {
    const { person, task, alert } = await setup();
    await alert((await task()).id);
    await db.insert(schema.userNotificationPreferenceTable).values({
      userId: person.user.id,
      askEmailEnabled: false,
    });
    await sendAskEmails(at(10));
    expect(to(person)).toHaveLength(0);
    await db
      .delete(schema.userNotificationPreferenceTable)
      .where(eq(schema.userNotificationPreferenceTable.userId, person.user.id));
    await sendAskEmails(at(11));
    expect(to(person)).toHaveLength(1);
  });

  it("keeps the immediate email while off and skips only email while on", async () => {
    const { person, task, alert, ws } = await setup();
    await db.insert(schema.userNotificationPreferenceTable).values({
      userId: person.user.id,
      emailEnabled: true,
    });
    await db.insert(schema.userNotificationWorkspaceRuleTable).values({
      userId: person.user.id,
      workspaceId: ws,
      isActive: true,
      emailEnabled: true,
      projectMode: "all",
    });
    const row = await alert((await task()).id);
    vi.stubEnv("ASK_EMAILS", "");
    await deliverNotification(row.id);
    expect(to(person)).toHaveLength(1);

    vi.stubEnv("ASK_EMAILS", "true");
    await deliverNotification(row.id);
    expect(to(person)).toHaveLength(1);
  });

  it("reads and saves the switch without touching email settings", async () => {
    const { person } = await setup();
    const { app } = createApp();
    mockAuthenticatedSession(person.user);
    const headers = {
      "content-type": "application/json",
      origin: "http://localhost:5173",
    };
    const read = await app.request("/api/notification-preferences");
    expect(await read.json()).toMatchObject({
      askEmailEnabled: true,
      askEmailAvailable: true,
      emailEnabled: false,
    });
    const saved = await app.request("/api/notification-preferences", {
      method: "PUT",
      headers,
      body: JSON.stringify({ askEmailEnabled: false }),
    });
    expect(await saved.json()).toMatchObject({
      askEmailEnabled: false,
      emailEnabled: false,
    });
  });
});
