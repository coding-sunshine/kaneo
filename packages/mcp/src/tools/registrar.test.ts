import { describe, expect, it, vi } from "vite-plus/test";
import { z } from "zod";
import {
  runStructured,
  type ToolCallContext,
  type ToolRegistrar,
  withArgValidation,
} from "./registrar.js";

function collector() {
  const registerTool = vi.fn();
  const server: ToolRegistrar = { registerTool };
  return { server, registerTool };
}

describe("withArgValidation", () => {
  it("passes outputSchema and the other config through", () => {
    const { server, registerTool } = collector();
    const outputSchema = z.object({ n: z.number() });
    withArgValidation(server)(
      "t",
      { description: "d", inputSchema: z.object({}), outputSchema },
      async () => ({ content: [] }),
    );
    expect(registerTool.mock.calls[0]?.[1].outputSchema).toBe(outputSchema);
  });

  it("hands the parsed args and the call context to the callback", async () => {
    const { server, registerTool } = collector();
    const cb = vi.fn(async () => ({ content: [] }));
    withArgValidation(server)(
      "t",
      { description: "d", inputSchema: z.object({ n: z.coerce.number() }) },
      cb,
    );
    const call: ToolCallContext = {
      canAskInline: true,
      inputResponses: { a: 1 },
    };
    await registerTool.mock.calls[0]?.[2]({ n: "5" }, call);
    expect(cb).toHaveBeenCalledWith({ n: 5 }, call);
  });

  it("returns an error result for invalid args and does not call the callback", async () => {
    const { server, registerTool } = collector();
    const cb = vi.fn(async () => ({ content: [] }));
    withArgValidation(server)(
      "t",
      { description: "d", inputSchema: z.object({ n: z.number() }) },
      cb,
    );
    const res = await registerTool.mock.calls[0]?.[2]({ n: "x" });
    expect(res.isError).toBe(true);
    expect(cb).not.toHaveBeenCalled();
  });
});

describe("runStructured", () => {
  it("sets structuredContent equal to the text JSON", async () => {
    const res = await runStructured(async () => ({ items: [1, 2] }));
    expect(res.structuredContent).toEqual({ items: [1, 2] });
    const first = res.content[0];
    expect(first?.type === "text" && JSON.parse(first.text)).toEqual(
      res.structuredContent,
    );
    expect(res.isError).toBe(false);
  });

  it("turns a throw into an error result", async () => {
    const res = await runStructured(() => {
      throw new Error("boom");
    });
    expect(res.isError).toBe(true);
  });
});
