import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { KaneoClient } from "./client.js";

describe("KaneoClient", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("adds auth and json headers for requests with a body", async () => {
    const auth = {
      getAccessToken: vi.fn().mockResolvedValue("token-123"),
      clearToken: vi.fn().mockResolvedValue(undefined),
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        new Response(JSON.stringify({ ok: true }), { status: 200 }),
      );
    globalThis.fetch = fetchMock as typeof fetch;

    const client = new KaneoClient({
      baseUrl: "https://api.example.com",
      auth: auth as never,
    });

    await expect(
      client.json("/api/project", {
        method: "POST",
        body: JSON.stringify({ name: "Inbox" }),
      }),
    ).resolves.toEqual({ ok: true });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const headers = new Headers(init.headers);
    expect(headers.get("Authorization")).toBe("Bearer token-123");
    expect(headers.get("Content-Type")).toBe("application/json");
  });

  it("clears the cached token and retries once after a 401", async () => {
    const auth = {
      getAccessToken: vi
        .fn()
        .mockResolvedValueOnce("expired-token")
        .mockResolvedValueOnce("fresh-token"),
      clearToken: vi.fn().mockResolvedValue(undefined),
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ message: "Unauthorized", code: "UNAUTHORIZED" }),
          { status: 401, headers: { "content-type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: "task-1" }), { status: 200 }),
      );
    globalThis.fetch = fetchMock as typeof fetch;

    const client = new KaneoClient({
      baseUrl: "https://api.example.com",
      auth: auth as never,
    });

    await expect(client.json("/api/task/task-1")).resolves.toEqual({
      id: "task-1",
    });
    expect(auth.clearToken).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("surfaces api error messages when a request fails", async () => {
    const auth = {
      getAccessToken: vi.fn().mockResolvedValue("token-123"),
      clearToken: vi.fn().mockResolvedValue(undefined),
    };
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({ message: "Task not found", code: "NOT_FOUND" }),
        {
          status: 404,
          headers: { "content-type": "application/json" },
        },
      ),
    ) as typeof fetch;

    const client = new KaneoClient({
      baseUrl: "https://api.example.com",
      auth: auth as never,
    });

    await expect(client.json("/api/task/missing")).rejects.toThrow(
      "/api/task/missing: Task not found (NOT_FOUND)",
    );
  });

  it("names missing permissions through the error code", async () => {
    const auth = {
      getAccessToken: vi.fn().mockResolvedValue("token-123"),
      clearToken: vi.fn().mockResolvedValue(undefined),
    };
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          message: "Insufficient API key scope",
          code: "API_KEY_SCOPE",
          missingPermissions: ["task:update"],
        }),
        { status: 403, headers: { "content-type": "application/json" } },
      ),
    ) as typeof fetch;

    const client = new KaneoClient({
      baseUrl: "https://api.example.com",
      auth: auth as never,
    });

    await expect(client.json("/api/task/task-1")).rejects.toThrow(
      "/api/task/task-1: Insufficient API key scope (API_KEY_SCOPE)",
    );
  });

  it("falls back to a text body from an older API", async () => {
    const auth = {
      getAccessToken: vi.fn().mockResolvedValue("token-123"),
      clearToken: vi.fn().mockResolvedValue(undefined),
    };
    globalThis.fetch = vi
      .fn()
      .mockResolvedValue(
        new Response("Task not found", { status: 404 }),
      ) as typeof fetch;

    const client = new KaneoClient({
      baseUrl: "https://api.example.com",
      auth: auth as never,
    });

    await expect(client.json("/api/task/missing")).rejects.toThrow(
      /^\/api\/task\/missing: Task not found$/,
    );
  });

  describe("jsonWithHeaders, status and timeoutMs", () => {
    const auth = () => ({
      getAccessToken: vi.fn().mockResolvedValue("t"),
      clearToken: vi.fn().mockResolvedValue(undefined),
    });
    const make = () =>
      new KaneoClient({
        baseUrl: "https://api.example.com",
        auth: auth() as never,
      });

    it("returns the body with the response headers", async () => {
      globalThis.fetch = vi.fn().mockResolvedValue(
        new Response(JSON.stringify([{ id: "f1" }]), {
          status: 200,
          headers: { "X-Next-Cursor": "abc" },
        }),
      ) as typeof fetch;
      const { data, headers } = await make().jsonWithHeaders("/api/x");
      expect(data).toEqual([{ id: "f1" }]);
      expect(headers.get("x-next-cursor")).toBe("abc");
    });

    it("carries status and code on errors and keeps the message", async () => {
      globalThis.fetch = vi
        .fn()
        .mockResolvedValue(
          new Response(
            JSON.stringify({ message: "Changed", code: "DOCUMENT_CHANGED" }),
            { status: 409 },
          ),
        ) as typeof fetch;
      const error = await make()
        .json("/api/doc")
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toBe(
        "/api/doc: Changed (DOCUMENT_CHANGED)",
      );
      expect((error as { status: number }).status).toBe(409);
      expect((error as { code?: string }).code).toBe("DOCUMENT_CHANGED");
    });

    it("uses timeoutMs for the request signal, 10 s by default", async () => {
      const spy = vi.spyOn(AbortSignal, "timeout");
      globalThis.fetch = vi
        .fn()
        .mockImplementation(
          async () => new Response("{}", { status: 200 }),
        ) as typeof fetch;
      await make().json("/api/a");
      await make().json("/api/b", { timeoutMs: 60_000 });
      expect(spy.mock.calls.map(([ms]) => ms)).toEqual([10_000, 60_000]);
      const init = (globalThis.fetch as ReturnType<typeof vi.fn>).mock
        .calls[1][1];
      expect(init).not.toHaveProperty("timeoutMs");
    });
  });
});
