import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { auth } from "../../apps/api/src/auth";
import db, { schema } from "../../apps/api/src/database";
import { settleEvents, subscribeToEvent } from "../../apps/api/src/events";
import { createApp } from "../../apps/api/src/index";
import { resetTestDatabase } from "./helpers/database";
import {
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";

beforeEach(resetTestDatabase);

type Person = Awaited<ReturnType<typeof createWorkspaceMember>>;

function signIn(user: Person["user"], mcpScope?: string) {
  vi.spyOn(auth.api, "getSession").mockResolvedValue({
    user,
    session: {
      id: `session-${user.id}`,
      token: `token-${user.id}`,
      userId: user.id,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      createdAt: new Date(),
      updatedAt: new Date(),
      ipAddress: null,
      userAgent: null,
      mcpScope: mcpScope ?? null,
    },
  } as Awaited<ReturnType<typeof auth.api.getSession>>);
}

async function attached() {
  const member = await createWorkspaceMember({ role: "member" });
  const { project } = await createProjectFixture({
    workspaceId: member.workspace.id,
  });
  const [task] = await db
    .insert(schema.taskTable)
    .values({ projectId: project.id, title: "Has a file" })
    .returning();
  const [asset] = await db
    .insert(schema.assetTable)
    .values({
      workspaceId: member.workspace.id,
      projectId: project.id,
      taskId: task.id,
      objectKey: `obj-${randomUUID()}`,
      filename: "notes.txt",
      mimeType: "text/plain",
      size: 4,
      kind: "attachment",
      surface: "attachment",
    })
    .returning();
  return { member, task, asset };
}

function deleteUrl(taskId: string, assetId: string) {
  return `/api/task/attachments/${taskId}/${assetId}`;
}

async function listedIds(
  app: ReturnType<typeof createApp>["app"],
  taskId: string,
) {
  const response = await app.request(`/api/task/attachments/${taskId}`);
  expect(response.status).toBe(200);
  const rows = (await response.json()) as { id: string }[];
  return rows.map((row) => row.id);
}

describe("deleteTaskAttachment auth", () => {
  it("viewer without task:update 403", async () => {
    const viewer = await createWorkspaceMember({ role: "viewer" });
    const { project } = await createProjectFixture({
      workspaceId: viewer.workspace.id,
    });
    const [task] = await db
      .insert(schema.taskTable)
      .values({ projectId: project.id, title: "Read only" })
      .returning();
    const [asset] = await db
      .insert(schema.assetTable)
      .values({
        workspaceId: viewer.workspace.id,
        projectId: project.id,
        taskId: task.id,
        objectKey: `obj-${randomUUID()}`,
        filename: "notes.txt",
        mimeType: "text/plain",
        size: 4,
        kind: "attachment",
        surface: "attachment",
      })
      .returning();
    signIn(viewer.user);
    const { app } = createApp();
    const response = await app.request(deleteUrl(task.id, asset.id), {
      method: "DELETE",
    });
    expect(response.status).toBe(403);
    expect(await listedIds(app, task.id)).toEqual([asset.id]);
  });

  it("docs-scope token 403", async () => {
    const { member, task, asset } = await attached();
    signIn(member.user, "docs:write");
    const { app } = createApp();
    const response = await app.request(deleteUrl(task.id, asset.id), {
      method: "DELETE",
    });
    expect(response.status).toBe(403);
    expect(await listedIds(app, task.id)).toEqual([asset.id]);
  });

  it("member with task:update 200 and the file leaves the list", async () => {
    const { member, task, asset } = await attached();
    const seen: Array<{ taskId?: string; projectId?: string }> = [];
    await subscribeToEvent<{ taskId?: string; projectId?: string }>(
      "task.updated",
      async (data) => {
        seen.push(data);
      },
    );
    signIn(member.user);
    const { app } = createApp();
    expect(await listedIds(app, task.id)).toEqual([asset.id]);
    const response = await app.request(deleteUrl(task.id, asset.id), {
      method: "DELETE",
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ id: asset.id });
    expect(await listedIds(app, task.id)).toEqual([]);
    await settleEvents();
    expect(seen).toContainEqual(
      expect.objectContaining({ taskId: task.id, projectId: task.projectId }),
    );
  });
});
