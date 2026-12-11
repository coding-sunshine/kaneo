import { beforeEach, describe, expect, it } from "vite-plus/test";
import db, { schema } from "../../apps/api/src/database";
import { createApp } from "../../apps/api/src/index";
import { mockAnonymousSession, mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  buildDocumentWorld,
  type DocumentWorld,
  json,
} from "./helpers/document-access/build-document-world";
import { createWorkspaceMember } from "./helpers/fixtures";

const DAY = 24 * 3600 * 1000;
let world: DocumentWorld;
let counter = 500;

beforeEach(async () => {
  await resetTestDatabase();
  world = await buildDocumentWorld();
});

const seed = (
  projectId: string,
  fields: Partial<typeof schema.taskTable.$inferInsert>,
) =>
  db
    .insert(schema.taskTable)
    .values({
      projectId,
      title: `Issue ${++counter}`,
      number: counter,
      status: "to-do",
      priority: "medium",
      position: counter,
      ...fields,
    })
    .returning()
    .then((rows) => rows[0]);

const analytics = (user: typeof world.owner, projectId: string, qs = "") =>
  world.as(user)(`/analytics/project/${projectId}${qs}`);

describe("API integration: project analytics", () => {
  it("rejects unauthenticated access", async () => {
    mockAnonymousSession();
    const { app } = createApp();
    const response = await app.request("/api/analytics/project/x");
    expect(response.status).toBe(401);
  });

  it("counts overdue, throughput and cycle time for one team only", async () => {
    const now = Date.now();
    const alpha = world.alpha.id;
    const beta = world.beta.id;
    await seed(alpha, { dueDate: new Date(now - 2 * DAY) });
    await seed(alpha, {
      dueDate: new Date(now - 1 * DAY),
      status: "in-progress",
    });
    // Not overdue: future, finished, canceled, archived.
    await seed(alpha, { dueDate: new Date(now + DAY) });
    await seed(alpha, {
      dueDate: new Date(now - DAY),
      status: "done",
      completedAt: new Date(now - DAY),
    });
    await seed(alpha, {
      dueDate: new Date(now - DAY),
      status: "canceled",
      canceledAt: new Date(),
    });
    await seed(alpha, { dueDate: new Date(now - DAY), archivedAt: new Date() });
    await seed(beta, { dueDate: new Date(now - DAY) });
    // Two completions this week: 2h and 4h from start to finish.
    await seed(alpha, {
      status: "done",
      startedAt: new Date(now - 4 * 3600 * 1000),
      completedAt: new Date(now),
    });
    await seed(alpha, {
      status: "done",
      startedAt: new Date(now - 2 * 3600 * 1000),
      completedAt: new Date(now),
    });

    const response = await analytics(world.owner, alpha, "?weeks=3");
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      overdue: { count: number; tasks: { dueDate: string }[] };
      throughput: { completed: number }[];
      cycleTime: {
        medianHours: number | null;
        p75Hours: number | null;
        n: number;
      };
      burndown: unknown;
    };
    expect(body.overdue.count).toBe(2);
    expect(body.overdue.tasks).toHaveLength(2);
    expect(
      new Date(body.overdue.tasks[0].dueDate) <
        new Date(body.overdue.tasks[1].dueDate),
    ).toBe(true);
    expect(body.throughput).toHaveLength(3);
    // The yesterday completion and the two today may straddle a Monday.
    expect(body.throughput.reduce((sum, week) => sum + week.completed, 0)).toBe(
      3,
    );
    expect(body.cycleTime.n).toBe(2);
    expect(body.cycleTime.medianHours).toBe(3);
    expect(body.burndown).toBeNull();
  });

  it("adds a burndown for a cycle of the team and 404s a foreign cycle", async () => {
    const alpha = world.alpha.id;
    const now = Date.now();
    const [cycle] = await db
      .insert(schema.cycleTable)
      .values({
        projectId: alpha,
        number: 1,
        startsAt: new Date(now - 2 * DAY),
        endsAt: new Date(now + 12 * DAY),
      })
      .returning();
    const [foreign] = await db
      .insert(schema.cycleTable)
      .values({
        projectId: world.beta.id,
        number: 1,
        startsAt: new Date(now - 2 * DAY),
        endsAt: new Date(now + 12 * DAY),
      })
      .returning();
    await seed(alpha, { cycleId: cycle.id });
    await seed(alpha, {
      cycleId: cycle.id,
      status: "done",
      completedAt: new Date(now - DAY / 2),
    });

    const ok = await analytics(world.owner, alpha, `?cycleId=${cycle.id}`);
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as {
      burndown: { days: { remaining: number; completed: number }[] };
    };
    expect(body.burndown.days.length).toBeGreaterThanOrEqual(2);
    expect(body.burndown.days.at(-1)).toMatchObject({
      remaining: 1,
      completed: 1,
    });

    const missing = await analytics(
      world.owner,
      alpha,
      `?cycleId=${foreign.id}`,
    );
    expect(missing.status).toBe(404);
  });

  it("refuses a non-member, a restricted member and a private team's outsider", async () => {
    const beta = world.beta.id;
    await seed(beta, { dueDate: new Date(Date.now() - DAY) });

    const stranger = (await createWorkspaceMember()).user;
    // A stranger gets the same refusal as a missing team.
    expect([403, 404]).toContain((await analytics(stranger, beta)).status);
    // `limited` may only enter Alpha.
    expect([403, 404]).toContain((await analytics(world.limited, beta)).status);
    expect((await analytics(world.limited, world.alpha.id)).status).toBe(200);
    expect((await analytics(world.open, beta)).status).toBe(200);

    const alpha = world.alpha;
    const made = await world.as(world.owner)(
      `/project/${alpha.id}`,
      json("PUT", {
        name: alpha.name,
        icon: alpha.icon,
        slug: alpha.slug,
        description: "",
        isPublic: false,
        isPrivate: true,
        confirmPrivate: true,
      }),
    );
    expect(made.status).toBe(200);
    expect([403, 404]).toContain(
      (await analytics(world.open, alpha.id)).status,
    );
    expect((await analytics(world.owner, alpha.id)).status).toBe(200);
    mockAuthenticatedSession(world.owner);
  });
});
