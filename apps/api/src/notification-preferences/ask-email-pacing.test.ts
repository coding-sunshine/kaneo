import { describe, expect, it } from "vite-plus/test";
import { isPressing, localDate, mayEmailNow } from "./ask-email-pacing";

const now = new Date("2026-03-10T23:30:00.000Z");
const plain = { priority: "low", dueDate: null, neededBy: null };

describe("ask email pacing", () => {
  it("sends when nothing was emailed or the last email is over an hour old", () => {
    expect(mayEmailNow([plain], null, now, null)).toBe(true);
    expect(
      mayEmailNow([plain], new Date(now.getTime() - 61 * 60_000), now, null),
    ).toBe(true);
  });

  it("holds a second email within the hour", () => {
    expect(
      mayEmailNow([plain], new Date(now.getTime() - 30 * 60_000), now, null),
    ).toBe(false);
  });

  it("lets urgent, due-today and overdue items through", () => {
    const recent = new Date(now.getTime() - 60_000);
    expect(
      mayEmailNow([{ ...plain, priority: "urgent" }], recent, now, null),
    ).toBe(true);
    expect(
      mayEmailNow([{ ...plain, neededBy: "2026-03-10" }], recent, now, null),
    ).toBe(true);
    expect(
      mayEmailNow(
        [{ ...plain, dueDate: new Date("2026-03-01T00:00:00Z") }],
        recent,
        now,
        null,
      ),
    ).toBe(true);
    expect(
      mayEmailNow([{ ...plain, neededBy: "2026-03-12" }], recent, now, null),
    ).toBe(false);
  });

  it("reads today in the person's time zone, and falls back to UTC", () => {
    expect(localDate(now, "Asia/Tokyo")).toBe("2026-03-11");
    expect(localDate(now, "Nowhere/Land")).toBe("2026-03-10");
    expect(
      isPressing({ ...plain, neededBy: "2026-03-11" }, now, "Asia/Tokyo"),
    ).toBe(true);
    expect(isPressing({ ...plain, neededBy: "2026-03-11" }, now, null)).toBe(
      false,
    );
  });

  it("lets a pressing item skip the hour only if its resource was not emailed in the last day", () => {
    const recent = new Date(now.getTime() - 60_000);
    const urgent = { ...plain, priority: "urgent", resourceId: "t1" };
    expect(mayEmailNow([urgent], recent, now, null, new Set(["t1"]))).toBe(
      false,
    );
    expect(mayEmailNow([urgent], recent, now, null, new Set(["t2"]))).toBe(
      true,
    );
    expect(
      mayEmailNow(
        [urgent, { ...urgent, resourceId: "t2" }],
        recent,
        now,
        null,
        new Set(["t1"]),
      ),
    ).toBe(true);
  });
});
