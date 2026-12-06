import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { auth } from "../../apps/api/src/auth";
import db, { schema } from "../../apps/api/src/database";
import { fileTextTable } from "../../apps/api/src/database/schema";
import { createApp } from "../../apps/api/src/index";
import { resetTestDatabase } from "./helpers/database";
import {
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";

const objects = vi.hoisted(() => new Map<string, Uint8Array>());
vi.mock("../../apps/api/src/storage/s3", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../apps/api/src/storage/s3")>();
  return {
    ...actual,
    getPrivateObject: async (key: string) => {
      const bytes = objects.get(key);
      if (!bytes) throw new Error(`missing object ${key}`);
      return {
        body: new Response(bytes).body,
        contentType: "application/octet-stream",
        contentLength: bytes.byteLength,
      };
    },
  };
});

beforeEach(async () => {
  await resetTestDatabase();
  objects.clear();
  vi.restoreAllMocks();
});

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

async function issue(workspaceId: string, title = "With a file") {
  const { project } = await createProjectFixture({ workspaceId });
  const [task] = await db
    .insert(schema.taskTable)
    .values({ projectId: project.id, title })
    .returning();
  return { project, task };
}

async function file(input: {
  workspaceId: string;
  projectId: string;
  taskId: string;
  text?: string;
  size?: number;
  filename?: string;
  mimeType?: string;
  kind?: string;
  surface?: string;
  bytes?: Uint8Array;
}) {
  const objectKey = `obj-${randomUUID()}`;
  if (input.bytes) objects.set(objectKey, input.bytes);
  const [asset] = await db
    .insert(schema.assetTable)
    .values({
      workspaceId: input.workspaceId,
      projectId: input.projectId,
      taskId: input.taskId,
      objectKey,
      filename: input.filename ?? "notes.txt",
      mimeType: input.mimeType ?? "text/plain",
      size: input.size ?? input.bytes?.byteLength ?? input.text?.length ?? 4,
      kind: input.kind ?? "image",
      surface: input.surface ?? "description",
      createdBy: null,
    })
    .returning();
  if (input.text !== undefined) {
    await db.insert(fileTextTable).values({
      assetId: asset.id,
      workspaceId: input.workspaceId,
      status: "read",
      text: input.text,
    });
  }
  return asset;
}

function contentUrl(taskId: string, assetId: string, query: string) {
  return `/api/task/attachments/${taskId}/${assetId}/content?${query}`;
}

describe("getTaskAttachmentContent", () => {
  it("member reads text", async () => {
    const member = await createWorkspaceMember({ role: "member" });
    const { project, task } = await issue(member.workspace.id);
    const text = `${"a".repeat(100_000)}TAIL`;
    const asset = await file({
      workspaceId: member.workspace.id,
      projectId: project.id,
      taskId: task.id,
      text,
      kind: "image",
      surface: "description",
    });
    signIn(member.user);
    const { app } = createApp();
    const response = await app.request(
      contentUrl(task.id, asset.id, "as=text&textFrom=100000"),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      text: "TAIL",
      from: 100000,
      to: 100004,
      total: 100004,
      truncated: false,
    });
  });

  it("other workspace 404", async () => {
    const owner = await createWorkspaceMember({ role: "member" });
    const outsider = await createWorkspaceMember({ role: "member" });
    const { project, task } = await issue(owner.workspace.id);
    const asset = await file({
      workspaceId: owner.workspace.id,
      projectId: project.id,
      taskId: task.id,
      text: "workspace secret",
    });
    const { app } = createApp();
    signIn(owner.user);
    expect(
      (await app.request(contentUrl(task.id, asset.id, "as=text"))).status,
    ).toBe(200);
    signIn(outsider.user);
    const denied = await app.request(contentUrl(task.id, asset.id, "as=text"));
    expect(denied.status).toBe(404);
    expect(await denied.text()).not.toContain("workspace secret");
  });

  it("private-team non-member 404", async () => {
    const owner = await createWorkspaceMember({ role: "owner" });
    const outsider = await createWorkspaceMember({ role: "member" });
    await db.insert(schema.workspaceUserTable).values({
      workspaceId: owner.workspace.id,
      userId: outsider.user.id,
      role: "member",
      joinedAt: new Date(),
    });
    const { project, task } = await issue(owner.workspace.id);
    await db
      .update(schema.projectTable)
      .set({ isPrivate: true })
      .where(eq(schema.projectTable.id, project.id));
    const asset = await file({
      workspaceId: owner.workspace.id,
      projectId: project.id,
      taskId: task.id,
      text: "private team secret",
    });
    const { app } = createApp();
    signIn(outsider.user);
    const denied = await app.request(contentUrl(task.id, asset.id, "as=text"));
    expect(denied.status).toBe(404);
    expect(await denied.text()).not.toContain("private team secret");
    signIn(owner.user);
    const allowed = await app.request(contentUrl(task.id, asset.id, "as=text"));
    expect(allowed.status).toBe(200);
    expect(await allowed.json()).toMatchObject({ text: "private team secret" });
  });

  it("docs-scope token reads", async () => {
    const member = await createWorkspaceMember({ role: "member" });
    const { project, task } = await issue(member.workspace.id);
    const asset = await file({
      workspaceId: member.workspace.id,
      projectId: project.id,
      taskId: task.id,
      text: "docs may read this",
    });
    signIn(member.user, "docs:write");
    const { app } = createApp();
    const response = await app.request(
      contentUrl(task.id, asset.id, "as=text"),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      text: "docs may read this",
      from: 0,
      truncated: false,
    });
  });

  it("bytes over cap refused", async () => {
    const member = await createWorkspaceMember({ role: "member" });
    const { project, task } = await issue(member.workspace.id);
    const asset = await file({
      workspaceId: member.workspace.id,
      projectId: project.id,
      taskId: task.id,
      size: 700_001,
      filename: "big.pdf",
      mimeType: "application/pdf",
      kind: "attachment",
      surface: "attachment",
    });
    signIn(member.user);
    const { app } = createApp();
    const response = await app.request(
      contentUrl(task.id, asset.id, "as=bytes"),
    );
    expect(response.status).toBe(413);
    expect(objects.size).toBe(0);
  });
});
