import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { resultUrl, withUrls } from "./result-url";
import type { SearchResult } from "./search-result";

const original = process.env.KANEO_CLIENT_URL;
beforeEach(() => {
  process.env.KANEO_CLIENT_URL = "https://work.example.com/";
});
afterEach(() => {
  if (original === undefined) delete process.env.KANEO_CLIENT_URL;
  else process.env.KANEO_CLIENT_URL = original;
});

const base = "https://work.example.com/dashboard/workspace/w1";

describe("resultUrl", () => {
  it("links a task to its project page", () => {
    expect(
      resultUrl({ id: "t1", type: "task", workspaceId: "w1", projectId: "p1" }),
    ).toBe(`${base}/project/p1/task/t1`);
  });

  it("links a comment to its task", () => {
    expect(
      resultUrl({
        id: "a1",
        type: "comment",
        workspaceId: "w1",
        projectId: "p1",
        taskId: "t1",
      }),
    ).toBe(`${base}/project/p1/task/t1`);
  });

  it("links documents, projects and messages", () => {
    expect(resultUrl({ id: "d1", type: "document", workspaceId: "w1" })).toBe(
      `${base}/document/d1`,
    );
    expect(resultUrl({ id: "p1", type: "project", workspaceId: "w1" })).toBe(
      `${base}/project/p1`,
    );
    expect(
      resultUrl({
        id: "m1",
        type: "message",
        workspaceId: "w1",
        channelId: "c1",
      }),
    ).toBe(`${base}/channels/c1?messageId=m1`);
  });

  it("links a pull request to its task", () => {
    expect(
      resultUrl({
        id: "l1",
        type: "pull_request",
        workspaceId: "w1",
        projectId: "p1",
        taskId: "t1",
      }),
    ).toBe(`${base}/project/p1/task/t1`);
    expect(
      resultUrl({ id: "l1", type: "pull_request", workspaceId: "w1" }),
    ).toBe(undefined);
  });

  it("links a document comment to its document with a comment anchor", () => {
    expect(
      resultUrl({
        id: "c1",
        type: "document_comment",
        workspaceId: "w1",
        documentId: "d1",
      }),
    ).toBe(`${base}/document/d1#comment-c1`);
    expect(
      resultUrl({ id: "c1", type: "document_comment", workspaceId: "w1" }),
    ).toBe(undefined);
  });

  it("has no link for a person, or a result without a workspace", () => {
    expect(resultUrl({ id: "u", type: "person", workspaceId: "w1" })).toBe(
      undefined,
    );
    expect(resultUrl({ id: "d1", type: "document" })).toBe(undefined);
  });

  it("adds url to each result", () => {
    const [r] = withUrls([
      {
        id: "d1",
        type: "document",
        title: "x",
        workspaceId: "w1",
        createdAt: new Date(),
        relevanceScore: 1,
      } satisfies SearchResult,
    ]);
    expect(r?.url).toBe(`${base}/document/d1`);
  });
});
