import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import useGetTask from "./use-get-task";

const mocks = vi.hoisted(() => ({ getTask: vi.fn() }));

vi.mock("@/fetchers/task/get-task", () => ({ default: mocks.getTask }));

// The app's client turns refetch-on-mount off by default.
const appClient = () =>
  new QueryClient({
    defaultOptions: {
      queries: { refetchOnMount: false, refetchOnWindowFocus: false },
    },
  });

const wrapperFor =
  (queryClient: QueryClient) =>
  ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("useGetTask", () => {
  it("serves a consumer that mounts later from the fresh task", async () => {
    mocks.getTask.mockResolvedValue({ id: "t1", title: "One" });
    const wrapper = wrapperFor(appClient());
    const first = renderHook(() => useGetTask("t1"), { wrapper });
    await waitFor(() => expect(first.result.current.isSuccess).toBe(true));

    const second = renderHook(() => useGetTask("t1"), { wrapper });

    expect(second.result.current.data).toEqual({ id: "t1", title: "One" });
    expect(mocks.getTask).toHaveBeenCalledOnce();
  });

  it("refetches on mount once a realtime event invalidated the task", async () => {
    mocks.getTask.mockResolvedValue({ id: "t1", title: "One" });
    const queryClient = appClient();
    const wrapper = wrapperFor(queryClient);
    const first = renderHook(() => useGetTask("t1"), { wrapper });
    await waitFor(() => expect(first.result.current.isSuccess).toBe(true));
    first.unmount();

    await queryClient.invalidateQueries({ queryKey: ["task", "t1"] });
    mocks.getTask.mockResolvedValue({ id: "t1", title: "Two" });
    const second = renderHook(() => useGetTask("t1"), { wrapper });

    await waitFor(() =>
      expect(second.result.current.data).toEqual({ id: "t1", title: "Two" }),
    );
    expect(mocks.getTask).toHaveBeenCalledTimes(2);
  });
});
