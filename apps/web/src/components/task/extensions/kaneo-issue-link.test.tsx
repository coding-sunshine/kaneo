import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { Extension } from "@tiptap/core";
import TaskItem from "@tiptap/extension-task-item";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import CommentEditor from "@/components/activity/comment-editor";

const mocks = vi.hoisted(() => ({
  // A stable t: the editor is rebuilt whenever t changes.
  t: (key: string) => key,
  getTask: vi.fn(),
  getProject: vi.fn(),
}));

function inert(name: string) {
  return Extension.create({ name });
}

vi.mock("@/fetchers/task/get-task", () => ({ default: mocks.getTask }));
vi.mock("@/fetchers/project/get-project", () => ({
  default: mocks.getProject,
}));
vi.mock("@/components/task/extensions/shiki-code-block", () => ({
  ShikiCodeBlock: inert("shikiCodeBlockStub"),
}));
vi.mock("@/components/task/extensions/mermaid-block", () => ({
  MermaidBlock: inert("mermaidBlockStub"),
}));
vi.mock("@/components/task/extensions/embed-block", () => ({
  EmbedBlock: inert("embedBlockStub"),
}));
vi.mock("@/components/task/extensions/attachment-card", () => ({
  AttachmentCard: inert("attachmentCardStub"),
}));
vi.mock("@/components/task/extensions/mention-suggestion", () => ({
  MentionSuggestion: inert("mentionSuggestionStub"),
}));
vi.mock("@/components/task/extensions/task-item-with-checkbox", () => ({
  TaskItemWithCheckbox: TaskItem,
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: mocks.t }),
  initReactI18next: { type: "3rdParty", init: () => {} },
}));
vi.mock("@/hooks/queries/workspace/use-active-workspace", () => ({
  default: () => ({ data: undefined }),
}));
vi.mock(
  "@/hooks/queries/workspace-users/use-get-active-workspace-users",
  () => ({
    useGetActiveWorkspaceUsers: () => ({ data: undefined }),
  }),
);
vi.mock("@/hooks/queries/workspace-users/use-get-project-members", () => ({
  default: () => ({ data: undefined }),
}));
vi.mock("@/lib/toast", () => ({
  toast: { error: vi.fn(), success: vi.fn(), loading: vi.fn() },
}));
vi.mock("@/lib/upload-task-image", () => ({ uploadTaskImage: vi.fn() }));
vi.mock("@/lib/shiki-highlighter", () => ({
  getSharedShikiHighlighter: () => new Promise(() => {}),
}));

const link = (projectId: string, taskId: string, key: string) =>
  `<kaneo-issue-link url="http://localhost:5173/dashboard/workspace/w1/project/${projectId}/task/${taskId}" issue-key="${key}" task-id="${taskId}"></kaneo-issue-link>`;

// The body a weekly digest posts: references only, no titles.
const DIGEST = [
  "## Shipped",
  `- ${link("web", "t1", "WEB-3")} — Live for all teams`,
  "",
  "## At risk",
  `- ${link("x", "t2", "X-7")}`,
].join("\n");

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("KaneoIssueLink in a posted update", () => {
  it("shows the title of a ticket the reader can open and a placeholder for one they cannot", async () => {
    mocks.getTask.mockImplementation(async (id: string) => {
      if (id === "t1") return { id: "t1", title: "Search ships", number: 3 };
      throw new Error("You do not have access");
    });
    mocks.getProject.mockImplementation(async ({ id }: { id: string }) => {
      if (id === "web") return { id, slug: "web" };
      throw new Error("You do not have access");
    });
    const { container } = render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <CommentEditor value={DIGEST} readOnly />
      </QueryClientProvider>,
    );

    expect(await screen.findByText("Search ships")).toBeTruthy();
    expect(await screen.findByText("tasks:entity.unavailable")).toBeTruthy();
    const chips = [...container.querySelectorAll(".kaneo-issue-link-chip")];
    expect(chips.map((chip) => chip.textContent)).toEqual([
      "WEB-3Search ships",
      "X-7tasks:entity.unavailable",
    ]);
    expect(mocks.getTask).toHaveBeenCalledWith("t2");
  });

  it("reuses the task and project the page already loaded", async () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(["task", "t1"], {
      id: "t1",
      title: "Search ships",
      number: 3,
    });
    queryClient.setQueryData(["projects", "w1", "web"], {
      id: "web",
      slug: "web",
    });
    render(
      <QueryClientProvider client={queryClient}>
        <CommentEditor value={link("web", "t1", "WEB-3")} readOnly />
      </QueryClientProvider>,
    );

    expect(await screen.findByText("Search ships")).toBeTruthy();
    expect(mocks.getTask).not.toHaveBeenCalled();
    expect(mocks.getProject).not.toHaveBeenCalled();
  });
});
