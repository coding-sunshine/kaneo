import { describe, expect, it, vi } from "vite-plus/test";
import { registerResourceTemplates } from "./resources.js";

function setup(respond: (path: string) => unknown) {
  let reg: any;
  const server = {
    registerResource: (name: string, tpl: any, meta: any, cb: any) => {
      reg = { name, tpl, meta, cb };
    },
  };
  const json = vi.fn(async (path: string) => respond(path));
  registerResourceTemplates(server as never, {
    client: { json } as never,
    webBaseUrl: "https://w.test",
  });
  return { reg, json };
}

const task = { id: "t1", title: "Fix it", status: "todo", description: "d" };

describe("task resource template", () => {
  it("registers kaneo://task/{ticket} as markdown", () => {
    const { reg } = setup(() => ({}));
    expect(reg.tpl.uriTemplate).toBe("kaneo://task/{ticket}");
    expect(reg.meta.mimeType).toBe("text/markdown");
    expect(typeof reg.tpl.list).toBe("function");
  });

  it("reads a ticket as markdown with comments", async () => {
    const { reg, json } = setup((p) => {
      if (p.startsWith("/api/task/by-ticket-id/KAN-12")) return task;
      if (p === "/api/task/t1") return task;
      if (p === "/api/comment/t1")
        return [
          { id: "c", content: "hello", createdAt: "x", user: { name: "A" } },
        ];
      return [];
    });
    const out = await reg.cb(new URL("kaneo://task/KAN-12"), {
      ticket: "KAN-12",
    });
    expect(out.contents[0].uri).toBe("kaneo://task/KAN-12");
    expect(out.contents[0].mimeType).toBe("text/markdown");
    expect(out.contents[0].text).toContain("# Fix it");
    expect(out.contents[0].text).toContain("hello");
    expect(json.mock.calls[0]![0]).toBe("/api/task/by-ticket-id/KAN-12");
  });

  it("shows an API error as an error resource", async () => {
    const { reg } = setup(() => {
      throw new Error("Ticket ID matches multiple accessible tasks");
    });
    const out = await reg.cb(new URL("kaneo://task/KAN-1"), {
      ticket: "KAN-1",
    });
    expect(out.contents[0].mimeType).toBe("text/plain");
    expect(out.contents[0].text).toContain("multiple accessible tasks");
  });

  it("rejects an over-long or malformed ticket without calling the API", async () => {
    const { reg, json } = setup(() => task);
    for (const t of ["a".repeat(129), "../x", "nonum"]) {
      const out = await reg.cb(new URL("kaneo://task/x"), { ticket: t });
      expect(out.contents[0].text).toMatch(/ticket/i);
    }
    expect(json).not.toHaveBeenCalled();
  });

  it("lists the first workspace's assigned tasks, max 50", async () => {
    const tasks = Array.from({ length: 60 }, (_, i) => ({
      id: `t${i}`,
      number: i + 1,
      projectSlug: "kan",
      title: `T${i}`,
    }));
    const { reg, json } = setup((p) => {
      if (p === "/api/auth/organization/list")
        return [{ id: "w1" }, { id: "w2" }];
      if (p.startsWith("/api/task/assigned")) return { tasks, total: 60 };
      return [];
    });
    const out = await reg.tpl.list();
    expect(out.resources).toHaveLength(50);
    expect(out.resources[0]).toMatchObject({
      uri: "kaneo://task/KAN-1",
      name: "KAN-1 T0",
      mimeType: "text/markdown",
    });
    const assigned = json.mock.calls
      .map((c) => c[0] as string)
      .find((p) => p.startsWith("/api/task/assigned"))!;
    expect(assigned).toContain("workspaceId=w1");
  });

  it("lists nothing when the API fails", async () => {
    const { reg } = setup(() => {
      throw new Error("down");
    });
    expect((await reg.tpl.list()).resources).toEqual([]);
  });
});
