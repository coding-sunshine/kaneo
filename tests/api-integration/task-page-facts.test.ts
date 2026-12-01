import { beforeEach, describe, expect, it } from "vite-plus/test";
import db from "../../apps/api/src/database";
import {
  taskStatementTable,
  taskTopicTable,
} from "../../apps/api/src/database/schema";
import { resetTestDatabase } from "./helpers/database";
import {
  type DocumentWorld,
  json,
} from "./helpers/document-access/build-document-world";
import { createWorkspaceMember } from "./helpers/fixtures";
import { filing, type Member, setup } from "./helpers/statement-filing";

type Fact = {
  id: string;
  slotName: string;
  value: string;
  topic: { id: string; name: string };
  onTopic: boolean;
};

const path = (ws: string, taskId: string) =>
  `/topic/workspace/${ws}/task/${taskId}/facts`;

const fact = (
  slotId: string,
  taskId: string,
  value: string,
  dismissed = false,
) =>
  db
    .insert(taskStatementTable)
    .values({
      slotId,
      taskId,
      value,
      normalized: value.toLowerCase(),
      quote: `the issue says ${value}`,
      dismissedAt: dismissed ? new Date() : null,
    })
    .returning();

// A topic in team Alpha (which `limited` opens) and one in team Beta (which
// `limited` cannot enter), each with a fact read from the Alpha issue, plus a
// dismissed fact and a fact on the Beta issue.
async function seed() {
  const made = await setup();
  const { world } = made;
  const hidden = (
    (await (
      await world.as(world.owner)(
        "/topic",
        json("POST", {
          workspaceId: world.ws,
          name: "Beta plan",
          projectId: world.beta.id,
        }),
      )
    ).json()) as { id: string }
  ).id;
  const budget = await filing(world).addSlot(hidden, {
    name: "Budget",
    type: "number",
  });
  await fact(made.date.id, world.alphaTask.id, "2027-03-05");
  await fact(budget.id, world.alphaTask.id, "777 secret budget");
  await fact(made.price.id, world.alphaTask.id, "41 dismissed price", true);
  await fact(made.price.id, world.betaTask.id, "55 beta price");
  return { ...made, hidden };
}

const facts = async (world: DocumentWorld, user: Member, taskId: string) => {
  const response = await world.as(user)(path(world.ws, taskId));
  const text = await response.text();
  expect(response.status, text).toBe(200);
  return { text, facts: (JSON.parse(text) as { facts: Fact[] }).facts };
};

describe("API integration: facts on an issue's page", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("lists the facts from the issue for every topic the person opens, without dismissed ones", async () => {
    const { world, topicId, hidden } = await seed();
    const { facts: seen, text } = await facts(
      world,
      world.owner,
      world.alphaTask.id,
    );
    expect(seen.map((row) => [row.topic.id, row.value]).sort()).toEqual(
      [
        [topicId, "2027-03-05"],
        [hidden, "777 secret budget"],
      ].sort(),
    );
    expect(text).not.toContain("41 dismissed price");
    expect(text).not.toContain("55 beta price");
    expect(seen.every((row) => !row.onTopic)).toBe(true);

    await db
      .insert(taskTopicTable)
      .values({ taskId: world.alphaTask.id, topicId });
    const after = await facts(world, world.owner, world.alphaTask.id);
    const onTopic = Object.fromEntries(
      after.facts.map((row) => [row.topic.id, row.onTopic]),
    );
    expect(onTopic).toEqual({ [topicId]: true, [hidden]: false });
  });

  it("leaves out a topic the person cannot open, by name and by value", async () => {
    const { world, topicId } = await seed();
    const { facts: seen, text } = await facts(
      world,
      world.limited,
      world.alphaTask.id,
    );
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      topic: { id: topicId },
      slotName: "Launch date",
      value: "2027-03-05",
    });
    expect(text).not.toContain("Beta plan");
    expect(text).not.toContain("777 secret budget");
    expect(text).not.toContain("Budget");
  });

  it("answers an issue in a team the person cannot enter like an unknown one", async () => {
    const { world } = await seed();
    const unknown = await world.as(world.limited)(
      path(world.ws, "no-such-task"),
    );
    const closed = await world.as(world.limited)(
      path(world.ws, world.betaTask.id),
    );
    expect(unknown.status).toBe(404);
    expect(closed.status).toBe(404);
    const text = await closed.text();
    expect(text).toBe(await unknown.text());
    expect(text).not.toContain("55 beta price");
  });

  it("answers someone from another workspace with 404", async () => {
    const { world } = await seed();
    const outsider = await createWorkspaceMember({ role: "owner" });
    const ownWorkspace = await world.as(outsider.user)(
      path(outsider.workspace.id, world.alphaTask.id),
    );
    const ownUnknown = await world.as(outsider.user)(
      path(outsider.workspace.id, "no-such-task"),
    );
    expect(ownWorkspace.status).toBe(404);
    const text = await ownWorkspace.text();
    expect(text).toBe(await ownUnknown.text());
    expect(text).not.toContain("2027-03-05");

    const foreignWorkspace = await world.as(outsider.user)(
      path(world.ws, world.alphaTask.id),
    );
    expect(foreignWorkspace.status).toBe(404);
    expect(await foreignWorkspace.text()).not.toContain("2027-03-05");
  });
});
