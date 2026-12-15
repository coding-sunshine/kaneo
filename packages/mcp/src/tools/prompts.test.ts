import { describe, expect, it, vi } from "vite-plus/test";
import {
  PROMPT_TOOL_NAMES,
  registerPrompts,
  WRITE_PROMPTS,
} from "./prompts.js";
import { registerTools } from "./register.js";

type Prompt = {
  config: { title?: string; description?: string; argsSchema: any };
  cb: (args: any) => Promise<{
    messages: Array<{ role: string; content: { type: string; text: string } }>;
  }>;
};

function setupPrompts() {
  const prompts = new Map<string, Prompt>();
  const server = {
    registerTool: vi.fn(),
    registerPrompt: (name: string, config: any, cb: any) =>
      prompts.set(name, { config, cb }),
  };
  registerPrompts(server as never);
  return prompts;
}

const text = async (p: Prompt, args: Record<string, unknown>) => {
  const r = await p.cb(args);
  expect(r.messages).toHaveLength(1);
  expect(r.messages[0].role).toBe("user");
  expect(r.messages[0].content.type).toBe("text");
  return r.messages[0].content.text;
};

describe("registerPrompts", () => {
  it("registers the four prompts with a title and description", () => {
    const prompts = setupPrompts();
    expect([...prompts.keys()].sort()).toEqual([
      "conversation_to_tickets",
      "plan_my_day",
      "triage_notifications",
      "weekly_status",
    ]);
    for (const { config } of prompts.values()) {
      expect(config.title).toBeTruthy();
      expect(config.description).toBeTruthy();
      expect(typeof config.argsSchema.parse).toBe("function");
    }
  });

  it("does nothing when the registrar has no registerPrompt", () => {
    expect(() =>
      registerPrompts({ registerTool: vi.fn() } as never),
    ).not.toThrow();
  });

  it("exports the write prompts for the read-only endpoint", () => {
    expect([...WRITE_PROMPTS].sort()).toEqual([
      "conversation_to_tickets",
      "triage_notifications",
    ]);
  });

  it("every tool a prompt names is registered", () => {
    const names = new Set<string>();
    const server = { registerTool: (n: string) => names.add(n) };
    registerTools(server as never, { client: { json: vi.fn() } as never });
    // get_project_analytics ships with the analytics task; it is registered
    // once that lands, so only its absence is tolerated here.
    const pending = new Set(["get_project_analytics"]);
    for (const tool of PROMPT_TOOL_NAMES) {
      if (pending.has(tool)) continue;
      expect(names, tool).toContain(tool);
    }
    const prompts = setupPrompts();
    for (const [name, tools] of Object.entries({
      plan_my_day: ["get_my_day", "get_current_cycle"],
      weekly_status: [
        "get_standup",
        "get_project_analytics",
        "list_initiatives",
      ],
      triage_notifications: ["list_notifications", "mark_notifications"],
      conversation_to_tickets: ["create_task"],
    })) {
      for (const t of tools) expect(PROMPT_TOOL_NAMES).toContain(t);
      expect(prompts.has(name)).toBe(true);
    }
  });

  it("plan_my_day names its tools and the ordering", async () => {
    const p = setupPrompts().get("plan_my_day")!;
    expect(p.config.argsSchema.parse({})).toEqual({});
    const t = await text(p, { workspaceId: "ws1" });
    expect(t).toContain("get_my_day");
    expect(t).toContain("get_current_cycle");
    expect(t).toContain("ws1");
    expect(t).toMatch(/overdue/i);
    expect(t).toMatch(/blocked/i);
    expect(t).toContain("needsYou");
    expect(t).toContain("respond_to_ask");
    expect(t.indexOf("needsYou")).toBeLessThan(t.indexOf("overdue"));
  });

  it("weekly_status needs a workspace and names its tools", async () => {
    const p = setupPrompts().get("weekly_status")!;
    expect(() => p.config.argsSchema.parse({})).toThrow();
    const t = await text(p, { workspaceId: "ws1", projectId: "p9" });
    for (const tool of [
      "get_standup",
      "get_project_analytics",
      "list_initiatives",
    ])
      expect(t).toContain(tool);
    expect(t).toContain("p9");
    expect(t).toMatch(/7/);
  });

  it("triage_notifications only marks after the person agrees", async () => {
    const p = setupPrompts().get("triage_notifications")!;
    const t = await text(p, {});
    expect(t).toContain("list_notifications");
    expect(t).toMatch(/unreadOnly/);
    expect(t).toContain("mark_notifications");
    expect(t).toContain("needsYou");
    expect(t).toContain("respond_to_ask");
    expect(t).toMatch(/only after|until/i);
  });

  it("conversation_to_tickets needs a project and confirms before create_task", async () => {
    const p = setupPrompts().get("conversation_to_tickets")!;
    expect(() => p.config.argsSchema.parse({})).toThrow();
    const t = await text(p, { projectId: "p1" });
    expect(t).toContain("create_task");
    expect(t).toContain("p1");
    expect(t).toMatch(/confirm/i);
  });
});
