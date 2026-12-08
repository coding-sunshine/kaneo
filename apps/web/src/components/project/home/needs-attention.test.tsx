import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { NeedsAttention } from "./needs-attention";

const useGetAssignedTasks = vi.hoisted(() => vi.fn());

vi.mock("@/hooks/queries/task/use-get-assigned-tasks", () => ({
  default: useGetAssignedTasks,
}));

vi.mock("@/components/my-work/assigned-task-row", () => ({
  AssignedTaskRow: ({ task }: { task: { title: string } }) => (
    <div data-testid="row">{task.title}</div>
  ),
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

afterEach(() => {
  cleanup();
  useGetAssignedTasks.mockReset();
});

const task = (id: string) => ({ id, title: `Task ${id}` });
const result = (tasks: ReturnType<typeof task>[], total = tasks.length) => ({
  data: { tasks, total },
  isLoading: false,
  isError: false,
});

function mockTabs(assigned: unknown, review: unknown) {
  useGetAssignedTasks.mockImplementation(
    (_w: string, _c: boolean, tab: string) =>
      tab === "review" ? review : assigned,
  );
}

describe("NeedsAttention", () => {
  it("renders assigned and review rows", () => {
    mockTabs(result([task("a1"), task("a2")]), result([task("r1")]));
    render(<NeedsAttention workspaceId="w1" projectId="p1" />);
    expect(screen.getByText("Task a1")).toBeTruthy();
    expect(screen.getByText("Task a2")).toBeTruthy();
    expect(screen.getByText("Task r1")).toBeTruthy();
    expect(
      screen.getByText("navigation:teamHome.attention.assigned"),
    ).toBeTruthy();
    expect(
      screen.getByText("navigation:teamHome.attention.review"),
    ).toBeTruthy();
  });

  it("asks for this team's tasks on both tabs", () => {
    mockTabs(result([task("a1")]), result([task("r1")]));
    render(<NeedsAttention workspaceId="w1" projectId="p1" />);
    expect(useGetAssignedTasks).toHaveBeenCalledWith(
      "w1",
      false,
      "assigned",
      "p1",
    );
    expect(useGetAssignedTasks).toHaveBeenCalledWith(
      "w1",
      false,
      "review",
      "p1",
    );
  });

  it("shows one muted line when both groups are empty", () => {
    mockTabs(result([]), result([]));
    render(<NeedsAttention workspaceId="w1" projectId="p1" />);
    expect(
      screen.getByText("navigation:teamHome.attention.empty"),
    ).toBeTruthy();
  });

  it("omits a group with no rows", () => {
    mockTabs(result([task("a1")]), result([]));
    render(<NeedsAttention workspaceId="w1" projectId="p1" />);
    expect(
      screen.queryByText("navigation:teamHome.attention.review"),
    ).toBeNull();
    expect(
      screen.queryByText("navigation:teamHome.attention.empty"),
    ).toBeNull();
  });

  it("shows 8 rows of a long group and opens the rest in place", () => {
    const many = Array.from({ length: 10 }, (_, i) => task(`m${i}`));
    mockTabs(result(many, 10), result([]));
    render(<NeedsAttention workspaceId="w1" projectId="p1" />);
    expect(screen.getAllByTestId("row")).toHaveLength(8);
    fireEvent.click(
      screen.getByRole("button", {
        name: "navigation:teamHome.attention.showAll",
      }),
    );
    expect(screen.getAllByTestId("row")).toHaveLength(10);
  });

  it("shows an error line and nothing else on failure", () => {
    const failed = { data: undefined, isLoading: false, isError: true };
    mockTabs(failed, failed);
    render(<NeedsAttention workspaceId="w1" projectId="p1" />);
    expect(
      screen.getByText("navigation:teamHome.attention.error"),
    ).toBeTruthy();
  });
});
