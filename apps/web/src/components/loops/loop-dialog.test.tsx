import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import "@/lib/i18n";
import { LoopDialog } from "./loop-dialog";

vi.mock("@/hooks/mutations/loop/use-loop-mutations", () => ({
  useLoopMutations: () => ({
    create: { mutate: vi.fn(), isPending: false },
    update: { mutate: vi.fn(), isPending: false },
  }),
}));
vi.mock("@/hooks/queries/project/use-get-projects", () => ({
  default: () => ({ data: [] }),
}));
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const draft = {
  name: "",
  instructions: "",
  trigger: "schedule" as const,
  frequency: "daily" as const,
  projectId: null,
  actions: [],
};

describe("LoopDialog chips", () => {
  afterEach(cleanup);

  it("marks a toggled action chip as pressed with a selected style", () => {
    render(<LoopDialog workspaceId="ws" draft={draft} onClose={vi.fn()} />);
    const chips = screen
      .getAllByRole("button")
      .filter((el) => el.hasAttribute("aria-pressed"));
    expect(chips.length).toBeGreaterThan(1);
    const [first, second] = chips;
    fireEvent.click(first);

    expect(first.getAttribute("aria-pressed")).toBe("true");
    expect(first.className).toContain("bg-primary/10");
    expect(second.getAttribute("aria-pressed")).toBe("false");
    expect(second.className).not.toContain("bg-primary/10");
  });

  it("marks the selected trigger chip with the same selected style", () => {
    render(<LoopDialog workspaceId="ws" draft={draft} onClose={vi.fn()} />);
    const radios = screen.getAllByRole("radio");
    const selected = radios.filter(
      (el) => el.getAttribute("aria-checked") === "true",
    );
    expect(selected).toHaveLength(1);
    expect(selected[0].className).toContain("bg-primary/10");
    for (const radio of radios.filter((el) => el !== selected[0])) {
      expect(radio.className).not.toContain("bg-primary/10");
    }
  });
});
