import { randomUUID } from "node:crypto";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";
import { S3Client } from "../../apps/api/node_modules/@aws-sdk/client-s3";
import db, { schema } from "../../apps/api/src/database";
import { resetTestDatabase } from "./helpers/database";
import {
  buildDocumentWorld,
  type DocumentWorld,
  json,
} from "./helpers/document-access/build-document-world";

type Request = ReturnType<DocumentWorld["as"]>;
type Listed = {
  id: string;
  filename: string;
  source: { kind: string; id: string; teamName: string | null };
};
type Task = DocumentWorld["alphaTask"];

describe("API integration: the file library by source and pasted images", () => {
  let world: DocumentWorld;
  let channels: { general: string; leads: string };

  const channelBase = () => `/chat/workspace/${world.ws}/channels`;
  const send = () => vi.mocked(S3Client.prototype.send);
  const postChatFile = async (channelId: string, filename: string) => {
    send().mockResolvedValueOnce({
      ContentLength: 1234,
      ContentType: "application/pdf",
    });
    const response = await world.as(world.owner)(
      `${channelBase()}/${channelId}/upload/finalize`,
      json("POST", {
        key: `workspace/${world.ws}/chat/${channelId}/${randomUUID()}.pdf`,
        filename,
        size: 1234,
        body: "see attached",
      }),
    );
    expect(response.status).toBe(200);
  };
  const asset = (task: Task, filename: string, kind: string, surface: string) =>
    db.insert(schema.assetTable).values({
      workspaceId: world.ws,
      projectId: task.projectId,
      taskId: task.id,
      objectKey: randomUUID(),
      filename,
      mimeType: kind === "image" ? "image/png" : "application/pdf",
      size: 3,
      kind: kind as "image" | "attachment",
      surface,
      createdBy: world.owner.id,
    });
  const ticketFile = (task: Task, filename: string) =>
    asset(task, filename, "attachment", "attachment");
  const pasted = (task: Task, filename: string, surface = "description") =>
    asset(task, filename, "image", surface);
  const documentFile = (documentId: string, filename: string) =>
    db.insert(schema.assetTable).values({
      workspaceId: world.ws,
      documentId,
      objectKey: randomUUID(),
      filename,
      mimeType: "application/pdf",
      size: 3,
      kind: "attachment",
      surface: "document",
      createdBy: world.owner.id,
    });
  const fetchList = (request: Request, query = "") =>
    request(`/file-library/workspace/${world.ws}/files${query}`);
  const list = async (request: Request, query = "") => {
    const response = await fetchList(request, query);
    expect(response.status).toBe(200);
    return (await response.json()) as Listed[];
  };
  const names = (files: Listed[]) => files.map((file) => file.filename).sort();

  beforeEach(async () => {
    await resetTestDatabase();
    world = await buildDocumentWorld();
    process.env.S3_ENDPOINT = "https://storage.example.test";
    process.env.S3_BUCKET = "test-bucket";
    process.env.S3_ACCESS_KEY_ID = "test-access-key";
    process.env.S3_SECRET_ACCESS_KEY = "test-secret-key";
    delete process.env.S3_KEY_PREFIX;
    vi.spyOn(S3Client.prototype, "send").mockRejectedValue(
      new Error("No uploaded-object fixture configured"),
    );
    const create = async (name: string, isPrivate: boolean) => {
      const response = await world.as(world.owner)(
        channelBase(),
        json("POST", { name, isPrivate }),
      );
      return ((await response.json()) as { id: string }).id;
    };
    channels = {
      general: await create("general", false),
      leads: await create("leads", true),
    };
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function seedThreeKinds() {
    await ticketFile(world.alphaTask, "ticket.pdf");
    await documentFile(world.docs.workspace, "doc.pdf");
    await postChatFile(channels.general, "chat.pdf");
  }

  it("keeps only the files of the asked source, and all three without one", async () => {
    await seedThreeKinds();
    const owner = world.as(world.owner);

    expect(names(await list(owner, "?source=ticket"))).toEqual(["ticket.pdf"]);
    expect(names(await list(owner, "?source=document"))).toEqual(["doc.pdf"]);
    expect(names(await list(owner, "?source=chat"))).toEqual(["chat.pdf"]);
    expect(names(await list(owner))).toEqual([
      "chat.pdf",
      "doc.pdf",
      "ticket.pdf",
    ]);
    for (const kind of ["ticket", "document", "chat"]) {
      const files = await list(owner, `?source=${kind}`);
      expect(files.every((file) => file.source.kind === kind)).toBe(true);
    }
  });

  it("refuses a source that is not one", async () => {
    const response = await fetchList(world.as(world.owner), "?source=video");
    expect(response.status).toBe(400);
  });

  it("adds pasted description and comment images only with images=true", async () => {
    await ticketFile(world.alphaTask, "spec.pdf");
    await pasted(world.alphaTask, "in-description.png", "description");
    await pasted(world.alphaTask, "in-comment.png", "comment");
    const owner = world.as(world.owner);

    expect(names(await list(owner))).toEqual(["spec.pdf"]);
    expect(names(await list(owner, "?images=false"))).toEqual(["spec.pdf"]);

    const withImages = await list(owner, "?images=true");
    expect(names(withImages)).toEqual([
      "in-comment.png",
      "in-description.png",
      "spec.pdf",
    ]);
    for (const file of withImages) {
      expect(file.source).toMatchObject({
        kind: "ticket",
        id: world.alphaTask.id,
      });
    }
  });

  it("keeps draft uploads out even with images=true", async () => {
    await pasted(world.alphaTask, "kept.png", "description");
    await pasted(world.alphaTask, "draft-image.png", "draft-description");
    await asset(world.alphaTask, "draft-file.pdf", "attachment", "draft");

    expect(names(await list(world.as(world.owner), "?images=true"))).toEqual([
      "kept.png",
    ]);
    expect(
      names(await list(world.as(world.owner), "?images=true&source=ticket")),
    ).toEqual(["kept.png"]);
  });

  it("names the team of a ticket file and leaves it null for documents and chat", async () => {
    await ticketFile(world.alphaTask, "ticket.pdf");
    await ticketFile(world.betaTask, "beta-ticket.pdf");
    await documentFile(world.docs.workspace, "doc.pdf");
    await postChatFile(channels.general, "chat.pdf");

    const byName = new Map(
      (await list(world.as(world.owner))).map((file) => [file.filename, file]),
    );
    expect(byName.get("ticket.pdf")?.source.teamName).toBe(world.alpha.name);
    expect(byName.get("beta-ticket.pdf")?.source.teamName).toBe(
      world.beta.name,
    );
    expect(byName.get("doc.pdf")?.source.teamName).toBeNull();
    expect(byName.get("chat.pdf")?.source.teamName).toBeNull();
  });

  it("hides a closed team's attachments and pasted images from outsiders, with or without source", async () => {
    await ticketFile(world.alphaTask, "alpha.pdf");
    await ticketFile(world.betaTask, "beta.pdf");
    await pasted(world.alphaTask, "alpha.png");
    await pasted(world.betaTask, "beta.png", "comment");
    // `as` switches the session when called, so call it per request.
    const limited = (path: string) => world.as(world.limited)(path);
    const open = (path: string) => world.as(world.open)(path);

    for (const query of ["?source=ticket&images=true", "?images=true"]) {
      expect(names(await list(limited, query))).toEqual([
        "alpha.pdf",
        "alpha.png",
      ]);
      expect(names(await list(open, query))).toEqual([
        "alpha.pdf",
        "alpha.png",
        "beta.pdf",
        "beta.png",
      ]);
    }
    expect(await list(limited, "?source=ticket&images=true&q=beta")).toEqual(
      [],
    );
    expect(names(await list(limited, "?source=ticket"))).toEqual(["alpha.pdf"]);
  });

  it("hides a private channel's and a private document's files when the source is asked for", async () => {
    await postChatFile(channels.leads, "salaries.pdf");
    await postChatFile(channels.general, "lunch.pdf");
    await documentFile(world.docs.private, "private.pdf");
    await documentFile(world.docs.workspace, "shared.pdf");
    const open = (path: string) => world.as(world.open)(path);

    expect(names(await list(open, "?source=chat"))).toEqual(["lunch.pdf"]);
    expect(names(await list(open, "?source=document"))).toEqual(["shared.pdf"]);
    expect(names(await list(world.as(world.owner), "?source=chat"))).toEqual([
      "lunch.pdf",
      "salaries.pdf",
    ]);
    expect(
      names(await list(world.as(world.owner), "?source=document")),
    ).toEqual(["private.pdf", "shared.pdf"]);
  });

  it("pages and filters by name together with source=ticket", async () => {
    const base = Date.now() - 10 * 60_000;
    const row = (i: number, name: string, extra: Record<string, unknown>) => ({
      workspaceId: world.ws,
      objectKey: randomUUID(),
      filename: `${name}-${i}.pdf`,
      mimeType: "application/pdf",
      size: 3,
      kind: "attachment" as const,
      createdBy: world.owner.id,
      // Pairs share a second, so the page break can land between equal times.
      createdAt: new Date(base + Math.floor(i / 2) * 1000),
      ...extra,
    });
    const ticket = {
      projectId: world.alphaTask.projectId,
      taskId: world.alphaTask.id,
      surface: "attachment",
    };
    const doc = { documentId: world.docs.workspace, surface: "document" };
    await db
      .insert(schema.assetTable)
      .values([
        ...Array.from({ length: 250 }, (_, i) => row(i, "bulk", ticket)),
        ...Array.from({ length: 40 }, (_, i) => row(i, "other", ticket)),
        ...Array.from({ length: 50 }, (_, i) => row(i, "bulk-doc", doc)),
      ]);

    const page = (cursor?: string) =>
      fetchList(
        world.as(world.owner),
        `?source=ticket&q=bulk${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
      );
    const first = await page();
    const firstFiles = (await first.json()) as Listed[];
    expect(firstFiles).toHaveLength(200);
    const next = first.headers.get("X-Next-Cursor");
    expect(next).toBeTruthy();

    const second = await page(next ?? "");
    expect(second.status).toBe(200);
    const secondFiles = (await second.json()) as Listed[];
    expect(secondFiles).toHaveLength(50);
    expect(second.headers.get("X-Next-Cursor")).toBeNull();
    const all = [...firstFiles, ...secondFiles];
    expect(new Set(all.map((file) => file.id)).size).toBe(250);
    expect(all.every((file) => file.source.kind === "ticket")).toBe(true);
    expect(names(all)).toEqual(
      Array.from({ length: 250 }, (_, i) => `bulk-${i}.pdf`).sort(),
    );
  });
});
