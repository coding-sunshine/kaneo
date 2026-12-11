import { createHash, randomUUID } from "node:crypto";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";
import {
  PutObjectCommand,
  S3Client,
} from "../../apps/api/node_modules/@aws-sdk/client-s3";
import db, { schema } from "../../apps/api/src/database";
import { createApp } from "../../apps/api/src/index";
import {
  createAuthorizationRequest,
  registerClient,
} from "../../apps/api/src/mcp/oauth";
import { signUpWithSession } from "./helpers/auth-session";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";
import { createTaskFixture } from "./helpers/project-access/create-task-fixture";

const guarded = vi.hoisted(() => ({
  fetch: null as null | ((url: string) => Promise<Response>),
}));
vi.mock("../../apps/api/src/import/destination-fetch", async (original) => {
  const actual =
    await original<
      typeof import("../../apps/api/src/import/destination-fetch")
    >();
  return {
    destinationFetch: (input: string, init?: RequestInit) =>
      guarded.fetch
        ? guarded.fetch(input)
        : actual.destinationFetch(input, init),
  };
});

// What an assistant sends when a person asks it to put a file on a ticket.
// The bytes come in the request (base64) or behind an https URL; the API
// stores them and the ticket's attachment list shows them.
describe("API integration: a file from an assistant goes onto a ticket", () => {
  const PDF = Buffer.from("%PDF-1.4 plan");
  const origin = "http://localhost:5173";
  const send = () => vi.mocked(S3Client.prototype.send);

  type App = ReturnType<typeof createApp>["app"];
  type Stored = {
    id: string;
    filename: string;
    mimeType: string;
    size: number;
    url: string;
    markup: string;
  };

  const attach = (
    app: App,
    taskId: string,
    body: unknown,
    headers: Record<string, string> = {},
  ) =>
    app.request(`/api/task/attachments/${taskId}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    });

  const fileBody = (over: Record<string, unknown> = {}) => ({
    filename: "Plan.pdf",
    contentBase64: PDF.toString("base64"),
    idempotencyKey: "attach-key-1",
    sourceClient: "claude",
    ...over,
  });

  const assetRows = () => db.select().from(schema.assetTable);

  async function addMember(workspaceId: string, role: string) {
    const id = `user-${randomUUID()}`;
    const [user] = await db
      .insert(schema.userTable)
      .values({
        id,
        email: `${id}@example.com`,
        emailVerified: true,
        name: "Ticket Viewer",
      })
      .returning();
    await db.insert(schema.workspaceUserTable).values({
      workspaceId,
      userId: user.id,
      role,
      joinedAt: new Date(),
    });
    return user;
  }

  async function world() {
    const owner = await createWorkspaceMember({ role: "owner" });
    const viewer = await addMember(owner.workspace.id, "viewer");
    const project = await createProjectFixture({
      workspaceId: owner.workspace.id,
    });
    const task = await createTaskFixture(project, "Attach me", owner.user.id);
    const { app } = createApp();
    return { owner, viewer, project, task, app };
  }

  // Consent, then redeem the code: a documents-scoped assistant token.
  async function docsToken(app: App, cookies: string) {
    const redirectUri = "https://client.example/callback";
    const verifier = "attach-scope-test-verifier";
    const client = await registerClient({ redirectUris: [redirectUri] });
    const requestId = await createAuthorizationRequest({
      clientId: client.clientId,
      redirectUri,
      codeChallenge: createHash("sha256").update(verifier).digest("base64url"),
    });
    const decision = await app.request(
      `/api/mcp/authorize/request/${requestId}`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin,
          cookie: cookies,
        },
        body: JSON.stringify({ approved: true, access: "documents" }),
      },
    );
    expect(decision.status).toBe(200);
    const { redirect } = (await decision.json()) as { redirect: string };
    const code = new URL(redirect).searchParams.get("code");
    const response = await app.request("/api/mcp/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: code!,
        client_id: client.clientId,
        redirect_uri: redirectUri,
        code_verifier: verifier,
      }),
    });
    expect(response.status).toBe(200);
    return ((await response.json()) as { access_token: string }).access_token;
  }

  beforeEach(async () => {
    await resetTestDatabase();
    process.env.S3_ENDPOINT = "https://storage.example.test";
    process.env.S3_BUCKET = "test-bucket";
    process.env.S3_ACCESS_KEY_ID = "test-access-key";
    process.env.S3_SECRET_ACCESS_KEY = "test-secret-key";
    delete process.env.S3_KEY_PREFIX;
    // A fake bucket: every write it is sent succeeds.
    vi.spyOn(S3Client.prototype, "send").mockResolvedValue({} as never);
  });

  afterEach(() => {
    guarded.fetch = null;
    vi.restoreAllMocks();
  });

  it("stores the bytes and the ticket's attachment list shows them", async () => {
    const w = await world();
    mockAuthenticatedSession(w.owner.user);

    const response = await attach(w.app, w.task.id, fileBody());

    expect(response.status, await response.clone().text()).toBe(200);
    const payload = (await response.json()) as Stored;
    expect(payload).toMatchObject({
      filename: "Plan.pdf",
      mimeType: "application/pdf",
      size: PDF.length,
    });
    expect(payload.url.endsWith(`/asset/${payload.id}`)).toBe(true);
    expect(payload.markup).toBe(
      `<kaneo-attachment url="${payload.url}" filename="Plan.pdf" mime-type="application/pdf" size="${PDF.length}" />`,
    );

    expect(send()).toHaveBeenCalledTimes(1);
    const put = send().mock.calls[0]?.[0];
    expect(put).toBeInstanceOf(PutObjectCommand);
    const input = (put as PutObjectCommand).input;
    const prefix = `workspace/${w.owner.workspace.id}/project/${w.project.project.id}/task/${w.task.id}/attachments/`;
    expect(input.Key?.startsWith(prefix)).toBe(true);
    expect(input.Key?.endsWith(".pdf")).toBe(true);
    expect(input.ContentType).toBe("application/pdf");
    expect(input.ContentLength).toBe(PDF.length);
    expect(Buffer.from(input.Body as Uint8Array).equals(PDF)).toBe(true);

    const assets = await assetRows();
    expect(assets).toHaveLength(1);
    expect(assets[0]).toMatchObject({
      id: payload.id,
      workspaceId: w.owner.workspace.id,
      projectId: w.project.project.id,
      taskId: w.task.id,
      documentId: null,
      objectKey: input.Key,
      filename: "Plan.pdf",
      mimeType: "application/pdf",
      size: PDF.length,
      kind: "attachment",
      surface: "attachment",
      createdBy: w.owner.user.id,
    });

    const list = await w.app.request(`/api/task/attachments/${w.task.id}`);
    expect(list.status).toBe(200);
    const rows = (await list.json()) as (Stored & { kind: string })[];
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: payload.id,
      filename: "Plan.pdf",
      mimeType: "application/pdf",
      size: PDF.length,
      kind: "attachment",
      surface: "attachment",
    });
    expect(rows[0]?.url.endsWith(`/asset/${payload.id}`)).toBe(true);
  });

  it("refuses a kind of file a ticket does not take, before storing", async () => {
    const w = await world();
    mockAuthenticatedSession(w.owner.user);

    const response = await attach(
      w.app,
      w.task.id,
      fileBody({ filename: "drawing.svg" }),
    );

    expect(response.status).toBe(415);
    expect(send()).not.toHaveBeenCalled();
    expect(await assetRows()).toHaveLength(0);
  });

  it("refuses a file over the base64 cap with 413", async () => {
    const w = await world();
    mockAuthenticatedSession(w.owner.user);

    const response = await attach(
      w.app,
      w.task.id,
      fileBody({ contentBase64: Buffer.alloc(700_001).toString("base64") }),
    );

    expect(response.status).toBe(413);
    expect(send()).not.toHaveBeenCalled();
    expect(await assetRows()).toHaveLength(0);
  });

  it("stores once when the same idempotency key is sent twice", async () => {
    const w = await world();
    mockAuthenticatedSession(w.owner.user);

    const first = await attach(w.app, w.task.id, fileBody());
    const second = await attach(w.app, w.task.id, fileBody());

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    const one = (await first.json()) as Stored;
    const two = (await second.json()) as Stored;
    expect(two.id).toBe(one.id);
    expect(two.url).toBe(one.url);
    // The second call found the first file: nothing was uploaded again.
    expect(send()).toHaveBeenCalledTimes(1);
    expect(await assetRows()).toHaveLength(1);
  });

  it("refuses a member who may not update the ticket", async () => {
    const w = await world();
    mockAuthenticatedSession(w.viewer);

    const response = await attach(w.app, w.task.id, fileBody());

    expect(response.status).toBe(403);
    expect(send()).not.toHaveBeenCalled();
    expect(await assetRows()).toHaveLength(0);
  });

  it("refuses a token limited to documents", async () => {
    const { app } = createApp();
    const user = await signUpWithSession(app, {
      email: "docs-attach@example.com",
      name: "Docs Attach",
    });
    const [workspace] = await db
      .insert(schema.workspaceTable)
      .values({
        id: `workspace-${randomUUID()}`,
        name: "Docs WS",
        slug: `docs-${randomUUID()}`,
        createdAt: new Date(),
      })
      .returning();
    await db.insert(schema.workspaceUserTable).values({
      workspaceId: workspace.id,
      userId: user.userId,
      role: "owner",
      joinedAt: new Date(),
    });
    const project = await createProjectFixture({ workspaceId: workspace.id });
    const task = await createTaskFixture(project, "Docs task", user.userId);
    const token = await docsToken(app, user.cookies);

    const response = await attach(app, task.id, fileBody(), {
      authorization: `Bearer ${token}`,
      origin,
    });

    expect(response.status).toBe(403);
    expect(send()).not.toHaveBeenCalled();
    expect(await assetRows()).toHaveLength(0);
  });

  it("attaches a zip fetched from a download URL, bytes unchanged", async () => {
    const w = await world();
    mockAuthenticatedSession(w.owner.user);
    const zip = Buffer.alloc(1_017_177);
    for (let i = 0; i < zip.length; i++) zip[i] = (i * 31 + 7) & 0xff;
    zip.set([0x50, 0x4b, 0x03, 0x04]);
    guarded.fetch = async () =>
      new Response(zip, { headers: { "content-type": "application/zip" } });

    const response = await attach(
      w.app,
      w.task.id,
      fileBody({
        filename: "sample.zip",
        contentBase64: undefined,
        downloadUrl: "https://93.184.216.34/sample.zip",
        idempotencyKey: "zip-key-1",
      }),
    );

    expect(response.status, await response.clone().text()).toBe(200);
    const assets = await assetRows();
    expect(assets).toHaveLength(1);
    expect(assets[0]).toMatchObject({
      filename: "sample.zip",
      mimeType: "application/zip",
      size: zip.length,
      taskId: w.task.id,
    });
    expect(send()).toHaveBeenCalledTimes(1);
    const input = (send().mock.calls[0]![0] as PutObjectCommand).input;
    expect(input.ContentType).toBe("application/zip");
    expect(Buffer.from(input.Body as Uint8Array).equals(zip)).toBe(true);
  });

  it("attaches an html file as text/plain", async () => {
    const w = await world();
    mockAuthenticatedSession(w.owner.user);
    const html = Buffer.from("<html><body><h1>Notes</h1></body></html>");

    const response = await attach(
      w.app,
      w.task.id,
      fileBody({
        filename: "notes.html",
        contentBase64: html.toString("base64"),
        idempotencyKey: "html-key-1",
      }),
    );

    expect(response.status, await response.clone().text()).toBe(200);
    const assets = await assetRows();
    expect(assets).toHaveLength(1);
    expect(assets[0]).toMatchObject({
      filename: "notes.html",
      mimeType: "text/plain",
    });
    const input = (send().mock.calls[0]![0] as PutObjectCommand).input;
    expect(input.ContentType).toBe("text/plain");
    expect(Buffer.from(input.Body as Uint8Array).equals(html)).toBe(true);
  });

  it("refuses a zip from a user with no access to the ticket", async () => {
    const w = await world();
    const stranger = await createWorkspaceMember({ role: "owner" });
    mockAuthenticatedSession(stranger.user);
    guarded.fetch = async () => new Response(Buffer.from("PK\x03\x04zip"));

    const response = await attach(
      w.app,
      w.task.id,
      fileBody({
        filename: "sample.zip",
        contentBase64: undefined,
        downloadUrl: "https://93.184.216.34/sample.zip",
        idempotencyKey: "zip-key-2",
      }),
    );

    expect([403, 404]).toContain(response.status);
    expect(send()).not.toHaveBeenCalled();
    expect(await assetRows()).toHaveLength(0);
  });

  it("refuses a download URL that points at a private address", async () => {
    const w = await world();
    mockAuthenticatedSession(w.owner.user);

    const response = await attach(
      w.app,
      w.task.id,
      fileBody({
        contentBase64: undefined,
        downloadUrl: "https://127.0.0.1/report.pdf",
      }),
    );

    expect(response.status).toBe(400);
    expect(send()).not.toHaveBeenCalled();
    expect(await assetRows()).toHaveLength(0);
  });

  it("refuses an https URL that redirects to plain http", async () => {
    const w = await world();
    mockAuthenticatedSession(w.owner.user);
    const seen: string[] = [];
    guarded.fetch = async (url) => {
      seen.push(url);
      return url.startsWith("https:")
        ? new Response(null, {
            status: 302,
            headers: { location: "http://93.184.216.34/plan.pdf" },
          })
        : new Response(PDF);
    };

    const response = await attach(
      w.app,
      w.task.id,
      fileBody({
        contentBase64: undefined,
        downloadUrl: "https://93.184.216.34/plan.pdf",
      }),
    );

    expect(response.status).toBe(400);
    expect(seen).toEqual(["https://93.184.216.34/plan.pdf"]);
    expect(send()).not.toHaveBeenCalled();
    expect(await assetRows()).toHaveLength(0);
  });

  it("answers a repeated key before it downloads anything", async () => {
    const w = await world();
    mockAuthenticatedSession(w.owner.user);
    const first = await attach(w.app, w.task.id, fileBody());
    expect(first.status).toBe(200);
    const stored = (await first.json()) as Stored;
    guarded.fetch = async () => {
      throw new Error("must not download");
    };

    const again = await attach(
      w.app,
      w.task.id,
      fileBody({
        contentBase64: undefined,
        downloadUrl: "https://93.184.216.34/plan.pdf",
      }),
    );

    expect(again.status).toBe(200);
    expect(((await again.json()) as Stored).id).toBe(stored.id);
  });

  it("refuses an oversize body with 413 before reading it", async () => {
    const w = await world();
    mockAuthenticatedSession(w.owner.user);
    const response = await attach(
      w.app,
      w.task.id,
      fileBody({ contentBase64: "A".repeat(1_200_000) }),
    );
    expect(response.status).toBe(413);
    expect(send()).not.toHaveBeenCalled();
  });

  it("writes the object only if the key is free, and accepts one that already exists", async () => {
    const w = await world();
    mockAuthenticatedSession(w.owner.user);
    send().mockRejectedValueOnce(
      Object.assign(new Error("exists"), {
        name: "PreconditionFailed",
        $metadata: { httpStatusCode: 412 },
      }),
    );

    const response = await attach(w.app, w.task.id, fileBody());

    expect(response.status, await response.clone().text()).toBe(200);
    const put = send().mock.calls[0]?.[0] as PutObjectCommand;
    expect(put.input.IfNoneMatch).toBe("*");
    expect(await assetRows()).toHaveLength(1);
  });

  it("treats a 409 ConditionalRequestConflict like an existing key", async () => {
    const w = await world();
    mockAuthenticatedSession(w.owner.user);
    send().mockRejectedValueOnce(
      Object.assign(new Error("conflict"), {
        name: "ConditionalRequestConflict",
        $metadata: { httpStatusCode: 409 },
      }),
    );

    const response = await attach(w.app, w.task.id, fileBody());

    expect(response.status, await response.clone().text()).toBe(200);
    expect(await assetRows()).toHaveLength(1);
  });
});
