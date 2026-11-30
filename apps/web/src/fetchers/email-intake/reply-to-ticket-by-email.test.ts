import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import replyToTicketByEmail from "./reply-to-ticket-by-email";

const mocks = vi.hoisted(() => ({ post: vi.fn() }));

vi.mock("@kaneo/libs", () => ({
  client: {
    "email-intake": { task: { ":taskId": { reply: { $post: mocks.post } } } },
  },
}));

describe("replyToTicketByEmail", () => {
  beforeEach(() => {
    mocks.post.mockReset();
  });

  it("sends the submit's Idempotency-Key with the reply", async () => {
    mocks.post.mockResolvedValue({
      ok: true,
      json: async () => ({ to: "sam@example.test", commentId: "c1" }),
    });

    await expect(
      replyToTicketByEmail("task-1", "Unplug it.", "key-1"),
    ).resolves.toEqual({ to: "sam@example.test", commentId: "c1" });
    expect(mocks.post).toHaveBeenCalledWith({
      param: { taskId: "task-1" },
      header: { "idempotency-key": "key-1" },
      json: { content: "Unplug it." },
    });
  });
});
