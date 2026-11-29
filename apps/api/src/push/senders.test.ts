import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const closes: string[] = [];
let apnsConfig: { keyId: string } | null = null;

vi.mock("./apns", () => ({
  createApnsSender: (config: { keyId: string }) => {
    const send = async () => "sent" as const;
    return Object.assign(send, { close: () => closes.push(config.keyId) });
  },
}));
vi.mock("./push-config", () => ({
  readApnsConfig: () => apnsConfig,
  readFcmConfig: () => null,
  logPushOffOnce: () => {},
}));
vi.mock("./vapid-config", () => ({ readVapidConfig: () => null }));

import { pushSender } from "./senders";

afterEach(() => {
  closes.length = 0;
});

describe("pushSender cache", () => {
  it("closes the old APNs session when the key changes", () => {
    apnsConfig = { keyId: "A" };
    const first = pushSender("ios");
    expect(pushSender("ios")).toBe(first);
    expect(closes).toEqual([]);

    apnsConfig = { keyId: "B" };
    const second = pushSender("ios");
    expect(second).not.toBe(first);
    expect(closes).toEqual(["A"]);
  });
});
