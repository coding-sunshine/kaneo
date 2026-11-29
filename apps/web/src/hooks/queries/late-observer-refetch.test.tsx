import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { useGetBilling } from "./billing/use-get-billing";
import useGetProjects from "./project/use-get-projects";

const { getBilling, getProjects } = vi.hoisted(() => ({
  getBilling: vi.fn(),
  getProjects: vi.fn(),
}));
vi.mock("@/fetchers/billing/get-billing", () => ({ getBilling }));
vi.mock("@/fetchers/project/get-projects", () => ({ default: getProjects }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

// Home reads the workspace from the route and fetches at once; the sidebar
// learns the workspace id a moment later from better-auth. That second
// observer must reuse the answer instead of fetching it again.
describe("a sidebar observer that learns the workspace late", () => {
  const wrapper = (client: QueryClient) =>
    function Wrapper({ children }: { children: ReactNode }) {
      return (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      );
    };

  it("reuses billing the page just loaded", async () => {
    getBilling.mockResolvedValue({ plan: null });
    const client = new QueryClient();
    const home = renderHook(() => useGetBilling("w1"), {
      wrapper: wrapper(client),
    });
    await waitFor(() => expect(home.result.current.isSuccess).toBe(true));
    const sidebar = renderHook(({ id }) => useGetBilling(id), {
      wrapper: wrapper(client),
      initialProps: { id: undefined as string | undefined },
    });
    sidebar.rerender({ id: "w1" });
    expect(sidebar.result.current.data).toEqual({ plan: null });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(getBilling).toHaveBeenCalledOnce();
  });

  it("reuses the project list the page just loaded", async () => {
    getProjects.mockResolvedValue([]);
    const client = new QueryClient();
    const home = renderHook(() => useGetProjects({ workspaceId: "w1" }, true), {
      wrapper: wrapper(client),
    });
    await waitFor(() => expect(home.result.current.isSuccess).toBe(true));
    const sidebar = renderHook(
      ({ id }) => useGetProjects({ workspaceId: id || "" }, true),
      {
        wrapper: wrapper(client),
        initialProps: { id: undefined as string | undefined },
      },
    );
    sidebar.rerender({ id: "w1" });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(getProjects).toHaveBeenCalledOnce();
  });

  it("reuses the list for a view that asks without live refresh", async () => {
    getProjects.mockResolvedValue([]);
    const client = new QueryClient();
    const home = renderHook(() => useGetProjects({ workspaceId: "w1" }, true), {
      wrapper: wrapper(client),
    });
    await waitFor(() => expect(home.result.current.isSuccess).toBe(true));
    const shortcuts = renderHook(
      ({ id }) => useGetProjects({ workspaceId: id || "" }),
      {
        wrapper: wrapper(client),
        initialProps: { id: undefined as string | undefined },
      },
    );
    shortcuts.rerender({ id: "w1" });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(getProjects).toHaveBeenCalledOnce();
  });

  it("reuses a just-loaded project list when the sidebar mounts after it", async () => {
    getProjects.mockResolvedValue([]);
    const client = new QueryClient();
    const home = renderHook(() => useGetProjects({ workspaceId: "w1" }, true), {
      wrapper: wrapper(client),
    });
    await waitFor(() => expect(home.result.current.isSuccess).toBe(true));
    renderHook(() => useGetProjects({ workspaceId: "w1" }, true), {
      wrapper: wrapper(client),
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(getProjects).toHaveBeenCalledOnce();
  });

  it("still refreshes an older project list when a view mounts", async () => {
    getProjects.mockResolvedValue([]);
    const client = new QueryClient();
    const home = renderHook(() => useGetProjects({ workspaceId: "w1" }, true), {
      wrapper: wrapper(client),
    });
    await waitFor(() => expect(home.result.current.isSuccess).toBe(true));
    const query = client.getQueryCache().find({ queryKey: ["projects", "w1"] });
    query?.setState({ dataUpdatedAt: Date.now() - 60_000 });
    renderHook(() => useGetProjects({ workspaceId: "w1" }, true), {
      wrapper: wrapper(client),
    });
    await waitFor(() => expect(getProjects).toHaveBeenCalledTimes(2));
  });
});
