import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vite-plus/test";
import db from "../../apps/api/src/database";
import { statementTable } from "../../apps/api/src/database/schema";
import { textHashOf, valueHash } from "../../apps/api/src/topic/statement-hash";
import { resetTestDatabase } from "./helpers/database";
import {
  buildDocumentWorld,
  json,
} from "./helpers/document-access/build-document-world";
import { filing } from "./helpers/statement-filing";

const price = (amount: number) => ({
  slot: "price",
  value: String(amount),
  quote: `${amount} USD`,
});

async function expectStatus(response: Response, status: number) {
  expect(response.status, await response.clone().text()).toBe(status);
}

describe("API integration: conflict decisions flag dependent work", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("flags a ticket that relies on a statement a conflict decision rejects", async () => {
    const world = await buildDocumentWorld();
    const api = filing(world);
    const topicId = await api.topic();
    await api.addSlot(topicId, { name: "Price", type: "number" });
    // The approved text names two prices, and the topic comes to state both.
    const currentId = await api.filed(
      topicId,
      "Price list",
      "<p>The price is 40 USD per seat.</p><p>Resellers pay 45 USD.</p>",
    );
    const forty = await api.add(currentId, price(40));
    await expectStatus(await api.decide(currentId, forty.id, "confirm"), 200);
    await expectStatus(await api.approve(topicId, currentId), 200);
    // Extraction found the second price on the same text: a person cannot
    // add a second value for a slot, the model can.
    const [row] = await db
      .select()
      .from(statementTable)
      .where(eq(statementTable.id, forty.id));
    const textHash = textHashOf(row!.contentHash);
    await db.insert(statementTable).values({
      slotId: row!.slotId,
      documentId: currentId,
      value: "45",
      normalized: row!.normalized.replace("40", "45"),
      quote: "45 USD",
      quoteStart: row!.quoteStart,
      contentHash: valueHash(textHash, row!.normalized.replace("40", "45")),
      source: "model",
    });
    const [second] = (await api.receipt(currentId)).conflicts;
    await expectStatus(
      await api.settleConflict(currentId, second!.id, {
        decision: "replace",
        reason: "Both stand.",
      }),
      200,
    );

    // Whichever of the two the receipt holds against the other is relied on,
    // then rejected through the conflict.
    const [conflict] = (await api.receipt(currentId)).conflicts;
    expect(conflict).toBeDefined();
    const relied = conflict!.statementId;
    await expectStatus(
      await world.as(world.owner)(
        `/document/workspace/${world.ws}/${currentId}/statements/${relied}/dependents`,
        json("PUT", { taskId: world.alphaTask.id }),
      ),
      200,
    );
    await expectStatus(
      await api.settleConflict(currentId, conflict!.id, {
        decision: "keep",
        reason: "Only one price.",
      }),
      200,
    );

    const listed = await world.as(world.owner)(
      `/topic/workspace/${world.ws}/needs-review`,
    );
    await expectStatus(listed, 200);
    const { items } = (await listed.json()) as {
      items: {
        task: { id: string } | null;
        dependsOn: { statementId: string };
        cause: { statementId: string } | null;
      }[];
    };
    expect(items).toEqual([
      expect.objectContaining({
        task: expect.objectContaining({ id: world.alphaTask.id }),
        dependsOn: expect.objectContaining({ statementId: relied }),
      }),
    ]);
  });
});
