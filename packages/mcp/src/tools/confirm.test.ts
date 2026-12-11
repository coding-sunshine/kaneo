import { describe, expect, it, vi } from "vite-plus/test";
import { z } from "zod";
import { CONFIRM_TOOLS, resolveProject, withConfirm } from "./confirm.js";
import type { ToolCallContext, ToolResult } from "./registrar.js";

function setup(name: string, inputSchema: z.ZodObject = z.object({})) {
  const run = vi.fn(async (): Promise<ToolResult> => ({ content: [] }));
  const register = vi.fn(
    (_n: string, _c: unknown, cb: (a: never, c?: ToolCallContext) => unknown) =>
      cb,
  );
  const wrapped = withConfirm(register as never);
  const cb = wrapped(
    name,
    { description: "d", inputSchema },
    run as never,
  ) as unknown as (a: unknown, c?: ToolCallContext) => Promise<any>;
  return { cb, run };
}

const accepted = { action: "accept", content: { confirm: true } };

describe("withConfirm", () => {
  it("covers exactly the true deletes", () => {
    expect([...CONFIRM_TOOLS].sort()).toEqual([
      "delete_document",
      "delete_label",
      "delete_task",
      "delete_task_attachment",
      "delete_task_comment",
    ]);
  });

  it("leaves other tools alone", async () => {
    const { cb, run } = setup("update_task");
    await cb({}, { canAskInline: true });
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("runs when inputResponses carry the confirmation", async () => {
    const { cb, run } = setup("delete_task");
    await cb(
      { taskId: "t1" },
      { canAskInline: true, inputResponses: { confirm: accepted } },
    );
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("asks inline with an input_required result", async () => {
    const { cb, run } = setup("delete_task");
    const r = await cb({ taskId: "t1" }, { canAskInline: true });
    expect(run).not.toHaveBeenCalled();
    expect(r.resultType).toBe("input_required");
    const req = r.inputRequests.confirm;
    expect(req.method).toBe("elicitation/create");
    expect(req.params.mode).toBe("form");
    expect(req.params.message).toContain("t1");
    expect(req.params.requestedSchema.properties.confirm.type).toBe("boolean");
  });

  it("does not run on a declined inputResponse", async () => {
    const { cb, run } = setup("delete_task");
    const r = await cb(
      { taskId: "t1" },
      {
        canAskInline: true,
        inputResponses: { confirm: { action: "decline" } },
      },
    );
    expect(run).not.toHaveBeenCalled();
    expect(r.content[0].text).toMatch(/not deleted/i);
  });

  it("elicits on stdio and runs only on accept with confirm true", async () => {
    const yes = setup("delete_label");
    const elicitYes = vi.fn(async () => accepted as never);
    await yes.cb({ id: "l1" }, { canAskInline: true, elicit: elicitYes });
    expect(elicitYes).toHaveBeenCalledTimes(1);
    expect(yes.run).toHaveBeenCalledTimes(1);

    for (const out of [
      { action: "decline" },
      { action: "cancel" },
      { action: "accept", content: { confirm: false } },
    ]) {
      const no = setup("delete_label");
      const r = await no.cb(
        { id: "l1" },
        { canAskInline: true, elicit: vi.fn(async () => out as never) },
      );
      expect(no.run).not.toHaveBeenCalled();
      expect(r.content[0].text).toMatch(/not deleted/i);
    }
  });

  it("runs as today when the client cannot ask", async () => {
    const { cb, run } = setup("delete_document");
    await cb({}, { canAskInline: false });
    await cb({});
    expect(run).toHaveBeenCalledTimes(2);
  });
});

describe("resolveProject", () => {
  const projects = [
    { id: "p1", name: "One" },
    { id: "p2", name: "Two" },
  ];
  const client = () => ({
    json: vi.fn(async (path: string) =>
      path.startsWith("/api/auth/organization/list")
        ? [{ id: "w1", name: "W" }]
        : projects,
    ),
  });

  it("returns the given projectId without any call", async () => {
    const c = client();
    expect(await resolveProject(c as never, "pX", undefined)).toEqual({
      projectId: "pX",
    });
    expect(c.json).not.toHaveBeenCalled();
  });

  it("errors when it cannot ask", async () => {
    const c = client();
    const r = await resolveProject(c as never, undefined, {
      canAskInline: false,
    });
    expect(r).toEqual({ error: expect.stringMatching(/projectId required/) });
    expect(c.json).not.toHaveBeenCalled();
  });

  it("asks inline with an enum of at most 25 projects", async () => {
    const c = client();
    c.json.mockImplementation(async (p: string) =>
      p.startsWith("/api/auth")
        ? [{ id: "w1", name: "W" }]
        : Array.from({ length: 40 }, (_, i) => ({
            id: `p${i}`,
            name: `P${i}`,
          })),
    );
    const r: any = await resolveProject(c as never, undefined, {
      canAskInline: true,
    });
    const schema = r.result.inputRequests.project.params.requestedSchema;
    expect(schema.properties.project.oneOf).toHaveLength(25);
  });

  it("uses the answer from inputResponses", async () => {
    const c = client();
    const r = await resolveProject(c as never, undefined, {
      canAskInline: true,
      inputResponses: {
        project: { action: "accept", content: { project: "p2" } },
      },
    });
    expect(r).toEqual({ projectId: "p2" });
  });

  it("elicits on stdio", async () => {
    const c = client();
    const elicit = vi.fn(async () => ({
      action: "accept" as const,
      content: { project: "p1" },
    }));
    const r = await resolveProject(c as never, undefined, {
      canAskInline: true,
      elicit,
    });
    expect(r).toEqual({ projectId: "p1" });
    const none = await resolveProject(c as never, undefined, {
      canAskInline: true,
      elicit: vi.fn(async () => ({ action: "cancel" as const })),
    });
    expect(none).toEqual({ error: expect.stringMatching(/no project/i) });
  });
});
