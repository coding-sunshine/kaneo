import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import pg from "pg";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { notifyChatMessage } from "../../apps/api/src/chat/notifications/notify-message";
import db from "../../apps/api/src/database";
import {
  chatMessageTable,
  notificationTable,
  userTable,
  workspaceUserTable,
} from "../../apps/api/src/database/schema";
import { settleEvents } from "../../apps/api/src/events";
import { createApp } from "../../apps/api/src/index";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import { createWorkspaceMember } from "./helpers/fixtures";

const json = (method: string, body?: unknown) => ({
  method,
  headers: { "content-type": "application/json" },
  body: body === undefined ? undefined : JSON.stringify(body),
});

type Seeded = Awaited<ReturnType<typeof createWorkspaceMember>>;

const mention = (id: string) => `<kaneo-mention id="${id}"></kaneo-mention>`;
// Delivery runs after the handler returns; give it time to finish.
const quiet = () => new Promise((resolve) => setTimeout(resolve, 300));

// Every statement sent to PostgreSQL, pooled or inside a transaction.
async function countQueries(run: () => Promise<unknown>) {
  await settleEvents();
  await quiet();
  const spy = vi.spyOn(pg.Client.prototype, "query");
  try {
    await run();
    await settleEvents();
    await quiet();
    return spy.mock.calls.length;
  } finally {
    spy.mockRestore();
  }
}

const rowsFor = (userId: string) =>
  db
    .select()
    .from(notificationTable)
    .where(eq(notificationTable.userId, userId));

async function addPeople(workspaceId: string, count: number) {
  const people = Array.from({ length: count }, (_, i) => ({
    id: `user-${randomUUID()}`,
    name: `Person ${i}`,
  }));
  await db.insert(userTable).values(
    people.map((person) => ({
      ...person,
      email: `${person.id}@example.com`,
      emailVerified: true,
    })),
  );
  await db.insert(workspaceUserTable).values(
    people.map((person) => ({
      workspaceId,
      userId: person.id,
      role: "member",
      joinedAt: new Date(),
    })),
  );
  return people.map((person) => person.id);
}

async function setup() {
  const author = await createWorkspaceMember({
    role: "owner",
    userName: "Author",
  });
  const reader = await createWorkspaceMember();
  const other = await createWorkspaceMember();
  const ws = author.workspace.id;
  for (const member of [reader, other])
    await db.insert(workspaceUserTable).values({
      workspaceId: ws,
      userId: member.user.id,
      role: "member",
      joinedAt: new Date(),
    });
  const { app } = createApp();
  const channels = `/api/chat/workspace/${ws}/channels`;
  const as = (member: Seeded) => {
    mockAuthenticatedSession(member.user);
    return (path: string, init?: RequestInit) => app.request(path, init);
  };
  const general = (await (
    await as(author)(channels, json("POST", { name: "general" }))
  ).json()) as { id: string };
  const post = async (
    channelId: string,
    body: string,
    member: Seeded = author,
  ) => {
    const response = await as(member)(
      `${channels}/${channelId}/messages`,
      json("POST", { body }),
    );
    expect(response.status, await response.clone().text()).toBe(200);
    await settleEvents();
    return (await response.json()) as { id: string };
  };
  const edit = async (
    channelId: string,
    messageId: string,
    body: string,
    member: Seeded = author,
  ) => {
    const response = await as(member)(
      `${channels}/${channelId}/messages/${messageId}`,
      json("PATCH", { body }),
    );
    expect(response.status, await response.clone().text()).toBe(200);
    await settleEvents();
  };
  const remove = async (
    channelId: string,
    messageId: string,
    member: Seeded = author,
  ) => {
    const response = await as(member)(
      `${channels}/${channelId}/messages/${messageId}`,
      json("DELETE"),
    );
    expect(response.status, await response.clone().text()).toBe(200);
    await settleEvents();
  };
  const openDirect = async (member: Seeded, others: Seeded[]) =>
    (await (
      await as(member)(
        `/api/chat/workspace/${ws}/direct-messages`,
        json("POST", { userIds: others.map((o) => o.user.id) }),
      )
    ).json()) as { id: string };
  // A message row written straight to the table, so notifying it can be
  // measured on its own.
  const notifyNew = async (body: string) => {
    const [message] = await db
      .insert(chatMessageTable)
      .values({ channelId: general.id, userId: author.user.id, body })
      .returning();
    await notifyChatMessage({
      workspaceId: ws,
      channelId: general.id,
      messageId: message.id,
      userId: author.user.id,
    });
    return message.id;
  };
  const mute = async (member: Seeded, channelId: string, muted: boolean) =>
    expect(
      (
        await as(member)(
          `${channels}/${channelId}/mute`,
          json("PUT", { muted }),
        )
      ).status,
    ).toBe(200);
  return {
    author,
    reader,
    other,
    ws,
    as,
    general,
    mute,
    post,
    edit,
    remove,
    openDirect,
    notifyNew,
  };
}

describe("API integration: chat notification cost", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  it("runs a fixed number of queries however many people a message mentions", async () => {
    const { ws, notifyNew } = await setup();
    const people = await addPeople(ws, 30);
    const tags = (ids: string[]) => ids.map(mention).join(" ");

    await countQueries(() => notifyNew(tags(people.slice(0, 1))));
    const few = await countQueries(() => notifyNew(tags(people.slice(0, 3))));
    let messageId = "";
    const many = await countQueries(async () => {
      messageId = await notifyNew(tags(people));
    });

    expect(many, `queries: 3 mentions=${few}, 30 mentions=${many}`).toBe(few);
    const rows = await db
      .select({ userId: notificationTable.userId })
      .from(notificationTable)
      .where(eq(notificationTable.resourceId, messageId));
    expect(new Set(rows.map((row) => row.userId))).toEqual(new Set(people));
  });

  it("reads at most 50 mention tags from one message", async () => {
    const { reader, notifyNew } = await setup();
    const filler = Array.from({ length: 50 }, (_, i) => mention(`nobody-${i}`));
    await notifyNew(`${filler.join("")}${mention(reader.user.id)}`);
    expect(await rowsFor(reader.user.id)).toEqual([]);

    await notifyNew(`${filler.slice(1).join("")}${mention(reader.user.id)}`);
    expect(await rowsFor(reader.user.id)).toHaveLength(1);
  });

  it("gives no row to a banned member, an instance admin outside the workspace or a role without workspace read", async () => {
    const { ws, reader, other, notifyNew } = await setup();
    const admin = await createWorkspaceMember();
    const unread = await createWorkspaceMember();
    await db.insert(workspaceUserTable).values({
      workspaceId: ws,
      userId: unread.user.id,
      role: "no-such-role",
      joinedAt: new Date(),
    });
    await db
      .update(userTable)
      .set({ banned: true })
      .where(eq(userTable.id, other.user.id));
    await db
      .update(userTable)
      .set({ role: "admin" })
      .where(eq(userTable.id, admin.user.id));

    await notifyNew(
      `${mention(reader.user.id)} ${mention(other.user.id)} ${mention(admin.user.id)} ${mention(unread.user.id)}`,
    );
    expect(await rowsFor(reader.user.id)).toHaveLength(1);
    expect(await rowsFor(other.user.id)).toEqual([]);
    expect(await rowsFor(admin.user.id)).toEqual([]);
    expect(await rowsFor(unread.user.id)).toEqual([]);
  });

  it("folds a new direct message into only the newest of older per-message rows", async () => {
    const { author, reader, ws, post, openDirect } = await setup();
    const direct = await openDirect(author, [reader]);
    const older: string[] = [];
    for (const body of ["one", "two"]) {
      const [message] = await db
        .insert(chatMessageTable)
        .values({ channelId: direct.id, userId: author.user.id, body })
        .returning();
      older.push(message.id);
      await db.insert(notificationTable).values({
        userId: reader.user.id,
        type: "chat_direct_message",
        resourceType: "chat_message",
        resourceId: message.id,
        eventData: {
          workspaceId: ws,
          channelId: direct.id,
          messageId: message.id,
          messagePreview: body,
        },
      });
    }

    const third = await post(direct.id, "three");
    const rows = await rowsFor(reader.user.id);
    expect(rows.map((row) => row.resourceId).sort()).toEqual(
      [older[0], third.id].sort(),
    );
  });

  it("keeps one unread row per sender for a run of direct messages", async () => {
    const { author, reader, other, as, post, openDirect } = await setup();
    const direct = await openDirect(author, [reader]);
    await post(direct.id, "first");
    await post(direct.id, "second");
    const last = await post(direct.id, "third");

    const rows = await rowsFor(reader.user.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      type: "chat_direct_message",
      isRead: false,
      resourceId: last.id,
      eventData: expect.objectContaining({
        channelId: direct.id,
        messageId: last.id,
        messagePreview: "third",
        count: 3,
      }),
    });

    // Once read, the next message starts a new row.
    const read = await as(reader)(
      `/api/notification/${rows[0]?.id}/read`,
      json("PATCH"),
    );
    expect(read.status).toBe(200);
    await post(direct.id, "fourth");
    const after = await rowsFor(reader.user.id);
    expect(after).toHaveLength(2);
    expect(after.filter((row) => !row.isRead)).toEqual([
      expect.objectContaining({
        eventData: expect.objectContaining({ messagePreview: "fourth" }),
      }),
    ]);

    // In a group, each sender keeps a row of their own.
    const group = await openDirect(author, [reader, other]);
    await post(group.id, "from author");
    await post(group.id, "from other", other);
    await post(group.id, "author again");
    const groupRows = (await rowsFor(reader.user.id)).filter(
      (row) =>
        (row.eventData as { channelId?: string } | null)?.channelId ===
        group.id,
    );
    expect(
      groupRows
        .map(
          (row) => (row.eventData as { messagePreview: string }).messagePreview,
        )
        .sort(),
    ).toEqual(["author again", "from other"]);
  });

  it("moves a direct message row to the newest unread message left when the shown one is deleted", async () => {
    const { author, reader, ws, as, post, remove, openDirect } = await setup();
    const direct = await openDirect(author, [reader]);
    const first = await post(direct.id, "first");
    const second = await post(direct.id, "second");
    const third = await post(direct.id, "third");

    await remove(direct.id, third.id);
    let rows = await rowsFor(reader.user.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      isRead: false,
      resourceId: second.id,
      eventData: expect.objectContaining({
        messageId: second.id,
        messagePreview: "second",
        count: 2,
      }),
    });

    // Deleting an older message leaves the row as it is.
    await remove(direct.id, first.id);
    rows = await rowsFor(reader.user.id);
    expect(rows[0]).toMatchObject({ resourceId: second.id });

    await remove(direct.id, second.id);
    expect(await rowsFor(reader.user.id)).toEqual([]);

    // A message read in the channel is not brought back.
    await post(direct.id, "seen");
    const read = await as(reader)(
      `/api/chat/workspace/${ws}/channels/${direct.id}/read`,
      json("POST"),
    );
    expect(read.status).toBe(200);
    await post(direct.id, "unseen");
    const last = await post(direct.id, "latest");
    expect((await rowsFor(reader.user.id))[0]?.eventData).toMatchObject({
      count: 3,
    });
    await remove(direct.id, last.id);
    expect((await rowsFor(reader.user.id))[0]?.eventData).toMatchObject({
      messagePreview: "unseen",
      count: 1,
    });
  });

  it("counts one fewer when an older unread message of the run is deleted", async () => {
    const { author, reader, remove, post, openDirect } = await setup();
    const direct = await openDirect(author, [reader]);
    const first = await post(direct.id, "first");
    const second = await post(direct.id, "second");
    const third = await post(direct.id, "third");

    await remove(direct.id, first.id);
    let rows = await rowsFor(reader.user.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      resourceId: third.id,
      eventData: expect.objectContaining({ messagePreview: "third", count: 2 }),
    });

    await remove(direct.id, second.id);
    rows = await rowsFor(reader.user.id);
    expect(rows[0]?.eventData).toMatchObject({ count: 1 });

    await remove(direct.id, third.id);
    expect(await rowsFor(reader.user.id)).toEqual([]);
  });

  it("refreshes a row's preview on edit and adds a row for a newly mentioned person", async () => {
    const { reader, other, general, post, edit } = await setup();
    const sent = await post(general.id, `${mention(reader.user.id)} draft`);
    await edit(
      general.id,
      sent.id,
      `${mention(reader.user.id)} ${mention(other.user.id)} final`,
    );

    const readerRows = await rowsFor(reader.user.id);
    expect(readerRows).toHaveLength(1);
    expect(readerRows[0]?.eventData).toMatchObject({
      messagePreview: "  final",
    });
    expect(await rowsFor(other.user.id)).toEqual([
      expect.objectContaining({
        type: "chat_mention",
        resourceId: sent.id,
        eventData: expect.objectContaining({ messagePreview: "  final" }),
      }),
    ]);

    // The same text again adds nothing.
    await edit(
      general.id,
      sent.id,
      `${mention(reader.user.id)} ${mention(other.user.id)} final`,
    );
    expect(await rowsFor(reader.user.id)).toHaveLength(1);
    expect(await rowsFor(other.user.id)).toHaveLength(1);
  });

  it("gives no row on an edit to someone the message already named", async () => {
    const { reader, general, post, edit, mute } = await setup();
    await mute(reader, general.id, true);
    const sent = await post(general.id, `${mention(reader.user.id)} draft`);
    await mute(reader, general.id, false);
    await edit(general.id, sent.id, `${mention(reader.user.id)} typo fixed`);
    expect(await rowsFor(reader.user.id)).toEqual([]);
  });

  it("refreshes a direct message row only for the message it shows, and keeps a read row read", async () => {
    const { author, reader, as, post, edit, openDirect } = await setup();
    const direct = await openDirect(author, [reader]);
    const first = await post(direct.id, "first");
    const second = await post(direct.id, "second");

    await edit(direct.id, first.id, "first, fixed");
    let rows = await rowsFor(reader.user.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.eventData).toMatchObject({ messagePreview: "second" });

    await edit(direct.id, second.id, "second, fixed");
    rows = await rowsFor(reader.user.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.eventData).toMatchObject({
      messagePreview: "second, fixed",
    });

    await as(reader)(`/api/notification/${rows[0]?.id}/read`, json("PATCH"));
    await edit(direct.id, second.id, "second, again");
    rows = await rowsFor(reader.user.id);
    expect(rows).toEqual([
      expect.objectContaining({
        isRead: true,
        eventData: expect.objectContaining({ messagePreview: "second, again" }),
      }),
    ]);
    // An edit never adds a row for the other side of a direct message.
    expect(await rowsFor(author.user.id)).toEqual([]);
  });
});
