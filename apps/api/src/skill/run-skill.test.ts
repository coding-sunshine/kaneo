import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  runModel: vi.fn(),
  insert: vi.fn(),
  settle: vi.fn(),
}));

vi.mock("../assist/run-model", () => ({ runModel: mocks.runModel }));
vi.mock("../database", () => ({
  default: { insert: () => ({ values: mocks.insert }) },
}));
vi.mock("../database/schema", () => ({ aiSkillRunTable: {} }));
vi.mock("../chat/controllers/load-channel", () => ({
  loadChannel: async () => ({ aiDisabled: false }),
}));
vi.mock("./skill-store", () => ({
  loadOwnSkill: async () => ({
    id: "s1",
    name: "blockers",
    prompt: "List blockers",
    projectIds: null,
  }),
}));
vi.mock("./open-projects", () => ({ openProjectIds: async () => ["p1"] }));
vi.mock("./gather-skill-sources", () => ({
  gatherSkillSources: async () => ({
    ids: new Set(["t1"]),
    commentIds: new Set<string>(),
    text: '<task id="t1">x</task>',
  }),
}));
vi.mock("./skill-cap", () => ({
  reserveSkillTokens: async () => mocks.settle,
}));
vi.mock("../agent/resolve-citations", () => ({
  resolveCitations: async (_reader: unknown, refs: { id: string }[]) => refs,
}));

import { prepareSkillRun } from "./run-skill";

const reader = { workspaceId: "w1", userId: "u1" } as never;
const answer = (content: string) =>
  mocks.runModel.mockResolvedValue({
    content,
    promptTokens: 1000,
    completionTokens: 767,
  });

describe("runSkill answer format", () => {
  beforeEach(() => vi.clearAllMocks());

  it("names the format problem for a prose answer and still records the tokens", async () => {
    answer("Here are the blockers: payments wait on the vendor.");
    const run = await prepareSkillRun(reader, "s1", "c1");
    await expect(run()).rejects.toMatchObject({
      status: 502,
      cause: { code: "answer_unreadable" },
      message: expect.stringContaining("not in the format"),
    });
    expect(mocks.settle).toHaveBeenCalledWith(1767);
    expect(mocks.insert).toHaveBeenCalledWith(
      expect.objectContaining({ promptTokens: 1000, completionTokens: 767 }),
    );
  });

  it("reads a JSON answer that the model wrapped in prose", async () => {
    answer(
      'Sure! {"bullets":[{"text":"Vendor delay","sources":["t1"]}]} Hope it helps.',
    );
    const run = await prepareSkillRun(reader, "s1", "c1");
    const result = await run();
    expect(result.bullets).toEqual([
      { text: "Vendor delay", sources: [{ kind: "task", id: "t1" }] },
    ]);
  });
});
