import { describe, expect, it, vi } from "vite-plus/test";
import { registerTools } from "./register.js";

type Handler = (args: Record<string, unknown>) => Promise<{
  content: Array<{ text: string }>;
  isError?: boolean;
}>;

function setup(data: unknown) {
  const tools = new Map<string, { config: any; handler: Handler }>();
  const server = {
    registerTool: (name: string, config: any, handler: Handler) =>
      tools.set(name, { config, handler }),
  };
  const json = vi.fn(async (_path: string) => data);
  registerTools(server as never, { client: { json } as never });
  return { tools, json };
}

const body = (r: { content: Array<{ text: string }> }) =>
  JSON.parse(r.content[0].text);

describe("list_notifications", () => {
  const rows = Array.from({ length: 6 }, (_, i) => ({
    id: `n${i}`,
    isRead: i % 2 === 0,
  }));

  it("passes workspaceId to the API", async () => {
    const { tools, json } = setup(rows);
    await tools.get("list_notifications")!.handler({ workspaceId: "w 1" });
    expect(json).toHaveBeenCalledWith("/api/notification?workspaceId=w+1");
  });

  it("returns everything when no option is given", async () => {
    const { tools, json } = setup(rows);
    const r = await tools.get("list_notifications")!.handler({});
    expect(json).toHaveBeenCalledWith("/api/notification");
    expect(body(r)).toHaveLength(6);
  });

  it("filters unread and applies the limit", async () => {
    const { tools } = setup(rows);
    const all = body(
      await tools.get("list_notifications")!.handler({ unreadOnly: true }),
    );
    expect(all.map((n: any) => n.id)).toEqual(["n1", "n3", "n5"]);
    const two = body(
      await tools
        .get("list_notifications")!
        .handler({ unreadOnly: true, limit: 2 }),
    );
    expect(two).toHaveLength(2);
  });

  it("bounds limit to 1..50", () => {
    const { tools } = setup([]);
    const schema = tools.get("list_notifications")!.config.inputSchema;
    expect(schema.safeParse({ limit: 0 }).success).toBe(false);
    expect(schema.safeParse({ limit: 51 }).success).toBe(false);
    expect(schema.safeParse({ limit: 50 }).success).toBe(true);
  });
});

describe("list_task_comments", () => {
  const comments = Array.from({ length: 120 }, (_, i) => ({ id: `c${i}` }));

  it("keeps the plain array without limit or cursor", async () => {
    const { tools } = setup(comments);
    const r = await tools.get("list_task_comments")!.handler({ taskId: "t1" });
    expect(Array.isArray(body(r))).toBe(true);
    expect(body(r)).toHaveLength(120);
  });

  it("pages with limit and cursor", async () => {
    const { tools } = setup(comments);
    const h = tools.get("list_task_comments")!.handler;
    const first = body(await h({ taskId: "t1", limit: 50 }));
    expect(first.items).toHaveLength(50);
    expect(first.total).toBe(120);
    expect(first.nextCursor).toBe("50");
    const last = body(await h({ taskId: "t1", limit: 50, cursor: "100" }));
    expect(last.items.map((c: any) => c.id)).toEqual(
      comments.slice(100).map((c) => c.id),
    );
    expect(last.nextCursor).toBeNull();
  });

  it("defaults the limit to 50 when only a cursor is given", async () => {
    const { tools } = setup(comments);
    const r = body(
      await tools
        .get("list_task_comments")!
        .handler({ taskId: "t1", cursor: "10" }),
    );
    expect(r.items).toHaveLength(50);
    expect(r.nextCursor).toBe("60");
  });

  it("rejects a bad cursor and bounds limit", () => {
    const { tools } = setup([]);
    const schema = tools.get("list_task_comments")!.config.inputSchema;
    expect(schema.safeParse({ taskId: "t", limit: 101 }).success).toBe(false);
    expect(schema.safeParse({ taskId: "t", cursor: "abc" }).success).toBe(
      false,
    );
  });
});
