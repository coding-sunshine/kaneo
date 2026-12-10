import { afterEach, describe, expect, it } from "vite-plus/test";
import { getClientUrl } from "./client-url";

const original = process.env.KANEO_CLIENT_URL;
afterEach(() => {
  if (original === undefined) delete process.env.KANEO_CLIENT_URL;
  else process.env.KANEO_CLIENT_URL = original;
});

describe("getClientUrl", () => {
  it("trims trailing slashes", () => {
    process.env.KANEO_CLIENT_URL = "https://work.example.com//";
    expect(getClientUrl()).toBe("https://work.example.com");
  });

  it("falls back to the local dev web app", () => {
    delete process.env.KANEO_CLIENT_URL;
    expect(getClientUrl()).toBe("http://localhost:5173");
  });
});
