import { beforeEach, describe, expect, it } from "vite-plus/test";
import db, { schema } from "../../apps/api/src/database";
import { resetTestDatabase } from "./helpers/database";
import {
  buildDocumentWorld,
  type DocumentWorld,
  json,
} from "./helpers/document-access/build-document-world";

const HOUR = 3600 * 1000;
let world: DocumentWorld;
let counter = 900;

beforeEach(async () => {
  await resetTestDatabase();
  world = await buildDocumentWorld();
  await db.insert(schema.columnTable).values({
    projectId: world.alpha.id,
    name: "Canceled",
    slug: "canceled",
    position: 20,
  });
});

const seed = (fields: Partial<typeof schema.taskTable.$inferInsert>) =>
  db
    .insert(schema.taskTable)
    .values({
      projectId: world.alpha.id,
      title: `Issue ${++counter}`,
      number: counter,
      status: "to-do",
      priority: "medium",
      position: counter,
      ...fields,
    })
    .returning()
    .then((rows) => rows[0]);

async function read() {
  const response = await world.as(world.owner)(
    `/analytics/project/${world.alpha.id}?weeks=2`,
  );
  expect(response.status).toBe(200);
  const body = (await response.json()) as {
    throughput: { completed: number }[];
    cycleTime: { n: number; medianHours: number | null };
  };
  return {
    completed: body.throughput.reduce((sum, week) => sum + week.completed, 0),
    cycleN: body.cycleTime.n,
    median: body.cycleTime.medianHours,
  };
}

describe("API integration: analytics ignores canceled tasks", () => {
  it("counts a completion once and drops it after a move to canceled", async () => {
    const now = Date.now();
    const done = await seed({
      status: "done",
      startedAt: new Date(now - 2 * HOUR),
      completedAt: new Date(now),
    });
    expect(await read()).toMatchObject({ completed: 1, cycleN: 1, median: 2 });

    // A canceled task does not move throughput or cycle time.
    await seed({
      status: "canceled",
      canceledAt: new Date(now),
      startedAt: new Date(now - 10 * HOUR),
    });
    expect(await read()).toMatchObject({ completed: 1, cycleN: 1, median: 2 });

    // Imported rows may carry both stamps; canceled wins.
    await seed({
      status: "canceled",
      startedAt: new Date(now - 6 * HOUR),
      completedAt: new Date(now),
      canceledAt: new Date(now),
    });
    expect(await read()).toMatchObject({ completed: 1, cycleN: 1, median: 2 });

    const moved = await world.as(world.owner)(
      `/task/status/${done.id}`,
      json("PUT", { status: "canceled" }),
    );
    expect(moved.status).toBe(200);
    expect(await read()).toMatchObject({
      completed: 0,
      cycleN: 0,
      median: null,
    });
  });
});
