import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { TaskFacts } from "./task-facts";

const mocks = vi.hoisted(() => ({ getTaskFacts: vi.fn() }));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
  initReactI18next: { type: "3rdParty", init: () => {} },
}));
vi.mock("@/fetchers/topic/task-facts", () => ({
  getTaskFacts: mocks.getTaskFacts,
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({
    params,
    children,
    className,
  }: {
    params: Record<string, string>;
    children: ReactNode;
    className?: string;
  }) => (
    <a href={`/topic/${params.topicId}`} className={className}>
      {children}
    </a>
  ),
}));

const P = "navigation:documents.taskFacts";

const fact = (over: Record<string, unknown> = {}) => ({
  id: "f1",
  slot: "s1",
  slotName: "Owner",
  value: "Darryl",
  quote: "Darryl owns this",
  topic: { id: "topic-1", name: "Constitutional coverage" },
  file: null,
  onTopic: false,
  ...over,
});

const show = () =>
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <TaskFacts workspaceId="ws" taskId="task-1" />
    </QueryClientProvider>,
  );

describe("TaskFacts", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("renders nothing when the issue has no facts", async () => {
    mocks.getTaskFacts.mockResolvedValue({ facts: [] });
    show();
    await vi.waitFor(() =>
      expect(mocks.getTaskFacts).toHaveBeenCalledWith("ws", "task-1"),
    );
    expect(screen.queryByText(`${P}.title`)).toBeNull();
  });

  it("lists each fact under a link to its topic, with whether the issue is on it", async () => {
    mocks.getTaskFacts.mockResolvedValue({
      facts: [
        fact(),
        fact({
          id: "f2",
          slotName: "Due",
          value: "5 March",
          quote: "due on 5 March",
          file: { id: "a1", filename: "plan.pdf" },
        }),
        fact({
          id: "f3",
          slotName: "Budget",
          value: "40",
          quote: "40 USD",
          topic: { id: "topic-2", name: "Launch plan" },
          onTopic: true,
        }),
      ],
    });
    show();
    expect(await screen.findByText(`${P}.title`)).toBeTruthy();
    const coverage = screen.getByRole("link", {
      name: "Constitutional coverage",
    });
    expect(coverage.getAttribute("href")).toBe("/topic/topic-1");
    expect(screen.getAllByRole("link")).toHaveLength(2);
    expect(screen.getByText("Owner")).toBeTruthy();
    expect(screen.getByText("Darryl")).toBeTruthy();
    expect(screen.getByText("Darryl owns this")).toBeTruthy();
    expect(screen.getByText(`${P}.inFile`)).toBeTruthy();
    expect(screen.getByText(`${P}.notOnTopic`)).toBeTruthy();
    expect(screen.getByText(`${P}.onTopic`)).toBeTruthy();
  });

  it("says so when the facts cannot be loaded", async () => {
    mocks.getTaskFacts.mockRejectedValue(new Error("boom"));
    show();
    expect(await screen.findByText(`${P}.loadFailed`)).toBeTruthy();
  });
});
