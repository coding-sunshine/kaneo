import { cleanup, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import type { DocumentTabKey } from "@/components/documents/document-tab";
import { LibraryRail } from "./library-rail";

vi.mock("react-i18next", async () => {
  const en = (await import("../../../../../i18n/en-US.json")).default as Record<
    string,
    unknown
  >;
  const t = (key: string) => {
    const [ns, path] = key.split(":");
    let found: unknown = en[ns];
    for (const part of (path ?? "").split(".")) {
      found = (found as Record<string, unknown> | undefined)?.[part];
    }
    return typeof found === "string" ? found : key;
  };
  return {
    useTranslation: () => ({ t }),
    initReactI18next: { type: "3rdParty", init: () => {} },
  };
});
vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    to,
    params,
    ...rest
  }: {
    children: ReactNode;
    to: string;
    params: Record<string, string>;
  } & Record<string, unknown>) => (
    <a
      href={to.replace(/\$(\w+)/g, (_, name) => params[name])}
      aria-current={rest["aria-current"] as "page" | undefined}
    >
      {children}
    </a>
  ),
}));

const VIEWS = [
  "Folders",
  "Recent",
  "Favorites",
  "My documents",
  "Shared with me",
  "Not yet filed",
  "Inbox",
  "Needs review",
  "All files",
  "Issue files",
  "Trash",
];

const show = (value: DocumentTabKey) =>
  render(<LibraryRail workspaceId="w1" value={value} />);

afterEach(cleanup);

describe("LibraryRail", () => {
  it("is a navigation named Library views with a link for every view", () => {
    show("folders");
    const nav = screen.getByRole("navigation", { name: "Library views" });
    const names = within(nav)
      .getAllByRole("link")
      .map((link) => link.textContent);
    expect(names).toEqual(VIEWS);
  });

  it("links each view to its own address", () => {
    show("folders");
    const href = (name: string) =>
      screen.getByRole("link", { name }).getAttribute("href");
    expect(href("Trash")).toBe("/dashboard/workspace/w1/documents/trash");
    expect(href("Folders")).toBe("/dashboard/workspace/w1/documents/folders");
    expect(href("Recent")).toBe("/dashboard/workspace/w1/documents");
  });

  it.each([
    ["trash", "Trash"],
    ["recent", "Recent"],
    ["needsReview", "Needs review"],
  ] as const)(
    "marks only the current view (%s) as the current page",
    (value, name) => {
      show(value);
      const current = screen
        .getAllByRole("link")
        .filter((link) => link.getAttribute("aria-current") === "page");
      expect(current.map((link) => link.textContent)).toEqual([name]);
    },
  );
});
