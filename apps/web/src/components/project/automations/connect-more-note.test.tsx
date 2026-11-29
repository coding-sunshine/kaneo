import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import "@/lib/i18n";
import { ConnectMoreNote } from "@/components/project/automations/connect-more-note";

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    className,
  }: {
    children?: ReactNode;
    className?: string;
  }) => (
    <a href="/integrations" className={className}>
      {children}
    </a>
  ),
}));

describe("ConnectMoreNote", () => {
  afterEach(cleanup);

  it("renders the integrations link with its visible text", () => {
    render(<ConnectMoreNote projectId="p1" providers={["GitLab"]} />);

    expect(screen.getByRole("link").textContent).toBe("Integrations");
  });
});
