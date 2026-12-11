// JSON-RPC errors raised by the events methods. Each MCP server flavor turns
// this into its own protocol error class (see index.ts).
export class EventsRpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
    readonly data?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export const INVALID_PARAMS = -32602;
export const CALLBACK_ENDPOINT_ERROR = -32015;
