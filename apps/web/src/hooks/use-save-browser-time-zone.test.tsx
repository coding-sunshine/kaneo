import { cleanup, renderHook } from "@testing-library/react";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";
import {
  resetBrowserTimeZoneAttempt,
  useSaveBrowserTimeZone,
} from "./use-save-browser-time-zone";

const mutate = vi.fn();
let profile: { timeZone: string | null } | undefined;

vi.mock("@/hooks/queries/user/use-own-profile", () => ({
  default: () => ({ data: profile }),
}));
vi.mock("@/hooks/mutations/user/use-update-own-profile", () => ({
  default: () => ({ mutate }),
}));

describe("useSaveBrowserTimeZone", () => {
  beforeEach(() => {
    mutate.mockReset();
    resetBrowserTimeZoneAttempt();
  });
  afterEach(cleanup);

  it("saves the browser zone once when the profile has none", () => {
    profile = { timeZone: null };
    const { rerender } = renderHook(() => useSaveBrowserTimeZone());
    rerender();
    expect(mutate).toHaveBeenCalledTimes(1);
    expect(mutate).toHaveBeenCalledWith({
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
  });

  it("never overwrites an existing zone", () => {
    profile = { timeZone: "Asia/Tokyo" };
    renderHook(() => useSaveBrowserTimeZone());
    expect(mutate).not.toHaveBeenCalled();
  });

  it("waits for the profile to load", () => {
    profile = undefined;
    renderHook(() => useSaveBrowserTimeZone());
    expect(mutate).not.toHaveBeenCalled();
  });
});
