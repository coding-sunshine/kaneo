import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import type Task from "@/types/task";
import TaskAssigneePopover from "./task-assignee-popover";

const can = vi.hoisted(() => ({ assign: false }));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/hooks/use-workspace-permission", () => ({
  useWorkspacePermission: () => ({ canAssignTasks: () => can.assign }),
}));
vi.mock("@/hooks/mutations/task/use-update-task-assignee", () => ({
  useUpdateTaskAssignee: () => ({ mutateAsync: vi.fn() }),
}));
vi.mock("@/hooks/queries/workspace-users/use-get-project-members", () => ({
  default: () => ({ data: [{ id: "u-1", name: "Ada" }] }),
}));

const task = { id: "t-1", projectId: "p-1", userId: null } as Task;
const show = () =>
  render(
    <TaskAssigneePopover task={task} workspaceId="ws-1">
      <button type="button">Unassigned</button>
    </TaskAssigneePopover>,
  );

describe("TaskAssigneePopover", () => {
  afterEach(() => {
    cleanup();
    can.assign = false;
  });

  it("says why to someone whose role cannot assign, and offers no people", async () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Unassigned" }));
    expect(
      await screen.findByText("tasks:popover.assignee.notAllowed"),
    ).toBeTruthy();
    expect(screen.queryByText("Ada")).toBeNull();
  });

  it("lists people to someone who can assign", async () => {
    can.assign = true;
    show();
    fireEvent.click(screen.getByRole("button", { name: "Unassigned" }));
    expect(await screen.findByText("Ada")).toBeTruthy();
    expect(screen.queryByText("tasks:popover.assignee.notAllowed")).toBeNull();
  });
});
