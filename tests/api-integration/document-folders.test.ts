import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vite-plus/test";
import db, { schema } from "../../apps/api/src/database";
import { checkInboxReminders } from "../../apps/api/src/scheduler/inbox-reminders";
import { resetTestDatabase } from "./helpers/database";
import {
  buildDocumentWorld,
  type DocumentWorld,
  json,
} from "./helpers/document-access/build-document-world";

type Member = DocumentWorld["owner"];
type Detail = {
  id: string;
  title: string;
  isFolder: boolean;
  scope: string;
  projectId: string | null;
  ancestors: { id: string; title: string }[];
};
type Row = { id: string; title: string; isFolder: boolean };
type TreeRow = Row & { parentDocumentId: string | null };

const DAY_MS = 24 * 60 * 60 * 1000;

describe("Library folders", () => {
  let world: DocumentWorld;
  const base = () => `/document/workspace/${world.ws}`;

  const create = (user: Member, body: Record<string, unknown>) =>
    world.as(user)(
      "/document",
      json("POST", { workspaceId: world.ws, ...body }),
    );
  const folder = async (
    user: Member,
    title: string,
    place: Record<string, unknown> = {},
  ) => {
    const response = await create(user, { title, isFolder: true, ...place });
    expect(response.status, await response.clone().text()).toBe(200);
    return (await response.json()) as Detail;
  };
  const page = async (
    user: Member,
    title: string,
    place: Record<string, unknown> = {},
  ) => {
    const response = await create(user, { title, ...place });
    expect(response.status, await response.clone().text()).toBe(200);
    return (await response.json()) as Detail;
  };
  // Moves a page to the workspace, where everybody can open and edit it.
  const share = async (user: Member, id: string) => {
    const moved = await world.as(user)(
      `${base()}/${id}/location`,
      json("PUT", { scope: "workspace" }),
    );
    expect(moved.status).toBe(200);
  };
  const put = (user: Member, id: string, parentDocumentId: string | null) =>
    world.as(user)(`${base()}/${id}/parent`, json("PUT", { parentDocumentId }));
  const list = async (user: Member, query: string) => {
    const response = await world.as(user)(`${base()}?${query}`);
    expect(response.status).toBe(200);
    return (await response.json()) as Row[];
  };
  const inside = async (user: Member, parent: string) =>
    (await list(user, `parentDocumentId=${parent}`)).map((row) => row.id);
  const treeText = async (user: Member) => {
    const response = await world.as(user)(`${base()}/tree`);
    expect(response.status).toBe(200);
    return response.text();
  };
  const tree = async (user: Member) =>
    JSON.parse(await treeText(user)) as TreeRow[];
  const open = (user: Member, id: string) => world.as(user)(`${base()}/${id}`);
  const rename = (user: Member, id: string, body: Record<string, unknown>) =>
    world.as(user)(`${base()}/${id}`, json("PATCH", body));
  const trash = (user: Member, id: string, children?: string) =>
    world.as(user)(
      `${base()}/${id}${children ? `?children=${children}` : ""}`,
      json("DELETE"),
    );

  beforeEach(async () => {
    await resetTestDatabase();
    world = await buildDocumentWorld();
  });

  describe("creating", () => {
    it("makes a folder in the workspace, a private one, or in the place of its parent", async () => {
      const shared = await folder(world.owner, "Shared");
      expect(shared).toMatchObject({ isFolder: true, scope: "workspace" });

      const mine = await folder(world.owner, "Mine", { private: true });
      expect(mine).toMatchObject({ isFolder: true, scope: "private" });

      const team = await folder(world.owner, "Team", {
        projectId: world.alpha.id,
      });
      expect(team).toMatchObject({ scope: "team", projectId: world.alpha.id });
      const nested = await folder(world.owner, "Nested", {
        parentDocumentId: team.id,
      });
      expect(nested).toMatchObject({
        isFolder: true,
        scope: "team",
        projectId: world.alpha.id,
        ancestors: [{ id: team.id, title: "Team" }],
      });
      const inPrivate = await folder(world.owner, "Inner", {
        parentDocumentId: mine.id,
      });
      expect(inPrivate.scope).toBe("private");
    });

    it("refuses text and an issue", async () => {
      const withText = await create(world.owner, {
        title: "Text",
        isFolder: true,
        content: "<p>x</p>",
      });
      expect(withText.status).toBe(400);
      const onIssue = await create(world.owner, {
        title: "Issue",
        isFolder: true,
        taskId: world.alphaTask.id,
      });
      expect(onIssue.status).toBe(400);
      const stored = await db
        .select({ id: schema.documentTable.id })
        .from(schema.documentTable)
        .where(eq(schema.documentTable.isFolder, true));
      expect(stored).toEqual([]);
    });

    it("rejects a folder with text or a topic in the database", async () => {
      const topic = await world.as(world.owner)(
        "/topic",
        json("POST", { workspaceId: world.ws, name: "Everyone" }),
      );
      const { id: topicId } = (await topic.json()) as { id: string };
      const values = {
        workspaceId: world.ws,
        title: "Raw",
        scope: "workspace" as const,
        isFolder: true,
        creatorId: world.owner.id,
      };
      for (const extra of [{ content: "x" }, { topicId }]) {
        const error = await db
          .insert(schema.documentTable)
          .values({ ...values, ...extra })
          .then(
            () => null,
            (caught: unknown) => caught as Record<string, any>,
          );
        expect(error).not.toBeNull();
        expect(error?.cause?.constraint ?? error?.constraint).toBe(
          "document_folder_plain",
        );
      }
    });
  });

  describe("listing", () => {
    it("lists a folder's contents with folders first, then pages by title", async () => {
      const library = await folder(world.owner, "Library");
      const zebra = await page(world.owner, "Zebra");
      const apple = await page(world.owner, "Apple");
      const sub = await folder(world.owner, "Zed folder");
      for (const id of [zebra.id, apple.id, sub.id]) {
        expect((await put(world.owner, id, library.id)).status).toBe(200);
      }
      const created = await page(world.owner, "Created inside", {
        parentDocumentId: library.id,
      });
      const rows = await list(world.owner, `parentDocumentId=${library.id}`);
      expect(rows.map((row) => [row.title, row.isFolder])).toEqual([
        ["Zed folder", true],
        ["Apple", false],
        ["Created inside", false],
        ["Zebra", false],
      ]);
      expect(rows.map((row) => row.id)).toContain(created.id);
    });

    it("lists the top: rows with no parent, or whose parent the reader cannot open", async () => {
      const top = await folder(world.owner, "Top");
      const child = await page(world.owner, "Child", {
        parentDocumentId: top.id,
      });
      const root = await inside(world.owner, "root");
      expect(root).toContain(top.id);
      expect(root).toContain(world.docs.workspace);
      expect(root).not.toContain(child.id);
    });

    it("returns an empty list for a folder the reader cannot open", async () => {
      const mine = await folder(world.owner, "Mine", { private: true });
      const inner = await page(world.owner, "Inner", {
        parentDocumentId: mine.id,
      });
      expect(await inside(world.owner, mine.id)).toEqual([inner.id]);
      expect(await inside(world.limited, mine.id)).toEqual([]);
      expect(await inside(world.limited, "no-such-folder")).toEqual([]);
    });

    it("carries isFolder in the page tree", async () => {
      const top = await folder(world.owner, "Top");
      const child = await page(world.owner, "Child", {
        parentDocumentId: top.id,
      });
      const rows = await tree(world.owner);
      expect(rows.find((row) => row.id === top.id)).toMatchObject({
        isFolder: true,
        parentDocumentId: null,
      });
      expect(rows.find((row) => row.id === child.id)).toMatchObject({
        isFolder: false,
        parentDocumentId: top.id,
      });
    });

    it("leaves folders out of every other list, search and the usage count", async () => {
      const shared = await folder(world.owner, "Zebra shared");
      const team = await folder(world.owner, "Zebra team", {
        projectId: world.alpha.id,
      });
      const mine = await folder(world.owner, "Zebra mine", { private: true });
      const ids = [shared.id, team.id, mine.id];
      for (const user of [world.owner, world.limited]) {
        expect(
          (
            await world.as(world.owner)(
              `${base()}/${shared.id}/share/${world.limited.id}`,
              json("PUT", { access: "view" }),
            )
          ).status,
        ).toBe(200);
        for (const query of [
          "",
          "filter=recent",
          "filter=mine",
          "filter=inbox",
          "filter=unfiled",
          "filter=shared",
          "filter=new",
          `projectId=${world.alpha.id}`,
        ]) {
          const rows = (await list(user, query)).map((row) => row.id);
          expect({
            query,
            leaked: rows.filter((id) => ids.includes(id)),
          }).toEqual({ query, leaked: [] });
        }
      }
      // The same lists do carry a page, so the filters above are not empty.
      const control = await page(world.owner, "Zebra page");
      await share(world.owner, control.id);
      expect(
        (await list(world.owner, "filter=inbox")).map((r) => r.id),
      ).toContain(control.id);

      for (const type of ["documents", "all"]) {
        const response = await world.as(world.owner)(
          `/search?q=Zebra&workspaceId=${world.ws}&type=${type}&limit=50`,
        );
        expect(response.status).toBe(200);
        const { results } = (await response.json()) as {
          results: { id: string }[];
        };
        const found = results.map((result) => result.id);
        expect(found).toContain(control.id);
        expect(found.filter((id) => ids.includes(id))).toEqual([]);
      }

      const usage = async () => {
        const response = await world.as(world.owner)(`${base()}/usage`);
        expect(response.status).toBe(200);
        const body = (await response.json()) as { weeks: { added: number }[] };
        return body.weeks[0]?.added;
      };
      // The world holds 12 documents and the page above is a 13th.
      expect(await usage()).toBe(13);
    });
  });

  describe("Inbox reminder", () => {
    it("sends none for a workspace folder and leaves its reminder date empty", async () => {
      const old = await folder(world.owner, "Old folder");
      await db
        .update(schema.documentTable)
        .set({ inboxSince: new Date(Date.now() - 10 * DAY_MS) })
        .where(eq(schema.documentTable.id, old.id));

      await checkInboxReminders(new Date(Date.now() + 4 * DAY_MS));

      const sent = (id: string) =>
        db
          .select({ userId: schema.notificationTable.userId })
          .from(schema.notificationTable)
          .where(
            and(
              eq(schema.notificationTable.type, "document_inbox_waiting"),
              eq(schema.notificationTable.resourceId, id),
            ),
          );
      expect(await sent(old.id)).toEqual([]);
      // A page that waits as long is reminded, so the job did run.
      expect(await sent(world.docs.teamBeta)).not.toEqual([]);
      const [row] = await db
        .select({ at: schema.documentTable.inboxRemindedAt })
        .from(schema.documentTable)
        .where(eq(schema.documentTable.id, old.id));
      expect(row?.at).toBeNull();
    });
  });

  describe("a folder is not a text", () => {
    it("answers 404 on comments, versions, files, topics and settle", async () => {
      const library = await folder(world.owner, "Library");
      const path = `${base()}/${library.id}`;
      const topic = await world.as(world.owner)(
        "/topic",
        json("POST", { workspaceId: world.ws, name: "Everyone" }),
      );
      const { id: topicId } = (await topic.json()) as { id: string };
      const routes: [string, string, ReturnType<typeof json> | undefined][] = [
        ["list comments", `${path}/comments`, undefined],
        [
          "post comment",
          `${path}/comments`,
          json("POST", { content: "<p>hi</p>" }),
        ],
        ["list versions", `${path}/versions`, undefined],
        [
          "upload",
          `${path}/upload`,
          json("PUT", { filename: "notes.pdf", size: 3 }),
        ],
        [
          "file on topic",
          `/topic/workspace/${world.ws}/${topicId}/document/${library.id}`,
          json("PUT"),
        ],
        ["settle", `${path}/settle`, json("POST", { choice: "discard" })],
      ];
      for (const [name, route, init] of routes) {
        const response = await world.as(world.owner)(route, init);
        expect({ name, status: response.status }).toEqual({
          name,
          status: 404,
        });
      }
      const [stored] = await db
        .select({ topicId: schema.documentTable.topicId })
        .from(schema.documentTable)
        .where(eq(schema.documentTable.id, library.id));
      expect(stored?.topicId).toBeNull();
    });

    it("renames, but takes neither text nor a kind", async () => {
      const library = await folder(world.owner, "Library");
      const renamed = await rename(world.owner, library.id, {
        title: "Handbook",
      });
      expect(renamed.status).toBe(200);
      expect(((await renamed.json()) as Detail).title).toBe("Handbook");
      expect(
        (await rename(world.owner, library.id, { content: "x" })).status,
      ).toBe(400);
      expect(
        (await rename(world.owner, library.id, { kind: "decision" })).status,
      ).toBe(400);
      const [stored] = await db
        .select({
          content: schema.documentTable.content,
          kind: schema.documentTable.kind,
          title: schema.documentTable.title,
        })
        .from(schema.documentTable)
        .where(eq(schema.documentTable.id, library.id));
      expect(stored).toEqual({
        content: "",
        kind: "unsorted",
        title: "Handbook",
      });
    });
  });

  describe("trash", () => {
    it("trashes a folder with its pages lifted, and restores it", async () => {
      const library = await folder(world.owner, "Library");
      const inner = await page(world.owner, "Inner", {
        parentDocumentId: library.id,
      });
      expect((await trash(world.owner, library.id)).status).toBe(409);

      expect((await trash(world.owner, library.id, "lift")).status).toBe(200);
      expect((await open(world.owner, library.id)).status).toBe(404);
      const after = await tree(world.owner);
      expect(after.some((row) => row.id === library.id)).toBe(false);
      expect(
        after.find((row) => row.id === inner.id)?.parentDocumentId,
      ).toBeNull();

      const restored = await world.as(world.owner)(
        `${base()}/${library.id}/restore`,
        json("POST"),
      );
      expect(restored.status).toBe(200);
      expect(
        (await tree(world.owner)).find((row) => row.id === library.id),
      ).toMatchObject({ isFolder: true });
      expect((await open(world.owner, library.id)).status).toBe(200);
    });
  });

  describe("trash list", () => {
    const trashed = async (user: Member) => await list(user, "filter=trash");
    const ids = (rows: Row[]) => rows.map((row) => row.id);
    const restore = (user: Member, id: string) =>
      world.as(user)(`${base()}/${id}/restore`, json("POST"));

    it("lists a trashed page and folder for the owner, and keeps them out of other lists", async () => {
      const doc = await page(world.owner, "Old page");
      await share(world.owner, doc.id);
      const shelf = await folder(world.owner, "Old folder");
      expect((await trash(world.owner, doc.id)).status).toBe(200);
      expect((await trash(world.owner, shelf.id)).status).toBe(200);

      const rows = await trashed(world.owner);
      expect(ids(rows)).toEqual(expect.arrayContaining([doc.id, shelf.id]));
      expect(rows.find((row) => row.id === shelf.id)?.isFolder).toBe(true);
      expect(rows.find((row) => row.id === doc.id)?.isFolder).toBe(false);

      expect(ids(await list(world.owner, "filter=recent"))).not.toContain(
        doc.id,
      );
      const root = await inside(world.owner, "root");
      expect(root).not.toContain(doc.id);
      expect(root).not.toContain(shelf.id);
    });

    it("keeps a trashed private page from everybody but the people who may open it", async () => {
      const mine = await page(world.limited, "Private to limited");
      expect((await trash(world.limited, mine.id)).status).toBe(200);

      expect(ids(await trashed(world.limited))).toContain(mine.id);
      expect(ids(await trashed(world.open))).not.toContain(mine.id);
    });

    it("keeps a trashed page of a private team from a member outside the team", async () => {
      const hidden = await page(world.owner, "Beta notes", {
        projectId: world.beta.id,
      });
      expect((await trash(world.owner, hidden.id)).status).toBe(200);

      expect(ids(await trashed(world.owner))).toContain(hidden.id);
      expect(ids(await trashed(world.open))).toContain(hidden.id);
      expect(ids(await trashed(world.limited))).not.toContain(hidden.id);
    });

    it("keeps a trashed page from a member who could only view it", async () => {
      const doc = await page(world.owner, "Read only");
      await share(world.owner, doc.id);
      expect(
        (await rename(world.owner, doc.id, { generalAccess: "view" })).status,
      ).toBe(200);
      expect((await trash(world.owner, doc.id)).status).toBe(200);

      expect(ids(await trashed(world.owner))).toContain(doc.id);
      expect(ids(await trashed(world.open))).not.toContain(doc.id);
    });

    it("drops a restored row from the trash and puts it back at the top", async () => {
      const doc = await page(world.owner, "Back again");
      await share(world.owner, doc.id);
      expect((await trash(world.owner, doc.id)).status).toBe(200);
      expect(ids(await trashed(world.owner))).toContain(doc.id);
      expect(await inside(world.owner, "root")).not.toContain(doc.id);

      expect((await restore(world.owner, doc.id)).status).toBe(200);
      expect(ids(await trashed(world.owner))).not.toContain(doc.id);
      expect(await inside(world.owner, "root")).toContain(doc.id);
    });
  });

  describe("Inbox and a page in a folder", () => {
    const sent = (id: string) =>
      db
        .select({ userId: schema.notificationTable.userId })
        .from(schema.notificationTable)
        .where(
          and(
            eq(schema.notificationTable.type, "document_inbox_waiting"),
            eq(schema.notificationTable.resourceId, id),
          ),
        );
    const waitedLong = (id: string) =>
      db
        .update(schema.documentTable)
        .set({ inboxSince: new Date(Date.now() - 10 * DAY_MS) })
        .where(eq(schema.documentTable.id, id));
    const inbox = async () =>
      (await list(world.owner, "filter=inbox")).map((row) => row.id);

    it("leaves the Inbox when put in a folder and comes back when taken out", async () => {
      const box = await folder(world.owner, "Sorted");
      const doc = await page(world.owner, "Loose page");
      await share(world.owner, doc.id);
      expect(await inbox()).toContain(doc.id);

      expect((await put(world.owner, doc.id, box.id)).status).toBe(200);
      expect(await inbox()).not.toContain(doc.id);

      expect((await put(world.owner, doc.id, null)).status).toBe(200);
      expect(await inbox()).toContain(doc.id);
    });

    it("sends no Inbox reminder for a page in a folder", async () => {
      const box = await folder(world.owner, "Sorted");
      const doc = await page(world.owner, "Filed by folder", {
        parentDocumentId: box.id,
      });
      await share(world.owner, doc.id);
      await waitedLong(doc.id);

      await checkInboxReminders(new Date(Date.now() + 4 * DAY_MS));

      expect(await sent(doc.id)).toEqual([]);
      // A page that waits as long outside a folder is reminded.
      expect(await sent(world.docs.teamBeta)).not.toEqual([]);
    });

    it("sends no Inbox reminder on the day a page comes out of a folder", async () => {
      const box = await folder(world.owner, "Sorted");
      const doc = await page(world.owner, "Out again", {
        parentDocumentId: box.id,
      });
      await share(world.owner, doc.id);
      await waitedLong(doc.id);
      expect((await put(world.owner, doc.id, null)).status).toBe(200);

      await checkInboxReminders(new Date(Date.now() + DAY_MS));
      expect(await sent(doc.id)).toEqual([]);

      await checkInboxReminders(new Date(Date.now() + 4 * DAY_MS));
      expect(await sent(doc.id)).not.toEqual([]);
    });

    it("keeps a page under another page in the Inbox", async () => {
      const parent = await page(world.owner, "Parent page");
      await share(world.owner, parent.id);
      const child = await page(world.owner, "Child page", {
        parentDocumentId: parent.id,
      });
      await share(world.owner, child.id);

      expect(await inbox()).toContain(child.id);
    });

    it("brings a page back to the Inbox when its folder is trashed without it", async () => {
      const box = await folder(world.owner, "Short lived");
      const doc = await page(world.owner, "Outlives the folder", {
        parentDocumentId: box.id,
      });
      await share(world.owner, doc.id);
      expect(await inbox()).not.toContain(doc.id);

      expect((await trash(world.owner, box.id, "lift")).status).toBe(200);
      expect(await inbox()).toContain(doc.id);
    });
  });

  describe("a page that holds a file", () => {
    type FileRow = Row & {
      file: { id: string; filename: string; size: number; url: string } | null;
    };
    const attach = async (documentId: string, filename: string) => {
      const [asset] = await db
        .insert(schema.assetTable)
        .values({
          workspaceId: world.ws,
          documentId,
          objectKey: `test/${documentId}/${filename}`,
          filename,
          mimeType: "application/pdf",
          size: 2048,
          kind: "file",
        })
        .returning({ id: schema.assetTable.id });
      if (!asset) throw new Error("asset not stored");
      return asset.id;
    };
    const rowOf = async (parent: string, id: string) =>
      (
        (await list(world.owner, `parentDocumentId=${parent}`)) as FileRow[]
      ).find((row) => row.id === id);

    it("names the file when the page's text is only its link", async () => {
      const box = await folder(world.owner, "Contracts");
      const doc = await page(world.owner, "lease.pdf", {
        parentDocumentId: box.id,
      });
      const assetId = await attach(doc.id, "lease.pdf");
      const saved = await rename(world.owner, doc.id, {
        content: `[lease.pdf](http://localhost:1337/api/asset/${assetId})`,
      });
      expect(saved.status, await saved.clone().text()).toBe(200);

      const row = await rowOf(box.id, doc.id);
      expect(row?.file).toMatchObject({
        id: assetId,
        filename: "lease.pdf",
        size: 2048,
      });
      expect(row?.file?.url.endsWith(`/asset/${assetId}`)).toBe(true);
    });

    it("names no file for a page that says more than the link", async () => {
      const box = await folder(world.owner, "Notes");
      const doc = await page(world.owner, "Lease notes", {
        parentDocumentId: box.id,
      });
      const assetId = await attach(doc.id, "lease.pdf");
      const saved = await rename(world.owner, doc.id, {
        content: `See the lease.\n\n[lease.pdf](http://localhost:1337/api/asset/${assetId})`,
      });
      expect(saved.status).toBe(200);

      expect((await rowOf(box.id, doc.id))?.file).toBeNull();
      expect((await rowOf("root", box.id))?.file).toBeNull();
    });

    it("names no file for one line with a second link", async () => {
      const box = await folder(world.owner, "Links");
      const doc = await page(world.owner, "Two links", {
        parentDocumentId: box.id,
      });
      const assetId = await attach(doc.id, "lease.pdf");
      const saved = await rename(world.owner, doc.id, {
        content: `[site](https://example.com) and [lease.pdf](http://localhost:1337/api/asset/${assetId})`,
      });
      expect(saved.status).toBe(200);

      expect((await rowOf(box.id, doc.id))?.file).toBeNull();
    });

    it("still names the file when the editor leaves a blank line after it", async () => {
      const box = await folder(world.owner, "Saved twice");
      const doc = await page(world.owner, "lease.pdf", {
        parentDocumentId: box.id,
      });
      const assetId = await attach(doc.id, "lease.pdf");
      const saved = await rename(world.owner, doc.id, {
        content: `[lease.pdf](http://localhost:1337/api/asset/${assetId})\n\n`,
      });
      expect(saved.status).toBe(200);

      expect((await rowOf(box.id, doc.id))?.file?.id).toBe(assetId);
    });
  });

  describe("access", () => {
    it("changes nobody's access when a page is put in a folder", async () => {
      const library = await folder(world.owner, "Library");
      const secret = await page(world.owner, "Secret notes");
      expect((await put(world.owner, secret.id, library.id)).status).toBe(200);

      expect((await open(world.limited, secret.id)).status).toBe(404);
      expect((await open(world.open, secret.id)).status).toBe(404);
      expect(await inside(world.owner, library.id)).toEqual([secret.id]);
      for (const user of [world.limited, world.open]) {
        expect(await inside(user, library.id)).toEqual([]);
        const text = await treeText(user);
        expect(text).not.toContain(secret.id);
        expect(text).not.toContain("Secret notes");
      }
    });

    it.each(["a private folder", "a folder in a team the reader is not in"])(
      "shows a page the reader can open at the top when it sits in %s",
      async (name) => {
        const hidden = await folder(
          world.owner,
          "Hidden plans",
          name === "a private folder"
            ? { private: true }
            : { projectId: world.beta.id },
        );
        const inner = await page(world.owner, "Visible page");
        await share(world.owner, inner.id);
        expect((await put(world.owner, inner.id, hidden.id)).status).toBe(200);

        const rootResponse = await world.as(world.limited)(
          `${base()}?parentDocumentId=root`,
        );
        const rootText = await rootResponse.text();
        const rootRows = JSON.parse(rootText) as Row[];
        expect(rootRows.map((row) => row.id)).toContain(inner.id);
        const rows = await tree(world.limited);
        expect(
          rows.find((row) => row.id === inner.id)?.parentDocumentId,
        ).toBeNull();

        const detail = await open(world.limited, inner.id);
        expect(detail.status).toBe(200);
        const texts = [
          rootText,
          await treeText(world.limited),
          await detail.text(),
        ];
        for (const text of texts) {
          expect(text).not.toContain(hidden.id);
          expect(text).not.toContain("Hidden plans");
        }
        expect(await inside(world.limited, hidden.id)).toEqual([]);
        // The owner still sees the page inside the folder.
        expect(await inside(world.owner, hidden.id)).toEqual([inner.id]);
        expect(await inside(world.owner, "root")).not.toContain(inner.id);
      },
    );

    it("hides a team folder from a member outside the team", async () => {
      const hidden = await folder(world.owner, "Beta folder", {
        projectId: world.beta.id,
      });
      const mine = await page(world.limited, "Mine");
      await share(world.limited, mine.id);
      const unknown = await open(world.limited, "no-such-folder");
      expect(unknown.status).toBe(404);

      const attempts = [
        open(world.limited, hidden.id),
        rename(world.limited, hidden.id, { title: "Taken" }),
        put(world.limited, hidden.id, null),
        put(world.limited, mine.id, hidden.id),
        trash(world.limited, hidden.id),
      ];
      for (const response of await Promise.all(attempts)) {
        expect(response.status).toBe(404);
        expect(await response.json()).toEqual(await unknown.clone().json());
      }
      expect(await inside(world.limited, "root")).not.toContain(hidden.id);
      expect(await treeText(world.limited)).not.toContain(hidden.id);
      expect(await inside(world.open, "root")).toContain(hidden.id);

      const [stored] = await db
        .select({
          title: schema.documentTable.title,
          deletedAt: schema.documentTable.deletedAt,
        })
        .from(schema.documentTable)
        .where(eq(schema.documentTable.id, hidden.id));
      expect(stored).toEqual({ title: "Beta folder", deletedAt: null });
    });

    it("lets a member with view access only look", async () => {
      const library = await folder(world.owner, "Library");
      const patched = await rename(world.owner, library.id, {
        generalAccess: "view",
      });
      expect(patched.status).toBe(200);
      const mine = await page(world.limited, "Mine");

      expect((await open(world.limited, library.id)).status).toBe(200);
      expect(
        (await rename(world.limited, library.id, { title: "Taken" })).status,
      ).toBe(403);
      expect((await put(world.limited, mine.id, library.id)).status).toBe(403);
      const created = await create(world.limited, {
        title: "Child",
        parentDocumentId: library.id,
      });
      expect(created.status).toBe(403);
      expect((await trash(world.limited, library.id)).status).toBe(403);

      const [stored] = await db
        .select({
          title: schema.documentTable.title,
          deletedAt: schema.documentTable.deletedAt,
        })
        .from(schema.documentTable)
        .where(eq(schema.documentTable.id, library.id));
      expect(stored).toEqual({ title: "Library", deletedAt: null });
      expect(await inside(world.owner, library.id)).toEqual([]);
    });

    it("refuses to move a folder under itself or a folder below it", async () => {
      const top = await folder(world.owner, "Top");
      const middle = await folder(world.owner, "Middle", {
        parentDocumentId: top.id,
      });
      const bottom = await folder(world.owner, "Bottom", {
        parentDocumentId: middle.id,
      });
      expect((await put(world.owner, top.id, top.id)).status).toBe(409);
      expect((await put(world.owner, top.id, middle.id)).status).toBe(409);
      expect((await put(world.owner, top.id, bottom.id)).status).toBe(409);
      expect(
        (await tree(world.owner)).find((row) => row.id === top.id)
          ?.parentDocumentId,
      ).toBeNull();
      expect((await put(world.owner, bottom.id, top.id)).status).toBe(200);
    });
  });
});
