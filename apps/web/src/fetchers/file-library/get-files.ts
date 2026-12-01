import { client } from "@kaneo/libs";
import { HttpError } from "@/lib/http-error";

const files = client["file-library"].workspace[":workspaceId"].files;

export type FileSource = "ticket" | "document" | "chat";
export type FilesFilter = {
  q?: string;
  source?: FileSource;
  /** Adds the pictures pasted into ticket descriptions and comments. */
  images?: boolean;
};

export async function getFiles(
  workspaceId: string,
  { q, source, images }: FilesFilter = {},
  cursor?: string,
) {
  const response = await files.$get({
    param: { workspaceId },
    query: {
      ...(q ? { q } : {}),
      ...(source ? { source } : {}),
      ...(images ? { images: "true" as const } : {}),
      ...(cursor ? { cursor } : {}),
    },
  });
  if (!response.ok) throw await HttpError.fromResponse(response);
  return {
    files: await response.json(),
    nextCursor: response.headers.get("X-Next-Cursor"),
  };
}

export type LibraryFile = Awaited<ReturnType<typeof getFiles>>["files"][number];
