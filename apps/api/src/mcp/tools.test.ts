import { describe, expect, it, vi } from "vite-plus/test";
import { z } from "zod";
import { toMcpToolRegistrar } from "./tools";

describe("toMcpToolRegistrar", () => {
  const cb = async () => ({ content: [] });

  it("passes outputSchema through as a shape", () => {
    const registerTool = vi.fn();
    const outputSchema = z.object({ total: z.number() });
    toMcpToolRegistrar({ registerTool }).registerTool(
      "t",
      { description: "d", inputSchema: z.object({}), outputSchema },
      cb,
    );
    const config = registerTool.mock.calls[0]?.[1];
    expect(config?.outputSchema).toBe(outputSchema.shape);
  });

  it("leaves outputSchema out when not defined", () => {
    const registerTool = vi.fn();
    toMcpToolRegistrar({ registerTool }).registerTool(
      "t",
      { description: "d", inputSchema: z.object({}) },
      cb,
    );
    expect("outputSchema" in (registerTool.mock.calls[0]?.[1] ?? {})).toBe(
      false,
    );
  });
});

describe("toMcpToolRegistrar prompts, resources and call context", () => {
  class FakeTemplate {
    constructor(
      readonly uriTemplate: string,
      readonly callbacks: { list: undefined },
    ) {}
  }
  const cb = async () => ({ content: [] });

  it("passes a prompt through with the raw shape", async () => {
    const registerPrompt = vi.fn();
    const argsSchema = z.object({ topic: z.string() });
    const registrar = toMcpToolRegistrar({
      registerTool: vi.fn(),
      registerPrompt,
    });
    const promptCb = vi.fn(async () => ({ messages: [] }));
    registrar.registerPrompt?.("p", { title: "P", argsSchema }, promptCb);
    const [name, config, wrapped] = registerPrompt.mock.calls[0] ?? [];
    expect(name).toBe("p");
    expect(config).toEqual({ title: "P", argsSchema: argsSchema.shape });
    await wrapped({ topic: "x" }, { mcpReq: {} });
    expect(promptCb).toHaveBeenCalledWith({ topic: "x" });
  });

  it("has no prompt or resource methods when the server lacks them", () => {
    const registrar = toMcpToolRegistrar({ registerTool: vi.fn() });
    expect(registrar.registerPrompt).toBeUndefined();
    expect(registrar.registerResource).toBeUndefined();
  });

  it("registers a static resource by string and a template object by class", async () => {
    const registerResource = vi.fn();
    const registrar = toMcpToolRegistrar(
      { registerTool: vi.fn(), registerResource },
      { ResourceTemplate: FakeTemplate },
    );
    const readCb = vi.fn(async () => ({ contents: [] }));
    registrar.registerResource?.("s", "kaneo://static", {}, readCb);
    registrar.registerResource?.(
      "t",
      { uriTemplate: "kaneo://task/{id}" },
      {},
      readCb,
    );
    expect(registerResource.mock.calls[0]?.[1]).toBe("kaneo://static");
    const tpl = registerResource.mock.calls[1]?.[1];
    expect(tpl).toBeInstanceOf(FakeTemplate);
    expect(tpl.uriTemplate).toBe("kaneo://task/{id}");
    const uri = new URL("kaneo://task/7");
    await registerResource.mock.calls[1]?.[3](uri, { id: "7" }, {});
    expect(readCb).toHaveBeenLastCalledWith(uri, { id: "7" });
    await registerResource.mock.calls[0]?.[3](uri, {});
    expect(readCb).toHaveBeenLastCalledWith(uri, {});
  });

  it("gives the callback inputResponses and canAskInline from a 2026 request", async () => {
    const registerTool = vi.fn();
    const registrar = toMcpToolRegistrar({
      registerTool,
      server: { getClientCapabilities: () => ({ elicitation: {} }) },
    });
    const toolCb = vi.fn(cb);
    registrar.registerTool(
      "t",
      { description: "d", inputSchema: z.object({}) },
      toolCb,
    );
    const wrapped = registerTool.mock.calls[0]?.[2];
    await wrapped({}, { mcpReq: { inputResponses: { confirm: { a: 1 } } } });
    expect(toolCb).toHaveBeenCalledWith(
      {},
      { inputResponses: { confirm: { a: 1 } }, canAskInline: true },
    );
  });

  it("sets canAskInline false without elicitation or on a legacy request", async () => {
    const registerTool = vi.fn();
    const registrar = toMcpToolRegistrar({
      registerTool,
      server: { getClientCapabilities: () => ({}) },
    });
    const toolCb = vi.fn(cb);
    registrar.registerTool(
      "t",
      { description: "d", inputSchema: z.object({}) },
      toolCb,
    );
    const wrapped = registerTool.mock.calls[0]?.[2];
    await wrapped({}, { mcpReq: {} });
    expect(toolCb).toHaveBeenLastCalledWith({}, { canAskInline: false });
    await wrapped({}, { signal: new AbortController().signal });
    expect(toolCb).toHaveBeenLastCalledWith({}, { canAskInline: false });
    await wrapped({});
    expect(toolCb).toHaveBeenLastCalledWith({}, { canAskInline: false });
  });
});
