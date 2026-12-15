import { sendNotificationEmail } from "@kaneo/email";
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
import createNotification from "../../apps/api/src/notification/controllers/create-notification";
import { deliverNotification } from "../../apps/api/src/notification-preferences/delivery";
import { sendOutboundRequest } from "../../apps/api/src/utils/outbound-request";
import { alertsWorld } from "./helpers/alerts-world";
import { resetTestDatabase } from "./helpers/database";

vi.mock("@kaneo/email", async (original) => ({
  ...(await original<object>()),
  isSmtpConfigured: () => true,
  sendNotificationEmail: vi.fn(async () => ({ success: true })),
}));
vi.mock("../../apps/api/src/utils/outbound-request", async (original) => ({
  ...(await original<object>()),
  sendOutboundRequest: vi.fn(async () => undefined),
}));

const emails = vi.mocked(sendNotificationEmail);
const pushes = vi.mocked(sendOutboundRequest);

beforeEach(async () => {
  await resetTestDatabase();
  vi.clearAllMocks();
});
afterEach(() => vi.unstubAllEnvs());

// A person with email and ntfy on, and a task to be alerted about.
async function setup(askEmailEnabled?: boolean) {
  const w = await alertsWorld();
  const person = await w.join("Person");
  await db.insert(schema.userNotificationPreferenceTable).values({
    userId: person.id,
    emailEnabled: true,
    ntfyEnabled: true,
    ntfyServerUrl: "https://ntfy.example.com",
    ntfyTopic: "topic",
    ...(askEmailEnabled === undefined ? {} : { askEmailEnabled }),
  });
  await db.insert(schema.userNotificationWorkspaceRuleTable).values({
    userId: person.id,
    workspaceId: w.workspaceId,
    emailEnabled: true,
    ntfyEnabled: true,
  });
  const task = await w.task();
  const deliver = async (
    type: string,
    eventData: Record<string, unknown> = {},
  ) => {
    const [row] = await db
      .insert(schema.notificationTable)
      .values({
        userId: person.id,
        type,
        eventData: { taskTitle: task.title, actorName: "Actor", ...eventData },
        resourceId: task.id,
        resourceType: "task",
      })
      .returning();
    await deliverNotification(row.id);
  };
  return { w, person, task, deliver };
}

describe("immediate email", () => {
  it("still goes out for the types that already used it", async () => {
    const { deliver } = await setup();
    await deliver("task_assignee_changed");
    await deliver("task_status_changed");
    expect(emails).toHaveBeenCalledTimes(2);
  });

  it.each([
    "task_updated",
    "design_review_requested",
    "design_review_approved",
    "ask_answered",
  ])("is never used for the new type %s, other channels stay", async (type) => {
    const { deliver } = await setup();
    await deliver(type);
    expect(emails).not.toHaveBeenCalled();
    expect(pushes).toHaveBeenCalledTimes(1);
  });

  it("is not used for someone who only follows the task", async () => {
    const { deliver } = await setup();
    await deliver("task_status_changed", { following: true });
    expect(emails).not.toHaveBeenCalled();
    expect(pushes).toHaveBeenCalledTimes(1);
  });

  it("stays on for a needs-you row when the grouped email is off for the instance", async () => {
    vi.stubEnv("ASK_EMAILS", "");
    const { deliver } = await setup();
    await deliver("task_assignee_changed");
    expect(emails).toHaveBeenCalledTimes(1);
  });

  it("gives way to the grouped email only for people who have it on", async () => {
    vi.stubEnv("ASK_EMAILS", "true");
    const on = await setup();
    await on.deliver("task_assignee_changed");
    expect(emails).not.toHaveBeenCalled();
    await resetTestDatabase();
    const off = await setup(false);
    await off.deliver("task_assignee_changed");
    expect(emails).toHaveBeenCalledTimes(1);
  });
});

describe("ask_answered", () => {
  it("reaches the asker who turned assignment alerts off", async () => {
    const w = await alertsWorld();
    const asker = await w.join("Asker");
    await db.insert(schema.userNotificationPreferenceTable).values({
      userId: asker.id,
      taskAssignmentEnabled: false,
    });
    const task = await w.task();
    const row = await createNotification({
      userId: asker.id,
      type: "ask_answered",
      eventData: { response: "accept" },
      resourceId: task.id,
      resourceType: "task",
    });
    expect(row).not.toBeNull();
    expect(
      await db
        .select()
        .from(schema.notificationTable)
        .where(eq(schema.notificationTable.userId, asker.id)),
    ).toHaveLength(1);
  });
});
