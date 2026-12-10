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
