import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { useFilingProposals } from "./use-filing-proposals";

const mocks = vi.hoisted(() => ({ proposeFiling: vi.fn() }));

vi.mock("@/fetchers/library/library", () => ({
  proposeFiling: mocks.proposeFiling,
}));

const none = { title: null, folder: null, topic: null };
const a = { id: "a", title: "A" };
const b = { id: "b", title: "B" };
const c = { id: "c", title: "C" };

describe("useFilingProposals", () => {
  afterEach(() => vi.clearAllMocks());

  it("keeps only pages with a title, folder or topic proposed", async () => {
    mocks.proposeFiling
      .mockResolvedValueOnce({ ...none, title: "New A" })
      .mockResolvedValueOnce(none)
      .mockResolvedValueOnce({
        ...none,
        topic: { id: "t1", name: "Pricing" },
      });
    const { result } = renderHook(() => useFilingProposals("ws-1"));
    await act(() => result.current.propose([a, b, c]));
    expect(result.current.proposals.map((p) => p.page.id)).toEqual(["a", "c"]);
    expect(mocks.proposeFiling).toHaveBeenCalledWith("ws-1", "a");
  });

  it("adds a folder-only proposal", async () => {
    mocks.proposeFiling.mockResolvedValueOnce({
      ...none,
      folder: { id: "f1", title: "Specs" },
    });
    const { result } = renderHook(() => useFilingProposals("ws-1"));
    await act(() => result.current.propose([a]));
    expect(result.current.proposals).toHaveLength(1);
  });

  it("adds nothing and does not throw when the proposal request fails", async () => {
    mocks.proposeFiling.mockRejectedValue(new Error("404"));
    const { result } = renderHook(() => useFilingProposals("ws-1"));
    await act(async () => {
      await expect(result.current.propose([a, b])).resolves.toBeUndefined();
    });
    expect(result.current.proposals).toEqual([]);
  });

  it("removes a page when it is settled", async () => {
    mocks.proposeFiling.mockResolvedValue({ ...none, title: "New" });
    const { result } = renderHook(() => useFilingProposals("ws-1"));
    await act(() => result.current.propose([a, b]));
    expect(result.current.proposals).toHaveLength(2);
    act(() => result.current.settle("a"));
    expect(result.current.proposals.map((p) => p.page.id)).toEqual(["b"]);
  });
});
