import { strFromU8, unzipSync } from "fflate";
import { beforeEach, describe, expect, it } from "vite-plus/test";
import db, { schema } from "../../apps/api/src/database";
import { createApp } from "../../apps/api/src/index";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import { createWorkspaceMember } from "./helpers/fixtures";

describe("workspace export of Library folders", () => {
  beforeEach(resetTestDatabase);

  it("keeps a folder as a folder and each page under it, and writes no text file for the folder", async () => {
    const { workspace, user } = await createWorkspaceMember({
      role: "owner",
      userName: "Owner One",
      workspaceName: "Export Space",
    });
    const base = {
      workspaceId: workspace.id,
      scope: "workspace" as const,
      creatorId: user.id,
    };
    const [folder] = await db
      .insert(schema.documentTable)
      .values({ ...base, title: "Specs", isFolder: true })
      .returning();
    const [page] = await db
      .insert(schema.documentTable)
      .values({
        ...base,
        title: "Billing spec",
        content: "Invoices go out monthly.",
        parentDocumentId: folder!.id,
      })
      .returning();

    mockAuthenticatedSession(user);
    const response = await createApp().app.request(
      `/api/workspace-export/${workspace.id}`,
    );
    expect(response.status).toBe(200);
    const entries = unzipSync(new Uint8Array(await response.arrayBuffer()));
    const documents: {
      id: string;
      isFolder: boolean;
      parentDocumentId: string | null;
    }[] = JSON.parse(strFromU8(entries["documents.json"]!));

    expect(documents.find((row) => row.id === folder!.id)).toMatchObject({
      isFolder: true,
      parentDocumentId: null,
    });
    expect(documents.find((row) => row.id === page!.id)).toMatchObject({
      isFolder: false,
      parentDocumentId: folder!.id,
    });
    const files = Object.keys(entries).filter((name) =>
      name.startsWith("documents/"),
    );
    expect(files).toEqual([`documents/billing-spec-${page!.id}.md`]);
  });
});
