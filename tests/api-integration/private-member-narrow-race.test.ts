import { and, eq, isNotNull, not } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import db, { schema } from "../../apps/api/src/database";
import { projectAccessCondition } from "../../apps/api/src/project-access/project-access-condition";
import { resetTestDatabase } from "./helpers/database";
import {
  buildDocumentWorld,
  type DocumentWorld,
  json,
} from "./helpers/document-access/build-document-world";

// Holds an assign between its check inside the transaction, where it already
// holds the team row, and its write, until the narrowing has finished or a
// short wait has passed. The wait ends on its own, so an assign that keeps
// the narrowing waiting still finishes.
const gate = vi.hoisted(() => ({
  checked: () => {},
  narrowDone: Promise.resolve(),
}));
vi.mock(
  "../../apps/api/src/utils/assert-assignable-user",
  async (importOriginal) => {
    const original =
      await importOriginal<
        typeof import("../../apps/api/src/utils/assert-assignable-user")
      >();
    return {
      ...original,
      assertAssignableUser: async (
        ...args: Parameters<typeof original.assertAssignableUser>
      ) => {
        await original.assertAssignableUser(...args);
        // The bulk path checks once before its transaction; only the check
        // under the team lock is the one that races.
        if (args[3] === undefined) return;
        gate.checked();
        await Promise.race([
          gate.narrowDone,
          new Promise((resolve) => setTimeout(resolve, 800)),
        ]);
      },
    };
  },
);

let world: DocumentWorld;

beforeEach(async () => {
  await resetTestDatabase();
  world = await buildDocumentWorld();
});

const outsiderAssignees = () =>
  db
    .select({ id: schema.taskTable.id, userId: schema.taskTable.userId })
    .from(schema.taskTable)
    .where(
      and(
        eq(schema.taskTable.projectId, world.alpha.id),
        isNotNull(schema.taskTable.userId),
        not(
          projectAccessCondition(
            schema.taskTable.userId,
            schema.taskTable.projectId,
          ),
        ),
      ),
    );

describe("team access: an assign racing the narrowing of a member's teams", () => {
  const writes: Record<string, () => [string, ReturnType<typeof json>]> = {
    bulk: () => [
      "/task/bulk",
      json("PATCH", {
        taskIds: [world.alphaTask.id],
        operation: "updateAssignee",
        value: world.limited.id,
      }),
    ],
    single: () => [
      `/task/assignee/${world.alphaTask.id}`,
      json("PUT", { userId: world.limited.id }),
    ],
  };

  it.each(Object.keys(writes))(
    "never leaves the removed member assigned after a racing %s assign",
    async (kind) => {
      const ask = world.as(world.owner);
      const checked = new Promise<void>((resolve) => {
        gate.checked = resolve;
      });
      let finishNarrow = () => {};
      gate.narrowDone = new Promise<void>((resolve) => {
        finishNarrow = resolve;
      });

      // `limited` may enter only Alpha; the narrowing moves them to Beta.
      const [path, init] = writes[kind]();
      const write = Promise.resolve(ask(path, init));
      await checked;
      const narrow = Promise.resolve(
        ask(
          `/workspace/${world.ws}/members/${world.limited.id}/project-access`,
          json("PUT", {
            projectAccess: "selected",
            projectIds: [world.beta.id],
          }),
        ),
      ).finally(finishNarrow);

      const [written, narrowed] = await Promise.all([write, narrow]);
      expect(narrowed.status).toBe(200);
      expect(written.status).toBe(200);
      expect(await outsiderAssignees()).toEqual([]);
    },
  );
});
