import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { TeamNavRow } from "./team-nav-row";

const { getTasks, getTriageCounts } = vi.hoisted(() => ({
  getTasks: vi.fn(),
  getTriageCounts: vi.fn(),
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children?: ReactNode }) => <a href="/">{children}</a>,
  useLocation: () => ({ pathname: "/dashboard/workspace/w1/home" }),
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/components/ui/sidebar", () => {
  const Pass = ({
    children,
    render: element,
  }: {
    children?: ReactNode;
    render?: ReactNode;
  }) => (
    <div>
      {element}
      {children}
    </div>
  );
  return {
    SidebarMenuButton: Pass,
    SidebarMenuSub: Pass,
    SidebarMenuSubButton: Pass,
    SidebarMenuSubItem: Pass,
    useSidebar: () => ({ isMobile: false }),
  };
});
vi.mock("@/components/team/team-menu-items", () => ({
  TeamMenuItems: () => null,
}));
vi.mock("@/fetchers/task/get-tasks", () => ({ default: getTasks }));
vi.mock("@/fetchers/task/get-triage-counts", () => ({
  default: getTriageCounts,
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function renderRows() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const row = (id: string, name: string) => (
    <TeamNavRow
      workspaceId="w1"
      project={{ id, name, icon: null }}
      isCurrent={false}
      hoverPrefetch={{ onPointerEnter: () => {}, onPointerLeave: () => {} }}
      onLeave={() => {}}
    />
  );
  render(
    <QueryClientProvider client={queryClient}>
      {row("p1", "Web")}
      {row("p2", "Api")}
    </QueryClientProvider>,
  );
  return queryClient;
}

describe("TeamNavRow triage badge", () => {
  it("shows each team's triage count from one workspace call, not by loading boards", async () => {
    getTriageCounts.mockResolvedValue({
      counts: [{ projectId: "p1", count: 3 }],
    });
    renderRows();

    expect(await screen.findByText("3")).toBeTruthy();
    // p2 has nothing in triage, so its row shows no badge.
    expect(screen.getAllByText("navigation:sidebar.triage")).toHaveLength(2);
    expect(screen.queryByText("0")).toBeNull();
    expect(getTriageCounts).toHaveBeenCalledOnce();
    expect(getTriageCounts).toHaveBeenCalledWith("w1");
    expect(getTasks).not.toHaveBeenCalled();
  });
});
