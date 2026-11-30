import { describe, expect, it } from "vite-plus/test";

import { threadRoute } from "./thread-route";

describe("threadRoute", () => {
  it("opens the thread of a message that has replies", () => {
    expect(threadRoute({ id: "m1", replyCount: 2 }, "c1", "w1")).toEqual({
      pathname: "/chat/thread",
      params: { channelId: "c1", workspaceId: "w1", messageId: "m1" },
    });
  });

  it("opens nothing for a message without replies", () => {
    expect(threadRoute({ id: "m1", replyCount: 0 }, "c1", "w1")).toBeNull();
    expect(threadRoute({ id: "m1" }, "c1", "w1")).toBeNull();
  });
});
