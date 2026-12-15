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
import createComment from "../../apps/api/src/activity/controllers/create-comment";
import db, { schema } from "../../apps/api/src/database";
import { projectMemberPreferenceTable } from "../../apps/api/src/database/schema";
import { approveDesignReview } from "../../apps/api/src/design-review/controllers/approve-design-review";
import { requestDesignReview } from "../../apps/api/src/design-review/controllers/request-design-review";
import createNotification from "../../apps/api/src/notification/controllers/create-notification";
import { deliverNotification } from "../../apps/api/src/notification-preferences/delivery";
import updateTaskAssignee from "../../apps/api/src/task/controllers/update-task-assignee";
import updateTaskDescription from "../../apps/api/src/task/controllers/update-task-description";
import updateTaskStatus from "../../apps/api/src/task/controllers/update-task-status";
import { alertsWorld, rowsFor } from "./helpers/alerts-world";
import { resetTestDatabase } from "./helpers/database";
import { restrictToProjects } from "./helpers/project-access/restrict-to-projects";
import { createProjectFixture } from "./helpers/fixtures";

vi.mock("../../apps/api/src/events", async (original) => {
  const events = await original<typeof import("../../apps/api/src/events")>();
  return {
    ...events,
    publishEvent: (...args: Parameters<typeof events.publishEvent>) =>
      events.publishEvent(args[0], args[1], { waitForHandlers: true }),
  };
});
vi.mock("../../apps/api/src/notification-preferences/delivery", () => ({
  deliverNotification: vi.fn(async () => undefined),
}));

beforeEach(resetTestDatabase);
afterEach(() => vi.clearAllMocks());

const mention = (id: string) =>
  `<kaneo-mention id="${id}" label="x">x</kaneo-mention> please look`;

describe("who hears about a change", () => {
  it("never tells the actor about their own change", async () => {
    const w = await alertsWorld();
    const other = await w.join("Other");
    const task = await w.task({
      assigneeId: w.actor.user.id,
      creatorId: w.actor.user.id,
      followers: [w.actor.user.id, other.id],
    });
    await updateTaskStatus({
      id: task.id,
      status: "in-progress",
      currentUserId: w.actor.user.id,
    });
    await updateTaskDescription({
      id: task.id,
      description: "new text",
      currentUserId: w.actor.user.id,
    });
    await createComment(task.id, w.actor.user.id, "hello");
    expect(await rowsFor(w.actor.user.id)).toEqual([]);
    expect((await rowsFor(other.id)).map((row) => row.type).sort()).toEqual([
      "task_comment",
      "task_status_changed",
      "task_updated",
    ]);
  });

  it("gives comment needs-you to assignee and creator, plain rows to other followers", async () => {
    const w = await alertsWorld();
    const [assignee, creator, follower] = await Promise.all([
      w.join("Assignee"),
      w.join("Creator"),
      w.join("Follower"),
    ]);
    const task = await w.task({
      assigneeId: assignee.id,
      creatorId: creator.id,
      followers: [assignee.id, follower.id],
    });
    await createComment(task.id, w.actor.user.id, "ping");
    const needs = (userId: string) =>
      rowsFor(userId, "task_comment").then((rows) =>
        rows.map((row) => (row.eventData as { needsYou?: boolean }).needsYou),
      );
    expect(await needs(assignee.id)).toEqual([true]);
    expect(await needs(creator.id)).toEqual([true]);
    expect(await needs(follower.id)).toEqual([undefined]);
    const [row] = await rowsFor(follower.id, "task_comment");
    expect(row.eventData).toMatchObject({
      actorId: w.actor.user.id,
      actorName: "Actor",
    });
  });

  it("gives a mentioned follower exactly one row, carrying the ask", async () => {
    const w = await alertsWorld();
    const follower = await w.join("Follower");
    const task = await w.task({ followers: [follower.id] });
    await createComment(
      task.id,
      w.actor.user.id,
      mention(follower.id),
      undefined,
      undefined,
      { ask: { text: "Check the copy", kind: "review" } },
    );
    const rows = await rowsFor(follower.id);
    expect(rows.map((row) => row.type)).toEqual(["task_mention"]);
    expect(rows[0].eventData).toMatchObject({
      ask: { text: "Check the copy", kind: "review" },
    });
  });

  it("sends a comment ask to the assignee when nobody is mentioned", async () => {
    const w = await alertsWorld();
    const assignee = await w.join("Assignee");
    const task = await w.task({ assigneeId: assignee.id });
    await createComment(
      task.id,
      w.actor.user.id,
      "do it",
      undefined,
      undefined,
      {
        ask: { text: "Ship it", kind: "do" },
      },
    );
    const [row] = await rowsFor(assignee.id, "task_comment");
    expect(row.eventData).toMatchObject({ ask: { text: "Ship it" } });
  });

  it("stops alerting someone removed from a private team", async () => {
    const w = await alertsWorld();
    const member = await w.join("Member");
    const task = await w.task({
      assigneeId: member.id,
      followers: [member.id],
    });
    await createComment(task.id, w.actor.user.id, "before");
    expect(await rowsFor(member.id)).toHaveLength(1);
    const elsewhere = await createProjectFixture({
      workspaceId: w.workspaceId,
    });
    await restrictToProjects(w.workspaceId, member.id, [elsewhere.project.id]);
    await createComment(task.id, w.actor.user.id, "after");
    await updateTaskStatus({
      id: task.id,
      status: "in-progress",
      currentUserId: w.actor.user.id,
    });
    expect(await rowsFor(member.id)).toHaveLength(1);
  });

  it("keeps ten description saves as one unread row without description text", async () => {
    const w = await alertsWorld();
    const assignee = await w.join("Assignee");
    const task = await w.task({ assigneeId: assignee.id });
    for (let i = 1; i <= 10; i++)
      await updateTaskDescription({
        id: task.id,
        description: `secret draft ${i}`,
        currentUserId: w.actor.user.id,
      });
    const rows = await rowsFor(assignee.id, "task_updated");
    expect(rows).toHaveLength(1);
    expect(rows[0].eventData).toMatchObject({ fields: ["description"] });
    expect(JSON.stringify(rows[0].eventData)).not.toContain("secret draft");
  });
});

describe("assignment and mention in one row", () => {
  const ask = { text: "Take this", kind: "do" } as const;

  it.each(["assign-first", "mention-first"])(
    "%s keeps one row and the ask",
    async (order) => {
      const w = await alertsWorld();
      const person = await w.join("Person");
      const task = await w.task();
      const assign = () =>
        updateTaskAssignee({
          id: task.id,
          userId: person.id,
          currentUserId: w.actor.user.id,
          ask,
        });
      const mentionIt = () =>
        createComment(task.id, w.actor.user.id, mention(person.id));
      if (order === "assign-first") {
        await assign();
        await mentionIt();
      } else {
        await mentionIt();
        await assign();
      }
      const rows = await rowsFor(person.id);
      expect(rows).toHaveLength(1);
      expect(rows[0].type).toBe("task_assignee_changed");
      expect(rows[0].eventData).toMatchObject({
        ask,
        mentionerName: "Actor",
        actorName: "Actor",
      });
    },
  );

  it("folds two arrivals at the same moment into one row", async () => {
    const w = await alertsWorld();
    const person = await w.join("Person");
    const task = await w.task();
    const input = (type: string) => ({
      userId: person.id,
      type,
      eventData: { actorId: w.actor.user.id },
      resourceId: task.id,
      resourceType: "task",
    });
    await Promise.all([
      createNotification(input("task_mention")),
      createNotification(input("task_assignee_changed")),
    ]);
    expect(await rowsFor(person.id)).toHaveLength(1);
  });

  it("leaves an already emailed row alone", async () => {
    const w = await alertsWorld();
    const person = await w.join("Person");
    const task = await w.task();
    await createComment(task.id, w.actor.user.id, mention(person.id));
    await db
      .update(schema.notificationTable)
      .set({ emailedAt: new Date() })
      .where(eq(schema.notificationTable.userId, person.id));
    await updateTaskAssignee({
      id: task.id,
      userId: person.id,
      currentUserId: w.actor.user.id,
    });
    expect(await rowsFor(person.id)).toHaveLength(2);
  });
});

describe("design review alerts", () => {
  it("alerts the reviewer, then tells the requester on approval", async () => {
    const w = await alertsWorld();
    const reviewer = await w.join("Reviewer");
    const task = await w.task();
    await requestDesignReview({
      taskId: task.id,
      reviewerId: reviewer.id,
      requesterId: w.actor.user.id,
      ask: { text: "Look at the layout", kind: "review" },
    });
    const [requested] = await rowsFor(reviewer.id, "design_review_requested");
    expect(requested.eventData).toMatchObject({
      actorName: "Actor",
      ask: { kind: "review" },
    });
    await approveDesignReview(task.id, reviewer.id);
    const [approved] = await rowsFor(w.actor.user.id, "design_review_approved");
    expect(approved.eventData).toMatchObject({ actorName: "Reviewer" });
    expect(await rowsFor(reviewer.id)).toHaveLength(1);
  });
});

const followingOf = async (userId: string, type: string) =>
  (await rowsFor(userId, type)).map(
    (row) => (row.eventData as { following?: boolean }).following,
  );

describe("rows for people who only follow", () => {
  it("marks status rows for followers, not for the assignee", async () => {
    const w = await alertsWorld();
    const [assignee, follower] = await Promise.all([
      w.join("Assignee"),
      w.join("Follower"),
    ]);
    const task = await w.task({
      assigneeId: assignee.id,
      followers: [follower.id],
    });
    await updateTaskStatus({
      id: task.id,
      status: "in-progress",
      currentUserId: w.actor.user.id,
    });
    expect(await followingOf(assignee.id, "task_status_changed")).toEqual([
      undefined,
    ]);
    expect(await followingOf(follower.id, "task_status_changed")).toEqual([
      true,
    ]);
  });

  it("marks comment rows for people who only follow or created the issue", async () => {
    const w = await alertsWorld();
    const [assignee, creator, follower, replier] = await Promise.all([
      w.join("Assignee"),
      w.join("Creator"),
      w.join("Follower"),
      w.join("Replier"),
    ]);
    const task = await w.task({
      assigneeId: assignee.id,
      creatorId: creator.id,
      followers: [follower.id],
    });
    await createComment(task.id, w.actor.user.id, "top");
    expect(await followingOf(assignee.id, "task_comment")).toEqual([undefined]);
    expect(await followingOf(creator.id, "task_comment")).toEqual([true]);
    expect(await followingOf(follower.id, "task_comment")).toEqual([true]);
    // A reply goes to the thread's people; the creator and followers only follow.
    const [root] = await db
      .select()
      .from(schema.activityTable)
      .where(eq(schema.activityTable.taskId, task.id));
    await createComment(task.id, replier.id, "reply", undefined, root.id);
    expect(await followingOf(w.actor.user.id, "task_comment")).toEqual([
      undefined,
    ]);
    expect(await followingOf(creator.id, "task_comment")).toEqual([true, true]);
  });
});

describe("assignment and mention from different people", () => {
  const ask = { text: "Take this", kind: "do" } as const;

  it("keeps two people's requests as two rows", async () => {
    const w = await alertsWorld();
    const [person, other] = await Promise.all([
      w.join("Person"),
      w.join("Other"),
    ]);
    const task = await w.task();
    await updateTaskAssignee({
      id: task.id,
      userId: person.id,
      currentUserId: w.actor.user.id,
      ask,
    });
    await createComment(task.id, other.id, mention(person.id));
    const rows = await rowsFor(person.id);
    expect(rows.map((row) => row.type).sort()).toEqual([
      "task_assignee_changed",
      "task_mention",
    ]);
  });

  it("keeps a mention with no known author as its own row", async () => {
    const w = await alertsWorld();
    const person = await w.join("Person");
    const task = await w.task();
    for (const type of ["task_assignee_changed", "task_mention"])
      await createNotification({
        userId: person.id,
        type,
        eventData: {},
        resourceId: task.id,
        resourceType: "task",
      });
    expect(await rowsFor(person.id)).toHaveLength(2);
  });

  it("keeps two asks from the same person as two rows", async () => {
    const w = await alertsWorld();
    const person = await w.join("Person");
    const task = await w.task();
    await updateTaskAssignee({
      id: task.id,
      userId: person.id,
      currentUserId: w.actor.user.id,
      ask,
    });
    await createComment(
      task.id,
      w.actor.user.id,
      mention(person.id),
      undefined,
      undefined,
      { ask: { text: "Also this", kind: "decide" } },
    );
    expect(await rowsFor(person.id)).toHaveLength(2);
  });

  it("delivers the merged row, and leaves a task_updated fold undelivered", async () => {
    const w = await alertsWorld();
    const person = await w.join("Person");
    const task = await w.task();
    await updateTaskAssignee({
      id: task.id,
      userId: person.id,
      currentUserId: w.actor.user.id,
    });
    await createComment(task.id, w.actor.user.id, mention(person.id));
    expect(deliverNotification).toHaveBeenCalledTimes(2);
    vi.clearAllMocks();
    for (let i = 0; i < 3; i++)
      await updateTaskDescription({
        id: task.id,
        description: `draft ${i}`,
        currentUserId: w.actor.user.id,
      });
    expect(deliverNotification).toHaveBeenCalledTimes(1);
  });
});

describe("team alerts and followers", () => {
  it("sends a subscribed follower the team alert, not a second status row", async () => {
    const w = await alertsWorld();
    const follower = await w.join("Follower");
    await db.insert(schema.userNotificationPreferenceTable).values({
      userId: follower.id,
      taskStatusChangeEnabled: false,
    });
    await db.insert(projectMemberPreferenceTable).values({
      projectId: w.project.id,
      userId: follower.id,
      notifyIssueClosed: true,
    });
    const task = await w.task({ followers: [follower.id] });
    await updateTaskStatus({
      id: task.id,
      status: "done",
      currentUserId: w.actor.user.id,
    });
    expect((await rowsFor(follower.id)).map((row) => row.type)).toEqual([
      "team_issue_closed",
    ]);
    const other = await w.join("Other");
    await db.insert(projectMemberPreferenceTable).values({
      projectId: w.project.id,
      userId: other.id,
      notifyIssueClosed: true,
    });
    const second = await w.task({ followers: [other.id] });
    await updateTaskStatus({
      id: second.id,
      status: "done",
      currentUserId: w.actor.user.id,
    });
    expect((await rowsFor(other.id)).map((row) => row.type)).toEqual([
      "team_issue_closed",
    ]);
  });
});
