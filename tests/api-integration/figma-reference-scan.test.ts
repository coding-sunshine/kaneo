import { sql } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import db, { schema } from "../../apps/api/src/database";
import { createApp } from "../../apps/api/src/index";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import {
  createProjectFixture,
  createWorkspaceMember,
} from "./helpers/fixtures";

const figma = vi.hoisted(() => ({ fetchFigmaFile: vi.fn() }));
vi.mock("../../apps/api/src/figma/figma-api", () => figma);

const { app } = createApp();
const KEY = "AbCdEf0123456789xyzQrs";
const URL_ = `https://www.figma.com/design/${KEY}/Checkout?node-id=12-34`;
const COMMENTS = 50_000;

beforeEach(async () => {
  await resetTestDatabase();
  figma.fetchFigmaFile.mockResolvedValue({
    status: "ok",
    file: {
      fileName: "F",
      frameName: "Fr",
      thumbnailUrl: "https://x.test/a.png",
    },
  });
  process.env.FIGMA_ACCESS_TOKEN = "figd_fake";
});

async function timedPreview(workspaceId: string) {
  const query = new URLSearchParams({ workspaceId, url: URL_ });
  const start = performance.now();
  const res = await app.request(`/api/figma/preview?${query}`);
  return { status: res.status, ms: performance.now() - start };
}

describe("figma reference check on a large workspace", () => {
  it(`answers a preview under 200 ms with ${COMMENTS} comments`, async () => {
    const { user, workspace } = await createWorkspaceMember();
    const { project } = await createProjectFixture({
      workspaceId: workspace.id,
    });
    const [task] = await db
      .insert(schema.taskTable)
      .values({
        projectId: project.id,
        title: "T",
        description: "none",
        number: 1,
      })
      .returning();
    if (!task) throw new Error("task not seeded");

    // Bulk insert by SQL; only the last comment carries the link, so the scan
    // has to read the whole table before it finds it.
    await db.execute(sql`
      INSERT INTO activity (id, task_id, type, content)
      SELECT 'c' || g, ${task.id}, 'comment',
        CASE WHEN g = ${COMMENTS} THEN ${`see ${URL_}`}
             ELSE 'Filler comment number ' || g || ' about the checkout flow and release notes' END
      FROM generate_series(1, ${COMMENTS}) AS g`);
    await db.execute(sql`ANALYZE activity`);
    mockAuthenticatedSession(user);

    const first = await timedPreview(workspace.id);
    console.log(
      `figma reference check, ${COMMENTS} comments: ${first.ms.toFixed(0)} ms`,
    );

    expect(first.status).toBe(200);
    expect(first.ms).toBeLessThan(200);
  });
});
