import { readFileSync } from "node:fs";
import path from "node:path";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vite-plus/test";

const ORIGIN = "https://work.example.com";
const source = readFileSync(
  path.resolve(__dirname, "../../../public/sw.js"),
  "utf8",
);

type WindowClient = {
  url: string;
  focus: () => Promise<WindowClient>;
  navigate: (url: string) => Promise<WindowClient | null>;
};

function loadWorker(windows: WindowClient[]) {
  const listeners = new Map<string, (event: unknown) => void>();
  // Chrome lets one click focus a window or open one, not both.
  const openWindow = vi.fn(async () => {
    if (
      windows.some(
        (client) =>
          vi.isMockFunction(client.focus) && client.focus.mock.calls.length,
      )
    )
      throw new Error("Not allowed to open a window.");
    return null;
  });
  const self = {
    location: new URL(ORIGIN),
    addEventListener: (type: string, listener: (event: unknown) => void) =>
      listeners.set(type, listener),
    clients: { matchAll: async () => windows, openWindow, claim: vi.fn() },
    registration: { showNotification: vi.fn() },
    skipWaiting: vi.fn(),
  };
  runInNewContext(source, { self, URL });
  const click = async (url: string) => {
    let done: Promise<unknown> = Promise.resolve();
    listeners.get("notificationclick")?.({
      notification: { close: vi.fn(), data: { url } },
      waitUntil: (promise: Promise<unknown>) => {
        done = promise;
      },
    });
    await done;
  };
  return { click, openWindow };
}

function appWindow(navigate: WindowClient["navigate"]): WindowClient {
  const client: WindowClient = {
    url: `${ORIGIN}/dashboard`,
    focus: vi.fn(async () => client),
    navigate,
  };
  return client;
}

describe("sw.js notificationclick", () => {
  const target = "/dashboard/workspace/w1/channels/c1?messageId=m1";

  it("opens the message in a new window when the app tab is not controlled", async () => {
    const navigate = vi.fn(async () => {
      throw new TypeError("This service worker is not the client's active");
    });
    const worker = loadWorker([appWindow(navigate)]);

    await worker.click(target);

    expect(navigate).toHaveBeenCalledWith(`${ORIGIN}${target}`);
    expect(worker.openWindow).toHaveBeenCalledWith(`${ORIGIN}${target}`);
  });

  it("moves a controlled app tab to the message without opening another", async () => {
    const tab = appWindow(vi.fn(async () => tab));
    const worker = loadWorker([tab]);

    await worker.click(target);

    expect(tab.navigate).toHaveBeenCalledWith(`${ORIGIN}${target}`);
    expect(tab.focus).toHaveBeenCalled();
    expect(worker.openWindow).not.toHaveBeenCalled();
  });

  it("opens a window when no app tab is open", async () => {
    const worker = loadWorker([]);

    await worker.click(target);

    expect(worker.openWindow).toHaveBeenCalledWith(`${ORIGIN}${target}`);
  });
});
