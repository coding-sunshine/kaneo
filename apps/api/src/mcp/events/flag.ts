/** Read per call so the flag can be flipped without a rebuild in tests. */
export function mcpEventsEnabled(): boolean {
  return process.env.MCP_EVENTS_ENABLED === "true";
}
