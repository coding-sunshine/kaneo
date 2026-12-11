import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { QueryChipsBar } from "./query-chips-bar";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, o?: { value?: string }) =>
      o?.value ? `${key}:${o.value}` : key,
  }),
  initReactI18next: { type: "3rdParty", init: () => {} },
}));

afterEach(cleanup);

describe("QueryChipsBar", () => {
  it("renders nothing without chips", () => {
    const { container } = render(
      <QueryChipsBar chips={[]} onRemove={vi.fn()} />,
    );
    expect(container.textContent).toBe("");
  });

  it("removes a chip on click and gives dates no remove button", () => {
    const onRemove = vi.fn();
    const status = {
      id: "status:done",
      kind: "status",
      value: "done",
      removable: true,
    } as const;
    const since = {
      id: "since:2026-12-01",
      kind: "since",
      value: "2026-12-01",
      removable: false,
    } as const;
    render(<QueryChipsBar chips={[status, since]} onRemove={onRemove} />);
    expect(screen.getByText("status:done")).toBeInTheDocument();
    expect(screen.getAllByRole("button")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button"));
    expect(onRemove).toHaveBeenCalledWith(status);
  });
});
