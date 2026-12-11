import { WRITE_PROMPTS as WRITE_PROMPT_NAMES } from "@kaneo/mcp/tools";
import type { McpToolRegistrar } from "./tools";

/** Prompts whose output tells the assistant to write; the read-only endpoint hides them. */
export const WRITE_PROMPTS: ReadonlySet<string> = new Set(WRITE_PROMPT_NAMES);

/**
 * Tools marked read-only that still have a side effect: the cycle reads create
 * upcoming cycles and roll tasks over, and catch_up runs a model on the AI budget.
 */
export const READ_ONLY_DENY: ReadonlySet<string> = new Set([
  "list_cycles",
  "get_current_cycle",
  "catch_up",
]);

/**
 * Wraps a registrar so only tools marked `readOnlyHint: true`, prompts that do
 * not write, and all resources reach the server. This limits what the assistant
 * can do through MCP; the OAuth token itself keeps its full REST access.
 */
export function readOnlyRegistrar(inner: McpToolRegistrar): McpToolRegistrar {
  const registrar: McpToolRegistrar = {
    registerTool: (name, config, callback) =>
      config.annotations?.readOnlyHint === true && !READ_ONLY_DENY.has(name)
        ? inner.registerTool(name, config, callback)
        : undefined,
  };
  const { registerPrompt, registerResource } = inner;
  if (registerPrompt) {
    registrar.registerPrompt = (name, config, callback) =>
      WRITE_PROMPTS.has(name)
        ? undefined
        : registerPrompt.call(inner, name, config, callback);
  }
  if (registerResource) {
    registrar.registerResource = (...args) =>
      registerResource.call(inner, ...args);
  }
  return registrar;
}
