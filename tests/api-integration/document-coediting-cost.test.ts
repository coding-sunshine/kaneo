import { once } from "node:events";
import type { IncomingMessage } from "node:http";
import { createRequire } from "node:module";
import type { Session, User } from "better-auth/types";
import { eq } from "drizzle-orm";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";
import { serve } from "../../apps/api/node_modules/@hono/node-server";
import type { NodeWebSocket } from "../../apps/api/node_modules/@hono/node-ws";
import * as Y from "../../apps/api/node_modules/yjs";
import { auth } from "../../apps/api/src/auth";
import db, { schema } from "../../apps/api/src/database";
import { COMPACT_EVERY } from "../../apps/api/src/document/collab/collab-limits";
import { READER_TTL_MS as TTL_MS } from "../../apps/api/src/document/reader-audience";
import { settleEvents } from "../../apps/api/src/events";
import { createApp } from "../../apps/api/src/index";
import {
  initializeWebSocketAdapter,
  shutdownWebSocketAdapter,
} from "../../apps/api/src/ws";
import { findDocumentReaders } from "../../apps/api/src/ws/link-change-recipients";
import { resetTestDatabase } from "./helpers/database";
import {
  buildDocumentWorld,
  type DocumentWorld,
} from "./helpers/document-access/build-document-world";

// Every audience lookup goes through here; the spy counts them.
vi.mock(
  "../../apps/api/src/ws/link-change-recipients",
  async (importOriginal) => {
    const original =
      await importOriginal<
        typeof import("../../apps/api/src/ws/link-change-recipients")
      >();
    return {
      ...original,
      findDocumentReaders: vi.fn(original.findDocumentReaders),
    };
  },
);

const SEND_MS = 50;
const MAX_BYTES_ENV = "DOCUMENT_COEDITING_MAX_BYTES";

type Socket = NodeWebSocket["wss"]["clients"] extends Set<infer S> ? S : never;
const apiRequire = createRequire(
  new URL("../../apps/api/package.json", import.meta.url),
);
const nodeWsRequire = createRequire(apiRequire.resolve("@hono/node-ws"));
const WebSocket: new (
  url: string,
  options: { headers: Record<string, string> },
) => Socket = nodeWsRequire("ws").WebSocket;

type Message = { type?: string; update?: string; [key: string]: unknown };

let server: ReturnType<typeof serve>;
let base: string;
const sockets: Socket[] = [];
const users = new Map<string, User>();
const tokenFor = (user: User) => `Bearer coedit-cost-${user.id}`;
const encode = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");
const decode = (text: string) => new Uint8Array(Buffer.from(text, "base64"));

function session(user: User): { session: Session; user: User } {
  const now = new Date();
  return {
    session: {
      id: `session-${user.id}`,
      token: `token-${user.id}`,
      userId: user.id,
      expiresAt: new Date(now.getTime() + 60 * 60 * 1000),
      createdAt: now,
      updatedAt: now,
      ipAddress: null,
      userAgent: null,
    },
    user,
  };
}

async function setup() {
  const world = await buildDocumentWorld();
  for (const user of [world.owner, world.limited, world.open])
    users.set(tokenFor(user), user);
  vi.spyOn(auth.api, "getSession").mockImplementation((async ({
    headers,
  }: {
    headers: Headers;
  }) => {
    const user = users.get(new Headers(headers).get("authorization") ?? "");
    return user ? session(user) : null;
  }) as never);
  return world;
}

async function call(
  user: User,
  path: string,
  method = "GET",
  body?: unknown,
): Promise<Response> {
  const response = await fetch(`http://${base}/api${path}`, {
    method,
    headers: {
      authorization: tokenFor(user),
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  await settleEvents();
  return response;
}

function collab(world: DocumentWorld, id: string) {
  const path = `/document/workspace/${world.ws}/${id}/collab`;
  return (user: User) => ({
    load: async () => {
      const response = await call(user, path);
      expect(response.status).toBe(200);
      return (await response.json()) as {
        state: string | null;
        contentHash: string;
      };
    },
    seed: (doc: Y.Doc, baseHash: string) =>
      call(user, `${path}/seed`, "POST", {
        update: encode(Y.encodeStateAsUpdate(doc)),
        baseHash,
      }),
    update: (update: Uint8Array) =>
      call(user, `${path}/update`, "POST", { update: encode(update) }),
    awareness: () =>
      call(user, `${path}/awareness`, "POST", { update: "AA==" }),
  });
}

/** Seeds the document and returns one live Yjs copy per editor. */
async function startEditing(world: DocumentWorld, id: string, editors: User[]) {
  const as = collab(world, id);
  const { contentHash } = await as(world.owner).load();
  const seed = new Y.Doc();
  seed.getText("t").insert(0, "start");
  expect((await as(world.owner).seed(seed, contentHash)).status).toBe(200);
  return Promise.all(
    editors.map(async (user) => {
      const doc = new Y.Doc();
      const { state } = await as(user).load();
      Y.applyUpdate(doc, decode(state ?? ""));
      return doc;
    }),
  );
}

/** Applies `edit` to `doc` and returns the update it made. */
function edit(doc: Y.Doc, change: (text: Y.Text) => void) {
  let made: Uint8Array | undefined;
  const take = (update: Uint8Array) => {
    made = update;
  };
  doc.on("update", take);
  change(doc.getText("t"));
  doc.off("update", take);
  if (!made) throw new Error("The edit changed nothing");
  return made;
}

async function storedState(id: string) {
  const [row] = await db
    .select()
    .from(schema.documentCollabStateTable)
    .where(eq(schema.documentCollabStateTable.documentId, id));
  if (!row) throw new Error("No co-editing state");
  return row;
}

/** Opens the user socket and keeps the co-editing changes it receives. */
async function listen(user: User) {
  const socket = new WebSocket(`ws://${base}/api/ws/user`, {
    headers: { authorization: tokenFor(user) },
  });
  sockets.push(socket);
  const received: Message[] = [];
  socket.on("error", () => {});
  socket.on("message", (data: Buffer) => {
    const message = JSON.parse(data.toString()) as Message;
    if (message.type === "DOCUMENT_COLLAB_UPDATE") received.push(message);
  });
  await new Promise<void>((resolve, reject) => {
    socket.once("open", () => resolve());
    socket.once(
      "unexpected-response",
      (_request: unknown, response: IncomingMessage) =>
        reject(new Error(`socket refused: ${response.statusCode}`)),
    );
  });
  return received;
}

/** Sends one update and waits until `witness` has it, so later checks count. */
async function sendSeen(
  send: () => Promise<Response>,
  update: Uint8Array,
  witness: Message[],
) {
  expect((await send()).status).toBe(200);
  await vi.waitFor(() =>
    expect(witness.map((message) => message.update)).toContain(encode(update)),
  );
}

const lookupsOf = (documentId: string) =>
  vi
    .mocked(findDocumentReaders)
    .mock.calls.filter(([, ids]) => ids.includes(documentId)).length;

beforeEach(async () => {
  await resetTestDatabase();
  users.clear();
  vi.mocked(findDocumentReaders).mockClear();
  vi.stubEnv("DOCUMENT_COEDITING_KEY", "approved-for-tests");
  // Only the clock is fake: the database and sockets keep real timers.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-01-05T09:00:00Z"));
  const app = createApp();
  server = serve({ fetch: app.app.fetch, hostname: "127.0.0.1", port: 0 });
  app.injectWebSocket(server);
  if (!server.listening) await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No test port");
  base = `127.0.0.1:${address.port}`;
  delete process.env.REDIS_URL;
  await initializeWebSocketAdapter();
});

afterEach(async () => {
  for (const socket of sockets.splice(0)) socket.terminate();
  await shutdownWebSocketAdapter();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
});

describe("API integration: the cost of co-editing", () => {
  it("looks up a document's audience once per few seconds while two people type for a minute, and stores a compacted state", async () => {
    const world = await setup();
    const id = world.docs.workspace;
    const as = collab(world, id);
    const [ada, grace] = await startEditing(world, id, [
      world.owner,
      world.open,
    ]);
    const start = Date.now();
    vi.mocked(findDocumentReaders).mockClear();

    const updates = 1_200;
    let awarenessCalls = 0;
    for (let i = 0; i < updates; i += 1) {
      vi.setSystemTime(start + i * SEND_MS);
      const [doc, other, user] =
        i % 2 ? [ada, grace, world.owner] : [grace, ada, world.open];
      const update = edit(doc, (text) => {
        // Typing, backspacing, and once a large paste that is then deleted.
        if (i === 600) text.insert(0, "pasted ".repeat(3_000));
        else if (i === 602) text.delete(0, "pasted ".length * 3_000);
        else if (i % 3 === 2) text.delete(Math.floor(text.length / 2), 1);
        else text.insert(Math.floor(text.length / 2), "abcdefghij"[i % 10]);
      });
      Y.applyUpdate(other, update);
      expect((await as(user).update(update)).status).toBe(200);
      if (i % 4 === 0) {
        expect((await as(user).awareness()).status).toBe(200);
        awarenessCalls += 1;
      }
    }

    const lookups = lookupsOf(id);
    console.info(
      `audience lookups: ${lookups} for ${updates} updates and ${awarenessCalls} cursor moves over ${(updates * SEND_MS) / 1_000} s`,
    );
    expect
      .soft(lookups)
      .toBeLessThanOrEqual(Math.ceil((updates * SEND_MS) / TTL_MS) + 2);

    // The last update landed on a compaction: the stored state is no larger
    // than one full encode of the merged document, the deleted paste is gone.
    expect(updates % COMPACT_EVERY).toBe(0);
    const { state } = await storedState(id);
    expect(state.length).toBeLessThanOrEqual(Y.encodeStateAsUpdate(ada).length);
    const reopened = new Y.Doc();
    Y.applyUpdate(reopened, new Uint8Array(state));
    expect(reopened.getText("t").toString()).toBe(ada.getText("t").toString());
    expect(grace.getText("t").toString()).toBe(ada.getText("t").toString());
  }, 180_000);

  it("never writes the stored state for a cursor move", async () => {
    const world = await setup();
    const id = world.docs.workspace;
    await startEditing(world, id, [world.owner]);
    const before = await storedState(id);
    vi.setSystemTime(Date.now() + 60_000);
    expect((await collab(world, id)(world.open).awareness()).status).toBe(200);
    expect(await storedState(id)).toEqual(before);
  });

  it("refuses an update that would take the state past the size cap, after compacting", async () => {
    vi.stubEnv(MAX_BYTES_ENV, "4000");
    const world = await setup();
    const id = world.docs.workspace;
    const as = collab(world, id)(world.owner);
    const [doc] = await startEditing(world, id, [world.owner]);
    const forOpen = await listen(world.open);

    // Pasted and deleted: the deleted text is compacted away, not counted.
    const paste = edit(doc, (text) => text.insert(0, "x".repeat(3_000)));
    expect((await as.update(paste)).status).toBe(200);
    const cut = edit(doc, (text) => text.delete(0, 3_000));
    expect((await as.update(cut)).status).toBe(200);
    const again = edit(doc, (text) => text.insert(0, "y".repeat(3_000)));
    expect((await as.update(again)).status).toBe(200);
    const kept = await storedState(id);
    expect(kept.state.length).toBeLessThanOrEqual(4_000);

    // Past the cap even when compacted: refused, nothing stored or passed on.
    const tooMuch = edit(doc, (text) => text.insert(0, "z".repeat(3_000)));
    const refused = await as.update(tooMuch);
    expect(refused.status).toBe(413);
    expect(((await refused.json()) as { code: string }).code).toBe(
      "COEDIT_TOO_LARGE",
    );
    expect(await storedState(id)).toEqual(kept);
    await settleEvents();
    expect(forOpen.map((message) => message.update)).not.toContain(
      encode(tooMuch),
    );
  });

  it("keeps an update that arrives before the one it follows through compaction", async () => {
    const world = await setup();
    const id = world.docs.workspace;
    const as = collab(world, id)(world.owner);
    const [doc] = await startEditing(world, id, [world.owner]);
    const first = edit(doc, (text) => text.insert(5, " one"));
    const second = edit(doc, (text) => text.insert(9, " two"));
    // A retry sends the earlier change last.
    expect((await as.update(second)).status).toBe(200);
    for (let i = 0; i < COMPACT_EVERY; i += 1)
      expect((await as.update(second)).status).toBe(200);
    expect((await as.update(first)).status).toBe(200);
    const reopened = new Y.Doc();
    Y.applyUpdate(reopened, new Uint8Array((await storedState(id)).state));
    expect(reopened.getText("t").toString()).toBe("start one two");
  });
});

describe("API integration: who hears co-editing changes after access changes", () => {
  it("stops sending to a member taken off the document's team, at once", async () => {
    const world = await setup();
    const id = world.docs.teamBeta;
    const as = collab(world, id)(world.owner);
    const [doc] = await startEditing(world, id, [world.owner]);
    const [forOwner, forOpen] = await Promise.all(
      [world.owner, world.open].map((user) => listen(user)),
    );
    const before = edit(doc, (text) => text.insert(0, "a"));
    await sendSeen(() => as.update(before), before, forOpen);

    // The clock stands still: only the access change can end delivery.
    const restricted = await call(
      world.owner,
      `/workspace/${world.ws}/members/${world.open.id}/project-access`,
      "PUT",
      { projectAccess: "selected", projectIds: [world.alpha.id] },
    );
    expect(restricted.status).toBe(200);
    const after = edit(doc, (text) => text.insert(0, "b"));
    await sendSeen(() => as.update(after), after, forOwner);
    expect(forOpen.map((message) => message.update)).not.toContain(
      encode(after),
    );
  });

  it("stops sending to someone whose share was removed within the cache's lifetime", async () => {
    const world = await setup();
    const id = world.docs.sharedByName;
    const as = collab(world, id)(world.owner);
    const [doc] = await startEditing(world, id, [world.owner]);
    const [forOwner, forLimited] = await Promise.all(
      [world.owner, world.limited].map((user) => listen(user)),
    );
    const before = edit(doc, (text) => text.insert(0, "a"));
    await sendSeen(() => as.update(before), before, forLimited);

    const removed = await call(
      world.owner,
      `/document/workspace/${world.ws}/${id}/share/${world.limited.id}`,
      "DELETE",
    );
    expect(removed.status).toBe(200);
    vi.setSystemTime(Date.now() + TTL_MS + 1);
    const after = edit(doc, (text) => text.insert(0, "b"));
    await sendSeen(() => as.update(after), after, forOwner);
    expect(forLimited.map((message) => message.update)).not.toContain(
      encode(after),
    );
  });

  it("sends to someone newly let in as soon as they open the document", async () => {
    const world = await setup();
    const id = world.docs.sharedByName;
    const as = collab(world, id)(world.owner);
    const [doc] = await startEditing(world, id, [world.owner]);
    const forOwner = await listen(world.owner);
    const warm = edit(doc, (text) => text.insert(0, "a"));
    await sendSeen(() => as.update(warm), warm, forOwner);

    const shared = await call(
      world.owner,
      `/document/workspace/${world.ws}/${id}/share/${world.open.id}`,
      "PUT",
      { access: "edit" },
    );
    expect(shared.status).toBe(200);
    const forOpen = await listen(world.open);
    await collab(world, id)(world.open).load();
    const next = edit(doc, (text) => text.insert(0, "b"));
    await sendSeen(() => as.update(next), next, forOpen);
  });
});
