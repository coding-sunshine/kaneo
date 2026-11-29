import { act, cleanup, renderHook } from "@testing-library/react";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

const { client, auth, loaded } = vi.hoisted(() => ({
  client: {
    invalidateQueries: vi.fn(),
    cancelQueries: vi.fn(),
    clear: vi.fn(),
    getQueryCache: () => ({ getAll: () => [] }),
    getQueryData: vi.fn(),
    fetchQuery: vi.fn(() => new Promise(() => {})),
    removeQueries: vi.fn(),
    resetQueries: vi.fn(),
  },
  auth: { notify: vi.fn() },
  loaded: {
    current: null as { id: string }[] | null,
    pending: false,
    listeners: [] as ((value: unknown) => void)[],
  },
}));
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
  useLocation: () => "/dashboard/workspace/w1",
}));
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => client }));
vi.mock("@/lib/auth-client", () => ({
  authClient: {
    $store: {
      notify: auth.notify,
      atoms: {
        listOrganizations: {
          get: () => ({ data: loaded.current, isPending: loaded.pending }),
          listen: (listener: (value: unknown) => void) => {
            loaded.listeners.push(listener);
            return () => {
              loaded.listeners = loaded.listeners.filter((l) => l !== listener);
            };
          },
        },
      },
    },
    getSession: vi.fn(),
    useSession: () => ({
      data: {
        user: { id: "user-a" },
        session: { id: "session-a", activeOrganizationId: "w1" },
      },
    }),
  },
}));
vi.mock("@kaneo/libs", () => ({ windowId: "local-test" }));
vi.mock("@/lib/collect-cached-projects", () => ({
  collectCachedProjects: () => [{ id: "p1" }],
}));

class TestSocket {
  static OPEN = 1;
  static instances: TestSocket[] = [];
  readyState = 0;
  onopen: (() => void) | null = null;
  onclose: ((event?: { code: number }) => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  send = vi.fn();
  close = vi.fn();
  constructor(public url: string) {
    TestSocket.instances.push(this);
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  snapshot(workspaceIds: string[]) {
    this.onmessage?.({
      data: JSON.stringify({ type: "WORKSPACE_ACCESS_SYNC", workspaceIds }),
    });
  }
}

// The first-snapshot state lives for the page, so each case loads a new page.
async function loadPage() {
  vi.resetModules();
  const { useUserWebSocket } = await import("./use-user-websocket");
  renderHook(useUserWebSocket);
  return TestSocket.instances.at(-1)!;
}

function refetched() {
  return {
    signals: auth.notify.mock.calls.map(([signal]) => signal),
    workspaceStatus: client.invalidateQueries.mock.calls.some(
      ([filter]) => filter?.queryKey?.[0] === "workspace-status",
    ),
    projectLists: client.fetchQuery.mock.calls.length,
  };
}

const none = { signals: [], workspaceStatus: false, projectLists: 0 };
const all = {
  signals: [
    "$listOrg",
    "$activeOrgSignal",
    "$activeMemberRoleSignal",
    "$sessionSignal",
  ],
  workspaceStatus: true,
  projectLists: 2,
};

describe("user WebSocket first workspace snapshot", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("WebSocket", TestSocket);
    vi.stubEnv("VITE_API_URL", "http://localhost:1337");
    TestSocket.instances = [];
    loaded.current = [{ id: "w1" }, { id: "w2" }];
    loaded.pending = false;
    loaded.listeners = [];
    vi.clearAllMocks();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("refetches nothing when the page's first snapshot matches what it loaded", async () => {
    const socket = await loadPage();
    act(() => {
      socket.open();
      socket.snapshot(["w2", "w1"]);
    });
    expect(refetched()).toEqual(none);
    // Eviction resets notifications, which would fetch them a second time.
    expect(client.resetQueries).not.toHaveBeenCalled();
    expect(client.removeQueries).not.toHaveBeenCalled();
  });

  it.each([
    ["names the same workspaces", [{ id: "w1" }, { id: "w2" }], none],
    ["names other workspaces", [{ id: "w1" }], all],
  ])(
    "waits for a workspace list still loading, then refetches only if it %s",
    async (_, settled, expected) => {
      loaded.current = null;
      loaded.pending = true;
      const socket = await loadPage();
      act(() => socket.snapshot(["w1", "w2"]));
      expect(refetched()).toEqual(none);
      act(() => {
        loaded.pending = false;
        loaded.current = settled;
        for (const listener of loaded.listeners)
          listener({ data: settled, isPending: false });
      });
      expect(refetched()).toEqual(expected);
      expect(loaded.listeners).toHaveLength(0);
    },
  );

  it("refreshes on a snapshot after a reconnect", async () => {
    const socket = await loadPage();
    act(() => {
      socket.open();
      socket.snapshot(["w1", "w2"]);
      socket.onclose?.();
      vi.advanceTimersByTime(1000);
    });
    const reconnected = TestSocket.instances.at(-1)!;
    expect(reconnected).not.toBe(socket);
    act(() => {
      reconnected.open();
      reconnected.snapshot(["w1", "w2"]);
    });
    expect(refetched()).toEqual(all);
  });

  it("refreshes when the socket dropped before its first snapshot", async () => {
    const socket = await loadPage();
    act(() => {
      socket.onclose?.();
      vi.advanceTimersByTime(1000);
    });
    act(() => TestSocket.instances.at(-1)!.snapshot(["w1", "w2"]));
    expect(refetched()).toEqual(all);
  });

  it.each([
    ["the workspace list is not loaded", null, ["w1", "w2"]],
    [
      "the snapshot adds a workspace",
      [{ id: "w1" }, { id: "w2" }],
      ["w1", "w2", "w3"],
    ],
  ])("refreshes when %s", async (_, list, snapshot) => {
    loaded.current = list;
    const socket = await loadPage();
    act(() => socket.snapshot(snapshot));
    expect(refetched()).toEqual({
      ...all,
      projectLists: snapshot.length,
    });
  });

  it("still drops a workspace the first snapshot leaves out", async () => {
    const socket = await loadPage();
    act(() => socket.snapshot(["w1"]));
    // A cache under the removed workspace is evicted without any refetch
    // being skipped: the sets differ, so everything refreshes.
    expect(refetched().signals).toContain("$listOrg");
    expect(client.removeQueries).toHaveBeenCalled();
  });
});
