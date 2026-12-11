import { describe, expect, it, vi } from "vite-plus/test";
import { registerWidgetTools } from "./widget.js";

function setup(apps: boolean | undefined, respond: (p: string) => unknown) {
  const tools: any[] = [];
  const resources: any[] = [];
  const server = {
    registerTool: (name: string, config: any, cb: any) =>
      tools.push({ name, config, cb }),
    registerResource: (name: string, uri: any, meta: any, cb: any) =>
      resources.push({ name, uri, meta, cb }),
  };
  const json = vi.fn(async (p: string) => respond(p));
  registerWidgetTools(server as never, {
    client: { json } as never,
    webBaseUrl: "https://w.test",
    apps,
  });
  return { tools, resources, json };
}

const task = {
  id: "t1",
  number: 7,
  title: "Fix <b>it</b>",
  status: "in-progress",
  priority: "high",
  assigneeName: "Ada",
  dueDate: "2026-12-20",
  projectId: "p1",
  workspaceId: "w1",
};
const api = (p: string) => (p === "/api/project/p1" ? { slug: "kan" } : task);

describe("task card widget", () => {
  it("registers nothing when the flag is off", () => {
    for (const flag of [false, undefined]) {
      const { tools, resources } = setup(flag, api);
      expect(tools).toHaveLength(0);
      expect(resources).toHaveLength(0);
    }
  });

  it("registers show_task with the vendor _meta keys when on", () => {
    const { tools } = setup(true, api);
    expect(tools.map((t) => t.name)).toEqual(["show_task"]);
    expect(tools[0].config._meta).toEqual({
      ui: { resourceUri: "ui://kaneo/task-card.html" },
      "openai/outputTemplate": "ui://kaneo/task-card.html",
    });
    expect(tools[0].config.annotations).toEqual({
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    });
  });

  it("serves a small self-contained html resource with the mcp-app mime type", async () => {
    const { resources } = setup(true, api);
    expect(resources[0].meta.mimeType).toBe("text/html;profile=mcp-app");
    const out = await resources[0].cb(new URL("ui://kaneo/task-card.html"), {});
    const c = out.contents[0];
    expect(c.uri).toBe("ui://kaneo/task-card.html");
    expect(c.mimeType).toBe("text/html;profile=mcp-app");
    expect(Buffer.byteLength(c.text)).toBeLessThan(20 * 1024);
    expect(c.text).not.toMatch(/<script[^>]*\ssrc\s*=/i);
    expect(c.text).not.toMatch(/https?:\/\//i);
    expect(c.text).not.toMatch(/\son[a-z]+\s*=/i);
    expect(c.text).not.toMatch(/innerHTML/);
    expect(c.text).toContain("ui/notifications/tool-result");
    expect(c.text).toContain("openai");
  });

  it("returns structured content, widget meta and text for show_task", async () => {
    const { tools, json } = setup(true, api);
    const out = await tools[0].cb({ taskId: "t1" });
    expect(out.isError).toBe(false);
    expect(out.structuredContent).toEqual({
      id: "t1",
      key: "KAN-7",
      title: "Fix <b>it</b>",
      status: "in-progress",
      priority: "high",
      assigneeName: "Ada",
      dueDate: "2026-12-20",
      url: "https://w.test/dashboard/workspace/w1/project/p1/task/t1",
    });
    expect(out.content[0].text).toContain("KAN-7");
    expect(out.content[0].text).toContain("Fix <b>it</b>");
    expect(json.mock.calls[0]![0]).toBe("/api/task/t1");
  });

  it("still works when the project lookup fails", async () => {
    const { tools } = setup(true, (p) => {
      if (p.startsWith("/api/project")) throw new Error("nope");
      return task;
    });
    const out = await tools[0].cb({ taskId: "t1" });
    expect(out.structuredContent.key).toBeNull();
    expect(out.structuredContent.title).toBe("Fix <b>it</b>");
  });

  it("returns an error result and rejects an over-long id", async () => {
    const { tools } = setup(true, () => {
      throw new Error("Task not found");
    });
    const bad = await tools[0].cb({ taskId: "t1" });
    expect(bad.isError).toBe(true);
    const long = await tools[0].cb({ taskId: "x".repeat(300) });
    expect(long.isError).toBe(true);
  });
});
