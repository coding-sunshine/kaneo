import { client } from "@kaneo/libs";
import { HttpError } from "@/lib/http-error";

const files = client["file-library"].workspace[":workspaceId"].files;

export async function getFiles(
  workspaceId: string,
  q?: string,
  cursor?: string,
) {
  const response = await files.$get({
    param: { workspaceId },
    query: { ...(q ? { q } : {}), ...(cursor ? { cursor } : {}) },
  });
  if (!response.ok) throw await HttpError.fromResponse(response);
  return {
    files: await response.json(),
    nextCursor: response.headers.get("X-Next-Cursor"),
  };
}

export type LibraryFile = Awaited<ReturnType<typeof getFiles>>["files"][number];
