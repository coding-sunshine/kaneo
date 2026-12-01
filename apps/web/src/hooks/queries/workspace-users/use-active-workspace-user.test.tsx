import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { useGetActiveWorkspaceUser } from "./use-active-workspace-user";
import { useGetActiveWorkspaceUsers } from "./use-get-active-workspace-users";
import useGetWorkspaceUsers from "./use-get-workspace-users";

const { listMembers } = vi.hoisted(() => ({ listMembers: vi.fn() }));

vi.mock("@/lib/auth-client", () => ({
  authClient: { organization: { listMembers } },
}));
vi.mock("@/components/providers/auth-provider/hooks/use-auth", () => ({
  default: () => ({ user: { id: "u2" } }),
}));
vi.mock("@/hooks/queries/workspace/use-active-workspace", () => ({
  default: () => ({ data: { id: "w1" } }),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("active workspace member", () => {
  it("shares one member list with the workspace users query and raises no org refresh", async () => {
    listMembers.mockResolvedValue({
      data: {
        members: [
          { userId: "u1", role: "owner" },
          { userId: "u2", role: "member" },
        ],
        total: 2,
      },
      error: null,
    });
    const queryClient = new QueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(
      () => ({
        me: useGetActiveWorkspaceUser(),
        all: useGetActiveWorkspaceUsers("w1"),
      }),
      { wrapper },
    );

    await waitFor(() =>
      expect(result.current.me.data).toEqual({ userId: "u2", role: "member" }),
    );
    expect(result.current.all.data).toMatchObject({ total: 2 });
    expect(listMembers).toHaveBeenCalledOnce();
    // A read must not toggle better-auth's active-organization signal, which
    // would refetch the full organization.
    expect(listMembers.mock.calls[0][0]).toMatchObject({
      query: { organizationId: "w1" },
      fetchOptions: { disableSignal: true },
    });
  });

  it("serves the settings member list from the same request", async () => {
    const members = [
      { userId: "u1", role: "owner" },
      { userId: "u2", role: "member" },
    ];
    listMembers.mockResolvedValue({
      data: { members, total: 2 },
      error: null,
    });
    const queryClient = new QueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(
      () => ({
        all: useGetActiveWorkspaceUsers("w1"),
        list: useGetWorkspaceUsers({ workspaceId: "w1", limit: 100 }),
      }),
      { wrapper },
    );

    await waitFor(() => expect(result.current.list.data).toEqual(members));
    expect(result.current.all.data).toMatchObject({ total: 2 });
    expect(listMembers).toHaveBeenCalledOnce();
  });
});
