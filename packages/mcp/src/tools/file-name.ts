// Mirrors the API's document file allowlist (apps/api/src/document/file-types.ts).
// The published MCP package cannot import the API, so keep the two in step.
const EXTENSION_BY_MIME = new Map([
  ["application/pdf", "pdf"],
  ["application/msword", "doc"],
  [
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "docx",
  ],
  ["application/vnd.ms-excel", "xls"],
  ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "xlsx"],
  ["application/vnd.ms-powerpoint", "ppt"],
  [
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    "pptx",
  ],
  ["application/vnd.oasis.opendocument.text", "odt"],
  ["application/vnd.oasis.opendocument.spreadsheet", "ods"],
  ["application/vnd.oasis.opendocument.presentation", "odp"],
  ["text/plain", "txt"],
  ["text/markdown", "md"],
  ["text/csv", "csv"],
  ["image/png", "png"],
  ["image/jpeg", "jpg"],
  ["image/gif", "gif"],
  ["image/webp", "webp"],
  ["image/avif", "avif"],
  ["image/heic", "heic"],
  ["image/heif", "heif"],
]);

const ALLOWED_EXTENSIONS = new Set([...EXTENSION_BY_MIME.values(), "jpeg"]);

function hasAllowedExtension(name: string) {
  const dot = name.lastIndexOf(".");
  return dot > 0 && ALLOWED_EXTENSIONS.has(name.slice(dot + 1).toLowerCase());
}

function nameFromUrl(url: string) {
  try {
    const last = new URL(url).pathname.split("/").filter(Boolean).pop();
    return last ? decodeURIComponent(last) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Picks the stored file name. A name with an accepted extension wins; a name
 * without one gets the extension of the mime type, when that type is accepted.
 */
export function pickFileName(input: {
  fileName?: string;
  filename?: string;
  downloadUrl?: string;
  fileId?: string;
  mimeType?: string;
}) {
  const candidates = [
    input.fileName,
    input.filename,
    input.downloadUrl ? nameFromUrl(input.downloadUrl) : undefined,
  ]
    .map((name) => name?.trim())
    .filter((name): name is string => Boolean(name));

  const withExtension = candidates.find(hasAllowedExtension);
  if (withExtension) return withExtension;

  const extension = EXTENSION_BY_MIME.get(
    (input.mimeType ?? "").split(";")[0]?.trim().toLowerCase() ?? "",
  );
  const base = candidates[0] ?? input.fileId?.trim();
  if (!base) return undefined;
  return extension ? `${base}.${extension}` : base;
}
