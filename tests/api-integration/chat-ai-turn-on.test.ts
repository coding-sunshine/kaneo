import { beforeEach, describe, expect, it } from "vite-plus/test";
import type { schema } from "../../apps/api/src/database";
import { createApp } from "../../apps/api/src/index";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import { createWorkspaceMember } from "./helpers/fixtures";
import { addWorkspaceMember } from "./helpers/project-access/add-workspace-member";

type User = typeof schema.userTable.$inferSelect;

const json = (method: string, body?: unknown) => ({
  method,
  headers: { "content-type": "application/json" },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});

// The owner's rule of 2026-11-29: once a channel's AI is off, only the
// channel's creator or a workspace admin turns it back on.
describe("API integration: turning a channel's AI back on", () => {
  const { app } = createApp();
  const chat = "/api/chat/workspace";
  let ws: string;
  let owner: User;
  let creator: User;
  let admin: User;
  let member: User;
  let channelId: string;

  const as = (user: User) => {
    mockAuthenticatedSession(user);
    return app;
  };
  const setAi = (user: User, aiDisabled: boolean, channel = channelId) =>
    as(user).request(
      `${chat}/${ws}/channels/${channel}`,
      json("PATCH", { aiDisabled }),
    );

  beforeEach(async () => {
    await resetTestDatabase();
    const seeded = await createWorkspaceMember({ role: "owner" });
    owner = seeded.user;
    ws = seeded.workspace.id;
    creator = await addWorkspaceMember(ws, "member");
    admin = await addWorkspaceMember(ws, "admin");
    member = await addWorkspaceMember(ws, "member");
    const created = await as(creator).request(
      `${chat}/${ws}/channels`,
      json("POST", { name: "launch" }),
    );
    expect(created.status, await created.clone().text()).toBe(200);
    channelId = ((await created.json()) as { id: string }).id;
    for (const user of [owner, admin, member])
      await as(user).request(
        `${chat}/${ws}/channels/${channelId}/join`,
        json("POST"),
      );
  });

  it("lets any member turn AI off, but a plain member cannot turn it back on", async () => {
    expect((await setAi(member, true)).status).toBe(200);
    const on = await setAi(member, false);
    expect(on.status).toBe(403);
    const after = await as(member).request(
      `${chat}/${ws}/channels/${channelId}`,
    );
    expect(((await after.json()) as { aiDisabled: boolean }).aiDisabled).toBe(
      true,
    );
  });

  it("lets the channel's creator turn AI back on", async () => {
    expect((await setAi(member, true)).status).toBe(200);
    const on = await setAi(creator, false);
    expect(on.status, await on.clone().text()).toBe(200);
    expect(((await on.json()) as { aiDisabled: boolean }).aiDisabled).toBe(
      false,
    );
  });

  it("lets a workspace admin or owner turn AI back on", async () => {
    for (const user of [admin, owner]) {
      expect((await setAi(member, true)).status).toBe(200);
      const on = await setAi(user, false);
      expect(on.status, await on.clone().text()).toBe(200);
    }
  });

  it("leaves a plain member free to send AI-on for a channel whose AI is already on", async () => {
    expect((await setAi(member, false)).status).toBe(200);
  });

  it("keeps a direct message's AI switch with its members", async () => {
    const dm = await as(owner).request(
      `${chat}/${ws}/direct-messages`,
      json("POST", { userIds: [member.id] }),
    );
    expect(dm.status, await dm.clone().text()).toBe(200);
    const dmId = ((await dm.json()) as { id: string }).id;
    expect((await setAi(owner, true, dmId)).status).toBe(200);
    expect((await setAi(member, false, dmId)).status).toBe(200);
  });
});
