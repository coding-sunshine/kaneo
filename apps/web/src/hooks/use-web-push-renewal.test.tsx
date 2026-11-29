import { cleanup, renderHook, waitFor } from "@testing-library/react";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";
import { useWebPushRenewal } from "./use-web-push-renewal";

const { auth, registerWebPush } = vi.hoisted(() => ({
  auth: { sessionId: null as string | null },
  registerWebPush: vi.fn(),
}));
vi.mock("@/lib/auth-client", () => ({
  authClient: {
    useSession: () => ({
      data: auth.sessionId
        ? { user: { id: "user-a" }, session: { id: auth.sessionId } }
        : null,
    }),
  },
}));
vi.mock("@/fetchers/push/register-web-push", () => ({
  default: registerWebPush,
}));

const subscriptionJson = {
  endpoint: "https://push.example.test/browser-1",
  keys: { p256dh: "p256dh", auth: "auth" },
};
const getSubscription = vi.fn();
const subscribe = vi.fn();
const requestPermission = vi.fn();
let sessionCounter = 0;
// The renewal is remembered per sign-in, so each test signs in afresh.
const signIn = () => {
  sessionCounter += 1;
  auth.sessionId = `session-${sessionCounter}`;
};
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("useWebPushRenewal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    registerWebPush.mockResolvedValue({ delivering: true });
    getSubscription.mockResolvedValue({ toJSON: () => subscriptionJson });
    vi.stubGlobal("PushManager", class {});
    vi.stubGlobal("Notification", {
      permission: "granted",
      requestPermission,
    });
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: {
        ready: Promise.resolve({
          pushManager: { getSubscription, subscribe },
        }),
      },
    });
    signIn();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("registers this browser's subscription with the current sign-in once", async () => {
    const { rerender, unmount } = renderHook(useWebPushRenewal);
    await waitFor(() =>
      expect(registerWebPush).toHaveBeenCalledExactlyOnceWith(subscriptionJson),
    );
    rerender();
    unmount();
    renderHook(useWebPushRenewal);
    await flush();
    expect(registerWebPush).toHaveBeenCalledTimes(1);
    expect(requestPermission).not.toHaveBeenCalled();
    expect(subscribe).not.toHaveBeenCalled();
  });

  it("registers again after signing in again without a page load", async () => {
    const { rerender } = renderHook(useWebPushRenewal);
    await waitFor(() => expect(registerWebPush).toHaveBeenCalledTimes(1));
    auth.sessionId = null;
    rerender();
    signIn();
    rerender();
    await waitFor(() => expect(registerWebPush).toHaveBeenCalledTimes(2));
  });

  it("registers nothing when signed out, without permission, or without a subscription", async () => {
    auth.sessionId = null;
    renderHook(useWebPushRenewal);
    await flush();

    signIn();
    vi.stubGlobal("Notification", { permission: "default", requestPermission });
    renderHook(useWebPushRenewal);
    await flush();

    signIn();
    vi.stubGlobal("Notification", { permission: "granted", requestPermission });
    getSubscription.mockResolvedValue(null);
    renderHook(useWebPushRenewal);
    await flush();
    await flush();

    expect(registerWebPush).not.toHaveBeenCalled();
    expect(requestPermission).not.toHaveBeenCalled();
  });

  it("swallows a failed register and tries again on the next mount", async () => {
    registerWebPush.mockRejectedValueOnce(new Error("offline"));
    const { unmount } = renderHook(useWebPushRenewal);
    await waitFor(() => expect(registerWebPush).toHaveBeenCalledTimes(1));
    await flush();
    unmount();
    renderHook(useWebPushRenewal);
    await waitFor(() => expect(registerWebPush).toHaveBeenCalledTimes(2));
  });
});
