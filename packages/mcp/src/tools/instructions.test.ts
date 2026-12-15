import { describe, expect, it } from "vite-plus/test";
import { SERVER_INSTRUCTIONS } from "./instructions.js";

describe("SERVER_INSTRUCTIONS", () => {
  it("puts the routing rules in the first 512 characters", () => {
    const head = SERVER_INSTRUCTIONS.slice(0, 512);
    for (const term of [
      "get_my_day",
      "search",
      "fetch",
      "file param",
      "get_current",
    ]) {
      expect(head).toContain(term);
    }
  });

  it("routes what is new and who needs the person to get_my_day in the head", () => {
    const head = SERVER_INSTRUCTIONS.slice(0, 512);
    expect(head).toMatch(/what is new.*anyone needs them.*get_my_day/);
  });

  it("keeps the order: what Kaneo is, plate, search/fetch, file, get_current", () => {
    const at = (s: string) => SERVER_INSTRUCTIONS.indexOf(s);
    const order = [
      "work tracker",
      "get_my_day",
      "search",
      "fetch",
      "file param",
      "get_current",
    ].map(at);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(order.every((i) => i >= 0)).toBe(true);
  });

  it("stays at or below 1400 characters and keeps the decided-document rule", () => {
    expect(SERVER_INSTRUCTIONS.length).toBeLessThanOrEqual(1400);
    expect(SERVER_INSTRUCTIONS).toContain(
      "Only a topic's current document is decided",
    );
  });
});
