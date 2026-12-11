import type { Server as LegacyServer } from "@modelcontextprotocol/sdk/server/index.js";
import { McpError } from "@modelcontextprotocol/sdk/types.js";
import type { McpServer as ModernServer } from "@modelcontextprotocol/server";
import { ProtocolError } from "@modelcontextprotocol/server";
import { z } from "zod";
import { EventsRpcError } from "./errors";
import { mcpEventsEnabled } from "./flag";
import {
  listEvents,
  subscribeToEvent,
  unsubscribeFromEvent,
} from "./subscribe";

type Handlers = Record<string, (userId: string, params: unknown) => unknown>;

const HANDLERS: Handlers = {
  "events/list": () => listEvents(),
  "events/subscribe": subscribeToEvent,
  "events/unsubscribe": unsubscribeFromEvent,
};

const looseParams = z.looseObject({}).optional();

async function run(
  method: keyof typeof HANDLERS,
  userId: string,
  params: unknown,
  toError: (e: EventsRpcError) => Error,
) {
  try {
    return (await HANDLERS[method]?.(userId, params ?? {})) as Record<
      string,
      unknown
    >;
  } catch (error) {
    throw error instanceof EventsRpcError ? toError(error) : error;
  }
}

/** Adds the events capability and methods to a 2025-era (initialize) server. */
export function registerLegacyMcpEvents(server: LegacyServer, userId: string) {
  if (!mcpEventsEnabled()) return;
  server.registerCapabilities({ events: {} } as never);
  for (const method of Object.keys(HANDLERS)) {
    server.setRequestHandler(
      z.object({
        method: z.literal(method),
        params: looseParams,
      }) as never,
      (async (request: { params?: unknown }) =>
        run(
          method,
          userId,
          request.params,
          (e) => new McpError(e.code, e.message, e.data),
        )) as never,
    );
  }
}

/** Adds the events capability and methods to a 2026-07-28 server. */
export function registerModernMcpEvents(server: ModernServer, userId: string) {
  if (!mcpEventsEnabled()) return;
  server.server.registerCapabilities({ events: {} } as never);
  for (const method of Object.keys(HANDLERS)) {
    server.server.setRequestHandler(method, { params: looseParams as never }, ((
      params: unknown,
    ) =>
      run(
        method,
        userId,
        params,
        (e) => new ProtocolError(e.code, e.message, e.data),
      )) as never);
  }
}
