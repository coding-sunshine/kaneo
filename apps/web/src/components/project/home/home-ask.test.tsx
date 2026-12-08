import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";
import { HomeAsk } from "./home-ask";

const mocks = vi.hoisted(() => ({
  hasAgent: vi.fn(),
  mutate: vi.fn(),
}));

vi.mock("@/hooks/queries/agent/use-agent", () => ({
  useHasAgent: mocks.hasAgent,
  useAgentChat: () => ({ data: undefined }),
}));

vi.mock("@/hooks/mutations/agent/use-agent-mutations", () => ({
  useSendMessage: () => ({
    mutate: mocks.mutate,
    isPending: false,
    live: { messages: [], text: "" },
  }),
}));

vi.mock("@/components/agent/agent-transcript", () => ({
  AgentTranscript: () => <div data-testid="transcript" />,
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock("@/lib/toast", () => ({ toast: { error: vi.fn() } }));

beforeEach(() => mocks.hasAgent.mockReturnValue(true));
afterEach(() => {
  cleanup();
  mocks.mutate.mockReset();
});

const starter = "navigation:teamHome.ask.starterAttention";

describe("HomeAsk", () => {
  it("renders nothing without an agent", () => {
    mocks.hasAgent.mockReturnValue(false);
    const { container } = render(<HomeAsk workspaceId="w1" projectId="p1" />);
    expect(container.innerHTML).toBe("");
  });

  it("sends nothing on mount", () => {
    render(<HomeAsk workspaceId="w1" projectId="p1" />);
    expect(mocks.mutate).not.toHaveBeenCalled();
  });

  it("sends a starter with the team", () => {
    render(<HomeAsk workspaceId="w1" projectId="p1" />);
    fireEvent.click(screen.getByText(starter));
    expect(mocks.mutate.mock.calls[0][0]).toEqual({
      chatId: undefined,
      message: starter,
      projectId: "p1",
    });
  });

  it("keeps the chat after a reply and offers to open it in Agent", () => {
    render(<HomeAsk workspaceId="w1" projectId="p1" />);
    expect(
      screen.queryByText("navigation:teamHome.ask.openInAgent"),
    ).toBeNull();
    fireEvent.click(screen.getByText(starter));
    const options = mocks.mutate.mock.calls[0][1];
    options.onSuccess({ chatId: "c1" });
    options.onSettled();
    const box = screen.getByPlaceholderText(
      "navigation:teamHome.ask.placeholder",
    );
    fireEvent.change(box, { target: { value: "and now?" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(mocks.mutate.mock.calls.at(-1)?.[0]).toEqual({
      chatId: "c1",
      message: "and now?",
      projectId: "p1",
    });
    expect(
      screen.getByText("navigation:teamHome.ask.openInAgent"),
    ).toBeTruthy();
  });
});
